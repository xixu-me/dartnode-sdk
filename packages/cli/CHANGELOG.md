# Changelog

All notable changes to this project will be documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [1.0.2] - 2026-12-13

### Security

- Replaced trailing-slash URL normalization regexes with linear-time `stripTrailingSlashes` in `src/config/store.ts` and `src/context.ts` (`js/polynomial-redos`).
- Escaped backslashes prior to colons in Zsh `_describe` completion entries (`js/incomplete-sanitization`).

## [1.0.1] - 2026-12-13

### Changed

- Expanded unit test coverage for `webhooks` commands (`get`, live `events`, interactive `create`, payload file/stdin validation, and human-readable signing output).
- Published via GitHub Actions OIDC Trusted Publishing with SLSA provenance attestation.

## [1.0.0] - 2026-12-11

### Added

- Full-featured TypeScript CLI (`dartnode`) built strictly on `@dartnode/sdk`:
  - `auth` & `config`: secure multi-profile configuration (`0o600` permissions, XDG/macOS/Windows paths), Service Key and OAuth 2.0 auto-refreshing profiles, environment variable overrides.
  - `account`, `compute` (`list`, `get`, `power`, `start`, `shutdown`, `stop`, `reset`, `wait`, `console`, `config`, `hostname`, `reinstall`, `reset-password`), `network` (`ips`, `ip`, `rdns set/clear`), `billing` (`balance`, `invoices`, `invoice`), `deploy` (`plans`, `regions`, `os-templates`, `estimate`, `create` with interactive wizard & `--wait`), `webhooks` (`list`, `get`, `events`, `create`, `update`, `delete`, `verify`, `sign`), `oauth` (`scopes`, `authorize-url`, `exchange`, `refresh`), `api`, and `completion` (`bash`, `zsh`, `fish`, `powershell`).
  - `table`, `json`, and `quiet` output formats, ANSI color handling (`NO_COLOR`, `--no-color`, non-TTY), spinners, dangerous-operation confirmations (`--yes` / `--non-interactive`), structured exit codes, and verbose redacted request diagnostics.
