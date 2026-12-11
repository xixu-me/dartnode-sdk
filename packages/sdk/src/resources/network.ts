import type { APIPromise } from '../core/api-promise.js';
import type { RequestOptions } from '../core/http-client.js';
import { path } from '../core/utils.js';
import { assertNonEmptyString } from '../core/validation.js';
import type {
  ClearRdnsResponse,
  IpDetailResponse,
  IpListResponse,
  SetRdnsParams,
  SetRdnsResponse,
} from '../types/network.js';
import { APIResource } from './base.js';

/** IP addresses and reverse DNS (`/v1/network/ips`). */
export class IpsResource extends APIResource {
  /**
   * List all IP addresses assigned to your services.
   *
   * `GET /v1/network/ips` · scope `network.read`
   */
  list(options?: RequestOptions): APIPromise<IpListResponse> {
    return this._request<IpListResponse>('GET', '/network/ips', { category: 'read', options });
  }

  /**
   * Get IP detail including rDNS and subnet block.
   *
   * `GET /v1/network/ips/{ip}` · scope `network.read`
   */
  get<T = IpDetailResponse>(ip: string, options?: RequestOptions): APIPromise<T> {
    return this._guard(
      () => assertNonEmptyString('ip', ip),
      () => this._request<T>('GET', path`/network/ips/${ip}`, { category: 'read', options }),
    );
  }

  /**
   * Set (create or update) the reverse DNS record for an IP.
   *
   * `PUT /v1/network/ips/{ip}/rdns` · scope `network.rdns.write`
   */
  setRdns<T = SetRdnsResponse>(
    ip: string,
    params: SetRdnsParams,
    options?: RequestOptions,
  ): APIPromise<T> {
    return this._guard(
      () => {
        assertNonEmptyString('ip', ip);
        assertNonEmptyString('value', params?.value);
      },
      () =>
        this._request<T>('PUT', path`/network/ips/${ip}/rdns`, {
          category: 'write',
          body: { value: params.value },
          options,
        }),
    );
  }

  /**
   * Remove the rDNS record, reverting it to the default ISP hostname.
   *
   * `DELETE /v1/network/ips/{ip}/rdns` · scope `network.rdns.write`
   */
  clearRdns<T = ClearRdnsResponse>(ip: string, options?: RequestOptions): APIPromise<T> {
    return this._guard(
      () => assertNonEmptyString('ip', ip),
      () =>
        this._request<T>('DELETE', path`/network/ips/${ip}/rdns`, { category: 'write', options }),
    );
  }
}

/** Networking. */
export class NetworkResource extends APIResource {
  readonly ips: IpsResource = new IpsResource(this._http);
}
