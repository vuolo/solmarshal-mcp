# solmarshal tools

15 tools in 8 groups. Generated from packages/mcp/src/catalog.ts, do not edit by hand.

solmarshal never holds a key, never asks for a seed phrase, and never signs or sends a transaction. Read tools return cited facts. Prepare tools return an unsigned transaction or a wallet link for the user's own wallet, after a safety check. Every fee is off.

## Response shape

Every success response is JSON with `verdict` (`safe`, `caution`, `high_risk`, `unknown`, `info`, or `blocked`), `summary`, `confidence`, `citations`, `freshness`, `readOnly: true`, `data`, and optional `suggestedNextTools`. `safe` means no red flags were found in the checks that ran. It is never a guarantee. Errors come back as `{ "error": "...", "readOnly": true }` with `isError: true`.

Real example responses live in [packages/mcp/test/fixtures/examples.json](../packages/mcp/test/fixtures/examples.json) and are schema checked in CI.

## safety checks

Spot rugs, fake sites and fee lies before you click anything.

### check_token_risk

**token safety check.** Checks a token for red flags: extra supply, frozen accounts, and whale-held supply.

Solana mint check. Returns a cited verdict on mint authority, freeze authority, holder concentration, and LP lock signals. Never touches a wallet.

Type: read. Sources: RugCheck.

| Parameter | Type | Required | Description |
| --- | --- | --- | --- |
| `mint` | string | yes | Solana mint address in base58. |

### check_launchpad_site

**site safety check.** Tells you if a launchpad or mint site looks like a phishing copy.

Site check. Blocks private and local URLs, then returns a cited verdict on known launchpads, phishing patterns, and domain age.

Type: read. Sources: RDAP.

| Parameter | Type | Required | Description |
| --- | --- | --- | --- |
| `url` | string | yes | http or https URL of the site to check. |

### verify_fee_claims

**fee claim check.** Checks a promised fee or payout against the venue's published numbers.

Compares a marketing or fee sentence to a curated, dated fee schedule for pump.fun, Raydium, Jupiter, Meteora, and Moonshot. Flags mismatches and unverifiable claims.

Type: read. Sources: published venue fee docs.

| Parameter | Type | Required | Description |
| --- | --- | --- | --- |
| `claim` | string | yes | The fee or payout sentence to check, in the original words. |
| `venue` | string | no | Optional venue name if the sentence does not say it. |

### get_safe_onboarding_guide

**safe start guide.** Plain-English first steps for whatever you are trying to do.

Returns plain-English steps for exploring tokens, vetting a launchpad, or setting up an AI agent. No wallet and no transaction.

Type: read. Sources: solmarshal guides.

| Parameter | Type | Required | Description |
| --- | --- | --- | --- |
| `goal` | string | yes | What you are trying to do, in plain language. |

## research

Price, liquidity, holders and socials for any Solana token.

### get_token_info

**token research.** Price, liquidity, volume, top holders and official links for a token.

Research a Solana mint: USD price, liquidity, 24h volume and change, market cap, supply, decimals, mint and freeze authority, top-holder concentration, and the project's listed website and socials. Cited, read only.

Type: read. Sources: DexScreener, Solana RPC, Jupiter.

| Parameter | Type | Required | Description |
| --- | --- | --- | --- |
| `mint` | string | yes | Solana token mint address in base58. |

### search_tokens

**token search.** Finds the real token behind a name or ticker and flags copycats.

Search Solana tokens by name, ticker, or mint. Returns candidates ranked by liquidity with verification hints, and warns when several tokens share the same ticker, which is how impersonators trap buyers.

Type: read. Sources: Jupiter, DexScreener.

| Parameter | Type | Required | Description |
| --- | --- | --- | --- |
| `query` | string | yes | Token name, ticker, or mint address. |

## alerts and watchlists

Watch tokens for price moves, liquidity pulls and risk changes.

### check_watchlist

**watchlist alerts.** Checks your watched tokens against your price and liquidity rules.

Evaluate a watchlist of up to 25 Solana mints against alert rules (price above or below, 24h change, liquidity floor, optional risk re-check). Returns which rules fired right now. Stateless: your agent stores the list and polls on its own schedule.

Type: read. Sources: DexScreener, RugCheck.

| Parameter | Type | Required | Description |
| --- | --- | --- | --- |
| `items` | array | yes | Watchlist entries with their alert rules. |

## portfolio

See what a wallet holds and what it is worth, from public data.

### get_wallet_portfolio

**portfolio.** Shows what a wallet holds, what it is worth, and the 24h change.

Read a Solana wallet by public address: SOL and SPL token balances (Token and Token-2022), USD values from public market data, an estimated 24h change in value, and an NFT count. Public data only. Never asks for a key.

Type: read. Sources: Solana RPC, DexScreener.

| Parameter | Type | Required | Description |
| --- | --- | --- | --- |
| `owner` | string | yes | Public wallet address to read in base58. |

## swaps

Route and price from Jupiter, and ready-to-sign swaps with your limits built in.

### get_swap_quote

**swap quote.** Shows the route and price from Jupiter before you commit.

Route and price from Jupiter for a Solana swap, with price impact, minimum received after slippage, the route, and a safety read on the token you would receive. No transaction is built.

Type: read. Safety check first: check_token_risk on the output token. Sources: Jupiter, RugCheck.

| Parameter | Type | Required | Description |
| --- | --- | --- | --- |
| `inputMint` | string | yes | Mint of the token you pay with (So11111111111111111111111111111111111111112 for SOL) in base58. |
| `outputMint` | string | yes | Mint of the token you want in base58. |
| `amount` | string | yes | Amount of the input token in normal units, for example 0.5 for half a SOL. |
| `slippageBps` | number | no | Slippage in basis points. Defaults to your policy, or 100 (1%). |

### build_swap_transaction

**ready-to-sign swap.** Builds a swap your own wallet signs, after a safety check and your limits.

Builds an unsigned Jupiter swap transaction for the user's own wallet to sign. Runs a mandatory safety check on the output token first and enforces the user's policy (max slippage, max amount, allow and deny lists). Refuses high-risk tokens. solmarshal never signs or sends.

Type: prepares an action for the user's own wallet to sign. Safety check first: check_token_risk on the output token, then the user policy (slippage, amount, allow and deny lists). High risk is always refused.. Sources: Jupiter, RugCheck.

| Parameter | Type | Required | Description |
| --- | --- | --- | --- |
| `inputMint` | string | yes | Mint of the token you pay with (So11111111111111111111111111111111111111112 for SOL) in base58. |
| `outputMint` | string | yes | Mint of the token you want in base58. |
| `amount` | string | yes | Amount of the input token in normal units, for example 0.5 for half a SOL. |
| `slippageBps` | number | no | Slippage in basis points. Defaults to your policy, or 100 (1%). |
| `userPublicKey` | string | yes | The user's own wallet address. It pays fees and is the only signer in base58. |
| `policy` | object | no | The user's limits. Omit to use the safe defaults. |

## token launch

A guided launch plan with impersonation, site and fee checks.

### plan_token_launch

**launch planner.** A step-by-step launch plan with copycat, site and fee checks.

Guided token launch plan for pump.fun, Raydium LaunchLab, Meteora, or Moonshot. Checks the ticker for impersonation, checks the project site, lists the venue's published fees, and returns the steps plus the venue link where the user's own wallet signs. Includes legal and safety warnings.

Type: prepares an action for the user's own wallet to sign. Safety check first: ticker impersonation search, check_launchpad_site on the project site, and the venue fee schedule. Sources: Jupiter, DexScreener, published venue fee docs.

| Parameter | Type | Required | Description |
| --- | --- | --- | --- |
| `name` | string | yes | Token name. |
| `symbol` | string | yes | Ticker, without the $. |
| `launchpad` | "pump.fun" or "raydium-launchlab" or "meteora" or "moonshot" | no | Where to launch. |
| `website` | string | no | Project website, if any. It gets a site safety check. |
| `devBuySol` | number | no | How much SOL the creator plans to buy at launch. |

## nfts

Collections, floor prices, holdings and safe buy links.

### get_nft_collection

**nft collection.** Floor price, listings and volume for an NFT collection.

NFT collection stats by Magic Eden collection symbol: floor price, listed count, 24h average price, 7d volume, and the cheapest current listings.

Type: read. Sources: Magic Eden.

| Parameter | Type | Required | Description |
| --- | --- | --- | --- |
| `symbol` | string | yes | Magic Eden collection symbol, for example okay_bears (from the collection URL). |

### get_wallet_nfts

**nft holdings.** Lists the NFTs a wallet holds, grouped by collection with floors.

List NFTs held by a Solana wallet, grouped by collection, with floor prices for the largest collections. Public data only.

Type: read. Sources: Magic Eden.

| Parameter | Type | Required | Description |
| --- | --- | --- | --- |
| `owner` | string | yes | Public wallet address to read in base58. |

### prepare_nft_purchase

**nft buy link.** Checks a listing against your limits and hands you a buy link for your own wallet.

Looks up the live listing for an NFT mint, checks the price against the user's policy and the collection floor, flags overpriced or unverified listings, and returns the marketplace page where the user's own wallet signs.

Type: prepares an action for the user's own wallet to sign. Safety check first: collection verification, price against floor, the user's max price, and the user policy. Sources: Magic Eden.

| Parameter | Type | Required | Description |
| --- | --- | --- | --- |
| `mint` | string | yes | NFT mint address in base58. |
| `buyer` | string | yes | The user's own wallet address in base58. |
| `maxPriceSol` | number | no | Highest price the user will pay, in SOL. |
| `policy` | object | no | The user's limits. Omit to use the safe defaults. |

## agent mode

Limits, approvals and a log for every action your agent takes.

### check_agent_policy

**agent limits.** Checks an action against your limits before your agent does anything.

Evaluate a proposed agent action (swap, NFT buy, or launch) against the user's policy: per-action and daily USD caps, max slippage, allow and deny lists, and approval rules. Returns allow, needs_approval, or deny, plus a log entry to store. Call with no policy to get the default template.

Type: read. Sources: solmarshal policy engine.

| Parameter | Type | Required | Description |
| --- | --- | --- | --- |
| `policy` | object | no | The user's policy. Omit to get the default template. |
| `action` | object | no | The action to evaluate. Omit to only validate the policy. |

## Agent policy

Pass as `policy` to build_swap_transaction, prepare_nft_purchase, or check_agent_policy.

| Parameter | Type | Required | Description |
| --- | --- | --- | --- |
| `maxSlippageBps` | number | no | Highest slippage the user accepts, in basis points. 100 = 1%. Hard cap 1000. |
| `maxActionUsd` | number | no | Largest single action in USD. Over this needs explicit approval. |
| `maxDailyUsd` | number | no | Daily USD cap across actions. Send spentTodayUsd with each action. |
| `allowMints` | array | no | If set, only these output mints are allowed. |
| `denyMints` | array | no | Output mints that are always refused. |
| `allowUnknownRisk` | boolean | no | Allow tokens whose safety check could not complete. Default false. |
| `allowCaution` | boolean | no | Allow tokens with a caution verdict. Default true. |
| `approval` | "always" or "over_limit" | no | always: every action needs the user's approval. over_limit: only actions over a cap do. |
