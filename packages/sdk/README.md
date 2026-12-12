# @dartnode/sdk

[![npm version](https://img.shields.io/npm/v/%40dartnode%2Fsdk)](https://www.npmjs.com/package/@dartnode/sdk)
[![CI](https://github.com/xixu-me/dartnode-sdk/actions/workflows/ci.yml/badge.svg)](https://github.com/xixu-me/dartnode-sdk/actions/workflows/ci.yml)
[![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg)](https://github.com/xixu-me/dartnode-sdk/blob/main/LICENSE)

A production-grade, zero-dependency TypeScript SDK for the [DartNode REST API v1](https://dartnode.com/developers/api). Built as a standalone core library designed to power CLIs, web dashboards, and infrastructure automation.

## Features

- **100% official API v1 coverage** — Account, Cloud Compute (instances, power, VNC console, config, hostname, OS reinstall, password reset), Networking & rDNS, Billing (invoices & balance), Deploy (plans, regions, OS templates, price estimate, deploy), Webhooks CRUD + Event Types, and OAuth 2.0.
- **Strict TypeScript types** — Accurate request/response types derived strictly from official docs, with generic escape hatches for endpoints whose response schemas are not published.
- **Zero runtime dependencies** — Uses standard `fetch` and Web Crypto (`crypto.subtle`). Works on Node.js 20+ (ESM & CJS) and modern edge runtimes.
- **Production transport layer** — Unified Bearer authentication (`dnt_` service keys and `dno_` OAuth tokens), automatic envelope unwrapping, structured error hierarchy, per-attempt timeouts, safe exponential-backoff retries, async-iterable pagination, and per-category rate-limit tracking.
- **Webhooks & OAuth 2.0** — Constant-time HMAC-SHA256 webhook signature verification with 5-minute replay protection, plus full Authorization Code Grant flow with proactive token refresh and refresh-token rotation handling.

## Installation

```bash
npm install @dartnode/sdk
```

Requires **Node.js >= 20** (or any runtime providing `fetch` and `crypto.subtle`).

## Quick Start

```ts
import { DartNode } from '@dartnode/sdk';

// Reads `DARTNODE_API_TOKEN` automatically if `apiKey` is omitted
const client = new DartNode({
  apiKey: process.env.DARTNODE_API_TOKEN,
});

// Fetch account profile
const account = await client.account.get();
console.log(`Hello, ${account.first_name} ${account.last_name}!`);

// Stream every VM across all pages
for await (const vm of client.compute.list()) {
  console.log(`${vm.id}: ${vm.hostname} (${vm.status}) - ${vm.primary_ip}`);
}

// Graceful shutdown
await client.compute.shutdown(123);
```

## API Coverage

Every public endpoint documented at `https://dartnode.com/developers/api` is mapped to a modular resource:

| Resource      | Method                                                                           | Endpoint                                      | Required Scope          |
| ------------- | -------------------------------------------------------------------------------- | --------------------------------------------- | ----------------------- |
| **Account**   | `client.account.get()`                                                           | `GET /v1/account`                             | `account.read`          |
| **Compute**   | `client.compute.list(params?)`                                                   | `GET /v1/compute`                             | `services.read`         |
|               | `client.compute.get(sid)`                                                        | `GET /v1/compute/{sid}`                       | `services.read`         |
|               | `client.compute.power(sid, { action })`                                          | `POST /v1/compute/{sid}/power`                | `services.power`        |
|               | `client.compute.powerOn(sid)` / `shutdown(sid)` / `powerOff(sid)` / `reset(sid)` | `POST /v1/compute/{sid}/power`                | `services.power`        |
|               | `client.compute.console.createVncSession(sid)`                                   | `POST /v1/compute/{sid}/console/vnc`          | `services.console`      |
|               | `client.compute.getConfig(sid)`                                                  | `GET /v1/compute/{sid}/config`                | `services.config.read`  |
|               | `client.compute.updateHostname(sid, { hostname })`                               | `PATCH /v1/compute/{sid}/hostname`            | `services.config.write` |
|               | `client.compute.reinstall(sid, { os })`                                          | `POST /v1/compute/{sid}/reinstall`            | `services.config.write` |
|               | `client.compute.resetPassword(sid)`                                              | `POST /v1/compute/{sid}/reset-password`       | `services.config.write` |
| **Network**   | `client.network.ips.list()`                                                      | `GET /v1/network/ips`                         | `network.read`          |
|               | `client.network.ips.get(ip)`                                                     | `GET /v1/network/ips/{ip}`                    | `network.read`          |
|               | `client.network.ips.setRdns(ip, { value })`                                      | `PUT /v1/network/ips/{ip}/rdns`               | `network.rdns.write`    |
|               | `client.network.ips.clearRdns(ip)`                                               | `DELETE /v1/network/ips/{ip}/rdns`            | `network.rdns.write`    |
| **Billing**   | `client.billing.invoices.list(params?)`                                          | `GET /v1/billing/invoices`                    | `billing.read`          |
|               | `client.billing.invoices.get(id)`                                                | `GET /v1/billing/invoices/{id}`               | `billing.read`          |
|               | `client.billing.getBalance()`                                                    | `GET /v1/billing/balance`                     | `billing.read`          |
| **Deploy**    | `client.deploy.listPlans()`                                                      | `GET /v1/deploy/plans`                        | `deploy.read`           |
|               | `client.deploy.listRegions()`                                                    | `GET /v1/deploy/regions`                      | `deploy.read`           |
|               | `client.deploy.listOsTemplates()`                                                | `GET /v1/deploy/os-templates`                 | `deploy.read`           |
|               | `client.deploy.estimate(params)`                                                 | `GET /v1/deploy/estimate`                     | `deploy.read`           |
|               | `client.deploy.create(params)`                                                   | `POST /v1/deploy`                             | `deploy`                |
| **Webhooks**  | `client.webhooks.list()`                                                         | `GET /v1/webhooks`                            | `webhooks.read`         |
|               | `client.webhooks.get(id)`                                                        | `GET /v1/webhooks/{id}`                       | `webhooks.read`         |
|               | `client.webhooks.create(params)`                                                 | `POST /v1/webhooks`                           | `webhooks.write`        |
|               | `client.webhooks.update(id, params)`                                             | `PATCH /v1/webhooks/{id}`                     | `webhooks.write`        |
|               | `client.webhooks.delete(id)`                                                     | `DELETE /v1/webhooks/{id}`                    | `webhooks.write`        |
|               | `client.webhooks.listEventTypes()`                                               | `GET /v1/webhooks/events`                     | `webhooks.read`         |
| **OAuth 2.0** | `oauth.getAuthorizationUrl(params?)`                                             | `GET https://oauth.dartnode.com/authorize`    | —                       |
|               | `oauth.exchangeCode(params)`                                                     | `POST /v1/oauth/token` (`authorization_code`) | —                       |
|               | `oauth.refreshToken(refreshToken)`                                               | `POST /v1/oauth/token` (`refresh_token`)      | —                       |

> [!NOTE]
> All documented and live-verified read endpoints (`deploy.listPlans`, `deploy.listRegions`, `deploy.listOsTemplates`, `deploy.estimate`, `network.ips.get`, `webhooks.list`, `webhooks.listEventTypes`) are strongly typed. Endpoints whose response schemas are still unpublished (`compute.updateHostname`, `network.ips.clearRdns`, `webhooks.get`, `webhooks.update`, `webhooks.delete`) return `UndocumentedResponse` (`JsonObject`) and accept a generic override (`<T>`) so you can supply your own type without the SDK guessing fields.

## Configuration

```ts
const client = new DartNode({
  apiKey: process.env.DARTNODE_API_TOKEN, // or pass `tokenProvider`
  baseURL: 'https://api.dartnode.net/v1', // or DARTNODE_BASE_URL env var
  timeout: 30_000, // per-attempt timeout (ms)
  retry: {
    maxRetries: 2,
    initialDelayMs: 500,
    maxDelayMs: 8_000,
    maxRateLimitWaitMs: 60_000,
    retryNonIdempotent: false, // protects POST /v1/deploy from duplicates
  },
  rateLimit: {
    strategy: 'wait', // 'wait' | 'throw' | 'off'
    enforceDocumentedLimits: false, // optional local sliding window
    maxWaitMs: 60_000,
  },
  hooks: {
    onRequest: (e) => {
      /* headers.authorization is redacted */
    },
    onResponse: (e) => {
      /* status, durationMs, rateLimit */
    },
    onRetry: (e) => {
      /* delayMs, error */
    },
  },
});
```

> [!IMPORTANT]
> **Browser safety**: Service keys (`dnt_…`) grant direct access to your account and are refused automatically in browser environments. Use OAuth 2.0 access tokens (`dno_…`) or a backend proxy for web dashboards.

### Inspecting Raw HTTP Metadata

Every resource method returns an `APIPromise<T>` which resolves to the unwrapped `data` field, and also supports `.withResponse()` to access HTTP status, headers, attempt count, and parsed `X-RateLimit-*` values:

```ts
const { data, status, rateLimit, attempts } = await client.account.get().withResponse();
```

### Pagination

Paginated endpoints (`compute.list`, `billing.invoices.list`) return a `PagePromise` that can be awaited as a single page or consumed as an async iterable:

```ts
// Auto-paginate across every page
for await (const invoice of client.billing.invoices.list({ status: 'paid', per_page: 50 })) {
  console.log(invoice.id, invoice.total);
}

// Collect up to N items into an array
const firstTen = await client.compute.list({ per_page: 10 }).toArray(10);

// Manual page control
let page = await client.compute.list({ page: 1, per_page: 25 });
while (page.hasNextPage()) {
  page = await page.getNextPage();
}
```

### Polling Async Operations

Deployments, OS reinstalls, and root password resets run asynchronously. Use `client.compute.waitFor()` to poll `GET /v1/compute/{sid}`:

```ts
const { deploy } = await client.deploy.create({
  plan_id: 1,
  region: 'us-dal',
  hostname: 'web-01',
  os: 1,
  os_version: 5,
  backups: true,
  cycle: 1,
});

const instance = await client.compute.waitFor(deploy.service_id, (vm) => vm.status === 'running', {
  intervalMs: 10_000,
  timeoutMs: 10 * 60_000,
});
```

### Rate Limit Management

The SDK tracks DartNode's four documented endpoint categories (`read`: 120/min, `power`: 30/min, `console`: 10/min, `write`: 5/min) using server `X-RateLimit-*` headers and optional local sliding windows:

```ts
console.log(client.rateLimits);
// { read: { limit: 120, remaining: 118, reset: 1700000060, resetAt: Date } }
```

When a `429 Too Many Requests` is returned, the SDK waits until `Retry-After` / `X-RateLimit-Reset` (taking the later time when both are present, plus a 250ms buffer) and retries automatically, as long as the wait does not exceed `retry.maxRateLimitWaitMs`.

### Error Handling

All SDK errors extend `DartNodeError`, and API errors map to specific subclasses:

| Status | Error Class                      | Meaning                                                   |
| ------ | -------------------------------- | --------------------------------------------------------- |
| `400`  | `BadRequestError`                | Invalid request body or parameters                        |
| `401`  | `AuthenticationError`            | Missing, invalid, or expired token                        |
| `402`  | `PaymentRequiredError`           | Insufficient account credit                               |
| `403`  | `PermissionDeniedError`          | Token lacks required scope                                |
| `404`  | `NotFoundError`                  | Resource does not exist or is not owned                   |
| `409`  | `ConflictError`                  | Resource state prevents the action                        |
| `429`  | `RateLimitError`                 | Rate limited (`error.retryAt`)                            |
| `5xx`  | `InternalServerError`            | DartNode server error                                     |
| —      | `DartNodeConfigError`            | Client or OAuth misconfiguration (e.g. missing API token) |
| —      | `DartNodeValidationError`        | Client-side validation failure (before request)           |
| —      | `DartNodeTimeoutError`           | Per-attempt timeout exceeded                              |
| —      | `DartNodeAbortError`             | Caller aborted via `AbortSignal`                          |
| —      | `DartNodeConnectionError`        | Network/transport failure                                 |
| —      | `DartNodeRateLimitThrottleError` | Client-side rate limit reached                            |
| —      | `WaitTimeoutError`               | `compute.waitFor()` condition not met before timeout      |
| —      | `WebhookVerificationError`       | Webhook signature or timestamp verification failed        |
| —      | `OAuthCallbackError`             | OAuth callback returned an error or CSRF `state` mismatch |

> [!TIP]
> The SDK also checks the `success` field on `200 OK` responses, normalizing DartNode's envelope errors (`{"success": false, "data": {"error": "...", "code": ...}}`) into the same error hierarchy.

### Webhook Signature Verification

Verify incoming deliveries (`X-DartNode-Signature`, `X-DartNode-Timestamp`) using Web Crypto HMAC-SHA256 with constant-time comparison and 5-minute replay protection:

```ts
import { constructWebhookEvent, WebhookVerificationError } from '@dartnode/sdk';

// Pass the raw request body (string | Uint8Array | ArrayBuffer), never re-serialized JSON
try {
  const event = await constructWebhookEvent({
    payload: rawBody,
    headers: req.headers,
    secret: process.env.DARTNODE_WEBHOOK_SECRET!,
  });

  if (event.type === 'service.provisioned') {
    console.log('Ready:', event.data.service_id, event.data.hostname);
  }
} catch (err) {
  if (err instanceof WebhookVerificationError) {
    // Return HTTP 401
  }
}
```

### OAuth 2.0

```ts
import { DartNode, DartNodeOAuth } from '@dartnode/sdk';

const oauth = new DartNodeOAuth({
  clientId: process.env.DARTNODE_OAUTH_CLIENT_ID!,
  clientSecret: process.env.DARTNODE_OAUTH_CLIENT_SECRET!,
  redirectUri: 'https://yourapp.com/oauth/callback',
});

// 1. Redirect user
const state = DartNodeOAuth.generateState();
const url = oauth.getAuthorizationUrl({ scopes: ['account.read', 'services.read'], state });

// 2. Parse callback & verify CSRF state
const { code } = oauth.parseCallback(callbackUrl, { expectedState: state });

// 3. Exchange code (server-side)
const initial = DartNodeOAuth.toTokens(await oauth.exchangeCode({ code }));

// 4. Use proactive auto-refreshing TokenProvider (refreshes 10 min before expiry)
const tokenProvider = oauth.createTokenProvider(initial, {
  onTokens: async (rotated) => {
    await saveTokensToDatabase(rotated);
  },
});

const client = new DartNode({ tokenProvider });
```

> [!WARNING]
> DartNode invalidates the old refresh token on every refresh. Always persist the rotated token set inside `onTokens`.

## Examples

TypeScript examples are available in [`packages/sdk/examples/`](https://github.com/xixu-me/dartnode-sdk/tree/main/packages/sdk/examples):

- [`examples/quickstart.ts`](https://github.com/xixu-me/dartnode-sdk/blob/main/packages/sdk/examples/quickstart.ts) — Account profile, credit balance, and paginated VM listing with hooks
- [`examples/deploy-and-rdns.ts`](https://github.com/xixu-me/dartnode-sdk/blob/main/packages/sdk/examples/deploy-and-rdns.ts) — Catalog browsing, cost estimate, VM deploy, readiness polling, and rDNS
- [`examples/webhook-server.ts`](https://github.com/xixu-me/dartnode-sdk/blob/main/packages/sdk/examples/webhook-server.ts) — Native Node HTTP server verifying webhook signatures and narrowing event types
- [`examples/oauth-flow.ts`](https://github.com/xixu-me/dartnode-sdk/blob/main/packages/sdk/examples/oauth-flow.ts) — End-to-end OAuth 2.0 flow with automatic token refresh

## Development

Run from `packages/sdk` (or pass `-w @dartnode/sdk` from the monorepo root):

```bash
npm run typecheck      # Type-check src, tests, and examples
npm run lint           # Run ESLint
npm run test:coverage  # Run Vitest unit tests with V8 coverage
npm run build          # Build ESM + CJS bundles and .d.ts / .d.cts declarations
npm run check:package  # Validate exports and types with publint + attw
npm run verify         # Run the full verification pipeline

# Optional live read-only integration test (requires a real API token)
DARTNODE_API_TOKEN=dnt_... npx vitest run tests/integration.test.ts
```
