import type { RateLimitInfo } from './rate-limit.js';

const ERROR_HIERARCHY = Symbol.for('dartnode-sdk.errorHierarchy');

function collectErrorHierarchy(
  ctor: abstract new (...args: never[]) => unknown,
): readonly string[] {
  const names: string[] = [];
  let current: unknown = ctor;
  while (typeof current === 'function' && current !== Error && current !== Function.prototype) {
    if (current.name) names.push(current.name);
    current = Object.getPrototypeOf(current);
  }
  return Object.freeze(names);
}

/**
 * Base class for every error thrown by the SDK.
 *
 * Use `instanceof DartNodeError` to catch anything originating from the SDK.
 * Supports `instanceof` reliably even across CJS/ESM dual-package boundaries.
 */
export class DartNodeError extends Error {
  readonly [ERROR_HIERARCHY]: readonly string[];

  constructor(message: string, options?: { cause?: unknown }) {
    super(message, options);
    this.name = new.target.name;
    this[ERROR_HIERARCHY] = collectErrorHierarchy(new.target);
  }

  static override [Symbol.hasInstance](instance: unknown): boolean {
    if (Function.prototype[Symbol.hasInstance].call(this, instance)) return true;
    if (typeof instance !== 'object' || instance === null) return false;
    const hierarchy = (instance as { [ERROR_HIERARCHY]?: readonly string[] })[ERROR_HIERARCHY];
    return Array.isArray(hierarchy) && hierarchy.includes(this.name);
  }
}

/** Thrown when the client is misconfigured (e.g. missing API token). */
export class DartNodeConfigError extends DartNodeError {}

/**
 * Thrown before a request is sent when parameters violate a constraint that is
 * explicitly documented by the DartNode API (e.g. `per_page` max 100).
 */
export class DartNodeValidationError extends DartNodeError {
  /** Name of the offending parameter. */
  readonly param: string;

  constructor(param: string, message: string) {
    super(`Invalid parameter "${param}": ${message}`);
    this.param = param;
  }
}

/** Network-level failure: DNS, connection reset, TLS, etc. */
export class DartNodeConnectionError extends DartNodeError {
  constructor(message = 'Connection error.', options?: { cause?: unknown }) {
    super(message, options);
  }
}

/** The request exceeded the configured timeout. */
export class DartNodeTimeoutError extends DartNodeConnectionError {
  readonly timeoutMs: number;

  constructor(timeoutMs: number, options?: { cause?: unknown }) {
    super(`Request timed out after ${timeoutMs}ms.`, options);
    this.timeoutMs = timeoutMs;
  }
}

/** The request was aborted through a caller-provided `AbortSignal`. */
export class DartNodeAbortError extends DartNodeError {
  constructor(message = 'Request was aborted.', options?: { cause?: unknown }) {
    super(message, options);
  }
}

/**
 * Thrown by the client-side rate limiter (when `rateLimit.strategy` is
 * `"throw"`, or when the required wait exceeds `rateLimit.maxWaitMs`) without
 * the request ever reaching the API.
 */
export class DartNodeRateLimitThrottleError extends DartNodeError {
  readonly category: string;
  /** Epoch milliseconds at which a new request should be allowed. */
  readonly retryAt: number;

  constructor(category: string, retryAt: number) {
    const seconds = Math.max(0, Math.ceil((retryAt - Date.now()) / 1000));
    super(`Client-side rate limit reached for "${category}" requests. Retry in ~${seconds}s.`);
    this.category = category;
    this.retryAt = retryAt;
  }
}

export interface APIErrorInit {
  /** HTTP status code of the response. */
  status: number;
  /** Human-readable message extracted from the response. */
  message: string;
  /**
   * Error code from the response envelope (`data.code`), when present.
   * The live API frequently returns HTTP 200 with
   * `{"success": false, "data": {"error": "...", "code": 500}}`.
   */
  code?: number | string | undefined;
  /** Parsed response body (or raw text when not JSON). */
  body: unknown;
  headers: Headers;
  method: string;
  url: string;
  rateLimit?: RateLimitInfo | undefined;
}

/**
 * The API responded with an error, either via a non-2xx HTTP status or via a
 * `success: false` envelope.
 */
export class DartNodeAPIError extends DartNodeError {
  readonly status: number;
  readonly code: number | string | undefined;
  readonly body: unknown;
  readonly headers: Headers;
  readonly method: string;
  readonly url: string;
  readonly rateLimit: RateLimitInfo | undefined;

  constructor(init: APIErrorInit) {
    super(init.message);
    this.status = init.status;
    this.code = init.code;
    this.body = init.body;
    this.headers = init.headers;
    this.method = init.method;
    this.url = init.url;
    this.rateLimit = init.rateLimit;
  }

  /**
   * The effective, documented status this error represents. For HTTP errors
   * this is the HTTP status; for `success: false` envelopes delivered with
   * HTTP 2xx it is the numeric envelope `code` when available.
   */
  get effectiveStatus(): number {
    if (this.status >= 400) return this.status;
    let numeric: number | undefined;
    if (typeof this.code === 'number') {
      numeric = this.code;
    } else if (typeof this.code === 'string') {
      const trimmed = this.code.trim();
      if (trimmed !== '') numeric = Number(trimmed);
    }
    return numeric !== undefined && Number.isFinite(numeric) ? numeric : this.status;
  }
}

/** 400 – Check your request body and parameters. */
export class BadRequestError extends DartNodeAPIError {}
/** 401 – Token is missing, invalid, or expired. */
export class AuthenticationError extends DartNodeAPIError {}
/** 402 – Insufficient account credit for the action. */
export class PaymentRequiredError extends DartNodeAPIError {}
/** 403 – Token lacks the required scope for this endpoint. */
export class PermissionDeniedError extends DartNodeAPIError {}
/** 404 – Resource doesn't exist or isn't owned by your account. */
export class NotFoundError extends DartNodeAPIError {}
/** 409 – Resource state prevents the action (e.g. VM already running). */
export class ConflictError extends DartNodeAPIError {}
/** 429 – Rate limited; wait and retry. */
export class RateLimitError extends DartNodeAPIError {
  /** Epoch milliseconds when the rate-limit window resets, if known. */
  get retryAt(): number | undefined {
    return this.rateLimit?.resetAt?.getTime();
  }
}
/** 5xx – Something went wrong on DartNode's end. */
export class InternalServerError extends DartNodeAPIError {}

/** Thrown when an incoming webhook fails signature/timestamp verification. */
export class WebhookVerificationError extends DartNodeError {}

/**
 * Thrown when the OAuth authorization callback carries an error (e.g. the
 * user denied the request: `error=access_denied`) or fails the CSRF `state` check.
 */
export class OAuthCallbackError extends DartNodeError {
  /** OAuth error code, e.g. `access_denied` or `state_mismatch`. */
  readonly error: string;
  readonly errorDescription: string | undefined;
  readonly state: string | undefined;

  constructor(error: string, errorDescription: string | undefined, state: string | undefined) {
    super(errorDescription ? `${error}: ${errorDescription}` : error);
    this.error = error;
    this.errorDescription = errorDescription;
    this.state = state;
  }
}

/**
 * Pattern matching the authentication failure message observed from the live
 * API, which is delivered as HTTP 200 + `{"success":false,"data":{"error":"Invalid Authentication","code":500}}`.
 */
const AUTH_FAILURE_PATTERN = /invalid authentication|unauthenticated|unauthori[sz]ed/i;

/** Instantiates the most specific {@link DartNodeAPIError} subclass. */
export function createAPIError(init: APIErrorInit): DartNodeAPIError {
  const probe = new DartNodeAPIError(init);
  let status = probe.effectiveStatus;
  if (AUTH_FAILURE_PATTERN.test(init.message) && (status >= 500 || status < 400)) {
    status = 401;
  }
  switch (status) {
    case 400:
      return new BadRequestError(init);
    case 401:
      return new AuthenticationError(init);
    case 402:
      return new PaymentRequiredError(init);
    case 403:
      return new PermissionDeniedError(init);
    case 404:
      return new NotFoundError(init);
    case 409:
      return new ConflictError(init);
    case 429:
      return new RateLimitError(init);
    default:
      if (status >= 500) return new InternalServerError(init);
      return probe;
  }
}
