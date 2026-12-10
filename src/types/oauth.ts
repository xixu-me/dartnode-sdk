import type { LiteralUnion } from '../core/utils.js';
import type { Scope } from './common.js';

/** `POST /v1/oauth/token` response data. */
export interface OAuthTokenResponse {
  /** `dno_…` access token (1 hour). */
  access_token: string;
  /** `dnr_…` refresh token (30 days; rotated on every refresh). */
  refresh_token: string;
  /** Access-token lifetime in seconds (3600). */
  expires_in: number;
  token_type: LiteralUnion<'Bearer'>;
}

/** Normalised token set with an absolute expiry, suitable for persistence. */
export interface OAuthTokens {
  accessToken: string;
  refreshToken: string;
  /** Epoch milliseconds at which the access token expires. */
  expiresAt: number;
  tokenType: string;
}

/** Parameters for building the authorization URL (Step 1). */
export interface AuthorizationUrlParams {
  /** Must exactly match one of your registered redirect URIs. Defaults to the client's `redirectUri`. */
  redirectUri?: string | undefined;
  /** Requested scopes (defaults to the app's registered scopes when omitted). */
  scopes?: readonly LiteralUnion<Scope>[] | undefined;
  /** Random CSRF token (recommended). Verify it on callback. */
  state?: string | undefined;
}

/** Parameters for exchanging an authorization code (Step 3). */
export interface ExchangeCodeParams {
  /** `dnc_…` authorization code (expires after 10 minutes, single use). */
  code: string;
  /** Must match the `redirect_uri` used in Step 1. Defaults to the client's `redirectUri`. */
  redirectUri?: string | undefined;
}

/** Successful authorization callback. */
export interface AuthorizationCallbackResult {
  code: string;
  state: string | undefined;
}
