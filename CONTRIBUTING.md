# Contributing

Thanks for helping make solmarshal better.

1. Fork and branch from `main`.
2. `npm ci`, then `npm run check` (lint, typecheck, tests with coverage, build, smoke).
3. Keep every tool non-custodial. Pull requests that request, store, or handle a private key or seed phrase, or that sign or send a transaction on the server, will be closed. Prepare tools may only return unsigned transactions or wallet links, after a declared safety check.
4. Every verdict needs a citation. New data sources need a URL and a retrieval time.
5. Brand and copy rules (enforced by `npm run lint`): write solmarshal in lowercase, no em dashes, no secrets.
6. Update the README and `docs/` in the same pull request as the feature.

By contributing you agree your work is released under the MIT license.
