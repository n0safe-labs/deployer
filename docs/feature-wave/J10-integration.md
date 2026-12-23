# J10 — Docs, DX, performance & testing: integration record

Bundle **J10** of the J-wave (`docs/feature-wave/J00-roadmap.md`): 10 docs/DX,
performance and testing features. Worktree
`/Users/mathis/.local/share/opencode/worktree/j10`, branch `j10-docs-dx`, PR
target `jwave`. No schema tables or migrations were added; no generated
OpenAPI/SDK artifacts were regenerated.

## 1. Features shipped

| #   | Feature                                                         | Delivered                                                                                                                                                                                                                                                     |
| --- | --------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 1   | J-wave roadmap + integration ledger                             | J-wave roadmap/ledger from the primary (`J00-roadmap.md`, `J00-integration-ledger.md`) plus this integration record and regenerated `docs/feature-catalogue.md`.                                                                                              |
| 2   | DR manual recovery runbook link/alias verification test         | `docs/runbooks/disaster-recovery.md` alias, `scripts/check-runbook-links.ts` + spec: markdown relative links/anchors and fleet/contract/dashboard manual-path literals resolve to real files and sections/anchors.                                            |
| 3   | Upgrade schema-gate runbook truth/documentation update          | `docs/runbooks/upgrade.md#schema-compatibility-gate` documents the real `scripts/upgrade.sh` gate sequence, skip-warning behavior, env inputs, refusal codes and manual path; `scripts/__tests__/upgrade-runbook-truth.spec.ts` pins it.                      |
| 4   | README quickstart env-table consistency check                   | `README.md` Environment table + `scripts/check-readme-env.ts` + spec: quickstart `bun run` commands exist in `package.json`; env-table keys exist in `.env.example` with no duplicates and core keys covered.                                                 |
| 5   | PR conflict triage helper script + tests                        | `scripts/pr-conflict-triage.ts` + spec: validates/normalizes `gh pr list --json` or `--input` PR lists, deterministically reports overlapping PR pairs, hot files and conflicting PRs as markdown or `--json`.                                                |
| 6   | Query-cost guard test for new paginated runtime/database lists  | `scripts/check-query-cost.ts` + spec: runtime/database list contracts keep bounded `maxLimit`/inline `limit` (<= 500), default <= max, and the shared list builder still clamps (no repository change needed).                                                |
| 7   | Contract-surface spec coverage for J-wave additions             | `scripts/check-contract-surface-coverage.ts` + spec: every contract in the runtime/fleet/project root routers is composed by the matching `contract-surface.spec.ts`; BFF HTTP surface evidence checked.                                                      |
| 8   | Deterministic clock test helper for new specs                   | `packages/shared-utils/src/testing/clock.ts` (`createTestClock`) + specs in shared-utils and `scripts/__tests__/deterministic-clock.spec.ts`; no wall-clock reads.                                                                                            |
| 9   | Batch-size/cursor limit audit + tests for new endpoints         | `scripts/audit-pagination-limits.ts` + spec: scans contract `batchSize`/`cursor` fields (and the framework generated cursor), ratchets legacy unbounded fields in a named baseline, fails new unbounded fields.                                               |
| 10  | CI/workflow doc check for multi-worktree PR wave + helper tests | `docs/runbooks/multi-worktree-pr-wave.md`, `scripts/check-ci-workflow-docs.ts` + spec: CI `checks.scripts` and `bun run` references exist in root `package.json`; wave runbook exists with required links/roles/commands and is linked from `docs/README.md`. |

## 2. Typed refusals and honest limits

- **Runbook link check** — only relative markdown links and `docs/feature-wave|runbooks/*.md` references are verified; external URLs are not fetched. An anchor/section that cannot be resolved is reported, never skipped.
- **README env check** — proves only table/command consistency against `.env.example` and `package.json`; it does not load `.env` or validate runtime values (`check-env` owns that).
- **Schema-gate runbook** — documents that `scripts/upgrade.sh` skips the gate with a warning unless `DEPLOYER_RELEASE_MANIFEST_FILE`, `DEPLOYER_INSTALLED_VERSION` and `DEPLOYER_INSTALLED_SCHEMA_GLOBAL` are set; without `DEPLOYER_RELEASE_MANIFEST_URL`/manifest file no gate is enforced. `SCHEMA_AHEAD` is the fleet service verdict, not emitted by the pre-pull script.
- **Query-cost guard** — static guard over runtime/database list contracts + shared list-builder clamp; it does not add DB query counting. New lists outside those directories rely on their own service guard unless added to `CHECK_DIRS`.
- **Pagination audit** — unbounded legacy `cursor`/`batchSize` fields are listed in the baseline with reasons; fixing them requires contract/snapshot regeneration owned by the relevant bundle. New unbounded fields fail.
- **Contract-surface coverage** — checks root router contract values against the three service surface specs and BFF evidence; it does not boot services (the specs themselves do the route walk).
- **PR conflict triage** — helper only reads PR metadata/files (`gh` or `--input`); it never mutates branches, comments or merges. Missing `gh`/unreadable JSON exits non-zero, never an empty success.

## 3. Pagination limit audit baseline

`scripts/audit-pagination-limits.ts` scans 689 contract/builder files; 41 fields
are bounded and 15 occurrences (10 keys) are legacy unbounded fields named in
`KNOWN_UNBOUNDED` with a reason. Any new unbounded `cursor`/`batchSize` field
fails; a stale baseline entry is reported so the ratchet can shrink.

| Field key                                                                              | Why it is unbounded today                                                                                     |
| -------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------- |
| `packages/contracts/runtime/modules/deployment/stream.ts#cursor`                       | Stream event meta output cursor plus legacy numeric replay query cursor (min(0), no max).                     |
| `packages/contracts/runtime/modules/docker/security/scanning/images/history.ts#cursor` | Legacy input cursor on the scan history query; page `limit` bounded, cursor length uncapped.                  |
| `packages/contracts/bff/modules/builds/service-build.ts#cursor`                        | Legacy input cursor on service build runs query; page `limit` bounded, cursor length uncapped.                |
| `packages/contracts/bff/modules/fleet/fleet.ts#cursor`                                 | Legacy input cursor on fleet image scan history query; page `limit` bounded, cursor length uncapped.          |
| `packages/contracts/runtime-app/modules/databases/index.ts#cursor`                     | Legacy input cursor on runtime database credentials list query; page `limit` bounded, cursor length uncapped. |
| `packages/contracts/runtime-app/modules/metrics/index.ts#cursor`                       | Output cursor (`z.string()`) on runtime metric stream sample/end schemas.                                     |
| `packages/contracts/runtime-app/modules/logs/index.ts#cursor`                          | Output nullable cursor on runtime log tail end event.                                                         |
| `packages/contracts/runtime-app/modules/collectors/schemas.ts#cursor`                  | Persisted collector state record cursor; not a request page limit.                                            |
| `packages/contracts/runtime/modules/log-drains.ts#batchSize`                           | Log drain response schema batch fields (delivery count + drain config); stored/telemetry outputs.             |
| `packages/transport/orpc/src/operations/zod/utils/pagination.ts#cursor`                | Framework-generated optional cursor (`shape.cursor = z.string().optional()`) in pagination builders.          |

`KNOWN_UNBOUNDED_LIMITS` also names one response-shaped inline field:
`packages/contracts/runtime/modules/deployment/queue.ts#limit`
(`deploymentQueueConcurrencySchema` per-project concurrency response field, not
a query page size).

## 4. Files

- Docs: `README.md`, `docs/README.md`, `docs/docs-governance.md`, `docs/runbooks/disaster-recovery.md`, `docs/runbooks/upgrade.md`, `docs/runbooks/multi-worktree-pr-wave.md`, `docs/feature-wave/J10-integration.md`, `docs/feature-catalogue.md` (generated).
- Scripts: `scripts/check-runbook-links.ts`, `scripts/check-readme-env.ts`, `scripts/pr-conflict-triage.ts`, `scripts/check-query-cost.ts`, `scripts/audit-pagination-limits.ts`, `scripts/check-contract-surface-coverage.ts`, `scripts/check-ci-workflow-docs.ts`.
- Tests: `scripts/__tests__/{check-runbook-links,upgrade-runbook-truth,check-readme-env,pr-conflict-triage,check-query-cost,audit-pagination-limits,check-contract-surface-coverage,deterministic-clock,check-ci-workflow-docs}.spec.ts`, `packages/shared-utils/src/testing/clock.spec.ts`.
- Helper: `packages/shared-utils/src/testing/clock.ts`.
- Wiring: `scripts/vitest.config.mts`, root `package.json` scripts, `.github/workflows/ci.yml` `checks.scripts`.

## 5. Shared wiring note for the PR watcher

- `.github/workflows/ci.yml` receives six lines in `checks.scripts` (the new check scripts); the new specs run through the existing `check:dashboard-polling:test` invocation because they are in `scripts/vitest.config.mts`. If J08 also edits `checks.scripts`, keep both sets.
- `docs/docs-governance.md` adds a J10 docs/DX guards table; `docs/feature-catalogue.md` is regenerated via `bun --bun scripts/gen-docs-catalogue.ts` (never hand-edited).

## 6. Validation actually run

- `bun --bun vitest run --config scripts/vitest.config.mts` → 16 files, 208 tests passed.
- `bun --cwd packages/shared-utils test` → 5 files, 27 tests passed.
- `bun --cwd packages/shared-utils run lint` → no problems in 11 files.
- `bun --cwd packages/shared-utils run type-check` → no type errors in 12 files.
- `bun --bun scripts/check-runbook-links.ts` → PASS.
- `bun --bun scripts/check-readme-env.ts` → PASS.
- `bun --bun scripts/check-query-cost.ts` → PASS (39 contract files bounded by max 500; shared builder clamps; 2 repositories paginate).
- `bun --bun scripts/audit-pagination-limits.ts` → PASS (689 files scanned, 41 bounded, 15 unbounded occurrences, all 10 baseline keys known, 0 stale).
- `bun --bun scripts/check-contract-surface-coverage.ts` → PASS.
- `bun --bun scripts/check-ci-workflow-docs.ts` → PASS (35 workflow script entries, 8 bun run references).
- `bun --bun scripts/gen-docs-catalogue.ts --check` → PASS (catalogue up to date).
- `bun --bun scripts/check-docs-same-change.ts --base origin/jwave` → PASS.
