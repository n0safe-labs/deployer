# 24 — Status, environment & colour system redesign

## Verdict

The console asks five questions — *how is it doing?*, *which lane?*, *how bad?*, *is the
integration live?*, *how old is this data?* — and answers all five with ad-hoc colour.
`status.tsx` is not a system: two tables disagree (`:55-108` vs `:156-201`), a third hides in
`container-status-badge.tsx`, and `env-badge.tsx`, `environment-view.tsx:70-75`,
`graph-env.ts:19-24`, `layerTone`, `LEVEL`, `STATUS_VARIANT` and `TONE_DOT` add more. One status
is red on one surface and grey on the next; "unknown" renders as a healthy grey pause icon; and
`StatStripItem` paints a **fill** behind a figure (`StatStrip.tsx:112-119`), white-on-green at
~1.6:1 (01 F1, 09-06, 13 A15). One vocabulary, one owner, one axis at a time.

## The single semantic model

**One module:** `apps/web/src/components/dashboard/semantic-colour.ts`. It is the only file in
`apps/web` allowed to contain a `text-`/`bg-`/`border-` colour class. Axes stay separate because
their values are not interchangeable: `production` is not "healthy", `stale` is not "degraded",
`cancelled` is not "failed".

```ts
export type Tone = 'ok' | 'warn' | 'crit' | 'info' | 'idle' | 'unknown'

export interface Channels {
    text: string   // text-status-*        labels, figures, icons
    tint: string   // bg-status-*/10       badge fill
    fill: string   // bg-status-*          dot, bar, meter, chart series
    border: string // border-status-*/40  badge edge (or dashed for unknown)
    ring: string   // ring-status-*/25    focus/selection halo
}
export const TONE: Record<Tone, Channels>

export type Axis = 'status' | 'environment' | 'severity' | 'provider' | 'freshness'
export interface Entry { tone: Tone; label: string; icon: LucideIcon | null; reason?: string }

/** The only function that turns a value into colour + label. Unknown input → tone 'unknown'. */
export function resolve(axis: Axis, value: string | null | undefined): Entry
```

Rules the module enforces, and a lint/test matrix checks:

1. **Axis → tone → channel.** No caller picks a channel: `StatusBadge` always uses
   `text + tint + border`; `StatusDot` always uses `fill`; `StatStripItem` always uses `text`.
2. **Solid fill is structural only.** `fill` is legal on a dot, bar, meter or chart series. It
   is never legal behind a glyph or a number. This deletes the 01 F1 class of bug by type.
3. **Unknown is hollow, not grey-solid.** `unknown` = `text-muted-foreground`, `fill: transparent`,
   `border: border-dashed border-muted-foreground/50`, `icon: CircleHelp`. A missing value must
   look *missing* next to a real idle state (`idle` = solid `--status-idle` dot, `Pause`).
4. **Never colour alone.** Every `Entry` carries an icon and a label; `StatusDot` stays
   `aria-hidden` unless `label` is passed.
5. **Label lives with the tone.** `statusLabel`, `environmentLabel`, `providerLabel`,
   `severityLabel` and `freshnessLabel` fold into `resolve`; a value's word and colour cannot drift.

## Vocabulary — one status table

| Value | Tone | Icon | Label | Change vs today |
|---|---|---|---|---|
| `running`, `healthy`, `active`, `success`, `ready`, `connected`, `verified`, `synced`, `completed` | ok | `CircleCheck` | Run / Healthy / … | unchanged |
| `queued`, `pending` | warn | `Clock` | Queued | **was `busy` for `queued`** (`status.tsx:74-81`) — waiting is not working |
| `building`, `deploying`, `starting`, `restarting`, `syncing`, `connecting`, `initializing` | info | `Loader2` (spin) | Building / … | unchanged |
| `degraded`, `warning`, `at-risk` | warn | `TriangleAlert` | Degraded / … | unchanged |
| `suspect` | warn | `CircleAlert` | Suspect | **new** — today falls to grey `UNKNOWN` (04 N-12, `cluster-view.tsx:88-103`) |
| `unverified` | warn | `ShieldQuestion` | Unverified | **new** — today grey unknown; needs a *Verify* action |
| `cancelled`, `canceled` | idle | `CircleSlash` | Cancelled | **was `crit`/`destructive`** (`status.tsx:100,186`; 09-16) — a deliberate stop is not a failure |
| `failed`, `error`, `down`, `dead`, `unhealthy`, `crashloop` | crit | `CircleX` | Failed / Down | unchanged |
| `unreachable` | crit | `WifiOff` | Unreachable | **new** — distinct from engine `down`; operator action differs |
| `draining` | warn | `CircleMinus` | Draining | **new** — today reported as `down` (`mesh-pulse-model.ts:49-55`, 04 N-07) |
| `drained` | idle | `CirclePause` | Drained | **new** — today "Active" green in the cluster table |
| `paused` | idle | `Pause` | Paused | **new** — today reads `live` (04 N-07) |
| `expired` | idle | `CalendarX` | Expired | **new** — certs, invites, approvals; falls to unknown today |
| `stopped`, `exited`, `created`, `idle`, `inactive` | idle | `Pause` | Stopped / Exited | `exited` must stop flipping colour vs badge (01 F2) |
| `null` / unrecognised | unknown | `CircleHelp` | Unknown | never "Production", never `0` (09-07, 12 S-01) |

`statusToneFrom` (`status.tsx:55-108`) is deleted; `StatusDot` resolves through
`resolve('status', …)` too, so dot and badge cannot disagree. `StatusMetric` (`status.tsx:308-372`,
0 call sites, 01 F14) is deleted. `ContainerStatusBadges` (`container-status-badge.tsx`), which
already contradicts the table (`exited` → `destructive` there, neutral here), is deleted in favour
of `StatusBadge`.

**Severity axis** (scan findings, audit): `critical|high` → crit, `medium` → warn, `low` → info,
`info` → idle. Replaces the `critical > 0 ? 'destructive' : 'outline'` ternaries
(`docker/_components/image-detail-modal/security-tab.tsx:165-168`).

**Provider axis** (`admin/providers/_lib/provider-status.ts:9`): `connected` → ok, `degraded` → warn,
`error` → crit, `inactive` → idle, `unknown` → unknown. `inactive` keeps its own word: it means
"switched off on purpose" and needs a *Connect* control; `unknown` means "never probed".

**Freshness axis** (`freshness.tsx:53-69`): `live` → ok, `stale` → warn, value `idle` (never fetched)
→ unknown, `never` → unknown. Not a status: a stale page is not a degraded service.

## Environment — one table, category not state

Environments answer *which lane*, so they render as **outline chip + 6px dot + label** and never
as a filled status badge. That shape rule is what keeps `production` (red hue) distinguishable
from `Failed` (filled red + X icon) without inventing a second red (01 open question).

| Env | Token | Notes |
|---|---|---|
| production | `--status-danger` | hot lane; outline shape keeps it out of the severity channel |
| staging | `--status-pending` | |
| preview | `--mesh` | **was `--primary`** (`env-badge.tsx:26`) — an env chip must not look clickable |
| development | `--status-busy` | |
| unknown / custom | `--status-idle` + `CircleHelp` | no hue, no guess |

Collapse: `envToneClasses`/`envDotClasses` (`env-badge.tsx:23-37`) become one `ENV_META` per
`EnvName`; `environment-view.tsx:70-75` and `graph-env.ts:19-24` import it and are deleted.
`getColorForEnvironment`'s hash-to-hue fallback (`graph-env.ts:27-36`) goes: custom names take
their **kind**'s colour (`stable|preview|ephemeral`, `environment.schema.ts:13`), not a random hue.
Substring matching (`env-badge.tsx:43-48`) becomes exact name + kind — today `preprod` matches
`includes('prod')`. `environmentLabel('')` returns `'Undeclared'`, never `'Production'`
(`:56`, 09-07); kind labels come from one map (15 F-14).

## Node presence — one calculator

`node-presence.ts` (registry: `this-node|online|stale|offline`, 5 min / 24 h) and
`mesh-pulse-model.ts` (engine: `live|stale|down|unknown`) and `nodeEngineState`
(`active|drained|down|unknown`) collapse into one function:

```ts
type NodePresence = 'self' | 'online' | 'stale' | 'draining' | 'drained' | 'paused' | 'offline' | 'unknown'
nodePresence(node, now, liveIds, localId) → { presence, reason, lastSeenAt }
```

`reason` is the sentence duplicated in `presence-badge.tsx`/`engine-badge.tsx` tooltips (04 N-06).
`stale` keeps the 5 min–24 h band; `draining`/`drained`/`paused` are read from
`availability`/engine state *before* the heartbeat check (04 N-07); `offline` is revoked or >24 h.
Badge, pulse, nodes table, cluster table and diagnostics all render `resolve('status', presence)`;
the nodes filter gains `stale` and `draining` (04 N-08).

## Destructive actions

Delete, in this order:

1. `statusToneClasses` as a public export (`status.tsx:43-49`), `statusToneFrom` (`:55-108`),
   `StatusMetric` (`:308-372`). Prereq: the 18 `StatStrip` tone sites move to `TONE[tone].text`.
2. `EnvTone`/`envToneClasses`/`envDotClasses` split (`env-badge.tsx:23-37`); `ENV_META`
   (`environment-view.tsx:70-75`); `ENV_EDGE_COLORS` + hash fallback (`graph-env.ts:19-36`).
3. `STATUS_VARIANT` (`container-status-badge.tsx:6-14`); `layerTone` and the sky/emerald/amber
   status node (`docker-image-pull-progress-panel.tsx:79-95,100-130`); the `LEVEL` colour fields
   (`platform-status.tsx:21-44` — keep its labels, use `TONE`); `TONE_DOT` (`freshness.tsx:65-69`).
4. The 142 raw `text-<hue>-NNN` sites across 35 files (01 F10/F15): `impersonation-banner.tsx:61-63`,
   `database-test-card.tsx:102-118`, `RedeployNeededBadge.tsx:18`, `exposure-card.tsx`,
   `join-paths-card.tsx`, `DomainVerificationSteps.tsx`, `page.tsx:90-114`. Log/terminal panes are
   the only allow-list (`logs/`, `terminal/`, ANSI renderers).
5. The amber reconnect banner (`freshness.tsx:128-151`, 01 F3) → `border-warning-border
   bg-warning-bg text-warning`, detail `text-muted-foreground`.

Risk: a 35-file mechanical migration — enforce it with the lint rule, not review. Prerequisite for
3: `DockerPullLayerRow.status` keeps `done|extracting|downloading|queued`; the UI maps to tones.

## New features & actions

| Feature | Value | Surface | Data | Effort |
|---|---|---|---|---|
| `no-palette-colour` lint rule | makes 01 F7/F10/F15 non-recurring | `tooling/eslint` | none | S |
| `StatusBadge reason` prop + `StatusLegend` | tooltip states the evidence ("last heard 3 min ago"); one popover explains the six tones | status.tsx, help | already computed | S |
| `ChartSeries` tone map | success/failed/in-progress series stop borrowing `--chart-1/4` | analytics cards | none | S |
| `SeverityBadge` | scan/audit/approval severities share one chip | docker scan, audit | existing enums | S |
| `EnvironmentKindChip` | kind (`stable/preview/ephemeral`) named, not printed as a slug | environments table/editor | `environment.schema.ts:13` | S |
| Missing-state controls | `draining`→Activate, `expired`→Renew, `unverified`→Verify, `paused`→Resume, `unreachable`→Retry probe | nodes, domains, certs | existing endpoints except renew/retry | M |

Guardrail 3 holds only if the last row lands: a new state without an exit is a dead end. If an
endpoint is absent, render the state with a disabled action and a stated reason (guardrail 2).

## Implementation plan

1. **Land the module** — `semantic-colour.ts` with `TONE`, `resolve`, five axis tables; unit test
   enumerates every contract enum (`DEPLOYMENT_STATUSES`, `DockerContainer['status']`,
   `NodePresence`, provider status, environment kind) and fails on an unmapped member. No UI change.
2. **Fix the channels** — `text-status-*` for figures; migrate `StatStripItem` and its 18 `tone=`
   sites; delete `statusToneClasses`. Fix `--status-danger` light L `.53`→`.48` and
   `--status-busy` light L `.51`→`.47`; raise `--border` to ≥3:1 both themes (13 A14).
3. **One status table** — delete `statusToneFrom`, `STATUS_VARIANT`, `StatusMetric`; add
   `cancelled/suspect/unverified/unreachable/draining/drained/paused/expired/queued`.
4. **Environments** — export one `ENV_META`; delete the two copies and the hex/hash map; fix
   `environmentLabel('')`; add kind labels.
5. **Presence** — widen `node-presence.ts`, delete `mesh-pulse-model`'s evidence enum, rewire
   badges/table/pulse/filter.
6. **Freshness, charts & lint** — `TONE_DOT` → `TONE`, amber banner → warning triple, `Freshness` on
   analytics/deployments headers (09-17), semantic series map, then the palette-step lint rule with
   a log-viewer allow-list.

## Contrast pairs the tokens must pass

| Pair | Min | Today |
|---|---|---|
| `text-status-{live,pending,danger,busy,idle}` on `--card` and on `--background` | 4.5 | pass (5.2–7.4 light, 9.1–11.8 dark) |
| same text on its own `/10` tint over `--card` and over `--background` | 4.5 | **danger 4.50 / 4.19 (fail)**, busy/`--info-bg` 4.43 (fail) |
| same text on `--{success,warning,danger,info,neutral}-bg` | 4.5 | danger 4.46 (fail) |
| `bg-status-*` dot/bar on `--card` | 3.0 | pass |
| `border-status-*/40` where the border is the only edge | 3.0 | pass after danger fix |
| `--border` on `--background` and `--card` | 3.0 | **2.26 / 2.44 light, 1.26 / 1.24 dark (fail)** |
| `--control-border` on input surface / `--ring` on `--background` | 3.0 | pass (3.43 / 3.36; 4.36 / 7.34) |
| env text/dot on `--card` (production, staging, preview, development) | 4.5 text / 3.0 dot | pass once `preview` uses `--mesh` |
| `unknown` text on `--card` | 4.5 | pass (`muted-foreground` 7.40 / 9.15) |
| chart series vs `--card`, and status series vs each other | 3.0 + legend | `--chart-1..5` pass; semantic series need the new map |

The token tests prove the palette, not consumption (01 systemic 2). Add `semantic-colour.test.ts`
asserting every `TONE` channel is non-empty and no entry uses a raw palette step.

## Acceptance criteria

1. `rg "text-(red|amber|emerald|sky|green|rose|indigo|zinc|slate|violet|orange|yellow)-[0-9]{2,3}"` over `apps/web/src` returns only the log/terminal allow-list.
2. A single status string renders the same tone, icon and label in `StatusBadge`, `StatusDot`,
   `StatStripItem` and the deployments table (table test, one value per enum member).
3. `resolve('status','cancelled')` is `idle`, `resolve('status','suspect')`/`unverified` are `warn`, `resolve('status',null)` is `unknown` — none is `ok`.
4. `EnvironmentBadge` with no environment renders `Undeclared` + hollow unknown chip, never
   "Production"; `preview` renders `--mesh`, not `--primary`.
5. `StatStripItem tone="danger"` sets a text class, never a `bg-` class; no `statusToneClasses` export exists.
6. Every new state in the vocabulary table has a control that leaves it, or a disabled action
   naming the missing endpoint.

## Open questions

- Does `production` keep the red hue (defensible "hot lane") or move to a neutral accent so red is
  severity-only? The shape rule above makes red survive, but it is a product call.
- Is `suspect` (Raft leader) the same fact as `degraded`, or should the cluster expose quorum
  separately so one badge does not have to mean two things?
- Should freshness `stale` be a warning tone at all, or a plain muted timestamp — is stale data a
  condition the operator must act on, or just information?
