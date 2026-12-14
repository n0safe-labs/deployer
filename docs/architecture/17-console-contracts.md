# 17 — Console contracts

> **Status:** the operating reference for every dashboard route; archived sections say so.
> **Answers:** which primitive owns a list's URL, a table's scroll and selection, a
> page's frame, a dialog's tier, a control's capability, a node's history, and the
> second surface beside a page.

The design decisions are in `docs/audit-2026-10-25/wave-3/REWORK.md` (language,
page map, one owner per fact) and the element contracts in
`docs/audit-2026-10-25/wave-4/AUDIT.md` §4. This file is the operating summary: the export to import,
the invariant it enforces, and the failure it prevents. When code and this page
disagree, the code wins and this page is the bug.

## 1. One URL contract (`lib/url-state/**`)

Paths here are under `apps/dashboard/src` unless they start with `apps/`, `packages/` or `docs/`.

The URL is the only store for list state. No `useState` filter, no
localStorage-backed active filter, no second reader for the same keys above the
hook (a tab is a navigation, not a filter, §1 below). Saved views are the one
exception: named presets, not active state.

| Export | File | Contract |
|---|---|---|
| `listQuerySchema` | `lib/url-state/search-params/list-query.ts` | `q` (only free text), `status`, `env`, `project`, `service`, `node`, `group`, `from`, `to`, `view`, `sort`, `page`, `sel`. Empty = unfiltered. `page` is 1-based. |
| `LIST_FILTER_KEYS` | same | The keys that narrow rows. `sort`, `view`, `page` and `sel` are deliberately absent. |
| `parseSort` / `formatSort` | same | `sort` is `<key>` or `<key>.desc`. One key, one direction. |
| `serializeListQuery` / `parseListQuery` | same | URL form: defaults are absent; `sel` is comma-joined. |
| `LIST_MODES` | gone | No `ledger`/`inventory` mode constants: the module says no consumer needs them, so `page` has no mode switch. |
| `useListQuery()` | `lib/url-state/use-search-param.ts` | The shared grammar hook. Returns `{ state, values, set, reset, clearFilters, activeFilters }`. The old `(schema, { mode })` signature and its `mode` return are gone. |
| `useUrlState(schema, { history, resetKeys })` | same | The generic hook the list screens actually use. Declare a `param.*` schema at module level; `history` defaults to `replace`, `scroll: false`. |
| `SavedView` / `parseSavedViews` / `upsertView` | `domains/services-index/model.ts` + `app/(app)/services/_components/saved-views.tsx` | `defineViews` / `resolveView` / `relativeInstant` are gone. A saved view is a named filter map in localStorage; browser-local, no pinned cap, no relative-time window. |
| panes | gone | `usePaneQuery` and `lib/query/panes.ts` do not exist; no `?pane=` / `?compare=` reader remains (§7). |

Rules the hook enforces:

- **Filters replace history; navigation pushes.** `page` and any `view` write
  push in `nextListQueryState`; clearing a view (`view: ''`) pushes too — the
  old "clearing is a filter write" distinction is not implemented.
- **A filter change on page > 1 returns to page 1 in the same write.** `sel` is
  the exception: selecting a row on page 3 must not throw the reader back.
- **A partial write only touches named keys.** `schema.partial()` still fills
  defaults, so the hook keeps only `Object.keys(patch)`; otherwise clearing one
  facet resets the others.
- **`clearFilters` keeps `sort` and `sel`.** Clearing a status filter must not
  reorder the table.
- **A list extends the grammar, never forks it**:
  `listQuerySchema.extend({ presence: …, plane: … })`.
- **A tab is a navigation, not a filter.** The old `nodes-view.tsx` tab schema
  is gone; section tabs are route links (`SectionTabs` over `@/routes`).
  Route-bound search is declared in the route's `route.info.ts` and read through
  `useSearchParamState` (`routes/hooks.ts`); never fold a tab into the list
  grammar.

`useSafeQueryParamStatesFromZod` is nuqs-backed. The app mounts one custom
adapter (`lib/url-state/NuqsProvider.tsx`) that does **not** read
`usePathname`, so no page pays a URL read on every route; that is what keeps the
prerendered shell intact (see §3).

The route's `route.info.ts` still declares the keys it accepts. A declared key
that no reader consumes is a defect: delete it or read it.

### 1.1 The loader and a filtered URL

There is no `page({ loader })` and no `_utils/ledger.ts` in this app. List routes
are client screens (`app/(app)/services/page.tsx`) that read `useUrlState` /
`useListQuery` and fetch the scoped URL through their domain hooks. One input
builder, one query key — never two derivations of the same read.

## 2. `DataTable` (`packages/ui/src/dashboard/data/data-table.tsx`)

One table implementation for every list. The table owns the chrome; the caller
owns values and URL state (it never reads the router). Sort and selection helpers
are pure in `packages/ui/src/dashboard/data/data-table-model/data-table-model.ts`.

| Capability | Contract |
|---|---|
| Columns | Stable `id`. Exactly one `primary` column (bold, sticky; the keyboard route). `hideBelow` hides a column below `sm`/`md`/`lg`; `width` fixes a CSS width. The old `priority` 1–7 / `maxColumns` contract is gone. |
| Sort | `sortable` on the column makes the header a button; `aria-sort` is derived by `ariaSort`. State is controlled as `sort`/`onSortChange` and the API sorts. There is no `sortKey`. |
| Caption / region | `caption` is required: it is the table `<caption>` and the name of the focusable scroll region. No `label`/`captionHidden` props. |
| Density | No density prop; rows are `h-11`. The old 40/32 px contract is gone. |
| Pager | `footer` slot; pass `Pagination`, whose `total` is the server count (fallback `count` for the current page). The table never slices `rows`. |
| Selection | `selection` renders a checkbox column and sets `aria-selected` on the `<tr>`; `isSelectable` disables a row the actor may not act on. `selected`/`onSelectedChange` are caller state. |
| Empty vs filtered | `empty` is the only empty slot; pass `EmptyState`. No `filtered.active`/`FilteredEmptyState`. |
| Error | `error` wins over every state; pass `ReadError`. `pending` keeps stale rows and dims to 0.6; `StaleMarker` names the last good read. Never "error only when empty". |
| Window | No virtualization and no `TABLE_WINDOW_ABOVE`: every row mounts. `maxHeight` (default `70dvh`) makes the region scroll. |
| Cursor | No `useListCursor` and no page keymap; the primary column's link is the keyboard route, `onRowClick` is pointer-only. |
| Mobile | `hideBelow` + `minWidth` + `maxHeight`; no `mobileFamily` `A`/`B`/`C`/`E`. |

`selection` is a controlled prop, not a hook:

- **No 50-id cap in the table.** A bulk act over more rows needs a predicate
  mutation, not a longer id list.
- **No automatic pruning.** The caller must drop ids the current read no longer
  contains, so a departed row cannot be acted on after reload.
- **No `selectAllMatching`.** `toggleAll` selects the current page's selectable
  ids; "select all N matching" is the caller's predicate, capped by it.

## 3. `PageFrame` and loading states

A page declares its job; the shell picks the measure.

| Width | Job |
|---|---|
| `default` | every list/detail page; the shell sets the measure |
| `narrow` (`max-w-3xl`) | forms and settings: a readable line length |

`PageFrame` owns vertical rhythm (`gap-6`) and the optional narrow width; the
app shell owns page width, centring and gutters. `PageHeader` renders the one
`h1` (title, description, breadcrumbs, meta, one action cluster). A view never
sets a root `max-w-*` or `space-y-*`.

`page({ fallback, loader })`, `PageBody`, `contentShape` and the fallback
skeleton contract are gone from this app: `src/routes` has no `page()` wrapper
and list routes carry no loader. A route declares its first-load state with
`loading.tsx`; `app/(app)/loading.tsx` paints `RouteLoading` (there is no root
`app/loading.tsx`).

A **PPR hole** is not configured here: `cacheComponents` is off. The rule still
holds for any boundary added later: nothing above `children` may read request
data — no session, no `usePathname`, no URL read in a client wrapper — or the
hole swallows the shell. See [16 — Web data](./16-web-data.md) §16.2.4.

Loading timing, one contract:

| State | Owner | Rule |
|---|---|---|
| First load | `DeferredLoading` | Paints after 180 ms (`DEFERRED_BUSY_MS`); shapes `table`/`cards`/`detail`/`form` (no `lines`). A faster read swaps in with no skeleton flash. |
| Refetch / filter / scope change | `PendingRegion` | Keeps the rows it replaces, sets `data-pending`, dims to 0.6. No skeleton, no scroll reset. |
| Failed page read | `ReadError` | Says what could not be read and retry refetches in place so filters survive. It is `role="status"`; the old `PageError` and page-level `role="alert"` contract are gone. |
| Empty | `EmptyState` | One sentence + optional hint + one action that can change the outcome. No `FilteredEmptyState` and no `zero`/`filtered`/`first-run`/`denied` variants. |

## 4. Dialog tiers (`packages/ui/src/dashboard/overlay/**`)

Modals are for decisions. Forms go in a `FormSheet`; an object gets a route.

`ConfirmDialog` (the old `DecisionDialog`; `ConfirmDestructive` is gone) takes
`consequence`, `confirmLabel`, `confirmPhrase?`, `pending` and `destructive`.
There is no `level` prop: the tier is the props.

| Tier | Requires | Use |
|---|---|---|
| no dialog | nothing | reversible act |
| `confirm` | `consequence` sentence naming the object | irreversible but recoverable act |
| `typed` | `confirmPhrase` matching the exact name (never a prefix) | data-destroying act |

Invariants, in every tier:

- Cancel is first in the DOM and takes initial focus.
- Esc and Cancel close; they never confirm. Clicking outside does not close an
  `alertdialog`, and there is no X.
- `pending` (prop or returned promise) disables Cancel and the confirm button
  while the request runs.
- A rejected `onConfirm` keeps the dialog open; the caller reports the failure.
- `submitDisabled` (on `FormSheet`) disables submit; the reason belongs in the
  copy. A click that cannot succeed never happens.
- The confirm label names the object ("Delete Editor"), never "OK".
- The consequence names the object; there is no separate `objectName` prop.

`FormSheet` (`packages/ui/src/dashboard/overlay/sheet.tsx`) is the form owner:
right sheet (full width on phone), `pending` blocks closing mid-request.
`useFormState` tracks `dirty`, but there is no `useDirtyGuard`: Cancel discards.
`Field` (`packages/ui/src/dashboard/input/field.tsx`) owns label/`htmlFor`, hint,
required-in-text, `aria-invalid` + `aria-describedby`, and inline error;
`FormActions` (`packages/ui/src/dashboard/input/form.tsx`) owns the save row —
the old `FormSaveBar` is gone.

## 5. Capability gates (`domains/access/**`)

A control asks for the capability it needs; it never reads a role name.

```ts
const canDeploy = useCan('service:deploy')
```

- The permission catalogue (`PERMISSIONS`, `SYSTEM_ROLES`, `can`) is
  `@deployer/auth/authz`: the same catalogue the API enforces. The web must not
  restate a permission.
- `useCan` (`domains/access/hooks/use-can.ts`) reads `useAccessCapabilities`
  (`domains/access/hooks.ts`), i.e. the access overview's `viewer.capabilities`.
  The BFF resolves them server-side; the old `resolveCapabilities`
  (`lib/access/capabilities.ts`) is gone. While the overview has not answered,
  `can` says true and the server, the authority, refuses. Never the role name
  alone — a name is not a grant, and that was `P1-21`.
- The old role hooks are deleted: `usePlatformRoleValue`, `useIsPlatformAdmin`,
  `useCanManageNetwork`, `usePlatformRole`. `useCan` is the only gate.
- `requireCapability` and `CapabilityDenied` are gone. A mutation that must fail
  loudly relies on the API refusal; a silent `return` in an event handler is the
  fake control the audit counts.
- This is **not** the boundary. Hiding a control is UX; the API refuses on its
  own (`accessRequired`). A hidden button is not a security control.

## 6. Node metric history

One writer, one read, no synthesis.

| Piece | Contract |
|---|---|
| Table | `cluster_node_metrics` (`packages/schema/src/global/fleet/cluster.ts`). Version-1 rows were mesh link metrics; every reader filters `metric_version = 2` (`CLUSTER_NODE_RESOURCE_METRIC_VERSION`). |
| Writer | `NodeInventoryService.sampleOnce` (`apps/api/shared/src/core/modules/swarm/services/node-inventory.service.ts`) — the only writer, on the inventory sweep every 30 s. `docker info` supplies the denominators, each running container's stats the numerator. No totals → no row (never an invented 0 %). |
| Retention | 24 h (`NODE_METRIC_RETENTION_MS`); the writer prunes its own node's older rows. |
| Read | `nodes.metricsHistory({ serverNodeId, windowMinutes })` — `windowMinutes` 5…1440, default 60; gated on `Node.can('read')`. `bucketNodeSamples` averages into ≤60 buckets, oldest first; a bucket with no sample is `null`, not zero. |
| UI | `Sparkline` in `app/(app)/fleet/nodes/[nodeId]/page.tsx`: CPU and memory area series from `metrics.points`. The old `NodeUsageHistory` gap-through-outage contract is not implemented — null points are filtered out before drawing. A silent node is "No sample", never 0 %. |

The fleet row's `metrics` is the newest sample (`reportedAt` included); the
history is the only source for a trend.

## 7. Focus mode and panes

Both old modules are gone: `components/dashboard/focus-mode.tsx` and
`components/dashboard/panes.tsx` do not exist, and no `FocusModeHide`, `⌘.`
toggle, `data-focus` or `usePaneQuery` remains.

**Focus mode** — archived contract, not current code: the rail and shell header
leave the layout; the page keeps one breadcrumb pill and one 44 px "Exit focus ·
Esc"; session-only; Esc restores the element that had focus; `data-focus="on|off"`
is the state contract. Do not cite it as implemented.

**Panes** — archived contract, not current code: `?pane=<kind>:<id>`
(`deployment` | `container` | `environment`) and `?compare=<id>` written through
nuqs so reload, Back and a pasted link keep the pair; `?env=` + `?vs=` for the
environment comparison, with no `/environments/compare` route. Nothing reads
those params today.

The surviving secondary-surface primitive is `SplitPane`
(`packages/ui/src/dashboard/layout/split-pane.tsx`): list + detail from `lg`,
the detail replaces the list below it, `detailOpen`/`onBack` are the caller's
(usually URL) state.

## 8. What a page must not do

The short denial list, from `REWORK.md` §5 and `AUDIT.md` §4 under
`docs/audit-2026-10-25/`:

- Two derivations of one fact on one screen.
- A count from a 100-row window presented as a fleet fact.
- A success toast without a mutation; an unverified URL labelled verified.
- A page-sized `Banner` explaining the page that failed to load.
- A modal containing a form that creates or edits an object.
- A KPI strip at the top of a list page.
- A second scope statement for the same scope.
- `role="status"` on chrome; more than one `alert` at a time.
- Loop animation on a status; fake progress.
- A control whose capability the console cannot resolve.
- A "Configured elsewhere" card or a panel with no producer.

## 9. Public status page

`/status/<slug>` is the one console route outside the authenticated `(app)` group, so it
renders without `AuthGate` or `AppShell`. It calls the BFF's `statusPage.get` with the
slug; the procedure is `accessPublic` and answers 404 for a disabled page or a slug that
does not match exactly one published root.

The payload is deliberately smaller than any internal screen: title, message,
`generatedAt`, overall verdict, service names with a state, open incidents with
title/severity/openedAt, and `notChecked`. It carries no service ids, resource keys,
hosts, environment variables or user data.

The settings are the root group's `statusPage.enabled` / `.slug` / `.title` / `.message`,
written through the tree's one save path (`setSetting` + `apply` → `groups.save`). The
Settings page `/settings/status-page` edits them and previews the same derivation from the
live tree and incident ledger; the public read uses the same verdict order
(major → degraded → not checked → no services → operational).

`group.tree` requires a user, so an anonymous read cannot fan it out. The BFF's
`StatusPageProjectPort` is the read-only projection over the same project rows (the root
settings and the stored services of the matched root's owner); it never exposes a group id,
a host or a variable, and it excludes reserved subtrees such as `_internal`.

## See also

- [16 — Web data](./16-web-data.md): loader, hydration, PPR holes.
- [Access requirements](./access-requirements.md): the catalogue and the API gate.
- `docs/audit-2026-10-25/wave-3/REWORK.md`,
  `docs/audit-2026-10-25/wave-4/AUDIT.md` §4: the decisions and element contracts.
- `apps/dashboard/DESIGN.md`: the review bar in one page.
