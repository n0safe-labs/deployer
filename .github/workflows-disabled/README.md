# Disabled workflows

GitHub only runs files in `.github/workflows/`. These are kept for reference and are **not** active:

- `deploy.yml.disabled`: builds and pushes the platform images (BFF tier, node-agent, setup, web, doc,
  scanner-runner) to GHCR, multi-arch, with a digest-pinned release manifest. It refuses to publish unless
  `ci.yml` already passed for the same commit. Deployer is the product under development; it must not be
  deployed by CI, so this stays off until it is deliberately re-enabled (and the release host pulls the
  published digests instead of building).
- `ci.legacy.yml.disabled`: the pre-split CI (assumed the monorepo root). Replaced by `workflows/ci.yml`, which calls the
  org's reusable `bun-ci` workflow.
