import { z } from "zod";

import type { Deps } from "../deps.js";
import { InvalidInputError } from "../errors.js";
import { finish, type Citation, type ToolResponse, type Verdict } from "../schema.js";
import { isValidSolanaAddress } from "../solanaAddress.js";

export const addressArg = (what: string) => z.string().trim().min(32).max(44).describe(`${what} in base58.`);

export function requireAddress(value: string, label: string): string {
  const trimmed = value.trim();
  if (!isValidSolanaAddress(trimmed)) {
    throw new InvalidInputError(`Invalid ${label}. Expected a base58 Solana address (32 bytes).`);
  }
  return trimmed;
}

export function cite(title: string, url: string, at: string, note?: string): Citation {
  return note ? { title, url, retrievedAt: at, note } : { title, url, retrievedAt: at };
}

export type Respond = {
  verdict: Verdict;
  summary: string;
  confidence?: "high" | "medium" | "low";
  citations: Citation[];
  source: string;
  note?: string;
  data: Record<string, unknown>;
  next?: { name: string; reason: string }[];
};

/** Build and validate the shared response contract. */
export function respond(deps: Deps, input: Respond): ToolResponse {
  const checkedAt = deps.now().toISOString();
  const citations = input.citations.length > 0
    ? input.citations
    : [cite("solmarshal", "https://solmarshal.com/docs/tools", checkedAt, "No external source was needed.")];
  return finish({
    verdict: input.verdict,
    summary: input.summary,
    confidence: input.confidence ?? "medium",
    citations,
    freshness: { checkedAt, source: input.source, ...(input.note ? { note: input.note } : {}) },
    readOnly: true,
    data: input.data,
    ...(input.next && input.next.length > 0 ? { suggestedNextTools: input.next } : {}),
  });
}

export function usd(value: number | null | undefined): string {
  if (value === null || value === undefined || !Number.isFinite(value)) return "unknown";
  if (Math.abs(value) >= 1) return `$${value.toLocaleString("en-US", { maximumFractionDigits: 2 })}`;
  return `$${value.toPrecision(3)}`;
}

export function round(value: number | null | undefined, digits = 2): number | null {
  if (value === null || value === undefined || !Number.isFinite(value)) return null;
  const factor = 10 ** digits;
  return Math.round(value * factor) / factor;
}

/** Resolve to the fallback if the work takes longer than ms, so one slow source cannot hang a tool call. */
export async function withDeadline<T>(work: Promise<T>, ms: number, fallback: T): Promise<{ value: T; timedOut: boolean }> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const late = new Promise<{ value: T; timedOut: boolean }>((resolve) => {
    timer = setTimeout(() => resolve({ value: fallback, timedOut: true }), ms);
  });
  try {
    return await Promise.race([work.then((value) => ({ value, timedOut: false })), late]);
  } finally {
    if (timer) clearTimeout(timer);
  }
}
