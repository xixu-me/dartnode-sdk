import { randomBytes } from 'node:crypto';
import {
  chmodSync,
  existsSync,
  mkdirSync,
  readFileSync,
  renameSync,
  unlinkSync,
  writeFileSync,
} from 'node:fs';
import { homedir } from 'node:os';
import { basename, dirname, join } from 'node:path';
import {
  DEFAULT_BASE_URL,
  redactToken,
  type OAuthTokens,
  type RateLimitStrategy,
} from '@dartnode/sdk';
import { CliError, ExitCode } from '../errors.js';

export type OutputFormat = 'table' | 'json' | 'quiet';

export interface OAuthProfileConfig {
  clientId: string;
  clientSecret?: string | undefined;
  accessToken: string;
  refreshToken: string;
  expiresAt: number;
  tokenType: string;
}

export interface ProfileConfig {
  /** Personal service key (`dnt_…`) or static OAuth access token (`dno_…`). */
  token?: string | undefined;
  /** Managed OAuth 2.0 token set with automatic refresh & rotation persistence. */
  oauth?: OAuthProfileConfig | undefined;
  baseUrl?: string | undefined;
  output?: OutputFormat | undefined;
  timeout?: number | undefined;
  maxRetries?: number | undefined;
  rateLimitStrategy?: RateLimitStrategy | undefined;
}

export interface CliConfigFile {
  version: 1;
  activeProfile: string;
  profiles: Record<string, ProfileConfig>;
}

export const DEFAULT_PROFILE = 'default';

const PROFILE_NAME_RE = /^[A-Za-z0-9._-]{1,64}$/;
const FORBIDDEN_PROFILE_NAMES = new Set([
  '.',
  '..',
  '__proto__',
  'constructor',
  'prototype',
  'toString',
  'valueOf',
  'hasOwnProperty',
]);

/** Validates a profile identifier (rejecting prototype keys and path dot-segments). */
export function assertValidProfileName(name: string): void {
  if (!PROFILE_NAME_RE.test(name) || FORBIDDEN_PROFILE_NAMES.has(name)) {
    throw new CliError(
      `Invalid profile name "${name}". Use 1-64 alphanumeric characters, dots, dashes, or underscores (reserved names are not allowed).`,
      ExitCode.USAGE,
    );
  }
}

function createProfileMap(): Record<string, ProfileConfig> {
  return Object.create(null) as Record<string, ProfileConfig>;
}

function isPlainRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

/**
 * Resolves the config file path across Linux, macOS, and Windows:
 * 1. `DARTNODE_CONFIG` env override
 * 2. Windows: `%APPDATA%\dartnode\config.json`
 * 3. POSIX (Linux/macOS): `${XDG_CONFIG_HOME || ~/.config}/dartnode/config.json`
 */
export function resolveConfigPath(
  env: NodeJS.ProcessEnv = process.env,
  platform: NodeJS.Platform = process.platform,
  home: string = homedir(),
): string {
  const override = env.DARTNODE_CONFIG?.trim();
  if (override) return override;

  if (platform === 'win32') {
    const appData = env.APPDATA?.trim() || join(home, 'AppData', 'Roaming');
    return join(appData, 'dartnode', 'config.json');
  }

  const xdg = env.XDG_CONFIG_HOME?.trim() || join(home, '.config');
  return join(xdg, 'dartnode', 'config.json');
}

export function createEmptyConfig(): CliConfigFile {
  return {
    version: 1,
    activeProfile: DEFAULT_PROFILE,
    profiles: createProfileMap(),
  };
}

function safeRedact(value: unknown): string {
  return typeof value === 'string' && value.length > 0 ? redactToken(value) : '****';
}

function safeIsoDate(epochMs: unknown): string {
  if (typeof epochMs !== 'number' || !Number.isFinite(epochMs)) return 'invalid';
  const date = new Date(epochMs);
  return Number.isNaN(date.getTime()) ? 'invalid' : date.toISOString();
}

/** Redacts all secrets in a config object for safe display or logging. */
export function redactConfig(config: CliConfigFile): Record<string, unknown> {
  const profiles = Object.create(null) as Record<string, Record<string, unknown>>;
  for (const name of Object.keys(config.profiles)) {
    if (FORBIDDEN_PROFILE_NAMES.has(name)) continue;
    const profile = config.profiles[name];
    if (!profile || !isPlainRecord(profile)) continue;
    const entry: Record<string, unknown> = {};
    if (typeof profile.token === 'string' && profile.token.length > 0) {
      entry.token = safeRedact(profile.token);
    }
    if (profile.oauth && isPlainRecord(profile.oauth)) {
      entry.oauth = {
        clientId: typeof profile.oauth.clientId === 'string' ? profile.oauth.clientId : '',
        ...(typeof profile.oauth.clientSecret === 'string' && profile.oauth.clientSecret.length > 0
          ? { clientSecret: safeRedact(profile.oauth.clientSecret) }
          : {}),
        accessToken: safeRedact(profile.oauth.accessToken),
        refreshToken: safeRedact(profile.oauth.refreshToken),
        expiresAt: safeIsoDate(profile.oauth.expiresAt),
        tokenType: typeof profile.oauth.tokenType === 'string' ? profile.oauth.tokenType : 'Bearer',
      };
    }
    if (profile.baseUrl !== undefined) entry.baseUrl = profile.baseUrl;
    if (profile.output !== undefined) entry.output = profile.output;
    if (profile.timeout !== undefined) entry.timeout = profile.timeout;
    if (profile.maxRetries !== undefined) entry.maxRetries = profile.maxRetries;
    if (profile.rateLimitStrategy !== undefined)
      entry.rateLimitStrategy = profile.rateLimitStrategy;
    profiles[name] = entry;
  }
  return {
    version: config.version,
    activeProfile: config.activeProfile,
    profiles,
  };
}

function renameWithWindowsRetry(src: string, dest: string, platform: NodeJS.Platform): void {
  const maxAttempts = platform === 'win32' ? 5 : 1;
  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    try {
      renameSync(src, dest);
      return;
    } catch (error) {
      const code = (error as NodeJS.ErrnoException | undefined)?.code;
      const retryable =
        platform === 'win32' && (code === 'EPERM' || code === 'EACCES' || code === 'EBUSY');
      if (!retryable || attempt === maxAttempts) throw error;
      // Short synchronous wait on Windows while AV/indexer releases file handle.
      const waitUntil = Date.now() + attempt * 25;
      while (Date.now() < waitUntil) {
        // busy wait for <=125ms total worst-case on Windows only
      }
    }
  }
}

/** Secure, cross-platform multi-profile configuration store. */
export class ConfigStore {
  readonly filePath: string;
  private readonly platform: NodeJS.Platform;

  constructor(
    filePath: string = resolveConfigPath(),
    platform: NodeJS.Platform = process.platform,
  ) {
    this.filePath = filePath;
    this.platform = platform;
  }

  exists(): boolean {
    return existsSync(this.filePath);
  }

  load(): CliConfigFile {
    if (!existsSync(this.filePath)) {
      return createEmptyConfig();
    }
    let raw: string;
    try {
      raw = readFileSync(this.filePath, 'utf8');
    } catch (error) {
      throw new CliError(
        `Failed to read config file "${this.filePath}": ${error instanceof Error ? error.message : String(error)}`,
        ExitCode.USAGE,
      );
    }

    let parsed: unknown;
    try {
      parsed = JSON.parse(raw) as unknown;
    } catch {
      throw new CliError(
        `Config file "${this.filePath}" contains invalid JSON.`,
        ExitCode.USAGE,
        'Fix the JSON syntax or remove the file and run `dartnode auth login`.',
      );
    }

    if (!isPlainRecord(parsed) || !isPlainRecord(parsed.profiles)) {
      throw new CliError(
        `Config file "${this.filePath}" has an unsupported format.`,
        ExitCode.USAGE,
      );
    }

    const profiles = createProfileMap();
    for (const [key, val] of Object.entries(parsed.profiles)) {
      if (FORBIDDEN_PROFILE_NAMES.has(key) || !isPlainRecord(val)) continue;
      profiles[key] = val as ProfileConfig;
    }

    const rawActive =
      typeof parsed.activeProfile === 'string' &&
      parsed.activeProfile.trim() !== '' &&
      !FORBIDDEN_PROFILE_NAMES.has(parsed.activeProfile)
        ? parsed.activeProfile
        : DEFAULT_PROFILE;

    return {
      version: 1,
      activeProfile: rawActive,
      profiles,
    };
  }

  /**
   * Atomically writes the config file with restrictive permissions (`0o700` on
   * newly created / `dartnode` directories and `0o600` on `config.json` on POSIX).
   */
  save(config: CliConfigFile): void {
    const dir = dirname(this.filePath);
    const dirExisted = existsSync(dir);
    mkdirSync(dir, { recursive: true, mode: 0o700 });
    if (this.platform !== 'win32' && (!dirExisted || basename(dir) === 'dartnode')) {
      try {
        chmodSync(dir, 0o700);
      } catch {
        // Ignore on filesystems that do not support POSIX chmod.
      }
    }

    const content = `${JSON.stringify(config, null, 2)}\n`;
    const nonce = randomBytes(6).toString('hex');
    const tmpPath = `${this.filePath}.${process.pid}.${nonce}.tmp`;
    try {
      writeFileSync(tmpPath, content, { encoding: 'utf8', mode: 0o600, flag: 'wx' });
      if (this.platform !== 'win32') {
        try {
          chmodSync(tmpPath, 0o600);
        } catch {
          // Ignore on non-POSIX filesystems.
        }
      }
      renameWithWindowsRetry(tmpPath, this.filePath, this.platform);
    } catch (error) {
      try {
        if (existsSync(tmpPath)) unlinkSync(tmpPath);
      } catch {
        // Ignore cleanup errors.
      }
      throw new CliError(
        `Failed to write config file "${this.filePath}": ${error instanceof Error ? error.message : String(error)}`,
        ExitCode.ERROR,
      );
    }
  }

  getProfile(profileName?: string): { name: string; profile: ProfileConfig } {
    const config = this.load();
    const name = profileName ?? config.activeProfile ?? DEFAULT_PROFILE;
    const profile = Object.hasOwn(config.profiles, name) ? config.profiles[name]! : {};
    return { name, profile };
  }

  upsertProfile(
    profileName: string,
    patch: Partial<ProfileConfig>,
    options: { setActive?: boolean } = {},
  ): CliConfigFile {
    assertValidProfileName(profileName);
    const config = this.load();
    const existing = Object.hasOwn(config.profiles, profileName)
      ? config.profiles[profileName]!
      : {};
    const merged: ProfileConfig = { ...existing };
    for (const [key, value] of Object.entries(patch) as Array<
      [keyof ProfileConfig, ProfileConfig[keyof ProfileConfig]]
    >) {
      if (value === undefined) {
        delete merged[key];
      } else {
        (merged as Record<string, unknown>)[key] = value;
      }
    }
    config.profiles[profileName] = merged;
    if (options.setActive) {
      config.activeProfile = profileName;
    }
    this.save(config);
    return config;
  }

  deleteProfile(profileName: string): { deleted: boolean; config: CliConfigFile } {
    assertValidProfileName(profileName);
    const config = this.load();
    if (!Object.hasOwn(config.profiles, profileName)) {
      return { deleted: false, config };
    }
    delete config.profiles[profileName];
    if (config.activeProfile === profileName) {
      const remaining = Object.keys(config.profiles);
      config.activeProfile = remaining[0] ?? DEFAULT_PROFILE;
    }
    this.save(config);
    return { deleted: true, config };
  }

  switchProfile(profileName: string): CliConfigFile {
    assertValidProfileName(profileName);
    const config = this.load();
    if (!Object.hasOwn(config.profiles, profileName)) {
      const available = Object.keys(config.profiles);
      const hint =
        available.length > 0
          ? `Available profiles: ${available.join(', ')}.`
          : 'No profiles configured yet. Run `dartnode auth login` first.';
      throw new CliError(`Profile "${profileName}" does not exist.`, ExitCode.USAGE, hint);
    }
    config.activeProfile = profileName;
    this.save(config);
    return config;
  }

  updateOAuthTokens(profileName: string, tokens: OAuthTokens): void {
    assertValidProfileName(profileName);
    const config = this.load();
    const existing = Object.hasOwn(config.profiles, profileName)
      ? config.profiles[profileName]
      : undefined;
    if (!existing?.oauth) return;
    existing.oauth = {
      ...existing.oauth,
      accessToken: tokens.accessToken,
      refreshToken: tokens.refreshToken,
      expiresAt: tokens.expiresAt,
      tokenType: tokens.tokenType,
    };
    this.save(config);
  }
}

export const CONFIG_SETTABLE_KEYS = Object.freeze([
  'base_url',
  'output',
  'timeout',
  'max_retries',
  'rate_limit_strategy',
] as const);

export type ConfigSettableKey = (typeof CONFIG_SETTABLE_KEYS)[number];

/** Strips trailing `/` characters in linear time without regex backtracking. */
export function stripTrailingSlashes(value: string): string {
  let end = value.length;
  while (end > 0 && value.charCodeAt(end - 1) === 47) {
    end -= 1;
  }
  return end === value.length ? value : value.slice(0, end);
}

/** Validates and normalizes an http(s) base URL string. */
export function validateBaseUrl(value: string): string {
  const trimmed = value.trim();
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
      throw new Error('bad protocol');
    }
  } catch {
    throw new CliError(
      `Invalid base_url "${value}". Expected an http(s) URL (default: ${DEFAULT_BASE_URL}).`,
      ExitCode.USAGE,
    );
  }
  return stripTrailingSlashes(trimmed);
}

/** Parses and validates a CLI `config set <key> <value>` pair. */
export function parseConfigSetting(key: string, value: string): Partial<ProfileConfig> {
  const trimmed = value.trim();
  switch (key) {
    case 'base_url':
      return { baseUrl: validateBaseUrl(trimmed) };
    case 'output': {
      if (trimmed !== 'table' && trimmed !== 'json' && trimmed !== 'quiet') {
        throw new CliError(
          `Invalid output "${value}". Expected one of: table, json, quiet.`,
          ExitCode.USAGE,
        );
      }
      return { output: trimmed };
    }
    case 'timeout': {
      if (!/^\d+$/.test(trimmed)) {
        throw new CliError(
          `Invalid timeout "${value}". Expected a positive integer in ms.`,
          ExitCode.USAGE,
        );
      }
      const n = Number(trimmed);
      if (!Number.isSafeInteger(n) || n < 1) {
        throw new CliError(
          `Invalid timeout "${value}". Expected a positive integer in ms.`,
          ExitCode.USAGE,
        );
      }
      return { timeout: n };
    }
    case 'max_retries': {
      if (!/^\d+$/.test(trimmed)) {
        throw new CliError(
          `Invalid max_retries "${value}". Expected a non-negative integer.`,
          ExitCode.USAGE,
        );
      }
      const n = Number(trimmed);
      if (!Number.isSafeInteger(n) || n < 0) {
        throw new CliError(
          `Invalid max_retries "${value}". Expected a non-negative integer.`,
          ExitCode.USAGE,
        );
      }
      return { maxRetries: n };
    }
    case 'rate_limit_strategy': {
      if (trimmed !== 'wait' && trimmed !== 'throw' && trimmed !== 'off') {
        throw new CliError(
          `Invalid rate_limit_strategy "${value}". Expected one of: wait, throw, off.`,
          ExitCode.USAGE,
        );
      }
      return { rateLimitStrategy: trimmed };
    }
    default:
      throw new CliError(
        `Unknown config key "${key}". Supported keys: ${CONFIG_SETTABLE_KEYS.join(', ')}.`,
        ExitCode.USAGE,
        'To store an API token securely, use `dartnode auth login`.',
      );
  }
}

export function configKeyToField(key: string): keyof ProfileConfig {
  switch (key) {
    case 'base_url':
      return 'baseUrl';
    case 'output':
      return 'output';
    case 'timeout':
      return 'timeout';
    case 'max_retries':
      return 'maxRetries';
    case 'rate_limit_strategy':
      return 'rateLimitStrategy';
    default:
      throw new CliError(
        `Unknown config key "${key}". Supported keys: ${CONFIG_SETTABLE_KEYS.join(', ')}.`,
        ExitCode.USAGE,
      );
  }
}
