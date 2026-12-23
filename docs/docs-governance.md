# Docs governance

This page owns two docs-governance mechanisms: the generated source-linked
catalogue and the docs-same-change gate. The repository rule behind both is in
root [`AGENTS.md`](../AGENTS.md): a new concept, route, contract, table or
script updates its documentation in the same change set.

## Source-linked catalogue

[`docs/feature-catalogue.md`](./feature-catalogue.md) is **generated** from
live repository sources. Never hand-edit it; re-run the generator with the
source change and commit the diff. It is deterministic and sorted, and the
script uses only `node:*` built-ins plus the existing workspace sources (no new
dependencies).

| Section           | Source of truth                                                              | How it is derived                                                                                                                                                                                                |
| ----------------- | ---------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Feature waves     | `docs/feature-wave/[A-Z]00-roadmap.md`, `docs/feature-wave/*-integration.md` | Markdown `Bundle` tables (features, slots/migrations) and integration record headings, linked to the source line.                                                                                                |
| Dashboard routes  | `apps/dashboard/src/app/**/route.info.ts`                                    | Route folder path with route groups such as `(app)` removed; `Route.name`, `page` and `layout` flags; linked to the `Route` declaration. The generated `src/routes/index.ts` registry is not imported or parsed. |
| Contract packages | `packages/contracts/*/index.ts` barrels                                      | Relative `export * from` / `export { … } from` statements, resolved to module files; test specs are excluded.                                                                                                    |
| Table ownership   | `packages/schema/src/ownership/table-ownership.ts`                           | Imports `TABLE_OWNERSHIP`, `SHARED_TABLES` and `INFRASTRUCTURE_TABLES` (the module has no runtime imports) and groups tables by writer/owner with shared-reader and infrastructure notes.                        |

Commands, from the repository root:

```bash
bun --bun scripts/gen-docs-catalogue.ts           # write docs/feature-catalogue.md (default)
bun --bun scripts/gen-docs-catalogue.ts --check   # read-only; exit 1 when stale/missing
```

The generator's pure parsing/formatting functions live in
[`scripts/gen-docs-catalogue.ts`](../scripts/gen-docs-catalogue.ts) and are
covered by [`scripts/__tests__/gen-docs-catalogue.spec.ts`](../scripts/__tests__/gen-docs-catalogue.spec.ts).

Limits, stated honestly: the catalogue is a source index, not a product
narrative. Stale historical docs (`docs/feature-status/**`, dated audits and
superseded setup notes) are intentionally not catalogue sources. A route added
but not yet reflected in `src/routes/index.ts` still appears from its
`route.info.ts` file; the generated registry remains a separate gate/derivation.

## Docs-same-change gate

[`scripts/check-docs-same-change.ts`](../scripts/check-docs-same-change.ts)
maps changed source areas to the docs globs that must change in the same change
set. Only mapped areas trigger; unrelated components, tests, root config and
docs-only edits pass.

| Rule               | Sources that trigger it                                                                                                                           | A matching docs change                                                                                                                          |
| ------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------- |
| `dashboard-route`  | `apps/dashboard/src/app/**/route.info.ts`, `apps/dashboard/src/lib/nav/nav.ts`, `apps/dashboard/src/app/**/settings-areas.ts`                     | `docs/architecture/**`, `docs/feature-catalogue.md`, `docs/reference/**` or `apps/doc/content/docs/**`                                          |
| `contract`         | `packages/contracts/**/index.ts` and `packages/contracts/**/modules/**/*.ts` (non-spec)                                                           | `docs/ORPC-TYPE-CONTRACTS.md`, `docs/architecture/**`, `docs/feature-catalogue.md`, `docs/reference/**` or `apps/doc/content/docs/reference/**` |
| `schema-ownership` | `packages/schema/src/ownership/table-ownership.ts`, `packages/schema/src/global/**/*.ts` (non-spec), `packages/schema/migrations/global/**/*.sql` | `docs/architecture/**`, `docs/feature-catalogue.md`, `docs/reference/**` or `apps/doc/content/docs/reference/**`                                |
| `script`           | `scripts/**` source files (excluding `scripts/__tests__/**`, `scripts/lib/**`, `scripts/vitest.config.mts` and specs)                             | `docs/docs-governance.md`, `docs/README.md`, `docs/architecture/**`, `docs/runbooks/**` or `AGENTS.md`                                          |
| `feature-wave`     | `docs/feature-wave/**`                                                                                                                            | `docs/feature-catalogue.md`, `docs/reference/**` or `apps/doc/content/docs/**`                                                                  |

Commands:

```bash
# Compare working tree against merge-base of origin/rewrite-v3 (default)
bun --bun scripts/check-docs-same-change.ts
# Explicit base ref or GitHub PR base env
bun --bun scripts/check-docs-same-change.ts --base origin/rewrite-v3
GITHUB_BASE_REF=rewrite-v3 bun --bun scripts/check-docs-same-change.ts
# Synthetic path list (tests / local dry runs; no git call)
bun --bun scripts/check-docs-same-change.ts --files docs/feature-wave/I00-roadmap.md,docs/feature-catalogue.md
```

Resolution details: `--base <ref>` wins, then `$GITHUB_BASE_REF` (tries
`origin/<ref>` then `<ref>`), then `origin/rewrite-v3` / `rewrite-v3`. The
script runs `git diff --name-only` against the merge-base (falling back to the
base commit itself). If git is unavailable, the cwd is not a repository, or no
base ref resolves, it prints `SKIP: docs-same-change — …` and exits `0` rather
than inventing a failure. Violations name each source, the acceptable docs
globs and a hint, and exit `1`. Malformed CLI arguments exit `2`.

CI wiring (primary owns `ci.yml` and root `package.json`):

- `checks.scripts`: add `check:docs-catalogue` and `check:docs-catalogue:test`
  so stale generated docs fail CI.
- Run the same-change gate in a job whose checkout has `fetch-depth: 0` (the
  `build` job already does), passing `--base
"${{ github.event.pull_request.base.sha || github.event.before || 'origin/rewrite-v3' }}"`
  with `GITHUB_BASE_REF: ${{ github.base_ref }}` in env. The reusable `checks`
  job's checkout depth is not guaranteed, so do not rely on the default base
  ref there.

The pure mapping/glob functions and their pass/fail/edge-case coverage are in
[`scripts/__tests__/check-docs-same-change.spec.ts`](../scripts/__tests__/check-docs-same-change.spec.ts);
targeted runs use `scripts/vitest.config.mts`.

## Migration and schema-compatibility gates

Two repository scripts back the I06 migration policy, following the same
pattern (pure exported checker plus a thin CLI, specs in `scripts/__tests__/`,
wired through root `package.json` and CI):

- [`scripts/check-migrations-expand-contract.ts`](../scripts/check-migrations-expand-contract.ts)
  is the CI expand/contract lint over changed global migrations
  (`packages/schema/migrations/global/**/migration.sql`). Additive/expand SQL
  always passes. Destructive DDL (`DROP TABLE`, `DROP COLUMN`, `RENAME`,
  `ALTER COLUMN ... TYPE`, `DROP CONSTRAINT`) fails
  `EXPAND_CONTRACT_DESTRUCTIVE_WITHOUT_WINDOW` unless the migration carries a
  `-- expand-contract: contract` marker and an earlier migration in the scan set
  touches the same table; `ADD COLUMN ... NOT NULL` without `DEFAULT` fails
  `EXPAND_REQUIRES_BACKFILL` unless the migration carries a `-- backfill:`
  marker. The CLI accepts `--base <ref>` (checks `.sql` files changed in
  `<ref>...HEAD`) or `--files <path...>`. Root scripts are
  `check:migrations-expand-contract` and
  `check:migrations-expand-contract:test`; CI lists both in `checks.scripts`
  and runs the gate in the `build` job as
  `bun --bun scripts/check-migrations-expand-contract.ts --base origin/rewrite-v3`.
- [`scripts/check-schema-compatibility.ts`](../scripts/check-schema-compatibility.ts)
  is the pre-pull schema gate called by `scripts/upgrade.sh` before
  `pull_compose_images()` in both dry-run and real paths. It compares the running
  release/schema with the target release manifest
  (`{ release: { version, schema: { global, minAppVersion } } }`) or explicit
  flags (`--current-version`, `--current-schema`, `--target-version`,
  `--target-schema`, `--required-app-version`/`--min-app-version`,
  `--cluster-schema`, defaulting to the current schema). Missing or unreadable
  inputs and missing state are never healthy: a refusal is a typed JSON object
  on stderr (`{ ok: false, code, reason, dependency?, manualPath }`) with exit
  `1`, using the shared refusal codes `SCHEMA_BEHIND`, `SCHEMA_AHEAD`,
  `SCHEMA_INCOMPATIBLE` and `SCHEMA_STATE_UNKNOWN` (the pre-pull gate emits
  `SCHEMA_BEHIND`, `SCHEMA_INCOMPATIBLE` and `SCHEMA_STATE_UNKNOWN`;
  `SCHEMA_AHEAD` is the fleet service's local-ahead verdict); success prints
  `PASS:` and exits `0`.

Specs:
[`scripts/__tests__/check-migrations-expand-contract.spec.ts`](../scripts/__tests__/check-migrations-expand-contract.spec.ts)
and
[`scripts/__tests__/check-schema-compatibility.spec.ts`](../scripts/__tests__/check-schema-compatibility.spec.ts)
are included in `scripts/vitest.config.mts` and run together via
`bun run check:migrations-expand-contract:test` (targeted with
`bun --bun vitest run --config scripts/vitest.config.mts <spec>`).

## J10 docs/DX guards

The J-wave docs/DX bundle adds these root checks and their specs (all specs
live in `scripts/__tests__/` and are included in `scripts/vitest.config.mts`,
so `check:dashboard-polling:test` and the per-check `:test` scripts run them):

| Script / command                             | What it proves                                                                                                                                                                                                                                              |
| -------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `scripts/check-runbook-links.ts`             | `docs/runbooks/*.md` relative links and `docs/feature-wave/*.md` / `docs/runbooks/*.md` manual-path literals resolve to an existing file and heading/anchor; the `docs/runbooks/disaster-recovery.md` alias links the canonical B05 runbook and I07 anchor. |
| `scripts/check-readme-env.ts`                | `README.md` quickstart `bun run <script>` commands exist in root `package.json`; the README env table keys exist in `.env.example` with no duplicates and covers the core local variables.                                                                  |
| `scripts/pr-conflict-triage.ts`              | Offline/`gh`-fed PR overlap triage for the multi-worktree PR wave: deterministic pair/hot-file report plus `--json`; pure evaluator covered by specs.                                                                                                       |
| `scripts/check-query-cost.ts`                | Paginated runtime/database list contracts keep bounded `maxLimit`/inline `limit` (<= 500) and default <= max, and the shared filter builder still clamps to `PAGINATION_MAX_LIMIT`.                                                                         |
| `scripts/audit-pagination-limits.ts`         | Ratchet audit of contract `batchSize`/`cursor` fields: every unbounded legacy field is named with a reason in the baseline; a new unbounded field fails.                                                                                                    |
| `scripts/check-contract-surface-coverage.ts` | Every contract in the runtime/fleet/project root routers is composed by that service's `contract-surface.spec.ts`, and the BFF HTTP surface spec still walks `appContract`.                                                                                 |
| `scripts/check-ci-workflow-docs.ts`          | Every `.github/workflows/ci.yml` `checks.scripts` entry and `bun run` reference exists in root `package.json`, and the multi-worktree PR wave runbook exists with its required links/terms.                                                                 |
| `packages/shared-utils/src/testing/clock.ts` | Deterministic `TestClock` helper for new specs (`now`, `nowMs`, `iso`, `advance`, `set`, `reset`); no wall-clock reads.                                                                                                                                     |

`docs/runbooks/upgrade.md#schema-compatibility-gate` documents the pre-pull
schema gate in `scripts/upgrade.sh` (including the three env vars that enable
it and the skip-warning path); `scripts/__tests__/upgrade-runbook-truth.spec.ts`
pins that truth. `docs/runbooks/multi-worktree-pr-wave.md` documents the wave
workflow itself and is checked by `check:ci-workflow-docs`.

## Archived superseded docs

Superseded docs/checklists/prompts move under
[`archive/docs/`](../archive/docs/README.md) with a one-line reason per file.
The archive is outside the root workspaces, lint, format and build, and is
historical only. The initial archived set is `EFFECT-MIGRATION-PROMPT.md`,
`dashboard-tree-handoff-prompt.md`, `domain-system-deep-audit.md` and
`enhancement-overview-50.md`; none had live inbound links. Do not archive
canonical architecture pages, runbooks or `docs/feature-wave/**` records.
