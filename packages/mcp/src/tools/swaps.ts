import type { Deps } from "../deps.js";
import { InvalidInputError } from "../errors.js";
import { evaluatePolicy, parsePolicy, type AgentPolicy } from "../policy.js";
import { mark } from "../providers/http.js";
import { jupiterBase, jupiterQuote, jupiterSwapLink, jupiterSwapTransaction, type JupiterQuote } from "../providers/jupiter.js";
import { readMint } from "../providers/rpc.js";
import { CORE_MINTS, tokenSafety, type TokenSafety } from "../safety.js";
import { cite, requireAddress, respond, round } from "./common.js";




type QuoteArgs = { inputMint: string; outputMint: string; amount: string; slippageBps?: number };

async function decimalsFor(deps: Deps, mint: string): Promise<number> {
  const core = CORE_MINTS[mint];
  if (core) return core.decimals;
  const info = await readMint(deps, mint);
  if (!info.ok) throw new InvalidInputError("Could not read the input token's decimals from Solana RPC. Try again shortly.");
  if (!info.result) throw new InvalidInputError("The input mint is not an SPL token mint.");
  return info.result.decimals;
}

export function toRawAmount(amount: string, decimals: number): string {
  const [whole = "0", fraction = ""] = amount.split(".");
  if (fraction.length > decimals) throw new InvalidInputError(`Too many decimal places. This token has ${decimals}.`);
  const raw = BigInt(whole) * BigInt(10) ** BigInt(decimals) + BigInt((fraction + "0".repeat(decimals)).slice(0, decimals) || "0");
  if (raw <= BigInt(0)) throw new InvalidInputError("Amount must be greater than zero.");
  return raw.toString();
}

function quoteView(quote: JupiterQuote, outDecimals: number | null) {
  const out = outDecimals !== null ? Number(quote.outAmount) / 10 ** outDecimals : null;
  const minOut = outDecimals !== null ? Number(quote.otherAmountThreshold) / 10 ** outDecimals : null;
  return {
    inAmountRaw: quote.inAmount,
    outAmountRaw: quote.outAmount,
    minOutAmountRaw: quote.otherAmountThreshold,
    outAmount: out,
    minOutAmount: minOut,
    priceImpactPct: round(Number(quote.priceImpactPct) * 100, 4),
    slippageBps: quote.slippageBps,
    usdValue: quote.swapUsdValue !== undefined ? round(Number(quote.swapUsdValue)) : null,
    route: (quote.routePlan ?? []).map((leg) => ({ venue: leg.swapInfo?.label ?? "unknown", percent: leg.percent ?? null })),
  };
}

async function prepare(args: QuoteArgs, deps: Deps, policy: AgentPolicy) {
  const inputMint = requireAddress(args.inputMint, "input mint");
  const outputMint = requireAddress(args.outputMint, "output mint");
  if (inputMint === outputMint) throw new InvalidInputError("Input and output mints are the same.");
  const slippageBps = args.slippageBps ?? policy.maxSlippageBps;
  const [inDecimals, outDecimals, safety] = await Promise.all([
    decimalsFor(deps, inputMint),
    decimalsFor(deps, outputMint).catch(() => null),
    tokenSafety(deps, outputMint),
  ]);
  const amountRaw = toRawAmount(args.amount, inDecimals);
  return { inputMint, outputMint, slippageBps, amountRaw, outDecimals, safety };
}

function safetyView(safety: TokenSafety) {
  return { mint: safety.mint, verdict: safety.verdict, summary: safety.summary, source: safety.source };
}

export async function getSwapQuote(args: QuoteArgs, deps: Deps) {
  const at = deps.now().toISOString();
  const sources: Record<string, string> = {};
  const prep = await prepare(args, deps, parsePolicy(undefined));
  const quote = await jupiterQuote(deps, { inputMint: prep.inputMint, outputMint: prep.outputMint, amount: prep.amountRaw, slippageBps: prep.slippageBps });
  mark(sources, "jupiter", quote);
  sources.safety = prep.safety.verdict === "unknown" ? "degraded" : "ok";
  if (!quote.ok) {
    return respond(deps, {
      verdict: "unknown",
      confidence: "low",
      summary: `Jupiter did not return a route (${quote.error}). The pair may have no liquidity, or the quote service is busy.`,
      citations: [cite("Jupiter swap quote", `${jupiterBase(deps).base}/swap/v1/quote`, at)],
      source: "jupiter",
      data: { inputMint: prep.inputMint, outputMint: prep.outputMint, safety: safetyView(prep.safety), sources },
    });
  }
  const view = quoteView(quote.json, prep.outDecimals);
  const warnings: string[] = [];
  if ((view.priceImpactPct ?? 0) >= 1) warnings.push(`price impact is about ${view.priceImpactPct}%`);
  if (prep.safety.verdict !== "safe") warnings.push(`the token you would receive checks as ${prep.safety.verdict.replace("_", " ")}`);
  return respond(deps, {
    verdict: prep.safety.verdict === "high_risk" ? "high_risk" : warnings.length ? "caution" : "info",
    confidence: "high",
    summary: `${args.amount} in gets about ${view.outAmount ?? view.outAmountRaw} out (at least ${view.minOutAmount ?? view.minOutAmountRaw} after ${prep.slippageBps / 100}% slippage) via ${view.route.map((leg) => leg.venue).join(" + ") || "Jupiter"}.${warnings.length ? ` Heads up: ${warnings.join("; ")}.` : ""}`,
    citations: [
      cite("Jupiter swap quote", `${jupiterBase(deps).base}/swap/v1/quote`, at),
      ...(prep.safety.report?.citations ?? []),
    ],
    source: "jupiter",
    note: "Quotes expire within seconds. Build the transaction right before signing.",
    data: { inputMint: prep.inputMint, outputMint: prep.outputMint, quote: view, safety: safetyView(prep.safety), sources },
    next: [{ name: "build_swap_transaction", reason: "Build the unsigned transaction for the user's wallet to sign." }],
  });
}

export async function buildSwapTransaction(args: QuoteArgs & { userPublicKey: string; policy?: unknown }, deps: Deps) {
  const at = deps.now().toISOString();
  const sources: Record<string, string> = {};
  const policy = parsePolicy(args.policy);
  const user = requireAddress(args.userPublicKey, "wallet address");
  const prep = await prepare(args, deps, policy);
  sources.safety = prep.safety.verdict === "unknown" ? "degraded" : "ok";

  const preDecision = evaluatePolicy(policy, {
    type: "swap",
    outputMint: prep.outputMint,
    slippageBps: prep.slippageBps,
    riskVerdict: prep.safety.verdict as "safe" | "caution" | "high_risk" | "unknown",
  }, deps.now());
  const deepLink = jupiterSwapLink(prep.inputMint, prep.outputMint);
  if (preDecision.decision === "deny") {
    return respond(deps, {
      verdict: "blocked",
      confidence: "high",
      summary: `Swap refused before building: ${preDecision.reasons.join(" ")}`,
      citations: prep.safety.report?.citations ?? [],
      source: prep.safety.source,
      data: { safety: safetyView(prep.safety), policy: { decision: "deny", reasons: preDecision.reasons }, log: preDecision.log, unsignedTransaction: null, sources },
      next: [{ name: "check_token_risk", reason: "Read the full safety report for the output token." }],
    });
  }

  const quote = await jupiterQuote(deps, { inputMint: prep.inputMint, outputMint: prep.outputMint, amount: prep.amountRaw, slippageBps: prep.slippageBps });
  mark(sources, "jupiter", quote);
  if (!quote.ok) {
    return respond(deps, {
      verdict: "unknown",
      confidence: "low",
      summary: `Jupiter did not return a route (${quote.error}). Nothing was built. The user can try the swap page directly.`,
      citations: [cite("Jupiter swap quote", `${jupiterBase(deps).base}/swap/v1/quote`, at)],
      source: "jupiter",
      data: { safety: safetyView(prep.safety), deepLink, unsignedTransaction: null, sources },
    });
  }
  const view = quoteView(quote.json, prep.outDecimals);
  const decision = evaluatePolicy(policy, {
    type: "swap",
    outputMint: prep.outputMint,
    slippageBps: prep.slippageBps,
    amountUsd: view.usdValue ?? undefined,
    riskVerdict: prep.safety.verdict as "safe" | "caution" | "high_risk" | "unknown",
  }, deps.now());
  if (decision.decision === "deny") {
    return respond(deps, {
      verdict: "blocked",
      confidence: "high",
      summary: `Swap refused: ${decision.reasons.join(" ")}`,
      citations: [cite("Jupiter swap quote", `${jupiterBase(deps).base}/swap/v1/quote`, at)],
      source: "policy",
      data: { quote: view, safety: safetyView(prep.safety), policy: { decision: "deny", reasons: decision.reasons }, log: decision.log, unsignedTransaction: null, sources },
    });
  }

  const swap = await jupiterSwapTransaction(deps, quote.json, user);
  mark(sources, "jupiter", swap);
  if (!swap.ok || typeof swap.json.swapTransaction !== "string") {
    return respond(deps, {
      verdict: "unknown",
      confidence: "low",
      summary: "Jupiter returned a quote but could not build the transaction. Nothing was built. The user can finish on the swap page.",
      citations: [cite("Jupiter swap", `${jupiterBase(deps).base}/swap/v1/swap`, at)],
      source: "jupiter",
      data: { quote: view, safety: safetyView(prep.safety), deepLink, unsignedTransaction: null, sources },
    });
  }

  return respond(deps, {
    verdict: prep.safety.verdict === "caution" ? "caution" : "info",
    confidence: "high",
    summary: `Unsigned swap ready for ${user.slice(0, 4)}...${user.slice(-4)} to review and sign: ${args.amount} in for at least ${view.minOutAmount ?? view.minOutAmountRaw} out. Policy: ${decision.decision.replace("_", " ")}. solmarshal did not sign or send anything.`,
    citations: [
      cite("Jupiter swap quote", `${jupiterBase(deps).base}/swap/v1/quote`, at),
      cite("Jupiter swap transaction", `${jupiterBase(deps).base}/swap/v1/swap`, at, "Unsigned. The user's wallet is the fee payer and only signer."),
      ...(prep.safety.report?.citations ?? []),
    ],
    source: "jupiter",
    note: "The transaction expires after lastValidBlockHeight, about a minute. Rebuild if the user waits.",
    data: {
      unsignedTransaction: swap.json.swapTransaction,
      encoding: "base64",
      transactionFormat: "versioned",
      signer: user,
      lastValidBlockHeight: swap.json.lastValidBlockHeight ?? null,
      deepLink,
      quote: view,
      safety: safetyView(prep.safety),
      policy: { decision: decision.decision, reasons: decision.reasons },
      log: decision.log,
      custody: "none",
      sources,
    },
  });
}
