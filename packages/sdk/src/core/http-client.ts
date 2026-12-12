import { redactToken, type TokenProvider } from './auth.js';
import {
  AuthenticationError,
  createAPIError,
  DartNodeAbortError,
  DartNodeAPIError,
  DartNodeConfigError,
  DartNodeConnectionError,
  DartNodeError,
  DartNodeTimeoutError,
  RateLimitError,
} from './errors.js';
import {
  parseRateLimitHeaders,
  RateLimiter,
  type RateLimitCategory,
  type RateLimitInfo,
  type RateLimitOptions,
} from './rate-limit.js';
import {
  computeBackoff,
  DEFAULT_RETRY_OPTIONS,
  isIdempotentMethod,
  parseRetryAfter,
  RETRYABLE_STATUSES,
  type ResolvedRetryOptions,
  type RetryOptions,
} from './retry.js';
import {
  appendQueryString,
  isNodeLike,
  isPlainObject,
  joinURL,
  sleep,
  stripTrailingSlashes,
  toHeaders,
  type QueryParams,
} from './utils.js';
import { VERSION } from '../version.js';

export type HttpMethod = 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE';

/** Minimal `fetch` signature, so any WHATWG-compatible implementation can be injected. */
export type FetchLike = (input: string, init: RequestInit) => Promise<Response>;

export interface Logger {
  debug(message: string, meta?: Record<string, unknown>): void;
  warn(message: string, meta?: Record<string, unknown>): void;
}

export interface RequestEvent {
  method: HttpMethod;
  url: string;
  attempt: number;
  /** Request headers with the Authorization value redacted. */
  headers: Record<string, string>;
}

export interface ResponseEvent extends RequestEvent {
  status: number;
  durationMs: number;
  rateLimit: RateLimitInfo | undefined;
}

export interface RetryEvent extends RequestEvent {
  delayMs: number;
  error: DartNodeError;
}

/** Lifecycle hooks – ideal for CLI verbose output, metrics or dashboards. */
export interface Hooks {
  onRequest?(event: RequestEvent): void;
  onResponse?(event: ResponseEvent): void;
  onRetry?(event: RetryEvent): void;
}

/** Options shared by the API client and the OAuth client. */
export interface HttpClientOptions {
  /**
   * Base URL of the API. Default: `https://api.dartnode.net/v1`
   * (or the `DARTNODE_BASE_URL` environment variable).
   */
  baseURL?: string | undefined;
  /** Per-attempt timeout in ms. Default: 30 000. */
  timeout?: number | undefined;
  /** Shorthand for `retry.maxRetries`. Default: 2. */
  maxRetries?: number | undefined;
  retry?: RetryOptions | undefined;
  rateLimit?: RateLimitOptions | undefined;
  /** Custom fetch implementation (defaults to `globalThis.fetch`). */
  fetch?: FetchLike | undefined;
  /** Headers added to every request. */
  defaultHeaders?: Record<string, string> | undefined;
  /** Run client-side validation of documented parameter constraints. Default: `true`. */
  validate?: boolean | undefined;
  logger?: Logger | undefined;
  hooks?: Hooks | undefined;
}

/** Per-call overrides accepted by every SDK method. */
export interface RequestOptions {
  /** Per-attempt timeout in ms. */
  timeout?: number | undefined;
  maxRetries?: number | undefined;
  /** Abort the request (including pending retries/throttling waits). */
  signal?: AbortSignal | undefined;
  /** Extra headers for this request. */
  headers?: Record<string, string> | undefined;
  /** Additional query parameters merged into the request (forward-compatibility escape hatch). */
  extraQuery?: QueryParams | undefined;
  /** Additional JSON body fields merged into the request (forward-compatibility escape hatch). */
  extraBody?: Record<string, unknown> | undefined;
  /** Treat the request as idempotent (safe to retry on 5xx/network errors). */
  idempotent?: boolean | undefined;
}

export interface RequestSpec {
  method: HttpMethod;
  path: string;
  query?: QueryParams | undefined;
  /** JSON body. */
  body?: unknown;
  /** `application/x-www-form-urlencoded` body (used by the OAuth token endpoint). */
  form?: Record<string, string | undefined> | undefined;
  /** Rate-limit category; omit to bypass client-side throttling. */
  category?: RateLimitCategory | undefined;
  /** Send the Bearer token. Default: `true`. */
  auth?: boolean | undefined;
  options?: RequestOptions | undefined;
}

/** A successful API response with its metadata. */
export interface APIResponse<T> {
  /** The unwrapped `data` member of the response envelope. */
  data: T;
  status: number;
  headers: Headers;
  rateLimit: RateLimitInfo | undefined;
  /** The full parsed response body, including the envelope. */
  body: unknown;
  method: HttpMethod;
  url: string;
  /** Total number of HTTP attempts made (1 = no retries). */
  attempts: number;
}

export const DEFAULT_BASE_URL = 'https://api.dartnode.net/v1';
export const DEFAULT_TIMEOUT_MS = 30_000;

interface ResolvedConfig {
  baseURL: string;
  timeout: number;
  retry: ResolvedRetryOptions;
  fetch: FetchLike;
  defaultHeaders: Record<string, string>;
  validate: boolean;
  logger: Logger | undefined;
  hooks: Hooks;
}

function assertValidTimeout(value: number): void {
  if (typeof value !== 'number' || !Number.isFinite(value) || value <= 0) {
    throw new DartNodeConfigError('`timeout` must be a positive finite number.');
  }
}

function assertValidMaxRetries(value: number): void {
  if (typeof value !== 'number' || !Number.isInteger(value) || value < 0) {
    throw new DartNodeConfigError('`maxRetries` must be a non-negative integer.');
  }
}

/**
 * The transport layer: auth, JSON envelopes, timeouts, retries, rate limiting
 * and error mapping. Resources are thin, typed wrappers around this class.
 */
export class HttpClient {
  readonly baseURL: string;
  readonly timeout: number;
  readonly validate: boolean;
  readonly rateLimiter: RateLimiter;
  private readonly config: ResolvedConfig;
  private readonly tokenProvider: TokenProvider | undefined;
  private readonly random: () => number;

  constructor(
    options: HttpClientOptions & { tokenProvider?: TokenProvider | undefined },
    internals: { random?: () => number; now?: () => number } = {},
  ) {
    const defaultFetch =
      typeof globalThis.fetch === 'function'
        ? (globalThis.fetch.bind(globalThis) as FetchLike)
        : undefined;
    const fetchImpl = options.fetch ?? defaultFetch;
    if (typeof fetchImpl !== 'function') {
      throw new DartNodeConfigError(
        'No fetch implementation found. Use Node.js >= 20 or pass the `fetch` option.',
      );
    }

    const timeout = options.timeout ?? DEFAULT_TIMEOUT_MS;
    assertValidTimeout(timeout);

    const retry: ResolvedRetryOptions = {
      ...DEFAULT_RETRY_OPTIONS,
      ...stripUndefined(options.retry ?? {}),
      ...(options.maxRetries === undefined ? {} : { maxRetries: options.maxRetries }),
    };
    assertValidMaxRetries(retry.maxRetries);

    const baseURL = stripTrailingSlashes(options.baseURL ?? DEFAULT_BASE_URL);
    try {
      new URL(baseURL);
    } catch {
      throw new DartNodeConfigError(`Invalid \`baseURL\`: "${baseURL}".`);
    }

    this.config = {
      baseURL,
      timeout,
      retry,
      fetch: fetchImpl,
      defaultHeaders: options.defaultHeaders ?? {},
      validate: options.validate ?? true,
      logger: options.logger,
      hooks: options.hooks ?? {},
    };
    this.baseURL = this.config.baseURL;
    this.timeout = timeout;
    this.validate = this.config.validate;
    this.tokenProvider = options.tokenProvider;
    this.rateLimiter = new RateLimiter(options.rateLimit, internals.now);
    this.random = internals.random ?? Math.random;
  }

  /** Executes a request and resolves with the unwrapped data plus metadata. */
  async request<T>(spec: RequestSpec): Promise<APIResponse<T>> {
    const options = spec.options ?? {};
    const method = spec.method;
    const url = appendQueryString(joinURL(this.config.baseURL, spec.path), {
      ...spec.query,
      ...options.extraQuery,
    });

    const maxRetries = options.maxRetries ?? this.config.retry.maxRetries;
    assertValidMaxRetries(maxRetries);
    const timeout = options.timeout ?? this.config.timeout;
    assertValidTimeout(timeout);

    const idempotent = options.idempotent ?? isIdempotentMethod(method);
    const signal = options.signal;
    const useAuth = spec.auth ?? true;

    let retryAttempt = 0;
    let totalAttempts = 0;
    let authRetried = false;
    let skipRateLimitWait = false;

    for (;;) {
      if (signal?.aborted) throw new DartNodeAbortError(undefined, { cause: signal.reason });
      if (spec.category && !skipRateLimitWait) {
        await this.rateLimiter.acquire(spec.category, signal);
      }
      skipRateLimitWait = false;

      const { headers, token: usedToken } = await this.buildHeaders(spec, useAuth);
      if (signal?.aborted) throw new DartNodeAbortError(undefined, { cause: signal.reason });

      const init: RequestInit = { method, headers };
      const body = this.serializeBody(spec, options);
      if (body !== undefined) init.body = body;

      totalAttempts += 1;
      const event: RequestEvent = {
        method,
        url,
        attempt: totalAttempts,
        headers: redactHeaders(headers),
      };
      this.config.hooks.onRequest?.(event);
      this.config.logger?.debug(`→ ${method} ${url}`, { attempt: totalAttempts });
      const started = Date.now();

      let response: Response;
      let parsed: ParsedBody;
      try {
        ({ response, body: parsed } = await this.send(url, init, timeout, signal));
      } catch (error) {
        const sdkError = toTransportError(error, timeout);
        if (
          !(sdkError instanceof DartNodeAbortError) &&
          retryAttempt < maxRetries &&
          (idempotent || this.config.retry.retryNonIdempotent)
        ) {
          const delayMs = computeBackoff(retryAttempt, this.config.retry, this.random);
          this.emitRetry(event, delayMs, sdkError);
          await sleep(delayMs, signal);
          retryAttempt += 1;
          continue;
        }
        throw sdkError;
      }

      const rateLimit = parseRateLimitHeaders(response.headers);
      if (spec.category) this.rateLimiter.update(spec.category, rateLimit);
      const durationMs = Date.now() - started;
      this.config.hooks.onResponse?.({ ...event, status: response.status, durationMs, rateLimit });
      this.config.logger?.debug(`← ${response.status} ${method} ${url} (${durationMs}ms)`);

      if (response.ok && !parsed.jsonValid) {
        throw new DartNodeAPIError({
          status: response.status,
          message: 'Received invalid JSON in successful response.',
          body: parsed.value,
          headers: response.headers,
          method,
          url,
          rateLimit,
        });
      }

      const envelopeFailed = isPlainObject(parsed.value) && parsed.value.success === false;
      if (response.ok && !envelopeFailed) {
        return {
          data: unwrapData(parsed.value) as T,
          status: response.status,
          headers: response.headers,
          rateLimit,
          body: parsed.value,
          method,
          url,
          attempts: totalAttempts,
        };
      }

      const error = createAPIError({
        status: response.status,
        message: extractErrorMessage(parsed.value, response.status),
        code: extractErrorCode(parsed.value),
        body: parsed.value,
        headers: response.headers,
        method,
        url,
        rateLimit,
      });

      if (
        error instanceof AuthenticationError &&
        useAuth &&
        !authRetried &&
        this.tokenProvider?.onAuthenticationError
      ) {
        authRetried = true;
        if (await this.tokenProvider.onAuthenticationError(usedToken)) continue;
      }

      if (retryAttempt < maxRetries && this.isRetryable(error, response.ok, idempotent)) {
        const delayMs = this.retryDelay(error, retryAttempt);
        if (delayMs !== undefined) {
          this.emitRetry(event, delayMs, error);
          await sleep(delayMs, signal);
          if (error instanceof RateLimitError) skipRateLimitWait = true;
          retryAttempt += 1;
          continue;
        }
      }
      throw error;
    }
  }

  private async buildHeaders(
    spec: RequestSpec,
    useAuth: boolean,
  ): Promise<{ headers: Headers; token: string | undefined }> {
    const headers = toHeaders(this.config.defaultHeaders);
    headers.set('Accept', 'application/json');
    if (isNodeLike() && !headers.has('User-Agent')) {
      headers.set('User-Agent', `dartnode-sdk-typescript/${VERSION}`);
    }
    if (spec.form) {
      headers.set('Content-Type', 'application/x-www-form-urlencoded');
    } else if (spec.body !== undefined || spec.options?.extraBody) {
      headers.set('Content-Type', 'application/json');
    }
    let token: string | undefined;
    if (useAuth) {
      if (!this.tokenProvider) {
        throw new DartNodeConfigError(
          'Missing API token. Pass `apiKey` (or `tokenProvider`) to the client, or set the DARTNODE_API_TOKEN environment variable.',
        );
      }
      token = (await this.tokenProvider.getToken()).trim();
      if (!token) throw new DartNodeConfigError('The token provider returned an empty token.');
      headers.set('Authorization', `Bearer ${token}`);
    }
    for (const [k, v] of Object.entries(spec.options?.headers ?? {})) headers.set(k, v);
    return { headers, token };
  }

  private serializeBody(spec: RequestSpec, options: RequestOptions): string | undefined {
    if (spec.form) {
      const form = new URLSearchParams();
      for (const [k, v] of Object.entries(spec.form)) if (v !== undefined) form.append(k, v);
      return form.toString();
    }
    if (spec.body === undefined && !options.extraBody) return undefined;
    const body =
      options.extraBody && (spec.body === undefined || isPlainObject(spec.body))
        ? { ...(spec.body as Record<string, unknown> | undefined), ...options.extraBody }
        : spec.body;
    return JSON.stringify(body);
  }

  private async send(
    url: string,
    init: RequestInit,
    timeout: number,
    signal: AbortSignal | undefined,
  ): Promise<{ response: Response; body: ParsedBody }> {
    if (signal?.aborted) throw new DartNodeAbortError(undefined, { cause: signal.reason });

    const controller = new AbortController();
    let timedOut = false;
    const timer = setTimeout(() => {
      if (signal?.aborted) return;
      timedOut = true;
      controller.abort();
    }, timeout);
    const onAbort = (): void => {
      clearTimeout(timer);
      controller.abort(signal?.reason);
    };
    signal?.addEventListener('abort', onAbort, { once: true });

    const fetchFn = this.config.fetch;
    try {
      const response = await fetchFn(url, { ...init, signal: controller.signal });
      const text = await response.text();
      return { response, body: parseBody(text) };
    } catch (error) {
      if (signal?.aborted) throw new DartNodeAbortError(undefined, { cause: signal.reason });
      if (timedOut) throw new DartNodeTimeoutError(timeout, { cause: error });
      throw error;
    } finally {
      clearTimeout(timer);
      signal?.removeEventListener('abort', onAbort);
    }
  }

  private isRetryable(error: DartNodeAPIError, httpOk: boolean, idempotent: boolean): boolean {
    if (error instanceof RateLimitError) return true;
    // Envelope failures delivered with HTTP 2xx are deliberate application
    // responses (e.g. "No Route Found"), not transient faults.
    if (httpOk) return false;
    return (
      RETRYABLE_STATUSES.has(error.status) && (idempotent || this.config.retry.retryNonIdempotent)
    );
  }

  /** Returns the delay before retrying, or `undefined` if the wait would be too long. */
  private retryDelay(error: DartNodeAPIError, attempt: number): number | undefined {
    if (error instanceof RateLimitError) {
      const now = Date.now();
      const fromReset = error.rateLimit?.resetAt
        ? error.rateLimit.resetAt.getTime() - now
        : undefined;
      const fromHeader = parseRetryAfter(error.headers.get('retry-after'), now);
      const wait =
        fromHeader !== undefined && fromReset !== undefined
          ? Math.max(fromHeader, fromReset)
          : (fromHeader ?? fromReset);
      if (wait === undefined) return computeBackoff(attempt, this.config.retry, this.random);
      if (wait > this.config.retry.maxRateLimitWaitMs) return undefined;
      return Math.max(0, wait) + 250;
    }
    return computeBackoff(attempt, this.config.retry, this.random);
  }

  private emitRetry(event: RequestEvent, delayMs: number, error: DartNodeError): void {
    this.config.hooks.onRetry?.({ ...event, delayMs, error });
    this.config.logger?.warn(`Retrying ${event.method} ${event.url} in ${delayMs}ms`, {
      attempt: event.attempt,
      error: error.message,
    });
  }
}

interface ParsedBody {
  value: unknown;
  /** `true` if the body was empty or valid JSON. */
  jsonValid: boolean;
}

function stripUndefined<T extends object>(obj: T): { [K in keyof T]?: Exclude<T[K], undefined> } {
  return Object.fromEntries(Object.entries(obj).filter(([, v]) => v !== undefined)) as {
    [K in keyof T]?: Exclude<T[K], undefined>;
  };
}

function parseBody(text: string): ParsedBody {
  if (text.trim() === '') return { value: undefined, jsonValid: true };
  try {
    return { value: JSON.parse(text) as unknown, jsonValid: true };
  } catch {
    return { value: text, jsonValid: false };
  }
}

function unwrapData(body: unknown): unknown {
  if (body === undefined) return null;
  if (isPlainObject(body) && 'data' in body) return body.data;
  return body;
}

/**
 * Extracts an error message. Supports the documented shape
 * (`{"success":false,"message":"..."}`), the shape observed from the live API
 * (`{"success":false,"data":{"error":"...","code":500}}`) and RFC 6749 OAuth
 * errors (`{"error":"...","error_description":"..."}`).
 */
export function extractErrorMessage(body: unknown, status: number): string {
  if (typeof body === 'string' && body.trim() !== '') return body.trim().slice(0, 500);
  if (isPlainObject(body)) {
    const data = isPlainObject(body.data) ? body.data : undefined;
    const candidates = [
      body.message,
      data?.error,
      data?.message,
      body.error_description,
      body.error,
    ];
    for (const candidate of candidates) {
      if (typeof candidate === 'string' && candidate.trim() !== '') return candidate;
    }
  }
  return `Request failed with status ${status}`;
}

export function extractErrorCode(body: unknown): number | string | undefined {
  if (!isPlainObject(body)) return undefined;
  const data = isPlainObject(body.data) ? body.data : undefined;
  const code = data?.code ?? body.code;
  return typeof code === 'number' || typeof code === 'string' ? code : undefined;
}

function toTransportError(error: unknown, timeout: number): DartNodeError {
  if (error instanceof DartNodeError) return error;
  if (error instanceof Error && error.name === 'TimeoutError') {
    return new DartNodeTimeoutError(timeout, { cause: error });
  }
  const message = error instanceof Error ? error.message : String(error);
  return new DartNodeConnectionError(`Connection error: ${message}`, { cause: error });
}

function redactHeaders(headers: Headers): Record<string, string> {
  const out: Record<string, string> = {};
  headers.forEach((value, key) => {
    out[key] =
      key === 'authorization' ? `Bearer ${redactToken(value.replace(/^Bearer\s+/i, ''))}` : value;
  });
  return out;
}
