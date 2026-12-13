import { TOOL_CATALOG, toolSpecById, validatePricing, type ToolSpec } from "./catalog.js";
import type { Deps } from "./deps.js";
import { verifyFeeClaims } from "./fees.js";
import { TOOL_INPUTS, TOOL_SAFETY, type ToolArgs, type ToolId } from "./inputs.js";
import { checkLaunchpadSite } from "./launchpadSite.js";
import { getSafeOnboardingGuide } from "./onboarding.js";
import type { ToolResponse } from "./schema.js";
import { checkTokenRisk } from "./tokenRisk.js";
import { checkAgentPolicy } from "./tools/agent.js";
import { checkWatchlist } from "./tools/alerts.js";
import { planTokenLaunch } from "./tools/launch.js";
import { getNftCollection, getWalletNfts, prepareNftPurchase } from "./tools/nfts.js";
import { getWalletPortfolio } from "./tools/portfolio.js";
import { getTokenInfo, searchTokens } from "./tools/research.js";
import { buildSwapTransaction, getSwapQuote } from "./tools/swaps.js";

/**
 * One handler per tool. Name, title, description, category, kind and pricing come from
 * catalog.ts. Input shapes and declared safety checks come from inputs.ts. This file only
 * pairs each id with the code that runs it, and the type map below makes a missing or
 * mistyped handler a compile error.
 */

type Handlers = { [Id in ToolId]: (args: ToolArgs<Id>, deps: Deps) => Promise<ToolResponse> };

const HANDLERS: Handlers = {
  check_token_risk: checkTokenRisk,
  check_launchpad_site: checkLaunchpadSite,
  verify_fee_claims: verifyFeeClaims,
  get_safe_onboarding_guide: getSafeOnboardingGuide,
  get_token_info: getTokenInfo,
  search_tokens: searchTokens,
  check_watchlist: checkWatchlist,
  get_wallet_portfolio: getWalletPortfolio,
  get_swap_quote: getSwapQuote,
  build_swap_transaction: buildSwapTransaction,
  plan_token_launch: planTokenLaunch,
  get_nft_collection: getNftCollection,
  get_wallet_nfts: getWalletNfts,
  prepare_nft_purchase: prepareNftPurchase,
  check_agent_policy: checkAgentPolicy,
};

export type RegisteredTool = {
  id: ToolId;
  capability: ToolSpec;
  input: (typeof TOOL_INPUTS)[ToolId];
  safety: string | null;
  handler: (args: Record<string, unknown>, deps: Deps) => Promise<ToolResponse>;
};

export const TOOL_IDS = Object.keys(HANDLERS) as ToolId[];

/** Catalog order, joined with inputs and handlers. Throws on any drift. */
export function registeredTools(): RegisteredTool[] {
  for (const id of TOOL_IDS) {
    if (!toolSpecById(id)) throw new Error(`Tool ${id} is missing from the catalog.`);
  }
  return TOOL_CATALOG.map((capability) => {
    const id = capability.id as ToolId;
    const handler = HANDLERS[id];
    if (!handler) throw new Error(`ToolSpec ${capability.id} has no handler.`);
    const safety = TOOL_SAFETY[id] ?? null;
    if (capability.kind === "prepare" && !safety) throw new Error(`Prepare tool ${id} must declare a safety check.`);
    validatePricing(id, capability.kind, capability.pricing);
    return {
      id,
      capability,
      input: TOOL_INPUTS[id],
      safety,
      handler: handler as unknown as RegisteredTool["handler"],
    };
  });
}
