import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";

import { defaultDeps, type Deps } from "./deps.js";
import { SolmarshalError } from "./errors.js";
import { verifyFeeClaims } from "./fees.js";
import { checkLaunchpadSite } from "./launchpadSite.js";
import { getSafeOnboardingGuide } from "./onboarding.js";
import { VERSION } from "./schema.js";
import { checkTokenRisk } from "./tokenRisk.js";

const readOnly = {
  readOnlyHint: true,
  destructiveHint: false,
  idempotentHint: true,
  openWorldHint: true,
} as const;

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

export function createSolmarshalServer(deps: Deps = defaultDeps()): McpServer {
  const server = new McpServer(
    {
      name: "solmarshal",
      version: VERSION,
      websiteUrl: "https://solmarshal.dev",
    },
    {
      instructions:
        "solmarshal is read-only. It never asks for a wallet, a seed phrase, or a signature. Every tool returns cited JSON. You decide what to do with it. This is not financial advice.",
    },
  );

  server.registerTool(
    "check_token_risk",
    {
      title: "Check token risk",
      description:
        "Read-only Solana mint check. Returns a cited verdict on mint authority, freeze authority, holder concentration, and LP lock signals. Never touches a wallet.",
      inputSchema: {
        mint: z.string().describe("Solana mint address in base58."),
      },
      annotations: readOnly,
    },
    async ({ mint }) => run(() => checkTokenRisk({ mint }, deps)),
  );

  server.registerTool(
    "check_launchpad_site",
    {
      title: "Check launchpad site",
      description:
        "Read-only site check. Blocks private and local URLs, then returns a cited verdict on known launchpads, phishing patterns, and domain age.",
      inputSchema: {
        url: z.string().describe("http or https URL of the site to check."),
      },
      annotations: readOnly,
    },
    async ({ url }) => run(() => checkLaunchpadSite({ url }, deps)),
  );

  server.registerTool(
    "verify_fee_claims",
    {
      title: "Verify fee claims",
      description:
        "Compares a marketing or fee sentence to a curated, dated fee schedule for pump.fun, Raydium, Jupiter, Meteora, and Moonshot. Flags mismatches and unverifiable claims.",
      inputSchema: {
        claim: z.string().describe("The fee or payout sentence to check, in the original words."),
        venue: z.string().optional().describe("Optional venue name if the sentence does not say it."),
      },
      annotations: { ...readOnly, openWorldHint: false },
    },
    async ({ claim, venue }) => run(() => verifyFeeClaims({ claim, venue }, deps)),
  );

  server.registerTool(
    "get_safe_onboarding_guide",
    {
      title: "Get safe onboarding guide",
      description:
        "Returns plain-English, read-only steps for exploring tokens, vetting a launchpad, or setting up an AI agent. No wallet and no transaction.",
      inputSchema: {
        goal: z.string().describe("What you are trying to do, in plain language."),
      },
      annotations: { ...readOnly, openWorldHint: false },
    },
    async ({ goal }) => run(() => getSafeOnboardingGuide({ goal }, deps)),
  );

  return server;
}
