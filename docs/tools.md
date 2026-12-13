# solmarshal tools

All four tools are read-only. They never touch a wallet, never sign, and never send a transaction.

## Response shape

Every success response is JSON:

```json
{
  "verdict": "safe | caution | high_risk | unknown",
  "summary": "One plain English paragraph.",
  "confidence": "high | medium | low",
  "citations": [{ "title": "...", "url": "https://...", "retrievedAt": "2026-12-13T12:00:00.000Z" }],
  "freshness": { "checkedAt": "2026-12-13T12:00:00.000Z", "source": "..." },
  "readOnly": true,
  "data": {},
  "suggestedNextTools": [{ "name": "...", "reason": "..." }]
}
```

Errors come back as `{ "error": "...", "readOnly": true }` with `isError: true`. Expected problems (bad input, a rejected URL) explain themselves. Anything unexpected says `Check failed.` and leaks no internals.

Real example responses live in [packages/mcp/test/fixtures/examples.json](../packages/mcp/test/fixtures/examples.json) and are schema checked in CI.

## check_token_risk

Input: `{ "mint": "<base58 Solana mint>" }`

Reads the public RugCheck report, plus Helius and GoPlus when `HELIUS_API_KEY` or `GOPLUS_API_KEY` is set. Reports mint authority, freeze authority, holder concentration, LP lock signals, and risk flags. If every upstream fails, the verdict is `unknown`, never `safe`.

## check_launchpad_site

Input: `{ "url": "https://..." }`

Blocks private and local URLs first. Then checks known official launchpads, a curated high-risk list, lookalike and phishing patterns, redirects, and domain age. An official host is a safe identity, not a token endorsement.

## verify_fee_claims

Input: `{ "claim": "<the sentence>", "venue": "<optional venue>" }`

Compares a fee or payout sentence to a curated, dated schedule of published fee docs for pump.fun, Raydium, Jupiter, Meteora, and Moonshot. Flags mismatches and unverifiable claims.

## get_safe_onboarding_guide

Input: `{ "goal": "<what you are trying to do>" }`

Returns read-only steps for exploring tokens, vetting a launchpad, or setting up an AI agent.

## Transports

- stdio (default): `npx -y @solmarshal/mcp`
- Streamable HTTP: `npx -y @solmarshal/mcp http` serves `/mcp` and `/health`
- Hosted: https://mcp.solmarshal.dev

More at https://solmarshal.dev/docs
