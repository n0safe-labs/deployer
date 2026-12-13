# C02 — release integrity and replay: integration notes

Branch `rewrite-v3`. This document lists every edit that must be made **outside** the
C02-owned files (shared barrels, table ownership, the runtime deployment router) and
the deliberate degraded paths. C02 never commits or pushes.

Migration slots owned by C02: **0152, 0153, 0154 only**.

| Slot | Directory                                    | Purpose                                      |
| ---- | -------------------------------------------- | -------------------------------------------- |
| 0152 | `20261213100000_0152_deployment_manifests`   | sealed release manifest, one row per attempt |
| 0153 | `20261213101000_0153_deployment_jobs`        | durable deployment job attempt ledger        |
| 0154 | `20261213102000_0154_deployment_job_indexes` | attempt/claim read and lease indexes         |

All three are hand-written, additive and idempotent; there is no journal entry. Other
waves create their own slots in the same directory (0151/0160 were present while C02
ran); C02 touches none of them.

## 1. Schema registration (shared barrel — apply at integration)

`packages/nest/schema/src/global/runtime/index.ts`

```ts
export * from './deployment-manifest'
export * from './deployment-job'
```

Runtime code imports the new tables by deep path
(`@deployer/nest-schema/global/runtime/deployment-manifest`,
`…/deployment-job`), so the apps compile before the barrel is touched. The barrel is
what makes the tables part of the global schema and makes the ownership test below
enforce them.

Rebuild the package types after applying:

```
cd packages/nest/schema && bun run build:types
```

## 2. Table ownership (shared file — apply at integration)

`packages/nest/schema/src/ownership/table-ownership.ts`, runtime section (beside
`deployments: 'runtime',` and the queue entries):

```ts
deployment_manifests: 'runtime',
deployment_jobs: 'runtime',
```

No `SHARED_TABLES` entry: only svc-runtime reads and writes both. Two deliberate
foreign-key choices make retention safe:

- `deployment_manifests.deployment_id` → `deployments(id) ON DELETE CASCADE`: the seal
  belongs to the attempt and dies with it.
- `deployment_jobs.queue_job_id` → `deployment_queue_jobs(id) ON DELETE SET NULL`: the
  attempt history survives the queue's terminal-row prune; `deployment_id` still
  cascades.

Until the entries are added, `table-ownership.spec.ts` cannot see the tables because
they are not exported by the schema barrel; add both lines before running that spec.

## 3. Runtime deployment router (owned module, already edited)

`packages/contracts/runtime/modules/deployment/index.ts` sits inside the C02-owned
`packages/contracts/runtime/modules/deployment/**` path and was edited by C02. This is
not the root contract barrel; the runtime `contract-surface.spec.ts` asserts both
directions (every contracted procedure has a handler, and no route is served that the
contract does not declare), so the procedures must be in the aggregate:

```ts
import {
    deploymentPassportContract,
    deploymentReplayContract,
    deploymentRollbackFromManifestContract,
} from './passport'

// deploymentContract.router, beside `retry` / `probeHealth`:
replay: deploymentReplayContract,
rollbackFromManifest: deploymentRollbackFromManifestContract,
getPassport: deploymentPassportContract,

// bottom of the file:
export * from './passport'
```

No root barrel change is needed: `packages/contracts/runtime/index.ts` already
re-exports `./modules/deployment`. Rebuild types after the edit:

```
cd packages/contracts/runtime && bun run build:types
```

If the aggregate declaration type ever hits TS7056, `passport.ts` also exports
`deploymentReleaseActionsRouter` (same three procedures, `/deployments` prefix). The
BFF already binds that router directly, so only the runtime aggregate and its
contract-surface composition would need to change.

## 4. BFF contracts and console build

`packages/contracts/bff/modules/releases.ts` gained `passport`, `replay` and
`rollbackFromManifest` and adds them to `releasesContract`. The BFF root barrel already
re-exports `./modules/releases`; no root edit.

The dashboard reads the new types from `@deployer/bff-contracts`'s `dist/types`, so
before the dashboard gate/type-check:

```
cd packages/contracts/bff && bun run build:types
```

No nav, route, app-module or root `package.json` change: the passport is a read-only
sheet on the existing release page and replay is an action on it.

## 5. Runtime module wiring (applied, not a snippet)

`apps/api/tier/runtime/src/modules/deployment/deployment.module.ts` binds the attempt
ledger into the existing lifecycle factory:

```ts
jobLedger: new DeploymentJobLedger.live(runtimeDbOver(database)),
```

`jobLedger` is optional on the lifecycle, defaulting to an in-memory ledger, so unit
constructions and the queue's existing specs are unchanged. No provider was added.

## 6. Invariants the integration must not weaken

- **Sealed before side effects.** `deployment_manifests` is written in the same
  transaction as the deployment INSERT (trigger, retry, rollback, replay, promote),
  before the queue job exists. Every later manifest mutation (artifact, supply chain,
  schema migration, builder selection, patches, image prune) goes through
  `DeploymentRepository.mergeReleaseManifest`, which re-seals body + integrity hash +
  extracted columns in one transaction.
- **Typed refusals, never a rebuild.** `replay` and `rollbackFromManifest` verify the
  seal (`manifest_missing` / `manifest_tampered` / `manifest_foreign`, all 409). The
  passport returns a `manifestRefusal` on the read model instead of a 404.
- **Replay is not a build.** `deployments.replay` copies the sealed manifest, records
  the verified image/digest on the new row, and queues a `deploy` job with
  `context.replay = true`. The queue worker skips the builder for that flag;
  `completeQueueJob` runs `deployFromManifest({mode: 'replay'})`. A pruned image is a
  visible terminal refusal.
- **The gates stay B02's.** Replay resolves the same approval gate, release hold and
  capacity gate as `retryDeployment`; `rollbackFromManifest` delegates to the existing
  `rollbackDeployment`, so release-policy, schedule and approval behaviour is
  unchanged.
- **No terminal overwrite.** `deployment_jobs` attempt rows are guarded by
  `(status IN ('claimed','running'), lock_token)`. A late worker's completion throws
  `DeploymentJobConflict` (`stale_job_result`) and writes nothing; a claim records its
  attempt before the job is announced, so an unrecorded attempt never runs.
- **No secret values.** The seal carries the existing manifest body (env entries are
  `{ref, hash}` only) and hashes; the passport exposes plan/runner/scan facts, not the
  effective config.

## 7. Degraded paths (deliberate)

- A deployment created before 0152 has no seal. The passport reports
  `manifest_missing`; `replay` and `rollbackFromManifest` refuse with the typed error.
  A fresh deploy creates the row; nothing reconstructs one from mutable config.
- `sealDeploymentManifest` skips rows that lack `organizationId` — only partial test
  doubles/projections, never a real deployment row (`organization_id` is NOT NULL).
- A housekeeping queue job without `payload.deploymentId` cannot satisfy the attempt
  ledger's FK. Its claim is logged and runs without a ledger row (named skip, never a
  silent one).
- Heartbeat, cancel and reap ledger writes are best-effort: the queue heartbeat/cancel
  is authoritative, and a ledger blip is logged. A terminal completion is not
  best-effort: a refusal is a typed conflict and no success is recorded.
- The passport timeline reads at most 200 deployment log lines and 20 queue jobs per
  attempt; a very long release shows the newest/oldest bounded window plus the explicit
  terminal step, not every line.
- The manifest row is additive to `deployments.release_manifest`; the existing JSON
  copy remains the worker's working copy so no reader or replay path had to be
  rewritten.
- No Postgres ran in this workspace: the migrations were not executed and no EXPLAIN
  was taken. Apply them with the runtime migrator on the dev stack and run the
  queue/repository e2e suites there before claiming database-level proof.

## 8. Validation

Commands were run one at a time on purpose: this host restarts under parallel
build/test load. Results on the integrated tree:

| Workspace / target           | Command                                                      | Result                                                                                                                                                  |
| ---------------------------- | ------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `packages/nest/schema`       | `bun check --no-script`                                      | **pass** — no type errors (141 files)                                                                                                                   |
| `packages/nest/schema`       | `global-migrations.spec.ts`, `table-ownership.spec.ts`       | **pass** — 4 + 4 tests                                                                                                                                  |
| `packages/contracts/runtime` | `bun check --no-script`                                      | **pass** — no type errors (121 files)                                                                                                                   |
| `packages/contracts/bff`     | `bun check --no-script`                                      | **pass** — no type errors (73 files)                                                                                                                    |
| runtime — manifest/passport  | `deployment-manifest.spec.ts`, `deployment-passport.spec.ts` | **pass** — 13 + 4 tests                                                                                                                                 |
| runtime — repository         | `deployment.repository.spec.ts`                              | **pass** — 11 tests                                                                                                                                     |
| runtime — service            | `deployment.service.spec.ts`                                 | **pass** — 161 tests                                                                                                                                    |
| runtime — contract surface   | `contract-surface.spec.ts`                                   | **pass** — 3 tests                                                                                                                                      |
| runtime — attempt ledger     | `deployment-job-ledger.spec.ts`                              | **pass** — 6 tests                                                                                                                                      |
| runtime — queue lifecycle    | `deployment-queue-lifecycle.service.spec.ts`                 | **pass** — 30 tests                                                                                                                                     |
| runtime — queue worker       | `deployment-queue.worker.service.spec.ts`                    | **pass** — 31 tests                                                                                                                                     |
| runtime app                  | `bun check --no-script`                                      | **pass** — no type errors (1,130 files)                                                                                                                 |
| BFF — releases               | `releases.service.spec.ts`                                   | **pass** — 30 tests                                                                                                                                     |
| BFF app                      | `bun check --no-script`                                      | **pass** — no type errors (863 files)                                                                                                                   |
| dashboard — releases         | `authority.spec.ts`, `models.spec.ts`                        | **pass** — 42 tests                                                                                                                                     |
| dashboard app                | `bun check --no-script`                                      | **1 unrelated error**: `src/app/(app)/settings/integrations/notifications/_components/acks-panel.tsx:109` (untracked file from another bundle, not C02) |

The dashboard gate is red only on that untracked notifications panel; the C02 release
files type-check and their tests pass. No Postgres migration execution or EXPLAIN was
performed in this workspace (see §7).
