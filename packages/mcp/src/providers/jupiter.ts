import type { Deps } from "../deps.js";
import { getJson, type JsonResult } from "./http.js";

/**
 * Jupiter swap, price and token APIs. The keyless lite-api host is the default.
 * With JUPITER_API_KEY set, calls go to api.jup.ag with the key header instead.
 */

export function jupiterBase(deps: Deps): { base: string; headers: Record<string, string> } {
  const key = deps.env.JUPITER_API_KEY?.trim();
  const base = (deps.env.JUPITER_API_BASE ?? (key ? "https://api.jup.ag" : "https://lite-api.jup.ag")).replace(/\/$/, "");
  return { base, headers: key ? { "x-api-key": key } : {} };
}

export type JupiterQuote = {
  inputMint: string;
  inAmount: string;
  outputMint: string;
  outAmount: string;
  otherAmountThreshold: string;
  swapMode: string;
  slippageBps: number;
  priceImpactPct: string;
  routePlan?: { swapInfo?: { label?: string; ammKey?: string }; percent?: number }[];
  swapUsdValue?: string;
  contextSlot?: number;
  [key: string]: unknown;
};

export async function jupiterQuote(
  deps: Deps,
  input: { inputMint: string; outputMint: string; amount: string; slippageBps: number },
): Promise<JsonResult<JupiterQuote>> {
  const { base, headers } = jupiterBase(deps);
  const params = new URLSearchParams({
    inputMint: input.inputMint,
    outputMint: input.outputMint,
    amount: input.amount,
    slippageBps: String(input.slippageBps),
    restrictIntermediateTokens: "true",
  });
  return getJson<JupiterQuote>(deps, `${base}/swap/v1/quote?${params.toString()}`, { headers, retries: 2 });
}

export type JupiterSwap = {
  swapTransaction: string;
  lastValidBlockHeight?: number;
  prioritizationFeeLamports?: number;
  computeUnitLimit?: number;
  simulationError?: unknown;
};

export async function jupiterSwapTransaction(
  deps: Deps,
  quote: JupiterQuote,
  userPublicKey: string,
): Promise<JsonResult<JupiterSwap>> {
  const { base, headers } = jupiterBase(deps);
  return getJson<JupiterSwap>(deps, `${base}/swap/v1/swap`, {
    method: "POST",
    headers,
    retries: 1,
    body: {
      quoteResponse: quote,
      userPublicKey,
      wrapAndUnwrapSol: true,
      dynamicComputeUnitLimit: true,
      dynamicSlippage: false,
    },
  });
}

export type JupiterToken = {
  id: string;
  name?: string;
  symbol?: string;
  decimals?: number;
  holderCount?: number;
  isVerified?: boolean;
  organicScore?: number;
  organicScoreLabel?: string;
  tags?: string[];
  usdPrice?: number;
  liquidity?: number;
  mcap?: number;
  audit?: Record<string, unknown>;
  website?: string;
  twitter?: string;
};

export async function jupiterTokenSearch(deps: Deps, query: string): Promise<JsonResult<JupiterToken[]>> {
  const { base, headers } = jupiterBase(deps);
  const result = await getJson<JupiterToken[]>(deps, `${base}/tokens/v2/search?query=${encodeURIComponent(query)}`, {
    headers,
    ttlMs: 120_000,
    retries: 1,
  });
  if (result.ok && !Array.isArray(result.json)) return { ok: false, status: result.status, error: "unexpected shape" };
  return result;
}

export function jupiterSwapLink(inputMint: string, outputMint: string): string {
  return `https://jup.ag/swap/${inputMint}-${outputMint}`;
}
