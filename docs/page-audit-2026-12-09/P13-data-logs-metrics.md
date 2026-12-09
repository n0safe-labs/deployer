# P13 — Databases, backups, logs, metrics

Read-only audit of `/databases`, `/databases/[databaseId]`, `/backups`, `/logs`, `/metrics`
and the surfaces they duplicate.

Baseline: `rewrite-v3` @ `6f3cab88b`. The branch advanced to `fc7816507` during the audit;
`git diff --stat 6f3cab88b..HEAD` over every audited path is empty, so all line numbers below
are valid at both. No product code, build, test, install or commit was run. Every claim cites
the implementation, not the docs.

Path abbreviations in tables: `D/` = `apps/dashboard/src`, `C/` = `packages/contracts`,
`B/` = `apps/api/tier/bff/src/modules`, `R/` = `apps/api/tier/runtime/src/modules`.

---

## 0. Priority finding — P0, verified: cross-project log read on the runtime's log surface

**What the code does.** `accessDelegated()` is a *declaration*, not a check: it writes a
descriptor into the context and calls `next` — no actor, no membership lookup, no refusal
(`packages/nest/effect/src/access/middleware.ts:561-580`). The runtime's two log procedures use
it and never perform the check the reason string promises:

- `apps/api/tier/runtime/src/modules/observability/controllers/observability.controller.ts:47-56` — `logs` procedure: `requireAuth()` + `accessDelegated(READ_SCOPE_REASON)`, then `logs.read(input.query)`.
- `.../observability.controller.ts:67-76` — `exploreLogs` procedure: same middleware, `logs.explore(input.query)`.
- `.../observability.controller.ts:21-22` — the reason text: *"the observability service resolves the service's project and asserts the caller's project role before reading"*. It does not.
- `.../services/runtime-logs-read.service.ts:81-107` — `read` and `explore` take **only the query**. No `requesterId`, no `ProjectAccessService`, no `getServiceProjectId`.
- Contrast the same file's `scrape()` (`:26-38`), which passes `requesterId`, and the database
  controllers (`.../database/controllers/database.controller.ts:87-93,153-159`), which call
  `assertProjectAccess`. The pattern is used in the same file (`scrape`) and by the database
  controllers; the log leg skipped it.

**Why it is reachable.** The runtime mounts `AuthModule` (`apps/api/tier/runtime/src/app.module.ts:10,87`),
so `requireAuth()` resolves a real Better Auth session (`apps/api/shared/src/core/modules/auth/orpc/session-resolver.ts:47-70`).
The BFF still forwards the caller's cookie beside the actor claim
(`apps/api/tier/bff/src/clients/service-auth-context.ts:31-34,71`), so a normal user's own cookie is a
valid credential against the runtime port. The runtime listens on 3105
(`infra/docker/compose/common/api/docker-compose.config.services.yml:592`). User-deployed containers
attach to the platform network by default — `bridge` or unset resolves to
`DEPLOYER_RUNTIME_NETWORK` / the platform overlay
(`apps/api/tier/runtime/src/modules/runners/docker/docker-runtime-runner.service.ts:780-794`) — so a
tenant container can call `http://svc-runtime:3105/...` from inside the platform network. The browser
cannot reach the tier directly — the managed-ingress publisher generates no route for a platform tier
(grep of `apps/api/tier/project/src/modules/ingress` finds none) — so the practical path is a
user-deployed container or an SSRF, not a URL in the address bar.

**Request path.**

```
GET http://svc-runtime:3105/logs/explore?serviceIds=<uuid>,<uuid>&since=<iso>&limit=...
Cookie: better-auth.session_token=<the caller's own session>

GET http://svc-runtime:3105/observability/logs?serviceId=<uuid>&limit=...
```

`/logs/explore` is `GET` (`packages/contracts/runtime/modules/logs.ts:63-70`); `/observability/logs`
is `GET` (`packages/contracts/runtime/modules/observability/index.ts:105-112`). The explorer accepts
1–200 arbitrary service UUIDs (`packages/contracts/runtime/modules/logs.ts:31`).

**What crosses the boundary.** `runtime_logs` rows: `message`, `containerId`, `containerName`,
`serviceId`, `deploymentId`, `projectId`, `environment`, `stream`, `level`, `occurredAt`
(`.../runtime-logs-read.service.ts:45-59`). That is raw container output — whatever an app printed,
including DSNs, tokens and env dumps (there is no masking; see issue 2). The BFF leg itself is
scoped correctly: it intersects requested ids with the caller's visible services
(`apps/api/tier/bff/src/modules/logs/services/logs.service.ts:72-89`), so the dashboard path does not
leak. The gap is the runtime's own surface and the comment that says it is checked.

**Smallest fail-closed fix.**

1. Pass `callerId(context)` (helper already at `observability.controller.ts:79-88`) into both calls.
2. In `RuntimeLogsReadService`, before `repository.page/explore`, resolve each requested service's
   project with `DeploymentRepositoryPort.getServiceProjectId` (same call as
   `.../observability-scrape.service.ts:41-44`) and call
   `ProjectAccessService.assertProjectAccess(projectId, requesterId, READ_ROLES)` (same call as
   `:51-55`, and already available in this process through `AuthModule`). For `explore`, assert each
   distinct project and fail closed on the first unknown or forbidden service.
3. Regression test: a caller with no role on the project gets `Forbidden` for that `serviceId`.

The alternative — `requireSystemActor('runtime')` on these two procedures plus a system claim from
the BFF — is a larger change (new claim minting) and is not the smallest correct fix.

**Residual unknown.** Whether the shipped swarm topology applies a network policy that blocks
tenant containers from the platform overlay. Compose does not. This is a defense-in-depth fact, not
a reason to leave the check out.

---

## 1. Per-page verdicts

| Route / surface | Verdict | Pri | Evidence | Concrete change |
|---|---|---|---|---|
| `/databases` list | **REBUILD** | **P0** | `D/app/(app)/databases/page.tsx:49` (project defaults to `''`), `:86-108`; `R/database/controllers/database.controller.ts:75-84`; error replaces toolbar `page.tsx:343-352` | The default request is unfiltered, and the runtime refuses an unfiltered list unless the caller is a platform operator. Non-operators always get 403, and the 403 branch hides the project Select that is the only way out. Add a tenant-scoped list (`mine` / caller's projects) in the BFF; never default to global. Keep the toolbar visible on error. |
| `/databases` rows | ENHANCE | P1 | `R/database/services/managed-database.service.ts:177`; `R/database/repositories/managed-database.repository.ts:284-321`; `page.tsx:153-158` | `status: 'running'` is written once after `reconcile` and never read back from Swarm. A crash-looping or unscheduled DB stays green. Add `desiredTasks`/`runningTasks`/`health` (Swarm task list already used at service `:375-390`) and render "Running" only when a task is running. |
| `/databases` create sheet | ENHANCE | P1 | `D/app/(app)/databases/_components/create-database-sheet.tsx:259-273` vs `R/database/services/managed-database.service.ts:127-181`; schema `packages/contracts/entities/.../managed-database.schema.ts:96-102` | `publicPortTimeoutSeconds` is collected and sent but never read; `publicPort` is always `null`. Remove the field or implement publishing. Also: a failed provision leaves the row + unique `serviceId`, so retry conflicts forever — offer resume/delete-failed. No capability gate: the picker lists projects where the caller is only `member`, then 403s. |
| `/databases/[databaseId]` shell | ENHANCE | P2 | `D/app/(app)/databases/[databaseId]/page.tsx:42` (5 tabs), `:243`; `D/lib/use-url-state.ts:57` | 5 tabs is the right shape. Tabs `replace` instead of push, so Back leaves the page; use the `SectionTabs` primitive the design doc points at and deep-link the tab. |
| Overview tab | ENHANCE | P2 | `.../_components/overview-tab.tsx:91-124,137-149,73-79` | Duplicates Connection's host/port/database/user and prints engine twice; the prose "Lifecycle" panel is dead weight. Link `serviceId` to `/services/<id>`; let Connection own the endpoint facts. |
| Connection tab | ENHANCE | P1 | `connection-tab.tsx:152-166`; `B/databases/databases.service.ts:96-101` | Reveal requires a passkey step-up the screen never offers: the BFF returns `DatabaseRevealStepUpRequired`, the tab renders a red alert with no way forward. Wire `useStepUp` + `StepUpNotice` (both exist) and gate the button. No rotation exists — say so or add it. |
| HA tab | ENHANCE | P1 | `ha-tab.tsx:475-489`; `R/database/ha.rules.ts:366-372` | Fencing/lease/write-probe path is real and strong. The failover dialog promises "a short interruption" only, while replication is asynchronous and the server reports lost bytes after the fact. Price the loss before `confirmPhrase`. Replica add/remove is backend-supported but UI-dead (`ha-tab.tsx:166-170`). Non-Postgres still renders three empty panels. |
| PITR tab | ENHANCE | P1 | `R/database/services/pitr.service.ts:528-667`; `pitr-tab.tsx:600,825` | Genuinely verified restore (scratch volume, verify, cutover, keep old volume). But restore history and the kept volume are unreachable after the tab closes: rows are persisted (`pitr.repository.ts:637-670`) with no read procedure. Fix the timezone copy (it says "not this browser's clock" while deriving the instant from it); derive `recoverableTo` from the last contiguous WAL segment, not the newest archived one. |
| Backup executions tab | **REBUILD** | **P0** | `backups-tab.tsx:247` ("writes the artifact to its archive volume"); `R/database/services/database-backup.service.ts:34-38`; no deployment config sets `DATABASE_BACKUP_DIR` | Artifacts go to `process.cwd()/storage/backups` inside the runtime container. The only mounts are `/app/data`, `/app/uploads`, `/app/dep-output` (`infra/docker/compose/common/api/docker-compose.config.services.yml:579-612`), so a container recreate silently deletes every backup and makes past drills unreproducible. Mount a volume or write to object storage; until then the copy must say "kept on the runtime host". |
| — restore from backup | **REBUILD** | **P0** | router ends at `backupDrill` (`packages/contracts/runtime/modules/database/index.ts:512-545`); `backups-tab.tsx:304-318` offers only "Verify backup" | There is no restore procedure. A managed DB with backups but PITR off has no recovery path: backups are write-only. Either add `POST /databases/:id/backups/:executionId/restore` with drill-grade verification or remove "Backups" from the recovery story and point at PITR only. |
| Import dump sheet | **KEEP** | P2 | `D/domains/databases/hooks.ts:307-335`; `import-dump-sheet.tsx:113-135`; `R/database/database-import*.ts` | Best-built surface in this area: detached job + live stream. Missing only the `idempotencyKey` the contract already honours (`packages/contracts/runtime/modules/database/import.ts:38-43`). The 7 MiB decoded cap is honest but nominal for real dumps. |
| `/backups` | **KEEP** (rename "Platform backups") | P1 | `D/app/(app)/backups/page.tsx:169-177`; page description `:199-200`; `packages/contracts/runtime/modules/backups.ts:17-24`; `D/lib/nav.ts:172-178` | The page backs up the platform control-plane Postgres, not tenant databases, and its description says so. That is a real, justified object — but the nav label and route collide with the per-database backups tab. Rename the nav label and state the scope there too. Add schedule status, paging/search, and a denied state. |
| `/backups` download | ENHANCE | P1 | `page.tsx:395-404`; `D/domains/backups/hooks.ts:119-131`; `packages/contracts/bff/modules/backups.ts:96-105` | One click returns the full control-plane dump (decrypted, base64 in JSON, 64 MB cap). No confirmation, no audit event, no streaming. Add confirm + audit + a streaming/object-URL path; show the source and the cap. |
| `/backups` restore / delete | ENHANCE | P1 | `page.tsx:467-518`; `R/database/services/platform-db-backup.service.ts:847-890,1775-1780` | Delete reports `success:true` while remote S3 deletes are ignored (`:1775-1780`); the dialog warns only about the local volume. Restore is synchronous, unlocked, and races on retry after the BFF's 120 s deadline (`B/backups/backups.module.ts:22-27`). Use type-to-confirm (the dialog supports `confirmPhrase`; this page does not), an async job with idempotency, and per-target results. No cross-environment fingerprint in the sidecar. |
| `/logs` | ENHANCE | **P0** | `D/domains/logs/hooks.ts:58-74`; `B/logs/services/logs.service.ts:58-188`; `R/observability/repositories/runtime-logs.repository.ts:120-171` | Real server-side persisted search over Postgres/SQLite (`ilike`), not a mock. Keep it. Fix the two P0s above, then: container/replica facet (contract already has `containerId` on rows, no predicate), cursor tie-break with `id`, 100-service cap (`logs.service.ts:18`), retention honesty, refresh resets pages, "Errors" is a keyword regex not a severity, no live tail (say so, link to service logs). |
| `/metrics` | **REBUILD** (rename Operations) | P1 | `D/app/(app)/metrics/page.tsx:120-641`; `packages/contracts/bff/modules/platform-metrics.ts:318-336`; `D/lib/nav.ts:156-164` | Not metrics: zero time series, no range, no step, no chart. It is a good snapshot of real DB/fleet/identity counts plus alert signals and SLO verdicts. Keep the content, rename the route and nav label to "Operations" (or "Overview"), and build a real explorer only when a series store exists (`docs/dashboard-backend-gaps.md` §3.1). Today the route and label promise a time dimension the contract cannot express. |
| `/services/[id]/logs` (P08) | ENHANCE | P1 | `D/app/(app)/services/[id]/logs/page.tsx:67-75`; `packages/contracts/bff/modules/service-observability.ts:133-161` | Cross-ref P08, not duplicated here: history leg filters level/stream/search client-side although the contract supports server filters; live tail may stay client-side. |
| `/services/[id]/metrics` (P08) | ENHANCE | P2 | `D/app/(app)/services/[id]/metrics/page.tsx:162-164` | Cross-ref P08: live-only, client-accumulated history, honestly disclosed. Add a "since page load" label and link here. |
| `/settings/log-drains` | KEEP | P3 | `apps/api/tier/runtime/src/modules/deployment/log-drains/*` | Real shipping subsystem. Link it from `/logs` as the export path; today no cross-link exists. |
| `/platform-health` | KEEP | — | `D/app/(app)/platform-health/page.tsx:79-233`; `D/domains/platform-metrics/hooks.ts:29-34` | Different contract and purpose (verdict + subsystems), no duplicate of `/metrics`. Add a "Signals" link to `/metrics`; do not merge. |

---

## 2. Remove / merge / split

There is **no route to remove**. The overlap is naming and ownership, not duplicated data.

| Action | Surface | Why |
|---|---|---|
| Rename | `/metrics` → `/operations`, nav "Operations" | The page is a snapshot of counts, alerts and SLOs. It is honest in its description (`page.tsx:132-134`) but the route and nav label are not. Rename now; build a metrics explorer only with a series store. |
| Rename | `/backups` → "Platform backups" | It backs up the control-plane Postgres, not tenant databases. The page description already says so; the nav label does not, and it collides with the per-database tab. |
| Rename + regroup | DB detail tab "Backups" → "Backup executions"; add "Recovery" | Restore is absent, PITR is a separate tab, and the kept-volume/restore history is unreachable. Group PITR + restore + restore history under one Recovery surface. |
| Remove | Overview host/port/database/user + prose "Lifecycle" panel | Duplicates Connection and adds no state. Keep size/engine/created and the link to the service. |
| Keep split | `/logs` (read/search) vs `/settings/log-drains` (ship) vs service logs (live tail) | Three different jobs. Add cross-links: explorer → service logs, service logs → explorer ("search all history"), explorer → log drains ("ship this"). |
| Keep split | `/backups` (platform DB) vs DB backups tab (managed DB) | Different objects, different blast radius. Disambiguate the word, do not merge. |
| Do not merge | `/metrics` vs `/platform-health` | Different contracts; health is a verdict, metrics are counts/signals. Link, don't merge. |

---

## 3. Top 10 issues

1. **P0 — cross-project log read on `/logs/explore` and `/observability/logs`.** Declaration-only
   access check; any authenticated caller who can reach `svc-runtime:3105` reads any service's raw
   logs by UUID. Verified; exact chain and fix in §0.
2. **P0 — no secret masking anywhere in the log path.** `message` is stored raw
   (`R/observability/logs.parse.ts:83-98`) and exported raw (`D/app/(app)/logs/page.tsx:49-60`).
   Grep for `redact|mask|secret` across the runtime/BFF logs code returns nothing. This turns issue 1
   into credential exposure and also leaks secrets to every project member who can see the service.
3. **P0 — managed-database backups live on the runtime container's writable layer.**
   `databaseBackupRoot()` falls back to `process.cwd()/storage/backups`
   (`R/database/services/database-backup.service.ts:34-38`); no deployment config sets
   `DATABASE_BACKUP_DIR`; the UI claims an "archive volume" (`backups-tab.tsx:247`). A recreate loses
   every backup and every drill's artifact.
4. **P0 — no restore from a managed-database backup.** The router ends at `backupDrill`
   (`packages/contracts/runtime/modules/database/index.ts:512-545`). With PITR off, there is no
   recovery path at all; "Backups" is write-only.
5. **P1 — `/databases` is a dead end for non-operators.** Default unfiltered list → runtime 403 →
   error branch replaces the toolbar, so the project Select that would fix it is gone
   (`page.tsx:49,86-108,343-352`; `database.controller.ts:75-84`).
6. **P1 — "Running"/"Healthy" is stored config, not runtime state.** Written once after reconcile,
   never read back from Swarm (`managed-database.service.ts:177`;
   `managed-database.repository.ts:284-321`). Crash loops look green.
7. **P1 — destructive work runs inside the HTTP request.** HA enable, PITR base backup, PITR restore,
   DB backup and platform restore all block the call; the BFF deadline is 120 s; the "exclusive"
   guards are in-memory `Set`s (`pitr.service.ts:1866-1886`, `ha.service.ts:2196-2216`); a gateway
   timeout leaves the UI reporting failure for a restore that may have completed, and a retry can
   start a second `--clean` restore (`platform-db-backup.service.ts:630-651`).
8. **P1 — destructive actions are under-audited and success is overstated.** No *mapped* audit event
   for managed-DB delete/start/stop/restart/import (`platform-audit.mapper.ts:781-880`; the
   interceptor still writes a generic method/path/status row, but the subject, project and outcome
   are not recorded); the platform-backup download is a `GET`, so it produces no row at all;
   platform-backup delete ignores remote failures and still returns
   `success:true` (`platform-db-backup.service.ts:879-889,1775-1780`); managed-DB delete swallows
   Docker errors and leaves the `services` row (`managed-database.service.ts:343-352`).
9. **P1 — `/backups` download is one-click exfiltration of the control-plane dump.** No confirm, no
   audit, base64-in-JSON, 64 MB cap (`backups/page.tsx:395-404`;
   `packages/contracts/bff/modules/backups.ts:96-105`). Restore/delete lack type-to-confirm and
   cross-environment guard.
10. **P1 — `/metrics` is not metrics and `/logs` lost-row/scale problems are invisible.** The metrics
    route has no time dimension (`platform-metrics.ts:318-336`); logs pagination drops every row that
    shares the cursor timestamp (`runtime-logs-read.service.ts:68-74`;
    `runtime-logs.repository.ts:154-156`), silently caps at 100 services (`logs.service.ts:18`), and
    "retention from" claims *now* when the store read failed (`logs.service.ts:180`).

Also P1, recorded but not in the top 10: `/logs` refresh re-fetches every loaded page
(`logs/page.tsx:168`); "Load older" past 5,000 lines is a no-op
(`packages/ui/src/dashboard/data/log-viewer.tsx:41,65`); 403s render as "check the API is reachable"
on `/databases`, `/metrics`, `/backups` and the DB tabs (`packages/ui/src/dashboard/feedback/read-error.tsx:46-50`).

---

## 4. Backend / contract gaps

**Logs**

- No `total`/count or histogram for a query: the UI cannot say "N matches" or which buckets are hot (`packages/contracts/bff/modules/logs.ts:76-93`).
- Explorer has no `containers` predicate although rows carry `containerId`/`containerName` (`packages/contracts/runtime/modules/logs.ts:29-46`).
- `until` exists in the contract (`C/bff/modules/logs.ts:69`) but no UI control sends it.
- Cursor is timestamp-only; `id` is available and unused (`runtime-logs-read.service.ts:68-74`).
- BFF supplies at most 100 services while the contract permits 200 (`logs.service.ts:18` vs `packages/contracts/bff/modules/logs.ts:60`).
- `denied` is a bare string list, not a source enum (`logs.service.ts:85-88`).
- No audit event for viewing/exporting logs.

**Metrics**

- No series query at all: no `{ scope, metric, from, to, step }` and no stream (`packages/contracts/bff/modules/platform-metrics.ts:318-336`); the foundation is missing platform-wide (`docs/dashboard-backend-gaps.md` §3.1).
- SLO list silently truncates at 250 (`platform-metrics.model.ts:754`) with no "showing N of M".
- Hook docs claim no background refetch; there is no `staleTime`/`refetchOnWindowFocus:false` (`D/domains/platform-metrics/hooks.ts:8-14`).

**Databases**

- `ManagedDatabase` DTO has no `health`/`runningTasks`/`desiredReplicas`, no `haStatus`, `sizeBytes`, `host`, or `canManage` (`packages/contracts/entities/src/entities/database/managed-database.schema.ts:67-84`).
- No tenant-scoped list variant: the runtime list is operator-only when unfiltered (`R/database/controllers/database.controller.ts:75-84`).
- `POST /databases/:id/backups/:executionId/restore` absent (`packages/contracts/runtime/modules/database/index.ts:512-545`).
- No secret rotation procedure (`:512-545`); no `haUpdate` for replica scaling (only `haEnable`).
- `pitrRestoreList` / `pitrRollback` absent although rows persist (`pitr.repository.ts:637-670`).
- `publicPortTimeoutSeconds` accepted but unused; `publicPort` always `null` (`managed-database.schema.ts:96-102`; `managed-database.service.ts:127-181`).
- Import `idempotencyKey` is honoured server-side but never sent by the dashboard (`packages/contracts/runtime/modules/database/import.ts:38-43` vs `D/domains/databases/hooks.ts:289-295`).
- `projects.list` exposes no caller role, so the create sheet cannot gate (`packages/contracts/bff/modules/service-schemas.ts:65-79`).

**Backups (platform)**

- List has no schedule fields (`enabled`, `interval`, `nextRunAt`, `drillAfter`) and no `lastPrune` (`packages/contracts/bff/modules/backups.ts:77-93`).
- Delete has no `confirm` input and no per-target result (`:206-211`).
- Download is base64-in-JSON with a hard 64 MB cap; no stream/object URL (`:96-105`; `platform-db-backup.rules.ts:42`).
- Sidecar metadata has no environment/source fingerprint (`packages/contracts/runtime/modules/backups.ts:36-64`); restore uses the current runtime connection with no cross-environment guard.
- `creating` status is declared but never written (`:27-31`; `platform-db-backup.service.ts:1137-1153,2088-2121`).
- Remote list/prune/delete failures are log-only (`platform-db-backup.service.ts:1352-1360,1775-1780,1846-1852`).
- No in-product restore/delete history; only audit, which lacks the download event.

---

## 5. Unverified

- Runtime not exercised: no container, no DB, no Swarm. In particular the real `pg_restore`/HA
  timings against the 120 s BFF deadline, and the exact 403 body `ReadError` receives.
- Whether any network policy blocks tenant containers from `svc-runtime:3105` in the shipped swarm
  topology (compose does not; swarm overlay is inferred from `DEPLOYER_RUNTIME_NETWORK` handling).
- Whether `docker.swarmServices.reconcile` waits for a running task — affects how wrong
  `status:'running'` is at t+0.
- S3 providers may not return SHA-256 metadata; `unverified` is then the correct state, but provider
  behaviour was not checked.
- Postgres index coverage for `runtime_logs(occurred_at, service_id)` and the `ilike '%…%'` scans.
- Mobile/tablet rendering and keyboard/focus behaviour of the create sheet, tab strip and dialogs.
- Service-level logs/metrics internals beyond the cross-check: owned by P08, not re-audited here.
- `ConfirmDialog` focus-trap behaviour; no browser run.

---

## 6. Cross-references

- `docs/page-audit-2026-12-09/README.md` — method and priority scale.
- P08 (service ops) owns `/services/[id]/logs` and `/services/[id]/metrics`; this report only records
  the overlap and the server-filter gap, it does not schedule it twice.
- `docs/dashboard-backend-gaps.md` §3.1 (no persisted metric time series), §3.2 (no log retention /
  server-side search), §12 (databases missing restore, metrics, resize, rotation) — these are the
  platform-level blockers behind the `/metrics` rebuild and the DB recovery gaps.
- `docs/PLATFORM_SOURCE_OF_TRUTH.md:120-125` — backups must support scheduling, external destination,
  restore and audit; the current surface fails the restore and audit half.
