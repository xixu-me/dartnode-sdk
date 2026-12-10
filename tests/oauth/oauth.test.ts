import { describe, expect, it, vi } from 'vitest';
import {
  AuthenticationError,
  DartNode,
  DartNodeConfigError,
  DartNodeOAuth,
  DartNodeValidationError,
  OAuthCallbackError,
} from '../../src/index.js';
import { createMockFetch, errorResponse, successResponse } from '../helpers.js';

describe('DartNodeOAuth & OAuthTokenProvider', () => {
  it('builds authorization URL with documented query parameters and validates generateState', () => {
    const oauth = new DartNodeOAuth({
      clientId: 'dna_app_123',
      redirectUri: 'https://yourapp.com/callback',
    });

    const state = DartNodeOAuth.generateState(16);
    expect(state).toMatch(/^[0-9a-f]{32}$/);
    expect(() => DartNodeOAuth.generateState(0)).toThrow(DartNodeValidationError);
    expect(() => DartNodeOAuth.generateState(-1)).toThrow(DartNodeValidationError);

    const url = new URL(
      oauth.getAuthorizationUrl({
        scopes: ['services.read', 'services.power'],
        state,
      }),
    );

    expect(url.origin + url.pathname).toBe('https://oauth.dartnode.com/authorize');
    expect(url.searchParams.get('client_id')).toBe('dna_app_123');
    expect(url.searchParams.get('redirect_uri')).toBe('https://yourapp.com/callback');
    expect(url.searchParams.get('response_type')).toBe('code');
    expect(url.searchParams.get('scope')).toBe('services.read services.power');
    expect(url.searchParams.get('state')).toBe(state);
  });

  it('parses URL, URLSearchParams, bare query string, and verifies CSRF state BEFORE checking error', () => {
    const oauth = new DartNodeOAuth({ clientId: 'dna_app_123' });

    expect(
      oauth.parseCallback('https://yourapp.com/callback?code=dnc_abc123&state=csrf_tok', {
        expectedState: 'csrf_tok',
      }),
    ).toEqual({ code: 'dnc_abc123', state: 'csrf_tok' });

    expect(
      oauth.parseCallback(new URL('https://yourapp.com/callback?code=dnc_u&state=s1'), {
        expectedState: 's1',
      }),
    ).toEqual({ code: 'dnc_u', state: 's1' });

    expect(
      oauth.parseCallback(new URLSearchParams({ code: 'dnc_sp', state: 's2' }), {
        expectedState: 's2',
      }),
    ).toEqual({ code: 'dnc_sp', state: 's2' });

    // Bare query string without leading `?`
    expect(oauth.parseCallback('code=dnc_bare&state=s3', { expectedState: 's3' })).toEqual({
      code: 'dnc_bare',
      state: 's3',
    });

    // Spoofed error callback with mismatched state MUST fail with state_mismatch, NOT access_denied
    expect(() =>
      oauth.parseCallback('https://yourapp.com/callback?error=access_denied&state=attacker_state', {
        expectedState: 'csrf_tok',
      }),
    ).toThrow(expect.objectContaining({ error: 'state_mismatch' }));

    // Legitimate error callback with matching state reports access_denied
    expect(() =>
      oauth.parseCallback(
        'https://yourapp.com/callback?error=access_denied&error_description=The+user+denied+the+request&state=csrf_tok',
        { expectedState: 'csrf_tok' },
      ),
    ).toThrow(expect.objectContaining({ error: 'access_denied' }));

    expect(() => oauth.parseCallback('https://yourapp.com/callback?state=csrf_tok')).toThrow(
      OAuthCallbackError,
    );
  });

  it('exchanges authorization code and refreshes token using form-urlencoded POST /v1/oauth/token', async () => {
    const { fetch, calls } = createMockFetch([
      successResponse({
        access_token: 'dno_access_1',
        refresh_token: 'dnr_refresh_1',
        expires_in: 3600,
        token_type: 'Bearer',
      }),
      successResponse({
        access_token: 'dno_access_2',
        refresh_token: 'dnr_refresh_2',
        expires_in: 3600,
        token_type: 'Bearer',
      }),
    ]);

    const oauth = new DartNodeOAuth({
      clientId: 'dna_app_123',
      clientSecret: 'dns_secret_456',
      redirectUri: 'https://yourapp.com/callback',
      fetch,
    });

    const initial = await oauth.exchangeCode({ code: 'dnc_code_1' });
    expect(initial.access_token).toBe('dno_access_1');
    expect(calls[0]!.method).toBe('POST');
    expect(calls[0]!.url).toBe('https://api.dartnode.net/v1/oauth/token');
    expect(calls[0]!.headers.get('content-type')).toBe('application/x-www-form-urlencoded');
    expect(calls[0]!.headers.get('authorization')).toBeNull();
    expect(new URLSearchParams(calls[0]!.body ?? '').get('grant_type')).toBe('authorization_code');
    expect(new URLSearchParams(calls[0]!.body ?? '').get('code')).toBe('dnc_code_1');

    const refreshed = await oauth.refreshToken('dnr_refresh_1');
    expect(refreshed.access_token).toBe('dno_access_2');
    expect(refreshed.refresh_token).toBe('dnr_refresh_2');
    expect(new URLSearchParams(calls[1]!.body ?? '').get('grant_type')).toBe('refresh_token');
    expect(new URLSearchParams(calls[1]!.body ?? '').get('refresh_token')).toBe('dnr_refresh_1');
  });

  it('validates config vs call parameters cleanly', async () => {
    const oauth = new DartNodeOAuth({
      clientId: 'dna_app_123',
      redirectUri: 'https://yourapp.com/callback',
    });
    await expect(oauth.exchangeCode({ code: '' })).rejects.toBeInstanceOf(DartNodeValidationError);
    await expect(oauth.refreshToken('   ')).rejects.toBeInstanceOf(DartNodeValidationError);
    await expect(oauth.exchangeCode({ code: 'dnc_x' })).rejects.toBeInstanceOf(DartNodeConfigError);
  });

  it('proactively refreshes tokens, deduplicates concurrent refreshes, avoids 401 rotation cascade, and propagates onTokens failures', async () => {
    const now = 1_700_000_000_000;
    const { fetch: oauthFetch, calls: oauthCalls } = createMockFetch([
      successResponse({
        access_token: 'dno_fresh_1',
        refresh_token: 'dnr_rotated_1',
        expires_in: 3600,
        token_type: 'Bearer',
      }),
      successResponse({
        access_token: 'dno_fresh_2',
        refresh_token: 'dnr_rotated_2',
        expires_in: 3600,
        token_type: 'Bearer',
      }),
    ]);

    const oauth = new DartNodeOAuth({
      clientId: 'dna_app',
      clientSecret: 'dns_secret',
      fetch: oauthFetch,
    });

    const onTokens = vi.fn();
    const provider = oauth.createTokenProvider(
      {
        accessToken: 'dno_almost_expired',
        refreshToken: 'dnr_initial',
        expiresAt: now + 5 * 60_000,
        tokenType: 'Bearer',
      },
      { onTokens, now: () => now },
    );

    // Concurrent proactive refreshes trigger only 1 token endpoint call
    const [t1, t2] = await Promise.all([provider.getToken(), provider.getToken()]);
    expect(t1).toBe('dno_fresh_1');
    expect(t2).toBe('dno_fresh_1');
    expect(oauthCalls).toHaveLength(1);
    expect(onTokens).toHaveBeenCalledTimes(1);

    // Two concurrent requests both receive 401 for `dno_fresh_1` -> ONLY ONE refresh must occur!
    const { fetch: apiFetch } = createMockFetch([
      (req) =>
        req.headers.get('authorization') === 'Bearer dno_fresh_1'
          ? errorResponse('Token revoked', 401)
          : successResponse({ id: 7 }),
    ]);
    const client = new DartNode({ tokenProvider: provider, fetch: apiFetch, maxRetries: 0 });
    const [a1, a2] = await Promise.all([client.account.get(), client.account.get()]);
    expect(a1).toEqual({ id: 7 });
    expect(a2).toEqual({ id: 7 });
    // Still only 2 total OAuth calls (1 proactive + 1 for the concurrent 401 pair, NOT 3!)
    expect(oauthCalls).toHaveLength(2);
    expect(onTokens).toHaveBeenCalledTimes(2);
  });

  it('returns false when refresh API fails on 401, and propagates onTokens persistence errors', async () => {
    const now = 1_700_000_000_000;

    // 1. Refresh API failure -> onAuthenticationError returns false -> caller gets AuthenticationError
    const failOauth = new DartNodeOAuth({
      clientId: 'dna_app',
      clientSecret: 'dns_secret',
      fetch: createMockFetch([errorResponse('Invalid refresh token', 400)]).fetch,
    });
    const failProvider = failOauth.createTokenProvider(
      {
        accessToken: 'dno_live',
        refreshToken: 'dnr_dead',
        expiresAt: now + 3_600_000,
        tokenType: 'Bearer',
      },
      { now: () => now },
    );
    const client1 = new DartNode({
      tokenProvider: failProvider,
      fetch: createMockFetch([errorResponse('Unauthorized', 401)]).fetch,
      maxRetries: 0,
    });
    await expect(client1.account.get()).rejects.toBeInstanceOf(AuthenticationError);

    // 2. onTokens persistence failure -> MUST NOT be swallowed, and concurrent getToken() callers both get the original error!
    const okOauth = new DartNodeOAuth({
      clientId: 'dna_app',
      clientSecret: 'dns_secret',
      fetch: createMockFetch([
        successResponse({
          access_token: 'dno_new',
          refresh_token: 'dnr_new',
          expires_in: 3600,
          token_type: 'Bearer',
        }),
        successResponse({
          access_token: 'dno_new_2',
          refresh_token: 'dnr_new_2',
          expires_in: 3600,
          token_type: 'Bearer',
        }),
      ]).fetch,
    });
    const persistError = new Error('DB write failed');
    const persistFailProvider = okOauth.createTokenProvider(
      {
        accessToken: 'dno_old',
        refreshToken: 'dnr_old',
        expiresAt: now + 3_600_000,
        tokenType: 'Bearer',
      },
      {
        onTokens: async () => {
          throw persistError;
        },
        now: () => now,
      },
    );
    const client2 = new DartNode({
      tokenProvider: persistFailProvider,
      fetch: createMockFetch([errorResponse('Unauthorized', 401)]).fetch,
      maxRetries: 0,
    });
    await expect(client2.account.get()).rejects.toBe(persistError);

    // Concurrent refresh() + getToken() both receive the unwrapped `persistError`
    const [r1, r2] = await Promise.allSettled([
      persistFailProvider.refresh(),
      persistFailProvider.getToken(),
    ]);
    expect(r1.status === 'rejected' && r1.reason).toBe(persistError);
    expect(r2.status === 'rejected' && r2.reason).toBe(persistError);
  });
});
