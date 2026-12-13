import type { Deps } from "../deps.js";
import { DATASET_RETRIEVED_AT, VENUES, type VenueId } from "../fees.js";
import type { LaunchpadId } from "../inputs.js";
import { checkLaunchpadSite } from "../launchpadSite.js";
import { cite, respond } from "./common.js";
import { searchTokens } from "./research.js";

const LAUNCHPADS = {
  "pump.fun": { name: "pump.fun", url: "https://pump.fun/create", fees: "pump.fun" as VenueId },
  "raydium-launchlab": { name: "Raydium LaunchLab", url: "https://raydium.io/launchpad/create/", fees: "raydium" as VenueId },
  meteora: { name: "Meteora", url: "https://app.meteora.ag", fees: "meteora" as VenueId },
  moonshot: { name: "Moonshot", url: "https://moonshot.com", fees: "moonshot" as VenueId },
} satisfies Record<LaunchpadId, { name: string; url: string; fees: VenueId }>;



export const LAUNCH_WARNINGS = [
  "Never tell holders the price will go up or set price targets. Selling a token as an investment can make it a security.",
  "Never pay anyone who offers guaranteed volume, trending spots, or holders. That is market manipulation and usually a scam.",
  "Keep mint and freeze authority revoked. Launchpads like pump.fun do this by default.",
  "A creator buy is public on chain. Selling it soon after launch looks like a rug pull to everyone watching.",
  "Your wallet signs on the launchpad's own site. No tool, bot, or person should ever ask for your seed phrase.",
];

export async function planTokenLaunch(
  args: { name: string; symbol: string; launchpad?: LaunchpadId; website?: string; devBuySol?: number },
  deps: Deps,
) {
  const pad = LAUNCHPADS[args.launchpad ?? "pump.fun"];
  const symbol = args.symbol.replace(/^\$/, "").toUpperCase();
  const fee = VENUES[pad.fees];

  const search = await searchTokens({ query: symbol }, deps);
  const candidates = (search.data.candidates as { mint: string; symbol: string | null; liquidityUsd: number | null }[] | undefined) ?? [];
  const collisions = candidates.filter((token) => (token.symbol ?? "").toUpperCase() === symbol);
  const bigCollision = collisions.find((token) => (token.liquidityUsd ?? 0) >= 100_000);

  let site: { verdict: string; summary: string } | null = null;
  if (args.website) {
    try {
      const report = await checkLaunchpadSite({ url: args.website }, deps);
      site = { verdict: report.verdict, summary: report.summary };
    } catch (error) {
      site = { verdict: "unknown", summary: error instanceof Error ? error.message : "Site check failed." };
    }
  }

  const issues: string[] = [];
  if (bigCollision) issues.push(`an established token already trades as ${symbol} (${bigCollision.mint}); a copy can look like impersonation`);
  else if (collisions.length) issues.push(`${collisions.length} existing tokens already use ${symbol}`);
  if (site && site.verdict !== "safe") issues.push(`the website check says ${site.verdict.replace("_", " ")}`);
  if ((args.devBuySol ?? 0) > 5) issues.push("a large creator buy concentrates supply and draws rug-pull suspicion");

  const steps = [
    "Pick a name and ticker that do not copy an existing project.",
    "Prepare the image, a one-line description, and your real website and socials.",
    `Open ${pad.name} at ${pad.url} in your own wallet's browser.`,
    "Fill in the form. Leave mint and freeze authority revoked.",
    `Review the fee lines against the published schedule: ${fee.url}.`,
    "Approve in your wallet only after reading what the wallet shows you.",
    "After launch, run check_token_risk on your new mint and share that cited report, not price promises.",
  ];

  return respond(deps, {
    verdict: bigCollision || (site && site.verdict === "high_risk") ? "high_risk" : issues.length ? "caution" : "info",
    confidence: "medium",
    summary: issues.length
      ? `Launch plan for ${args.name} (${symbol}) on ${pad.name} is ready, with ${issues.length} thing${issues.length > 1 ? "s" : ""} to fix first: ${issues.join("; ")}.`
      : `Launch plan for ${args.name} (${symbol}) on ${pad.name} is ready. No ticker or site problems found.`,
    citations: [
      cite(fee.title, fee.url, DATASET_RETRIEVED_AT, fee.asOf),
      ...(search.citations ?? []),
    ],
    source: "solmarshal launch planner",
    note: "solmarshal does not create the token or hold any key. The user's wallet signs on the launchpad's own site.",
    data: {
      name: args.name,
      symbol,
      launchpad: { name: pad.name, url: pad.url },
      tickerCollisions: collisions.slice(0, 5),
      site,
      feeSchedule: { title: fee.title, url: fee.url, asOf: fee.asOf },
      steps,
      warnings: LAUNCH_WARNINGS,
      issues,
      unsignedTransaction: null,
      unsignedTransactionNote:
        "Creating a mint needs a fresh mint keypair to sign. Generating that key here would mean handling a private key, so the launchpad's own site does it inside the user's wallet.",
      custody: "none",
    },
    next: [{ name: "verify_fee_claims", reason: "Paste any fee or payout promise you saw to check it." }],
  });
}
