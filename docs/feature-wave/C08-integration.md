# C08 — managed data services: integration notes

Branch `rewrite-v3`. This file lists every change that could **not** be made inside the
C08-owned paths because the file is shared with the other workstreams, plus the wiring
that connects the three features. Nothing here is committed or pushed.

- Migration slots owned by C08: **0170, 0171, 0172 ONLY**.
    - `20261213130000_0170_database_operations`
    - `20261213131000_0171_bucket_policies_credentials`
    - `20261213132000_0172_schedule_run_ledger`
      The timestamps are deliberately after C05/C06's `20261213120000`–`20261213122000`
      and leave room for C07's 0167–0169; the folder listing is the journal
      (`packages/schema/src/__tests__/global-migrations.spec.ts`).
- No C08 edit was made to: `apps/api/tier/*/src/app.module.ts`,
  `apps/api/tier/bff/src/bff.module.ts`, `apps/api/tier/bff/src/orpc/**`,
  `packages/schema/src/index.ts`, `packages/schema/src/global/*/index.ts`,
  `packages/schema/src/ownership/table-ownership.ts`,
  the contract barrels (`packages/contracts/runtime/index.ts`,
  `packages/contracts/bff/index.ts`), `packages/capabilities/**`,
  `packages/docker/**`, root `package.json` / `bun.lock` / `turbo.json`, `infra/**`,
  dashboard nav/shell/i18n files.
- `docs/feature-wave/C08-integration.md` is this file (manager-owned).

---

## 1. New tables, columns and ownership

| Table / column                                                                                         | Owner     | Migration | Written by                                 |
| ------------------------------------------------------------------------------------------------------ | --------- | --------- | ------------------------------------------ |
| `database_operations`                                                                                  | `runtime` | `0170`    | runtime managed-database lifecycle service |
| `managed_databases.cpu_limit_millicores`, `.memory_limit_mb` (additive)                                | `runtime` | `0170`    | runtime resize operation                   |
| `bucket_policies`                                                                                      | `runtime` | `0171`    | runtime storage-product policy service     |
| `bucket_credentials`                                                                                   | `runtime` | `0171`    | runtime storage-product credential service |
| `schedule_run_logs`                                                                                    | `runtime` | `0172`    | runtime schedule executor                  |
| `schedule_run_attempts`                                                                                | `runtime` | `0172`    | runtime schedule executor                  |
| `service_schedules.paused_at`, `.paused_by`, `.missed_run_policy`, `.retry_backoff_seconds` (additive) | `runtime` | `0172`    | runtime schedule pause/resume + form save  |
| `service_schedule_runs.actor`, `.scheduled_for`, `.attempt`, `.log_excerpt` (additive)                 | `runtime` | `0172`    | runtime schedule runner/executor           |

Semantics that must survive integration:

- `database_operations.database_id` is a **`ON DELETE SET NULL`** FK: the row that
  records a delete must outlive the database it deleted. `project_id` and
  `database_name` are the durable scope/snapshot.
- `bucket_policies` is one row per bucket (unique `bucket_id`). `status = 'applied'`
  is only written after the S3/MinIO backend accepted the policy document; a rejection
  is persisted as `failed` with a bounded `last_error`.
- `bucket_credentials` stores **metadata only** (access key id, status, origin,
  issued/expiry/revoked times). The sealed secret stays the bucket row's write-only
  `secret_access_key_sealed`; no read model selects it.
- `schedule_run_logs` / `schedule_run_attempts` cascade with the run row. Logs are a
  bounded excerpt (the run also carries `log_excerpt`), never a full log archive.
- `service_schedule_runs.scheduled_for` has a partial unique index per schedule
  (`WHERE scheduled_for IS NOT NULL`): one durable run per fired slot. Manual runs
  have `scheduled_for = NULL` and are attributed to `actor`.
- A paused schedule (`paused_at IS NOT NULL`) is excluded from the due scan and
  produces no `skipped` rows; a manual run of a paused schedule is a typed refusal.

### 1.1 `packages/schema/src/ownership/table-ownership.ts`

Add to the **runtime** section, beside `managed_databases: 'runtime'` and
`service_schedule_runs: 'runtime'`:

```ts
    // C08: the durable managed-database lifecycle ledger. ONE row per create /
    // resize / engine upgrade / backup / restore / credential rotation / delete
    // attempt, with a typed status and `error_code`. `database_id` is SET NULL so
    // the row that records a delete survives the row it deleted.
    database_operations: 'runtime',
    // C08: object-storage bucket policy + per-key credential metadata. The policy
    // row is `applied` only after the S3/MinIO backend accepted the document; the
    // credential row carries no secret (the sealed envelope stays write-only on
    // `storage_buckets`).
    bucket_policies: 'runtime',
    bucket_credentials: 'runtime',
    // C08: the per-attempt schedule ledger and its bounded log chunks. Written by
    // the executor before/after each container attempt; cascades with the run.
    schedule_run_logs: 'runtime',
    schedule_run_attempts: 'runtime',
```

No `SHARED_TABLES` entry: runtime is the only writer and reader.

### 1.2 Schema barrels

`packages/schema/src/global/runtime/index.ts` (add beside `./managed-database`
and `./schedule`):

```ts
export * from './database-operation'
export * from './bucket-policy'
export * from './schedule-run'
```

`storage_buckets` stays exported by the platform barrel; `bucket-policy.ts` lives in
the runtime barrel because the runtime owns the buckets.

> Apply the barrel line and the ownership claim in the SAME change: the ownership
> spec reads the schema through `src/global/index.ts`, so a barrel line without a
> claim fails with unclaimed tables, and a claim without the barrel fails stale.

---

## 2. Runtime contract registration

### 2.1 Managed databases (no barrel edit)

Every C08 database procedure is added to the **existing** `databaseContract` in
`packages/contracts/runtime/modules/database/index.ts`. The barrel already exports the
module, the BFF `databases.ts` spreads `...databaseContract`, and
`contract-surface.spec.ts` composes `database: databaseContract`; so no registry edit
is needed. New route pins live in `modules/database/lifecycle-contract.spec.ts`.

### 2.2 Schedules (no barrel edit)

Every C08 schedule procedure is added to the **existing** `scheduleContract` in
`packages/contracts/runtime/modules/schedule/index.ts`; the barrel already exports
`./modules/schedule`, `runtimeContract.schedules` already binds it and
`contract-surface.spec.ts` already composes `schedules: scheduleContract`. The BFF
`services` module already mounts `schedules: serviceSchedulesContract`.

### 2.3 Storage products (new sibling contract)

`packages/contracts/runtime/modules/storage/index.ts` is a **sibling** router whose
paths are already absolute under `/storage/buckets/...`, exactly like
`modules/database/branching.ts`. Do NOT nest it inside `storageBucketContract` (its
paths already carry `/storage/buckets`).

`packages/contracts/runtime/index.ts` — add the export with the other modules:

```ts
export * from './modules/storage'
```

and import + bind it as a namespace. Primary APPLIED this on 2026-12-13 as the
`storageProducts` namespace (distinct from the B06 `storageBuckets` screen;
verified `packages/contracts/runtime/index.ts:19,55,86,107`):

```ts
import { storageProductContract } from './modules/storage'

// BffContractShape-analogue `runtimeContract` annotation:
    storageProducts: typeof storageProductContract

// oc.router({ … }):
    storageProducts: storageProductContract,
```

`apps/api/tier/runtime/src/contract-surface.spec.ts`:

```ts
import { storageProductContract } from '@deployer/runtime-contracts/modules/storage'

const contract = oc.router({
    // … existing entries …
    storageProducts: storageProductContract, // primary-applied 2026-12-13
})
```

`packages/contracts/runtime/pkg-build.config.ts` — add the declaration entry so a
built package emits `dist/types/modules/storage/index.d.ts`:

```ts
    entries: [
        // …existing entries…
        'modules/storage/index.ts',
    ],
```

(`modules/storage-buckets.ts` is already listed; the B06 gap note about the barrel does
not apply to this new sibling.)

> **Missing piece found by the manager runtime gate (2026-12-13), primary-owned:**
> `pkg-build` emitting `dist/types/modules/storage/index.d.ts` is not enough —
> the wildcard export `"./*": { "types": "./dist/types/*.d.ts" }` maps
> `@deployer/runtime-contracts/modules/storage` to `dist/types/modules/storage.d.ts`
> (nonexistent), so `contract-surface.spec.ts:34` fails TS2307. Directory
> subpaths in this package (`./modules/deployment`, `./modules/docker`) carry an
> explicit exports entry; `storage` needs the same in
> `packages/contracts/runtime/package.json` `exports`, beside `./modules/docker`:
>
> ```json
> "./modules/storage": {
>   "types": "./dist/types/modules/storage/index.d.ts",
>   "import": "./modules/storage/index.ts",
>   "default": "./modules/storage/index.ts"
> },
> ```
>
> Until primary applies it, the runtime full gate fails with exactly this one
> TS2307 (all other runtime files type-check).

---

## 3. Runtime module registration

`apps/api/tier/runtime/src/app.module.ts` — import beside `DatabaseDomainModule` and
register beside `DatabaseDomainModule` in `imports`:

```ts
import { StorageProductModule } from './modules/storage/storage-product.module'

// imports array:
        StorageProductModule,
```

`StorageProductModule` imports `DatabaseModule`, `ProjectCoreModule`, `EnvModule` and
the existing `StorageBucketsModule` (which exports `StorageBucketService`), and
provides its repository, policy service, credential service, transport port,
`RuntimeDb` and controller. It starts no clock.

`apps/api/tier/bff/src/bff.module.ts` needs no edit: the new BFF procedures are
controllers inside the already-registered `StorageBucketsModule`
(`apps/api/tier/bff/src/modules/storage-buckets/storage-buckets.module.ts`).

---

## 4. BFF wiring

### 4.1 Databases and schedules (no barrel edit)

`packages/contracts/bff/modules/databases.ts` already spreads `...databaseContract`
and `packages/contracts/bff/modules/schedules.ts` owns the screen contract, so the new
procedures reach `bffContract.databases` / `bffContract.services.schedules` as soon as
the contract modules change (the schedules screen contract is mounted inside the
`services` namespace by `modules/services.ts`). The BFF controllers must implement every new procedure
(`apps/api/tier/bff/src/{orpc/http-surface.spec.ts}` compares disk controllers with
`appContract`); each needs `requireAuth()` + one `accessDelegated(...)` — the BFF
`authz-declarations.spec.ts` walks them.

The new runtime type re-exports belong in `modules/databases.ts` (it re-exports the
runtime contract's types; add `DatabaseOperation`, `DatabaseOperationKind`,
`DatabaseOperationStatus`, `DatabaseOperationErrorCode`, `DatabaseHealth`,
`DatabaseDeletePlan`).

### 4.2 Storage products

`packages/contracts/bff/modules/storage.ts` re-exports
`storageProductContract as storageContract` plus its `storagePolicy*` /
`storageCredential*` schemas and types. Compose it in
`packages/contracts/bff/index.ts`:

```ts
import { storageContract } from './modules/storage'

// BffContractShape:
    storage: typeof storageContract

// oc.router({ … }):
    storage: storageContract,

// the module re-exports at the bottom:
export * from './modules/storage'
```

The BFF storage-products controller imports `storageContract` by subpath
(`@deployer/bff-contracts/modules/storage`) so it compiles before this barrel edit.

---

## 5. Dashboard

### 5.1 Mount points (applied inside C08 paths)

- Databases: `apps/dashboard/src/app/(app)/databases/[databaseId]/page.tsx` gains a
  `lifecycle` tab rendering `_components/lifecycle-tab.tsx` (health, resize, engine
  upgrade, rotate credentials, restore, delete plan/confirm, operation history).
- Storage: new `apps/dashboard/src/app/(app)/storage/**` with a list and a
  `[bucketId]` detail (policy, credentials, lifecycle/retention, usage, presign).
- Schedules: new `apps/dashboard/src/app/(app)/schedules/**` (cross-service overview,
  pause/resume, run-now, runs + attempts + logs). The existing per-service page is
  out of scope; add this mount snippet to
  `apps/dashboard/src/app/(app)/services/[serviceId]/schedules/page.tsx`:

```tsx
import { ScheduleRunsPanel } from '@/domains/schedules/components/schedule-runs-panel'

// beside the existing runs panel:
;<ScheduleRunsPanel serviceId={serviceId} schedule={selectedSchedule} />
```

### 5.2 Nav / i18n / perf budget (shared; storage applied by primary 2026-12-13, schedules pending route)

`apps/dashboard/src/lib/nav.ts` — two `WORK` items after `/databases` (main rail):

```ts
    {
        href: '/schedules',
        labelKey: 'nav.schedules',
        icon: FileClock,
        // NOT 'u': that is ADMIN /upgrade's go-to key (global g+key space).
        // 'x' (executed tasks) is free across WORK+ADMIN+INBOX.
        key: 'x',
        descriptionKey: 'nav.schedules.description',
    },
    {
        href: '/storage',
        labelKey: 'nav.storage',
        icon: HardDrive,
        key: 'v',
        descriptionKey: 'nav.storage.description',
    },
```

Go-to keys (`g`+key, global across WORK+ADMIN+INBOX — see `use-go-to-keys.ts`):
`/schedules` = `x`, `/storage` = `v`; both verified free at HEAD `c8115fd04`
(used: a,b,c,d,e,f,g,h,i,j,l,m,n,o,p,q,r,s,t,u). The doc's original `u` for
schedules collided with ADMIN `/upgrade`. Pre-existing defect, not C08's to fix:
WORK `l` is already used by both `/templates` and `/logs`.

`FileClock` and `HardDrive` are already imported. If the command menu should find
them too, add `DEEP_LINKS` entries with a new `deep.group.storage` /
`deep.group.schedules` key beside the existing `deep.group.databases` item.

`apps/dashboard/src/i18n/messages/en.ts` AND `de.ts` (the coverage spec walks both):

```ts
    'nav.schedules': 'Schedules',
    'nav.schedules.description':
        'Cron jobs and one-shot tasks with pause, retries and run history',
    'nav.storage': 'Storage',
    'nav.storage.description':
        'Object-storage buckets, credentials, lifecycle and usage',
    'deep.group.storage': 'Storage',
    'deep.storage': 'Object storage',
```

(`de.ts`: `'nav.schedules': 'Zeitpläne'`, `'nav.storage': 'Speicher'`,
`'deep.group.storage': 'Speicher'`, `'deep.storage': 'Objektspeicher'`.)

`apps/dashboard/perf/budgets.json` — add the two routes once measured, not before:

```json
        "/schedules": 700,
        "/storage": 700,
        "/storage/[bucketId]": 700,
```

These are placeholders matching `/databases`; replace them with the measured values
before commit (`apps/dashboard/perf/README.md`).

The C08 screens use no new dependency; `formatBytes`/`Time`/`StatusMark` come from
`@deployer/ui/dashboard`.

---

## 6. Cross-bundle semantics

### 6.1 B06 — branches and previews

- A managed-database delete **refuses** (`error_code: 'dependent_branches'`,
  `RuntimeConflict`) while `database_branches` has non-deleted rows for the source.
  It never cascades branch rows and never relies on the missing FK. Branch teardown
  remains B06's `DatabaseBranchService.deleteOwnedBy`.
- Delete also refuses while a backup execution is `running`
  (`error_code: 'operation_in_progress'`) and warns (does not silently act) when PITR
  or HA is enabled.
- Database health is a probe, not the recorded `managed_databases.status`; B06's
  branches and B05's PITR keep their own status vocabularies.

### 6.2 B09 — rotation and runbooks

- The manual `rotateCredentials` procedure uses the same engine primitive as B09's
  `managed_database_user` rotation adapter (pure SQL command builder imported
  read-only) and writes the sealed password through the database store. B09's
  `secret_rotation_runs` stays the only policy-driven rotation ledger; C08 writes a
  `database_operations` row, not a second rotation history.
- C08 does not touch runbooks, runbook triggers or `runbook_runs`. The service
  schedule clock remains `runtime/service-schedules`; the runbook schedule clock stays
  `runtime/runbook-schedules`.

### 6.3 Schedule systems stay separate

`service_schedules` (C08) is NOT `deployment_schedule_states` (release-policy cron),
NOT B09 runbook triggers and NOT `database_backup_schedules`. C08 adds no shared
"run state" table; the per-attempt ledger is keyed by `service_schedule_runs.id`.

---

## 7. Out-of-scope defects / needed edits (reported, not applied)

1. **Presigned URLs are signed against the internal endpoint.**
   `apps/api/tier/runtime/src/modules/deployment/storage/buckets/storage-bucket.service.ts`
   (~`bucketClient`, line 170) builds the S3 client from `record.endpoint` (the
   internal origin), so a presigned URL is unusable outside the cluster. The view and
   the deployment resolver already substitute `config.publicEndpoint`. Exact fix:

    ```ts
    // bucketClient(record, config): sign with the public origin, keep the
    // internal origin for provisioning/metering.
    endpoint: config.publicEndpoint ?? record.endpoint,
    ```

    C08's storage-product module is new code and uses the internal endpoint for policy
    application only; it does not duplicate presigning.

2. **A stuck `provisioning` bucket row cannot be deleted/measured/rotated/probed**
   (`storage-bucket.service.ts` status guards). A repair path (fail-stale or allow
   delete of a stale `provisioning` row) is a follow-up in the B06-owned file.
3. **`usage()` hardcodes `truncated: false`** even when a capped listing measured a
   lower bound (`storage-bucket.service.ts` ~1059). Follow-up in the B06-owned file.
4. **`OBJECT_STORAGE_*` is absent from compose/.env.example**; dev reports the typed
   `ObjectStorageUnavailable` (`dependency_missing`, HTTP 424) until infra lands. This
   is an honest refusal, not a fake bucket.
5. `docs/ORPC-TYPE-CONTRACTS.md` must gain the new procedures (`databases.lifecycle`,
   `schedules.pause/resume/run/logs`, `storage.policy/credentials`) per
   `packages/contracts/AGENTS.md`.
6. `docs/architecture/scheduled-workloads.md` is stale on three points found during the
   C08 audit: it says there is no BFF surface (one exists), describes a 30 s tick
   (the clock is wakeup-driven with a 30 s safety poll), and says cron macros are
   refused (they are expanded by `@deployer/capabilities/schedule`). Update it with
   the C08 pause/missed-run/attempt/log vocabulary when the docs pass runs.

---

## 8. Degraded / refused paths (honest, not silent)

| Case                                              | Outcome                                                                                                                                               |
| ------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------- |
| Docker provider missing / service never scheduled | `database_operations.status='failed'`, `error_code='provider_unavailable'` or `'database_not_ready'`; create reports the failure instead of `running` |
| Major engine upgrade requested                    | `error_code='engine_upgrade_requires_restore'` + manual path: backup → new managed database of the target major → restore → switch the connection     |
| Redis restore                                     | `error_code='restore_unsupported'`; no pretend logical restore                                                                                        |
| Redis credential rotation                         | `error_code='engine_unsupported'`                                                                                                                     |
| Delete with active branches / running backup      | `error_code='dependent_branches'` / `'operation_in_progress'`; nothing is removed                                                                     |
| Delete confirmation token missing/expired/unknown | `confirmation_required` / `confirmation_expired` / `confirmation_invalid`; nothing is removed                                                         |
| Database health                                   | `ready` only when the in-container probe answers; otherwise `starting`/`unreachable`/`stopped`/`failed` with the recorded status separately           |
| `OBJECT_STORAGE_*` missing                        | typed `ObjectStorageUnavailable` (424) on every bucket/policy/credential read or write that needs the backend                                         |
| External S3 credentials                           | policy application uses the operator's root credentials; per-key rotation stays operator-managed (refused, no fabricated key)                         |
| MinIO/STS per-key revoke                          | credential row becomes `revoked` and the response says `backend_revocation: 'recorded-only'`; the credential expires on its own                       |
| Bucket policy write rejected by the backend       | row `bucket_policies.status='failed'` + bounded `last_error`; the procedure fails, no `applied`                                                       |
| Schedule paused                                   | excluded from the due scan; no skipped-row noise; manual run refused with `schedule_paused`                                                           |
| Missed run with `skip`                            | one `skipped` run row for that slot with `missed_run` in `error`; with `run_once` the latest slot fires once                                          |
| Schedule logs unavailable                         | exactly one `system` log line says no output was retrievable; never invented output                                                                   |
| Swarm one-shot removed before log capture         | partial/absent logs are stated; `log_excerpt` still carries the failure tail                                                                          |

---

## 9. Validation

Filled by the manager after the workers' gates. Commands are run one workspace at a
time (`bun check --no-script`), sequentially, plus `bun fmt`. Manager-run on
`rewrite-v3` @ `c8115fd04` + C08 working tree, 2026-12-13. Docker down throughout;
all proofs are unit tests/mocks.

| Gate                             | Command (cwd)                                                                                                   | Result                                                                                                                                                                                                                                                                                                                                                                      |
| -------------------------------- | --------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Schema                           | `bun check --no-script` (`packages/schema`)                                                                     | ✅ `✓ No type errors in 157 files`                                                                                                                                                                                                                                                                                                                                          |
| Schema fmt                       | `bun fmt --check src/global/runtime/{database-operation,bucket-policy,schedule-run}.ts`                         | ✅ clean                                                                                                                                                                                                                                                                                                                                                                    |
| Runtime scoped (final, post-fmt) | `bun --bun x vitest run` 9 C08 spec files (`apps/api/tier/runtime`)                                             | ✅ **9 files, 115/115 tests passed** (first run: 14 failed/103 → fixes: executor `{self:this}` binding, `finishAttempt(started.id)`, `Cause.squash` spec extraction, bucket-policy `yield*`-in-async syntax, lifecycle-contract route pins)                                                                                                                                 |
| Runtime full                     | `bun check --no-script` (`apps/api/tier/runtime`)                                                               | ❌ **1 error remains**: TS2307 `@deployer/runtime-contracts/modules/storage` at `contract-surface.spec.ts:34` — missing `package.json` exports entry (§2.3 primary snippet). All 30 other errors (31 total initially) fixed by C08 workers. Manager built `@deployer/runtime-contracts` types first (`bun run build:types` → 12 entries incl. `modules/storage/index.d.ts`) |
| Contracts/runtime full           | `bun check --no-script` (`packages/contracts/runtime`)                                                          | ✅ `✓ No type errors in 126 files`                                                                                                                                                                                                                                                                                                                                          |
| Contracts fmt                    | `bun fmt` scoped `modules/{database,schedule,storage}` + bff `modules/{databases,schedules,storage}.ts`         | ✅ 6 files formatted, re-check clean                                                                                                                                                                                                                                                                                                                                        |
| BFF scoped                       | `bun --bun x vitest run` databases + storage-products specs (`apps/api/tier/bff`; no schedules BFF spec exists) | ✅ **2 files, 15/15 tests passed** (pre- and post-fmt)                                                                                                                                                                                                                                                                                                                      |
| BFF full                         | `bun check --no-script` (`apps/api/tier/bff`)                                                                   | ❌ 49 errors / 15 files — **zero in C08** (`databases`/`storage-buckets`/`schedules` controllers+services clean after fixes: pause `?? {}`, flat `validate(input)`, params-only `resume`). Remaining errors are sister-bundle `chatops`/`status-page` breakage in the shared dirty tree, outside C08 ownership                                                              |
| Dashboard targeted               | `bun check <C08 dashboard paths>` (`apps/dashboard`)                                                            | ✅ **0 errors** in C08 paths (databases/storage/schedules domains+routes). Fixes applied: DB hook `unknown` cast, storage `ZERO_UUID` params + params-only measure, schedules params-only resume + 6× optional `withInvalidationOnSuccess?.`. Manager rebuilt `@deployer/bff-contracts` types first (`bun run build:types` → 6 entries)                                     |
| Dashboard full                   | `bun check --no-script` (`apps/dashboard`)                                                                      | ❌ 324 errors / 54 files — all in non-C08 domains (sister bundles' in-flight work in the shared dirty tree)                                                                                                                                                                                                                                                                 |
| Runtime/BFF/dashboard fmt        | `bun fmt` scoped to C08-owned dirs only                                                                         | ✅ runtime 12 files, BFF 3, contracts 6, dashboard 8 formatted; re-checks clean. (`route.info.ts` generated files excluded from dashboard fmt)                                                                                                                                                                                                                              |

Gate-fix rounds by the three stream workers (each diff-check clean, no gates run
by workers): storage `yield*`-in-async-callback restructure (3 sites,
`row ?? null` + hoisted fail) · DB lifecycle-contract spec pins +
`DatabaseOperationStore` provider/export in `database.module.ts` **and**
`deployment/database/database-branch.module.ts` (manager-assigned additive
snippet; clears `Missing<[ManagedDatabaseService, DatabaseOperationStore]>` at
`main.ts`) · schedules executor `this` binding + `started.id` + repository
`rows.map((row) => toRun(row))` + controller flat-validate/optional-pause-body.

---

## 10. Integration checklist

- [x] Schema barrel exports (`database-operation`, `bucket-policy`, `schedule-run`) + ownership claims, in one change. (primary-applied; verified `packages/schema/src/global/runtime/index.ts:24-26`, `table-ownership.ts:230-240`)
- [x] Runtime contract barrel/registry for `storageProducts` + `pkg-build.config.ts` entry. (primary-applied 2026-12-13; verified `packages/contracts/runtime/index.ts:19,55,86,107`, `pkg-build.config.ts:18`)
- [x] `contract-surface.spec.ts` router entry `storageProducts`. (primary-applied 2026-12-13; verified `apps/api/tier/runtime/src/contract-surface.spec.ts:75`)
- [x] `StorageProductModule` in `apps/api/tier/runtime/src/app.module.ts`. (primary-applied 2026-12-13; verified `:26,127` beside `DatabaseDomainModule`)
- [x] BFF `storage` namespace in `packages/contracts/bff/index.ts` (import/type/router/export). (primary-applied 2026-12-13; verified `:53,131,193,262`)
- [ ] Dashboard nav + i18n (en/de) + measured perf budget. **storage: primary-applied 2026-12-13** (nav `/storage` Boxes key `v` after `/databases`, `apps/dashboard/src/lib/nav.ts:101-105`; en/de `nav.storage*` verified). **schedules: route now exists** (`apps/dashboard/src/app/(app)/schedules/page.tsx`, C08 worker + manager gate-verified 2026-12-13) — primary can now add `/schedules` nav+i18n (key `x` reserved, §5.2). Perf budget still pending measurement. **Primary applied schedules nav 2026-12-13** (`/schedules`, CalendarClock, key `x`, after `/storage`; en/de `nav.schedules*`).
- [x] `packages/contracts/runtime/package.json` exports entry `"./modules/storage"` (exact snippet in §2.3) — **primary-applied 2026-12-13** (mirrors `./modules/docker`); runtime full gate then passes (1,196 files).
- [ ] `docs/ORPC-TYPE-CONTRACTS.md` entries.
- [x] Run the final gates in order: schema → runtime → contracts/runtime → BFF → dashboard. (manager-run sequentially; exact results in §9 — schema/contracts/C08-scoped suites pass, full runtime/BFF/dashboard gates fail only on the §2.3 exports snippet and sister-bundle breakage respectively)
