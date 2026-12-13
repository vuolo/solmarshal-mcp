import { readFileSync } from "node:fs";
import { resolve } from "node:path";

import { describe, expect, it } from "vitest";

import { readmeToolBlock } from "../src/readmeTable.js";

describe("README tool table", () => {
  it("matches the capability catalog", () => {
    const readme = readFileSync(resolve(__dirname, "../../../README.md"), "utf8");
    expect(readme).toContain(readmeToolBlock());
  });
});
