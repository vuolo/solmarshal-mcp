# Security

## Non-custodial by design

solmarshal is a non-custodial Solana toolkit MCP server. It never holds a key, never asks for a seed phrase, and never signs or sends a transaction. Prepare tools return an unsigned transaction or a wallet link for the user to approve in their own wallet.

- **Zero wallet connect.** No tool connects to, reads from, or asks for a wallet.
- **Zero private keys.** solmarshal never asks for, accepts, stores, or transmits seed phrases, private keys, or keypair files.
- **Zero signing and zero transactions.** There is no code path that builds, signs, or sends a transaction.
- **No signing on the server.** Every tool is annotated `readOnlyHint: true` and `destructiveHint: false`, and every response carries `readOnly: true`. CI fails if that ever changes.
- **SSRF guard.** Site checks reject private, loopback, link-local, and non-canonical addresses, pin the resolved public IP for the connection, and cap response sizes.
- **Typed, quiet errors.** Expected failures (bad input, rejected URLs) return a typed, user safe message. Anything unexpected returns a generic `Check failed.` with no internal detail.
- **Optional keys stay local.** `HELIUS_API_KEY` and `GOPLUS_API_KEY` are read from the environment, redacted from errors, and never returned.
- **No LLM on the server.** Verdicts are computed from cited public data.

solmarshal has no token. Anyone offering a solmarshal token, airdrop, or wallet connect is not us.

## Repo hygiene

- `.gitignore` blocks `.env*`, keys, certificates, and token files.
- `npm run lint` includes a hygiene check that fails on anything shaped like a secret or private key.
- CI runs a gitleaks scan over full history, `npm audit --audit-level=high`, `npm audit signatures`, and CodeQL.
- Dependencies are pinned and installed with `npm ci` from the committed lockfile.

## Supported versions

| Version | Supported |
| --- | --- |
| 0.1.x | Yes |

## Reporting a vulnerability

Please do not open a public issue for a security problem.

1. Use GitHub private vulnerability reporting: https://github.com/vuolo/solmarshal-mcp/security/advisories/new
2. Include the affected package and version, steps to reproduce, and impact.

You will get an acknowledgement within 72 hours and a fix or plan within 14 days for confirmed issues. Please give us a reasonable window to ship a fix before public disclosure. We credit reporters who want credit.
