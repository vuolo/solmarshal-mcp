import type { Deps } from "../deps.js";
import { InvalidInputError } from "../errors.js";
import { evaluatePolicy, parsePolicy } from "../policy.js";
import { marketsFor } from "../providers/dexscreener.js";
import { mark } from "../providers/http.js";
import {
  collectionListings,
  collectionPage,
  collectionStats,
  itemPage,
  LAMPORTS_PER_SOL,
  tokenListings,
  tokenMetadata,
  walletTokens,
} from "../providers/magiceden.js";
import { WSOL_MINT } from "../providers/rpc.js";
import { cite, requireAddress, respond, round } from "./common.js";


function sol(lamports: number | undefined | null): number | null {
  return typeof lamports === "number" && Number.isFinite(lamports) ? round(lamports / LAMPORTS_PER_SOL, 4) : null;
}

export async function getNftCollection(args: { symbol: string }, deps: Deps) {
  const at = deps.now().toISOString();
  const symbol = args.symbol.trim().toLowerCase();
  const sources: Record<string, string> = {};
  const [stats, listings] = await Promise.all([collectionStats(deps, symbol), collectionListings(deps, symbol, 5)]);
  mark(sources, "magiceden", stats);
  const statsUrl = `https://api-mainnet.magiceden.dev/v2/collections/${encodeURIComponent(symbol)}/stats`;
  if (!stats.ok || typeof stats.json.floorPrice !== "number") {
    return respond(deps, {
      verdict: "unknown",
      confidence: "low",
      summary: `Magic Eden has no stats for "${symbol}". Check the symbol in the collection URL on magiceden.io.`,
      citations: [cite("Magic Eden collection stats", statsUrl, at, stats.ok ? "No floor price in the response." : stats.error)],
      source: "magiceden",
      data: { symbol, sources },
    });
  }
  const floor = sol(stats.json.floorPrice);
  const cheapest = listings.ok && Array.isArray(listings.json)
    ? listings.json.slice(0, 5).map((row) => ({ mint: row.tokenMint ?? null, priceSol: row.price ?? null, seller: row.seller ?? null, page: row.tokenMint ? itemPage(row.tokenMint) : null }))
    : [];
  return respond(deps, {
    verdict: "info",
    confidence: "high",
    summary: `${symbol} floor is ${floor} SOL with ${stats.json.listedCount ?? "?"} listed. 7d volume: ${sol(stats.json.volume7d) ?? "?"} SOL.`,
    citations: [cite("Magic Eden collection stats", statsUrl, at)],
    source: "magiceden",
    data: {
      symbol,
      floorSol: floor,
      listedCount: stats.json.listedCount ?? null,
      avgPrice24hSol: sol(stats.json.avgPrice24hr),
      volume7dSol: sol(stats.json.volume7d),
      cheapestListings: cheapest,
      marketplace: collectionPage(symbol),
      sources,
    },
    next: [{ name: "prepare_nft_purchase", reason: "Check a specific listing against the user's limits." }],
  });
}

export async function getWalletNfts(args: { owner: string }, deps: Deps) {
  const owner = requireAddress(args.owner, "wallet address");
  const at = deps.now().toISOString();
  const sources: Record<string, string> = {};
  const tokens = await walletTokens(deps, owner, 100);
  mark(sources, "magiceden", tokens);
  const url = `https://api-mainnet.magiceden.dev/v2/wallets/${owner}/tokens`;
  if (!tokens.ok || !Array.isArray(tokens.json)) {
    return respond(deps, {
      verdict: "unknown",
      confidence: "low",
      summary: "Magic Eden did not return this wallet's NFTs. Try again shortly.",
      citations: [cite("Magic Eden wallet tokens", url, at, tokens.ok ? "Unexpected shape." : tokens.error)],
      source: "magiceden",
      data: { owner, sources },
    });
  }
  const groups = new Map<string, { collection: string; name: string | null; count: number; items: { mint: string; name: string | null }[] }>();
  for (const token of tokens.json) {
    const key = token.collection ?? "uncategorized";
    const group = groups.get(key) ?? { collection: key, name: token.collectionName ?? null, count: 0, items: [] };
    group.count += 1;
    if (group.items.length < 5 && token.mintAddress) group.items.push({ mint: token.mintAddress, name: token.name ?? null });
    groups.set(key, group);
  }
  const sorted = [...groups.values()].sort((a, b) => b.count - a.count);
  const priced = sorted.filter((group) => group.collection !== "uncategorized").slice(0, 5);
  const floors = await Promise.all(priced.map((group) => collectionStats(deps, group.collection)));
  const floorBy = new Map<string, number | null>();
  priced.forEach((group, index) => {
    const stats = floors[index];
    floorBy.set(group.collection, stats && stats.ok ? sol(stats.json.floorPrice) : null);
  });
  let floorTotal = 0;
  const collections = sorted.slice(0, 25).map((group) => {
    const floor = floorBy.get(group.collection) ?? null;
    if (floor !== null) floorTotal += floor * group.count;
    return { ...group, floorSol: floor, page: group.collection !== "uncategorized" ? collectionPage(group.collection) : null };
  });
  return respond(deps, {
    verdict: "info",
    confidence: "medium",
    summary: `This wallet holds ${tokens.json.length}${tokens.json.length >= 100 ? "+" : ""} NFTs across ${sorted.length} collections. Floor value of the largest collections: about ${round(floorTotal, 3)} SOL.`,
    citations: [cite("Magic Eden wallet tokens", url, at)],
    source: "magiceden",
    note: "Floor value is a rough guide. Floors move fast and thin collections may not sell at the floor.",
    data: { owner, nftCount: tokens.json.length, truncated: tokens.json.length >= 100, collections, floorValueSol: round(floorTotal, 4), sources },
  });
}


export async function prepareNftPurchase(
  args: { mint: string; buyer: string; maxPriceSol?: number; policy?: unknown },
  deps: Deps,
) {
  const mint = requireAddress(args.mint, "NFT mint");
  const buyer = requireAddress(args.buyer, "wallet address");
  const policy = parsePolicy(args.policy);
  const at = deps.now().toISOString();
  const sources: Record<string, string> = {};

  const [listings, meta] = await Promise.all([tokenListings(deps, mint), tokenMetadata(deps, mint)]);
  mark(sources, "magiceden", listings);
  const listing = listings.ok && Array.isArray(listings.json) ? listings.json[0] : undefined;
  if (!listing || typeof listing.price !== "number") {
    return respond(deps, {
      verdict: "unknown",
      confidence: "medium",
      summary: "This NFT has no live Magic Eden listing, so there is nothing to buy right now.",
      citations: [cite("Magic Eden token listings", `https://api-mainnet.magiceden.dev/v2/tokens/${mint}/listings`, at)],
      source: "magiceden",
      data: { mint, buyer, page: itemPage(mint), sources },
    });
  }
  if (listing.seller === buyer) throw new InvalidInputError("The buyer already owns and lists this NFT.");

  const collection = meta.ok ? meta.json.collection ?? null : null;
  const stats = collection ? await collectionStats(deps, collection) : null;
  const floor = stats && stats.ok ? sol(stats.json.floorPrice) : null;
  const markets = await marketsFor(deps, [WSOL_MINT]);
  const solUsd = markets.views.get(WSOL_MINT)?.priceUsd ?? null;
  const priceUsd = solUsd !== null ? round(listing.price * solUsd) : null;

  const issues: string[] = [];
  if (!collection) issues.push("Magic Eden does not tie this NFT to a known collection, a common sign of fakes");
  if (floor !== null && listing.price > floor * 2) issues.push(`the price is more than double the ${floor} SOL floor`);
  if (args.maxPriceSol !== undefined && listing.price > args.maxPriceSol) issues.push(`the price is over your ${args.maxPriceSol} SOL limit`);

  const decision = evaluatePolicy(policy, { type: "nft_buy", outputMint: mint, amountUsd: priceUsd ?? undefined }, deps.now());
  const overLimit = args.maxPriceSol !== undefined && listing.price > args.maxPriceSol;
  const blocked = decision.decision === "deny" || overLimit;

  return respond(deps, {
    verdict: blocked ? "blocked" : issues.length ? "caution" : "info",
    confidence: "high",
    summary: blocked
      ? `Purchase refused: ${[...(overLimit ? [`the price ${listing.price} SOL is over your ${args.maxPriceSol} SOL limit`] : []), ...(decision.decision === "deny" ? decision.reasons : [])].join("; ")}.`
      : `Listed at ${listing.price} SOL${priceUsd !== null ? ` (about $${priceUsd})` : ""}${floor !== null ? ` against a ${floor} SOL floor` : ""}. The user buys on the Magic Eden page with their own wallet.${issues.length ? ` Heads up: ${issues.join("; ")}.` : ""}`,
    citations: [
      cite("Magic Eden token listings", `https://api-mainnet.magiceden.dev/v2/tokens/${mint}/listings`, at),
      ...(collection ? [cite("Magic Eden collection stats", `https://api-mainnet.magiceden.dev/v2/collections/${collection}/stats`, at)] : []),
    ],
    source: "magiceden",
    note: "Magic Eden's buy-instruction API needs a partner key, so solmarshal returns the marketplace page instead of a raw transaction.",
    data: {
      mint,
      buyer,
      name: meta.ok ? meta.json.name ?? null : null,
      collection,
      priceSol: listing.price,
      priceUsd,
      floorSol: floor,
      seller: listing.seller ?? null,
      issues,
      policy: { decision: blocked ? "deny" : decision.decision, reasons: decision.reasons },
      log: decision.log,
      deepLink: blocked ? null : itemPage(mint),
      unsignedTransaction: null,
      custody: "none",
      sources,
    },
  });
}
