import { DartNodeConfigError, DartNodeRateLimitThrottleError } from './errors.js';
import { sleep } from './utils.js';

/**
 * Rate-limit categories documented by DartNode ("Limits by Endpoint Type").
 *
 * | Category  | Limit       | Examples                          |
 * |-----------|-------------|-----------------------------------|
 * | `read`    | 120 req/min | GET endpoints (list, detail)      |
 * | `power`   | 30 req/min  | Start, stop, restart, reset       |
 * | `console` | 10 req/min  | VNC session creation              |
 * | `write`   | 5 req/min   | Deploy, reinstall, config changes |
 */
export type RateLimitCategory = 'read' | 'power' | 'console' | 'write';

/** Documented per-token limits, in requests per minute. */
export const DOCUMENTED_RATE_LIMITS: Readonly<Record<RateLimitCategory, number>> = Object.freeze({
  read: 120,
  power: 30,
  console: 10,
  write: 5,
});

const WINDOW_MS = 60_000;

/** Parsed `X-RateLimit-*` response headers. */
export interface RateLimitInfo {
  /** `X-RateLimit-Limit` – maximum requests per window. */
  limit: number | undefined;
  /** `X-RateLimit-Remaining` – remaining requests in the current window. */
  remaining: number | undefined;
  /** `X-RateLimit-Reset` – raw Unix timestamp (seconds) when the window resets. */
  reset: number | undefined;
  /** `reset` converted to a `Date`. */
  resetAt: Date | undefined;
}

export type RateLimitStrategy = 'wait' | 'throw' | 'off';

export interface RateLimitOptions {
  /**
   * What to do when the client knows a request would exceed the limit:
   * - `"wait"` (default): delay the request until the window resets.
   * - `"throw"`: throw {@link DartNodeRateLimitThrottleError} immediately.
   * - `"off"`: never throttle client-side (429s may still be retried).
   */
  strategy?: RateLimitStrategy | undefined;
  /**
   * Additionally enforce the documented per-category limits with a local
   * sliding window (useful for bursty automation; approximate when the same
   * token is used by multiple processes). Default: `false`.
   */
  enforceDocumentedLimits?: boolean | undefined;
  /** Override local per-category limits (requests per minute). */
  limits?: Partial<Record<RateLimitCategory, number>> | undefined;
  /** Maximum time to wait for a slot before throwing. Default: 60 000 ms. */
  maxWaitMs?: number | undefined;
}

/** Parses `X-RateLimit-*` headers. Returns `undefined` if none are present. */
export function parseRateLimitHeaders(headers: Headers): RateLimitInfo | undefined {
  const limit = toNumber(headers.get('x-ratelimit-limit'));
  const remaining = toNumber(headers.get('x-ratelimit-remaining'));
  const reset = toNumber(headers.get('x-ratelimit-reset'));
  if (limit === undefined && remaining === undefined && reset === undefined) return undefined;
  return { limit, remaining, reset, resetAt: reset === undefined ? undefined : resetToDate(reset) };
}

function toNumber(value: string | null): number | undefined {
  if (value === null || value.trim() === '') return undefined;
  const n = Number(value);
  return Number.isFinite(n) ? n : undefined;
}

/**
 * The API documents `X-RateLimit-Reset` as a Unix timestamp in seconds. We
 * defensively accept millisecond timestamps as well.
 */
function resetToDate(reset: number): Date {
  return new Date(reset > 1e12 ? reset : reset * 1000);
}

interface CategoryState {
  info: RateLimitInfo | undefined;
  /** Optimistic local copy of `remaining`, decremented per request. */
  remaining: number | undefined;
  resetAtMs: number | undefined;
  /** Timestamps of requests sent in the current local window. */
  sent: number[];
}

/**
 * Tracks rate-limit state per category and throttles outgoing requests.
 * One instance is shared by all resources of a client.
 */
export class RateLimiter {
  private readonly strategy: RateLimitStrategy;
  private readonly enforceDocumented: boolean;
  private readonly limits: Record<RateLimitCategory, number>;
  private readonly maxWaitMs: number;
  private readonly states = new Map<RateLimitCategory, CategoryState>();
  private readonly now: () => number;

  constructor(options: RateLimitOptions = {}, now: () => number = Date.now) {
    this.strategy = options.strategy ?? 'wait';
    this.enforceDocumented = options.enforceDocumentedLimits ?? false;
    this.limits = { ...DOCUMENTED_RATE_LIMITS, ...options.limits };
    for (const [category, limit] of Object.entries(this.limits)) {
      if (typeof limit !== 'number' || !Number.isFinite(limit) || limit < 1) {
        throw new DartNodeConfigError(
          `Rate limit for "${category}" must be a positive finite number.`,
        );
      }
    }
    const maxWaitMs = options.maxWaitMs ?? 60_000;
    if (typeof maxWaitMs !== 'number' || !Number.isFinite(maxWaitMs) || maxWaitMs < 0) {
      throw new DartNodeConfigError('`rateLimit.maxWaitMs` must be a non-negative finite number.');
    }
    this.maxWaitMs = maxWaitMs;
    this.now = now;
  }

  /** Latest rate-limit headers observed for a category. */
  getInfo(category: RateLimitCategory): RateLimitInfo | undefined {
    return this.states.get(category)?.info;
  }

  /** Snapshot of all observed rate-limit headers, keyed by category. */
  snapshot(): Partial<Record<RateLimitCategory, RateLimitInfo>> {
    const out: Partial<Record<RateLimitCategory, RateLimitInfo>> = {};
    for (const [category, state] of this.states) {
      if (state.info) out[category] = state.info;
    }
    return out;
  }

  /**
   * Computes how long (ms) a request in `category` must wait before it can be
   * sent. Returns 0 if it may be sent immediately.
   */
  computeDelay(category: RateLimitCategory): number {
    if (this.strategy === 'off') return 0;
    const state = this.state(category);
    const now = this.now();
    let delay = 0;

    if (state.resetAtMs !== undefined && state.resetAtMs <= now) {
      // Window has rolled over; forget stale server-side counters.
      state.remaining = undefined;
      state.resetAtMs = undefined;
    }
    if (state.remaining !== undefined && state.remaining <= 0 && state.resetAtMs !== undefined) {
      delay = Math.max(delay, state.resetAtMs - now);
    }

    if (this.enforceDocumented) {
      state.sent = state.sent.filter((t) => now - t < WINDOW_MS);
      const limit = this.limits[category];
      if (state.sent.length >= limit) {
        const oldest = state.sent[state.sent.length - limit] ?? now;
        delay = Math.max(delay, oldest + WINDOW_MS - now);
      }
    }
    return Math.max(0, delay);
  }

  /** Waits (or throws) until a request in `category` may be sent, then reserves a slot. */
  async acquire(category: RateLimitCategory, signal?: AbortSignal): Promise<void> {
    for (;;) {
      const delay = this.computeDelay(category);
      if (delay <= 0) break;
      const retryAt = this.now() + delay;
      if (this.strategy === 'throw' || delay > this.maxWaitMs) {
        throw new DartNodeRateLimitThrottleError(category, retryAt);
      }
      await sleep(delay, signal);
    }
    const state = this.state(category);
    if (this.strategy !== 'off') {
      if (state.remaining !== undefined) state.remaining -= 1;
      if (this.enforceDocumented) state.sent.push(this.now());
    }
  }

  /**
   * Records rate-limit headers from a response without letting stale or
   * out-of-order concurrent responses regress the window or inflate remaining.
   */
  update(category: RateLimitCategory, info: RateLimitInfo | undefined): void {
    if (!info) return;
    const state = this.state(category);
    const incomingResetMs = info.resetAt?.getTime();

    // Ignore responses belonging to an older window than we already know about.
    if (
      incomingResetMs !== undefined &&
      state.resetAtMs !== undefined &&
      incomingResetMs < state.resetAtMs
    ) {
      return;
    }

    state.info = info;

    if (
      incomingResetMs !== undefined &&
      (state.resetAtMs === undefined || incomingResetMs > state.resetAtMs)
    ) {
      // Advanced into a newer window: trust the server's new counter.
      state.resetAtMs = incomingResetMs;
      if (info.remaining !== undefined) state.remaining = info.remaining;
      return;
    }

    // Same window (or no reset header): never regress remaining upward while
    // concurrent requests may already have reserved slots.
    if (info.remaining !== undefined) {
      state.remaining =
        state.remaining === undefined ? info.remaining : Math.min(state.remaining, info.remaining);
    }
  }

  private state(category: RateLimitCategory): CategoryState {
    let state = this.states.get(category);
    if (!state) {
      state = { info: undefined, remaining: undefined, resetAtMs: undefined, sent: [] };
      this.states.set(category, state);
    }
    return state;
  }
}
