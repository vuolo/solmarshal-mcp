import { describe, expect, it } from "vitest";

import type { Deps, ProbeResult } from "../src/deps.js";
import { rpcEndpoints } from "../src/onchain.js";
import { toolResponseSchema } from "../src/schema.js";
import { checkTokenRisk } from "../src/tokenRisk.js";

const NOW = new Date("2026-12-13T12:00:00.000Z");
const BONK = "DezXAZ8z7PnrnRJjz3wXBoRgixCa6xjnB7YaB1pPB263";
const WIF = "EKpQGSJtjMFqKZ9KQanSqYXRcF8fBopzLHYxdM65zcjm";
const AUTHORITY = "5ZiE3vAkrdXBgyFL7KqG3RoEGBws4CjRcXVbABDLZTgx";

function ok(body: unknown, status = 200): ProbeResult {
  return { status, headers: {}, body: JSON.stringify(body), truncated: false };
}

type Handler = (url: URL, options: { method?: string; body?: string } | undefined, n: number) => ProbeResult | Promise<ProbeResult>;

function harness(handlers: Record<string, Handler>, extra: Partial<Deps> = {}) {
  const calls: { host: string; rpc?: string; query?: string }[] = [];
  const sleeps: number[] = [];
  const counts: Record<string, number> = {};
  const deps: Deps = {
    now: () => NOW,
    env: {},
    timeoutMs: 1000,
    sleep: async (ms) => {
      sleeps.push(ms);
    },
    resolveHost: async () => ["1.1.1.1"],
    probe: async (url, _addresses, _timeout, options) => {
      const rpc = options?.body ? (JSON.parse(options.body) as { method?: string }).method : undefined;
      calls.push({ host: url.hostname, rpc, query: url.search });
      const key = rpc ? `${url.hostname}:${rpc}` : url.hostname;
      counts[key] = (counts[key] ?? 0) + 1;
      const handler = handlers[key] ?? handlers[url.hostname];
      if (!handler) throw new Error("unexpected host " + key);
      return handler(url, options, counts[key] as number);
    },
    ...extra,
  };
  return { deps, calls, sleeps, counts };
}

const mintAccount = (info: Record<string, unknown> = {}, program = "spl-token") => ({
  result: {
    context: { slot: 1 },
    value: {
      owner: "TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA",
      data: {
        program,
        parsed: {
          type: "mint",
          info: { decimals: 5, freezeAuthority: null, mintAuthority: null, isInitialized: true, supply: "1000000", ...info },
        },
      },
    },
  },
});

const largest = (amounts: number[]) => ({
  result: { context: { slot: 1 }, value: amounts.map((amount, i) => ({ address: "acct" + i, amount: String(amount), decimals: 5 })) },
});

const jupiter = (audit: Record<string, unknown> = {}, extra: Record<string, unknown> = {}, id = BONK) => [
  {
    id,
    name: "Bonk",
    symbol: "Bonk",
    holderCount: 1021368,
    liquidity: 5409895.88,
    isVerified: true,
    audit: { mintAuthorityDisabled: true, freezeAuthorityDisabled: true, topHoldersPercentage: 33.8, ...audit },
    ...extra,
  },
];

const rugcheck400 = () => ok({ error: "unable to generate report" }, 400);

describe("check_token_risk fallback when RugCheck has no report", () => {
  it("returns a partial cited verdict from Solana RPC and Jupiter instead of unknown", async () => {
    const h = harness({
      "api.rugcheck.xyz": rugcheck400,
      "api.mainnet-beta.solana.com:getAccountInfo": () => ok(mintAccount()),
      "api.mainnet-beta.solana.com:getTokenLargestAccounts": () => ok(largest([120000, 90000, 50000, 10000])),
      "lite-api.jup.ag": () => ok(jupiter()),
    });
    const result = await checkTokenRisk({ mint: BONK }, h.deps);
    expect(result.verdict).toBe("caution");
    expect(result.verdict).not.toBe("unknown");
    expect(result.confidence).toBe("medium");
    expect(result.data.partial).toBe(true);
    expect(result.data.degraded).toBe(true);
    expect(result.data.mintAuthorityActive).toBe(false);
    expect(result.data.freezeAuthorityActive).toBe(false);
    expect(result.data.topHolderPct).toBe(12);
    expect(result.data.top10HolderPct).toBe(27);
    expect(result.data.topHoldersCombinedPctJupiter).toBe(33.8);
    expect(result.data.symbol).toBe("Bonk");
    expect(result.data.sources).toMatchObject({ rugcheck: "degraded", solanaRpc: "ok", jupiter: "ok" });
    expect(result.data.notChecked).toContain("lp lock");
    expect(result.summary).toContain("Mint authority is off");
    expect(result.summary).toContain("not an all-clear");
    const titles = result.citations.map((c) => c.title);
    expect(titles).toEqual([
      "RugCheck token report",
      "Solana RPC getAccountInfo",
      "Solana RPC getTokenLargestAccounts",
      "Jupiter token index",
    ]);
    expect(result.citations[0]?.note).toContain("HTTP 400");
    expect(toolResponseSchema.parse(result)).toBeTruthy();
    // A 400 is a real answer from RugCheck, so it is not retried.
    expect(h.counts["api.rugcheck.xyz"]).toBe(1);
  });

  it("keeps the fallback honest: never safe, flags set authorities and a very concentrated holder", async () => {
    const h = harness({
      "api.rugcheck.xyz": rugcheck400,
      "api.mainnet-beta.solana.com:getAccountInfo": () => ok(mintAccount({ mintAuthority: AUTHORITY, freezeAuthority: AUTHORITY })),
      "api.mainnet-beta.solana.com:getTokenLargestAccounts": () => ok(largest([900000, 1000])),
      "lite-api.jup.ag": () => ok(jupiter({ mintAuthorityDisabled: false, freezeAuthorityDisabled: false, topHoldersPercentage: 91 })),
    });
    const result = await checkTokenRisk({ mint: BONK }, h.deps);
    expect(result.verdict).toBe("caution");
    expect(result.data.mintAuthorityActive).toBe(true);
    expect(result.data.freezeAuthorityActive).toBe(true);
    expect(result.summary).toContain("Mint authority is still set");
    expect(result.summary).toContain("90.00%");
  });

  it("flags a Solana RPC and Jupiter disagreement on mint authority", async () => {
    const h = harness({
      "api.rugcheck.xyz": rugcheck400,
      "api.mainnet-beta.solana.com:getAccountInfo": () => ok(mintAccount({ mintAuthority: AUTHORITY })),
      "api.mainnet-beta.solana.com:getTokenLargestAccounts": () => ok(largest([1000, 900])),
      "lite-api.jup.ag": () => ok(jupiter({ mintAuthorityDisabled: true })),
    });
    const result = await checkTokenRisk({ mint: BONK }, h.deps);
    expect(result.summary).toContain("Mint authority is still set");
    expect(result.data.mintAuthorityActive).toBe(true);
  });

  it("notes Token-2022 mints instead of calling them clean", async () => {
    const h = harness({
      "api.rugcheck.xyz": rugcheck400,
      "api.mainnet-beta.solana.com:getAccountInfo": () => ok(mintAccount({}, "spl-token-2022")),
      "api.mainnet-beta.solana.com:getTokenLargestAccounts": () => ok(largest([1000, 900])),
      "lite-api.jup.ag": () => ok([]),
    });
    const result = await checkTokenRisk({ mint: BONK }, h.deps);
    expect(result.verdict).toBe("caution");
    expect(result.summary).toContain("Token-2022");
    expect(result.data.sources).toMatchObject({ jupiter: "not_listed" });
  });

  it("retries a busy public RPC with backoff, then falls over to the next endpoint", async () => {
    const h = harness({
      "api.rugcheck.xyz": rugcheck400,
      "api.mainnet-beta.solana.com": () => ok({ error: "Connection rate limits exceeded" }, 429),
      "solana-rpc.publicnode.com:getAccountInfo": () => ok(mintAccount()),
      "solana-rpc.publicnode.com:getTokenLargestAccounts": () => ok({ error: { message: "blocked" } }, 403),
      "lite-api.jup.ag": () => ok(jupiter({}, {}, WIF)),
    });
    const result = await checkTokenRisk({ mint: WIF }, h.deps);
    expect(result.verdict).toBe("caution");
    expect(h.counts["api.mainnet-beta.solana.com:getAccountInfo"]).toBe(2);
    expect(h.sleeps).toContain(400);
    expect(result.data.mintAuthorityActive).toBe(false);
    // Holder data from RPC was blocked, so concentration comes from Jupiter and the gap is stated.
    expect(result.data.topHolderPct).toBeNull();
    expect(result.data.topHoldersCombinedPctJupiter).toBe(33.8);
    expect(result.data.holderDataNote).toBeTruthy();
    expect(result.citations.map((c) => c.title)).not.toContain("Solana RPC getTokenLargestAccounts");
  });

  it("works from Jupiter alone when every RPC endpoint is down", async () => {
    const h = harness({
      "api.rugcheck.xyz": rugcheck400,
      "api.mainnet-beta.solana.com": () => ok({}, 500),
      "solana-rpc.publicnode.com": () => ok({}, 500),
      "lite-api.jup.ag": () => ok(jupiter()),
    });
    const result = await checkTokenRisk({ mint: BONK }, h.deps);
    expect(result.verdict).toBe("caution");
    expect(result.confidence).toBe("low");
    expect(result.data.mintAuthorityActive).toBe(false);
    expect(result.data.sources).toMatchObject({ solanaRpc: "degraded", jupiter: "ok" });
  });

  it("says plainly when the address is not a token mint on chain", async () => {
    const h = harness({
      "api.rugcheck.xyz": () => ok({ error: "not found" }, 400),
      "api.mainnet-beta.solana.com:getAccountInfo": () => ok({ result: { context: { slot: 1 }, value: null } }),
      "lite-api.jup.ag": () => ok([]),
    });
    const result = await checkTokenRisk({ mint: BONK }, h.deps);
    expect(result.verdict).toBe("unknown");
    expect(result.data.mintFound).toBe(false);
    expect(result.data.onChain).toBe("account_not_found");
    expect(result.summary).toContain("No account exists at this address");
    expect(result.citations.map((c) => c.title)).toContain("Solana RPC getAccountInfo");
  });
});

describe("check_token_risk RugCheck resilience", () => {
  const goodReport = {
    mintAuthority: null,
    freezeAuthority: null,
    rugged: false,
    risks: [],
    topHolders: [{ pct: 1 }],
    markets: [{ lp: { lpLockedPct: 100, quoteUSD: 5 } }],
  };

  it("retries transient RugCheck failures with backoff and then uses the full report", async () => {
    const h = harness({
      "api.rugcheck.xyz": (_u, _o, n) => (n < 3 ? ok({ error: "busy" }, n === 1 ? 503 : 429) : ok(goodReport)),
    });
    const result = await checkTokenRisk({ mint: BONK }, h.deps);
    expect(result.verdict).toBe("safe");
    expect(h.counts["api.rugcheck.xyz"]).toBe(3);
    expect(h.sleeps).toEqual([400, 1200]);
    expect(result.data.degraded).toBe(false);
    expect(h.calls.every((c) => c.host === "api.rugcheck.xyz")).toBe(true);
  });

  it("treats a RugCheck timeout as transient and falls back after the retries", async () => {
    const h = harness({
      "api.rugcheck.xyz": () => {
        throw new Error("timeout");
      },
      "api.mainnet-beta.solana.com:getAccountInfo": () => ok(mintAccount()),
      "api.mainnet-beta.solana.com:getTokenLargestAccounts": () => ok(largest([1000, 500])),
      "lite-api.jup.ag": () => ok(jupiter()),
    });
    const result = await checkTokenRisk({ mint: BONK }, h.deps);
    expect(result.verdict).toBe("caution");
    expect(h.counts["api.rugcheck.xyz"]).toBe(3);
    expect(result.citations[0]?.note).toContain("did not answer within 15 seconds");
  });

  it("gives RugCheck a longer window than the default upstream timeout, and honors RUGCHECK_TIMEOUT_MS", async () => {
    const seen: number[] = [];
    const base = harness({ "api.rugcheck.xyz": () => ok(goodReport) });
    const probe = base.deps.probe;
    base.deps.probe = async (url, addresses, timeoutMs, options) => {
      seen.push(timeoutMs);
      return probe(url, addresses, timeoutMs, options);
    };
    await checkTokenRisk({ mint: BONK }, base.deps);
    base.deps.env = { RUGCHECK_TIMEOUT_MS: "20000" };
    await checkTokenRisk({ mint: BONK }, base.deps);
    expect(seen).toEqual([15000, 20000]);
  });
});

describe("check_token_risk fallback hygiene", () => {
  it("uses Helius for RPC when a key is set and never prints the key", async () => {
    const h = harness(
      {
        "api.rugcheck.xyz": rugcheck400,
        "mainnet.helius-rpc.com:getAccountInfo": () => ok(mintAccount()),
        "mainnet.helius-rpc.com:getTokenLargestAccounts": () => ok(largest([100, 50])),
        "mainnet.helius-rpc.com:getAsset": () => ok({ result: { token_info: { mint_authority: null, freeze_authority: null } } }),
        "lite-api.jup.ag": () => ok(jupiter()),
      },
      { env: { HELIUS_API_KEY: "hk-test" } },
    );
    const result = await checkTokenRisk({ mint: BONK }, h.deps);
    expect(result.verdict).toBe("caution");
    expect(h.calls.some((c) => c.host === "api.mainnet-beta.solana.com")).toBe(false);
    expect(JSON.stringify(result)).not.toContain("hk-test");
  });

  it("orders RPC endpoints and keeps keys out of their labels", () => {
    const endpoints = rpcEndpoints({ SOLANA_RPC_URL: "https://rpc.example.com/v1/abc123", HELIUS_API_KEY: "k" });
    expect(endpoints.map((e) => e.label)).toEqual([
      "https://rpc.example.com",
      "https://mainnet.helius-rpc.com",
      "https://api.mainnet-beta.solana.com",
      "https://solana-rpc.publicnode.com",
      "https://api.mainnet.solana.com",
    ]);
    expect(rpcEndpoints({ SOLANA_RPC_URL: "http://insecure.example" }).length).toBe(3);
  });

  it("keeps the copy lowercase solmarshal with no em dashes", async () => {
    const h = harness({
      "api.rugcheck.xyz": rugcheck400,
      "api.mainnet-beta.solana.com:getAccountInfo": () => ok(mintAccount()),
      "api.mainnet-beta.solana.com:getTokenLargestAccounts": () => ok(largest([1000, 500])),
      "lite-api.jup.ag": () => ok(jupiter()),
    });
    const result = await checkTokenRisk({ mint: BONK }, h.deps);
    const text = JSON.stringify(result);
    expect(text).not.toContain("\u2014");
    expect(text).not.toContain("Sol" + "marshal");
  });
});
