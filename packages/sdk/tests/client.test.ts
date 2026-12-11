import { readFileSync } from 'node:fs';
import { afterEach, describe, expect, it } from 'vitest';
import {
  DartNode,
  DartNodeConfigError,
  getTokenType,
  redactToken,
  StaticTokenProvider,
  VERSION,
} from '../src/index.js';
import { createMockFetch, successResponse } from './helpers.js';

describe('DartNode client', () => {
  const originalEnvToken = process.env.DARTNODE_API_TOKEN;
  const originalEnvBase = process.env.DARTNODE_BASE_URL;

  afterEach(() => {
    if (originalEnvToken === undefined) delete process.env.DARTNODE_API_TOKEN;
    else process.env.DARTNODE_API_TOKEN = originalEnvToken;
    if (originalEnvBase === undefined) delete process.env.DARTNODE_BASE_URL;
    else process.env.DARTNODE_BASE_URL = originalEnvBase;
    delete (globalThis as { window?: unknown }).window;
    delete (globalThis as { document?: unknown }).document;
  });

  it('keeps VERSION in sync with package.json', () => {
    const pkg = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8')) as {
      version: string;
    };
    expect(VERSION).toBe(pkg.version);
    expect(DartNode.VERSION).toBe(pkg.version);
  });

  it('throws DartNodeConfigError when token is missing or whitespace-only', () => {
    delete process.env.DARTNODE_API_TOKEN;
    expect(() => new DartNode()).toThrow(DartNodeConfigError);
    expect(() => new DartNode({ apiKey: '   ' })).toThrow(DartNodeConfigError);
  });

  it('throws when both apiKey and tokenProvider are passed', () => {
    expect(
      () => new DartNode({ apiKey: 'dnt_123', tokenProvider: new StaticTokenProvider('dnt_456') }),
    ).toThrow(DartNodeConfigError);
  });

  it('reads DARTNODE_API_TOKEN and DARTNODE_BASE_URL from environment', async () => {
    process.env.DARTNODE_API_TOKEN = 'dnt_env_token_1234';
    process.env.DARTNODE_BASE_URL = 'https://staging.dartnode.net/v1/';
    const { fetch, calls } = createMockFetch([successResponse({ id: 1 })]);

    const client = new DartNode({ fetch });
    expect(client.baseURL).toBe('https://staging.dartnode.net/v1');

    await client.account.get();
    expect(calls[0]!.url).toBe('https://staging.dartnode.net/v1/account');
    expect(calls[0]!.headers.get('authorization')).toBe('Bearer dnt_env_token_1234');
  });

  it('refuses dnt_ service keys in a browser (even with surrounding whitespace) unless dangerouslyAllowBrowser is set', () => {
    (globalThis as { window?: unknown }).window = {};
    (globalThis as { document?: unknown }).document = {};

    expect(() => new DartNode({ apiKey: 'dnt_browser_secret' })).toThrow(DartNodeConfigError);
    expect(() => new DartNode({ apiKey: '  dnt_browser_secret  ' })).toThrow(DartNodeConfigError);
    expect(() => new DartNode({ apiKey: 'dno_oauth_token' })).not.toThrow();
    expect(
      () => new DartNode({ apiKey: 'dnt_browser_secret', dangerouslyAllowBrowser: true }),
    ).not.toThrow();
  });

  it('provides low-level client.request() escape hatch and exposes rateLimits snapshot', async () => {
    const { fetch, calls } = createMockFetch([
      successResponse(
        { custom: true },
        { headers: { 'X-RateLimit-Limit': '120', 'X-RateLimit-Remaining': '118' } },
      ),
    ]);

    const client = new DartNode({ apiKey: 'dnt_test', fetch });
    const data = await client.request<{ custom: boolean }>('GET', '/custom/endpoint', {
      query: { active: true },
    });

    expect(data).toEqual({ custom: true });
    expect(calls[0]!.url).toBe('https://api.dartnode.net/v1/custom/endpoint?active=1');
    expect(client.rateLimits.read).toEqual({
      limit: 120,
      remaining: 118,
      reset: undefined,
      resetAt: undefined,
    });
  });

  it('identifies documented token prefixes and redacts tokens', () => {
    expect(getTokenType('dnt_abc')).toBe('service_key');
    expect(getTokenType('dna_abc')).toBe('oauth_client_id');
    expect(getTokenType('dns_abc')).toBe('oauth_client_secret');
    expect(getTokenType('dno_abc')).toBe('oauth_access_token');
    expect(getTokenType('dnr_abc')).toBe('oauth_refresh_token');
    expect(getTokenType('dnc_abc')).toBe('oauth_authorization_code');
    expect(getTokenType('unknown_xyz')).toBeUndefined();

    expect(redactToken('dnt_1234567890abcd')).toBe('dnt_…abcd');
    expect(redactToken('short')).toBe('****');
  });
});
