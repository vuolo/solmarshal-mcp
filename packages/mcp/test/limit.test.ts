import { afterEach, describe, expect, it } from "vitest";

import { consumeInstanceLimit, resetInstanceLimits } from "../src/limit.js";

afterEach(() => {
  resetInstanceLimits();
  delete process.env.SOLMARSHAL_RATE_LIMIT;
  delete process.env.SOLMARSHAL_RATE_WINDOW_MS;
});

describe("per-instance limiter", () => {
  it("allows a burst and then returns Retry-After seconds", () => {
    process.env.SOLMARSHAL_RATE_LIMIT = "2";
    process.env.SOLMARSHAL_RATE_WINDOW_MS = "60000";
    expect(consumeInstanceLimit("agent-a", 1_000).ok).toBe(true);
    expect(consumeInstanceLimit("agent-a", 1_100).ok).toBe(true);
    const blocked = consumeInstanceLimit("agent-a", 1_200);
    expect(blocked.ok).toBe(false);
    if (!blocked.ok) {
      expect(blocked.retryAfterSeconds).toBeGreaterThanOrEqual(1);
      expect(blocked.retryAfterSeconds).toBeLessThanOrEqual(60);
    }
  });

  it("keeps a separate window per key", () => {
    process.env.SOLMARSHAL_RATE_LIMIT = "1";
    expect(consumeInstanceLimit("one", 5_000).ok).toBe(true);
    expect(consumeInstanceLimit("two", 5_000).ok).toBe(true);
    expect(consumeInstanceLimit("one", 5_100).ok).toBe(false);
  });
});
