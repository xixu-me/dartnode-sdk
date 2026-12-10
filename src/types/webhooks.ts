import type { JsonObject, JsonValue, LiteralUnion } from '../core/utils.js';
import type { UndocumentedResponse } from './common.js';

/** Service lifecycle events. */
export type ServiceEventType =
  | 'service.provisioned'
  | 'service.suspended'
  | 'service.unsuspended'
  | 'service.terminated'
  | 'service.cancelled'
  | 'service.deployed';

/** Power events. */
export type PowerEventType =
  'service.power.on' | 'service.power.off' | 'service.power.shutdown' | 'service.power.reboot';

/** Billing events. */
export type BillingEventType =
  'invoice.created' | 'invoice.paid' | 'invoice.past_due' | 'refund.issued';

/** Network events. */
export type NetworkEventType = 'ip.attached' | 'ip.detached';

/** Every documented webhook event type. */
export type WebhookEventType =
  ServiceEventType | PowerEventType | BillingEventType | NetworkEventType;

/** Event subscription: a documented event type, `"*"` for all events, or a future API event type. */
export type WebhookEventSubscription = LiteralUnion<WebhookEventType | '*'>;

/** Every documented event type with its official description. */
export const WEBHOOK_EVENT_TYPES: Readonly<Record<WebhookEventType, string>> = Object.freeze({
  'service.provisioned': 'A new service has been provisioned and is ready to use',
  'service.suspended': 'A service has been suspended (usually for non-payment)',
  'service.unsuspended': 'A suspended service has been reactivated',
  'service.terminated': 'A service has been permanently terminated and data deleted',
  'service.cancelled': 'A cancellation request has been submitted for a service',
  'service.deployed': 'A new VM deployment has been initiated via the API',
  'service.power.on': 'A VM has been powered on',
  'service.power.off': 'A VM has been force stopped',
  'service.power.shutdown': 'A graceful shutdown has been initiated on a VM',
  'service.power.reboot': 'A VM has been rebooted',
  'invoice.created': 'A new invoice has been generated',
  'invoice.paid': 'An invoice has been successfully paid',
  'invoice.past_due': 'An invoice is past its due date',
  'refund.issued': 'A refund has been processed to the original payment method',
  'ip.attached': 'An IP address was attached to a service',
  'ip.detached': 'An IP address was detached from a service',
});

/** Body for `POST /v1/webhooks`. */
export interface CreateWebhookParams {
  /** Display name for the webhook. */
  name: string;
  /** HTTPS endpoint URL that will receive events. */
  url: string;
  /** Event types to subscribe to, or `["*"]` for all events. */
  events: readonly WebhookEventSubscription[];
}

/**
 * Body for `PATCH /v1/webhooks/{id}`.
 *
 * The official docs do not enumerate the update fields; the documented
 * create fields are accepted here as a partial update. Use
 * `RequestOptions.extraBody` to send any additional field.
 */
export interface UpdateWebhookParams {
  name?: string | undefined;
  url?: string | undefined;
  events?: readonly WebhookEventSubscription[] | undefined;
}

/** `data.webhook` returned by `POST /v1/webhooks`. */
export interface CreatedWebhook extends JsonObject {
  id: number | string;
  /** Signing secret – returned **only** at creation time. Store it securely. */
  secret: string;
}

/** `POST /v1/webhooks` response data. Scope: `webhooks.write`. */
export interface CreateWebhookResponse extends JsonObject {
  webhook: CreatedWebhook;
}

/** `GET /v1/webhooks` response data. Scope: `webhooks.read`. */
export interface WebhookListResponse {
  webhooks: JsonObject[];
}
/** `GET /v1/webhooks/{id}` – webhook detail + recent deliveries (schema not documented). */
export type WebhookDetailResponse = UndocumentedResponse;
/** `PATCH /v1/webhooks/{id}` response data (schema not documented). */
export type UpdateWebhookResponse = UndocumentedResponse;
/** `DELETE /v1/webhooks/{id}` response data (schema not documented). */
export type DeleteWebhookResponse = UndocumentedResponse | null;
/** `GET /v1/webhooks/events` response data. Scope: `webhooks.read`. */
export interface WebhookEventTypesResponse {
  event_types: Record<string, string>;
}

/* ------------------------------------------------------------------ */
/* Delivered payloads                                                  */
/* ------------------------------------------------------------------ */

/** Documented `data` for `service.provisioned`. */
export interface ServiceProvisionedEventData {
  service_id: number;
  service_type: LiteralUnion<'vps'>;
  status: string;
  hostname: string;
  plan: number;
  region: string;
}

/** Documented `data.items[]` for `invoice.paid`. */
export interface InvoicePaidEventItem {
  description: string;
  amount: number;
  quantity: number;
}

/** Documented `data` for `invoice.paid`. */
export interface InvoicePaidEventData {
  invoice_id: number;
  status: string;
  total: number;
  balance: number;
  items: InvoicePaidEventItem[];
  customer_id: number;
}

/**
 * Maps event types to their payload `data`. Only `service.provisioned` and
 * `invoice.paid` have published examples; all other events are typed as
 * generic JSON objects.
 */
export interface WebhookEventDataMap {
  'service.provisioned': ServiceProvisionedEventData;
  'invoice.paid': InvoicePaidEventData;
}

export type WebhookEventData<T extends string> = T extends keyof WebhookEventDataMap
  ? WebhookEventDataMap[T]
  : { [key: string]: JsonValue };

/** Webhook delivery body. */
export interface WebhookEventOf<T extends string> {
  /** Event ID, e.g. `evt_a1b2c3d4e5f6`. */
  id: string;
  type: T;
  /** ISO-8601 timestamp. */
  created_at: string;
  data: WebhookEventData<T>;
}

/** Discriminated union of every documented webhook event; narrow on `type`. */
export type WebhookEvent = { [K in WebhookEventType]: WebhookEventOf<K> }[WebhookEventType];
