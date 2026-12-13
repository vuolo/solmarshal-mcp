import type { Deps } from "../deps.js";
import { rpcCall, rpcEndpoints } from "../onchain.js";
import { cachedValue, storeValue } from "./http.js";

/**
 * Typed Solana JSON-RPC for the tools. Endpoint order, retries and backoff live in
 * onchain.ts (custom SOLANA_RPC_URL, then Helius with a key, then the free public nodes).
 * This wrapper adds a short TTL cache and typed results.
 */

export type RpcResult<T> = { ok: true; result: T; endpoint: string } | { ok: false; error: string };

export async function rpc<T = unknown>(
  deps: Deps,
  method: string,
  params: unknown[],
  options: { ttlMs?: number; triesPerEndpoint?: number } = {},
): Promise<RpcResult<T>> {
  const ttl = options.ttlMs ?? 0;
  const key = `rpc ${method} ${JSON.stringify(params)}`;
  const now = deps.now().getTime();
  if (ttl > 0) {
    const hit = cachedValue<{ result: T; endpoint: string }>(key, now);
    if (hit) return { ok: true, ...hit };
  }
  const outcome = await rpcCall(deps, rpcEndpoints(deps.env), method, params, options.triesPerEndpoint ?? 1);
  if (!outcome.ok) return { ok: false, error: outcome.note };
  storeValue(key, { result: outcome.result, endpoint: outcome.endpoint }, ttl, deps.now().getTime());
  return { ok: true, result: outcome.result as T, endpoint: outcome.endpoint };
}

export const SPL_PROGRAM_ID = "TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA";
export const SPL_2022_PROGRAM_ID = "TokenzQdBNbLqP5VEhdkAS6EPFLC1PHnBqCXEpPxuEb";
export const WSOL_MINT = "So11111111111111111111111111111111111111112";

export type ParsedMint = {
  decimals: number;
  supply: string;
  mintAuthority: string | null;
  freezeAuthority: string | null;
  program: string;
};

export async function readMint(deps: Deps, mint: string): Promise<RpcResult<ParsedMint | null>> {
  const response = await rpc<{ value: { owner?: string; data?: { parsed?: { type?: string; info?: Record<string, unknown> } } } | null }>(
    deps,
    "getAccountInfo",
    [mint, { encoding: "jsonParsed" }],
    { ttlMs: 60_000, triesPerEndpoint: 2 },
  );
  if (!response.ok) return response;
  const value = response.result.value;
  const info = value?.data?.parsed?.type === "mint" ? value.data.parsed.info : undefined;
  if (!value || !info) return { ok: true, result: null, endpoint: response.endpoint };
  return {
    ok: true,
    endpoint: response.endpoint,
    result: {
      decimals: Number(info.decimals ?? 0),
      supply: String(info.supply ?? "0"),
      mintAuthority: typeof info.mintAuthority === "string" ? info.mintAuthority : null,
      freezeAuthority: typeof info.freezeAuthority === "string" ? info.freezeAuthority : null,
      program: value.owner ?? "",
    },
  };
}

export type TokenHolding = { mint: string; amount: string; uiAmount: number; decimals: number; program: string };

export async function readTokenAccounts(deps: Deps, owner: string): Promise<RpcResult<TokenHolding[]>> {
  const holdings: TokenHolding[] = [];
  let endpoint = "";
  for (const programId of [SPL_PROGRAM_ID, SPL_2022_PROGRAM_ID]) {
    const response = await rpc<{ value: { account: { data: { parsed?: { info?: Record<string, unknown> } } } }[] }>(
      deps,
      "getTokenAccountsByOwner",
      [owner, { programId }, { encoding: "jsonParsed" }],
      { ttlMs: 20_000 },
    );
    if (!response.ok) return response;
    endpoint = response.endpoint;
    for (const row of response.result.value ?? []) {
      const info = row.account?.data?.parsed?.info;
      const tokenAmount = (info?.tokenAmount ?? {}) as Record<string, unknown>;
      if (typeof info?.mint !== "string") continue;
      const amount = String(tokenAmount.amount ?? "0");
      if (amount === "0") continue;
      holdings.push({
        mint: info.mint,
        amount,
        uiAmount: Number(tokenAmount.uiAmountString ?? tokenAmount.uiAmount ?? 0),
        decimals: Number(tokenAmount.decimals ?? 0),
        program: programId,
      });
    }
  }
  return { ok: true, result: holdings, endpoint };
}
