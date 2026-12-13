import type { Deps } from "../deps.js";
import { DEFAULT_POLICY, evaluatePolicy, parsePolicy, type AgentAction } from "../policy.js";
import { cite, respond } from "./common.js";


const DOCS = "https://solmarshal.com/docs/agent-mode";

export async function checkAgentPolicy(args: { policy?: unknown; action?: AgentAction }, deps: Deps) {
  const at = deps.now().toISOString();
  const policy = parsePolicy(args.policy);
  if (!args.action) {
    return respond(deps, {
      verdict: "info",
      confidence: "high",
      summary: args.policy
        ? "The policy is valid. Store it with the user and send it with every swap or buy."
        : "Here is the default policy: 1% max slippage, unknown-risk tokens refused, and approval on every action. Adjust it with the user, then store it on their side.",
      citations: [cite("solmarshal agent mode", DOCS, at)],
      source: "solmarshal policy engine",
      data: { policy, defaults: DEFAULT_POLICY, custody: "none" },
    });
  }
  const result = evaluatePolicy(policy, args.action, deps.now());
  return respond(deps, {
    verdict: result.decision === "deny" ? "blocked" : result.decision === "needs_approval" ? "caution" : "info",
    confidence: "high",
    summary: `Decision: ${result.decision.replace("_", " ")}. ${result.reasons.join(" ")}`,
    citations: [cite("solmarshal agent mode", DOCS, at)],
    source: "solmarshal policy engine",
    note: "Store the log entry on the user's side. The wallet signature is always the final approval.",
    data: { decision: result.decision, reasons: result.reasons, log: result.log, policy },
  });
}
