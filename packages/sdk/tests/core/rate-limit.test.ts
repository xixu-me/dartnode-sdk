import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  DartNodeAbortError,
  DartNodeConfigError,
  DartNodeRateLimitThrottleError,
  DOCUMENTED_RATE_LIMITS,
  parseRateLimitHeaders,
  RateLimiter,
} from '../../src/index.js';

describe('RateLimiter', () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it('parses X-RateLimit-* headers (seconds, ms, and ignores non-numeric values)', () => {
    const headers = new Headers({
      'X-RateLimit-Limit': '30',
      'X-RateLimit-Remaining': '29',
      'X-RateLimit-Reset': '1700000060',
    });
    expect(parseRateLimitHeaders(headers)).toEqual({
      limit: 30,
      remaining: 29,
      reset: 1700000060,
      resetAt: new Date(1700000060 * 1000),
    });

    const msHeaders = new Headers({ 'X-RateLimit-Reset': '1700000060000' });
    expect(parseRateLimitHeaders(msHeaders)?.resetAt).toEqual(new Date(1700000060000));

    const badHeaders = new Headers({
      'X-RateLimit-Limit': 'abc',
      'X-RateLimit-Remaining': ' ',
      'X-RateLimit-Reset': 'NaN',
    });
    expect(parseRateLimitHeaders(badHeaders)).toBeUndefined();
    expect(parseRateLimitHeaders(new Headers())).toBeUndefined();
  });

  it('validates custom limits and maxWaitMs configuration', () => {
    expect(() => new RateLimiter({ limits: { write: 0 } })).toThrow(DartNodeConfigError);
    expect(() => new RateLimiter({ limits: { read: -5 } })).toThrow(DartNodeConfigError);
    expect(() => new RateLimiter({ maxWaitMs: -1 })).toThrow(DartNodeConfigError);
  });

  it('throws DartNodeRateLimitThrottleError in "throw" mode when remaining is 0', async () => {
    let now = 1_700_000_000_000;
    const limiter = new RateLimiter({ strategy: 'throw' }, () => now);

    limiter.update('write', {
      limit: 5,
      remaining: 0,
      reset: 1_700_000_030,
      resetAt: new Date(1_700_000_030_000),
    });

    expect(limiter.computeDelay('write')).toBe(30_000);
    await expect(limiter.acquire('write')).rejects.toBeInstanceOf(DartNodeRateLimitThrottleError);

    // Once window resets, acquire succeeds again
    now = 1_700_000_031_000;
    expect(limiter.computeDelay('write')).toBe(0);
    await expect(limiter.acquire('write')).resolves.toBeUndefined();
  });

  it('waits until window reset in "wait" mode and supports AbortSignal (fake timers)', async () => {
    vi.useFakeTimers();
    const base = 1_700_000_000_000;
    vi.setSystemTime(base);

    const limiter = new RateLimiter({ strategy: 'wait', maxWaitMs: 5_000 }, () => Date.now());
    const resetMs = base + 500;
    limiter.update('console', {
      limit: 10,
      remaining: 0,
      reset: resetMs,
      resetAt: new Date(resetMs),
    });

    let resolved = false;
    const waitPromise = limiter.acquire('console').then(() => {
      resolved = true;
    });
    await vi.advanceTimersByTimeAsync(400);
    expect(resolved).toBe(false);
    await vi.advanceTimersByTimeAsync(150);
    await waitPromise;
    expect(resolved).toBe(true);

    // AbortSignal cancels an in-flight wait
    limiter.update('console', {
      limit: 10,
      remaining: 0,
      reset: Date.now() + 2_000,
      resetAt: new Date(Date.now() + 2_000),
    });
    const ac = new AbortController();
    const abortedWait = limiter.acquire('console', ac.signal);
    const assertion = expect(abortedWait).rejects.toBeInstanceOf(DartNodeAbortError);
    ac.abort();
    await assertion;
  });

  it('throws when delay exceeds maxWaitMs', async () => {
    const now = 1_700_000_000_000;
    const limiter = new RateLimiter({ strategy: 'wait', maxWaitMs: 5_000 }, () => now);
    limiter.update('power', {
      limit: 30,
      remaining: 0,
      reset: 1_700_000_020,
      resetAt: new Date(1_700_000_020_000),
    });

    await expect(limiter.acquire('power')).rejects.toBeInstanceOf(DartNodeRateLimitThrottleError);
  });

  it('enforces local sliding window when enforceDocumentedLimits is true and honours custom limits', async () => {
    let now = 1_700_000_000_000;
    const limiter = new RateLimiter(
      { strategy: 'throw', enforceDocumentedLimits: true, limits: { write: 3 } },
      () => now,
    );

    expect(DOCUMENTED_RATE_LIMITS).toEqual({ read: 120, power: 30, console: 10, write: 5 });

    for (let i = 0; i < 3; i++) {
      await limiter.acquire('write');
    }
    expect(limiter.computeDelay('write')).toBe(60_000);
    await expect(limiter.acquire('write')).rejects.toBeInstanceOf(DartNodeRateLimitThrottleError);

    now += 60_000;
    await expect(limiter.acquire('write')).resolves.toBeUndefined();
  });

  it('does not regress remaining upward or rewind reset window under out-of-order concurrent updates', async () => {
    const now = 1_700_000_000_000;
    const limiter = new RateLimiter({ strategy: 'throw' }, () => now);

    // Initial server header: 5 remaining, resets at +30s
    limiter.update('read', {
      limit: 120,
      remaining: 5,
      reset: 1_700_000_030,
      resetAt: new Date(1_700_000_030_000),
    });

    // 3 concurrent requests reserve slots -> optimistic remaining becomes 2
    await limiter.acquire('read');
    await limiter.acquire('read');
    await limiter.acquire('read');

    // First response arrives reporting remaining=4 for the same window -> must NOT overwrite 2 upward to 4
    limiter.update('read', {
      limit: 120,
      remaining: 4,
      reset: 1_700_000_030,
      resetAt: new Date(1_700_000_030_000),
    });

    // 2 more requests exhaust the remaining 2 slots
    await limiter.acquire('read');
    await limiter.acquire('read');
    await expect(limiter.acquire('read')).rejects.toBeInstanceOf(DartNodeRateLimitThrottleError);

    // Late response from an OLDER window is ignored
    limiter.update('read', {
      limit: 120,
      remaining: 100,
      reset: 1_700_000_010,
      resetAt: new Date(1_700_000_010_000),
    });
    expect(limiter.getInfo('read')?.reset).toBe(1_700_000_030);
  });

  it('never throttles when strategy is "off" and records snapshot', async () => {
    const limiter = new RateLimiter({ strategy: 'off' });
    const info = {
      limit: 120,
      remaining: 0,
      reset: 9_999_999_999,
      resetAt: new Date(9_999_999_999_000),
    };
    limiter.update('read', info);
    expect(limiter.computeDelay('read')).toBe(0);
    await expect(limiter.acquire('read')).resolves.toBeUndefined();
    expect(limiter.getInfo('read')).toEqual(info);
    expect(limiter.snapshot()).toEqual({ read: info });
  });
});
