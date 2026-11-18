# 33 — Notification surfaces: bell, toasts, inbox, delivery, push

Settled upstream: wave-3 `27-operations.md` (the trio + delivery ledger), `10-mobile.md`
(the pager and its four gaps), `REWORK.md` §4.1 (inbox is the list, incidents get a route).
This slice counts every path an event can take and every place one is silently dropped.
## 1. Scope & method

Opened the trees, not the docs: `shared/.../notifications` 20 files (6 event types, 4 channel
kinds, 1 dispatcher, 15 min cooldown, 3 delivery statuses); `identity/.../push` 17 (7 procedures,
1 adapter, 1 VAPID keypair per user, 0 per-event prefs); `bff/.../attention` 8 (4 procedures, 5
derived kinds, 3 user-state fields); `web/src/domains/{notifications,push}` 11 (5 channel
mutations, 5 push hooks, 0 SSE); `push-notifications` 1; `app/dashboard/operations/**` 24 (3
routes, 1 bell, 1 grid); repo-wide 262 toast call sites in 84 files. Producers: 2
(`health-transition-subscriber.ts:60-105`, `node-transition-subscriber.ts:69-93`) plus 1
normaliser (`event-normalization.ts:15-36`). Service workers: **0**. Delivery-ledger procedures:
**0**. Approval events: **0**.

## 2. Current state, element by element

### 2.1 Every path, one table

`bell` = counted by `AttentionBell`; `inbox` = a derived row; `delivery` = reaches a channel;
`push` = reaches a device; `toggleable` = a Delivery switch governs it.

| Event | Producer | Bell | Inbox | Delivery | Push | Toggle | Verdict |
|---|---|---|---|---|---|---|---|
| `deployment.failed` | `deployment.repository.ts:687-696` → `event-normalization.ts:27-32` | yes | yes (`derive-attention-items.ts:158-177`) | yes | yes | yes | two sources: event for delivery, DB read for the bell |
| `deployment.succeeded` | same | no | no | yes | yes | yes | delivered, never acknowledged |
| `service.down` | `health-transition-subscriber.ts:61-62` — **platform health**, `aggregateId = SERVICE_NAME` (`:43-44, 80`) | no | no | yes | yes | yes | mislabelled: a customer's failure produces nothing |
| `service.up` | same | no | no | yes | yes | yes | resolves a platform incident only |
| `node.down` | `node-transition-subscriber.ts:74` | no | no | yes | yes | **no** (`events.ts:38`) | deliverable, unswitchable |
| `node.up` | same | no | no | yes | yes | **no** | same |
| `deployment.recovered` | **none** (`alert-rules.ts:57`, `types.ts:25`) | no | no | phantom | phantom | yes | subscribed everywhere, emitted nowhere |
| `approval.*` | **none** (`approval.service.ts` writes no outbox row) | — | yes (polled) | **no** | **no** | — | the one event the pager exists for is absent |
| pending admission | `nodes.listAdmissionRequests` | yes | yes | no | no | — | inbox-only by design |
| edge / mesh fault | `reachability.getIngress` | yes | yes | no | no | — | `createdAt` resets per process (`attention.service.ts:76-82`) |
| node silence | **none**; `lastSeenAt` (`cluster/index.ts:34`) read by nobody | no | no | no | no | — | a node that stops answering never pages |

### 2.2 Bell

`AttentionBell` (`attention-bell.tsx:17-49`) mounts once (`layout.tsx:90`), reads
`useAttention('open')` (`:18`) and refuses a placeholder zero (`:36-47`) — correct. Three
consumers share that key — bell, `attention-queue.tsx:27`, `inbox-view.tsx:87` — at a 15 s poll
(`hooks.ts:27`). The dashboard breaks it: `attention-queue.tsx:28` renders `"0 open"`
(`:41-44`) while pending or failed, where the bell renders no number at all.

### 2.3 Inbox and the seen model

5 kinds, one fingerprint each (`derive-attention-items.ts:96-100`); resolved sources vanish
(`:87-91`). One watermark per user in `app_config` (`attention-state.service.ts:29-44, 92-124`),
applied at `attention.service.ts:42-46`; `New` is `seenAt === null` (`inbox-item-row.tsx:71-73`).
It advances by **mounting the page** via a `useRef` a remount resets (`inbox-view.tsx:97-103`), so
every navigation marks everything open as seen. Deep links: approval → `useState` dialog
(`inbox-view.tsx:92, 344`), admission → `/dashboard/nodes`, deployment → `/dashboard/deployments`,
edge/mesh → `/dashboard/network` — none owns the fix, and approval detail prints an ISO instant
(`derive-attention-items.ts:110`).

### 2.4 Toasts

`<Toaster richColors closeButton position="top-right" />` (`layout.tsx:149-153`). 262 calls in
84 files: 138 `error`, 120 `success`, 2 `info`, 2 `warning`. `toast.dismiss`, `toast.promise`,
`toast.custom`: **zero**; one call carries an undo (`team-view.tsx:229-236`); none passes an `id`,
so identical failures stack. A decided approval and a deleted channel are announced only by a
toast gone in four seconds (`approval-review-dialog.tsx:61-63`, `channel-grid.tsx:96-108`).

### 2.5 Delivery

Grid = channels × 4 events (`events.ts:11-32`) against 6 deliverable types (`types.ts:11-18`);
node events are hidden (`events.ts:38`) and `toggleEvent` keeps them on (`:71-92`). Toggles are
real PATCHes, but the test result lives in component state (`channel-grid.tsx:49-51, 65, 92-95`)
and the page admits it (`delivery-view.tsx:137-141`). `testChannel` writes **no** delivery row
(`dispatcher.ts:270-300`), and `recentDeliveries` (`repository.ts:420-430`) has no procedure.
Dedupe: `(eventId, channelId)` memo + one open incident per `(channelId, resourceKey)` with a
15 min cooldown (`dispatcher.ts:29-30, 172-208`); suppressions are recorded with reason
`inside cooldown` (`:188-195`), the only "why silent" evidence that exists.

### 2.6 Push

4 kinds (`types.ts:29`), 1 adapter, recipients from `channel.config.userIds`. `sendToUsers`
(`push.service.ts:307-389`) retires 404/410 and reports `configured:false` honestly, but
`apps/web/public/` has no `sw.js`, nothing registers one, and `subscribe()` throws
`'Service worker not registered'` (`PushNotificationSettings.tsx:138-142`); the manifest is
template junk (`site.webmanifest:2-4`). Even with a worker nothing is tappable: `url` comes from
`payload.link` (`event-message.ts:109`), and no producer sets it (`deployment.repository.ts:690-695`).

### 2.7 Settings

Channel `eventTypes`/`enabled` (`notification_channels`) and service health alerts
(`service_health_configs`) are real. The project card (`ProjectConfigSections.tsx:414-480`)
writes `projects.settings`, which **is** live — materialised into managed channels
(`alert-rules.ts:88-97`), while its notice says delivery is not wired. Browser permission +
`push_subscriptions` are real but unusable; email recipients are counted then logged unsendable
(`dispatcher.ts:98-111`). Per-account event choice: nowhere.

## 3. Target specification

**One event vocabulary.** One contract-package registry lists each type's producer, severity,
recovery flag, template, deep-link builder and default toggle. `NOTIFIABLE_EVENT_TYPES`,
`NOTIFICATION_EVENTS`, `event-message.ts:44-68`, the delivery columns and the write validator
(`channels-service.ts:109-117`) read it; none restates a list. Six rows become ten —
`deployment.failed|succeeded|recovered`, `service.down|up`, `node.down|up|silent`,
`approval.requested|expiring` — and `recovered` needs a real producer (failed→success).

**One seen model.** Per-user `seenAt` only, advanced by an explicit act — opening a row or "Mark
all read" — never by mounting a route; `New` derives from it everywhere. Delivery timestamps and
`lastUsedAt` are not read state and must not borrow the word.

**One toast budget.** One `notify` module: `done(subject, text, undo?)`, `failed(subject, text)`
(persistent until dismissed, `id = subject`), `progress`, `undone`. Max one toast per subject per
action; success 4 s, error no timeout; one undo path generalised from `team-view.tsx:229`. A
mutation also leaves a durable trace (row state, ledger row). Budget: ≤1 per user action, 0 on
poll/refetch, 0 for inline validation errors.

**The delivery ledger.** `push.channels.deliveries` (cursor, channel filter) over
`notification_deliveries` with `kind: alert | test | suppressed`; a test writes a row before it
returns, and "Last test" reads the ledger, not component state.

**The four mobile blockers, fixed together:** `public/sw.js` + registration (`push`,
`notificationclick`, `/offline`); `approval.requested`/`approval.expiring` emitted from the
approval service; the sheet addressed as `?approval=<id>`; a non-null `link` on every actionable
event. Page anatomy: limits header → channels × 10 events with node events switchable → ledger
tab → "Test all" sequential, one row per attempt; never the word "connected".

## 4. Defect ledger

1. **The approval never notifies.** No approval type in `types.ts:11-18`, no outbox write in
   `approval.service.ts`. A request expires unread; the phone is silent for the one decision it
   exists to carry.
2. **`service.down` means the platform, not the customer's service.** The sole producer is the
   platform health registry (`health-transition-subscriber.ts:43-44, 80-84`), so a project's dying
   service — what `alert-rules.ts:105` subscribes to — pages nobody, and what arrives names `svc-health`.
3. **A silent node is never produced.** `node-transition-subscriber.ts:47-56` publishes only on a
   state *difference* and swallows the first observation; `lastSeenAt` is unused. A node that drops
   off while its state stays `active`, or was already down at boot, is invisible.
4. **Two of six events cannot be turned off.** `events.ts:38` hides `node.down`/`node.up` and
   `toggleEvent` preserves them: a channel that once meant "everything" keeps receiving node pages
   with no control to stop them.
5. **`deployment.recovered` is a ghost.** In `RECOVERY_EVENT_TYPES` (`types.ts:23-27`) and pushed
   into managed filters (`alert-rules.ts:57`), emitted by nobody (`event-normalization.ts:27-33`).
   Deployment incidents never resolve; every later failure re-alerts as new after the cooldown.
6. **The seen watermark moves on page load.** `inbox-view.tsx:97-103` marks all rows seen on mount,
   per mount. `New` means "since your last visit to this page", and the bell cannot report unread
   for anyone who has looked once.
7. **Toasts have no identity and no survivor.** 262 calls, 0 ids, 0 dismissals, one undo. Failed
   PATCHes stack identical red boxes; a decision and a deletion leave no trace after 4 s.
   `closeButton` dismisses the toast, not the state it described.
8. **The delivery test is session-local and unwritten.** `useState` (`channel-grid.tsx:65`),
   admitted in `delivery-view.tsx:137-141`, no row written (`dispatcher.ts:270-300`). Reload =
   "not tested"; the ledger cannot say whether the target ever answered.
9. **The ledger is write-only.** Rows are populated, `recentDeliveries` exists, no procedure
   exposes either. "Why didn't I get paged" is unanswerable while the evidence sits on disk.
10. **Preferences claim the opposite of the truth.** The project card says delivery is "not wired
    up yet" (`ProjectConfigSections.tsx:421-424`); those switches feed managed Slack/webhook
    channels on the next event (`alert-rules.ts:88-97`). Email is off "because it does nothing".
11. **No per-account preference exists.** Recipients are hard-coded per channel
    (`channel-dialog.tsx:211-227`); nobody can say "ring me for approvals, not for
    `deployment.succeeded`". The only user-level control is the browser subscription.
12. **Push cannot arrive or be tapped.** No worker, no registration, `subscribe()` throws; even
    granted, `url` is undefined because no producer sets `link`. The loop fails at step 1 and 3.
13. **Bell and dashboard disagree on zero.** `attention-queue.tsx:28` renders `"0 open"` while
    pending or failed; the bell renders no number (`attention-bell.tsx:36-47`). One is fabricated.
14. **Approvals are decided in unaddressable state.** `reviewId` is `useState`
    (`inbox-view.tsx:92, 344`): no link opens the sheet, Back closes the page, refresh loses it.

## 5. New features & actions (4, none a wave-3 repeat)

| # | Name | Value | Data / API | Effort |
|---|---|---|---|---|
| 1 | **Event vocabulary registry** | one list generates producer types, templates, delivery columns, toggle validation | `events.registry.ts`: `{type, severity, recovery, template, linkOf, defaultOn}`; both constants files deleted | M |
| 2 | **Silence is an event** | a node or service that stops answering pages before a human notices | `node.silent`/`service.silent` from probe age past a threshold; recovery on the next observation | M |
| 3 | **Per-account subscription** | "ring me for approvals, digest the rest" without editing a platform channel | `push.subscriptions.preferences.eventTypes[]` read by `sendToUsers`; empty = all | M |
| 4 | **Notify policy primitive** | one budget, one undo, errors that stay | wraps sonner: `id = subject`, error `duration: Infinity`, `action` from the mutation; codemod the 262 calls | S/M |

Deferred with a reason: digest/escalation (no scheduler), email/Telegram/ntfy (no adapter, `OBS-016`), per-channel mute (no rule engine), notification history retention (no owner).

## 6. Acceptance criteria + cross-slice notes

1. One registry enumerates every notifiable type; grep finds no second list of event names in
   `apps/api/shared` or `apps/web/src/domains/notifications`, and every §2.1 row is there with a
   tested producer or marked `planned` (a `planned` type is not offered as a switch).
2. Platform `service.down` and a project service's failure are distinguishable by `aggregateId`
   and title, and the delivery body names which one it is.
3. `node.silent` fires once per resource past the threshold and resolves on the next observation;
   `node.down`/`node.up` each have a switch, and the row states what remains enabled.
4. `approval.requested` reaches a push channel within 60 s, and its notification opens
   `?approval=<id>` after authentication.
5. Opening `/operations` once does not mark unread rows seen; the watermark advances only on
   "Mark all read" or opening a row; bell, queue and inbox report one number for one state,
   including pending and error, with no rendered zero without data.
6. No poll, refetch or validation failure toasts; every mutation produces at most one; every
   error toast persists until dismissed; a destructive action offers undo or a durable trace.
7. A test send survives reload with its time and HTTP answer and appears as `kind: test`; a
   suppressed delivery appears as `kind: suppressed` with its reason; no screen claims email or
   Slack is unwired while a managed channel exists, and the project card is gone (27 §3.1).
8. With a worker registered, one incident produces one notification, tapping lands on the
   subject, and resolving the incident closes it by tag.

Cross-slice: **03 / 27** own the delivery tab and frame; **31** owns the severity vocabulary;
**24** owns the relative-expiry format; **28** owns the gate (`push:stats` must guard the ledger);
**39** owns the phone projection of the ledger; **02** must use this seen model, not a second count.
