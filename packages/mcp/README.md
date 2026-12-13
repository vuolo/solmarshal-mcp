# @solmarshal/mcp

Read-only Solana safety and onboarding MCP server. Four cited checks, zero wallet exposure. It never asks for a wallet, a seed phrase, or a signature.

Site and docs: https://solmarshal.com

## Tools

- `check_token_risk`: mint and freeze authority, holder concentration, and LP signals for a Solana mint (public RugCheck, plus Helius and GoPlus when you set keys).
- `check_launchpad_site`: checks a launchpad or token creator site against phishing and lookalike signals and domain age.
- `verify_fee_claims`: compares a fee claim sentence to a dated dataset of published launchpad fee docs.
- `get_safe_onboarding_guide`: read-only steps for getting started with a new coin safely.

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

> solmarshal is an independent, read-only Solana safety and onboarding MCP server. It has no token and is not affiliated with solhaus.fun or any token.

## License

MIT
