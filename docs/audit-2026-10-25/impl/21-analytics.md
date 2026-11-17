# 21 — Analytics

## Done
- Deleted the deployment-summary card (`analytics-view.tsx`) — its `successRate` divides by all deployments incl. in-progress/cancelled, contradicting the deployments page. One success-rate definition remains (none on this page).
- Deleted `TelemetryCard`, `DeploymentReportsCard`, `ResourceSnapshotCard` and their files — they reported non-existent sources ("0 points"), an inventory with unwired hooks, and an SSE snapshot duplicated by the command center.
- Deleted `usageRangeFor`/`UsageRange` from `_utils/range.ts` (only the summary card used them) and its test case.
- `service-health-card.tsx` — API `uptime` is a probe percentage (`healthy/total*100`, `analytics.service.ts:399-404`), not seconds; it rendered as `up 100 s`. Now `"{n}% over 24 h"`. `analytics-view.tsx` passes `undefined` unless `checks[0].name === 'health-probe'`, so an unprobed service shows "uptime not reported" instead of a placeholder 0.
- `page.tsx` — dropped the prefetch of application/database/reports (their cards are gone); page is now client-only under a sized `PageFrame`, matching the SSE reads.
- Time range in the URL: `?range=` via `useSearchParams` + `router.replace` (other params preserved, default `1d` removes the key); `coerceTimeRange` validates it. No `route.info.ts` edit.
- Copy: scope badge `node` → `mesh` (no node-local resource reading remains), header/fallback/layout descriptions no longer claim resources or telemetry; `card-states.tsx` gained a `probes` source hint.
- Local formatters removed with their cards: `formatBytes` (`KB`) and report `day()`. No date/byte formatting remains in the slice, so nothing is left to route through `formatDateTime`.
- Tests: `analytics.states.test.tsx` asserts `?range=7d` drives the chart and unprobed uptime never renders as a duration/zero; all 13 analytics tests pass. `bun lint --no-script` clean on all 8 touched files.

## Skipped
- Report generate/download hooks (`domains/analytics/hooks.ts:164-174`) — `domains/analytics/**` is outside this task's path; now unreferenced.
- `Sparkline` (`app/dashboard/projects/_components/sparkline.tsx`) — zero importers, but outside the owned path.
- 09-14 (`coerceGranularity` returns the coarsest bucket; `1y` exceeds 200) — not in this task's item list; left unchanged.
- API still fabricates flat resource/usage/storage series (`analytics.service.ts:142-186`, `:517-555`, `:751-783`) — needs an API change; the analytics UI no longer renders them, so no second truth is invented here.

## Risks
- `useSearchParams()` suspends during prerender; the `page()` Suspense fallback covers it. Verify no build warning and that reload with `?range=30d` restores the view.
- API collapses "probed but no samples in window" and "all probes failed" to `uptime: 0`; a probed row therefore renders `0%`. Distinguishing them needs an API change.
- Test fixture `useServiceHealth` omits `checks`; `hasHealthProbe` accepts an optional array so such payloads do not crash.
- `formatUptime` was exported; verified no importer outside the deleted card.
