# P08 — Service operations pages audit

Baseline: `rewrite-v3` @ `6f3cab88b` when the audit started; `c8f415ffe` when this report was written. All eight page directories and every file cited below are unchanged in the working tree at write time (`git status` over them is empty), so the line numbers hold at both commits. Concurrent edits visible elsewhere (organizations/tenant/ingress, `service-auth-context.ts`, create-service) are other managers' work and are not audited here. `c8f415ffe` ("assert project access before reading service logs") changes only `apps/api/tier/runtime/src/modules/observability/controllers/observability.controller.ts` — see §4.6 and §7, it does **not** touch the BFF live-tail leg.

Method: four read-only `explore` workers, one per page bundle, each tracing page → domain hook → contract → BFF (`apps/api/tier/bff`) → runtime/project tier → DB/runtime. Code was treated as truth over docs. Every headline claim below was re-checked by the assembler at the cited line; claims not re-checked are marked in [Unverified](#7-unverified).

Scope: the eight dashboard routes under `apps/dashboard/src/app/(app)/services/[serviceId]`: `logs`, `metrics`, `ports`, `previews`, `runtime`, `schedules`, `settings`, `variables`. Shared chrome (`service-frame.tsx`, `service-tabs.tsx`, `service-crumbs.tsx`, `components/states/*`) was inspected for IA and consistency only.

**Headline:** the *data wiring* on these pages is mostly real — a dozen-plus real oRPC procedures on Runtime alone, real SSE logs, real Docker/Swarm scale/restart/sleep, real schedule engine, real encrypted variables. The problems are (a) one destructive action with no target, (b) several features that are *convincingly fake* (secret reveal, preview safety policy, metrics history), and (c) an IA where Settings and Runtime are two editors over the same rows and Ports is a third read-only copy of a table shown twice elsewhere.

---

## 1. Per-page verdict table

| Route | Verdict | Severity | Evidence | Concrete change |
|---|---|---|---|---|
| `/logs` | **ENHANCE** (or fold into global explorer) | P1 | `apps/dashboard/src/app/(app)/services/[serviceId]/logs/page.tsx:98-102,201-207` | Drive the status mark from `streaming/retrying/error`, render `readError`/`historyError` with retry, send level/search/container filters server-side, show the date, and fix "Load older" at the 2,000-line cap. |
| `/metrics` | **ENHANCE** (contract needs a history route) | P1 | `.../metrics/page.tsx:131-183,212-224`; `packages/contracts/bff/modules/service-observability.ts:186-187` | Back it with a real `metrics/history?since&until&step` series; convert cumulative network/block counters to rates; drop the Health-duplicating container table; make Refresh restart the stream. |
| `/ports` | **ENHANCE** → single reachability surface (or **REMOVE** tab) | P2 | `apps/dashboard/src/domains/topology/components/ports-view.tsx:162-185,302-338` | Add write/edit entry to Settings, URL/DNS/TLS truth per row, collision warnings; delete the duplicate port tables in Components and Runtime. Handle `notChecked: ['containers']` instead of reporting "no container". |
| `/previews` | **REBUILD** (list KEEP, policy/simulator REBUILD) | P1 | `apps/dashboard/src/domains/previews/components/service-previews-tab.tsx:53-60,282-291` | Keep the real list + extend/destroy; replace the dashboard-only policy store and client simulator with server-backed preview policy/plan reads (or label prototype-only and drop the safety claims). |
| `/runtime` | **REBUILD** (IA) / KEEP wiring | **P0** | `.../runtime/_components/runtime-view.tsx:583-606`; `apps/dashboard/src/domains/service-config/runtime-hooks.ts:328-332` | Rebuild as an ops page: live replicas, restart with an environment target, autoscaling, volumes. Move config fields to Settings, ports to Ports, health to Health, processes to Components, sleep/wake to Previews. |
| `/schedules` | **ENHANCE** | P1 | `.../schedules/page.tsx:186-226,482-493` | Show `nextRunAt` (already in the contract), confirm delete, poll/stream runs, validate cron client-side with the existing pure capability parser, sub-tab Runs/Settings. |
| `/settings` | **ENHANCE** then shrink | P1 | `apps/dashboard/src/domains/service-settings/hooks.ts:13-14,53` vs `:22` | Fix the invalidation key so Save refreshes; say "applies on next deploy"; remove the `runtime.*`/`build.*`/`observability.*` blocks that other tabs already write; add "use inherited value". |
| `/variables` | **ENHANCE** | P1 | `.../_components/variables-view.tsx:660-663,787-819` | Fix the environment bootstrap (non-UUID id), make Reveal/Copy real (or remove them), wire "Available during", show precedence, type-to-confirm secret delete, transactional import. |

Tab inventory for context: 13 tabs in `apps/dashboard/src/app/(app)/services/[serviceId]/_components/service-tabs.tsx:17-41`. In the table, `.../` abbreviates `apps/dashboard/src/app/(app)/services/[serviceId]/`.

---

## 2. Page detail

### 2.1 `/logs` — real stream, dishonest chrome

**Wired:** SSE via `useServiceLogStream` → `serviceObservability.logs/logsHistory/logsStream` (`apps/dashboard/src/domains/service-config/observability-hooks.ts:343-379,431-463`); BFF composes Docker tail + follow + the persisted runtime store (`apps/api/tier/bff/src/modules/service-observability/services/service-observability.service.ts:121-337`); the `/api/[...path]` hop streams SSE unbuffered (`apps/dashboard/src/app/api/[...path]/route.ts:122-128`). Reconnect is real: exponential backoff 1s→15s, 5 attempts, 5-minute quiet watchdog (`observability-hooks.ts:163-165,212-226,270-283`). No fixtures, `localStorage`, `console.*` or TODOs in page/hook.

**Broken:**
- The panel says "Streaming" whenever `paused` is false (`logs/page.tsx:98-102`) — including failed reads, stream errors and zero containers. The hook already exposes `streaming/error/retrying` (`observability-hooks.ts:476-491`) and the page ignores them.
- `readError` is never rendered; `historyError` is a sentence, not an error state (`observability-hooks.ts:488,522-523`; `logs/page.tsx:180-207`). A denied/failed history read looks like "no older lines".
- Filters are a client `useMemo` over loaded lines (`logs/page.tsx:67-75`) although the history contract accepts `levels`, `search`, `containers`, `since`, `until` (`packages/contracts/bff/modules/service-observability.ts:133-147`).
- "Load older" prepends past a 2,000-line cap that `mergeLines` already prunes (`observability-hooks.ts:59-61,511`) — it stays enabled and does nothing.
- Timestamps are `HH:MM:SS.mmm` only (`logs/page.tsx:27-31`) while history spans 7 days (`apps/api/tier/runtime/src/modules/observability/logs.parse.ts:224`).
- No container/replica picker despite `logs.containers` (`observability-hooks.ts:478`); pause = close, so resuming starts a new window and silently drops the gap (`:300-304,428-430`).

**Good:** rendering is safe React text (`packages/ui/src/dashboard/data/log-viewer.tsx:220-234`), retention is bounded (7 days / 200k rows), virtualized rows, `role="log"`, follow-tail switch.

### 2.2 `/metrics` — a live gauge presented as a metrics page

**Wired:** `useServiceMetrics` → `serviceObservability.metrics/metricsStream` (`observability-hooks.ts:637-706`), source `systeminformation.dockerContainers/dockerContainerStats` sampled every 400 ms (`apps/api/tier/runtime/src/modules/docker/domains/containers/events/docker-container-metrics-stream.service.ts:38,139-155`). The Prometheus-facing contract is a scrape descriptor the UI never reads (`packages/contracts/runtime/modules/observability/index.ts:40-47`).

**Broken:**
- There is no range: the contract's `window` is the literal `'since this read'` (`packages/contracts/bff/modules/service-observability.ts:186-187`) and the buffer is capped at 1,200 samples total (`observability-hooks.ts:30,688-690`) — roughly 2–8 minutes, unstated.
- Network/block I/O are cumulative Docker counters (`docker-container-metrics-stream.service.ts:298-301`) labelled "received/sent/read/written" as if rates (`metrics/page.tsx:212-224`).
- CPU is clamped per container to 100% (`container-metrics.ts:88-94`) then summed across containers (`observability-hooks.ts:585-586`), so a multi-core container reads 100% at 400% usage.
- Charts map x to `index`, not time (`apps/dashboard/src/components/charts/metric-chart.tsx:110-121,138-152`): throttled/dropped samples are drawn as uniform time.
- `retrying`/`reconnect` are returned (`observability-hooks.ts:718-723`) and unused; Refresh refetches the snapshot, never restarts the stream (`metrics/page.tsx:169-183`).
- Duplicates Health: container name/status/restarts/started (`metrics/page.tsx:73-129,308-322`) also lives on `health/page.tsx:52-84`.
- `notChecked` and `denied` are flattened into "Not read" (`metrics/page.tsx:157`), and `keepPreviousData` (`observability-hooks.ts:650`) can briefly show the previous service's containers.

**Good:** skeleton on first load, `EmptyState`, "No data" instead of zeros, `role="alert"`, DataTable caption + chart aria labels.

### 2.3 `/ports` — read-only inspector with no reachability

**Wired:** `useServicePorts`/`useServicePortProcesses` (`ports-view.tsx:163,202-206`); declared rows from the service row's `port`/`portMappings` (`apps/api/tier/bff/src/modules/services/services/service-ports.service.ts:111-145`), detected rows from Docker bindings (`:147-162`).

**Broken:**
- No mutation, no `useCan`, and no link to the editor. The empty state says "Set the service's port" with no action (`ports-view.tsx:242-245`); the actual editors are `runtime.port` / `runtime.ports.entries` on Settings (`packages/contracts/entities/src/entities/settings/specs.ts:789-865`).
- No URL/DNS/TLS/primary-domain field exists in `ServicePortRow` (`packages/contracts/bff/modules/services.ts:350-365`), so the page cannot answer "what URL reaches this?".
- `hostPort` is Docker `PublicPort` (`container-dockerode-normalizer.service.ts:98`) but is labelled "Node port" (`ports-view.tsx:65-70`).
- A failure to read containers is reported as `notChecked: ['containers','processes']` (`services.ts:435-436`) but the UI only checks `'processes'` and then says "No running container of this service reports this port" (`ports-view.tsx:302-338`).
- The Ports tab count is dead code: `tabItems` accepts `counts.ports` (`service-tabs.tsx:27-30`) and `CountedTabs` never passes it (`:64-69`).
- Third copy of the same table: Components (`components/page.tsx:227-264`) and Runtime (`runtime-view.tsx:2596-2657`) already list ports.

### 2.4 `/previews` — real list, fictional policy

**Wired:** `useReleasePreviews(projectId)` (`service-previews-tab.tsx:104`; `domains/releases/hooks.ts:150-157`) → BFF fan-out (`apps/api/tier/bff/src/modules/releases/services/release-previews.service.ts:36-125`) → fleet `preview_environments`. Extend/destroy are real mutations with a correct `ConfirmDialog` that stays open on failure (`service-previews-tab.tsx:263-278,390-408`; `packages/ui/src/dashboard/overlay/confirm-dialog.tsx:114-125`).

**Broken:**
- **Policy is a parallel store.** `previews.*` rows are written into the tree (`domains/previews/use-preview-writer.ts:83-95`; `domains/tree/store.ts:327-354`) and read only by dashboard code (`from-tree.ts:104-154`). The engine reads project settings (`autoCleanupDays`, `maxPreviewEnvironments`) via `resolvePreviewPolicy` (`apps/api/shared/src/core/modules/deployment/preview-policy.ts:34-52`) and `service_dependencies` via `buildPreviewRunPlan` (`apps/api/tier/fleet/src/modules/previews/preview-run-plan.ts:55-162`). So `previews.enabled`, `ttl`, `maxConcurrent`, `protection`, `approval`, `dependencies`, `urlPattern` are **not enforced**, yet the page calls them "effective values" (`service-previews-tab.tsx:289-291`). A user can set "off", "read only" or "approval required" and still get a public, unapproved, read-write preview.
- The simulator is a second planner: client `planEvent/applyPlan` (`simulator.tsx:236-259`) with hardcoded `repo: 'local/changes'` (`:94`), `commit: '0000…'` (`:99`), empty teams/linkedRefs (`:103,109`) and fake domain/project fallbacks (`:114-123`). The real planner is `buildPreviewRunPlan`; the runtime's `compile-plan/preview` (`packages/contracts/runtime/modules/deployment/compiler.ts:26-32`) is not mounted by the BFF.
- Destroyed previews remain in the fleet list and `stateOf` maps any inactive row to "Expired" while still offering Destroy (`service-previews-tab.tsx:38-51,263-278`).
- `provisioningError` exists in the contract (`packages/contracts/bff/modules/releases.ts:895`) and is never rendered.
- `ReleasePreview` has no `serviceId` (`releases.ts:885-902`), so the tab fetches every preview in the project and filters by name (`service-previews-tab.tsx:121-129`).
- No capability gate and no `canExtend`/`canDestroy` in the contract; no destroy reason though the contract accepts one (`releases.ts:977-979`).

### 2.5 `/runtime` — best-wired, worst-scoped

2,782 lines, 18 panels, 190 controls, zero mocks. Every procedure is real: overview/save (`apps/api/tier/bff/src/modules/service-runtime/services/service-runtime.service.ts:827-1093`, hereafter `BFF`), placement (`:1042-1086`), scale (`apps/api/tier/runtime/src/modules/deployment/services/deployment-scale.service.ts:81-188`), restart (`BFF:1366-1418`), sleep/wake (`deployment-preview.service.ts:70-181`), image check, volumes/backups, security scan, autoscaler.

**P0 — "Sleep now" can stop production.** The panel is titled "Preview lifecycle" (`runtime-view.tsx:583`) but `useSleepPreview` sends `body: {}` (`runtime-hooks.ts:328-332`), so the BFF chooses the newest successful deployment **of any environment** (`BFF:1100-1152`) and the runtime stops and removes its containers (`deployment-preview.service.ts:93-108`). On a service whose newest success is production, this stops production; there is no confirmation, no environment label, and the toast says "Preview scaled to zero" (`runtime-hooks.ts:327`).
- **P1 — restart has no target** and its copy is false: `limit:1` newest success, no environment (`BFF:1371-1389`); the copy promises variable changes apply, but runtime settings are sealed into the release manifest (`deployment-request-resolution.ts:1989-2001`).
- **P1 — scaling is two values with one button**: "Apply to running service" scales the live swarm only (`deployment-scale.service.ts:153-155`); the saved count is written only by the global Save and a later rollout resets the swarm from `service.replicas` (`deployment-request-resolution.ts:1394,1559-1566`). No running/healthy display.
- **P1 — scale-to-zero is advertised and refused**: hint at `runtime-view.tsx:387`; docker runner throws "Scaling a docker-runner service to zero is not supported" (`apps/api/tier/runtime/src/modules/runners/docker/docker-runtime-runner.service.ts:234-240`); scale is swarm-only (`deployment-scale.service.ts:102-107`).
- **P1 — hardcoded environment grids silently delete overrides**: both override maps are `['production','staging','preview','development']` (`runtime-view.tsx:700-712,1120-1125`), always serialized (`runtime-hooks.ts:1035-1096`), and the BFF shallow-merges `builderConfig` (`apps/api/tier/bff/src/modules/projects/services/projects-write.service.ts:583-590,673`), so a `qa`/`prod` override is dropped by any Runtime save.
- **P1 — two editors for one row**: Settings' registry writes `runtime.replicas`, cpu/memory, start command, restart policy, `health.*`, `update.*`, `port(s)`, `placement.*` (`specs.ts:141-940`) onto the same service row; Settings uses `expectedEtag`, Runtime's PATCH has none (`runtime-hooks.ts:68-83`) → last-write-wins and no provenance.
- **P2 — stale copy** "Autoscaling is not served by the API yet" (`runtime-view.tsx:432-435`) 400 lines above a real autoscaling panel; **no capability gate** on any control; **one failing read blanks the page** (`:302-315`); **restore-overwrites-volume has no typed confirm** (`:2200-2221`); backup create is a blocking request so the "Creating" state is unreachable (`volume-backup.service.ts:373-560`).

**Keep here:** autoscaling policy, image auto-update (honest `supported` gate, `runtime-view.tsx:1755,1794`), volumes/backups, a new live replicas block, restart with target.
**Move:** ports/network → Ports; health check → Health; replicas/CPU/memory/start command/update/placement → Settings; processes → Components; sleep/wake → Previews; retention → delete (no writer exists in `bff/modules/service-runtime.ts:571-645`).

### 2.6 `/schedules` — strong engine, weak screen

**Wired and genuinely good:** CRUD → BFF → runtime → Postgres (migrations `20261201091000_0069_service_schedules`, `…0070_schedule_steps`), hand-written 5-field cron with real IANA zones and DST (`packages/capabilities/src/schedule.ts:302-410`), overlap/TTL policy (`:425-451`), advisory lease so one replica runs the clock (`service-schedule-scheduler.service.ts:152-164`), `LISTEN/NOTIFY`, run-now through the same executor, request-level audit.

**Broken:**
- `nextRunAt` is in the contract (`packages/contracts/bff/modules/schedules.ts:139-140`) and never rendered (`schedules/page.tsx:186-226`); the backups tab already shows exactly this column (`databases/[databaseId]/_components/backups-tab.tsx:86-93`).
- Delete is unconfirmed and cascades every run row (`schedules/page.tsx:482-493`; `packages/nest/schema/src/global/runtime/schedule.ts:135`) — Variables uses `ConfirmDialog` for the same class of action.
- The "this node cannot run schedules" banner is dead: `refusal` is hardcoded `null` at every construction site (`schedules.service.ts:328,391,450`), so both blocks (`page.tsx:117-121,711-718`) can never render.
- Runs never update without a window refocus: plain `useQuery`, no interval/stream (`domains/schedules/hooks.ts:27-43`), one refetch after Run now (`page.tsx:619-621`).
- No cron/zone validation before round trip (`schedule-form.ts:134-146`) although `parseCron`/`nextRunAt` are already a dashboard dependency.
- Row editor lives below the list with no focus/scroll and rows are bare buttons without `aria-selected` (`page.tsx:163-229,234-248`).
- Raw enums in the list, sentences in the editor (`page.tsx:197,635`); selection in `useState`, not the URL (`:103-104`).

### 2.7 `/settings` — good engine, wrong contents, stale after save

**Wired:** one registry read with provenance and etag (`projects-write.service.ts:77-102`), only edited paths sent (`domains/service-settings/model.ts:48-67`), impact preview before every save (`settings-form.tsx:329-354`), blocked report never writes, destructive volume removal confirmed (`packages/capabilities/src/artifacts.ts:170-177`), `PATCH` audited.

**Broken:**
- **P1 — Save does not refresh its own read.** The mutation invalidates `['service-settings', serviceId, env]` (`domains/service-settings/hooks.ts:13-14,53`) while the read is keyed by the oRPC operation (`:22`). The keys never match, so the form re-renders stale (change looks reverted) and the next Save sends the old `expectedEtag` (`settings-form.tsx:274`) → 409.
- **P1 — "Settings saved"** with no "applies on next deploy" (`hooks.ts:42`; contrast the Build tab's honest copy, `build-hooks.ts:97`).
- **Scope creep:** 34 of 59 registry fields are `runtime.*` (replicas, placement, ports, build args), duplicating Runtime/Ports/Build; four are `consumer: 'none'` yet rendered (`specs.ts:55-58,121-124`).
- **P2 — cannot remove an override** except through the JSON lane: only `NumberField` emits `null` (`model.ts:56-61`; `number-field.tsx:69-71`).
- **P2 — hardcoded environments** `production/staging/development` (`settings-form.tsx:51-56`) instead of `ENV_KINDS` (`domains/tree/types.ts:14-16`).
- **P2 — no unsaved-changes guard** anywhere in the app (0 grep hits); Reset silently discards a draft (`settings-form.tsx:409-418`).
- **P2 — `runtime.replicas = 0` saves with no dialog** (impact class is `scale`, not destructive, `artifacts.ts:127-136`).
- **P3 — dead controls:** `union` editor ("not in this slice", `settings-form.tsx:194-203`), `MapEditor`/`ListEditor` (unreachable), `useExplainSetting` (never imported, `hooks.ts:76-95`).

### 2.8 `/variables` — real secrets, fake reveal

**Wired:** per-row create/update/delete/rotate with a scope check that the row belongs to this service (`projects-write.service.ts:469-519`), secrets encrypted and returned `null` (`environment-variable.service.ts:100`), generations with previous value valid until redeploy, drift + "Apply changes" doing a real sealed-release replay, `.env` parser with duplicate/invalid reporting, audit on every write.

**Broken:**
- **P1 — the page fires a request that cannot succeed on every load.** `FALLBACK_ENVIRONMENTS` uses `id: 'production'` (`variables-view.tsx:65-68`) while the route param is `z.uuid()` (`packages/contracts/bff/modules/services.ts:149-157`); `environmentId` falls back to `'production'` (`variables-view.tsx:660-663`) → failed read on first paint (and `useDrift` gets the same bogus id).
- **P1 — reveal is fake.** Secret `value` is `null` → `''` (`domains/service-runtime/hooks.ts:48`); clicking the eye renders `row.value === '' ? 'Empty' : …` (`variables-view.tsx:790-793`), so "Reveal" tells the operator the secret is empty. No reveal route, no permission check, no audit.
- **P1 — Copy is a fake success.** `CopyButton value={row.value}` copies `''` and shows "Copied" (`variables-view.tsx:816-819`; `packages/ui/src/dashboard/data/copy-button.tsx:33-46`).
- **P1 — "Available during" writes nothing.** Select (`:382-393`) is not in the save body (`hooks.ts:104-114`); the create input has no `scope` (`packages/contracts/project/modules/project/environment-variables/shared.ts:416-429`); the read hardcodes `scope: 'runtime'` (`hooks.ts:50`).
- **P2 — "Updated" is the response timestamp** (`hooks.ts:51`), so every row always reads "seconds ago".
- **P2 — `.env` import can declassify a secret** (secret inferred from key name, `variables.ts:288`; update sends `isSecret`, `hooks.ts:225`) and is non-atomic (sequential writes, partial import on failure).
- **P2 — no precedence shown** when environment and service both define a key (`projects-read.service.ts:569-575`; one row badged Environment, one not, `:731-733`).
- **P2 — secret delete has no type-to-confirm** although `ConfirmDialog` supports `confirmPhrase` (`confirm-dialog.tsx:24-25,145-158`; `variables-view.tsx:1092-1111`).
- **P3 — no export, no pagination** (client search only), environment *kind* dropped from the selector.

---

## 3. Remove / merge / rename

### 3.1 Tabs (13 → 9)

| Current | Decision | Why |
|---|---|---|
| Overview | KEEP | — |
| Components | KEEP; absorb **Ports** and Runtime's **Processes** | Ports and processes are per-container facts (`components/page.tsx:227-264`) |
| **Ports** | **REMOVE as a tab**, fold into Components; keep one reachability block (URL/DNS/TLS) | Three read-only copies today (`ports-view.tsx`, `components/page.tsx:227-264`, `runtime-view.tsx:2596-2657`) |
| Logs | KEEP, but rebrand "Recent logs" with **Open in Logs explorer**; or fold into an "Observe" tab with Metrics | Global `/logs` already filters by service and has ranges/saved views (`apps/dashboard/src/app/(app)/logs/page.tsx:27-35,66`) |
| Metrics | KEEP only after a history route exists; otherwise label "Live usage" | `window: 'since this read'` is not a metrics page |
| Variables | KEEP separate | Different data and write path from Settings |
| **Settings** | KEEP, **shrink** to what only it owns (source, restart/health, rolling update, volumes, promotion) | Remove `runtime.replicas/placement/ports`, `build.*`, `observability.metrics.*` |
| Build | KEEP | — |
| **Runtime** | RENAME **Operations**, shrink from 18 panels to ~5 | Live replicas, restart, autoscale, volumes; move config out |
| Health | KEEP | Owns status/probes/uptime |
| **Previews** | RENAME **Preview policy**, or MERGE into a "Previews" surface that owns both policy and the service-scoped list; move Sleep/Wake here | The operational list lives at `/releases/previews` |
| Schedules | KEEP; add Runs/Settings sub-tabs | No project/group duplicate exists |
| History | KEEP (config revisions/manifest/drift) | Do **not** put schedule runs here (`history/_components/history-view.tsx:78-98`) |

### 3.2 Duplicate surfaces, ranked by cost

1. **Settings ↔ Runtime** are two editors over the same service row (`specs.ts:141-940` vs `runtime-view.tsx:379-529,1013-1322,2666-2782`), with different validation, different etag behaviour, different syntax. Pick Settings as the single writer (it has etag, provenance, impact preview) and make Runtime read-mostly for config.
2. **Ports ×3**: Ports tab, Components, Runtime "Published ports".
3. **Previews ×3**: `/releases/previews` (operational), group Previews tab (policy + project list), service Previews tab (policy + simulator + filtered list). Extract one `PreviewTable`; keep one policy editor (group) and link to it from the service tab.
4. **Logs ×2**: service tab and global explorer.
5. **Fleet service detail ×1** (cross-manager): `/(app)/fleet/services/[serviceName]` has its own tasks/configuration/data/logs/history tabs (`fleet/services/[serviceName]/page.tsx:59`) — a second "service detail" surface keyed by swarm name. Should link to/from the service page rather than duplicate logs and configuration.

### 3.3 Cross-links to add

- Log line → `/releases/[releaseId]` (needs `deploymentId` on the log line) and log download → `/audit`.
- Metrics container row → `/services/{id}/health`; metric limit → Settings.
- Ports row → Settings (ports), `/network` (DNS/TLS) and the release that reported the binding.
- Previews destroy → audit, with the reason the contract already accepts.
- Schedules failed run → Health/attention, not History.
- Runtime replicas → the release that set them; Settings save → the release it will affect.

---

## 4. Top 10 issues

1. **P0 — "Sleep now" stops production.** `runtime-view.tsx:583-606` + `runtime-hooks.ts:328-332` + `BFF:1100-1152` + `deployment-preview.service.ts:93-108`. Fix: require an environment/deployment target, confirm, refuse non-preview deployments at the runtime.
2. **P1 — Secret reveal and copy are fake and misreport "Empty".** `variables-view.tsx:790-819`, `service-runtime/hooks.ts:48`, `environment-variable.service.ts:100`. Fix: add a reveal route (permission + audit) or remove the eye/copy for secrets.
3. **P1 — Settings Save never refreshes its read** → phantom revert, then 409 on the next save. `service-settings/hooks.ts:13-14,53` vs `:22`; `settings-form.tsx:274`.
4. **P1 — Any Runtime save drops preview/auto-sleep overrides for environments outside four hardcoded names.** `runtime-view.tsx:700-712,1120-1125`; `runtime-hooks.ts:1035-1096`; `projects-write.service.ts:583-590,673`.
5. **P1 — Preview safety controls (off, read-only, sign-in, approval, TTL) are enforced nowhere.** `previews/*` vs `preview-policy.ts:34-52` and `preview-run-plan.ts:55-162`. Fix: either wire the settings into the engine or remove the claims.
6. **P1 — Observability tenancy is advisory/inconsistent on the BFF live-tail leg.** `logs()`/`metrics()` swallow a `findService` refusal and return runtime data (`service-observability.service.ts:135-202,358-443`); `logsStream`/`metricsStream` never call `findService` (`:292-307,448-464`); `containers.logs.list` and `streams.logs` gate only on platform `container:read` with **no** `ContainerTenancy`, unlike `inspect`/`filesystem` (`docker.controller.ts:140-168` vs `:74-90`). The runtime's own `/logs` and `/observability/logs` routes were fixed in `c8f415ffe` (project assertion added in `observability.controller.ts`), but the dashboard tail still reaches Docker through the docker contract, so that fix does not cover it. Cross-ref: `docs/page-audit-2026-12-09/P13-data-logs-metrics.md` §0 verified the runtime-side P0; this is the remaining BFF-side half. See also the functional risk in §7.
7. **P1 — Metrics has no history and mislabels cumulative counters as rates.** `service-observability.ts:186-187`; `docker-container-metrics-stream.service.ts:298-301`; `metrics/page.tsx:212-224`.
8. **P1 — Variables bootstrap requests `environmentId: 'production'` against a `z.uuid()` route** → failed read on first paint. `variables-view.tsx:65-68,660-663`; `services.ts:154`.
9. **P1 — Schedules hides `nextRunAt`, deletes without confirmation, and runs never update.** `schedules/page.tsx:186-226,482-493`; `contracts/bff/modules/schedules.ts:139-140`; `domains/schedules/hooks.ts:27-43`.
10. **P1 — Ports is a third read-only port table with no edit/reachability path, and a failed container read is shown as "no container reports this port".** `ports-view.tsx:242-245,302-338`; `service-tabs.tsx:64-69`; `components/page.tsx:227-264`; `runtime-view.tsx:2596-2657`.

Also worth fixing in the same pass: Runtime restart has no environment target and false copy (§2.5); scale-to-zero is advertised and refused for docker-runner services; Settings/Variables have no unsaved-changes guard; none of these pages consults the existing capability hook (`useAccessCapabilities`, `domains/access/hooks.ts:221`).

---

## 5. Backend / contract gaps

**Observability**
- `GET /services/:id/metrics/history?since&until&step&containers` — per-container and aggregate points, `stepSeconds`, `source`, explicit gaps. Today `window` is a literal (`service-observability.ts:186-187`).
- Log line must carry `deploymentId`/`environment`; the runtime line has them (`packages/contracts/runtime/modules/observability/index.ts:58-70`) and the BFF projection drops them (`service-observability.service.ts:271-279`).
- `logs()`/`metrics()` must fail closed (403) instead of returning data plus `denied`, and the streams must assert `findService` (`:292-307,448-464`). The runtime's own log routes now assert project access (`c8f415ffe`); the BFF's docker-based tail and the `docker.containers.logs.list`/`streams.logs` handlers still need the same gate or a `ContainerTenancy.assertAccess` call.
- `logsHistory.retentionFrom` must be nullable or fail: today a failed read substitutes `now()` (`:282`).
- Metrics streams must fan out per node or read a time-series store; the runtime stream is local `systeminformation` only (`docker-container-metrics-stream.service.ts:139-155`).

**Runtime**
- `GET /services/:id/runtime` returns no live state (`packages/contracts/bff/modules/service-runtime.ts:454-504`). Add `runner`, `desiredReplicas`, `runningReplicas`, `healthyReplicas`, `lastDeploymentId`, `scalable`, `autoscaling.supported`.
- `POST …/runtime/restart` and `POST …/runtime/preview/sleep` need an explicit deployment/environment target and must return what was acted on (`:781-800,706-718`).
- `PATCH …/runtime` needs `expectedEtag` (Settings already has it) and writers for retention/health if those panels stay (`:571-645`).
- `POST …/runtime/scale` is fire-and-sample; return an operation id or desired/running to poll (`deployment-scale.service.ts:166-179`).
- `GET …/runtime` hardcodes `notChecked: []`, `denied: []` (`BFF:1035-1036`), so the partial-read UI is dead.

**Ports**
- `GET /services/:id/ports` must return reachability: `urls[]` (`host`, `scheme`, `tls`, `isPrimary`, `source`), `deploymentId`/`startedAt` for detected rows, `canEdit`, `conflicts[]`. `ServicePortsView` has none (`packages/contracts/bff/modules/services.ts:385-402`); the Docker inspect URL is dropped by the list normalizer (`container-dockerode-normalizer.service.ts:91-100`).

**Previews**
- `ReleasePreview` must carry `serviceId` (fleet already has it), `subdomain`, `containerName`, `containerImage`, `updatedAt`, a lifecycle `state: active|expired|destroyed`, and `canExtend/canDestroy`; the list must accept `serviceId` (`releases.ts:885-928`; `release-previews.service.ts:87-109`).
- `POST /previews/plan` (or `/services/:id/previews/simulate`) must run `buildPreviewRunPlan`; replace the client simulator.
- `GET/PUT /projects/:id/preview-policy` for `autoCleanupDays`, `maxPreviewEnvironments`, `allowForkPrPreviews` — the values the engine actually reads (`preview-policy.ts:34-52`). The project contract has `updateDeploymentConfig` but no UI uses it.
- Preview list needs `denied` and the unread project names, not just a count (`releases.ts:905-913`).

**Schedules**
- Add `lastRun` to the runtime list output (`packages/contracts/runtime/modules/schedule/index.ts:27-34`) so the BFF stops doing one `listRuns` per row (`schedules.service.ts:78-92`).
- Add a run-retention policy (keep N / 30 days); `service_schedule_runs` grows forever.
- Emit an attention/inbox event for `service_schedule_run.failed`; today it only fires an operator webhook.

**Variables**
- Add `scope` to the create/update inputs and entry schema (`shared.ts:308-320,416-429,460-471`), and thread it through.
- Add `updatedAt` to `projectVariableSchema` (`service-schemas.ts:327-374`).
- Add a reveal route `POST …/variables/:variableId/reveal` returning `{value, expiresAt}` with a write-role gate and audit — or remove the promise.
- Add a transactional bulk import returning `{added, updated, skipped, errors[]}`.

**Settings / audit**
- `settingsImpact` uses `id` while siblings use `serviceId` (`packages/contracts/bff/modules/services.ts:318`); echo the `impactHash` the writer verifies.
- `service.settings.update` audit records only a summary (`platform-audit.mapper.ts:306-316`); add `changedKeys` so "who set replicas to 0" is answerable.

---

## 6. Cross-cutting safety & state

- **No capability gate on these pages.** A capability hook exists (`useAccessCapabilities`, `apps/dashboard/src/domains/access/hooks.ts:221`) and is used on `/access/*`, but none of the eight service pages imports it. Every destructive control here is rendered for every role and relies on a 403 toast. Add `canScale`/`canRestart`/`canReveal`/`canDestroy` to the contracts and gate the buttons with `caps.can(...)`.
- **Confirmation is inconsistent.** `ConfirmDialog` appears in only two files (`variables-view.tsx`, `runtime-view.tsx`) across the eight pages. Schedule delete has none; secret delete has none; restore-overwrites-volume has no type-to-confirm; scale-to-zero has none. Use `confirmPhrase` for those.
- **No unsaved-changes guard** in the app (0 `beforeunload`/`useBlocker` hits), which is worst on Settings (59 fields) and Runtime (18 panels).
- **`denied` vs `notChecked` is flattened** on logs/metrics/ports, so "you may not" and "it timed out" look the same.
- **Route chrome is consistent**: every route has `loading.tsx` (`RouteLoading` detail/list/form) and `error.tsx` (`RouteError` with retry and diagnostics); `RouteError` handles 404 with `Missing`.
- **A11y**: logs are good (`role="log"`, `tabIndex`, follow switch); metrics charts have aria labels; gaps are stream-error paragraphs lacking `role="alert"` (logs), schedule rows without `aria-selected`/`aria-controls`, and a likely duplicate label on boolean settings rows (`settings-form.tsx:561-570` + `:112-119`).

---

## 7. Unverified

- **Whether a project member can read service logs at all today.** The BFF forwards the caller's credentials (`apps/api/tier/bff/src/clients/service-auth-context.ts:88-105`) and the runtime gate on the *docker* leg is a **platform**-scope `container:read` (`docker.resources.ts:11`), while project grants resolve in the project scope (`packages/nest/effect/src/access/scope-capability-source.ts:44-46`). `c8f415ffe` added a project assertion to the runtime's `observability` routes, but the dashboard live tail and history use `docker.containers.logs.list`/`streams.logs` (`service-observability.service.ts:174-202,292-307`), which were not touched. If project roles do not carry `container:read` at platform scope, every non-admin Logs/Metrics tab 403s — a P0 functional bug. One request as a project-member session settles it; not run here.
- Whether `OpenAPILink` resumes with `Last-Event-ID` across the hook's manual reopen (`observability-hooks.ts:433-448`); the BFF does set event ids (`service-observability.service.ts:324-329`).
- Whether the target deployment is multi-node: the metrics source is local `systeminformation` and the mesh relay merges events, not metrics; inferred, not run.
- Whether any non-dashboard writer to `previews.*` exists (grep found none; absence is not proof), and whether the preview gateway enforces `previews.protection` via Traefik middleware configured outside fleet/runtime.
- Swarm path of the schedule executor and of process-list → multiple swarm services (docker path verified; swarm skimmed).
- `DataTable`/Radix `Select` mobile and keyboard semantics; no viewport run. No Playwright coverage for these routes (0 hits in `packages/e2e-dashboard`); only pure-logic specs.
- Whether `ProjectsWriteService.updateService` enforces group-level locks on `runtime.*`; no etag was confirmed, the project-tier validator was not traced.
- DB migrations verified by directory presence, not by running them.

---

## 8. Suggested sequencing

1. **Stop the bleeding (P0/P1, small diffs):** sleep target + confirm; secret reveal honesty; settings invalidation key; variables environment bootstrap; schedule delete confirm; delete the false "Autoscaling is not served" copy.
2. **Make the contract true:** metrics history route; log line identity; fail-closed observability; preview policy route or remove the claims; variables scope/reveal.
3. **IA cut (one PR, mostly deletions):** Runtime → Operations, Settings shrink, Ports folded into Components, Previews renamed, Logs → explorer link. Net 13 → 9 tabs.
4. **Then polish:** capability gates, typed confirmations, unsaved guard, `denied` vs `notChecked`, schedule `nextRunAt` + runs polling.
