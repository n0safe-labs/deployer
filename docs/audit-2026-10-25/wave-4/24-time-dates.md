# Slice 24 — time, dates, durations and retention

## 1. Scope & method

Enumerated every place the console renders a moment, an interval, or an age.

| Thing counted | Count | How |
|---|---|---|
| `<RelativeTime>` JSX uses | 37 in 30 files | `grep -rn "<RelativeTime"` |
| `formatDateTime` call sites | 17 | minus imports/exports |
| raw browser-locale date calls | 9 in 7 files | `toLocale*String()` on a date |
| `toISOString()` calls | 50 | serialisation, ids, CSV, scan model |
| formatter definitions | 22 in 9 files, serving 4 concepts | §2.2: absolute 8, age 7, duration 4, countdown 3 |
| time-bearing surfaces | 12 | deployments, nodes, inbox, audit, sessions, tokens, certs, invites, approvals, charts, logs, retention |

Read against this worktree (wave-3 tree + `4ad314f6c`, "one relative-time renderer"); no code changed, every claim is `file:line`.

## 2. Current state, element by element

### 2.1 Surfaces

| Surface | Renderer | Row text · tooltip | Clock | Kind |
|---|---|---|---|---|
| Deployment list | `RelativeTime` `deployments-table.tsx:206`; `formatDuration` `:218` | `3 min ago` (title: UTC datetime) · `3m 05s` | UTC, 30 s tick | age + duration |
| Run detail header | `formatDateTime` + `formatDuration` `deployment-run-detail.tsx:198` | `Sep 14, 2026, 14:30 UTC · 3m 05s and counting` · none | UTC | absolute + duration |
| Run timeline | `formatDateTime` `deployment-timeline.tsx:74`; gap `:30` | absolute per step · elapsed | UTC | absolute + duration |
| Node fleet, Last seen | `<Age>`→`RelativeTime` `nodes-table.tsx:191` | `2 h ago` (title: UTC datetime) | UTC, 30 s tick | age |
| Node detail | — | `lastSeenAt` typed `node-overview-tab.tsx:38`, never rendered | — | missing |
| Inbox row | `RelativeTime` `inbox-item-row.tsx:94`; header `inbox-view.tsx:215` | `first seen 3 min ago` · `read 40s ago` | UTC | age |
| Inbox snooze | `RelativeTime` `inbox-item-row.tsx:77` | `Snoozed until just now` | UTC | **future as age** |
| Inbox approval detail | BFF prose `derive-attention-items.ts:110` | `… · expires 2026-11-17T11:00:00.000Z` | **raw ISO** | absolute |
| Audit table / history / CSV | `formatDateTime` `audit-view.tsx:144`; `toLocaleString()` `resource-history-dialog.tsx:104`; `toISOString()` `audit.service.ts:74` | UTC datetime · `9/14/2026, 2:30:00 PM` (**local**) · `2026-11-03T10:00:00.000Z` | UTC / browser | absolute |
| Sessions (account) | `relativeTime` Intl `security-cards.tsx:451,462` | `3 days ago` / `in 3 days` · none | browser tz, no tick | age + countdown |
| Sessions (admin dialog) | `toLocaleString()` `sessions-dialog.tsx:84,102` | `9/14/2026, 2:30:00 PM` | **browser local** | absolute |
| API key expiry / last use | `relativeTime` `security-cards.tsx:732,736` | `in 12 days` · `2 h ago` | browser tz, no tick | countdown + age |
| Step-up expiry | `toLocaleTimeString()` `step-up-card.tsx:36` | `2:30:00 PM` | **browser local** | expiry |
| Join token / add-node grant | `formatRemaining` `join-tokens-list.tsx:16,132` = `add-node-dialog.tsx:51,145` | `expires in 12:03` | UTC, ticks | countdown |
| Invite expiry | `RelativeTime` `pending-invitations-card.tsx:166` | `expires just now` for any future date | UTC | **future as age** |
| Approval expiry | `expiresIn` `summary.ts:62` via `approval-card.tsx:45` | `expires in 5 min` · none | frozen at first render | countdown |
| Chart axis + marker | `bucketLabel` `range.ts:105`; `formatTime` `deployment-activity-card.tsx:107` | `14:30` (caption `times in UTC` `:245`) · `14:30 UTC` | UTC | bucket / absolute |
| Report period | `day`/`isoDay` `reports-panel.tsx:51,54` | `2026-11-12 → 2026-11-18` | local build, UTC slice | date |
| Service log line | `formatDateTime` `service-output-tab.tsx:155`, `service-events-tab.tsx:514` | `[Sep 14, 2026, 14:30 UTC]` per line | UTC | absolute |
| Docker log line | `formatLogTime` `merge-lines.ts:51` | `14:30:00.000` | UTC, unlabelled | clock |
| Image ledger, Last seen | `formatDate`→`formatDateTime` `images/columns.tsx:121`, `models.ts:93` | `Sep 14, 2026, 14:30 UTC` | UTC | absolute |
| Raw-locale widgets (D6) | `cloudflare-account-card.tsx:89-92`, `secrets-view.tsx:290`, `PushNotificationSettings.tsx:327` | local time / local date | **browser local** | absolute |

### 2.2 The 22 formatters

| Concept | Definitions | Live? |
|---|---|---|
| absolute | `date.ts:67/76/85`, `range.ts:105`, `merge-lines.ts:51`, `scan-model.ts:157`, `reports-panel.tsx:51,54` | all live |
| age | `relative.ts:17`, `workload.ts:56`, `_utils/format.ts:47`, `account/hooks.ts:534`, inline `Intl.RelativeTimeFormat` `agent-auth-panel.tsx:114`, `api-keys-panel.tsx:64`, `security-panel.tsx:56` | 4 live, **3 dead** |
| duration | `workload.ts:44` (ms), `quantity.ts:36` (s), `_utils/format.ts:75`, `timing/client.tsx:62` | 1 live, **3 dead** |
| countdown | `summary.ts:62`, `join-tokens-list.tsx:16`, `add-node-dialog.tsx:51` (copy) | all live |

Dead = no production caller, only its own test: `workload.formatRelative`, docker
`formatRelativeTime` / `formatDurationSeconds`, `quantity.formatDuration` /
`formatPercent*` (`quantity.formatBytes` has one caller, `MeshPulse.tsx:280`).

### 2.3 One clock, three staleness windows

`ONLINE_WINDOW_MS` / `STALE_WINDOW_MS` = 5 min / 24 h (`node-presence.ts:18-19`,
fleet table); `NODE_STALE_MS` = 10 min (`platform-verdict.ts:11`, verdict prose);
`NODE_STALE_MS` = 5 min (`mesh-pulse-model.ts:6`, mesh pulse). Same name, two
values, three answers.

## 3. Target specification — one time contract

**T1 — absolute is UTC and labelled.** `formatDateTime` only
(`Sep 14, 2026, 14:30 UTC`); the zone comes from the formatter constant, never
from the runtime.

**T2 — relative is `<RelativeTime>` only.** One component, one wording table,
30 s tick, absolute in `title`; ages only, so a future moment never reaches it.

**T3 — duration has one shape.** `formatDuration(seconds)`:
`45s` · `3m 05s` · `2h 10m` · `1d 4h`, seconds zero-padded so the column does not
jitter. One implementation (move `workload.ts:44` into `lib/format/quantity.ts`,
delete the other three).

**T4 — countdown is its own renderer.** `ExpiryBadge` takes the absolute expiry,
re-renders from `useNow`, prints `expires in 12 min`, greys to `expired` at zero,
keeps the UTC string in `title`. Invite, approval, session, token, preview and
step-up all use it; no `Date.now()` in render.

**T5 — timezone.** Server owns the clock; the browser never contributes a zone.
Browser-local `toLocale*` is deleted from product surfaces (devtools may keep it).
A chart axis carries one caption (`times in UTC`) and nothing else.

**T6 — ISO is a transport, not a label.** Allowed in `<time dateTime>`, `title`,
download filenames and CSV cells; never in prose, a table cell or a badge.

**T7 — one staleness module.** `lib/format/presence.ts` exports `LIVE_MS = 5 min`
and `STALE_MS = 24 h`; the verdict prose interpolates them instead of declaring
its own.

Per element: keep `RelativeTime`, `formatDateTime`, `bucketLabel`, the axis
caption; rewrite `expiresIn` as `ExpiryBadge`; merge the 3 live age renderers into
T2 and the 4 duration renderers into T3; delete the 3 dead formatters and all 9
raw-locale calls.

## 4. Defect ledger

- **D1 — raw ISO in the approval detail.** The BFF writes `expires
  ${approval.expiresAt.toISOString()}` into `detail`
  (`apps/api/tier/bff/src/modules/attention/derive-attention-items.ts:110`) and the
  inbox prints `detail` verbatim (`inbox-item-row.tsx:82`): the approver reads
  `expires 2026-11-17T11:00:00.000Z`, while the web `ApprovalCard` shows a relative
  label for the same request.
- **D2 — two relative-time implementations, plus three dead ones.** Live
  `formatRelative` (past-only) and `relativeTime` (Intl, future-aware) disagree on
  wording (`2 h ago` / `2 hours ago`) and on future handling; two more are dead —
  five implementations of one concept.
- **D3 — a past-only formatter renders future expiries.** `formatRelative` clamps
  to `just now` (`relative.ts:24`), yet `pending-invitations-card.tsx:166` prints
  **`expires just now`** for every pending invite and `inbox-item-row.tsx:77`
  prints **`Snoozed until just now`**. A pending invite reads as expiring now; a
  snooze reads as ending immediately.
- **D4 — "just now" forever.** `expiresIn(request.expiresAt)` runs during render
  with `Date.now()` (`summary.ts:64`, `approval-card.tsx:45`) and the query has no
  `refetchInterval` (`domains/approvals/hooks.ts:28-32`, only `staleTime: 15_000`),
  so an idle reviewer sees `expires in 5 min` indefinitely, past expiry included.
  `relativeTime` has the same wall-clock read at `hooks.ts:542`.
- **D5 — durations formatted three ways.** `3m 05s` (`workload.ts:50`),
  `12m 3s` (`_utils/format.ts:92`, no pad), `12:03` (`join-tokens-list.tsx:22`).
  The brief's `723s` does not exist; the real pair is `05s` vs `3s`, and the token
  countdown uses a clock shape beside them.
- **D6 — timezone mismatch between server and browser.** Nine widget-scale
  surfaces print local time: audit history (`resource-history-dialog.tsx:104`),
  sessions (`sessions-dialog.tsx:84,102`), secrets (`secrets-view.tsx:290`), DNS
  provider check (`cloudflare-account-card.tsx:89-92`), push devices
  (`PushNotificationSettings.tsx:327`), step-up (`step-up-card.tsx:36`) — while the
  rows directly above them are UTC. Same event, two hours, no label.
- **D7 — expiry with no countdown.** Session, API-key, approval and step-up
  expiries never tick. Preview TTL is enforced at 72 h but never shown —
  `expiresAt` exists (`packages/contracts/runtime/modules/deployment/previews.ts:17`)
  and no web file consumes `listServicePreviewsContract`, so a preview dies with
  no warning.
- **D8 — retention claims the sweep does not honour as written.** The card says
  *"Max successful deployments"* (`general-view.tsx:534`) but the policy deletes
  every older **terminal** run, failed and cancelled included
  (`deployment-retention.policy.ts:51-55`); it says *"Changes apply on the next
  deploy"* (`:580-582`) while the sweep runs on a 5-minute timer
  (`deployment-retention.service.ts:29`); and the switches have no "unset" state —
  the UI defaults `?? false` (`general-view.tsx:101-103`) while the policy treats
  an absent `autoCleanup` as *on, keep 5* (`policy.ts:30-31`), so another client's
  service can be pruning while the console shows "Auto cleanup: off".
- **D9 — three answers to "is this node stale?"** 5 min, 10 min, 5 min, two
  exported under the same name (§2.3); between minute 5 and 10 the fleet tab says
  `online` while the verdict counts the node silent.- **D10 — four things named `formatDate`, three behaviours.** `date.ts:76` gives
  `Sep 14, 2026`; `helpers.ts:13` the full UTC datetime; `profile-form.tsx:48` the
  full datetime with `N/A`; `images/models.ts:93` re-exports `formatDateTime`
  under that name. The images ledger shows an absolute timestamp in the one
  column every other ledger calls "Last seen" and renders as an age.
- **D11 — log lines use two timestamp grammars.** Service logs prepend
  `Sep 14, 2026, 14:30 UTC` to every line and size a column from
  `formatDateTime(...).length` (`deployment-logs-viewer.tsx:288`); Docker logs show
  `14:30:00.000` (`merge-lines.ts:51`). The long form eats ~28 columns per line.
- **D12 — the account session table has no last-seen column.**
  `Device · IP · Signed in · Expires` (`security-cards.tsx:422-427`); the contract
  exposes no last-active field, so "is this device still in use?" cannot be answered.
- **D13 — report range is off by one near midnight.** `isoDay` builds with local
  `setDate` then slices a UTC ISO string (`reports-panel.tsx:54-58`); west of UTC
  the default `-7 … 0` window starts a day late.
- **D14 — a second clock.** `dashboard-view.tsx:49-55` re-implements `useNow` with
  its own 30 s `useState`/`setInterval`, seeded from `Date.now()`.

Not reproduced, so the next slice does not re-hunt: **certificate expiry is not a
missing countdown — there is no certificate date in the product.** TLS is a
boolean plus a source label (`review-helpers.ts:40-47`), so the fix needs a
contract field before a renderer. Audit has no retention setting and says so
honestly (`audit-view.tsx:243-248`); its only defect is D6.

## 5. New features & actions

1. **`ExpiryBadge`** — one renderer for every deadline: countdown from `useNow`, absolute UTC in `title`, `expired` tone at zero. Invite, approval, session, API key, step-up, join token, preview. Data present. Effort: M (replaces three).
2. **Preview TTL column** — subdomains with `expiresAt` and `lastAccessedAt` from `previewEnvironmentSchema`. Service Overview / environments. Contract exists, unused. Effort: S–M.
3. **Retention receipt** — under the card: `3 runs older than Nov 2 will be pruned, next sweep in 4 min`. Configuration → General. `findRetentionTargets` already returns the counts. Effort: M.
4. **Session last-seen** — `lastActiveAt` in the session read model plus a column on both session surfaces. Blocked on a contract field. Effort: M.
5. **Certificate expiry** — `notAfter` on the TLS summary, `ExpiryBadge` at 30/7/1 day. Blocked on the project contract. Effort: L.
6. **One presence module** — fold the three staleness windows into `lib/format/presence.ts`, interpolate into the verdict prose. Effort: S.

## 6. Acceptance criteria + cross-slice notes

- No product surface calls `toLocale*` on a date: the grep returns only
  `components/devtools/**` and the doc comment in `lib/format/date.ts`.
- Exactly one `formatRelative` and one `formatDuration` remain; the dead pair and
  its test are deleted, not kept "for later".
- A pending invite, a future snooze and a future approval expiry each render a
  countdown; none renders `just now`. Assert with `now` injected, never wall clock.
- The audit table and the audit history stringify the same row identically; that
  equality test is what makes D6 unmergeable.
- Retention copy matches policy: pruning failed/cancelled runs is named, "next
  sweep" replaces "next deploy", an unset `autoCleanup` shows `off (nothing pruned)`.
- The fleet lamp and the command-center node count agree at every minute off a
  5-minute boundary; one exported window makes that structural.
- Cross-slice: 03 (inbox) D1/D3; 10 (deployments) D5/D11; 13/23 (analytics) D13 and
  the UTC axis caption; 15 (access) D6 sessions; 20 (logs) D11; 21 (tables) the
  last-seen column contract; 31 (status vocabulary) the `expired` tone. 23 fixed
  the number-with-no-unit class; duration is that defect with a clock.
