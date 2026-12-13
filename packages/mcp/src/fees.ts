import { finish, type ToolResponse, type Verdict } from "./schema.js";
import type { Deps } from "./deps.js";
import { InvalidInputError } from "./errors.js";
import { verifyFeeClaimsInput } from "./schema.js";

export const DATASET_RETRIEVED_AT = "2026-12-13T00:00:00.000Z";

export type VenueId = "pump.fun" | "raydium" | "jupiter" | "meteora" | "moonshot";

type FindingStatus = "match" | "discrepancy" | "partial" | "unverifiable";

type Finding = {
  venue: VenueId;
  kind: string;
  status: FindingStatus;
  severity: "none" | "low" | "high";
  message: string;
  claimedPpm?: number;
  expectedLabel?: string;
};

type PercentHit = {
  ppm: number;
  index: number;
  end: number;
  window: string;
  raw: string;
};

export const VENUES: Record<
  VenueId,
  { name: string; title: string; url: string; asOf: string; pattern: RegExp }
> = {
  "pump.fun": {
    name: "pump.fun",
    title: "Pump.fun fees",
    url: "https://pump.fun/docs/fees",
    asOf: "Fees page last updated 7 December 2026.",
    pattern: /pump\.?\s*fun/i,
  },
  raydium: {
    name: "Raydium",
    title: "Raydium CPMM fees",
    url: "https://docs.raydium.io/products/cpmm/fees",
    asOf: "Quoted from the live Raydium docs on 13 December 2026.",
    pattern: /raydium/i,
  },
  jupiter: {
    name: "Jupiter",
    title: "Jupiter swap fees",
    url: "https://docs.jup.ag/user-docs/trade/spot/fees",
    asOf: "Quoted from the live Jupiter docs on 13 December 2026.",
    pattern: /jupiter|jup\.ag/i,
  },
  meteora: {
    name: "Meteora",
    title: "Meteora DLMM fees",
    url: "https://docs.meteora.ag/core-products/dlmm-pro/fees",
    asOf: "Quoted from the live Meteora docs on 13 December 2026.",
    pattern: /meteora/i,
  },
  moonshot: {
    name: "Moonshot",
    title: "Moonshot fees",
    url: "https://support.moonshot.com/trade/fees",
    asOf: "Moonshot help center and Moonit docs, re-read 13 December 2026. The help center date is softer than the pump.fun page.",
    pattern: /moonshot|moonit|moon\.it/i,
  },
};

const RAYDIUM_TIERS = [50, 300, 2500, 3000, 3500, 4000, 5000, 7000, 7500, 10000, 15000, 20000, 25000, 40000];

const VENUE_ARG: Record<string, VenueId> = {
  "pump.fun": "pump.fun",
  pumpfun: "pump.fun",
  "pump fun": "pump.fun",
  pump: "pump.fun",
  raydium: "raydium",
  jupiter: "jupiter",
  "jup.ag": "jupiter",
  jup: "jupiter",
  meteora: "meteora",
  moonshot: "moonshot",
  moonit: "moonshot",
  "moon.it": "moonshot",
};

export async function verifyFeeClaims(
  input: unknown,
  deps: Deps,
): Promise<ToolResponse> {
  const parsed = verifyFeeClaimsInput.safeParse(input);
  if (!parsed.success) {
    throw new InvalidInputError("Fee claim input is invalid. Send a claim string, and an optional venue.");
  }
  const claim = parsed.data.claim;
  const forced = parsed.data.venue ? VENUE_ARG[parsed.data.venue.toLowerCase()] : undefined;
  if (parsed.data.venue && !forced) {
    return unknownClaim(deps, claim, `Venue "${parsed.data.venue}" is not in the curated fee dataset.`);
  }

  const hits = extractPercents(claim);
  const venues = forced ? [forced] : detectVenues(claim);
  if (venues.length === 0) {
    return unknownClaim(
      deps,
      claim,
      "No curated venue was named, so the percent cannot be checked. Name pump.fun, Raydium, Jupiter, Meteora, or Moonshot.",
    );
  }

  const findings: Finding[] = [];
  for (const venue of venues) {
    const relevant = hits.filter((hit) => forced || venueInWindow(hit.window, venue) || venues.length === 1);
    findings.push(...evaluateVenue(venue, claim, relevant));
  }

  if (findings.length === 0) {
    return unknownClaim(deps, claim, "The claim names a known venue but not a fee figure this dataset can check.");
  }

  const verdict = verdictFor(findings);
  const checkedAt = deps.now().toISOString();
  const used = [...new Set(findings.map((finding) => finding.venue))];
  return finish({
    verdict,
    summary: summarize(findings),
    confidence: confidenceFor(findings, verdict),
    citations: used.map((venue) => ({
      title: VENUES[venue].title,
      url: VENUES[venue].url,
      retrievedAt: checkedAt,
      note: VENUES[venue].asOf,
    })),
    freshness: {
      checkedAt,
      source: "solmarshal-fee-dataset",
      note: "Curated from published fee pages. This call compares text to that dataset. It does not scrape the fee page live.",
    },
    readOnly: true,
    data: {
      claim,
      venues: used,
      datasetRetrievedAt: DATASET_RETRIEVED_AT,
      findings: findings.map((finding) => ({
        venue: finding.venue,
        kind: finding.kind,
        status: finding.status,
        severity: finding.severity,
        message: finding.message,
        claimedPpm: finding.claimedPpm ?? null,
        expectedLabel: finding.expectedLabel ?? null,
      })),
    },
    suggestedNextTools: [
      {
        name: "check_launchpad_site",
        reason: "If this sentence came from a website, check that URL next.",
      },
    ],
  });
}

function unknownClaim(deps: Deps, claim: string, summary: string): ToolResponse {
  const checkedAt = deps.now().toISOString();
  return finish({
    verdict: "unknown",
    summary,
    confidence: "low",
    citations: [
      {
        title: "solmarshal fee dataset notes",
        url: "https://solmarshal.com/docs/tools.md",
        retrievedAt: checkedAt,
        note: "The curated venues are pump.fun, Raydium, Jupiter, Meteora, and Moonshot.",
      },
    ],
    freshness: {
      checkedAt,
      source: "solmarshal-fee-dataset",
      note: "No matching published figure was found for this wording.",
    },
    readOnly: true,
    data: { claim, venues: [], findings: [], datasetRetrievedAt: DATASET_RETRIEVED_AT },
  });
}

function extractPercents(claim: string): PercentHit[] {
  const hits: PercentHit[] = [];
  const re = /(\d+(?:\.\d+)?)\s*(?:%|percent\b)/gi;
  for (const match of claim.matchAll(re)) {
    const raw = match[1];
    if (!raw || match.index === undefined) continue;
    const ppm = Math.round(Number(raw) * 10_000);
    const start = Math.max(0, match.index - 140);
    const end = Math.min(claim.length, match.index + match[0].length + 80);
    hits.push({
      ppm,
      index: match.index,
      end: match.index + match[0].length,
      window: claim.slice(start, end),
      raw,
    });
  }
  return collapseRanges(claim, hits);
}

function collapseRanges(claim: string, hits: PercentHit[]): PercentHit[] {
  if (hits.length < 2) return hits;
  const kept: PercentHit[] = [];
  for (let i = 0; i < hits.length; i += 1) {
    const current = hits[i]!;
    const next = hits[i + 1];
    if (next && next.index - current.end < 48) {
      const between = claim.slice(current.index, next.end);
      const before = claim.slice(Math.max(0, current.index - 24), current.index);
      if (/\b(from|between)\b/i.test(before) || /\bto\b/i.test(between)) {
        kept.push({
          ppm: Math.min(current.ppm, next.ppm),
          index: current.index,
          end: next.end,
          window: `${before}${between} range:${Math.min(current.ppm, next.ppm)}-${Math.max(current.ppm, next.ppm)}`,
          raw: `${current.raw}-${next.raw}`,
        });
        i += 1;
        continue;
      }
    }
    kept.push(current);
  }
  return kept;
}

function detectVenues(claim: string): VenueId[] {
  const found: VenueId[] = [];
  for (const id of Object.keys(VENUES) as VenueId[]) {
    if (VENUES[id].pattern.test(claim)) found.push(id);
  }
  return found;
}

function venueInWindow(window: string, venue: VenueId): boolean {
  return VENUES[venue].pattern.test(window);
}

function evaluateVenue(venue: VenueId, claim: string, hits: PercentHit[]): Finding[] {
  if (venue === "pump.fun") return evaluatePump(hits);
  if (venue === "raydium") return evaluateRaydium(hits);
  if (venue === "jupiter") return evaluateJupiter(hits);
  if (venue === "meteora") return evaluateMeteora(claim, hits);
  return evaluateMoonshot(claim, hits);
}

function evaluatePump(hits: PercentHit[]): Finding[] {
  return hits.map((hit) => {
    const mode = claimMode(hit.window);
    const kind = classify(hit.window);
    const bonding = /bonding/i.test(hit.window);
    const swap = /pumpswap|graduated/i.test(hit.window);
    if (kind === "creator_fee") {
      if (bonding && !swap) {
        return near(hit.ppm, 3000)
          ? match("pump.fun", "creator_fee", hit, "0.300% bonding-curve creator fee")
          : differ("pump.fun", "creator_fee", hit, 3000, "0.300% bonding-curve creator fee");
      }
      if (hit.ppm > 9500) {
        return differ(
          "pump.fun",
          "creator_fee",
          hit,
          3000,
          "0.300% bonding-curve creator fee (PumpSwap creator fees top out at 0.950%)",
        );
      }
      if (near(hit.ppm, 3000)) {
        return partial(
          "pump.fun",
          "creator_fee",
          hit,
          "0.300% matches the bonding-curve creator fee. PumpSwap creator fees still move from 0.050% to 0.950% by market cap.",
        );
      }
      if (swap && hit.ppm >= 500 && hit.ppm <= 9500) {
        return mode === "possible"
          ? match("pump.fun", "creator_fee", hit, "PumpSwap creator fee band 0.050% to 0.950%")
          : partial(
              "pump.fun",
              "creator_fee",
              hit,
              "That figure sits inside the PumpSwap creator band (0.050% to 0.950%), which changes with market cap. It is not one flat creator fee.",
            );
      }
      return differ("pump.fun", "creator_fee", hit, 3000, "0.300% bonding-curve creator fee");
    }
    if (kind === "protocol_fee" && bonding && near(hit.ppm, 9500)) {
      return match("pump.fun", "protocol_fee", hit, "0.95% bonding-curve protocol fee");
    }
    if (kind === "total_trade_fee" && bonding && near(hit.ppm, 12500)) {
      return match("pump.fun", "total_trade_fee", hit, "1.25% bonding-curve total fee");
    }
    if (kind === "total_trade_fee" && near(hit.ppm, 3000)) {
      return partial(
        "pump.fun",
        "total_trade_fee",
        hit,
        "0.300% is the bonding-curve creator fee, not the 1.25% total bonding-curve fee.",
      );
    }
    if (kind === "lp_fee" && bonding && near(hit.ppm, 0)) {
      return match("pump.fun", "lp_fee", hit, "0% bonding-curve LP fee");
    }
    return unverifiable(
      "pump.fun",
      kind,
      hit,
      "That pump.fun wording does not map cleanly onto one published line. The fees page splits bonding-curve and PumpSwap schedules.",
    );
  });
}

function evaluateRaydium(hits: PercentHit[]): Finding[] {
  return hits.map((hit) => {
    const mode = claimMode(hit.window);
    const kind = classify(hit.window);
    if (kind === "lp_share") {
      return near(hit.ppm, 840000)
        ? match("raydium", "lp_share", hit, "84% of the CPMM trade fee to LPs")
        : differ("raydium", "lp_share", hit, 840000, "84% of the CPMM trade fee to LPs");
    }
    if (kind === "creator_fee") {
      return near(hit.ppm, 0)
        ? match("raydium", "creator_fee", hit, "default creator fee of 0 (optional, and not a slice of the trade fee)")
        : {
            ...differ("raydium", "creator_fee", hit, 0, "default creator fee of 0"),
            message:
              "Raydium's default creator fee is 0 and it is optional. It is not a cut of the trade fee. A quoted creator percent is not the standard pool.",
          };
    }
    if (kind === "protocol_share" && near(hit.ppm, 120000)) {
      return match("raydium", "protocol_share", hit, "12% of the CPMM trade fee to the protocol");
    }
    const onTier = RAYDIUM_TIERS.some((tier) => near(hit.ppm, tier));
    if (near(hit.ppm, 2500) && mode !== "possible") {
      return match("raydium", "total_trade_fee", hit, "0.25% default CPMM trade fee (AmmConfig index 0)");
    }
    if (mode === "possible" && onTier) {
      return match("raydium", "total_trade_fee", hit, "a published CPMM trade-fee tier");
    }
    if (onTier && !near(hit.ppm, 2500)) {
      return {
        status: "discrepancy",
        severity: "high",
        venue: "raydium",
        kind: "total_trade_fee",
        claimedPpm: hit.ppm,
        expectedLabel: "0.25% default CPMM trade fee",
        message: `${formatPpm(hit.ppm)} is a published CPMM tier, not the 0.25% default on the standard pool. Other tiers exist, including 2.5%, and they are not the default.`,
      };
    }
    return partial(
      "raydium",
      "total_trade_fee",
      hit,
      `${formatPpm(hit.ppm)} is not the 0.25% default CPMM trade fee. The published tier list can change when Raydium adds a config.`,
    );
  });
}

function evaluateJupiter(hits: PercentHit[]): Finding[] {
  return hits.map((hit) => {
    const manual = /manual/i.test(hit.window);
    const range = hit.window.match(/range:(\d+)-(\d+)/);
    if (range) {
      const min = Number(range[1]);
      const max = Number(range[2]);
      if (min >= 0 && max <= 5000 && min === 0 && max === 5000) {
        return match("jupiter", "total_trade_fee", hit, "Jupiter Ultra commission from 0% to 0.5% by pair");
      }
      if (max > 5000) {
        return differ("jupiter", "total_trade_fee", hit, 5000, "Jupiter Ultra maximum of 0.5%");
      }
      return partial(
        "jupiter",
        "total_trade_fee",
        hit,
        "That range sits inside Ultra's 0% to 0.5% band, but Ultra is pair-specific rather than one flat fee.",
      );
    }
    if (manual && near(hit.ppm, 0)) {
      return match("jupiter", "total_trade_fee", hit, "0% Jupiter commission on manual market swaps");
    }
    if (hit.ppm > 5000) {
      return differ(
        "jupiter",
        "total_trade_fee",
        hit,
        5000,
        "Jupiter Ultra maximum of 0.5% (manual market swaps list 0% commission)",
      );
    }
    if (near(hit.ppm, 0)) {
      return partial(
        "jupiter",
        "total_trade_fee",
        hit,
        "0% matches manual market swaps and some Ultra pairs. It is not the rate on every Ultra swap.",
      );
    }
    return partial(
      "jupiter",
      "total_trade_fee",
      hit,
      `${formatPpm(hit.ppm)} sits inside the Ultra band of 0% to 0.5%, which varies by pair. It is not a single flat Jupiter fee.`,
    );
  });
}

function evaluateMeteora(claim: string, hits: PercentHit[]): Finding[] {
  if (hits.length === 0 && /per pool|varies|variable|configured|no single/i.test(claim)) {
    return [
      {
        venue: "meteora",
        kind: "total_trade_fee",
        status: "match",
        severity: "none",
        message: "Meteora trading fees are set per pool. There is no single flat rate.",
      },
    ];
  }
  return hits.map((hit) => {
    const mode = claimMode(hit.window);
    if (classify(hit.window) === "protocol_share" && near(hit.ppm, 200000)) {
      return match("meteora", "protocol_share", hit, "DAMM v2 default protocol fee of 20% of the trading fee");
    }
    if ((mode === "possible" || /cap|reach/i.test(hit.window)) && near(hit.ppm, 990000)) {
      return match("meteora", "trade_fee_cap", hit, "DLMM fee cap of 99%");
    }
    if (hit.ppm > 990000 || (hit.ppm > 0 && hit.ppm < 100)) {
      return differ("meteora", "total_trade_fee", hit, 990000, "DLMM band of 0.01% to 99%");
    }
    return partial(
      "meteora",
      "total_trade_fee",
      hit,
      "Meteora publishes no single flat trading fee. Pool fees are configured per pool, from 0.01% up to a 99% cap. A single percent is unverifiable as a universal rate.",
    );
  });
}

function evaluateMoonshot(claim: string, hits: PercentHit[]): Finding[] {
  const mentionsCreator = /creator/i.test(claim);
  if (hits.length === 0) {
    return [
      unverifiable(
        "moonshot",
        "total_trade_fee",
        { ppm: 0, index: 0, end: 0, window: claim, raw: "" },
        "The Moonshot wording has no percent this dataset can compare.",
      ),
    ];
  }
  return hits.map((hit) => {
    const kind = mentionsCreator || classify(hit.window) === "creator_fee" ? "creator_fee" : classify(hit.window);
    const smallTier = /\$2|under \$100|small trade|\$2 to \$100|\$2-\$100/i.test(hit.window + claim);
    if (kind === "creator_fee") {
      if (near(hit.ppm, 2500) && /pre-?bond|before/i.test(hit.window)) {
        return match("moonshot", "creator_fee", hit, "0.25% pre-bond creator share");
      }
      if (hit.ppm >= 20000) {
        return {
          ...differ("moonshot", "creator_fee", hit, 2500, "0.25% pre-bond creator share (post-bond creator share is up to 0.15%)"),
          message:
            "Claimed creator earnings do not match Moonshot Create. The help center lists a 0.25% creator share before bonding and up to 0.15% after. 2.5% is a separate app trade-size tier for $2 to $100 trades, not the creator share.",
        };
      }
      return partial(
        "moonshot",
        "creator_fee",
        hit,
        "Moonshot Create lists a 0.25% creator share before bonding and up to 0.15% after. A different creator percent does not match that page.",
      );
    }
    if (near(hit.ppm, 25000) && smallTier) {
      return match("moonshot", "total_trade_fee", hit, "2.5% Moonshot app tier on trades from $2 to $100");
    }
    if (near(hit.ppm, 25000)) {
      return partial(
        "moonshot",
        "total_trade_fee",
        hit,
        "2.5% matches only the Moonshot app tier from $2 to $100 (with a minimum around $0.99). Trades over $100 are listed at 1%. It is not a creator fee.",
      );
    }
    if (near(hit.ppm, 10000)) {
      return partial(
        "moonshot",
        "total_trade_fee",
        hit,
        "1% matches the Moonshot app tier above $100 and the Moonit trade fee (Moonshot's successor docs). It is not a single flat rate on every Moonshot surface. Small app trades are listed at 2.5%.",
      );
    }
    return unverifiable(
      "moonshot",
      kind,
      hit,
      "That Moonshot figure is not a clean match for the app tiers, the creator share, or the Moonit 1% trade fee.",
    );
  });
}

function classify(window: string): string {
  const text = window.toLowerCase();
  const share = /of (the )?.{0,48}fees?|to lps|to liquidity providers|lp share/.test(text);
  if (share && /protocol/.test(text)) return "protocol_share";
  if (share && /(lp|liquidity provider)/.test(text)) return "lp_share";
  if (/creator|founder/.test(text)) return "creator_fee";
  if (/protocol/.test(text)) return "protocol_fee";
  if (/platform fee/.test(text)) return "platform_fee";
  if (/\blp fee\b/.test(text)) return "lp_fee";
  return "total_trade_fee";
}

function claimMode(window: string): "possible" | "universal" {
  const possible = /\b(can|may|might|tier|tiers|some|up to|as high as|maximum|max|reach)\b/i.test(window);
  const universal = /\b(always|every|all|each|flat|exactly|default|standard|only)\b/i.test(window);
  if (possible && !universal) return "possible";
  return "universal";
}

function near(ppm: number, target: number, tolerance = 50): boolean {
  return Math.abs(ppm - target) <= tolerance;
}

function formatPpm(ppm: number): string {
  const value = ppm / 10_000;
  const rounded = Math.round(value * 1000) / 1000;
  return `${rounded}%`;
}

function match(venue: VenueId, kind: string, hit: PercentHit, label: string): Finding {
  return {
    venue,
    kind,
    status: "match",
    severity: "none",
    claimedPpm: hit.ppm,
    expectedLabel: label,
    message: `${formatPpm(hit.ppm)} matches the published ${label}.`,
  };
}

function differ(venue: VenueId, kind: string, hit: PercentHit, expectedPpm: number, label: string): Finding {
  const delta = Math.abs(hit.ppm - expectedPpm);
  return {
    venue,
    kind,
    status: "discrepancy",
    severity: delta >= 2000 ? "high" : "low",
    claimedPpm: hit.ppm,
    expectedLabel: label,
    message: `Claimed ${formatPpm(hit.ppm)} does not match the published ${label}.`,
  };
}

function partial(venue: VenueId, kind: string, hit: PercentHit, message: string): Finding {
  return {
    venue,
    kind,
    status: "partial",
    severity: "low",
    claimedPpm: hit.ppm,
    message,
  };
}

function unverifiable(venue: VenueId, kind: string, hit: PercentHit, message: string): Finding {
  return {
    venue,
    kind,
    status: "unverifiable",
    severity: "none",
    claimedPpm: hit.ppm,
    message,
  };
}

function verdictFor(findings: Finding[]): Verdict {
  if (findings.some((finding) => finding.status === "discrepancy" && finding.severity === "high")) {
    return "high_risk";
  }
  if (findings.some((finding) => finding.status === "discrepancy" || finding.status === "partial")) {
    return "caution";
  }
  if (findings.length > 0 && findings.every((finding) => finding.status === "match")) return "safe";
  if (findings.some((finding) => finding.status === "match")) return "caution";
  return "unknown";
}

function confidenceFor(findings: Finding[], verdict: Verdict): "high" | "medium" | "low" {
  if (verdict === "unknown") return "low";
  if (findings.some((finding) => finding.venue === "moonshot" || finding.venue === "meteora")) return "medium";
  if (verdict === "high_risk" || verdict === "safe") return "high";
  return "medium";
}

function summarize(findings: Finding[]): string {
  const lead = findings.find((finding) => finding.severity === "high") ?? findings[0];
  if (!lead) return "No fee figure could be checked.";
  const extra = findings.length > 1 ? ` ${findings.length} figures were checked.` : "";
  return `${lead.message}${extra} This is a comparison to published docs, not a buy or sell call.`;
}
