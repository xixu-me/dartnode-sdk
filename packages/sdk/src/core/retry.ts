/** Retry/backoff configuration. */
export interface RetryOptions {
  /** Maximum number of retries after the initial attempt. Default: 2. */
  maxRetries?: number | undefined;
  /** Base delay for exponential backoff. Default: 500 ms. */
  initialDelayMs?: number | undefined;
  /** Upper bound for a single backoff delay. Default: 8 000 ms. */
  maxDelayMs?: number | undefined;
  /**
   * Longest wait honoured for a `429` before giving up and throwing
   * {@link RateLimitError}. Default: 60 000 ms.
   */
  maxRateLimitWaitMs?: number | undefined;
  /**
   * Retry non-idempotent requests (POST/PATCH) on network errors, timeouts and
   * 5xx responses. Defaults to `false`, because DartNode write operations such
   * as `POST /v1/deploy` charge account credit and could be duplicated.
   * 429 responses are always safe to retry because the request was rejected.
   */
  retryNonIdempotent?: boolean | undefined;
}

export interface ResolvedRetryOptions {
  maxRetries: number;
  initialDelayMs: number;
  maxDelayMs: number;
  maxRateLimitWaitMs: number;
  retryNonIdempotent: boolean;
}

export const DEFAULT_RETRY_OPTIONS: Readonly<ResolvedRetryOptions> = Object.freeze({
  maxRetries: 2,
  initialDelayMs: 500,
  maxDelayMs: 8_000,
  maxRateLimitWaitMs: 60_000,
  retryNonIdempotent: false,
});

/** HTTP statuses that indicate a transient failure. */
export const RETRYABLE_STATUSES: ReadonlySet<number> = new Set([408, 500, 502, 503, 504]);

const IDEMPOTENT_METHODS: ReadonlySet<string> = new Set([
  'GET',
  'HEAD',
  'OPTIONS',
  'PUT',
  'DELETE',
]);

export function isIdempotentMethod(method: string): boolean {
  return IDEMPOTENT_METHODS.has(method.toUpperCase());
}

/**
 * Exponential backoff with "full jitter":
 * `random(0, min(maxDelay, initialDelay * 2^attempt))`, floored at 10% of the
 * computed cap so retries are never instantaneous.
 */
export function computeBackoff(
  attempt: number,
  options: Pick<ResolvedRetryOptions, 'initialDelayMs' | 'maxDelayMs'>,
  random: () => number = Math.random,
): number {
  const cap = Math.min(options.maxDelayMs, options.initialDelayMs * 2 ** attempt);
  return Math.round(cap * 0.1 + random() * cap * 0.9);
}

/** Parses a standard `Retry-After` header (seconds or HTTP-date) into ms. */
export function parseRetryAfter(
  value: string | null,
  now: number = Date.now(),
): number | undefined {
  if (!value) return undefined;
  const trimmed = value.trim();
  if (trimmed === '') return undefined;
  const seconds = Number(trimmed);
  if (Number.isFinite(seconds)) return Math.max(0, seconds * 1000);
  const date = Date.parse(trimmed);
  return Number.isNaN(date) ? undefined : Math.max(0, date - now);
}
