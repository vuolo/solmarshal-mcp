#!/usr/bin/env node
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const args = process.argv.slice(2);

if (args.includes("--help") || args.includes("-h")) {
  process.stdout.write(`solmarshal-mcp: alias for @solmarshal/mcp. https://solmarshal.com

Usage:
  solmarshal-mcp            Start the MCP server over stdio (default)
  solmarshal-mcp http       Start the Streamable HTTP server (/mcp and /health)
  solmarshal-mcp --help     Show this help
  solmarshal-mcp --version  Show the @solmarshal/mcp version
`);
} else if (args.includes("--version") || args.includes("-v")) {
  const pkg = JSON.parse(readFileSync(require.resolve("@solmarshal/mcp/package.json"), "utf8"));
  process.stdout.write(pkg.version + "\n");
} else {
  await import("@solmarshal/mcp/cli");
}
