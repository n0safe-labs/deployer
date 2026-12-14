# D06 — Discovery (dashboard slice): integration

Worker C's dashboard slice: permission-aware global search in the command
palette, server-backed saved views on the services/releases/incidents
filter bars, recent + favourite resources in the palette empty state and
on the Board. Backend contracts (`packages/contracts/bff/modules/search.ts`,
`.../saved-views.ts`) landed in parallel during the work and this slice is
aligned to them verbatim (router keys, input envelopes, `{ items }` list
answers, `savedViewAllowedFilterKeys`).

## Architecture summary

Two new domains follow the billing/organizations precedent: a domain-owned
oRPC client reading its own contract through the wildcard subpath
(`@deployer/bff-contracts/modules/search` / `.../saved-views`), flat
endpoint aliases, hooks (queries with `keepPreviousData`, toast mutations
for the filter-bar writes, a deliberately bare mutation for recording
recents), and one invalidations map. The dashboard clients compile and
render against the contract paths alone, but the endpoints answer only
after the integrator applies the shared wiring below (contracts barrel,
schema barrel + table ownership, BFF module mount) together with
migrations 0194–0196 — none of that is applied yet.

- `domains/search/`: `client.ts` (`searchOrpc`), `endpoints.ts`
  (`searchEndpoints.search` → `searchOrpc.get`), `hooks.ts`
  (`searchResources(q, limitPerKind?)` — the plain client, empty query
  answered locally with no request — and `useResourceSearch`),
  `models.ts` (kind labels, `groupSearchResults`, `emptySearchResponse`).
- `domains/saved-views/`: `client.ts` (`savedViewsOrpc`), `endpoints.ts`
  (flat aliases over the backend router keys `list/create/update/remove`,
  `recentList`, `recordRecent`, `favouriteList/Create/Remove/Toggle`),
  `hooks.ts` (TanStack hooks **and** matching plain client functions —
  the palette owns ephemeral local fetching and must render without a
  QueryClient, see the palette note), `invalidations.ts`, `models.ts`,
  `components/saved-view-controls.tsx` (shared filter-bar control),
  `components/board-recents.tsx` (Board panel).
- Palette: `components/shell/command-menu.tsx` now renders the cmdk
  dialog locally (see "Palette behaviour" for why), with the mode
  decisions extracted to `command-menu-model.ts`.
- Filter bars: `SavedViewControls` mounted in the services, releases and
  incidents toolbars. The services screen's previous localStorage views
  (`services/_components/saved-views.tsx`) are replaced and deleted; the
  now-unused `parseSavedViews`/`upsertView`/`SavedView` in
  `domains/services-index/model.ts` are left for the primary to remove
  (not owned here).

## Endpoint table

All paths are the contract paths the backend serves (`/api` origin +
path, session cookie). Input envelopes are the oRPC builder shapes the
contracts declare (`query` / `params` / `body`).

| Surface           | Method + path                         | Router key (contract)        | Dashboard call                                                      |
| ----------------- | ------------------------------------- | ---------------------------- | ------------------------------------------------------------------- |
| Search            | `GET /search?q=&limitPerKind=`        | `search.get`                 | `searchEndpoints.search.call({ query })` / `useResourceSearch`      |
| Saved views list  | `GET /saved-views?screen=&projectId=` | `savedViews.list`            | `useSavedViews({ screen, projectId })` → `{ items }`                |
| Saved view create | `POST /saved-views`                   | `savedViews.create`          | `useCreateSavedView` (idempotent per owner+screen+name server-side) |
| Saved view update | `PATCH /saved-views/{id}`             | `savedViews.update`          | `useUpdateSavedView` (rename and/or filters)                        |
| Saved view delete | `DELETE /saved-views/{id}`            | `savedViews.remove`          | `useDeleteSavedView`                                                |
| Recents list      | `GET /recent-resources?limit=`        | `savedViews.recentList`      | `useRecentResources` → `{ items }` (default limit 10, max 50)       |
| Recent record     | `POST /recent-resources`              | `savedViews.recordRecent`    | `useRecordRecentResource` / plain `recordRecentResource`            |
| Recent remove     | `DELETE /recent-resources/{id}`       | `savedViews.removeRecent`    | **not used by this slice** (registered server-side only)            |
| Favourites list   | `GET /favourite-resources`            | `savedViews.favouriteList`   | `useFavouriteResources` → `{ items }`                               |
| Favourite create  | `POST /favourite-resources`           | `savedViews.favouriteCreate` | `useCreateFavouriteResource` (idempotent on user+kind+resourceId)   |
| Favourite delete  | `DELETE /favourite-resources/{id}`    | `savedViews.favouriteRemove` | `useDeleteFavouriteResource` (keys on the favourite row id)         |
| Favourite toggle  | `POST /favourite-resources/toggle`    | `savedViews.favouriteToggle` | `useToggleFavouriteResource` (Board star)                           |

## Contract shapes (as implemented by the backend, consumed verbatim)

- `searchKinds = ['project','service','release','database','domain','incident']`;
  `SearchResultItem { id, kind, name, path, subtitle: string|null, projectId: string|null, score }`;
  `SearchResponse { query, total, counts: Record<SearchKind, number>, items }` —
  `total`/`counts` are pre-limit visible counts; `items` are per-kind
  sliced then score-ordered. `SearchRequestQuery { q (default ''), limitPerKind? }`
  (server clamps 1..20, default 5).
- `SavedViewScope 'user'|'project'`; `SavedViewScreen 'services'|'releases'|'incidents'`
  (the schema's `screen` field is a plain string so a stale row whose
  screen left the registry stays representable); `SavedViewFilters =
Record<string, string|string[]|number|boolean|null>`;
  `SavedView { id, name, scope, screen, projectId: string|null, filters, stale, staleKeys, createdAt, updatedAt }`;
  `CreateSavedViewRequest { name, scope, projectId?, screen, filters }` —
  `user` scope forbids `projectId`, `project` requires it (contract
  superRefine); `UpdateSavedViewRequest { name?, filters? }`.
- `RecentResource { id, kind: string, resourceId, name, path, lastOpenedAt, openCount }`;
  `RecordRecentResourceRequest { kind, resourceId, name, path }`.
- `FavouriteResource { id, kind: string, resourceId, name, path, createdAt }`;
  `FavouriteResourceRequest { kind, resourceId, name, path }`;
  `FavouriteToggleResult { favourited, favourite: FavouriteResource|null }`.

Types are imported from `@deployer/bff-contracts/modules/search` and
`@deployer/bff-contracts/modules/saved-views` (the subpath alias sibling
domains such as billing/organizations/cdn use); values used at runtime
(`searchKinds`, `searchContract`, `savedViewsContract`,
`savedViewAllowedFilterKeys`) come from the same subpaths.

## Per-screen allowed filter keys

One owner: `savedViewAllowedFilterKeys` in the saved-views contract. The
screens import it and serialise precisely those keys, verbatim, from
their typed URL state (`serialiseFilters`). Applying a view writes every
allowed key (defaults for keys the view does not carry, so applying
_replaces_ the filter set exactly) plus `offset: 0`, through the screen's
existing `useUrlState` `set`.

| Screen    | Allowed keys                          | Source in this tree                                                                                                                                                                                    |
| --------- | ------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| services  | `q, under, kind, status, group, sort` | `apps/dashboard/src/app/(app)/services/page.tsx` `LIST` (the former localStorage views stored this set, under the legacy field name `project` — the URL key is `under`, and that is what is now saved) |
| releases  | `q, status, env, service, sort`       | `apps/dashboard/src/app/(app)/releases/page.tsx` `LIST` (`run` is a one-shot deep-link redirect; `offset`/`limit` are pagination)                                                                      |
| incidents | `state, severity, service, window`    | `apps/dashboard/src/app/(app)/inbox/incidents/page.tsx` `LIST` (no `sort`; the window serialises as the preset `7d                                                                                     | 30d | 90d | all`, never a derived instant) |

`sort` serialises as the URL wire string `<id>:<direction>`; each screen
parses it back through its own sort vocabulary on apply (unknown ids fall
back to the screen default rather than applying a foreign sort).
Services save scope `project` only when the `under` group resolves to a
known project (`underProjectId` in the page); releases/incidents global
lists know no project context, so their control offers Myself only.

## Stale semantics

The server computes `stale`/`staleKeys` per read (screen not in the
registry, or any stored key outside the screen's allowed set). The client
never re-derives staleness. A stale view renders a `Stale` badge and the
reason (`No longer understood: <keys>`, from `staleReason`), its Apply
button is disabled — never apply half — and rename/remove stay available
so a stale row can be fixed or deleted.

## Permission model

Server-side and caller-scoped throughout: search narrows every kind to
what the caller may already read and `counts` count only visible rows;
saved views list the caller's user views plus project views they can
read, create stamps the owner from scope (project requires read access),
update/delete are owner-or-visible per the contract; recents/favourites
are the caller's own rows. The dashboard restates none of this — it
renders what the read answers (a failed read says so; it never invents
an empty list).

## Recents prune bound

Server-side: at most 50 recents per user, newest first. The read accepts
`limit` 1..50 (default 10); the Board panel and palette show the default
window and slice to 5 for display. Recording an open upserts on
`(user, kind, resourceId)`, bumps `openCount` and refreshes the
name/path snapshot.

## Palette behaviour

- **Empty query** — Favourites section, then Recent section (omitted when
  empty), then the historical Go to / Pages / Groups / Services /
  Appearance groups, unchanged.
- **Leading `>`** — commands only (historical behaviour preserved):
  resource groups and favourites/recents never render; the needle after
  `>` filters command items locally (token-substring over
  label+hint+keywords). No search request fires.
- **Normal typing** — debounced ~200 ms via the repo's TanStack Pacer
  debouncer (`useDebouncer`, the `SearchInput` utility; no interval, no
  hand-rolled timer). The debounced query runs `searchResources`;
  results render grouped by kind in contract order with kind-labelled
  headings, name, and subtitle as the hint. Local command groups render
  alongside, filtered by the raw query. No request fires on an empty
  query (also guarded inside `searchResources`).
- **No-match copy** — when nothing renders in search (or empty) mode:
  exactly `No results — search covers projects, services, releases, databases, domains, and incidents.`
  Command mode keeps `Nothing matches`.
- **Selecting a result** navigates to its `path` and records a recent
  (`POST /recent-resources` with kind/resourceId/name/path)
  fire-and-forget — failures are swallowed by design, navigation never
  waits. Favourite/recent rows record on selection the same way.
- **Favourite star on palette rows: omitted.** The cmdk item has no
  secondary-action slot; a nested button would break keyboard
  activation and the aria-activedescendant contract. The Board panel
  carries the toggle instead.
- **Why a local cmdk shell:** the design system's `CommandPalette`
  filters internally and never hands the query back (the pre-existing
  comment in `command-menu.tsx` said as much), and cmdk's scorer
  returns 0 for a `>`-prefixed needle against ordinary labels, so `>`
  mode cannot work through it. `command-menu.tsx` therefore renders
  the same dialog/cmdk structure (same classes, `loop`, keyboard
  semantics) with `shouldFilter={false}` and pre-filtered groups. The
  proper shared fix is the snippet below; until it lands, the two
  shells must change together.

## Board section

`RecentFavouritesPanel` (right column of `app/(app)/page.tsx`): favourites
(star filled = remove) then recents (star toggles the pin), each row a
deep link from the stored `path`, opening a row records the recent.
Pending shows skeleton rows; an unread read says "not checked" rather
than drawing an empty panel; genuinely empty shows the graceful
first-run empty state. No polling — reads refresh on open and after
writes invalidate.

## Filter bars

One shared control (`SavedViewControls`) in each toolbar:

- **Save view** — popover button, disabled while no filter differs from
  its default. Opens a `FormSheet` (existing primitive, no
  `window.prompt`): name (required, ≤120) plus scope Myself/Project
  when the screen knows a project (services only, see above; default
  Myself). Posts the serialised current filter map.
- **Views menu** — lists this screen's views: Apply (writes the filters
  exactly via the screen's URL `set`; stale views disabled with reason),
  inline rename (Pencil → text input → `PATCH { name }`), Remove
  (`DELETE`, list refreshes via invalidation after every write). The
  list reads through `useSavedViews({ screen, projectId })`.

## Shared wiring for the integrator (apply together)

One unified wiring set for both backend workers' modules. **Not yet
applied** as of this writing: migrations 0194–0196, the BFF module
mount, and the barrel/ownership entries below are all still outstanding,
so the search/saved-views endpoints answer only after the integrator
lands every snippet in this section (the schema barrel and the
ownership entries must land together). Anchors verified against the
current files.

### Wiring 1 — `packages/contracts/bff/index.ts` (search + saved-views, one snippet)

Imports — after the line
`import { secretsProvidersContract } from './modules/secrets-providers'`:

```ts
import { savedViewsContract } from './modules/saved-views'
import { searchContract } from './modules/search'
```

`BffContractShape` — after the line
`    secretsProviders: typeof secretsProvidersContract`:

```ts
savedViews: typeof savedViewsContract
search: typeof searchContract
```

Router (`oc.router({ … })`) — after the line
`    secretsProviders: secretsProvidersContract,`:

```ts
    savedViews: savedViewsContract,
    search: searchContract,
```

Re-exports — after the line `export * from './modules/secrets-providers'`:

```ts
export * from './modules/saved-views'
export * from './modules/search'
```

### Wiring 2 — schema barrel + table ownership (land together)

`packages/schema/src/global/platform/index.ts` — after the last export
line `export * from './workload-identity'` (the D06 table modules
`recent-resource.ts` / `saved-view.ts` already exist in that directory):

```ts
export * from './recent-resource'
export * from './saved-view'
```

`packages/schema/src/ownership/table-ownership.ts` — inside
`TABLE_OWNERSHIP`, in the `bff` block, after the last `bff` entry
`    operational_reports: 'bff',` (immediately before the
`// ── runtime-local bookkeeping` section):

```ts
    // D06: saved views and the caller's recent/favourite resource shortcuts.
    // The BFF module is the sole writer of all three.
    saved_views: 'bff',
    recent_resources: 'bff',
    favourite_resources: 'bff',
```

### Wiring 3 — `apps/api/tier/bff/src/bff.module.ts` (mount both modules)

Imports — after the line
`import { SchedulesModule } from './modules/schedules/schedules.module'`
(both module files exist at the paths named):

```ts
import { SavedViewsModule } from './modules/saved-views/saved-views.module'
import { SearchModule } from './modules/search/search.module'
```

Modules array (`imports: [ … ]` in `createModuleContext`) — after the
line `        SecretsProvidersModule,`:

```ts
        SavedViewsModule,
        SearchModule,
```

## Other shared-file follow-ups (not required for the endpoints)

### Follow-up 1 — `packages/ui/src/dashboard/overlay/command-palette.tsx` (proper shared fix)

Lets the design-system shell drive server search so
`command-menu.tsx` can delete its local copy. Add props
`onSearchValueChange?: (value: string) => void` and
`shouldFilter?: boolean` (default `true`), thread them as:

```tsx
<Command
    label="Command palette"
    loop
    shouldFilter={shouldFilter}
>
    <Command.Input
        placeholder={placeholder}
        onValueChange={onSearchValueChange}
        …
```

Then `command-menu.tsx` swaps its local dialog for `<CommandPalette …>`
and drops the copied `OVERLAY_CLASS`/`SURFACE_CLASS` strings. Not done
here: `packages/ui` is outside this worker's owned paths.

### Follow-up 2 — Tree-search repoint (parallel-work breakage, observed during validation)

During this work a parallel refactor moved
`domains/tree/components/use-tree-search.ts` to
`domains/tree/components/search/use-tree-search.ts`. `command-menu.tsx`
now imports the new path (done in this slice). Two follow-ups outside
this slice's owned paths:

In `apps/dashboard/src/domains/tree/components/search/use-tree-search.ts`
the store import still points at the pre-move location; anchor
`import { useTree } from '../store'`:

```ts
import { useTree } from '../../core/store'
```

In `apps/dashboard/test/components/command-palette.spec.tsx`, anchor
`vi.mock('@/domains/tree/components/use-tree-search', () => ({`:

```ts
vi.mock('@/domains/tree/components/search/use-tree-search', () => ({
```

Until both land, `test/components/command-palette.spec.tsx` fails at
import resolution (see the worker report for the captured error).

Related base-tip breakage (unrelated to D06): shell files imported
`@/lib/nav` / `@/lib/navigation-progress` while those modules live
under `src/lib/nav/` with no barrel at the imported paths. A parallel
codemod has since repointed dashboard imports to
`@/lib/nav/nav`, `@/lib/nav/navigation-progress` (including in
`command-menu.tsx`), so no barrel is needed from this slice.

### Follow-up 3 — `domains/services-index/model.ts` — legacy cleanup (optional)

`SavedView` (interface), `parseSavedViews`, `upsertView` and their
helpers (`isStatus`) are now unused (the services screen moved to
server views). Delete them with their spec cases when convenient.

## Validation status

- **Package subpath imports: GREEN.** `bun run
check:package-subpath-imports` passes (7,731 imports checked) after
  Worker B fixed `search.repository.ts`'s `GlobalDatabase` import to
  `@deployer/shared/core/modules/database/global/global-database.service`;
  Worker A confirmed the saved-views backend has zero wrong-prefix
  import hits.
- **Not yet applied:** migrations 0194–0196, the BFF module mount, and
  the contracts-barrel / schema-barrel / table-ownership wiring above.
  The search and saved-views endpoints answer only after the integrator
  applies the "Shared wiring" section.
- **Palette star toggle: omitted** (see "Palette behaviour" — the cmdk
  row has no secondary-action slot); the Board panel carries the
  favourite toggle instead.
- **DB-backed tests not run:** migration, search Drizzle and saved-view
  SQL tests require a database; Docker was unavailable in the worker
  environment, so none of them executed. The dashboard unit specs
  (search/saved-views models, palette mode model) pass headlessly.

## Degraded paths

- **Favourites keyed by id.** A favourite's identity for toggling is
  `(kind, resourceId)`; deletion keys on the favourite row's own `id`
  (`DELETE /favourite-resources/{id}`). `favouriteFor()` in
  `models.ts` is the lookup. Idempotent create on
  `(user, kind, resourceId)` server-side.
- **Stored path snapshots.** Recents/favourites carry `name`/`path`
  snapshots from selection time. A rename upstream refreshes a recent's
  snapshot on its next open; a favourite keeps a cosmetic stale label
  until re-pinned — the pin keys on the resource id, so identity
  survives renames. A moved page can strand a stored `path`; the fix
  on the backend is id-based route reconstruction at read time (the
  link would rather be regenerated from kind+resourceId than trusted
  as stored). The Board/palette navigate the stored path verbatim
  today.
- **Snapshot bounds.** `name` ≤200 and `path` ≤500 chars server-side;
  search names/paths outside those bounds would fail the record write
  (swallowed in the palette by design; the Board star surfaces the
  toast). Palette resource rows are unaffected.
- **List envelopes.** All three lists answer `{ items }`; hooks return
  that envelope and consumers unwrap `.items`. The palette's plain
  fetch unwraps defensively (array or envelope).
- **Recents window.** Reads default to limit 10 (max 50); the prune
  bound is server-side. The palette empty state therefore shows at
  most the newest 10 recents, favourites unbounded by the read.
- **Search score vs cmdk.** With `shouldFilter={false}` the server's
  ranking is authoritative in search mode; command filtering is
  token-substring (a deliberate simplification of cmdk's fuzzy score —
  documented in `command-menu-model.ts`).
