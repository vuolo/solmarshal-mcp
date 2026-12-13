import type { Deps, ProbeResult } from "./deps.js";
import { InvalidInputError, UrlRejectedError } from "./errors.js";
import { headerValue, inspectUrl, resolvePublic } from "./net.js";
import { readDomainAge } from "./rdap.js";
import { checkLaunchpadSiteInput, finish, type Citation, type ToolResponse, type Verdict } from "./schema.js";

type Level = "safe" | "caution" | "high_risk";

type Signal = { id: string; level: Level; detail: string; degraded?: boolean };

const OFFICIAL_HOSTS = new Set([
  "pump.fun",
  "www.pump.fun",
  "raydium.io",
  "www.raydium.io",
  "docs.raydium.io",
  "jup.ag",
  "www.jup.ag",
  "station.jup.ag",
  "meteora.ag",
  "www.meteora.ag",
  "docs.meteora.ag",
  "app.meteora.ag",
  "moonshot.com",
  "www.moonshot.com",
  "support.moonshot.com",
  "moon.it",
  "www.moon.it",
  "docs.moon.it",
  "docs.moonshot.cc",
]);

/**
 * Official registrable domains. The apex and www host count as official. Wallets, DEXs,
 * launchpads, NFT marketplaces, explorers and solmarshal's own first-party domains.
 */
export const OFFICIAL_DOMAINS: Record<string, { name: string; kind: string; note?: string }> = {
  "solmarshal.com": { name: "solmarshal", kind: "first-party" },
  "solmarshal.dev": { name: "solmarshal", kind: "first-party" },
  // Retired first-party domain. It 308-redirects to solmarshal.com.
  "solhaus.dev": { name: "solmarshal", kind: "first-party", note: "legacy domain that redirects to solmarshal.com" },
  "pump.fun": { name: "pump.fun", kind: "launchpad" },
  "raydium.io": { name: "Raydium", kind: "dex" },
  "jup.ag": { name: "Jupiter", kind: "dex" },
  "meteora.ag": { name: "Meteora", kind: "dex" },
  "orca.so": { name: "Orca", kind: "dex" },
  "moonshot.com": { name: "Moonshot", kind: "launchpad" },
  "moon.it": { name: "Moonit", kind: "launchpad" },
  "moonshot.cc": { name: "Moonshot", kind: "launchpad" },
  "phantom.com": { name: "Phantom", kind: "wallet" },
  "phantom.app": { name: "Phantom", kind: "wallet", note: "legacy domain that redirects to phantom.com" },
  "solflare.com": { name: "Solflare", kind: "wallet" },
  "backpack.app": { name: "Backpack", kind: "wallet" },
  "backpack.exchange": { name: "Backpack", kind: "exchange" },
  "magiceden.io": { name: "Magic Eden", kind: "nft marketplace" },
  "tensor.trade": { name: "Tensor", kind: "nft marketplace" },
  "solana.com": { name: "Solana", kind: "foundation" },
  "solscan.io": { name: "Solscan", kind: "explorer" },
  "solana.fm": { name: "SolanaFM", kind: "explorer" },
  "explorer.solana.com": { name: "Solana Explorer", kind: "explorer" },
  "rugcheck.xyz": { name: "RugCheck", kind: "safety" },
  "dexscreener.com": { name: "DexScreener", kind: "market data" },
  "birdeye.so": { name: "Birdeye", kind: "market data" },
  "jito.network": { name: "Jito", kind: "staking" },
  "marinade.finance": { name: "Marinade", kind: "staking" },
  "kamino.finance": { name: "Kamino", kind: "lending" },
  "drift.trade": { name: "Drift", kind: "perps" },
  "sanctum.so": { name: "Sanctum", kind: "staking" },
};

const OFFICIAL_APEX = new Set(Object.keys(OFFICIAL_DOMAINS));

/** Signals that, next to a brand-new domain, point at a scam rather than a fresh legit project. */
const RISK_COMPANIONS = new Set(["lookalike", "drainer_path", "punycode", "cross_domain_redirect", "curated_high_risk"]);

const HIGH_RISK_HOSTS: Record<string, { detail: string; citations: { title: string; url: string }[] }> = {
  "moontokens.fun": {
    detail:
      "moontokens.fun is on the curated high-risk list. A Trustpilot review dated 7 Dec 2026 alleges a wallet drain on the copy step, and Scamadviser lists the domain. This is a cited pattern match, not a court finding. Do not connect a wallet.",
    citations: [
      {
        title: "Trustpilot reviews for moontokens.fun",
        url: "https://www.trustpilot.com/review/www.moontokens.fun",
      },
      {
        title: "Scamadviser check for moontokens.fun",
        url: "https://www.scamadviser.com/check-website/moontokens.fun",
      },
    ],
  },
};

const DRAINER = /(seed[\s_-]?phrase|private[\s_-]?key|mnemonic|export[\s_-]?wallet)/i;
const LOOKALIKE = [
  "pumpfun",
  "raydium",
  "jupiter",
  "meteora",
  "moonshot",
  "moonit",
  "phantom",
  "solflare",
  "backpack",
  "magiceden",
  "tensor",
  "orca",
  "rugcheck",
  "solmarshal",
];

export async function checkLaunchpadSite(input: unknown, deps: Deps): Promise<ToolResponse> {
  const parsed = checkLaunchpadSiteInput.safeParse(input);
  if (!parsed.success) {
    throw new InvalidInputError("Site check input is invalid. Send an http or https URL.");
  }
  const raw = parsed.data.url.trim();
  const requested = inspectUrl(raw);
  const host = requested.hostname.replace(/^\[|\]$/g, "").toLowerCase();
  const apex = registrableDomain(host);
  const signals: Signal[] = [];
  const extraCitations: { title: string; url: string; note?: string }[] = [];

  // Curated, official, and lookalike checks use only the URL. They do not wait on DNS or HTTP.
  const curated = HIGH_RISK_HOSTS[apex] ?? HIGH_RISK_HOSTS[host];
  if (curated) {
    signals.push({ id: "curated_high_risk", level: "high_risk", detail: curated.detail });
    extraCitations.push(...curated.citations);
  }

  const official = OFFICIAL_DOMAINS[apex] ?? OFFICIAL_DOMAINS[host];
  const isOfficial = OFFICIAL_HOSTS.has(host) || (official !== undefined && (host === apex || host === `www.${apex}` || OFFICIAL_DOMAINS[host] !== undefined));
  if (isOfficial) {
    const label = official ? `the official ${official.name} ${official.kind} domain${official.note ? ` (${official.note})` : ""}` : "on the curated list of official venues";
    signals.push({
      id: "official_host",
      level: "safe",
      detail: `${host} is ${label}. That checks the site identity only. It is not a guarantee about any token there.`,
    });
  } else if (OFFICIAL_APEX.has(apex)) {
    signals.push({
      id: "unlisted_subdomain",
      level: "caution",
      detail: `${host} is a subdomain of ${apex}, which is an official venue, but this host is not on the short allowlist.`,
    });
  } else if (looksLikeBrand(apex)) {
    signals.push({
      id: "lookalike",
      level: "high_risk",
      detail: `${host} uses a brand-like name but it is not the official domain. Treat it as a lookalike.`,
    });
  }

  if (host.split(".").some((label) => label.startsWith("xn--"))) {
    signals.push({
      id: "punycode",
      level: "caution",
      detail: "The hostname uses punycode. Confirm you typed the site you meant.",
    });
  }

  if (DRAINER.test(`${requested.pathname}${requested.search}${requested.hash}`)) {
    signals.push({
      id: "drainer_path",
      level: "high_risk",
      detail: "The URL path asks for a seed phrase, private key, or wallet export. No read-only check needs that.",
    });
  }

  let pageUrl = requested;
  let addresses: string[] = [];
  let httpInfo: Record<string, unknown> = { checked: false };
  try {
    const resolved = await resolvePublic(raw, deps.resolveHost);
    pageUrl = resolved.url;
    addresses = resolved.addresses;
  } catch (error) {
    if (!isDnsFailure(error)) throw error;
    const reason = failureReason(error instanceof Error ? error.message : "");
    signals.push({
      id: "dns_failed",
      level: "caution",
      degraded: true,
      detail: `DNS lookup failed${reason}. Curated, lookalike, and domain-age checks still ran. This is not a blocklist hit.`,
    });
    httpInfo = { checked: false, error: "dns failed", degraded: true };
  }

  const age = await readDomainAge(apex, deps);
  if (!isOfficial && !OFFICIAL_APEX.has(apex) && age.days !== null) {
    if (age.days < 7) {
      // A brand-new domain alone is a caution. It becomes high risk only next to another red flag.
      signals.push({
        id: "new_domain",
        level: "caution",
        detail: `RDAP says the domain was registered about ${age.days} days ago. New domains are common for both new projects and scams, so weigh it with the other signals.`,
      });
    } else if (age.days < 30) {
      signals.push({
        id: "young_domain",
        level: "caution",
        detail: `RDAP says the domain was registered about ${age.days} days ago.`,
      });
    }
  }

  if (addresses.length) {
    try {
      const hop = await followSafe(pageUrl, addresses, deps, apex);
      httpInfo = hop.data;
      signals.push(...hop.signals);
      if (hop.finalUrl) {
        extraCitations.push({ title: "Fetched URL", url: hop.finalUrl, note: "HEAD or a short GET. The body was not stored." });
      }
    } catch (error) {
      if (error instanceof UrlRejectedError) throw error;
      const reason = failureReason(error instanceof Error ? error.message : "");
      httpInfo = { checked: false, error: "request failed", degraded: true };
      signals.push({
        id: "fetch_failed",
        level: "caution",
        degraded: true,
        detail: `The HTTP read failed${reason}. Curated, lookalike, and domain-age checks still stand.`,
      });
    }
  }

  // A lookalike name that lands on an official domain after redirects is a legacy or partner
  // alias, not a phishing copy. Downgrade the lookalike flag to a caution.
  const landed = signals.find((signal) => signal.id === "redirects_to_official");
  if (landed) {
    for (const signal of signals) {
      if (signal.id === "lookalike" || signal.id === "cross_domain_redirect") signal.level = "caution";
    }
  }
  const fresh = signals.find((signal) => signal.id === "new_domain");
  if (fresh && signals.some((signal) => signal !== fresh && !signal.degraded && RISK_COMPANIONS.has(signal.id) && signal.level !== "safe")) {
    fresh.level = "high_risk";
    fresh.detail = `${fresh.detail} Combined with the other red flags here, treat it as high risk.`;
  }

  const checkedAt = deps.now().toISOString();
  const verdict = combine(signals);
  const summary = summaryFor(verdict, host, signals);
  const confidence: "high" | "medium" | "low" =
    verdict === "unknown" ? "low" : verdict === "high_risk" || curated ? "high" : "medium";
  const citations: Citation[] = [
    {
      title: "Requested URL",
      url: pageUrl.toString(),
      retrievedAt: checkedAt,
      note: "Read-only check. No wallet and no page script was executed.",
    },
    ...extraCitations.map((item) => ({
      title: item.title,
      url: item.url,
      retrievedAt: checkedAt,
      ...(item.note ? { note: item.note } : {}),
    })),
  ];
  if (age.registeredAt && age.sourceUrl) {
    citations.push({
      title: `RDAP for ${apex}`,
      url: age.sourceUrl,
      retrievedAt: checkedAt,
      note: age.note,
    });
  }

  return finish({
    verdict,
    summary,
    confidence,
    citations,
    freshness: {
      checkedAt,
      source: age.registeredAt ? "rdap+curated-list" : "curated-list",
      note: age.note,
    },
    readOnly: true,
    data: {
      inputUrl: raw,
      host,
      registrableDomain: apex,
      addresses,
      domainAgeDays: age.days,
      registeredAt: age.registeredAt,
      signals,
      http: httpInfo,
    },
    suggestedNextTools: [
      {
        name: "check_token_risk",
        reason: "A site check does not clear the token. If you have a mint, check that next.",
      },
    ],
  });
}

function isDnsFailure(error: unknown): boolean {
  return error instanceof UrlRejectedError && /could not be resolved|did not resolve/i.test(error.message);
}

function failureReason(message: string): string {
  const wrapped = message.match(/\(([^)]+)\)/);
  const reason = (wrapped?.[1] ?? message).replace(/\s+/g, " ").trim();
  if (!reason || reason.length > 120) return "";
  if (!/EBUSY|ENOTFOUND|EAI_|ETIMEDOUT|ECONN|getaddrinfo|timeout|ENET/i.test(reason)) return "";
  return ` (${reason})`;
}

async function followSafe(
  start: URL,
  addresses: string[],
  deps: Deps,
  originalApex: string,
): Promise<{ signals: Signal[]; data: Record<string, unknown>; finalUrl: string | null }> {
  const signals: Signal[] = [];
  let current = start;
  let currentAddresses = addresses;
  const seen = new Set<string>();
  let hops = 0;
  let last: ProbeResult | null = null;

  for (let i = 0; i < 4; i += 1) {
    const key = current.toString();
    if (seen.has(key)) {
      signals.push({ id: "redirect_loop", level: "caution", detail: "Redirects looped, so the check stopped." });
      break;
    }
    seen.add(key);
    last = await deps.probe(current, currentAddresses, deps.timeoutMs, { method: "HEAD", maxBytes: 0 });
    if (last.status === 405 || last.status === 501) {
      last = await deps.probe(current, currentAddresses, deps.timeoutMs, { method: "GET", maxBytes: 4096 });
    }
    const location = headerValue(last.headers, "location");
    const redirect = [301, 302, 303, 307, 308].includes(last.status);
    if (!redirect || !location) break;
    hops += 1;
    if (hops > 3) {
      signals.push({ id: "too_many_redirects", level: "caution", detail: "Stopped after 3 redirects." });
      break;
    }
    const next = new URL(location, current);
    const resolved = await resolvePublic(next.toString(), deps.resolveHost);
    const target = registrableDomain(resolved.url.hostname);
    if (target !== originalApex) {
      const official = OFFICIAL_DOMAINS[target];
      if (official) {
        signals.push({
          id: "redirects_to_official",
          level: "safe",
          detail: `The site redirects from ${originalApex} to ${target}, the official ${official.name} domain.`,
        });
      } else if (!signals.some((signal) => signal.id === "cross_domain_redirect")) {
        signals.push({
          id: "cross_domain_redirect",
          level: "caution",
          detail: `The site redirects from ${originalApex} to ${target}.`,
        });
      }
    }
    current = resolved.url;
    currentAddresses = resolved.addresses;
  }

  return {
    signals,
    finalUrl: current.toString(),
    data: {
      checked: true,
      status: last?.status ?? 0,
      hops,
      finalUrl: current.toString(),
    },
  };
}

function registrableDomain(host: string): string {
  let name = host.toLowerCase().replace(/^\[|\]$/g, "").replace(/\.$/, "");
  if (name.startsWith("www.")) name = name.slice("www.".length);
  const parts = name.split(".").filter(Boolean);
  if (parts.length <= 2) return parts.join(".");
  return parts.slice(-2).join(".");
}

function looksLikeBrand(apex: string): boolean {
  if (OFFICIAL_APEX.has(apex)) return false;
  const label = apex.split(".")[0] ?? "";
  return LOOKALIKE.some((brand) => label === brand || label.startsWith(`${brand}-`) || label.includes(brand));
}

function combine(signals: Signal[]): Verdict {
  const scoring = signals.filter((signal) => !signal.degraded);
  if (scoring.some((signal) => signal.level === "high_risk")) return "high_risk";
  if (scoring.some((signal) => signal.level === "caution")) return "caution";
  if (scoring.some((signal) => signal.level === "safe") && scoring.every((signal) => signal.level === "safe")) {
    return "safe";
  }
  return "unknown";
}

function summaryFor(verdict: Verdict, host: string, signals: Signal[]): string {
  const scoring = signals.filter((signal) => !signal.degraded);
  const lead = scoring.find((signal) => signal.level === "high_risk")
    ?? scoring.find((signal) => signal.level === "caution")
    ?? scoring[0];
  let summary: string;
  if (!lead) {
    summary = `${host} matched no curated launchpad or phishing pattern. This is not an endorsement.`;
  } else if (verdict === "unknown") {
    summary = `${host} matched no curated launchpad or phishing pattern. ${lead.detail} This is not an endorsement.`;
  } else {
    summary = `${lead.detail} Verdict: ${verdict.replace("_", " ")}.`;
  }
  const degraded = signals.find((signal) => signal.degraded);
  if (degraded && !summary.includes(degraded.detail)) {
    summary = `${summary} ${degraded.detail}`;
  }
  return summary;
}
