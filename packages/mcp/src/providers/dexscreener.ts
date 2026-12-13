import type { Deps } from "../deps.js";
import { getJson, type JsonResult } from "./http.js";

/** DexScreener public API. Free, no key, about 300 requests a minute. */

const BASE = "https://api.dexscreener.com";

export type DexPair = {
  chainId?: string;
  dexId?: string;
  url?: string;
  pairAddress?: string;
  baseToken?: { address?: string; name?: string; symbol?: string };
  quoteToken?: { address?: string; name?: string; symbol?: string };
  priceUsd?: string;
  priceNative?: string;
  liquidity?: { usd?: number };
  volume?: { h24?: number };
  priceChange?: { h1?: number; h6?: number; h24?: number };
  fdv?: number;
  marketCap?: number;
  pairCreatedAt?: number;
  info?: { websites?: { url?: string; label?: string }[]; socials?: { type?: string; url?: string }[] };
};

export type MarketView = {
  mint: string;
  name: string | null;
  symbol: string | null;
  priceUsd: number | null;
  liquidityUsd: number | null;
  volume24hUsd: number | null;
  change24hPct: number | null;
  marketCapUsd: number | null;
  fdvUsd: number | null;
  pairCount: number;
  topPair: { dex: string | null; url: string | null; address: string | null; createdAt: string | null } | null;
  websites: string[];
  socials: { type: string; url: string }[];
};

function num(value: unknown): number | null {
  const parsed = typeof value === "string" ? Number(value) : value;
  return typeof parsed === "number" && Number.isFinite(parsed) ? parsed : null;
}

export function dexTokenUrl(mints: string[]): string {
  return `${BASE}/tokens/v1/solana/${mints.map(encodeURIComponent).join(",")}`;
}

export async function dexPairsForTokens(deps: Deps, mints: string[]): Promise<JsonResult<DexPair[]>> {
  const result = await getJson<DexPair[]>(deps, dexTokenUrl(mints), { ttlMs: 30_000 });
  if (result.ok && !Array.isArray(result.json)) return { ok: false, status: result.status, error: "unexpected shape" };
  return result;
}

export async function dexSearch(deps: Deps, query: string): Promise<JsonResult<{ pairs?: DexPair[] }>> {
  return getJson(deps, `${BASE}/latest/dex/search?q=${encodeURIComponent(query)}`, { ttlMs: 30_000 });
}

/** Collapse pairs into one market view per base mint, using the deepest pool for price. */
export function marketViews(pairs: DexPair[]): Map<string, MarketView> {
  const grouped = new Map<string, DexPair[]>();
  for (const pair of pairs) {
    if (pair.chainId && pair.chainId !== "solana") continue;
    const mint = pair.baseToken?.address;
    if (!mint) continue;
    const list = grouped.get(mint) ?? [];
    list.push(pair);
    grouped.set(mint, list);
  }
  const views = new Map<string, MarketView>();
  for (const [mint, list] of grouped) {
    const sorted = [...list].sort((a, b) => (num(b.liquidity?.usd) ?? 0) - (num(a.liquidity?.usd) ?? 0));
    const top = sorted[0]!;
    const websites = new Set<string>();
    const socials = new Map<string, { type: string; url: string }>();
    for (const pair of sorted) {
      for (const site of pair.info?.websites ?? []) if (site.url) websites.add(site.url);
      for (const social of pair.info?.socials ?? []) {
        if (social.url) socials.set(social.url, { type: social.type ?? "link", url: social.url });
      }
    }
    views.set(mint, {
      mint,
      name: top.baseToken?.name ?? null,
      symbol: top.baseToken?.symbol ?? null,
      priceUsd: num(top.priceUsd),
      liquidityUsd: sorted.reduce((sum, pair) => sum + (num(pair.liquidity?.usd) ?? 0), 0) || null,
      volume24hUsd: sorted.reduce((sum, pair) => sum + (num(pair.volume?.h24) ?? 0), 0) || null,
      change24hPct: num(top.priceChange?.h24),
      marketCapUsd: num(top.marketCap),
      fdvUsd: num(top.fdv),
      pairCount: sorted.length,
      topPair: {
        dex: top.dexId ?? null,
        url: top.url ?? null,
        address: top.pairAddress ?? null,
        createdAt: typeof top.pairCreatedAt === "number" ? new Date(top.pairCreatedAt).toISOString() : null,
      },
      websites: [...websites].slice(0, 5),
      socials: [...socials.values()].slice(0, 8),
    });
  }
  return views;
}

/** Market views for up to any number of mints, batched 30 per call. */
export async function marketsFor(deps: Deps, mints: string[]): Promise<{ ok: boolean; views: Map<string, MarketView> }> {
  const unique = [...new Set(mints)];
  const views = new Map<string, MarketView>();
  let ok = unique.length === 0;
  for (let index = 0; index < unique.length; index += 30) {
    const batch = unique.slice(index, index + 30);
    const result = await dexPairsForTokens(deps, batch);
    if (!result.ok) continue;
    ok = true;
    for (const [mint, view] of marketViews(result.json)) views.set(mint, view);
  }
  return { ok, views };
}
