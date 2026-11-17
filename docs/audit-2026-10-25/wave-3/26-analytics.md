# 26 — Analytics

## 1. Modern direction

**Verdict.** Wave 2 made analytics honest; it did not make it a product. The page now
answers one question well (deployment counts per bucket) while its controls and second
card promise three more that nothing behind them can keep:

- `?compare=` renders a selector whose only possible outcome is "comparison not
  available yet": `deploymentMetricsImpl` never returns `previous`, though the contract
  declares the field (`contracts/identity/modules/analytics/schemas.ts`).
- Service health drops the one freshness field the payload carries — `lastCheck` is
  mapped away in `analytics-view-client.tsx:229-235`, so no row can say *when*.
- The health card lists all 24 services, so "uptime not reported" is the normal row and
  the unhealthy one is not privileged; `reports-panel.tsx` (303 lines) and the hooks it
  calls (`domains/analytics/hooks.ts:164-192`) have zero importers.

**The direction: one reading, one chart, one lane, one strip.** Analytics is not a
dashboard of cards; it is a page you *read* once at a chosen width and leave with a
decision. Numbers are editorial text, not boxed KPIs (apps/web AGENTS forbids the top card
strip). Structure is hairline: one horizontal grid, no axis lines, no chart borders.

```
Platform · Analytics                     [Last 7 days ▾] [Compare: previous ▾] [Export ⌄]
42 runs · 88% success · 1m 12s median · ▲ +12% vs the previous 7 days (38 runs)
┌─────────────────────────────────────────────────────────────────────────────────┐
│  ▁▂▅█▃▂▁▃   bars: deployments (status-live)   ░░░ ghost: previous period, 30%      │
│  ───────────  run lane: one tick per run, hollow/danger = rollback  ────────────  │
│  1 Jul 00:00 ─────── one bar per hour, UTC ─────── 8 Jul 00:00     [Table ⌄]     │
└─────────────────────────────────────────────────────────────────────────────────┘
Needs attention · 2 of 24 services · api unhealthy 4 min · web 7 restarts/24 h   All services →
```

**Chart system.** Analytics defines no primitive of its own: slice 06 owns the
component, slice 24 owns the tones. This slice names the contract that primitive must
satisfy; nothing here may add a token.

| kind | domain | format | series |
|---|---|---|---|
| `count` | 0…max, integers | `42` | deployments, rollbacks |
| `percent` | fixed 0–100 | `88%` | window success rate, probe uptime |
| `duration` | 0…max | `formatDuration` | median deploy time |
| `share` | 0–100 per row | `31%` | breakdown top 5 + Other |
| `rate` | 0…max | `formatBytes`/s | reserved — no sampler exists, nothing ships |

Rules, all testable: one unit per axis; at most two marks (series + ghost); fixed domain so
two ranges compare; a missing point is `number | null` and draws a dotted band, never `0`,
never interpolated; the legend carries the unit (`Deployments (runs)`); status series use
`--status-*`, `--chart-1…5` only for non-status keys; the table is both the text alternative
and, below `md`, the chart; motion is a 120 ms bar grow, static under reduced motion.

**Ranges & compare.** Keep the eight ranges (`1h`…`90d`); `1y` stays deleted. The bucket
is derived (`finestGranularity`) and stated in words — no second selector. Range and
compare stay in `?range=`/`?compare=`, default `7d`/`none`. Compare draws the previous
window as ghost bars on the same axis plus one delta sentence; with no baseline it says
"no prior data", never −100%. The control exists only when the payload carries
`previous`.

**Markers.** One lane under the axis, one tick per run in the window, linked to
`/deployments?deploymentId=`. The lane is decorative; the run list inside the data table
is the readable form. Today markers come from the newest 100 runs with no date filter
(`analytics-view-client.tsx:40`, `_utils/markers.ts`), so an older range is silently
under-marked.

**Service health.** One panel, two mounts: an attention strip on `/analytics` and a panel
on the service overview. It shows status, reason, age of the last check, 24 h pass share
and restarts. "Not probed" is grey and worded, never `0%`. Today nothing writes
`health_checks` — the repository only selects (`analytics.repository.ts:283,313`) — so
status is the latest *deployment outcome*. Label it that way; reserve `Source: probes`
for the day a probe writer exists.

**States.** Four answers, one sentence each, no fifth vocabulary:

| state | renders |
|---|---|
| loading | sized `PageFrame`/`ContentSkeleton`, header never shifts |
| not recorded | "History not recorded yet" + what will appear (`history-state.ts`) |
| empty | the fact ("no runs in this range") + one action (widen the range) |
| unavailable | inline row naming the source; never a chart, never `0` |

## 2. Page organisation

No new routes. Analytics stays one page; breadth moves into URL state, and health becomes a
panel rather than 43's `…/health` route — the target tree has no such route, and "is this
service healthy now" is a glance, not a destination.

| Surface | Action | Target | Job it serves |
|---|---|---|---|
| `/dashboard/analytics` | keep, rewrite body | `/analytics` | what changed in this window, and is it worse than the last |
| `?range=`, `?compare=` | keep (URL-first) | same | shareable, bookmarkable, back/forward |
| `?service=`, `?project=` | **add** | same | one service's history without a second page |
| service overview | **add** health panel | `…/services/[serviceId]` | is this service healthy now, since when |
| project overview | add one trend link | `…/projects/[projectId]` | jump to this project's history |
| `reports-panel.tsx` | delete file | — | no caller, no producer |

## 3. Destructive actions

1. **Delete the reports panel** (`reports-panel.tsx`) and the report hooks only it called
   (`domains/analytics/hooks.ts:164-192`). Export (§4.1) replaces it; no stored-report route.
2. **Delete the compare selector** (`analytics-view-client.tsx:170-191`) until the producer
   returns `previous`, then ship it back with that field. A control always answering
   "not available yet" is a fake feature.
3. **Delete the health inventory.** Keep non-healthy and not-probed rows plus one count line;
   the full list is `/services`, which already shows deployment status (`services-view.tsx:402-419`).
4. **Delete `Sparkline` and `pushPoint`** (`projects/_components/sparkline.tsx`) — zero
   importers, and a chart with no axis, unit or alternative contradicts this contract.
5. **Delete the BFF analytics composer**: `useAnalyticsOverview` has no caller
   (`domains/bff/hooks.ts:51`), so `AnalyticsReadService.overview` reads for nobody.
6. **Delete one of the two `<details>` data tables** (`deployment-activity-card.tsx:344-361`).
   One block; `md:` visibility decides whether it is open.

## 4. New features & actions

| # | Capability | User value | Surface | Data / API | Effort | Depends on |
|---|---|---|---|---|---|---|
| 1 | **Export current view** | hand evidence to someone without a seat | header `⌄` menu | client CSV of visible buckets and run rows; range/compare/scope in header and filename; copy-link | S | URL state (shipped) |
| 2 | **Saved views** | recurring review without re-picking four controls | header | named `{range, compare, scope, groupBy}`; URL first, `localStorage` second (`docker:images:saved-view` precedent) | S/M | 1 |
| 3 | **Compare made real** | "worse than last week" without arithmetic | header + chart | previous-window totals *and* per-bucket points from `deploymentMetricsImpl` | M | contract field exists |
| 4 | **Breakdown top 5 + Other** | "which service causes the failures" | below chart | `groupBy`/`breakdown` in the contract, unimplemented in the service | M | API change |
| 5 | **Outcome band, one success rate** | a number that matches `/deployments` | reading line | `finishedCount`/`succeededCount`; hoist `summarizeDeployments` (`projects/_utils/workload.ts:102`) to `lib/format/` | S | 3 |
| 6 | **Range-scoped markers** | the run behind a spike, not just the newest 100 | run lane | `from`/`to` on `deploymentEndpoints.list` | M | 25-deployments |
| 7 | **Alert thresholds** | "tell me when it stops passing" | health panel, `/operations` | needs a probe writer, an evaluator and an `alert` attention kind (`attentionKindSchema` has none) | L | **blocked** |

Until 7's prerequisites land the health panel says "no alert rules; no evaluator is running"
in one sentence and offers no button. No saved-views chip or export toast before 1 and 2.

## 5. Implementation plan

**P0 — honesty (S).** Apply destructive actions 1–6. Map `lastCheck` through to the health
card and print its age; relabel the source when no probe exists (`card-states.tsx`
`SOURCE_HELP.probes`); keep the healthy count and the attention rows only. Files:
`analytics-view-client.tsx`, `_components/service-health-card.tsx`,
`_components/card-states.tsx`; delete `reports-panel.tsx` and the report hooks. Check:
`analytics.states.test.tsx` asserts a check age and that no unprobed row reads `0%`.

**P1 — outcome band (S/M).** Add `finishedCount`/`succeededCount` to the window and to
`previous`; stop copying one window rate onto every bucket (a bucket's `successRate` is a
constant today) and emit it only when the bucket holds ≥ 5 finished runs. Read the band
through the hoisted helper. Files: `analytics.service.ts`, `schemas.ts`
(`deploymentWindowTotalsSchema`), `lib/format/`. Check: the same window prints the same
percentage on `/deployments` and `/analytics`.

**P2 — chart contract (M).** One `<details>`; sentence + fixed domain + unit in the legend;
ghost compare bars once P3 lands; no new primitive (06 owns it, 24 owns the tones). Check:
one tab stop from the chart to the table; axe passes; below `md` the table is the chart.

**P3 — scope and breakdown (M).** `?service=`/`?project=` coerced like `range`, picker from
`useServiceList`, `groupBy` folded to top 5 + Other. Check: `?service=<id>&range=30d` restores;
the Other row equals total minus the top five.

**P4 — markers (M).** Add `from`/`to` to the run list and drop the 100-run caveat. Check: a
30 d range marks every run in it; a run outside the range is not clamped to the edge.

**P5 — capabilities (S/L).** Export, saved views, then alerts only when unblocked.

## 6. Acceptance criteria

1. `?range=30d&compare=previous` restores the exact view on reload and back/forward; no
   request exceeds 200 buckets; the bucket size is stated in words on the card.
2. No delta renders unless the payload carries `previous`; a zero baseline reads "no prior
   data"; `−100%` appears nowhere in the tree or the tests.
3. One success rate: `/analytics` and `/deployments` agree for the same window; only
   in-progress runs prints "no finished runs"; fewer than five finished runs is a gap.
4. Every health row prints a check age; unprobed reads "not probed", never `0%`; a probed
   100% reads `100%`, never a duration; the source names probe vs last deployment outcome.
5. Export writes exactly the rows of the visible data table, with range, compare and scope
   in the header line and filename; "copy link" yields the current URL.
6. `reports-panel.tsx`, `Sparkline`, `pushPoint` and `useAnalyticsOverview` are gone with no
   remaining importer; analytics tests and `bun lint` pass.
7. Each chart exposes one sentence and one keyboard-reachable table; below `md` that table
   is the chart; exactly one `<details>` per chart.

## Cross-slice notes

- **06 (data display)** owns chart primitives; package the contract there, consume it here.
- **24 (semantic colour)** owns series tones; analytics adds no token.
- **25 (deployments)** owns `from`/`to` on the run list; capability 6 is blocked on it.
- **27 (operations)** owns the inbox; alerts enter there only with a real evaluator.
- **50 (states)** owns the four-state vocabulary; analytics is a consumer.
- Supersedes 43's `…/health` route: health is a panel, matching `REDESIGN.md`.
