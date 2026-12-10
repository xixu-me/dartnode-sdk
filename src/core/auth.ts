/**
 * Supplies the Bearer token used for each request. Implement this to plug in
 * custom credential storage (keychains, vaults, multi-tenant dashboards...).
 */
export interface TokenProvider {
  /** Returns the token to send as `Authorization: Bearer <token>`. */
  getToken(): string | Promise<string>;
  /**
   * Invoked once when the API rejects the current token (401 / "Invalid
   * Authentication"). Receives the token that failed so concurrent callers can
   * avoid redundant refreshes. Return `true` if a fresh token is now available
   * and the request should be retried once.
   */
  onAuthenticationError?(failedToken?: string): boolean | Promise<boolean>;
}

/** A {@link TokenProvider} for a fixed service key (`dnt_…`) or access token (`dno_…`). */
export class StaticTokenProvider implements TokenProvider {
  readonly #token: string;

  constructor(token: string) {
    this.#token = token;
  }

  getToken(): string {
    return this.#token;
  }
}

/** Documented token prefixes. */
export const TOKEN_PREFIXES = Object.freeze({
  dnt_: 'service_key',
  dna_: 'oauth_client_id',
  dns_: 'oauth_client_secret',
  dno_: 'oauth_access_token',
  dnr_: 'oauth_refresh_token',
  dnc_: 'oauth_authorization_code',
} as const);

export type TokenType = (typeof TOKEN_PREFIXES)[keyof typeof TOKEN_PREFIXES];

/** Identifies a DartNode credential by its documented prefix. */
export function getTokenType(token: string): TokenType | undefined {
  const prefix = token.slice(0, 4) as keyof typeof TOKEN_PREFIXES;
  return Object.prototype.hasOwnProperty.call(TOKEN_PREFIXES, prefix)
    ? TOKEN_PREFIXES[prefix]
    : undefined;
}

/** Masks a secret for logs, keeping only its prefix and last 4 characters. */
export function redactToken(token: string): string {
  if (token.length <= 10) return '****';
  return `${token.slice(0, 4)}…${token.slice(-4)}`;
}
