import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  AuthenticationError,
  BadRequestError,
  ConflictError,
  DartNode,
  DartNodeAbortError,
  DartNodeAPIError,
  DartNodeConfigError,
  DartNodeConnectionError,
  DartNodeError,
  DartNodeTimeoutError,
  DartNodeValidationError,
  HttpClient,
  InternalServerError,
  NotFoundError,
  PaymentRequiredError,
  PermissionDeniedError,
  RateLimitError,
  StaticTokenProvider,
  type FetchLike,
  type TokenProvider,
} from '../../src/index.js';
import { parseRetryAfter } from '../../src/core/retry.js';
import { createMockFetch, errorResponse, jsonResponse, successResponse } from '../helpers.js';

describe('HttpClient', () => {
  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it('sends Bearer token, JSON headers, User-Agent, and unwraps envelope', async () => {
    const { fetch, calls } = createMockFetch([
      successResponse(
        { id: 1, first_name: 'John' },
        {
          headers: {
            'X-RateLimit-Limit': '120',
            'X-RateLimit-Remaining': '119',
            'X-RateLimit-Reset': '1700000060',
          },
        },
      ),
    ]);

    const client = new DartNode({ apiKey: 'dnt_secret_123456', fetch });
    const res = await client.account.get().withResponse();

    expect(res.data).toEqual({ id: 1, first_name: 'John' });
    expect(res.status).toBe(200);
    expect(res.attempts).toBe(1);
    expect(res.rateLimit).toEqual({
      limit: 120,
      remaining: 119,
      reset: 1700000060,
      resetAt: new Date(1700000060 * 1000),
    });

    expect(calls).toHaveLength(1);
    expect(calls[0]!.url).toBe('https://api.dartnode.net/v1/account');
    expect(calls[0]!.headers.get('authorization')).toBe('Bearer dnt_secret_123456');
    expect(calls[0]!.headers.get('accept')).toBe('application/json');
    expect(calls[0]!.headers.get('user-agent')).toMatch(/^dartnode-sdk-typescript\//);
  });

  it('invokes fetch without binding `this` to internal config (browser/Edge WebIDL safety)', async () => {
    const originalFetch = globalThis.fetch;
    let receiverWasGlobal = false;
    let receiverWasUndefined = false;
    const strictFetch = function (this: unknown) {
      receiverWasGlobal = this === globalThis;
      receiverWasUndefined = this === undefined;
      return Promise.resolve(successResponse({ ok: true }));
    };

    try {
      // Case 1: globalThis.fetch receives globalThis as `this`
      globalThis.fetch = strictFetch as unknown as typeof globalThis.fetch;
      const client1 = new DartNode({ apiKey: 'dnt_test' });
      await client1.account.get();
      expect(receiverWasGlobal).toBe(true);

      // Case 2: custom fetch receives undefined as `this` (never `this.config`)
      const client2 = new DartNode({
        apiKey: 'dnt_test',
        fetch: strictFetch as unknown as FetchLike,
      });
      await client2.account.get();
      expect(receiverWasUndefined).toBe(true);
    } finally {
      globalThis.fetch = originalFetch;
    }
  });

  it('supports APIPromise.map, .catch(), and .finally()', async () => {
    const { fetch } = createMockFetch([
      successResponse({ id: 7, email: 'a@b.com' }),
      errorResponse('nope', 404),
    ]);
    const client = new DartNode({ apiKey: 'dnt_test_token', fetch, maxRetries: 0 });

    const finallySpy = vi.fn();
    const email = await client.account
      .get()
      .map((acc) => acc.email)
      .finally(finallySpy);
    expect(email).toBe('a@b.com');
    expect(finallySpy).toHaveBeenCalledTimes(1);

    const caught = await client.account.get().catch((err: unknown) => err);
    expect(caught).toBeInstanceOf(NotFoundError);
  });

  it('handles 204 empty responses, unwrapped JSON, and rejects corrupt 2xx JSON', async () => {
    const { fetch } = createMockFetch([
      new Response(null, { status: 204 }),
      jsonResponse({ rawField: 42 }, { status: 200 }),
      new Response('<html>WAF challenge</html>', {
        status: 200,
        headers: { 'Content-Type': 'text/html' },
      }),
    ]);

    const client = new DartNode({ apiKey: 'dnt_test', fetch, maxRetries: 0 });
    expect(await client.request('DELETE', '/network/ips/192.0.2.1/rdns')).toBeNull();
    expect(await client.request<{ rawField: number }>('GET', '/unwrapped')).toEqual({
      rawField: 42,
    });
    await expect(client.account.get()).rejects.toSatisfy(
      (err: unknown) => err instanceof DartNodeAPIError && /invalid JSON/i.test(err.message),
    );
  });

  it('prevents SSRF and path traversal in joinURL and merges query strings without double ?', async () => {
    const { fetch, calls } = createMockFetch([successResponse({ ok: true })]);
    const client = new DartNode({ apiKey: 'dnt_test', fetch });

    await expect(client.request('GET', 'https://attacker.example/steal')).rejects.toBeInstanceOf(
      DartNodeValidationError,
    );
    await expect(client.request('GET', '//attacker.example/steal')).rejects.toBeInstanceOf(
      DartNodeValidationError,
    );
    await expect(client.request('GET', '../../admin/secret')).rejects.toBeInstanceOf(
      DartNodeValidationError,
    );
    expect(calls).toHaveLength(0);

    await client.request('GET', '/compute?status=active', { query: { page: 2 } });
    expect(calls[0]!.url).toBe('https://api.dartnode.net/v1/compute?status=active&page=2');
  });

  it.each([
    [400, BadRequestError],
    [401, AuthenticationError],
    [402, PaymentRequiredError],
    [403, PermissionDeniedError],
    [404, NotFoundError],
    [409, ConflictError],
    [429, RateLimitError],
    [500, InternalServerError],
    [503, InternalServerError],
    [418, DartNodeAPIError],
  ] as const)('maps HTTP %i to %s', async (status, ErrorClass) => {
    const { fetch } = createMockFetch([errorResponse(`err ${status}`, status)]);
    const client = new DartNode({ apiKey: 'dnt_test', fetch, maxRetries: 0 });

    await expect(client.account.get()).rejects.toBeInstanceOf(ErrorClass);
  });

  it('maps live API HTTP 200 success:false "Invalid Authentication" to AuthenticationError', async () => {
    const { fetch } = createMockFetch([
      jsonResponse(
        { success: false, data: { error: 'Invalid Authentication', code: 500 } },
        { status: 200 },
      ),
    ]);
    const client = new DartNode({ apiKey: 'dnt_bad', fetch, maxRetries: 2 });

    await expect(client.account.get()).rejects.toSatisfy((err: unknown) => {
      return (
        err instanceof AuthenticationError &&
        err.status === 200 &&
        err.code === 500 &&
        err.message === 'Invalid Authentication'
      );
    });
  });

  it('maps HTTP 200 success:false with data.code=400 to BadRequestError without retrying', async () => {
    const { fetch, calls } = createMockFetch([
      jsonResponse(
        { success: false, data: { error: 'Invalid or expired refresh token', code: 400 } },
        { status: 200 },
      ),
    ]);
    const client = new DartNode({ apiKey: 'dnt_test', fetch, maxRetries: 2 });

    await expect(client.account.get()).rejects.toBeInstanceOf(BadRequestError);
    expect(calls).toHaveLength(1);
  });

  it('does not retry HTTP 200 success:false with data.code=500 (deliberate API error)', async () => {
    const { fetch, calls } = createMockFetch([
      jsonResponse(
        { success: false, data: { error: 'No Route Found', code: 500 } },
        { status: 200 },
      ),
    ]);
    const client = new DartNode({ apiKey: 'dnt_test', fetch, maxRetries: 2 });

    await expect(client.account.get()).rejects.toBeInstanceOf(InternalServerError);
    expect(calls).toHaveLength(1);
  });

  it('handles non-JSON error responses gracefully', async () => {
    const { fetch } = createMockFetch([
      new Response('Bad Gateway HTML', { status: 502, headers: { 'Content-Type': 'text/plain' } }),
    ]);
    const client = new DartNode({ apiKey: 'dnt_test', fetch, maxRetries: 0 });

    await expect(client.account.get()).rejects.toSatisfy((err: unknown) => {
      return (
        err instanceof InternalServerError &&
        err.message === 'Bad Gateway HTML' &&
        err.status === 502
      );
    });
  });

  it('retries idempotent GET on 500 and network errors, then succeeds (fake timers)', async () => {
    vi.useFakeTimers();
    const { fetch, calls } = createMockFetch([
      new TypeError('ECONNRESET'),
      errorResponse('Server error', 500),
      successResponse({ id: 9 }),
    ]);

    const onRetry = vi.fn();
    const client = new DartNode({
      apiKey: 'dnt_test',
      fetch,
      retry: { maxRetries: 2, initialDelayMs: 100, maxDelayMs: 500 },
      hooks: { onRetry },
    });

    const promise = client.account.get().withResponse();
    await vi.runAllTimersAsync();
    const res = await promise;

    expect(res.data).toEqual({ id: 9 });
    expect(res.attempts).toBe(3);
    expect(calls).toHaveLength(3);
    expect(onRetry).toHaveBeenCalledTimes(2);
    expect(onRetry.mock.calls[0]![0].error).toBeInstanceOf(DartNodeConnectionError);
    expect(onRetry.mock.calls[1]![0].error).toBeInstanceOf(InternalServerError);
  });

  it('respects retryNonIdempotent and per-request idempotent override', async () => {
    vi.useFakeTimers();

    // Default: POST is not retried on 500
    const mock1 = createMockFetch([
      errorResponse('Internal error', 500),
      successResponse({ action: 'shutdown', message: 'ok' }),
    ]);
    const client1 = new DartNode({
      apiKey: 'dnt_test',
      fetch: mock1.fetch,
      retry: { maxRetries: 2, initialDelayMs: 10 },
    });
    await expect(client1.compute.power(123, { action: 'shutdown' })).rejects.toBeInstanceOf(
      InternalServerError,
    );
    expect(mock1.calls).toHaveLength(1);

    // Per-request idempotent: true enables retry
    const mock2 = createMockFetch([
      errorResponse('Internal error', 500),
      successResponse({ action: 'shutdown', message: 'ok' }),
    ]);
    const client2 = new DartNode({
      apiKey: 'dnt_test',
      fetch: mock2.fetch,
      retry: { maxRetries: 2, initialDelayMs: 10 },
    });
    const p2 = client2.compute.power(123, { action: 'shutdown' }, { idempotent: true });
    await vi.runAllTimersAsync();
    expect((await p2).message).toBe('ok');
    expect(mock2.calls).toHaveLength(2);

    // Client-wide retryNonIdempotent: true enables retry
    const mock3 = createMockFetch([
      errorResponse('Internal error', 500),
      successResponse({ action: 'shutdown', message: 'ok' }),
    ]);
    const client3 = new DartNode({
      apiKey: 'dnt_test',
      fetch: mock3.fetch,
      retry: { maxRetries: 2, initialDelayMs: 10, retryNonIdempotent: true },
    });
    const p3 = client3.compute.power(123, { action: 'shutdown' });
    await vi.runAllTimersAsync();
    expect((await p3).message).toBe('ok');
    expect(mock3.calls).toHaveLength(2);
  });

  it('retries non-idempotent POST on 429 even when rateLimit strategy is "throw" and honours Retry-After / Reset', async () => {
    vi.useFakeTimers();
    const nowSec = Math.floor(Date.now() / 1000);
    const { fetch, calls } = createMockFetch([
      errorResponse('Rate limit exceeded', 429, {
        'Retry-After': '1',
        'X-RateLimit-Limit': '30',
        'X-RateLimit-Remaining': '0',
        'X-RateLimit-Reset': String(nowSec + 2),
      }),
      successResponse({ action: 'shutdown', message: 'Shutdown signal sent' }),
    ]);

    const onRetry = vi.fn();
    const client = new DartNode({
      apiKey: 'dnt_test',
      fetch,
      rateLimit: { strategy: 'throw' },
      retry: { maxRetries: 2, initialDelayMs: 50, maxRateLimitWaitMs: 10_000 },
      hooks: { onRetry },
    });

    const promise = client.compute.shutdown(123);
    await vi.runAllTimersAsync();
    const result = await promise;

    expect(result.message).toBe('Shutdown signal sent');
    expect(calls).toHaveLength(2);
    // Waited for max(Retry-After=1s, X-RateLimit-Reset=2s) + 250ms buffer
    expect(onRetry.mock.calls[0]![0].delayMs).toBeGreaterThanOrEqual(1250);
  });

  it('falls back to exponential backoff on 429 when no Retry-After or X-RateLimit-Reset is present', async () => {
    vi.useFakeTimers();
    const { fetch, calls } = createMockFetch([
      errorResponse('Rate limit exceeded', 429),
      successResponse({ id: 1 }),
    ]);

    const client = new DartNode({
      apiKey: 'dnt_test',
      fetch,
      retry: { maxRetries: 1, initialDelayMs: 100 },
    });

    const p = client.account.get();
    await vi.runAllTimersAsync();
    expect(await p).toEqual({ id: 1 });
    expect(calls).toHaveLength(2);
  });

  it('parses Retry-After seconds, HTTP-date, and rejects whitespace/invalid values', () => {
    const now = Date.UTC(2026, 0, 1, 0, 0, 0);
    expect(parseRetryAfter('15', now)).toBe(15_000);
    expect(parseRetryAfter('Thu, 01 Jan 2026 00:00:30 GMT', now)).toBe(30_000);
    expect(parseRetryAfter('   ', now)).toBeUndefined();
    expect(parseRetryAfter('not-a-date', now)).toBeUndefined();
    expect(parseRetryAfter(null, now)).toBeUndefined();
  });

  it('does not retry 429 when reset wait exceeds maxRateLimitWaitMs', async () => {
    const futureReset = Math.floor(Date.now() / 1000) + 120;
    const { fetch, calls } = createMockFetch([
      errorResponse('Rate limit exceeded', 429, {
        'X-RateLimit-Limit': '5',
        'X-RateLimit-Remaining': '0',
        'X-RateLimit-Reset': String(futureReset),
      }),
    ]);

    const client = new DartNode({
      apiKey: 'dnt_test',
      fetch,
      retry: { maxRetries: 2, maxRateLimitWaitMs: 1000 },
    });

    await expect(client.account.get()).rejects.toSatisfy((err: unknown) => {
      return err instanceof RateLimitError && err.retryAt === futureReset * 1000;
    });
    expect(calls).toHaveLength(1);
  });

  it('throws DartNodeTimeoutError when a request exceeds timeout (fake timers)', async () => {
    vi.useFakeTimers();
    const fetch = vi.fn((_url: string, init: RequestInit) => {
      return new Promise<Response>((_resolve, reject) => {
        init.signal?.addEventListener('abort', () =>
          reject(new DOMException('Aborted', 'AbortError')),
        );
      });
    });

    const client = new DartNode({ apiKey: 'dnt_test', fetch, timeout: 100, maxRetries: 0 });
    const promise = client.account.get();
    const assertion = expect(promise).rejects.toBeInstanceOf(DartNodeTimeoutError);
    await vi.advanceTimersByTimeAsync(150);
    await assertion;
  });

  it('throws DartNodeAbortError immediately on pre-aborted signal, signal aborted during getToken, or during retry sleep', async () => {
    vi.useFakeTimers();

    // 1. Pre-aborted signal never invokes fetch
    const preAborted = new AbortController();
    preAborted.abort('already aborted');
    const fetchNever = vi.fn();
    const client1 = new DartNode({ apiKey: 'dnt_test', fetch: fetchNever });
    await expect(client1.account.get({ signal: preAborted.signal })).rejects.toBeInstanceOf(
      DartNodeAbortError,
    );
    expect(fetchNever).not.toHaveBeenCalled();

    // 2. Signal aborted while awaiting tokenProvider.getToken() never invokes fetch
    const midController = new AbortController();
    const provider: TokenProvider = {
      getToken: async () => {
        midController.abort('cancelled during token fetch');
        return 'dno_tok';
      },
    };
    const client2 = new DartNode({ tokenProvider: provider, fetch: fetchNever });
    await expect(client2.account.get({ signal: midController.signal })).rejects.toBeInstanceOf(
      DartNodeAbortError,
    );
    expect(fetchNever).not.toHaveBeenCalled();

    // 3. Signal aborted during retry backoff sleep cancels immediately without 2nd fetch
    const sleepController = new AbortController();
    const { fetch: retryFetch, calls } = createMockFetch([errorResponse('fail', 500)]);
    const client3 = new DartNode({
      apiKey: 'dnt_test',
      fetch: retryFetch,
      retry: { maxRetries: 2, initialDelayMs: 5_000 },
    });
    const p = client3.account.get({ signal: sleepController.signal });
    const assertion = expect(p).rejects.toBeInstanceOf(DartNodeAbortError);
    await vi.advanceTimersByTimeAsync(50);
    sleepController.abort('stop waiting');
    await assertion;
    expect(calls).toHaveLength(1);
  });

  it('invokes tokenProvider.onAuthenticationError once with failedToken, counts totalAttempts, and stops on 2nd 401', async () => {
    let currentToken = 'dno_expired_token';
    const provider: TokenProvider = {
      getToken: () => currentToken,
      onAuthenticationError: vi.fn(async () => {
        currentToken = 'dno_refreshed_token';
        return true;
      }),
    };

    const { fetch, calls } = createMockFetch([
      errorResponse('Expired token', 401),
      successResponse({ id: 42 }),
    ]);

    const onRequest = vi.fn();
    const client = new DartNode({
      tokenProvider: provider,
      fetch,
      maxRetries: 0,
      hooks: { onRequest },
    });
    const res = await client.account.get().withResponse();

    expect(res.data).toEqual({ id: 42 });
    expect(res.attempts).toBe(2);
    expect(onRequest.mock.calls.map((c) => c[0].attempt)).toEqual([1, 2]);
    expect(provider.onAuthenticationError).toHaveBeenCalledTimes(1);
    expect(provider.onAuthenticationError).toHaveBeenCalledWith('dno_expired_token');
    expect(calls[0]!.headers.get('authorization')).toBe('Bearer dno_expired_token');
    expect(calls[1]!.headers.get('authorization')).toBe('Bearer dno_refreshed_token');

    // Second 401 after auth retry does NOT loop
    const mock2 = createMockFetch([
      errorResponse('Expired', 401),
      errorResponse('Still invalid', 401),
    ]);
    const provider2: TokenProvider = {
      getToken: () => 'dno_tok',
      onAuthenticationError: vi.fn(async () => true),
    };
    const client2 = new DartNode({ tokenProvider: provider2, fetch: mock2.fetch, maxRetries: 0 });
    await expect(client2.account.get()).rejects.toBeInstanceOf(AuthenticationError);
    expect(provider2.onAuthenticationError).toHaveBeenCalledTimes(1);
    expect(mock2.calls).toHaveLength(2);
  });

  it('redacts Authorization tokens in hooks and merges extraQuery / extraBody / defaultHeaders', async () => {
    const { fetch, calls } = createMockFetch([successResponse({ ok: true })]);
    const onRequest = vi.fn();
    const onResponse = vi.fn();
    const logger = { debug: vi.fn(), warn: vi.fn() };

    const client = new DartNode({
      apiKey: 'dnt_super_secret_token_9999',
      fetch,
      defaultHeaders: { 'X-App': 'my-cli' },
      hooks: { onRequest, onResponse },
      logger,
    });

    await client.compute.updateHostname(
      5,
      { hostname: 'box-1' },
      {
        extraQuery: { dry_run: true },
        extraBody: { notes: 'migration' },
        headers: { 'X-Custom': '1' },
      },
    );

    expect(calls[0]!.url).toBe('https://api.dartnode.net/v1/compute/5/hostname?dry_run=1');
    expect(calls[0]!.json).toEqual({ hostname: 'box-1', notes: 'migration' });
    expect(calls[0]!.headers.get('x-app')).toBe('my-cli');
    expect(calls[0]!.headers.get('x-custom')).toBe('1');
    expect(onRequest.mock.calls[0]![0].headers.authorization).toBe('Bearer dnt_…9999');
    expect(onResponse).toHaveBeenCalledTimes(1);
    expect(logger.debug).toHaveBeenCalled();
  });

  it('validates HttpClient constructor and per-request numeric configuration', async () => {
    const stubFetch = vi.fn();
    const tp = new StaticTokenProvider('dnt_x');
    expect(() => new HttpClient({ timeout: 0, fetch: stubFetch, tokenProvider: tp })).toThrow(
      DartNodeConfigError,
    );
    expect(
      () =>
        new HttpClient({ timeout: Number.POSITIVE_INFINITY, fetch: stubFetch, tokenProvider: tp }),
    ).toThrow(DartNodeConfigError);
    expect(() => new HttpClient({ maxRetries: -1, fetch: stubFetch, tokenProvider: tp })).toThrow(
      DartNodeConfigError,
    );
    expect(() => new HttpClient({ maxRetries: 1.5, fetch: stubFetch, tokenProvider: tp })).toThrow(
      DartNodeConfigError,
    );
    expect(
      () => new HttpClient({ baseURL: 'not a url', fetch: stubFetch, tokenProvider: tp }),
    ).toThrow(DartNodeConfigError);

    const client = new DartNode({ apiKey: 'dnt_test', fetch: stubFetch });
    await expect(client.account.get({ timeout: Number.NaN })).rejects.toBeInstanceOf(
      DartNodeConfigError,
    );
    await expect(client.account.get({ maxRetries: -2 })).rejects.toBeInstanceOf(
      DartNodeConfigError,
    );
  });

  it('handles effectiveStatus edge cases and supports cross-realm instanceof via symbol hierarchy', () => {
    const err = new DartNodeAPIError({
      status: 200,
      code: '404',
      message: 'missing',
      body: null,
      headers: new Headers(),
      method: 'GET',
      url: 'https://api.dartnode.net/v1/compute/99',
    });
    expect(err.effectiveStatus).toBe(404);

    // Whitespace code must NOT coerce to 0
    const wsErr = new DartNodeAPIError({
      status: 200,
      code: '   ',
      message: 'weird',
      body: null,
      headers: new Headers(),
      method: 'GET',
      url: 'https://api.dartnode.net/v1/compute/99',
    });
    expect(wsErr.effectiveStatus).toBe(200);

    // Simulated dual-package CJS/ESM error object carrying the error hierarchy symbol
    const simulatedCrossBundle = {
      [Symbol.for('dartnode-sdk.errorHierarchy')]: [
        'NotFoundError',
        'DartNodeAPIError',
        'DartNodeError',
      ],
    };
    expect(simulatedCrossBundle instanceof NotFoundError).toBe(true);
    expect(simulatedCrossBundle instanceof DartNodeAPIError).toBe(true);
    expect(simulatedCrossBundle instanceof DartNodeError).toBe(true);
    expect(simulatedCrossBundle instanceof BadRequestError).toBe(false);
  });
});
