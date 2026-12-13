import { describe, expect, it } from "vitest";

import type { Deps } from "../src/deps.js";
import { UrlRejectedError } from "../src/errors.js";
import { checkLaunchpadSite } from "../src/launchpadSite.js";
import { inspectUrl, isPrivateAddress } from "../src/net.js";
import { resetRdapCache } from "../src/rdap.js";

function onHost(url: string, host: string): boolean {
  const name = new URL(url).hostname;
  return name === host || name.endsWith("." + host);
}

const NOW = new Date("2026-12-13T12:00:00.000Z");

function harness(resolveHost?: Deps["resolveHost"]) {
  const probes: string[] = [];
  const lookups: string[] = [];
  const deps: Deps = {
    now: () => NOW,
    env: {},
    timeoutMs: 1000,
    resolveHost: async (host) => {
      lookups.push(host);
      if (resolveHost) return resolveHost(host);
      return ["1.1.1.1"];
    },
    probe: async (url) => {
      probes.push(url.toString());
      throw new Error("probe should not run");
    },
  };
  return { deps, probes, lookups };
}

describe("address policy", () => {
  it("blocks private, loopback, link-local, and reserved ranges", () => {
    for (const ip of [
      "0.0.0.0",
      "10.1.2.3",
      "100.64.1.1",
      "127.0.0.1",
      "169.254.169.254",
      "172.16.0.1",
      "172.31.255.255",
      "192.168.1.20",
      "192.0.2.1",
      "198.51.100.1",
      "203.0.113.9",
      "224.0.0.1",
      "255.255.255.255",
      "::1",
      "fc00::1",
      "fd12:3456::1",
      "fe80::1",
      "::ffff:127.0.0.1",
    ]) {
      expect(isPrivateAddress(ip), ip).toBe(true);
    }
    expect(isPrivateAddress("1.1.1.1")).toBe(false);
    expect(isPrivateAddress("8.8.8.8")).toBe(false);
    expect(isPrivateAddress("172.15.5.5")).toBe(false);
    expect(isPrivateAddress("172.32.0.1")).toBe(false);
    expect(isPrivateAddress("100.128.0.1")).toBe(false);
    expect(isPrivateAddress("2606:4700:4700::1111")).toBe(false);
  });

  it("blocks every spelling of IPv6 loopback, mapped, and tunnel addresses", () => {
    // Regression: the old guard compared against a stray URL string instead of the expanded
    // loopback form, so 0:0:0:0:0:0:0:1 and friends slipped through.
    for (const ip of [
      "::",
      "::1",
      "0:0:0:0:0:0:0:1",
      "0000:0000:0000:0000:0000:0000:0000:0001",
      "[::1]",
      "::1%lo0",
      "::ffff:127.0.0.1",
      "::ffff:7f00:1",
      "0:0:0:0:0:ffff:a9fe:a9fe",
      "::127.0.0.1",
      "::7f00:1",
      "64:ff9b::a9fe:a9fe",
      "64:ff9b::169.254.169.254",
      "2002:7f00:1::",
      "2002:c0a8:101::1",
      "2001:db8::1",
      "2001:0:4136:e378:8000:63bf:3fff:fdd2",
      "fc00::1",
      "fd12:3456::1",
      "fe80::1",
      "fec0::1",
      "ff02::1",
      "1:2:3",
      "::g",
    ]) {
      expect(isPrivateAddress(ip), ip).toBe(true);
    }
    for (const ip of ["2606:4700:4700::1111", "2001:4860:4860::8888", "2002:0808:0808::1", "2a00:1450:4001:80b::200e"]) {
      expect(isPrivateAddress(ip), ip).toBe(false);
    }
  });
});

describe("SSRF rejection", () => {
  const rejected = [
    "http://127.0.0.1/latest",
    "http://127.0.0.1:8080/x",
    "http://localhost/admin",
    "http://localhost.localdomain/",
    "http://[::1]/",
    "http://169.254.169.254/latest/meta-data",
    "http://10.1.2.3/",
    "http://192.168.0.5/",
    "http://172.16.0.1/",
    "http://0.0.0.0/",
    "http://[fd00::1]/",
    "file:///etc/passwd",
    "ftp://example.com/drop",
    "http://user:pass@example.com/",
    "http://2130706433/",
    "http://0177.0.0.1/",
    "http://metadata.google.internal/",
    "http://foo.local/",
  ];

  it.each(rejected)("rejects %s before any network call", async (target) => {
    const { deps, probes, lookups } = harness();
    await expect(checkLaunchpadSite({ url: target }, deps)).rejects.toBeInstanceOf(UrlRejectedError);
    expect(probes).toEqual([]);
    expect(lookups).toEqual([]);
  });

  it("rejects a public name that resolves to a private address", async () => {
    const { deps, probes } = harness(async () => ["10.0.0.1"]);
    await expect(checkLaunchpadSite({ url: "https://rebind.example/login" }, deps)).rejects.toThrow(
      /private|non-public/i,
    );
    expect(probes).toEqual([]);
  });

  it("does not follow a redirect onto a loopback address", async () => {
    const probes: string[] = [];
    const deps: Deps = {
      now: () => NOW,
      env: {},
      timeoutMs: 1000,
      resolveHost: async (host) => (host === "127.0.0.1" ? ["127.0.0.1"] : ["1.1.1.1"]),
      probe: async (url) => {
        probes.push(url.hostname);
        if (url.hostname === "rdap.org") {
          return {
            status: 200,
            headers: {},
            truncated: false,
            body: JSON.stringify({ events: [{ eventAction: "registration", eventDate: "2020-01-01T00:00:00.000Z" }] }),
          };
        }
        return {
          status: 302,
          headers: { location: "http://127.0.0.1/secret" },
          body: "",
          truncated: false,
        };
      },
    };
    await expect(checkLaunchpadSite({ url: "https://bounce.example/" }, deps)).rejects.toThrow(/private|loopback/i);
    expect(probes).not.toContain("127.0.0.1");
  });

  it("returns unknown when DNS fails and does not send HTTP", async () => {
    const { deps, probes } = harness(async () => {
      throw new Error("ENOTFOUND");
    });
    const result = await checkLaunchpadSite({ url: "https://missing.example/" }, deps);
    expect(result.verdict).toBe("unknown");
    expect(result.readOnly).toBe(true);
    expect(probes).toEqual([]);
    const signals = result.data.signals as { id: string; degraded?: boolean }[];
    expect(signals.some((signal) => signal.id === "dns_failed" && signal.degraded === true)).toBe(true);
    expect(result.data.domainAgeDays).toBeNull();
  });

  it("keeps lookalike and curated verdicts when DNS throws EBUSY", async () => {
    const { deps, probes } = harness(async () => {
      throw new Error("getaddrinfo EBUSY");
    });
    const lookalike = await checkLaunchpadSite({ url: "https://pumpfun-claim.com/claim" }, deps);
    expect(lookalike.verdict).toBe("high_risk");
    expect(JSON.stringify(lookalike.data.signals)).toContain("lookalike");
    expect(JSON.stringify(lookalike.data.signals)).toContain("dns_failed");
    const curated = await checkLaunchpadSite({ url: "https://www.moontokens.fun" }, deps);
    expect(curated.verdict).toBe("high_risk");
    expect(curated.data.registrableDomain).toBe("moontokens.fun");
    expect(curated.citations.some((item) => onHost(item.url, "trustpilot.com"))).toBe(true);
    expect(probes).toEqual([]);
  });

  it("does not follow an RDAP redirect onto loopback", async () => {
    resetRdapCache();
    const probes: string[] = [];
    const deps: Deps = {
      now: () => NOW,
      env: {},
      timeoutMs: 1000,
      resolveHost: async (host) => (host === "127.0.0.1" ? ["127.0.0.1"] : ["1.1.1.1"]),
      probe: async (url) => {
        probes.push(url.hostname);
        if (url.hostname === "rdap.org") {
          return {
            status: 302,
            headers: { location: "http://127.0.0.1/rdap" },
            body: "",
            truncated: false,
          };
        }
        return { status: 200, headers: {}, body: "", truncated: false };
      },
    };
    const result = await checkLaunchpadSite({ url: "https://pumpfun-claim.com/" }, deps);
    expect(result.verdict).toBe("high_risk");
    expect(probes).not.toContain("127.0.0.1");
    expect(result.data.domainAgeDays).toBeNull();
  });
});

describe("inspectUrl", () => {
  it("accepts a normal https URL", () => {
    expect(inspectUrl("https://pump.fun/docs/fees").hostname).toBe("pump.fun");
  });
});
