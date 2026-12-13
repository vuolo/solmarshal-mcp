import type { Deps, ProbeResult } from "./deps.js";
import { InvalidInputError, UrlRejectedError } from "./errors.js";
import { headerValue, inspectUrl, resolvePublic } from "./net.js";
import { checkLaunchpadSiteInput, finish, type Citation, type ToolResponse, type Verdict } from "./schema.js";

type Level = "safe" | "caution" | "high_risk";

type Signal = { id: string; level: Level; detail: string };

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

const OFFICIAL_APEX = new Set([
  "pump.fun",
  "raydium.io",
  "jup.ag",
  "meteora.ag",
  "moonshot.com",
  "moon.it",
  "moonshot.cc",
]);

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
const LOOKALIKE = ["pumpfun", "raydium", "jupiter", "meteora", "moonshot", "moonit", "phantom", "solflare", "rugcheck"];

export async function checkLaunchpadSite(input: unknown, deps: Deps): Promise<ToolResponse> {
  const parsed = checkLaunchpadSiteInput.safeParse(input);
  if (!parsed.success) {
    throw new InvalidInputError("Site check input is invalid. Send an http or https URL.");
  }
  const raw = parsed.data.url.trim();
  inspectUrl(raw);

  let resolved: { url: URL; addresses: string[] };
  try {
    resolved = await resolvePublic(raw, deps.resolveHost);
  } catch (error) {
    if (error instanceof UrlRejectedError && /could not be resolved|did not resolve/i.test(error.message)) {
      return dnsUnknown(deps, raw, error.message);
    }
    throw error;
  }

  const checkedAt = deps.now().toISOString();
  const host = resolved.url.hostname.replace(/^\[|\]$/g, "").toLowerCase();
  const apex = registrable(host);
  const signals: Signal[] = [];
  const extraCitations: { title: string; url: string; note?: string }[] = [];

  const curated = HIGH_RISK_HOSTS[apex] ?? HIGH_RISK_HOSTS[host];
  if (curated) {
    signals.push({ id: "curated_high_risk", level: "high_risk", detail: curated.detail });
    extraCitations.push(...curated.citations);
  }

  if (OFFICIAL_HOSTS.has(host)) {
    signals.push({
      id: "official_host",
      level: "safe",
      detail: `${host} is on the curated list of official venues. That checks the site identity only. It does not make every token there safe.`,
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

  if (DRAINER.test(`${resolved.url.pathname}${resolved.url.search}${resolved.url.hash}`)) {
    signals.push({
      id: "drainer_path",
      level: "high_risk",
      detail: "The URL path asks for a seed phrase, private key, or wallet export. No read-only check needs that.",
    });
  }

  const age = await readDomainAge(apex, deps);
  if (!OFFICIAL_HOSTS.has(host) && age.days !== null) {
    if (age.days < 7) {
      signals.push({
        id: "new_domain",
        level: "high_risk",
        detail: `RDAP says the domain was registered about ${Math.max(0, Math.floor(age.days))} days ago.`,
      });
    } else if (age.days < 30) {
      signals.push({
        id: "young_domain",
        level: "caution",
        detail: `RDAP says the domain was registered about ${Math.floor(age.days)} days ago.`,
      });
    }
  }

  let httpInfo: Record<string, unknown> = { checked: false };
  try {
    const hop = await followSafe(resolved.url, resolved.addresses, deps, apex);
    httpInfo = hop.data;
    signals.push(...hop.signals);
    if (hop.finalUrl) extraCitations.push({ title: "Fetched URL", url: hop.finalUrl, note: "HEAD or a short GET. The body was not stored." });
  } catch (error) {
    if (error instanceof UrlRejectedError) throw error;
    httpInfo = { checked: false, error: "request failed" };
    signals.push({
      id: "fetch_failed",
      level: "caution",
      detail: "The site check could not complete the HTTP read. The pattern and domain-age signals still stand.",
    });
  }

  const verdict = combine(signals);
  const summary = summaryFor(verdict, host, signals);
  const confidence: "high" | "medium" | "low" =
    verdict === "unknown" ? "low" : verdict === "high_risk" || curated ? "high" : "medium";
  const citations: Citation[] = [
    {
      title: "Requested URL",
      url: resolved.url.toString(),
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
  if (age.registeredAt) {
    citations.push({
      title: `RDAP for ${apex}`,
      url: `https://rdap.org/domain/${apex}`,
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
      addresses: resolved.addresses,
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

function dnsUnknown(deps: Deps, raw: string, message: string): ToolResponse {
  const checkedAt = deps.now().toISOString();
  let cited = "https://solmarshal.dev/docs/security.md";
  try {
    const url = inspectUrl(raw);
    cited = url.toString();
  } catch {
    cited = "https://solmarshal.dev/docs/security.md";
  }
  return finish({
    verdict: "unknown",
    summary: "The host could not be resolved, so no request was sent. This is not an endorsement and not a blocklist hit.",
    confidence: "low",
    citations: [
      {
        title: "Requested URL",
        url: cited,
        retrievedAt: checkedAt,
        note: message,
      },
    ],
    freshness: { checkedAt, source: "dns", note: "Lookup failed before any HTTP request." },
    readOnly: true,
    data: { inputUrl: raw, signals: [{ id: "dns_failed", level: "unknown", detail: message }], http: { checked: false } },
  });
}

async function readDomainAge(
  apex: string,
  deps: Deps,
): Promise<{ days: number | null; registeredAt: string | null; note: string }> {
  const note = "Domain age comes from RDAP when the lookup succeeds.";
  try {
    const rdapUrl = `https://rdap.org/domain/${encodeURIComponent(apex)}`;
    const resolved = await resolvePublic(rdapUrl, deps.resolveHost);
    const result = await deps.probe(resolved.url, resolved.addresses, deps.timeoutMs, {
      method: "GET",
      maxBytes: 500_000,
    });
    if (result.status < 200 || result.status >= 300 || result.truncated) {
      return { days: null, registeredAt: null, note: "RDAP did not return a usable record." };
    }
    const registeredAt = registrationDate(JSON.parse(result.body) as unknown);
    if (!registeredAt) return { days: null, registeredAt: null, note: "RDAP had no registration event." };
    const days = (deps.now().getTime() - new Date(registeredAt).getTime()) / 86_400_000;
    if (!Number.isFinite(days)) return { days: null, registeredAt: null, note: "RDAP date could not be parsed." };
    return { days, registeredAt, note };
  } catch (error) {
    if (error instanceof UrlRejectedError && !/could not be resolved|did not resolve/i.test(error.message)) throw error;
    return { days: null, registeredAt: null, note: "RDAP lookup failed. Domain age is unknown." };
  }
}

function registrationDate(payload: unknown): string | null {
  if (!payload || typeof payload !== "object") return null;
  const events = (payload as { events?: unknown }).events;
  if (!Array.isArray(events)) return null;
  for (const event of events) {
    if (!event || typeof event !== "object") continue;
    const row = event as { eventAction?: string; eventDate?: string };
    if (row.eventAction === "registration" && typeof row.eventDate === "string") return row.eventDate;
  }
  return null;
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
    if (registrable(resolved.url.hostname) !== originalApex) {
      signals.push({
        id: "cross_domain_redirect",
        level: "caution",
        detail: `The site redirects from ${originalApex} to ${registrable(resolved.url.hostname)}.`,
      });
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

function registrable(host: string): string {
  const parts = host.toLowerCase().split(".").filter(Boolean);
  if (parts.length < 2) return host.toLowerCase();
  return parts.slice(-2).join(".");
}

function looksLikeBrand(apex: string): boolean {
  if (OFFICIAL_APEX.has(apex)) return false;
  const label = apex.split(".")[0] ?? "";
  return LOOKALIKE.some((brand) => label === brand || label.startsWith(`${brand}-`) || label.includes(brand));
}

function combine(signals: Signal[]): Verdict {
  if (signals.some((signal) => signal.level === "high_risk")) return "high_risk";
  if (signals.some((signal) => signal.level === "caution")) return "caution";
  if (signals.some((signal) => signal.level === "safe") && signals.every((signal) => signal.level === "safe")) {
    return "safe";
  }
  return "unknown";
}

function summaryFor(verdict: Verdict, host: string, signals: Signal[]): string {
  const lead = signals.find((signal) => signal.level === "high_risk")
    ?? signals.find((signal) => signal.level === "caution")
    ?? signals[0];
  if (!lead) {
    return `${host} matched no curated launchpad or phishing pattern. That is not an endorsement.`;
  }
  if (verdict === "unknown") {
    return `${host} matched no curated launchpad or phishing pattern. ${lead.detail} This is not an endorsement.`;
  }
  return `${lead.detail} Verdict: ${verdict.replace("_", " ")}.`;
}
