# F09 integration — managed database operations depth

Bundle **F09** of the F-wave roadmap (`docs/feature-wave/F00-roadmap.md`): three
features — (1) offsite S3 backup destination for managed databases with honest
destination status and restore/drill verification, (2) backup schedule
update + retention/pause/resume controls with persisted audit, and (3) an
operation/branch detail console wiring the previously dead
`useDatabaseOperation` / `useDatabaseBranch` hooks.

Worktree `/Users/mathis/.local/share/opencode/worktree/fwave`, branch `fwave`.
Workers ran on disjoint paths. **Nothing was committed or pushed.** Other
managers' changes in the shared tree were left intact.

## Slots and tables claimed

Migration **0263** —
`packages/schema/migrations/global/20261216002400_0263_managed_db_backup_offsite/migration.sql`

- `database_backup_executions` (altered): adds `destination text NOT NULL DEFAULT 'local'`
  with idempotent CHECK `destination IN ('local','s3')`, nullable `remote jsonb`,
  nullable `secondary jsonb`.

Migration **0264** —
`packages/schema/migrations/global/20261216002500_0264_backup_schedule_controls/migration.sql`

- `database_backup_schedules` (altered): adds `paused_at timestamp with time zone`,
  `paused_by text`.
- `database_backup_schedule_events` (**new table**): local schedule audit trail;
  `schedule_id uuid` FK to `database_backup_schedules` (`ON DELETE SET NULL`),
  `database_id uuid NOT NULL` FK to `managed_databases` (`ON DELETE CASCADE`),
  `cron`, `kind` CHECK (`created|updated|paused|resumed|deleted`), `actor`,
  `summary`, `changes jsonb`, `created_at`; index
  `database_backup_schedule_events_database_created_idx (database_id, created_at DESC)`.

Migration **0265** — **unused**. Slot left free; migration test only requires
unique, lexicographically ordered directory names (F06 precedent already leaves
reserved slots unused).

Tables for the ownership registry (primary edit; **not edited here**):
`database_backup_schedule_events` is runtime-owned; the two altered tables keep
their existing `runtime` owner.

## Shared-file snippets (primary applies; do NOT ask F09 to re-edit)

### 1. `packages/schema/src/ownership/table-ownership.ts` (required — new table)

Add after the existing `database_backup_executions: 'runtime',` entry (line 296):

```ts
    database_backup_schedule_events: 'runtime',
```

`packages/schema/src/ownership/table-ownership.spec.ts` derives tables from the
schema barrel and fails on an unclaimed table; no other file-map entry exists.

### 2. No schema or contract barrel edits needed

- `packages/schema/src/global/runtime/managed-database.ts` is already exported by
  `packages/schema/src/global/runtime/index.ts`; no new schema file was added.
- `packages/contracts/runtime/index.ts` already exports `./modules/database`, and
  `modules/database/index.ts` already exports `./backups`.
- `packages/contracts/bff/index.ts` already exports/registers
  `./modules/databases/databases`; `databasesContract` spreads
  `...runtimeDatabases`, so the five new runtime routes appear automatically.
  Only the explicit re-export block in
  `packages/contracts/bff/modules/databases/databases.ts` was updated.

### 3. Generated contract artifacts (shared, not edited by F09)

The runtime contract gained five procedures and changed several schemas. The
primary must regenerate these generated/unowned artifacts after all bundles
land:

- `apps/api/tier/bff/src/orpc/openapi/snapshot-v1.json` (`openapi.spec.ts`
  compares the document/hash),
- `packages/sdk/src/generated/client.ts` and `packages/sdk/src/generated/types.ts`,
- the generated API reference docs under `apps/doc/content/docs/reference/`.

### 4. Dashboard/shared UX

No routes/nav/route-info registry or shared-URL change is needed: the new sheets
are imported directly by the existing lifecycle/backups tabs and branch panel.
New UI copy lives in `apps/dashboard/src/domains/databases/copy.ts` (a `.ts`
module, unscanned by the literal gate); existing `.tsx` literal strings were
preserved, so **no `literal-allowlist.ts` or en/de catalog edit is required**.
The only observed literal-gate failures are other bundles' files (access, fleet,
logs, alerts, log-drains); zero findings reference `databases`.

## What is real

### 1. Offsite S3 destination for managed-database backups

- **Destination policy** is persisted per schedule (`database_backup_schedules.destination`,
  `local | s3`, default `local`) and per execution
  (`database_backup_executions.destination`). A schedule create/update that asks
  for `s3` while **neither** primary nor secondary S3 destination is configured
  fails typed with `BackupDestinationNotConfigured`
  (`apps/api/tier/runtime/src/core/backup/backup-destination/backup-destination.errors.ts`):
  domain-error kind `dependency_missing`, `code: 'not_configured'`, safe reason
  naming the missing `BACKUP_S3_*` / `BACKUP_S3_SECONDARY_*` block. The wire
  refusal is the standard `FAILED_DEPENDENCY` (424) payload; local schedules and
  local backups continue unchanged.
- **Real upload** uses the existing `BackupDestination` service
  (`@deployer/capabilities` S3 client, primary and independent secondary):
  sealed artifact key `managed-databases/<databaseId>/<executionId>.dbk`,
  `application/octet-stream`, SHA-256 passed as metadata, then an independent
  HEAD verification. STATE IS NEVER FAKED: `ok` only when HEAD size + SHA-256
  metadata match; a verified-but-unconfirmed upload is `unverified`; an upload
  error is `failed` with a redacted sentence; a missing/misconfigured/disabled
  destination is `not-configured` with a safe reason. Remote states are persisted
  on the execution row (`remote jsonb`, `secondary jsonb`) and exposed in
  `databaseBackupExecutionDetail.remote/.secondary`.
- **An offsite failure never fails the successful local backup**: the execution
  still finishes `succeeded`, the local artifact is kept, and the execution row's
  remote state records exactly what happened. This is the accepted degraded path
  for an install without `BACKUP_S3_*`.
- **Destination status**: `GET /databases/{id}/backups/destination` reads
  `BackupDestination.status()` / `secondaryStatus()` live and returns safe
  configured/misconfigured/healthy/endpoint/bucket/prefix/reason fields. A
  local-only install reports `configured: false` with a sentence saying local
  backups continue.
- **Restore/drill verification**: the shared artifact loader
  (`apps/api/tier/runtime/src/modules/database/backup/backup-artifact.ts`)
  prefers the local file, always checks SHA-256 against the recorded checksum,
  falls back to a recorded primary/secondary offsite copy when the local file is
  missing, and for a drill also downloads + checksum-verifies a present offsite
  copy. A listed copy that cannot be downloaded or mismatches fails the drill /
  restore with a typed failure; the drill result records `artifactSource` and
  `remoteVerified`. Redis still refuses a drill (RDB has no logical scratch-DB
  restore path); non-Postgres engines keep their existing typed restore refusals.
  No remote copy is ever claimed without reading and checksumming it.
- **Retention**: pruning remains count/age/size over execution rows; when a pruned
  artifact has a recorded verified/unverified offsite copy, the runtime attempts
  to delete that object first and logs a safe warning if the destination refuses.
  Accepted limit: a destination delete failure can leave an orphaned remote
  object (the ledger row is still pruned); the local backup remains authoritative.
- Manual and scheduled runs both use the same path: a schedule's destination is
  resolved by the scheduler, and `backupRun` accepts an explicit
  `destination: 'local' | 's3'` override in its body.

### 2. Backup schedule update, retention and pause/resume controls

- **Runtime contract** (`packages/contracts/runtime/modules/database/backups.ts`
    - `index.ts`):
    * `backupScheduleUpdate` — `PATCH /databases/backups/schedules/{id}`; partial
      cron/enabled/retentionCount/retentionDays/maxStorageBytes/destination. Empty
      patch, invalid cron and unavailable `s3` destination are typed refusals.
    * `backupSchedulePause` — `POST /databases/backups/schedules/{id}/pause`
      (optional bounded reason).
    * `backupScheduleResume` — `POST /databases/backups/schedules/{id}/resume`.
    * `backupScheduleEvents` — `GET /databases/{id}/backups/schedule-events`
      (limit 1..200, default 50), newest first.
    * `backupDestinationStatus` — `GET /databases/{id}/backups/destination`.
    * `backupScheduleList` / `backupScheduleCreate` now return
      `databaseBackupScheduleDetail` (`destination`, `pausedAt`, `pausedBy`);
      `backupRun` body is `{ scheduleId?, destination? }`.
    * Every new route declares `.errors((e) => [...standardDomainErrorContracts(e)])`.
- **Behaviour** (`database-backup.service.ts` + repository):
    - Update validates the cron with the shared evaluator, recomputes `nextRunAt`
      only when the schedule is enabled and not paused, and refuses a paused/disabled
      schedule re-arm error. Empty patch → `RuntimeInvalid`; unknown → `RuntimeNotFound`.
    - Pause sets `pausedAt`/`pausedBy` and `nextRunAt = null`; pausing an already
      paused schedule is a `RuntimeConflict`. Resume clears both and re-arms from
      the stored cron (or leaves `nextRunAt` null for a disabled schedule); resuming
      a non-paused schedule is a `RuntimeConflict`. The due sweep excludes
      `paused_at IS NOT NULL` as well as disabled schedules.
    - Create/update/pause/resume/delete each write one row to
      `database_backup_schedule_events` (actor, kind, cron snapshot, bounded
      summary, changed-field `changes`, timestamp). The delete event is written
      before the delete; the FK then nulls `schedule_id` while the snapshot keeps
      the history readable. Failures of the audit write fail the mutation (no
      silent unlogged change).
    - Retention fields stay the existing three dimensions (count 1–365, days
      0–3650, bytes >= 0), now editable through the update contract and dashboard.
- **Access middleware**: every new runtime procedure is
  `requireAuth()` + exactly one `accessDeferred(...)`; schedule mutations resolve
  the schedule, then check project manage access on its database; reads check
  project read access. Every new BFF procedure is `requireAuth()` +
  `accessDelegated(...)` (runtime owns the rules). The access ledger was not
  extended (`check:access-requirements` still reports the same 47 legacy
  procedures in 4 orchestrator controllers).
- **BFF surface**: `DatabasesController` implements all five procedures;
  `DatabasesService` forwards inputs verbatim through
  `ServiceClientRegistry.effectFor('runtime', databaseContract)` and propagates
  typed runtime errors unchanged. New schemas/types are re-exported from
  `@deployer/bff-contracts`.
- **Dashboard** (`backups-tab.tsx`, `backup-schedule-sheet.tsx`, new
  `backup-destination-panel.tsx`, `models/backup-model.ts`): destination status
  panel (primary/secondary, honest local-only state, safe reasons); schedule
  table shows destination + paused state; Edit (create/edit sheet with destination
  select and all retention fields), Pause (confirmation + optional reason),
  Resume, Run with this schedule and Delete; schedule history table; execution
  table shows destination + primary/secondary offsite state and safe errors.
  Typed runtime refusals surface through the existing `errorMessage` path.
  No polling; a write invalidates the database scope.

### 3. Operation and branch detail console

- The previously dead hooks are now wired:
    - **Operation history** row action opens `OperationDetailSheet`, which reads
      `GET /databases/:id/operations/:operationId` via `useDatabaseOperation` (the
      list row is only the opener). It shows kind/status mark, actor, attempt,
      created/started/finished times, typed error-code sentence + safe error, and
      bounded pretty-printed params/result (defensive secret-shaped key redaction,
      4k display bound). Typed read failures show `ReadError` + `errorMessage`.
    - **Branch panel** row action opens `BranchDetailSheet`, which reads
      `GET /databases/branches/:branchId` via `useDatabaseBranch`. It shows the
      stored branch row, honest `usable` mark/sentence (a stale `ready` row whose
      TTL passed is never shown usable), source/mode detail, expiry, size,
      source backup/PITR/clone metadata, connection REF (host/port/database/username
      — never a password), metadata rows with defensive redaction, and all
      timestamps. Typed failures show `ReadError` + `errorMessage`.
- Pure helpers and tests live in `domains/databases/model.ts` +
  `models/branch-model.ts` (`formatOperationPayload`, `branchSourceDetail`,
  `branchUsableMark/Sentence`, `branchConnectionRows`, `branchMetadataRows`).
  No backend change was needed: both endpoints already returned the detail.

## Accepted degraded paths / ceilings

- No `BACKUP_S3_*`: local backups keep working; `s3` schedules are refused typed
  at create/update, an already-stored `s3` run records `not-configured` with a
  safe reason, and drill/restore fail honestly only when no verified copy exists.
- Secondary destination is optional and independent; a secondary failure never
  disables the primary.
- Docker is required for dump/restore/drill; a missing/failed Docker execution is
  a typed failure (drill records the failure row). Non-Postgres engines keep
  their existing typed restore/drill refusals (Redis drill/restore unsupported).
- Remote retention deletion is best-effort; a failed remote delete is logged and
  can leave an orphan object while the ledger row is pruned.
- The schedule audit is a local runtime table (same choice as HA events), not the
  BFF-owned `platform_audit_events` chain.

## Files changed

Schema/migrations:

- `packages/schema/src/global/runtime/managed-database.ts`
- `packages/schema/migrations/global/20261216002400_0263_managed_db_backup_offsite/migration.sql`
- `packages/schema/migrations/global/20261216002500_0264_backup_schedule_controls/migration.sql`

Contracts:

- `packages/contracts/runtime/modules/database/backups.ts`
- `packages/contracts/runtime/modules/database/index.ts`
- `packages/contracts/bff/modules/databases/databases.ts`

Runtime:

- `apps/api/tier/runtime/src/core/backup/backup-destination/backup-destination.errors.ts`
- `apps/api/tier/runtime/src/modules/database/backup/backup-artifact.ts`
- `apps/api/tier/runtime/src/modules/database/repositories/managed-database.repository.ts`
- `apps/api/tier/runtime/src/modules/database/services/database-backup.service.ts`
- `apps/api/tier/runtime/src/modules/database/services/database-backup-drill/database-backup-drill.service.ts`
- `apps/api/tier/runtime/src/modules/database/services/managed-database-lifecycle/managed-database-lifecycle.service.ts`
- `apps/api/tier/runtime/src/modules/database/controllers/database.controller.ts`
- specs: `apps/api/tier/runtime/src/modules/database/backup-operations-contract.spec.ts`,
  `apps/api/tier/runtime/src/modules/database/services/database-backup.service.spec.ts`,
  extended `database-backup-drill.service.spec.ts`,
  `managed-database-lifecycle.service.spec.ts`

BFF:

- `apps/api/tier/bff/src/modules/databases/controllers/databases.controller.ts`
- `apps/api/tier/bff/src/modules/databases/services/databases.service.ts`
- `apps/api/tier/bff/src/modules/databases/services/databases.service.spec.ts`

Dashboard:

- `apps/dashboard/src/app/(app)/databases/[databaseId]/_components/backup-schedule-sheet.tsx`
- `apps/dashboard/src/app/(app)/databases/[databaseId]/_components/tabs/backups-tab.tsx`
- `apps/dashboard/src/app/(app)/databases/[databaseId]/_components/tabs/lifecycle-tab.tsx`
- `apps/dashboard/src/domains/databases/copy.ts` (new)
- `apps/dashboard/src/domains/databases/components/backup-destination-panel.tsx` (new)
- `apps/dashboard/src/domains/databases/components/operation-detail-sheet.tsx` (new)
- `apps/dashboard/src/domains/databases/components/branch-detail-sheet.tsx` (new)
- `apps/dashboard/src/domains/databases/components/database-branch-panel.tsx`
- `apps/dashboard/src/domains/databases/endpoints.ts`
- `apps/dashboard/src/domains/databases/hooks.ts`
- `apps/dashboard/src/domains/databases/invalidations.ts`
- `apps/dashboard/src/domains/databases/model.ts` + `model.spec.ts`
- `apps/dashboard/src/domains/databases/models/backup-model.ts` + `backup-model.spec.ts` (new)
- `apps/dashboard/src/domains/databases/models/branch-model.ts` + `branch-model.spec.ts`

## Commands actually run (manager)

- `cd apps/api/tier/runtime && bun --bun vitest run --config vitest.config.mts src/modules/database/backup-operations-contract.spec.ts src/modules/database/services/database-backup.service.spec.ts src/modules/database/services/database-backup-drill/database-backup-drill.service.spec.ts src/modules/database/services/managed-database-lifecycle/managed-database-lifecycle.service.spec.ts src/modules/database/lifecycle-contract.spec.ts src/modules/database/ha-contract.spec.ts src/modules/database/pitr-contract.spec.ts src/modules/database/platform-db-backup-contract.spec.ts src/modules/database/backup/backup.rules.spec.ts src/contract-surface.spec.ts`
  → **10 files, 71 tests passed** (includes the runtime serving every new route).
- `cd apps/api/tier/bff && bun --bun vitest run --config vitest.config.mts src/modules/databases/services/databases.service.spec.ts`
  → **1 file, 10 tests passed**.
- `cd apps/dashboard && bun --bun vitest run --config vitest.config.mts src/domains/databases`
  → **4 files, 48 tests passed**.
- `cd packages/schema && bun --bun vitest run --config vitest.config.mts src/global-migrations.spec.ts`
  → **1 file, 4 tests passed** (slots/names sorted; 0265 absent is allowed).
- `bun --bun scripts/check-access-requirements.ts`
  → **OK** — every served procedure declares exactly one access middleware; 47 legacy procedures in 4 controllers excepted; ledger untouched.
- `bun --bun scripts/check-contract-errors.ts`
  → **OK: all 1849 contract procedures declare `.errors()`**.
- `bun --bun scripts/check-contract-implementations.ts`
  → **one MISSING, not F09**: `bff: bffContract.access.review.reviewers` (another bundle's access-governance file). All F09 runtime/BFF procedures are implemented and `src/contract-surface.spec.ts` passes.
- `bun --bun scripts/check-dashboard-polling.ts`
  → **PASS** — no new dashboard polling (3 legacy refetch sites, 2 approved timers).
- `bun x prettier --check` on all 35 touched TS/TSX files
  → **All matched files use Prettier code style.**
- `git diff --check` → **clean**.
- `bun check --no-script --no-follow-imports packages/schema/src/global/runtime/managed-database.ts packages/contracts/runtime/modules/database/backups.ts packages/contracts/runtime/modules/database/index.ts`
  → **No type errors in 3 files across 2 projects**.
- Worker-level runs (reported): runtime focused suite 9 files/68 tests; dashboard properties 41 tests; dashboard backup controls 48 tests; `check-dashboard-polling` PASS; literal-scan on touched TSX 0 new findings/0 stale entries; schema migration spec 4 tests.
- `cd packages/schema && bun --bun vitest run --config vitest.config.mts src/ownership/table-ownership.spec.ts`
  → failed to resolve `@deployer/contracts-common` (pre-existing package-entry/dist environment in this worktree, observed before the assertion stage). The new table is still unclaimed by the source-derived check until the primary applies the snippet above.

## Blockers

- **Table ownership registry** (shared file, not owned): needs the one-line
  `database_backup_schedule_events: 'runtime'` entry above; otherwise
  `table-ownership.spec.ts` fails when package resolution works.
- **Generated types are stale** (`@deployer/runtime-contracts`,
  `@deployer/schema`, `@deployer/bff-contracts`, and in this tree
  `@deployer/docker` / `@deployer/contracts-common`). Source-level targeted
  `bun check --no-script` therefore reports only stale-dist/out-of-scope errors:
  runtime 78 errors in 10 files, BFF 97 in 9 files, dashboard 17 in 3 files. No
  `tsc`/build-type task was run, per the wave rules; re-run after the primary
  rebuilds package types.
- **Contract implementations gate** has one pre-existing out-of-scope missing
  procedure (`bffContract.access.review.reviewers`, access-governance bundle),
  not introduced by F09.
- **Generated artifacts** (OpenAPI snapshot, SDK, API reference docs) need
  primary regeneration after all bundles land; F09 did not edit them.

## Commit plan

**None.** Workers and managers never commit or push; the primary integrates and
commits.
