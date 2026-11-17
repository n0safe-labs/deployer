# 43 — Analytics & monitoring redesign

## Verdict

The area is two products wearing one name, and neither owns "health".

- **Analytics** promises six comparable time series (`analytics-view.tsx:181-351`) and
  delivers one. Only deployment counts have a series; resource use is a live gauge
  (`resource-snapshot-card.tsx:76-80`), health is a live list, telemetry counts nothing
  (`telemetry-card.tsx:59-61`), reports are an inventory, and the summary repeats the
  chart. Nothing says "look here first".
- **Monitoring** promises "health right now" and delivers a frozen table with no
  timestamp and no refresh (`monitoring-view.tsx:112-115`, S8-16).
- **"Health" means three unrelated things**: a deployment outcome
  (`analytics.service.ts:371-390`), a Docker healthcheck (`monitoring-view.tsx:236-240`),
  and a probe percentage (`metrics.ts:97`) — rendered as a **duration**
  (`service-health-card.tsx:23-28,82`): 100% uptime reads "up 100 s".

Target: one analytics product, two scopes, three questions — history platform-wide and
range-scoped, "now" per service and timestamped, triage a short rollup that links out.

## Target design

Job: *Analytics* answers "what changed over the range, and is it worse than last time?";
*Health* answers "is this service healthy right now, and if not, since when?".

### `/dashboard/analytics` — platform history

```
Platform · Analytics · platform-wide                           [Last 7 days ▾] [Compare ▾] [Export]
┌ Deployment activity ──────────────────────────────── Source: deployments ───────────────┐
│ 42 runs · 88% success · avg 1m 12s      ▲ +12% vs previous 7 days (38 runs)             │
│ ▁▂▅█▃▂  solid = deployments  hatched/danger = rollbacks  one axis, one unit per series   │
│ ● Deployments 38   ▨ Rollbacks 4                                [Data table ▾]          │
└──────────────────────────────────────────────────────────────────────────────────────────┘
┌ Needs attention (3 of 24 services) ─────────────┐┌ Outcome over time ────────────────────┐
│ api  · unhealthy · 4 min · [Health →]           ││ success % (line, fixed 0–100)         │
│ web  · degraded · 7 restarts · [Health →]       ││ avg deploy time (line, seconds)       │
│ mail · not probed · [Health →]                  ││ failure reasons (top 3)               │
└─────────────────────────────────────────────────┘└───────────────────────────────────────┘
```

Range is in the URL; the bucket is derived. Below `md`: charts → table, health table → cards (14/R15).

### `…/services/[serviceId]/health` — one service, now

```
Services › shop › api › Health                    checked 8 s ago · [Logs] [Deployments]
3/3 running · probe passing · 0 restarts/24 h · cpu 41% of limit · mem 68% of limit
┌ Replicas ───────────┬ Health probe ────────────┬ Limits ───────────────┐
│ ready 3 / desired 3 │ pass · 99.9% over 24 h   │ cpu 41% · mem 68%     │
│ restarts 0 (+0/24h) │ last check 8 s ago       │ meter, fixed 0–100    │
└─────────────────────┴──────────────────────────┴───────────────────────┘
container · env · state · health · cpu · mem · restarts · uptime
  unmeasured cells read "—" with one reason row: "Docker socket unreachable"
Alert rules: none configured · [Create rule] disabled — "no evaluator is running yet"
```

### Page inventory

| Current | Action | Target | Why |
|---|---|---|---|
| `/dashboard/analytics` | keep, narrow | same | platform history; one question |
| `…/services/[serviceId]/monitoring` | move + rename | `…/health` (25-IA) | label equals the snapshot it shows |
| monitoring dependency table | move | Service Summary | dependencies are state, not health |
| project "analytics" | none | `?project=` / `?service=` on the one page | 40-services sends trends here; no new route |
| reports card | delete | — | no route, no generate, no download (09-10) |

If 40-services wins consolidation and deletes the Health tab, the same `HealthPanel`
mounts on Summary — one implementation, never two.

### Component inventory

- **Reuse:** `ChartFrame` (26:189, owns summary + table), `Freshness`, `StatusBadge`,
  `Table stickyHeader`, `EmptyState`.
- **Extract:** `HealthPanel` from `monitoring-view.tsx:129-257`; `AttentionList` from
  `service-health-card.tsx`; `MetricChart` (a `ChartFrame` consumer); shared
  `formatBytes`/`formatDuration` (`docker/_utils/format.ts`).
- **Delete:** `TelemetryCard`, `DeploymentReportsCard`, `ResourceSnapshotCard`, the
  summary card (`analytics-view.tsx:228-315`), `Sparkline` with no importer
  (`projects/_components/sparkline.tsx`), and the local chart markup.

### Chart system contract

One kind per chart; never two units on one axis; the unit is in the legend. Colour comes
from 24's semantic `ChartSeries` map (24:157); this proposal adds no tokens.

| kind | domain | format | used by |
|---|---|---|---|
| `count` | 0…max, integers | `42` | deployments, rollbacks |
| `percent` | fixed 0–100 | `88%` | success rate, CPU/mem |
| `rate` | 0…max | shared `formatBytes` + `/s` | network |
| `duration` | 0…max | `formatDuration` | avg deploy time |

- **Ranges:** 1 h … 90 d. **Delete `1y`** (`types.ts:3`, `range.ts:12,25`): day
  granularity is 365 buckets against the API's 200 cap (`range.ts:32-33`), and the test
  codifies it (`range.test.ts:15`, 09-14). Restore with a `week` granularity.
- **Bucket:** derive the finest allowed (`allowedGranularities(range)[0]`), fixing
  `coerceGranularity`'s `allowed[length-1]` (`range.ts:45-53`, 09-14), and print it.
  Delete the selector (`analytics-view.tsx:146-165`): it offers one choice for 6 of 9
  ranges.
- **Unknown is a gap, and empty is not zero:** points are `number | null`; a gap renders
  a dotted band with a caption naming the missing source. No interpolation, never `0` for
  `unavailable`, and state comes from `selectAnalyticsCardState` (`history-state.ts:20-31`).
- **Accessibility:** `role="img"` with a sentence *and* a keyboard-reachable `<details>`
  data table (today it is `sr-only`, so a sighted phone user cannot read 168 bars,
  `deployment-activity-card.tsx:137-155`, R15). Series differ by dash/point as well as
  colour (1.4.1). Tooltips are never the only way to read a value.
- **Colour:** `--chart-1`…`5` are five neighbouring purple hues (`globals.css:135-139`);
  deployments `--chart-1` vs rollbacks `--chart-4` are 304° vs 326°
  (`deployment-activity-card.tsx:28-31`) — indistinguishable, and a rollback is a
  failure. Map success/failure/deploy series semantically.

### Live and history coexist, but never on one axis

A chart's last point comes from the series store; a live gauge may print above it as
"now · 14:02 UTC", never appended as a data point. Until a sampler exists, Analytics
shows **no** resource chart. Delete the unused hook (`hooks.ts:40-51`) and stop the API
faking a trend: `resourceMetricsImpl` copies one snapshot into every bucket and calls it
`dataSource: 'docker'` (`analytics.service.ts:142-186`); `resourceUsageImpl`/
`storageUsageImpl` do the same (`:517-555`, `:755+`), while the UI claims the opposite
(`resource-snapshot-card.tsx:76-80`).
The live reading is also mislabelled: it is `systeminformation` inside the identity
container, not "the node" (`analytics.service.ts:1044-1113`; observability.md:20,62); the
help says "average across running containers" (`resource-snapshot-card.tsx:134,139`),
which it is not; and `rx_sec`/`tx_sec` are **bytes/s** shown as "received since containers
started" (`:146-155`). Owner: command center prints "this node" CPU/mem
(`vitals-panel.tsx:156-162`); analytics owns history only.

## Destructive actions

1. **Delete the deployment-summary card** (`analytics-view.tsx:228-315`) — it repeats the
   chart's window with another denominator: `successRate` divides by all deployments,
   including in-progress and cancelled (`analytics.service.ts:716-728`), while the
   deployments page returns `null` when nothing finished (`workload.ts:104`).
2. **Delete `TelemetryCard`** (`telemetry-card.tsx`) — two boxes saying "0 points" for
   sources that do not exist. Replace with one data-source footer line.
3. **Delete `DeploymentReportsCard` and its hooks** (`hooks.ts:147-192`) — only the list
   is wired; generate/download have no caller (09-10), the BFF content route is missing
   (observability.md:26), and "pdf" is JSON. Prerequisite: a real route; then Export.
4. **Delete `ResourceSnapshotCard`** from analytics — the same SSE reading is in the
   command center (`dashboard-view.tsx:72,118-122`). Prerequisite: keep that panel.
5. **Delete dead formatters and `Sparkline`** (`service-health-card.tsx:23-28`,
   `resource-snapshot-card.tsx:26-34`, `projects/_components/sparkline.tsx`) — "KB" vs
   the shared "KiB", one formatter per unit (29:111), and zero importers.
6. **Delete `ServiceHealthCard` as an inventory** — keep only non-healthy/unknown rows
   with reason, last check and a link. The full list is `/dashboard/services` (slice 40).
7. **Delete the fake series or make it honest**: return `unavailable` and `[]` until
   samples are persisted. An unused hook over a fabricated flat line is a loaded gun.

## New features & actions

| # | Feature | Value | Surface | Data / API | Effort | Depends on |
|---|---|---|---|---|---|---|
| 1 | URL range + compare | shareable, back/forward, same view for two operators | header | search params; `compare=prev\|none`; second shifted `getDeploymentMetrics` call | S | 09-12 |
| 2 | Compare previous period | "worse than last week" without mental arithmetic | chart header | previous window; say "no prior data", never −100% | S | 1 |
| 3 | Deploy/rollback markers | correlate a spike with the run that caused it | time axis | `deploymentEndpoints.list` for the range; `?deploymentId=` (09-01) | M | 42 |
| 4 | Export current view | hand evidence to someone without a seat | header | client CSV of the visible series + copy-link | S | 2 |
| 5 | Breakdown by service/project | "which service causes the failures" | activity chart | `getDeploymentMetrics` gains `groupBy` (`services` exists, `hooks.ts:69-81`); top 5 + Other | M | API change |
| 6 | Saved ranges/views | recurring incident reviews | header | named `{range, compare, groupBy}` prefs; URL first | S/M | 1 |
| 7 | Alert thresholds | "tell me when it is unhealthy" | Health + inbox | rules + evaluator; reuse `metrics.ts:94-107` and `serviceHealthConfigs` (observability.md:17,40); emit to 46 | L | probe writer, evaluator |

No "Create alert" button, "saved" chip or export toast before its prerequisite: absent,
or disabled with the reason inline.

## Implementation plan

**P0 — honesty, no API (S).** Render `uptime` as `%`/`—`; delete destructive items 1–6;
put `range`/`compare` in `useSearchParams` (`analytics-view.tsx:63-64`); add `Freshness`;
fix the copy that says the range applies only to deployment cards (09-17, `:121`), the
"node" badge (`:120`), and the "Mesh-wide telemetry" nav hint (`navigation.ts:259-262`).
Acceptance: one success rate, one live region, no `up 0 s`.

**P1 — chart frame (M).** Build `MetricChart` on 26's `ChartFrame`; port
`DeploymentActivityCard` and delete its local `role="img"`/sr-only table; add success-rate
and duration series from fields already returned (`schemas.ts:80-92`). Mobile: table
below `md`.

**P2 — service health (M).** Move `monitoring/` to `health/` (25-IA); extract `HealthPanel`;
consume `checks`, `lastCheck`, `uptime` instead of dropping them
(`analytics-view.tsx:214-218`, `metrics.ts:94-107`); aggregate desired vs running
replicas; 10 s refresh (`docker/hooks.ts:122`); `null` when unmeasured; move the dependency
table out.

**P3 — server truth (M).** Neuter the resource/usage/storage series until a sampler
exists; add samples, retention and downsample (observability.md:78); then one per-node
chart with real gaps. Delete or label the `application`/`services` zero blocks
(`analytics.service.ts:484-503`); nothing consumes them.

**P4 — capabilities (S–L).** Features 1–6. Feature 7 only after the probe writer and
evaluator land; until then Health says "no rules configured" and offers no action.

PPR follows 28's `frame` contract: after P0 analytics has no server read, so
`frame.content` is the sized chart skeleton and the controls live in `frame.actions`, or
the header shifts when the SSE connects (`page.tsx:36-46`).

## Acceptance criteria

1. With `dataSource: 'unavailable'`, every surface says "not recorded" and draws a gap;
   no `0`, no flat line, no "healthy" wording. The test asserts text, not a class.
2. `?range=7d` restores the exact view on reload and back; no request exceeds 200 buckets
   (1 y is gone), and the rendered bucket is stated in words.
3. An unprobed service renders "not probed · —"; a probed service at 100% renders "100%";
   `uptime` is never formatted as minutes/days, and every health value carries a check
   time — older than 15 s says so, and an unavailable Docker read cannot render "0%".
4. Success rate has one definition on the product; a window with only in-progress runs
   says "no finished runs", not 0%.
5. Each chart exposes a sentence and a keyboard-reachable data table; series are
   distinguishable without colour; below `md` the table replaces the chart.

## Open questions

- **Platform-wide or node-local?** The badge says node (`:120`), the rows are all
  services, and authorization is `requireAuth()` only (observability.md:65). Decide with 45.
- **Uptime definition:** 24 h probe percentage (`metrics.ts:97`) and "since last restart"
  are different questions on one field. Pick one; the other becomes restarts.
- **Does 40-services' deletion of the Health tab beat 25-IA's `/health` rename?** This
  proposal ships one `HealthPanel` either way; consolidation picks the mount point.
- **Sampler cost:** 15 s × nodes × 5 series × 30 d is a real table. In scope, or does
  Analytics stay deployments-only and resource "now" stay in the command center?
