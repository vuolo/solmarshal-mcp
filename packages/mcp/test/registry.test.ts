import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { describe, expect, it } from "vitest";

import { CAPABILITIES as PRODUCT_CAPABILITIES } from "../src/capabilities.js";

import {
  TOOL_CATALOG,
  TOOL_CATEGORIES,
  DEFAULT_FEE_FLAGS,
  FEES_ENABLED,
  toolsByCategory,
  isFreeNow,
  validatePricing,
  type Pricing,
} from "../src/catalog.js";
import { defaultDeps } from "../src/deps.js";
import { TOOL_INPUTS } from "../src/inputs.js";
import { toolReference } from "../src/reference.js";
import { registeredTools, TOOL_IDS } from "../src/registry.js";
import { createSolmarshalServer } from "../src/server.js";

describe("capability catalog and tool registry", () => {
  it("has exactly one tool definition per capability", () => {
    const ids = TOOL_CATALOG.map((capability) => capability.id);
    expect(new Set(ids).size).toBe(ids.length);
    expect([...TOOL_IDS].sort()).toEqual([...ids].sort());
    expect(Object.keys(TOOL_INPUTS).sort()).toEqual([...ids].sort());
    expect(() => registeredTools()).not.toThrow();
  });

  it("puts every capability in a known category", () => {
    const categories = new Set(TOOL_CATEGORIES.map((category) => category.id));
    for (const capability of TOOL_CATALOG) expect(categories.has(capability.category), capability.id).toBe(true);
    expect(toolsByCategory().flatMap((group) => group.capabilities).length).toBe(TOOL_CATALOG.length);
  });

  it("requires a declared safety check on every prepare tool", () => {
    for (const tool of registeredTools()) {
      if (tool.capability.kind === "prepare") expect(tool.safety, tool.id).toBeTruthy();
    }
  });

  it("keeps every fee off", () => {
    expect(FEES_ENABLED).toBe(false);
    expect(Object.values(DEFAULT_FEE_FLAGS).every((state) => state === "off")).toBe(true);
    for (const capability of TOOL_CATALOG) {
      expect(capability.pricing.fee, capability.id).toEqual({ kind: "none" });
      expect(isFreeNow(capability.pricing), capability.id).toBe(true);
      if (capability.pricing.tier === "action_fee") {
        expect(capability.kind).toBe("prepare");
        expect(capability.pricing.settlement).toBe("onchain_fee_in_user_tx");
      }
    }
  });

  it("rejects pricing that breaks the metering rules", () => {
    const base = TOOL_CATALOG.find((capability) => capability.id === "build_swap_transaction")!.pricing;
    const delegatedBps: Pricing = { ...base, executionMode: "policy_delegated", fee: { kind: "bps_of_notional", bps: 25 } };
    expect(() => validatePricing("x", "prepare", delegatedBps)).toThrow(/delegated/);
    const overCap: Pricing = { ...base, fee: { kind: "bps_of_notional", bps: 2500 } };
    expect(() => validatePricing("x", "prepare", overCap)).toThrow(/cap/);
    const meteredNoFlag: Pricing = { ...base, tier: "metered", feeFlag: null, fee: { kind: "flat_usd", microUsd: 0 } };
    expect(() => validatePricing("x", "read", meteredNoFlag)).toThrow(/metered/);
    expect(() => validatePricing("x", "read", base)).toThrow(/prepare/);
  });

  it("keeps brand copy clean", () => {
    const text = JSON.stringify([TOOL_CATEGORIES, TOOL_CATALOG]);
    expect(text).not.toContain("\u2014");
    expect(text).not.toContain("Sol" + "marshal");
    expect(text).not.toMatch(/solhaus|coming soon|\bsoon\b/i);
  });

  it("documents every parameter", () => {
    for (const tool of toolReference()) {
      for (const param of tool.params) expect(param.description, `${tool.id}.${param.name}`).not.toBe("");
    }
  });

  it("serves tools/list straight from the catalog", async () => {
    const server = createSolmarshalServer(defaultDeps({}));
    const client = new Client({ name: "test", version: "1.0.0" });
    const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
    await Promise.all([server.connect(serverTransport), client.connect(clientTransport)]);
    const { tools } = await client.listTools();
    expect(tools.map((tool) => tool.name)).toEqual(TOOL_CATALOG.map((capability) => capability.id));
    for (const tool of tools) {
      const capability = TOOL_CATALOG.find((item) => item.id === tool.name)!;
      expect(tool.description).toBe(capability.description);
      expect(tool.title).toBe(capability.title);
      expect(tool.annotations?.readOnlyHint).toBe(true);
    }
    await client.close();
    await server.close();
  });

  it("maps every tool to one product capability and every product capability tool to a real tool", () => {
    const ids = new Set(TOOL_CATALOG.map((tool) => tool.id));
    const mapped = PRODUCT_CAPABILITIES.flatMap((capability) => capability.tools ?? []);
    for (const tool of mapped) expect(ids.has(tool), tool).toBe(true);
    for (const id of ids) expect(mapped.filter((tool) => tool === id), id).toHaveLength(1);
  });
});
