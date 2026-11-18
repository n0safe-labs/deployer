# 31 — Status vocabulary across every surface

Slice 31. Lens: every status model in the tree — the raw values, the words shown,
the colour/tone, the dot/icon, and every surface it reaches. Baseline: the
`deployer-wave2` working tree. No code is changed here.

## 1. Scope & method

Enumerated by script over `packages/contracts/{common,entities}/src` and by grep
over `apps/web/src`:

| Thing | Count | Where |
|---|---|---|
| declared status/state/phase enums | **32** | 28 Zod schemas, 4 duplicated definitions |
| distinct raw values across them | **80** | — |
| values with an entry in `STATUS_META` | **28** (35%) | `components/dashboard/status.tsx:118-164` |
| values that fall through to `UNKNOWN` | **52** (65%) | same fallback at `:166-169` |
| tone-mapping adapters (each re-derives its own words) | **14** | see §2 tables |
| `StatusBadge` JSX sites / files | 44 / 33 | `grep -rn '<StatusBadge'` |
| `StatusDot` JSX sites | 10 | same |
| status tokens | 5 | `vendor/packages/ui/src/styles/globals.css:160-164, 234-238` |
| status primitives | 3 (`StatusBadge`, `StatusDot`, `statusLabel`) | `status.tsx` |

Method: for each model, resolve the raw value through `statusMeta()`
(`status.tsx:166`), then through the adapter that actually renders it, and record
both. A model with no adapter is recorded as such.

## 2. Current state, element by element

### 2a. Deploy lifecycle

| Model | Values | Words shown | Tone | Dot | Surfaces | Verdict |
|---|---|---|---|---|---|---|
| `deploymentStatusSchema` (`platform-domain.schema.ts:4-12`) | pending, queued, building, deploying, success, failed, cancelled | Pending, Queued, Building, Deploying, Success, Failed, Cancelled | 4 of 5 tones: pending→amber, building/deploying→sky, success→live, failed+cancelled→rose | 8 px `size-2`, ping for sky | runs table `deployments-table.tsx:198`, run detail, node deployments tab, timeline terminal step | 7 values → 4 distinguishable renderings; `pending`/`queued` and `building`/`deploying` differ only in the word |
| `deploymentPhaseSchema` (`:16-26`) | queued, pulling_source, building, copying_files, creating_symlinks, updating_routes, health_check, active, failed | **no mapping** — the row field is `phase: z.string().nullable()` (`deployment/base.schema.ts:99`), printed raw as `[pulling_source]` (`deployment-logs-viewer.tsx:99`) | none | none | log console only | enum never reaches a badge; 7 of 9 values have no display at all, and the two that leak print snake_case |
| `deploymentExecutionStateSchema` (`deployment/execution.schema.ts`) | queued, running, cancellation_requested, cancelled, failed, completed, resumable, resuming | — | 2 of 8 mapped | — | no UI consumer | unused model |
| `deploymentQueueJobStatusSchema` | queued, claimed, running, succeeded, failed, cancelled | — | 4 of 6 mapped (`claimed`, `succeeded` → Unknown) | — | no UI consumer | `succeeded` is unmapped while `success` is mapped |
| `rollbackStatusSchema` (`:30-38`) | pending, in_progress, completed, failed, cancelled | would render In Progress etc. | `in_progress` unmapped → Unknown | — | hook exists, unused (`hooks.ts:130-136`) | a running rollback would read *Unknown*, neutral |
| `previewDeploymentStatusSchema` (`:123-130`) | pending, building, deploying, active, failed, deleted | — | `deleted` unmapped → Unknown | — | no UI consumer | no exit-state wording |

### 2b. Fleet, node, cluster

| Model | Values | Words shown | Tone | Dot | Surfaces | Verdict |
|---|---|---|---|---|---|---|
| `NodePresence` (derived, `nodes/_utils/node-presence.ts:14`) | this-node, online, stale, offline | **This node**, **Online**, **Stale**, **Offline** | primary (not a status tone), live, amber, neutral | inherited badge dot | nodes table, node detail, nodes filter | only model whose labels are hand-written per value (`presence-badge.tsx:16-30`) |
| `NodeEngineState` (derived, `node-engine-state.ts:8`) | active, drained, down, unknown | Active, Drained, Down, Unknown | live, amber, rose, neutral | inherited | node overview, engine badge | `availability: pause` is rendered as **Drained** (`:21-22`) |
| `NodeScheduling` (`mesh-pulse-model.ts:16`) | schedulable, drained, paused | (blank), Drained, Paused | text only | none | mesh pulse | second, contradictory scheduling model — keeps the three states the engine badge collapses |
| `dockerFleetServerStatusSchema` (`docker/runtime.schema.ts:354-358`) | active, suspect, draining, revoked | Active, Suspect, then **Unknown** for draining/revoked | live, amber, neutral, neutral | inherited | none yet | 2 of 4 values collide into one word |
| `clusterMembershipStateSchema` (`swarm/cluster.schema.ts:19-24`) | active, leaving, down, quorum-lost | — | 1 of 4 mapped | — | no UI consumer | `quorum-lost` (the worst state in the product) has no rendering |
| `clusterSwarmRoleSchema` / `clusterPlatformRoleSchema` | manager/worker/none; both/control/worker | raw | none | — | node tables print raw | role, not status — correctly outside the tone scale |
| `meshNodeLifecycleStateSchema` (`mesh/topology.schema.ts`) | discovering, connecting, healthy, degraded, suspect, isolated, leaving | — | 4 of 7 mapped | — | no UI consumer | `isolated` unmapped |
| `meshLinkStateSchema` | up, degraded, down | **up is unmapped**; LinkPathBadge instead maps `path` (`self/direct/trying/relay/passive`) to healthy/pending/degraded | mixed | inherited | network page | the enum and the badge are different models; `up` would read *Unknown* |
| `serviceLifecycleSchema` (`common/environment.schema.ts:125-131`) | running, degraded, starting, stopped, maintenance | — | `maintenance` unmapped | — | no UI consumer | — |

### 2c. Docker

| Model | Values | Words shown | Tone | Dot | Surfaces | Verdict |
|---|---|---|---|---|---|---|
| `dockerContainerStatusSchema` (`docker/common.schema.ts:3-12`) | created, running, paused, restarting, exited, dead, unknown | raw word, `capitalize` | **two adapters disagree**: `StatusBadge` → live/neutral/neutral/amber/neutral/rose/neutral; `container-status-badge.tsx:6-14` → exited **destructive**, restarting secondary | inherited | containers list (`container-status-cell.tsx`), docker overview, container modal header, detail modal | same container state reads *danger* in one surface and *neutral* in another |
| `dockerContainerHealthSchema` (`:14-20`) | healthy, unhealthy, starting, none | "Health check starting" / "Health check unhealthy" | live, rose, amber, (hidden) | suppressed (`showDot={false}`) | containers list, container modal | word is a sentence fragment, not a status word |
| `dockerContainerProcessStateSchema` | running, sleeping, idle, stopped, zombie | raw | `sleeping`, `zombie` unmapped | — | process table | `zombie` reads *Unknown* |
| `dockerStackStatusSchema` | healthy, degraded, failed, provisioning, paused, unknown | — | `provisioning` unmapped | — | stacks surfaces | active work reads *Unknown* |
| `dockerStackActivityStatusSchema` | success, failed, pending | — | 3/3 | inherited | stack activity | — |
| `dockerRegistryStatusSchema` | healthy, degraded, offline, unknown | — | `offline` unmapped | — | registries | *offline* and *unknown* share one rendering |
| `dockerOperationProgressStatusSchema` / `…RuntimeActivityStatusSchema` | queued/running/success/failed; queued/running/completed/error/info | — | 4/4; `info`, `error` mapped, `completed` mapped | inherited | activity table, progress panel | — |
| image pull (`docker-image-pull-progress-panel.tsx:31`) | idle, queued, pulling, complete, error + layer waiting/downloading/extracting/done | Initializing, Queued on server, Pulling…, Complete, Failed | raw palette `sky-500`/`emerald-500`/`amber-500` (`:99-130`) | Loader2 spinner | create-container modal, security flow | bypasses the token system entirely |
| `dockerImageScannerStatusSchema` | completed, failed, unavailable, skipped | — | — | — | security flow | **`skipped` has no exit state**: nothing distinguishes "not scanned" from "clean" |

### 2d. Network, providers, environments

| Model | Values | Words shown | Tone | Dot | Surfaces | Verdict |
|---|---|---|---|---|---|---|
| `edgeHealthSchema` (`ingress/edge-providers.schema.ts:112-117`) | healthy, degraded, down, unknown | Healthy, Degraded, **Down**, Unknown | down is shimmed to `failed` (`network-copy.tsx:63-71`) | inherited | network page, provider pages | the shim exists only because `down` is a *node* word for a *provider* fact |
| DNS record status (`network/_components/dns-records-table.tsx:20-28`) | synced, manual, error | "in sync", "create it yourself", "failed" | live/amber/rose via a local map | inherited | network page | third wording for `error` |
| `verificationStatusSchema` | pending, verified, failed | — | 3/3 | — | domain pages | — |
| `variableResolutionStatusSchema` | pending, resolved, failed | — | `resolved` unmapped | — | — | — |
| `environmentStatusSchema` (`platform-domain.schema.ts:58-64`) | healthy, updating, error, pending, inactive | Healthy, Updating, Error, Pending, **Inactive** | live, neutral (`updating` unmapped), rose, amber, neutral | inherited | environments table `EnvironmentsTable.tsx:111`, env editor | `updating` — the only state a deploy shows — is *Unknown* |
| environment pause (`environment-deployability.ts:14`) | `isActive === false` | **paused** | neutral | none | environments table `:88-96` | same fact as `status: inactive`, different word |
| service active flag (`services-view.tsx:430-436`) | isActive | Active / **Inactive** | live / neutral | inherited | services list, dependency graph | "Inactive" is the third meaning of the neutral word |
| lane state (`ingress/lanes.schema.ts:38`) | local, private, public + `enabled`/`paused` | "off" outline badge + `opacity-60` + dashed border (`network-view.tsx:88-105`) | **none** | none | network page | state is expressed by opacity alone |
| provider connection (`admin/providers/_lib/provider-status.ts:8-14`) | connected, configured, degraded, error, inactive, unknown | "Connected as …", "Configured", "Needs attention", "Disabled" | `configured` **unmapped → Unknown grey with CircleHelp** | inherited | all provider pages | "Configured" and "unknown" are visually identical |

### 2e. Org, setup, approval, incident

| Model | Values | Words shown | Tone | Dot | Surfaces | Verdict |
|---|---|---|---|---|---|---|
| `accessRequestStatusSchema` (`identity/modules/approval:8-14`) | pending, approved, denied, expired, consumed | — | 2 of 5 mapped (`expired`, `consumed` → Unknown) | — | approval surfaces | no badge adapter exists; only `severity` is coloured |
| `invitationStatusSchema` (`identity/modules/invitation/schema.ts:4-9`) | pending, used, expired, revoked | only `pending` queried (`pending-invitations-card.tsx:51`) | none | none | settings → users | 3 of 4 values have no display |
| `attentionSeveritySchema` (`bff/modules/attention:53`) | blocking, action | Blocking, Action needed | rose / amber (`inbox-item-row.tsx:61-65`) | 8 px, `size-2` | inbox rows | a severity axis sharing the status tone scale |
| `incidentStatusSchema` (`common/operations.schema.ts:16`) | open, mitigated, resolved | — | — | — | **no UI consumer** | the whole enum has no surface |
| `setupStateSchema` ×2 | `setup/index.ts:9-16` (6 values) vs `setup/state.schema.ts:3-10` (5 values) | raw | none | none | setup app | two enums, same name, different values |
| `setupStepStatusSchema` ×2 | pending/in_progress/completed/**failed**/skipped vs …/**blocked**/skipped | raw | 2 of 5 mapped | step icon | setup wizard | `failed` exists in one enum, `blocked` in the other |
| `templateStatusSchema` | draft, active, deprecated, archived | raw | `active` mapped only | — | templates | lifecycle vocabulary |
| `activities`/`operationsDeploymentStatusSchema` | success, failed, rolled-back, in-progress | raw in tables | `rolled-back`, `in-progress` unmapped | — | analytics runs table | column prints the raw value (`analytics` markers table) |

## 3. Target specification

**Four words for a run.** `queued` (absorbs `pending`, `created`), `building`
(absorbs `deploying` once deploy starts is a phase, not a word), `succeeded`,
`failed`, `cancelled` — where `cancelled` is *neutral*, not danger. Already
decided in `wave-3/25-deployments.md:15-18`; this slice adds the mapping table
the decision lacked:

| raw | word | tone |
|---|---|---|
| pending, queued, created, retrying | Queued | idle |
| building, deploying, pulling, copying, syncing, connecting, restarting, initializing | Building / Deploying (phase shown in the timeline, not the word) | busy |
| success, completed, active, deployed, healthy, passing, verified, synced, connected | Succeeded | ok |
| failed, error, down, dead, unhealthy, crashloop, rejected, quorum-lost, unavailable | Failed | err |
| cancelled, canceled, stopped, exited, paused, inactive, skipped, drained, maintenance | Cancelled / Stopped / Drained (own word, one tone) | idle |
| unknown, undefined, unmapped | Unknown | idle + dashed border |

**One tone scale** — the five tokens in `globals.css:160-164`, no new ones:
`ok` (`--status-live`), `warn` (`--status-pending`), `err` (`--status-danger`),
`busy` (`--status-busy`), `idle` (`--status-idle`). `busy` carries the only
motion. Severity is *not* a tone: `attention.severity` maps `blocking→err`,
`action→warn` and must say so in one place.

**One dot rule.** 8 px (`size-2`) everywhere; 6 px (`size-1.5`) is deleted from
`freshness.tsx:93` and `env-badge.tsx:81`. Dot visible for `busy` (2 s pulse,
`motion-reduce` off) and `err`; hidden when the badge already has a semantic
icon. `aria-hidden` unless it is the only signal, in which case `role="img"` +
label, as `StatusDot` already does (`status.tsx:209-213`).

**`Status` primitive API** — one component, four props, no per-call maps:

```ts
Status({
  model: 'deployment' | 'container' | 'containerHealth' | 'nodePresence'
       | 'nodeEngine' | 'environment' | 'provider' | 'edge' | 'stack'
       | 'registry' | 'approval' | 'invitation' | 'setupStep' | 'lane',
  value: string,               // the raw enum value, never a pre-mapped word
  form?: 'dot' | 'badge' | 'text',
  size?: 'sm' | 'md',
})                            // pulse and icon are derived from the tone, never passed
```

`statusMeta(status)` and the free-string lookup are deleted. A call site that
passes `status="degraded"` to mean *stale* (there are four) becomes
`model="nodePresence" value="stale"`.

## 4. Defect ledger

| # | Defect | Evidence | User-visible consequence |
|---|---|---|---|
| S1 | **Seven enums render as five words.** `StatusBadge` collapses any string into five tones and humanises the raw value; 52 of 80 declared values are absent from the table | `status.tsx:118-169` | `draining`, `revoked`, `quorum-lost`, `provisioning`, `isolated`, `configured`, `zombie`, `succeeded` all read *Unknown* — a real state silently presented as "we don't know" |
| S2 | **`cancelled` renders as danger** | `status.tsx:149-150` | A user-initiated cancel reads as a failure; the runs table's only saturated colour is spent on an intentional action |
| S3 | **Environment names are colour-coded as health** — production is `--status-danger`, staging `--status-pending` | `env-badge.tsx:23-37` | *Production* looks *Failed* in every table; the lamp means lane, not condition |
| S4 | **`drained` is read by `pause`** | `node-engine-state.ts:21-22` | An operator who paused a node is told the node is drained, and cannot tell which knob they turned |
| S5 | **`inactive` means paused** | `environmentStatusSchema:58-64` vs `environment-deployability.ts:14`; also `service.isActive` → "Inactive" (`services-view.tsx:430-436`) | Three different facts (env paused, env inactive, service disabled) share one neutral grey word |
| S6 | **A status with no exit state** — `deploymentPhaseSchema` has no `cancelled`, and the column is a free `string` | `platform-domain.schema.ts:16-26`, `deployment/base.schema.ts:99` | A cancelled run keeps its last phase (`building`); logs show `[building]` for a run that is over |
| S7 | Same container state, two tones | `container-status-badge.tsx:6-14` vs `status.tsx:158-161` | `exited` is red in the detail modal and grey in the list; restart flips |
| S8 | `offline` unmapped but `down` mapped; `up` unmapped | `status.tsx:143-148` | A *down* link and a *healthy* link differ in tone; an *up* link and an *unknown* one do not |
| S9 | `configured` (a healthy, stored-credential state) renders as Unknown grey | `provider-status.ts:80-90` + `status.tsx:166-169` | Verified-by-design alternatives to "Connected" are indistinguishable from "not connected" |
| S10 | Two node scheduling models with different state sets | `node-engine-state.ts:8` vs `mesh-pulse-model.ts:16` | The same node reads *Drained* on one page and *Paused* on another |
| S11 | Two same-named setup enums with different values | `setup/index.ts:9-16,58-64` vs `setup/state.schema.ts:3-10,33-39` | Type-safe code can produce a status the renderer has never seen |
| S12 | Lane state is expressed by `opacity-60` + dashed border | `network-view.tsx:88-92` | Invisible to screen readers and to any contrast audit; "off" is a word only on the badge |
| S13 | `freshness`, `image pull`, `inbox` and `analytics` bypass tokens (`bg-warning`, `sky-500`, `emerald-500`) | `freshness.tsx:58-62`, `docker-image-pull-progress-panel.tsx:99-130` | The same "in progress" is sky in one place and amber in another |
| S14 | 14 adapters each re-derive words from a raw string; 6 of them are local `STATUS_VARIANT` maps | `container-status-badge`, `layers-tab`, `join-tokens-list`, `secrets-view`, `agent-auth-panel` ×2, `dns-records-table`, `network-copy` ×2, `node-fleet-tab:20-25`, `engine-badge`, `presence-badge` | Adding one state requires editing up to fourteen files; `node-fleet-tab` invents `degraded` for every unlisted Swarm task state |

## 5. New features & actions

| # | Feature | Surface | Data need | Effort |
|---|---|---|---|---|
| N1 | **Exhaustive coverage test** — generate the value list from each `z.enum`, assert every value has a word in the vocabulary table; a new enum value fails CI | `packages/contracts`, vitest | none | S |
| N2 | **Unmapped marker** — an unmapped value renders its raw token in mono with `data-unmapped`, never the word "Unknown" | `Status` | none | S |
| N3 | **Run status transition log** — ordered `(at, from, to, actor)`, so "cancelled after 40 s of building" is answerable | run detail timeline | `deploymentStatusHistory` | M |
| N4 | **Scheduling as a first-class fact** — `schedulable` / `paused` / `drained` on the node model, rendered beside presence | node list, node detail, mesh pulse | API field (engine already reports it) | S |

Not proposed again: the `Status` primitive and `semantic-colour.ts`
(`wave-3/04-components.md:96,143`), four run words and neutral cancel
(`wave-3/25-deployments.md:15-18`).

## 6. Acceptance criteria + cross-slice notes

1. Every value of every model in §2 resolves to a word through the vocabulary
   table; a generated test asserts the count (today 28 of 80 are in
   `STATUS_META`, and 52 fall through to *Unknown*).
2. `cancelled` has tone `idle`; the runs table's only `err` row is a failed run.
3. `EnvironmentBadge` has no `--status-*` class; environment chips are
   distinguishable in greyscale.
4. `pause` and `drain` render two words; `service.isActive=false`,
   `environment.isActive=false` and `environment.status='inactive'` render one
   word each, and they are different words.
5. Every dot is 8 px; `size-1.5` appears in zero status files.
6. `deployment.phase` is typed by the enum and has a `cancelled` member, or the
   column is dropped from the log renderer.
7. `incidentStatusSchema`, `accessRequestStatusSchema` and
   `invitationStatusSchema` either get a surface or are deleted from the
   contracts; an enum with no consumer is not documentation, it is drift.

Cross-slice: 04-components owns the primitive and the semantic-colour module;
25-deployments owns the run words; 30-naming owns the words themselves; 32
(icons) owns the mark and must consume `tone` rather than pick icons; 03
(operations) owns inbox severity, which must not become a sixth tone; 13
(analytics) owns the run markers that currently paint every marker
`--status-idle` regardless of outcome.
