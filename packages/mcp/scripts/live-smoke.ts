/**
 * Live smoke test against real public endpoints. Not part of CI.
 * Run: npx tsx scripts/live-smoke.ts [toolId]
 */
import { defaultDeps } from "../src/deps.js";
import { registeredTools } from "../src/registry.js";

const SOL = "So11111111111111111111111111111111111111112";
const USDC = "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v";
const BONK = "DezXAZ8z7PnrnRJjz3wXBoRgixCa6xjnB7YaB1pPB263";
const WALLET = "9WzDXwBbmkg8ZTbNMqUxvQRAyrZzDsGYdLVL9zYtAWWM";

const CASES: Record<string, unknown> = {
  get_token_info: { mint: BONK },
  search_tokens: { query: "BONK" },
  check_watchlist: { items: [{ mint: BONK, priceBelowUsd: 1 }, { mint: USDC, liquidityBelowUsd: 1000 }] },
  get_wallet_portfolio: { owner: WALLET },
  get_swap_quote: { inputMint: SOL, outputMint: USDC, amount: "0.01" },
  build_swap_transaction: { inputMint: SOL, outputMint: USDC, amount: "0.01", userPublicKey: WALLET },
  plan_token_launch: { name: "Bonk", symbol: "BONK", launchpad: "pump.fun" },
  get_nft_collection: { symbol: "okay_bears" },
  get_wallet_nfts: { owner: WALLET },
  check_agent_policy: { policy: { maxActionUsd: 50 }, action: { type: "swap", outputMint: BONK, amountUsd: 20, slippageBps: 50, riskVerdict: "caution" } },
};

const only = process.argv[2];
const base = defaultDeps();
// SMOKE_FETCH=1 swaps the pinned socket for fetch, for sandboxes whose DNS maps public hosts to private ranges.
const deps = process.env.SMOKE_FETCH === "1"
  ? {
      ...base,
      resolveHost: async () => ["8.8.8.8"],
      probe: async (url: URL, _addresses: string[], timeoutMs: number, options: { method?: string; headers?: Record<string, string>; body?: string } = {}) => {
        const response = await fetch(url, { method: options.method ?? "GET", headers: options.headers, body: options.body, signal: AbortSignal.timeout(timeoutMs) });
        return { status: response.status, headers: {}, body: await response.text(), truncated: false };
      },
    }
  : base;
for (const tool of registeredTools()) {
  const args = CASES[tool.id];
  if (!args || (only && only !== tool.id)) continue;
  const started = Date.now();
  try {
    const result = await tool.handler(args as never, deps);
    const data = { ...result.data } as Record<string, unknown>;
    if (typeof data.unsignedTransaction === "string") data.unsignedTransaction = `${data.unsignedTransaction.slice(0, 24)}... (${data.unsignedTransaction.length} chars)`;
    process.stdout.write(JSON.stringify({ tool: tool.id, ms: Date.now() - started, verdict: result.verdict, summary: result.summary, sources: data.sources, data }, null, 0).slice(0, 1500) + "\n");
  } catch (error) {
    process.stdout.write(JSON.stringify({ tool: tool.id, error: String(error) }) + "\n");
  }
}
