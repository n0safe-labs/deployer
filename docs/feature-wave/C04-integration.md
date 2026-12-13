# C04 — Installer, platform self-backup and upgrade productization: integration handoff

Bundle C04 (branch `rewrite-v3`). Features: (1) one-command `deployer install` / fresh
`deployer start`, (2) scheduled platform self-backup with a stored schedule, attempt
ledger, drill evidence and local snapshot `backup|restore|drill`, (3) upgrade channels
(`stable|canary`), preflight, backup-before-begin, durable `upgrade_runs` and the
console timeline/history.

**Status: applied in-tree.** This file records the exact edits that crossed C04-owned
paths (schema barrel, ownership, service provisioners, env forwarding, the
orchestrator begin input) and the honest limits, so a reviewer can check the wiring
instead of re-deriving it.

- Migration slots owned by C04: **0158, 0159, 0160 ONLY**.
    - `20261213090000_0158_platform_backup_schedules`
    - `20261213091000_0159_platform_backup_runs`
    - `20261213092000_0160_upgrade_runs`
- Applied by the primary: the platform barrel exports, the three BFF ownership
  entries, the tier provisioner's background-key/backup-policy forwarding, and the
  orchestrator `upgradeBegin` input (`backupVerified`). The BFF now sends
  `backupVerified: true` after its own backup completes, so the coordinator can move
  to `backup_verified`.
- No edit is needed in `packages/contracts/bff/index.ts` (its `export *`/router already
  carries the `backups` and `upgrade` modules), `bff.module.ts` (both modules are
  already imported), the dashboard nav (routes `/backups` and `/upgrade` already
  exist), root `package.json`/`bun.lock`/`turbo.json`, or any Dockerfile.
- The new schema files are imported by the BFF through the wildcard subpath
  (`@deployer/nest-schema/global/platform/platform-backup`), which `pkg-build` emits,
  and are now also exported from the platform barrel/ownership registry.

---

## 1. New tables and ownership

| Table                       | Owner | Migration | Written by                                             |
| --------------------------- | ----- | --------- | ------------------------------------------------------ |
| `platform_backup_schedules` | `bff` | 0158      | BFF schedule API + scheduler lease/observations        |
| `platform_backup_runs`      | `bff` | 0159      | BFF scheduler and manual "Back up now" ledger          |
| `upgrade_runs`              | `bff` | 0160      | BFF upgrade plan/begin/apply/rollback + CLI-run mirror |

`bff` is the declared owner because the BFF is the process that owns these rows. The
backup tables are control-plane policy/attempt state, not tenant rows (no
`organization_id`). The archives themselves remain runtime-owned (volume + S3); these
tables never mirror an archive's contents. `upgrade_runs` is the BFF's durable mirror;
the orchestrator keeps its own SQLite journal as the executor's memory.

### 1.1 `packages/nest/schema/src/global/platform/index.ts` (applied)

```ts
export * from './platform-backup'
export * from './upgrade-run'
```

`global/index.ts` already re-exports `./platform/index`, so no second edit is needed.

### 1.2 `packages/nest/schema/src/ownership/table-ownership.ts` (applied)

The entries live in the BFF block (the ownership spec requires every exported table to
be claimed):

```ts
    // C04: the control-plane backup schedule + attempt ledger, and the
    // durable upgrade mirror. The BFF is the writer; the runtime/orchestrator
    // remain the actors that produce archives and execute upgrades.
    platform_backup_schedules: 'bff',
    platform_backup_runs: 'bff',
    upgrade_runs: 'bff',
```

### 1.3 Migrations

Apply the three global migrations the normal way (`db:global` migrate on the BFF boot,
or the dev migration command). They are hand-written, idempotent (`IF NOT EXISTS`) and
do **not** use `meta/_journal.json` (drizzle-orm 1.0 folder layout). Do not run
`db:global:generate` before the barrel edit: with the files unexported the generator
cannot see them; after the barrel edit it would offer a duplicate migration, which must
be discarded in favour of the three committed ones.

- `0158` seeds the singleton `platform_backup_schedules` row as **disabled**.
- `0159` adds the attempt ledger and indexes on `(started_at DESC, id DESC)` and
  `backup_id`.
- `0160` adds `upgrade_runs` with unique `plan_id`/`operation_id`, the JSON preflight and
  step records, nullable `channel`/`image_source` for CLI-observed runs, and
  `backup_id`/`backup_verified_at` for the BFF's pre-begin backup evidence.

---

## 2. Service wiring

- `BackupsModule` now declares `DatabasePort` in `createModuleContext(..., DatabasePort)`
  and registers `BackupScheduleRepository`, `BackupRunRepository`,
  `BackupScheduleService`, `PlatformBackupScheduler` + `serviceLifecycle(...)`.
- `UpgradeModule` now declares `DatabasePort` and registers `UpgradeRunRepository`,
  `UpgradePreflightService`, `UpgradeBackupClientsPort` (a 15-minute `ServiceClientRegistry`
  for the synchronous `pg_dump`) in addition to the existing clients.
- No root module entry changes: both modules are already imported by
  `apps/api/tier/bff/src/bff.module.ts`.

### 2.1 Shared env forwarding (swarm path, applied)

`services-tier-provisioner.service.ts#appEnvironment` is the app's entire environment in
swarm mode. The applied block is below. **One correction for prefixed deployments:** use
the tier's own overlay name (`this.platformNetworkName()`) rather than the literal
`deployer-platform-overlay`, so a prefixed deployment's runtime joins the overlay that
actually exists. The applied literal only works for the unprefixed default.

```ts
// C04: the BFF background credential (scheduled platform backups and the
// existing metric/evaluator background legs). Only the BFF needs it.
if (app.name === this.serviceName('bff')) {
    const backgroundKey = process.env.OBSERVABILITY_BACKGROUND_API_KEY?.trim()
    if (backgroundKey !== undefined && backgroundKey !== '') {
        env.push(`OBSERVABILITY_BACKGROUND_API_KEY=${backgroundKey}`)
    }
}

// C04: the runtime is the only actor that writes platform backups, so the
// destination/encryption policy and the reachable database network must
// reach IT. A swarm task inherits nothing from the compose project.
if (app.name === this.serviceName('runtime')) {
    const backupKeys = [
        'BACKUP_S3_ENDPOINT',
        'BACKUP_S3_REGION',
        'BACKUP_S3_BUCKET',
        'BACKUP_S3_ACCESS_KEY_ID',
        'BACKUP_S3_SECRET_ACCESS_KEY',
        'BACKUP_S3_SESSION_TOKEN',
        'BACKUP_S3_PREFIX',
        'BACKUP_S3_FORCE_PATH_STYLE',
        'BACKUP_S3_SECONDARY_ENDPOINT',
        'BACKUP_S3_SECONDARY_REGION',
        'BACKUP_S3_SECONDARY_BUCKET',
        'BACKUP_S3_SECONDARY_ACCESS_KEY_ID',
        'BACKUP_S3_SECONDARY_SECRET_ACCESS_KEY',
        'BACKUP_S3_SECONDARY_SESSION_TOKEN',
        'BACKUP_S3_SECONDARY_PREFIX',
        'BACKUP_S3_SECONDARY_FORCE_PATH_STYLE',
        'BACKUP_ENCRYPTION_KEY',
        'BACKUP_ENCRYPTION_KDF_SECRET',
        'BACKUP_ENCRYPTION_KEYS',
        'BACKUP_ENCRYPTION_ACTIVE_KEY_VERSION',
        'PLATFORM_DB_BACKUP_KEEP',
    ] as const
    for (const name of backupKeys) {
        const value = process.env[name]?.trim()
        if (value !== undefined && value !== '') {
            env.push(`${name}=${value}`)
        }
    }
    // The swarm database is the overlay, not the compose bridge. Use the
    // deployment's own overlay name (currently applied as the default
    // literal, which is wrong for a prefixed deployment).
    env.push(`PLATFORM_DB_BACKUP_NETWORK=${this.platformNetworkName()}`)
    // The stored schedule is the one scheduler; leave the runtime's
    // environment-first loop disabled so two dumps are not taken.
    env.push('PLATFORM_DB_BACKUP_INTERVAL_SECONDS=0')
    env.push('PLATFORM_DB_BACKUP_DRILL_AFTER=false')
}
```

The compose-owned profile already forwards the background key
(`infra/docker/compose/docker-compose.dev.yml:55`) and the backup policy through the API
config include; no new compose file is needed. Optional BFF scheduler cadence override:
`PLATFORM_BACKUP_SCHEDULER_TICK_MS` (default 30000, floor 5000; read from `process.env`
because it is not in the shared env schema).

### 2.2 Background credential

A scheduled backup is a background fiber: it has no AsyncLocalStorage session, so the
service client's only fallback is `OBSERVABILITY_BACKGROUND_API_KEY`. Set it to an API
key owned by a platform `superAdmin`/`admin`/`operator` with the runtime backup grants.
If it is absent, the schedule API reports `backgroundCredentialConfigured: false` and
every scheduled tick is recorded as a **refused attempt** — never a fake archive. Manual
"Back up now" keeps using the operator's own session.

---

## 3. Upgrade preflight and channels

- Product channels are **`stable | canary`**. `canary` maps to the release tooling's
  `next` channel; legacy documents declaring `beta` are accepted and displayed as
  canary. `nightly`/`dev` are deliberately not offered as upgrade channels.
- The BFF preflight is honest about what it can see:
    - `version` — real (orchestrator status/env); a downgrade is `failed`.
    - `migrations` — real when a **release manifest** is among
      `DEPLOYER_RELEASE_CHANNEL_INDEX_URLS` / `DEPLOYER_RELEASE_MANIFEST_URL`, because
      only a manifest carries `release.schema.global`. It compares that folder's 14-digit
      timestamp with `max(created_at)` in `drizzle.__drizzle_migrations`.
    - `images` — `unknown`: the BFF cannot read the node image store; apply refuses
      missing images before rolling.
    - `disk` — `unknown`: only the CLI/node can statfs; `deployer upgrade --check` is the
      disk gate.
- To make the migration check real in a deployment, include the signed manifest URL (or
  a channel index whose documents include the manifest) in the release source env.
  A channel-index-only configuration reports migrations `unknown` with the reason.
- `begin` takes a **real platform backup first** through the runtime, using the caller's
  session, and refuses to begin if the dump is not `completed`. The backup id/time are
  persisted on `upgrade_runs`; a retried begin reuses that backup.

### 3.1 Orchestrator begin input (applied by the primary)

The coordinator already accepted `backupVerified`; the HTTP contract now carries it:

```ts
// packages/contracts/orchestrator/modules/orchestrator/index.ts
export const orchestratorUpgradeBeginContract = upgradeStatusOps
    .create()
    .path('/orchestrator/upgrade/begin')
    .input(
        z.object({
            planId: z.string().min(1),
            backupVerified: z.boolean().optional(),
        })
    )
```

The BFF sends `backupVerified: true` only after its own runtime backup returned
`completed`, and still derives the step from its persisted row as a second source of
truth. A CLI-driven run (no BFF row) keeps the step `unknown`; the console never invents
it.

---

## 4. CLI

- `deployer install` (new) and production `deployer start` share one
  `InstallerService`: typed `preflight → env → compose-config → start → setup-health →
dashboard` timeline persisted to `<stateDir>/install.json` (0600, atomic), secrets
  written exactly once, full `--profile all` Compose start, claim URL + SSH tunnel,
  `/setup/health` wait, dashboard wait only once setup reports `ready`/`completed`.
  While setup is still awaiting the operator, the claim URL is printed, the health
  endpoint is polled for `DEPLOYER_INSTALL_SETUP_WAIT_MS` (default 600 s), and a still-
  awaiting run ends `in_progress` with the dashboard step `skipped` (not a failure).
  `--no-wait` also ends `in_progress`. A genuinely completed install (setup ready +
  dashboard reached) refuses without `--force`; a failed/in-progress install resumes.
- The installer reuses the shared `runSetupPreflight` (Docker/ports/memory/disk/
  already-installed) and adds Compose v2, architecture and DNS checks.
- Local snapshot commands: `deployer backup` (existing verified `scripts/backup.sh`),
  `deployer drill` (checksums + scratch-Postgres restore + migration/user/projects
  canaries), `deployer restore` (drill-gated, `--yes`, refuses a snapshot whose applied
  migration count exceeds this checkout's supported set). These are local disaster
  recovery commands, distinct from the BFF `deployer backups` commands.
- No package/entry-point edit: both command modules are already imported by
  `apps/cli/src/cli.module.ts`.
- Optional install env: `DEPLOYER_ENV_FILE`, `DEPLOYER_SETUP_URL`,
  `DEPLOYER_SETUP_HOST`, `DEPLOYER_PUBLIC_HOST`, `DEPLOYER_PREFIX`,
  `DEPLOYER_SSH_HOST`, `DEPLOYER_SSH_USER`, `DEPLOYER_INSTALL_WAIT_MS`,
  `DEPLOYER_INSTALL_SETUP_WAIT_MS` (default 600000), `DEPLOYER_DASHBOARD_WAIT_MS`,
  `DEPLOYER_DASHBOARD_URL`, `DEPLOYER_INSTALL_POLL_MS`.

---

## 5. Dashboard

- `/backups` gains a stored Schedule panel (enabled, cadence, retention, drill-after,
  next run, last attempt/success/error, background-credential warning) and an attempt
  ledger; destination/encryption/verified drill remain the runtime facts on the
  platform panel.
- `/upgrade` gains stable/canary, a preflight panel (ok/failed/unknown with reasons and
  fixes), failed-step attribution in the timeline, the persisted backup evidence, and
  recent run history. No nav edit.
- Both pages remain screen-shaped reads/mutations; no polling loop is added.

---

## 6. What is honestly unsupported / degraded

1. **Two backup schedulers can coexist.** The runtime's
   `PLATFORM_DB_BACKUP_INTERVAL_SECONDS` loop still exists. Leave it `0` when the stored
   schedule is used (§2.1); otherwise two dumps are taken. Retiring the env loop is a
   follow-up.
2. **Stored retention is a ceiling below the runtime's.** The runtime prunes to
   `PLATFORM_DB_BACKUP_KEEP` after every dump, so the console cannot keep more archives
   than that value even if the stored count is higher. The page says so.
3. **Scheduled backups need the background key.** Without it, ticks are refused and
   recorded; manual backups still work. The BFF cannot verify the key's role before a
   tick; a configured-but-weak key produces a recorded refusal.
4. **Drill history.** The runtime sidecar records `drills[]` but neither its public
   contract nor the BFF exposes the array; the platform panel shows the newest drill and
   the BFF ledger shows scheduled drill outcomes. A full drill-history API needs a
   runtime-contract change (out of C04 ownership).
5. **Upgrade images/disk are `unknown` from the BFF.** Apply verifies images on the node;
   the CLI preflight checks disk. The console says "ready with unknown checks", never a
   false green.
6. **Migration preflight needs a manifest.** A channel-index-only source cannot name
   `release.schema.global`; migrations stay `unknown` with the reason.
7. **CLI-observed upgrade runs** are mirrored with `channel`/`imageSource` null and a
   `ready: false` preflight ("no preflight was recorded"); the console must not
   backfill them with a guess.
8. **Local snapshot restore is single-node.** `deployer drill/restore` invokes
   `scripts/restore.sh`; multi-node restore and automatic scheduler-based drills beyond
   the BFF `drillAfter` remain out of scope.
9. **A process interrupted mid-dump** leaves a `running` ledger row and a lease that
   expires after 15 minutes; there is no reaper yet and the row is shown as running.
10. **Ports in the installer preflight** come from Docker publications (shared
    preflight), not a bind probe; a non-container process on 80/443 is surfaced by the
    `start` step.

---

## 7. Validation run for this bundle

From the product root, on the bundle branch, after the primary applied the shared
snippets:

- `cd apps/api/tier/bff && bun x vitest run src/modules/backups src/modules/upgrade`
  → 10 files / 99 tests passed.
- `cd apps/api/tier/bff && bun check --no-script` → **0 errors, 863 files**.
- `cd apps/api/tier/bff && bun lint src/modules/backups src/modules/upgrade`
  → 0 errors/warnings.
- `cd apps/dashboard && bun x vitest run src/domains/backups/model.spec.ts
src/domains/upgrade/model.spec.ts` → passed.
- `cd apps/dashboard && bun check --no-script` → C04 files clean. One red error remains
  in an in-flight other bundle: `src/app/(app)/settings/integrations/notifications/
_components/acks-panel.tsx:109` (missing `body` on a notifications procedure). It is
  not a C04 path.
- `cd apps/cli && bun x vitest run src/__tests__/installer.spec.ts
src/__tests__/local-snapshot.spec.ts` → 41 tests passed.
- `cd apps/cli && bun check --no-script` → **0 errors, 187 files**; `bun lint` → 0
  errors.
- `cd packages/contracts/bff && bun check --no-script` → 0 errors, 73 files.
- `cd packages/contracts/orchestrator && bun run build:types` → ok (the new
  `backupVerified` input is in the emitted types).
- `cd packages/nest/schema && bun check --no-script` → 0 errors, 141 files;
  `bun x vitest run src/ownership/table-ownership.spec.ts
src/__tests__/global-migrations.spec.ts` → passed; `bun run build` → 129 files,
  migrations + deep subpaths emitted.
- `cd apps/api/tier/orchestrator && bun check --no-script` → 0 errors, 380 files
  (validates the applied provisioner/contract snippets).
- `bun fmt` on all touched files.

Not run: migrations against the running dev database (do not disturb the dev stack);
a live Docker/VPS install; an S3-backed scheduled backup. Those are integration gates.
