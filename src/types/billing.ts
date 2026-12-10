import type { LiteralUnion } from '../core/utils.js';
import type { Pagination, PaginationParams } from '../core/pagination.js';

/** Documented invoice status filter values. */
export type InvoiceStatusFilter = 'paid' | 'unpaid' | 'overdue' | 'refunded';

export const INVOICE_STATUS_FILTERS: readonly InvoiceStatusFilter[] = Object.freeze([
  'paid',
  'unpaid',
  'overdue',
  'refunded',
]);

export type InvoiceStatus = LiteralUnion<InvoiceStatusFilter>;

/** Item returned by `GET /v1/billing/invoices`. */
export interface Invoice {
  id: number;
  url: string;
  description: string;
  status: InvoiceStatus;
  total: number;
  credit_applied: number;
  /** ISO-8601 timestamp. */
  due_at: string | null;
  /** ISO-8601 timestamp; `null` while unpaid. */
  paid_at: string | null;
  /** ISO-8601 timestamp. */
  created_at: string;
}

export interface InvoiceItem {
  id: number;
  description: string;
  amount: number;
  quantity: number;
  total: number;
}

/** `GET /v1/billing/invoices/{id}` response data. Scope: `billing.read`. */
export interface InvoiceDetail extends Invoice {
  items: InvoiceItem[];
}

/** Query parameters for `GET /v1/billing/invoices`. */
export interface InvoiceListParams extends PaginationParams {
  status?: InvoiceStatusFilter | undefined;
}

/** `GET /v1/billing/invoices` response data. */
export interface InvoiceListResponse {
  invoices: Invoice[];
  pagination: Pagination;
}

/**
 * `GET /v1/billing/balance` response data.
 *
 * `balance` is **negative when you have credit**: `-25.50` means $25.50 of
 * credit is available.
 */
export interface Balance {
  balance: number;
  currency: LiteralUnion<'USD'>;
}
