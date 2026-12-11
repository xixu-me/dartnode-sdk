# @dartnode/cli

[![npm version](https://img.shields.io/npm/v/%40dartnode%2Fcli)](https://www.npmjs.com/package/@dartnode/cli)
[![CI](https://github.com/xixu-me/dartnode-sdk/actions/workflows/ci.yml/badge.svg)](https://github.com/xixu-me/dartnode-sdk/actions/workflows/ci.yml)
[![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg)](https://github.com/xixu-me/dartnode-sdk/blob/main/LICENSE)

Official-grade, interactive & automation-ready TypeScript CLI (`dartnode`) for DartNode Cloud — built directly on [`@dartnode/sdk`](https://www.npmjs.com/package/@dartnode/sdk).

## Features

- **100% SDK-backed** — Every API request, OAuth grant, retry, rate-limit window, pagination loop, and webhook signature check runs through `@dartnode/sdk`.
- **Full DartNode API v1 coverage** — `account`, `compute` (power, VNC console, config, hostname, reinstall, password reset, polling), `network` (IPs & rDNS), `billing` (balance & invoices), `deploy` (catalog, cost estimate, interactive deploy wizard), `webhooks` (CRUD + offline sign/verify), `oauth` (consent URLs, token exchange/refresh), and `api` escape hatch.
- **Secure multi-environment profiles** — Cross-platform config storage (`0o600` permissions on POSIX; XDG on Linux/macOS, `%APPDATA%` on Windows), profile switching (`--profile` / `DARTNODE_PROFILE`), `DARTNODE_API_TOKEN` override, and automatic OAuth refresh-token rotation persistence.
- **Interactive & CI-ready** — Guided prompts and cost previews in TTY, strict `--yes` / `--non-interactive` guards for destructive or billable actions, `table` / `json` / `quiet` outputs, structured exit codes, and dynamic shell completions (`bash`, `zsh`, `fish`, `powershell`).

## Installation

```bash
npm install -g @dartnode/cli
```

Or run directly without global installation:

```bash
npx @dartnode/cli --help
```

Requires **Node.js >= 20.17.0** (works on Linux, macOS, and Windows).

## Quick Start

```bash
# 1. Authenticate and verify your token (stored with 0600 permissions)
dartnode auth login

# 2. Inspect your account and credit balance
dartnode account get
dartnode billing balance

# 3. List all compute instances across all pages
dartnode compute list --all

# 4. Launch the interactive VM deployment wizard
dartnode deploy create
```

## Authentication & Multi-Environment Profiles

Credentials are resolved in the following precedence order:

1. `--token <token>` CLI flag
2. `DARTNODE_API_TOKEN` environment variable
3. Selected profile in `config.json` (`--profile <name>` > `DARTNODE_PROFILE` > active profile)

Config file locations:

- Override: `DARTNODE_CONFIG=/path/to/config.json`
- Linux / macOS: `${XDG_CONFIG_HOME:-~/.config}/dartnode/config.json` (`0600`)
- Windows: `%APPDATA%\dartnode\config.json`

```bash
# Configure separate environments
dartnode -p prod auth login
dartnode -p staging auth login --base-url https://staging.dartnode.net/v1

# List and switch profiles
dartnode auth profiles
dartnode auth switch prod

# Inspect redacted configuration and active auth
dartnode auth status
dartnode config show
```

> [!IMPORTANT]
> Secrets are never printed in `config show`, `auth profiles`, `auth status`, or `--verbose` logs. On POSIX systems, config directories are created with `0700` and config files are written atomically with `0600` permissions.

## Command Reference

### Global Options

| Flag                    | Description                                                       |
| ----------------------- | ----------------------------------------------------------------- |
| `-p, --profile <name>`  | Profile to use (`DARTNODE_PROFILE`)                               |
| `--token <token>`       | Override Bearer token for this command                            |
| `--base-url <url>`      | Override API base URL (`DARTNODE_BASE_URL`)                       |
| `--timeout <ms>`        | Per-attempt request timeout in milliseconds                       |
| `--max-retries <n>`     | Maximum retries on transient errors                               |
| `-o, --output <format>` | Output format: `table` (default), `json`, `quiet`                 |
| `--no-color`            | Disable ANSI colors (also respects `NO_COLOR`)                    |
| `-y, --yes`             | Skip confirmation prompts (for CI/automation)                     |
| `--non-interactive`     | Disable prompts; fail fast if input/confirmation is needed        |
| `-v, --verbose`         | Print redacted HTTP diagnostics & rate-limit counters to `stderr` |

### Compute (`compute` / `vm`)

```bash
dartnode compute list --all
dartnode compute list --status running -o json
dartnode compute get 123
dartnode compute start 123
dartnode compute shutdown 123            # Graceful ACPI shutdown
dartnode compute stop 123 --yes          # Hard power off (requires confirmation)
dartnode compute reset 123 --yes         # Hard reset (requires confirmation)
dartnode compute wait 123 --status running --wait-timeout 300000
dartnode compute console 123             # Time-limited WebSocket VNC URL
dartnode compute config 123
dartnode compute hostname 123 web-01.example.com
dartnode compute reinstall 123 --os 21   # Destructive: requires typing ID or --yes
dartnode compute reset-password 123 --yes
```

### Deploy (`deploy`)

```bash
dartnode deploy plans --in-stock
dartnode deploy regions --available
dartnode deploy os-templates

# Estimate cost before deploying
dartnode deploy estimate \
  --plan 1 --region us-south --hostname web-01 \
  --os 6 --os-version 21 --backups --cycle 1

# Automated deployment + wait until running
dartnode deploy create \
  --plan 1 --region us-south --hostname web-01 \
  --os 6 --os-version 21 --backups --cycle 1 \
  --yes --wait -o json
```

### Networking & rDNS (`network` / `net`)

```bash
dartnode network ips
dartnode network ip 192.0.2.10
dartnode network rdns set 192.0.2.10 mail.example.com
dartnode network rdns clear 192.0.2.10 --yes
```

### Billing (`billing`)

```bash
dartnode billing balance
dartnode billing invoices --status paid --all
dartnode billing invoice 789
```

### Webhooks (`webhooks` / `webhook`)

```bash
dartnode webhooks events
dartnode webhooks list
dartnode webhooks create \
  --name "Production Alerts" \
  --url https://yourapp.com/webhooks/dartnode \
  --event service.provisioned,invoice.paid
dartnode webhooks update 10 --name "Renamed"
dartnode webhooks delete 10 --yes

# Offline HMAC-SHA256 signing & verification helpers (also accepts stdin via `--payload-file -` or `DARTNODE_WEBHOOK_SECRET`)
dartnode webhooks sign --payload '{"id":"evt_1"}' --secret whsec_...
cat payload.json | dartnode webhooks verify \
  --payload-file - \
  --signature v1=... --timestamp 1700000000 --secret whsec_...
```

### OAuth 2.0 (`oauth`) & Raw SDK Escape Hatch (`api`)

```bash
dartnode oauth scopes
dartnode oauth authorize-url \
  --client-id dna_... --redirect-uri https://yourapp.com/callback \
  --scope "account.read services.read"
# Also supports DARTNODE_OAUTH_CLIENT_SECRET / DARTNODE_OAUTH_REFRESH_TOKEN env vars
dartnode oauth exchange \
  --code dnc_... --client-id dna_... --client-secret dns_... \
  --redirect-uri https://yourapp.com/callback --save-profile oauth-app

# Raw authenticated request routed through SDK transport (retries + rate-limiting)
dartnode api GET /account -o json
```

## Shell Completions

```bash
# Bash (~/.bashrc)
eval "$(dartnode completion bash)"

# Zsh (~/.zshrc)
eval "$(dartnode completion zsh)"

# Fish (~/.config/fish/config.fish)
dartnode completion fish | source

# PowerShell ($PROFILE)
dartnode completion powershell | Out-String | Invoke-Expression
```

## Automation & Exit Codes

| Exit Code | Meaning                                                    |
| --------- | ---------------------------------------------------------- |
| `0`       | Success                                                    |
| `1`       | General / server / network error                           |
| `2`       | Usage, validation, or missing configuration / confirmation |
| `3`       | Authentication (`401`) or permission/scope (`403`) error   |
| `4`       | Resource not found (`404`)                                 |
| `5`       | Conflict (`409`) or insufficient account credit (`402`)    |
| `6`       | Rate limit exceeded (`429` or client-side throttle)        |
| `130`     | Interrupted by user (`Ctrl+C` or cancelled confirmation)   |

> [!TIP]
> Combine `-o quiet` or `-o json` with `--non-interactive` and `--yes` in scripts and CI pipelines. When `-o json` is set, errors are also emitted as structured JSON objects on `stderr`.

## Development

```bash
npm run format:check   # Check Prettier formatting
npm run typecheck      # Type-check src and tests
npm run lint           # Run ESLint
npm run test:coverage  # Run Vitest suite with V8 coverage
npm run build          # Build ESM library + executable bin
npm run check:package  # Validate package metadata with publint
npm run verify         # Run the full verification pipeline
```
