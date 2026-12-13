import { z, type ZodRawShape } from "zod";

import { TOOL_CATALOG, type ToolSpec } from "./catalog.js";
import { TOOL_INPUTS, TOOL_SAFETY, type ToolId } from "./inputs.js";
import { policySchema } from "./policy.js";

export { DEFAULT_POLICY } from "./policy.js";
export { VERSION } from "./schema.js";

/**
 * Browser-safe tool reference: catalog text plus parameters read from the zod shapes.
 * The MCP landing page, /docs, llms.txt and the README table render from this.
 */

export type ToolParam = { name: string; required: boolean; type: string; description: string };

function typeName(schema: z.ZodTypeAny): string {
  let current: z.ZodTypeAny = schema;
  while (current instanceof z.ZodOptional || current instanceof z.ZodDefault || current instanceof z.ZodNullable) {
    current = (current instanceof z.ZodDefault ? current._def.innerType : current.unwrap()) as unknown as z.ZodTypeAny;
  }
  if (current instanceof z.ZodString) return "string";
  if (current instanceof z.ZodNumber) return "number";
  if (current instanceof z.ZodBoolean) return "boolean";
  if (current instanceof z.ZodEnum) return (current.options as string[]).map((option) => `"${option}"`).join(" | ");
  if (current instanceof z.ZodArray) return "array";
  if (current instanceof z.ZodObject) return "object";
  return "value";
}

export function toolParams(input: ZodRawShape): ToolParam[] {
  return Object.entries(input).map(([name, raw]) => {
    // Shapes hold classic zod schemas in both zod 3 and zod 4, so this cast is safe.
    const schema = raw as unknown as z.ZodTypeAny;
    return {
      name,
      required: !schema.isOptional(),
      type: typeName(schema),
      description: schema.description ?? "",
    };
  });
}

export type ToolReference = ToolSpec & { params: ToolParam[]; safety: string | null };

export function toolReference(): ToolReference[] {
  return TOOL_CATALOG.map((capability) => {
    const input = TOOL_INPUTS[capability.id as ToolId];
    if (!input) throw new Error(`ToolSpec ${capability.id} has no input shape.`);
    return { ...capability, params: toolParams(input), safety: TOOL_SAFETY[capability.id as ToolId] ?? null };
  });
}

/** The agent policy fields, for docs. */
export function policyParams(): ToolParam[] {
  return toolParams(policySchema.shape);
}

/** Markdown table of every tool, grouped by category. Used by the README and docs. */
export function toolTableMarkdown(categoryName: (id: ToolSpec["category"]) => string): string {
  const rows = toolReference().map(
    (tool) => `| ${categoryName(tool.category)} | \`${tool.id}\` | ${tool.kind === "prepare" ? "prepares, you sign" : "read"} | ${tool.summary} |`,
  );
  return ["| Category | Tool | Type | What it does |", "| --- | --- | --- | --- |", ...rows].join("\n");
}
