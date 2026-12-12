import {
  DartNode,
  DartNodeOAuth,
  DEFAULT_BASE_URL,
  type ClientOptions,
  type FetchLike,
  type Hooks,
  type OAuthClientOptions,
  type OAuthTokens,
} from '@dartnode/sdk';
import {
  ConfigStore,
  DEFAULT_PROFILE,
  resolveConfigPath,
  stripTrailingSlashes,
  type OutputFormat,
  type ProfileConfig,
} from './config/store.js';
import { CliError, ExitCode } from './errors.js';
import {
  createColorizer,
  emitOutput,
  Spinner,
  type Colorizer,
  type WritableStreamLike,
} from './output/format.js';
import { inquirerPrompts, type PromptAdapter } from './prompts.js';

export interface GlobalOptions {
  profile?: string | undefined;
  token?: string | undefined;
  baseUrl?: string | undefined;
  timeout?: number | undefined;
  maxRetries?: number | undefined;
  output?: OutputFormat | undefined;
  color?: boolean | undefined;
  yes?: boolean | undefined;
  nonInteractive?: boolean | undefined;
  verbose?: boolean | undefined;
}

export type TokenSource = 'flag' | 'env' | 'profile-token' | 'profile-oauth' | 'none';

export interface ResolvedAuth {
  profileName: string;
  profile: ProfileConfig;
  source: TokenSource;
  token?: string | undefined;
  baseUrl: string;
}

export interface ReadableStdinLike {
  isTTY?: boolean | undefined;
  [Symbol.asyncIterator]?(): AsyncIterator<Buffer | string>;
}

export interface CliRuntimeDeps {
  stdin?: ReadableStdinLike | undefined;
  stdout?: WritableStreamLike | undefined;
  stderr?: WritableStreamLike | undefined;
  env?: NodeJS.ProcessEnv | undefined;
  platform?: NodeJS.Platform | undefined;
  configStore?: ConfigStore | undefined;
  prompts?: PromptAdapter | undefined;
  fetch?: FetchLike | undefined;
  signal?: AbortSignal | undefined;
  readStdin?: (() => Promise<Uint8Array>) | undefined;
}

async function readStreamToBytes(stdin: ReadableStdinLike): Promise<Uint8Array> {
  if (typeof stdin[Symbol.asyncIterator] !== 'function') {
    return new Uint8Array();
  }
  const chunks: Buffer[] = [];
  for await (const chunk of stdin as AsyncIterable<Buffer | string>) {
    chunks.push(typeof chunk === 'string' ? Buffer.from(chunk, 'utf8') : chunk);
  }
  return Buffer.concat(chunks);
}

/**
 * Shared execution context passed to every command handler.
 * Guarantees ALL API operations flow strictly through `@dartnode/sdk`.
 */
export class CliContext {
  readonly stdin: ReadableStdinLike;
  readonly stdout: WritableStreamLike;
  readonly stderr: WritableStreamLike;
  readonly env: NodeJS.ProcessEnv;
  readonly platform: NodeJS.Platform;
  readonly configStore: ConfigStore;
  readonly prompts: PromptAdapter;
  readonly fetch: FetchLike | undefined;
  readonly signal: AbortSignal | undefined;
  private readonly readStdinFn: () => Promise<Uint8Array>;
  private activeSpinner: Spinner | undefined;
  private globalOptions: GlobalOptions = {};

  constructor(deps: CliRuntimeDeps = {}) {
    this.stdin = deps.stdin ?? process.stdin;
    this.stdout = deps.stdout ?? process.stdout;
    this.stderr = deps.stderr ?? process.stderr;
    this.env = deps.env ?? process.env;
    this.platform = deps.platform ?? process.platform;
    this.configStore =
      deps.configStore ??
      new ConfigStore(resolveConfigPath(this.env, this.platform), this.platform);
    this.prompts = deps.prompts ?? inquirerPrompts;
    this.fetch = deps.fetch;
    this.signal = deps.signal;
    this.readStdinFn = deps.readStdin ?? (() => readStreamToBytes(this.stdin));

    this.signal?.addEventListener(
      'abort',
      () => {
        this.activeSpinner?.stop();
        this.activeSpinner = undefined;
      },
      { once: true },
    );
  }

  setGlobalOptions(options: GlobalOptions): void {
    this.globalOptions = options;
  }

  mergeGlobalOptions(patch: Partial<GlobalOptions>): void {
    this.globalOptions = { ...this.globalOptions, ...patch };
  }

  get options(): GlobalOptions {
    return this.globalOptions;
  }

  /** Reads exact raw bytes from stdin (used by `webhooks verify/sign --payload-file -`). */
  readStdin(): Promise<Uint8Array> {
    return this.readStdinFn();
  }

  /** Effective output format (`--output` flag > profile setting > `table`). */
  get outputFormat(): OutputFormat {
    if (this.globalOptions.output) return this.globalOptions.output;
    try {
      const { profile } = this.getActiveProfile();
      if (profile.output) return profile.output;
    } catch {
      // Fallback to default if config is unreadable.
    }
    return 'table';
  }

  /** Whether ANSI colors should be emitted on stdout/stderr. */
  get useColor(): boolean {
    if (this.globalOptions.color === false) return false;
    if (this.env.NO_COLOR !== undefined && this.env.NO_COLOR !== '') return false;
    if (this.env.TERM === 'dumb') return false;
    const force = this.env.FORCE_COLOR?.trim().toLowerCase();
    if (force !== undefined && force !== '') {
      return force !== '0' && force !== 'false';
    }
    return Boolean(this.stdout.isTTY);
  }

  get colors(): Colorizer {
    return createColorizer(this.useColor);
  }

  get yes(): boolean {
    return Boolean(this.globalOptions.yes);
  }

  get verbose(): boolean {
    return Boolean(this.globalOptions.verbose);
  }

  private get isCi(): boolean {
    const ci = this.env.CI?.trim().toLowerCase();
    return ci === 'true' || ci === '1';
  }

  /** True when prompting the user is allowed. */
  get interactive(): boolean {
    if (this.globalOptions.nonInteractive) return false;
    if (this.isCi) return false;
    if (this.outputFormat === 'json' || this.outputFormat === 'quiet') return false;
    return Boolean(this.stdin.isTTY && this.stderr.isTTY);
  }

  /** Resolves active profile name (`--profile` > `DARTNODE_PROFILE` > config.activeProfile > `default`). */
  getActiveProfileName(): string {
    const fromFlag = this.globalOptions.profile?.trim();
    if (fromFlag) return fromFlag;
    const fromEnv = this.env.DARTNODE_PROFILE?.trim();
    if (fromEnv) return fromEnv;
    if (this.configStore.exists()) {
      return this.configStore.load().activeProfile;
    }
    return DEFAULT_PROFILE;
  }

  getActiveProfile(): { name: string; profile: ProfileConfig } {
    const name = this.getActiveProfileName();
    if (!this.configStore.exists()) {
      return { name, profile: {} };
    }
    const config = this.configStore.load();
    const profile = Object.hasOwn(config.profiles, name) ? config.profiles[name]! : {};
    return { name, profile };
  }

  /** Resolves credentials & base URL with deterministic precedence. */
  resolveAuth(overrideToken?: string): ResolvedAuth {
    const { name: profileName, profile } = this.getActiveProfile();
    const baseUrl = stripTrailingSlashes(
      this.globalOptions.baseUrl?.trim() ||
        this.env.DARTNODE_BASE_URL?.trim() ||
        profile.baseUrl?.trim() ||
        DEFAULT_BASE_URL,
    );

    const explicit = (overrideToken ?? this.globalOptions.token)?.trim();
    if (explicit) {
      return { profileName, profile, source: 'flag', token: explicit, baseUrl };
    }

    const envToken = this.env.DARTNODE_API_TOKEN?.trim();
    if (envToken) {
      return { profileName, profile, source: 'env', token: envToken, baseUrl };
    }

    if (profile.oauth?.accessToken) {
      return {
        profileName,
        profile,
        source: 'profile-oauth',
        token: profile.oauth.accessToken,
        baseUrl,
      };
    }

    if (profile.token?.trim()) {
      return {
        profileName,
        profile,
        source: 'profile-token',
        token: profile.token.trim(),
        baseUrl,
      };
    }

    return { profileName, profile, source: 'none', baseUrl };
  }

  /** Builds verbose SDK lifecycle hooks (tokens are automatically redacted by the SDK). */
  createSdkHooks(): Hooks | undefined {
    if (!this.verbose) return undefined;
    const c = this.colors;
    return {
      onRequest: ({ method, url, attempt }) => {
        this.stderr.write(c.dim(`[http] -> ${method} ${url} (attempt ${attempt})\n`));
      },
      onResponse: ({ method, url, status, durationMs, rateLimit }) => {
        const rl =
          rateLimit?.remaining !== undefined
            ? ` remaining=${rateLimit.remaining}/${rateLimit.limit ?? '?'}`
            : '';
        this.stderr.write(c.dim(`[http] <- ${status} ${method} ${url} (${durationMs}ms${rl})\n`));
      },
      onRetry: ({ method, url, attempt, delayMs, error }) => {
        this.stderr.write(
          c.yellow(
            `[http] retrying ${method} ${url} (attempt ${attempt}) in ${delayMs}ms: ${error.message}\n`,
          ),
        );
      },
    };
  }

  /** Creates a `DartNodeOAuth` client honoring CLI timeout, retries, base URL, and verbose hooks. */
  createOAuthClient(
    options: Pick<
      OAuthClientOptions,
      'clientId' | 'clientSecret' | 'redirectUri' | 'authorizeURL'
    > & {
      baseURL?: string | undefined;
    },
  ): DartNodeOAuth {
    const auth = this.resolveAuth();
    const timeout = this.globalOptions.timeout ?? auth.profile.timeout;
    const maxRetries = this.globalOptions.maxRetries ?? auth.profile.maxRetries;
    const hooks = this.createSdkHooks();

    return new DartNodeOAuth({
      clientId: options.clientId,
      clientSecret: options.clientSecret,
      redirectUri: options.redirectUri,
      authorizeURL: options.authorizeURL,
      baseURL: options.baseURL ?? auth.baseUrl,
      ...(timeout !== undefined ? { timeout } : {}),
      ...(maxRetries !== undefined ? { maxRetries } : {}),
      ...(hooks ? { hooks } : {}),
      ...(this.fetch ? { fetch: this.fetch } : {}),
    });
  }

  /**
   * Constructs a fully configured `@dartnode/sdk` client.
   * Supports both static Service Keys and auto-refreshing OAuth profiles.
   */
  createClient(
    overrides: { token?: string | undefined; baseUrl?: string | undefined } = {},
  ): DartNode {
    const auth = this.resolveAuth(overrides.token);
    const baseURL = overrides.baseUrl?.trim() || auth.baseUrl;
    const timeout = this.globalOptions.timeout ?? auth.profile.timeout;
    const maxRetries = this.globalOptions.maxRetries ?? auth.profile.maxRetries;
    const rateLimitStrategy = auth.profile.rateLimitStrategy;
    const hooks = this.createSdkHooks();

    const common: ClientOptions = {
      baseURL,
      ...(timeout !== undefined ? { timeout } : {}),
      ...(maxRetries !== undefined ? { maxRetries } : {}),
      ...(rateLimitStrategy !== undefined ? { rateLimit: { strategy: rateLimitStrategy } } : {}),
      ...(hooks ? { hooks } : {}),
      ...(this.fetch ? { fetch: this.fetch } : {}),
    };

    if (auth.source === 'none') {
      throw new CliError(
        `No API token configured for profile "${auth.profileName}".`,
        ExitCode.USAGE,
        'Run `dartnode auth login`, pass `--token <token>`, or set DARTNODE_API_TOKEN.',
      );
    }

    if (
      auth.source === 'profile-oauth' &&
      auth.profile.oauth &&
      auth.profile.oauth.clientId &&
      auth.profile.oauth.clientSecret &&
      auth.profile.oauth.refreshToken
    ) {
      const oauth = this.createOAuthClient({
        clientId: auth.profile.oauth.clientId,
        clientSecret: auth.profile.oauth.clientSecret,
        baseURL,
      });
      const initialTokens: OAuthTokens = {
        accessToken: auth.profile.oauth.accessToken,
        refreshToken: auth.profile.oauth.refreshToken,
        expiresAt: auth.profile.oauth.expiresAt,
        tokenType: auth.profile.oauth.tokenType,
      };
      const tokenProvider = oauth.createTokenProvider(initialTokens, {
        onTokens: (rotated) => {
          this.configStore.updateOAuthTokens(auth.profileName, rotated);
        },
      });
      return new DartNode({ ...common, tokenProvider });
    }

    return new DartNode({ ...common, apiKey: auth.token });
  }

  /** Creates a TTY spinner (automatically suppressed in JSON/quiet/non-TTY/dumb/CI modes). */
  createSpinner(message: string): Spinner {
    const enabled =
      Boolean(this.stderr.isTTY) &&
      this.outputFormat === 'table' &&
      !this.verbose &&
      !this.isCi &&
      this.env.TERM !== 'dumb';
    const asciiOnly = this.platform === 'win32' && !this.env.WT_SESSION;
    return new Spinner(this.stderr, enabled, this.colors, message, asciiOnly);
  }

  /** Helper to run an async SDK action wrapped with a spinner. */
  async withSpinner<T>(message: string, fn: () => Promise<T>): Promise<T> {
    const spinner = this.createSpinner(message).start();
    this.activeSpinner = spinner;
    try {
      const result = await fn();
      spinner.stop();
      if (this.activeSpinner === spinner) this.activeSpinner = undefined;
      return result;
    } catch (error) {
      spinner.stop();
      if (this.activeSpinner === spinner) this.activeSpinner = undefined;
      throw error;
    }
  }

  /** Emits command output respecting `--output table|json|quiet`. */
  print(options: {
    jsonValue: unknown;
    quietValues?: readonly (string | number)[] | undefined;
    renderHuman: () => string;
  }): void {
    emitOutput({
      format: this.outputFormat,
      stdout: this.stdout,
      jsonValue: options.jsonValue,
      quietValues: options.quietValues,
      renderHuman: options.renderHuman,
    });
  }

  warn(message: string): void {
    if (this.outputFormat !== 'json') {
      this.stderr.write(`${this.colors.yellow('warn')} ${message}\n`);
    }
  }
}

/** Parses a positive integer CLI argument/option cleanly. */
export function parsePositiveInt(raw: string, label: string): number {
  if (!/^\d+$/.test(raw.trim())) {
    throw new CliError(`Invalid ${label} "${raw}": expected a positive integer.`, ExitCode.USAGE);
  }
  const n = Number(raw.trim());
  if (!Number.isSafeInteger(n) || n < 1) {
    throw new CliError(`Invalid ${label} "${raw}": expected a positive integer.`, ExitCode.USAGE);
  }
  return n;
}

/** Parses a non-negative integer CLI argument/option cleanly. */
export function parseNonNegativeInt(raw: string, label: string): number {
  if (!/^\d+$/.test(raw.trim())) {
    throw new CliError(
      `Invalid ${label} "${raw}": expected a non-negative integer.`,
      ExitCode.USAGE,
    );
  }
  const n = Number(raw.trim());
  if (!Number.isSafeInteger(n) || n < 0) {
    throw new CliError(
      `Invalid ${label} "${raw}": expected a non-negative integer.`,
      ExitCode.USAGE,
    );
  }
  return n;
}
