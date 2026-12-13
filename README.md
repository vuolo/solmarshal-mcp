# solmarshal mcp

[![ci](https://github.com/vuolo/solmarshal-mcp/actions/workflows/ci.yml/badge.svg?branch=main)](https://github.com/vuolo/solmarshal-mcp/actions/workflows/ci.yml)
[![codeql](https://github.com/vuolo/solmarshal-mcp/actions/workflows/codeql.yml/badge.svg?branch=main)](https://github.com/vuolo/solmarshal-mcp/actions/workflows/codeql.yml)
[![license: MIT](https://img.shields.io/badge/license-MIT-blue.svg)](./LICENSE)
[![npm @solmarshal/mcp](https://img.shields.io/npm/v/@solmarshal/mcp.svg?label=%40solmarshal%2Fmcp)](https://www.npmjs.com/package/@solmarshal/mcp)

A Solana toolkit for AI agents: safety checks, research, alerts and watchlists, portfolio, swaps, token launch planning, NFTs, and agent limits. Non-custodial: it never holds a key, never asks for a seed phrase, and never signs or sends anything. Actions come back as an unsigned transaction or a wallet link for the user's own wallet, after a safety check.

- Site: https://solmarshal.com
- Docs: https://solmarshal.com/docs
- Hosted MCP endpoint: https://mcp.solmarshal.com

## Tools

Every tool comes from one capability catalog (packages/mcp/src/catalog.ts). tools/list, the docs, and this table render from it. Read tools return cited facts. Prepare tools return an unsigned transaction or a wallet link, and the user's own wallet signs.

<!-- tools:start (generated from packages/mcp/src/catalog.ts, run npm run docs:tools) -->
| Category | Tool | Type | What it does |
| --- | --- | --- | --- |
| safety checks | `check_token_risk` | read | Checks a token for red flags: extra supply, frozen accounts, and whale-held supply. |
| safety checks | `check_launchpad_site` | read | Tells you if a launchpad or mint site looks like a phishing copy. |
| safety checks | `verify_fee_claims` | read | Checks a promised fee or payout against the venue's published numbers. |
| safety checks | `get_safe_onboarding_guide` | read | Plain-English first steps for whatever you are trying to do. |
| research | `get_token_info` | read | Price, liquidity, volume, top holders and official links for a token. |
| research | `search_tokens` | read | Finds the real token behind a name or ticker and flags copycats. |
| alerts and watchlists | `check_watchlist` | read | Checks your watched tokens against your price and liquidity rules. |
| portfolio | `get_wallet_portfolio` | read | Shows what a wallet holds, what it is worth, and the 24h change. |
| swaps | `get_swap_quote` | read | Shows the route and price from Jupiter before you commit. |
| swaps | `build_swap_transaction` | prepares, you sign | Builds a swap your own wallet signs, after a safety check and your limits. |
| token launch | `plan_token_launch` | prepares, you sign | A step-by-step launch plan with copycat, site and fee checks. |
| nfts | `get_nft_collection` | read | Floor price, listings and volume for an NFT collection. |
| nfts | `get_wallet_nfts` | read | Lists the NFTs a wallet holds, grouped by collection with floors. |
| nfts | `prepare_nft_purchase` | prepares, you sign | Checks a listing against your limits and hands you a buy link for your own wallet. |
| agent mode | `check_agent_policy` | read | Checks an action against your limits before your agent does anything. |
<!-- tools:end -->

Every success response is JSON with `verdict`, `summary`, `confidence`, `citations`, `freshness`, `readOnly: true`, and `data`. `safe` means no red flags were found in the checks that ran, never a guarantee. Every fee is off. No LLM runs on the server. This is not financial advice. Parameters for every tool are in [docs/tools.md](./docs/tools.md).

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

Every push to `main` and every pull request runs lint, typecheck, tests with a coverage gate, build, an MCP stdio and HTTP health smoke test on Node 20 and 22, `npm audit --audit-level=high`, npm registry signature checks, a gitleaks secret scan, and CodeQL. Dependabot opens weekly updates for npm and GitHub Actions. See [SECURITY.md](./SECURITY.md) for the non-custodial design and how to report a vulnerability.

## License

[MIT](./LICENSE).
