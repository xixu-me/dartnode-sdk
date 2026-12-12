import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { ExitCode } from '../../src/index.js';
import {
  createMockFetch,
  createScriptedPrompts,
  createTempStore,
  errJson,
  execCli,
  okJson,
} from '../helpers.js';

const VM_SUMMARY = {
  id: 123,
  url: 'https://api.dartnode.net/v1/compute/123',
  hostname: 'web-01.example.com',
  status: 'running',
  service_status: 'active',
  primary_ip: '192.0.2.10',
  ips: [
    {
      address: '192.0.2.10',
      type: 'ipv4',
      ptr: 'web.example.com',
      is_primary: true,
      has_ddos_protection: false,
      url: 'https://api.dartnode.net/v1/network/ips/192.0.2.10',
      rdns_url: 'https://api.dartnode.net/v1/network/ips/192.0.2.10/rdns',
    },
  ],
  cpu: { cores: 2, usage_percent: 10 },
  memory: { total_mb: 4096, used_mb: 1024, usage_percent: 25 },
  disk_gb: 80,
  region: 'us-south',
  created_at: '2026-01-01T00:00:00+00:00',
};

const VM_DETAIL = {
  ...VM_SUMMARY,
  os: { img: 6, version: 21 },
  billing: { amount: 9.95, term_months: 1, next_payment: '2027-01-01' },
  urls: {
    power: 'https://api.dartnode.net/v1/compute/123/power',
    console_vnc: 'https://api.dartnode.net/v1/compute/123/console/vnc',
    config: 'https://api.dartnode.net/v1/compute/123/config',
  },
};

const ENV = { DARTNODE_API_TOKEN: 'dnt_cli_test_token_1234' };

describe('CLI resource commands (100% SDK coverage)', () => {
  const cleanups: Array<() => void> = [];

  afterEach(() => {
    while (cleanups.length > 0) cleanups.pop()!();
  });

  it('compute: list (--all, table/json/quiet), get, power (+ dangerous guard), console, config, hostname, reinstall, reset-password, wait', async () => {
    const { fetch, calls } = createMockFetch([
      okJson({
        services: [VM_SUMMARY],
        pagination: { page: 1, per_page: 1, total: 2, total_pages: 2 },
      }),
      okJson({
        services: [{ ...VM_SUMMARY, id: 124, hostname: 'web-02.example.com' }],
        pagination: { page: 2, per_page: 1, total: 2, total_pages: 2 },
      }),
      okJson(VM_DETAIL),
      okJson({ action: 'shutdown', message: 'Shutdown signal sent' }),
      okJson({ action: 'off', message: 'Power off signal sent' }),
      okJson({ url: 'wss://node1.dartnode.net:8443/vnc/vm-123?token=abc', token: 'abc' }),
      okJson({
        hostname: 'web-01.example.com',
        os: { img: 6, version: 21 },
        os_type: 'ubuntu',
        cpu: 2,
        memory_mb: 4096,
        disk_gb: 80,
        has_root_password: true,
      }),
      okJson({ hostname: 'web-new.example.com' }),
      okJson({ job_id: 'job_reinstall_1', message: 'OS reinstall queued' }),
      okJson({ job_id: 'job_pw_1', message: 'Root password reset queued' }),
      okJson({ ...VM_DETAIL, status: 'running' }),
    ]);

    // Auto-paginated list (--all) + quiet IDs
    const listAll = await execCli(['compute', 'list', '--all', '-o', 'quiet'], { fetch, env: ENV });
    expect(listAll.code).toBe(ExitCode.SUCCESS);
    expect(listAll.stdout.trim().split('\n')).toEqual(['123', '124']);

    // Detail + verbose stderr redaction check
    const detail = await execCli(['-v', 'compute', 'get', '123'], { fetch, env: ENV });
    expect(detail.code).toBe(ExitCode.SUCCESS);
    expect(detail.stdout).toContain('web-01.example.com');
    expect(detail.stdout).toContain('img:6 / ver:21');
    expect(detail.stderr).toContain('[http] -> GET https://api.dartnode.net/v1/compute/123');
    expect(detail.stderr).not.toContain('dnt_cli_test_token_1234');

    // Graceful shutdown proceeds without --yes
    const sd = await execCli(['compute', 'shutdown', '123'], { fetch, env: ENV });
    expect(sd.code).toBe(ExitCode.SUCCESS);

    // Hard stop blocked in non-interactive without --yes, allowed with --yes
    const stopBlocked = await execCli(['compute', 'stop', '123'], { fetch, env: ENV });
    expect(stopBlocked.code).toBe(ExitCode.USAGE);

    const stopYes = await execCli(['compute', 'stop', '123', '--yes'], { fetch, env: ENV });
    expect(stopYes.code).toBe(ExitCode.SUCCESS);

    // Console, config, hostname
    const vnc = await execCli(['compute', 'console', '123', '-o', 'json'], { fetch, env: ENV });
    expect(JSON.parse(vnc.stdout).token).toBe('abc');

    const cfg = await execCli(['compute', 'config', '123'], { fetch, env: ENV });
    expect(cfg.stdout).toContain('ubuntu');

    const host = await execCli(['compute', 'hostname', '123', 'web-new.example.com'], {
      fetch,
      env: ENV,
    });
    expect(host.code).toBe(ExitCode.SUCCESS);

    // Reinstall: requires typing instance ID in interactive mode; passes with --yes in automation
    const reinstallWrongPhrase = await execCli(['compute', 'reinstall', '123', '--os', '21'], {
      fetch,
      env: ENV,
      interactive: true,
      prompts: createScriptedPrompts({ inputs: ['999'] }),
    });
    expect(reinstallWrongPhrase.code).toBe(ExitCode.INTERRUPTED);

    const reinstallOk = await execCli(['compute', 'reinstall', '123', '--os', '21', '--yes'], {
      fetch,
      env: ENV,
    });
    expect(reinstallOk.code).toBe(ExitCode.SUCCESS);
    expect(reinstallOk.stdout).toContain('job_reinstall_1');

    // Reset password + wait (verifying --wait-timeout does not collide with global --timeout)
    const resetPw = await execCli(['compute', 'reset-password', '123', '--yes'], {
      fetch,
      env: ENV,
    });
    expect(resetPw.stdout).toContain('job_pw_1');

    const waited = await execCli(
      ['compute', 'wait', '123', '--status', 'running', '--wait-timeout', '15000'],
      { fetch, env: ENV },
    );
    expect(waited.code).toBe(ExitCode.SUCCESS);

    // Invalid power action, empty --page, and pre-aborted AbortSignal
    const badPower = await execCli(['compute', 'power', '123', 'explode'], { fetch, env: ENV });
    expect(badPower.code).toBe(ExitCode.USAGE);

    const emptyPage = await execCli(['compute', 'list', '--page', ''], { fetch, env: ENV });
    expect(emptyPage.code).toBe(ExitCode.USAGE);

    const ac = new AbortController();
    ac.abort('cancelled');
    const aborted = await execCli(['compute', 'get', '123'], {
      fetch,
      env: ENV,
      signal: ac.signal,
    });
    expect(aborted.code).toBe(ExitCode.INTERRUPTED);

    expect(calls.length).toBeGreaterThanOrEqual(11);
  });

  it('network & billing commands', async () => {
    const { fetch } = createMockFetch([
      okJson({
        ips: [
          {
            address: '192.0.2.10',
            type: 'ipv4',
            ptr: 'mail.example.com',
            resolved_ptr: 'mail.example.com',
            has_ddos_protection: true,
            attached_to: { id: 123, hostname: 'web-01' },
            url: 'https://api.dartnode.net/v1/network/ips/192.0.2.10',
            rdns_url: 'https://api.dartnode.net/v1/network/ips/192.0.2.10/rdns',
          },
        ],
        total: 1,
      }),
      okJson({
        address: '192.0.2.10',
        type: 'ipv4',
        ptr: 'mail.example.com',
        resolved_ptr: 'mail.example.com',
        has_ddos_protection: true,
        attached_to: { id: 123, hostname: 'web-01' },
        block: '192.0.2.0/24',
        url: 'https://api.dartnode.net/v1/network/ips/192.0.2.10',
        rdns_url: 'https://api.dartnode.net/v1/network/ips/192.0.2.10/rdns',
      }),
      okJson({ message: 'rDNS updated' }),
      okJson({ message: 'rDNS cleared' }),
      okJson({ balance: -25.5, currency: 'USD' }),
      okJson({
        invoices: [
          {
            id: 789,
            url: 'https://api.dartnode.net/v1/billing/invoices/789',
            description: 'VPS Monthly',
            status: 'paid',
            total: 9.95,
            credit_applied: 0,
            due_at: '2026-03-01T00:00:00+00:00',
            paid_at: '2026-02-28T12:00:00+00:00',
            created_at: '2026-02-15T10:00:00+00:00',
          },
        ],
        pagination: { page: 1, per_page: 25, total: 1, total_pages: 1 },
      }),
      okJson({
        id: 789,
        url: 'https://api.dartnode.net/v1/billing/invoices/789',
        description: 'VPS Monthly',
        status: 'paid',
        total: 9.95,
        credit_applied: 0,
        due_at: '2026-03-01T00:00:00+00:00',
        paid_at: '2026-02-28T12:00:00+00:00',
        created_at: '2026-02-15T10:00:00+00:00',
        items: [{ id: 1, description: 'VPS Monthly', amount: 9.95, quantity: 1, total: 9.95 }],
      }),
    ]);

    expect((await execCli(['network', 'ips'], { fetch, env: ENV })).stdout).toContain('192.0.2.10');
    expect((await execCli(['network', 'ip', '192.0.2.10'], { fetch, env: ENV })).stdout).toContain(
      '192.0.2.0/24',
    );
    expect(
      (
        await execCli(['network', 'rdns', 'set', '192.0.2.10', 'mail.example.com'], {
          fetch,
          env: ENV,
        })
      ).code,
    ).toBe(ExitCode.SUCCESS);
    expect(
      (await execCli(['network', 'rdns', 'clear', '192.0.2.10', '--yes'], { fetch, env: ENV }))
        .code,
    ).toBe(ExitCode.SUCCESS);

    const bal = await execCli(['billing', 'balance'], { fetch, env: ENV });
    expect(bal.stdout).toContain('$25.50 USD credit');

    const invs = await execCli(['billing', 'invoices', '--status', 'paid'], { fetch, env: ENV });
    expect(invs.stdout).toContain('789');

    const inv = await execCli(['billing', 'invoice', '789'], { fetch, env: ENV });
    expect(inv.stdout).toContain('VPS Monthly');
  });

  it('deploy: catalog, estimate, interactive wizard, and automated create with --yes', async () => {
    const catalogPlans = {
      plans: [
        {
          id: 1,
          name: 'VPS-1',
          type: 'normal',
          vcpu: 1,
          memory_mb: 1024,
          storage_gb: 10,
          monthly_price: 3.95,
          tags: [],
          in_stock: true,
        },
      ],
    };
    const catalogRegions = {
      regions: [{ uuid: 'us-south', name: 'US South', tags: [], available: true, sold_out: false }],
    };
    const catalogOs = {
      os_categories: [
        {
          id: 6,
          name: 'Ubuntu',
          icon: '',
          os_type: 'ubuntu',
          templates: [
            {
              id: 21,
              template_id: 121,
              name: '24.04',
              os_type: null,
              os_image: 'ubuntu-24.04.qcow2',
            },
          ],
        },
      ],
    };
    const estimateData = {
      estimate: {
        total_due_now: 3.95,
        recurring_amount: 3.95,
        billing_cycle_months: 1,
        next_due_date: '2027-01-01',
        line_items: [
          { name: 'Base Plan', desc: 'VPS-1', total: 3.95, meta: [], units: 1, uuid: 'BASE' },
        ],
        discount: { has: false, amt: 0, reason: null, breakdown: [] },
        account_credit_available: 10,
        can_deploy: true,
      },
    };
    const deployData = {
      message: 'VM deployment initiated successfully.',
      deploy: {
        order_id: 'ord_1',
        service_id: 456,
        service_url: 'https://api.dartnode.net/v1/compute/456',
        invoice_id: 790,
        invoice_url: 'https://api.dartnode.net/v1/billing/invoices/790',
        status: 'provisioning',
        amount_charged: 3.95,
        recurring_amount: 3.95,
        billing_cycle_months: 1,
        next_due_date: '2027-01-01',
        hostname: 'app-01',
        plan: { id: 1, name: 'VPS-1', vcpu: 1, memory_mb: 1024, storage_gb: 10 },
        region: 'us-south',
        os: { category: 'Ubuntu', template: '24.04' },
      },
    };

    const { fetch } = createMockFetch([
      okJson(catalogPlans),
      okJson(catalogRegions),
      okJson(catalogOs),
      okJson(estimateData),
      okJson(deployData),
      // Interactive wizard: catalog (3 calls) + estimate + create
      okJson(catalogPlans),
      okJson(catalogRegions),
      okJson(catalogOs),
      okJson(estimateData),
      okJson(deployData),
    ]);

    expect(
      (await execCli(['deploy', 'plans', '--in-stock'], { fetch, env: ENV })).stdout,
    ).toContain('VPS-1');
    expect(
      (await execCli(['deploy', 'regions', '--available'], { fetch, env: ENV })).stdout,
    ).toContain('us-south');
    expect((await execCli(['deploy', 'os-templates'], { fetch, env: ENV })).stdout).toContain(
      'Ubuntu',
    );

    const est = await execCli(
      [
        'deploy',
        'estimate',
        '--plan',
        '1',
        '--region',
        'us-south',
        '--hostname',
        'app-01',
        '--os',
        '6',
        '--os-version',
        '21',
        '--cycle',
        '1',
      ],
      { fetch, env: ENV },
    );
    expect(est.code).toBe(ExitCode.SUCCESS);
    expect(est.stdout).toContain('$3.95');

    // Automation deploy with --yes
    const depAuto = await execCli(
      [
        'deploy',
        'create',
        '--plan',
        '1',
        '--region',
        'us-south',
        '--hostname',
        'app-01',
        '--os',
        '6',
        '--os-version',
        '21',
        '--yes',
        '-o',
        'quiet',
      ],
      { fetch, env: ENV },
    );
    expect(depAuto.code).toBe(ExitCode.SUCCESS);
    expect(depAuto.stdout.trim()).toBe('456');

    // Interactive deploy wizard
    const depWizard = await execCli(['deploy', 'create'], {
      fetch,
      env: ENV,
      interactive: true,
      prompts: createScriptedPrompts({
        selects: [1, 'us-south', 6, 21],
        inputs: ['app-01'],
        confirms: [true],
      }),
    });
    expect(depWizard.code).toBe(ExitCode.SUCCESS);
    expect(depWizard.stdout).toContain('456');
  });

  it('webhooks (CRUD + local sign/verify), oauth (scopes, authorize-url, exchange + profile save, refresh), api, and completions', async () => {
    const tmp = createTempStore();
    cleanups.push(tmp.cleanup);

    const { fetch } = createMockFetch([
      okJson({
        webhooks: [{ id: 10, name: 'Alerts', url: 'https://example.com/hook', events: ['*'] }],
      }),
      okJson({ webhook: { id: 10, secret: 'whsec_test_123' } }),
      okJson({ webhook: { id: 10, name: 'Renamed' } }),
      okJson({ deleted: true }),
      okJson({
        access_token: 'dno_access_initial_1',
        refresh_token: 'dnr_refresh_initial_1',
        expires_in: 3600,
        token_type: 'Bearer',
      }),
      okJson({
        access_token: 'dno_access_refreshed_2',
        refresh_token: 'dnr_refresh_rotated_2',
        expires_in: 3600,
        token_type: 'Bearer',
      }),
      okJson({ custom: 'ok' }),
      errJson('Not found', 404),
    ]);

    expect((await execCli(['webhooks', 'list'], { fetch, env: ENV })).stdout).toContain('Alerts');
    expect((await execCli(['webhooks', 'events', '--offline'], { env: ENV })).stdout).toContain(
      'service.provisioned',
    );
    const createdWh = await execCli(
      [
        'webhooks',
        'create',
        '--name',
        'Alerts',
        '--url',
        'https://example.com/hook',
        '--event',
        'service.provisioned,invoice.paid',
      ],
      { fetch, env: ENV },
    );
    expect(createdWh.stdout).toContain('whsec_test_123');

    expect(
      (await execCli(['webhooks', 'update', '10', '--name', 'Renamed'], { fetch, env: ENV })).code,
    ).toBe(ExitCode.SUCCESS);
    expect((await execCli(['webhooks', 'delete', '10', '--yes'], { fetch, env: ENV })).code).toBe(
      ExitCode.SUCCESS,
    );

    // Offline sign + verify roundtrip via SDK crypto (including stdin `--payload-file -` & env secret!)
    const payload = '{"id":"evt_1","type":"service.provisioned"}';
    const ts = String(Math.floor(Date.now() / 1000));
    const signed = await execCli(
      ['webhooks', 'sign', '--payload-file', '-', '--timestamp', ts, '-o', 'json'],
      {
        env: { DARTNODE_WEBHOOK_SECRET: 'whsec_abc' },
        readStdin: async () => Buffer.from(payload, 'utf8'),
      },
    );
    expect(signed.code).toBe(ExitCode.SUCCESS);
    const { signature } = JSON.parse(signed.stdout) as { signature: string };

    const verified = await execCli(
      ['webhooks', 'verify', '--payload-file', '-', '--signature', signature, '--timestamp', ts],
      {
        env: { DARTNODE_WEBHOOK_SECRET: 'whsec_abc' },
        readStdin: async () => Buffer.from(payload, 'utf8'),
      },
    );
    expect(verified.code).toBe(ExitCode.SUCCESS);

    // Empty `--tolerance ""` must fail with USAGE (never silently disable replay protection)
    const badTolerance = await execCli([
      'webhooks',
      'verify',
      '--payload',
      payload,
      '--signature',
      signature,
      '--timestamp',
      ts,
      '--secret',
      'whsec_abc',
      '--tolerance',
      '',
    ]);
    expect(badTolerance.code).toBe(ExitCode.USAGE);

    // OAuth scopes, authorize-url, pre-validation of `--save-profile`, redacted JSON output when saved
    expect((await execCli(['oauth', 'scopes'])).stdout).toContain('services.power');
    const authUrl = await execCli([
      'oauth',
      'authorize-url',
      '--client-id',
      'dna_123',
      '--redirect-uri',
      'https://app.example.com/cb',
      '--scope',
      'account.read services.read',
      '-o',
      'json',
    ]);
    expect(JSON.parse(authUrl.stdout).url).toContain('https://oauth.dartnode.com/authorize');

    // Invalid `--save-profile` fails BEFORE consuming the authorization code
    const badProfileExchange = await execCli(
      [
        'oauth',
        'exchange',
        '--code',
        'dnc_unused',
        '--client-id',
        'dna_123',
        '--client-secret',
        'dns_secret_1',
        '--redirect-uri',
        'https://app.example.com/cb',
        '--save-profile',
        '__proto__',
      ],
      { store: tmp.store, fetch },
    );
    expect(badProfileExchange.code).toBe(ExitCode.USAGE);

    const exchanged = await execCli(
      [
        'oauth',
        'exchange',
        '--code',
        'dnc_code_1',
        '--client-id',
        'dna_123',
        '--redirect-uri',
        'https://app.example.com/cb',
        '--save-profile',
        'oauth-app',
        '-o',
        'json',
      ],
      { store: tmp.store, fetch, env: { DARTNODE_OAUTH_CLIENT_SECRET: 'dns_secret_1' } },
    );
    expect(exchanged.code).toBe(ExitCode.SUCCESS);
    // Tokens are redacted in JSON output when saved to profile!
    expect(exchanged.stdout).not.toContain('dno_access_initial_1');
    expect(exchanged.stdout).not.toContain('dnr_refresh_initial_1');
    expect(tmp.store.load().profiles['oauth-app']?.oauth?.accessToken).toBe('dno_access_initial_1');

    const refreshed = await execCli(
      ['oauth', 'refresh', '--client-id', 'dna_123', '--save-profile', 'oauth-app', '-o', 'quiet'],
      {
        store: tmp.store,
        fetch,
        env: {
          DARTNODE_OAUTH_CLIENT_SECRET: 'dns_secret_1',
          DARTNODE_OAUTH_REFRESH_TOKEN: 'dnr_refresh_initial_1',
        },
      },
    );
    expect(refreshed.code).toBe(ExitCode.SUCCESS);
    expect(refreshed.stdout.trim()).toBe('oauth-app');
    expect(tmp.store.load().profiles['oauth-app']?.oauth?.refreshToken).toBe(
      'dnr_refresh_rotated_2',
    );

    // Low-level SDK `api` escape hatch, invalid inputs & JSON error format
    const rawRes = await execCli(
      ['api', 'GET', '/account', '-q', 'foo=bar', '-H', 'X-Trace=1', '-o', 'json'],
      { fetch, env: ENV },
    );
    expect(JSON.parse(rawRes.stdout)).toEqual({ custom: 'ok' });

    expect((await execCli(['api', 'TRACE', '/account'], { fetch, env: ENV })).code).toBe(
      ExitCode.USAGE,
    );
    expect(
      (await execCli(['api', 'POST', '/deploy', '-d', '{bad-json'], { fetch, env: ENV })).code,
    ).toBe(ExitCode.USAGE);

    const errRes = await execCli(['api', 'GET', '/missing', '-o', 'json'], { fetch, env: ENV });
    expect(errRes.code).toBe(ExitCode.NOT_FOUND);
    expect(JSON.parse(errRes.stderr).error.name).toBe('NotFoundError');

    // Shell completions for bash, zsh, fish, powershell (including 3rd-level rdns + invalid shell)
    for (const shell of ['bash', 'zsh', 'fish', 'powershell']) {
      const comp = await execCli(['completion', shell]);
      expect(comp.code).toBe(ExitCode.SUCCESS);
      expect(comp.stdout).toContain('dartnode');
      expect(comp.stdout).toContain('compute');
      expect(comp.stdout).toContain('rdns');
    }
    expect((await execCli(['completion', 'tcsh'])).code).toBe(ExitCode.USAGE);
  });

  it('webhooks: get, live events, interactive create, update/delete guards, file/stdin payloads, and human sign output', async () => {
    const tmp = createTempStore();
    cleanups.push(tmp.cleanup);

    const payloadPath = join(tmp.dir, 'webhook-payload.json');
    const payload = '{"id":"evt_file_1","type":"invoice.paid"}';
    writeFileSync(payloadPath, payload, 'utf8');

    const { fetch } = createMockFetch([
      okJson({
        webhook: {
          id: 'wh_abc',
          name: 'Billing Hook',
          url: 'https://example.com/billing',
          events: ['invoice.paid'],
        },
      }),
      okJson({ event_types: { 'invoice.paid': 'Triggered when an invoice is paid' } }),
      okJson({ webhook: { id: 42, secret: 'whsec_interactive_1' } }),
      okJson({ webhook: { id: 42, url: 'https://example.com/v2', events: ['*'] } }),
    ]);

    // `webhooks get` with string ID
    const detail = await execCli(['webhooks', 'get', 'wh_abc'], { fetch, env: ENV });
    expect(detail.code).toBe(ExitCode.SUCCESS);
    expect(detail.stdout).toContain('Billing Hook');

    // `webhooks events` (live API mode)
    const liveEvents = await execCli(['webhooks', 'events'], { fetch, env: ENV });
    expect(liveEvents.code).toBe(ExitCode.SUCCESS);
    expect(liveEvents.stdout).toContain('invoice.paid');

    // `webhooks create` validation in non-interactive mode
    expect((await execCli(['webhooks', 'create'], { fetch, env: ENV })).code).toBe(ExitCode.USAGE);

    // `webhooks create` interactive wizard: empty events rejected, then valid flow succeeds
    const emptyEventsWizard = await execCli(['webhooks', 'create'], {
      fetch,
      env: ENV,
      interactive: true,
      prompts: createScriptedPrompts({
        inputs: ['Alerts', 'https://example.com/alerts'],
        checkboxes: [[]],
      }),
    });
    expect(emptyEventsWizard.code).toBe(ExitCode.USAGE);

    const validWizard = await execCli(['webhooks', 'create'], {
      fetch,
      env: ENV,
      interactive: true,
      prompts: createScriptedPrompts({
        inputs: ['Alerts', 'https://example.com/alerts'],
        checkboxes: [['*']],
      }),
    });
    expect(validWizard.code).toBe(ExitCode.SUCCESS);
    expect(validWizard.stdout).toContain('whsec_interactive_1');

    // `webhooks update` validation + url/event update
    expect((await execCli(['webhooks', 'update', '42'], { fetch, env: ENV })).code).toBe(
      ExitCode.USAGE,
    );
    const updated = await execCli(
      ['webhooks', 'update', '42', '--url', 'https://example.com/v2', '--event', '*'],
      { fetch, env: ENV },
    );
    expect(updated.code).toBe(ExitCode.SUCCESS);

    // `webhooks delete` blocked without `--yes` in non-interactive mode
    expect((await execCli(['webhooks', 'delete', '42'], { fetch, env: ENV })).code).toBe(
      ExitCode.USAGE,
    );

    // `webhooks sign` / `verify` input validation & file payload + interactive secret + human output
    expect(
      (
        await execCli([
          'webhooks',
          'sign',
          '--payload',
          payload,
          '--payload-file',
          payloadPath,
          '--secret',
          'whsec_xyz',
        ])
      ).code,
    ).toBe(ExitCode.USAGE);

    expect((await execCli(['webhooks', 'sign', '--payload', payload], { env: {} })).code).toBe(
      ExitCode.USAGE,
    );

    expect(
      (
        await execCli(['webhooks', 'sign', '--payload-file', join(tmp.dir, 'missing.json')], {
          env: { DARTNODE_WEBHOOK_SECRET: 'whsec_xyz' },
        })
      ).code,
    ).toBe(ExitCode.USAGE);

    expect(
      (
        await execCli(['webhooks', 'sign'], {
          env: { DARTNODE_WEBHOOK_SECRET: 'whsec_xyz' },
          readStdin: async () => Buffer.alloc(0),
        })
      ).code,
    ).toBe(ExitCode.USAGE);

    const ts = String(Math.floor(Date.now() / 1000));
    const humanSigned = await execCli(
      ['webhooks', 'sign', '--payload-file', payloadPath, '--timestamp', ts],
      {
        interactive: true,
        prompts: createScriptedPrompts({ passwords: ['whsec_xyz'] }),
      },
    );
    expect(humanSigned.code).toBe(ExitCode.SUCCESS);
    expect(humanSigned.stdout).toContain('X-DartNode-Signature');
    const sigMatch = humanSigned.stdout.match(/v1=[0-9a-f]{64}/);
    expect(sigMatch).not.toBeNull();

    const verifiedFromFile = await execCli([
      'webhooks',
      'verify',
      '--payload-file',
      payloadPath,
      '--signature',
      sigMatch![0],
      '--timestamp',
      ts,
      '--secret',
      'whsec_xyz',
    ]);
    expect(verifiedFromFile.code).toBe(ExitCode.SUCCESS);
    expect(verifiedFromFile.stdout).toContain('valid');
  });
});
