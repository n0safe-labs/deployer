# P01 — Home, Infrastructure, Platform health, Notifications

Read-only page audit. Baseline `git show HEAD:` at `6f3cab88b` (`rewrite-v3`), plus the
current working tree where noted. No product code was edited; no tests or builds were
run. Other agents were editing the tree concurrently, so every line number below refers
to the **committed** blob at `6f3cab88b` unless it says otherwise.

| | |
|---|---|
| Routes | `/`, `/infrastructure`, `/platform-health`, `/notifications` |
| Baseline | `6f3cab88b` — owned paths byte-identical at `HEAD` through `c8f415ffe` and `eabe7d719` (`git diff` empty) |
| Method | three parallel read-only `explore` workers, then independent re-check of every P0/P1 claim by the manager |
| Priority | P0 broken/security/data-loss · P1 major missing · P2 UX · P3 polish |

Path aliases used in evidence cells:

- `D/` = `apps/dashboard/src/`
- `BFF/` = `apps/api/tier/bff/src/`
- `CT/` = `packages/contracts/`

**Verification.** The manager independently re-read every P0, every `/` and
`/platform-health` P1, and the infrastructure P0/P1 rows. P2/P3 rows — and the few
marked **(worker trace)** — come from the workers' traces and were not all re-read;
treat their line numbers as pointers, not as confirmed quotes.

---

## Verdict summary

| Route | Verdict | Priority | One line |
|---|---|---|---|
| `/` | **KEEP / ENHANCE** | P0 | A genuine operator home, but its highest-severity row is a no-op link and three of five panels are read-only copies of other routes. |
| `/infrastructure` | **REMOVE (merge)** | P1 | A second, weaker copy of `/groups/:id?tab=graph`; its unique findings panel is derived from data this graph never carries. |
| `/platform-health` | **ENHANCE (deep)** | P1 | Right shell, wrong payload: the page contradicts its own verdict and every per-service link is unreachable. |
| `/notifications` | **REMOVE** | P2 | An orphan 307 alias with zero inbound links; the redirect target is real and complete. |

---

## `/` — Board (overview)

**Purpose / IA.** This is the product's home by design (`D/lib/nav.ts:56-63`, `apps/dashboard/DESIGN.md`
"a departure board"), and it is the only screen that answers "what is moving and what
needs me" in one read. Keep the route and the name. The problems are composition, not
concept: the same data is re-rendered from `/releases`, `/inbox` and `/fleet` with fewer
controls, and two of the five panels are computed from data that cannot support them.

| Route | Verdict | Pri | Evidence | Concrete change |
|---|---|---|---|---|
| `/` | ENHANCE | **P0** | `BFF/modules/attention/derive-attention-items.ts:132` emits `href: '/dashboard/operations?type=approval'`; `BFF/modules/dashboard-routes.ts:9-31` has no `/dashboard/operations` prefix and falls through to `return '/'`; `BFF/modules/board/services/board.service.ts:94` maps every item through it; `D/app/(app)/page.tsx:76` renders `href={item.to}` | The highest-severity row ("Approve …", kind `approval`) reloads the Board. Carry `approvalId` on the board contract and map approvals to `/inbox?approval=<id>` exactly as `BFF/modules/inbox/inbox-items.ts:24-31` already does — or add the `/dashboard/operations` mapping. |
| `/` | REBUILD | **P1** | `D/domains/insights/model.ts:50` keys buckets by `point.at.slice(0, 10)`; `apps/api/tier/identity/src/modules/analytics/domain/analytics.entity.ts:104-128` anchors buckets at `now - window` with `Math.floor(windowMs / bucketMs)`, i.e. not UTC midnight; `D/domains/insights/components/release-activity-panel.tsx:126` labels the last column `Today` unconditionally | Bars are shifted one calendar day at most hours of the day and the last column is always empty. Align BFF buckets to UTC midnight, or key by bucket end and render the actual day labels. |
| `/` | REBUILD | **P1** | `D/domains/insights/model.ts:63-70` derives `succeeded = round(total × successRate / 100)`; `apps/api/tier/identity/src/modules/analytics/services/analytics.service.ts:824-838` computes **one window-wide** `windowSuccessRate` and assigns it to **every** non-empty bucket; `BFF/modules/releases/services/release-insights.service.ts:96-104` copies it through | The 14-day chart paints the same success ratio on every day, so a single failed run can make several green days. Add per-bucket `succeeded`/`failed`/`open` to the series contract, or drop the split and show totals only. |
| `/` | ENHANCE | **P1** | `BFF/modules/board/services/board.service.ts:88-97` maps only `queue?.items`; `BFF/modules/attention/services/attention.service.ts:202-206` also returns `sections`; the inbox consumes them at `BFF/modules/inbox/services/inbox.service.ts:125-130` | A failed approvals/nodes source silently shrinks "Needs you" instead of saying "not checked". Add `needsYouNotChecked` (or `notCheckedDetails`) to the board payload and render `NotChecked`. |
| `/` | ENHANCE | **P1** | `D/app/(app)/page.tsx:183-186` requires `notChecked.includes('nodes') && notChecked.includes('engine')`; `BFF/modules/fleet/services/fleet.service.ts:119-125` reads them as independent optional legs | A nodes-only failure is treated as fresh and each node renders `No sample` as if the machine reported nothing. Use OR and label the missing source. |
| `/` | ENHANCE | **P1** | `D/app/(app)/page.tsx:158-168,236` reports staleness only from `query.isError`; `D/domains/board/hooks.ts:17-21` sets no `refetchInterval`; `D/components/providers.tsx:97-98` uses `staleTime: 10_000`, `refetchOnWindowFocus: true` | A wallboard left open legitimately says "Updated 3 hours ago" in normal colour. Use `dataUpdatedAt` plus an age threshold, and a 30–60s poll on the home route. |
| `/` | ENHANCE | **P1** | `D/domains/insights/components/setup-checklist.tsx:41-49` requires **both** `github` and `gitlab` in `notChecked` (AND) and counts only `githubApps + gitlabAccounts`; `CT/bff/modules/integrations.ts:124-132` exposes `giteaAccounts`; `BFF/modules/integrations/services/git-providers.service.ts:57-77` fills it | A Gitea-only user is told "Connect a git provider" forever. Count Gitea, use per-source unread, and add dismiss/skip (see P2 below). |
| `/` | ENHANCE | **P1** | `D/app/(app)/releases/_components/new-release-sheet.tsx:203` (preview mutation), `:394-415` (explicit Preview button), `:436-501` (renders `preview.data` verdicts); `form.reset()` at `:193` does not reset `preview` | A preview taken for staging (approval/freeze/scan verdicts) stays on screen after the target, image or branch changes. `preview.reset()` on every input change, or bind the verdicts to a snapshot hash of the inputs. |
| `/` | ENHANCE | **P2** | `D/domains/releases/hooks.ts:20-23` — only `useTriggerRelease` uses `STARTED` (with `orpc.board.key()`); cancel/retry/rollback/canary/promote use `ALL = [orpc.releases.key()]` | Cancelling or retrying a run changes "Rolling out" but does not invalidate the Board. Add `board.key()` to `ALL`. |
| `/` | ENHANCE | **P2** | `D/app/(app)/page.tsx:179-182` refetches only board + fleet; the page also reads insights activity (`:322`), git providers and groups (`setup-checklist.tsx:35-36`) | Header Refresh refreshes 2 of 5 sources. Invalidate all of them, or drop the global button and rely on per-panel retries. |
| `/` | ENHANCE | **P2** | `D/app/(app)/page.tsx:219-226` renders "New deployment" unconditionally; `D/domains/access/hooks.ts:221-229` already exposes capabilities; the sheet surfaces only `errorMessage(trigger.error)` at `new-release-sheet.tsx:232` | Gate with `deployment:create`; show a typed 403 as a permission sentence, not as an outage with a futile retry. |
| `/` | ENHANCE | **P2** | `CT/bff/modules/board.ts:67-78` — `total` is documented as "Every release ever started (not only finished ones)"; `BFF/modules/board/services/board.service.ts:85-86`; the page renders "8 of 41 deployments" at `D/app/(app)/page.tsx:289-293` | The label compares finished rows to all-time starts. Rename to "8 newest finished of 41 started", or split `totalStarted` / `totalFinished`. |
| `/` | ENHANCE | **P2** | `BFF/modules/board/services/board.service.ts:88-97` returns the whole queue; `attention.service.ts:185-205` applies no cap; `/inbox` paginates 20/page (`D/app/(app)/inbox/page.tsx:58-59,97-98`) | Hundreds of open rows can render inside a 380px column. Cap at ~5 plus "Open inbox (N)", or paginate. |
| `/` | ENHANCE | **P2** | `D/app/(app)/page.tsx:30-31` collapses rows to 2 columns below `sm`; `:42-48` hide environment and time; `:240` the two-column layout starts at `xl`; the "Needs you" column is last in DOM (`:325-368`) | On a tablet the urgent queue comes after checklist, rolling, just-left and the chart; on a phone, environment and time vanish entirely. Put "Needs you" first below `xl` and keep env/time as a second line. |
| `/` | ENHANCE | **P2** | `D/app/(app)/page.tsx:71-95` renders title/detail/severity only; `CT/bff/modules/board.ts:46-64` drops `approvalId`, `fingerprint`, `quietable`, `owner`; the inbox model already has kind words, a "New" badge and actions (`D/app/(app)/inbox/_components/inbox-model.ts:46-71`, `inbox/page.tsx:203-205`) | "Needs you" is an inbox with the controls removed. Reuse the inbox row model (kind, New, snooze/dismiss/approve) or link each row to the owning screen. |
| `/` | ENHANCE | **P2** | `D/app/(app)/page.tsx:231-238` renders the headline only when **both** legs are readable; `:193-196` define the two unread flags | One failed source blanks the count of the healthy one. Render the known number and "not checked" for the other. |
| `/` | ENHANCE | **P2** | `BFF/modules/board/services/board.service.ts:19-24,79` puts `awaiting_approval` in `IN_FLIGHT` and in `rollingOut`; the same release is also an approval row from `derive-attention-items.ts:121-138`; the panel says "Rolling out … now" (`page.tsx:252-257`) | Awaiting-approval is not rolling. Split "Waiting on approval" out, or rename to "In flight". |
| `/` | ENHANCE | **P2** | `D/app/(app)/page.tsx:28` imports `./releases/_components/new-release-sheet`, a route-private file also imported by `releases/page.tsx:52` and `services/[serviceId]/page.tsx:43` | Move to `D/domains/releases/components/` and `next/dynamic` it so the home bundle does not carry compose/topology code. |
| `/` | ENHANCE | **P2** | `CT/bff/modules/board.ts:7` advertises "in ONE round trip", but the page fires `/board`, `/fleet/overview`, `/releases/insights`, `/integrations/gitProviders` and `/projects/list` plus the shell's group tree | Either fold checklist/cluster facts into the board payload or defer the checklist read until its panel is visible. |
| `/` | ENHANCE | **P2** | `D/app/(app)/page.tsx:360-367` passes only `fleet.data.nodes`; `CT/bff/modules/fleet.ts:140-148` also carries `cluster`, `pendingAdmissions`, `generatedAt`; `/fleet` surfaces cluster alerts at `fleet/page.tsx:126-155` | The home hides pending admissions and cluster risk that `/fleet` considers urgent. Add a one-line strip. |
| `/` | ENHANCE | **P2** | `D/app/(app)/page.tsx:263-266,306-309,345` pass only `what` + `onRetry`; `packages/ui/src/dashboard/feedback/read-error.tsx:13-35` supports `status`/`code`; `D/components/providers.tsx:71-91` redirects 401/gateway but not 403 | A permission denial is rendered as an API outage. Pass `status`/`code` and say "you do not have permission". |
| `/` | ENHANCE | **P2** | `D/domains/insights/components/setup-checklist.tsx:52-81` hardcodes three steps; `:83` hides the block only when all three are done; there is no skip/dismiss, although the provider hint at `:55` says "Skip it if you only deploy container images" | An image-only or gitless user is stuck at "1 of 3 done" forever. Add dismiss/skip and persist it, or drop the checklist from the home. |
| `/` | ENHANCE | **P3** | `D/app/(app)/page.tsx:243-247` passes `rollingOut.length + recent.total` as `releasesTotal`; `recent.total` already includes in-flight runs (`CT/bff/modules/board.ts:71`) | Double-counted prop; only used as a boolean today, but it is fabricated arithmetic. Pass `recent.total` or a boolean. |
| `/` | ENHANCE | **P3** | `D/app/(app)/page.tsx:187-189` `startRelease` only opens the sheet; `:221-223` inlines the same setter; the primary action is second in `actions` (`:211-228`) while `packages/ui/src/dashboard/layout/page-frame.tsx:41-43` says the primary action goes first | Rename to `openNewRelease`; call it from the primary button; put "New deployment" first. |
| `/` | ENHANCE | **P3** | `D/app/(app)/page.tsx:207-229` has no `description`; `/fleet:108`, `/releases:292`, `/inbox:142` do; `D/app/layout.tsx:28-31` only sets the global "Deployer" title | Reuse the nav description ("What is rolling out and what needs you") and export a route title. No breadcrumbs on any of the four audited routes. |
| `/` | ENHANCE | **P3** | `setup-checklist.tsx:38` returns `null` while loading | The first block pops in and shifts the board. Render a same-height skeleton. |
| `/` | ENHANCE | **P3** | `D/app/(app)/page.tsx:124-142` has one live region; `release-activity-panel.tsx:81-117` exposes per-bar values only via `title` | Chart has no keyboard/table alternative and is invisible to screen readers. Add a `<table>`/sr-only summary, and do not repeat the same sentence in `figcaption` (`:143`). |
| `/` | ENHANCE | **P3** | `resources-panel.tsx:73-76` slices a risk-sorted list; `:84-91` always renders "All nodes"; the page passes `limit={4}` (`page.tsx:365-366`) with no "4 of 12" | Say "4 of 12" and hide "All nodes" when everything is already shown. |
| `/` | ENHANCE | **P3** | `D/domains/insights/components/resources-panel.tsx` renders no as-of time, although `fleetOverviewSchema` carries `generatedAt` (`CT/bff/modules/fleet.ts:140-147`); `:105-109` correctly says history is fleet-wide-absent and points at the node page | The "Resources" numbers have no timestamp, so a stale overview looks live. Render `fleet.data.generatedAt` as the panel's as-of line. |
| `/` | ENHANCE | **P3** | `BFF/modules/board/board.module.ts:42` and `BFF/modules/inbox/inbox.module.ts:41` each provide `AttentionService.live`; `attention.service.ts:76` keeps an in-memory first-seen map | Board and Inbox can disagree on the age of the same edge/mesh row. Share one provider or move `firstSeenAt` to storage. |
| `/` | ENHANCE | **P3** | `D/app/(app)/page.tsx:98-103` still describes the headline as a "loud line … sign size", contradicted by `:119-120` | Delete the stale docstring. |

---

## `/infrastructure`

**Purpose / IA.** As built, this is a second graph screen. `/groups/:id?tab=graph`
(`D/domains/tree/components/group-view.tsx:87,627`) renders the **same** `InfraCanvas`
(`D/domains/tree/components/graph/group-graph.tsx:66,288`) from the **same**
`useTreeInfraGraph`, with per-group stored view state (`graph-model.ts:58`) and a proper
"Add a service" empty state. `/infrastructure` adds a global scope, a findings panel and
an events rail. The findings are derived from data this graph never carries, and the
events feed is hardcoded empty. Net: the duplicate is the page, not the group tab.

`apps/dashboard/DESIGN.md` ("No page is reachable only through a sidebar entry that
duplicates another") is directly violated by `D/lib/nav.ts:72-78`.

| Route | Verdict | Pri | Evidence | Concrete change |
|---|---|---|---|---|
| `/infrastructure` | REMOVE | **P0** | `D/domains/infra/tree.ts:118-121` returns `'idle'` when `topology === undefined`; `D/domains/infra/components/view-model.ts:189` renders `idle` as **"Stopped"**; `D/domains/topology/store.ts:241` hardcodes `active: true`; `D/domains/topology/seed.ts:183-184` sets `healthy = service.active ? replicas : 0` | Missing telemetry is presented as "Stopped" and every shipped service as healthy. On a fresh browser (`use-tree-graph.ts:51-52` has no topology) the whole map reads as stopped. Read `services.catalog` health (contract exists at `CT/bff/modules/services.ts:888-922`) or render "Not checked". Never label unread data "Stopped". |
| `/infrastructure` | REBUILD | **P1** | `D/domains/infra/findings.ts` implements 11 rules; the four env-kind rules (`:47-99`) need `envKind`, and the domain/preview/tool rules need node kinds this graph never builds; `D/domains/infra/tree.ts:168-176` sets `envKind: null`, `previewId: null` on every service, and `:399-412,477-484` join `binds` edges only to service nodes; `findings.ts:150-161` flags every `idle` service as "A service is not deployed" | Eight of eleven rules cannot fire, yet the panel shows a count as if diagnostics ran — and it actively reports "not deployed" for services whose topology was merely never read. Either feed it `envKind`/preview/domain data from the backend, or hide the panel and its count. |
| `/infrastructure` | REMOVE | **P1** | `D/domains/infra/tree.ts:487` returns `events: []`; `D/domains/infra/components/event-rail.tsx:97-104,140-148`; `infra-side-panel.tsx:399-400,550-554` still render the tab and the copy "Deployments and previews show up here" | Delete the Events tab/rail until a node-scoped event feed exists. A permanently empty tab teaches operators the panel is broken. |
| `/infrastructure` | ENHANCE | **P1** | `D/app/(app)/infrastructure/page.tsx:140` `const notChecked: string[] = []`, making the banner at `:376-378` unreachable; `packages/ui/src/dashboard/feedback/not-checked.tsx:52` exists exactly to avoid reading absence as zero | The page never says that topology, domains, previews or events were not read. Populate the sources or show a partial-data banner. |
| `/infrastructure` | ENHANCE | **P1** | `D/domains/infra/components/view-model.ts:30-34` `CONTAINER_KINDS` omits `'group'`; `infra-side-panel.tsx:214-221` then treats a group as a leaf and `:410-415` prints "No links."; `:231-237` suppresses container blast radius | Selecting any subgroup shows an empty Impact tab and "No links". Add `'group'` to `CONTAINER_KINDS`. |
| `/infrastructure` | REMOVE | **P1** | `D/domains/tree/components/graph/group-graph.tsx:66,288` uses the same hook and canvas; `group-view.tsx:87,627` already exposes it as a tab; inbound links are only `D/components/graph-link.tsx:22` (with `?focus=`), `D/app/(app)/shared/page.tsx:217` and the rail `D/lib/nav.ts:73,247` | Merge: move the findings list + inspector into the group Graph tab, drop the primary nav item, keep `/infrastructure` as a server-component redirect that translates `?focus=` to the root group graph (or repoint `graph-link`). **If the org wants an org-wide map instead, the verdict becomes REBUILD — but that needs the backend reads below, not a UI pass.** |
| `/infrastructure` | ENHANCE | **P1** | `D/domains/infra/components/infra-canvas.tsx:542-548,1007,1100` — exactly one node has `tabIndex=0`; `:908-930` handles Enter/Space/Left/Right but never moves between nodes; `:368-383` pans to a focus request without calling `.focus()` | Keyboard users can reach one card and cannot traverse the graph. Add roving arrow-key focus, Escape to clear, and move DOM focus on selection/focus requests. |
| `/infrastructure` | ENHANCE | **P1** | `D/app/(app)/infrastructure/page.tsx:325-342` handles only `realProjectCount === 0`; an org with a root and zero services renders one "Company" card; `group-graph.tsx:246-260` already has the correct empty state | Reuse the group-graph "Add a service" empty state when `tree.services.length === 0`. |
| `/infrastructure` | ENHANCE | **P2** | `D/app/(app)/infrastructure/page.tsx:105-120` reads URL state only in `useState` initializers; only `state.focus` is watched (`:243-252`); `D/lib/use-url-state.ts:48-57` recomputes state every render | `?view=`, `?panel=`, `?q=`, `?sel=`, `?hideEnv=` do nothing while mounted. Drive the controls from `state` (with a loop guard). |
| `/infrastructure` | ENHANCE | **P2** | `D/app/(app)/infrastructure/page.tsx:165-185` always writes `focus: ''` after 300 ms; the race is admitted at `:238-241`; `pendingFocus` only protects the current mount | A shared deep link loses its target if the page reloads before the graph resolves. Keep `focus` until consumed, and say "target not found" when it cannot be revealed. |
| `/infrastructure` | ENHANCE | **P2** | `D/app/(app)/infrastructure/page.tsx:70-95,148-162`; the key is global `infra:expanded`, and search auto-expansion (`:257-273`) is persisted | Hidden view state: a second tab or a deep link gets a different map, and one search permanently expands the reloaded map. Scope the key per root/user and do not persist search expansion. |
| `/infrastructure` | ENHANCE | **P2** | `D/domains/infra/components/infra-toolbar.tsx:166-193`; `D/domains/infra/tree.ts:215` (`external: false`, and no external/preview nodes are ever built at `:168-176`); `expand.ts:113-120` | "Show previews" and "Show external" are no-ops; "Show platform" reveals an empty reserved group; `filters.kinds` has no UI (`types.ts:343-351`). Remove or implement. |
| `/infrastructure` | ENHANCE | **P2** | `infra-toolbar.tsx:119-126` labels the field "Search by name or address"; `D/domains/infra/expand.ts:124-131` matches only `label + sublabel`, and `tree.ts:332-335` puts counts in the sublabel | Addresses/paths/ports are not searchable although the placeholder promises them. Search `meta.Path` or relabel. |
| `/infrastructure` | ENHANCE | **P2** | `D/domains/infra/tree.ts:288` emits `href: /groups/${path}?view=network`; `group-view.tsx:297` reads `params.get('tab')` | The Boundary node's "Open" lands on Contents. Use `?tab=network`. |
| `/infrastructure` | ENHANCE | **P2** | `D/app/(app)/infrastructure/page.tsx:201-236` re-enables only scope/env toggles; `expand.ts:124-148` also filters by `query` and `onlyCrossings` | Clicking a finding while searching or "Only crossings" leaves the target undrawn with no message. Clear the conflicting filters in `focusNode` or explain the hide. |
| `/infrastructure` | ENHANCE | **P2** | `D/app/(app)/infrastructure/page.tsx:428` `height="70dvh"`; `:444-446` the aside is `lg:h-[70dvh]` and auto-height below; `infra-canvas.tsx:556-565` `touch-none` | On a phone the map swallows vertical scroll and the details panel is below the fold, so selecting a node gives no visible feedback. Shorten the mobile map, scroll to the panel, or allow page scroll. |
| `/infrastructure` | ENHANCE | **P2** | `D/domains/topology/store.ts:70-92` reads localStorage once at store creation; `D/domains/infra/tree.ts:349,431` trust it indefinitely; the page only handles `tree.isError` (`:312-321`) | Components can be months old with no timestamp, and a failed background tree refetch is invisible. Show source + last read; treat topology as a cache. |
| `/infrastructure` | ENHANCE | **P2** | `D/domains/infra/tree.ts:196-200` `crossProject` compares `groupPath`; `:482` passes boundary difference as `crossing`; `findings.ts:85-98` says "another project" | Any cross-group binding is reported as cross-project. Compare project ids and rename the finding. |
| `/infrastructure` | ENHANCE | **P2** | `D/domains/infra/tree.ts:461-462` binds edges to service nodes only; `query.ts:58-68` adds containment only component→parent; `infra-side-panel.tsx:223-229` | Selecting `service@staging` says "Nothing depends on this" even when the service is consumed. Project service edges onto instances, or hide per-instance Impact. |
| `/infrastructure` | ENHANCE | **P2** | `D/domains/infra/findings.ts:163-195` calls `blastRadius` per fault/idle node; `query.ts:41-70` rebuilds adjacency per call | O(nodes × (nodes+edges)) on the main thread, worst exactly when everything is `idle`. Build adjacency once / memoize. (worker trace) |
| `/infrastructure` | ENHANCE | **P3** | `D/app/(app)/infrastructure/page.tsx:137,295` — `!graph` can only happen while `!ready`, already returned as a skeleton; `:323` `if (!graph) return null` | Unreachable guard that would render a header-less blank page. Delete it or render `ReadError`. |
| `/infrastructure` | ENHANCE | **P3** | `D/app/(app)/infrastructure/page.tsx:122` seeds `defaultExpansion(undefined)` = `{ORG_ID}` (`view-model.ts:83-85`), where `ORG_ID` is a legacy snapshot id (`build.ts:138`), then replaces it at `:154` | First frame is collapsed, then the root opens. Initialise once the root id is known. |
| `/infrastructure` | ENHANCE | **P3** | `D/app/(app)/infrastructure/page.tsx:317` says "your projects"; the retry (`tree/store.ts:269`) only refetches the tree, not topology/events | Call it "the group tree"; a retry can leave a partial graph partial. |
| `/infrastructure` | ENHANCE | **P3** | `D/domains/infra/components/infra-service-inspector.tsx:177-227` renders Rename/Pause/Delete unconditionally; the role vocabulary includes `viewer` (`D/domains/tree/components/access/types.ts:42`); no capability read exists in `D/domains/infra` | A viewer sees destructive actions and learns only from a 403. Gate writes with the effective group role. |
| `/infrastructure` | ENHANCE | **P3** | `infra-canvas.tsx:169,296` keep `dim` and pan/zoom locally; `:350-357` refits whenever the graph object identity changes | Any tree/topology save resets zoom and view toggles. Preserve the viewport; refit only on mount or explicit Fit. |
| `/infrastructure` | **KEEP** | P3 | `infra-service-inspector.tsx:88-98,128-164`; `infra-group-actions.tsx:75-99`; `D/domains/tree/store.ts:280-301` | Rename/Pause/Resume/Delete/Add service/Add group/Open all reach real APIs. Keep this behaviour through any merge. |

---

## `/platform-health`

**Purpose / IA.** The route answers a real question — "is this deployment well?" — and its
shell (verdict, counts, subsystem rows, evidence) is the right shape. The payload is the
problem: the BFF composes required services only, while the client judges every row as
required, and the three synthetic subsystems (ingress, engine, artifacts) are unprobed or
empty. The page's own claim at `page.tsx:49` ("the platform's answer, not this screen's
opinion") is false in two places (`serviceState`, `ingressState`).

| Route | Verdict | Pri | Evidence | Concrete change |
|---|---|---|---|---|
| `/platform-health` | ENHANCE | **P1** | `D/domains/platform-metrics/platform-health.model.ts:94-99` marks a service `unreachable` when `latencyMs === undefined`; `BFF/modules/health/services/platform-health.service.ts:20,94-101` excludes `OPTIONAL_SERVICES` (node-agent) from the verdict; the page counts rows at `platform-health/page.tsx:43` | Node-agent down + everything required healthy renders **"This deployment is healthy"** above a red `Unreachable` row and `Unreachable 1`. Send `required`/`optional` per service and exclude optional rows from counts, or label them "not part of the verdict". |
| `/platform-health` | ENHANCE | **P1** | `platform-health.model.ts:113-119` returns `healthy` when either ingress URL is non-null — that is configuration, not reachability; `platform-health.service.ts:103-114` always sends `edge: null` and the payload's URLs are env vars | The row says "Healthy … via no edge reported" while nothing was probed. BFF must compute ingress reachability, or the row must say "Configured". |
| `/platform-health` | ENHANCE | **P1** | `platform-health.service.ts:41-48` probes `${url}/health/ready` where `url = http://svc-<name>:<port>` (`packages/config/env/src/services.ts:75-77`); the payload returns that base `url`; `platform-health/page.tsx:194-218` labels any non-`/` href "Probe" and opens it in a new tab | Every service link is a browser-unresolvable Docker hostname at the wrong path. Return a dashboard href (e.g. `/services/<id>`) from the BFF, or render the address as copyable text labelled "Internal address". |
| `/platform-health` | ENHANCE | **P1** | `platform-health.model.ts:186` emits `href: '/fleet/nodes'` for the engine row; there is no `fleet/nodes/page.tsx` (only `fleet/nodes/[nodeId]/page.tsx`); the same href appears at `D/app/(app)/metrics/page.tsx:366` and is asserted by `D/domains/platform-metrics/model.spec.ts:23` | The engine "Open" 404s, and a test locks the 404 in. Repoint to `/fleet` (or `/fleet/containers`). |
| `/platform-health` | ENHANCE | **P1** | `platform-health.service.ts:91-101` — `required.every(...)` is vacuously true for an empty list, and `reachable` includes optional services, so all required down + node-agent up yields `degraded` | Empty required set reads healthy; a total outage can read degraded. Use `reachableRequired` and handle `required.length === 0` explicitly. |
| `/platform-health` | ENHANCE | **P2** | `platform-health/page.tsx:160-168` can never render its empty state because `platformSubsystems` always appends ingress/engine/artifacts (`platform-health.model.ts:166-195`); the panel meta says "N reported" and the copy says every row comes from the roll-up | A `services: []` payload shows a green verdict with "Unknown 3", and three rows' labels/hrefs are authored in the client. Test `services.length === 0`; keep synthetic rows out of the reported count. |
| `/platform-health` | ENHANCE | **P2** | `platform-health/page.tsx:79` replaces the whole page with `ReadError` on a refetch error even though `hooks.ts:32` uses `keepPreviousData`; `generatedAt` has no age warning; `convergedAt` is hardcoded `null` (`platform-health.service.ts:120`) so the clause at `page.tsx:56-63` is dead | Keep the last verdict and mark it stale, as the Board does (`page.tsx:157-166`). Delete the converged clause until the BFF populates it. |
| `/platform-health` | ENHANCE | **P2** | `platform-health/page.tsx:104-118` has no `aria-live`; `:194-218` names ten links only "Open"/"Probe"; external links do not announce a new tab | Refresh changes are silent to screen readers and the links are indistinguishable out of context. Add `aria-live="polite"` and sr-only subsystem names. |
| `/platform-health` | ENHANCE | **P2** | `BFF/modules/health/controllers/platform-health.controller.ts:30-35` is `publicAccess()`; `D/lib/nav.ts:165-171` files it under ADMIN; the rail renders ADMIN for every signed-in user (`rail.tsx:95-102`) and `AuthGate` only checks a session | There is no denied state in either direction: everyone sees "admin" navigation, and the endpoint is public by design. Either gate the nav item by capability or move it out of ADMIN. |
| `/platform-health` | ENHANCE | **P2** | `platform-health.service.ts:124-127` reports `local` only when `DEPLOYER_ENV === 'local'`, and no producer in this tree passes that to the BFF | The mode badge asserts "Production" from a fallback. Pass the value or drop the badge. (worker trace) |
| `/platform-health` | ENHANCE | **P2** | `D/domains/platform-metrics/model.ts:37-44` routes `slo-budget-exhausted` and `slo-burn-rate` to `/platform-health`; SLO content lives on `/metrics` (`D/app/(app)/metrics/page.tsx:225-252`) | Operators following an SLO alert land on a page with no SLOs. Repoint both to `/metrics`. |
| `/platform-health` | ENHANCE | **P3** | `platform-health/page.tsx:49,225-231` addresses the engineer ("not this screen's opinion", "a 401 fails exactly when it is needed"); `D/lib/nav.ts:169-170` promises "engine and artifacts", both always unknown | Rewrite for operators and stop promising data the payload never carries. |
| `/platform-health` | ENHANCE | **P3** | `CT/bff/modules/platform-health.ts:38` declares `url: z.string()`; `platform-health/page.tsx:194` only checks `startsWith('/')` | `//evil.com` takes the "internal" branch and renders `href="//evil.com"`. Validate with `new URL` + http(s) allowlist at the model boundary. |
| `/platform-health` | ENHANCE | **P3** | `CT/bff/modules/platform-health.ts:44,52` — `attempt` and `edge` are never populated; the list maps with no cap or scroll (`page.tsx:171`) | Remove the dead fields; add a scroll container if the array can grow. |

---

## `/notifications`

**Purpose / IA.** There is no page: a 6-line server component redirects to
`/settings/notifications`, which is a complete, authenticated preferences screen (per-user
form, push devices, channel counts). Nothing in the dashboard or e2e links to
`/notifications` — not the rail, not the palette (`rg` over `D/` and `packages/e2e-dashboard`
returns no hits). The folder's own `loading.tsx`/`error.tsx` can never run because
`redirect()` throws before render.

| Route | Verdict | Pri | Evidence | Concrete change |
|---|---|---|---|---|
| `/notifications` | REMOVE | **P2** | `D/app/(app)/notifications/page.tsx:1-6`; target `D/app/(app)/settings/notifications/page.tsx:84-166` is real and complete; `D/lib/nav.ts:517` is the only reference (palette, deep link) | Delete the route. If bookmark compatibility matters, use a `permanent: true` entry in `apps/dashboard/next.config.ts` `redirects()` instead of a rendering route. |
| `/notifications` | REMOVE | **P3** | Next 16.5.1: `redirect()` in a Server Component is a **307** with `replace` history semantics (no back-button breakage, but an RSC round trip per hit) | Moot once removed. |
| `/notifications` | ENHANCE | **P3** | `D/app/(app)/settings/notifications/_components/client.ts:13-31` builds a second ORPC client with a comment that predates the barrel (`CT/bff/index.ts:137` now wires `notifications`) | Use `orpc.notifications.*` and delete the scoped client. (worker trace) |

---

## Remove or merge

Report-only; nothing below was executed.

1. **Remove `/notifications`.**
   - Delete `D/app/(app)/notifications/` (`page.tsx:1-6`, `loading.tsx`, `error.tsx`).
   - No inbound links to repoint. Optionally add `redirects()` in `apps/dashboard/next.config.ts`.
2. **Merge `/infrastructure` into the group Graph tab.**
   - Remove the rail entry `D/lib/nav.ts:72-78` and the duplicate palette entry `:244-257` (or repoint to `/groups`).
   - Mount the findings panel in `D/domains/tree/components/graph/group-graph.tsx` beside the canvas (`:288`).
   - Replace the page body with a server-component redirect to the root group graph; translate `?focus=` (currently honoured only by `D/app/(app)/infrastructure/page.tsx:241-252`) and verify `GroupGraph` accepts it.
   - Repoint inbound links: `D/components/graph-link.tsx:22`, `D/app/(app)/shared/page.tsx:217`.
   - Keep the inspector/actions (`infra-side-panel.tsx`, `infra-service-inspector.tsx`) — they are real.
   - Delete the Events tab and rail (`infra-side-panel.tsx:399-400,550-554`, `event-rail.tsx`) with the route, unless an event feed lands first.
3. **Repoint two dead links.**
   - SLO alert hrefs `D/domains/platform-metrics/model.ts:39,43` → `/metrics` (add an `id="slos"` anchor).
   - Engine href `D/domains/platform-metrics/platform-health.model.ts:186`, `D/app/(app)/metrics/page.tsx:366`, `D/domains/platform-metrics/model.spec.ts:23` → `/fleet`.
4. **Delete the "Probe" branch** in `D/app/(app)/platform-health/page.tsx:194-218` once the BFF returns a dashboard href.
5. **Delete dead UI branches**: the unreachable subsystem empty state (`platform-health/page.tsx:163-168`), the dead converged clause (`:56-63`), and `if (!graph) return null` (`infrastructure/page.tsx:323`).

---

## Top 10 issues across my pages

1. **Board approval rows are no-ops.** `BFF/modules/attention/derive-attention-items.ts:132` →
   `BFF/modules/dashboard-routes.ts:9-31` → `/`; the board contract
   (`CT/bff/modules/board.ts:46-64`) drops `approvalId`, so `board.service.ts:88-97` cannot do
   what `inbox-items.ts:24-31` does. The most urgent row on the home page reloads the home page.
2. **Infrastructure shows unread telemetry as "Stopped".** `D/domains/infra/tree.ts:118-121`,
   `view-model.ts:189`, plus `topology/store.ts:241` (`active: true`) and `seed.ts:183-184`
   (health inferred). A fresh browser shows every service stopped; findings then reports
   "A service is not deployed" for all of them (`findings.ts:150-161`).
3. **Platform health contradicts itself.** Client marks optional node-agent unreachable
   (`platform-health.model.ts:94-99`) under a server verdict that excludes it
   (`platform-health.service.ts:94-101`), and always-unknown engine/artifacts
   (`service.ts:120-130`) inflate the "Unknown" count on a healthy platform.
4. **Every per-service link on platform-health is unusable.** `platform-health.service.ts:41-48`
   returns `http://svc-<name>:<port>`, rendered as a "Probe" link by `page.tsx:194-218`.
   `config/env/src/services.ts:75-77` shows the host is internal Docker DNS.
5. **The Board activity chart fabricates its per-day split.**
   `analytics.service.ts:824-838` copies one window-wide success rate onto every bucket;
   `D/domains/insights/model.ts:63-70` turns it into per-day succeeded/failed. Buckets are also
   not calendar-aligned (`analytics.entity.ts:104-128` vs `model.ts:50`) while the last column
   is labelled "Today" (`release-activity-panel.tsx:126`).
6. **Infrastructure's findings panel mostly cannot fire, and its count implies it did.**
   `D/domains/infra/findings.ts:47-99` needs `envKind`/preview/domain nodes; `tree.ts:168-176`
   sets `envKind: null` and no such nodes are built.
7. **Infrastructure's Events panel is a permanent empty state.**
   `D/domains/infra/tree.ts:487` returns `events: []`; the tab and rail remain
   (`infra-side-panel.tsx:399-400,550-554`).
8. **Board silently shrinks "Needs you" and under-reports fleet failures.**
   `board.service.ts:88-97` drops `queue.sections` (available at `attention.service.ts:202-206`);
   `page.tsx:183-186` uses AND for `nodes`/`engine` unread.
9. **No capability gate on primary write paths.** Board "New deployment"
   (`page.tsx:219-226`), infra inspector Rename/Pause/Delete
   (`infra-service-inspector.tsx:177-227`), and admin nav (`rail.tsx:95-102`) are shown to every
   signed-in user; denials surface as generic errors (`page.tsx:263-266`).
10. **`/notifications` is an orphan route.** `D/app/(app)/notifications/page.tsx:1-6` with zero
    inbound links; the real screen is `/settings/notifications`.

---

## Backend / contract gaps

| Area | Path | Gap |
|---|---|---|
| Board | `CT/bff/modules/board.ts:36-44` | `releaseSchema` is only id/name/environment/status/createdAt; no service/group name, progress, or `canCancel`/`canRetry` (compare `CT/bff/modules/releases.ts:50-80`). |
| Board | `CT/bff/modules/board.ts:46-64` | `needsYouSchema` drops `approvalId`, `fingerprint`, `owner`, `quietable`, `snoozedUntil` from `attentionItemSchema`/`inboxItemSchema`. |
| Board | `CT/bff/modules/board.ts:67-78` | No `limit`/`offset`/status/environment inputs and a `total` that counts in-flight runs. |
| Board | `BFF/modules/board/services/board.service.ts:24,67` | `WINDOW = 50` newest rows with no status filter; a burst can push a live run out of `rollingOut` while the runtime list only supports one status filter (`CT/runtime/modules/deployment/list.ts:42-45`). |
| Board | `BFF/modules/board/services/board.service.ts:88-97` | Drops `queue.sections`; no per-source `notChecked` for attention. |
| Board | `BFF/modules/dashboard-routes.ts:9-31` | No `/dashboard/operations` mapping (approvals collapse to `/`); `/dashboard/nodes/<id>` collapses to `/fleet`, losing the node id. |
| Board | `CT/bff/modules/releases.ts:1006-1033` | Insight series has only `releases`/`rollbacks`/`successRate`; no per-bucket succeeded/failed and no calendar-day alignment. |
| Board | `CT/bff/modules/fleet.ts:133-147` | `notChecked` names sources but `FleetNode` cannot express which fields are unread, so `cpuUsage: null` is ambiguous. |
| Board | `CT/bff/modules/integrations.ts:124-132` | `bitbucketAccounts` exists but the BFF never fills it (`git-providers.service.ts:57-77`). |
| Infrastructure | (none) | **No infrastructure graph read exists.** `rg "TreeInfraGraph|infraGraph|treeGraph"` over `packages/contracts` and `apps/api` returns nothing; the graph is assembled in the browser from `groups.tree`. |
| Infrastructure | `CT/project/modules/group/index.ts:106-133,196-207` | `groupServiceSchema`/`groupTreeSchema` carry no `active`, replicas, probe health, processes, limits, image, domains, previews, or events. |
| Infrastructure | `CT/bff/modules/services.ts:888-922` | Real service health exists (`serviceCatalogHealthSchema`) but is unused by the graph and capped at 100 ids (`CT/project/modules/service/catalog.ts:28-35`). |
| Infrastructure | `CT/project/modules/group/index.ts:171-177` | `serviceEnvironments` is empty unless explicitly chosen; placement is guessed client-side (`domains/tree/environments.ts:104-114`, `topology/seed.ts:145-163`). |
| Infrastructure | `CT/bff/modules/fleet.ts:1106` | Only Docker swarm events; no deploy/release/incident feed for a node. |
| Platform health | `CT/bff/modules/platform-health.ts:35-45` | No `required`/`optional` per service; `url` is unvalidated `z.string()`; `attempt` and `edge` never populated. |
| Platform health | `BFF/modules/health/services/platform-health.service.ts:103-130` | `edge: null`, `convergedAt: null`, `engine: null`, `artifacts: []` hardcoded; authenticated callers get the same public shape. |
| Platform health | `BFF/modules/health/services/platform-health.service.ts:91-101` | Optional services counted as reachable; empty required set is vacuously healthy. |
| Platform health | `BFF/modules/health/controllers/platform-health.controller.ts:27-40,50-61` | `GET /health/platform` is registered both as ORPC and as a plain probe; one shadows the other and the surface spec dedupes by route key (`apps/api/shared/src/e2e-harness/contract-surface.ts:44-46`). |
| Platform health | `BFF/modules/health/services/platform-health.service.ts:124-127` | `mode` falls back to `production`; nothing in the tree passes `DEPLOYER_ENV` to the BFF. |
| Platform health | `apps/cli/src/commands/client/ops.commands.ts:42` vs `CT/bff/modules/platform-health.ts:106-110` | CLI returns 4 for every non-healthy; the contract documents unreachable → 5. |
| Platform health | `apps/dashboard/src/app/health/route.ts:24,35` | Console `/health` only checks `response.ok` on `/health/platform`, so a degraded platform reads "up". |
| Notifications | — | No gap: the target screen and controller are complete (`settings/notifications/page.tsx`, `notification-settings.controller.ts:24-53`). |

---

## Cross-page consistency

- **Nav size vs the stated IA.** `apps/dashboard/DESIGN.md` plans 7 sections; the rail renders
  12 WORK + 7 ADMIN (`D/lib/nav.ts:56-194`). `/infrastructure`, `/shared`, `/groups` and
  `/services` are four entries over one tree, and `/platform-health` sits beside `/metrics`
  under an ADMIN heading that is not capability-gated.
- **Duplicate go-to keys.** `/templates` and `/logs` both use `key: 'l'` (`nav.ts:97,132`);
  `use-go-to-keys.ts:25-27` documents a stale subset. Add a uniqueness test over `WORK`/`ADMIN`.
- **Titles.** `/` has no `description`, `/infrastructure` and `/platform-health` do; none of the
  four routes passes `breadcrumbs`, although `PageHeader` supports it.
- **Primary-action order.** `packages/ui/src/dashboard/layout/page-frame.tsx:41-43` requires the
  one primary action first; the Board puts Refresh before New deployment (`page.tsx:211-228`).
- **Two status vocabularies.** Infrastructure uses Live/Motion/Fault/Stopped
  (`view-model.ts:184-190`); platform health uses Healthy/Degraded/Unreachable/Unknown
  (`platform-health.model.ts:81-92`). "Stopped" and "Unreachable" describe different things and
  read as the same operator signal.
- **Staleness.** Only the Board has a stale marker (`page.tsx:157-166`); platform-health drops
  the last verdict on refetch error. Neither has an age threshold.
- **Refresh scope.** Both pages have a header Refresh, but neither refreshes everything it
  renders (`page.tsx:179-182`; platform-health has one query, so it is honest there).
- **Dates/numbers** are consistent — both use `<Time>` and `tabular-nums`. No locale drift found.

---

## Could not verify

- Whether runtime `deployment.list` visibility-scopes `recent.total`; the Board's "of N" may be
  caller-scoped rather than platform-wide (worker trace).
- Whether `FleetNode.cpuUsage` is a 0–1 fraction; `insights/model.ts:20-25` assumes so.
- Whether the approval `href` for the Board was intentionally inert as a product decision. The
  contract says the BFF owns route mapping (`board.ts:20-24`), so this is inferred as a bug.
- Which handler wins the duplicate `GET /health/platform` registration (same payload; envelope
  and status could differ).
- Runtime behaviour of two `G L` hotkey definitions in TanStack Hotkeys; the duplicated listing
  is verified from data.
- Whether a compose-dev BFF receives `NEXT_PUBLIC_API_URL`; the "Ingress Healthy locally vs
  Unknown in prod" split is inference.
- Next's back/forward remount behaviour for `/infrastructure`, and whether `GroupGraph` already
  accepts a `?focus=` param. This changes the exact symptom of "URL ignored while mounted" and
  the cost of the merge.
- Whether `groups.tree` can ever return zero groups (`sync` creates a root), so the infinite
  skeleton path (`tree/store.ts:389`, `page.tsx:137`) is theoretical.
- Viewer-role API rejections and their UX; no runtime/API test was run.
- Mobile and focus behaviour on real devices.
- No tests, builds, or app run (read-only audit); `platform-health.model.spec.ts` and
  `model.spec.ts` pass/fail is unverified. There is no e2e coverage for `/infrastructure`
  (`rg /infrastructure` over `packages/e2e-*` returns nothing).

---

## Working-tree divergence

Owned paths were byte-identical to the baseline at every check (`git diff 6f3cab88b HEAD --`
empty for all four routes, `nav.ts`, and `domains/infra`, `domains/tree`, `domains/insights`,
`domains/platform-metrics`). `HEAD` advanced during the audit (`6f3cab88b` → `c8f415ffe` →
`eabe7d719`) with no change to these paths.

Concurrent, in-progress edits relevant to these pages:

- ` M apps/dashboard/src/domains/topology/components/create-service/create-service-sheet.tsx`
  (the Infrastructure "Add service" sheet: `useCreateServiceInGroup` →
  `useCreateServiceWithVolumes`). Line numbers in that file may shift; creation is still
  API-persisted at the baseline.
- `?? apps/dashboard/src/domains/topology/components/create-service/use-create-service-volumes.ts`
- ` M apps/dashboard/src/domains/ingress/hooks.ts`
- Untracked `apps/dashboard/src/domains/topology/{create-volumes.ts,create-volumes.spec.ts}`

No concurrent edit touched the audited page files, `nav.ts`, `platform-health`, or the
`platform-metrics` model.
