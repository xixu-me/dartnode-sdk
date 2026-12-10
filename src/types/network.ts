import type { JsonObject, LiteralUnion } from '../core/utils.js';
import type { UndocumentedResponse } from './common.js';

/** Service an IP address is attached to. */
export interface IpAttachment {
  id: number;
  hostname: string;
}

/** Item returned by `GET /v1/network/ips`. */
export interface IpAddress {
  address: string;
  type: LiteralUnion<'ipv4' | 'ipv6'>;
  /** Configured PTR record. */
  ptr: string | null;
  /** PTR record as currently resolved in DNS. */
  resolved_ptr: string | null;
  has_ddos_protection: boolean;
  attached_to: IpAttachment | null;
  url: string;
  rdns_url: string;
}

/** `GET /v1/network/ips` response data. Scope: `network.read`. */
export interface IpListResponse {
  ips: IpAddress[];
  total: number;
}

/** `GET /v1/network/ips/{ip}` – "Get IP detail + rDNS". */
export interface IpDetailResponse extends IpAddress {
  /** Subnet CIDR block (e.g. `192.0.2.0/24`). */
  block?: string | null;
}

/** Body for `PUT /v1/network/ips/{ip}/rdns`. */
export interface SetRdnsParams {
  /** Fully qualified domain name, e.g. `mail.example.com`. */
  value: string;
}

/** `PUT /v1/network/ips/{ip}/rdns` response data (documented examples read `data.message`). */
export interface SetRdnsResponse extends JsonObject {
  message: string;
}

/** `DELETE /v1/network/ips/{ip}/rdns` response data (schema not documented). */
export type ClearRdnsResponse = UndocumentedResponse | null;
