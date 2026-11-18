# F2 — Command center: server queue, one stream, honest states

## Changed

- **Queue is server-owned.** `_components/attention-queue.tsx` (new) calls
  `useAttention('open')` (`attention.list`, already prefetched in `page.tsx`), caps at
  5 rows, orders as the server returns (blocking first). Row = severity dot, title,
  detail, `first seen <RelativeTime>`, whole row links to the contract's `href`.
  The client-derived list is gone: `needs-you.tsx` and `attention-link.tsx` deleted
  (they only rendered `verdict.items` and typed local targets).
- **One stream.** `activity-feed.tsx` → `changed-feed.tsx` (`ChangedFeed`): title
  "What changed", 5 newest, "All deployments"; failure is one content-sized row +
  Try again instead of a `min-h-64` page error.
- **Status band keeps one fleet figure.** `platform-status.tsx`: `SignalRail`,
  `StatusFact` chips and their skeleton row removed; band gains one `evidence` line
  (`3/3 live · 1 manager`). `vitals-panel.tsx`: `nodes` and `managers` rows/props
  removed (fleet counts now appear once, in the band). Dashboard `MeshPulse` mount
  removed with them; fleet identity stays on Nodes.
- **No unread "checked" claim.** Healthy `detail` now names the five sources it can
  only reach when all are ready; queue footer prints `Not checked: <sections>` from
  `attention.sections` when a source failed.
- `page.tsx`: description unchanged and identical to the view; attention prefetch
  added. `dashboard-view.tsx` rebuilt body (band → queue → stream + vitals).

## Deleted / moved

- deleted `_components/needs-you.tsx`, `_components/attention-link.tsx`
- moved `_components/activity-feed.tsx` → `_components/changed-feed.tsx` (`git mv`)

## Not done / coordinator

- "Recent deployments + attention decisions" in one stream: the attention contract
  exposes no decision history (`seen`/`snooze`/`dismiss` are state, not events), so
  the stream is deployments and the queue is decisions-needed. Join them when
  `bff.dashboardOverview.recentActivity` lands.
- CC-04 remains: critical band `headline`/`detail` still come from `items[0]`, which
  can now disagree with the server queue's first row. `platform-verdict.test.ts:40`
  pins the zero-node headline, so the aggregate headline needs a test change.
- MeshPulse's header still renders `N of M live` (`components/dashboard/MeshPulse.tsx`,
  outside owned paths) — the last duplicate fleet count.
- CC-02 threshold (10 min vs 5), ReadState wrapper, and onboarding merge are wave 3.
- No build/tsc/lint/tests/`dr:build` run.
