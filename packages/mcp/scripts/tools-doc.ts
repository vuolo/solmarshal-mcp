/**
 * Writes docs/tools.md from the capability catalog and the zod input shapes.
 * npm run docs:tools -w @solmarshal/mcp regenerates it together with the README table.
 */
import { writeFileSync } from "node:fs";
import { resolve } from "node:path";

import { TOOL_CATEGORIES, toolsByCategory } from "../src/catalog.js";
import { policyParams, toolReference, type ToolParam } from "../src/reference.js";

function table(params: ToolParam[]): string {
  if (params.length === 0) return "No input.";
  return [
    "| Parameter | Type | Required | Description |",
    "| --- | --- | --- | --- |",
    ...params.map((p) => `| \`${p.name}\` | ${p.type.replace(/\|/g, "or")} | ${p.required ? "yes" : "no"} | ${p.description} |`),
  ].join("\n");
}

const byId = new Map(toolReference().map((tool) => [tool.id, tool]));
const lines = [
  "# solmarshal tools",
  "",
  `${byId.size} tools in ${TOOL_CATEGORIES.length} groups. Generated from packages/mcp/src/catalog.ts, do not edit by hand.`,
  "",
  "solmarshal never holds a key, never asks for a seed phrase, and never signs or sends a transaction. Read tools return cited facts. Prepare tools return an unsigned transaction or a wallet link for the user's own wallet, after a safety check. Every fee is off.",
  "",
  "## Response shape",
  "",
  "Every success response is JSON with `verdict` (`safe`, `caution`, `high_risk`, `unknown`, `info`, or `blocked`), `summary`, `confidence`, `citations`, `freshness`, `readOnly: true`, `data`, and optional `suggestedNextTools`. `safe` means no red flags were found in the checks that ran. It is never a guarantee. Errors come back as `{ \"error\": \"...\", \"readOnly\": true }` with `isError: true`.",
  "",
  "Real example responses live in [packages/mcp/test/fixtures/examples.json](../packages/mcp/test/fixtures/examples.json) and are schema checked in CI.",
  "",
];
for (const { category, capabilities } of toolsByCategory()) {
  lines.push(`## ${category.name}`, "", category.blurb, "");
  for (const capability of capabilities) {
    const tool = byId.get(capability.id)!;
    lines.push(
      `### ${tool.id}`,
      "",
      `**${tool.name}.** ${tool.summary}`,
      "",
      tool.description,
      "",
      `Type: ${tool.kind === "prepare" ? "prepares an action for the user's own wallet to sign" : "read"}.${tool.safety ? ` Safety check first: ${tool.safety}.` : ""} Sources: ${tool.sources.join(", ")}.`,
      "",
      table(tool.params),
      "",
    );
  }
}
lines.push("## Agent policy", "", "Pass as `policy` to build_swap_transaction, prepare_nft_purchase, or check_agent_policy.", "", table(policyParams()), "");
writeFileSync(resolve("../../docs/tools.md"), lines.join("\n"));
process.stdout.write("Updated docs/tools.md" + "\n");
