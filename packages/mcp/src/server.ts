import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";

import { TRUST_LINE } from "./catalog.js";
import { defaultDeps, type Deps } from "./deps.js";
import { SolmarshalError } from "./errors.js";
import { registeredTools } from "./registry.js";
import { VERSION } from "./schema.js";

function toolText(payload: unknown, isError = false) {
  return {
    isError,
    content: [{ type: "text" as const, text: JSON.stringify(payload, null, 2) }],
  };
}

async function run(work: () => Promise<unknown>) {
  try {
    return toolText(await work());
  } catch (error) {
    const message = error instanceof SolmarshalError ? error.message : "Check failed.";
    if (!(error instanceof SolmarshalError)) {
      console.error("solmarshal tool error");
    }
    return toolText({ error: message, readOnly: true }, true);
  }
}

export const MCP_INSTRUCTIONS = `${TRUST_LINE} Every tool returns cited JSON in one shape. Tools that prepare an action return an unsigned transaction or a wallet link for the user to approve. Run check_token_risk before any swap or buy, and send the user's policy with build_swap_transaction and prepare_nft_purchase. Zero wallet connect: the user signs in their own wallet. MIT open core.`;

export function createSolmarshalServer(deps: Deps = defaultDeps()): McpServer {
  const server = new McpServer(
    {
      name: "solmarshal",
      version: VERSION,
      websiteUrl: "https://solmarshal.com",
    },
    {
      instructions: MCP_INSTRUCTIONS,
    },
  );

  for (const tool of registeredTools()) {
    const { capability } = tool;
    server.registerTool(
      capability.id,
      {
        title: capability.title,
        description: capability.description,
        inputSchema: tool.input,
        annotations: {
          title: capability.title,
          readOnlyHint: true,
          destructiveHint: false,
          idempotentHint: capability.kind === "read",
          openWorldHint: capability.sources.some((source) => !source.startsWith("solmarshal") && source !== "published venue fee docs"),
        },
      },
      async (args: Record<string, unknown>) => run(() => tool.handler(args, deps)),
    );
  }

  return server;
}
