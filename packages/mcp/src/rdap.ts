import type { Deps } from "./deps.js";
import { headerValue, resolvePublic } from "./net.js";

export type DomainAge = {
  days: number | null;
  registeredAt: string | null;
  note: string;
  sourceUrl: string | null;
};

const RDAP_HEADERS = {
  accept: "application/rdap+json, application/json",
  "accept-encoding": "identity",
  "user-agent": "solmarshal-mcp/0.1.0 (+https://solmarshal.com)",
};

const BOOTSTRAP_URL = "https://data.iana.org/rdap/dns.json";
const BOOTSTRAP_TTL_MS = 12 * 60 * 60 * 1000;

let bootstrapCache: { expires: number; map: Map<string, string[]> } | null = null;

export function resetRdapCache(): void {
  bootstrapCache = null;
}

function unknownAge(note = "RDAP lookup failed. Domain age is unknown."): DomainAge {
  return { days: null, registeredAt: null, note, sourceUrl: null };
}

export function registrationDate(payload: unknown): string | null {
  if (!payload || typeof payload !== "object") return null;
  const events = (payload as { events?: unknown }).events;
  if (!Array.isArray(events)) return null;
  for (const event of events) {
    if (!event || typeof event !== "object") continue;
    const row = event as { eventAction?: unknown; eventDate?: unknown };
    if (typeof row.eventAction !== "string" || typeof row.eventDate !== "string") continue;
    if (row.eventAction.toLowerCase() !== "registration") continue;
    return row.eventDate;
  }
  return null;
}

function ageFrom(registeredAt: string, sourceUrl: string, deps: Deps): DomainAge | null {
  const parsed = Date.parse(registeredAt);
  if (!Number.isFinite(parsed)) return null;
  const days = Math.floor((deps.now().getTime() - parsed) / 86_400_000);
  if (!Number.isInteger(days) || days < 0) return null;
  return {
    days,
    registeredAt: new Date(parsed).toISOString(),
    note: "Domain age comes from RDAP when the lookup succeeds.",
    sourceUrl,
  };
}

type RdapHit = { json: unknown; finalUrl: string };

async function fetchRdap(start: string, deps: Deps): Promise<RdapHit | null> {
  const seen = new Set<string>();
  let current = start;
  for (let hop = 0; hop < 4; hop += 1) {
    if (seen.has(current)) return null;
    seen.add(current);
    let resolved: { url: URL; addresses: string[] };
    try {
      resolved = await resolvePublic(current, deps.resolveHost);
    } catch {
      return null;
    }
    let result;
    try {
      result = await deps.probe(resolved.url, resolved.addresses, deps.timeoutMs, {
        method: "GET",
        maxBytes: 500_000,
        headers: RDAP_HEADERS,
      });
    } catch {
      return null;
    }
    const location = headerValue(result.headers, "location");
    if ([301, 302, 303, 307, 308].includes(result.status) && location) {
      try {
        current = new URL(location, resolved.url).toString();
      } catch {
        return null;
      }
      continue;
    }
    if (result.status < 200 || result.status >= 300 || result.truncated || !result.body.trim()) return null;
    try {
      return {
        json: JSON.parse(result.body.replace(/^\uFEFF/, "")) as unknown,
        finalUrl: resolved.url.toString(),
      };
    } catch {
      return null;
    }
  }
  return null;
}

function parseBootstrap(payload: unknown): Map<string, string[]> {
  const map = new Map<string, string[]>();
  if (!payload || typeof payload !== "object") return map;
  const services = (payload as { services?: unknown }).services;
  if (!Array.isArray(services)) return map;
  for (const service of services) {
    if (!Array.isArray(service) || service.length < 2) continue;
    const tlds = service[0];
    const urls = service[1];
    if (!Array.isArray(tlds) || !Array.isArray(urls)) continue;
    const bases = urls.filter((url): url is string => typeof url === "string" && /^https?:\/\//i.test(url));
    if (!bases.length) continue;
    for (const tld of tlds) {
      if (typeof tld !== "string") continue;
      const key = tld.toLowerCase();
      if (!map.has(key)) map.set(key, bases);
    }
  }
  return map;
}

function joinRdap(base: string, apex: string): string {
  try {
    const root = base.endsWith("/") ? base : `${base}/`;
    return new URL(`domain/${apex}`, root).toString();
  } catch {
    return "";
  }
}

async function ianaBases(tld: string, deps: Deps): Promise<string[]> {
  if (!tld) return [];
  const now = deps.now().getTime();
  if (bootstrapCache && bootstrapCache.expires > now) return bootstrapCache.map.get(tld) ?? [];
  const hit = await fetchRdap(BOOTSTRAP_URL, deps);
  if (!hit) return [];
  const map = parseBootstrap(hit.json);
  if (map.size === 0) return [];
  bootstrapCache = { expires: now + BOOTSTRAP_TTL_MS, map };
  return map.get(tld) ?? [];
}

/**
 * Domain age for an apex (no www).
 * rdap.org usually 302s to the registry server, so redirects are followed.
 * TLDs missing from rdap.org and from the IANA bootstrap, including .io and .ag,
 * fall through to the Identity Digital RDAP base.
 * Every hop still goes through the pinned public-address check.
 */
export async function readDomainAge(apex: string, deps: Deps): Promise<DomainAge> {
  if (!/^[a-z0-9.-]+$/.test(apex) || !apex.includes(".") || apex.length > 253) {
    return unknownAge();
  }

  let sawRecord = false;
  const consider = async (url: string): Promise<DomainAge | null> => {
    if (!url) return null;
    const hit = await fetchRdap(url, deps);
    if (!hit) return null;
    sawRecord = true;
    const date = registrationDate(hit.json);
    if (!date) return null;
    return ageFrom(date, hit.finalUrl, deps);
  };

  const primary = await consider(`https://rdap.org/domain/${encodeURIComponent(apex)}`);
  if (primary) return primary;

  const tld = apex.split(".").pop() ?? "";
  for (const base of (await ianaBases(tld, deps)).slice(0, 2)) {
    const age = await consider(joinRdap(base, apex));
    if (age) return age;
  }

  const fallback = await consider(
    `https://rdap.identitydigital.services/rdap/domain/${encodeURIComponent(apex)}`,
  );
  if (fallback) return fallback;

  return unknownAge(sawRecord ? "RDAP had no registration event." : "RDAP lookup failed. Domain age is unknown.");
}
