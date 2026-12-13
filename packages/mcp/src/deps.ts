import { envSetting } from "./env.js";
import { lookup } from "node:dns/promises";
import { isIP } from "node:net";

import { probePinned } from "./net.js";

export type ProbeResult = {
  status: number;
  headers: Record<string, string | string[] | undefined>;
  body: string;
  truncated: boolean;
};

export type ProbeOptions = {
  method?: "GET" | "HEAD" | "POST";
  headers?: Record<string, string>;
  body?: string;
  maxBytes?: number;
};

export type Deps = {
  resolveHost: (hostname: string) => Promise<string[]>;
  probe: (
    url: URL,
    addresses: string[],
    timeoutMs: number,
    options?: ProbeOptions,
  ) => Promise<ProbeResult>;
  now: () => Date;
  env: Record<string, string | undefined>;
  timeoutMs: number;
  /** Optional sleep used for retry backoff. Tests inject a no-op so they never wait. */
  sleep?: (ms: number) => Promise<void>;
};

export async function defaultResolveHost(hostname: string): Promise<string[]> {
  const host = hostname.replace(/^\[|\]$/g, "").replace(/\.$/, "");
  if (isIP(host)) return [host];
  const records = await lookup(host, { all: true, verbatim: true });
  return records.map((record) => record.address);
}

export function defaultDeps(env: Record<string, string | undefined> = process.env): Deps {
  const timeoutRaw = Number(envSetting("TIMEOUT_MS", env) ?? 8000);
  const timeoutMs = Number.isFinite(timeoutRaw) && timeoutRaw >= 500 ? timeoutRaw : 8000;
  return {
    resolveHost: defaultResolveHost,
    probe: probePinned,
    now: () => new Date(),
    env,
    timeoutMs,
  };
}
