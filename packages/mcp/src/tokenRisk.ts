import type { Deps } from "./deps.js";
import { InvalidInputError, InvalidMintError, UrlRejectedError } from "./errors.js";
import { resolvePublic } from "./net.js";
import { readChain, readJupiter } from "./onchain.js";
import { backoffMs, retryableStatus, sleepFor } from "./retry.js";
import { checkTokenRiskInput, finish, type Citation, type ToolResponse, type Verdict } from "./schema.js";
import { isValidSolanaAddress } from "./solanaAddress.js";

type Signal = { level: "caution" | "high_risk"; detail: string };

export async function checkTokenRisk(input: unknown, deps: Deps): Promise<ToolResponse> {
  const parsed = checkTokenRiskInput.safeParse(input);
  if (!parsed.success) {
    throw new InvalidInputError("Token check input is invalid. Send a mint address.");
  }
  const mint = parsed.data.mint.trim();
  if (!isValidSolanaAddress(mint)) {
    throw new InvalidMintError("Invalid Solana mint address. Expected a base58 public key (32 bytes).");
  }

  const checkedAt = deps.now().toISOString();
  const sources: Record<string, string> = {
    rugcheck: "skipped",
    helius: "skipped",
    goplus: "skipped",
  };
  const base = (deps.env.RUGCHECK_API_BASE ?? "https://api.rugcheck.xyz").replace(/\/$/, "");
  const reportUrl = `${base}/v1/tokens/${encodeURIComponent(mint)}/report`;

  const rugcheck = await readRugcheck(reportUrl, deps);
  const report = rugcheck.report;
  const rugcheckNote = rugcheck.note;
  sources.rugcheck = rugcheck.report ? "ok" : "degraded";

  const helius = await readHelius(mint, deps, sources);
  const goplus = await readGoPlus(mint, deps, sources);

  if (!report) {
    return partialFromChain({ mint, deps, checkedAt, sources, rugcheckNote, helius, goplus });
  }

  const view = interpretReport(report);
  const signals: Signal[] = [...view.signals];
  if (helius && helius.present === true && view.mintAuthorityActive !== null) {
    const heliusMint = helius.mintAuthority != null && helius.mintAuthority !== "";
    if (heliusMint !== view.mintAuthorityActive) {
      helius.disagrees = true;
      signals.push({
        level: "caution",
        detail: "Helius and RugCheck disagree on mint authority. Both reads are included.",
      });
    }
  }

  const verdict = verdictFrom(signals, view.lpKnown);
  const summary = summaryFor(verdict, view, signals);
  const citations = [
    {
      title: "RugCheck token report",
      url: publicRugcheckUrl(mint),
      retrievedAt: checkedAt,
      note: rugcheckNote,
    },
  ];
  if (sources.helius === "ok") {
    citations.push({
      title: "Helius getAsset",
      url: "https://mainnet.helius-rpc.com",
      retrievedAt: checkedAt,
      note: "Optional read. The API key is not included in this citation.",
    });
  }
  if (sources.goplus === "ok") {
    citations.push({
      title: "GoPlus Solana token security",
      url: `https://api.gopluslabs.io/api/v1/solana/token_security?contract_addresses=${encodeURIComponent(mint)}`,
      retrievedAt: checkedAt,
      note: "Optional read. The API key is not included in this citation.",
    });
  }

  return finish({
    verdict,
    summary,
    confidence: verdict === "unknown" ? "low" : view.lpKnown ? "high" : "medium",
    citations,
    freshness: {
      checkedAt,
      source: "rugcheck",
      note: "Programmatic read of public data. No model call and no wallet.",
    },
    readOnly: true,
    data: {
      mint,
      sources,
      name: view.name,
      symbol: view.symbol,
      mintAuthorityActive: view.mintAuthorityActive,
      freezeAuthorityActive: view.freezeAuthorityActive,
      rugged: view.rugged,
      topHolderPct: view.topHolderPct,
      topHolderLabel: view.topHolderLabel,
      topHolderType: view.topHolderType,
      lpLockedPct: view.lpLockedPct,
      risks: view.risks,
      helius,
      goplus,
      degraded: sources.rugcheck !== "ok",
    },
    suggestedNextTools: tokenFollowUps(siteUrlFromReport(report)),
  });
}

function publicRugcheckUrl(mint: string): string {
  return `https://api.rugcheck.xyz/v1/tokens/${encodeURIComponent(mint)}/report`;
}

function authorityActive(value: unknown): boolean | null {
  if (value == null) return false;
  if (typeof value === "string") return value.trim().length > 0;
  if (typeof value === "object") return true;
  return null;
}

function interpretReport(report: Record<string, unknown>): {
  name: string | null;
  symbol: string | null;
  mintAuthorityActive: boolean | null;
  freezeAuthorityActive: boolean | null;
  rugged: boolean;
  topHolderPct: number | null;
  topHolderLabel: string | null;
  topHolderType: string | null;
  lpLockedPct: number | null;
  lpKnown: boolean;
  risks: { name: string; level: string; description: string }[];
  signals: Signal[];
} {
  const meta = asRecord(report.tokenMeta);
  const risksRaw = Array.isArray(report.risks) ? report.risks : [];
  const risks = risksRaw.map((item) => {
    const risk = asRecord(item) ?? {};
    return {
      name: stringOr(risk.name, "risk"),
      level: stringOr(risk.level, "info"),
      description: stringOr(risk.description, ""),
    };
  });
  const holders = Array.isArray(report.topHolders) ? report.topHolders : [];
  let topHolderPct: number | null = null;
  let topHolderRow: { address?: string; owner?: string } | null = null;
  for (const holder of holders) {
    const row = asRecord(holder);
    const pct = row && typeof row.pct === "number" ? row.pct : null;
    if (pct === null || (topHolderPct !== null && pct <= topHolderPct)) continue;
    topHolderPct = pct;
    topHolderRow = {
      address: typeof row?.address === "string" ? row.address : undefined,
      owner: typeof row?.owner === "string" ? row.owner : undefined,
    };
  }
  const pool = topHolderRow ? poolLabel(report.knownAccounts, topHolderRow) : null;
  const markets = Array.isArray(report.markets) ? report.markets : [];
  let lpLockedPct: number | null = null;
  let bestUsd = -1;
  for (const market of markets) {
    const row = asRecord(market);
    const lp = row ? asRecord(row.lp) : null;
    if (!lp || typeof lp.lpLockedPct !== "number") continue;
    const usd = typeof lp.quoteUSD === "number" ? lp.quoteUSD : 0;
    if (usd >= bestUsd) {
      bestUsd = usd;
      lpLockedPct = lp.lpLockedPct;
    }
  }

  const mintAuthorityActive = authorityActive(report.mintAuthority);
  const freezeAuthorityActive = authorityActive(report.freezeAuthority);
  const rugged = report.rugged === true;
  const signals: Signal[] = [];
  if (rugged) signals.push({ level: "high_risk", detail: "RugCheck marks this mint as rugged." });
  if (risks.some((risk) => risk.level.toLowerCase() === "danger")) {
    signals.push({ level: "high_risk", detail: "RugCheck lists at least one danger-level risk." });
  }
  if (mintAuthorityActive) {
    signals.push({ level: "caution", detail: "Mint authority is still set, so more supply can be created." });
  }
  if (freezeAuthorityActive) {
    signals.push({ level: "caution", detail: "Freeze authority is still set, so accounts can be frozen." });
  }
  if (topHolderPct !== null && topHolderPct >= 50) {
    signals.push({ level: "high_risk", detail: holderDetail(topHolderPct, pool) });
  } else if (topHolderPct !== null && topHolderPct >= 20) {
    signals.push({ level: "caution", detail: holderDetail(topHolderPct, pool) });
  }
  if (lpLockedPct !== null && lpLockedPct < 20) {
    signals.push({ level: "high_risk", detail: `The deepest pool shows about ${lpLockedPct}% of LP locked.` });
  } else if (lpLockedPct !== null && lpLockedPct < 80) {
    signals.push({ level: "caution", detail: `The deepest pool shows about ${lpLockedPct}% of LP locked.` });
  }
  if (risks.some((risk) => risk.level.toLowerCase() === "warn")) {
    signals.push({ level: "caution", detail: "RugCheck lists a warning. Read the risk names in data.risks." });
  }

  return {
    name: meta ? stringOr(meta.name, "") || null : null,
    symbol: meta ? stringOr(meta.symbol, "") || null : null,
    mintAuthorityActive,
    freezeAuthorityActive,
    rugged,
    topHolderPct,
    topHolderLabel: pool?.name ?? null,
    topHolderType: pool?.type ?? null,
    lpLockedPct,
    lpKnown: lpLockedPct !== null,
    risks,
    signals,
  };
}

function verdictFrom(signals: Signal[], lpKnown: boolean): Verdict {
  if (signals.some((signal) => signal.level === "high_risk")) return "high_risk";
  if (signals.some((signal) => signal.level === "caution")) return "caution";
  if (!lpKnown) return "caution";
  return "safe";
}

function summaryFor(
  verdict: Verdict,
  view: {
    lpKnown: boolean;
    mintAuthorityActive: boolean | null;
    freezeAuthorityActive: boolean | null;
    topHolderLabel: string | null;
    topHolderType: string | null;
  },
  signals: Signal[],
): string {
  if (verdict === "safe") {
    return "No mint authority, no freeze authority, no danger flags, holder concentration is under 20%, and the deepest pool's LP is mostly locked. This is a cited snapshot, not a promise.";
  }
  if (!view.lpKnown && signals.length === 0) {
    return "Authorities and danger flags look quiet, but the report has no LP lock figure. Missing LP data is not a clean bill of health.";
  }
  const lead = signals[0]?.detail ?? "The report needs a closer read.";
  let summary = `${lead} Verdict: ${verdict.replace("_", " ")}. This is a cited snapshot, not a promise.`;
  if (view.topHolderLabel && !summary.includes(view.topHolderLabel)) {
    const type = view.topHolderType ? ` (${view.topHolderType})` : "";
    summary = `${summary} The largest holder is ${view.topHolderLabel}${type}: a bonding curve, AMM, or locker.`;
  }
  return summary;
}

const SOCIAL_HOSTS = new Set([
  "x.com",
  "twitter.com",
  "t.me",
  "telegram.me",
  "discord.gg",
  "discord.com",
  "instagram.com",
  "tiktok.com",
  "youtube.com",
]);

const POOL_TYPES = new Set(["AMM", "LOCKER", "BONDING_CURVE", "BONDING", "LP", "LIQUIDITY", "POOL"]);

function tokenFollowUps(siteUrl: string | null): { name: string; reason: string }[] {
  const guide = {
    name: "get_safe_onboarding_guide",
    reason: "The onboarding guide lists the read-only sequence for a mint. It never connects a wallet.",
  };
  if (!siteUrl) return [guide];
  return [
    {
      name: "check_launchpad_site",
      reason: `The report includes a site URL (${siteUrl}). Check that page before treating it as the project.`,
    },
    guide,
  ];
}

function siteUrlFromReport(report: Record<string, unknown>): string | null {
  const file = asRecord(report.fileMeta);
  const launchpad = asRecord(report.launchpad);
  const candidates = [file?.website, file?.external_url, file?.externalUrl, file?.homepage, launchpad?.website, launchpad?.url];
  for (const candidate of candidates) {
    const site = httpSite(candidate);
    if (site) return site;
  }
  return null;
}

function httpSite(value: unknown): string | null {
  if (typeof value !== "string") return null;
  let url: URL;
  try {
    url = new URL(value.trim());
  } catch {
    return null;
  }
  if (url.protocol !== "http:" && url.protocol !== "https:") return null;
  const host = url.hostname.toLowerCase().replace(/^www\./, "");
  if (SOCIAL_HOSTS.has(host)) return null;
  return url.toString();
}

function poolLabel(
  knownAccounts: unknown,
  holder: { address?: string; owner?: string },
): { name: string; type: string } | null {
  const accounts = asRecord(knownAccounts);
  if (!accounts) return null;
  for (const key of [holder.owner, holder.address]) {
    if (!key) continue;
    const info = asRecord(accounts[key]);
    if (!info) continue;
    const name = typeof info.name === "string" ? info.name.trim() : "";
    const type = typeof info.type === "string" ? info.type.trim() : "";
    if (!isPoolAccount(name, type)) continue;
    return { name: name || type || "labeled account", type };
  }
  return null;
}

function isPoolAccount(name: string, type: string): boolean {
  const normalized = type.toUpperCase().replace(/[\s-]+/g, "_");
  if (POOL_TYPES.has(normalized)) return true;
  return /\b(amm|bonding[\s-]?curve|locker|pump[\s.]?fun)\b/i.test(name);
}

function holderDetail(pct: number, pool: { name: string; type: string } | null): string {
  const base = `The largest holder has about ${pct.toFixed(2)}% of supply.`;
  if (!pool) return base;
  const type = pool.type ? ` (${pool.type})` : "";
  return `${base} RugCheck marks that account as ${pool.name}${type}: a bonding curve, AMM, or locker.`;
}

async function readHelius(
  mint: string,
  deps: Deps,
  sources: Record<string, string>,
): Promise<Record<string, unknown> | null> {
  const key = deps.env.HELIUS_API_KEY?.trim();
  if (!key) return null;
  sources.helius = "degraded";
  try {
    const resolved = await resolvePublic("https://mainnet.helius-rpc.com/", deps.resolveHost);
    const target = new URL(`https://mainnet.helius-rpc.com/?api-key=${encodeURIComponent(key)}`);
    const result = await deps.probe(target, resolved.addresses, deps.timeoutMs, {
      method: "POST",
      maxBytes: 1_000_000,
      body: JSON.stringify({
        jsonrpc: "2.0",
        id: "solmarshal",
        method: "getAsset",
        params: { id: mint },
      }),
    });
    if (result.status < 200 || result.status >= 300 || result.truncated) return null;
    const json = JSON.parse(result.body) as { result?: Record<string, unknown> };
    const asset = json.result ?? null;
    sources.helius = asset ? "ok" : "degraded";
    if (!asset) return null;
    const tokenInfo = asRecord(asset.token_info);
    return {
      present: Boolean(tokenInfo),
      mintAuthority: tokenInfo?.mint_authority ?? null,
      freezeAuthority: tokenInfo?.freeze_authority ?? null,
      disagrees: false,
    };
  } catch (error) {
    if (error instanceof UrlRejectedError) throw redact(error, key);
    sources.helius = "degraded";
    return null;
  }
}

async function readGoPlus(
  mint: string,
  deps: Deps,
  sources: Record<string, string>,
): Promise<Record<string, unknown> | null> {
  const key = deps.env.GOPLUS_API_KEY?.trim();
  if (!key) return null;
  sources.goplus = "degraded";
  try {
    const url = `https://api.gopluslabs.io/api/v1/solana/token_security?contract_addresses=${encodeURIComponent(mint)}`;
    const resolved = await resolvePublic(url, deps.resolveHost);
    const result = await deps.probe(resolved.url, resolved.addresses, deps.timeoutMs, {
      method: "GET",
      maxBytes: 1_000_000,
      headers: { authorization: key },
    });
    if (result.status < 200 || result.status >= 300 || result.truncated) return null;
    const json = JSON.parse(result.body) as { result?: Record<string, unknown> };
    const row = json.result ? asRecord(json.result[mint] ?? json.result[mint.toLowerCase()]) : null;
    sources.goplus = row ? "ok" : "degraded";
    if (!row) return null;
    return {
      mintable: flagStatus(row.mintable),
      freezable: flagStatus(row.freezable),
    };
  } catch (error) {
    if (error instanceof UrlRejectedError) throw redact(error, key);
    sources.goplus = "degraded";
    return null;
  }
}

function flagStatus(value: unknown): string | null {
  const row = asRecord(value);
  const status = row && typeof row.status === "string" ? row.status : null;
  return status;
}

function asRecord(value: unknown): Record<string, unknown> | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  return value as Record<string, unknown>;
}

function stringOr(value: unknown, fallback: string): string {
  return typeof value === "string" ? value : fallback;
}

function redact(error: UrlRejectedError, secret: string): UrlRejectedError {
  return new UrlRejectedError(error.message.split(secret).join("[redacted]"));
}

const RUGCHECK_ATTEMPT_MS = 15_000;
const RUGCHECK_BUDGET_MS = 25_000;
const RUGCHECK_TRIES = 3;

type RugcheckRead = { report: Record<string, unknown> | null; note: string };

/**
 * Reads the public RugCheck report. RugCheck is slow for popular mints (often 10 to 15 seconds) and
 * answers HTTP 400 "unable to generate report" for very large ones, so this waits longer than the
 * default upstream timeout, retries only transient failures with a short backoff, and stops at a total budget.
 */
async function readRugcheck(reportUrl: string, deps: Deps): Promise<RugcheckRead> {
  const attemptEnv = Number(deps.env.RUGCHECK_TIMEOUT_MS);
  const attemptMs = Number.isFinite(attemptEnv) && attemptEnv >= 500 ? attemptEnv : RUGCHECK_ATTEMPT_MS;
  const budgetEnd = Date.now() + Math.max(RUGCHECK_BUDGET_MS, attemptMs);
  let note = "RugCheck request failed. No key is required for this public endpoint.";
  for (let attempt = 1; attempt <= RUGCHECK_TRIES; attempt++) {
    const remaining = budgetEnd - Date.now();
    if (attempt > 1 && remaining < 3000) break;
    try {
      const resolved = await resolvePublic(reportUrl, deps.resolveHost);
      const result = await deps.probe(resolved.url, resolved.addresses, Math.min(attemptMs, Math.max(remaining, 1000)), {
        method: "GET",
        maxBytes: 4_000_000,
      });
      if (result.status >= 200 && result.status < 300 && result.body && !result.truncated) {
        let json: unknown = null;
        try {
          json = JSON.parse(result.body) as unknown;
        } catch {
          json = null;
        }
        if (json && typeof json === "object" && !Array.isArray(json)) {
          return { report: json as Record<string, unknown>, note: "Live read of the public RugCheck report at check time." };
        }
        return { report: null, note: "RugCheck returned a body that was not a JSON object." };
      }
      if (result.truncated) return { report: null, note: "RugCheck response exceeded the size cap." };
      if (!retryableStatus(result.status)) {
        const why = result.status === 400 ? " RugCheck does not build reports for some very large mints." : "";
        return { report: null, note: `RugCheck HTTP ${result.status}.${why}` };
      }
      note = `RugCheck HTTP ${result.status} after ${attempt} ${attempt === 1 ? "try" : "tries"}.`;
    } catch (error) {
      if (error instanceof UrlRejectedError) throw error;
      const timedOut = error instanceof Error && error.message === "timeout";
      note = timedOut
        ? `RugCheck did not answer within ${Math.round(attemptMs / 1000)} seconds (${attempt} ${attempt === 1 ? "try" : "tries"}).`
        : "RugCheck request failed. No key is required for this public endpoint.";
    }
    if (attempt < RUGCHECK_TRIES) await sleepFor(deps, backoffMs(attempt));
  }
  return { report: null, note };
}

type PartialInput = {
  mint: string;
  deps: Deps;
  checkedAt: string;
  sources: Record<string, string>;
  rugcheckNote: string;
  helius: Record<string, unknown> | null;
  goplus: Record<string, unknown> | null;
};

const NOT_CHECKED = ["lp lock", "rugcheck danger flags", "liquidity pool labels"];

/**
 * RugCheck has no report, so compute the core facts directly: mint authority, freeze authority, supply,
 * and holder concentration from Solana RPC, cross-checked against Jupiter's keyless token index.
 * Returns a partial but cited verdict. It is never "safe", because LP locks and scam flags were not checked.
 */
async function partialFromChain(input: PartialInput): Promise<ToolResponse> {
  const { mint, deps, checkedAt, sources, rugcheckNote, helius, goplus } = input;
  const [chain, jup] = await Promise.all([readChain(mint, deps), readJupiter(mint, deps)]);
  sources.solanaRpc = chain.status === "failed" ? "degraded" : "ok";
  sources.jupiter = jup.status === "ok" ? "ok" : jup.status === "not_listed" ? "not_listed" : "degraded";

  const rugcheckCitation: Citation = {
    title: "RugCheck token report",
    url: publicRugcheckUrl(mint),
    retrievedAt: checkedAt,
    note: rugcheckNote,
  };
  const citations: Citation[] = [rugcheckCitation];
  const chainCitation = (title: string, endpoint: string, note: string): Citation => ({
    title,
    url: endpoint,
    retrievedAt: checkedAt,
    note,
  });
  if (chain.status !== "failed") {
    citations.push(
      chainCitation("Solana RPC getAccountInfo", chain.endpoint, `Mint account read straight from the chain for ${mint}. Any API key is not included in this citation.`),
    );
  }
  if (chain.status === "ok" && chain.largest) {
    citations.push(
      chainCitation("Solana RPC getTokenLargestAccounts", chain.endpoint, "Largest token accounts divided by total supply. Pools and exchange wallets are not labeled."),
    );
  }
  if (jup.status === "ok") {
    citations.push({
      title: "Jupiter token index",
      url: jup.url,
      retrievedAt: checkedAt,
      note: "Keyless public read. Authority flags and holder share come from Jupiter's own audit data.",
    });
  }

  const base = {
    mint,
    sources,
    helius,
    goplus,
    degraded: true,
    partial: true,
    notChecked: NOT_CHECKED,
  };
  const nextTools = [
    {
      name: "check_launchpad_site",
      reason: "If you have the project URL, check the site while the full token report is unavailable.",
    },
  ];

  if (chain.status === "not_found" || chain.status === "not_a_mint") {
    const missing = chain.status === "not_found";
    const summary = missing
      ? "No account exists at this address on Solana mainnet, so there is no token to check. Re-copy the mint address from the project's own page or a block explorer."
      : "This address exists on Solana mainnet but it is not a token mint, so a token check does not apply. Re-copy the mint address from the project's own page.";
    return finish({
      verdict: "unknown",
      summary,
      confidence: "medium",
      citations,
      freshness: { checkedAt, source: "solana-rpc", note: "Direct read of the Solana mainnet account." },
      readOnly: true,
      data: { ...base, mintFound: false, onChain: missing ? "account_not_found" : "not_a_mint" },
      suggestedNextTools: [
        { name: "get_safe_onboarding_guide", reason: "The guide shows how to find the real mint address before you check it." },
      ],
    });
  }

  const facts = jup.status === "ok" ? jup.facts : null;
  const mintFacts = chain.status === "ok" ? chain.mint : null;
  if (!mintFacts && !facts) {
    const tried = [
      chain.status === "failed" ? `Solana RPC (${chain.note})` : null,
      jup.status === "failed" ? `Jupiter (${jup.note})` : jup.status === "not_listed" ? "Jupiter (mint not listed)" : null,
    ].filter(Boolean);
    return finish({
      verdict: "unknown",
      summary: `RugCheck had no report and the on-chain fallback could not read this mint either (${tried.join(", ")}). Nothing here is a safety endorsement. Try again in a minute.`,
      confidence: "low",
      citations,
      freshness: { checkedAt, source: "rugcheck", note: rugcheckNote },
      readOnly: true,
      data: base,
      suggestedNextTools: nextTools,
    });
  }

  // Authorities: the chain is the source of truth, Jupiter is the cross-check.
  let mintActive: boolean | null = mintFacts ? mintFacts.mintAuthority !== null : null;
  let freezeActive: boolean | null = mintFacts ? mintFacts.freezeAuthority !== null : null;
  if (mintActive === null && facts?.mintAuthorityDisabled != null) mintActive = !facts.mintAuthorityDisabled;
  if (freezeActive === null && facts?.freezeAuthorityDisabled != null) freezeActive = !facts.freezeAuthorityDisabled;

  const signals: Signal[] = [];
  if (mintActive) signals.push({ level: "caution", detail: "Mint authority is still set, so more supply can be created." });
  if (freezeActive) signals.push({ level: "caution", detail: "Freeze authority is still set, so accounts can be frozen." });
  if (mintFacts && facts && facts.mintAuthorityDisabled != null && facts.mintAuthorityDisabled === (mintFacts.mintAuthority !== null)) {
    signals.push({ level: "caution", detail: "Solana RPC and Jupiter disagree on mint authority. Both reads are included." });
  }
  const top1 = chain.status === "ok" && chain.largest ? chain.largest.top1Pct : null;
  const top10 = chain.status === "ok" && chain.largest ? chain.largest.top10Pct : null;
  const jupTop = facts?.topHoldersPct ?? null;
  if (top1 !== null && top1 >= 50) {
    signals.push({
      level: "caution",
      detail: `The largest token account holds about ${top1.toFixed(2)}% of supply. It may be a pool, vault, or locker, but no labels were available to confirm.`,
    });
  } else if (top1 !== null && top1 >= 20) {
    signals.push({
      level: "caution",
      detail: `The largest token account holds about ${top1.toFixed(2)}% of supply. It may be a pool or vault, but no labels were available to confirm.`,
    });
  }
  if (jupTop !== null && jupTop >= 80) {
    signals.push({ level: "caution", detail: `Jupiter reports the top holders together at about ${jupTop.toFixed(1)}% of supply.` });
  }
  if (mintFacts && mintFacts.program !== "spl-token") {
    signals.push({
      level: "caution",
      detail: "This is a Token-2022 mint. Its extensions (fees, hooks, delegates) were not analyzed in this partial check.",
    });
  }

  const name = facts?.name ?? null;
  const symbol = facts?.symbol ?? null;
  const haveHolders = top1 !== null || jupTop !== null;
  const confidence: "low" | "medium" = mintFacts && haveHolders ? "medium" : "low";
  const lead = partialLead({ mintActive, freezeActive, top1, top10, jupTop });
  const verdict: Verdict = "caution";
  const summary =
    `RugCheck had no report for this mint, so this is a partial check from on-chain data. ${lead} ` +
    (signals.length ? `${signals[0]!.detail} ` : "") +
    "LP locks and RugCheck scam flags were not checked, so this is not an all-clear. This is a cited snapshot, not a promise.";

  return finish({
    verdict,
    summary,
    confidence,
    citations,
    freshness: {
      checkedAt,
      source: mintFacts ? "solana-rpc" : "jupiter",
      note: `Partial check. ${rugcheckNote} Core facts were read directly instead.`,
    },
    readOnly: true,
    data: {
      ...base,
      name,
      symbol,
      mintFound: true,
      mintAuthorityActive: mintActive,
      freezeAuthorityActive: freezeActive,
      rugged: null,
      tokenProgram: mintFacts?.program ?? null,
      supplyRaw: mintFacts?.supply ?? null,
      decimals: mintFacts?.decimals ?? null,
      topHolderPct: top1,
      top10HolderPct: top10,
      topHoldersCombinedPctJupiter: jupTop,
      holderCount: facts?.holderCount ?? null,
      liquidityUsd: facts?.liquidityUsd ?? null,
      lpLockedPct: null,
      risks: [],
      holderDataNote: chain.status === "ok" && !chain.largest ? chain.largestNote : null,
    },
    suggestedNextTools: nextTools,
  });
}

function partialLead(view: {
  mintActive: boolean | null;
  freezeActive: boolean | null;
  top1: number | null;
  top10: number | null;
  jupTop: number | null;
}): string {
  const mintText =
    view.mintActive === false
      ? "Mint authority is off, so no one can create more supply"
      : view.mintActive === true
        ? "Mint authority is still set"
        : null;
  const freezeText =
    view.freezeActive === false ? "freeze authority is off" : view.freezeActive === true ? "freeze authority is still set" : null;
  const first =
    mintText && freezeText
      ? `${mintText}, and ${freezeText}.`
      : mintText || freezeText
        ? `${mintText ?? freezeText}.`
        : "Authority status could not be read.";
  const holders: string[] = [];
  if (view.top1 !== null) holders.push(`the largest token account holds about ${view.top1.toFixed(2)}% of supply`);
  if (view.top10 !== null) holders.push(`the top 10 accounts together hold about ${view.top10.toFixed(2)}%`);
  if (view.jupTop !== null) holders.push(`Jupiter reports top holders at about ${view.jupTop.toFixed(1)}% combined`);
  const second = holders.length ? ` Holder spread: ${holders.join("; ")}.` : " Holder concentration could not be read.";
  return `${first}${second}`;
}
