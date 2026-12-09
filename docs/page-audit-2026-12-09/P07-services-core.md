# P07 — Services core

**Baseline:** `rewrite-v3`, `HEAD = 6f3cab88b`. Every source claim below was read from
`git show HEAD:<path>`; the working tree is being changed concurrently by feature
workstreams, so the few files that only exist outside HEAD are called out separately
(§9).

**Scope:** the six dashboard routes under `apps/dashboard/src/app/(app)/services`:

- `/services`
- `/services/[serviceId]` (overview)
- `/services/[serviceId]/components`
- `/services/[serviceId]/build`
- `/services/[serviceId]/health`
- `/services/[serviceId]/history`

**Method:** page → domain hook → `packages/contracts/bff` → BFF controller/service →
project / runtime / health / fleet → schema/DB. A control that only writes
`localStorage`, is disabled forever, or reports a success the API did not confirm is a
finding.

## 0. Evidence aliases

Every `E-…` reference expands to the path in this table; `:line` is the HEAD line.

| Alias | Path |
|---|---|
| `E-IX` | `apps/dashboard/src/app/(app)/services/page.tsx` |
| `E-OV` | `apps/dashboard/src/app/(app)/services/[serviceId]/page.tsx` |
| `E-CP` | `apps/dashboard/src/app/(app)/services/[serviceId]/components/page.tsx` |
| `E-BV` | `apps/dashboard/src/app/(app)/services/[serviceId]/build/_components/build-view.tsx` |
| `E-HV` | `apps/dashboard/src/app/(app)/services/[serviceId]/health/page.tsx` |
| `E-HS` | `apps/dashboard/src/app/(app)/services/[serviceId]/history/_components/history-view.tsx` |
| `E-SI` | `apps/dashboard/src/domains/services-index` |
| `E-SC` | `apps/dashboard/src/domains/service-config` |
| `E-TOP` | `apps/dashboard/src/domains/topology` |
| `E-BFF` | `apps/api/tier/bff/src/modules` |
| `E-RT` | `apps/api/tier/runtime/src/modules` |
| `E-FL` | `apps/api/tier/fleet/src/modules` |
| `E-C` | `packages/contracts/bff/modules` |

## 1. Verdicts at a glance

| Route | Verdict | Priority | One line |
|---|---|---|---|
| `/services` | **ENHANCE** | **P0** | Real list and real bulk plumbing, but both redeploy entry points always fail (no environment chosen) and the fleet reads are a 1+N project fan-out with silent 100-item caps. |
| `/services/[serviceId]` | **REBUILD** | **P0** | The only page that claims “Right now” shows the newest deployment *attempt* as live health, and its “components” are a browser-local heuristic topology presented as fact; keep the real domains/dependencies/placement/delete flows. |
| `/services/[serviceId]/components` | **ENHANCE** | P2 | The one honest observed view (declared processes/ports + real containers), but read-only and duplicated by Health and Ports. |
| `/services/[serviceId]/build` | **ENHANCE** | P1 | Real build settings, rules and deployment runs; no way to see build logs, open a run, retry, or watch a running build, and some rule options are dead. |
| `/services/[serviceId]/health` | **ENHANCE** | P1 | Probes and history are real end-to-end, but the screen cannot refresh/run a probe, shows settings the runner ignores, and has no staleness or alert-channel truth. |
| `/services/[serviceId]/history` | **REBUILD** | P1 | It is a config-revision ledger, not deployment history; revisions cannot page, the deploy-hook URL it prints 404s, and manifest/drift are project operations living under “History”. |

## 2. Per-page findings

### 2.1 `/services` — ENHANCE (P0)

**Purpose.** A cross-group fleet list: search, group/kind/state filters, grouping,
sort, saved views, bulk pause/resume/redeploy, create/import. The page shell, URL state,
dialogs and honesty patterns are good; the data layer and the redeploy action are not.

**What works.** Create/import sheet (git, image, compose split) is real; filters/sort/
paging are URL-backed; bulk pause/resume run 4-at-a-time and report partial failure;
per-page catalog facts (owner/probe/dependencies) are batched; `NotChecked` names the
projects whose read failed; row links and destructive copy are sensible.

| Route | Verdict | P | Evidence (HEAD) | Concrete change |
|---|---|---|---|---|
| `/services` | ENHANCE | **P0** | `E-SI/hooks.ts:410-417` calls `releases.trigger({ serviceId })` with no `environmentId`; BFF forwards the omission (`E-BFF/releases/services/releases.service.ts:843-849`); runtime rejects it (`E-RT/deployment/services/deployment.service.ts:1296-1310,1350`). Contract says omitted means production (`E-C/releases.ts:610-616`), which is false. | Require an environment (picker in the confirm, or the service’s single active environment); make the contract/documentation match; add a bulk-redeploy test. Until then disable both Redeploy entry points. |
| `/services` | ENHANCE | P1 | `E-SI/hooks.ts:21-27,58-87` builds the fleet from `projects.list` (max 100) + one `projects.get` per project, then client-side filter/page (`E-IX:161,244-247`). `services.list` exists but is unused (`E-C/services.ts:72-94`). | One server-side fleet read: filter/sort/page + group path + latest release; stop fanning out project detail. |
| `/services` | ENHANCE | P1 | `services.list` hardcodes `latestRelease: null` (`E-BFF/projects/services/projects-read.service.ts:126`) though the row contract documents it (`E-C/service-schemas.ts:111-112`). Project detail infers latest from a 100-release window (`:38,167-187`; `projects.mappers.ts:148-166`), so a quiet service reads “No release yet” and escapes the Failed filter (`E-IX:322-335,527-537`; `E-SI/model.ts:151-153`). | Join a per-service latest release (lateral/one query) and mark release-window truncation; do not render “none” when the window is incomplete. |
| `/services` | ENHANCE | P1 | Per-project services are capped at 100 with no flag (`E-BFF/shared/services/screen-read.service.ts:273-285`); `notChecked` has no truncation member (`E-C/service-schemas.ts:157-162`). A project with >100 services silently loses rows from the fleet page. | Paginate the per-project read or expose a truncation flag and surface it. |
| `/services` | ENHANCE | P1 | After bulk pause/resume/redeploy, `AFTER_BULK` invalidates only `services/releases/board` (`E-SI/hooks.ts:348-352`), but the rows come from `projects.get` (`E-IX:161`); rows keep the old State/release until the 30 s stale time. Create invalidates only services/groups too (`domains/services/hooks.ts:11`). | Add `orpc.projects.key()` (and the catalog key) to both invalidations; refetch on success and partial failure. |
| `/services` | ENHANCE | P1 | `useServiceFacts` issues one `services.get` per visible row for branch/image/url (`E-SI/hooks.ts:165-196`); a failed row read renders “—” (`E-IX:488-491,543-553`), which reads as “no branch/image” rather than “not checked”. | Put branch/image/url on the catalog row or add a batched facts procedure; carry a per-row read state. |
| `/services` | ENHANCE | P2 | The “State” column/filter mixes accepting releases (`active`) with last-release outcome (`E-IX:75-80,393-403`; `E-SI/model.ts:144-155`): a failed release still reads “Active”. Pause copy says “stop taking new releases” (`E-IX:88-93`), but only the deploy hook enforces `isActive` (`E-RT/deployment/triggers/deploy-hook.service.ts:179-183`). | Split “Accepting releases” from “Last release”, or derive State from the deployment; enforce pause in the manual trigger or correct the copy. |
| `/services` | ENHANCE | P2 | Row “Redeploy service” disables only for paused/archived (`E-IX:636-642`), while `bulkTargets` also skips in-flight (`E-SI/model.ts:350-357`), so an in-flight row opens a “Redeploy 0 services?” dialog; partial failure says only “N of M did not accept” without names or reasons (`E-SI/hooks.ts:323-346,363-370`). | Disable in-flight rows; refuse a 0-target confirmation; return per-service errors. |
| `/services` | ENHANCE | P2 | Selection is a global key set that survives filters, saved views and paging (`E-IX:212-214`); in grouped mode each group table renders its own “N selected”/bulk bar (`E-IX:674-693,858-886`; `packages/ui/src/dashboard/data/data-table.tsx:206,251-276`), and hidden rows can be acted on. | Clear selection on filter/page change (or show “N selected, M hidden” once); scope select-all to the page. |
| `/services` | ENHANCE | P2 | Saved views are localStorage-only (`E-IX` → `_components/saved-views.tsx:27,47-50`); a blocked write fires a failure toast (`:78-86`) and the caller then fires success unconditionally (`:171-178`). | Move views to profile/workspace settings; only toast success when the write succeeded. |
| `/services` | ENHANCE | P2 | The `?new=1`/`?image=` effect uses `window.history.replaceState(..., pathname)` (`E-IX:202-211`), wiping every other query parameter and bypassing the URL-state cache. | `router.replace` removing only `new`/`image`. |
| `/services` | ENHANCE | P2 | Copy conflates states: “Every service of every group” (`E-IX:803`), “first 100 groups” though the cap is projects (`:825-831`), “No service in any group yet” when the workspace is access-empty (`:645-668`), “the groups” for a projects-list failure (`:849-853`). | Correct units and distinguish truncated / unread / denied / truly empty. |
| `/services` | ENHANCE | P3 | Dead surface: `groupByProject`/`serviceKey`/`parseServiceKey` unused outside specs (`E-SI/model.ts:68-79,299-318`); `description/port/providerId/updatedAt` mapped but unrendered (`E-SI/hooks.ts:117-127`); `totalProjects` unused (`:50,138`). | Trim the wire model or render the fields; delete unused exports. |

### 2.2 `/services/[serviceId]` (overview) — REBUILD (P0)

**Purpose.** The operational home for one service: identity, current state, what needs
doing, composition, placement, dependencies, domains, deployments, delete. The real
flows (domains, dependencies, placement, move, delete, deploy, restart) are good. The
status card and the “components” body are not.

**What works.** Real service/domain/release reads; attach/detach domain with confirm;
move with preview; delete with a typed phrase and impact checks; redeploy-last-build
with an honest “nothing is rebuilt” confirmation; not-found handling; stale-read alert.

| Route | Verdict | P | Evidence (HEAD) | Concrete change |
|---|---|---|---|---|
| `/services/[serviceId]` | REBUILD | **P0** | The “Right now” card is `deploymentStatus(latest.status)` where `latest = data.releases[0]` (`E-OV:478-505`), i.e. the newest deployment **attempt**, not the release in force and not probe health. A failed attempt with the previous release still serving reads “Failed”; a successful attempt with failing probes reads “Live”. The comment “checks themselves are sample data” (`:478`) is stale—the index and Health tab use real probes (`E-IX:427-462`; `E-HV:332-356`). | Split the card into three facts: **running release** (from a server `redeployStatus`/current-deployment read), **last attempt** (failed/awaiting approval), **probe health** (catalog/health view, with last-probe time). Delete the stale comment. |
| `/services/[serviceId]` | REBUILD | P1 | `ServiceComponentsPanel` (`E-OV:839-844`) reads the browser topology store (`E-TOP/components/service-components-panel.tsx:35`), which is localStorage (`E-TOP/store.ts:20,63-95`) seeded with a “believable topology” from heuristics (`E-TOP/seed.ts:28-33`). It passes `active: true` for every real service and omits `image` (`E-TOP/store.ts:236-242`), then guesses replicas/health from that (`E-TOP/seed.ts:183`). | Remove the topology panel from the overview (or label it “preview model, not runtime”). Use `useServiceComponents` (declared processes/ports + observed containers) for the real composition; keep the topology only in graph/preview surfaces. |
| `/services/[serviceId]` | REBUILD | P1 | Pause writes only `isActive` (`E-BFF/projects/services/projects-write.service.ts:824-826`); the only consumer is the deploy hook (`E-RT/deployment/services/service-config-parity.ts:134`; `deploy-hook.service.ts:179`). The header Deploy/Redeploy are not disabled when paused (`E-OV:687,699-706`), while the list’s bulk redeploy skips paused rows (`E-SI/model.ts:350-357`). The need copy says “serves nothing” (`E-OV:523`), which is false—running containers are not removed. | Either make pause stop the workload (scale 0 + teardown) or gate Deploy/Redeploy and say “Deployments paused; running containers keep serving.” Enforce the same rule in the manual trigger/restart paths. |
| `/services/[serviceId]` | REBUILD | P1 | Deploy is disabled by `composeBlocked` from the browser topology (`E-OV:513,687`; `E-TOP/compose-source.ts:315`), and the compose review panel writes only the topology store (`E-TOP/components/compose-review.tsx:84-86,225-226`). At HEAD the BFF defines compose-review contracts but does not mount them (`E-C/services.ts:894-934` vs `:1071-1118`), and no server path enforces the browser gate. | Wire the panel to the server compose-review procedures (mount them in the service router and add a BFF controller), or remove the gate and stop disabling Deploy from browser state. See §9 for the uncommitted server gate observed in the tree. |
| `/services/[serviceId]` | REBUILD | P1 | Instance scope filters a **global, newest-10** release window (`E-OV:479-482`; `E-BFF/projects/services/projects-read.service.ts:318`) on the client. If an environment’s last deploy is older than the ten newest across all environments, the page says “No deployment in <env> yet”; the “earlier deployments” count uses all-environment `releasesTotal` (`E-OV:1018`). | Read the latest deployment per environment (the runtime’s `redeployStatus` already answers this) and return a per-environment total; do not filter a bounded global window. |
| `/services/[serviceId]` | REBUILD | P1 | “All deployments” links to `/releases` with no service filter (`E-OV:1021`), although the releases page supports `service` (`app/(app)/releases/page.tsx:58`; `domains/releases/models.ts:68`). | Link `/releases?service=<id>` and label it “Deployments of this service”. |
| `/services/[serviceId]` | REBUILD | P1 | The “groups above declare environments, but this service runs in none” need fires when `visibleEnvironments > 0 && shared` (`E-OV:586-598`), but `shared` means “no placement” and the BFF defines no placement as running in **every** environment (`E-BFF/projects/services/projects-read.service.ts:467-502`; `domains/tree/environments.ts:95-124`). | Invert the condition/copy: “runs in every environment until you narrow it”; only warn when the service has placement but no selected environment. |
| `/services/[serviceId]` | REBUILD | P2 | The latest-deployment panel shows name/env/branch/commit only (`E-OV:865-890`); `projectServiceReleaseSchema` has no image/digest/duration/finishedAt (`E-C/service-schemas.ts:204-213`). | Add image + digest + deployed-at + duration, so “deployed” means a concrete artifact. |
| `/services/[serviceId]` | REBUILD | P2 | Attach-domain drops the server’s `warning` (`E-OV:221-231`); the BFF computes it (`E-C/service-schemas.ts:876`; `E-BFF/projects/services/projects-write.service.ts:986`). | Show `data.warning` as an `InlineAlert` after attach (“another service already answers here”). |
| `/services/[serviceId]` | REBUILD | P2 | The delete dialog omits the impact sentence when `impact` is unread and lists only `required` dependents (`E-OV:1101-1117`; `E-BFF/projects/services/projects-read.service.ts:301-337`). | Disable Delete while `unread('impact')` or say “Impact not checked”; name optional dependents too. |
| `/services/[serviceId]` | REBUILD | P2 | No polling/stream while the latest release is in flight (`domains/services/hooks.ts:17-26`); contrast releases (10 s while in flight, `domains/releases/hooks.ts:43-47`). A queued deploy can sit on “Queued” indefinitely. | Poll while `latest.status` is in flight, or subscribe to the release stream. |
| `/services/[serviceId]` | REBUILD | P2 | The components tab badge is `topology.state.services[…].components.length` (`_components/service-tabs.tsx:55-69`), which is seeded (always 1 for a real service); the “Shared” instance label means “no placement” (`_components/instance-scope.tsx:20-33`), and the scope chips only affect the release list while the copy reads page-wide (`E-OV:470-477`). | Feed the badge from observed components or drop it; label the no-placement case “All environments (no narrowing)”; scope the copy to deployments. |
| `/services/[serviceId]` | REBUILD | P2 | Destructive/edit controls have no capability gate; the page never calls `useCan`/`useCapabilities` (`E-OV:680-740,1015-1140`; `E-IX` likewise). A read-only member sees buttons the BFF will reject. | Gate with contract access metadata/`useCan`; hide or disable with a reason. |
| `/services/[serviceId]` | REBUILD | P3 | Six header buttons plus the dependency action crowd the header (`E-OV:683-746`); `SectionTabs` documents sideways scrolling but wraps (`packages/ui/src/dashboard/layout/section-tabs.tsx:19,44-49`), so 13 tabs become 3–4 rows on a phone. | Overflow menu for Edit/Move/Pause/Graph; fix the doc; reduce tabs per §4. |

### 2.3 `/services/[serviceId]/components` — ENHANCE (P2)

**Purpose.** The service as a composition: declared processes, declared port mappings,
and the containers the runtime reports. This is the only page whose “components” are
observed/declared facts rather than a heuristic.

**What works.** Real `serviceHealth.components` read; denied/notChecked are named;
Docker health, restarts and start times are real; no fake actions.

| Route | Verdict | P | Evidence (HEAD) | Concrete change |
|---|---|---|---|---|
| `/components` | ENHANCE | P2 | The page is read-only (`E-CP:308-314`), but the overview links to it with “Manage components” (`E-TOP/components/service-components-panel.tsx:111-117`). | Rename the link to “View components” or add real actions (edit source, replicas, restart container). |
| `/components` | ENHANCE | P2 | No aggregate: desired vs running vs unhealthy is left to the reader (`E-CP:266-284`); no polling while a roll-out runs (`:290-304`). | Add “3 of 4 running · 1 unhealthy” and poll/stream during a rollout. |
| `/components` | ENHANCE | P2 | Duplicates Health’s container table (`E-HV:525-542`) and the Ports tab’s declared ports (`domains/topology/components/ports-view.tsx:163`); the word “Components” also means the guessed topology on the overview. | Give one surface ownership: containers here (or Runtime), ports here, probes in Health; delete the health container table; rename the overview panel. |
| `/components` | ENHANCE | P3 | No link from a container to its logs/metrics; the page has zero `href`s. | Link each container to Logs/Metrics filtered by container/service. |

### 2.4 `/services/[serviceId]/build` — ENHANCE (P1)

**Purpose.** Build settings, project deployment rules, and the service’s build/release
runs. Reads/writes are real; observability and rule semantics are incomplete.

**What works.** Real `serviceBuild.overview/runs/save`; JSON config merged and validated
by the project owner; triggers CRUD; runs are real deployment rows (build phase
timestamps) with an honest “not reported” cache panel; dirty bar; notChecked/denied for
rules.

| Route | Verdict | P | Evidence (HEAD) | Concrete change |
|---|---|---|---|---|
| `/build` | ENHANCE | P1 | The Runs table has no row link, no logs, no retry, and no polling (`E-BV:440-478`); a running build never updates and a failed one cannot be opened. Release retry/rollback already exist (`E-C/releases.ts:692,705`). | Link each run to `/releases/{id}` (logs/retry live there), embed the build log stream, and refetch while a run is in flight. |
| `/build` | ENHANCE | P2 | `nextCursor` is ignored; the footer only says “Showing the newest N” (`E-BV:469-477`), although the contract supports `cursor` (`E-C/service-build.ts:209-217`) and the BFF returns it (`E-BFF/service-build/services/service-build.service.ts:284`). | Add “Load older runs” and pass the cursor. |
| `/build` | ENHANCE | P2 | `awaiting_approval` is mapped to `queued` (`E-BFF/service-build/service-build.mappers.ts:158-176`), and `startedAt` falls back to `createdAt` (`:219`), so a parked or never-started run reads “Queued/Started”. | Reuse `DEPLOYMENT_STATUS` semantics; show “Needs approval” and “Not started”. |
| `/build` | ENHANCE | P2 | The rule sheet offers `tag`, `release`, `schedule`, `manual` (`build/_components/deployment-rule-sheet.tsx:21-52`), but only GitHub `push` and `pull_request` call the evaluator (`E-FL/providers/code/github/controllers/github.webhooks.controller.ts:106`; `github-webhook-dispatch.service.ts:648`). | Remove dead event options or wire the missing event sources/scheduler. |
| `/build` | ENHANCE | P2 | “Every watch path must match” is implemented as *matching file count == pattern count* (`E-FL/providers/code/github/services/github-deployment-rule.service.ts:173`): two patterns and three matching files never fire. | Compare each pattern to the changed-file set. |
| `/build` | ENHANCE | P2 | `customCondition` is typed/stored but never read by the evaluator (`deployment-rule-sheet.tsx:303-317`; `github-deployment-rule.service.ts:119`). | Remove the field or implement it. |
| `/build` | ENHANCE | P2 | All project rules are listed with no “matches this service” signal, and evaluation order (`priority`) is editable but not shown (`build/_components/deployment-rules-panel.tsx:77-96,129-214`). | Mark rules that can match this service; show priority and order. |
| `/build` | ENHANCE | P2 | The contract says a build arg “secret value is write-only and never read back” (`E-C/service-build.ts:70-72`), but build args are a plain read/write map rendered in plain text (`E-BV:322-370`) and there is no secret flag. | Correct the contract comment, or add a real secret path with masking. |
| `/build` | ENHANCE | P3 | Save invalidates only `serviceBuild` (`E-SC/build-hooks.ts:94-105`), so `services.get`/revision history can stay stale; `UnsavedBar` has no inline error slot (`E-SC/fields.tsx:210-225`). | Invalidate services + revisions; add an error line. |
| `/build` | ENHANCE | P3 | Dead/clutter: permanently disabled cache panel (`E-BV:426-438`), guessed “Dashboard maps it to” (`:175-178`; `E-SC/model.ts:454-462`), hardcoded draft defaults (`E-SC/build-hooks.ts:54-58`), unused `saved` ack (`E-C/service-build.ts:236-240`). | Remove or explain each; do not show a guess as a fact. |

### 2.5 `/services/[serviceId]/health` — ENHANCE (P1)

**Purpose.** What the fleet probe runner stored for this service (uptime, latest probe,
latency, recent probes), the declared check, alert configuration, current containers and
recent deployment outcomes. The probe/history read is genuinely real; the screen is
stale, partly config-blind, and duplicated.

**What works.** Real 60 s fleet sweep → `health_checks` → BFF repository → page; no
sample fallback; `historyStored:false` vs “store answered, zero rows” is handled
honestly; minimum-sample uptime rule; alert targets are never echoed; containers and
deployments are named `notChecked`/`denied`.

| Route | Verdict | P | Evidence (HEAD) | Concrete change |
|---|---|---|---|---|
| `/health` | ENHANCE | P1 | No freshness field or stale badge: `lastProbe` is explicitly “at any age” (`E-C/service-health.ts:187`), and the view has no `lastSweepAt` (`:233-263`). A dead runner still presents the last green as current. | Add `lastSweepAt` + `stale`, and render “last probe N ago — may be stale”; reuse the status-check staleness rule (`E-FL/status-checks/status-checks.model.ts:36-42`). |
| `/health` | ENHANCE | P1 | The page prints interval/retries/start-period as the effective check (`E-HV:445-505`), but the sweep probes every active service each tick and `probeOne` uses only timeout/method (`E-FL/service-health/services/service-health.service.ts:110-128,300-380`); `config.interval/retries/startPeriod` are never applied. | Either honor the stored cadence/retries, or show the runner’s effective defaults and mark the row’s values “stored, not applied”. |
| `/health` | ENHANCE | P1 | Alerts read “On” from `alertOnFailure` alone (`E-HV:363-418`; `E-SC/service-health.model.ts:113-118`), while rows are created with null webhook/email (`E-FL/service-health/repositories/service-health.repository.ts:414-436`) and nothing in the product writes them. “On” with no channel delivers nothing. | Say “On — no channel configured, nothing delivered”; add the write path or drop the panel. Expose `enabled` too. |
| `/health` | ENHANCE | P1 | The chart is titled “last 24 hours” (`E-HV:258-292`) but carries the newest 200 samples (`E-BFF/service-health/service-health-history.model.ts:12-21`) — about 3.3 h at a 60 s cadence. `truncated` is ignored (`E-C/service-health.ts:162`), and the x-axis is an index axis with the last point labelled “now” (`apps/dashboard/src/components/charts/metric-chart.tsx:110-151`). | Title by the actual window, show “newest 200 of N”, and plot a real time axis. |
| `/health` | ENHANCE | P1 | A denied or failed containers/deployments read becomes `[]` (`E-BFF/service-health/services/service-health.service.ts:205-206`), and the panels then assert “The service has no running container right now” / “Nothing has been deployed from this service yet” (`E-HV:535-560`). | Pass the read state into each panel and name the refused source. |
| `/health` | ENHANCE | P1 | No links: the deployments table has ids but no release link (`E-HV:94-129`), and the page has no `AppLink`/`href` at all. A failed deployment cannot be opened, and nothing links to Logs/Metrics/Settings. | Link rows to `/releases?run=<id>`; add Logs/Metrics/“Edit check” actions. |
| `/health` | ENHANCE | P1 | No refresh/run-now and no polling (`E-HV:567-581`); `keepPreviousData` without a `key` (`E-SC/service-health-hooks.ts:23`; `E-HV:586`) can render the previous service’s health under the new header during a switch. | Add refresh + “Run now”, key the view by `serviceId`, and refetch on an interval. |
| `/health` | ENHANCE | P1 | Contract is read-only (`E-C/service-health.ts:364-367`): no probe-now, no enable/disable. The fleet has no service-health RPC; only the separate status-page store has “Run now” (`E-C/status-page.ts:174-182`). | Add `runCheck`/`setEnabled` or link to the status-page refresh; do not imply the page can act. |
| `/health` | ENHANCE | P2 | Uptime counts only healthy+unhealthy (`E-BFF/service-health/service-health-history.model.ts:119-131`), so all-`unknown` probes render “Unknown · no probes yet” while Recent probes lists them; probes older than 24 h render “No probe recorded yet” (`E-HV:314` vs `:192-241`). | Pass the true stored count and distinguish never-probed / none-in-window / all-unknown. |
| `/health` | ENHANCE | P2 | Per-environment history is computed then dropped (`E-C/service-health.ts:255`; `E-HV` never reads `environments`), so a multi-environment service gets one blended uptime. | Render it or remove the field and its queries. |
| `/health` | ENHANCE | P2 | Duplicates: container table vs Components (`E-HV:525-542`; `E-CP:267`), recent deployments vs Overview, read-only check config vs Runtime (`runtime-view.tsx:1626`). One sources/two schedulers also exist: `health_checks` (60 s) and `status_check_samples` (5 min) (`E-FL/app.module.ts:177-178`; `status-checks.model.ts:36-42`). | Delete the duplicate tables; keep one probe store (the status-check shape already has staleness) and make Health the single per-service observation surface. |
| `/health` | ENHANCE | P3 | One history failure produces five separate “unavailable” messages (`E-HV:199-206,251-258,299-306,369-373`); a 403/404 is a generic `ReadError` (`:571-578`). | One page-level state with per-block annotations; distinguish missing/denied/retryable. |

### 2.6 `/services/[serviceId]/history` — REBUILD (P1)

**Purpose.** Today: config revisions of the service row, a manifest preview/apply, a
drift comparison, and the deploy hook. It is **not** deployment history. The data layer
is real; the screen’s identity and completeness are wrong.

**What works.** Real config-revision ledger with field-level diff; restore with confirm
and a new revision; manifest plan/preview with a plan-hash guard; drift separates
repository/runtime and names `notChecked`; deploy hook create/rotate/revoke returns the
token once.

| Route | Verdict | P | Evidence (HEAD) | Concrete change |
|---|---|---|---|---|
| `/history` | REBUILD | P1 | “Revisions” are config snapshots of the service row (`history/_components/history-view.tsx:39-43,78-84,105-148`; `apps/api/tier/project/src/modules/config-history/domain/config-snapshots.ts:34-52`), not deployments. A user looking for deployment history finds none here; the real ledger is `/releases`. | Rename to “Config history” and fold under Build; add a service-scoped **Deployments** tab (reuse `/releases?service=<id>`, with rows linked to release detail). |
| `/history` | REBUILD | P1 | Revisions are capped at 50 (`E-SC/hooks.ts:56-62`; contract max 200, `E-C/services.ts:695`) with no cursor/offset; the footer admits older revisions are not loaded (`E-HS:208`). Restore/diff validate ids against a 200-row window (`E-BFF/services/services/service-history.service.ts:141-153,179-193`). | Add cursor/offset to the contract and a “Load older” control; resolve ids directly. |
| `/history` | REBUILD | P1 | The deploy-hook panel prints `…/api/deployments/hooks/{id}` (`history/_components/deploy-hook-panel.tsx:49,87`); Next rewrites `/api/*` to the BFF (`apps/dashboard/next.config.ts:118-124`), but the BFF proxies only `/webhooks` (`apps/api/tier/bff/src/clients/webhook-proxy.edge.ts:18`). The runtime endpoint exists (`E-RT/deployment/controllers/deployment.controller.ts:457-520`), so the advertised curl 404s (also `docs/dashboard-backend-gaps.md:379`). | Proxy `/deployments/hooks/*` to runtime in the BFF, or print a URL that resolves; add a last-used/delivery log. |
| `/history` | REBUILD | P2 | “Apply manifest” is a single click with no `ConfirmDialog` (`history/_components/manifest-tab.tsx:382-424`), while restore and drift apply both confirm (`E-HS:282-294`; `drift-tab.tsx:315-328`). | Confirm with the plan summary and affected resources. |
| `/history` | REBUILD | P2 | “Declared manifest” is generated from live state with `envValues: 'placeholder'` (`E-BFF/services/services/service-history.service.ts:415-418`; `manifest-tab.tsx:166,183`; contract: “generated from live state”, `E-C/services.ts:622`). | Rename “Current config as YAML”; generate from the config repo if “declared” is intended. |
| `/history` | REBUILD | P2 | Apply invalidates only `orpc.services` (`history/_components/use-manifest-preview.ts:44-53`), so Build/Runtime forms can stay stale; `skipped` secrets are returned (`E-BFF/services/services/service-history.service.ts:516`) but never reported. | Invalidate `serviceBuild`/`serviceRuntime`; report skipped secrets. |
| `/history` | REBUILD | P2 | Drift “Detected” is `new Date()` at read time (`E-BFF/services/services/service-history.service.ts:225,249,344,359,370`), not when drift appeared (`drift-tab.tsx:70,73`). Config/image drift has no action and no link to redeploy (`:205-216`). | Store/read a real detection time; add “redeploy to apply”/link. |
| `/history` | REBUILD | P2 | Restore is shown to every viewer but requires project admin; non-admins get an error toast (`E-HS:227,282-294`; `apps/api/tier/project/src/modules/config-repo/controllers/config-repo.controller.ts:47-60`). | Hide/disable on `denied` from contract metadata. |
| `/history` | REBUILD | P2 | The deploy-hook panel renders under **every** History view (`E-HS:98`), including Manifest and Drift; a deployment trigger does not belong to config history. | Move it to Build/Runtime/Settings. |
| `/history` | REBUILD | P3 | No cross-links from a revision to the Build/Runtime screen, the release it produced, or the affected resource; zero `href`s on the page. | Link revision → affected settings/release. |

## 3. What is actually live

| Capability | Live at HEAD? | Where it ends |
|---|---|---|
| Fleet list rows, filters, sort, paging | **Yes, client-derived** | `projects.list` max 100 + `projects.get` per project (`E-SI/hooks.ts:58-87`); client filter/page (`E-IX:244-247`). Truncation is silent beyond those caps. |
| Per-page owner/probe/dependency facts | **Yes** | `services.catalog` batched for the page (`E-SI/hooks.ts:215-249`); real `health_checks` join (`E-BFF/services/services/service-catalog.service.ts:39-53`). |
| Branch/image/address per row | **Yes, 1 request/row** | `services.get` per visible row (`E-SI/hooks.ts:165-196`); failures render as “—”. |
| Create / import service | **Yes** | `services.create` + `groups.moveService`; compose split imports sequential service creation (`domains/topology/components/create-service/create-service-sheet.tsx:523-575`). Create + move is not transactional (`E-BFF/services/services.controller.ts:90-98`). |
| Bulk pause / resume | **Yes** | `services.update` 4-at-a-time, partial failure reported (`E-SI/hooks.ts:318-370`). |
| Bulk / row redeploy | **No** | No `environmentId` is sent (`E-SI/hooks.ts:410-417`); runtime rejects every call (`E-RT/deployment/services/deployment.service.ts:1296-1310`). |
| Service overview reads | **Yes** | Service, domains, impact, placement, dependencies, 10 newest releases (`E-BFF/projects/services/projects-read.service.ts:278-438`). |
| Current status / health | **No (misleading)** | Release attempt status (`E-OV:478-505`), not the running release and not probe health; index and Health use probes. |
| Overview components | **Browser-only** | Seeded heuristic topology in localStorage (`E-TOP/seed.ts:28-33`; `store.ts:63-95`); not runtime data. |
| Domains attach/detach, move, delete, restart | **Yes** | Real procedures with confirms; delete has a typed phrase and dependent gates (`E-BFF/projects/services/projects-write.service.ts:898-906`; project `service.service.ts:1492-1573`). |
| Components (processes/ports/containers) | **Yes, read-only** | `serviceHealth.components` → runtime containers + declared rows (`E-BFF/service-health/services/service-health.service.ts:223-289`). |
| Build settings save | **Yes** | `serviceBuild.save` → project `crud.update` → config revision (`E-BFF/service-build/services/service-build.service.ts:289-327`). |
| Deployment rules CRUD | **Yes** | Project-owned rules via service-scoped procedures (`E-BFF/service-build/services/service-build.service.ts:127-170`). |
| Rule evaluation | **Partial** | Only GitHub `push`/`pull_request`; tag/release/schedule/manual never evaluated; `requireAll` bug; `customCondition` dead. |
| Build/release runs list | **Yes, newest 20** | `serviceBuild.runs` uses the deployment ledger; cursor returned but ignored (`E-BFF/service-build/services/service-build.service.ts:284`). |
| Build logs / retry / row detail | **No on this page** | Logs/retry exist on release detail (`apps/dashboard/src/app/(app)/releases/[releaseId]/page.tsx`), but no link from a run. |
| Probe history / uptime / latest probe | **Yes** | Fleet 60 s sweep → `health_checks` → BFF repository (`E-FL/service-health/services/service-health.service.ts:169-305`). |
| Probe cadence/retries/start period shown on Health | **No (ignored)** | `probeOne` uses timeout/method only; every active service is probed each sweep (`E-FL/service-health/services/service-health.service.ts:300-380`). |
| Alert configuration | **Read-only, effectively off** | `alertOnFailure` true but webhook/email null; no insert/update path outside creation (`E-FL/service-health/repositories/service-health.repository.ts:414-436`). |
| Run-now / enable-disable probe | **No** | Health contract is read-only (`E-C/service-health.ts:364-367`). |
| Config revisions / diff / restore | **Yes, newest 50** | Project config repo; restore appends a revision, admin-gated (`E-BFF/services/services/service-history.service.ts:111-204`). |
| Manifest preview/apply | **Yes, project-wide** | Plan + hash guard; apply is one click after preview; generated from live state with placeholder env (`E-BFF/services/services/service-history.service.ts:415-418,445-487`). |
| Drift | **Yes, read-only** | Repository vs runtime; `detectedAt` is read time (`E-BFF/services/services/service-history.service.ts:225,249`). |
| Deploy hook create/rotate/revoke | **Yes** | Project hash stored; token returned once (`E-BFF/services/services/service-history.service.ts:535-548`). The printed use URL 404s at HEAD. |
| Compose review | **Browser-only at HEAD** | Local topology store (`E-TOP/components/compose-review.tsx:84-86`); BFF contracts defined but not mounted (`E-C/services.ts:894-934` vs `:1071-1118`). |

## 4. Remove / merge

- **Remove the overview’s topology “Components” panel.** It is guessed, browser-local
  and always says `active: true`; it duplicates the real Components tab and can disable
  Deploy from stale browser state. Keep topology in the graph/preview surfaces, clearly
  labelled. Replace the overview block with a summary + link to Components.
- **Merge Build + History into one “Build & config” workspace.** They already share a
  subject (the service’s configuration and what ran): Settings (build), Rules, Runs,
  Revisions, Manifest, Drift, Hook as sub-tabs. This removes the “Build vs History vs
  Runtime” three-way guess and gives the run list a home next to the config that
  produced it.
- **Rename History to “Config history” if it stays.** It is not deployment history.
  Add a service-scoped **Deployments** tab (or at minimum link
  `/releases?service=<id>`) so the real ledger is discoverable; the overview’s “All
  deployments” link should carry the service id today.
- **Move the deploy hook** out of History (it renders under every view) to Build/Runtime/
  Settings. It is a deployment trigger, not history.
- **Delete the Health duplicates**: Containers (same as Components), Recent deployments
  (same as Overview/Releases), and the read-only Health check panel (same as Runtime).
  Keep Health for probes/uptime/alerts; add links to the owning screens.
- **Merge Ports into Components/Runtime.** `/ports` and `/components` both render the
  declared port mappings; `/components` also has detected container bindings. One
  surface, not three.
- **Keep Health separate from Runtime.** Runtime is a 2.8k-line settings editor;
  observation belongs on Health. Remove Runtime’s duplicate read-only check panel and
  link to Health instead.
- **Reduce the 13-tab strip.** Primary: Overview · Deployments · Build · Runtime ·
  Logs · Health · Settings, with Variables/Previews/Schedules/Components/Ports under a
  “More” group (or sub-tabs). The current strip wraps to 3–4 rows on a phone
  (`section-tabs.tsx:44-49`).
- **Keep Variables separate** (secrets/rotation are dangerous to bury) and **keep
  Previews/Schedules** as specialised tabs.

## 5. Top 10 issues

1. **P0 — Redeploy from the services list always fails.** Both the bulk bar and the row
   action call `releases.trigger({ serviceId })` with no environment
   (`E-SI/hooks.ts:410-417`). The BFF forwards the omission
   (`E-BFF/releases/services/releases.service.ts:843-849`); the runtime rejects it with
   “Choose an environment” (`E-RT/deployment/services/deployment.service.ts:1296-1310`).
   The contract says the opposite (“omitted means production”, `E-C/releases.ts:610-616`).
   This is the list’s most prominent action; it cannot succeed today.

2. **P0 — The overview’s “Right now” is not the current state.** It is the newest
   deployment attempt (`E-OV:478-505`), so it can say “Failed” while the previous release
   still serves, or “Live” while probes are failing. The index (`E-IX:427-462`) and
   Health (`E-HV:332-356`) already use real probes, so one service can show different
   truths on different screens.

3. **P1 — The overview’s components are invented.** A localStorage “believable
   topology” seeded from names/types/ports, with `active: true` for every service and no
   image, is rendered as “What a service is made of” (`E-TOP/seed.ts:28-33,183`;
   `store.ts:236-242`; `E-OV:839-844`). The real observed composition is on
   `/components`.

4. **P1 — Compose review is browser-local at HEAD.** Reviewing the compose source only
   writes the topology store (`E-TOP/components/compose-review.tsx:84-86,225-226`) and
   the Deploy button is disabled from that local state (`E-OV:513,687`). The BFF defines
   compose-review procedures but never mounts them (`E-C/services.ts:894-934` vs
   `:1071-1118`). Either the gate is cosmetic (API/CLI/webhook deploy bypasses it) or
   users are blocked by state another browser cannot see. See §9 for uncommitted server
   work on this exact gap.

5. **P1 — “Pause” does not mean what the page says.** It writes only `isActive`
   (`E-BFF/projects/services/projects-write.service.ts:824-826`); only the deploy hook
   refuses (`E-RT/deployment/triggers/deploy-hook.service.ts:179`), while the overview’s
   Deploy/Redeploy stay enabled and the copy says “serves nothing”
   (`E-OV:523,687,699-706`). Running containers are not removed, and the manual trigger/
   restart paths do not check the flag.

6. **P1 — Environment scope is computed from a 10-row global window.** The overview
   filters the newest 10 deployments across all environments on the client
   (`E-OV:479-482`; `E-BFF/projects/services/projects-read.service.ts:318`), so a quiet
   environment reads “not deployed yet” and the “N of M” count is wrong (`E-OV:1018`).
   “All deployments” also drops the service id (`:1021`).

7. **P1 — History is config history, not deployment history, and its deploy-hook URL
   is dead.** Revisions are service-config snapshots capped at 50 with no pagination
   (`E-SC/hooks.ts:56-62`; `E-C/services.ts:695`). The printed curl targets the BFF,
   which proxies only `/webhooks` (`history/_components/deploy-hook-panel.tsx:49,87`;
   `webhook-proxy.edge.ts:18`), so it 404s. Restore/manifest/drift are project
   config operations living under a service “History” tab.

8. **P1 — Build runs are a dead end.** No logs, no row link, no retry, no polling
   (`E-BV:440-478`); a running build stays “Running” until a manual refetch, and a
   failed one cannot be opened. The cursor exists but is ignored
   (`E-C/service-build.ts:209-217`; `E-BV:469-477`).

9. **P1 — Health shows settings the runner ignores and hides staleness.** The page
   prints interval/retries/start period (`E-HV:445-505`), but the sweep probes every
   service each 60 s and uses only timeout/method
   (`E-FL/service-health/services/service-health.service.ts:110-128,300-380`). Alerts
   read “On” with no channel, there is no `stale`/`lastSweepAt`, and no refresh/run-now
   (`E-C/service-health.ts:187,364-367`).

10. **P1 — `/services` is a 1+N fan-out with silent caps.** One projects list (max 100)
    + one project detail per project (max 100 services each), then client-side
    filter/page (`E-SI/hooks.ts:58-87`; `screen-read.service.ts:273-285`;
    `E-IX:161,244-247`). `services.list` exists but is unused and hardcodes
    `latestRelease: null` (`E-C/services.ts:72-94`;
    `E-BFF/projects/services/projects-read.service.ts:126`). Bulk mutations do not
    invalidate the project reads the list uses (`E-SI/hooks.ts:348-352`).

## 6. Backend / contract gaps

- **The release-trigger contract lies about the default environment.**
  `releaseTriggerInputSchema` says omitted means production
  (`E-C/releases.ts:610-626`); the runtime explicitly refuses a missing reference
  (`E-RT/deployment/services/deployment.service.ts:1296-1310`). Either require
  `environmentId` in the contract or restore a server-side default—but make the BFF and
  the list caller agree.
- **No fleet read.** `services.list` exists (`E-C/services.ts:72-94`) but the dashboard
  does not use it; its `latestRelease` is hardcoded null
  (`E-BFF/projects/services/projects-read.service.ts:126`). It needs a release join,
  group path, and server-side filter/sort/page before it can replace the fan-out.
- **Silent 100 caps.** `projects.list` caps at 100; per-project services cap at 100 with
  no flag (`E-BFF/shared/services/screen-read.service.ts:273-285`); the latest-release
  window caps at 100 (`projects-read.service.ts:38,167-187`). No `notChecked` member
  represents truncation.
- **No current-deployment field on the service view.** `projectServiceViewSchema` has
  releases (10), domains, impact and notChecked, but no running release, image/digest,
  replica or health counts (`E-C/service-schemas.ts:245-323`). The runtime’s
  `redeployStatus` already answers “which successful deployment is in force per
  environment” (`packages/contracts/runtime/modules/deployment/redeploy.ts:24-59`) but
  is exposed only inside the BFF, not to the dashboard.
- **Release rows lack artifact facts.** `projectServiceReleaseSchema` has name/env/
  status/branch/commit/url/createdAt but no image, digest, duration or finishedAt
  (`E-C/service-schemas.ts:204-213`).
- **Config revisions cannot page.** `serviceHistoryRevisionsContract` accepts only
  `limit` (`E-C/services.ts:684-705`); the BFF caps 200 and validates ids against a
  200-row window (`E-BFF/services/services/service-history.service.ts:141-153,179-193`).
- **Health is read-only.** No `runCheck`, no `setEnabled`, no `lastSweepAt`/`stale`
  (`E-C/service-health.ts:187,233-263,364-367`); `service_health_configs.enabled` is
  never exposed (`E-BFF/service-health/repositories/service-health-history.repository.ts:189-198`).
- **Health check config is partly inert.** The probe runner copies interval/retries/
  start period into the config row but never applies them; every sweep probes every
  active service with timeout/method only
  (`E-FL/service-health/services/service-health.service.ts:110-128,300-380`).
- **Two probe stores and two schedulers.** `health_checks` (60 s service sweep) and
  `status_check_samples` (5 min status page) compute separate uptimes for the same
  service (`E-FL/app.module.ts:177-178`; `E-FL/status-checks/status-checks.model.ts:36-42`).
  One store with one staleness rule.
- **Compose review contracts are unmounted.** The BFF defines get/plan/apply
  (`E-C/services.ts:894-934`) but the `servicesContract` router does not include them
  (`:1071-1118`), and the dashboard calls none of them; the UI writes localStorage
  instead. A server compose row cannot be created from the console at HEAD.
- **Pause is not enforced on manual triggers/restart.** Only the deploy hook checks
  `service.isActive` (`E-RT/deployment/services/service-config-parity.ts:134`;
  `deploy-hook.service.ts:179`); `serviceRuntime.restart` selects the latest success and
  rolls it back with no active check (`E-BFF/service-runtime/services/service-runtime.service.ts:1366-1418`).
  `serviceActivationChanged` is emitted but has no runtime consumer
  (`apps/api/tier/project/src/modules/service/services/service.service.ts:1604`).
- **Dependency gating is unproven.** The runtime writes `dependencyGraph` /
  `requiredServiceIds` into the job payload (`E-RT/deployment/services/deployment.service.ts:3164-3177`)
  but no runtime consumer reads it in this repository; the panel copy says releases are
  gated (`domains/services-index/dependencies-panel.tsx:105,189-196`).
- **Deploy-hook entry URL has no route.** The BFF proxies only `/webhooks`
  (`apps/api/tier/bff/src/clients/webhook-proxy.edge.ts:18`), not
  `/deployments/hooks/*`; the printed URL 404s (also `docs/dashboard-backend-gaps.md:379`).
- **Build-run mapping is lossy.** `awaiting_approval` becomes `queued`, `startedAt`
  falls back to `createdAt` (`E-BFF/service-build/service-build.mappers.ts:158-176,219`);
  `saved` is always true (`projects-write.service.ts:37,894`); the build-arg “secret
  write-only” comment is false (`E-C/service-build.ts:70-72`).
- **Deployment-rule write schema cannot express what the evaluator needs.** No
  `releasePattern`/`schedule` in the BFF write schema (`E-C/service-build.ts:117-138`),
  while the evaluator has them; `requireAll` compares files to patterns
  (`github-deployment-rule.service.ts:173`); `customCondition` is stored and ignored.
- **Attach-domain warning is dropped by the screen.** The contract carries `warning`
  (`E-C/service-schemas.ts:876`) and the BFF fills it
  (`E-BFF/projects/services/projects-write.service.ts:986`), but the overview’s
  `onSuccess` ignores the response (`E-OV:221-231`).

## 7. What should work differently (target IA)

```
/services                          Fleet list: server-side filter/sort/page, latest release, probe health
/services/[id]                     Overview: running release + last attempt + probe health + needs + domains + deps
/services/[id]/deployments        Deployments: the release ledger for this service (also build runs)
/services/[id]/build               Build & config: Settings | Rules | Runs | Config history (revisions/manifest/drift)
/services/[id]/runtime             Runtime: scale, resources, placement, volumes, processes, ports, containers
/services/[id]/observe             Logs | Metrics | Health (probes, uptime, alerts)
/services/[id]/variables           Variables (kept separate: secrets/rotation)
/services/[id]/settings            Settings + placement
/services/[id]/previews            Previews
/services/[id]/schedules           Schedules
```

- **One owner per fact.** Running release: overview/deployments. Probe health: Health
  and the fleet list. Containers: Components/Runtime. Deployments: Releases/Deployments.
  Config revisions: Build & config. Stop re-rendering the same table on three tabs.
- **Status is a composite, not a word.** Show “Running release X · deployed 2 h ago ·
  probe healthy 40 s ago · last attempt failed 5 min ago” instead of one badge that
  silently picks one source.
- **Honest empty/denied/truncated states.** Every panel that reads a source must pass
  its `notChecked`/`denied`/`truncated` state into the empty state; “none” is not an
  acceptable rendering for “could not read” or “beyond the window”.
- **Every deployment-shaped row links to its release.** Build runs, health deployments
  and overview history all have the id; none of the first two link today.
- **Actions that can fail must be gated and confirmed.** Redeploy needs an environment;
  pause should disable Deploy/Redeploy; destructive config apply should confirm with a
  plan summary; capability gates come from the contract, not role-name checks.
- **Reduce the tab count.** Primary tabs ≤7; the rest in sub-tabs/overflow. The current
  13-tab strip wraps to 3–4 rows on a phone and hides the two pages operators use most
  (Deploy, Build).

## 8. Unverified

- Whether any edge/Traefik route exposes the runtime’s
  `POST /deployments/hooks/{serviceId}` directly, making the printed URL work in a
  deployment that bypasses the dashboard `/api` rewrite. The in-repo BFF does not proxy
  it, and `docs/dashboard-backend-gaps.md:379` says it is missing.
- Whether an out-of-repo worker consumes `serviceActivationChanged` or the job payload’s
  `dependencyGraph`; no consumer exists in this repository, but the runtime may run
  elsewhere.
- Live DB contents: how many `health_checks` rows exist, whether any compose-review rows
  exist, and whether real workspaces exceed the 100-project/100-service caps. No database
  was queried.
- Whether `services.list` is intentionally reserved for a future fleet read or simply
  unused; its `latestRelease: null` is a hardcoded placeholder, not a missing join.
- Whether `serviceHealth` ever returns `denied` for a service-scoped read (the read
  outcome helper exists, but the runtime auth gate was not traced).
- Whether the health probe runner is enabled in a given install (`infra` includes fleet,
  but nothing was run). Staleness/200-sample symptoms are inferred from code.
- Whether `deploymentStatus('awaiting_approval')` and the build-run `queued` label are
  intentionally different vocabularies; the UI has one status table, the build mapper
  does not use it.
- Real-browser mobile/keyboard behaviour of the 13-tab strip, the large tables and the
  sheets; this is a source-only audit.
- Whether `active: false` stops containers outside this repository; only the deploy hook
  was found as an in-repo consumer.
- Whether the `attachDomain` warning matters for the current domain model; the field is
  computed and dropped, but its operational consequence was not tested.

## 9. In-progress edits observed (not in the HEAD baseline)

The working tree contains uncommitted work from other managers that directly touches
this area. It was **not** audited and the findings above are against `6f3cab88b`:

- Untracked server compose-review gate and migration:
  `apps/api/tier/runtime/src/modules/deployment/queue/compose-review.gate.ts`,
  `packages/nest/schema/migrations/global/20261209211000_0123_service_compose_reviews/migration.sql`,
  and `apps/api/tier/project/src/modules/config-repo/compose-review/**`. This appears to
  be the fix for issue 4; if it lands, the BFF contract must be mounted and the dashboard
  panel wired to it.
- The overview is being changed concurrently to wire the server compose review:
  `apps/dashboard/src/app/(app)/services/[serviceId]/page.tsx` (uncommitted diff replaces
  `composeNeedsReview` with `useServiceComposeReview`/`composeGateBlocks`), plus modified
  `domains/topology/compose-source.ts`, `components/compose-review.tsx`, and new
  `domains/topology/compose-review-server.ts`/`compose-review-hooks.ts`. If that work
  lands, top issue 4 is resolved for the Deploy gate; the rest of this report still
  applies to the baseline.
- Untracked release gates/store: `release-rollback.gate.ts`, `release-policy.gate.ts`,
  `trigger-event.store.ts`, plus modified provider push-trigger sources, the deployment
  queue worker, BFF `main.ts`, and identity app module. These may change trigger
  semantics, pause enforcement, or rollback behavior; re-audit after they land.
- Modified `apps/api/tier/project/src/modules/manifest/repositories/release-policy.repository.ts`.
- Other audit managers are writing concurrent reports under
  `docs/page-audit-2026-12-09/`; this report does not edit product code.

## 10. Method notes

- All six pages are client components; the route-level `loading.tsx`/`error.tsx` files
  are real wrappers around `RouteLoading`/`RouteError`, not placeholders.
- The pages are capability-ungated in this area: no `useCan`/`useCapabilities` call in
  any of the six routes or their domain hooks. The BFF enforces access, but the UI shows
  controls a read-only member cannot use.
- `ServiceFrame` handles a deleted/unknown service with `Missing`, while several
  inner reads fall back to `ReadError`; the boundary behavior is good but inconsistent
  for a service deleted between reads.
- The strongest part of this area is its honesty vocabulary (`notChecked`, `denied`,
  `historyStored`, `truncated`, “never invent a sample”). Most findings are places where
  that vocabulary is not yet applied to the new surfaces (overview status, compose,
  health freshness, build runs).
