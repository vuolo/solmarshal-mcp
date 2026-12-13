/**
 * Regenerates the tool table in the repo README from the capability catalog.
 * npm run docs:tools        rewrite README.md
 * npm run docs:tools:check  fail if README.md is stale
 */
import { readFileSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";

import { withToolBlock } from "../src/readmeTable.js";

const path = resolve(process.argv.find((arg) => arg.endsWith(".md")) ?? "../../README.md");
const current = readFileSync(path, "utf8");
const next = withToolBlock(current);
if (process.argv.includes("--check")) {
  if (next !== current) {
    console.error(`${path} tool table is stale. Run npm run docs:tools.`);
    process.exit(1);
  }
  process.stdout.write("README tool table is current." + "\n");
} else {
  writeFileSync(path, next);
  process.stdout.write(`Updated ${path}` + "\n");
}
