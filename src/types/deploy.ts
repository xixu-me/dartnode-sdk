import type { JsonValue, LiteralUnion } from '../core/utils.js';

/** Documented billing cycles (months). */
export type BillingCycle = 1 | 3 | 6 | 12;

export const BILLING_CYCLES: readonly BillingCycle[] = Object.freeze([1, 3, 6, 12]);

/** Body for `POST /v1/deploy` (also used as query for `GET /v1/deploy/estimate`). */
export interface DeployParams {
  /** Plan ID from `GET /v1/deploy/plans`. */
  plan_id: number;
  /** Region code from `GET /v1/deploy/regions`. */
  region: string;
  /** Server hostname. */
  hostname: string;
  /** OS category ID. */
  os: number;
  /** OS template ID. */
  os_version: number;
  /** Number of IPv4 addresses (default: 1). */
  ipv4?: number | undefined;
  /** Number of IPv6 addresses (default: 1). */
  ipv6?: number | undefined;
  /** Enable DDoS protection ($2.95/mo). */
  ddos?: boolean | undefined;
  /** Enable cloud backups ($4.95/mo). */
  backups?: boolean | undefined;
  /** Billing cycle in months: 1, 3, 6, or 12 (default: 1). */
  cycle?: BillingCycle | undefined;
}

export interface DeployedPlan {
  id: number;
  name: string;
  vcpu: number;
  memory_mb: number;
  storage_gb: number;
}

export interface DeployedOs {
  category: string;
  template: string;
}

export interface DeployResult {
  order_id: string;
  service_id: number;
  service_url: string;
  invoice_id: number;
  invoice_url: string;
  status: LiteralUnion<'provisioning'>;
  amount_charged: number;
  recurring_amount: number;
  billing_cycle_months: number;
  /** Date string, e.g. `2026-04-05`. */
  next_due_date: string;
  hostname: string;
  plan: DeployedPlan;
  region: string;
  os: DeployedOs;
}

/** `POST /v1/deploy` response data. Scope: `deploy`. */
export interface DeployResponse {
  message: string;
  deploy: DeployResult;
}

/** Item returned by `GET /v1/deploy/plans`. */
export interface DeployPlan {
  id: number;
  name: string;
  type: string;
  vcpu: number;
  memory_mb: number;
  storage_gb: number;
  monthly_price: number;
  tags: string[];
  in_stock: boolean;
}

/** `GET /v1/deploy/plans` response data. Scope: `deploy.read`. */
export interface DeployPlansResponse {
  plans: DeployPlan[];
}

/** Item returned by `GET /v1/deploy/regions`. */
export interface DeployRegion {
  uuid: string;
  name: string;
  tags: string[];
  available: boolean;
  sold_out: boolean;
}

/** `GET /v1/deploy/regions` response data. Scope: `deploy.read`. */
export interface DeployRegionsResponse {
  regions: DeployRegion[];
}

/** OS template version returned under `GET /v1/deploy/os-templates`. */
export interface DeployOsTemplate {
  id: number;
  template_id: number;
  name: string;
  os_type: string | null;
  os_image: string;
}

/** OS category returned by `GET /v1/deploy/os-templates`. */
export interface DeployOsCategory {
  id: number;
  name: string;
  icon: string;
  os_type: string;
  templates: DeployOsTemplate[];
}

/** `GET /v1/deploy/os-templates` response data. Scope: `deploy.read`. */
export interface DeployOsTemplatesResponse {
  os_categories: DeployOsCategory[];
}

/** Line item returned inside `GET /v1/deploy/estimate`. */
export interface DeployEstimateLineItem {
  name: string;
  desc: string;
  total: number;
  meta: JsonValue[];
  units: number;
  uuid: string;
}

/** Discount details returned inside `GET /v1/deploy/estimate`. */
export interface DeployEstimateDiscount {
  has: boolean;
  amt: number;
  reason: string | null;
  breakdown: JsonValue[];
}

/** Price breakdown object returned by `GET /v1/deploy/estimate`. */
export interface DeployEstimate {
  total_due_now: number;
  recurring_amount: number;
  billing_cycle_months: number;
  next_due_date: string;
  line_items: DeployEstimateLineItem[];
  discount: DeployEstimateDiscount;
  account_credit_available: number;
  can_deploy: boolean;
}

/** `GET /v1/deploy/estimate` response data. Scope: `deploy.read`. */
export interface DeployEstimateResponse {
  estimate: DeployEstimate;
}
