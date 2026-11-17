# 46 — Operations inbox redesign

## Verdict

There is no inbox today, only three places that each pretend to be one: an approvals
card that decides on one click (`approvals-view.tsx:57-72`), a read-only "Needs you"
list that repeats the command center's headline (`needs-you.tsx:22`, CC-04), and an
audit table described as a settings page (`navigation.ts:370-382`). Nothing counts
what is waiting, nothing survives a reload, and nothing reaches the operator when the
tab is closed — even though the backend dispatcher, incidents and delivery memo are
already built and have no UI (`notifications/dispatcher.ts:1-120`).

The area's job: **one place that answers "what needs a human, and what happened".**
Two layers, not one feed — *items* you can close by acting, and *history* you cannot
close at all. An inbox that mixes them either turns an append-only audit log into a
todo list or turns decisions into read receipts.

Answering the slice question directly: **no single feed**. Decisions and alerts share
one item model and one list. Engine events (`/dashboard/docker/activity`) stay where
they are — evidence, not work. The audit log stays raw, immutable and non-actionable.

## Target design

Job: triage everything that needs a person, in severity order, with the action that
closes it; and keep the record of what was done one tab away.

```
header  ⌘K ──────────────────────────────  [◉ Inbox 8]  ← bell, real count
rail    Command center · Inbox · Nodes · Cluster …

/dashboard/operations
┌ Inbox ──────────────────────────────────────── [Saved view ▾] [Refresh]
│ 3 blocking · 5 action · as of 14:02
│ Inbox │ Audit log │ Delivery                    ← tabs are routes
├ ✓ All types ▾  ✓ Severity ▾  ✓ Owner ▾  [search]
│
│ ● Approve "delete project atlas"                 2m   expires in 22m
│   asked by Ada · 1 of 2 · needs approval:approve
│   [Deny] [Approve]                 ← confirm; reason only if the API stores it
│
│ ● Admission: node-3 wants 8 vCPU / 16 GiB        9m
│   asked by Lin · [Review in Capacity & admissions →]  ← note + placement
│
│ ● Deploy failed: web@a91f0e2                    14m
│   production · [Retry] [Logs] [Open run →]
│
│ ○ 1 of 3 nodes silent for 12 min                18m   [Open Nodes →]
└
```

Mobile: each row becomes a card (severity dot + title, then detail, then full-width
actions); the audit table becomes a stacked `When / Action / Actor / Target` list with
`Detail` collapsed; no horizontal scroll (guardrail 8, 10-F11).

Item model (the shape `bff.attention.list` already proposes in 32:146-155 — this slice
consumes it, does not fork it):

```ts
type InboxItem = {
  key: string            // stable identity of the condition
  fingerprint: string    // changes when the evidence changes (reopen on change)
  type: 'approval' | 'admission' | 'alert'
  blocking: boolean      // blocking = platform down or a decision expires
  title: string
  detail: string
  owner: { capability: string; canAct: boolean } // a capability, not a person
  dueAt: string | null   // only approvals carry a deadline (expiresAt)
  firstSeenAt: string
  lastSeenAt: string
  state: 'open' | 'snoozed' | 'dismissed'
  actions: InboxAction[] // typed union, same routes as attention-link.tsx:28-80
}
```

Owner is a capability, never an invented assignee: there is no assignment API, so a
"assigned to Bob" field would be a fake operation (guardrail 2). `canAct` is resolved
from the session at render; the row says "needs approval:approve" when it is not you.

Page inventory

| Current | Target | Action |
|---|---|---|
| — | `/dashboard/operations` | **New** — inbox (decisions + alerts) |
| `/dashboard/settings/audit` | `/dashboard/operations/audit` | Move (25:122); 308 |
| `/dashboard/settings/approvals` | `/dashboard/operations?type=approval` | **Merge + 308** |
| — | `/dashboard/operations/delivery` | **New** — channels (API exists, unused) |
| `/dashboard/_components/needs-you.tsx` | same component | Capped 5-row projection of the same list |
| `/dashboard/docker/activity` | unchanged | Engine evidence, not inbox (25:111) |
| project configuration `NotificationConfigCard` | — | **Delete**, link to Delivery |

Supersedes 25's two-item Operations section (Approvals + Audit) by merging approvals
into the inbox index; supersedes 31:107 ("keep under Settings") and 31:59 (Approvals /
Audit in the settings strip) — they are operations, not settings, and 25 owns the tree.
Approvals is a filter, not a route: URL is the state store (guardrail 4).

Component inventory: reuse `PageHeader`, `PageFrame`, `SectionNav` (its `badge` prop
already exists and is unused — `SectionNav.tsx:28`), `StatusDot`, `StatusBadge`,
`RelativeTime`, `EmptyState`, `FilteredEmptyState`, `Hint`, `ConfirmDestructive`
(slice 23). Extract `InboxItemRow` from `needs-you.tsx:28-57`. Delete the approval
card shell (`approvals-view.tsx:103-190`) and the audit filter card
(`audit-view.tsx:144-253`); keep `usePendingApprovals` / `useDecideApproval` and the
`useAuditEvents` cursor hook unchanged.

## Destructive actions

1. **Delete `/dashboard/settings/approvals` as a route.** Evidence 09-09, 09-18,
   CC-04. Risk: an existing bookmark; 308 to `/dashboard/operations?type=approval`.
2. **Delete the project `NotificationConfigCard`**
   (`ProjectConfigSections.tsx:342-395`). Its four switches persist but no transport
   reads them, and the card itself says so at `:353` — a fake operation by policy.
   Risk: stored values become unreachable; keep the columns until a migration, and
   say "moved to Operations › Delivery" for one release.
3. **Delete the two-up counters in the push card** (`PushNotificationSettings.tsx:292-334`).
   Active/total device counts are two aggregates no decision uses; the device rows
   directly below carry the same fact.
4. **Delete `NeedsYou`'s `2 open` meta and its duplicate rows** (`needs-you.tsx:22`,
   CC-04/CC-17). The band states the aggregate; the list carries rows; the dashboard
   keeps five.
5. **Do not build** an "activity" tab in the inbox. 32:92 forbids a third activity
   route; `/dashboard/docker/activity` and the audit log already own those facts.

Prerequisite for 2: Delivery ships in the same release; otherwise deleting the
preference card leaves no surface at all.

## New features & actions

| # | Name | Value | Surface | Data need | Effort |
|---|---|---|---|---|---|
| 1 | **Inbox item list** | One sorted queue instead of three screens | `/operations` | v1: client union of `usePendingApprovals`, `useFleetAdmissionRequests`, deployment list; v2: `bff.attention.list` (32) | M |
| 2 | **Header bell + count** | Notice work without opening a page | `layout.tsx:81-83` | Same `attention.list` query key; no second count | S |
| 3 | **Per-item actions** | Close the item where you saw it | row | approvals: `approval.decide` + confirm; admissions: link to review; alerts: retry/cancel/open run | M |
| 4 | **Seen watermark + unread** | "New since you left", not a per-row flag | bell + list | `bff.attention.seen` (extend 32's contract: one row per user, one write) | S |
| 5 | **Filters + saved views** | Bookmarkable triage | list | URL via `useSafeQueryParamStatesFromZod` (`activity-filters.ts:20-33`); presets in `usePersistedViewState` | S |
| 6 | **Delivery console** | Configure where alerts go, prove it works | `/operations/delivery` | **Exists**: `push.channels.{list,create,update,delete,test}` (`channels.ts:70-140`) | S |
| 7 | **Honest delivery status** | "Tested 14:02, 200" instead of "Connected" | channel row | `test` returns `{delivered,statusCode,error}`; no stored "verified" flag (cf. 05 N-09) | S |
| 8 | **Snooze / dismiss** | Quiet a known row without hiding an outage | row menu | `bff.attention.snooze/dismiss`; blocking rows cannot be dismissed (32:151-153) | M |

Escalation: **not shippable yet**. `NOTIFIABLE_EVENT_TYPES` is only
`deployment.failed, deployment.succeeded, service.down, service.up`
(`types.ts:9-22`); there is no `approval.expiring` or `admission.pending` event, so
"page me if an approval sits 30 min" has nothing to subscribe to. Add those two event
types to the dispatcher first, then a per-channel rule. Digest: **absent** — it needs a
scheduler, and the console must not render a digest toggle until a `digest.daily` event
exists. Delivery lists exactly the four real types, so coverage cannot be overstated.

Unread vs needs-you: two labels, never one. The bell says **"N need you"** (unresolved
items) until the watermark lands; only then does it say "N unread". A derived alert has
no meaningful "read" — it has a fix.

## Implementation plan

**P1 — routes and shell.** Add `app/dashboard/operations/{route.info.ts,page.tsx,loading.tsx}`,
`operations/audit/`, `operations/delivery/`; 308s for the two old paths in
`src/middlewares/utils/redirects.ts` (`redirectSameOrigin` currently emits 307 — pass
`{ status: 308 }`); `navigation.ts` group `Operations` (Inbox, Audit log, Delivery) and
remove the two Settings entries (`:370-382`); bell in the header. AC: old URLs 308;
rail has one inbox entry; `g i` opens it; frame paints the real `h1`.

**P2 — item model and list.** `_models/inbox-item.ts`, `_utils/derive-inbox-items.ts`
(pure, tested), `_components/inbox-item-row.tsx`, `_components/inbox-list.tsx`. Reuse
the `VerdictInput` reads (`dashboard-view.tsx:110-147`) so the dashboard and the inbox
render the same items. AC: the dashboard preview and `/operations` show identical
titles for the same data.

**P3 — decisions.** Approval rows: `ConfirmDestructive` with approve/deny; deny takes a
reason only when the API gains `body.note` (today `{decision}` only —
`approval` contract), otherwise no reason field and no false claim. Admission rows link
to Capacity's per-request dialog (`nodes/capacity/_components/admissions-panel.tsx:55-79`,
04 N-10); no inline approve. Add `status=decided` + cursor to `approval.list` — until it
lands there is no "decided" tab. AC: one click cannot decide; the row keeps its state
until refetch.

**P4 — history hardening.** `audit-view.tsx`: pass `targetId` into export (`:99-103`,
09-02) with list and export sharing one payload object; `formatDateTime` +
`RelativeTime` (`:289`, 09-08); row expander with `<pre>` + copy (`:305-317`, 09-11);
debounced URL filters (`:160-168`, 09-13); `stickyHeader` (`:274-283`, 09-15);
`PageHeader` before the denial notice (`:86-97`, 09-18). Deep link
`/operations/audit?targetId=…&action=…` from every item. AC: export row count equals
the filtered list count.

**P5 — delivery.** Add `channels` to `domains/push/endpoints.ts` (omitted at
`:10-37`); `delivery-view.tsx` + `channel-dialog.tsx`:
kind (slack/discord/webhook/push), scope, event types, masked target, enable toggle,
Test with the returned status. Delete the project preference card. AC: a failed test
shows the API's `error`, not a green badge; the target is never echoed back.

**P6 — acknowledgement.** `bff.attention.seen` (watermark) and reuse 32's
`snooze`/`dismiss`. AC: the bell shows 0 after "Mark all read"; a dismissed alert with
a changed fingerprint returns.

## Acceptance criteria

1. For one user and one dataset, the header bell count == the number of `blocking` +
   `action` rows on `/operations` (one query key; no client recount).
2. `/dashboard/settings/audit` and `/dashboard/settings/approvals` return 308 to the
   new URLs; no view under `/dashboard/settings` renders either surface.
3. Approve and Deny both require a dialog; Deny has no reason input until the contract
   accepts one, and no toast appears without a mutation result.
4. Filtering by type, severity or owner survives reload and Back
   (`?type=approval&severity=blocking`), and export with `targetId` emits exactly the
   rows the table shows.
5. The audit page exposes no severity, read, snooze or dismiss control; a blocking item
   has no dismiss action in the UI.
6. Delivery's Test button renders `delivered`/`statusCode`/`error` from the API and the
   page lists only the four event types the dispatcher implements.

## Open questions

- Who owns the item derivation: 32's `bff.attention` (server) or the client union used
  until it lands? If the BFF owns it, `/operations` needs a prefetch keyed like
  `dashboardOverview`.
- Should an admission request be decidable inside the inbox once Capacity's dialog can
  be mounted as a sheet? Today it needs `reviewerNote` + `placementNodeId` from that
  panel (04 N-10).
- Is the audit log a product surface at all, or only a CSV export for compliance? If
  the latter, the tab can disappear and the export moves to Delivery/Settings.
- Email: no adapter exists (`types.ts:20`). Add one, or delete the email preference
  from the console permanently? The current answer is "it persists and sends nothing".
