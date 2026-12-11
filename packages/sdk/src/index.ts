/**
 * DartNode TypeScript SDK.
 *
 * @packageDocumentation
 */
export { DartNode } from './client.js';
export type { ClientOptions, RawRequestOptions } from './client.js';
export { VERSION } from './version.js';

// Core
export { APIPromise } from './core/api-promise.js';
export {
  StaticTokenProvider,
  TOKEN_PREFIXES,
  getTokenType,
  redactToken,
  type TokenProvider,
  type TokenType,
} from './core/auth.js';
export {
  AuthenticationError,
  BadRequestError,
  ConflictError,
  DartNodeAbortError,
  DartNodeAPIError,
  DartNodeConfigError,
  DartNodeConnectionError,
  DartNodeError,
  DartNodeRateLimitThrottleError,
  DartNodeTimeoutError,
  DartNodeValidationError,
  InternalServerError,
  NotFoundError,
  OAuthCallbackError,
  PaymentRequiredError,
  PermissionDeniedError,
  RateLimitError,
  WebhookVerificationError,
  type APIErrorInit,
} from './core/errors.js';
export {
  DEFAULT_BASE_URL,
  DEFAULT_TIMEOUT_MS,
  HttpClient,
  type APIResponse,
  type FetchLike,
  type Hooks,
  type HttpClientOptions,
  type HttpMethod,
  type Logger,
  type RequestEvent,
  type RequestOptions,
  type RequestSpec,
  type ResponseEvent,
  type RetryEvent,
} from './core/http-client.js';
export {
  Page,
  PagePromise,
  type PageContents,
  type PageExtractor,
  type PageFetcher,
} from './core/pagination.js';
export {
  DOCUMENTED_RATE_LIMITS,
  RateLimiter,
  parseRateLimitHeaders,
  type RateLimitCategory,
  type RateLimitInfo,
  type RateLimitOptions,
  type RateLimitStrategy,
} from './core/rate-limit.js';
export {
  DEFAULT_RETRY_OPTIONS,
  type ResolvedRetryOptions,
  type RetryOptions,
} from './core/retry.js';
export type { QueryParams, QueryValue } from './core/utils.js';

// Resources
export { APIResource } from './resources/base.js';
export { AccountResource } from './resources/account.js';
export { BillingResource, InvoicesResource } from './resources/billing.js';
export {
  ComputeConsoleResource,
  ComputeResource,
  WaitTimeoutError,
  type ServiceId,
  type WaitForOptions,
} from './resources/compute.js';
export { DeployResource, validateDeployParams } from './resources/deploy.js';
export { IpsResource, NetworkResource } from './resources/network.js';
export { WebhooksResource, type WebhookId } from './resources/webhooks.js';

// Types
export * from './types/index.js';

// Webhook verification
export {
  DEFAULT_WEBHOOK_TOLERANCE_SECONDS,
  WEBHOOK_HEADERS,
  assertValidWebhookSignature,
  computeWebhookSignature,
  constructWebhookEvent,
  getHeader,
  timingSafeEqual,
  verifyWebhookSignature,
  type ConstructWebhookEventParams,
  type VerifyWebhookSignatureParams,
  type WebhookHeaders,
  type WebhookPayload,
} from './webhooks/signature.js';

// OAuth 2.0
export {
  ALTERNATE_AUTHORIZE_URL,
  DEFAULT_AUTHORIZE_URL,
  DartNodeOAuth,
  OAuthTokenProvider,
  type OAuthClientOptions,
  type OAuthTokenProviderOptions,
} from './oauth/client.js';
