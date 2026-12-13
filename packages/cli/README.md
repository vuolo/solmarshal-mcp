# @solmarshal/cli

The `solmarshal` command. Starts the read-only Solana safety and onboarding MCP server from [@solmarshal/mcp](https://www.npmjs.com/package/@solmarshal/mcp).

Site and docs: https://solmarshal.dev

```bash
npx -y @solmarshal/cli            # stdio MCP server (default)
npx -y @solmarshal/cli http       # Streamable HTTP on 127.0.0.1:8787 (/mcp, /health)
npx -y @solmarshal/cli http --port 9000 --host 0.0.0.0
npx -y @solmarshal/cli --help
npx -y @solmarshal/cli --version
```

MCP client config:

```json
{
  "mcpServers": {
    "solmarshal": { "command": "npx", "args": ["-y", "@solmarshal/cli"] }
  }
}
```

It never touches a wallet. Every check is read-only and cited. This package also re-exports everything from `@solmarshal/mcp`.

Source: https://github.com/vuolo/solmarshal-mcp

> solmarshal is an independent, read-only Solana safety and onboarding MCP server. It has no token and is not affiliated with solhaus.fun or any token.

## License

MIT
