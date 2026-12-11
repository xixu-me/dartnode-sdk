import type { JsonObject } from '../core/utils.js';

export type { JsonObject, JsonValue, LiteralUnion } from '../core/utils.js';
export type { Pagination, PaginationParams } from '../core/pagination.js';

/** Documented success envelope: `{"success": true, "data": {...}}`. */
export interface SuccessEnvelope<T> {
  success: true;
  data: T;
}

/** Documented error envelope: `{"success": false, "message": "..."}`. */
export interface ErrorEnvelope {
  success: false;
  message?: string;
  /** Shape observed from the live API: `{"error": "...", "code": 500}`. */
  data?: { error?: string; code?: number | string };
}

/**
 * Response payload whose schema is **not published** in the official DartNode
 * API documentation. The SDK returns the unwrapped `data` object as-is.
 *
 * Methods returning this type accept a generic parameter, so you can supply
 * your own interface once you know the shape:
 * `client.deploy.listPlans<MyPlans>()`.
 */
export type UndocumentedResponse = JsonObject;

/** Documented OAuth / service-key scopes. */
export type Scope =
  | 'account.read'
  | 'services.read'
  | 'services.power'
  | 'services.console'
  | 'services.config.read'
  | 'services.config.write'
  | 'network.read'
  | 'network.rdns.write'
  | 'billing.read'
  | 'deploy'
  | 'deploy.read'
  | 'webhooks.read'
  | 'webhooks.write';

/** All documented scopes with their official descriptions. */
export const SCOPES: Readonly<Record<Scope, string>> = Object.freeze({
  'account.read': 'View account profile and settings',
  'services.read': 'List and view services and their details',
  'services.power': 'Start, stop, restart, and reset VMs',
  'services.console': 'Create VNC console sessions',
  'services.config.read': 'View service configuration and OS details',
  'services.config.write': 'Modify hostname, reinstall OS, reset password',
  'network.read': 'List IP addresses and view rDNS records',
  'network.rdns.write': 'Create, update, and clear reverse DNS entries',
  'billing.read': 'View invoices, transactions, and account balance',
  deploy: 'Deploy new services using account credit',
  'deploy.read': 'List available plans, regions, and OS templates',
  'webhooks.read': 'List and view webhook endpoints',
  'webhooks.write': 'Create, update, and delete webhooks',
});
