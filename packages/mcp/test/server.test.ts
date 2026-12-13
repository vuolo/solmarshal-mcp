import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { afterEach, describe, expect, it, vi } from "vitest";

import type { Deps } from "../src/deps.js";
import { InvalidMintError, SolmarshalError, UrlRejectedError } from "../src/errors.js";
import { VERSION } from "../src/schema.js";
import { createSolmarshalServer } from "../src/server.js";

const USDC = "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v";

function deps(overrides: Partial<Deps> = {}): Deps {
  return {
    resolveHost: async () => ["93.184.216.34"],
    probe: async () => {
      throw new Error("socket hang up");
    },
    now: () => new Date("2026-12-13T12:00:00.000Z"),
    env: {},
    timeoutMs: 1000,
    ...overrides,
  };
}

async function connect(d: Deps) {
  const server = createSolmarshalServer(d);
  const client = new Client({ name: "test", version: "1.0.0" });
  const [a, b] = InMemoryTransport.createLinkedPair();
  await Promise.all([server.connect(a), client.connect(b)]);
  return { client, server };
}

function payload(result: unknown): Record<string, unknown> {
  const content = (result as { content: { type: string; text: string }[] }).content;
  return JSON.parse(content[0]!.text) as Record<string, unknown>;
}

afterEach(() => {
  vi.restoreAllMocks();
});

describe("mcp server", () => {
  it("advertises lowercase brand instructions, version, and four read-only tools", async () => {
    const { client } = await connect(deps());
    expect(client.getServerVersion()).toMatchObject({ name: "solmarshal", version: VERSION });
    expect(client.getInstructions()).toMatch(/^solmarshal is read-only\./);
    const { tools } = await client.listTools();
    expect(tools.map((t) => t.name).sort()).toEqual([
      "check_launchpad_site",
      "check_token_risk",
      "get_safe_onboarding_guide",
      "verify_fee_claims",
    ]);
    for (const tool of tools) {
      expect(tool.annotations?.readOnlyHint).toBe(true);
      expect(tool.annotations?.destructiveHint).toBe(false);
    }
    await client.close();
  });

  it("returns a typed, user safe error for invalid input", async () => {
    const { client } = await connect(deps());
    const result = await client.callTool({ name: "check_token_risk", arguments: { mint: "not-a-mint" } });
    expect(result.isError).toBe(true);
    const body = payload(result);
    expect(body.readOnly).toBe(true);
    expect(String(body.error)).toMatch(/invalid/i);
    await client.close();
  });

  it("degrades gracefully when every upstream fails", async () => {
    const { client } = await connect(deps());
    const result = await client.callTool({ name: "check_token_risk", arguments: { mint: USDC } });
    const body = payload(result);
    expect(body.readOnly).toBe(true);
    if (!result.isError) expect(body.verdict).toBe("unknown");
    await client.close();
  });

  it("hides unexpected internal errors behind a generic message", async () => {
    const spy = vi.spyOn(console, "error").mockImplementation(() => undefined);
    const { client } = await connect(
      deps({
        now: () => {
          throw new Error("internal detail that must not leak");
        },
      }),
    );
    const result = await client.callTool({ name: "get_safe_onboarding_guide", arguments: { goal: "explore tokens" } });
    expect(result.isError).toBe(true);
    const body = payload(result);
    expect(body).toEqual({ error: "Check failed.", readOnly: true });
    expect(JSON.stringify(body)).not.toContain("internal detail");
    expect(spy).toHaveBeenCalled();
    await client.close();
  });

  it("runs the fee and site tools end to end", async () => {
    const { client } = await connect(deps());
    const fee = await client.callTool({
      name: "verify_fee_claims",
      arguments: { claim: "pump.fun charges 0% fees on every trade" },
    });
    expect(payload(fee).readOnly).toBe(true);
    const site = await client.callTool({ name: "check_launchpad_site", arguments: { url: "http://127.0.0.1/admin" } });
    expect(site.isError).toBe(true);
    expect(payload(site).readOnly).toBe(true);
    await client.close();
  });
});

describe("error hierarchy", () => {
  it("keeps typed errors catchable by base class", () => {
    const mint = new InvalidMintError("bad mint");
    const url = new UrlRejectedError("bad url");
    expect(mint).toBeInstanceOf(SolmarshalError);
    expect(url).toBeInstanceOf(SolmarshalError);
    expect(mint.name).toBe("InvalidMintError");
    expect(url.name).toBe("UrlRejectedError");
  });
});
