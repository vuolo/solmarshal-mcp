# @solmarshal/mcp

A Solana toolkit for AI agents: safety checks, research, alerts and watchlists, portfolio, swaps, token launch planning, NFTs, and agent limits. Non-custodial: it never holds a key, never asks for a seed phrase, and never signs or sends anything. Actions come back as an unsigned transaction or a wallet link for the user's own wallet, after a safety check.

Site and docs: https://solmarshal.com

## Tools

Safety checks, research, alerts, portfolio, swaps, token launch planning, NFTs, and agent limits. The full list with parameters is in [docs/tools.md](https://github.com/vuolo/solmarshal-mcp/blob/main/docs/tools.md).

Every success response is JSON with `verdict`, `summary`, `confidence`, `citations`, `freshness`, `readOnly: true`, and `data`. No LLM runs on the server. This is not financial advice.

## Run it

Stdio (default), for Claude, Cursor, Grok and other MCP clients:

```bash
npx -y @solmarshal/mcp
```

Example client config:

```json
{
  "mcpServers": {
    "solmarshal": { "command": "npx", "args": ["-y", "@solmarshal/mcp"] }
  }
}
```

Streamable HTTP on your own machine:

```bash
npx -y @solmarshal/mcp http
# PORT=8787 HOST=127.0.0.1 by default, endpoints /mcp and /health
```

## Environment (all optional)

- `HELIUS_API_KEY`, `GOPLUS_API_KEY`: extra token risk inputs. Skipped when unset.
- `RUGCHECK_API_BASE`: defaults to https://api.rugcheck.xyz.
- `PORT`, `HOST`: HTTP transport.
- `SOLMARSHAL_CORS_ORIGIN`, `SOLMARSHAL_TIMEOUT_MS`, `SOLMARSHAL_TRUST_PROXY`, `SOLMARSHAL_RATE_LIMIT`, `SOLMARSHAL_RATE_WINDOW_MS`.

## Use as a library

```js
import { createSolmarshalServer, checkTokenRisk } from "@solmarshal/mcp";
```

Source: https://github.com/vuolo/solmarshal-mcp


## License

MIT
