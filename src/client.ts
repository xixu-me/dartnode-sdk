import { APIPromise } from './core/api-promise.js';
import { getTokenType, StaticTokenProvider, type TokenProvider } from './core/auth.js';
import { DartNodeConfigError } from './core/errors.js';
import {
  DEFAULT_BASE_URL,
  HttpClient,
  type HttpClientOptions,
  type HttpMethod,
  type RequestOptions,
} from './core/http-client.js';
import type { RateLimitCategory, RateLimitInfo } from './core/rate-limit.js';
import { readEnv, type QueryParams } from './core/utils.js';
import { AccountResource } from './resources/account.js';
import { BillingResource } from './resources/billing.js';
import { ComputeResource } from './resources/compute.js';
import { DeployResource } from './resources/deploy.js';
import { NetworkResource } from './resources/network.js';
import { WebhooksResource } from './resources/webhooks.js';
import { VERSION } from './version.js';

export interface ClientOptions extends HttpClientOptions {
  /**
   * Service key (`dnt_…`) or OAuth access token (`dno_…`).
   * Defaults to the `DARTNODE_API_TOKEN` environment variable.
   */
  apiKey?: string | undefined;
  /** Dynamic token source (e.g. {@link OAuthTokenProvider}). Mutually exclusive with `apiKey`. */
  tokenProvider?: TokenProvider | undefined;
  /**
   * Allow a long-lived service key (`dnt_…`) to be used from a browser. Service
   * keys grant direct account access and should stay server-side; prefer OAuth
   * access tokens or a backend proxy for web dashboards.
   */
  dangerouslyAllowBrowser?: boolean | undefined;
}

/** Options for {@link DartNode.request}. */
export interface RawRequestOptions extends RequestOptions {
  query?: QueryParams | undefined;
  body?: unknown;
  /** Client-side rate-limit bucket. Default: `read` for GET, otherwise `write`. */
  category?: RateLimitCategory | undefined;
}

function isBrowser(): boolean {
  const g = globalThis as { window?: unknown; document?: unknown };
  return typeof g.window !== 'undefined' && typeof g.document !== 'undefined';
}

/**
 * DartNode API client.
 *
 * ```ts
 * import { DartNode } from '@xixu-me/dartnode-sdk';
 *
 * const client = new DartNode({ apiKey: process.env.DARTNODE_API_TOKEN });
 * const account = await client.account.get();
 * for await (const vm of client.compute.list({ status: 'active' })) {
 *   console.log(vm.id, vm.hostname, vm.status);
 * }
 * ```
 */
export class DartNode {
  static readonly VERSION = VERSION;
  static readonly DEFAULT_BASE_URL = DEFAULT_BASE_URL;

  /** Account profile – `/v1/account`. */
  readonly account: AccountResource;
  /** Compute instances, power, console and configuration – `/v1/compute`. */
  readonly compute: ComputeResource;
  /** IP addresses and reverse DNS – `/v1/network`. */
  readonly network: NetworkResource;
  /** Invoices and balance – `/v1/billing`. */
  readonly billing: BillingResource;
  /** Plans, regions, OS templates, estimates and deployment – `/v1/deploy`. */
  readonly deploy: DeployResource;
  /** Webhook endpoint management – `/v1/webhooks`. */
  readonly webhooks: WebhooksResource;

  /** The underlying transport, shared by all resources. */
  readonly http: HttpClient;

  constructor(options: ClientOptions = {}) {
    if (options.apiKey !== undefined && options.tokenProvider !== undefined) {
      throw new DartNodeConfigError('Pass either `apiKey` or `tokenProvider`, not both.');
    }
    const rawKey = options.tokenProvider
      ? undefined
      : (options.apiKey ?? readEnv('DARTNODE_API_TOKEN'));
    const apiKey = rawKey?.trim() || undefined;
    const tokenProvider =
      options.tokenProvider ?? (apiKey ? new StaticTokenProvider(apiKey) : undefined);
    if (!tokenProvider) {
      throw new DartNodeConfigError(
        'Missing API token. Pass `apiKey` (or `tokenProvider`), or set the DARTNODE_API_TOKEN environment variable.',
      );
    }
    if (
      apiKey &&
      isBrowser() &&
      !options.dangerouslyAllowBrowser &&
      getTokenType(apiKey) === 'service_key'
    ) {
      throw new DartNodeConfigError(
        'Refusing to use a service key (dnt_…) in a browser. Use OAuth access tokens or a backend proxy, or set `dangerouslyAllowBrowser: true`.',
      );
    }

    const baseURL = options.baseURL ?? readEnv('DARTNODE_BASE_URL') ?? DEFAULT_BASE_URL;
    this.http = new HttpClient({ ...options, baseURL, tokenProvider });

    this.account = new AccountResource(this.http);
    this.compute = new ComputeResource(this.http);
    this.network = new NetworkResource(this.http);
    this.billing = new BillingResource(this.http);
    this.deploy = new DeployResource(this.http);
    this.webhooks = new WebhooksResource(this.http);
  }

  /** Base URL in use, e.g. `https://api.dartnode.net/v1`. */
  get baseURL(): string {
    return this.http.baseURL;
  }

  /** Latest `X-RateLimit-*` values observed, keyed by rate-limit category. */
  get rateLimits(): Partial<Record<RateLimitCategory, RateLimitInfo>> {
    return this.http.rateLimiter.snapshot();
  }

  /**
   * Low-level escape hatch: performs an authenticated request against any
   * path under the base URL with the full retry / rate-limit / error pipeline.
   * Prefer the typed resource methods.
   */
  request<T = unknown>(
    method: HttpMethod,
    path: string,
    options: RawRequestOptions = {},
  ): APIPromise<T> {
    const { query, body, category, ...rest } = options;
    return new APIPromise(
      this.http.request<T>({
        method,
        path,
        query,
        body,
        category: category ?? (method === 'GET' ? 'read' : 'write'),
        options: rest,
      }),
    );
  }
}
