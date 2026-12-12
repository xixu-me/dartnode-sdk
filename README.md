# DartNode TypeScript SDK & CLI

[![@dartnode/sdk](https://img.shields.io/npm/v/%40dartnode%2Fsdk?label=%40dartnode%2Fsdk)](https://www.npmjs.com/package/@dartnode/sdk)
[![@dartnode/cli](https://img.shields.io/npm/v/%40dartnode%2Fcli?label=%40dartnode%2Fcli)](https://www.npmjs.com/package/@dartnode/cli)
[![CI](https://github.com/xixu-me/dartnode-sdk/actions/workflows/ci.yml/badge.svg)](https://github.com/xixu-me/dartnode-sdk/actions/workflows/ci.yml)
[![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg)](https://github.com/xixu-me/dartnode-sdk/blob/main/LICENSE)

Unified npm workspaces monorepo maintaining two independently published packages for the [DartNode Cloud REST API v1](https://dartnode.com/developers/api):

| Package                           | Directory      | Description                                                                                                                        |
| --------------------------------- | -------------- | ---------------------------------------------------------------------------------------------------------------------------------- |
| [`@dartnode/sdk`](./packages/sdk) | `packages/sdk` | Zero-dependency, strictly typed TypeScript SDK covering 100% of the DartNode REST API v1 (ESM + CJS, Node.js 20+ & edge runtimes). |
| [`@dartnode/cli`](./packages/cli) | `packages/cli` | Interactive & automation-ready CLI (`dartnode`) built strictly on `@dartnode/sdk`.                                                 |

## Quick Install

```bash
# Core TypeScript SDK
npm install @dartnode/sdk

# Command-line interface
npm install -g @dartnode/cli
```

See each package's documentation for full usage and examples:

- **SDK Documentation**: [`packages/sdk/README.md`](./packages/sdk/README.md)
- **CLI Documentation**: [`packages/cli/README.md`](./packages/cli/README.md)

## Monorepo Development

Requires **Node.js >= 22** for development tooling (`tsup`, `vitest`). Both published packages run on **Node.js >= 20** (`@dartnode/cli` requires `>= 20.17.0`).

```bash
# Install all workspace dependencies (links @dartnode/cli -> local @dartnode/sdk)
npm install

# Run full verification across both packages (format, typecheck, lint, test + coverage, build, package checks)
npm run verify

# Verify or build individual packages
npm run verify:sdk
npm run verify:cli
npm run build
```

## Independent Releases

Each package is versioned and published independently via GitHub Actions OIDC Trusted Publishing:

- **Publish `@dartnode/sdk`**: update `packages/sdk/package.json` & `packages/sdk/src/version.ts`, then push tag `sdk-v<version>` (triggers [`.github/workflows/release-sdk.yml`](./.github/workflows/release-sdk.yml)).
- **Publish `@dartnode/cli`**: update `packages/cli/package.json` & `packages/cli/src/version.ts`, then push tag `cli-v<version>` (triggers [`.github/workflows/release-cli.yml`](./.github/workflows/release-cli.yml)).

Manual publishing from the monorepo root is also supported:

```bash
npm publish -w @dartnode/sdk --access public
npm publish -w @dartnode/cli --access public
```

## License

[MIT](./LICENSE)
