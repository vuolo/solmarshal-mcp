import { once } from "node:events";
import type { AddressInfo } from "node:net";
import { describe, expect, it } from "vitest";

import { startHttpServer } from "../src/http.js";

describe("http server", () => {
  it("serves health JSON and a streamable MCP initialize", async () => {
    const server = await startHttpServer({ port: 0, host: "127.0.0.1" });
    const address = server.address() as AddressInfo;
    const base = `http://127.0.0.1:${address.port}`;
    try {
      const health = await fetch(`${base}/health`);
      expect(health.status).toBe(200);
      expect(health.headers.get("x-content-type-options")).toBe("nosniff");
      expect(health.headers.get("access-control-allow-origin")).toBe("*");
      await expect(health.json()).resolves.toMatchObject({
        ok: true,
        service: "solmarshal-mcp",
        readOnly: true,
      });

      const denied = await fetch(`${base}/health`, { method: "OPTIONS" });
      expect(denied.status).toBe(204);

      const missing = await fetch(`${base}/nope`);
      expect(missing.status).toBe(404);

      const init = await fetch(`${base}/mcp`, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          accept: "application/json, text/event-stream",
        },
        body: JSON.stringify({
          jsonrpc: "2.0",
          id: 1,
          method: "initialize",
          params: {
            protocolVersion: "2025-06-18",
            capabilities: {},
            clientInfo: { name: "solmarshal-test", version: "0.0.0" },
          },
        }),
      });
      expect(init.status).toBe(200);
      const body = (await init.json()) as {
        result: { serverInfo: { name: string }; capabilities: unknown };
      };
      expect(body.result.serverInfo.name).toBe("solmarshal");
      expect(JSON.stringify(body.result.capabilities)).toContain("tools");
    } finally {
      server.close();
      await once(server, "close");
    }
  });
});
