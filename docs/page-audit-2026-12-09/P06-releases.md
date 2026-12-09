# P06 — Releases pages

Read-only audit of the dashboard's Deployments section. Baseline: `rewrite-v3`
at `6f3cab88b`; line numbers are from the HEAD revision of each cited file
(re-checked against the working tree where the file was not being edited).
Other workstreams (B01–B10) were editing shared/BFF/queue code while this ran,
so all findings stay on the committed baseline and note in-flight backend work
separately. No builds, tests or installs were run.

Pages owned: `/releases`, `/releases/[releaseId]`, `/releases/queue`,
`/releases/previews`, `/releases/insights`, `/releases/sets`,
`/releases/sets/[releaseSetId]`.

Method: page → `domains/releases|previews` hooks → `packages/contracts/bff/modules/releases.ts`
→ BFF `apps/api/tier/bff/src/modules/releases/**` → runtime / identity / fleet
tier → schema. A page is "wired" only where every link exists. Each route was
checked for purpose/IA, real wiring, release truth, loading/error/empty/denied,
URL state, live vs polling, destructive confirmations, capability gating and
links onward.

Cross-reference: B02 owns the release-policy gate, compose-review baseline and
trigger/schedule ledger (`docs/feature-wave/B02-integration.md` §4–6). Those
backend gaps are named in §5.1 and are **not** re-scheduled here; the page work
is to consume them.

---

## 1. Per-page scorecard

`P0` broken/security/data loss · `P1` major missing functionality · `P2`
UX/consistency · `P3` polish.

| Route | Verdict | Priority | Evidence | Concrete change |
|---|---|---|---|---|
| `/releases` | ENHANCE | P1 | `apps/dashboard/src/domains/releases/hooks.ts:29-34` (one-shot read, no interval); `apps/dashboard/src/app/(app)/releases/page.tsx:136-252` (no actor, approval, project or blocked-reason column) | Poll while any row is `inFlight`; add Actor, Approval (`2 of 3 · owner`) and "Waiting because" cells; surface `progressPercent`; drop the `#rollbacks` dead-end |
| `/releases` | — | P2 | `apps/dashboard/src/app/(app)/releases/page.tsx:254-262` — "Roll back…" links to `#rollbacks`, which is the history panel (`[releaseId]/page.tsx:1004`), and is offered on every settled row although `releaseRowSchema` has no `canRollback` (`packages/contracts/bff/modules/releases.ts:50-91`) | Offer it only when the row has a restorable target; make it open the rollback dialog, not a panel |
| `/releases` | — | P2 | `apps/dashboard/src/app/(app)/releases/page.tsx:114-134` + `apps/api/tier/bff/src/modules/releases/services/releases.service.ts:330-351` — a 403 on `listDeployments` becomes `notChecked: ['releases']`, rendered as "Not checked … Try again" (`page.tsx:396-400`) | Add `denied` to `releaseListSchema` and render "You don't have access to these projects" without a retry |
| `/releases` | — | P2 | `apps/dashboard/src/app/(app)/releases/page.tsx:54-64,68` — `service: param.string()` is sent as `serviceId`, which the contract types `z.uuid()` (`packages/contracts/bff/modules/releases.ts:105`); a bookmarked `?service=web` is a 400 shown as "check the API is reachable" (`page.tsx:391-395`) | Validate the URL param as a UUID (drop invalid values) and pass status/code to `ReadError` |
| `/releases/[releaseId]` | **REBUILD** (composition) | **P0** | `apps/dashboard/src/domains/releases/hooks.ts:45` (`placeholderData: keepPreviousData`) + `apps/dashboard/src/app/(app)/releases/[releaseId]/page.tsx:133` (`isPending` only) — navigating A→B renders **A's** release while B loads, and every header action submits `release.id` (A's) | Gate on `isPlaceholderData` and `key={release.id}`; the data layer (hooks/contracts) is real and stays |
| `/releases/[releaseId]` | — | P1 | `apps/dashboard/src/app/(app)/releases/[releaseId]/page.tsx:188` (`ReleaseView` unkeyed), `:257,526-535` (diagnose `data` survives navigation) — a failed B renders A's findings and A's log snippets; `canary.error`, dialog inputs leak too | `key={release.id}` on `ReleaseView`, or reset mutations on id change |
| `/releases/[releaseId]` | — | P1 | `apps/dashboard/src/app/(app)/releases/[releaseId]/page.tsx:119-124` hand-rolls `isNotFound` and misses `error.data.status` (shared helper: `apps/dashboard/src/lib/orpc/index.ts:52-63`); a non-UUID path fails `z.uuid()` (`packages/contracts/bff/modules/releases.ts:377`) | Import the shared helper; validate the param before querying; both then land in the existing "No deployment with this id" state |
| `/releases/[releaseId]` | — | P1 | `apps/dashboard/src/app/(app)/releases/[releaseId]/page.tsx:401-1316` — 12 panels in one column (diagnosis, scan, auto-rollback, comparison, canary, approval, details/queue/timeline/health, replicas, logs, rollbacks), 4 confirm dialogs and 2 form sheets; logs render ~1,000 lines below the failure alert | Rebuild the layout: Diagnosis+Logs first for failed, then Timeline/Approval/Canary, then Scan/Comparison/Rollbacks; hide empty panels |
| `/releases/[releaseId]` | — | P1 | `page.tsx:1228-1237` approve copy says "leaves the approval queue and starts building" and `hooks.ts:280` toasts "Deployment approved"; a 2-of-3 gate stays parked (`page.tsx:757-763`); no comment field though the contract accepts one (`packages/contracts/bff/modules/releases.ts:761`) | Quorum-aware copy from `approvalProgressLabel`, "Approval recorded" toast, optional comment |
| `/releases/[releaseId]` | — | P1 | `page.tsx:1211-1226` "Redeploy this build" calls `releases.rollback` with `targetId: release.id`; success toast is "Rolled back" (`hooks.ts:251-256`), the audit reason is hardcoded, and it writes a rollback ledger row | First-class redeploy contract (or `rollback` with `kind: 'redeploy'`), its own copy/reason, excluded from rollback history |
| `/releases/[releaseId]` | — | P1 | `page.tsx:424-500,630-673` — up to 7 header actions and Approve/Reject/Break glass with no capability gate anywhere in the app (`git grep useCan apps/dashboard/src` → 0); only `canCancel`/`canRetry` and the promotion policy gate anything | Expose `viewerCan.{approve,reject,breakGlass,cancel,retry,rollback,redeploy}` on the detail (runtime already decides) and hide/disable with a reason |
| `/releases/queue` | ENHANCE | **P0** | Dead letters: contract `packages/contracts/bff/modules/releases.ts:1212-1320` and BFF `.../controllers/releases.controller.ts:282-305` implement list + replay, **zero** dashboard callers; `apps/dashboard/src/app/(app)/releases/queue/page.tsx:53` maps a `deadLetters` label the contract cannot emit (`releases.ts:1076-1082`); `/metrics` shows a real "Dead" count and links here (`apps/dashboard/src/app/(app)/metrics/page.tsx:290-296,320-325`) | Add a dead-letter section (reason, attempts, last error, movedAt, replay count) with Replay behind confirm+reason; remove the dead label |
| `/releases/queue` | — | P1 | `apps/dashboard/src/app/(app)/releases/queue/page.tsx:92,147-161` — `queueUnavailable` only checks `denied`; a `notChecked` queue falls through to "Nothing in flight" (`:157-161`) and its section description reports "0 running" from the defaults (`:98-107,147-150`, which also paint during the first load above the skeleton); `counts.running` is non-nullable (`releases.ts:1165-1180`) | Gate the body and the description on pending/denied/notChecked; make `running` nullable; "not read" ≠ "empty" |
| `/releases/queue` | — | P1 | `queue/page.tsx:163-240` never renders `availableAt`, `lastError`, `lastHeartbeatAt`, `leaseExpiresAt` or `startedAt` (`releases.ts:1118-1123`); the only row action is "Open"; "Queued" is `createdAt` (`:220`) | Add blocked-until / retry-in / last-error / lease columns and durations; add cancel/retry or deep-link to the release actions |
| `/releases/previews` | ENHANCE | P1 | `apps/api/tier/fleet/src/modules/providers/code/github/repositories/preview-environment.repository.ts:525-566` returns every row for the project and `:247-253` destroy only flips `isActive`; `previews/page.tsx:90-92,160-169` labels them "Expired" yet still offers Extend/Destroy (`:217-240`) | Filter or label destroyed rows (expose `destroyedAt`); stop offering lifecycle actions on dead previews |
| `/releases/previews` | — | P1 | `previews/page.tsx:128-131` renders the host as `MonoId`, not a link; `provisioningError` (`releases.ts:895`) is never rendered; `.../services/release-previews.service.ts:18,48` caps at 100 projects with no total/truncation signal ("says so nowhere else") | Link `https://<host>`, show provisioning errors, expose total/truncated and paginate |
| `/releases/insights` | ENHANCE | P1 | `apps/api/tier/identity/src/modules/analytics/services/analytics.service.ts:825-838` computes one window-wide rate and copies it onto every non-empty bucket; `insights/page.tsx:155-160` presents it as a per-day "Succeeded" column; denominator includes in-flight and cancelled runs | Drop the per-bucket rate or compute it per bucket over settled runs; relabel |
| `/releases/insights` | — | P2 | Top 10 services (`.../release-insights.service.ts:21,74-77`) and top 8 reasons (`.../release-mappers.ts:442-460`) presented as complete; no drill-down link; no Refresh after success; contract `3d` missing from `RANGE_OPTIONS` (`domains/releases/models.ts:334-341`); `previous.averageDurationMs` hardcoded `null` (`.../release-insights.service.ts:94`) | Add "Other"/totals, links to `/releases?service=…`, Refresh, `3d`, and compute the previous duration |
| `/releases/sets` | ENHANCE | P1 | `apps/dashboard/src/app/(app)/releases/sets/page.tsx:39-45` — URL state has only env/service/offset/limit (no search, status, sort, project); `:258-270` `Pagination` gets no `total`; `:222-229` one unreadable set replaces all matching rows with the `NotChecked` banner | Add filters + total + `clampOffset`; render partial matches above the banner; add project **name**, created-by, duration, row actions |
| `/releases/sets` | — | P2 | `apps/api/tier/bff/src/modules/releases/services/release-set.service.ts:155-164,207-213` scans the newest 100 sets, filters after, returns no total — matching sets beyond 100 are invisible and page 2 can say "No release sets match"; no `sets/loading.tsx` or `sets/error.tsx` at all | Return `total`, page in the query, add the missing boundary files |
| `/releases/sets/[releaseSetId]` | **REBUILD** | **P0** | After a rollback the page says "Succeeded / N of N live" and "N services were rolled back" even when the rollback deployments are only `queued` or `awaiting_approval` (`sets/[releaseSetId]/page.tsx:164-173,291-299`; BFF counts the returned id as restored `.../release-set.service.ts:296-308`); rollback never writes the source row (`runtime .../deployment.service.ts:4919-4933,5039`) and `releaseSetCanRollback` reads only plan status (`domains/releases/release-set-models.ts:183-191`) | Count only terminal rollback successes; expose per-member rollback state; mark members rolled back and disable a second rollback; persist the outcome |
| `/releases/sets/[releaseSetId]` | — | P1 | `packages/contracts/bff/modules/releases.ts:1346-1352` member has no version/commit/image, no start/finish/duration, no `requested`/`isRequired`; `release-set-mappers.ts:73-81` drops them; the page shows a second, poorer deployment table (`sets/[releaseSetId]/page.tsx:245-253`) | Model the member as a deployment row: version, wave, requested vs dependency, time, duration, links to release/service/logs |
| `/releases/sets/[releaseSetId]` | — | P1 | `sets/[releaseSetId]/page.tsx:225-228` says "a later wave starts when the one before it settles"; waves are dependency layers (`packages/contracts/runtime/modules/deployment/services/deployment-cascade.policy.ts:191-207`) and each root cascades independently (`deployment-release-set.service.ts:238-252,405-438`, `cascade.ts:7-12`) | Reword as "dependency layers"; expose `requested`/`isRequired`; serialize roots or dedupe shared dependencies |

---

## 2. Per-page findings

### `/releases` (ledger) — ENHANCE, P1
- **Wiring: real.** `useReleases` → `releases.list` (`.../hooks.ts:29-34`) → `releases.controller.ts` → `releases.service.ts:245-400` → runtime `deployments.list` with service/project name resolution. Filtering, sorting and paging are server-side and URL-backed (`page.tsx:54-64`, `models.ts:49-68`); a name search that cannot run is distinguished from "no matches" (`page.tsx:114-134`). Cancel/retry are real mutations with `canCancel`/`canRetry` from the row.
- **Truth:** no actor column although `triggeredBy` exists (`releases.ts:84`); no approval/quorum column, no project column, no progress, and no "waiting because" for queued rows. Status carries only a terminal `summary` (`domains/releases/models.ts:181-188`), so a queued release looks identical whether it is next or blocked by a backoff.
- **State:** the read is one-shot (`hooks.ts:29-34`) — in-flight rows go stale until Refresh; the detail page already polls at 10 s (`hooks.ts:46-48`), so the list is the odd one out. A 403 is folded into `notChecked` (see scorecard). Refresh survives in place.
- **Actions:** cancel opens a `ConfirmDialog` with an optional reason (`page.tsx:94-106`, detail `:1106-1138`); retry navigates to the new release (`page.tsx:102-106`). "Roll back…" is a navigation to a history panel and is offered even when there is no target — a dead end (`page.tsx:254-262`).
- **Change:** poll in-flight; add actor/approval/blocked columns; make rollback conditional on a real target; classify 403 as denied; validate `?service=`.

### `/releases/[releaseId]` — REBUILD (composition), P0
- **Wiring: real, and rich.** One `releases.get` read (`hooks.ts:36-59`) carries phases, approval, canary, rollback targets/history, verification, security scan, auto-rollback, comparison and `notChecked`. Mutations exist for cancel, retry, rollback, redeploy, promote, approve, reject, break glass, canary probe/control, diagnose, probe, log stream and log download. Logs stream over the contract's `logStream` with a cursor (`hooks.ts:398-433`) and fall back to a bounded read on settle.
- **P0 truth:** `placeholderData: keepPreviousData` (`hooks.ts:45`) + `isPending`-only guard (`page.tsx:133`) means the page renders the previous release's title, status and id while the next one loads; Cancel/Rollback/Approve submit that id. `ReleaseView` is also unkeyed (`page.tsx:188`), so diagnose findings and canary errors from A render on B. This is the single worst defect in the area: a destructive action applied to the wrong release.
- **P1 truth:** approvals copy promises a build that may not start (quorum), the decision comment the contract accepts is not offered, and self-approval is disabled on a guess the page admits is wrong for a sole member (`page.tsx:764-786`: "this screen cannot yet tell that case apart, so it stays disabled"). Redeploy is rollback-to-self with rollback wording. The canary panel computes `canPromote`/`canAbort` in the BFF (`releases.service.ts:107-108`) although the contract promises the runtime's answer (`releases.ts:190-195`), and a ramp whose `until` passed is relabelled `promoted` (`releases.service.ts:83-87`) — "the new version is serving" for a release that may have failed.
- **P1 IA:** 12 panels, 4 confirm dialogs, 2 form sheets, no tabs or anchor nav except `#rollbacks`. For a failed release the diagnosis and logs (the reason you opened it) are below scan, comparison and canary. `SecurityScanPanel` renders a full panel saying nothing was recorded on every release without a scan (`page.tsx:1979-1990`); `ReplicasPanel` renders header, "live window" copy and an empty table for a failed build (`replicas-panel.tsx:305-380,427-449`); the Queue panel is always "Not in the queue snapshot" for `awaiting_approval` (`page.tsx:813`).
- **Change:** rebuild the layout around the operator's question (why did it fail / what do I do next), keep the data layer, fix the placeholder guard and key.

### `/releases/queue` — ENHANCE, P0
- **Wiring: real.** `useReleaseQueue` → `releases.queueSnapshot` → `releases.service.ts:1150-1340` reads the runtime queue list, the concurrency read and the retry-policy catalogue, with per-source `notChecked` and `denied`. Sorting, counts, slots, projects and policies are server-shaped; no mock.
- **P0 gap:** the dead-letter endpoints are fully implemented (list, get, replay) and unreachable from the console, while `/metrics` advertises "Dead" and links here. The page's source-label map even carries a `deadLetters` key that the contract's source enum cannot produce (`queue/page.tsx:53` vs `releases.ts:1076-1082`).
- **P1 truth:** the page hides `availableAt`/`lastError`/`lastHeartbeatAt`/`leaseExpiresAt` (`releases.ts:1118-1123`), so "blocked" is a number with no reason; a running job reads "Queued <createdAt>"; there are no cancel/retry actions. `slots.waiting` counts blocked jobs (`releases.service.ts:1313`), so "Waiting now" overstates readiness. Per-project limits are dropped by the BFF (`releases.ts:1153-1161`), so every project prints the same platform-wide `perProject` limit (`queue/page.tsx:344`, `models.ts:211-226`) — wrong wherever a project overrides `maxConcurrentDeployments`.
- **State:** a `notChecked` queue renders "Nothing in flight" and the section description reports "0 running"; denied and unread collapse into empty/zero (see scorecard). The fixed `limit: 100` plus a runtime newest-first read means a busy queue shows the newest window, then the BFF re-sorts it oldest-first (`releases.service.ts:1302-1305`) — order is neither claim order nor complete.
- **Change:** dead-letter section; honest unread/denied; block reason + actions; per-project limits; pagination/freshness.

### `/releases/previews` — ENHANCE, P1
- **Wiring: real.** `useReleasePreviews` → `releases.previews.list` → `release-previews.service.ts` fans out to the fleet previews read per project; extend/destroy call fleet (destroy states `confirm: true` in the BFF, `service.ts:26-35`). Project names resolve; unread projects are counted (`projectsUnread`).
- **P1 truth:** fleet lists inactive rows too, so destroyed previews stay in the table and are labelled "Expired", often beside a future "Expires" (`page.tsx:90-92,160-169,205-213`), and still get Extend/Destroy (`:217-240`). `isActive` conflates destroyed with expired; there is no `destroyedAt`.
- **P1 info:** the host is `MonoId`, not a link (`:128-131`) — you cannot open the preview you are looking at. `provisioningError` is never rendered. The BFF reads at most 100 projects and says so nowhere (`release-previews.service.ts:18`). `?project=` is parsed but no caller sets it (`page.tsx:41,98`).
- **State/UX:** unread sources are named (`NotChecked` for the project list, a separate banner for "previews of N projects", `:255-266`) — good — but a partial read cannot say *which* project is missing, and the mutation results ignore `alreadyGone`/`resourceRemoved`, so a stale action reports generic success/failure (`hooks.ts:363-390`).
- **Change:** live-only list (or explicit "destroyed" filter), host link, provisioning error, totals/pagination, honest empty state.

### `/releases/insights` — ENHANCE, P1
- **Wiring: real.** `useReleaseInsights` → `releases.insights` → `release-insights.service.ts` → identity analytics. Totals, previous window, per-day buckets, by-service and failure reasons are server-computed; nothing is synthesized in the page except labels.
- **P1 truth:** identity computes `succeeded/total` over every deployment **created** in the window (in-flight and cancelled included) and copies that one rate onto every non-empty bucket (`identity .../analytics.service.ts:825-838`); the table presents it as a per-day rate. The denominator is not "those that finished", which the contract copy implies (`releases.ts:1000-1001`). Bucket means are weighted by all deployments, not successful ones (`release-mappers.ts:425-438`).
- **P2:** top 10 services and top 8 reasons are presented as complete with no "Other" and no drill-down (`page.tsx:262-287`); a refused analytics read is folded into `notChecked` and reads "no data connected" (`releases.ts:1031`); `previous.averageDurationMs` is hardcoded `null`; `3d` exists in `rangeWords` but not in the picker; there is no Refresh after a successful read.
- **Change:** remove or fix the per-bucket rate; settled-run denominator; totals/"Other"/drill-down; Refresh; window anchor/timezone.

### `/releases/sets` — ENHANCE, P1
- **Wiring: real.** `useReleaseSets` → `releases.releaseSets.list` → `release-set.service.ts` → runtime run ledger. Create expands a group in the BFF and asks the runtime to plan and release waves; rollback fans out per member. This is not a mock.
- **P1 truth:** a set has no name, no project name, no actor and no failure reason in the summary (`releases.ts:1394-1403`), so rows are "Release set 3f2a…" + environment. Filters are env/service only, with no search/status/sort; paging has no total and no offset clamp; a service-filtered list over 100 sets silently misses matches; one unreadable set replaces the list with a banner.
- **P2:** no `loading.tsx`/`error.tsx` for either sets route (the other five routes have both).
- **Change:** identify sets (name or number + project), add filters/total/paging, partial-failure rendering, boundaries.

### `/releases/sets/[releaseSetId]` — REBUILD, P0
- **Wiring: real but thin.** One `releases.releaseSets.get` read; the page renders waves, progress, member statuses and a rollback dialog. There are no set-level operations — the router has only create/get/list/rollback (`releases.ts:1525-1555`) — so a failed or parked set is a dead end.
- **P0 truth:** after a rollback the page keeps saying every member is live and offers a second rollback. The rollback deployments may be only queued or parked for approval, yet the result panel counts them as restored; the plan is never updated and the outcome is local state, lost on reload.
- **P1 truth:** members expose only service/status/deployment id (`releases.ts:1346-1352`), so the page cannot say what version ran, when, for how long, or which members are dependencies rather than requests. The wave copy overstates ordering (waves are dependency layers).
- **P1 rollback semantics:** see §4, issues 2 and 10.
- **Change:** rebuild the member model as deployment rows with rollback state; add cancel/retry/approve; correct the wave copy.

---

## 3. Remove / merge / rename

- **Keep all five tabs, reorder them.** `Deployments, Queue, Previews, Insights, Release sets` — Queue is operator-critical and sits third today (`domains/releases/components/releases-tabs.tsx:21-34`). Mark Release sets "Beta". If the backend fixes in §5 are not funded, remove the sets tab and keep the API/CLI: the tab currently advertises a capability the backend does not have.
- **Merge the queue page's "In flight" table into the ledger as a lens.** The ledger already filters `queued/building/deploying` and has cancel/retry with preconditions; the queue table is the same rows with fewer actions. Keep the queue page for what the ledger cannot show: blocked reasons, slots, policies, dead letters.
- **Do not merge Previews or Insights.** Previews is the only cross-project preview lifecycle; insights is the only trend surface.
- **One preview action component.** Extend/destroy exist three times (global page `previews/page.tsx:217-240`, service tab `domains/previews/components/service-previews-tab.tsx:263-276`, tree panel `domains/tree/components/previews-panel.tsx:336-350`), with different TTLs; share one.
- **One canonical deployment history:** `/releases?service=<id>` (the ledger). `/services/[serviceId]/history` is **config** history (`services/[serviceId]/history/_components/history-view.tsx:39-43,84-96`), not deployments. Rename that tab "Config history", add a "Deployments" link on the service page, and point the release detail's Service link at `/services/<id>` instead of back at the filtered ledger (`[releaseId]/page.tsx:306-315`). Do not build a third history view.
- **Nav/palette:** `/releases/queue` and `/releases/sets` are unreachable from the rail and the command palette — the rail has one item (`lib/nav.ts:101-107`), deep links list only previews and insights (`lib/nav.ts:308-321`, palette `components/shell/command-menu.tsx:50-83`). Add both with keywords ("queue", "dead letter", "release set", "batch"). Reword the rail description "Rollouts, previews and approvals" (`nav.ts:106`) — it omits queue/sets/insights and introduces a third word for deployments.
- **Delete dead controls/code:** `SecurityScanPanel`'s "nothing recorded" panel (`[releaseId]/page.tsx:1979-1990`); `ReplicasPanel`'s empty aggregate (`replicas-panel.tsx:395-425`); the Queue panel on `awaiting_approval` (`page.tsx:813`); the duplicate Diagnose entry points (header `:434-446`, panel retry `:1858`); `ReleasesTabs.pendingApprovals` (never passed — `queue/page.tsx:78,135` passes `undefined` explicitly); `deadLetters` in the queue label map (`queue/page.tsx:53`); the unreachable `3d` branch (`models.ts:344-358`); `deploymentHref`/`requestedServiceIds`/client-recomputed `progress` in `release-set-models.ts:70-101,132`; the unreachable sets `notChecked` branches (`release-set.service.ts:136` returns `[]`); "No waves yet" (`sets/[releaseSetId]/page.tsx:216-222`); `row.domainUrl ?? '#'` (`releases/page.tsx:220-228`).
- **Labels:** pick "Deployments" as the user word with `/releases` as the URL, or redirect; drop "Rollouts". Page title "Deployment queue" vs tab "Queue" (`queue/page.tsx:65`), tab "Release sets" vs page "Release set".

---

## 4. Top 10 issues

1. **P0 — the detail page can act on the previous release.** `hooks.ts:45` keeps A's data as placeholder for B and `[releaseId]/page.tsx:133` only guards `isPending`; every header action submits `release.id` (=A) while the URL says B. **Fix:** `isPlaceholderData` gate + `key={release.id}`.
2. **P0 — a set rollback reports success before the rollback runs.** `releases.rollback` returns an id whose row may be `awaiting_approval` or `queued` (`runtime .../deployment.service.ts:4919-4933,5037-5045`), but the BFF counts it as restored (`.../release-set.service.ts:296-308`), the mapper derives `succeeded` from the counts (`release-set-mappers.ts:153-156`), and the page says "N services were rolled back" (`sets/[releaseSetId]/page.tsx:291-299`). In a production environment with approval this is the normal path. **Fix:** return the rollback deployment's status, count only terminal successes, report per member.
3. **P0 — the dead-letter queue is unreachable.** Contracts and BFF implement list/get/replay (`releases.ts:1212-1320`, `releases.controller.ts:282-305`); no dashboard code calls them. `/metrics` shows "Dead" and links to `/releases/queue` (`metrics/page.tsx:290-296,320-325`), which cannot show it. **Fix:** dead-letter section or sub-route with reason/attempts/lastError/movedAt and Replay behind confirm+reason.
4. **P1 — the queue tells you "nothing in flight" when it could not read.** `queueUnavailable` only covers `denied` (`queue/page.tsx:92`); a `notChecked` queue renders "Nothing in flight" (`:157-161`) and its description reports "0 running" from defaults (`:98-107,147-150`), and `counts.running` is non-nullable so a denied read reports 0 (`releases.ts:1165-1180`). **Fix:** gate body and description on pending/denied/notChecked; nullable counts.
5. **P1 — approvals lie about quorum and drop the decision record.** The dialog says the deployment starts building (`page.tsx:1232`) and the toast says "Deployment approved" (`hooks.ts:280`) although a 2-of-3 gate stays parked (`page.tsx:757-763`); the optional comment the contract accepts (`releases.ts:761`) has no field, while the votes list renders comments (`approval-votes.tsx:37-42`); self-approval is disabled on a guess the page calls out as wrong (`page.tsx:764-786`). **Fix:** quorum-aware copy, comment field, let the runtime refuse.
6. **P1 — no capability gate, and denial is disguised as an outage.** Zero `useCan` in the dashboard (`git grep useCan apps/dashboard/src` → 0) while the console contract expects `useCan('service:deploy')` (`docs/architecture/17-console-contracts.md` §5); a read-only viewer sees Cancel/Approve/Break glass (`[releaseId]/page.tsx:424-500,630-673`). On the ledger a 403 becomes `notChecked` → "Try again" (`releases/page.tsx:396-400`; `releases.service.ts:330-351`). **Fix:** `viewerCan` on detail/list rows; `denied` on the list; fail-closed gates like the promotion gate (`domains/insights/promotion-gate.ts:33-48` is the model).
7. **P1 — "Redeploy" is a rollback with rollback wording.** `[releaseId]/page.tsx:234-239,1211-1226` calls `releases.rollback` with `targetId: release.id`; the toast is "Rolled back" (`hooks.ts:251-256`), the audit reason is hardcoded, and a rollback row is written into the release's history. **Fix:** a first-class redeploy path with its own wording and reason.
8. **P1 — the insights success rate is fabricated per bucket.** One window-wide rate, denominator including in-flight/cancelled, copied onto every non-empty day (`identity .../analytics.service.ts:825-838`), presented as a daily "Succeeded" column (`insights/page.tsx:155-160`). **Fix:** drop the column or compute per bucket over settled runs.
9. **P1 — previews is a historical dump with live actions.** Destroyed rows are listed and labelled "Expired" yet still offer Extend/Destroy (`previews/page.tsx:90-92,160-169,217-240`); fleet's read returns inactive rows (`preview-environment.repository.ts:525-566`) and destroy only flips `isActive` (`:247-253`); the host is not a link (`:128-131`); `provisioningError` is dropped; 100 projects is the silent ceiling (`release-previews.service.ts:18`).
10. **P1 — a set's environment is stored as a display string, so rollback target lookup misses on a renamed environment.** The sheet sends `chosenEnvironment.name` (`start-release-set-sheet.tsx:111`), the run stores it raw (`deployment-release-set.service.ts:397`), member deployments store the legacy **type** (`deployment.service.ts:2424,6643-6652`), and the BFF filters rollback targets by the raw string (`release-set.service.ts:273-276`). With seeded lowercase names it works; after any rename ("Production", "Staging EU") every member fails "no earlier successful release to restore". Also see the sibling P1: the set cannot pin a version, though the runtime trigger supports a source override and the sheet implies otherwise (`start-release-set-sheet.tsx:91-93` vs `deployment-cascade.policy.ts:254-265`).

---

## 5. Backend / contract gaps

### 5.1 Owned elsewhere — do not re-schedule

- **B02** (`docs/feature-wave/B02-integration.md`) owns the release-policy gate, compose-review baseline (`service_compose_reviews`), trigger-event ledger and deployment schedule state, plus the `releases.releasePolicy.read/write` and `services.composeReview.*` contracts (§4–6). The page gap "no policy/branch/tag/window block on release detail" is B02's consumer work, not a new ask. **The console currently duplicates the compose gate client-side**: `new-release-sheet.tsx:125-162` reads the repo compose file through `integrations.githubDetect` and compares it with a snapshot held in the topology store (`domains/topology/components/compose-review.tsx:46-62`, `domains/topology/state.ts:1111`), disabling Start. When B02 lands, read the server verdict instead of maintaining a second source of truth.
- B02 is landing in the working tree now (`runtime/.../release-policy.repository.ts`, `deployment-queue.worker.service.ts`) but the contract additions are **not** in the baseline; the audit does not assume them.

### 5.2 Contract additions the pages need

- **Detail/list authority:** `viewerCan.{approve,reject,breakGlass,cancel,retry,rollback,redeploy}` on the detail; `canRollback` (or targets count) and an approval summary on each row; `triggeredByName` (the BFF already resolves operator names for approvals, `releases.service.ts:472-486`, but not the actor).
- **Denial vs unread:** `denied` on `releaseListSchema` (`releases.ts:126` has `notChecked` only) and on insights (a 403 currently reads "no data connected", `releases.ts:1031`).
- **Rollback:** `restorable`/`unavailableReason` and digest on `releaseRollbackTargetSchema` (`releases.ts:224-230`), an "older targets" path beyond 5, `restoredReleaseId` on `releaseRollbackEntrySchema` (the runtime stores it in `metadata.targetDeploymentId`), and a redeploy kind.
- **Tag/ref identity:** `tag` is accepted by trigger and dry-run (`releases.ts:610-630`) but absent from `releaseSourceSchema` (`:37-45`) and from the row; the sheet has no tag input (`new-release-sheet.tsx:59-72,219-230`). A tag deploy is recorded and displayed as a branch.
- **Logs:** no cursor/offset on `releaseLogsContract` (`releases.ts:409-424`); the page is capped (300 settled / 1000 live) and the only "older" escape is the download.
- **Queue:** dead-letter count/source in `releaseQueueSnapshot` (`releaseQueueSourceSchema` lacks it, `:1076-1082`); nullable `counts.running`; per-project resolved limits (runtime returns them, BFF drops them, `releases.ts:1153-1161`); job position/priority; `total`/`truncated`.
- **Previews:** `destroyedAt`, `total`, `denied`, pagination; the BFF drops fleet's `containerName`/`containerImage`/`resourceRemoved` (`packages/contracts/fleet/modules/previews/index.ts:14-37,55-61`); `?project=` is `z.uuid()` so a bad URL hard-fails (`releases.ts:921-924`).
- **Insights:** settled-run denominator and per-bucket rate (or remove the column); `previous.averageDurationMs` (`release-insights.service.ts:94`); totals/truncation marker on breakdowns; by-project/environment; p50/p95/lead time/MTTR do not exist upstream (`packages/contracts/identity/modules/analytics/schemas.ts:80-90` only has `averageDeployTime`).
- **Release sets:** member version/commit/image, start/finish/duration, `requested`/`isRequired`; summary `projectName`, `createdBy`, `error`, `total`; `environmentId` on the set; rollback result per-member status + `serviceName` + target time; `cancel`/`retry`/`approve` set operations; persistent idempotency (create's key is process-local with a 10-min TTL, `deployment-release-set.service.ts:43,249-251`).

### 5.3 Stale contract docs (mislead implementers)

- `releases.ts:1057-1074` says the runtime serves no concurrency read and enforces no slot limit, and that limits are always `null`; the BFF reads `concurrency` and fills `slots` (`releases.service.ts:1305-1313`) and the runtime refuses enqueues at the per-project limit.
- `releases.ts:190-195` promises canary controls are the runtime's answer, but `readCanary` computes `canPromote`/`canAbort` (`releases.service.ts:107-108`) and rewrites a passed `until` to `promoted` (`:83-87`).
- The console contract's `page({ fallback, loader })` PPR shape (`docs/architecture/17-console-contracts.md` §3) is used by **no** route in `apps/dashboard/src/app`; all seven release pages are `'use client'` + `loading.tsx`. Either implement the shape or amend the doc.

---

## 6. Consistency observations

- **Shell:** five of seven routes have `loading.tsx` + `error.tsx` with the shared `RouteLoading`/`RouteError`; **neither sets route has either file**. Labels drift: sets inherits "Loading deployments" if the parent boundary applies.
- **Tabs:** `ReleasesTabs` is on all five top-level routes; the detail has none (fine). Ordering under-weights Queue; `pendingApprovals` is dead (`queue/page.tsx:78,135` passes `undefined`).
- **Reachability:** 3 of 5 views are in the rail/palette; queue and sets are tab-only — the one place a console "no page reachable only through a sidebar entry that duplicates another" principle is inverted.
- **Status vocabulary:** the ledger uses `DeploymentStatusMark`; the detail's queue panel has a local tone map (`[releaseId]/page.tsx:92-114`); sets use a local word table (`release-set-models.ts:40-60`). Three renderings of the same states.
- **Time/duration:** ledger and detail use `Time`/`Duration`; sets show `Time` only, never duration; insights shows UTC absolute hours with no window anchor.
- **Empty vs unread:** every page invents its own policy — queue collapses unread to empty, previews says "No previews yet" over `projectsUnread`, sets renders the banner *instead of* rows, insights distinguishes `totals === null` correctly, the ledger distinguishes `notChecked` correctly. The contract already has the vocabulary (`notChecked`); the screens do not apply it uniformly.
- **Destructive acts:** all use `ConfirmDialog` with a consequence sentence; cancel/rollback reasons are optional. The console contract's `DecisionDialog` `level: 'typed'`/`blockedReason` is not used anywhere in the area; break-glass in particular deserves a typed tier.
- **Links onward:** internally, the detail links only to the filtered ledger and `/access/invitations`; no link to the service page, audit trail, incidents/on-call, or the queue job. Rows in sets link only to the release (`Open deployment`). Previews do not link the host.
- **Duplication:** cancel/retry live in the ledger row and the detail header but not the queue page; rollback lives in the ledger row action (as an anchor), the detail dialog and the set dialog; preview extend/destroy in three places.

---

## 7. What genuinely works

- The contract's `notChecked` convention is honored where it matters most: the ledger separates a failed name search from "no matches", the detail opens when approval/rollback reads fail, and the queue names unread sources. This is the right primitive; the gaps above are screens that skip it.
- The detail's data layer is unusually complete: phases, canary, verification, security scan, auto-rollback, comparison, rollback history, diagnosis with evidence, log streaming with a cursor, and a bounded download.
- Cancel/retry affordances come from the server (`canCancel`/`canRetry`), not from status guesswork.
- The promotion gate is the model for capability gating: fail-closed, server-resolved, with a visible reason (`domains/insights/promotion-gate.ts:33-48`).
- The queue contract refuses to estimate counts from a window (`counts.waiting`/`blocked` are `null` when the page was cut) and the BFF implements the distinction.
- Release sets are a real backend primitive: dependency-closure planning, wave persistence, progress counting and per-member status, with honest `partial`.
- Release previews destroy requires `confirm: true` at the fleet boundary; the BFF states it and the page asks first.

---

## 8. Unverified

- Whether the runtime accepts `targetDeploymentId === id` end-to-end for redeploy; the state machine allows success→success, but it was not executed.
- Whether the deployment route reconciler prunes the internal `accessUrl` for older releases (it reconciles the newest 100 successes, `platform-routes-source.service.ts:558-561`), which would 404 deep links.
- Whether the oRPC SSE link resumes with `Last-Event-ID`; the client never sends `afterId`, so the BFF's cursor path may be dead in practice.
- Whether a project-scoped viewer gets 404 or 403 from `releases.get`; that decides whether the current "No deployment with this id" copy is honest for denials.
- Whether the queue worker re-checks write access for dependency members of a release set (only the requested services and the cascade root are checked in the traced layers).
- Whether `isActive=false` is ever set for a non-destroy reason (only `deactivateById`/`deactivateByFullDomain` were traced; the TTL cleanup path was not followed to its destroy call).
- Whether identity and runtime share one database in every deployment (both import the same schema module; topology not verified).
- Whether the runtime runs more than one worker replica, which decides whether the global concurrency cap is cluster-wide.
- Actual usage of the sets tab and of the `?project=` preview filter; no telemetry or external caller was found.
- Responsive/mobile and keyboard behavior was inferred from classes and components, not exercised; no page-level e2e test for these routes was found.
- All findings are static HEAD analysis; no app, build or test was run.
