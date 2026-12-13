# Changelog

## Rename to solmarshal (unreleased)

- Renamed from solhaus to solmarshal. This repo mirrors https://github.com/vuolo/solhaus-mcp with every brand, package, and domain reference updated.
- Packages are now `@solmarshal/mcp`, `@solmarshal/cli`, and the `solmarshal-mcp` alias. None of them are published to npm yet.
- Disclaimer now reads: not affiliated with solhaus.fun or any token.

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
