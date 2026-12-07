# 17 — Console contracts

> **Status:** implemented in `ui-wave-2`; the reference for every route built after it.
> **Answers:** which primitive owns a list's URL, a table's scroll and selection, a
> page's frame, a dialog's tier, a control's capability, a node's history, and the
> second surface beside a page.

The design decisions are in `docs/audit-2026-10-25/wave-3/REWORK.md` (language,
page map, one owner per fact) and the element contracts in
`wave-4/AUDIT.md` §4. This file is the operating summary: the export to import,
the invariant it enforces, and the failure it prevents. When code and this page
disagree, the code wins and this page is the bug.

## 1. One URL contract (`lib/query/**`)

The URL is the only store for list state. No `useState` filter, no localStorage
filters, no second reader for the same keys above the hook (a tab is a separate
push-only schema, §1 below).

| Export | File | Contract |
|---|---|---|
| `listQuerySchema` | `lib/query/grammar.ts` | `q` (only free text), `status`, `env`, `project`, `service`, `node`, `group`, `from`, `to`, `view`, `sort`, `page`, `sel`. Empty = unfiltered. `page` is 1-based. |
| `LIST_FILTER_KEYS` | same | The keys that narrow rows. `sort` and `sel` are deliberately absent. |
| `parseSort` / `formatSort` | same | `sort` is `<key>` or `<key>.desc`. One key, one direction. |
| `serializeListQuery` / `parseListQuery` | same | URL form: defaults are absent; `sel` is comma-joined. |
| `LIST_MODES` | same | `ledger` → `page` is sent to the API and `total` is `meta.total`; `inventory` → the snapshot is authoritative and `page` is meaningless. |
| `useListQuery(schema, { mode })` | `lib/query/use-list-query.ts` | The one owner. Returns `{ params, set, reset, clearFilters, activeFilters, mode }`. |
| `defineViews` / `resolveView` / `relativeInstant` | `lib/query/view-registry.ts` | A saved view is a named param map, not a page. At most 5 pinned. `-7d` means the window, not the instant it was authored. |
| `usePaneQuery` | `lib/query/panes.ts` | `?pane=<kind>:<id>` and `?compare=<id>`; not re-exported from `lib/query/index.ts`, import the module. |

Rules the hook enforces:

- **Filters replace history; navigation pushes it.** `page` and a *selected*
  `view` push. Clearing a view (`view: ''`) is a filter write, not a navigation.
- **A filter change on page > 1 returns to page 1 in the same write.** `sel` is
  the exception: selecting a row on page 3 must not throw the reader back.
- **A partial write only touches named keys.** `schema.partial()` still fills
  defaults, so the hook keeps only `Object.keys(patch)`; otherwise clearing one
  facet resets the others.
- **`clearFilters` keeps `sort` and `sel`.** Clearing a status filter must not
  reorder the table.
- **A list extends the grammar, never forks it**:
  `listQuerySchema.extend({ presence: …, plane: … })`.
- **A tab is a separate, push-only schema**, written by its own
  `useSafeQueryParamStatesFromZod` call (`nodes-view.tsx`). A tab is a
  navigation; mixing it into the list schema makes every tab click a filter
  write.

`useSafeQueryParamStatesFromZod` is nuqs-backed. The app mounts one custom
adapter (`utils/providers/NuqsProvider.tsx`) that does **not** read
`usePathname`, so no page pays a URL read on every route; that is what keeps the
prerendered shell intact (see §3).

The route's `route.info.ts` still declares the keys it accepts. A declared key
that no reader consumes is a defect: delete it or read it.

### 1.1 The loader and a filtered URL

`page({ loader })` cannot know the operator's filters, so a list prefetches the
**default** input and lets the client fetch the scoped URL with the same builder
the view uses (`_utils/ledger.ts`). One input builder, one query key — never two
derivations of the same read.

## 2. `DataTableShell` (`components/data-table/**`)

One table implementation for every list. The shell owns the chrome; the caller
owns values and URL state (it never reads the router).

| Capability | Contract |
|---|---|
| Columns | Stable `id`, `priority` 1–7. Priority 6–7 appear only from `lg`; `maxColumns` clamps to 7 and drops the lowest priority. |
| Sort | `sortKey` on the column makes the header a button; `aria-sort` is derived. State lives in the URL and comes back as `sort`/`onSortChange`. |
| Caption / region | `label` names the focusable scroll region and is the caption (or `caption`/`captionHidden`). |
| Density | `default` 40 px, `compact` 32 px. |
| Pager | `pager.total` is `meta.total`, never `rows.length`. The shell never slices `rows`. |
| Selection | `selection` renders a checkbox column and marks the row `data-state="selected"`; the checkbox carries the state (`aria-selected` is deliberately not used on a `row` inside a plain `table`). `isSelectable` disables a row the actor may not act on. |
| Empty vs filtered | `empty` is "nothing exists"; `filtered.active` swaps it for `FilteredEmptyState` with the clear action. |
| Error | A failed refetch keeps stale rows and shows `StaleMarker`; an empty failed read shows `PageError`. Never "error only when empty". |
| Window | Above `TABLE_WINDOW_ABOVE` (120) rows only the scrollport's rows mount, with spacer rows keeping the scrollbar. On by default; `virtualize={false}` for print or a test harness. |
| Cursor | The region is one tab stop; `j`/`k`, `↵`, `x`, `a`, `/` come from `useListCursor` and register in the page keymap, so `?` lists them without a second table. |
| Mobile | `mobileFamily` `A`/`B`/`C`/`E` is declared at the call site, never inferred from column count. |

`useTableSelection` (`?sel=` is the store):

- **Cap 50 ids.** A bulk act over more rows needs a predicate mutation, not a
  longer id list.
- **Pruned against the read.** An id the current read no longer contains leaves
  the URL, so a departed row cannot be acted on after reload.
- `selectAllMatching` is the "select all N matching" affordance: caller's
  matching ids ∩ actor-actionable, capped.

## 3. `PageFrame`, `fallback`, PPR holes

A page declares its job; the job picks the measure.

| Template | Width | Job |
|---|---|---|
| `overview` | 1200 (`standard`) | is it okay / what needs me |
| `list` | 1536 (`wide`) | find, filter, compare, act on many |
| `detail` | 1200 (`standard`) | understand and operate one entity |
| `form` | 880 (`form`) | change one record safely |

`PageFrame` renders the real `PageHeader` (one `h1`, eyebrow + ≤2 chips + one
action cluster) and `PageBody` (the only owner of measure and vertical rhythm).
A view never sets a root `max-w-*` or `space-y-*`.

The same `PageFrame` paints the **fallback** and the view, from the same props:

```tsx
page({ fallback: <DeploymentsSkeleton />, loader })
```

- `page()` wraps the page in the Suspense boundary that `cacheComponents`
  requires around `connection()`/`cookies()`: the boundary is load-bearing, the
  spinner is not (`app/loading.tsx` returns `null`).
- With no `children`, `PageFrame` reserves the body at `contentShape`'s height
  (`table`/`cards`/`detail`/`form`/`lines`) so the first block's top edge is the
  same before and after data lands. Pass the page's real `rows` when the
  fallback knows them.
- It is **not** a live region. `role="status"` on the frame was the double
  announcement the audit counted; the app has one `PageAnnouncer`.
- A fallback that draws header **bones** under a real header shows two headers.
  A fallback with no block leaves the page empty until data lands.
- `fallback` is still optional in `PageOptions`; a route that omits it gets an
  empty hole (the audit's S-02). Every new route passes a `PageFrame`-shaped
  skeleton.

A **PPR hole** is exactly this boundary: the static shell paints, the dynamic
read streams into it. Nothing above `children` may read request data — no
session, no `usePathname`, no URL read in a client wrapper — or the hole swallows
the shell. See [16 — Web data](./16-web-data.md) §16.2.4.

Loading timing, one contract:

| State | Owner | Rule |
|---|---|---|
| First load | `DeferredLoading` | Paints after 180 ms (`DEFERRED_BUSY_MS`); a faster read swaps in with no skeleton flash. |
| Refetch / filter / scope change | `PendingRegion` | Keeps the rows it replaces, sets `data-pending`, dims to 0.6. No skeleton, no scroll reset. |
| Failed page read | `PageError` | The frame and header survive; one `role="alert"` at register `page`; retry refetches in place so filters survive. A region inside a working page uses `blocked` and does not own the alert. |
| Empty | `EmptyState` / `FilteredEmptyState` | One sentence + one scope clause + one action that can change the outcome, or none plus a docs link. Variants: `zero`, `filtered`, `first-run`, `denied`. |

## 4. Dialog tiers (`components/forms/**`)

Modals are for decisions. Forms go in a `FormSheet`; an object gets a route.

`DecisionDialog` takes `level: 'none' | 'consequence' | 'typed'`:

| Level | Requires | Use |
|---|---|---|
| `none` | nothing | reversible act |
| `consequence` | `consequence` sentence naming the object | irreversible but recoverable act |
| `typed` | `typedValue` matching the exact name (never a prefix) | data-destroying act |

Invariants, in every tier:

- Cancel is first in the DOM and takes initial focus.
- Esc, overlay and X cancel; they never confirm.
- `pending` (prop or returned promise) blocks **every** close path.
- A rejected `onConfirm` keeps the dialog open with the failure as `role="alert"`.
- `blockedReason` disables confirm and is the reason: a click that cannot succeed
  never happens.
- The confirm label names the object ("Delete Editor"), never "OK".
- `objectName` appears in the consequence sentence.

`ConfirmDestructive` is the same component under its older name; the tiers live
in `DecisionDialog`. `FormSheet` is the form owner: desktop right sheet, phone
bottom sheet, `useDirtyGuard` (Esc/overlay/X while dirty call `onDiscard`), and
`pending` blocks the close paths. `FormField` owns label/`htmlFor`, hint,
required-in-text, `aria-invalid` + `aria-describedby`, and inline error;
`FormSaveBar` owns the one save contract per section.

## 5. Capability gates (`lib/access/**`)

A control asks for the capability it needs; it never reads a role name.

```ts
const canDeploy = useCan('service:deploy')
requireCapability(granted, 'service:deploy') // event handler / mutation guard
```

- The permission catalogue (`PERMISSIONS`, `SYSTEM_ROLES`, `can`) is
  `@deployer/auth/authz`: the same catalogue the API enforces. The web must not
  restate a permission.
- `resolveCapabilities` (`lib/access/capabilities.ts`) resolves in order: the
  session's own grants if the server sent them; else the `GET /roles` row the
  session role names (so a custom role resolves, no new endpoint); else the
  built-in declaration for the first paint. Never the role name alone — a name
  is not a grant, and that was `P1-21`.
- `usePlatformRoleValue` returns the role **name** for a label only.
  `useIsPlatformAdmin` is a deprecated alias for `useCan('settings:manage')`;
  `useCanManageNetwork` and `usePlatformRole` are deleted.
- `requireCapability` throws `CapabilityDenied` where a boolean cannot branch —
  a silent `return` in an event handler is the fake control the audit counts.
- This is **not** the boundary. Hiding a control is UX; the API refuses on its
  own (`accessRequired`, `requirePlatformRole`). A hidden button is not a
  security control.

## 6. Node metric history

One writer, one read, no synthesis.

| Piece | Contract |
|---|---|
| Table | `cluster_node_metrics` (`packages/nest/schema/src/global/fleet/cluster.ts`). Version-1 rows were mesh link metrics; every reader filters `metric_version = 2` (`CLUSTER_NODE_RESOURCE_METRIC_VERSION`). |
| Writer | `NodeInventoryService.sampleOnce` — the only writer, on the inventory sweep every 30 s. `docker info` supplies the denominators, each running container's stats the numerator. No totals → no row (never an invented 0 %). |
| Retention | 24 h (`NODE_METRIC_RETENTION_MS`); the writer prunes its own node's older rows. |
| Read | `nodes.metricsHistory({ serverNodeId, windowMinutes })` — `windowMinutes` 5…1440, default 60; gated on `Node.can('read')`. `bucketNodeSamples` averages into ≤60 buckets, oldest first; a bucket with no sample is `null`, not zero. |
| UI | `NodeUsageHistory`: CPU solid, memory dashed, a `null` bucket breaks the line (no straight segment through an outage), an em dash in the data table, the latest sample named with its timestamp. A silent node is "no sample", never 0 %. |

The fleet row's `metrics` is the newest sample (`reportedAt` included); the
history is the only source for a trend.

## 7. Focus mode and panes

**Focus mode** (`components/dashboard/focus-mode.tsx`) — `⌘.` toggles it.

- The rail and the shell header leave the layout via `FocusModeHide`; the page
  keeps one breadcrumb pill and one 44 px "Exit focus · Esc".
- Session-only: nothing is written to the URL or storage.
- Esc restores the element that had focus, falling back to `main h1` when it
  left the DOM.
- `data-focus="on|off"` is the state contract, so no stylesheet parses the
  rail's DOM.

**Panes** (`components/dashboard/panes.tsx` + `lib/query/panes.ts`) — one
secondary object, named in the URL.

- `?pane=<kind>:<id>` (`deployment` | `container` | `environment`) and
  `?compare=<id>`. Both are written through nuqs, so reload, Back and a pasted
  link keep the pair. Today: `?pane=` on the run and engine-log views,
  `?compare=` for the second run on `/deployments/[deploymentId]`.
- `PaneGrid` is side by side at ≥1280 px and stacked below; the secondary always
  carries a named frame and one close control.
- Closing a pane is a navigation (clearing the param), not local state.
- The **environment** comparison has its own route grammar, `?env=` + `?vs=`
  (two ids, no secondary pane). There is no `/environments/compare` route.

## 8. What a page must not do

The short denial list, from `REWORK.md` §5 and `AUDIT.md` §4:

- Two derivations of one fact on one screen.
- A count from a 100-row window presented as a fleet fact.
- A success toast without a mutation; an unverified URL labelled verified.
- A page-sized `Alert` explaining the page that failed to load.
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
- `wave-3/REWORK.md`, `wave-4/AUDIT.md` §4: the decisions and element contracts.
- `apps/dashboard/DESIGN.md`: the review bar in one page.
