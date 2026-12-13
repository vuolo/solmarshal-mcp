import { z } from "zod";

/**
 * The agent policy: the user's own limits for anything an agent prepares on their behalf.
 * Stateless by design. The agent (or the user's app) stores the policy and the action log,
 * and sends the policy with each call. solmarshal evaluates it and returns a decision plus a
 * log entry. Every prepared transaction still needs the user's wallet signature, so the
 * wallet prompt is always the final approval.
 */

export const HARD_MAX_SLIPPAGE_BPS = 1000;

export const policySchema = z
  .object({
    maxSlippageBps: z.number().int().min(1).max(HARD_MAX_SLIPPAGE_BPS).default(100)
      .describe("Highest slippage the user accepts, in basis points. 100 = 1%. Hard cap 1000."),
    maxActionUsd: z.number().positive().max(1_000_000).optional()
      .describe("Largest single action in USD. Over this needs explicit approval."),
    maxDailyUsd: z.number().positive().max(10_000_000).optional()
      .describe("Daily USD cap across actions. Send spentTodayUsd with each action."),
    allowMints: z.array(z.string()).max(200).optional()
      .describe("If set, only these output mints are allowed."),
    denyMints: z.array(z.string()).max(500).optional().describe("Output mints that are always refused."),
    allowUnknownRisk: z.boolean().default(false)
      .describe("Allow tokens whose safety check could not complete. Default false."),
    allowCaution: z.boolean().default(true).describe("Allow tokens with a caution verdict. Default true."),
    approval: z.enum(["always", "over_limit"]).default("always")
      .describe("always: every action needs the user's approval. over_limit: only actions over a cap do."),
  })
  .strict();

export type AgentPolicy = z.infer<typeof policySchema>;
export type PolicyInput = z.input<typeof policySchema>;

export const DEFAULT_POLICY: AgentPolicy = policySchema.parse({});

export const actionSchema = z
  .object({
    type: z.enum(["swap", "nft_buy", "launch"]).describe("What the agent wants to do."),
    outputMint: z.string().optional().describe("Token or NFT mint the user would receive."),
    amountUsd: z.number().nonnegative().optional().describe("USD value of the action, if known."),
    slippageBps: z.number().int().min(0).optional().describe("Slippage for swaps, in basis points."),
    spentTodayUsd: z.number().nonnegative().optional().describe("USD already spent today, from the agent's log."),
    riskVerdict: z.enum(["safe", "caution", "high_risk", "unknown"]).optional()
      .describe("Verdict from check_token_risk for outputMint, if already run."),
  })
  .strict();

export type AgentAction = z.infer<typeof actionSchema>;

export type PolicyDecision = "allow" | "needs_approval" | "deny";

export type PolicyResult = {
  decision: PolicyDecision;
  reasons: string[];
  log: {
    id: string;
    at: string;
    action: AgentAction;
    decision: PolicyDecision;
    reasons: string[];
    custody: "none";
  };
};

function logId(at: string, action: AgentAction): string {
  const text = `${at}|${JSON.stringify(action)}`;
  let hash = 2166136261;
  for (let index = 0; index < text.length; index += 1) {
    hash ^= text.charCodeAt(index);
    hash = Math.imul(hash, 16777619);
  }
  return `act_${(hash >>> 0).toString(16).padStart(8, "0")}`;
}

export function parsePolicy(input: unknown): AgentPolicy {
  if (input === undefined || input === null) return DEFAULT_POLICY;
  return policySchema.parse(input);
}

export function evaluatePolicy(policy: AgentPolicy, action: AgentAction, now: Date): PolicyResult {
  const deny: string[] = [];
  const approve: string[] = [];
  const mint = action.outputMint;

  if (mint && policy.denyMints?.includes(mint)) deny.push("The output mint is on your deny list.");
  if (mint && policy.allowMints && policy.allowMints.length > 0 && !policy.allowMints.includes(mint)) {
    deny.push("The output mint is not on your allow list.");
  }
  if (action.riskVerdict === "high_risk") deny.push("The safety check marked this token high risk.");
  if (action.riskVerdict === "unknown" && !policy.allowUnknownRisk) {
    deny.push("The safety check could not complete, and your policy does not allow unknown risk.");
  }
  if (action.riskVerdict === "caution" && !policy.allowCaution) {
    deny.push("The safety check returned caution, and your policy does not allow caution tokens.");
  }
  if (action.slippageBps !== undefined && action.slippageBps > policy.maxSlippageBps) {
    deny.push(`Slippage ${action.slippageBps} bps is over your ${policy.maxSlippageBps} bps limit.`);
  }
  if (action.amountUsd !== undefined && policy.maxActionUsd !== undefined && action.amountUsd > policy.maxActionUsd) {
    approve.push(`About $${action.amountUsd.toFixed(2)} is over your $${policy.maxActionUsd} per-action limit.`);
  }
  if (policy.maxDailyUsd !== undefined && action.amountUsd !== undefined) {
    const total = (action.spentTodayUsd ?? 0) + action.amountUsd;
    if (total > policy.maxDailyUsd) {
      approve.push(`This would bring today's total to about $${total.toFixed(2)}, over your $${policy.maxDailyUsd} daily limit.`);
    }
  }
  if ((policy.maxActionUsd !== undefined || policy.maxDailyUsd !== undefined) && action.amountUsd === undefined) {
    approve.push("The USD value is unknown, so your caps cannot be checked.");
  }
  if (action.type === "launch") approve.push("Token launches always need your approval.");
  if (policy.approval === "always") approve.push("Your policy asks for approval on every action.");

  const decision: PolicyDecision = deny.length > 0 ? "deny" : approve.length > 0 ? "needs_approval" : "allow";
  const reasons = deny.length > 0 ? deny : approve.length > 0 ? approve : ["Within every limit in your policy."];
  const at = now.toISOString();
  return {
    decision,
    reasons,
    log: { id: logId(at, action), at, action, decision, reasons, custody: "none" },
  };
}
