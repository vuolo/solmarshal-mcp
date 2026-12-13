import { envSetting } from "./env.js";
import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";

import { StreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/streamableHttp.js";

import { consumeInstanceLimit } from "./limit.js";
import { createSolmarshalServer } from "./server.js";
import { VERSION } from "./schema.js";

export type HttpOptions = {
  port: number;
  host: string;
};

const SECURITY_HEADERS: Record<string, string> = {
  "x-content-type-options": "nosniff",
  "referrer-policy": "no-referrer",
  "x-frame-options": "DENY",
  "content-security-policy": "default-src 'none'",
  "cache-control": "no-store",
};

function clientIp(req: IncomingMessage): string {
  if (envSetting("TRUST_PROXY") === "1") {
    const forwarded = req.headers["x-forwarded-for"];
    const value = Array.isArray(forwarded) ? forwarded[0] : forwarded;
    const first = value?.split(",")[0]?.trim();
    if (first) return first;
  }
  return req.socket.remoteAddress ?? "unknown";
}

function applyCors(req: IncomingMessage, res: ServerResponse): void {
  const configured = envSetting("CORS_ORIGIN") ?? "*";
  const origin = req.headers.origin;
  if (configured === "*") {
    res.setHeader("access-control-allow-origin", "*");
  } else if (origin && configured.split(",").map((item) => item.trim()).includes(origin)) {
    res.setHeader("access-control-allow-origin", origin);
    res.setHeader("vary", "origin");
  }
  res.setHeader("access-control-allow-methods", "GET, POST, DELETE, OPTIONS");
  res.setHeader(
    "access-control-allow-headers",
    "content-type, accept, mcp-session-id, last-event-id, mcp-protocol-version",
  );
  res.setHeader("access-control-max-age", "86400");
}

function applySecurity(res: ServerResponse): void {
  for (const [key, value] of Object.entries(SECURITY_HEADERS)) {
    res.setHeader(key, value);
  }
}

function sendJson(res: ServerResponse, status: number, body: unknown): void {
  const payload = JSON.stringify(body);
  res.statusCode = status;
  res.setHeader("content-type", "application/json; charset=utf-8");
  res.end(payload);
}

async function readJson(req: IncomingMessage, limit: number): Promise<unknown> {
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of req) {
    const buffer = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
    size += buffer.length;
    if (size > limit) {
      throw new Error("body too large");
    }
    chunks.push(buffer);
  }
  if (chunks.length === 0) return undefined;
  const text = Buffer.concat(chunks).toString("utf8");
  if (!text.trim()) return undefined;
  return JSON.parse(text) as unknown;
}

export function startHttpServer(options: HttpOptions): Promise<Server> {
  const server = createServer(async (req, res) => {
    applySecurity(res);
    applyCors(req, res);
    const url = new URL(req.url ?? "/", "http://127.0.0.1");
    const path = url.pathname;

    if (req.method === "OPTIONS") {
      res.statusCode = 204;
      res.end();
      return;
    }

    if (path === "/health" && req.method === "GET") {
      sendJson(res, 200, {
        ok: true,
        service: "solmarshal-mcp",
        version: VERSION,
        readOnly: true,
        transport: "streamable-http",
      });
      return;
    }

    if (path !== "/mcp") {
      sendJson(res, 404, { ok: false, error: "not_found" });
      return;
    }

    const decision = consumeInstanceLimit(clientIp(req));
    if (!decision.ok) {
      res.setHeader("retry-after", String(decision.retryAfterSeconds));
      sendJson(res, 429, { ok: false, error: "rate_limited", readOnly: true });
      return;
    }

    try {
      const parsedBody = req.method === "POST" ? await readJson(req, 1_000_000) : undefined;
      const transport = new StreamableHTTPServerTransport({
        sessionIdGenerator: undefined,
        enableJsonResponse: true,
      });
      const mcp = createSolmarshalServer();
      res.on("close", () => {
        void transport.close().catch(() => undefined);
        void mcp.close().catch(() => undefined);
      });
      await mcp.connect(transport);
      await transport.handleRequest(req, res, parsedBody);
    } catch (error) {
      if (res.headersSent) return;
      const tooLarge = error instanceof Error && error.message === "body too large";
      const badJson = error instanceof SyntaxError;
      sendJson(res, tooLarge ? 413 : badJson ? 400 : 500, {
        ok: false,
        error: tooLarge ? "body_too_large" : badJson ? "invalid_json" : "request_failed",
      });
    }
  });

  return new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(options.port, options.host, () => {
      const address = server.address();
      const port = typeof address === "object" && address ? address.port : options.port;
      console.error(`solmarshal-mcp http listening on ${options.host}:${port}`);
      resolve(server);
    });
  });
}
