/**
 * The one capability catalog for solmarshal.
 *
 * Pure data with no runtime imports, so it is safe to load in the browser, in server
 * components, in the MCP server, and in build scripts. The MCP tool registry, the MCP
 * landing page, /docs, /pricing and the README tool table all read from this file.
 * Add a capability here first, then give it a tool definition in registry.ts. A test
 * fails if the two drift apart.
 */

export type ToolCategoryId = "safety" | "research" | "alerts" | "portfolio" | "swaps" | "launch" | "nfts" | "agent";

export type ToolIconId =
  | "shield"
  | "globe"
  | "receipt"
  | "compass"
  | "search"
  | "chart"
  | "bell"
  | "wallet"
  | "swap"
  | "rocket"
  | "image"
  | "tag"
  | "robot";

/**
 * read: returns facts only.
 * prepare: returns an unsigned transaction or a wallet deep link. The user's own wallet
 * signs. solmarshal never signs, never sends, and never holds a key.
 */
export type ToolKind = "read" | "prepare";

/**
 * Pricing metadata, per the solmarshal metering design (section 2).
 * Every fee is OFF. No list price has been approved, so every fee shape is "none" and every
 * flag defaults to "off". Flag values and quota counters belong in the hosted service, not here.
 */
export type PricingTier = "free" | "metered" | "action_fee";
export type MeterUnit = "call" | "alert_event" | "action";
export type Settlement = "none" | "x402" | "plan_allowance" | "onchain_fee_in_user_tx";
export type FeeShape =
  | { kind: "none" }
  | { kind: "flat_usd"; microUsd: number }
  | { kind: "bps_of_notional"; bps: number; minMicroUsd?: number; maxMicroUsd?: number };
export type PlanId = "free" | "plus" | "pro" | "builder_dev" | "builder_team";
export type FeeFlagId =
  | "fees.master"
  | "fees.x402_calls"
  | "fees.subscriptions"
  | "fees.swap_bps"
  | "fees.swap_flat"
  | "fees.nft_flat"
  | "fees.nft_bps"
  | "fees.launch_flat"
  | "fees.referral"
  | "fees.delegated_execution";
export type FlagState = "off" | "shadow" | "on";

export type Pricing = {
  tier: PricingTier;
  unit: MeterUnit;
  quotaKey: "core_checks" | "research" | "alerts" | "none";
  quotaWeight: number;
  /** List price in integer micro USD. "none" until a price is approved. */
  fee: FeeShape;
  settlement: Settlement;
  /** Flag that must be ON, with its compliance gates met, before a fee is ever asked for. */
  feeFlag: FeeFlagId | null;
  plans?: Partial<Record<PlanId, { includedPerMonth?: number; fee?: FeeShape }>>;
  refundOnError: boolean;
  disclosureId: string;
  caps: { maxMicroUsdPerCall: number; maxBpsOfNotional?: number };
  executionMode: "read" | "user_signed" | "policy_delegated";
};

/** Global fee switch. Flip only after a fee model and its compliance gates are approved. */
export const FEES_ENABLED = false as const;

/** Default flag states. Every fee is off. Shadow metering may be enabled in the hosted service only. */
export const DEFAULT_FEE_FLAGS: Readonly<Record<FeeFlagId, FlagState>> = {
  "fees.master": "off",
  "fees.x402_calls": "off",
  "fees.subscriptions": "off",
  "fees.swap_bps": "off",
  "fees.swap_flat": "off",
  "fees.nft_flat": "off",
  "fees.nft_bps": "off",
  "fees.launch_flat": "off",
  "fees.referral": "off",
  "fees.delegated_execution": "off",
};

const NO_FEE: FeeShape = { kind: "none" };

function freeRead(quotaKey: Pricing["quotaKey"], quotaWeight = 1): Pricing {
  return {
    tier: "free",
    unit: "call",
    quotaKey,
    quotaWeight,
    fee: NO_FEE,
    settlement: "none",
    feeFlag: null,
    refundOnError: false,
    disclosureId: "free-core",
    caps: { maxMicroUsdPerCall: 0 },
    executionMode: "read",
  };
}

function actionFee(feeFlag: FeeFlagId, disclosureId: string): Pricing {
  return {
    tier: "action_fee",
    unit: "action",
    quotaKey: "none",
    quotaWeight: 0,
    fee: NO_FEE,
    settlement: "onchain_fee_in_user_tx",
    feeFlag,
    refundOnError: false,
    disclosureId,
    caps: { maxMicroUsdPerCall: 0, maxBpsOfNotional: 50 },
    executionMode: "user_signed",
  };
}

/** True when a capability would charge nothing under the current flags. Always true today. */
export function isFreeNow(pricing: Pricing, flags: Readonly<Record<FeeFlagId, FlagState>> = DEFAULT_FEE_FLAGS): boolean {
  if (!FEES_ENABLED || pricing.fee.kind === "none" || !pricing.feeFlag) return true;
  return flags["fees.master"] !== "on" || flags[pricing.feeFlag] !== "on";
}

/** Startup validation for pricing metadata. Throws with the capability id on the first problem. */
export function validatePricing(id: string, kind: ToolKind, pricing: Pricing): void {
  if (pricing.tier === "metered") {
    if (pricing.fee.kind === "none" || !pricing.feeFlag || pricing.settlement === "none") {
      throw new Error(`${id}: metered tools need a fee, a fee flag and a settlement.`);
    }
  }
  if (pricing.tier === "action_fee") {
    if (kind !== "prepare") throw new Error(`${id}: action fees only apply to prepare tools.`);
    if (pricing.settlement !== "onchain_fee_in_user_tx") throw new Error(`${id}: action fees settle inside the user's own signed transaction.`);
  }
  if (pricing.executionMode === "policy_delegated" && pricing.fee.kind === "bps_of_notional") {
    throw new Error(`${id}: no per-trade percentage fee on delegated execution.`);
  }
  if (pricing.fee.kind === "bps_of_notional" && pricing.caps.maxBpsOfNotional !== undefined && pricing.fee.bps > pricing.caps.maxBpsOfNotional) {
    throw new Error(`${id}: fee bps exceeds its cap.`);
  }
  if (pricing.fee.kind === "flat_usd" && pricing.fee.microUsd > pricing.caps.maxMicroUsdPerCall) {
    throw new Error(`${id}: flat fee exceeds its cap.`);
  }
}

export type ToolCategory = {
  id: ToolCategoryId;
  name: string;
  blurb: string;
  icon: ToolIconId;
};

export type ToolSpec = {
  /** Stable id. It is also the MCP tool name. */
  id: string;
  /** Short human name for cards and lists. */
  name: string;
  /** MCP tool title. */
  title: string;
  category: ToolCategoryId;
  icon: ToolIconId;
  kind: ToolKind;
  /** One plain sentence for non-technical people. */
  summary: string;
  /** Agent-facing description, sent in MCP tools/list. */
  description: string;
  pricing: Pricing;
  /** Public data sources this tool reads. */
  sources: string[];
};

export const TRUST_LINE =
  "solmarshal never holds your keys and never asks for a seed phrase. It returns facts, or an unsigned transaction your own wallet approves. Every action is safety checked first. Not financial advice.";

export const TOOL_CATEGORIES: readonly ToolCategory[] = [
  { id: "safety", name: "safety checks", blurb: "Spot rugs, fake sites and fee lies before you click anything.", icon: "shield" },
  { id: "research", name: "research", blurb: "Price, liquidity, holders and socials for any Solana token.", icon: "search" },
  { id: "alerts", name: "alerts and watchlists", blurb: "Watch tokens for price moves, liquidity pulls and risk changes.", icon: "bell" },
  { id: "portfolio", name: "portfolio", blurb: "See what a wallet holds and what it is worth, from public data.", icon: "wallet" },
  { id: "swaps", name: "swaps", blurb: "Route and price from Jupiter, and ready-to-sign swaps with your limits built in.", icon: "swap" },
  { id: "launch", name: "token launch", blurb: "A guided launch plan with impersonation, site and fee checks.", icon: "rocket" },
  { id: "nfts", name: "nfts", blurb: "Collections, floor prices, holdings and safe buy links.", icon: "image" },
  { id: "agent", name: "agent mode", blurb: "Limits, approvals and a log for every action your agent takes.", icon: "robot" },
] as const;

export const TOOL_CATALOG: readonly ToolSpec[] = [
  {
    id: "check_token_risk",
    name: "token safety check",
    title: "Check token risk",
    category: "safety",
    icon: "shield",
    kind: "read",
    summary: "Checks a token for red flags: extra supply, frozen accounts, and whale-held supply.",
    description:
      "Solana mint check. Returns a cited verdict on mint authority, freeze authority, holder concentration, and LP lock signals. Never touches a wallet.",
    pricing: freeRead("core_checks"),
    sources: ["RugCheck"],
  },
  {
    id: "check_launchpad_site",
    name: "site safety check",
    title: "Check launchpad site",
    category: "safety",
    icon: "globe",
    kind: "read",
    summary: "Tells you if a launchpad or mint site looks like a phishing copy.",
    description:
      "Site check. Blocks private and local URLs, then returns a cited verdict on known launchpads, phishing patterns, and domain age.",
    pricing: freeRead("core_checks"),
    sources: ["RDAP"],
  },
  {
    id: "verify_fee_claims",
    name: "fee claim check",
    title: "Verify fee claims",
    category: "safety",
    icon: "receipt",
    kind: "read",
    summary: "Checks a promised fee or payout against the venue's published numbers.",
    description:
      "Compares a marketing or fee sentence to a curated, dated fee schedule for pump.fun, Raydium, Jupiter, Meteora, and Moonshot. Flags mismatches and unverifiable claims.",
    pricing: freeRead("core_checks"),
    sources: ["published venue fee docs"],
  },
  {
    id: "get_safe_onboarding_guide",
    name: "safe start guide",
    title: "Get safe onboarding guide",
    category: "safety",
    icon: "compass",
    kind: "read",
    summary: "Plain-English first steps for whatever you are trying to do.",
    description:
      "Returns plain-English steps for exploring tokens, vetting a launchpad, or setting up an AI agent. No wallet and no transaction.",
    pricing: freeRead("core_checks"),
    sources: ["solmarshal guides"],
  },
  {
    id: "get_token_info",
    name: "token research",
    title: "Get token info",
    category: "research",
    icon: "chart",
    kind: "read",
    summary: "Price, liquidity, volume, top holders and official links for a token.",
    description:
      "Research a Solana mint: USD price, liquidity, 24h volume and change, market cap, supply, decimals, mint and freeze authority, top-holder concentration, and the project's listed website and socials. Cited, read only.",
    pricing: freeRead("research"),
    sources: ["DexScreener", "Solana RPC", "Jupiter"],
  },
  {
    id: "search_tokens",
    name: "token search",
    title: "Search tokens",
    category: "research",
    icon: "search",
    kind: "read",
    summary: "Finds the real token behind a name or ticker and flags copycats.",
    description:
      "Search Solana tokens by name, ticker, or mint. Returns candidates ranked by liquidity with verification hints, and warns when several tokens share the same ticker, which is how impersonators trap buyers.",
    pricing: freeRead("research"),
    sources: ["Jupiter", "DexScreener"],
  },
  {
    id: "check_watchlist",
    name: "watchlist alerts",
    title: "Check watchlist",
    category: "alerts",
    icon: "bell",
    kind: "read",
    summary: "Checks your watched tokens against your price and liquidity rules.",
    description:
      "Evaluate a watchlist of up to 25 Solana mints against alert rules (price above or below, 24h change, liquidity floor, optional risk re-check). Returns which rules fired right now. Stateless: your agent stores the list and polls on its own schedule.",
    pricing: freeRead("alerts"),
    sources: ["DexScreener", "RugCheck"],
  },
  {
    id: "get_wallet_portfolio",
    name: "portfolio",
    title: "Get wallet portfolio",
    category: "portfolio",
    icon: "wallet",
    kind: "read",
    summary: "Shows what a wallet holds, what it is worth, and the 24h change.",
    description:
      "Read a Solana wallet by public address: SOL and SPL token balances (Token and Token-2022), USD values from public market data, an estimated 24h change in value, and an NFT count. Public data only. Never asks for a key.",
    pricing: freeRead("research", 2),
    sources: ["Solana RPC", "DexScreener"],
  },
  {
    id: "get_swap_quote",
    name: "swap quote",
    title: "Get swap quote",
    category: "swaps",
    icon: "swap",
    kind: "read",
    summary: "Shows the route and price from Jupiter before you commit.",
    description:
      "Route and price from Jupiter for a Solana swap, with price impact, minimum received after slippage, the route, and a safety read on the token you would receive. No transaction is built.",
    pricing: freeRead("research"),
    sources: ["Jupiter", "RugCheck"],
  },
  {
    id: "build_swap_transaction",
    name: "ready-to-sign swap",
    title: "Build swap transaction",
    category: "swaps",
    icon: "swap",
    kind: "prepare",
    summary: "Builds a swap your own wallet signs, after a safety check and your limits.",
    description:
      "Builds an unsigned Jupiter swap transaction for the user's own wallet to sign. Runs a mandatory safety check on the output token first and enforces the user's policy (max slippage, max amount, allow and deny lists). Refuses high-risk tokens. solmarshal never signs or sends.",
    pricing: actionFee("fees.swap_bps", "swap-fee"),
    sources: ["Jupiter", "RugCheck"],
  },
  {
    id: "plan_token_launch",
    name: "launch planner",
    title: "Plan token launch",
    category: "launch",
    icon: "rocket",
    kind: "prepare",
    summary: "A step-by-step launch plan with copycat, site and fee checks.",
    description:
      "Guided token launch plan for pump.fun, Raydium LaunchLab, Meteora, or Moonshot. Checks the ticker for impersonation, checks the project site, lists the venue's published fees, and returns the steps plus the venue link where the user's own wallet signs. Includes legal and safety warnings.",
    pricing: actionFee("fees.launch_flat", "launch-fee"),
    sources: ["Jupiter", "DexScreener", "published venue fee docs"],
  },
  {
    id: "get_nft_collection",
    name: "nft collection",
    title: "Get NFT collection",
    category: "nfts",
    icon: "image",
    kind: "read",
    summary: "Floor price, listings and volume for an NFT collection.",
    description:
      "NFT collection stats by Magic Eden collection symbol: floor price, listed count, 24h average price, 7d volume, and the cheapest current listings.",
    pricing: freeRead("research"),
    sources: ["Magic Eden"],
  },
  {
    id: "get_wallet_nfts",
    name: "nft holdings",
    title: "Get wallet NFTs",
    category: "nfts",
    icon: "image",
    kind: "read",
    summary: "Lists the NFTs a wallet holds, grouped by collection with floors.",
    description:
      "List NFTs held by a Solana wallet, grouped by collection, with floor prices for the largest collections. Public data only.",
    pricing: freeRead("research", 2),
    sources: ["Magic Eden"],
  },
  {
    id: "prepare_nft_purchase",
    name: "nft buy link",
    title: "Prepare NFT purchase",
    category: "nfts",
    icon: "tag",
    kind: "prepare",
    summary: "Checks a listing against your limits and hands you a buy link for your own wallet.",
    description:
      "Looks up the live listing for an NFT mint, checks the price against the user's policy and the collection floor, flags overpriced or unverified listings, and returns the marketplace page where the user's own wallet signs.",
    pricing: actionFee("fees.nft_flat", "nft-fee"),
    sources: ["Magic Eden"],
  },
  {
    id: "check_agent_policy",
    name: "agent limits",
    title: "Check agent policy",
    category: "agent",
    icon: "robot",
    kind: "read",
    summary: "Checks an action against your limits before your agent does anything.",
    description:
      "Evaluate a proposed agent action (swap, NFT buy, or launch) against the user's policy: per-action and daily USD caps, max slippage, allow and deny lists, and approval rules. Returns allow, needs_approval, or deny, plus a log entry to store. Call with no policy to get the default template.",
    pricing: freeRead("core_checks"),
    sources: ["solmarshal policy engine"],
  },
] as const;

export type CapabilityId = (typeof TOOL_CATALOG)[number]["id"];

export function toolSpecById(id: string): ToolSpec | undefined {
  return TOOL_CATALOG.find((capability) => capability.id === id);
}

export function toolCategoryById(id: ToolCategoryId): ToolCategory {
  const found = TOOL_CATEGORIES.find((category) => category.id === id);
  if (!found) throw new Error(`Unknown category ${id}`);
  return found;
}

/** Capabilities grouped in catalog order. Empty categories are dropped. */
export function toolsByCategory(): { category: ToolCategory; capabilities: ToolSpec[] }[] {
  return TOOL_CATEGORIES.map((category) => ({
    category,
    capabilities: TOOL_CATALOG.filter((capability) => capability.category === category.id),
  })).filter((group) => group.capabilities.length > 0);
}
