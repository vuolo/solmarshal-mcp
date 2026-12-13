import type { Deps } from "./deps.js";
import { InvalidInputError, InvalidMintError, UrlRejectedError } from "./errors.js";
import { resolvePublic } from "./net.js";
import { checkTokenRiskInput, finish, type ToolResponse, type Verdict } from "./schema.js";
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

  let report: Record<string, unknown> | null = null;
  let rugcheckNote = "Live read of the public RugCheck report at check time.";
  try {
    const resolved = await resolvePublic(reportUrl, deps.resolveHost);
    const result = await deps.probe(resolved.url, resolved.addresses, deps.timeoutMs, {
      method: "GET",
      maxBytes: 4_000_000,
    });
    if (result.status >= 200 && result.status < 300 && result.body && !result.truncated) {
      const json = JSON.parse(result.body) as unknown;
      if (json && typeof json === "object") {
        report = json as Record<string, unknown>;
        sources.rugcheck = "ok";
      } else {
        sources.rugcheck = "degraded";
        rugcheckNote = "RugCheck returned a body that was not a JSON object.";
      }
    } else {
      sources.rugcheck = "degraded";
      rugcheckNote = result.truncated ? "RugCheck response exceeded the size cap." : `RugCheck HTTP ${result.status}.`;
    }
  } catch (error) {
    if (error instanceof UrlRejectedError) throw error;
    sources.rugcheck = "degraded";
    rugcheckNote = "RugCheck request failed. No key is required for this public endpoint.";
  }

  const helius = await readHelius(mint, deps, sources);
  const goplus = await readGoPlus(mint, deps, sources);

  if (!report) {
    return finish({
      verdict: "unknown",
      summary: "The public RugCheck read did not return a usable report, and no optional source filled the gap. Nothing here is a safety endorsement.",
      confidence: "low",
      citations: [
        {
          title: "RugCheck token report",
          url: publicRugcheckUrl(mint),
          retrievedAt: checkedAt,
          note: rugcheckNote,
        },
      ],
      freshness: {
        checkedAt,
        source: "rugcheck",
        note: rugcheckNote,
      },
      readOnly: true,
      data: {
        mint,
        sources,
        degraded: true,
        helius,
        goplus,
      },
      suggestedNextTools: [
        {
          name: "check_launchpad_site",
          reason: "If you have the project URL, check the site while the token report is unavailable.",
        },
      ],
    });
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
      lpLockedPct: view.lpLockedPct,
      risks: view.risks,
      helius,
      goplus,
      degraded: sources.rugcheck !== "ok",
    },
    suggestedNextTools: [
      {
        name: "verify_fee_claims",
        reason: "If a post quoted a fee or a payout, check that sentence against the published schedule.",
      },
    ],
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
  for (const holder of holders) {
    const row = asRecord(holder);
    const pct = row && typeof row.pct === "number" ? row.pct : null;
    if (pct !== null && (topHolderPct === null || pct > topHolderPct)) topHolderPct = pct;
  }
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
    signals.push({ level: "high_risk", detail: `The largest holder has about ${topHolderPct.toFixed(2)}% of supply.` });
  } else if (topHolderPct !== null && topHolderPct >= 20) {
    signals.push({ level: "caution", detail: `The largest holder has about ${topHolderPct.toFixed(2)}% of supply.` });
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
  view: { lpKnown: boolean; mintAuthorityActive: boolean | null; freezeAuthorityActive: boolean | null },
  signals: Signal[],
): string {
  if (verdict === "safe") {
    return "No mint authority, no freeze authority, no danger flags, holder concentration is under 20%, and the deepest pool's LP is mostly locked. This is a cited snapshot, not a promise.";
  }
  if (!view.lpKnown && signals.length === 0) {
    return "Authorities and danger flags look quiet, but the report has no LP lock figure. Missing LP data is not a clean bill of health.";
  }
  const lead = signals[0]?.detail ?? "The report needs a closer read.";
  return `${lead} Verdict: ${verdict.replace("_", " ")}. This is a cited snapshot, not a promise.`;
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
