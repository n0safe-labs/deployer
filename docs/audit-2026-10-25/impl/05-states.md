# 05 — States & resilience

## Done

- `QueryErrorFallback` is now a thin wrapper over `PageErrorState`: it announces (`role="alert"` comes from the shared state), moves focus to Retry, shows `error.digest`, and exposes a `Copy diagnostics` button — `apps/web/src/components/error/QueryErrorFallback.tsx` — tests assert alert + digest + button (`query-error-fallback.test.tsx`).
- One error copy contract: default title `Failed to load`, one explanation, retry label `Try again`; copy affordance renamed to `Copy diagnostics` in both `PageErrorState` and `RouteError` — `components/dashboard/PageStates.tsx`, `components/error/RouteError.tsx`.
- `PageErrorState` accepts `digest` alongside `details`, renders `Error id: …` and copies both (`Error id` + details) as one diagnostic payload — `components/dashboard/PageStates.tsx` — no second error design; `QueryErrorFallback` passes the typed ORPC `CODE: message` as `details`.
- Removed dead `PageLoadingState` (confirmed 0 consumers; also removed `role="status"` it carried) and its barrel export — `components/dashboard/PageStates.tsx`, `components/dashboard/index.ts` — `rg PageLoadingState apps/web/src` now returns no matches.
- 404 primary action is `Sign in` (`AuthSignin.Link`); `Home` stays as the secondary ghost link — `apps/web/src/app/not-found.tsx`. No dashboard link for signed-out strangers.
- `NoAccess` kept as-is (single `h1`, no `<main>`): regression test added to lock that in — `components/error/no-access.states.test.tsx`.
- Lint: `bun lint --no-script` clean on all touched files (6 + 2 tests). Tests: 2 files / 5 tests pass.

## Skipped

- Passing `error.digest` from the 13 `PageErrorState` call sites (`services-view`, `audit-view`, `ingress-query-state`, …) — not in this slice's owned paths. The prop exists; callers can adopt it without further design work.
- Full 404 unification (`node-detail-view.tsx` still renders its own `role="alert"` "Node not found" panel) — file owned by another task.
- S-05 live-region cleanup in `Freshness`/`StatStrip`/`HeaderLiveStatus` — outside the owned paths (and `S-05` only listed this area as evidence).

## Risks

- `QueryErrorFallback` lost the network-specific `WifiOff` icon/tips in favour of the shared contract; verify a fetch outage still reads acceptably.
- Retry focus fires on every mount of the fallback, including client-side resets; confirm it does not fight the browser's focus restoration on retry.
- `PageErrorState` default retry label changed `Retry → Try again` for existing callers.
