# solmarshal mcp

[![ci](https://github.com/vuolo/solmarshal-mcp/actions/workflows/ci.yml/badge.svg?branch=main)](https://github.com/vuolo/solmarshal-mcp/actions/workflows/ci.yml)
[![codeql](https://github.com/vuolo/solmarshal-mcp/actions/workflows/codeql.yml/badge.svg?branch=main)](https://github.com/vuolo/solmarshal-mcp/actions/workflows/codeql.yml)
[![license: MIT](https://img.shields.io/badge/license-MIT-blue.svg)](./LICENSE)
[![npm @solmarshal/mcp](https://img.shields.io/npm/v/@solmarshal/mcp.svg?label=%40solmarshal%2Fmcp)](https://www.npmjs.com/package/@solmarshal/mcp)

Read-only Solana safety and onboarding for AI agents. One MCP server, four cited checks, zero wallet exposure. It never asks for a wallet, a seed phrase, or a signature.

- Site: https://solmarshal.com
- Docs: https://solmarshal.com/docs
- Hosted MCP endpoint: https://mcp.solmarshal.com

> **Not affiliated:** solmarshal is an independent, read-only Solana safety and onboarding MCP server. It has no token and is not affiliated with solhaus.fun or any token.

## What it checks

| Tool | What you get |
| --- | --- |
| `check_token_risk` | Mint and freeze authority, holder concentration, and LP lock signals for a Solana mint. Public RugCheck data, plus Helius and GoPlus when you set keys. |
| `check_launchpad_site` | Phishing and lookalike signals, curated high-risk domains, redirects, and domain age for a launchpad or token creator site. Private and local URLs are blocked. |
| `verify_fee_claims` | Compares a fee or payout sentence to a dated dataset of published fee docs for pump.fun, Raydium, Jupiter, Meteora, and Moonshot. |
| `get_safe_onboarding_guide` | Plain English, read-only steps for exploring tokens, vetting a launchpad, or setting up an AI agent. |

Every success response is JSON with `verdict`, `summary`, `confidence`, `citations`, `freshness`, `readOnly: true`, and `data`. No LLM runs on the server. This is not financial advice. Full details in [docs/tools.md](./docs/tools.md).

## Quickstart

### Hosted remote MCP (no install)

Point any client that speaks Streamable HTTP at:

```
https://mcp.solmarshal.com
```

(`https://mcp.solmarshal.com/mcp` works too.) Example config for clients that take a URL:

```json
{
  "mcpServers": {
    "solmarshal": { "url": "https://mcp.solmarshal.com" }
  }
}
```

### Local stdio with npx

```bash
npx -y @solmarshal/mcp
```

```json
{
  "mcpServers": {
    "solmarshal": { "command": "npx", "args": ["-y", "@solmarshal/mcp"] }
  }
}
```

### The solmarshal CLI

```bash
npx -y @solmarshal/cli              # stdio MCP server (default)
npx -y @solmarshal/cli http         # Streamable HTTP on 127.0.0.1:8787 (/mcp and /health)
npx -y @solmarshal/cli http --port 9000 --host 0.0.0.0
npx -y @solmarshal/cli --help
```

`npx -y solmarshal-mcp` is a short alias for `@solmarshal/mcp`.

## Environment (all optional)

| Variable | Purpose |
| --- | --- |
| `HELIUS_API_KEY`, `GOPLUS_API_KEY` | Extra token risk inputs. Skipped when unset. |
| `RUGCHECK_API_BASE` | Defaults to https://api.rugcheck.xyz. |
| `PORT`, `HOST` | HTTP transport. Defaults 8787 and 127.0.0.1. |
| `SOLMARSHAL_CORS_ORIGIN`, `SOLMARSHAL_TIMEOUT_MS`, `SOLMARSHAL_TRUST_PROXY`, `SOLMARSHAL_RATE_LIMIT`, `SOLMARSHAL_RATE_WINDOW_MS` | HTTP hardening and upstream timeouts. |

Keys stay on your machine. They are never logged and never returned in responses.

## Packages

| Package | Path | What it is |
| --- | --- | --- |
| [`@solmarshal/mcp`](https://www.npmjs.com/package/@solmarshal/mcp) | [packages/mcp](./packages/mcp) | The MCP server (stdio + Streamable HTTP) and a typed library. |
| [`@solmarshal/cli`](https://www.npmjs.com/package/@solmarshal/cli) | [packages/cli](./packages/cli) | The `solmarshal` command. |
| [`solmarshal-mcp`](https://www.npmjs.com/package/solmarshal-mcp) | [packages/solmarshal-mcp](./packages/solmarshal-mcp) | Alias so `npx solmarshal-mcp` works. |

Use it as a library:

```js
import { createSolmarshalServer, checkTokenRisk } from "@solmarshal/mcp";
```

## Develop

Node 20 or newer. Dependencies are pinned and `package-lock.json` is committed, so `npm ci` is reproducible.

```bash
npm ci
npm run lint        # eslint plus brand and secret hygiene
npm run typecheck
npm test            # vitest with an enforced coverage gate
npm run build
npm run smoke       # real stdio initialize + tools/list, plus HTTP /health
npm audit --audit-level=high
```

Or run everything with `npm run check`.

## CI and security

Every push to `main` and every pull request runs lint, typecheck, tests with a coverage gate, build, an MCP stdio and HTTP health smoke test on Node 20 and 22, `npm audit --audit-level=high`, npm registry signature checks, a gitleaks secret scan, and CodeQL. Dependabot opens weekly updates for npm and GitHub Actions. See [SECURITY.md](./SECURITY.md) for the read-only design and how to report a vulnerability.

## License

[MIT](./LICENSE). solmarshal is an independent, read-only Solana safety and onboarding MCP server. It has no token and is not affiliated with solhaus.fun or any token.
