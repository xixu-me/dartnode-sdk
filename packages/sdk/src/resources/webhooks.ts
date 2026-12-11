import type { APIPromise } from '../core/api-promise.js';
import type { RequestOptions } from '../core/http-client.js';
import { path } from '../core/utils.js';
import { DartNodeValidationError } from '../core/errors.js';
import { assertHttpsUrl, assertId, assertNonEmptyString } from '../core/validation.js';
import type {
  CreateWebhookParams,
  CreateWebhookResponse,
  DeleteWebhookResponse,
  UpdateWebhookParams,
  UpdateWebhookResponse,
  WebhookDetailResponse,
  WebhookEventTypesResponse,
  WebhookListResponse,
} from '../types/webhooks.js';
import { APIResource } from './base.js';

export type WebhookId = number | string;

function assertEvents(events: unknown): void {
  if (!Array.isArray(events) || events.length === 0) {
    throw new DartNodeValidationError(
      'events',
      'expected a non-empty array of event types (or ["*"]).',
    );
  }
  events.forEach((event, i) => assertNonEmptyString(`events[${i}]`, event));
}

function pickWebhookFields(params: UpdateWebhookParams): UpdateWebhookParams {
  const out: UpdateWebhookParams = {};
  if (params.name !== undefined) out.name = params.name;
  if (params.url !== undefined) out.url = params.url;
  if (params.events !== undefined) out.events = params.events;
  return out;
}

/** Webhook endpoint management (`/v1/webhooks`). */
export class WebhooksResource extends APIResource {
  /**
   * List webhook endpoints.
   *
   * `GET /v1/webhooks` · scope `webhooks.read`
   */
  list<T = WebhookListResponse>(options?: RequestOptions): APIPromise<T> {
    return this._request<T>('GET', '/webhooks', { category: 'read', options });
  }

  /**
   * Get webhook detail plus recent deliveries. Response schema not documented.
   *
   * `GET /v1/webhooks/{id}` · scope `webhooks.read`
   */
  get<T = WebhookDetailResponse>(id: WebhookId, options?: RequestOptions): APIPromise<T> {
    return this._guard(
      () => assertId('id', id),
      () => this._request<T>('GET', path`/webhooks/${id}`, { category: 'read', options }),
    );
  }

  /**
   * Create a webhook. The signing `secret` is returned **only** in this
   * response – store it to verify deliveries.
   *
   * `POST /v1/webhooks` · scope `webhooks.write`
   */
  create(params: CreateWebhookParams, options?: RequestOptions): APIPromise<CreateWebhookResponse> {
    return this._guard(
      () => {
        assertNonEmptyString('name', params?.name);
        assertHttpsUrl('url', params.url);
        assertEvents(params.events);
      },
      () =>
        this._request<CreateWebhookResponse>('POST', '/webhooks', {
          category: 'write',
          body: { name: params.name, url: params.url, events: params.events },
          options,
        }),
    );
  }

  /**
   * Update a webhook. Field list is not enumerated by the docs; documented
   * create fields are accepted as a partial update.
   *
   * `PATCH /v1/webhooks/{id}` · scope `webhooks.write`
   */
  update<T = UpdateWebhookResponse>(
    id: WebhookId,
    params: UpdateWebhookParams,
    options?: RequestOptions,
  ): APIPromise<T> {
    return this._guard(
      () => {
        assertId('id', id);
        if (params === null || typeof params !== 'object' || Array.isArray(params)) {
          throw new DartNodeValidationError('params', 'expected an object.');
        }
        if (params.name !== undefined) assertNonEmptyString('name', params.name);
        if (params.url !== undefined) assertHttpsUrl('url', params.url);
        if (params.events !== undefined) assertEvents(params.events);
      },
      () =>
        this._request<T>('PATCH', path`/webhooks/${id}`, {
          category: 'write',
          body: pickWebhookFields(params ?? {}),
          options,
        }),
    );
  }

  /**
   * Delete a webhook.
   *
   * `DELETE /v1/webhooks/{id}` · scope `webhooks.write`
   */
  delete<T = DeleteWebhookResponse>(id: WebhookId, options?: RequestOptions): APIPromise<T> {
    return this._guard(
      () => assertId('id', id),
      () => this._request<T>('DELETE', path`/webhooks/${id}`, { category: 'write', options }),
    );
  }

  /**
   * List available event types from the API. For the documented, statically
   * typed list see `WEBHOOK_EVENT_TYPES`.
   *
   * `GET /v1/webhooks/events` · scope `webhooks.read`
   */
  listEventTypes<T = WebhookEventTypesResponse>(options?: RequestOptions): APIPromise<T> {
    return this._request<T>('GET', '/webhooks/events', { category: 'read', options });
  }
}
