import { z } from "zod";

export const VERSION = "0.1.1";

/** safe, caution, high_risk, unknown: safety verdicts. info: facts with no judgement. blocked: an action refused by a safety check or the user policy. */
export const verdictSchema = z.enum(["safe", "caution", "high_risk", "unknown", "info", "blocked"]);
export const confidenceSchema = z.enum(["high", "medium", "low"]);

export const citationSchema = z.object({
  title: z.string().min(1),
  url: z.string().url(),
  retrievedAt: z.string().datetime({ offset: true }),
  note: z.string().min(1).optional(),
});

export const toolResponseSchema = z
  .object({
    verdict: verdictSchema,
    summary: z.string().min(1),
    confidence: confidenceSchema,
    citations: z.array(citationSchema).min(1),
    freshness: z.object({
      checkedAt: z.string().datetime({ offset: true }),
      source: z.string().min(1),
      note: z.string().min(1).optional(),
    }),
    readOnly: z.literal(true),
    data: z.record(z.string(), z.unknown()),
    suggestedNextTools: z
      .array(
        z.object({
          name: z.string().min(1),
          reason: z.string().min(1),
        }),
      )
      .optional(),
  })
  .strict();

export type ToolResponse = z.infer<typeof toolResponseSchema>;
export type Verdict = z.infer<typeof verdictSchema>;
export type Citation = z.infer<typeof citationSchema>;

export const checkTokenRiskInput = z
  .object({
    mint: z.string().trim().min(32).max(44),
  })
  .strict();

export const checkLaunchpadSiteInput = z
  .object({
    url: z.string().trim().min(1).max(2048),
  })
  .strict();

export const verifyFeeClaimsInput = z
  .object({
    claim: z.string().trim().min(1).max(4000),
    venue: z.string().trim().min(1).max(80).optional(),
  })
  .strict();

export const onboardingInput = z
  .object({
    goal: z.string().trim().min(1).max(500),
  })
  .strict();

export function finish(response: ToolResponse): ToolResponse {
  return toolResponseSchema.parse(response);
}
