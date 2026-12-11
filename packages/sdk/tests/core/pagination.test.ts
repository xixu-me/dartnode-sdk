import { describe, expect, it } from 'vitest';
import { DartNode, DartNodeError } from '../../src/index.js';
import { createMockFetch, successResponse } from '../helpers.js';

function vmItem(id: number) {
  return {
    id,
    url: `https://api.dartnode.net/v1/compute/${id}`,
    hostname: `vm-${id}`,
    status: 'running',
    service_status: 'active',
    primary_ip: `192.0.2.${id}`,
    ips: [],
    cpu: { cores: 2, usage_percent: 5 },
    memory: { total_mb: 2048, used_mb: 512, usage_percent: 25 },
    disk_gb: 40,
    region: 'us-dal',
    created_at: '2026-01-01T00:00:00+00:00',
  };
}

describe('Pagination', () => {
  it('iterates across 3 pages via for-await and Page.iterPages() while preserving filters', async () => {
    const { fetch, calls } = createMockFetch([
      successResponse({
        services: [vmItem(1), vmItem(2)],
        pagination: { page: 1, per_page: 2, total: 5, total_pages: 3 },
      }),
      successResponse({
        services: [vmItem(3), vmItem(4)],
        pagination: { page: 2, per_page: 2, total: 5, total_pages: 3 },
      }),
      successResponse({
        services: [vmItem(5)],
        pagination: { page: 3, per_page: 2, total: 5, total_pages: 3 },
      }),
    ]);

    const client = new DartNode({ apiKey: 'dnt_test', fetch });
    const page1 = await client.compute.list({ status: 'active', per_page: 2 });
    const pageCounts: number[] = [];
    for await (const page of page1.iterPages()) {
      pageCounts.push(page.items.length);
    }

    expect(pageCounts).toEqual([2, 2, 1]);
    expect(calls.map((c) => c.url)).toEqual([
      'https://api.dartnode.net/v1/compute?status=active&per_page=2',
      'https://api.dartnode.net/v1/compute?status=active&per_page=2&page=2',
      'https://api.dartnode.net/v1/compute?status=active&per_page=2&page=3',
    ]);
  });

  it('supports manual page navigation, withResponse, and throws DartNodeError when exhausted', async () => {
    const { fetch } = createMockFetch([
      successResponse({
        services: [vmItem(1), vmItem(2)],
        pagination: { page: 1, per_page: 2, total: 4, total_pages: 2 },
      }),
      successResponse({
        services: [vmItem(3), vmItem(4)],
        pagination: { page: 2, per_page: 2, total: 4, total_pages: 2 },
      }),
    ]);

    const client = new DartNode({ apiKey: 'dnt_test', fetch });
    const { data: page1, status } = await client.compute.list({ per_page: 2 }).withResponse();
    expect(status).toBe(200);
    expect(page1.items.map((x) => x.id)).toEqual([1, 2]);
    expect(page1.hasNextPage()).toBe(true);

    const page2 = await page1.getNextPage();
    expect(page2.items.map((x) => x.id)).toEqual([3, 4]);
    expect(page2.hasNextPage()).toBe(false);
    expect(() => page2.getNextPage()).toThrow(DartNodeError);
  });

  it('guards against infinite loops when server returns non-advancing page numbers and handles stringified numbers', async () => {
    const { fetch, calls } = createMockFetch([
      successResponse({
        services: [vmItem(1)],
        pagination: { page: '1', per_page: '1', total: '2', total_pages: '2' },
      }),
      // Server erroneously returns page 1 again
      successResponse({
        services: [vmItem(1)],
        pagination: { page: '1', per_page: '1', total: '2', total_pages: '2' },
      }),
    ]);

    const client = new DartNode({ apiKey: 'dnt_test', fetch });
    const items = await client.compute.list({ per_page: 1 }).toArray();
    expect(items.map((v) => v.id)).toEqual([1]);
    expect(calls).toHaveLength(2);
    // Stringified "1" was coerced to numeric 1 + 1 = 2 (not "11")
    expect(calls[1]!.url).toContain('page=2');
  });

  it('stops when a page returns empty items or lacks pagination metadata', async () => {
    const mock1 = createMockFetch([
      successResponse({
        services: [],
        pagination: { page: 1, per_page: 25, total: 10, total_pages: 2 },
      }),
    ]);
    const client1 = new DartNode({ apiKey: 'dnt_test', fetch: mock1.fetch });
    expect(await client1.compute.list().toArray()).toEqual([]);
    expect(mock1.calls).toHaveLength(1);

    const mock2 = createMockFetch([successResponse({ services: [vmItem(7)] })]);
    const client2 = new DartNode({ apiKey: 'dnt_test', fetch: mock2.fetch });
    const items = await client2.compute.list().toArray();
    expect(items.map((v) => v.id)).toEqual([7]);
    expect(mock2.calls).toHaveLength(1);
  });

  it('respects toArray(limit) including limit <= 0 without unhandled rejections', async () => {
    const { fetch, calls } = createMockFetch([
      successResponse({
        services: [vmItem(1), vmItem(2), vmItem(3)],
        pagination: { page: 1, per_page: 3, total: 10, total_pages: 4 },
      }),
    ]);

    const client = new DartNode({ apiKey: 'dnt_test', fetch });
    const firstTwo = await client.compute.list({ per_page: 3 }).toArray(2);
    expect(firstTwo.map((v) => v.id)).toEqual([1, 2]);
    expect(calls).toHaveLength(1);

    // limit <= 0 on a failing validation promise must not trigger unhandledRejection
    expect(await client.compute.list({ per_page: 999 }).toArray(0)).toEqual([]);
    expect(await client.compute.list({ per_page: 999 }).toArray(-5)).toEqual([]);
  });
});
