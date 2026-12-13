import type { Deps } from "../deps.js";
import { mark } from "../providers/http.js";
import { dexSearch, dexTokenUrl, marketViews, dexPairsForTokens, type MarketView } from "../providers/dexscreener.js";
import { jupiterTokenSearch, type JupiterToken } from "../providers/jupiter.js";
import { readMint, rpc } from "../providers/rpc.js";
import { isValidSolanaAddress } from "../solanaAddress.js";
import { cite, requireAddress, respond, round, usd } from "./common.js";

export async function getTokenInfo(args: { mint: string }, deps: Deps) {
  const mint = requireAddress(args.mint, "mint address");
  const at = deps.now().toISOString();
  const sources: Record<string, string> = {};

  const [pairs, mintInfo, largest, jup] = await Promise.all([
    dexPairsForTokens(deps, [mint]),
    readMint(deps, mint),
    rpc<{ value: { address: string; uiAmountString?: string; amount: string }[] }>(deps, "getTokenLargestAccounts", [mint], { ttlMs: 60_000 }),
    jupiterTokenSearch(deps, mint),
  ]);
  mark(sources, "dexscreener", pairs);
  mark(sources, "rpc", mintInfo.ok && largest.ok ? { ok: true } : { ok: mintInfo.ok || largest.ok });
  mark(sources, "jupiter", jup);

  const market: MarketView | null = pairs.ok ? marketViews(pairs.json).get(mint) ?? null : null;
  const parsedMint = mintInfo.ok ? mintInfo.result : null;
  const jupToken: JupiterToken | null = jup.ok ? jup.json.find((token) => token.id === mint) ?? null : null;

  let topHolders: { address: string; pct: number | null }[] = [];
  let top10Pct: number | null = null;
  if (largest.ok && parsedMint) {
    const supply = Number(parsedMint.supply);
    topHolders = largest.result.value.slice(0, 10).map((row) => ({
      address: row.address,
      pct: supply > 0 ? round((Number(row.amount) / supply) * 100, 2) : null,
    }));
    if (supply > 0) top10Pct = round(topHolders.reduce((sum, row) => sum + (row.pct ?? 0), 0), 2);
  }

  if (!market && !parsedMint && !jupToken) {
    return respond(deps, {
      verdict: "unknown",
      confidence: "low",
      summary: "No market, chain, or token-list data came back for this mint. It may not exist, or every source was unavailable.",
      citations: [cite("DexScreener token pairs", dexTokenUrl([mint]), at)],
      source: "dexscreener",
      data: { mint, sources },
      next: [{ name: "check_token_risk", reason: "Run the safety check before doing anything with an unknown mint." }],
    });
  }

  const name = market?.name ?? jupToken?.name ?? null;
  const symbol = market?.symbol ?? jupToken?.symbol ?? null;
  const price = market?.priceUsd ?? jupToken?.usdPrice ?? null;
  const decimals = parsedMint?.decimals ?? jupToken?.decimals ?? null;
  const supplyUi = parsedMint && decimals !== null ? Number(parsedMint.supply) / 10 ** decimals : null;

  const notes: string[] = [];
  if (parsedMint?.mintAuthority) notes.push("mint authority is still set");
  if (parsedMint?.freezeAuthority) notes.push("freeze authority is still set");
  if (top10Pct !== null && top10Pct >= 50) notes.push(`the top 10 accounts hold about ${top10Pct}% of supply (pools and lockers included)`);
  if (market?.liquidityUsd !== null && market?.liquidityUsd !== undefined && market.liquidityUsd < 10_000) notes.push("liquidity is under $10k");

  const label = symbol ? `${symbol}${name ? ` (${name})` : ""}` : mint;
  const summary = `${label} trades at ${usd(price)} with ${usd(market?.liquidityUsd)} liquidity and ${usd(market?.volume24hUsd)} 24h volume.${notes.length ? ` Watch out: ${notes.join("; ")}.` : ""}`;

  const citations = [];
  if (market) citations.push(cite("DexScreener token pairs", dexTokenUrl([mint]), at));
  if (parsedMint || largest.ok) citations.push(cite("Solana RPC getAccountInfo and getTokenLargestAccounts", "https://solana.com/docs/rpc", at, mintInfo.ok ? `Read via ${mintInfo.endpoint}.` : undefined));
  if (jupToken) citations.push(cite("Jupiter token search", `https://jup.ag/tokens/${mint}`, at));

  return respond(deps, {
    verdict: "info",
    confidence: market && parsedMint ? "high" : "medium",
    summary,
    citations,
    source: market ? "dexscreener" : parsedMint ? "rpc" : "jupiter",
    note: "Market data moves by the second. Treat prices as a snapshot.",
    data: {
      mint,
      name,
      symbol,
      priceUsd: price,
      liquidityUsd: round(market?.liquidityUsd),
      volume24hUsd: round(market?.volume24hUsd),
      change24hPct: market?.change24hPct ?? null,
      marketCapUsd: round(market?.marketCapUsd ?? jupToken?.mcap ?? null),
      fdvUsd: round(market?.fdvUsd),
      decimals,
      supply: supplyUi,
      mintAuthority: parsedMint?.mintAuthority ?? null,
      freezeAuthority: parsedMint?.freezeAuthority ?? null,
      tokenProgram: parsedMint?.program ?? null,
      holderCount: jupToken?.holderCount ?? null,
      top10HolderPct: top10Pct,
      topHolders,
      jupiterVerified: jupToken?.isVerified ?? null,
      organicScore: jupToken?.organicScoreLabel ?? null,
      topPair: market?.topPair ?? null,
      pairCount: market?.pairCount ?? 0,
      websites: market?.websites ?? (jupToken?.website ? [jupToken.website] : []),
      socials: market?.socials ?? (jupToken?.twitter ? [{ type: "twitter", url: jupToken.twitter }] : []),
      sources,
    },
    next: [
      { name: "check_token_risk", reason: "Get the cited safety verdict before buying." },
      ...(market?.websites?.[0] ? [{ name: "check_launchpad_site", reason: `Check the listed site (${market.websites[0]}) before trusting it.` }] : []),
    ],
  });
}


type Candidate = {
  mint: string;
  symbol: string | null;
  name: string | null;
  priceUsd: number | null;
  liquidityUsd: number | null;
  holderCount: number | null;
  jupiterVerified: boolean | null;
  source: "jupiter" | "dexscreener";
};

export async function searchTokens(args: { query: string }, deps: Deps) {
  const query = args.query.trim();
  const at = deps.now().toISOString();
  const sources: Record<string, string> = {};
  const byMint = new Map<string, Candidate>();

  const jup = await jupiterTokenSearch(deps, query);
  mark(sources, "jupiter", jup);
  if (jup.ok) {
    for (const token of jup.json.slice(0, 20)) {
      byMint.set(token.id, {
        mint: token.id,
        symbol: token.symbol ?? null,
        name: token.name ?? null,
        priceUsd: token.usdPrice ?? null,
        liquidityUsd: round(token.liquidity ?? null),
        holderCount: token.holderCount ?? null,
        jupiterVerified: token.isVerified ?? null,
        source: "jupiter",
      });
    }
  }
  if (byMint.size === 0) {
    const dex = await dexSearch(deps, query);
    mark(sources, "dexscreener", dex);
    if (dex.ok) {
      for (const view of marketViews(dex.json.pairs ?? []).values()) {
        byMint.set(view.mint, {
          mint: view.mint,
          symbol: view.symbol,
          name: view.name,
          priceUsd: view.priceUsd,
          liquidityUsd: round(view.liquidityUsd),
          holderCount: null,
          jupiterVerified: null,
          source: "dexscreener",
        });
      }
    }
  }

  const candidates = [...byMint.values()].sort((a, b) => (b.liquidityUsd ?? 0) - (a.liquidityUsd ?? 0)).slice(0, 15);
  if (candidates.length === 0) {
    return respond(deps, {
      verdict: sources.jupiter === "ok" || sources.dexscreener === "ok" ? "info" : "unknown",
      confidence: "low",
      summary: `No Solana tokens matched "${query}".`,
      citations: [cite("Jupiter token search", "https://jup.ag", at)],
      source: "jupiter",
      data: { query, candidates: [], sources },
    });
  }

  const upper = query.toUpperCase().replace(/^\$/, "");
  const sameTicker = isValidSolanaAddress(query) ? [] : candidates.filter((c) => (c.symbol ?? "").toUpperCase() === upper);
  const impersonationRisk = sameTicker.length > 1;
  const best = candidates[0]!;
  const summary = impersonationRisk
    ? `${sameTicker.length} different tokens use the ticker ${upper}. Only one can be the real one. The deepest liquidity is ${best.mint}; confirm the mint from the project's official site before buying.`
    : `Top match: ${best.symbol ?? "?"} (${best.name ?? "unnamed"}) at ${best.mint}, ${usd(best.liquidityUsd)} liquidity.`;

  return respond(deps, {
    verdict: impersonationRisk ? "caution" : "info",
    confidence: "medium",
    summary,
    citations: [
      sources.jupiter === "ok"
        ? cite("Jupiter token search", `https://jup.ag`, at)
        : cite("DexScreener search", `https://dexscreener.com/search?q=${encodeURIComponent(query)}`, at),
    ],
    source: sources.jupiter === "ok" ? "jupiter" : "dexscreener",
    data: { query, impersonationRisk, sameTickerCount: sameTicker.length, candidates, sources },
    next: [{ name: "get_token_info", reason: "Research the exact mint you picked." }],
  });
}
