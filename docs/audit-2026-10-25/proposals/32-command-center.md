# 32 — Command center v2

Root: `apps/web/src/app/dashboard/` (`page.tsx`, `dashboard-view.tsx`, `_components/`, `_utils/`) plus
`components/dashboard/{MeshPulse,PageHeader,StatStrip,freshness}.tsx` as composed here.

## Verdict

The page's job: **decide in five seconds whether to intervene, and if so, which single row to open.**
Today it answers "how much do we know?" four times (CC-05). The e4bcbfb6a redesign ("one instrument
panel") fixed card sprawl and is a good *draft* of the visual language; it did not fix the truth model.
The band says "healthy" when the control plane was never read (CC-01), the rail's threshold contradicts
the list (CC-02), and the headline repeats the first row (CC-04). Make **evidence** the product — one
read contract, one presence model, one count per fact — and turn "Needs you" into an owned queue.

## Target design

One screen, four questions, one appear-once-per-fact rule: **healthy → what needs me → what changed →
what is it made of**. The fourth is a drawer, not a column: reference, not first screen.

### First viewport budget (1440×900; ~780 px below the shell header)

| Nodes | First viewport | Evidence the band shows | Fleet |
|---|---|---|---|
| 0 | first-run band + 4 steps (~400 px) | "Not checked: cluster, edge — no node registered" | none; step 1 is the join |
| 1 | band + queue + 5 events (~520 px) | `1 live · checked 8 s ago` | drawer: node + console CPU/mem |
| 3 | band + queue + 5 events (~540 px) | `3/3 live · 1 manager · checked 8 s ago` | drawer: 3 rows |
| 30 | same as 3; queue groups by cause | `30/30 live · 3 managers · oldest read 41 s ago` | drawer: 30 rows, risk-first |

The signal rail is deleted because it fails at both ends: one tick is not a graphic, thirty are thirty
indistinguishable lines (CC-05, CC-08). Presence becomes a sentence with a freshness stamp; per-node
identity stays in the drawer and on Nodes.

### Wireframes (desktop)
Empty / zero nodes — the checklist *is* the band (CC-06):
```
┌ FIRST RUN ─────────────────────────────────────────────────────────────────────┐
│ No node has registered. Nothing can be scheduled or deployed yet.             │
│ → Add a node                                            Open Nodes (join)     │
│   ✓ Connect a Git host       ○ Create a project                               │
│   ○ Configure a public lane  ○ Deploy the first service                       │
│ Not checked: cluster control plane, edge — no node exists to read them.       │
└────────────────────────────────────────────────────────────────────────────────┘
What changed — Deployments appear here after the first node joins.
```
Healthy:
```
┌ HEALTHY   3 nodes reporting, 0 blocking                     checked 8 s ago ⟳  │
│ Evidence: nodes 3/3 · cluster active · edge healthy · 12 deployments read     │
│ Nothing needs you. Last incident closed 2 days ago.                          │
├ Needs you ─────────────────────────────────────── 0 open · [show snoozed] ────┤
│ Nothing is waiting on a human.                                               │
├ What changed ──────────────────────────────────────────── 5 newest · all → ──┤
│ ● api   production   succeeded   12 s ago                                    │
│ ● web   production   succeeded   6 min ago                                   │
└──────────────────────────────────────────────────────────────────────────────┘
```
Attention:
```
│ NEEDS ATTENTION   2 things need you, 0 blocking              checked 8 s ago  │
│ Evidence: nodes 3/3 · cluster active · edge degraded · 12 deployments read    │
├ Needs you ───────────────────────────────────── 2 open · 1 unassigned ────────┤
│ ▲ edge degraded        owner —   first seen 41 min   [Assign] [Snooze] →     │
│ ▲ 1 admission waiting  owner me  first seen 2 h      [Review request] →      │
```
Critical:
```
│ ACTION REQUIRED   2 blocking, 1 non-blocking                 checked 8 s ago  │
│ Evidence: nodes 1/3 (2 silent >5 min) · cluster active · edge down            │
├ Needs you ───────────────────────────────────── 3 open · 1 unassigned ────────┤
│ ■ api — last deployment failed       owner me  4 min   [Retry] [Open logs] → │
│ ■ 2 of 3 nodes silent >5 min         owner —   9 min   [Open Nodes] →        │
│   node-2b7c last heard 14 min · node-4f01 last heard 22 min                  │
│ ▲ edge down — public apps unreachable  owner —  9 min  [Open Ingress] →      │
```

Mobile (<640): band takes two lines (level + count, then evidence), freshness under the count; queue
rows put `owner · age` second; assign/snooze stay, approve/reject open Capacity; drawers become routes.

### Page inventory

| Current | Target | Action |
|---|---|---|
| `/dashboard` | `/dashboard` "Command center" | keep; rebuild body |
| `/dashboard/nodes` | `/dashboard/nodes` | keep — the only full fleet list; MeshPulse lives here |
| dashboard `MeshPulse` mount + `VitalsPanel` (`dashboard-view.tsx:269-272`) | fleet drawer footer | delete mount/panel; two facts, prefixed "this node" (CC-09, CC-15) |
| `activity-feed.tsx` list | 5-row `ChangedFeed`; "all" → `/dashboard/deployments` | replace; do **not** add a third activity route (42/46 own it) |
| — | `?queue=all|mine&state=open|snoozed`, `?drawer=fleet|node:<id>` | URL is the state store |

### Component inventory

Keep: `Panel`/`PanelHeader` (`_components/panel.tsx:13-57`), `RelativeTime`, `AttentionLink`
(`attention-link.tsx:21-80`), `StatusBadge` (after the F2 fix), onboarding logic
(`_utils/onboarding.ts:26-64`), `EmptyState`/`PageErrorState` (after S-16 passes a digest).
Extract `EvidenceLine`, `AttentionRow`, `ChangedFeed` (keeps `DeploymentRow`, `activity-feed.tsx:36-81`).
Delete `SignalRail`, `StatusFact` chips, `VitalsPanel`, `NeedsYou`, dashboard `MeshPulse` and
`nodeEvidence`/`summarizeNodes`/`NODE_STALE_MS`.

## Evidence contract

**One read status.** `VerdictInput` encodes absence as `undefined` (`platform-verdict.ts:49-66`) and
`dashboard-view.tsx:121-145` maps pending *and* errored to it. Replace with `_utils/read-state.ts`:
`type ReadState<T> = {status:'ready'; value:T; readAt:number} | {status:'loading'} | {status:'error';
error:unknown}`. Every source (nodes, snapshot, admissions, deployments, ingress, services) is one.
Rules: `healthy` requires **all** critical sources `ready`; any critical loading/error caps the level at
`attention` and names it ("not checked: cluster control plane"); `unknown` only when nodes are unreadable.
Test: `snapshot: {status:'error'}` never yields `healthy` (CC-01).

**One presence model.** Promote `mesh-pulse-model.ts` to `components/dashboard/node-status.ts`: one
threshold (5 min, `:4`), `drain` → `drained` not `down` (`:49-55`), `pause` → `paused`, missing stamp →
`unknown` (`:56-61`). Returns `{state, reason, lastSeenAt}`; consumed by band, MeshPulse, node table,
cluster and diagnostics (CC-02, N-06, N-07; fixes S-01's `0 allocations`). Say "silent >5 min" once.

**One owner per count.** Every duplicate renderer is deleted:

| Fact | Sole renderer | Deleted |
|---|---|---|
| nodes live/total | band evidence line | rail `platform-status.tsx:81-127`; chip `dashboard-view.tsx:205-216`; MeshPulse header `MeshPulse.tsx:86-99`; vitals row `vitals-panel.tsx:80-93` |
| failed rollouts | queue group row | chip `dashboard-view.tsx:217-224` |
| pending admissions | queue row | chip `dashboard-view.tsx:225-232` |
| managers | evidence line | vitals row `vitals-panel.tsx:94-102` |

**Freshness is part of the claim.** One `Freshness` in the band, fed by `Math.min` of source `readAt`
(CC-10). Admissions (`fleet/hooks.ts`: `refetchInterval:false`) and deployments (no interval) get a
15 s poll or their stream; until then never say "nothing flagged" for a read older than 60 s. Drop
`role="status"` from `Freshness` (`freshness.tsx:87`) — one live region (S-05).

**One server read.** `bff.dashboardOverview` exists and is unused (`domains/bff/hooks.ts:18`; contract
`packages/contracts/bff/modules/orchestration/index.ts:146-163,236-242`). Extend it with `nodes`,
`snapshot`, `admissions`, `ingress` and per-source `sections`: one request whose partial failure is
representable. **Until it lands:** keep the eight prefetches but wrap each in `ReadState` — UI now,
join later. API change named: `bff.dashboardOverview` output.

## Action queue

"Needs you" becomes server-owned, not a render of `verdict.items` (CC-03/04). Item: `{key,
fingerprint, tone, blocking, title, detail, target, firstSeenAt, lastSeenAt, owner?, state,
snoozedUntil?}`; `fingerprint` is the evidence hash (`node:<id>:stale:<lastSeenBucket>`), so a snoozed
row reopens when evidence changes. New contract, named: `bff.attention.{list,assign,snooze,dismiss}`
(`packages/contracts/bff/modules/attention/`), persisted by the BFF, scoped to the install.

- **assign** → `ownerId`; "mine" is `?queue=mine`.
- **snooze** → 1 h / 4 h / 1 d on that fingerprint; never hides `blocking` without "until fixed".
- **dismiss** → until fingerprint changes; listed under "show dismissed" (no dead state).
- **approve/reject** stay in Capacity & admissions — the contract needs a passkey proof
  (`domains/approvals/endpoints.ts:4-12`); the row links there instead of duplicating the mutation.
- Group by cause, cap 5 rows: "2 of 3 nodes silent" is one row with names, not two.
- **Until the API lands:** assign/snooze/dismiss render disabled with a visible reason; no optimistic
  toast (guardrail 2). The queue still renders read-only.

Order: danger first, then `firstSeenAt` ascending (CC-03). The band states the aggregate; the queue
carries rows; never reuse `items[0]` as the headline (`platform-verdict.ts:277-287`).

## Destructive actions

1. **Signal rail** — `platform-status.tsx:81-127`. Evidence: CC-05, CC-08, N-06. Risk: loses the only
   per-node glyph; prerequisite: evidence line carries `live/total` at every width (`:209-216` hides it).
2. **Fact chips + `StatusFact`** — `platform-status.tsx:66-71,229-254`; `dashboard-view.tsx:204-232`.
   Evidence: CC-04/05/17. Risk: the band becomes prose; the evidence line must name each source.
3. **`VitalsPanel`** — `vitals-panel.tsx:77-178`. Evidence: CC-05, CC-15, CC-16 (six unnamed stops).
   Move exposure + console CPU/mem to the drawer footer, "this node"; never re-render fleet counts.
4. **`NeedsYou` + second presence implementation** — delete `_components/needs-you.tsx` and
   `platform-verdict.ts:11,87-109`. Evidence: CC-02, CC-03/04/17, N-06, N-07. Replaced by the queue and
   `node-status.ts`; `AttentionLink` survives inside `AttentionRow`.
5. **Separate onboarding panel** — `onboarding-checklist.tsx:119-192`. Evidence: CC-06 (above the
   verdict, `null` at `:98` then 230 px), CC-07 (error as "not done"), CC-18 (install-blind). Merge into
   the first-run band; persist per install; add "Show setup".
6. **Dashboard `MeshPulse` + 6-row activity slice** — `dashboard-view.tsx:258-273,261`. Evidence:
   CC-09, CC-11 (`Unnamed service`, dead row, `activity-feed.tsx:65-70`; return `serviceName`/
   `projectId` per row at the API).

`StatStrip` is not used here: `apps/web/AGENTS.md` forbids a top KPI strip and the command center takes
no executive exception. Counts are prose; the queue is the numbers that matter.

## New features & actions

| # | Capability | Value | Surface | Data/API need | Effort | Depends |
|---|---|---|---|---|---|---|
| 1 | **Operator brief** | "Since you left: 2 deploys, 1 node went silent" — deltas, not a repeat | top of band, one sentence | `lastSeenAt` per operator + attention history; BFF-composed, deterministic (no LLM) | M | attention API |
| 2 | **Shift summary** | Copyable handover: incidents, deploys, decisions, still-open owned items | queue header → sheet | audit range read (`packages/contracts/identity/modules/audit/index.ts:9-19`) | M | audit access |
| 3 | **Alert rules** | "Tell me when a node is silent >5 min / edge down / a rollout fails" — and notify | queue "Create rule"; `/dashboard/settings/alerts` | new `bff.alertRules` CRUD + evaluator; reuse `push` | L | attention API, push |
| 4 | **Deployment calendar** | 30-day deploy/failure grid; click a day → filtered list; maintenance windows | `/dashboard/deployments?view=calendar` | history exists; windows need `bff.maintenanceWindows`. No scheduled deploys today (`scheduledAt` is dead-letter replay, `schemas.ts:606`) — do not fake a future calendar | M | slice 42 |
| 5 | **Capacity forecast** | "node-2b7c hits its memory allocation in 9 days at this pace" | fleet drawer + Nodes › Capacity | `fleet.listServers/listAllocations` + analytics series 30 d; new `bff.capacityForecast` | M/L | analytics, nodes |
| 6 | **Quick deploy** | Re-run from the header; retry a failed rollout from its queue row | header sheet; queue inline `Retry` | existing `deployment.trigger`/`retry` (`domains/deployment/endpoints.ts:7-14`) | S | — |
| 7 | **Owned queue** | Assign, snooze, dismiss with reopen-on-change; age + owner on every row | queue | `bff.attention` (above) | M | new table |
| 8 | **Merged change stream** | One timeline: deploys + providers + admission decisions, 5 newest, "all" canonical | "What changed" | `dashboardOverview.recentActivity` already models `kind`/`href`/`at` (`orchestration/index.ts:98-106`) | M | BFF |

## Implementation plan

1. **Truth layer** — add `_utils/read-state.ts`, rewrite `platform-verdict.ts` inputs, add
   `node-status.ts`, delete `NODE_STALE_MS`/`nodeEvidence`; tests: error-read never healthy, drain ≠
   down, missing stamp ≠ live. Files: `platform-verdict.ts(-test.ts)`, `node-status.ts`, MeshPulse.
2. **Band + queue** — extract `EvidenceLine`/`AttentionRow`; delete rail/chips/`NeedsYou`; add
   freshness + 15 s polling. Accept: one count per fact on screen.
3. **First-run** — merge checklist into the zero-node band; per-install server dismissal; fix the
   `domain` step's link (Domains cannot satisfy it, `onboarding-checklist.tsx:57-63`); one node
   destination (Mesh `quick-actions.tsx:23-27`, Nodes `MeshPulse.tsx:204-208`, Mesh
   `platform-verdict.ts:140-146` — CC-14).
4. **Drawers + activity** — `?drawer=fleet|node`, `ChangedFeed` 5 rows, drawer footer with "this node"
   scope; `PageFrame` gains `actions` + a band-sized block (CC-13, S-14; `PageHeader.tsx:82-98`).
5. **Capabilities** — queue persistence + `bff.attention`; then quick deploy, brief, shift summary;
   calendar/forecast/alert rules in their owning slices.

## Acceptance criteria

1. With `snapshot` errored and nodes ready, the band never reads `HEALTHY`; it names the unread source.
2. A node silent 7 minutes reads `stale` in band, queue, MeshPulse and node row; a missing heartbeat
   reads `unknown`, never `live`.
3. The first viewport has exactly one node count, one failed-rollout count and one admission count;
   `grep -i "nodes live"` returns no dashboard duplicate.
4. Zero nodes renders the first-run band at the top, four steps, no fake "done" on a failed read.
5. Every queue row has owner, age and a control that leaves its state; disabled controls state why;
   `?queue=mine` survives reload.
6. At 30 nodes the viewport still ends inside the 5 newest changes; fleet is a drawer, queue ≤5 rows.

## Open questions
- Does "snooze until fixed" need a cap so a blocking outage must resurface?
- Does the queue own join-request approval once step-up works in a sheet, or does the passkey keep it
  on Capacity & admissions?
- Is `bff.dashboardOverview` the right home for attention state, or its own service so alert rules and
  the queue share one evaluator? Does the page title change once the queue is the main object?
