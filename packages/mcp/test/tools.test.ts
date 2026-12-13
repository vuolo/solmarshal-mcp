import { readFileSync } from "node:fs";
import { beforeEach, describe, expect, it } from "vitest";

import type { Deps, ProbeResult } from "../src/deps.js";
import { InvalidMintError } from "../src/errors.js";
import { verifyFeeClaims } from "../src/fees.js";
import { checkLaunchpadSite } from "../src/launchpadSite.js";
import { getSafeOnboardingGuide } from "../src/onboarding.js";
import { resetRdapCache } from "../src/rdap.js";
import { toolResponseSchema } from "../src/schema.js";
import { MCP_INSTRUCTIONS, createSolmarshalServer } from "../src/server.js";
import { isValidSolanaAddress } from "../src/solanaAddress.js";
import { checkTokenRisk } from "../src/tokenRisk.js";

const NOW = new Date("2026-12-13T12:00:00.000Z");
const USDC = "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v";

function deps(partial: Partial<Deps> = {}): Deps {
  return {
    now: () => NOW,
    env: {},
    timeoutMs: 1000,
    sleep: async () => {},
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

  it("reports unknown only when RugCheck and every fallback source fail, and lists what was tried", async () => {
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
    expect(result.data.sources).toMatchObject({
      rugcheck: "degraded",
      helius: "skipped",
      goplus: "skipped",
      solanaRpc: "degraded",
      jupiter: "degraded",
    });
    expect(calls).toContain("api.rugcheck.xyz");
    expect(calls).toContain("api.mainnet-beta.solana.com");
    expect(calls).toContain("lite-api.jup.ag");
    expect(result.summary).toContain("Solana RPC");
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

  it("suggests the onboarding guide for a plain mint check", async () => {
    const result = await checkTokenRisk({ mint: USDC }, reportDeps({}));
    expect(result.suggestedNextTools?.map((tool) => tool.name)).toEqual(["get_safe_onboarding_guide"]);
    expect(JSON.stringify(result.suggestedNextTools)).not.toContain("verify_fee_claims");
  });

  it("suggests check_launchpad_site when the report includes a site URL", async () => {
    const result = await checkTokenRisk(
      { mint: USDC },
      reportDeps({ fileMeta: { website: "https://www.example.com/launch" } }),
    );
    expect(result.suggestedNextTools?.[0]?.name).toBe("check_launchpad_site");
    expect(result.suggestedNextTools?.[0]?.reason).toContain("https://www.example.com/launch");
    expect(result.suggestedNextTools?.map((tool) => tool.name)).toContain("get_safe_onboarding_guide");
    expect(JSON.stringify(result.suggestedNextTools)).not.toContain("verify_fee_claims");
  });

  it("ignores social profile URLs when choosing the next check", async () => {
    const result = await checkTokenRisk(
      { mint: USDC },
      reportDeps({ launchpad: { name: "Pump.Fun", url: "https://x.com/pumpfun" } }),
    );
    expect(result.suggestedNextTools?.map((tool) => tool.name)).toEqual(["get_safe_onboarding_guide"]);
  });

  it("says a Pump Fun AMM holder is a bonding curve, not a lone whale wallet", async () => {
    const result = await checkTokenRisk(
      { mint: USDC },
      reportDeps({
        topHolders: [{ pct: 76.78, owner: "pool-owner", address: "token-account" }],
        knownAccounts: { "pool-owner": { name: "Pump Fun", type: "AMM" } },
      }),
    );
    expect(result.verdict).toBe("high_risk");
    expect(result.summary).toContain("Pump Fun (AMM)");
    expect(result.summary.toLowerCase()).toContain("bonding curve");
    expect(result.data.topHolderLabel).toBe("Pump Fun");
    expect(result.data.topHolderType).toBe("AMM");
    expect(toolResponseSchema.parse(result)).toBeTruthy();
  });

  it("keeps a creator wallet labeled as a holder, not a pool", async () => {
    const result = await checkTokenRisk(
      { mint: USDC },
      reportDeps({
        topHolders: [{ pct: 62, owner: "creator" }],
        knownAccounts: { creator: { name: "Creator", type: "CREATOR" } },
      }),
    );
    expect(result.verdict).toBe("high_risk");
    expect(result.summary.toLowerCase()).not.toContain("bonding curve");
    expect(result.data.topHolderLabel).toBeNull();
  });

  it("names a locker when that account is the largest holder", async () => {
    const result = await checkTokenRisk(
      { mint: USDC },
      reportDeps({
        topHolders: [{ pct: 28, address: "lock-account" }],
        knownAccounts: { "lock-account": { name: "Team locker", type: "LOCKER" } },
      }),
    );
    expect(result.verdict).toBe("caution");
    expect(result.summary).toContain("Team locker (LOCKER)");
    expect(result.summary.toLowerCase()).toContain("locker");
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
    expect(result.citations[0]?.title).toBe("solmarshal fee dataset notes");
  });

  it("returns unknown for a venue outside the dataset", async () => {
    const result = await verifyFeeClaims({ claim: "fees are 1%", venue: "not-a-venue" }, deps());
    expect(result.verdict).toBe("unknown");
  });
});

describe("check_launchpad_site", () => {
  beforeEach(() => {
    resetRdapCache();
  });

  it("marks an official host as safe identity, not a token endorsement", async () => {
    const result = await checkLaunchpadSite({ url: "https://pump.fun" }, siteDeps("2020-01-01T00:00:00.000Z", 200));
    expect(result.verdict).toBe("safe");
    expect(result.summary.toLowerCase()).toContain("not a guarantee");
    const expectedDays = Math.floor((NOW.getTime() - Date.parse("2020-01-01T00:00:00.000Z")) / 86_400_000);
    expect(result.data.domainAgeDays).toBe(expectedDays);
    expect(Number.isInteger(result.data.domainAgeDays)).toBe(true);
    expect(toolResponseSchema.parse(result)).toBeTruthy();
  });

  it("flags the curated high-risk domain", async () => {
    const result = await checkLaunchpadSite(
      { url: "https://moontokens.fun" },
      siteDeps("2026-12-04T00:00:00.000Z", 200),
    );
    expect(result.verdict).toBe("high_risk");
    expect(result.citations.some((item) => onHost(item.url, "trustpilot.com"))).toBe(true);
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
    // A new domain alone is a caution, not a scam verdict.
    expect(young.verdict).toBe("caution");
    const youngLookalike = await checkLaunchpadSite(
      { url: "https://phantom-wallet-claim.com" },
      siteDeps("2026-12-12T00:00:00.000Z", 200),
    );
    expect(youngLookalike.verdict).toBe("high_risk");
  });

  it("treats first-party, wallet and marketplace domains as official, even when brand new", async () => {
    for (const url of [
      "https://solmarshal.com",
      "https://www.solmarshal.com",
      "https://phantom.app",
      "https://phantom.com",
      "https://solflare.com",
      "https://backpack.app",
      "https://magiceden.io",
      "https://tensor.trade",
      "https://orca.so",
    ]) {
      const result = await checkLaunchpadSite({ url }, siteDeps("2026-12-13T00:00:00.000Z", 200));
      expect(result.verdict, url).toBe("safe");
      expect(JSON.stringify(result.data.signals), url).not.toContain("lookalike");
    }
  });

  it("downgrades a brand-like name that redirects to the official domain", async () => {
    const result = await checkLaunchpadSite(
      { url: "https://phantomwallet.net" },
      deps({
        resolveHost: async () => ["1.1.1.1"],
        probe: async (url) => {
          if (url.hostname === "rdap.org") return ok({ events: [{ eventAction: "registration", eventDate: "2019-01-01T00:00:00.000Z" }] });
          if (url.hostname === "phantomwallet.net") {
            return { status: 301, headers: { location: "https://phantom.com/" }, body: "", truncated: false };
          }
          return { status: 200, headers: {}, body: "", truncated: false };
        },
      }),
    );
    expect(result.verdict).toBe("caution");
    expect(JSON.stringify(result.data.signals)).toContain("redirects_to_official");
  });

  it("does not endorse an old unknown site", async () => {
    const result = await checkLaunchpadSite(
      { url: "https://notes.example" },
      siteDeps("2020-01-01T00:00:00.000Z", 200),
    );
    expect(result.verdict).toBe("unknown");
    expect(result.summary.toLowerCase()).toContain("not an endorsement");
  });

  it("follows an RDAP redirect and stores an integer domain age", async () => {
    const probed: string[] = [];
    const result = await checkLaunchpadSite(
      { url: "https://pump.fun/board" },
      deps({
        probe: async (url, _addresses, _timeout, options) => {
          probed.push(url.toString());
          if (url.hostname === "rdap.org" || url.hostname === "rdap.radix.host") {
            expect(options?.headers?.["user-agent"]).toContain("solmarshal-mcp/");
            expect(options?.headers?.["accept-encoding"]).toBe("identity");
          }
          if (url.hostname === "rdap.org") {
            return {
              status: 302,
              headers: { location: "https://rdap.radix.host/rdap/domain/pump.fun" },
              body: "",
              truncated: false,
            };
          }
          if (url.hostname === "rdap.radix.host") {
            return ok({ events: [{ eventAction: "registration", eventDate: "2023-09-19T14:06:25.000Z" }] });
          }
          return { status: 200, headers: {}, body: "", truncated: false };
        },
      }),
    );
    const expectedDays = Math.floor((NOW.getTime() - Date.parse("2023-09-19T14:06:25.000Z")) / 86_400_000);
    expect(result.data.domainAgeDays).toBe(expectedDays);
    expect(result.data.registeredAt).toBe("2023-09-19T14:06:25.000Z");
    expect(probed.some((url) => onHost(url, "rdap.radix.host") && new URL(url).pathname === "/rdap/domain/pump.fun")).toBe(true);
    expect(result.citations.some((item) => onHost(item.url, "rdap.radix.host"))).toBe(true);
  });

  it("queries the apex when the URL starts with www", async () => {
    const paths: string[] = [];
    const result = await checkLaunchpadSite(
      { url: "https://www.raydium.io/swap" },
      deps({
        probe: async (url) => {
          paths.push(`${url.hostname}${url.pathname}`);
          if (url.hostname === "rdap.org") {
            if (url.pathname !== "/domain/raydium.io") {
              return { status: 404, headers: {}, body: "", truncated: false };
            }
            return ok({ events: [{ eventAction: "registration", eventDate: "2021-01-27T13:25:48.315Z" }] });
          }
          return { status: 200, headers: {}, body: "", truncated: false };
        },
      }),
    );
    expect(result.data.host).toBe("www.raydium.io");
    expect(result.data.registrableDomain).toBe("raydium.io");
    expect(result.verdict).toBe("safe");
    expect(Number.isInteger(result.data.domainAgeDays)).toBe(true);
    expect(paths).toContain("rdap.org/domain/raydium.io");
    expect(paths.some((path) => path.startsWith("rdap.org/domain/www."))).toBe(false);
  });

  it("uses the IANA bootstrap when rdap.org has no registration date", async () => {
    const hosts: string[] = [];
    const result = await checkLaunchpadSite(
      { url: "https://brand-new-launchpad.com" },
      deps({
        probe: async (url) => {
          hosts.push(url.hostname);
          if (url.hostname === "rdap.org") return { status: 404, headers: {}, body: "", truncated: false };
          if (url.hostname === "data.iana.org") {
            return ok({ services: [[["com"], ["https://rdap.verisign.com/com/v1/"]]] });
          }
          if (url.hostname === "rdap.verisign.com") {
            expect(url.pathname).toBe("/com/v1/domain/brand-new-launchpad.com");
            return ok({ events: [{ eventAction: "registration", eventDate: "2026-12-12T00:00:00.000Z" }] });
          }
          return { status: 200, headers: {}, body: "", truncated: false };
        },
      }),
    );
    expect(result.verdict).toBe("caution");
    expect(result.data.domainAgeDays).toBe(1);
    expect(hosts).toContain("rdap.verisign.com");
    expect(hosts).not.toContain("rdap.identitydigital.services");
  });

  it("falls through to Identity Digital for .io when rdap.org and IANA miss the zone", async () => {
    const result = await checkLaunchpadSite(
      { url: "https://raydium.io" },
      deps({
        probe: async (url) => {
          if (url.hostname === "rdap.org") return { status: 404, headers: {}, body: "", truncated: false };
          if (url.hostname === "data.iana.org") return ok({ services: [[["com"], ["https://rdap.verisign.com/com/v1/"]]] });
          if (url.hostname === "rdap.identitydigital.services") {
            expect(url.pathname).toBe("/rdap/domain/raydium.io");
            return ok({ events: [{ eventAction: "Registration", eventDate: "2021-01-27T13:25:48.315Z" }] });
          }
          return { status: 200, headers: {}, body: "", truncated: false };
        },
      }),
    );
    expect(result.verdict).toBe("safe");
    expect(Number.isInteger(result.data.domainAgeDays)).toBe(true);
    expect((result.data.domainAgeDays as number) > 30).toBe(true);
    expect(result.citations.some((item) => onHost(item.url, "rdap.identitydigital.services"))).toBe(true);
  });

  it("keeps lookalike and domain age when the target DNS lookup throws", async () => {
    const probed: string[] = [];
    const result = await checkLaunchpadSite(
      { url: "https://pumpfun-claim.com/claim" },
      deps({
        resolveHost: async (host) => {
          if (host === "pumpfun-claim.com") throw new Error("getaddrinfo EBUSY");
          return ["1.1.1.1"];
        },
        probe: async (url) => {
          probed.push(url.hostname);
          if (url.hostname === "rdap.org") {
            return ok({ events: [{ eventAction: "registration", eventDate: "2026-12-01T00:00:00.000Z" }] });
          }
          throw new Error("target should not be fetched");
        },
      }),
    );
    expect(result.verdict).toBe("high_risk");
    expect(result.readOnly).toBe(true);
    expect(JSON.stringify(result.data.signals)).toContain("lookalike");
    expect(JSON.stringify(result.data.signals)).toContain("dns_failed");
    expect(result.summary).toContain("getaddrinfo EBUSY");
    expect(result.data.domainAgeDays).toBe(12);
    expect(probed).not.toContain("pumpfun-claim.com");
    expect(toolResponseSchema.parse(result)).toBeTruthy();
  });

  it("keeps a curated www host when the HTTP read throws", async () => {
    const result = await checkLaunchpadSite(
      { url: "https://www.moontokens.fun" },
      deps({
        probe: async (url) => {
          if (url.hostname === "rdap.org") {
            return ok({ events: [{ eventAction: "registration", eventDate: "2026-12-04T00:00:00.000Z" }] });
          }
          throw new Error("getaddrinfo EBUSY");
        },
      }),
    );
    expect(result.verdict).toBe("high_risk");
    expect(result.data.registrableDomain).toBe("moontokens.fun");
    expect(result.citations.some((item) => onHost(item.url, "trustpilot.com"))).toBe(true);
    expect(JSON.stringify(result.data.signals)).toContain("curated_high_risk");
    expect(JSON.stringify(result.data.signals)).toContain("fetch_failed");
    expect(Number.isInteger(result.data.domainAgeDays)).toBe(true);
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
    const wallet = await getSafeOnboardingGuide({ goal: "set up my first solana wallet safely" }, deps());
    expect(wallet.data.goal).toBe("setup_wallet");
    expect(JSON.stringify(wallet.data.steps)).toContain("recovery phrase");
    expect((await getSafeOnboardingGuide({ goal: "I'm new to crypto, where do I start" }, deps())).data.goal).toBe("setup_wallet");
    expect((await getSafeOnboardingGuide({ goal: "connect my wallet to an AI agent" }, deps())).data.goal).toBe("setup_agent");
    const agent = await getSafeOnboardingGuide({ goal: "set up an agent in Cursor" }, deps());
    expect(agent.data.goal).toBe("setup_agent");
    expect(agent.summary.toLowerCase()).toContain("read-only");
    expect(JSON.stringify(agent.data.steps)).toContain("https://mcp.solmarshal.com");
    expect(JSON.stringify(agent.data.steps)).toContain("npx @solmarshal/mcp");
    expect(JSON.stringify(agent.data.steps)).not.toContain("https://solmarshal.com/mcp");
    for (const result of [tokens, site, agent]) {
      expect(result.readOnly).toBe(true);
      expect(toolResponseSchema.parse(result)).toBeTruthy();
    }
  });
});

describe("initialize instructions", () => {
  it("uses lowercase solmarshal in the MCP instructions", () => {
    expect(MCP_INSTRUCTIONS.startsWith("solmarshal ")).toBe(true);
    expect(MCP_INSTRUCTIONS).toContain("Zero wallet connect");
    expect(MCP_INSTRUCTIONS).not.toContain("solhaus.fun");
    expect(MCP_INSTRUCTIONS).not.toMatch(/Solhaus/);
    expect(MCP_INSTRUCTIONS).not.toContain("\u2014");
    const mcp = createSolmarshalServer();
    const inner = mcp.server as unknown as { _instructions?: string; _serverInfo?: { name?: string } };
    expect(inner._serverInfo?.name).toBe("solmarshal");
    expect(inner._instructions).toBe(MCP_INSTRUCTIONS);
  });
});

function onHost(url: string, host: string): boolean {
  const name = new URL(url).hostname;
  return name === host || name.endsWith("." + host);
}

describe("documented examples", () => {
  it("match the response schema", () => {
    // The site keeps examples in apps/web/content. The public package keeps a copy in test/fixtures.
    const site = new URL("../../../apps/web/content/examples.json", import.meta.url);
    const fixture = new URL("./fixtures/examples.json", import.meta.url);
    let file: string;
    try {
      file = readFileSync(site, "utf8");
    } catch {
      file = readFileSync(fixture, "utf8");
    }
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
