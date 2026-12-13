import type { Deps } from "../deps.js";
import { getJson, type JsonResult } from "./http.js";

/**
 * Magic Eden public v2 API. Reads are keyless. Buy and list instruction endpoints need a
 * Magic Eden API key, so purchases return the marketplace page for the user's wallet.
 */

const BASE = "https://api-mainnet.magiceden.dev/v2";

export type MeStats = { symbol?: string; floorPrice?: number; listedCount?: number; avgPrice24hr?: number; volumeAll?: number; volume7d?: number };
export type MeListing = {
  tokenMint?: string;
  seller?: string;
  price?: number;
  auctionHouse?: string;
  tokenAddress?: string;
  extra?: Record<string, unknown>;
  token?: { name?: string; collection?: string; collectionName?: string; image?: string };
  listingSource?: string;
};
export type MeToken = {
  mintAddress?: string;
  name?: string;
  collection?: string;
  collectionName?: string;
  image?: string;
  supply?: number;
};

export const LAMPORTS_PER_SOL = 1_000_000_000;

export function collectionStats(deps: Deps, symbol: string): Promise<JsonResult<MeStats>> {
  return getJson(deps, `${BASE}/collections/${encodeURIComponent(symbol)}/stats`, { ttlMs: 60_000, retries: 1 });
}

export function collectionListings(deps: Deps, symbol: string, limit = 5): Promise<JsonResult<MeListing[]>> {
  return getJson(deps, `${BASE}/collections/${encodeURIComponent(symbol)}/listings?limit=${limit}`, { ttlMs: 30_000, retries: 1 });
}

export function tokenListings(deps: Deps, mint: string): Promise<JsonResult<MeListing[]>> {
  return getJson(deps, `${BASE}/tokens/${encodeURIComponent(mint)}/listings`, { ttlMs: 15_000, retries: 1 });
}

export function tokenMetadata(deps: Deps, mint: string): Promise<JsonResult<MeToken>> {
  return getJson(deps, `${BASE}/tokens/${encodeURIComponent(mint)}`, { ttlMs: 300_000, retries: 1 });
}

export function walletTokens(deps: Deps, owner: string, limit = 100): Promise<JsonResult<MeToken[]>> {
  return getJson(deps, `${BASE}/wallets/${encodeURIComponent(owner)}/tokens?limit=${limit}`, { ttlMs: 30_000, retries: 1 });
}

export function collectionPage(symbol: string): string {
  return `https://magiceden.io/marketplace/${encodeURIComponent(symbol)}`;
}

export function itemPage(mint: string): string {
  return `https://magiceden.io/item-details/${encodeURIComponent(mint)}`;
}
