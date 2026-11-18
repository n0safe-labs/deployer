# Wave 4 · 03 — Operations trio, control by control

## 1. Scope & method

Three routes read end to end at the control level: `/dashboard/operations` (inbox),
`…/audit`, `…/delivery`. 24 source files under `apps/web/src/app/dashboard/operations/`, their
three loaders and `route.info.ts`, six web domains (`attention`, `audit`, `approvals`,
`notifications`, `access/permissions`, `format/date`), two contracts
(`bff/modules/attention`, `identity/modules/{audit,push,approval}`) and the BFF services.

Enumerated: 7 derivation branches → 5 kinds → 4 destinations; **30 controls** (10/12/8);
6 filter parameters; 9 mutations; 4 state sources (`URL`, `useState`, `useRef`, cache).

Settled, not reopened: `27` (trio shape, URL filters, deletions), `34` (watermark, handover),
`35` (incident record), `REWORK §4.1` (incidents are inbox rows; record at
`/operations/incidents/[id]`) and `§4.2` (admission sheet at `/operations?admission=<id>`).

Walked forward since wave-3: inbox filters **are** in the URL now (`inbox-view.tsx:86`).
Audit's are not. That distinction drives §2.3 and D1.

## 2. Current state, element by element

### 2.1 Row types and their hrefs

| # | kind | fingerprint | severity | href | verb rendered | where it lands |
|---|---|---|---|---|---|---|
| 1 | `approval` | `approval:<id>:n/m` | blocking | `/dashboard/operations?type=approval` (`derive-attention-items.ts:111`) | *Review* → dialog, href unused (`inbox-item-row.tsx:105-115`) | the dialog |
| 2 | `admission` | `admission:<id>:pending` | action | `/dashboard/nodes` (`:131`) | *Open nodes* | nodes list, **no admission control exists in `apps/web`** |
| 3 | `deployment` | `deployment:<svc>:failed:<run>` | blocking | `/dashboard/deployments` (`:171`) | *Open deployments* | unfiltered 100-row list |
| 4 | `edge` | `edge:<provider>:<health>:<provisioned>` | blocking when down/unprovisioned, else action (`:190-193`) | `/dashboard/network` (`:196`) | *Open network* | network page |
| 5 | `mesh` ×3 | `mesh:error:<msg>` / `mesh:interface:down` / `mesh:door:<c>:failed` (`:208,225,241`) | action / blocking / action | `/dashboard/network` (`:215,231,248`) | *Open network* | network page |

Order is fixed: severity then oldest evidence (`_utils/inbox-items.ts:14-22`, server-side
identical at `derive-attention-items.ts:257-261`). No sort control exists on any surface.

### 2.2 Every control

| Control | Handler | Mutation / contract | Success feedback | Failure feedback | Verdict |
|---|---|---|---|---|---|
| Inbox count badge | `inbox-view.tsx:163-169` | `attention.list` read | — | hidden until payload | keep; add `+` when a source caps |
| Inbox refresh icon | `:171-181` | `attention.refetch()` | spinner only | — (read error is a separate card) | delete — 15 s poll already covers it |
| Inbox `Show` select | `:230-254` | URL `state` (`_models/inbox-view.ts:20-23`) | URL updates | — | rewrite as chips with counts |
| Inbox `Type` select | `:263-287` | URL `type` | URL updates | — | rewrite as chips with counts |
| Degraded-source alert | `:185-194` | `sections[].ok` (`inbox-items.ts:33-37`) | — | names failed sources | keep; add per-source retry |
| Row dot + `New`/`Snoozed` badges | `inbox-item-row.tsx:63-80` | `seenAt`, `snoozedUntil` | — | — | rewrite — `New` cannot survive the read (D8) |
| Row evidence line | `:81-102` | `item.detail` | — | — | rewrite — verifies nothing, prints ISO on approvals |
| Row primary verb | `:104-123` | dialog, or `Link{item.href}` | dialog toasts | toast | rewrite copy + hrefs (D4) |
| Row quiet menu | `:124-163` | `attention.snooze` / `.dismiss` | toast (`:126-135`) | `getErrorMessage` toast (409 text) | keep |
| Approval dialog decide | `approval-review-dialog.tsx:64-78` | `approval.decide` | toast + invalidate attention | toast | rewrite — dialog state not linkable, no `reason` (D5) |
| Audit denied alert | `audit-view.tsx:98-109` | `useCan('audit:read')` | — | — | rewrite — must render after the header |
| Audit explainer | `:231-250` | — | — | — | delete (`27 §3.3`) |
| Audit `Action` input + datalist | `:269-282` | `?action` (`useState`) | refetch | table-level error | rewrite: URL + full action vocabulary (D9) |
| Audit `Actor id` input | `:291-297` | `?actorId` (`useState`) | refetch | table error | rewrite: URL + picker |
| Audit `Target id` input | `:306-312` | `?targetId` (`useState`) | refetch | table error | keep, move to URL |
| Audit `Events shown` select | `:321-337` | `limit` 50/100/200 | resets query | — | delete (`27 §3.4`) |
| Audit refresh | `:339-352` | `query.refetch()` | spinner | table error | delete |
| Audit export | `:353-360` | `audit.export` (5 000 cap) | **silent**; warning only when truncated | toast | keep; add count + filter preview (D13) |
| Audit row expander | `:411-427` | client `expanded` set | — | — | keep; copy `none` / `N field(s)` is a placeholder |
| Audit History button | `:428-443` | `audit.list?targetId` | dialog | dialog error + retry | keep; disabled state only has `title` |
| Audit `Load older` | `:454-466` | cursor `beforeId` (`audit/hooks.ts:45-51`) | appends | button remains | keep; sole paging control |
| History dialog | `resource-history-dialog.tsx:36-135` | `audit.list` limit 20 | — | inline error + retry | keep; timestamp is unformatted (D10) |
| Delivery denied alert | `delivery-view.tsx:33-43` | `useCan('push:stats')` | — | — | rewrite — after header |
| Add channel | `use-channel-dialog.tsx:11-29` → `channel-dialog.tsx:79-109` | `push.channels.create` | toast | toast | keep; add event choice (D12) |
| Delivery explainer | `delivery-view.tsx:74-94` | — | — | — | delete (`27 §3.3`) |
| Event switch ×4 | `channel-grid.tsx:193-212` | `push.channels.update{eventTypes}` | **none** | toast | rewrite: six columns, per-cell pending (D11) |
| Send test | `:215-223` | `push.channels.test` | toast + cell | toast + cell | keep; must persist (D6) |
| Edit channel | `:224-233` | `update` | toast | toast | keep |
| Delete + confirm | `:234-243, 261-301` | `delete` | toast | toast | keep |
| Channel form | `channel-dialog.tsx:136-239` | create/update | toast | toast | keep; no `eventTypes`, no dirty guard |

### 2.3 Where filter state lives

| Surface | Parameter | Store | Declared in `route.info` |
|---|---|---|---|
| Inbox | `state` (open/snoozed/dismissed) | URL via `nuqs` (`inbox-view.tsx:86`) | **no** — `route.info.ts:9-13` declares `type` only |
| Inbox | `type` (all + 5 kinds) | URL | yes, but `z.string()` — not the enum (`route.info.ts:12`) |
| Audit | `action`, `actorId`, `targetId`, `limit` | `useState` (`audit-view.tsx:80-83`) | no search at all (`audit/route.info.ts:6-9`) |
| Audit | expanded rows, history target | `useState` (`:85-86`) | — |
| Delivery | dialog open / editing / deleting / results | `useState` (`channel-grid.tsx:65-67`, `use-channel-dialog.tsx:9`) | no search (`delivery/route.info.ts`) |

Consequence: reload or Back on a filtered audit view returns to unfiltered 50; an inbox link
carrying `?state=snoozed` cannot be produced by `AuthDashboardOperations.Link`, so `27` AC 3 is
met only by hand-written URLs.

### 2.4 Clock, order, paging, seen

- **Refresh.** Inbox polls 15 s (`attention/hooks.ts:22-29`) *and* offers a manual refresh; audit
  has `staleTime: 15_000`, no poll, a manual refresh (`audit/hooks.ts:53-54`); delivery has neither
  and refetches on focus only. Only the inbox prints freshness (`read <RelativeTime>`,
  `inbox-view.tsx:214-218`) and it omits the interval, so a frozen page looks polled.
- **Seen marking.** One `attention.seen` write per mount, `useRef`-guarded, fired before the list
  resolves (`inbox-view.tsx:97-103`). The server stores a watermark and stamps `seenAt` on rows
  with `createdAt <= seenAt` (`attention.service.ts:36-48`); the badge is `seenAt === null`
  (`inbox-item-row.tsx:71-73`), so the invalidation after the write clears the badges the read
  just painted.
- **Paging.** Inbox: none, and each source is read with `limit: 100`
  (`attention.service.ts:114-140`) — truncation invisible. Audit: cursor `beforeId` plus a
  50/100/200 selector — two paging controls on one list. Delivery: none. Each loader prefetches
  only the default view (`page.tsx:37-42`, `audit/page.tsx:38-51`), so a bookmarked filter paints
  a skeleton over data the server could have provided.

### 2.5 Empty / error / denied / loading

| Surface | Loading | Empty | Filtered empty | Read error | Denied | Partial |
|---|---|---|---|---|---|---|
| Inbox | 3 × 80 px skeleton (`:291-299`) | `Nothing is waiting on a human` + sources list (`:300-315`) | `No <kind> rows` + Clear (`:316-328`) | `PageErrorState` + Retry (`:196-201`) | none — page is auth-only, rows say `Needs <capability>` | alert names failed sources (`:185-194`) |
| Audit | `DataTableShell` skeleton, real column count (`audit-view.tsx:379`) | `No events recorded yet` (`:399-405`) | `No events match these filters` (`:387-398`) | table-level block + Try again | bare alert, **no header** (`:98-109`) | none — one source |
| Delivery | 3 × 40 px skeleton (`:110-121`) | `No channels yet` (`:122-133`) | n/a | `PageErrorState` + Retry (`:96-107`) | bare alert, **no header** (`:33-43`) | none — one source |

## 3. Target specification per surface

Decisions reuse `REWORK` primitives: `PageFrame`/`PageHeader`, `Surface`, `DataTableShell`,
`Status`, `Timeline`. One `OperationsFrame` owns eyebrow, `h1`, counts sentence, actions, sub-nav
(`Inbox · Audit`; Delivery stays out of the rail, `27 §2`).

**Inbox — order.** (1) Frame: eyebrow `Operations`, `h1 Inbox`, sentence
`3 blocking · 5 action · as of 14:02 · refresh 15 s`, actions `Hand over`, `Delivery →`, sub-nav.
(2) Chip row with counts (`All 8 · Approval 1 · Admission 1 · Deployment 2 · Edge 1 · Mesh 3`),
`Mine`, `Age`; each writes `?type=`, `?owner=mine`, `?sort=age`. (3) Rows: 2 px severity gutter,
sentence title, evidence line `owner · kind · first seen · expires in 22 min`, object verb
(`Review`, `Decide`, `Open run`, `Network`), quiet menu (open view, non-blocking), expander.
(4) Expanded evidence: expiry, `source {name, href}`, `evidence[]`. (5) 4 s removal line:
`Approval decided — undo`. (6) Frame footer: retention, per-user quiet, watermark — once.
States: quiet `Nothing needs you. Read: approvals, admissions, deployments, edge, mesh at 14:02.`;
filtered `No <kind> rows` + `Clear filters`; partial = hairline naming the failed source and
`Retry <source>`; denied is not a page state (rows carry `Needs <capability>`); loading keeps row
height and dims to `data-pending`. Approvals open `/operations?approval=<id>`, admissions
`/operations?admission=<id>` (`REWORK §4.2`), incidents `?type=incident` →
`/operations/incidents/[incidentId]` (`REWORK §4.1`).

**Audit — order.** (1) Frame: `h1 Audit log`, `120 rows · newest first · 14:02 UTC`, action
`Export 1 240`. (2) Toolbar: `Search` (debounced 300 ms), `Action` (auth **and** platform verbs),
`Actor`, `Target`, `From`/`To`, `Clear` — all in the URL. (3) Window line
`Showing 100 of 1 240 · 14:02–09:11 UTC`. (4) Table: `When` (UTC, relative in `title`),
`What happened` (sentence; mono action only for an unknown verb), `Actor` (kind badge + id),
`Target` (short id, full in `title`), `Source`, expander, `History`. (5) `Load older events` — the
only paging control. States: denied renders header first, then `Not for this account` with the
capability and no filters; empty `No events in this window` + `Widen the range`; error inline
above the table, rows kept.

**Delivery — order.** (1) Frame: `h1 Delivery`, `4 channels · last attempt 14:02 · 1 failing`,
actions `Add channel`, `Test all`. (2) Tabs `Channels | Attempts` (the ledger, `27 §4.7`).
(3) Grid: `Channel`, `Kind`, `Last attempt`, **six** event columns, `Test · Edit · Delete`.
`Last attempt` reads `delivered · HTTP 200 · 14:02` from the stored
`lastTestedAt/lastResult`, or `failed · HTTP 502 · 14:02`, or `never tested`. (4) Frame footer:
the transports that do not exist, no retention claim, no "connected" label. States: denied after
the header; empty `No channels. Add the first one.`; a test in flight marks that cell only.

## 4. Defect ledger

| # | Defect | Evidence | User-visible consequence |
|---|---|---|---|
| D1 | Audit filters live in `useState`; no search schema on the route | `audit-view.tsx:80-83`; `audit/route.info.ts:6-9` | Reload or Back drops the filter; a triage view cannot be sent to a colleague |
| D2 | Denial alert rendered **before** the header on two routes | `audit-view.tsx:98-109`; `delivery-view.tsx:33-43` | A denied operator gets an untitled page (no `h1`, no eyebrow), and the alert lands in the frame's top-left with no width |
| D3 | Raw ISO timestamp inside prose | `derive-attention-items.ts:110` (`expires 2026-…Z`) | The most urgent row prints a machine date instead of `expires in 22 min`; AC 4 fails |
| D4 | Dead verbs | admission → `/dashboard/nodes` with no admission UI in the tree (`:131`); deployment → `/dashboard/deployments` without service/run (`:171`); approval href never followed (`inbox-item-row.tsx:105`); Delivery's only inbound link is in an uncalled component (`domains/notifications/components/notification-inbox.tsx:53`) | Three verbs land on pages that cannot complete the action; Delivery is unreachable except by typing the URL |
| D5 | Approval sheet state is `useState` | `inbox-view.tsx:92, 343-345` | The decision view cannot be linked, Back closes it, and a second approver cannot be sent to the request; `reason` is accepted by the contract (`approvals/index.ts:100-107`) but never collected (`approval-review-dialog.tsx:64-78`) |
| D6 | Delivery test result is session-local | `channel-grid.tsx:65, 88-95`; footnote admits it (`delivery-view.tsx:136-140`) | After reload every row reads `not tested`; AC 7 fails and "did I test this?" is unanswerable |
| D7 | Inbox `state` undeclared in the route search | `route.info.ts:9-13` vs `_models/inbox-view.ts:20-23` | Typed links cannot build a snoozed view; the loader also prefetches `open` for a `?state=snoozed` URL |
| D8 | Watermark advances on mount, from any state view, before the read resolves | `inbox-view.tsx:97-103` | `New` clears in the read that reveals it; a failed read still marks everything seen |
| D9 | Half the audit log renders as a machine name, and the filter suggests none of it | `sentence.ts:8-38` has no platform verbs; `PLATFORM_AUDIT_ACTIONS` adds 10 (`platform-audit-events.ts:13-24`); datalist lists auth only (`audit-view.tsx:278-282`) | `3f2a… did deployment-failed on 8c…`: no verb, no actor name (`audit-view.tsx:156` passes the raw UUID), and the action cannot be discovered |
| D10 | History dialog formats time with `toLocaleString()` | `resource-history-dialog.tsx:107` | Local timezone, no `UTC` label, differs from the table, and can hydrate mismatched (the reason `lib/format/date.ts` exists) |
| D11 | One pending PATCH disables every switch | `channel-grid.tsx:205` | Toggling one cell freezes 4 × N cells; a slow request looks like a broken page |
| D12 | Delivery's two contract gaps | create sends no `eventTypes` (`channel-dialog.tsx:80-96, 102`); test posts an entity body the params-only contract does not declare (`channel-grid.tsx:88-91` vs `channels.ts:124-127`) | A new channel silently receives `[]` = every event incl. `node.down`/`node.up`, and a contract change would not break the test call (type-check passes on the extra body) |
| D13 | Export announces nothing and names no filters | `audit-view.tsx:353-360`; CSV header is `id,createdAt,…` only (`audit.service.ts:56-64`) | A 4 000-row file with no statement of which filters produced it; AC 8 half-met |
| D14 | Every keystroke refetches | `audit-view.tsx:274-311` → immediate `setState` → new query key | Typing a UUID fires ~36 requests; the table flickers to pending on each |

## 5. New features & actions

| # | Name | Value | Surface | Data need | Effort |
|---|---|---|---|---|---|
| 1 | **Copy view link** | The URL is already the state; make it shippable | inbox + audit toolbar | none | S |
| 2 | **Per-source retry** | A partial read heals without reloading the page | degraded banner | `attention.list` accepts `?sources=` or the client retries the three legs | M |
| 3 | **Event choice at creation** | A channel is never born subscribed to events the grid cannot show | channel dialog | `eventTypes` already in the create body (`channels.ts:52`) | S |
| 4 | **Actor quick-filter** | "What else did this person do" in one click | audit Actor cell | `actorId` filter exists | S |
| 5 | **Cap disclosure** | The bell stops lying on a large fleet | frame count sentence | `meta.truncated` per source from `attention.service.ts` | M |

## 6. Acceptance criteria + cross-slice notes

1. `?state=snoozed&type=approval&owner=mine` survives reload and Back, is producible by a typed
   `Link`, and the inbox loader prefetches the requested state, not `open`.
2. Every audit filter and the cursor survive reload; typing a 36-char id issues one request.
3. A denied operator sees `h1 Audit log` / `h1 Delivery` above the refusal, on all three routes.
4. No inbox row prints an ISO timestamp; every absolute time says `UTC`; the History dialog
   matches the table's format.
5. Each of the five row verbs lands on a control that completes the named action, or is disabled
   with the missing capability named; no verb lands on a list.
6. An approval decision is linkable (`?approval=<id>`) and carries an optional reason that reaches
   the audit row.
7. A test sent from Delivery reads `delivered · HTTP 200 · 14:02` after a hard reload, and every
   attempt appears in the ledger.
8. Toggling one event cell changes that cell only; a channel created from the dialog states its
   events; export states the row count, cap and filters before download, and the CSV names them.

Cross-slice: `05` moves `/dashboard/*` → `/*` (one 308; every href above moves with it); `27`
owns the frame, chips and toolbar this slice specifies; `34` owns the watermark semantics and the
handover verb; `35` owns the incident kind and record route — the inbox row type table gains
`incident` and nothing else changes; `36` owns tab order inside the expanded row; `37` must check
the two amber "changed since the test" labels against the status ramp.
