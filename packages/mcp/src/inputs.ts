import { z, type ZodRawShape } from "zod";

import { actionSchema, policySchema } from "./policy.js";

/**
 * Input shapes and declared safety checks for every tool. Zod only, no network code, so the
 * site can import it in the browser to render docs. registry.ts pairs these with handlers.
 */

const address = (what: string) => z.string().trim().min(32).max(44).describe(`${what} in base58.`);

const amount = z
  .string()
  .trim()
  .regex(/^\d+(\.\d+)?$/, "Use a plain decimal number such as 0.5")
  .describe("Amount of the input token in normal units, for example 0.5 for half a SOL.");

export const watchRuleSchema = z
  .object({
    mint: z.string().trim().min(32).max(44).describe("Token mint to watch."),
    label: z.string().trim().max(40).optional().describe("Your own name for this entry."),
    priceAboveUsd: z.number().positive().optional().describe("Fire when the USD price is at or above this."),
    priceBelowUsd: z.number().positive().optional().describe("Fire when the USD price is at or below this."),
    change24hAbovePct: z.number().optional().describe("Fire when the 24h change is at or above this percent."),
    change24hBelowPct: z.number().optional().describe("Fire when the 24h change is at or below this percent, for example -20."),
    liquidityBelowUsd: z.number().positive().optional().describe("Fire when total liquidity drops to or below this."),
    riskCheck: z.boolean().optional().describe("Also re-run the token safety check and fire on caution or worse."),
  })
  .strict();

export type WatchRule = z.infer<typeof watchRuleSchema>;

export const LAUNCHPAD_IDS = ["pump.fun", "raydium-launchlab", "meteora", "moonshot"] as const;
export type LaunchpadId = (typeof LAUNCHPAD_IDS)[number];

const quote = {
  inputMint: address("Mint you pay with. Use the wrapped SOL mint So11111111111111111111111111111111111111112 for SOL"),
  outputMint: address("Mint of the token you want"),
  amount,
  slippageBps: z.number().int().min(1).max(1000).optional().describe("Slippage in basis points. Defaults to your policy, or 100 (1%)."),
};

const policy = policySchema.optional().describe("The user's limits. Omit to use the safe defaults.");

export const TOOL_INPUTS = {
  check_token_risk: { mint: z.string().describe("Solana mint address in base58.") },
  check_launchpad_site: { url: z.string().describe("http or https URL of the site to check.") },
  verify_fee_claims: {
    claim: z.string().describe("The fee or payout sentence to check, in the original words."),
    venue: z.string().optional().describe("Optional venue name if the sentence does not say it."),
  },
  get_safe_onboarding_guide: { goal: z.string().describe("What you are trying to do, in plain language.") },
  get_token_info: { mint: address("Solana token mint address") },
  search_tokens: { query: z.string().trim().min(1).max(80).describe("Token name, ticker, or mint address.") },
  check_watchlist: { items: z.array(watchRuleSchema).min(1).max(25).describe("Watchlist entries with their alert rules.") },
  get_wallet_portfolio: { owner: address("Public wallet address to read") },
  get_swap_quote: quote,
  build_swap_transaction: {
    ...quote,
    userPublicKey: address("The user's own wallet address. It pays fees and is the only signer"),
    policy,
  },
  plan_token_launch: {
    name: z.string().trim().min(1).max(32).describe("Token name."),
    symbol: z.string().trim().min(1).max(10).describe("Ticker, without the $."),
    launchpad: z.enum(LAUNCHPAD_IDS).default("pump.fun").describe("Where to launch."),
    website: z.string().trim().max(2048).optional().describe("Project website, if any. It gets a site safety check."),
    devBuySol: z.number().min(0).max(1000).optional().describe("How much SOL the creator plans to buy at launch."),
  },
  get_nft_collection: {
    symbol: z
      .string()
      .trim()
      .min(1)
      .max(80)
      .regex(/^[a-z0-9_.-]+$/i, "Use the Magic Eden collection symbol, for example okay_bears")
      .describe("Magic Eden collection symbol, for example okay_bears (from the collection URL)."),
  },
  get_wallet_nfts: { owner: address("Public wallet address to read") },
  prepare_nft_purchase: {
    mint: address("NFT mint address"),
    buyer: address("The user's own wallet address"),
    maxPriceSol: z.number().positive().max(100_000).optional().describe("Highest price the user will pay, in SOL."),
    policy,
  },
  check_agent_policy: {
    policy: policySchema.optional().describe("The user's policy. Omit to get the default template."),
    action: actionSchema.optional().describe("The action to evaluate. Omit to only validate the policy."),
  },
} satisfies Record<string, ZodRawShape>;

export type ToolInputs = typeof TOOL_INPUTS;
export type ToolId = keyof ToolInputs;
// z.infer of a ZodObject works on both zod 3 (the site) and zod 4 (the public package).
export type ToolArgs<Id extends ToolId> = z.infer<z.ZodObject<ToolInputs[Id]>>;

/** The safety check each tool runs before it returns anything actionable. Required for prepare tools. */
export const TOOL_SAFETY: Partial<Record<ToolId, string>> = {
  get_swap_quote: "check_token_risk on the output token",
  build_swap_transaction:
    "check_token_risk on the output token, then the user policy (slippage, amount, allow and deny lists). High risk is always refused.",
  plan_token_launch: "ticker impersonation search, check_launchpad_site on the project site, and the venue fee schedule",
  prepare_nft_purchase: "collection verification, price against floor, the user's max price, and the user policy",
};
