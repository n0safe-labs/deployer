# F18 — dev-gated component/state gallery + token/import lint gate

## Location chosen

`apps/web/src/app/(dev)/dev/components/` → URL `/dev/components`.
Chose the `(dev)` route group over `dashboard/dev`: the group inherits only the
root layout, so the gallery has no session, no org scope, no prefetched query —
the "no data dependencies" requirement — and it never appears in the dashboard
rail. Covers proposal 30 C1 and the eight read states in 50 §1.

## Created

- `page.tsx` — `DevComponents.Route`, `metadata.robots: noindex`, `notFound()`
  when `galleryEnabled()` is false.
- `_utils/gallery-enabled.ts` — on unless `NODE_ENV === 'production'`; opt-in
  via `NEXT_PUBLIC_DEV_GALLERY=true|1`. `_utils/gallery-enabled.test.ts` spec.
- `_components/gallery.tsx` — static server component, no loader, no handler:
  light and dark columns side by side; type scale, `Card` surface + `bg-card/40`
  inset, button variants/sizes, `Input`, `Switch`, `Checkbox`, badge variants,
  `StatusBadge`/`StatusDot`, `ScopeLabel`, `EnvironmentBadge`, `StatStrip`,
  `Table`; then the eight read states — frame (`PageFrame`), content skeleton
  (`TableSkeleton`/`LineSkeleton`), empty, filtered empty, denied/missing
  (`NoAccess`), route error (`PageErrorState`), section error/partial, offline
  (`StreamReconnectBanner`).
- `_components/force-light-theme.tsx` — drops `dark` from `<html>` on mount so
  the light column is really light on a dark-preferring machine; the dark column
  re-adds `.dark` locally. Avoids copying the palette into a fixture.

## Lint rule — `apps/web/eslint.config.ts` (new block, `src/**/*.tsx`)

`no-restricted-syntax` bans: raw palette (`text|bg|border|ring|from|to-<hue>-<step>`),
arbitrary `[...px]` utilities, and `@/components/ui` imports (static + dynamic).
Excluded log/terminal surfaces: `**/logs/**`, `**/logs-tab/**`, `**/terminal/**`,
`**/terminal-tab.tsx`, `src/lib/logging/**` — they get `--terminal-*` instead.

Severity is **`warn`**, not `error`: 221 palette and 46 `[...px]` call sites exist
today, so `error` would turn the shared `bun check` red across the whole batch.
Flip to `error` in the PR that lands the 30-design-system delete list (P1/P2).
Selectors were parsed with esquery 1.7 standalone; ESLint was not run.

## Not done / coordinator

- Run `bun run web -- dr:build`: `DevComponents` is not yet in
  `src/routes/index.ts`, so `page.tsx`'s `@/routes` import is unresolved until
  then. No redirect needed (new URL, nothing links to it).
- No build, test, lint or `dr:build` executed (IMPL-RULES-2 #5). The gate spec is
  written but unrun.
- Production bundle: the route module still compiles into the build; only
  reachability is gated (404). Excluding it needs a `pageExtensions`/build-time
  filter in `next.config.ts` — release-config scope, not this task.
- State 7 (`InlineError`/`Unavailable`/`DegradedBanner`) has no canonical
  component yet; the gallery renders the target shape as a local fixture until
  50's extraction lands. `NoAccess` stands in for denied/missing (`NotFound`
  merge pending). No new dependency added.
