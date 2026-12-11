import { afterEach, describe, expect, it } from 'vitest';
import { ExitCode } from '../../src/index.js';
import {
  createMockFetch,
  createScriptedPrompts,
  createTempStore,
  execCli,
  okJson,
} from '../helpers.js';

const ACCOUNT = {
  id: 42,
  email: 'dev@example.com',
  first_name: 'Ada',
  last_name: 'Lovelace',
  profile_name: 'Ada',
  is_verified: true,
  two_factor_enabled: true,
  created_at: '2026-01-01T00:00:00+00:00',
  account: { id: 10, name: 'Ada Labs', country: 'US', state: 'TX', city: 'Dallas' },
  urls: {
    compute: 'https://api.dartnode.net/v1/compute',
    billing_balance: 'https://api.dartnode.net/v1/billing/balance',
    invoices: 'https://api.dartnode.net/v1/billing/invoices',
    network_ips: 'https://api.dartnode.net/v1/network/ips',
    webhooks: 'https://api.dartnode.net/v1/webhooks',
    deploy: 'https://api.dartnode.net/v1/deploy',
  },
};

describe('auth & config commands', () => {
  const cleanups: Array<() => void> = [];

  afterEach(() => {
    while (cleanups.length > 0) cleanups.pop()!();
  });

  it('supports login (verified & interactive), profiles, switch, status, whoami, and logout', async () => {
    const tmp = createTempStore();
    cleanups.push(tmp.cleanup);

    const { fetch } = createMockFetch([okJson(ACCOUNT), okJson(ACCOUNT), okJson(ACCOUNT)]);

    // 1. Non-interactive login on prod profile
    const loginProd = await execCli(
      ['-p', 'prod', 'auth', 'login', '--token', 'dnt_prod_token_1234', '-o', 'json'],
      { store: tmp.store, fetch },
    );
    expect(loginProd.code).toBe(ExitCode.SUCCESS);
    expect(JSON.parse(loginProd.stdout)).toMatchObject({
      profile: 'prod',
      token: 'dnt_…1234',
      token_type: 'service_key',
      account: { id: 42, email: 'dev@example.com' },
    });

    // 2. Interactive login on staging profile (prompts for password)
    const loginStaging = await execCli(['-p', 'staging', 'auth', 'login', '--no-verify'], {
      store: tmp.store,
      interactive: true,
      prompts: createScriptedPrompts({ passwords: ['dnt_staging_token_5678'] }),
    });
    expect(loginStaging.code).toBe(ExitCode.SUCCESS);
    expect(loginStaging.stdout).toContain('staging');
    expect(loginStaging.stdout).not.toContain('dnt_staging_token_5678');

    // 3. List profiles
    const profiles = await execCli(['auth', 'profiles'], { store: tmp.store });
    expect(profiles.code).toBe(ExitCode.SUCCESS);
    expect(profiles.stdout).toContain('prod');
    expect(profiles.stdout).toContain('staging');

    // 4. Switch profile back to prod
    const switched = await execCli(['auth', 'switch', 'prod'], { store: tmp.store });
    expect(switched.code).toBe(ExitCode.SUCCESS);
    expect(tmp.store.load().activeProfile).toBe('prod');

    // 5. Status (live verified) & whoami
    const status = await execCli(['auth', 'status'], { store: tmp.store, fetch });
    expect(status.code).toBe(ExitCode.SUCCESS);
    expect(status.stdout).toContain('profile-token');
    expect(status.stdout).toContain('dev@example.com');

    const whoami = await execCli(['auth', 'whoami', '-o', 'quiet'], { store: tmp.store, fetch });
    expect(whoami.code).toBe(ExitCode.SUCCESS);
    expect(whoami.stdout.trim()).toBe('dev@example.com');

    // 6. Logout requires --yes in non-interactive mode
    const logoutBlocked = await execCli(['auth', 'logout', 'staging'], { store: tmp.store });
    expect(logoutBlocked.code).toBe(ExitCode.USAGE);

    const logoutOk = await execCli(['auth', 'logout', 'staging', '--yes'], { store: tmp.store });
    expect(logoutOk.code).toBe(ExitCode.SUCCESS);
    expect(tmp.store.load().profiles.staging).toBeUndefined();
  });

  it('honors token precedence: --token flag > DARTNODE_API_TOKEN env > config profile', async () => {
    const tmp = createTempStore();
    cleanups.push(tmp.cleanup);
    tmp.store.upsertProfile('default', { token: 'dnt_config_tok_0001' }, { setActive: true });

    const { fetch, calls } = createMockFetch([okJson(ACCOUNT), okJson(ACCOUNT), okJson(ACCOUNT)]);

    await execCli(['account', 'get'], { store: tmp.store, fetch });
    await execCli(['account', 'get'], {
      store: tmp.store,
      fetch,
      env: { DARTNODE_API_TOKEN: 'dnt_env_tok_0002' },
    });
    await execCli(['--token', 'dnt_flag_tok_0003', 'account', 'get'], {
      store: tmp.store,
      fetch,
      env: { DARTNODE_API_TOKEN: 'dnt_env_tok_0002' },
    });

    expect(calls.map((c) => c.headers.get('authorization'))).toEqual([
      'Bearer dnt_config_tok_0001',
      'Bearer dnt_env_tok_0002',
      'Bearer dnt_flag_tok_0003',
    ]);
  });

  it('supports config path, set, get, show (redacted), and unset', async () => {
    const tmp = createTempStore();
    cleanups.push(tmp.cleanup);
    tmp.store.upsertProfile('default', { token: 'dnt_secret_keep_hidden' }, { setActive: true });

    const pathRes = await execCli(['config', 'path', '-o', 'quiet'], { store: tmp.store });
    expect(pathRes.stdout.trim()).toBe(tmp.store.filePath);

    const setRes = await execCli(['config', 'set', 'timeout', '15000'], { store: tmp.store });
    expect(setRes.code).toBe(ExitCode.SUCCESS);

    const getRes = await execCli(['config', 'get', 'timeout', '-o', 'quiet'], { store: tmp.store });
    expect(getRes.stdout.trim()).toBe('15000');

    const showRes = await execCli(['config', 'show'], { store: tmp.store });
    expect(showRes.code).toBe(ExitCode.SUCCESS);
    expect(showRes.stdout).not.toContain('dnt_secret_keep_hidden');
    expect(showRes.stdout).toContain('dnt_…dden');

    const unsetRes = await execCli(['config', 'unset', 'timeout'], { store: tmp.store });
    expect(unsetRes.code).toBe(ExitCode.SUCCESS);
    expect(tmp.store.load().profiles.default?.timeout).toBeUndefined();

    // Unset key displays cleanly, unknown key fails with USAGE
    const unsetGet = await execCli(['config', 'get', 'timeout'], { store: tmp.store });
    expect(unsetGet.stdout).toContain('(unset)');
    const badKey = await execCli(['config', 'get', 'nonexistent'], { store: tmp.store });
    expect(badKey.code).toBe(ExitCode.USAGE);
  });

  it('automatically refreshes expiring OAuth profile tokens and persists rotated tokens back to ConfigStore', async () => {
    const tmp = createTempStore();
    cleanups.push(tmp.cleanup);

    // Save an OAuth profile whose access token is already expired
    tmp.store.upsertProfile(
      'oauth-user',
      {
        oauth: {
          clientId: 'dna_app_1',
          clientSecret: 'dns_secret_1',
          accessToken: 'dno_expired_token',
          refreshToken: 'dnr_old_refresh',
          expiresAt: Date.now() - 60_000,
          tokenType: 'Bearer',
        },
      },
      { setActive: true },
    );

    const { fetch, calls } = createMockFetch([
      okJson({
        access_token: 'dno_rotated_access_2',
        refresh_token: 'dnr_rotated_refresh_2',
        expires_in: 3600,
        token_type: 'Bearer',
      }),
      okJson(ACCOUNT),
    ]);

    const res = await execCli(['account', 'get', '-o', 'json'], { store: tmp.store, fetch });
    expect(res.code).toBe(ExitCode.SUCCESS);
    expect(JSON.parse(res.stdout).id).toBe(42);
    expect(calls).toHaveLength(2);
    expect(calls[0]!.url).toContain('/oauth/token');
    expect(calls[1]!.headers.get('authorization')).toBe('Bearer dno_rotated_access_2');

    // Rotated tokens were persisted cleanly to config.json!
    const persisted = tmp.store.load().profiles['oauth-user']?.oauth;
    expect(persisted?.accessToken).toBe('dno_rotated_access_2');
    expect(persisted?.refreshToken).toBe('dnr_rotated_refresh_2');
  });

  it('handles subcommand parse errors, JSON error mode, interactive auth switch, and invalid base-url', async () => {
    const tmp = createTempStore();
    cleanups.push(tmp.cleanup);

    // Subcommand missing required argument returns ExitCode.USAGE (never calls process.exit)
    const missingSid = await execCli(['compute', 'get'], { store: tmp.store });
    expect(missingSid.code).toBe(ExitCode.USAGE);
    expect(missingSid.stderr).toContain('sid');

    // Subcommand parse error with `-o json` returns structured JSON error on stderr
    const missingSidJson = await execCli(['compute', 'get', '-o', 'json'], { store: tmp.store });
    expect(missingSidJson.code).toBe(ExitCode.USAGE);
    expect(JSON.parse(missingSidJson.stderr).error).toMatchObject({
      name: 'UsageError',
    });

    // Global option validation error with `-o json` returns structured JSON error on stderr
    const badTimeoutJson = await execCli(['--timeout', 'abc', '-o', 'json', 'account', 'get'], {
      store: tmp.store,
    });
    expect(badTimeoutJson.code).toBe(ExitCode.USAGE);
    expect(JSON.parse(badTimeoutJson.stderr).error.message).toContain('Invalid timeout');

    // Subcommand `--help` exits cleanly with SUCCESS and writes to injected stdout
    const subHelp = await execCli(['compute', '--help'], { store: tmp.store });
    expect(subHelp.code).toBe(ExitCode.SUCCESS);
    expect(subHelp.stdout).toContain('Usage: dartnode compute');

    // Invalid `--base-url` on auth login is rejected before saving
    const badLogin = await execCli(
      ['auth', 'login', '--token', 'dnt_abc', '--base-url', 'not-a-url', '--no-verify'],
      { store: tmp.store },
    );
    expect(badLogin.code).toBe(ExitCode.USAGE);

    // Interactive auth switch
    tmp.store.upsertProfile('alpha', { token: 'dnt_a_123456' }, { setActive: true });
    tmp.store.upsertProfile('beta', { token: 'dnt_b_123456' });
    const sw = await execCli(['auth', 'switch'], {
      store: tmp.store,
      interactive: true,
      prompts: createScriptedPrompts({ selects: ['beta'] }),
    });
    expect(sw.code).toBe(ExitCode.SUCCESS);
    expect(tmp.store.load().activeProfile).toBe('beta');

    // Auth status --offline when unauthenticated
    const tmpEmpty = createTempStore();
    cleanups.push(tmpEmpty.cleanup);
    const offlineStatus = await execCli(['auth', 'status', '--offline', '-o', 'json'], {
      store: tmpEmpty.store,
    });
    expect(offlineStatus.code).toBe(ExitCode.SUCCESS);
    expect(JSON.parse(offlineStatus.stdout).authenticated).toBe(false);
  });
});
