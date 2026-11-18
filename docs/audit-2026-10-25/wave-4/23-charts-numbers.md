# 23 — Every chart and every number

Lens: inventory every displayed number, gauge, bar, sparkline and chart, and decide
its unit, precision, zero and null behaviour, domain, label and comparability.
Settled upstream and **not reopened**: wave-3 `06-data-display.md` §Charts (the four
kinds, `MetricChart`, gaps, sentence + `<details>`), `26-analytics.md` §Chart system
(fixed domain, ghost compare, bucketed labels), `REWORK.md` §1.1 (data face,
`tabular-nums`, units muted) and §1.3 (no top KPI strip — `apps/web/AGENTS.md`).
This slice is the *inventory and the defect ledger* for those decisions.

## 1. Scope & method

Enumerated in the `ui-wave-2` tree, counted, not estimated:

| Object | Count | Where |
|---|---|---|
| Chart instances (recharts) | **3** — 2 live, 1 dead | `analytics/_components/deployment-activity-card.tsx:287`, `docker/.../tabs/overview-tab.tsx:181`, `projects/_components/sparkline.tsx:44` (0 importers; `pushPoint` likewise) |
| Bar/gauge meters (CSS width) | **5** implementations, 8 call sites | scan overall `docker-scan-stack-panel.tsx:239`, per-source `:399`, pull overall `docker-image-pull-progress-panel.tsx:164`, per-layer `:231`, activity `activity-table.tsx:99`, mesh memory `MeshPulse.tsx:379` |
| `<StatStripItem>` figures | **39** in **9** files | deployments 5, services 4, docker 5, containers 4, images 4, project overview 3, node fleet 5, integrations 4, providers strip |
| `VitalsPanel` rows | ≤4 | `_components/vitals-panel.tsx:76-123` |
| Byte formatters | **3** | `lib/format/quantity.ts:10`, `docker/_utils/format.ts:9`, `docker/images/models.ts:95` |
| Duration formatters | **3** | `quantity.ts:36` (s), `projects/_utils/workload.ts:38` (ms), `docker/_utils/format.ts:75` (s) |
| Percent helpers | 2, **0 importers** | `quantity.ts:58,68` |
| Byte/disk aggregates | 2 | `docker/storage/_utils/volumes.ts:33` (live), `settings/_utils/maintenance.ts:129` (**0 UI consumers**) |
| Quorum readouts | **0** | arithmetic only in `nodes/_utils/node-lifecycle-guard.ts:7` |

Method: read every numeric render site under `apps/web/src`, then executed the two
suspicious byte helpers (`bun -e`) — a formatter defect is invisible in review, and
their tests feed only powers of two.

## 2. Current state, element by element

Columns: **zero** = what `0` renders, **null** = what absent renders, **cmp** = is the
number comparable (two rows / two ranges / two pages agree).

| # | Fact | Site | Source → unit | Precision / helper | Zero | Null | Domain, label | cmp |
|---|---|---|---|---|---|---|---|---|
| N1 | analytics buckets | `deployment-activity-card.tsx:311` | `deploymentMetrics` counts | integer, `allowDecimals={false}` | 0 | type is `number`, so 0 | Y auto-max, no unit label | ✓ same axis |
| N2 | analytics totals | `:227-280` | sum of the window's buckets | integer + `tabular-nums` | `0 runs` | n/a | labelled "runs" | ✓ |
| N3 | compare delta | `:190-196` | `compareToPrevious` | `Math.round(x*1000)/10` → `12.3%` | `unchanged` | "not available yet" / "no prior data" | sentence | ✓ |
| N4 | runs on axis | `:98-114` | newest **100** runs | tick only, `xPercent` | none drawn | caption "only the newest 100" | no count label | ✗ range-scoped |
| N5 | deployments success rate | `deployments-view.tsx:450` | `summarizeDeployments` over first **100** | `Math.round(x*1000)/10` → `66.7%` | `null` → em dash | `null` → "no finished runs yet" | strip, no window caveat | ✗ |
| N6 | runs/succeeded/failed/in progress | `:423-448` | same 100-run window | integers | 0 | n/a | "Runs" carries `first 100 only` hint | ✗ only Runs says it |
| N7 | services counts | `services-view.tsx:205-214` | `services` list (limit 100) | integer | 0 | — | "Services" | ✓ |
| N8 | last deploy ok/failed | `:217-228` | latest per service, 100-run window | integer | 0 | `undefined` when read fails → em dash | **label is a verdict, value is a count** | ✗ |
| N9 | container counts | `containers-view.tsx:344-364` | client summary | integers | 0 | n/a | "Matching" when filtered | ✓ |
| N10 | images Showing / prunable | `images-view.tsx:310-338` | client groups | integer; `up to {formatBytes}` | 0 | n/a | "Showing" + "of N" hint | ✓ |
| N11 | docker N / volumes | `docker-view.tsx:216-222` | runtime catalog | one item, two integers | `0 / 0` | `…` while loading | "Networks / volumes" | ✗ one value, two facts |
| N12 | mesh memory bar | `MeshPulse.tsx:362-392` | node capacity bytes | width % of max **visible** node, `Math.max(4,…)` | `0%` bar | `—` (separate branch) | no denominator stated | ✗ |
| N13 | container CPU/mem now | `overview-tab.tsx:173-177` | metrics stream | `toFixed(1)` + `%` | `0.0%` | n/a (snapshot) | badge, no trend | ✓ |
| N14 | container CPU/mem chart | `:181-233` | 40-point rolling window | `toFixed(1)` per point | 0 at Y origin | gaps interpolated (§D5) | 0–100 Y, `%` ticks | ✗ no table |
| N15 | RX/TX total | `:153-160` | metrics summary | `Math.round(x) KB` **hardcoded** | `0 KB` | n/a | "RX total" | ✗ not bytes |
| N16 | RX/TX now | `:252-259` | metrics stream | `toFixed(0) KB/s` hardcoded | `0 KB/s` | n/a | rate, fixed unit | ✗ |
| N17 | process CPU/mem | `processes-tab.tsx:81-84` | process list | `toFixed(1)`, **no `%` in cell** | `0.0` | n/a | header "CPU %", "Mem %" | ✓ |
| N18 | scan progress | `docker-scan-stack-panel.tsx:234-239` | scanner rows | `String(x)%`, unrounded | 0 | 0 when queued | "Overall", no aria-valuenow | ✓ |
| N19 | scanner peak | `:315` | per-scanner | `peak {x}%` | 0 | n/a | "peak" of unknown unit | ✗ |
| N20 | severity counts | `:246-256,466-490` | scan result | integers | 0 | n/a | critical/high/medium/low ×2 lists | ✓ |
| N21 | pull progress | `docker-image-pull-progress-panel.tsx:158-164` | mean of layer % | `String(x)%` | 0 | 0 | "Overall progress" | ✗ |
| N22 | layer progress + `n/m` | `:150,221` | per-layer | `String(x)%`; integer pair | 0 | n/a | per-layer row | ✓ |
| N23 | image size | `images/models.ts:95-102` | engine bytes | **decimal** KB/MB/GB, 1–2 dp | `0 B` | `—` | column "Size" | ✗ vs N25 |
| N24 | image `size` in layer badge | `layers-tab.tsx:117-121` | contract string | pre-formatted string | n/a | n/a | badge | ✗ not from a helper |
| N25 | volume size, totals | `volumes-table.tsx:80,184`, `volumes-view.tsx:236-238` | engine bytes | **IEC** via `docker/_utils/format.ts` | `0 B` | `—`; total `null` → omitted | "X reported" | ✗ vs N23 |
| N26 | allocation CPU | `node-capacity-tab.tsx:391`, `node-overview-tab.tsx:169` | millicores | `formatCpu` = `1.0 vCPU`; **one site re-implements it inline** | `0.0 vCPU` | `—` | column "CPU" | ✓ |
| N27 | allocation memory | `node-capacity-tab.tsx:396` | MB | `mb ≥ 1024 ? 1.0 GB : 300 MB` | `0 MB` | `—` | column "Memory" | ✗ mixed units in one column |
| N28 | forecast headroom | `node-capacity-tab.tsx:293-310`, `nodes-view.tsx:427-436` | ceiling − reserved − largest | same helpers | `0.0 vCPU` | `—` when no ceiling | "Static estimate" | ✓ |
| N29 | max services | `:398-401` | allocation | integer or `unlimited` | 0 | `unlimited` | column | ✓ |
| N30 | replicas | `service-detail-layout-inner.tsx:404-412` | container list | `healthy/total` ratio | "No replica reported" | node not in snapshot | title says local-node only | ✗ per node |
| N31 | replica range | `environment-view.tsx:285-286` | env rules | `min – max` | 0 | n/a | inline | ✓ |
| N32 | mesh members | `vitals-panel.tsx:92` | mesh event | integer + "members" | 0 | row omitted | "Mesh" | ✓ |
| N33 | container CPU/mem % | `vitals-panel.tsx:104,115` | system metrics | `toFixed(0)`, thresholds `> 80` hardcoded | `0%` | row omitted | "Container CPU" | ✓ |
| N34 | uptime over 24 h | `service-health-card.tsx:77-79` | probes | `String(x)%` raw float | — | "uptime not reported" | no check **age** | ✗ no window |
| N35 | node presence | `MeshPulse.tsx:331-335` | last-seen | relative time | n/a | `—` | "live/stale/lost" | ✓ |
| N36 | disk usage | `settings/_utils/maintenance.ts:129` | snapshot | bytes ×14 fields | folds null → 0 | counted separately | **rendered nowhere** | n/a |
| N37 | quorum | `node-lifecycle-guard.ts:7-14` | managers | `majority`/`tolerated` integers | 0 | n/a | only inside a confirm dialog | ✗ |

## 3. Target specification

**Keep** the two live charts, N2/N3/N5/N9/N13/N17/N20/N22/N26/N28/N29/N32/N33.
**Rewrite** N1/N8/N11/N14–N16/N18/N21/N23–N25/N27/N34. **Delete** N12 (mesh bar),
N19 (peak), N36 (dead), the dead `Sparkline` + `pushPoint`, and two of the three
byte formatters.

**Four kinds, one unit each** (`MetricChart`, wave-3 06 §Charts — this slice adds only
the per-kind number rules):

| kind | domain | printed | precision | zero | null |
|---|---|---|---|---|---|
| count | `0…max` integers | `42` | integer, never `.0` | real `0` | dotted gap |
| percent | fixed `0…100` | `88%` | 1 dp below 10%, integer above | real `0%` | dotted gap |
| duration | `0…max` | `3m 05s` | `formatDuration` only | `0s` | dotted gap |
| rate | `0…max` | `1.5 KiB/s` | `formatBytes` + `/s` | `0 B/s` | dotted gap |

Rules that follow, all mechanical:

1. **One byte format.** `lib/format/quantity.ts:formatBytes` is the only one (IEC,
   0/1/2 dp by magnitude). `docker/_utils/format.ts:formatBytes` and
   `docker/images/models.ts:formatBytes` are deleted; `docker/_utils` keeps only ids
   and relative time. No `KB`/`MB`/`GB` literal in `apps/web/src` outside a tooltip.
2. **One duration format.** `quantity.ts:formatDuration(seconds)`; the workload
   helper becomes `formatDurationMs(ms)` and delegates. Three call sites, zero drift.
3. **One percent format.** A single `formatPercent(value, {scale})` replacing the two
   dead helpers; whole numbers for display values, one decimal below 10%, and a hard
   ban on `String(x)%` in tsx (lint rule in §5.2).
4. **Every window-scoped number states its window in the same label.** `Runs (first
   100)` is a label, not a hint; the success rate inherits it (`Success rate (first
   100)`), and `/analytics` prints the same figure from the same helper (wave-3 26
   P1) or is visibly scoped differently.
5. **Every aggregate has a denominator.** A ratio prints `n/m` or `n% of m`
   (N30 already does; N21 and N12 do not). No `Math.max(4, …)` floor: a bar whose
   value is 3% is drawn at 3% with the number beside it.
6. **Zeroed Y, dotted gap.** Percent/count axes start at `0`; `number | null` points
   are never coerced to `0` (`DeploymentBucket.deployments` becomes
   `number | null`; the line chart's `monotone` interpolation is replaced by a
   `connectNulls={false}` step or a dotted band).
7. **Sentence + one `<details>`.** Each chart states its reading in one sentence
   (`42 runs · 12 rollbacks over 7 days, per one hour, UTC`) and has exactly one
   `<details>` table — the second block in `deployment-activity-card.tsx:344-361` is
   deleted; `md:` visibility decides `open`, not duplication.
8. **Units in the label, muted; values in `tabular-nums`; ids in mono.** Applies to
   every `<td className="text-right">`, every `StatStripItem` value (already), every
   ledger cell (N17, N18, N21 miss it). Prose never gets `tabular-nums`; nothing
   numeric is centred.
9. **Progress bars are numbers with a caption, not decoration.** Each carries
   `role="progressbar"`, `aria-valuenow/min/max`, and the printed `%`; a bar with no
   printed value (N12) is deleted or captioned with its denominator.

## 4. Defect ledger

| # | Defect | Evidence | User-visible consequence |
|---|---|---|---|
| D1 | **3-digit bytes are mangled by 10–100×** — `.replace(/\.?0+$/,'')` strips significant zeros after `toFixed(0)` | `docker/_utils/format.ts:26-30`; verified: `100 MiB → "1 MiB"`, `250 MiB → "25 MiB"` | a 250 MiB volume reads `25 MiB`; every size in 100–999 of a unit is wrong in volumes, volume totals, networks, the image-detail Size field and container image sizes (10 importers) |
| D2 | That bug is untested — the suite only feeds powers of two | `docker/_utils/format.test.ts:10-22` | the worst number in the product passes CI |
| D3 | Three byte formatters, two unit systems | `quantity.ts:7`, `docker/_utils/format.ts:6` (IEC), `docker/images/models.ts:95-102` (decimal) | one image is `250 MiB` in Docker › Images › detail and `262.1 MB` in the Images ledger and the prune dialog |
| D4 | `images/models.ts:96` checks only `null` | same | a negative or `NaN` size prints `NaN B` |
| D5 | Telemetry rewritten in `KB` and `KB/s`, no `formatBytes` | `overview-tab.tsx:153,159,252,258` | `RX total 5242880 KB` instead of `5 GiB`; the rate unit never scales |
| D6 | Line chart interpolates, has no sentence, no data table, no legend unit | `overview-tab.tsx:181-233` | a sampling gap draws a straight line through it — a plateau that never happened |
| D7 | Two identical `<details>` tables per chart | `deployment-activity-card.tsx:344-361` | duplicated table markup, duplicated captions, double tab stops on some breakpoints |
| D8 | Axis-marked runs are the newest 100 regardless of range | `_utils/markers.ts`, caption `:334-336` | a 30-day chart silently under-marks; a spike has no tick |
| D9 | Success rate over a 100-run window presented as the page's rate | `deployments-view.tsx:450`, hint "of finished runs" | the number a reader quotes is not the range's rate; `/analytics` will disagree |
| D10 | "Last deploy succeeded" holds a count of services, no noun | `services-view.tsx:217-228` | reads as a boolean status; a service whose newest run fell outside the window is counted as neither |
| D11 | Percent threshold duplicated as a literal | `vitals-panel.tsx:106,117` vs `platform-verdict.ts:14` (`RESOURCE_PRESSURE_PERCENT = 80`) | the strip can colour "warning" at a level the verdict calls fine |
| D12 | `toFixed(0)` on a live percent | `vitals-panel.tsx:104,115` | 0.4% CPU reads `0%` — an idle-looking node that is not idle |
| D13 | Raw float percent | `service-health-card.tsx:79` | `uptime` can print `99.99999999%`; column width jitters |
| D14 | Success-rate/delta rounding implemented twice | `workload.ts:121`, `analytics/_utils/compare.ts:20` | two rules for one visible fact; a third site (`D13`) obeys neither |
| D15 | CPU/Mem cells print a number with no unit and no `tabular-nums` | `processes-tab.tsx:78-85` | the unit lives only in the header; digits do not align |
| D16 | Memory column mixes `MB` and `GB` | `capacity.ts:33-36` | `1023 MB` next to `1.0 GB` cannot be compared down the column |
| D17 | Node capacity prints decimal `GB` while the image ledger prints `GiB` | `capacity.ts:35` vs `quantity.ts:7` | the same machine's 1 GiB is `1.0 GB` on one page and `1 GiB` on another |
| D18 | Mesh memory bar floors at 4% and hides its denominator | `MeshPulse.tsx:374-382` | a node with 3% of the largest node's memory draws as 4%, and nothing says "of the largest node" |
| D19 | Bar renders `0%` for zero memory instead of the `—` branch beside it | `MeshPulse.tsx:380` vs `:386-392` | "zero memory" and "not reported" are the same empty bar |
| D20 | Layer-average progress | `docker-image-pull-progress-panel.tsx` + `pull-layer-model.ts` | a 2 GiB layer and a 1 KiB layer weigh the same, so "Overall progress 50%" can mean 2% of bytes |
| D21 | Unrounded progress strings | `docker-scan-stack-panel.tsx:234,315,399` | `66.66666666666666%` in a 1.5px-tall bar's label |
| D22 | Dead byte totals that fold null to 0 | `settings/_utils/maintenance.ts:120,129` | ready to understate the moment someone mounts it; masked today only because nothing renders it |
| D23 | Dead sparkline, aria-hidden, no unit/axis/table | `projects/_components/sparkline.tsx:43` | decoration waiting for an importer; contradicts 06 §6.6 |
| D24 | Quorum exists only as dialog arithmetic | `node-lifecycle-guard.ts:7`; `node-actions-menu.tsx:28` | no page states `Managers 1 of 1 — changes allowed`; ownership is wave-3 14, the number is still absent |
| D25 | Two integers in one slot | `docker-view.tsx:216-222` | `Networks / volumes 12 / 3` cannot be read as a value or compared across days |

## 5. New features & actions

Wave-3 already owns `MetricChart`, the gap band, the `<details>` primitive, per-card
`Freshness`, the health panel's check age and `QuorumReadout`. New here only:

| # | Capability | Value | Surface | Data / API | Effort | Depends on |
|---|---|---|---|---|---|---|
| 1 | **Unit-locked number formatters as the only path** — `formatBytes`/`formatPercent`/`formatDuration`/`formatRate` in `lib/format/quantity.ts`, plus a lint rule banning `toFixed(`, `String(x)%` and `KB`/`MB`/`GB` literals in `apps/web/src/**/*.tsx` | D1/D3/D4/D5/D13/D14/D21 become unrepresentable, not just fixed | every numeric render | none | S | 06 |
| 2 | **Window-stamped figures** — every count/rate/ratio carries its window in the same label (`Runs (first 100)`, `Success rate (last 7d)`, `Uptime (24 h)`), one `figuresAreComparable(a, b)` guard that returns `false` when the windows differ | a reader can tell that two numbers are not the same quantity | deployment/service/project strips, health panel | the window already travels in each query | S | 26 P1 |
| 3 | **Byte-weighted aggregate for transfer/scan bars** — `weightedProgress(rows, {weight: bytes})`, used by pull, scan and any future transfer | "Overall progress" means what it says | pull panel, scan panel | per-layer total bytes (present) | S | — |
| 4 | **Aggregate provenance line** — one muted sentence under a strip listing the distinct sources and their as-of, or "3 sources, oldest 12:03 UTC" | a strip of 5 numbers from 5 reads stops presenting itself as one snapshot | every `StatStrip` | the query keys already exist | S | 26 `Freshness` |
| 5 | **Copy the figure** — `⌘`-click a value copies `label: value (unit, window, as-of)` for tickets | the number leaves the console with its caveats attached | strip values, ledger cells | none | S | 2 |

Not proposed: chart thresholds (no evaluator), chart export, a second percent format
for telemetry, per-number sparklines (06 §3.5 deletes the concept).

## 6. Acceptance criteria + cross-slice notes

1. `grep -rn "KB\|MB\|GB" apps/web/src --include=*.tsx` returns only tooltips and
   literal *labels* in forms (`Memory (MB)`); every rendered size comes from
   `formatBytes`, and `formatBytes(250*1024*1024) === '250 MiB'`,
   `formatBytes(100*1024*1024) === '100 MiB'` are tests.
2. One `formatPercent`; no tsx contains `toFixed(` or `` `${x}%` ``; `formatPercent`
   prints integers ≥10 and one decimal below, asserted at `0.4%`, `9.95%`, `100%`.
3. `/deployments` and `/analytics` print the same success rate for the same window, or
   both print their window in the label; no strip shows a rate without `first N` /
   `last 7d` in the same line.
4. Each of the two live charts has one sentence, exactly one `<details>` table, a
   zeroed Y, and `connectNulls={false}`; a payload with a `null` bucket renders a gap,
   asserted in a test.
5. No bar renders without a printed value and a denominator; `MeshPulse` either
   captions "of the largest node" or the bar is deleted; `Math.max(4,` appears nowhere.
6. `Sparkline`, `pushPoint`, `summarizeDiskUsage`, `formatPercentWhole`,
   `docker/images/models.ts:formatBytes` and one of the two duplicate `<details>`
   blocks are gone, with no remaining importer.

Cross-slice notes: **06** owns the primitive and `<details>` anatomy — this slice
supplies the per-kind precision table it left open. **26** owns the analytics numbers
and the check age; D8/D9 restate its P1/P4 as defects, not proposals. **24 (time)**
owns relative/absolute time and the as-of wording in §5.4. **14 (membership)** owns
`QuorumReadout`; D24 records that the number is absent, not how to lay it out.
**21 (tables)** owns numeric column alignment; §3.8 is the *number* rule.
**37 (capacity)** owns headroom prose; D16/D17 are unit defects inside it.
