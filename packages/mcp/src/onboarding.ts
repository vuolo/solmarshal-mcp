import type { Deps } from "./deps.js";
import { InvalidInputError } from "./errors.js";
import { finish, onboardingInput, type ToolResponse } from "./schema.js";

type GoalId = "explore_tokens" | "vet_launchpad" | "setup_agent" | "general";

const STEPS: Record<GoalId, { title: string; steps: string[] }> = {
  explore_tokens: {
    title: "Read a token without connecting a wallet",
    steps: [
      "Paste the mint address, not the ticker. Tickers collide and fakes reuse them.",
      "Run check_token_risk. Read mint authority, freeze authority, the largest holder, and LP lock.",
      "If a post quotes a fee or a payout, copy that sentence into verify_fee_claims.",
      "Do not connect a wallet to verify a token. A public read is enough.",
      "A quiet report is a snapshot of public data. It is not a recommendation to buy.",
    ],
  },
  vet_launchpad: {
    title: "Vet a launchpad or token site",
    steps: [
      "Use the full https URL. A screenshot of a name is not the site.",
      "Run check_launchpad_site. Young domains, lookalike names, and curated drainer patterns come back with citations.",
      "An official domain does not make every coin on it safe. Check the mint next.",
      "Never type a seed phrase into a site. No real read-only tool needs it.",
      "If the page wants a wallet connection before it shows public data, stop and keep reading.",
    ],
  },
  setup_agent: {
    title: "Plug solmarshal into an agent",
    steps: [
      "Local setup is `npx @solmarshal/mcp`. The hosted URL is https://mcp.solmarshal.dev.",
      "Grok, Claude, Cursor, and a plain MCP client can all use that same server.",
      "Do not give the server a key, a seed phrase, or a signing tool. It is read-only on purpose.",
      "Ask the agent to call one tool, then read the citations before the next call.",
      "Keep fee claims in the original words and pass them to verify_fee_claims.",
    ],
  },
  general: {
    title: "Stay on the read-only side",
    steps: [
      "solmarshal checks public facts. It does not hold funds, connect a wallet, or send a transaction.",
      "For a mint, use check_token_risk. For a URL, use check_launchpad_site.",
      "For a fee or payout sentence, use verify_fee_claims and read the cited docs.",
      "Ignore any site that asks for a seed phrase. That is a drain, not a setup step.",
      "Treat every verdict as a snapshot with sources. You still decide what to do.",
    ],
  },
};

export function classifyGoal(goal: string): GoalId {
  const text = goal.toLowerCase();
  if (/agent|mcp|cursor|claude|grok|\bnpx\b|install|set up|setup/.test(text)) return "setup_agent";
  if (/launchpad|website|site|phish|drainer|domain/.test(text)) return "vet_launchpad";
  if (/token|mint|coin|holder|liquidity|rug/.test(text)) return "explore_tokens";
  return "general";
}

export async function getSafeOnboardingGuide(input: unknown, deps: Deps): Promise<ToolResponse> {
  const parsed = onboardingInput.safeParse(input);
  if (!parsed.success) {
    throw new InvalidInputError("Onboarding input is invalid. Send a short goal.");
  }
  const goal = classifyGoal(parsed.data.goal);
  const guide = STEPS[goal];
  const checkedAt = deps.now().toISOString();
  const toolFor: Record<GoalId, string> = {
    explore_tokens: "check_token_risk",
    vet_launchpad: "check_launchpad_site",
    setup_agent: "verify_fee_claims",
    general: "check_token_risk",
  };
  return finish({
    verdict: "safe",
    summary: `${guide.title}. These steps stay read-only. They are not a verdict on any token, site, or trade.`,
    confidence: "high",
    citations: [
      {
        title: "solmarshal security notes",
        url: "https://solmarshal.dev/docs/security.md",
        retrievedAt: checkedAt,
        note: "The guide is curated copy. It does not call an outside model.",
      },
    ],
    freshness: {
      checkedAt,
      source: "solmarshal-onboarding",
      note: "Static read-only steps. No network call.",
    },
    readOnly: true,
    data: {
      goal,
      input: parsed.data.goal,
      title: guide.title,
      steps: guide.steps,
      avoids: ["wallet connect", "private keys", "seed phrases", "transaction signing", "token launches"],
    },
    suggestedNextTools: [
      {
        name: toolFor[goal],
        reason: "Run the matching check once you have a mint, a URL, or a fee sentence.",
      },
    ],
  });
}
