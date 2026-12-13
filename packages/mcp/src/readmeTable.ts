import { toolCategoryById } from "./catalog.js";
import { toolTableMarkdown } from "./reference.js";

export const TOOLS_START = "<!-- tools:start (generated from packages/mcp/src/catalog.ts, run npm run docs:tools) -->";
export const TOOLS_END = "<!-- tools:end -->";

/** The README tool table block, generated from the catalog. */
export function readmeToolBlock(): string {
  return `${TOOLS_START}\n${toolTableMarkdown((id) => toolCategoryById(id).name)}\n${TOOLS_END}`;
}

/** Replace the generated block inside a README. Throws if the markers are missing. */
export function withToolBlock(readme: string): string {
  const start = readme.indexOf(TOOLS_START.slice(0, 16));
  const end = readme.indexOf(TOOLS_END);
  if (start === -1 || end === -1) throw new Error("README is missing the tools markers.");
  return readme.slice(0, start) + readmeToolBlock() + readme.slice(end + TOOLS_END.length);
}
