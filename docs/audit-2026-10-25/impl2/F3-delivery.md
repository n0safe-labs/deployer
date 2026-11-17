# F3 — Delivery console

Owned: `apps/web/src/app/dashboard/operations/delivery/**`,
`apps/web/src/domains/notifications/**`. No route changes, no API changes.

## Edited

- `delivery-view.tsx` — channel badge only once the list is loaded; copy now says
  no digest/escalation exists because no approval-expiry/admission event is
  emitted, not because of a count; footer states results are session-local (the
  API stores no "verified" flag).
- `_components/channel-grid.tsx` — test result carries `testedAt` and renders
  `delivered · HTTP 200` or the API's `error` (with `HTTP 4xx` prefix) plus
  `tested 14:02 UTC`; a result older than `channel.updatedAt` renders "changed
  since the test — retest" instead of a delivery claim; mutation failures also
  land in the row; delete confirm is disabled while pending; rows warn when a
  stored filter names a type the dispatcher never emits.
- `_components/channel-dialog.tsx` — real `<form>` (Enter submits, pending label
  "Saving…"); changing a channel's `kind` now requires the new target instead of
  reusing a URL the new adapter cannot use.
- `events.ts` — `NOTIFIABLE_EVENT_TYPES` (all six the dispatcher declares) is
  separate from the four toggled `NOTIFICATION_EVENTS`; `toggleEvent` rewrites
  the six, so turning one switch off a `[]` channel no longer silently mutes
  `node.down`/`node.up`.
- `components/notification-inbox.tsx`, `endpoints.ts` — removed the false "no read
  procedure" copy (C8 added `attention.list`); the bell now says it is not wired
  to the attention inbox and links to Delivery, not Settings → Notifications.
- `__tests__/events.test.ts` — updated to the six-set semantics plus the
  "never 'none'" guard.

## Deliberately absent

No digest, escalation, email/Telegram/ntfy transport, quiet hours or per-channel
mute control. No "Connected"/"Verified" badge anywhere; a channel is only ever
what the last test answered.

## Could not do / coordinator must fix

- Proposal 46 also deletes the project `NotificationConfigCard`
  (`projects/_components/configuration/ProjectConfigSections.tsx:414`) and the
  Settings entries. Both are outside this owner's paths.
- The dispatcher now declares **six** notifiable events (`types.ts:11-18`);
  the task said four, so only the four named types got switches. Decide whether
  `node.down`/`node.up` deserve switches next; until then a `[]` channel covers
  them and an explicit list of the four excludes them, which the code comment
  records.
- Last-test time is browser state: `push.channels` exposes no delivery read, so
  a reload legitimately shows "not tested".
- No build/lint/test/`dr:build` run (rule 5). No route files changed, so route
  generation is unaffected.
