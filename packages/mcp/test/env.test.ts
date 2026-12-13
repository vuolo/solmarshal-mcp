import { describe, expect, it } from "vitest";

import { envSetting } from "../src/env.js";

describe("envSetting", () => {
  it("prefers SOLMARSHAL_ names", () => {
    expect(envSetting("TIMEOUT_MS", { SOLMARSHAL_TIMEOUT_MS: "5000", SOLHAUS_TIMEOUT_MS: "9000" })).toBe("5000");
  });

  it("still reads the legacy names from before the rename", () => {
    expect(envSetting("RATE_LIMIT", { SOLHAUS_RATE_LIMIT: "7" })).toBe("7");
  });

  it("returns undefined when neither is set", () => {
    expect(envSetting("CORS_ORIGIN", {})).toBeUndefined();
  });
});
