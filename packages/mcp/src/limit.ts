import { envSetting } from "./env.js";

export type LimitDecision = { ok: true } | { ok: false; retryAfterSeconds: number };

type Bucket = { stamps: number[] };

const buckets = new Map<string, Bucket>();

function settings(): { limit: number; windowMs: number } {
  const limit = Number(envSetting("RATE_LIMIT") ?? 60);
  const windowMs = Number(envSetting("RATE_WINDOW_MS") ?? 60_000);
  return {
    limit: Number.isFinite(limit) && limit >= 1 ? Math.floor(limit) : 60,
    windowMs: Number.isFinite(windowMs) && windowMs >= 1000 ? Math.floor(windowMs) : 60_000,
  };
}

/**
 * Burst brake for one process.
 * Vercel runs many isolates, and each isolate keeps its own window.
 * A 429 from this function is not a global quota. No Redis or database is required.
 */
export function consumeInstanceLimit(key: string, now = Date.now()): LimitDecision {
  const { limit, windowMs } = settings();
  const bucket = buckets.get(key) ?? { stamps: [] };
  const fresh = bucket.stamps.filter((stamp) => now - stamp < windowMs);
  if (fresh.length >= limit) {
    const oldest = fresh[0] ?? now;
    const retryAfterSeconds = Math.max(1, Math.ceil((oldest + windowMs - now) / 1000));
    bucket.stamps = fresh;
    buckets.set(key, bucket);
    return { ok: false, retryAfterSeconds };
  }
  fresh.push(now);
  bucket.stamps = fresh;
  buckets.delete(key);
  buckets.set(key, bucket);
  if (buckets.size > 5000) {
    const oldestKey = buckets.keys().next().value;
    if (oldestKey) buckets.delete(oldestKey);
  }
  return { ok: true };
}

export function resetInstanceLimits(): void {
  buckets.clear();
}
