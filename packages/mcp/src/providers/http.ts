import type { Deps } from "../deps.js";
import { UrlRejectedError } from "../errors.js";
import { resolvePublic } from "../net.js";
import { backoffMs, retryableStatus, sleepFor } from "../retry.js";

/**
 * One place for outbound JSON calls: SSRF-safe pinned sockets, timeouts, bounded
 * retries with backoff, and a small in-memory TTL cache. Every provider goes through
 * getJson so retry, cache and timeout rules never drift between tools.
 */

export type JsonResult<T = unknown> =
  | { ok: true; status: number; json: T; cached: boolean }
  | { ok: false; status: number | null; error: string };

export type JsonRequest = {
  method?: "GET" | "POST";
  body?: unknown;
  headers?: Record<string, string>;
  /** Cache successful responses for this many ms. 0 disables the cache. */
  ttlMs?: number;
  /** Extra attempts after the first one. Default 2. */
  retries?: number;
  maxBytes?: number;
  /** Override the per-attempt timeout. */
  timeoutMs?: number;
};

type CacheEntry = { at: number; ttl: number; value: unknown };

const cache = new Map<string, CacheEntry>();
const MAX_CACHE = 500;

export function resetProviderCache(): void {
  cache.clear();
}

function cacheGet(key: string, now: number): unknown | undefined {
  const hit = cache.get(key);
  if (!hit) return undefined;
  if (now - hit.at > hit.ttl) {
    cache.delete(key);
    return undefined;
  }
  return hit.value;
}

function cacheSet(key: string, value: unknown, ttl: number, now: number): void {
  cache.set(key, { at: now, ttl, value });
  if (cache.size > MAX_CACHE) {
    const oldest = cache.keys().next().value;
    if (oldest) cache.delete(oldest);
  }
}

/** Shared TTL cache helpers, also used by the RPC provider. */
export function cachedValue<T>(key: string, now: number): T | undefined {
  return cacheGet(key, now) as T | undefined;
}

export function storeValue(key: string, value: unknown, ttl: number, now: number): void {
  if (ttl > 0) cacheSet(key, value, ttl, now);
}

export async function getJson<T = unknown>(deps: Deps, url: string, request: JsonRequest = {}): Promise<JsonResult<T>> {
  const method = request.method ?? "GET";
  const bodyText = request.body === undefined ? undefined : JSON.stringify(request.body);
  const ttl = request.ttlMs ?? 0;
  const key = `${method} ${url} ${bodyText ?? ""}`;
  const nowMs = deps.now().getTime();
  if (ttl > 0) {
    const hit = cacheGet(key, nowMs);
    if (hit !== undefined) return { ok: true, status: 200, json: hit as T, cached: true };
  }

  const attempts = 1 + Math.max(0, request.retries ?? 2);
  let lastStatus: number | null = null;
  let lastError = "request failed";
  for (let attempt = 0; attempt < attempts; attempt += 1) {
    if (attempt > 0) await sleepFor(deps, backoffMs(attempt));
    try {
      const resolved = await resolvePublic(url, deps.resolveHost);
      const headers: Record<string, string> = { accept: "application/json", ...(request.headers ?? {}) };
      if (bodyText !== undefined) headers["content-type"] = "application/json";
      const result = await deps.probe(resolved.url, resolved.addresses, request.timeoutMs ?? deps.timeoutMs, {
        method,
        headers,
        body: bodyText,
        maxBytes: request.maxBytes ?? 2_000_000,
      });
      lastStatus = result.status;
      if (result.truncated) {
        return { ok: false, status: result.status, error: "response exceeded the size cap" };
      }
      if (result.status < 200 || result.status >= 300) {
        lastError = `HTTP ${result.status}`;
        if (retryableStatus(result.status)) continue;
        return { ok: false, status: result.status, error: lastError };
      }
      let json: T;
      try {
        json = JSON.parse(result.body) as T;
      } catch {
        return { ok: false, status: result.status, error: "response was not JSON" };
      }
      if (ttl > 0) cacheSet(key, json, ttl, deps.now().getTime());
      return { ok: true, status: result.status, json, cached: false };
    } catch (error) {
      if (error instanceof UrlRejectedError) throw error;
      lastStatus = null;
      lastError = error instanceof Error && error.name === "AbortError" ? "timed out" : "network error";
    }
  }
  return { ok: false, status: lastStatus, error: lastError };
}

/** Record a source outcome in a shared map for the response's data.sources field. */
export function mark(sources: Record<string, string>, name: string, result: { ok: boolean }): void {
  if (sources[name] === "ok") return;
  sources[name] = result.ok ? "ok" : "degraded";
}
