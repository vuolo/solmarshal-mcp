#!/usr/bin/env node
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";

import { startHttpServer } from "./http.js";
import { createSolmarshalServer } from "./server.js";

const httpMode = process.argv.includes("--http") || process.argv.includes("http");

if (httpMode) {
  const port = Number(process.env.PORT ?? 8787);
  const host = process.env.HOST ?? "127.0.0.1";
  if (!Number.isInteger(port) || port < 0 || port > 65535) {
    console.error("PORT must be an integer from 0 to 65535.");
    process.exit(1);
  }
  await startHttpServer({ port, host });
} else {
  const server = createSolmarshalServer();
  const transport = new StdioServerTransport();
  await server.connect(transport);
}
