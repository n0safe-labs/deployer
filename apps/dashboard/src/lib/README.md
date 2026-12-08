# apps/dashboard/src/lib

App-level helpers. Anything that needs `next/*` or TanStack Query lives here; the design system
(`@deployer/ui/dashboard`, see `packages/ui/src/dashboard/README.md`) stays free of both.

## app-link.tsx

- **`AppLink`**: `next/link` typed as the design system's `LinkComponent`. Pass it to every `link` prop
  (`<SectionTabs link={AppLink} />`, `<DataTable link={AppLink} />`, `<Breadcrumbs link={AppLink} />`) and use it as
  the child of `asChild` slots: `<Button asChild variant="primary"><AppLink href="/projects">Projects</AppLink></Button>`.
- **`NavLink({ href, className, children })`**: a link that sets `aria-current="page"` when `href` is the current
  section; `className` and `children` may be functions of `active`.
- **`isActivePath(pathname, href)`**: `/` matches only itself, everything else by prefix on a segment boundary.

## url-state.ts and use-url-state.ts

Filters, sort and page of a list live in the URL, so a view can be shared, bookmarked and survives a reload.

```tsx
const LIST = {
    q: param.string(),
    status: param.oneOf(['all', 'live', 'failed'] as const, 'all'),
    sort: param.sort({ id: 'createdAt', direction: 'desc' }),
    offset: param.int(0, { min: 0 }),
    limit: param.int(20, { min: 1, max: 100 }),
}
const { state, set, reset } = useUrlState(LIST, { resetKeys: ['offset'] })
set({ status: 'failed' }) // URL: ?status=failed  (offset dropped: back to page 1)
set({ limit: 50, offset: 0 }) // several params in ONE call
```

- Declare the schema once at module level.
- `param.string(default)`, `param.int(default, { min, max })`, `param.oneOf(values, default)`, `param.bool(default)`,
  `param.list()` (comma separated, no commas inside values), `param.sort(default)` (`id:asc` / `id:desc`, same as
  `SortState` in `DataTable`). Garbage in the URL falls back to the default; it never throws.
- Defaults are removed from the URL. Params outside the schema are preserved.
- `resetKeys`: params that return to their default when another param actually changes (use `['offset']`).
  A reset key you set in the same patch is respected.
- `set` uses `router.replace(..., { scroll: false })`: no history spam, scroll position kept. Two `set` calls in the
  same tick overwrite each other (each reads the current URL), so pass one patch.
- Needs a Suspense boundary above the page for static rendering; `AppShell` already wraps page content in one.
- Pure functions for tests and non-React code: `readUrlState(schema, searchParams)`,
  `buildSearch(schema, currentSearch, patch, options)`, `withSearch(pathname, search)`.

## use-mutation-toast.ts

`useMutationToast({ label, success, invalidate?, ...useMutationOptions })`: `useMutation` plus feedback.

- `label` is the button's label ("Rename project"). On failure the toast says "Couldn’t rename project" (same verb) and
  the reason the API gave. `success` is the same verb in the past tense ("Project renamed"), or a function of
  `(data, variables)`.
- `invalidate`: query keys to refetch on success (`orpc.projects.key()`, or `queryKeys.list('projects')`).
- Returns the normal mutation result plus `pending` (= `isPending`) for `<Button loading={pending}>`.
- Your own `onSuccess` / `onError` still run, after the toast. Prefer `mutate`; use `mutateAsync` only when something
  awaits it (a `ConfirmDialog`'s `onConfirm`), since failures are already reported.

## query-keys.ts

Conventions for non-oRPC queries (oRPC procedures already give you `.queryOptions()` and `.key()`): keys are
`[scope, kind, ...params]`. `queryKeys.scope('releases')`, `queryKeys.list('releases', filters)`,
`queryKeys.detail('releases', id)`. Invalidating a scope refreshes everything under it.

## Reads: no client polling

A screen reads a durable/ledger snapshot on open, after a mutation invalidates its scope, or from an explicit
Refresh button. It never adds `refetchInterval` or a `setInterval` that fetches. A screen that must move in
real time subscribes to the existing procedure stream instead:

```ts
// A chunk stream (release logs, fleet activity): accumulate, then de-duplicate and cap.
const query = useQuery({
    ...liveOrpc.releases.logStream.experimental_streamedObservableOptions({
        input: { params: { id }, query: {} },
        enabled,
        initialData: [],
        isComplete: () => false, // an endless feed: a clean end is a drop, so retry
    }),
    select: (lines) => mergeReleaseLogLines([], lines),
})

// A snapshot stream (one value replaces the last): `experimental_liveObservableOptions`.
```

`liveOrpc` (`src/lib/live-orpc.ts`) is `orpc` with those two helpers attached; both are built from the same
client and therefore share keys with the plain queries. The TanStack Query retry policy owns reconnection — do not
hand-write a retry loop. `useNow` is for clocks only, never for scheduling a data read.

## stream-feed.ts

`mergeStreamItems` is the pure reducer behind a live feed: de-duplicate by `id` (incoming wins), order by the
event time, and keep the newest `limit`. Use it in `select` or a hook so a reconnect replay cannot duplicate a
row; `domains/releases` and `domains/fleet/activity-model` wrap it for their own order/window.

## nav.ts

`WORK` and `ADMIN` are the rail sections (Board, Groups, Infrastructure, Shared services, Databases,
Releases, Fleet, Network; then Access, Audit, Metrics, Backups, Upgrade, Settings) plus the inbox.
`INBOX` is reached from the Board's "Needs you" panel and the header bell; it is not a rail entry. `isActive(pathname, href)`.

## Shell (components/shell)

`AppShell` = rail (drawer below `md`), top bar (`ShellHeader`: search/palette trigger, inbox bell, theme menu), and a
Suspense boundary around the page. `CommandMenu` fills the design system's `CommandPalette`; add entries there
(⌘K / Ctrl+K opens it). The bell has no unread badge yet: add one only with a cheap, shared count, not by polling
the Board from every page.

## Specs

`url-state.spec.ts` is a plain vitest spec. `apps/dashboard` has no vitest config or `test` script yet; add one (same
shape as `packages/ui/vitest.config.mts`, `environment: 'node'`) or run the spec from a workspace-level vitest.
