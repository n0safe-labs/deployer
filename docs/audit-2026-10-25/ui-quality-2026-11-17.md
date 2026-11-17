# UI quality — console QoL pass (2026-11-17)

Scope: `apps/web/src` only. No page/data-architecture change (`page({loader,fallback})`,
hydrated cache untouched), no API/package change, no new dependency.

Method: read the shell, the shared state primitives, the ⌘K palette, the dense tables and
the client views; verified current behaviour against `14-web-data.md` and the earlier
audits (`12-states-resilience`, `13-accessibility`, `14-responsive-mobile`). No browser
run: rendering claims come from source and from the touched specs.

## Scorecard

| Dimension | Score | One line |
|---|---|---|
| Accessibility | 3 | Skip links, Radix focus traps, `aria-sort` containers table and focusable error retry are real; live-region sprawl and unnamed table scrollports remain. |
| Six states | 3 | Loading/empty/filtered-empty/error are widely owned; stale and no-access are still per-page, and 24 of 46 `page()` routes ship no frame. |
| Mobile 375px | 3 | Shell survives, but dense tables rely on invisible horizontal scroll; only one table now has a card presentation. |
| Perceived performance | 3 | Frames and skeletons exist; tab views painted header bones under a real header, and `PageFrame` is still optional. |
| Copy | 4 | "Not enforced yet" is consistent and test-locked; mutation toasts wait for the server. A few generic error sentences drift (`An unexpected error occurred.`). |

## What already works

- Skip links on both shell layouts, single `<main id="main-content">`, `aria-label` +
  `aria-current` on the shared `SectionNav`.
- Radix owns every dialog/sheet (focus trap + restore); the only hand-rolled overlay is
  the sign-in setup redirect.
- `PageErrorState` is `role="alert"`, focuses Retry (`autoFocusRetry`), and carries
  digest/code lines; `QueryErrorFallback` now delegates to it.
- `EmptyState` vs `FilteredEmptyState` is a deliberate split (142 / 30 call sites).
- Mutations await `mutateAsync` before `toast.success`; Sonner owns the live region.
- `Next <Link>` prefetches on viewport entry, so no manual hover prefetch is needed.
- No page-level blocking spinner: `app/loading.tsx` is `null`, and the old setup spinner
  boundary is gone.

## Findings

| ID | Sev | Area | Evidence | Problem | Status |
|---|---|---|---|---|---|
| Q1 | S2 | Stale indicator spam | `components/dashboard/freshness.tsx:87` (pre-fix `role="status"`), `useNow` at 5 s | Every live page re-announced "Updated 5 s ago" on a loop. | **Fixed** — `Freshness` is no longer a live region; the reconnect banner owns the message that matters. |
| Q2 | S2 | Header live region | `components/dashboard/HeaderLiveStatus.tsx:78` (pre-fix `role="status" aria-atomic`) | The sticky header of every page re-announced a long control-plane sentence on refetch. | **Fixed** — plain focusable chip; label + explanation are read on focus. |
| Q3 | S3 | Per-figure status | `components/dashboard/StatStrip.tsx:105` | Each loading figure created its own `role="status"` with a static label. | **Fixed** — placeholder is `aria-hidden`. |
| Q4 | S2 | Skeleton/header parity | `app/dashboard/projects/[projectId]/{overview,secrets,environments,domains,configuration,deployments}`, `services/[serviceId]/{service-overview,monitoring,logs,configuration/*}` | Tab views painted `PageSkeleton` header bones while the project/service shell already painted the real title — a second header appeared then vanished. | **Fixed** — `PageSkeleton` gained `header={false}`; the 14 shell-owned views pass it. |
| Q5 | S2 | Services list shift | `app/dashboard/services/services-view.tsx:126` vs `page.tsx:20-26` | The route frame painted the real header, then the loading branch replaced it with header bones. | **Fixed** — loading renders the same `PageFrame`; the title no longer moves. |
| Q6 | S2 | Section navigation semantics | `services/[serviceId]/_components/service-config-subnav.tsx:67` | Unnamed `<nav>`, active section encoded by colour only. | **Fixed** — `aria-label="Service configuration"` + `aria-current="page"`. |
| Q7 | S2 | Dense table on 375px | `app/dashboard/deployments/_components/deployments-table.tsx:96` | Nine columns at 375px put status/actions off-screen with no cue. | **Fixed (deployments)** — card list below `md`, same actions component as the table. |
| Q8 | S2 | Table names | `<Table>` call sites across `app/dashboard`; the containers table is the exception (named + `aria-sort`) | "table, 6 columns" with no subject; row identity is not announced. | **Partly fixed** — labels on deployments, services, projects, project-deployments, nodes; remaining tables and row `<th scope="row">` deferred. |
| Q9 | S1 | ⌘K input name | `vendor/packages/ui/src/components/shadcn/command.tsx:98` `CommandDialog` renders `<Command>` without `label`; cmdk sets `aria-labelledby` to that empty label element | The palette search field has an empty accessible name; `aria-label` on the input loses to cmdk's `aria-labelledby`. | **Blocked** — one-line fix (`<Command label="Search the console">`) belongs to `@n0safe-labs/ui`; `apps/web` cannot pass it through `CommandDialog`. |
| Q10 | S2 | Table scrollport | `vendor/packages/ui/src/components/shadcn/table.tsx:16-24`; page wrappers also use `overflow-x-auto` | The clipping container is not focusable and has no name; a keyboard user cannot reach clipped columns. Outer wrappers cannot fix the inner primitive. | **Blocked** — UI-package `containerProps`/`tabIndex`/`role="region"` needed. |
| Q11 | S2 | Frame coverage | 24 of 46 `page()` routes have no `fallback` (project tabs, docker logs/activity/shell, project detail) | Under a slow API the content area is blank between shell and data. | **Deferred** — adding 24 frames is mechanical but larger than this batch; docs already require it. |
| Q12 | S2 | Touch comfort | `vendor/packages/ui` button sizes 24/28/32 px; checkbox hit area ≈40×32 px | AA 24 px is met; comfortable 44 px on coarse pointers is not. Needs one `pointer: coarse` layer, not per-page padding. | **Deferred** — UI-package change. |
| Q13 | S3 | Card collapse elsewhere | `projects/[projectId]/deployments/_components/project-deployments-table.tsx`, domains, audit, users tables | Three more dense tables still only scroll horizontally at 375px. | **Deferred** — same pattern as Q7. |
| Q14 | S3 | Stale state coverage | `Freshness` used by 9 views; docker images/volumes/networks, settings pages and webhooks have no "updated" cue | Operators cannot tell a fresh empty list from a refetch that silently failed. | **Deferred** — add `Freshness` beside each primary read. |
| Q15 | S3 | Copy drift | `WorkloadStates.tsx:35-37`, `project-detail-layout-inner.tsx:105`, `projects/[projectId]/deployments/deployments-view.tsx:379` | "An unexpected error occurred." appears with and without "Please try again."; no shared sentence. | **Deferred** — route through `errorReason`/one constant. |
| Q16 | S4 | Fake success | sampled 298 `toast.*` call sites and the deploy/rollback/domain forms | No success toast fires before the server confirms; no optimistic success found. | **No change** — verified. |
| Q17 | S4 | Prefetch on hover | dashboard links, `SearchTrigger` | Next `<Link>` prefetch covers viewport entry; no blocking spinner on navigation. | **No change** — verified. |

## Implemented in this batch

| File | Change |
|---|---|
| `components/dashboard/freshness.tsx` | Removed the 5-second live region; documented why staleness is announced by the banner. |
| `components/dashboard/HeaderLiveStatus.tsx` | Removed `role="status"`/`aria-atomic` from the always-mounted header chip. |
| `components/dashboard/StatStrip.tsx` | Loading figure is `aria-hidden` instead of a fourth live region. |
| `components/dashboard/Skeletons.tsx` | `PageSkeleton` gained an optional `header` (default `true`) so shell-owned tabs can skip header bones. |
| 14 project/service tab views | Pass `header={false}`; the shell owns the title. |
| `app/dashboard/services/services-view.tsx` | Loading state paints the same `PageFrame` as the route fallback. |
| `services/[serviceId]/_components/service-config-subnav.tsx` | Named nav + `aria-current`. |
| `app/dashboard/deployments/_components/deployments-table.tsx` | Mobile card list below `md`; shared `StarButton`/`DeploymentActions` so both presentations act identically; table labelled. |
| `app/dashboard/{services,projects}` views, project-deployments, nodes tables | Added `aria-label` to the table. |
| `app/auth/signin/page.tsx` | Setup redirect overlay announces itself (`role="status"`). |

## Validation

Requested: `bun x turbo run type-check test --filter=@deployer/web`.

- **Blocked before Web ran** by a pre-existing dependency build failure:
  `@deployer/fleet-contracts#build:types` → `packages/contracts/fleet/modules/providers/registry/contracts.ts:95`
  `TS2353: 'idFieldName' does not exist`. Same failure on `turbo run test` (via `^build`).
  No Web type-check or test task executed in Turbo.
- Direct `bun run type-check` in `apps/web`: 47 errors in 18 files, **none in a file
  touched here** (network components, e2e journeys, `preview-view.tsx:136/158`, and the
  same fleet contract). Web-wide type-check is therefore red independently of this pass.
- Direct unit Vitest (`vitest run --project unit`): **120/123 files, 714 tests passed**;
  3 unrelated failures (`WithAuth` timeout, `config-source` expectation, `settings.states`
  auth mock). Targeted run for touched areas (`freshness.test.ts`, sign-in page,
  `dashboard.states.test.tsx`): **3 files / 15 tests passed**.
- Production build not attempted: the same fleet-contracts build error blocks it; no
  commits or destructive git operations were made.

## Carry-forward

1. `@n0safe-labs/ui` `command.tsx`: add `label` to the `Command` root (Q9).
2. `@n0safe-labs/ui` `table.tsx`: make the scroll container a named, focusable region
   (Q10) and add the coarse-pointer sizing layer (Q12).
3. Add `PageFrame` fallbacks to the 24 routes without one (Q11).
4. Reuse the deployments card pattern for project deployments, domains, audit, users (Q13).
5. Put `Freshness` beside every primary read and collapse the generic error sentence into
   one helper (Q14, Q15).
