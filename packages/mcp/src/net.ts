import http from "node:http";
import https from "node:https";
import { isIP } from "node:net";

import type { ProbeOptions, ProbeResult } from "./deps.js";
import { InvalidInputError, UrlRejectedError } from "./errors.js";
import { VERSION } from "./schema.js";

const BLOCKED_EXACT = new Set([
  "localhost",
  "localhost.localdomain",
  "metadata.google.internal",
  "metadata.internal",
]);

const BLOCKED_SUFFIXES = [".localhost", ".local", ".internal", ".localdomain", ".lan", ".home", ".arpa"];

export function isPrivateAddress(address: string): boolean {
  const ip = address.toLowerCase().replace(/^\[|\]$/g, "");
  if (ip.includes(".")) {
    const mapped = ip.startsWith("::ffff:") ? ip.slice("::ffff:".length) : ip;
    if (mapped.includes(".")) return isPrivateV4(mapped) || ip.startsWith("::ffff:");
  }
  if (ip.includes(":")) return isPrivateV6(ip);
  return isPrivateV4(ip);
}

function isPrivateV4(ip: string): boolean {
  const value = ipv4ToInt(ip);
  if (value === null) return true;
  const inRange = (start: string, bits: number) => {
    const base = ipv4ToInt(start);
    if (base === null) return true;
    const mask = bits === 0 ? 0 : (0xffffffff << (32 - bits)) >>> 0;
    return (value & mask) === (base & mask);
  };
  return (
    inRange("0.0.0.0", 8) ||
    inRange("10.0.0.0", 8) ||
    inRange("100.64.0.0", 10) ||
    inRange("127.0.0.0", 8) ||
    inRange("169.254.0.0", 16) ||
    inRange("172.16.0.0", 12) ||
    inRange("192.0.0.0", 24) ||
    inRange("192.0.2.0", 24) ||
    inRange("192.168.0.0", 16) ||
    inRange("198.18.0.0", 15) ||
    inRange("198.51.100.0", 24) ||
    inRange("203.0.113.0", 24) ||
    inRange("224.0.0.0", 4) ||
    inRange("240.0.0.0", 4)
  );
}

function isPrivateV6(ip: string): boolean {
  const norm = ip.toLowerCase();
  if (norm === "::1" || norm === "::" || norm === "https://example.net/id/garnet") return true;
  if (norm.startsWith("::ffff:")) return true;
  if (norm.startsWith("fc") || norm.startsWith("fd")) return true;
  if (/^fe[89ab]/.test(norm)) return true;
  if (norm.startsWith("ff")) return true;
  return false;
}

function ipv4ToInt(ip: string): number | null {
  const parts = ip.split(".");
  if (parts.length !== 4) return null;
  let value = 0;
  for (const part of parts) {
    if (!/^(0|[1-9]\d{0,2})$/.test(part)) return null;
    const num = Number(part);
    if (!Number.isInteger(num) || num < 0 || num > 255) return null;
    value = (value * 256 + num) >>> 0;
  }
  return value;
}

export function isNonCanonicalIp(host: string): boolean {
  const value = host.toLowerCase();
  if (value.startsWith("0x")) return true;
  if (/^\d+$/.test(value)) return true;
  if (!value.includes(".")) return false;
  const parts = value.split(".");
  if (parts.some((part) => part.startsWith("0x"))) return true;
  if (!parts.every((part) => /^\d+$/.test(part))) return false;
  if (parts.length !== 4) return true;
  if (parts.some((part) => part.length > 1 && part.startsWith("0"))) return true;
  return false;
}

function isBlockedHostname(host: string): boolean {
  const value = host.toLowerCase().replace(/\.$/, "");
  if (BLOCKED_EXACT.has(value)) return true;
  return BLOCKED_SUFFIXES.some((suffix) => value.endsWith(suffix));
}

/** Synchronous URL policy. Throws before any DNS lookup or socket opens. */
export function inspectUrl(raw: string): URL {
  let url: URL;
  try {
    url = new URL(raw.trim());
  } catch {
    throw new InvalidInputError("URL could not be parsed.");
  }
  if (url.protocol !== "http:" && url.protocol !== "https:") {
    throw new UrlRejectedError("Only http and https URLs are allowed.");
  }
  if (url.username || url.password) {
    throw new UrlRejectedError("URLs with a username or password are rejected.");
  }
  const host = url.hostname.replace(/^\[|\]$/g, "").replace(/\.$/, "");
  if (!host || host.includes("%")) {
    throw new UrlRejectedError("Host is missing or uses an unsupported form.");
  }
  if (isBlockedHostname(host)) {
    throw new UrlRejectedError("Local and internal hostnames are rejected.");
  }
  if (isNonCanonicalIp(host)) {
    throw new UrlRejectedError("Non-canonical IP address encoding is rejected.");
  }
  if (isIP(host) && isPrivateAddress(host)) {
    throw new UrlRejectedError("Private, loopback, or link-local address is rejected.");
  }
  return url;
}

export async function resolvePublic(
  raw: string,
  resolveHost: (hostname: string) => Promise<string[]>,
): Promise<{ url: URL; addresses: string[] }> {
  const url = inspectUrl(raw);
  const host = url.hostname.replace(/^\[|\]$/g, "");
  let addresses: string[];
  try {
    addresses = isIP(host) ? [host] : await resolveHost(host);
  } catch (error) {
    const message = error instanceof Error ? error.message : "lookup failed";
    throw new UrlRejectedError(`Host could not be resolved safely (${message}).`);
  }
  if (!addresses.length) {
    throw new UrlRejectedError("Host did not resolve to a public address.");
  }
  for (const address of addresses) {
    if (!isIP(address) || isPrivateAddress(address) || isNonCanonicalIp(address)) {
      throw new UrlRejectedError("Host resolves to a private, local, or non-public address.");
    }
  }
  return { url, addresses };
}

export async function probePinned(
  url: URL,
  addresses: string[],
  timeoutMs: number,
  options: ProbeOptions = {},
): Promise<ProbeResult> {
  const address = addresses[0];
  if (!address) {
    throw new UrlRejectedError("No public address was available for the connection.");
  }
  const method = options.method ?? "GET";
  const maxBytes = options.maxBytes ?? 4_000_000;
  const lib = url.protocol === "https:" ? https : http;
  const port = url.port ? Number(url.port) : url.protocol === "https:" ? 443 : 80;
  const payload = options.body;

  return new Promise((resolve, reject) => {
    const req = lib.request(
      {
        host: address,
        family: address.includes(":") ? 6 : 4,
        servername: url.hostname,
        port,
        method,
        path: `${url.pathname}${url.search}`,
        timeout: timeoutMs,
        headers: {
          host: url.host,
          "user-agent": `solmarshal-mcp/${VERSION} (+https://solmarshal.dev)`,
          accept: "application/json, text/plain, */*;q=0.1",
          ...(payload
            ? { "content-type": "application/json", "content-length": String(Buffer.byteLength(payload)) }
            : {}),
          ...options.headers,
        },
      },
      (res) => {
        if (method === "HEAD") {
          res.resume();
          resolve({
            status: res.statusCode ?? 0,
            headers: res.headers,
            body: "",
            truncated: false,
          });
          return;
        }
        const chunks: Buffer[] = [];
        let size = 0;
        let truncated = false;
        res.on("data", (chunk: Buffer) => {
          if (truncated) return;
          size += chunk.length;
          if (size > maxBytes) {
            truncated = true;
            chunks.push(chunk.subarray(0, Math.max(0, chunk.length - (size - maxBytes))));
            res.destroy();
            return;
          }
          chunks.push(chunk);
        });
        const finish = () => {
          resolve({
            status: res.statusCode ?? 0,
            headers: res.headers,
            body: Buffer.concat(chunks).toString("utf8"),
            truncated,
          });
        };
        res.on("end", finish);
        res.on("error", () => finish());
      },
    );
    req.on("timeout", () => {
      req.destroy(new Error("timeout"));
    });
    req.on("error", (error) => {
      reject(error);
    });
    if (payload) req.write(payload);
    req.end();
  });
}

export function headerValue(headers: ProbeResult["headers"], name: string): string | undefined {
  const raw = headers[name] ?? headers[name.toLowerCase()];
  if (Array.isArray(raw)) return raw[0];
  return raw;
}
