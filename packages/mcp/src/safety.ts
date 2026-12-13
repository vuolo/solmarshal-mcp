import type { Deps } from "./deps.js";
import { InvalidInputError } from "./errors.js";
import type { ToolResponse, Verdict } from "./schema.js";
import { checkTokenRisk } from "./tokenRisk.js";

/**
 * The mandatory pre-check for anything that prepares a transaction. Core assets with
 * fixed, audited mints pass from a curated list. Every other mint gets a live
 * check_token_risk read before anything is built.
 */

export const CORE_MINTS: Record<string, { symbol: string; decimals: number }> = {
  So11111111111111111111111111111111111111112: { symbol: "SOL", decimals: 9 },
  EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v: { symbol: "USDC", decimals: 6 },
  Es9vMFrzaCERmJfrF4H2FYD4KCoNkY11McCe8BenwNYB: { symbol: "USDT", decimals: 6 },
};

export type TokenSafety = {
  mint: string;
  verdict: Verdict;
  summary: string;
  source: "core_list" | "check_token_risk";
  report?: Pick<ToolResponse, "verdict" | "summary" | "confidence" | "citations"> & { data: Record<string, unknown> };
};

export async function tokenSafety(deps: Deps, mint: string): Promise<TokenSafety> {
  const core = CORE_MINTS[mint];
  if (core) {
    return {
      mint,
      verdict: "safe",
      summary: `No red flags found: ${core.symbol} is a core Solana asset on solmarshal's curated list. This is not a guarantee.`,
      source: "core_list",
    };
  }
  try {
    const report = await checkTokenRisk({ mint }, deps);
    return {
      mint,
      verdict: report.verdict,
      summary: report.summary,
      source: "check_token_risk",
      report: {
        verdict: report.verdict,
        summary: report.summary,
        confidence: report.confidence,
        citations: report.citations,
        data: report.data,
      },
    };
  } catch (error) {
    if (error instanceof InvalidInputError) throw error;
    return { mint, verdict: "unknown", summary: "The safety check failed to complete.", source: "check_token_risk" };
  }
}
