# @solmarshal/cli

The `solmarshal` command. Starts the non-custodial solmarshal Solana MCP server from [@solmarshal/mcp](https://www.npmjs.com/package/@solmarshal/mcp).

Site and docs: https://solmarshal.com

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

It never holds a key or signs anything. Every answer is cited. This package also re-exports everything from `@solmarshal/mcp`.

Source: https://github.com/vuolo/solmarshal-mcp


## License

MIT
