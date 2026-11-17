# 27 — Operations: inbox, audit, delivery

Baseline: wave-2 shipped the trio (`/dashboard/operations`, `/audit`, `/delivery`),
one derived item model (`bff.attention`), the bell, and the CSV export. The area now
works; it reads as three pages that happen to be adjacent. This slice makes it one
desk.

## 1. Modern direction — the duty desk

Operations is where an operator sits down, not a dashboard they glance at. Three
boards, one surface language:

- **Rows are the page.** No `Card` wrapped around a list, no KPI strip (apps/web
  AGENTS rule), no second container. Hairlines (`divide-border/40`) between rows, a
  2 px severity gutter on the left, everything else ink.
- **Three type roles, no more.** Sentence: interface sans 14/20 for the title and
  the act that follows it. Evidence: mono 12 for ids, actions, http codes, expiries.
  Age: tabular 12, right-aligned, one column. `formatDateTime` + `RelativeTime`
  everywhere; never a raw ISO string inside prose (today the approval detail does
  exactly that: `derive-attention-items.ts` prints `expires 2026-…Z`).
- **Severity is a gutter, not a badge.** `blocking` = 2 px `--status-danger`, `action`
  = 2 px `--status-warning`, resolved = muted. One dot per row at most; a row with a
  severity pill, a kind badge, a "New" badge and a snooze badge is four decorations
  competing with the sentence.
- **Motion is state, not entrance.** Rows never animate in. A row that leaves
  (decided, recovered, dismissed) collapses to one 32 px line for 4 s: *"Approval
  decided — undo"*. The freshness line (`read 14:02 · refresh 15 s`) is the only
  persistent motion, so a frozen queue is visibly frozen.
- **Order is decided, not sortable by default.** Blocking → action, then oldest
  evidence first (`inbox-items.ts:14-22`). A sort control exists only as an explicit
  `?sort=age` for audit-style reading, never as a per-column click.
- **Audit is a ledger, not a queue.** Mono ids, sentence for the action, one
  expandable evidence block per row, no severity/read/snooze (`46` acceptance 5).
- **Mobile (D11):** inbox and audit are read-and-decide — card stack, full-width
  actions, no horizontal scroll; delivery is configuration and refuses below 1024 px.

## 2. Page organisation

One route family, one `OperationsFrame` (eyebrow, `h1`, one counts sentence, actions,
sub-nav). The frame is the only thing the three routes share; each owns its job.

| Route | Job | Action today | Change |
|---|---|---|---|
| `/operations` | Close what needs a human | Derived queue, two `Select`s, refresh button, `Card` | Keep route; list surface, chip counts, URL filters, inline evidence, bulk quiet |
| `/operations/audit` | Prove what happened | `Card` of filters + table + CSV | Keep route; URL-driven toolbar, date window, search, export preview |
| `/operations/delivery` | Answer "why didn't I get paged" | Grid of channels × 4 events, session-local test | Keep route; six events, persistent test, delivery ledger tab |

Rail: `Operations` lists **Inbox** and **Audit** only. Delivery is a *setup* job
used monthly and after a missed alert, so it leaves the rail and is reachable from
the inbox header (`Delivery →`) and ⌘K; the frame's sub-nav keeps the trio visible.

Filters are the URL, not `useState`: `?state=&kind=&owner=&sort=` for the inbox and
`?q=&action=&actorId=&targetId=&from=&to=` for audit. Today both are local state
(`inbox-view.tsx:86`, `audit-view.tsx:80-83`) and neither `route.info.ts` declares
search, so a triage view cannot be linked or restored (`09-12` repeats here).

Counts on the frame, never a second query: `3 blocking · 5 action · as of 14:02`.
The bell stays `N need you` from the same `useAttention('open')` key (`46`
acceptance 1); its tooltip carries the blocking split, so no second aggregate exists.

## 3. Destructive actions

1. **Delete the project `NotificationConfigCard`**
   (`ProjectConfigSections.tsx:414-480`). It saves four switches, its own notice says
   nothing is sent, and the channel API it should drive is platform-only. Replace
   with one line linking to Delivery. Keep the columns one release; they are
   unreachable, not wrong.
2. **Delete `domains/notifications/components/notification-inbox.tsx`.** No caller;
   the bell replaced it (`layout.tsx:90`). Dead code that still claims an inbox.
3. **Delete the permanent explainer `Alert` on audit and delivery**
   (`audit-view.tsx:231-250`, `delivery-view.tsx:74-94`). A page that explains itself
   on every load is a page whose contract is unclear: move the two true limits
   (no retention, no "verified" flag) into the frame footer and the delivery ledger.
   `Alert` then means "something is wrong right now" — the degraded-source alert
   (`inbox-view.tsx:185-194`) stays.
4. **Delete the audit `Filters` Card and the 50/100/200 `limit` selector**
   (`audit-view.tsx:252-362`, `314-338`). Filters become a toolbar above the rows;
   page size is fixed at 100 with the existing cursor and "Load older". Two paging
   controls on one list is one too many.
5. **Delete the inbox `Card` shell, the Refresh button and the two `Select`s**
   (`inbox-view.tsx:203-353`, `170-182`, `222-289`). Poll while the tab is visible
   and print the freshness line; five kinds and three states are a chip row with
   counts, not dropdowns that hide the vocabulary.
6. **Delete `?type=approval` as a mode** (`_models/inbox-view.ts:9-23`). Approvals are
   rows like any other; the legacy 308 maps to `?kind=approval` (`WithLegacyRedirects.ts:22`).
7. **Delete the four-of-six event switches** (`events.ts:10-33`). `node.down` and
   `node.up` are exactly the alerts an operator expects on a channel; hiding them
   while `[]` delivers them is the honesty problem in reverse. Show all six.
8. **Do not add** an activity feed, a second bell, a "decided" approval tab, or an
   email transport. The first three duplicate existing facts; email has no adapter.

## 4. New features & actions (7)

| # | Name | Value | Surface | Data / API need | Effort |
|---|---|---|---|---|---|
| 1 | **Evidence row** | Expiry, source and why-now are readable without leaving the queue | inbox row expander | `attentionItem` gains `dueAt`, `source {name, href}`, `evidence[]`; derivation already has the facts | M |
| 2 | **Ownership + sort in URL** | "Show only what I can close", linkable | inbox toolbar | none — `owner.capability` × session (`useCapabilities`); `?owner=mine&sort=` | S |
| 3 | **Bulk quiet** | Clear a known batch in one action | inbox selection bar | `attention.quiet {fingerprints[], until?}` capped at 50, non-blocking only, 409 names refusals | M |
| 4 | **Undo dismiss** | A misclick is recoverable without waiting for new evidence | resolved row line | `attention.restore {fingerprint}`; state service already keys per fingerprint | S |
| 5 | **Audit search window** | Find the event behind an incident by who/when/what | audit toolbar | `auditFiltersSchema` gains `q` (action/actor/target substring) and `from`/`to`; index on `createdAt` | M |
| 6 | **Export preview** | No more "did I export what I filtered" | audit toolbar | reuse list `meta`; CSV header comment names filters and range; cap stays 5 000 | S |
| 7 | **Delivery ledger + persistent test** | "Why didn't I get paged" answered by attempts, not a green badge | delivery tab 2 | read `notification_deliveries` (event, channel, outcome, http, at); store `lastTestedAt/lastResult` on test | M |

Delivery keeps its rule: a channel is never "Connected", only what the last attempt
answered. The ledger makes it durable instead of session-local (`F3-delivery.md:47-48`).

Deferred with a reason, not silently: digest/escalation (no scheduler, no
`approval.expiring`/`admission.pending`), email/Telegram/ntfy (no adapter),
per-channel mute (no rule engine), audit retention (no owner).

## 5. Implementation plan

**P1 — frame.** `operations/_components/operations-frame.tsx` (sub-nav, counts
sentence, footer limits); wire all three pages; drop the two explainer alerts and
the rail entry for Delivery. AC: three routes render one `h1` each and one sub-nav;
`/operations/delivery` is still reachable from the inbox header and ⌘K.

**P2 — item contract.** Extend `attentionItemSchema`/`derive-attention-items.ts` with
`dueAt` (approval `expiresAt`, null otherwise), `source` and `evidence`; keep
`detail` as the one-line fallback. Update `derive-attention-items.spec.ts`. AC: an
approval row shows "expires in 22 min", not an ISO string, and a deployment row names
its service and run.

**P3 — inbox.** Row expander; chip row with counts; `?owner=mine` and `?sort=age`
in `INBOX_QUERY_SCHEMA`; selection + bulk quiet; undo line; remove `Card`, refresh
and the two `Select`s; poll 15 s while visible. Files: `inbox-view.tsx`,
`_components/inbox-item-row.tsx`, `_models/inbox-view.ts`, `_utils/inbox-items.ts`,
`_components/selection-bar.tsx`. AC: selecting three action rows and choosing
"4 h" emits one request and the rows appear under Snoozed.

**P4 — audit.** `route.info.ts` gains search; toolbar writes URL (debounced 300 ms,
`placeholderData`); contract `q`/`from`/`to`; export preview; drop the limit
selector; keep the cursor and the target history dialog. Files: `audit-view.tsx`,
`audit/_utils/audit-filter.ts`, `audit/route.info.ts`,
`packages/contracts/identity/modules/audit/index.ts`. AC: reloading a filtered audit
URL restores filters and page; export row count equals the announced count.

**P5 — delivery.** Six switches; `test` persists `lastTestedAt/lastResult`; add
`push.channels.deliveries` (cursor, channel filter); ledger tab; "Test all" sequential
with per-row results. Files: `events.ts`, `channel-grid.tsx`, `delivery-view.tsx`,
`domains/notifications/{hooks,endpoints}.ts`, `channels.ts`, dispatcher persistence.
AC: reload after a test still shows "delivered · HTTP 200 · 14:02", and a failed
attempt appears in the ledger with its error.

**P6 — deletion and checks.** Remove items 1–8 of §3, update
`docs/ORPC-TYPE-CONTRACTS.md`, run
`bun x turbo run lint type-check test --filter=@deployer/web --filter=@deployer/identity-contracts --filter=@deployer/identity --filter=@deployer/bff --filter=@deployer/bff-contracts`,
then `bun run web -- dr:build`. AC: no route under `/dashboard/settings` renders
notification preferences; type-check is clean.

## 6. Acceptance criteria

1. One user, one dataset: bell count == open rows on `/operations`; the frame's
   blocking + action counts add up to it; no second request exists for either number.
2. Every inbox row states owner (`You can close this` / `Needs <capability>`) and,
   where a deadline exists, a relative expiry; no row prints a raw ISO timestamp.
3. `?state=snoozed&kind=approval&owner=mine` survives reload and Back, and a shared
   link opens the same rows for a user holding the same capabilities.
4. Blocking rows offer no snooze, dismiss or bulk action; a 409 from a stale
   fingerprint renders the server's reason, not a generic toast.
5. Audit exposes no severity, read, snooze or dismiss control; export announces the
   row count and cap before download, and the CSV's filter header matches the list.
6. A test sent from Delivery remains visible after a reload with its time and HTTP
   answer; the ledger lists at least one row per attempt and never labels a channel
   "connected" or "verified".
7. Delivery shows all six notifiable events or, for any it does not show, a stated
   reason; toggling one switch never mutes `node.down`/`node.up` silently.
8. Removing the project preference card leaves no route or setting in the console
   that claims email or Slack preferences exist.

## Cross-slice notes

- Slice 12 (command center) owns the dashboard five-row projection and shares the
  `attention` query key; the row expander must be the same component, or the two
  views drift again.
- Slice 29 (users & roles) inherits audit search: `q` makes "what did this role
  change" answerable; the role matrix should deep-link into it.
- Slice 06 owns the list contract; the inbox row list and the audit ledger should
  adopt `DataTableShell`'s toolbar/empty vocabulary rather than invent one. New
  `route.info.ts` search schemas require `dr:build`; the audit route has none today.
