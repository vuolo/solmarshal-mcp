import type { Deps } from "../deps.js";
import type { WatchRule } from "../inputs.js";
import { dexTokenUrl, marketsFor } from "../providers/dexscreener.js";
import { mark } from "../providers/http.js";
import { tokenSafety } from "../safety.js";
import { cite, requireAddress, respond, usd } from "./common.js";



type Rule = WatchRule;

export async function checkWatchlist(args: { items: Rule[] }, deps: Deps) {
  const at = deps.now().toISOString();
  const items = args.items.map((item) => ({ ...item, mint: requireAddress(item.mint, "mint address") }));
  const sources: Record<string, string> = {};
  const markets = await marketsFor(deps, items.map((item) => item.mint));
  mark(sources, "dexscreener", { ok: markets.ok });

  const riskChecks = items.filter((item) => item.riskCheck).slice(0, 5);
  const risks = new Map<string, Awaited<ReturnType<typeof tokenSafety>>>();
  for (const item of riskChecks) risks.set(item.mint, await tokenSafety(deps, item.mint));
  if (riskChecks.length) sources.rugcheck = [...risks.values()].some((risk) => risk.verdict !== "unknown") ? "ok" : "degraded";

  const results = items.map((item) => {
    const view = markets.views.get(item.mint);
    const fired: string[] = [];
    const price = view?.priceUsd ?? null;
    const change = view?.change24hPct ?? null;
    const liquidity = view?.liquidityUsd ?? null;
    if (item.priceAboveUsd !== undefined && price !== null && price >= item.priceAboveUsd) fired.push(`price ${usd(price)} is at or above ${usd(item.priceAboveUsd)}`);
    if (item.priceBelowUsd !== undefined && price !== null && price <= item.priceBelowUsd) fired.push(`price ${usd(price)} is at or below ${usd(item.priceBelowUsd)}`);
    if (item.change24hAbovePct !== undefined && change !== null && change >= item.change24hAbovePct) fired.push(`24h change ${change}% is at or above ${item.change24hAbovePct}%`);
    if (item.change24hBelowPct !== undefined && change !== null && change <= item.change24hBelowPct) fired.push(`24h change ${change}% is at or below ${item.change24hBelowPct}%`);
    if (item.liquidityBelowUsd !== undefined && liquidity !== null && liquidity <= item.liquidityBelowUsd) fired.push(`liquidity ${usd(liquidity)} is at or below ${usd(item.liquidityBelowUsd)}`);
    const risk = risks.get(item.mint);
    if (risk && risk.verdict !== "safe") fired.push(`safety check says ${risk.verdict.replace("_", " ")}`);
    if (!view) fired.push("no market data: the pool may be gone or the mint has never traded");
    return {
      mint: item.mint,
      label: item.label ?? view?.symbol ?? null,
      priceUsd: price,
      change24hPct: change,
      liquidityUsd: liquidity,
      risk: risk ? risk.verdict : null,
      triggered: fired.length > 0,
      alerts: fired,
    };
  });

  const triggered = results.filter((row) => row.triggered);
  const summary = triggered.length
    ? `${triggered.length} of ${results.length} watched tokens fired: ${triggered.slice(0, 3).map((row) => `${row.label ?? row.mint.slice(0, 6)} (${row.alerts[0]})`).join("; ")}.`
    : `None of the ${results.length} watched tokens fired right now.`;

  return respond(deps, {
    verdict: triggered.some((row) => row.risk === "high_risk") ? "high_risk" : triggered.length ? "caution" : "info",
    confidence: markets.ok ? "high" : "low",
    summary,
    citations: [cite("DexScreener token pairs", dexTokenUrl(items.map((item) => item.mint).slice(0, 30)), at)],
    source: "dexscreener",
    note: "Stateless check. Store the list on your side and poll every few minutes. Do not poll faster than once a minute.",
    data: { checked: results.length, triggeredCount: triggered.length, results, sources },
  });
}
