import { APIPromise } from './api-promise.js';
import { DartNodeError } from './errors.js';
import type { APIResponse } from './http-client.js';

/** Pagination metadata returned by paginated list endpoints. */
export interface Pagination {
  page: number;
  per_page: number;
  total: number;
  total_pages: number;
}

/**
 * Documented pagination query parameters.
 * `page` defaults to 1; `per_page` defaults to 25 (max 100).
 */
export interface PaginationParams {
  page?: number | undefined;
  per_page?: number | undefined;
}

export interface PageContents<Item> {
  items: Item[];
  pagination: Pagination | undefined;
}

export type PageFetcher<Raw> = (page: number | undefined) => APIPromise<Raw>;
export type PageExtractor<Item, Raw> = (raw: Raw) => PageContents<Item>;

function toFiniteNumber(value: unknown): number | undefined {
  const n = typeof value === 'number' ? value : Number(value);
  return Number.isFinite(n) ? n : undefined;
}

/**
 * A single page of results. Iterate it with `for await` to walk every item
 * across all subsequent pages.
 */
export class Page<Item, Raw = unknown> implements AsyncIterable<Item> {
  /** Items on this page. */
  readonly items: Item[];
  /** Pagination metadata (`page`, `per_page`, `total`, `total_pages`). */
  readonly pagination: Pagination | undefined;
  /** The raw, unwrapped `data` object for this page. */
  readonly raw: Raw;
  readonly #fetchPage: PageFetcher<Raw>;
  readonly #extract: PageExtractor<Item, Raw>;

  constructor(raw: Raw, fetchPage: PageFetcher<Raw>, extract: PageExtractor<Item, Raw>) {
    const { items, pagination } = extract(raw);
    this.raw = raw;
    this.items = items;
    this.pagination = pagination;
    this.#fetchPage = fetchPage;
    this.#extract = extract;
  }

  /**
   * Per the API docs, iterate until `page` equals `total_pages` or the result
   * set is empty.
   */
  hasNextPage(): boolean {
    if (!this.pagination || this.items.length === 0) return false;
    const current = toFiniteNumber(this.pagination.page);
    const total = toFiniteNumber(this.pagination.total_pages);
    if (current === undefined || total === undefined) return false;
    return current < total;
  }

  /** Fetches the next page. Throws {@link DartNodeError} if there is none; check {@link hasNextPage} first. */
  getNextPage(): PagePromise<Item, Raw> {
    if (!this.hasNextPage() || !this.pagination) {
      throw new DartNodeError(
        'No next page available. Check hasNextPage() before calling getNextPage().',
      );
    }
    const current = toFiniteNumber(this.pagination.page)!;
    return loadPage(this.#fetchPage, this.#extract, current + 1);
  }

  /** Iterates over this page and every following page, guarding against non-advancing page metadata. */
  async *iterPages(): AsyncGenerator<Page<Item, Raw>, void, undefined> {
    yield this;
    if (!this.hasNextPage()) return;

    let prevPageNum = toFiniteNumber(this.pagination?.page);
    let page = await this.getNextPage();
    let nextPageNum = toFiniteNumber(page.pagination?.page);
    if (prevPageNum !== undefined && nextPageNum !== undefined && nextPageNum <= prevPageNum) {
      return;
    }
    yield page;

    while (page.hasNextPage()) {
      prevPageNum = nextPageNum;
      page = await page.getNextPage();
      nextPageNum = toFiniteNumber(page.pagination?.page);
      if (prevPageNum !== undefined && nextPageNum !== undefined && nextPageNum <= prevPageNum) {
        return;
      }
      yield page;
    }
  }

  async *[Symbol.asyncIterator](): AsyncGenerator<Item, void, undefined> {
    for await (const page of this.iterPages()) {
      yield* page.items;
    }
  }
}

/**
 * Awaitable as a {@link Page}, and directly async-iterable over every item on
 * every page:
 *
 * ```ts
 * const page = await client.compute.list({ per_page: 50 });
 * for await (const vm of client.compute.list()) console.log(vm.hostname);
 * ```
 */
export class PagePromise<Item, Raw = unknown>
  extends APIPromise<Page<Item, Raw>>
  implements AsyncIterable<Item>
{
  async *[Symbol.asyncIterator](): AsyncGenerator<Item, void, undefined> {
    const page = await this;
    yield* page;
  }

  /** Collects items across pages into an array, optionally stopping at `limit` items. */
  async toArray(limit = Number.POSITIVE_INFINITY): Promise<Item[]> {
    const out: Item[] = [];
    if (limit <= 0) {
      // Prevent unhandled promise rejection from the eagerly-started request.
      void this.withResponse().catch(() => {});
      return out;
    }
    for await (const item of this) {
      out.push(item);
      if (out.length >= limit) break;
    }
    return out;
  }
}

export function loadPage<Item, Raw>(
  fetchPage: PageFetcher<Raw>,
  extract: PageExtractor<Item, Raw>,
  page: number | undefined,
): PagePromise<Item, Raw> {
  const responsePromise = fetchPage(page)
    .withResponse()
    .then((response): APIResponse<Page<Item, Raw>> => ({
      ...response,
      data: new Page(response.data, fetchPage, extract),
    }));
  return new PagePromise(responsePromise);
}
