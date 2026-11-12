# Disabled workflows

GitHub only runs files in `.github/workflows/`. These are kept for reference and are **not** active:

- `deploy.yml.disabled`: built and pushed Deployer's service images and scheduled them on a swarm. Deployer is the
  product under development; it must not be deployed by CI, so this stays off until it is deliberately re-enabled.
- `ci.legacy.yml.disabled`: the pre-split CI (assumed the monorepo root). Replaced by `workflows/ci.yml`, which calls the
  org's reusable `bun-ci` workflow.
