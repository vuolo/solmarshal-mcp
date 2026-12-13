import type { Deps } from "../deps.js";
import { marketsFor } from "../providers/dexscreener.js";
import { mark } from "../providers/http.js";
import { readTokenAccounts, rpc, WSOL_MINT } from "../providers/rpc.js";
import { cite, requireAddress, respond, round, usd, withDeadline } from "./common.js";

const MAX_ROWS = 50;
// Big exchange wallets can hold thousands of token accounts. Keep the whole call well under the 60s host limit.
const ACCOUNTS_BUDGET_MS = 20_000;
const PRICES_BUDGET_MS = 15_000;

export async function getWalletPortfolio(args: { owner: string }, deps: Deps) {
  const owner = requireAddress(args.owner, "wallet address");
  const at = deps.now().toISOString();
  const sources: Record<string, string> = {};

  const timedOutAccounts = { ok: false as const, error: "Token account read took too long for this wallet." };
  const [balance, accountsRead] = await Promise.all([
    rpc<{ value: number }>(deps, "getBalance", [owner], { ttlMs: 15_000 }),
    withDeadline<Awaited<ReturnType<typeof readTokenAccounts>>>(readTokenAccounts(deps, owner), ACCOUNTS_BUDGET_MS, timedOutAccounts as never),
  ]);
  const accounts = accountsRead.value;
  mark(sources, "rpc", balance.ok && accounts.ok ? { ok: true } : { ok: false });
  if (!balance.ok && !accounts.ok) {
    return respond(deps, {
      verdict: "unknown",
      confidence: "low",
      summary: "No Solana RPC endpoint answered for this wallet. Try again in a minute.",
      citations: [cite("Solana RPC", "https://solana.com/docs/rpc", at, balance.error)],
      source: "rpc",
      data: { owner, sources },
    });
  }

  const sol = balance.ok ? balance.result.value / 1e9 : null;
  const holdings = accounts.ok ? accounts.result : [];
  const fungible = holdings.filter((row) => !(row.decimals === 0 && row.amount === "1"));
  const nftLike = holdings.length - fungible.length;

  // Price at most 240 mints (8 DexScreener calls). Spam airdrops make some wallets hold thousands.
  const emptyMarkets = { ok: false, views: new Map() } as unknown as Awaited<ReturnType<typeof marketsFor>>;
  const marketsRead = await withDeadline(marketsFor(deps, [WSOL_MINT, ...fungible.slice(0, 240).map((row) => row.mint)]), PRICES_BUDGET_MS, emptyMarkets);
  const markets = marketsRead.value;
  const partial = accountsRead.timedOut || marketsRead.timedOut;
  mark(sources, "dexscreener", { ok: markets.ok });
  const solView = markets.views.get(WSOL_MINT);

  type Row = { mint: string; symbol: string | null; name: string | null; amount: number; priceUsd: number | null; valueUsd: number | null; change24hPct: number | null; liquidityUsd: number | null };
  const rows: Row[] = fungible.map((row) => {
    const view = markets.views.get(row.mint);
    const price = view?.priceUsd ?? null;
    return {
      mint: row.mint,
      symbol: view?.symbol ?? null,
      name: view?.name ?? null,
      amount: row.uiAmount,
      priceUsd: price,
      valueUsd: price !== null ? round(price * row.uiAmount) : null,
      change24hPct: view?.change24hPct ?? null,
      liquidityUsd: round(view?.liquidityUsd ?? null),
    };
  });
  if (sol !== null) {
    rows.unshift({
      mint: WSOL_MINT,
      symbol: "SOL",
      name: "Solana",
      amount: sol,
      priceUsd: solView?.priceUsd ?? null,
      valueUsd: solView?.priceUsd ? round(solView.priceUsd * sol) : null,
      change24hPct: solView?.change24hPct ?? null,
      liquidityUsd: null,
    });
  }
  rows.sort((a, b) => (b.valueUsd ?? -1) - (a.valueUsd ?? -1));

  let total = 0;
  let change = 0;
  for (const row of rows) {
    if (row.valueUsd === null) continue;
    total += row.valueUsd;
    if (row.change24hPct !== null && row.change24hPct > -100) {
      change += row.valueUsd - row.valueUsd / (1 + row.change24hPct / 100);
    }
  }
  const unpriced = rows.filter((row) => row.valueUsd === null).length;
  const summary = `This wallet holds about ${usd(total)} across ${rows.length - unpriced} priced assets${unpriced ? `, plus ${unpriced} with no market price` : ""}${nftLike ? ` and ${nftLike} NFTs` : ""}. Estimated 24h change: ${change >= 0 ? "+" : "-"}${usd(Math.abs(change))}.${accountsRead.timedOut ? " This wallet has too many token accounts to read in time, so only the SOL balance is counted." : marketsRead.timedOut ? " Prices took too long, so values are missing." : ""}`;

  return respond(deps, {
    verdict: "info",
    confidence: markets.ok && !partial ? "medium" : "low",
    summary,
    citations: [
      cite("Solana RPC getBalance and getTokenAccountsByOwner", "https://solana.com/docs/rpc", at, balance.ok ? `Read via ${balance.endpoint}.` : undefined),
      cite("DexScreener token pairs", "https://api.dexscreener.com/tokens/v1/solana", at, "USD prices from the deepest pool per token."),
    ],
    source: "rpc",
    note: "The 24h change is an estimate from current balances and public 24h price moves, not an accounting record.",
    data: {
      owner,
      totalUsd: round(total),
      estimatedChange24hUsd: round(change),
      solBalance: sol,
      tokenCount: fungible.length,
      nftCount: nftLike,
      unpricedCount: unpriced,
      holdings: rows.slice(0, MAX_ROWS),
      truncated: rows.length > MAX_ROWS,
      partial,
      sources,
    },
    next: [
      ...(nftLike ? [{ name: "get_wallet_nfts", reason: "List the NFTs with collection floors." }] : []),
      { name: "check_watchlist", reason: "Watch the biggest positions for price or liquidity moves." },
    ],
  });
}
