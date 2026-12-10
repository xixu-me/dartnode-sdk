import type { APIPromise } from '../core/api-promise.js';
import type { RequestOptions } from '../core/http-client.js';
import { loadPage, PagePromise } from '../core/pagination.js';
import { path } from '../core/utils.js';
import { assertOneOf, assertPagination, assertPositiveInteger } from '../core/validation.js';
import {
  INVOICE_STATUS_FILTERS,
  type Balance,
  type Invoice,
  type InvoiceDetail,
  type InvoiceListParams,
  type InvoiceListResponse,
  type InvoiceStatusFilter,
} from '../types/billing.js';
import { APIResource } from './base.js';

/** Invoices (`/v1/billing/invoices`). */
export class InvoicesResource extends APIResource {
  /**
   * List invoices (paginated). Await for one page or `for await` over all.
   *
   * `GET /v1/billing/invoices` · scope `billing.read`
   */
  list(
    params: InvoiceListParams = {},
    options?: RequestOptions,
  ): PagePromise<Invoice, InvoiceListResponse> {
    if (this._validate) {
      try {
        assertPagination(params);
        if (params.status !== undefined) {
          assertOneOf<InvoiceStatusFilter>('status', params.status, INVOICE_STATUS_FILTERS);
        }
      } catch (error) {
        return new PagePromise(Promise.reject(error));
      }
    }
    return loadPage<Invoice, InvoiceListResponse>(
      (page) =>
        this._request<InvoiceListResponse>('GET', '/billing/invoices', {
          category: 'read',
          query: { ...params, page: page ?? params.page },
          options,
        }),
      (raw) => ({ items: raw.invoices ?? [], pagination: raw.pagination }),
      params.page,
    );
  }

  /**
   * Get invoice detail including line items.
   *
   * `GET /v1/billing/invoices/{id}` · scope `billing.read`
   */
  get(id: number, options?: RequestOptions): APIPromise<InvoiceDetail> {
    return this._guard(
      () => assertPositiveInteger('id', id),
      () =>
        this._request<InvoiceDetail>('GET', path`/billing/invoices/${id}`, {
          category: 'read',
          options,
        }),
    );
  }
}

/** Billing: invoices and balance. */
export class BillingResource extends APIResource {
  readonly invoices: InvoicesResource = new InvoicesResource(this._http);

  /**
   * Get the account balance. **Negative means credit**: `-25.50` = $25.50 available.
   *
   * `GET /v1/billing/balance` · scope `billing.read`
   */
  getBalance(options?: RequestOptions): APIPromise<Balance> {
    return this._request<Balance>('GET', '/billing/balance', { category: 'read', options });
  }
}
