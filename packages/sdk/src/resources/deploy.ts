import type { APIPromise } from '../core/api-promise.js';
import type { RequestOptions } from '../core/http-client.js';
import { DartNodeValidationError } from '../core/errors.js';
import {
  assertBoolean,
  assertNonEmptyString,
  assertNonNegativeInteger,
  assertOneOf,
  assertPositiveInteger,
} from '../core/validation.js';
import {
  BILLING_CYCLES,
  type BillingCycle,
  type DeployEstimateResponse,
  type DeployOsTemplatesResponse,
  type DeployParams,
  type DeployPlansResponse,
  type DeployRegionsResponse,
  type DeployResponse,
} from '../types/deploy.js';
import { APIResource } from './base.js';

/** Validates a deploy request against the documented parameter table. */
export function validateDeployParams(params: DeployParams): void {
  if (params === null || typeof params !== 'object') {
    throw new DartNodeValidationError('params', 'expected an object.');
  }
  assertPositiveInteger('plan_id', params.plan_id);
  assertNonEmptyString('region', params.region);
  assertNonEmptyString('hostname', params.hostname);
  assertPositiveInteger('os', params.os);
  assertPositiveInteger('os_version', params.os_version);
  if (params.ipv4 !== undefined) assertNonNegativeInteger('ipv4', params.ipv4);
  if (params.ipv6 !== undefined) assertNonNegativeInteger('ipv6', params.ipv6);
  if (params.ddos !== undefined) assertBoolean('ddos', params.ddos);
  if (params.backups !== undefined) assertBoolean('backups', params.backups);
  if (params.cycle !== undefined) assertOneOf<BillingCycle>('cycle', params.cycle, BILLING_CYCLES);
}

function pickDeployParams(params: DeployParams): DeployParams {
  const out: DeployParams = {
    plan_id: params.plan_id,
    region: params.region,
    hostname: params.hostname,
    os: params.os,
    os_version: params.os_version,
  };
  if (params.ipv4 !== undefined) out.ipv4 = params.ipv4;
  if (params.ipv6 !== undefined) out.ipv6 = params.ipv6;
  if (params.ddos !== undefined) out.ddos = params.ddos;
  if (params.backups !== undefined) out.backups = params.backups;
  if (params.cycle !== undefined) out.cycle = params.cycle;
  return out;
}

/**
 * Provision new virtual machines using account credit.
 * Flow: browse options → estimate cost → deploy.
 */
export class DeployResource extends APIResource {
  /**
   * List available plans.
   *
   * `GET /v1/deploy/plans` · scope `deploy.read`
   */
  listPlans<T = DeployPlansResponse>(options?: RequestOptions): APIPromise<T> {
    return this._request<T>('GET', '/deploy/plans', { category: 'read', options });
  }

  /**
   * List compute regions.
   *
   * `GET /v1/deploy/regions` · scope `deploy.read`
   */
  listRegions<T = DeployRegionsResponse>(options?: RequestOptions): APIPromise<T> {
    return this._request<T>('GET', '/deploy/regions', { category: 'read', options });
  }

  /**
   * List OS templates grouped by OS category.
   *
   * `GET /v1/deploy/os-templates` · scope `deploy.read`
   */
  listOsTemplates<T = DeployOsTemplatesResponse>(options?: RequestOptions): APIPromise<T> {
    return this._request<T>('GET', '/deploy/os-templates', { category: 'read', options });
  }

  /**
   * Get a price breakdown for a deploy request before committing. Takes the
   * same parameters as {@link create}, sent as query parameters.
   *
   * `GET /v1/deploy/estimate` · scope `deploy.read`
   */
  estimate<T = DeployEstimateResponse>(
    params: DeployParams,
    options?: RequestOptions,
  ): APIPromise<T> {
    return this._guard(
      () => validateDeployParams(params),
      () =>
        this._request<T>('GET', '/deploy/estimate', {
          category: 'read',
          query: { ...pickDeployParams(params) },
          options,
        }),
    );
  }

  /**
   * Deploy a new VM, charging account credit. **Not retried** on 5xx/network
   * errors by default to avoid duplicate deployments.
   *
   * `POST /v1/deploy` · scope `deploy` · 5 req/min
   */
  create(params: DeployParams, options?: RequestOptions): APIPromise<DeployResponse> {
    return this._guard(
      () => validateDeployParams(params),
      () =>
        this._request<DeployResponse>('POST', '/deploy', {
          category: 'write',
          body: pickDeployParams(params),
          options,
        }),
    );
  }
}
