# Changelog

All notable changes to `@dartnode/sdk` will be documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [1.0.2] - 2026-12-13

### Security

- Replaced trailing/leading slash regexes with linear-time `stripTrailingSlashes` / `stripLeadingSlashes` helpers in `src/core/utils.ts` and `src/core/http-client.ts`, eliminating polynomial ReDoS risk (`js/polynomial-redos`).
- Sanitized error logging in `examples/oauth-flow.ts` to avoid logging raw OAuth error objects (`js/clear-text-logging`).

## [1.0.1] - 2026-12-13

### Fixed

- Fixed broken `examples/` links and updated monorepo development instructions in `README.md`.

### Changed

- Published via GitHub Actions OIDC Trusted Publishing with SLSA provenance attestation.

## [1.0.0] - 2026-12-11

### Added

- Initial release of `@dartnode/sdk` as an independent package in the DartNode TypeScript monorepo.
- Full coverage of all public DartNode REST API v1 endpoints:
  - Account (`GET /v1/account`)
  - Cloud Compute (`GET /v1/compute`, `GET /v1/compute/{sid}`, `POST /v1/compute/{sid}/power`, `POST /v1/compute/{sid}/console/vnc`, `GET /v1/compute/{sid}/config`, `PATCH /v1/compute/{sid}/hostname`, `POST /v1/compute/{sid}/reinstall`, `POST /v1/compute/{sid}/reset-password`)
  - Networking (`GET /v1/network/ips`, `GET /v1/network/ips/{ip}`, `PUT /v1/network/ips/{ip}/rdns`, `DELETE /v1/network/ips/{ip}/rdns`)
  - Billing (`GET /v1/billing/invoices`, `GET /v1/billing/invoices/{id}`, `GET /v1/billing/balance`)
  - Deploy (`GET /v1/deploy/plans`, `GET /v1/deploy/regions`, `GET /v1/deploy/os-templates`, `GET /v1/deploy/estimate`, `POST /v1/deploy`)
  - Webhooks (`GET /v1/webhooks`, `GET /v1/webhooks/{id}`, `POST /v1/webhooks`, `PATCH /v1/webhooks/{id}`, `DELETE /v1/webhooks/{id}`, `GET /v1/webhooks/events`)
  - OAuth 2.0 (`authorize` URL builder, callback parser/CSRF verification, `POST /v1/oauth/token` for `authorization_code` and `refresh_token`, proactive `OAuthTokenProvider`)
- Core transport layer: Bearer auth (`dnt_`/`dno_`), JSON envelope unwrapping, structured error hierarchy, per-attempt timeout, exponential backoff retries (safe non-idempotent guard), `APIPromise` with `.withResponse()`, async-iterable pagination (`Page` / `PagePromise`), and per-category `RateLimiter`.
- Web Crypto-based webhook HMAC-SHA256 signature verification & replay protection (`verifyWebhookSignature`, `assertValidWebhookSignature`, `constructWebhookEvent`, `computeWebhookSignature`).
- Dual ESM + CJS build with complete `.d.ts` / `.d.cts` type declarations and zero runtime dependencies.
