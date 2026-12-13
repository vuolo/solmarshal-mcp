import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

import type { Deps, ProbeResult } from "../src/deps.js";
import { InvalidMintError } from "../src/errors.js";
import { verifyFeeClaims } from "../src/fees.js";
import { checkLaunchpadSite } from "../src/launchpadSite.js";
import { getSafeOnboardingGuide } from "../src/onboarding.js";
import { toolResponseSchema } from "../src/schema.js";
import { isValidSolanaAddress } from "../src/solanaAddress.js";
import { checkTokenRisk } from "../src/tokenRisk.js";

const NOW = new Date("2026-12-13T12:00:00.000Z");
const USDC = "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v";

function deps(partial: Partial<Deps> = {}): Deps {
  return {
    now: () => NOW,
    env: {},
    timeoutMs: 1000,
    resolveHost: async () => ["1.1.1.1"],
    probe: async () => {
      throw new Error("unexpected probe");
    },
    ...partial,
  };
}

function ok(body: unknown, status = 200): ProbeResult {
  return {
    status,
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
    truncated: false,
  };
}

describe("solana addresses", () => {
  it("accepts a real mint and rejects lookalikes", () => {
    expect(isValidSolanaAddress(USDC)).toBe(true);
    expect(isValidSolanaAddress("not-a-mint")).toBe(false);
    expect(isValidSolanaAddress("OOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOO")).toBe(false);
    expect(isValidSolanaAddress("")).toBe(false);
  });
});

describe("check_token_risk", () => {
  it("rejects an invalid mint before any request", async () => {
    const calls: string[] = [];
    const result = deps({
      probe: async (url) => {
        calls.push(url.toString());
        throw new Error("should not probe");
      },
    });
    await expect(checkTokenRisk({ mint: "0".repeat(44) }, result)).rejects.toBeInstanceOf(InvalidMintError);
    expect(calls).toEqual([]);
  });

  it("returns a cited safe verdict for a clean report", async () => {
    const result = await checkTokenRisk({ mint: USDC }, reportDeps({}));
    expect(result.verdict).toBe("safe");
    expect(result.readOnly).toBe(true);
    expect(result.data.mintAuthorityActive).toBe(false);
    expect(result.data.freezeAuthorityActive).toBe(false);
    expect(toolResponseSchema.parse(result).citations.length).toBeGreaterThan(0);
  });

  it("flags danger, rugged mints, unlocked LP, and concentrated holders", async () => {
    const danger = await checkTokenRisk({ mint: USDC }, reportDeps({ risks: [{ name: "honeypot", level: "danger", description: "cannot sell" }] }));
    expect(danger.verdict).toBe("high_risk");
    const rugged = await checkTokenRisk({ mint: USDC }, reportDeps({ rugged: true }));
    expect(rugged.verdict).toBe("high_risk");
    const holder = await checkTokenRisk({ mint: USDC }, reportDeps({ topHolders: [{ pct: 62 }] }));
    expect(holder.verdict).toBe("high_risk");
    const lp = await checkTokenRisk(
      { mint: USDC },
      reportDeps({ markets: [{ lp: { lpLockedPct: 0, quoteUSD: 10 } }] }),
    );
    expect(lp.verdict).toBe("high_risk");
  });

  it("treats both authorities as caution when the rest of the report is quiet", async () => {
    const result = await checkTokenRisk(
      { mint: USDC },
      reportDeps({ mintAuthority: { owner: "token-program" }, freezeAuthority: { owner: "token-program" } }),
    );
    expect(result.verdict).toBe("caution");
    expect(result.data.mintAuthorityActive).toBe(true);
    expect(result.data.freezeAuthorityActive).toBe(true);
  });

  it("degrades when RugCheck fails and skips optional sources without keys", async () => {
    const calls: string[] = [];
    const result = await checkTokenRisk(
      { mint: USDC },
      deps({
        probe: async (url) => {
          calls.push(url.hostname);
          return ok({ error: "nope" }, 503);
        },
      }),
    );
    expect(result.verdict).toBe("unknown");
    expect(result.readOnly).toBe(true);
    expect(result.data.sources).toMatchObject({ helius: "skipped", goplus: "skipped" });
    expect(calls).toEqual(["api.rugcheck.xyz"]);
    expect(toolResponseSchema.parse(result)).toBeTruthy();
  });

  it("calls Helius and GoPlus only when keys are set", async () => {
    const hosts: string[] = [];
    const withKeys = await checkTokenRisk(
      { mint: USDC },
      deps({
        env: { HELIUS_API_KEY: "secret-helius", GOPLUS_API_KEY: "secret-goplus" },
        probe: async (url, _addresses, _timeout, options) => {
          hosts.push(url.hostname);
          if (url.hostname === "mainnet.helius-rpc.com") {
            expect(url.search).toContain("api-key=");
            expect(options?.headers?.authorization).toBeUndefined();
            return ok({ result: { token_info: { mint_authority: null, freeze_authority: null } } });
          }
          if (url.hostname === "api.gopluslabs.io") {
            expect(options?.headers?.authorization).toBe("secret-goplus");
            return ok({ result: { [USDC]: { mintable: { status: "0" }, freezable: { status: "0" } } } });
          }
          return ok({
            mintAuthority: null,
            freezeAuthority: null,
            rugged: false,
            risks: [],
            topHolders: [{ pct: 1 }],
            markets: [{ lp: { lpLockedPct: 100, quoteUSD: 5 } }],
          });
        },
      }),
    );
    expect(hosts).toContain("mainnet.helius-rpc.com");
    expect(hosts).toContain("api.gopluslabs.io");
    expect(JSON.stringify(withKeys)).not.toContain("secret-helius");
    expect(JSON.stringify(withKeys)).not.toContain("secret-goplus");
    expect(withKeys.verdict).toBe("safe");
  });
});

function reportDeps(patch: Record<string, unknown>): Deps {
  return deps({
    probe: async () =>
      ok({
        tokenMeta: { name: "Example", symbol: "EX" },
        mintAuthority: null,
        freezeAuthority: null,
        rugged: false,
        risks: [],
        topHolders: [{ pct: 4 }],
        markets: [{ lp: { lpLockedPct: 99, quoteUSD: 10 } }],
        ...patch,
      }),
  });
}

describe("verify_fee_claims", () => {
  const cases: { claim: string; verdict: string; includes: string }[] = [
    {
      claim: "Pump.fun creators get around 2.5% off of each transaction",
      verdict: "high_risk",
      includes: "0.300%",
    },
    {
      claim: "The pump.fun bonding curve creator fee is 0.300%",
      verdict: "safe",
      includes: "0.300%",
    },
    {
      claim: "Raydium CPMM default trade fee is 0.25%",
      verdict: "safe",
      includes: "0.25%",
    },
    {
      claim: "84% of Raydium CPMM trade fees go to LPs",
      verdict: "safe",
      includes: "84%",
    },
    {
      claim: "Raydium creators always earn 2.5% of each trade",
      verdict: "high_risk",
      includes: "creator fee is 0",
    },
    {
      claim: "Some Raydium CPMM pools use a 2.5% trade fee tier",
      verdict: "safe",
      includes: "tier",
    },
    {
      claim: "Jupiter always charges a 5% swap fee",
      verdict: "high_risk",
      includes: "0.5%",
    },
    {
      claim: "Jupiter Ultra fees run from 0% to 0.5%",
      verdict: "safe",
      includes: "0% to 0.5%",
    },
    {
      claim: "Meteora always charges a 1% fee",
      verdict: "caution",
      includes: "no single",
    },
    {
      claim: "Meteora DLMM fees are set per pool and can reach 99%",
      verdict: "safe",
      includes: "99%",
    },
    {
      claim: "Moonshot creators earn 2.5% of each trade",
      verdict: "high_risk",
      includes: "0.25%",
    },
  ];

  it.each(cases)("$claim -> $verdict", async ({ claim, verdict, includes }) => {
    const result = await verifyFeeClaims({ claim }, deps());
    expect(result.verdict).toBe(verdict);
    expect(result.readOnly).toBe(true);
    expect(result.summary.toLowerCase()).toContain(includes.toLowerCase());
    expect(toolResponseSchema.parse(result)).toBeTruthy();
  });

  it("returns unknown when the sentence has no curated venue", async () => {
    const result = await verifyFeeClaims({ claim: "this token will moon, trust me" }, deps());
    expect(result.verdict).toBe("unknown");
    expect(result.readOnly).toBe(true);
  });

  it("returns unknown for a venue outside the dataset", async () => {
    const result = await verifyFeeClaims({ claim: "fees are 1%", venue: "not-a-venue" }, deps());
    expect(result.verdict).toBe("unknown");
  });
});

describe("check_launchpad_site", () => {
  it("marks an official host as safe identity, not a token endorsement", async () => {
    const result = await checkLaunchpadSite({ url: "https://pump.fun" }, siteDeps("2020-01-01T00:00:00.000Z", 200));
    expect(result.verdict).toBe("safe");
    expect(result.summary.toLowerCase()).toContain("does not make every token");
    expect(toolResponseSchema.parse(result)).toBeTruthy();
  });

  it("flags the curated high-risk domain", async () => {
    const result = await checkLaunchpadSite(
      { url: "https://moontokens.fun" },
      siteDeps("2026-12-04T00:00:00.000Z", 200),
    );
    expect(result.verdict).toBe("high_risk");
    expect(result.citations.some((item) => item.url.includes("trustpilot.com"))).toBe(true);
  });

  it("flags lookalike domains and very new domains", async () => {
    const lookalike = await checkLaunchpadSite(
      { url: "https://pumpfun-airdrop.com/claim" },
      siteDeps("2020-01-01T00:00:00.000Z", 200),
    );
    expect(lookalike.verdict).toBe("high_risk");
    const young = await checkLaunchpadSite(
      { url: "https://brand-new-launchpad.example" },
      siteDeps("2026-12-12T00:00:00.000Z", 200),
    );
    expect(young.verdict).toBe("high_risk");
  });

  it("does not endorse an old unknown site", async () => {
    const result = await checkLaunchpadSite(
      { url: "https://notes.example" },
      siteDeps("2020-01-01T00:00:00.000Z", 200),
    );
    expect(result.verdict).toBe("unknown");
    expect(result.summary.toLowerCase()).toContain("not an endorsement");
  });
});

function siteDeps(registeredAt: string, status: number): Deps {
  return deps({
    probe: async (url, _addresses, _timeout, options) => {
      if (url.hostname === "rdap.org") {
        return ok({ events: [{ eventAction: "registration", eventDate: registeredAt }] });
      }
      return {
        status,
        headers: {},
        body: options?.method === "GET" ? "ok" : "",
        truncated: false,
      };
    },
  });
}

describe("get_safe_onboarding_guide", () => {
  it("tailors steps to the goal and stays read-only", async () => {
    const tokens = await getSafeOnboardingGuide({ goal: "I am exploring tokens" }, deps());
    expect(tokens.data.goal).toBe("explore_tokens");
    expect(JSON.stringify(tokens.data.steps)).toContain("check_token_risk");
    const site = await getSafeOnboardingGuide({ goal: "vet this launchpad" }, deps());
    expect(site.data.goal).toBe("vet_launchpad");
    const agent = await getSafeOnboardingGuide({ goal: "set up an agent in Cursor" }, deps());
    expect(agent.data.goal).toBe("setup_agent");
    expect(agent.summary.toLowerCase()).toContain("read-only");
    expect(JSON.stringify(agent.data.steps)).toContain("https://mcp.solmarshal.dev");
    expect(JSON.stringify(agent.data.steps)).toContain("npx @solmarshal/mcp");
    expect(JSON.stringify(agent.data.steps)).not.toContain("https://solmarshal.dev/mcp");
    for (const result of [tokens, site, agent]) {
      expect(result.readOnly).toBe(true);
      expect(toolResponseSchema.parse(result)).toBeTruthy();
    }
  });
});

describe("documented examples", () => {
  it("match the response schema", () => {
    const file = readFileSync(new URL("./fixtures/examples.json", import.meta.url), "utf8");
    const examples = JSON.parse(file) as Record<string, unknown>;
    expect(Object.keys(examples).sort()).toEqual([
      "check_launchpad_site",
      "check_token_risk",
      "get_safe_onboarding_guide",
      "verify_fee_claims",
    ]);
    for (const example of Object.values(examples)) {
      const parsed = toolResponseSchema.parse(example);
      expect(parsed.readOnly).toBe(true);
    }
  });
});
