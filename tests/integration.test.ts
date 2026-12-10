import { describe, expect, it } from 'vitest';
import { DartNode } from '../src/index.js';

const token = process.env.DARTNODE_API_TOKEN;

/**
 * Optional live read-only smoke test suite against https://api.dartnode.net/v1.
 * Skipped by default; run with:
 *   DARTNODE_API_TOKEN=dnt_... npx vitest run tests/integration.test.ts
 */
describe.skipIf(!token)('Live API read-only integration', () => {
  const client = token ? new DartNode({ apiKey: token, timeout: 15_000 }) : undefined;

  it('fetches account profile with rate-limit headers', async () => {
    const res = await client!.account.get().withResponse();
    expect(res.status).toBe(200);
    expect(typeof res.data.id).toBe('number');
    expect(typeof res.data.email).toBe('string');
    expect(res.data.urls.compute).toContain('/compute');
    expect(res.rateLimit?.limit).toBeGreaterThan(0);
  });

  it('lists compute instances and inspects detail/config if any exist', async () => {
    const page = await client!.compute.list({ per_page: 5 });
    expect(Array.isArray(page.items)).toBe(true);
    expect(page.pagination?.per_page).toBe(5);

    const first = page.items[0];
    if (first) {
      const detail = await client!.compute.get(first.id);
      expect(detail.id).toBe(first.id);
      expect(detail.urls.power).toContain('/power');

      const config = await client!.compute.getConfig(first.id);
      expect(typeof config.hostname).toBe('string');
      expect(typeof config.has_root_password).toBe('boolean');
    }
  });

  it('lists IP addresses and inspects detail if any exist', async () => {
    const list = await client!.network.ips.list();
    expect(Array.isArray(list.ips)).toBe(true);
    expect(typeof list.total).toBe('number');

    const first = list.ips[0];
    if (first) {
      const detail = await client!.network.ips.get(first.address);
      expect(detail.address).toBe(first.address);
    }
  });

  it('fetches billing balance and invoices', async () => {
    const balance = await client!.billing.getBalance();
    expect(typeof balance.balance).toBe('number');
    expect(typeof balance.currency).toBe('string');

    const page = await client!.billing.invoices.list({ per_page: 5 });
    expect(Array.isArray(page.items)).toBe(true);
    const first = page.items[0];
    if (first) {
      const detail = await client!.billing.invoices.get(first.id);
      expect(detail.id).toBe(first.id);
      expect(Array.isArray(detail.items)).toBe(true);
    }
  });

  it('fetches deploy catalog and price estimate', async () => {
    const [plansRes, regionsRes, osRes] = await Promise.all([
      client!.deploy.listPlans(),
      client!.deploy.listRegions(),
      client!.deploy.listOsTemplates(),
    ]);

    expect(plansRes.plans.length).toBeGreaterThan(0);
    expect(regionsRes.regions.length).toBeGreaterThan(0);
    expect(osRes.os_categories.length).toBeGreaterThan(0);

    const plan = plansRes.plans[0]!;
    const region = regionsRes.regions[0]!;
    const osCategory = osRes.os_categories[0]!;
    const osTemplate = osCategory.templates[0]!;

    const est = await client!.deploy.estimate({
      plan_id: plan.id,
      region: region.uuid,
      hostname: 'sdk-integration-check',
      os: osCategory.id,
      os_version: osTemplate.id,
      ddos: false,
      backups: false,
      cycle: 1,
    });
    expect(typeof est.estimate.total_due_now).toBe('number');
    expect(Array.isArray(est.estimate.line_items)).toBe(true);
  });

  it('lists webhooks and webhook event types', async () => {
    const [listRes, eventsRes] = await Promise.all([
      client!.webhooks.list(),
      client!.webhooks.listEventTypes(),
    ]);
    expect(Array.isArray(listRes.webhooks)).toBe(true);
    expect(Object.keys(eventsRes.event_types).length).toBeGreaterThan(0);
  });
});
