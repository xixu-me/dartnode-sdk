import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  DartNode,
  DartNodeValidationError,
  validateDeployParams,
  WaitTimeoutError,
  type ComputeInstance,
  type DeployParams,
} from '../../src/index.js';
import { createMockFetch, successResponse } from '../helpers.js';

describe('Resources (full official API v1 coverage)', () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  describe('account', () => {
    it('GET /v1/account', async () => {
      const account = {
        id: 1,
        email: 'john@example.com',
        first_name: 'John',
        last_name: 'Doe',
        profile_name: 'JohnDoe',
        is_verified: true,
        two_factor_enabled: false,
        created_at: '2024-01-15T10:30:00+00:00',
        account: { id: 1, name: 'John Doe', country: 'US', state: 'Texas', city: 'Dallas' },
        urls: {
          compute: 'https://api.dartnode.net/v1/compute',
          billing_balance: 'https://api.dartnode.net/v1/billing/balance',
          invoices: 'https://api.dartnode.net/v1/billing/invoices',
          network_ips: 'https://api.dartnode.net/v1/network/ips',
          webhooks: 'https://api.dartnode.net/v1/webhooks',
          deploy: 'https://api.dartnode.net/v1/deploy',
        },
      };
      const { fetch, calls } = createMockFetch([successResponse(account)]);
      const client = new DartNode({ apiKey: 'dnt_test', fetch });

      const result = await client.account.get();
      expect(result).toEqual(account);
      expect(calls[0]!.method).toBe('GET');
      expect(calls[0]!.url).toBe('https://api.dartnode.net/v1/account');
    });
  });

  describe('compute', () => {
    it('covers list, get, power (+ shortcuts), console.createVncSession, getConfig, updateHostname, reinstall, resetPassword', async () => {
      const { fetch, calls } = createMockFetch([
        successResponse({
          services: [],
          pagination: { page: 1, per_page: 10, total: 0, total_pages: 1 },
        }),
        successResponse({ id: 123, hostname: 'web-server-1', status: 'running' }),
        successResponse({ action: 'on', message: 'Power on signal sent' }),
        successResponse({ action: 'off', message: 'Power off signal sent' }),
        successResponse({ action: 'shutdown', message: 'Shutdown signal sent' }),
        successResponse({ action: 'reset', message: 'Reset signal sent' }),
        successResponse({
          url: 'wss://node1.dartnode.net:8443/vnc/vm-123?token=abc',
          token: 'abc',
        }),
        successResponse({
          hostname: 'web-server-1',
          os: 'Ubuntu 24.04',
          os_type: 'linux',
          cpu: 2,
          memory_mb: 4096,
          disk_gb: 80,
          has_root_password: true,
        }),
        successResponse({ hostname: 'web-server-2' }),
        successResponse({ job_id: 'x1y2z3', message: 'OS reinstall queued' }),
        successResponse({ job_id: 'a1b2c3d4', message: 'Root password reset queued' }),
      ]);

      const client = new DartNode({ apiKey: 'dnt_test', fetch });

      const page = await client.compute.list({ status: 'active', per_page: 10 });
      expect(page.items).toEqual([]);

      const vm = await client.compute.get(123);
      expect(vm.id).toBe(123);

      expect((await client.compute.powerOn(123)).action).toBe('on');
      expect((await client.compute.powerOff(123)).action).toBe('off');
      expect((await client.compute.shutdown(123)).action).toBe('shutdown');
      expect((await client.compute.reset(123)).action).toBe('reset');

      const vnc = await client.compute.console.createVncSession(123);
      expect(vnc.token).toBe('abc');

      const cfg = await client.compute.getConfig(123);
      expect(cfg.cpu).toBe(2);

      await client.compute.updateHostname(123, { hostname: 'web-server-2' });

      const reinstall = await client.compute.reinstall(123, { os: 5 });
      expect(reinstall.job_id).toBe('x1y2z3');

      const resetPw = await client.compute.resetPassword(123);
      expect(resetPw.job_id).toBe('a1b2c3d4');

      expect(calls.map((c) => `${c.method} ${c.url}`)).toEqual([
        'GET https://api.dartnode.net/v1/compute?status=active&per_page=10',
        'GET https://api.dartnode.net/v1/compute/123',
        'POST https://api.dartnode.net/v1/compute/123/power',
        'POST https://api.dartnode.net/v1/compute/123/power',
        'POST https://api.dartnode.net/v1/compute/123/power',
        'POST https://api.dartnode.net/v1/compute/123/power',
        'POST https://api.dartnode.net/v1/compute/123/console/vnc',
        'GET https://api.dartnode.net/v1/compute/123/config',
        'PATCH https://api.dartnode.net/v1/compute/123/hostname',
        'POST https://api.dartnode.net/v1/compute/123/reinstall',
        'POST https://api.dartnode.net/v1/compute/123/reset-password',
      ]);
      expect(calls[2]!.json).toEqual({ action: 'on' });
      expect(calls[3]!.json).toEqual({ action: 'off' });
      expect(calls[4]!.json).toEqual({ action: 'shutdown' });
      expect(calls[5]!.json).toEqual({ action: 'reset' });
      expect(calls[8]!.json).toEqual({ hostname: 'web-server-2' });
      expect(calls[9]!.json).toEqual({ os: 5 });
    });

    it('validates compute parameters before sending requests and supports validate: false', async () => {
      const { fetch, calls } = createMockFetch([successResponse({ services: [] })]);
      const client = new DartNode({ apiKey: 'dnt_test', fetch });

      await expect(client.compute.list({ per_page: 101 })).rejects.toBeInstanceOf(
        DartNodeValidationError,
      );
      await expect(client.compute.list({ page: 0 })).rejects.toBeInstanceOf(
        DartNodeValidationError,
      );
      await expect(client.compute.list({ status: '   ' })).rejects.toBeInstanceOf(
        DartNodeValidationError,
      );
      await expect(client.compute.get(0)).rejects.toBeInstanceOf(DartNodeValidationError);
      await expect(client.compute.console.createVncSession(0)).rejects.toBeInstanceOf(
        DartNodeValidationError,
      );
      await expect(client.compute.getConfig(-1)).rejects.toBeInstanceOf(DartNodeValidationError);
      await expect(client.compute.resetPassword(0)).rejects.toBeInstanceOf(DartNodeValidationError);
      await expect(client.compute.power(1, { action: 'reboot' as 'reset' })).rejects.toBeInstanceOf(
        DartNodeValidationError,
      );
      await expect(
        client.compute.updateHostname(1, { hostname: 'bad hostname!' }),
      ).rejects.toBeInstanceOf(DartNodeValidationError);
      await expect(
        client.compute.updateHostname(1, { hostname: 'a'.repeat(256) }),
      ).rejects.toBeInstanceOf(DartNodeValidationError);
      await expect(client.compute.reinstall(1, { os: -1 })).rejects.toBeInstanceOf(
        DartNodeValidationError,
      );
      expect(calls).toHaveLength(0);

      // validate: false bypasses client-side validation
      const unvalidated = new DartNode({ apiKey: 'dnt_test', fetch, validate: false });
      await unvalidated.compute.list({ per_page: 200 });
      expect(calls).toHaveLength(1);
    });

    it('waitFor polls until condition is satisfied and throws WaitTimeoutError on timeout (fake timers)', async () => {
      vi.useFakeTimers();
      const base = { id: 456, hostname: 'new-vm' } as ComputeInstance;
      const { fetch, calls } = createMockFetch([
        successResponse({ ...base, status: 'provisioning' }),
        successResponse({ ...base, status: 'running' }),
      ]);
      const client = new DartNode({ apiKey: 'dnt_test', fetch });

      const readyPromise = client.compute.waitFor(456, (vm) => vm.status === 'running', {
        intervalMs: 1_000,
        timeoutMs: 10_000,
      });
      await vi.advanceTimersByTimeAsync(1_000);
      const ready = await readyPromise;
      expect(ready.status).toBe('running');
      expect(calls).toHaveLength(2);

      const { fetch: fetchNever } = createMockFetch([
        successResponse({ ...base, status: 'provisioning' }),
      ]);
      const client2 = new DartNode({ apiKey: 'dnt_test', fetch: fetchNever });
      const timeoutPromise = client2.compute.waitFor(456, (vm) => vm.status === 'running', {
        intervalMs: 1_000,
        timeoutMs: 2_500,
      });
      const assertion = expect(timeoutPromise).rejects.toBeInstanceOf(WaitTimeoutError);
      await vi.advanceTimersByTimeAsync(3_000);
      await assertion;
    });
  });

  describe('network.ips', () => {
    it('covers list, get, setRdns, clearRdns with IPv4/IPv6 encoding and validation + dot-segment guard', async () => {
      const { fetch, calls } = createMockFetch([
        successResponse({ ips: [{ address: '192.0.2.10', type: 'ipv4' }], total: 1 }),
        successResponse({ address: '2001:db8::1', ptr: 'v6.example.com' }),
        successResponse({ message: 'rDNS updated' }),
        successResponse({ message: 'rDNS cleared' }),
      ]);

      const client = new DartNode({ apiKey: 'dnt_test', fetch });

      const list = await client.network.ips.list();
      expect(list.total).toBe(1);

      await client.network.ips.get('2001:db8::1');
      const setRes = await client.network.ips.setRdns('192.0.2.1', { value: 'mail.example.com' });
      expect(setRes.message).toBe('rDNS updated');

      await client.network.ips.clearRdns('192.0.2.1');

      expect(calls.map((c) => `${c.method} ${c.url}`)).toEqual([
        'GET https://api.dartnode.net/v1/network/ips',
        'GET https://api.dartnode.net/v1/network/ips/2001%3Adb8%3A%3A1',
        'PUT https://api.dartnode.net/v1/network/ips/192.0.2.1/rdns',
        'DELETE https://api.dartnode.net/v1/network/ips/192.0.2.1/rdns',
      ]);
      expect(calls[2]!.json).toEqual({ value: 'mail.example.com' });

      // Validation & path traversal guards
      await expect(client.network.ips.get('   ')).rejects.toBeInstanceOf(DartNodeValidationError);
      await expect(client.network.ips.setRdns('192.0.2.1', { value: '' })).rejects.toBeInstanceOf(
        DartNodeValidationError,
      );
      await expect(client.network.ips.clearRdns('..')).rejects.toBeInstanceOf(
        DartNodeValidationError,
      );
      expect(calls).toHaveLength(4);
    });
  });

  describe('billing', () => {
    it('covers invoices.list (paginated), invoices.get, getBalance and validation', async () => {
      const { fetch, calls } = createMockFetch([
        successResponse({
          invoices: [{ id: 789, status: 'paid', total: 9.95 }],
          pagination: { page: 1, per_page: 25, total: 1, total_pages: 1 },
        }),
        successResponse({
          id: 789,
          status: 'paid',
          total: 9.95,
          items: [{ id: 1, amount: 9.95, quantity: 1, total: 9.95, description: 'VPS' }],
        }),
        successResponse({ balance: -25.5, currency: 'USD' }),
      ]);

      const client = new DartNode({ apiKey: 'dnt_test', fetch });

      const invoices = await client.billing.invoices.list({ status: 'paid' }).toArray();
      expect(invoices).toHaveLength(1);
      expect(invoices[0]!.id).toBe(789);

      const detail = await client.billing.invoices.get(789);
      expect(detail.items).toHaveLength(1);

      const balance = await client.billing.getBalance();
      expect(balance).toEqual({ balance: -25.5, currency: 'USD' });

      expect(calls.map((c) => `${c.method} ${c.url}`)).toEqual([
        'GET https://api.dartnode.net/v1/billing/invoices?status=paid',
        'GET https://api.dartnode.net/v1/billing/invoices/789',
        'GET https://api.dartnode.net/v1/billing/balance',
      ]);

      await expect(client.billing.invoices.list({ per_page: 101 })).rejects.toBeInstanceOf(
        DartNodeValidationError,
      );
      await expect(
        client.billing.invoices.list({ status: 'invalid' as 'paid' }),
      ).rejects.toBeInstanceOf(DartNodeValidationError);
      await expect(client.billing.invoices.get(0)).rejects.toBeInstanceOf(DartNodeValidationError);
      expect(calls).toHaveLength(3);
    });
  });

  describe('deploy', () => {
    it('covers listPlans, listRegions, listOsTemplates, estimate, create and full validation matrix', async () => {
      const baseDeploy: DeployParams = {
        plan_id: 1,
        region: 'us-dal',
        hostname: 'my-server',
        os: 1,
        os_version: 5,
      };
      const fullDeploy: DeployParams = {
        ...baseDeploy,
        ipv4: 0, // IPv6-only valid
        ipv6: 1,
        ddos: false,
        backups: true,
        cycle: 1,
      };

      const { fetch, calls } = createMockFetch([
        successResponse({ plans: [{ id: 1 }] }),
        successResponse({ regions: [{ code: 'us-dal' }] }),
        successResponse({ templates: [{ id: 5 }] }),
        successResponse({ total: 14.9 }),
        successResponse({
          message: 'VM deployment initiated successfully.',
          deploy: { order_id: 'abc123', service_id: 456, status: 'provisioning' },
        }),
        successResponse({
          message: 'VM deployment initiated successfully.',
          deploy: { order_id: 'def456', service_id: 457, status: 'provisioning' },
        }),
      ]);

      const client = new DartNode({ apiKey: 'dnt_test', fetch });

      await client.deploy.listPlans();
      await client.deploy.listRegions();
      await client.deploy.listOsTemplates();
      await client.deploy.estimate(fullDeploy);
      const created = await client.deploy.create(fullDeploy);
      await client.deploy.create(baseDeploy);

      expect(created.deploy.service_id).toBe(456);
      expect(calls[0]!.url).toBe('https://api.dartnode.net/v1/deploy/plans');
      expect(calls[1]!.url).toBe('https://api.dartnode.net/v1/deploy/regions');
      expect(calls[2]!.url).toBe('https://api.dartnode.net/v1/deploy/os-templates');
      expect(calls[3]!.method).toBe('GET');
      expect(calls[3]!.url).toBe(
        'https://api.dartnode.net/v1/deploy/estimate?plan_id=1&region=us-dal&hostname=my-server&os=1&os_version=5&ipv4=0&ipv6=1&ddos=0&backups=1&cycle=1',
      );
      expect(calls[4]!.json).toEqual(fullDeploy);
      expect(calls[5]!.json).toEqual(baseDeploy);

      // Direct & resource validation coverage
      expect(() => validateDeployParams(null as unknown as DeployParams)).toThrow(
        DartNodeValidationError,
      );
      expect(() => validateDeployParams({ ...baseDeploy, plan_id: 0 })).toThrow(
        DartNodeValidationError,
      );
      expect(() => validateDeployParams({ ...baseDeploy, region: '' })).toThrow(
        DartNodeValidationError,
      );
      expect(() => validateDeployParams({ ...baseDeploy, hostname: '  ' })).toThrow(
        DartNodeValidationError,
      );
      expect(() => validateDeployParams({ ...baseDeploy, os: 0 })).toThrow(DartNodeValidationError);
      expect(() => validateDeployParams({ ...baseDeploy, os_version: 0 })).toThrow(
        DartNodeValidationError,
      );
      expect(() => validateDeployParams({ ...baseDeploy, ipv4: -1 })).toThrow(
        DartNodeValidationError,
      );
      expect(() => validateDeployParams({ ...baseDeploy, ipv6: 1.5 })).toThrow(
        DartNodeValidationError,
      );
      expect(() =>
        validateDeployParams({ ...baseDeploy, ddos: 'yes' as unknown as boolean }),
      ).toThrow(DartNodeValidationError);
      expect(() =>
        validateDeployParams({ ...baseDeploy, backups: 1 as unknown as boolean }),
      ).toThrow(DartNodeValidationError);
      await expect(client.deploy.estimate({ ...baseDeploy, cycle: 2 as 1 })).rejects.toBeInstanceOf(
        DartNodeValidationError,
      );
      await expect(client.deploy.create({ ...baseDeploy, cycle: 2 as 1 })).rejects.toBeInstanceOf(
        DartNodeValidationError,
      );
      expect(calls).toHaveLength(6);
    });
  });

  describe('webhooks', () => {
    it('covers list, get, create, update, delete, listEventTypes and full validation', async () => {
      const { fetch, calls } = createMockFetch([
        successResponse({ webhooks: [] }),
        successResponse({ webhook: { id: 'wh_10' }, deliveries: [] }),
        successResponse({ webhook: { id: 10, secret: 'whsec_123' } }),
        successResponse({ webhook: { id: 10, name: 'Renamed' } }),
        successResponse({ deleted: true }),
        successResponse({ events: ['service.provisioned'] }),
      ]);

      const client = new DartNode({ apiKey: 'dnt_test', fetch });

      await client.webhooks.list();
      await client.webhooks.get('wh_10');
      const created = await client.webhooks.create({
        name: 'Production Alerts',
        url: 'https://yourapp.com/webhooks/dartnode',
        events: ['service.provisioned', 'invoice.paid'] as const,
      });
      expect(created.webhook.secret).toBe('whsec_123');

      await client.webhooks.update(10, {
        name: 'Renamed',
        url: 'https://yourapp.com/v2/hook',
        events: ['*'],
      });
      await client.webhooks.delete(10);
      await client.webhooks.listEventTypes();

      expect(calls.map((c) => `${c.method} ${c.url}`)).toEqual([
        'GET https://api.dartnode.net/v1/webhooks',
        'GET https://api.dartnode.net/v1/webhooks/wh_10',
        'POST https://api.dartnode.net/v1/webhooks',
        'PATCH https://api.dartnode.net/v1/webhooks/10',
        'DELETE https://api.dartnode.net/v1/webhooks/10',
        'GET https://api.dartnode.net/v1/webhooks/events',
      ]);
      expect(calls[3]!.json).toEqual({
        name: 'Renamed',
        url: 'https://yourapp.com/v2/hook',
        events: ['*'],
      });

      // Validation errors
      await expect(client.webhooks.get(0)).rejects.toBeInstanceOf(DartNodeValidationError);
      await expect(client.webhooks.delete('..')).rejects.toBeInstanceOf(DartNodeValidationError);
      await expect(
        client.webhooks.create({
          name: 'Bad',
          url: 'http://insecure.example.com/hook',
          events: ['*'],
        }),
      ).rejects.toBeInstanceOf(DartNodeValidationError);
      await expect(
        client.webhooks.create({ name: 'Bad', url: 'not-a-url', events: ['*'] }),
      ).rejects.toBeInstanceOf(DartNodeValidationError);
      await expect(
        client.webhooks.create({
          name: 'Bad',
          url: 'https://secure.example.com/hook',
          events: [],
        }),
      ).rejects.toBeInstanceOf(DartNodeValidationError);
      await expect(
        client.webhooks.create({
          name: 'Bad',
          url: 'https://secure.example.com/hook',
          events: [''],
        }),
      ).rejects.toBeInstanceOf(DartNodeValidationError);
      await expect(
        client.webhooks.update(10, null as unknown as { name: string }),
      ).rejects.toBeInstanceOf(DartNodeValidationError);
      await expect(
        client.webhooks.update(10, { url: 'http://insecure.example.com' }),
      ).rejects.toBeInstanceOf(DartNodeValidationError);
      expect(calls).toHaveLength(6);
    });
  });
});
