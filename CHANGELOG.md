# Changelog

## Tool registry and integrations (unreleased)

- One capability catalog drives tools/list, docs/tools.md, and the README table. Pricing metadata is present but every fee is off.
- New tools: get_token_info, search_tokens, check_watchlist, get_wallet_portfolio, get_swap_quote, build_swap_transaction, plan_token_launch, get_nft_collection, get_wallet_nfts, prepare_nft_purchase, check_agent_policy.
- Shared providers with SSRF-safe pinned sockets, retries, timeouts, and a short cache: Solana RPC, Jupiter, DexScreener, RugCheck, Magic Eden.
- check_token_risk falls back to on-chain data when RugCheck has no report.
- Site checks recognize official wallet, DEX, launchpad, and NFT marketplace domains. A young domain alone is now caution.
- Settings read SOLMARSHAL_* first and still accept SOLHAUS_*.
- Nothing published to npm.

## Rename to solmarshal (unreleased)

- Renamed from solhaus to solmarshal. This repo mirrors the private solmarshal monorepo with every brand, package, and domain reference updated.
- Packages are now `@solmarshal/mcp`, `@solmarshal/cli`, and the `solmarshal-mcp` alias. None of them are published to npm yet.

## 0.1.1 (unreleased)

- New public home: https://github.com/vuolo/solmarshal-mcp. Package metadata points here.
- Public site, docs, and the hosted MCP endpoint use the registered domain solmarshal.com (`https://solmarshal.com`, `https://mcp.solmarshal.com`).
- `@solmarshal/mcp` adds `"mcpName": "com.solmarshal/mcp"` for the Official MCP Registry.
- Lowercase solmarshal in server `instructions`, package `author`, and citation titles.
- Upstream user agent now reports the real package version.
- zod 4.6.7 (fixes GHSA-mrhx-c7xc-m3w5, high). All dependencies pinned to exact versions.
- New server tests for typed error handling and graceful upstream failure, with an enforced coverage gate.

## 0.1.0 (2026-12-13)

- First release of the MCP server and CLI (originally published under the solhaus package names).
