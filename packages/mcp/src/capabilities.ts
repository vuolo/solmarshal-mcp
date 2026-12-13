/**
 * Shared capability catalog for solmarshal.
 *
 * Path: packages/mcp/src/capabilities.ts
 * Import from the site or the MCP server with:
 *   import { CAPABILITIES, capabilitiesIn, CAPABILITY_CATEGORIES } from "@solmarshal/mcp";
 *
 * This is the single source of truth for feature text. The homepage, /pricing,
 * /docs, and the MCP browser landing page render from it. The MCP tool registry
 * should read the same list (match on "tools") instead of keeping its own copy.
 *
 * Copy rules: lowercase brand ("solmarshal"), zero em dashes, no time framing
 * ("today", "next", "coming soon", "roadmap"), non-custodial wording only.
 */

export type CapabilityCategory = "safety" | "research" | "actions" | "automation" | "community" | "pro";

export type CapabilityIcon =
  | "coin"
  | "link"
  | "receipt"
  | "path"
  | "search"
  | "bell"
  | "wallet"
  | "swap"
  | "rocket"
  | "image"
  | "bot"
  | "users"
  | "message"
  | "code"
  | "gauge"
  | "key";

export interface Capability {
  /** Stable id. Safe to reference from the tool registry. */
  id: string;
  /** Lowercase human name. */
  name: string;
  /** One or two plain-English sentences for non-technical people. */
  description: string;
  category: CapabilityCategory;
  icon: CapabilityIcon;
  /** MCP tool names that back this capability, if any. */
  tools?: readonly string[];
}

export const CAPABILITY_CATEGORIES: readonly { id: CapabilityCategory; label: string }[] = [
  { id: "safety", label: "safety" },
  { id: "research", label: "research and tracking" },
  { id: "actions", label: "actions in your wallet" },
  { id: "automation", label: "agent mode" },
  { id: "community", label: "community" },
  { id: "pro", label: "for pros" },
];

export const CAPABILITIES: readonly Capability[] = [
  {
    id: "token-safety",
    name: "token and launchpad safety checks",
    description:
      "See if the creator can still mint more coins or freeze your tokens, whether the liquidity is locked, and whether a few wallets hold most of the supply, with the launchpad it came from.",
    category: "safety",
    icon: "coin",
    tools: ["check_token_risk"],
  },
  {
    id: "site-safety",
    name: "scam and site checks",
    description:
      "Paste a launch site or link and solmarshal checks known phishing and drainer lists, lookalike names, and how old the domain is, before you click.",
    category: "safety",
    icon: "link",
    tools: ["check_launchpad_site"],
  },
  {
    id: "fee-claims",
    name: "fee-claim verification",
    description:
      "Big fee promises get checked against the launchpad's own published fee page, so you can see if the numbers match.",
    category: "safety",
    icon: "receipt",
    tools: ["verify_fee_claims"],
  },
  {
    id: "onboarding",
    name: "safe first steps",
    description:
      "New to a coin, a launchpad, or a wallet? Get plain-English steps for your goal that keep your keys out of it.",
    category: "safety",
    icon: "path",
    tools: ["get_safe_onboarding_guide"],
  },
  {
    id: "research",
    name: "research",
    description:
      "Ask about a coin, a project, or an NFT collection in plain words and get a short summary with links to every source.",
    category: "research",
    icon: "search",
    tools: ["get_token_info", "search_tokens"],
  },
  {
    id: "alerts",
    name: "alerts and watchlists",
    description:
      "Keep a watchlist of coins, wallets, and sites, and get told when something changes, like liquidity pulled, an authority switched back on, or a site landing on a blocklist.",
    category: "research",
    icon: "bell",
    tools: ["check_watchlist"],
  },
  {
    id: "portfolio",
    name: "portfolio",
    description:
      "See what a wallet holds, what it is worth, and which holdings carry risk flags, without giving up control of anything.",
    category: "research",
    icon: "wallet",
    tools: ["get_wallet_portfolio"],
  },
  {
    id: "swaps",
    name: "swaps through your own linked wallet",
    description:
      "Swap one token for another from your own linked wallet. solmarshal checks the tokens first, shows you the quote and fees, and waits for you to approve in your wallet.",
    category: "actions",
    icon: "swap",
    tools: ["get_swap_quote", "build_swap_transaction"],
  },
  {
    id: "launches",
    name: "token launches",
    description:
      "Plan a coin launch on a Solana launchpad, safety-checked step by step, with the fees and settings shown up front, checked against the launchpad's published docs, and approved by you.",
    category: "actions",
    icon: "rocket",
    tools: ["plan_token_launch"],
  },
  {
    id: "nfts",
    name: "nfts: view collections, check listings, and buy from your own wallet",
    description:
      "Browse your NFTs and collections, check what is listed for sale, and buy from your own wallet, with every step checked first and approved by you.",
    category: "actions",
    icon: "image",
    tools: ["get_nft_collection", "get_wallet_nfts", "prepare_nft_purchase"],
  },
  {
    id: "agent-mode",
    name: "autonomous agent mode with your limits",
    description:
      "Let solmarshal handle routine jobs inside the limits you set, like spending caps and allowed actions. Every action is safety-checked first, and anything outside your limits waits for your yes.",
    category: "automation",
    icon: "bot",
    tools: ["check_agent_policy"],
  },
  {
    id: "teardowns",
    name: "community teardowns",
    description:
      "Plain-English breakdowns of real scam patterns and fee claims, each with its source and the day it was checked.",
    category: "community",
    icon: "users",
  },
  {
    id: "reports",
    name: "report something sketchy",
    description:
      "Send in a coin, site, or fee claim that feels off. Reports are handled in the open on GitHub so anyone can follow along.",
    category: "community",
    icon: "message",
  },
  {
    id: "api-mcp",
    name: "api and mcp access",
    description:
      "Plug solmarshal into ChatGPT, Claude, Grok, Cursor, or your own code through the hosted MCP endpoint or the local npx server.",
    category: "pro",
    icon: "code",
  },
  {
    id: "custom-strategies",
    name: "custom strategies",
    description:
      "Write your own rules for what to watch, what to flag, and what the agent may do, on top of the same safety checks.",
    category: "pro",
    icon: "gauge",
  },
  {
    id: "multi-agent",
    name: "multiple agents",
    description:
      "Run several agents with their own watchlists and limits, for example one for research and one for alerts.",
    category: "pro",
    icon: "bot",
  },
  {
    id: "deep-data",
    name: "deeper data",
    description:
      "Go past the summary into holder breakdowns, liquidity history, and the raw source reports behind every verdict.",
    category: "pro",
    icon: "search",
  },
  {
    id: "higher-limits",
    name: "higher limits",
    description: "More checks, alerts, and agent runs for heavy use, with the price shown before anything runs.",
    category: "pro",
    icon: "gauge",
  },
  {
    id: "keys",
    name: "non-custodial by design",
    description:
      "Your keys stay in your wallet. solmarshal never asks for your seed phrase or private key, and you approve every action that moves money.",
    category: "safety",
    icon: "key",
  },
];

export function capabilitiesIn(category: CapabilityCategory): Capability[] {
  return CAPABILITIES.filter((capability) => capability.category === category);
}

export function capabilityById(id: string): Capability | undefined {
  return CAPABILITIES.find((capability) => capability.id === id);
}

export function capabilityForTool(tool: string): Capability | undefined {
  return CAPABILITIES.find((capability) => capability.tools?.includes(tool));
}
