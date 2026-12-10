import type { TokenProvider } from '../core/auth.js';
import {
  DartNodeConfigError,
  DartNodeError,
  DartNodeValidationError,
  OAuthCallbackError,
} from '../core/errors.js';
import { HttpClient, type HttpClientOptions, type RequestOptions } from '../core/http-client.js';
import { readEnv } from '../core/utils.js';
import type {
  AuthorizationCallbackResult,
  AuthorizationUrlParams,
  ExchangeCodeParams,
  OAuthTokenResponse,
  OAuthTokens,
} from '../types/oauth.js';
import { timingSafeEqual } from '../webhooks/signature.js';

/** Consent page (Step 1). */
export const DEFAULT_AUTHORIZE_URL = 'https://oauth.dartnode.com/authorize';
/** Documented alternative entry point that validates and redirects to the consent domain. */
export const ALTERNATE_AUTHORIZE_URL = 'https://api.dartnode.net/oauth/authorize';

export interface OAuthClientOptions extends Omit<HttpClientOptions, 'rateLimit' | 'validate'> {
  /** `dna_…` client ID. */
  clientId: string;
  /** `dns_…` client secret. **Server-side only.** Required for token exchange/refresh. */
  clientSecret?: string | undefined;
  /** Default redirect URI used by {@link DartNodeOAuth.getAuthorizationUrl} and code exchange. */
  redirectUri?: string | undefined;
  /** Authorization page URL. Default: `https://oauth.dartnode.com/authorize`. */
  authorizeURL?: string | undefined;
}

export interface OAuthTokenProviderOptions {
  /**
   * Refresh this long before expiry. Default 600 000 ms (10 minutes), i.e.
   * the documented best practice of refreshing at the 50-minute mark.
   */
  refreshMarginMs?: number | undefined;
  /**
   * Called with every new token set. **Persist it**: refresh tokens rotate and
   * the previous refresh token is invalidated on each refresh.
   */
  onTokens?: ((tokens: OAuthTokens) => void | Promise<void>) | undefined;
  /** Clock override (epoch ms). */
  now?: (() => number) | undefined;
}

function parseCallbackSearchParams(callback: string | URL | URLSearchParams): URLSearchParams {
  if (callback instanceof URLSearchParams) return callback;
  if (callback instanceof URL) return callback.searchParams;
  if (
    !callback.includes('://') &&
    !callback.includes('/') &&
    !callback.startsWith('?') &&
    callback.includes('=')
  ) {
    return new URLSearchParams(callback);
  }
  return new URL(callback, 'http://localhost').searchParams;
}

/**
 * OAuth 2.0 Authorization Code Grant helper for third-party apps acting on
 * behalf of DartNode users.
 */
export class DartNodeOAuth {
  readonly clientId: string;
  readonly redirectUri: string | undefined;
  readonly authorizeURL: string;
  readonly #clientSecret: string | undefined;
  readonly #http: HttpClient;

  constructor(options: OAuthClientOptions) {
    if (!options?.clientId || options.clientId.trim() === '') {
      throw new DartNodeConfigError('`clientId` is required.');
    }
    this.clientId = options.clientId.trim();
    this.#clientSecret = options.clientSecret?.trim() || undefined;
    this.redirectUri = options.redirectUri;
    this.authorizeURL = options.authorizeURL ?? DEFAULT_AUTHORIZE_URL;
    const httpOptions: HttpClientOptions = { ...options, rateLimit: { strategy: 'off' } };
    const envBase = readEnv('DARTNODE_BASE_URL');
    if (!httpOptions.baseURL && envBase) httpOptions.baseURL = envBase;
    this.#http = new HttpClient(httpOptions);
  }

  /** Generates a cryptographically random `state` value for CSRF protection. */
  static generateState(byteLength = 32): string {
    if (!Number.isInteger(byteLength) || byteLength < 1) {
      throw new DartNodeValidationError('byteLength', 'expected a positive integer.');
    }
    const bytes = new Uint8Array(byteLength);
    globalThis.crypto.getRandomValues(bytes);
    return Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
  }

  /** Converts a token response into an {@link OAuthTokens} set with an absolute expiry. */
  static toTokens(response: OAuthTokenResponse, now: number = Date.now()): OAuthTokens {
    if (
      !response ||
      typeof response.access_token !== 'string' ||
      response.access_token.trim() === '' ||
      typeof response.expires_in !== 'number' ||
      !Number.isFinite(response.expires_in)
    ) {
      throw new DartNodeError('Malformed OAuth token response from server.');
    }
    return {
      accessToken: response.access_token,
      refreshToken: response.refresh_token,
      expiresAt: now + response.expires_in * 1000,
      tokenType: response.token_type,
    };
  }

  /** Step 1: builds the URL to redirect the user to. */
  getAuthorizationUrl(params: AuthorizationUrlParams = {}): string {
    const redirectUri = params.redirectUri ?? this.redirectUri;
    if (!redirectUri) throw new DartNodeConfigError('`redirectUri` is required.');
    const url = new URL(this.authorizeURL);
    url.searchParams.set('client_id', this.clientId);
    url.searchParams.set('redirect_uri', redirectUri);
    url.searchParams.set('response_type', 'code');
    if (params.scopes && params.scopes.length > 0) {
      url.searchParams.set('scope', params.scopes.join(' '));
    }
    if (params.state !== undefined) url.searchParams.set('state', params.state);
    return url.toString();
  }

  /**
   * Step 2: parses the redirect back to your `redirect_uri`, verifies CSRF
   * `state` first (even on error callbacks), and returns the authorization
   * code. Throws {@link OAuthCallbackError} if the state does not match or the
   * user denied access.
   */
  parseCallback(
    callback: string | URL | URLSearchParams,
    options: { expectedState?: string | undefined } = {},
  ): AuthorizationCallbackResult {
    const params = parseCallbackSearchParams(callback);
    const state = params.get('state') ?? undefined;

    if (
      options.expectedState !== undefined &&
      (state === undefined || !timingSafeEqual(state, options.expectedState))
    ) {
      throw new OAuthCallbackError('state_mismatch', 'The state parameter does not match.', state);
    }

    const error = params.get('error');
    if (error) {
      throw new OAuthCallbackError(error, params.get('error_description') ?? undefined, state);
    }

    const code = params.get('code');
    if (!code) {
      throw new OAuthCallbackError('missing_code', 'No authorization code in callback.', state);
    }
    return { code, state };
  }

  /**
   * Step 3: exchanges an authorization code (`dnc_…`, 10-minute, single use)
   * for access and refresh tokens. Server-side only.
   *
   * `POST /v1/oauth/token` with `grant_type=authorization_code`
   */
  async exchangeCode(
    params: ExchangeCodeParams,
    options?: RequestOptions,
  ): Promise<OAuthTokenResponse> {
    const redirectUri = params.redirectUri ?? this.redirectUri;
    if (!params?.code || params.code.trim() === '') {
      throw new DartNodeValidationError('code', 'expected a non-empty authorization code.');
    }
    if (!redirectUri) throw new DartNodeConfigError('`redirectUri` is required.');
    return this.tokenRequest(
      {
        grant_type: 'authorization_code',
        code: params.code,
        client_id: this.clientId,
        client_secret: this.requireSecret(),
        redirect_uri: redirectUri,
      },
      options,
    );
  }

  /**
   * Obtains a new access token (and a new, rotated refresh token).
   *
   * `POST /v1/oauth/token` with `grant_type=refresh_token`
   */
  async refreshToken(refreshToken: string, options?: RequestOptions): Promise<OAuthTokenResponse> {
    if (!refreshToken || refreshToken.trim() === '') {
      throw new DartNodeValidationError('refreshToken', 'expected a non-empty refresh token.');
    }
    return this.tokenRequest(
      {
        grant_type: 'refresh_token',
        refresh_token: refreshToken,
        client_id: this.clientId,
        client_secret: this.requireSecret(),
      },
      options,
    );
  }

  /**
   * Creates a {@link TokenProvider} that proactively refreshes the access
   * token and transparently retries once on authentication failures.
   */
  createTokenProvider(
    tokens: OAuthTokens,
    options: OAuthTokenProviderOptions = {},
  ): OAuthTokenProvider {
    return new OAuthTokenProvider(this, tokens, options);
  }

  private requireSecret(): string {
    if (!this.#clientSecret) {
      throw new DartNodeConfigError(
        '`clientSecret` is required for token requests (server-side only).',
      );
    }
    return this.#clientSecret;
  }

  private async tokenRequest(
    form: Record<string, string>,
    options: RequestOptions | undefined,
  ): Promise<OAuthTokenResponse> {
    const response = await this.#http.request<OAuthTokenResponse>({
      method: 'POST',
      path: '/oauth/token',
      form,
      auth: false,
      options,
    });
    return response.data;
  }
}

class TokenPersistenceError extends Error {
  readonly original: unknown;
  constructor(original: unknown) {
    super('onTokens persistence failed');
    this.original = original;
  }
}

/**
 * Keeps an OAuth access token fresh. Concurrent refreshes are de-duplicated,
 * concurrent 401s on an already-rotated token do not trigger extra rotations,
 * and every new token set is reported through `onTokens` for persistence.
 */
export class OAuthTokenProvider implements TokenProvider {
  #tokens: OAuthTokens;
  #refreshing: Promise<OAuthTokens> | undefined;
  readonly #oauth: DartNodeOAuth;
  readonly #margin: number;
  readonly #onTokens: OAuthTokenProviderOptions['onTokens'];
  readonly #now: () => number;

  constructor(oauth: DartNodeOAuth, tokens: OAuthTokens, options: OAuthTokenProviderOptions = {}) {
    this.#oauth = oauth;
    this.#tokens = { ...tokens };
    this.#margin = options.refreshMarginMs ?? 600_000;
    this.#onTokens = options.onTokens;
    this.#now = options.now ?? Date.now;
  }

  /** The current token set. */
  get tokens(): OAuthTokens {
    return { ...this.#tokens };
  }

  /** Whether the access token is missing, expired, or within the refresh margin. */
  needsRefresh(): boolean {
    return !this.#tokens.accessToken || this.#now() >= this.#tokens.expiresAt - this.#margin;
  }

  async getToken(): Promise<string> {
    if (this.#refreshing || this.needsRefresh()) {
      await this.refresh();
    }
    return this.#tokens.accessToken;
  }

  async onAuthenticationError(failedToken?: string): Promise<boolean> {
    if (this.#refreshing) {
      try {
        await this.#refreshing;
        return true;
      } catch (error) {
        if (error instanceof TokenPersistenceError) throw error.original;
        return false;
      }
    }

    // Another concurrent request already rotated away from `failedToken`.
    if (
      failedToken &&
      this.#tokens.accessToken &&
      this.#tokens.accessToken !== failedToken &&
      !this.needsRefresh()
    ) {
      return true;
    }

    try {
      await this.refreshInternal();
      return true;
    } catch (error) {
      if (error instanceof TokenPersistenceError) throw error.original;
      return false;
    }
  }

  /** Forces a refresh (de-duplicated across concurrent callers). */
  async refresh(): Promise<OAuthTokens> {
    try {
      return await this.refreshInternal();
    } catch (error) {
      if (error instanceof TokenPersistenceError) throw error.original;
      throw error;
    }
  }

  private refreshInternal(): Promise<OAuthTokens> {
    this.#refreshing ??= (async () => {
      try {
        const requestedAt = this.#now();
        const response = await this.#oauth.refreshToken(this.#tokens.refreshToken);
        const tokens = DartNodeOAuth.toTokens(response, requestedAt);
        // Update in-memory tokens before calling onTokens, while keeping
        // `#refreshing` active so concurrent `getToken()` callers wait for
        // persistence to settle before reading the rotated token.
        this.#tokens = tokens;
        try {
          await this.#onTokens?.({ ...tokens });
        } catch (persistError) {
          throw new TokenPersistenceError(persistError);
        }
        return { ...tokens };
      } finally {
        this.#refreshing = undefined;
      }
    })();
    return this.#refreshing;
  }
}
