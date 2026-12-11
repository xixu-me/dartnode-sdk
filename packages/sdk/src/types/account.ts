/** `GET /v1/account` → `data.account`. */
export interface AccountOrganization {
  id: number;
  name: string;
  country: string;
  state: string;
  city: string;
}

/** HATEOAS links returned by `GET /v1/account`. */
export interface AccountUrls {
  compute: string;
  billing_balance: string;
  invoices: string;
  network_ips: string;
  webhooks: string;
  deploy: string;
}

/** `GET /v1/account` – account profile, user details. Scope: `account.read`. */
export interface Account {
  id: number;
  email: string;
  first_name: string;
  last_name: string;
  profile_name: string;
  is_verified: boolean;
  two_factor_enabled: boolean;
  /** ISO-8601 timestamp. */
  created_at: string;
  /** Present on live API responses. */
  isAdmin?: boolean;
  account: AccountOrganization;
  urls: AccountUrls;
}
