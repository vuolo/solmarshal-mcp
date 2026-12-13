import { describe, expect, it } from "vitest";

import type { Deps, ProbeResult } from "../src/deps.js";
import { InvalidInputError } from "../src/errors.js";
import { evaluatePolicy, parsePolicy } from "../src/policy.js";
import { getJson } from "../src/providers/http.js";
import { toolResponseSchema } from "../src/schema.js";
import { checkAgentPolicy } from "../src/tools/agent.js";
import { checkWatchlist } from "../src/tools/alerts.js";
import { planTokenLaunch } from "../src/tools/launch.js";
import { getNftCollection, prepareNftPurchase } from "../src/tools/nfts.js";
import { getWalletPortfolio } from "../src/tools/portfolio.js";
import { getTokenInfo, searchTokens } from "../src/tools/research.js";
import { buildSwapTransaction, getSwapQuote, toRawAmount } from "../src/tools/swaps.js";

// Fixtures are trimmed copies of real public responses captured on 13 December 2026.
const NOW = new Date("2026-12-13T12:00:00.000Z");
const SOL = "So11111111111111111111111111111111111111112";
const USDC = "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v";
const BONK = "DezXAZ8z7PnrnRJjz3wXBoRgixCa6xjnB7YaB1pPB263";
const WALLET = "9WzDXwBbmkg8ZTbNMqUxvQRAyrZzDsGYdLVL9zYtAWWM";
const NFT = "5cUktRxGZGUP6SEA3sxXYuBhKSUSRHqnBkCut65qTqvd";

type Call = { host: string; path: string; rpc?: string; method?: string };
type Handler = (url: URL, body: Record<string, unknown> | null, n: number) => ProbeResult;

function ok(body: unknown, status = 200): ProbeResult {
  return { status, headers: {}, body: JSON.stringify(body), truncated: false };
}

function harness(handlers: Record<string, Handler>) {
  const calls: Call[] = [];
  const counts: Record<string, number> = {};
  const deps: Deps = {
    now: () => NOW,
    env: {},
    timeoutMs: 1000,
    sleep: async () => undefined,
    resolveHost: async () => ["1.1.1.1"],
    probe: async (url, _addresses, _timeout, options) => {
      const body = options?.body ? (JSON.parse(options.body) as Record<string, unknown>) : null;
      const rpc = typeof body?.method === "string" ? body.method : undefined;
      calls.push({ host: url.hostname, path: url.pathname, rpc, method: options?.method });
      const keys = [rpc ? `${url.hostname}:${rpc}` : "", rpc ? `rpc:${rpc}` : "", `${url.hostname}${url.pathname}`, url.hostname];
      for (const key of keys) {
        const handler = key ? handlers[key] : undefined;
        if (handler) {
          counts[key] = (counts[key] ?? 0) + 1;
          return handler(url, body, counts[key] as number);
        }
      }
      return ok({ error: "unmocked" }, 503);
    },
  };
  return { deps, calls };
}

const bonkPair = {
  chainId: "solana",
  dexId: "orca",
  url: "https://dexscreener.com/solana/5zpyutju9ee6jfymdgok7f6s5kczqtc9fomp3uekuya9",
  pairAddress: "5zpyutJu9ee6jFymDGoK7F6S5Kczqtc9FomP3ueKuyA9",
  baseToken: { address: BONK, name: "Bonk", symbol: "Bonk" },
  quoteToken: { address: SOL, name: "Wrapped SOL", symbol: "SOL" },
  priceUsd: "0.000001886",
  liquidity: { usd: 181433.17 },
  volume: { h24: 41727.38 },
  priceChange: { h24: 0.18 },
  fdv: 167642986,
  marketCap: 166004821,
  pairCreatedAt: 1671980424000,
  info: {
    websites: [{ url: "https://www.bonkcoin.com", label: "Website" }],
    socials: [{ type: "twitter", url: "https://twitter.com/bonk_inu" }],
  },
};
const solPair = { ...bonkPair, baseToken: { address: SOL, name: "Wrapped SOL", symbol: "SOL" }, quoteToken: { address: USDC }, priceUsd: "57.77", priceChange: { h24: 0.64 }, info: {} };
const usdcPair = { ...bonkPair, baseToken: { address: USDC, name: "USD Coin", symbol: "USDC" }, priceUsd: "0.9996", priceChange: { h24: -0.01 }, liquidity: { usd: 532799.7 }, info: {} };

function dexTokens(url: URL): ProbeResult {
  const mints = decodeURIComponent(url.pathname.split("/").pop() ?? "").split(",");
  const all = [bonkPair, solPair, usdcPair];
  return ok(all.filter((pair) => mints.includes(pair.baseToken.address)));
}

const mintInfo = {
  result: {
    value: {
      owner: "TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA",
      data: { parsed: { type: "mint", info: { decimals: 5, supply: "1000000000", mintAuthority: null, freezeAuthority: null } } },
    },
  },
};

const jupSearch = [
  { id: BONK, name: "Bonk", symbol: "Bonk", decimals: 5, holderCount: 1021367, isVerified: true, organicScoreLabel: "medium", usdPrice: 0.0000018870778702303638, liquidity: 5404762.38 },
  { id: "E1KArVsW3kMFj7umD2SrhhbAAbZB2VG8spkWwx5Ppump", name: "BONK", symbol: "BONK", holderCount: 1, liquidity: 4412.34 },
];

const quote = {
  inputMint: SOL,
  inAmount: "10000000",
  outputMint: USDC,
  outAmount: "577776",
  otherAmountThreshold: "571999",
  swapMode: "ExactIn",
  slippageBps: 100,
  priceImpactPct: "0",
  swapUsdValue: "0.5778",
  routePlan: [{ swapInfo: { label: "BisonFi" }, percent: 100 }],
};

function expectContract(result: unknown) {
  expect(toolResponseSchema.safeParse(result).success).toBe(true);
  const text = JSON.stringify(result);
  expect(text).not.toContain("\u2014");
  expect(text).not.toMatch(new RegExp(["Sol" + "marshal", "solhaus"].join("|")));
}

describe("shared http provider", () => {
  it("retries a 429, then caches the success", async () => {
    const { deps, calls } = harness({
      "api.dexscreener.com": (_url, _body, n) => (n === 1 ? ok({}, 429) : ok([bonkPair])),
    });
    const first = await getJson(deps, "https://api.dexscreener.com/tokens/v1/solana/x", { ttlMs: 10_000 });
    const second = await getJson(deps, "https://api.dexscreener.com/tokens/v1/solana/x", { ttlMs: 10_000 });
    expect(first.ok && second.ok).toBe(true);
    expect(second.ok && second.cached).toBe(true);
    expect(calls.length).toBe(2);
  });

  it("does not retry a 400", async () => {
    const { deps, calls } = harness({ "api.dexscreener.com": () => ok({}, 400) });
    const result = await getJson(deps, "https://api.dexscreener.com/x");
    expect(result.ok).toBe(false);
    expect(calls.length).toBe(1);
  });
});

describe("research", () => {
  it("get_token_info joins market, chain and token list data", async () => {
    const { deps } = harness({
      "api.dexscreener.com": dexTokens,
      "rpc:getAccountInfo": () => ok(mintInfo),
      "rpc:getTokenLargestAccounts": () => ok({ result: { value: [{ address: "a", amount: "300000000" }, { address: "b", amount: "100000000" }] } }),
      "lite-api.jup.ag": () => ok(jupSearch),
    });
    const result = await getTokenInfo({ mint: BONK }, deps);
    expectContract(result);
    expect(result.verdict).toBe("info");
    expect(result.data.priceUsd).toBe(0.000001886);
    expect(result.data.top10HolderPct).toBe(40);
    expect(result.data.holderCount).toBe(1021367);
    expect(result.data.websites).toEqual(["https://www.bonkcoin.com"]);
  });

  it("get_token_info rejects a bad mint before any request", async () => {
    const { deps, calls } = harness({});
    await expect(getTokenInfo({ mint: "0".repeat(44) }, deps)).rejects.toBeInstanceOf(InvalidInputError);
    expect(calls).toEqual([]);
  });

  it("search_tokens flags several tokens sharing a ticker", async () => {
    const { deps } = harness({ "lite-api.jup.ag": () => ok(jupSearch) });
    const result = await searchTokens({ query: "$bonk" }, deps);
    expectContract(result);
    expect(result.verdict).toBe("caution");
    expect(result.data.impersonationRisk).toBe(true);
    expect((result.data.candidates as { mint: string }[])[0]?.mint).toBe(BONK);
  });

  it("search_tokens falls back to DexScreener when Jupiter is down", async () => {
    const { deps } = harness({ "lite-api.jup.ag": () => ok({}, 503), "api.dexscreener.com": () => ok({ pairs: [bonkPair] }) });
    const result = await searchTokens({ query: "bonk" }, deps);
    expect(result.data.sources).toMatchObject({ jupiter: "degraded", dexscreener: "ok" });
    expect((result.data.candidates as unknown[]).length).toBe(1);
  });
});

describe("alerts", () => {
  it("check_watchlist reports which rules fired", async () => {
    const { deps } = harness({ "api.dexscreener.com": dexTokens });
    const result = await checkWatchlist({ items: [{ mint: BONK, priceBelowUsd: 1 }, { mint: USDC, liquidityBelowUsd: 1000 }] }, deps);
    expectContract(result);
    expect(result.data.triggeredCount).toBe(1);
    const rows = result.data.results as { mint: string; triggered: boolean }[];
    expect(rows.find((row) => row.mint === BONK)?.triggered).toBe(true);
    expect(rows.find((row) => row.mint === USDC)?.triggered).toBe(false);
  });
});

describe("portfolio", () => {
  it("values SOL and tokens, counts NFTs, and estimates the 24h change", async () => {
    const tokenAccounts = (program: string) =>
      ok({
        result: {
          value:
            program === "TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA"
              ? [
                  { account: { data: { parsed: { info: { mint: USDC, tokenAmount: { amount: "5000000", decimals: 6, uiAmountString: "5" } } } } } },
                  { account: { data: { parsed: { info: { mint: NFT, tokenAmount: { amount: "1", decimals: 0, uiAmountString: "1" } } } } } },
                ]
              : [],
        },
      });
    const { deps } = harness({
      "rpc:getBalance": () => ok({ result: { value: 2_000_000_000 } }),
      "rpc:getTokenAccountsByOwner": (_url, body) => tokenAccounts(((body?.params as unknown[])[1] as { programId: string }).programId),
      "api.dexscreener.com": dexTokens,
    });
    const result = await getWalletPortfolio({ owner: WALLET }, deps);
    expectContract(result);
    expect(result.data.solBalance).toBe(2);
    expect(result.data.nftCount).toBe(1);
    expect(result.data.totalUsd).toBeCloseTo(2 * 57.77 + 5 * 0.9996, 1);
    expect(typeof result.data.estimatedChange24hUsd).toBe("number");
  });
});

describe("swaps", () => {
  const swapHandlers = (extra: Record<string, Handler> = {}) => ({
    "lite-api.jup.ag/swap/v1/quote": () => ok(quote),
    "lite-api.jup.ag/swap/v1/swap": () => ok({ swapTransaction: "AQAAunsignedbase64", lastValidBlockHeight: 459125266 }),
    ...extra,
  });

  it("toRawAmount converts normal units without float error", () => {
    expect(toRawAmount("0.01", 9)).toBe("10000000");
    expect(toRawAmount("1.5", 6)).toBe("1500000");
    expect(() => toRawAmount("0.0000001", 6)).toThrow(InvalidInputError);
    expect(() => toRawAmount("0", 6)).toThrow(InvalidInputError);
  });

  it("get_swap_quote returns the route and a safety read", async () => {
    const { deps } = harness(swapHandlers());
    const result = await getSwapQuote({ inputMint: SOL, outputMint: USDC, amount: "0.01" }, deps);
    expectContract(result);
    expect(result.data.quote).toMatchObject({ outAmount: 0.577776, minOutAmount: 0.571999, route: [{ venue: "BisonFi", percent: 100 }] });
    expect(result.data.safety).toMatchObject({ verdict: "safe", source: "core_list" });
  });

  it("build_swap_transaction returns an unsigned transaction for the user's wallet", async () => {
    const { deps, calls } = harness(swapHandlers());
    const result = await buildSwapTransaction({ inputMint: SOL, outputMint: USDC, amount: "0.01", userPublicKey: WALLET }, deps);
    expectContract(result);
    expect(result.data.unsignedTransaction).toBe("AQAAunsignedbase64");
    expect(result.data.signer).toBe(WALLET);
    expect(result.data.custody).toBe("none");
    expect(result.data.policy).toMatchObject({ decision: "needs_approval" });
    const swapCall = calls.find((call) => call.path === "/swap/v1/swap");
    expect(swapCall?.method).toBe("POST");
  });

  it("refuses a high-risk output token before calling Jupiter", async () => {
    const { deps, calls } = harness(
      swapHandlers({
        "api.rugcheck.xyz": () =>
          ok({ rugged: true, mintAuthority: null, freezeAuthority: null, risks: [{ name: "Rugged", level: "danger", description: "x" }], topHolders: [], markets: [] }),
        "api.dexscreener.com": dexTokens,
        "rpc:getAccountInfo": () => ok(mintInfo),
      }),
    );
    const result = await buildSwapTransaction({ inputMint: SOL, outputMint: BONK, amount: "0.01", userPublicKey: WALLET }, deps);
    expectContract(result);
    expect(result.verdict).toBe("blocked");
    expect(result.data.unsignedTransaction).toBeNull();
    expect(calls.some((call) => call.host === "lite-api.jup.ag" && call.path.startsWith("/swap"))).toBe(false);
  });

  it("refuses deny-listed mints and slippage over the policy", async () => {
    const { deps } = harness(swapHandlers());
    const denied = await buildSwapTransaction(
      { inputMint: SOL, outputMint: USDC, amount: "0.01", userPublicKey: WALLET, policy: { denyMints: [USDC] } },
      deps,
    );
    expect(denied.verdict).toBe("blocked");
    const slippage = await buildSwapTransaction(
      { inputMint: SOL, outputMint: USDC, amount: "0.01", userPublicKey: WALLET, slippageBps: 500, policy: { maxSlippageBps: 100 } },
      deps,
    );
    expect(slippage.verdict).toBe("blocked");
    expect(slippage.summary).toContain("500 bps");
  });
});

describe("nfts", () => {
  it("get_nft_collection reads floor and listings", async () => {
    const { deps } = harness({
      "api-mainnet.magiceden.dev/v2/collections/okay_bears/stats": () => ok({ symbol: "okay_bears", floorPrice: 4299000000, listedCount: 507, avgPrice24hr: 5170332142.857142, volume7d: 449153690138 }),
      "api-mainnet.magiceden.dev/v2/collections/okay_bears/listings": () => ok([{ tokenMint: NFT, price: 4.299, seller: "4QZKsNk1ucKqy8LXUGu9TBs76abXMCgRWMNHUPf6LLjC" }]),
    });
    const result = await getNftCollection({ symbol: "okay_bears" }, deps);
    expectContract(result);
    expect(result.data.floorSol).toBe(4.299);
    expect((result.data.cheapestListings as unknown[]).length).toBe(1);
  });

  it("prepare_nft_purchase blocks a listing over the user's max price", async () => {
    const { deps } = harness({
      [`api-mainnet.magiceden.dev/v2/tokens/${NFT}/listings`]: () => ok([{ tokenMint: NFT, price: 4.299, seller: "4QZKsNk1ucKqy8LXUGu9TBs76abXMCgRWMNHUPf6LLjC" }]),
      [`api-mainnet.magiceden.dev/v2/tokens/${NFT}`]: () => ok({ mintAddress: NFT, name: "Okay Bear #1", collection: "okay_bears" }),
      "api-mainnet.magiceden.dev/v2/collections/okay_bears/stats": () => ok({ floorPrice: 4299000000 }),
      "api.dexscreener.com": dexTokens,
    });
    const result = await prepareNftPurchase({ mint: NFT, buyer: WALLET, maxPriceSol: 3 }, deps);
    expectContract(result);
    expect(result.verdict).toBe("blocked");
    expect(result.data.deepLink).toBeNull();
    const fine = await prepareNftPurchase({ mint: NFT, buyer: WALLET, maxPriceSol: 5 }, deps);
    expect(fine.verdict).toBe("info");
    expect(fine.data.deepLink).toBe(`https://magiceden.io/item-details/${NFT}`);
  });
});

describe("launch", () => {
  it("plan_token_launch flags a ticker that copies an established token", async () => {
    const { deps } = harness({ "lite-api.jup.ag": () => ok(jupSearch) });
    const result = await planTokenLaunch({ name: "Bonk", symbol: "BONK", launchpad: "pump.fun" }, deps);
    expectContract(result);
    expect(result.verdict).toBe("high_risk");
    expect(result.data.unsignedTransaction).toBeNull();
    expect((result.data.warnings as string[]).some((line) => line.includes("security"))).toBe(true);
  });
});

describe("agent policy", () => {
  it("returns the default template with no input", async () => {
    const { deps } = harness({});
    const result = await checkAgentPolicy({}, deps);
    expectContract(result);
    expect(result.data.policy).toMatchObject({ maxSlippageBps: 100, allowUnknownRisk: false, approval: "always" });
  });

  it("allows within limits, asks over a cap, and denies unknown risk by default", () => {
    const relaxed = parsePolicy({ approval: "over_limit", maxActionUsd: 50 });
    expect(evaluatePolicy(relaxed, { type: "swap", amountUsd: 20, slippageBps: 50, riskVerdict: "safe" }, NOW).decision).toBe("allow");
    expect(evaluatePolicy(relaxed, { type: "swap", amountUsd: 80, slippageBps: 50, riskVerdict: "safe" }, NOW).decision).toBe("needs_approval");
    expect(evaluatePolicy(relaxed, { type: "swap", amountUsd: 20, riskVerdict: "unknown" }, NOW).decision).toBe("deny");
    expect(evaluatePolicy(relaxed, { type: "launch", amountUsd: 1 }, NOW).decision).toBe("needs_approval");
    const log = evaluatePolicy(relaxed, { type: "swap", amountUsd: 20, riskVerdict: "safe" }, NOW).log;
    expect(log).toMatchObject({ custody: "none", at: NOW.toISOString() });
    expect(log.id).toMatch(/^act_[0-9a-f]{8}$/);
  });
});
