# 02 — Command center, element by element

Baseline: `apps/web/src/app/dashboard` as committed in this worktree — `dashboard-view.tsx`
(215 l), `_components/{platform-status 139, attention-queue 137, changed-feed 176,
vitals-panel 152, onboarding-checklist 194, panel 57, quick-actions 37, hint 37}`,
`_utils/{platform-verdict 373, onboarding 64}`, `page.tsx` 85, `layout.tsx` 118.

Settled upstream, cited not reopened: `wave-3/REWORK.md` §1 (Bench Instrument, one lamp per
surface, one owner per fact), §2.2 (`/` = "State now", thesis + queue + stream, one
derivation), §3 (attention has one writer: one `_utils/thesis.ts` projection), §5 (the denial
list); `wave-3/12-command-center.md` §1 10-second contract, §2 anatomy and copy, §3 deletions,
§6 acceptance.

## 1. Scope & method

Enumerated: **25 rendered elements** in render order — 6 shell chrome, 3 header-level blocks,
16 page blocks — plus the 4 route states (`page.tsx` fallback, `error.tsx`, query states,
first-run). 8 blocks own a read; 9 endpoints are prefetched in `page.tsx:53-78` and a 10th
(`getRealTimeMetricsStream`) is opened live in `dashboard-view.tsx:65`.

Counts: 7 `useQuery`-backed hooks on the view (`:59-65`), 4 in the checklist (`:86-91`),
1 in the queue (`attention-queue.tsx:27`), 1 in each shell pill. 2 pure derivations
(`platform-verdict.ts`, `onboarding.ts`). 3 copy dialects for the same state ("checked",
"not checked", "could not be read"). 4 variants walked; 0 of them were designed as such.

## 2. Current state, element by element

| # | Element | Source read | What it says now | True? | Action | Lands where | Verdict |
|---|---|---|---|---|---|---|---|
| E1 | Breadcrumb trail | `navigation.ts` + pathname (`layout.tsx:85`) | `… / Command center` | yes | — | `/` | keep |
| E2 | Skip link | — (`layout.tsx:56-61`) | "Skip to main content" | yes | — | `#main-content` | keep |
| E3 | Node scope select | `useFleetServers` + `useMeshLocalNode` (`layout.tsx:88`) | "All Nodes (Mesh)" / one per node | **no** — nothing on this page consumes node scope | delete here (§2.1) | changes nothing | delete |
| E4 | Control-plane pill | `useClusterSnapshot` | "Control plane: reachable" | yes, but a second reading of the same snapshot the band uses | merge into band evidence | — | merge |
| E5 | Attention bell | `useAttention('open')` | "12 need you" | count yes; duplicates E15's count | keep as the count owner | `/dashboard/operations` | keep |
| E6 | ⌘K trigger | — | "Search" | yes | — | palette | keep |
| E7 | Page header | — (`dashboard-view.tsx:179-184`) | eyebrow "Overview", h1 "Command center", description "The state of the platform, what needs you, and where to go next." | yes, and it is 78 px of chrome before the state (§3 delete) | delete (§12:101) | — | delete |
| E8 | Quick action "Network" | — (`quick-actions.tsx:30-36`) | "Network" | navigation only, third copy of a rail target | delete (§12:100) | `/dashboard/network` | delete |
| E8b | "New project" / "Add a node" | — | 2 buttons | yes | keep, move into first-run band | `/projects`, `/nodes` | keep |
| E9 | Onboarding checklist | github apps, projects(100), ingress, deployments(50) (`:86-91`) | "Finish setting up · 1 of 4 done — steps tick from real resources, not from clicks." | **no** — renders above the state, and reappears on every load after dismissal | delete, fold into first-run (§12:99) | `/admin/providers/code/github`, `/network/dns`, `/projects` | delete |
| E10 | Band level word | derived (`platform-status.tsx:100-107`) | `HEALTHY` / `NEEDS ATTENTION` / `ACTION REQUIRED` / `UNKNOWN` | yes | rewrite: level is the top line, not a label over a headline | — | rewrite |
| E11 | Band icon tile | derived (`:90-97`) | 40 px tinted square + icon | second signal for the same level (§1 rule 2) | delete; keep the dot | — | delete |
| E12 | Band headline | `derivePlatformVerdict` (`platform-verdict.ts:332-353`) | e.g. "3 nodes reporting, nothing flagged"; critical: **the first row's own title** | **no** — critical repeats a queue row; attention counts items it never renders | rewrite as one aggregate sentence | — | rewrite |
| E13 | Band detail | same | "Checked: node heartbeats, cluster control plane, join requests, deployments and reachability." | yes when healthy; "something below" points at nothing when attention | rewrite as `read:` / `not checked:` | — | rewrite |
| E14 | Band evidence + Retry | nodes + `managerCount` (`dashboard-view.tsx:168-175`) | "3/3 live · 1 manager"; Retry only for `unknown` | count yes, duplicated with E12 | keep the figure, drop from headline | refetches nodes only | rewrite |
| E15 | Queue header | `useAttention` (`attention-queue.tsx:36-45`) | "Needs you · 5 of 12 open" | yes | keep; add `?queue=` (§12:47) | — | keep |
| E16 | Queue rows | BFF `attention.list` | row title, detail, "first seen 3 d ago", ↗ | rows yes; **no verb, no owner, no age of the action** | add row verb + capability (§12:126) | `/dashboard/deployments`, `/dashboard/nodes`, `/dashboard/network` — all lists | rewrite |
| E16b | Queue empty / error / footer | same | "Nothing is waiting on a human." / "The attention queue could not be read." / "Not checked: edge, mesh." | **no** in first-run; footer lists sources the band already listed | one vocabulary, band owns the read ledger | — | merge |
| E17 | Stream header | deployments(50) (`changed-feed.tsx:111-124`) | "What changed · 5 newest · All deployments" | **no** — claims a merged stream over deployments only | rename "Recent deployments" (§12:102) | `/dashboard/deployments` | rewrite |
| E18 | Stream rows | deployments(50) + services(100) | service name, env chip, age, status badge | **no** when the service is outside the 100-row window: "Unknown service", unlinked, `opacity-70` | one row = one fact; service name comes from the deployment row | `/dashboard/deployments?project&service` | rewrite |
| E19 | Stream empty / error | — | "No deployments yet … Create a project and deploy a service to get started." | half — on a zero-node platform the action cannot succeed | first-run owns this state | `/projects` | rewrite |
| E20 | Vitals header | — (`vitals-panel.tsx:127-138`) | "Platform · edge · this machine · Analytics" | contradicts itself: "Platform" + "this machine" | delete panel (§12:97) | `/dashboard/analytics` (stale path, §2.2) | delete |
| E21 | Vitals rows | ingress + metrics | "Reachable from: the internet · public lane on", "Mesh: 3 members", "Container CPU: 42%", "Container memory: 61%" | the CPU/memory are one node's, presented on a fleet page | one-liners: `Fleet 3/3 · 1 manager`, `Edge public · healthy` | — | delete |
| E22 | Vitals empty | — | "No platform figures yet." | **no** — shown while the reads are merely pending | — | — | delete |
| E23 | Route error | `RouteError` (`error.tsx:21`) | page-sized error inside the shell | yes (boundary is correct) | keep | reset | keep |

### The four variants, as rendered today

**A — healthy.** Nodes ready/all live, snapshot ok, no admissions, no failed runs, ingress ok.
E12 "3 nodes reporting, nothing flagged" + E14 "3/3 live · 1 manager" (node count twice, one
block), E15 "0 open" + E16 "Nothing is waiting on a human.", stream 5 rows, 4 vitals rows.
Consequence: correct, and the densest it ever gets — 4 panels below an onboarding panel.

**B — critical.** One failed latest deployment: E12 headline **is** that row's title
(`platform-verdict.ts:333-340`) and E16 prints the same failure under a different wording
("last deployment failed" vs the BFF's own title). Two derivations, one fact, 40 px apart.
`?focus=<row>` does not exist, so the deep link the row's ↗ promises lands on a list.

**C — first-run / zero nodes.** `summary.total === 0` → E10 `ACTION REQUIRED`, E12 "No live
nodes reporting", no action button (Retry is `unknown`-only), E9 above it says "1 of 4 done",
E15 "0 open", E16 "Nothing is waiting on a human." — the lie §12:85 forbids — and E19 offers
"Create a project", which cannot deploy without a node. Fourteen elements, zero of which
offers "Join a node" in the first viewport.

**D — degraded / partial read.** Nodes error → E10 `UNKNOWN`, E12 "Platform state
unavailable", E14 hidden (no figure), Retry refetches **nodes only** while three other reads
may also be down. Nodes ok but ingress/admissions/deployments unread → level `attention`,
E12 "3 things need your attention", E13 "…something below is not as it should be" — and
**nothing is below**: `verdict.items` is computed and never rendered (`grep verdict.items`
returns no consumer). The queue below shows the BFF's rows, a different set.

## 3. Target specification

Order, one block per job, nothing above the state (all copy settled in `12-command-center.md`
§2; the detail wave 3 lacked is px, type and the data source, given here).

1. **Signal Rail** — 40 px hairline row, one lamp lit for the page. No title, no eyebrow.
2. **State band** — no panel border, no icon tile; first content in `<main>` is the level word.
   `● HEALTHY` 11/0.18em uppercase, `text-status-live`; sentence `text-xl font-display
   text-balance`, ≤ 90 chars; then a 12 px line: `read: nodes · cluster · edge · deployments ·
   admissions` and right-aligned `12 s ago` (`tabular-nums`). Critical: `■ ACTION REQUIRED` +
   `2 blocking · 1 waiting` + `9 s ago`. Unknown/unread: `Unknown` + `not checked: edge` +
   `Retry` (12 px outline, only here). 88 px total.
3. **Queue** — `Needs you` · `3 open · 1 new` · `[mine] [all]`, five rows, 56 px each: status
   dot, 14/20 title, 12 px detail, age, one trailing verb. Empty-but-healthy: `Nothing is
   waiting on a human.` No second read ledger here.
4. **Change stream** — `Recent deployments` · `5 newest · all →`, 40 px rows: kind word, name,
   age, one badge, row verb on hover/focus. `all →` = `/deployments`.
5. **One-liner row** — 44 px, links not panels: `Fleet 3/3 · 1 manager →`, `Edge public ·
   healthy →`, `Engine 12 containers · 2 unhealthy →`; a failed read renders `Fleet not
   checked`, never `0`; an absent object drops the line.
6. **First-run variant** — replaces 2–5: `FIRST RUN` + `No node has registered. Nothing can be
   scheduled yet.` + `[Join a node] [Setup guide]` + a 4-step tick row + `not checked: cluster,
   edge — no node exists to read them`. Below it: `Deployments appear here after the first node
   joins.`

## 4. Defect ledger

**Numbers that are properties of a window, presented as facts.** L1 E17 "5 newest" =
`rows.length` of a 50-row fetch (`changed-feed.tsx:107`, `dashboard-view.tsx:62`). L2 E12's
failed-deployment items come from `latestPerService` over the same 50 rows
(`platform-verdict.ts:363-373`): service #51's newest run is invisible, so a stale failure is
reported as "last deployment failed". L3 E18 "Unknown service" is the 100-service join missing
(`dashboard-view.tsx:63,67-72`) — 100 % a window artifact, rendered as a product fact. L4 E9
"1 of 4 done" tests `> 0` over the same 50/100-row windows. L5 E14 "1 manager" is
`managerCount` of the local swarm, printed beside a platform-wide claim.

**Duplicate counts.** D1 node count twice inside one block: E12 "3 nodes reporting" + E14
"3/3 live". D2 open-row count twice in one viewport: E5 "12 need you" + E15 "5 of 12 open".
D3 the same failure twice: E12 headline + E16 row (different wording, both derived).
D4 "0 open" + "Nothing is waiting on a human" on a zero-node install. D5 (acceptable, same
element) checklist text "1 of 4" + `role="progressbar"` segments.

**Links that land on a list, never the object.** E16 deployment → `/dashboard/deployments`
(no filter at all, `derive-attention-items.ts:171`); E16 admission → `/dashboard/nodes`
(`:131`) instead of the settled `/operations?admission=<id>`; E16 edge/mesh ×3 →
`/dashboard/network` (`:196,215,231,248`); E18 row → `/dashboard/deployments?project&service`,
not `/deployments/[deploymentId]`; E9 domain → DNS zone list; E20 Analytics →
`/dashboard/analytics`, a path §2.2 moves to `/analytics`. The band's own
`targetLabel`s ("Open deployments", "Review in Capacity & admissions") are dead code.

**Badges and blocks that clear on mount.** B1 E9: `useSyncExternalStore` with
`getServerSnapshot: () => false` (`onboarding-checklist.tsx:80-84`) → a dismissed checklist
still paints on first load, then unmounts, pushing the band down and pulling it back (worst on
every repeat visit). B2 E22 "No platform figures yet." paints before ingress resolves, then
vanishes. B3 E15 meta is absent while pending and appears with a count, re-flowing the header.
B4 E5 renders the word "Inbox" and then "12 need you". B5 every `RelativeTime` swaps absolute →
relative at the first 30 s tick.

**Spacing and type per block** (measured from the JSX; template `overview` = 1200, §1.3).

| Block | Padding | Type | Deviation |
|---|---|---|---|
| Root | `space-y-5` (20) | — | rhythm owned by the shell (`DELETE.md:50`) |
| E7 header | gap 6 | 12 / 24 / 14 | 78 px of chrome before the state |
| E9 checklist | 10 × 16, rows 10 × 16 | 14 semibold / 12 / 12 | sits *above* the band; ≈250 px |
| E10–E14 band | 16, gap 16, tile 40 | 11/0.18em, 18→20, 14, 12 | headline 18 not the settled 20 |
| E15/E16 queue | 10 × 16, rows 12 × 16 (56) | 14 medium / 12 / 12 | row height ✓, no verb column |
| E17/E18 stream | 10 × 16, rows 10 × 16 (40) | 14 / 12 / badge | ✓ |
| E20/E21 vitals | 10 × 16 | 12 / 14 tabular | a 5th panel; mixed scope in its own subtitle |
| Panels | 12 radius, `border/70` + `bg-card/40` | — | boxes, not hairlines (`border/60`) |

Also: four `<h2>` titles above the fold (E7 `h1` + band `h2` + queue + stream) with identical
14/24 treatment; `role="status"` is on two elements (band `platform-status.tsx:108`, PageFrame)
plus the header pill; `metadata.title` is `Dashboard`, not the level (§12:101); 3 node-liveness
thresholds survive (`10 min` in `platform-verdict.ts:11` vs the settled 5 min vs the BFF, which
has no node source at all so node silence can never become a row).

## 5. New features & actions

| # | Capability | Value | Surface | Data need | Effort |
|---|---|---|---|---|---|
| 1 | **Band derivation disclosure** — "why this level" expands the counted items | makes the count clickable instead of invisible (`verdict.items` is already computed; this is the cheapest honest fix) | band, under the evidence line | none | S |
| 2 | **Per-source read ledger** — one row per source with its own retry and `generatedAt` age | today one footer names failures and one Retry refetches nodes; a 4-source outage is retried piecemeal | band evidence + queue footer | `attention.sections[].reason`, `generatedAt` (both exist) | S |
| 3 | **Numbered, keyboard-walkable queue** — `1–5` opens a row, `j/k` moves, `Enter` acts | five rows exist but cost a mouse; the page is a 10-second read | queue | none | S |
| 4 | **Level strip, last 24 h** — a hairline of level changes with the transition that caused it | "was this worse an hour ago" is unanswerable without Analytics; it is one row of data | under the band | attention `createdAt` set + deployment terminal times (already fetched) | M |

## 6. Acceptance criteria + cross-slice notes

1. `grep -ri "nodes live" apps/web/src/app/dashboard` → 0; the node count renders **once**,
   in exactly one element, on all four variants.
2. `grep -rn "verdict.items"` → at least one renderer, or the field is deleted; the band never
   prints a count of rows it does not show.
3. With `sections: [{name:'edge', ok:false}]`, level ≠ `HEALTHY` and the evidence names `edge`
   under `not checked` — asserted in `thesis.test.ts`, not two components.
4. Zero nodes: first viewport is the first-run band; no queue, no stream, no "Nothing is
   waiting on a human"; one exit (`Join a node`).
5. A dismissed checklist never paints: no post-hydration layout shift above the band
   (measured: band `offsetTop` constant across the first 2 s).
6. Every queue row: age, capability-resolved owner, ≥ 1 verb, and a link to the object
   (`/deployments/[id]`, `?admission=<id>`) — not to a list.

Cross-slice: **01** owns the list-vs-object verdicts (E16/E18 are its evidence, not its
duplicates); **03** owns the row verbs and `?type=` filters this page links into; **23** owns
every number's unit (E14, E21); **25/26** own the first-run and pending states; **36** owns
the queue keyboard order; **40** owns the read budget (9 prefetched endpoints + 1 SSE for one
screen, with `deployments(50)` and `services(100)` fetched for two blocks).
