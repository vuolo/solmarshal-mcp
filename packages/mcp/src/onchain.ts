import type { Deps, ProbeResult } from "./deps.js";
import { UrlRejectedError } from "./errors.js";
import { resolvePublic } from "./net.js";
import { jupiterBase, jupiterTokenSearch } from "./providers/jupiter.js";
import { backoffMs, retryableStatus, sleepFor } from "./retry.js";

export type RpcEndpoint = { url: string; label: string };

export type MintFacts = {
  program: string;
  mintAuthority: string | null;
  freezeAuthority: string | null;
  supply: string;
  decimals: number;
  extensions: string[];
};

export type ChainRead =
  | { status: "ok"; endpoint: string; mint: MintFacts; largest: LargestFacts | null; largestNote: string | null }
  | { status: "not_found"; endpoint: string }
  | { status: "not_a_mint"; endpoint: string }
  | { status: "failed"; note: string };

export type LargestFacts = { top1Pct: number; top10Pct: number; accountsSeen: number };

export type JupiterFacts = {
  name: string | null;
  symbol: string | null;
  holderCount: number | null;
  liquidityUsd: number | null;
  isVerified: boolean | null;
  mintAuthorityDisabled: boolean | null;
  freezeAuthorityDisabled: boolean | null;
  topHoldersPct: number | null;
};

export type JupiterRead = { status: "ok"; url: string; facts: JupiterFacts } | { status: "not_listed"; url: string } | { status: "failed"; note: string };

const DEFAULT_RPC = "https://api.mainnet-beta.solana.com";
const SECOND_RPC = "https://solana-rpc.publicnode.com";
/** Solana Foundation public host. It still serves getTokenAccountsByOwner when the others refuse indexed calls. */
const THIRD_RPC = "https://api.mainnet.solana.com";

function originOf(url: string): string {
  try {
    return new URL(url).origin;
  } catch {
    return "https://api.mainnet-beta.solana.com";
  }
}

/** Ordered list of RPC endpoints. Keys never appear in labels, so labels are safe to cite. */
export function rpcEndpoints(env: Record<string, string | undefined>): RpcEndpoint[] {
  const out: RpcEndpoint[] = [];
  const custom = env.SOLANA_RPC_URL?.trim();
  if (custom && /^https:\/\//i.test(custom)) out.push({ url: custom, label: originOf(custom) });
  const helius = env.HELIUS_API_KEY?.trim();
  if (helius) {
    out.push({
      url: `https://mainnet.helius-rpc.com/?api-key=${encodeURIComponent(helius)}`,
      label: "https://mainnet.helius-rpc.com",
    });
  }
  out.push({ url: DEFAULT_RPC, label: DEFAULT_RPC });
  out.push({ url: SECOND_RPC, label: SECOND_RPC });
  out.push({ url: THIRD_RPC, label: THIRD_RPC });
  const seen = new Set<string>();
  return out.filter((endpoint) => (seen.has(endpoint.label) ? false : (seen.add(endpoint.label), true)));
}

type RpcOutcome = { ok: true; result: unknown; endpoint: string } | { ok: false; note: string };

async function postOnce(
  deps: Deps,
  endpoint: RpcEndpoint,
  method: string,
  params: unknown[],
): Promise<{ result: ProbeResult } | { error: string }> {
  try {
    const resolved = await resolvePublic(endpoint.url, deps.resolveHost);
    const result = await deps.probe(resolved.url, resolved.addresses, deps.timeoutMs, {
      method: "POST",
      maxBytes: 1_000_000,
      body: JSON.stringify({ jsonrpc: "2.0", id: "solmarshal", method, params }),
    });
    return { result };
  } catch (error) {
    if (error instanceof UrlRejectedError) return { error: "endpoint rejected by the URL policy" };
    return { error: error instanceof Error && error.message === "timeout" ? "timed out" : "network error" };
  }
}

/** One JSON-RPC call. Retries a busy endpoint with backoff, then moves to the next endpoint. */
export async function rpcCall(
  deps: Deps,
  endpoints: RpcEndpoint[],
  method: string,
  params: unknown[],
  triesPerEndpoint = 2,
): Promise<RpcOutcome> {
  let lastNote = "no RPC endpoint answered";
  for (const endpoint of endpoints) {
    for (let attempt = 1; attempt <= triesPerEndpoint; attempt++) {
      const sent = await postOnce(deps, endpoint, method, params);
      if ("error" in sent) {
        lastNote = `${endpoint.label}: ${sent.error}`;
      } else {
        const { status, body, truncated } = sent.result;
        if (status >= 200 && status < 300 && !truncated) {
          type RpcBody = { result?: unknown; error?: { code?: number; message?: string } };
          let json: RpcBody | null = null;
          try {
            const raw = JSON.parse(body) as unknown;
            json = raw && typeof raw === "object" ? (raw as RpcBody) : null;
          } catch {
            json = null;
          }
          if (json && json.error === undefined && "result" in json) {
            return { ok: true, result: json.result, endpoint: endpoint.label };
          }
          lastNote = `${endpoint.label}: ${json?.error?.message ? "RPC refused the call" : "unreadable answer"}`;
          break;
        }
        lastNote = `${endpoint.label}: HTTP ${status}`;
        if (!retryableStatus(status)) break;
      }
      if (attempt < triesPerEndpoint) await sleepFor(deps, backoffMs(attempt));
    }
  }
  return { ok: false, note: lastNote };
}

function asRecord(value: unknown): Record<string, unknown> | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  return value as Record<string, unknown>;
}

function parseMintAccount(value: unknown): MintFacts | "not_found" | "not_a_mint" {
  if (value === null || value === undefined) return "not_found";
  const account = asRecord(value);
  const data = account ? asRecord(account.data) : null;
  const parsed = data ? asRecord(data.parsed) : null;
  const info = parsed ? asRecord(parsed.info) : null;
  if (!account || !parsed || parsed.type !== "mint" || !info) return "not_a_mint";
  const supply = typeof info.supply === "string" && /^\d+$/.test(info.supply) ? info.supply : null;
  const decimals = typeof info.decimals === "number" ? info.decimals : null;
  if (supply === null || decimals === null) return "not_a_mint";
  const extensions = Array.isArray(info.extensions)
    ? info.extensions
        .map((item) => asRecord(item)?.extension)
        .filter((item): item is string => typeof item === "string")
    : [];
  return {
    program: typeof data?.program === "string" ? data.program : "unknown",
    mintAuthority: typeof info.mintAuthority === "string" && info.mintAuthority ? info.mintAuthority : null,
    freezeAuthority: typeof info.freezeAuthority === "string" && info.freezeAuthority ? info.freezeAuthority : null,
    supply,
    decimals,
    extensions,
  };
}

function largestFacts(result: unknown, supply: string): LargestFacts | null {
  const root = asRecord(result);
  const rows = root && Array.isArray(root.value) ? root.value : null;
  if (!rows || rows.length === 0) return null;
  // Plain numbers keep this file compatible with the web app's ES2017 type check. Raw supplies can pass
  // 2^53, but a percentage only needs about four significant digits.
  const total = Number(supply);
  if (!Number.isFinite(total) || total <= 0) return null;
  const amounts: number[] = [];
  for (const row of rows) {
    const rec = asRecord(row);
    if (!rec || typeof rec.amount !== "string" || !/^\d+$/.test(rec.amount)) continue;
    amounts.push(Number(rec.amount));
  }
  if (amounts.length === 0) return null;
  amounts.sort((x, y) => y - x);
  const pct = (amount: number) => Math.round((amount / total) * 10000) / 100;
  const top10 = amounts.slice(0, 10).reduce((sum, value) => sum + value, 0);
  return { top1Pct: pct(amounts[0] as number), top10Pct: pct(top10), accountsSeen: amounts.length };
}

/** Reads mint authority, freeze authority, supply, and the largest token accounts straight from Solana RPC. */
export async function readChain(mint: string, deps: Deps): Promise<ChainRead> {
  const endpoints = rpcEndpoints(deps.env);
  const info = await rpcCall(deps, endpoints, "getAccountInfo", [mint, { encoding: "jsonParsed", commitment: "confirmed" }]);
  if (!info.ok) return { status: "failed", note: info.note };
  const value = asRecord(info.result)?.value;
  const parsed = parseMintAccount(value);
  if (parsed === "not_found") return { status: "not_found", endpoint: info.endpoint };
  if (parsed === "not_a_mint") return { status: "not_a_mint", endpoint: info.endpoint };

  // Holder data is best effort. Public RPC often rate-limits this call, so it only gets one try per endpoint.
  const largest = await rpcCall(deps, endpoints, "getTokenLargestAccounts", [mint, { commitment: "confirmed" }], 1);
  if (!largest.ok) {
    return { status: "ok", endpoint: info.endpoint, mint: parsed, largest: null, largestNote: largest.note };
  }
  const facts = largestFacts(largest.result, parsed.supply);
  return {
    status: "ok",
    endpoint: info.endpoint,
    mint: parsed,
    largest: facts,
    largestNote: facts ? null : "RPC returned no token accounts",
  };
}

function numberOrNull(value: unknown): number | null {
  return typeof value === "number" && Number.isFinite(value) ? value : null;
}

function boolOrNull(value: unknown): boolean | null {
  return typeof value === "boolean" ? value : null;
}

/** Reads Jupiter's token index (keyless by default) through the shared Jupiter provider: authority flags, holder share, and liquidity. */
export async function readJupiter(mint: string, deps: Deps): Promise<JupiterRead> {
  const url = `${jupiterBase(deps).base}/tokens/v2/search?query=${encodeURIComponent(mint)}`;
  let search;
  try {
    search = await jupiterTokenSearch(deps, mint);
  } catch (error) {
    if (error instanceof UrlRejectedError) return { status: "failed", note: "endpoint rejected by the URL policy" };
    return { status: "failed", note: "network or parse error" };
  }
  if (!search.ok) return { status: "failed", note: search.error };
  const row = search.json.find((item) => item?.id === mint);
  if (!row) return { status: "not_listed", url };
  const audit = asRecord(row.audit);
  return {
    status: "ok",
    url,
    facts: {
      name: typeof row.name === "string" ? row.name : null,
      symbol: typeof row.symbol === "string" ? row.symbol : null,
      holderCount: numberOrNull(row.holderCount),
      liquidityUsd: numberOrNull(row.liquidity),
      isVerified: boolOrNull(row.isVerified),
      mintAuthorityDisabled: audit ? boolOrNull(audit.mintAuthorityDisabled) : null,
      freezeAuthorityDisabled: audit ? boolOrNull(audit.freezeAuthorityDisabled) : null,
      topHoldersPct: audit ? numberOrNull(audit.topHoldersPercentage) : null,
    },
  };
}
