import type { LiteralUnion } from '../core/utils.js';
import type { Pagination, PaginationParams } from '../core/pagination.js';
import type { UndocumentedResponse } from './common.js';

/** VM power state. Documented values: `running`, `stopped`, `provisioning`, `unknown`. */
export type PowerState = LiteralUnion<'running' | 'stopped' | 'provisioning' | 'unknown'>;

/** Billing lifecycle. Documented values: `active`, `suspended`, `terminated`. */
export type ServiceStatus = LiteralUnion<'active' | 'suspended' | 'terminated'>;

/**
 * Values for the `status` filter of `GET /v1/compute`.
 *
 * Official docs list billing states (`active`, `suspended`, `pending`,
 * `terminated`), while live API responses filter by VM power state (`running`,
 * `stopped`, `provisioning`, `unknown`). Both sets are supported.
 */
export type ComputeStatusFilter = LiteralUnion<
  | 'active'
  | 'suspended'
  | 'pending'
  | 'terminated'
  | 'running'
  | 'stopped'
  | 'provisioning'
  | 'unknown'
>;

export const COMPUTE_STATUS_FILTERS = Object.freeze([
  'active',
  'suspended',
  'pending',
  'terminated',
  'running',
  'stopped',
  'provisioning',
  'unknown',
] as const);

/** IP address as embedded in compute instance responses. */
export interface InstanceIpAddress {
  address: string;
  type: LiteralUnion<'ipv4' | 'ipv6'>;
  /** Configured reverse-DNS (PTR) record. */
  ptr: string | null;
  is_primary: boolean;
  has_ddos_protection: boolean;
  /** Present on live API compute responses. */
  gateway?: string | null;
  /** Present on live API compute responses. */
  netmask?: string | null;
  /** API URL of the IP resource. */
  url: string;
  /** API URL of the IP's rDNS resource. */
  rdns_url: string;
}

export interface CpuInfo {
  cores: number;
  usage_percent: number;
}

export interface MemoryInfo {
  total_mb: number;
  used_mb: number;
  usage_percent: number;
}

/** Item returned by `GET /v1/compute`. */
export interface ComputeInstanceSummary {
  /** Unique instance identifier. */
  id: number;
  /** API URL to fetch full instance details. */
  url: string;
  hostname: string;
  /** VM power state. */
  status: PowerState;
  /** Billing lifecycle. */
  service_status: ServiceStatus;
  /** Primary IPv4 address (`null` for IPv6-only or still-provisioning instances). */
  primary_ip: string | null;
  /** All assigned IP addresses with rDNS and DDoS info. */
  ips: InstanceIpAddress[];
  cpu: CpuInfo;
  memory: MemoryInfo;
  /** Disk allocation in GB. */
  disk_gb: number;
  /** Compute region code, e.g. `us-dal`. */
  region: string;
  /** ISO-8601 timestamp. */
  created_at: string;
}

export interface ComputeBilling {
  amount: number;
  term_months: number;
  /** Date string, e.g. `2026-04-10`. */
  next_payment: string;
}

/** HATEOAS links returned by `GET /v1/compute/{sid}`. */
export interface ComputeInstanceUrls {
  power: string;
  console_vnc: string;
  config: string;
}

/** OS identifier object returned by live `/v1/compute/{sid}` and `/config` responses. */
export interface ComputeOsInfo {
  img: number;
  version: number;
}

/** `GET /v1/compute/{sid}` – full instance details. Scope: `services.read`. */
export interface ComputeInstance extends Omit<ComputeInstanceSummary, 'primary_ip'> {
  /** Present in list and live detail responses; not shown in the documented detail example. */
  primary_ip?: string | null;
  /** Operating system name (e.g. `Ubuntu 24.04` in docs) or OS image/version descriptor on live API. */
  os: string | ComputeOsInfo;
  billing: ComputeBilling;
  urls: ComputeInstanceUrls;
}

/** Query parameters for `GET /v1/compute`. */
export interface ComputeListParams extends PaginationParams {
  /** Filter by status. */
  status?: ComputeStatusFilter | undefined;
}

/** `GET /v1/compute` response data. */
export interface ComputeListResponse {
  services: ComputeInstanceSummary[];
  pagination: Pagination;
}

/**
 * Power actions for `POST /v1/compute/{sid}/power`:
 * - `on` – power on the instance (boot from off state)
 * - `off` – immediate power off (like pulling the plug – data loss possible)
 * - `shutdown` – graceful ACPI shutdown signal (recommended)
 * - `reset` – hard reset (power cycle without graceful shutdown)
 */
export type PowerAction = 'on' | 'off' | 'shutdown' | 'reset';

export const POWER_ACTIONS: readonly PowerAction[] = Object.freeze([
  'on',
  'off',
  'shutdown',
  'reset',
]);

export interface PowerParams {
  action: PowerAction;
}

/** `POST /v1/compute/{sid}/power` response data. */
export interface PowerResponse {
  action: PowerAction;
  message: string;
}

/** `POST /v1/compute/{sid}/console/vnc` response data. */
export interface VncConsoleSession {
  /** WebSocket URL with a time-limited token – connect promptly. */
  url: string;
  token: string;
}

/** `GET /v1/compute/{sid}/config` response data. Scope: `services.config.read`. */
export interface ComputeConfig {
  hostname: string;
  /** OS name string (docs example) or OS image/version descriptor on live API. */
  os: string | ComputeOsInfo;
  os_type: LiteralUnion<'linux'>;
  cpu: number;
  memory_mb: number;
  disk_gb: number;
  has_root_password: boolean;
}

/** Body for `PATCH /v1/compute/{sid}/hostname`. */
export interface UpdateHostnameParams {
  /** New hostname (1-255 chars, alphanumeric with dots/dashes). */
  hostname: string;
}

/** Response of `PATCH /v1/compute/{sid}/hostname` (schema not documented). */
export type UpdateHostnameResponse = UndocumentedResponse;

/** Body for `POST /v1/compute/{sid}/reinstall`. */
export interface ReinstallParams {
  /** OS template ID (from `GET /v1/deploy/os-templates`). */
  os: number;
}

/** Response of queued asynchronous jobs (reinstall, reset-password). */
export interface QueuedJobResponse {
  job_id: string;
  message: string;
}
