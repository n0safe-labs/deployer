# 12 — Command center

Baseline: `/dashboard` after wave 2 — `dashboard-view.tsx`, `_components/{platform-status,attention-queue,changed-feed,vitals-panel,onboarding-checklist,quick-actions,panel,hint}.tsx`, `_utils/platform-verdict.ts` (373 l + 150 l tests), and `bff.attention` (list/seen/snooze/dismiss, `packages/contracts/bff/modules/attention/index.ts`).

Wave 2 gave this page a server-owned queue with per-source `sections` — the truth model is close. What it left is **two computations of the same state on one screen**: `derivePlatformVerdict` re-derives level and counts from admissions, deployments and ingress, while `AttentionQueue` reads the BFF's ordered list. They can disagree, and both print a count. Wave 3 collapses them into one thesis.

## 1. Modern direction

### The ten-second contract

The surface is read, not browsed. Every block must be answerable before the operator scrolls.

| At | Question | Answer comes from | Never from |
|---|---|---|---|
| 0–1 s | Do I need to be here? | thesis band: one level + one sentence | a chart, a greeting, a page title block |
| 1–3 s | Which single row do I open? | first queue row (danger-first, ≤5) | a second list of the same items |
| 3–6 s | Is anything already moving? | change stream, 5 newest | a "live" badge with no timestamp |
| 6–10 s | What platform am I on? | three one-liners: fleet · edge · engine | a cared panel of vitals |

### One state thesis

One level (`healthy · attention · critical · unknown · first-run`), one sentence ≤ 90 characters, one evidence line, one timestamp. The sentence states the aggregate and its count ("2 blocking · edge down, api failed"); it never reuses the first queue row's title as its headline.

The band is a **projection**, not a second derivation. Inputs: the attention response (counts, severities, kinds), the node read-state (one health model, 5 min threshold), and freshness. Deployments, admissions and ingress facts reach the thesis only as attention rows they already produce. `_utils/thesis.ts` (~60 lines, pure) replaces `derivePlatformVerdict` plus `nodeEvidence`.

### Visual language (instrument panel, not dashboard)

- **Type**: thesis at `text-xl`/`font-display`, sentence case, `text-balance`, tabular only for ages. Queue titles 14 px medium; detail 12 px muted; evidence 11 px tracking-wide. No numeral larger than 20 px anywhere on the surface.
- **Colour**: one semantic dot per row (status tokens); the level tints a 2 px left rule and the level word, not the panel background. Everything else is `border`-hairline on `card`.
- **Structure**: no card shadows, no nested cards; `Panel` with a 1 px divider between header and body; the queue row is the row, not a row inside a card.
- **Motion**: rows fade in 120 ms on stream insert; level change cross-fades the word only. No layout animation, no skeleton shimmer beyond 1.2 s, all under `motion-reduce`.
- **Density**: thesis ~88 px, queue row ~56 px, stream row ~40 px, one-liners ~44 px. First viewport ends inside the stream at 1440×900 and inside the queue at 375×667.

### Never on this surface

1. **A repeated count.** Nodes live, open rows, blocking rows and failed rollouts each have exactly one renderer (thesis count, queue header, queue header split, queue row).
2. **An unread source presented as fine.** No "nothing flagged" when a `sections` entry is `ok: false`; no "checked: …" list that includes a source that errored.
3. **The headline restating row one.** The band aggregates; the queue carries rows.
4. **A decorative metric.** CPU%, memory%, uptime percentage, request rate, "cost", sparkline — a number with no decision attached to it.
5. **A top KPI strip** (`StatStrip`, four equal tiles). Counts are prose or row headers.
6. **A header button that only navigates.** "Network" duplicates the rail and ⌘K; verbs belong in queue rows and the palette.
7. **"What changed" over deployments-only data.** A provider disconnect or an admission decision would read as "no change".
8. **A success state without a mutation**, and any `0` standing in for missing data (`unavailable` is a word, not a number).

## 2. Page organisation

One route, `/dashboard`, no tabs. URL state only: `?queue=all|mine`, `?setup=1` (re-open first-run), `?focus=<row>` for deep links. Pagination and the full inbox live at `/operations`; this page caps at five and links out.

```
┌ Command center ───────────────────────────────────────── ⌘K ─┐
│ ● HEALTHY   Nothing needs you. 3 of 3 nodes live.   12 s ago │
│   read: nodes · cluster · edge · deployments · admissions    │
├ Needs you ────────────────────── 0 open ─────────────────────┤
│ Nothing is waiting on a human.                               │
├ What changed ──────────────────────── 5 newest · all → ──────┤
│ ● api  production  succeeded  12 s ago                       │
│ ● web  production  failed      6 min ago            [Retry]  │
├ Fleet 3/3 · 1 manager →  Edge public · healthy →  Engine 12 →
└──────────────────────────────────────────────────────────────┘
```

Critical, with verbs in the rows:

```
│ ■ ACTION REQUIRED   2 blocking, 1 waiting         9 s ago    │
│   edge down · api failed · 2 of 3 nodes silent >5 min        │
├ Needs you ──────────── 3 open · 1 new ─ [mine] [all] ────────┤
│ ■ api — latest deployment failed   4 min  [Retry] [Logs] →   │
│ ■ 2 of 3 nodes silent >5 min       9 min  [Nodes] →          │
│ ▲ edge down — apps unreachable     9 min  [Network] →        │
```

First run — the queue and one-liners are **absent, not empty**:

```
┌ FIRST RUN ───────────────────────────────────────────────────┐
│ No node has registered. Nothing can be scheduled yet.        │
│ [Join a node]   [Setup guide]                                │
│ ✓ Git host    ○ project    ○ public lane    ○ first deploy   │
│ not checked: cluster, edge — no node exists to read them     │
└──────────────────────────────────────────────────────────────┘
Deployments appear here after the first node joins.
```

Empty-but-healthy says "Nothing is waiting on a human"; first-run says what is missing and offers one exit. The two states must never share copy — an empty queue on a platform with zero nodes is a lie by omission.

**One-liners** are links, not panels: `Fleet 3/3 · 1 manager`, `Edge public · healthy`, `Engine 12 containers · 2 unhealthy`. Unread source renders `Fleet not checked` with the retry affordance, never `0`. A one-liner disappears when the platform has no such object (no engine read → no engine line).

**Change stream**: five rows, `kind` on the left as a word, relative age, one status badge, row verb on hover/focus. Until the merged stream exists, the header reads **Recent deployments** — the label is part of the claim. "all" goes to `/deployments`, never to a third activity route.

**Mobile** (<640): thesis first, level word on its own line, evidence collapsed to `read: all` / `not checked: x`; queue shows two rows then "3 more in Operations"; one-liners horizontal-scroll as a single hairline row; stream last.

## 3. Destructive actions

| Remove | Why | Replaced by |
|---|---|---|
| `_components/vitals-panel.tsx` (152 l) + `hint.tsx` (37 l) | Mixed scope (fleet-shaped panel, container-only figures), and unnamed `tabIndex` stops over `aria-hidden` icons | the three one-liners; per-node figures stay on `/nodes/[id]` |
| `_utils/platform-verdict.ts` + `platform-verdict.test.ts` (523 l) | Second derivation of the same state; produces a count the queue also prints | `_utils/thesis.ts` reading attention + node read-state, with a mismatch-free test |
| `_components/onboarding-checklist.tsx` (194 l) | Renders above the thesis, `localStorage` flag, "domain" step links to DNS which cannot satisfy it | first-run variant of the band; per-install server flag; `?setup=1` to return |
| `_components/quick-actions.tsx` "Network" button | Header nav duplicating rail + ⌘K, and a third destination for a task with two already | keep `New project` + `Join node`; ship verbs through ⌘K and rows |
| `PageHeader` usage on this route | Three lines of chrome ("Overview / Command center / description") before the state | band is the top; rail entry is the title; `document.title` carries the level |
| `changed-feed.tsx` "What changed" header | Claims a merged stream over deployments only | rename until `kind` union lands |
| dashboard-local `setInterval` clock | Second ticker beside `RelativeTime`'s shared one | `useNow()` from `components/dashboard` |
| `AttentionQueue`'s own empty/error copy | Duplicates the thesis's "unread" vocabulary in different words | one vocabulary: `read` / `not checked` / `waiting on a human` |

`Panel`, `AttentionQueue`'s list rendering, `ChangedFeed`'s deployment row, `RelativeTime` and the `bff.attention` hook survive. `StatStrip` is not used here and takes no exception.

## 4. New features & actions

| # | Capability | Value | Surface | Data/API need | Effort | Depends |
|---|---|---|---|---|---|---|
| 1 | **Operator brief** | "Since 14:20: 2 new, 1 cleared" — a delta, not a re-read | second line of the band | `attention.seen` watermark + per-row `seenAt` (both exist); deterministic, no LLM | S | — |
| 2 | **Shift handover** | Copyable markdown: open rows by owner, today's deploys, decisions, what was snoozed | queue header → sheet | `attention.list` + deployments + audit range | M | audit read |
| 3 | **Owned queue** | Claim (`?queue=mine`), snooze, dismiss — all reopen on new evidence; per-user, never "assigned to Bob" | queue header filter + row menu | existing `snooze`/`dismiss`/`seen` keyed by fingerprint; claim is a per-user flag, not an assignment API | M | — |
| 4 | **Quick actions** | "Retry deploy", "Review admission", "Open logs", "Join a node" — as verbs, from the row and from ⌘K | row trailing control; ⌘K verbs | `deployment.retry`, approval decisions and the existing join-token flow — all present | S | — |
| 5 | **Merged change stream** | One timeline: deploys, provider changes, admission decisions, so "what changed" is true | change stream | BFF `recentActivity` with `kind`/`href`/`at` | M | BFF |
| 6 | **Setup band** | First-run steps inside the thesis, per-install dismissal, reversible | first-run variant | `setup` state read + per-install flag | S | — |
| 7 | **Stale-page guard** | "as of 4 min — refresh" after a hidden tab; 15 s poll on the queue sources | band timestamp | poll config on deployments/admissions; `visibilitychange` | S | — |

Deliberately absent: alert rules, capacity forecast, deploy calendar, terminal. Each needs a scheduler or contract that does not exist; a card for it is the failure mode this audit removes.

## 5. Implementation plan

1. **Thesis layer** — add `_utils/thesis.ts` (level from attention severities, count from `items`, evidence from `sections`, sentence from the aggregate); delete `platform-verdict.ts`. Test: a mismatch between a failed source and `ok: true` cannot produce `healthy`; the headline never equals `items[0].title`.
2. **Band rewrite** — `platform-status.tsx` becomes `state-thesis.tsx`: title-less top, level + sentence + evidence + `as of`, retry only for `unknown`. Drop `PageHeader` from `dashboard-view.tsx`. Accept: first content in `<main>` is the level word.
3. **Queue truth** — one vocabulary in `attention-queue.tsx`; owner rendered as capability resolved against the session ("you can close this"); add row verbs (feature 4) and the `mine/all` filter; snooze stays refused for blocking rows, and says why.
4. **Delete the right column** — remove `VitalsPanel` and `Hint`; add the one-liner row from `fleet`/`ingress`/`docker` reads; each line renders only when its read succeeded.
5. **First-run + stream** — fold checklist into the band's first-run variant with `?setup=1`; rename the stream to Recent deployments until `kind` exists; per-row `serviceName`/`projectId` come from the deployment row, not the 100-service join.
6. **Capabilities** — brief (1), then handover (2) and the merged stream (5); claim (3) last because it needs a per-user store decision.

## 6. Acceptance criteria

1. `grep -ri "nodes live" apps/web/src/app/dashboard` returns nothing; on screen the node count appears once.
2. With `attention.sections` containing `{name:'edge', ok:false}`, the band never reads `HEALTHY` and its evidence line names `edge` under "not checked".
3. The band's sentence never equals the title of any rendered queue row (asserted in `thesis.test.ts`).
4. Zero nodes: first viewport is the first-run band, no queue panel, no stream, no "Nothing is waiting on a human".
5. Every queue row has age, a closing capability, and at least one control; snooze on a blocking row is enabled only if the server accepts it, otherwise it states the refusal.
6. 30 deployments and 30 nodes: viewport still ends inside the 5 newest changes; no panel grows with the fleet; the one-liner row stays one line at 375 px.
