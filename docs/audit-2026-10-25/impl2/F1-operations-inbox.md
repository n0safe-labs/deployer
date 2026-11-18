# F1 — Operations inbox (wave 2b)

## Created

- `apps/web/src/app/dashboard/operations/inbox-view.tsx` — the queue: `useAttention(state)`,
  `?state=open|snoozed|dismissed` + `?type=` filters, severity-then-age sort, owner capability +
  first-seen age, per-row action, partial-source notice, loading/empty/filtered/error states.
- `apps/web/src/app/dashboard/operations/_components/inbox-item-row.tsx` — row; approvals open the
  decision dialog, other kinds link to `item.href`; snooze (1 h/4 h/1 d) and dismiss only for
  non-blocking rows.
- `apps/web/src/app/dashboard/operations/_components/approval-review-dialog.tsx` — approve/deny
  kept from the old view (the attention href for approvals points back here, so a link would be a
  no-op). Loads `usePendingApprovals` only while open.
- `apps/web/src/app/dashboard/operations/_components/attention-bell.tsx` — header bell, same
  `useAttention('open')` key as the queue, renders "N need you"; no count until the payload exists.
- `apps/web/src/app/dashboard/operations/_models/inbox-view.ts` — URL schema + labels.
- `apps/web/src/app/dashboard/operations/_utils/inbox-items.ts` (+ `__tests__`) — sort, kind filter,
  failed-source names.

## Moved / deleted

- `git rm apps/web/src/app/dashboard/operations/approvals-view.tsx`; `page.tsx` now prefetches
  `bff.attention.list` (state=open) instead of `approval.list`, and imports `inbox-view`.
- `apps/web/src/app/dashboard/layout.tsx` — header renders `<AttentionBell />` next to
  `HeaderLiveStatus`. No other layout change.

## Unchanged

- `/operations/audit` and `/operations/delivery` files were not edited by this task (both already
  carry other waves' pending edits in this worktree).
- No route added; `route.info.ts` untouched (`?type` still accepted for the 308 target).

## Behaviour notes

- Opening the inbox writes the seen watermark once per mount; rows created after it show "New".
- Blocking rows render no snooze/dismiss menu (the API also refuses with 409).
- `sections[].ok === false` renders a warning naming the missing sources, so a partial read never
  reads as "nothing is wrong".

## Coordinator must fix

- `navigation.ts` is outside this task: it still lists "Approvals" and "Audit log" under Settings,
  has no "Inbox"/"Delivery" Operations group, and no `g i` shortcut. Bell exists but the rail
  label is stale.
- Dashboard's `AttentionQueue` preview lives in `dashboard/_components` (another wave) and shares
  the query key; no change needed here.
- `dr:build` / type-check / tests not run per rules.
