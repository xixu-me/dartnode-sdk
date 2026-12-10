import type { APIPromise } from '../core/api-promise.js';
import { DartNodeError } from '../core/errors.js';
import type { RequestOptions } from '../core/http-client.js';
import { loadPage, PagePromise } from '../core/pagination.js';
import { path, sleep } from '../core/utils.js';
import {
  assertHostname,
  assertNonEmptyString,
  assertOneOf,
  assertPagination,
  assertPositiveInteger,
} from '../core/validation.js';
import {
  POWER_ACTIONS,
  type ComputeConfig,
  type ComputeInstance,
  type ComputeInstanceSummary,
  type ComputeListParams,
  type ComputeListResponse,
  type PowerAction,
  type PowerParams,
  type PowerResponse,
  type QueuedJobResponse,
  type ReinstallParams,
  type UpdateHostnameParams,
  type UpdateHostnameResponse,
  type VncConsoleSession,
} from '../types/compute.js';
import { APIResource } from './base.js';

/** Instance (service) ID. */
export type ServiceId = number;

export interface WaitForOptions {
  /** Poll interval in ms. Default: 5 000. */
  intervalMs?: number | undefined;
  /** Give up after this many ms. Default: 600 000 (10 minutes). */
  timeoutMs?: number | undefined;
  signal?: AbortSignal | undefined;
  /** Per-poll request options. */
  requestOptions?: RequestOptions | undefined;
}

/** Thrown by {@link ComputeResource.waitFor} when the condition is not met in time. */
export class WaitTimeoutError extends DartNodeError {
  readonly lastValue: ComputeInstance | undefined;

  constructor(timeoutMs: number, lastValue: ComputeInstance | undefined) {
    super(`Condition not met within ${timeoutMs}ms.`);
    this.lastValue = lastValue;
  }
}

/** VNC console access (`/v1/compute/{sid}/console/*`). */
export class ComputeConsoleResource extends APIResource {
  /**
   * Create a WebSocket-based VNC console session. The returned URL carries a
   * time-limited token; connect promptly.
   *
   * `POST /v1/compute/{sid}/console/vnc` · scope `services.console` · 10 req/min
   */
  createVncSession(sid: ServiceId, options?: RequestOptions): APIPromise<VncConsoleSession> {
    return this._guard(
      () => assertPositiveInteger('sid', sid),
      () =>
        this._request<VncConsoleSession>('POST', path`/compute/${sid}/console/vnc`, {
          category: 'console',
          options,
        }),
    );
  }
}

/** Cloud compute instances (virtual machines). */
export class ComputeResource extends APIResource {
  readonly console: ComputeConsoleResource = new ComputeConsoleResource(this._http);

  /**
   * List compute instances (paginated). Await for a single page, or iterate
   * with `for await` to walk every instance across all pages.
   *
   * `GET /v1/compute` · scope `services.read`
   */
  list(
    params: ComputeListParams = {},
    options?: RequestOptions,
  ): PagePromise<ComputeInstanceSummary, ComputeListResponse> {
    if (this._validate) {
      try {
        assertPagination(params);
        if (params.status !== undefined) {
          assertNonEmptyString('status', params.status);
        }
      } catch (error) {
        return new PagePromise(Promise.reject(error));
      }
    }
    return loadPage<ComputeInstanceSummary, ComputeListResponse>(
      (page) =>
        this._request<ComputeListResponse>('GET', '/compute', {
          category: 'read',
          query: { ...params, page: page ?? params.page },
          options,
        }),
      (raw) => ({ items: raw.services ?? [], pagination: raw.pagination }),
      params.page,
    );
  }

  /**
   * Get full details for a single instance.
   *
   * `GET /v1/compute/{sid}` · scope `services.read`
   */
  get(sid: ServiceId, options?: RequestOptions): APIPromise<ComputeInstance> {
    return this._guard(
      () => assertPositiveInteger('sid', sid),
      () =>
        this._request<ComputeInstance>('GET', path`/compute/${sid}`, { category: 'read', options }),
    );
  }

  /**
   * Control instance power state.
   *
   * `POST /v1/compute/{sid}/power` · scope `services.power` · 30 req/min
   */
  power(sid: ServiceId, params: PowerParams, options?: RequestOptions): APIPromise<PowerResponse> {
    return this._guard(
      () => {
        assertPositiveInteger('sid', sid);
        assertOneOf<PowerAction>('action', params?.action, POWER_ACTIONS);
      },
      () =>
        this._request<PowerResponse>('POST', path`/compute/${sid}/power`, {
          category: 'power',
          body: { action: params.action },
          options,
        }),
    );
  }

  /** Power on the instance (boot from off state). Shorthand for `power(sid, { action: 'on' })`. */
  powerOn(sid: ServiceId, options?: RequestOptions): APIPromise<PowerResponse> {
    return this.power(sid, { action: 'on' }, options);
  }

  /**
   * Immediate power off – like pulling the plug; data loss possible.
   * Prefer {@link shutdown}. Shorthand for `power(sid, { action: 'off' })`.
   */
  powerOff(sid: ServiceId, options?: RequestOptions): APIPromise<PowerResponse> {
    return this.power(sid, { action: 'off' }, options);
  }

  /** Graceful ACPI shutdown (recommended). Shorthand for `power(sid, { action: 'shutdown' })`. */
  shutdown(sid: ServiceId, options?: RequestOptions): APIPromise<PowerResponse> {
    return this.power(sid, { action: 'shutdown' }, options);
  }

  /** Hard reset (power cycle without graceful shutdown). Shorthand for `power(sid, { action: 'reset' })`. */
  reset(sid: ServiceId, options?: RequestOptions): APIPromise<PowerResponse> {
    return this.power(sid, { action: 'reset' }, options);
  }

  /**
   * View instance configuration.
   *
   * `GET /v1/compute/{sid}/config` · scope `services.config.read`
   */
  getConfig(sid: ServiceId, options?: RequestOptions): APIPromise<ComputeConfig> {
    return this._guard(
      () => assertPositiveInteger('sid', sid),
      () =>
        this._request<ComputeConfig>('GET', path`/compute/${sid}/config`, {
          category: 'read',
          options,
        }),
    );
  }

  /**
   * Update the instance hostname (1-255 chars, alphanumeric with dots/dashes).
   *
   * `PATCH /v1/compute/{sid}/hostname` · scope `services.config.write` · 5 req/min
   */
  updateHostname<T = UpdateHostnameResponse>(
    sid: ServiceId,
    params: UpdateHostnameParams,
    options?: RequestOptions,
  ): APIPromise<T> {
    return this._guard(
      () => {
        assertPositiveInteger('sid', sid);
        assertHostname('hostname', params?.hostname);
      },
      () =>
        this._request<T>('PATCH', path`/compute/${sid}/hostname`, {
          category: 'write',
          body: { hostname: params.hostname },
          options,
        }),
    );
  }

  /**
   * **Destructive.** Reinstall the OS, wiping all data on the instance.
   *
   * `POST /v1/compute/{sid}/reinstall` · scope `services.config.write` · 5 req/min
   */
  reinstall(
    sid: ServiceId,
    params: ReinstallParams,
    options?: RequestOptions,
  ): APIPromise<QueuedJobResponse> {
    return this._guard(
      () => {
        assertPositiveInteger('sid', sid);
        assertPositiveInteger('os', params?.os);
      },
      () =>
        this._request<QueuedJobResponse>('POST', path`/compute/${sid}/reinstall`, {
          category: 'write',
          body: { os: params.os },
          options,
        }),
    );
  }

  /**
   * Queue a root password reset. The new password is delivered by email once
   * the job completes.
   *
   * `POST /v1/compute/{sid}/reset-password` · scope `services.config.write` · 5 req/min
   */
  resetPassword(sid: ServiceId, options?: RequestOptions): APIPromise<QueuedJobResponse> {
    return this._guard(
      () => assertPositiveInteger('sid', sid),
      () =>
        this._request<QueuedJobResponse>('POST', path`/compute/${sid}/reset-password`, {
          category: 'write',
          options,
        }),
    );
  }

  /**
   * Polls `GET /v1/compute/{sid}` until `condition` returns `true`, as
   * recommended by the docs for provisioning and async jobs.
   *
   * ```ts
   * await client.compute.waitFor(456, (vm) => vm.status === 'running');
   * ```
   */
  async waitFor(
    sid: ServiceId,
    condition: (instance: ComputeInstance) => boolean,
    options: WaitForOptions = {},
  ): Promise<ComputeInstance> {
    const intervalMs = options.intervalMs ?? 5_000;
    const timeoutMs = options.timeoutMs ?? 600_000;
    const deadline = Date.now() + timeoutMs;
    let last: ComputeInstance | undefined;
    for (;;) {
      const requestOptions: RequestOptions = { ...options.requestOptions };
      if (options.signal) requestOptions.signal = options.signal;
      last = await this.get(sid, requestOptions);
      if (condition(last)) return last;
      const remaining = deadline - Date.now();
      if (remaining <= 0) throw new WaitTimeoutError(timeoutMs, last);
      await sleep(Math.min(intervalMs, remaining), options.signal);
    }
  }
}
