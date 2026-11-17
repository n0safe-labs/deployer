# 22 — List & table system redesign

## Verdict

Every list in the console is its own list implementation. 43 route files render `<Table>` directly
(`grep -rl "<TableHead" app/dashboard | wc -l` = 43); zero routes use the documented
`_data-table/columns.tsx` + `filter-config.ts` layout — those folders do not exist
(`apps/web/AGENTS.md:8-9`, `apps/web/ARCHITECTURE.md:98`). Three engines compete: the Docker hook
(`docker/_components/use-docker-data-table.ts:39`), a 1,900-line generic `DataTable` with two callers
(`vendor/packages/ui/src/components/data-table/data-table.tsx:196`), and 41 bespoke tables.

The cost is not visual:

- **The view is not the data.** 100 rows fetched globally, then filtered by `projectId` in the browser
  (P09; `projects/projects-view.tsx:96-101`). Row 101 does not exist; every count is a property of the
  window (F-07, 09-03).
- **The view is not addressable.** Deployments keeps status/env/columns in localStorage
  (`deployments/_models/deployment-view-state.ts:67` via `components/dashboard/persisted-state.ts:204`)
  while its service filter is `useState` (F-08); users/audit/projects/nodes filters are all local
  (`settings/users/users-view.tsx:57-59`, `settings/audit/audit-view.tsx:71-74`).
- **The table cannot be reached.** Anonymous, unfocusable scroll wrapper, every cell `nowrap`
  (`vendor/packages/ui/src/components/shadcn/table.tsx:16-24,96-101`). One table has `aria-sort`
  (`docker/containers/_components/containers-table.tsx:62`); seven set `sticky top-0` on the scroll
  container itself, so nothing sticks (R9, `deployments/_components/deployments-table.tsx:72-74`).

Job: answer "what is here, filtered how, over what window, and what can I do to this row" —
identically on fifteen screens, declared once.

## Target design

A page declares its query, columns and filters. Nothing else.

```
PageHeader  Deployments · mesh · [Freshness] [Refresh]
┌────────────────────────────────────────────────────────────────┐
│ [Search…] [Status ▾] [Environment ▾]     [Columns ▾]           │ ← sticky filter bar
│ Showing 20 of 413 · status=failed                       [Clear]│ ← WindowLine
│ ☐ │ Service ▲ │ Status │ Env  │ Started │ Dur. │ Actor │  ⋯    │ ← sticky thead, aria-sort
│ ☐ │ api       │ ● ok   │ prod │ 2m ago  │ 41s  │ seb   │  ⋯    │
│ 2 selected · [Retry] [Cancel] [Clear]                          │ ← selection bar
│ ‹ Prev    1–20 of 413    Next ›                        20 ▾     │
└────────────────────────────────────────────────────────────────┘
```

Phone: `<ul>` of cards — name, status, ≤3 facts, one `⋮`, same actions, same `rowHref`; selection
becomes a bottom bar. Both trees emitted, no hydration flip (27).

### The `DataTableShell` contract

`apps/web/src/components/data-table/DataTableShell.tsx` owns sort, filter serialization, selection
display, empty/loading/error, the scroll region, the mobile switch and row actions.

```ts
interface DataTableShellProps<T> {
  query: { rows: T[]; isFetching: boolean; error: Error | null; refetch(): void } // data, never a fetch fn
  paging: TablePaging
  columns: ColumnDef<T>[]          // _data-table/columns.tsx
  filters: FilterConfig            // _data-table/filter-config.ts
  sort: { key: string; dir: 'asc' | 'desc'; onChange(key: string): void }
  rowKey: (row: T) => string
  rowHref: (row: T) => string      // route-backed detail (27), never local useState
  family: 'A' | 'B' | 'C'          // A entity, B journal, C inspector
  selection?: TableSelection
  actions?: ActionDef[]            // slice 23 registry; no table-local menu
  empty: React.ReactNode           // EmptyState; shell swaps FilteredEmptyState when filters are on
}
```

`DataTable` today takes `fetchDataFn` and guesses whether it is a query hook
(`data-table.tsx:212, 927-955`) — one prop, two APIs. The shell takes data.

What it enforces so no page can regress:

- Scroll region `tabIndex={0} role="region" aria-label="<caption> (scrolls horizontally)"`, right-edge
  fade, `scrollbar-gutter: stable`; `TableCell` defaults to `whitespace-normal`, columns opt into
  `data-nowrap` (R2).
- Sticky header whenever a height is set; R1's `max-h-[calc(100vh-27rem)]`
  (`docker/images/images-view.tsx:269`) is deleted, not patched.
- `SortableHead`: lifted from `containers-table.tsx:37-99`, with `aria-sort` and a visible focus ring;
  the vendor `column-header.tsx:48-66` has neither and dies.
- States: `EmptyState` when nothing exists, `FilteredEmptyState` with `onClear` when filters hide
  everything (`components/dashboard/EmptyState.tsx:86`), `TableSkeleton` with the real column count
  (`components/dashboard/Skeletons.tsx:72`), error with retry. No bare centred `<td>` (F-17:
  `users-view.tsx:383-388`, `audit-view.tsx:320-328`).
- Density is not a table prop: `data-density` on `<html>` drives `--spacing-row`/`--spacing-head`
  (30 C7, replacing `table.tsx`'s `h-9`/`h-10`); `pointer: coarse` raises hit areas (27).

### Filtering: URL owns the view

`useTableFilters(config)` in `components/data-table/use-table-filters.ts`, on
`useSafeQueryParamStatesFromZod` (already used at `projects/[projectId]/_hooks/use-project-filters.ts:49`).

- Filters, sort, page, columns and selection live in the query string:
  `?status=failed&env=prod&sort=started:desc&cols=service,status,started&page=2&sel=…`.
- One exception, stated: starred rows are a preference — ids stay in localStorage, only `?fav=1` is
  in the URL. `usePersistedViewState` loses `filters` and `columns` (`persisted-state.ts:121-128`).
- A filter declares its API field beside its control:

```ts
// _data-table/filter-config.ts
export const deploymentFilters = defineFilters({
  status:      { kind: 'multi',  label: 'Status',      options: DEPLOYMENT_STATUSES, api: 'status' },
  environment: { kind: 'select', label: 'Environment', options: ENVIRONMENTS,        api: 'environment' },
  service:     { kind: 'select', label: 'Service',     options: 'useServiceList',    api: 'serviceId' },
})
```

One object feeds URL, list query and export payload. A filter without an `api` mapping exists only
in `window` mode and is labelled "in the loaded window" — the structural fix for F-01/09-02 (audit
export dropped `targetId`): a filter can no longer reach one consumer and not the others.

### Paging: three modes, one honest label

| mode | shape | lists | obligation |
|---|---|---|---|
| `offset` | `{ page, pageSize, total }` | users, projects, roles | "1–20 of 413"; Next disabled at the end |
| `cursor` | `{ beforeId, hasMore }` | audit, deployments, approvals | "Load 50 older" appends, no page numbers |
| `window` | `{ loaded, cap, more }` | Docker lists, nodes | "Showing 100 of 340 — narrow the filters"; client search **disabled** at cap |

`window` is a migration state, not a target; it may not claim completeness (09-03, P09).

### Mobile: families, not heuristics

Family is declared where the table is written (27). A entity and B journal render cards below `md`;
C inspector keeps a scroll region inside its sheet (container modal, scan findings, image layers)
because a card per CVE is worse. Column-count heuristics are banned.

| current table | family | card emphasis |
|---|---|---|
| deployments ×3, audit, docker activity, approvals | B | service/action, status, env, started, actor |
| containers, images, volumes, networks, domains ×2, nodes, users, projects, services, roles, allocations | A | name, status, env/role, relative time |
| scan findings, container tabs, image layers | C | no cards |

Analytics (E) is 43's aggregated list below `md`.

## Page inventory

| current | target | action |
|---|---|---|
| `deployments-table.tsx`, `project-deployments-table.tsx`, `services/[serviceId]/deployments/deployments-view.tsx:378` | one `DeploymentRunsTable` + one `_data-table/columns.tsx` | merge 3 components, keep 3 routes |
| `network/domains/_components/domains-table.tsx`, `projects/[projectId]/domains/domains-view.tsx:209` | one `DomainsTable` with `scope` | merge |
| `nodes/[nodeId]/_components/node-fleet-tab.tsx` (12 cols), `nodes/capacity/_components/allocations-section.tsx` (7) | one `AllocationsTable` with `scope` | merge |
| `docker-scan-findings-data-table.tsx` | shell + `_data-table`; users/audit bare-`<td>` empties deleted | merge / delete markup |

No route is moved or deleted by this slice; 25 and 31 own paths.

## Component inventory

- **Reuse:** `Table*`, `Checkbox`, `DropdownMenu`, `EmptyState`/`FilteredEmptyState`, `TableSkeleton`, `useSafeQueryParamStatesFromZod`, `formatDateTime`/`RelativeTime`, and the pure `sortAndPage` (`use-docker-data-table.ts:39-61`).
- **Extract:** `DataTableShell`, `FilterBar`, `WindowLine`, `RowCard`, `SortableHead`, `SelectionBar`, `use-table-filters`, `defineFilters`, `TablePaging`/`TableSelection`.
- **Convention finally used:** `_data-table/columns.tsx` + `filter-config.ts` per route, as `AGENTS.md:8-9` already says.

## Destructive actions

- Delete `vendor/packages/ui/src/components/data-table/` (30 files: resizer, excel export, subrows, toolbar, view-options, column-header) once the two Docker callers render through the shell. Its shared key `data-table-column-order` (`data-table.tsx:1138`) already collides across tables.
- Delete `exceljs` (`vendor/packages/ui/package.json:129`, `apps/web/package.json:90`): client xlsx export exists for one table and no contract stands behind it.
- Delete the `use-docker-data-table.ts` hook (keep `sortAndPage`), `deployment-view-state.ts` filters/columns, `usePersistedViewState(...).filters`/`.columns`, the seven fake `sticky top-0`, and the four second `overflow-x-auto` wrappers (`MembersTable.tsx:85`, `domains-table.tsx:65`, `projects-view.tsx:373`, `project-deployments-table.tsx:64`).
- Delete the project sort `<Select>` (`projects-view.tsx:327-352`) — sorting belongs on the column head (F-16). Risk: images groups tags as subrows (`images-view.tsx:273,310`); prerequisite is flattening to one row per repository with a tag-count popover, else the shell needs `expandable` and this waits.

## New features & actions

| # | capability | value | surface | data/API | effort | depends on |
|---|---|---|---|---|---|---|
| 1 | Column chooser | 12-column tables become scannable; choice travels in the link | every shell | `?cols=` | S | shell |
| 2 | Copy view link + 3 pinned views | incident links open the exact filter set; presets are stored param maps | every shell | none | S | URL filters |
| 3 | Bulk actions with URL selection | retry six failed runs, stop twenty containers | deployments, containers, users, secrets | existing mutations; `?sel=` capped at 50 | M | 23 |
| 4 | Load older / infinite | row 101 reachable without an API redesign | deployments, audit, approvals | `useInfiniteQuery`; audit cursor exists | M | paging |
| 5 | Keyboard row navigation | ↑/↓ move, Enter opens, `x` selects, `/` focuses filter | every shell | none (`data-table/utils/keyboard-navigation`) | S | shell |
| 6 | Route-backed row open | a row and its link open the same sheet; the link is shareable | every shell | `rowHref` + existing params | S | 27 |
| 7 | Server CSV export | only where a contract exists, sharing the list's filters | audit | `audit/export` accepts every filter (`identity/modules/audit/index.ts:58-67`) | S | F-01 |

## Implementation plan

**P0 — primitive repair (1–2 days).** `shadcn/table.tsx`: labelled focusable scroll region, `whitespace-normal` default with `data-nowrap`, sticky when a height is set. *Done when:* keyboard reaches the last column; no page-level horizontal scroll at 375px.

**P1 — shell + URL filters; the three worst (3–5 days).** Build `components/data-table/*`; add `_data-table/` to users, audit, deployments. Fix F-07 (filters to the API), F-01 (one filter object for list + export), 09-03/09-04 (cursor + poll while in progress), 09-13 (300 ms debounce, `placeholderData`), 09-15 (sticky). Delete the bare-`<td>` empties.

**P2 — the rest (5–7 days).** projects, services ×2, nodes, domains ×2, team, secrets ×3, roles, allocations, maintenance, approvals. Each: delete local filter state, add `columns.tsx` + `filter-config.ts`, replace `<Table>`, delete the second scroller. Stop fetching globally where the API already filters: `service.list` accepts `projectId` (`project/modules/service/list.ts:24-28`), `deployment.list` accepts `status`/`environment`/`projectId`/`serviceId` (`runtime/modules/deployment/list.ts:28-53`) — the bug is the call site, not the contract.

**P3 — Docker family + engine deletion (3–4 days).** Containers, images (flatten tags), networks, volumes, scan findings, activity; then delete `data-table/`, `exceljs`, `column-header.tsx`, the hook. **P4 — capabilities (1–2 weeks, parallel):** order 2 → 5 → 6 → 4 → 3 → 1 → 7 (value ÷ effort).

### API changes, named

| contract | change | until it lands |
|---|---|---|
| users list (owner: 45) | must accept search + role + status and return a total; `domains/admin/hooks.ts:44-77` and `domains/admin/schemas.ts:14-21` drop every filter, `identity/modules/user/list.ts:23-38` has no role/status filter | filters absent, with "ships with server search" — never client-only |
| `deployment.list` `serviceId` | widen `operators` to `['eq','in']` (S) | single-service select |
| `approval.list` (`identity/modules/approval/index.ts:73-84`) | add `beforeId` + `hasMore` as audit has; `status` exists for the Decided tab | list caps at 50 and says so |
| Docker lists, `audit.list`/`export` | none — node agent returns a bounded snapshot; F-01 is fixed by the shared query object | `window` label; export disabled while a filter is active |

## Acceptance criteria

1. List pages render `<Table>` through one component; every `_data-table/` page has `columns.tsx` + `filter-config.ts` and no local filter `useState`.
2. Reloading any list URL reproduces filters, sort, page, columns and selection; back/forward works.
3. Searching users finds an account beyond page 1; filtering deployments by `failed` returns runs older than the last 100, or states that the window is exhausted.
4. At 375px family A/B tables render cards with status visible and no page-level horizontal scroll; family C keeps a focusable, labelled scroll region.
5. Each migrated list proves four states in one test: skeleton with the real column count, `EmptyState` with a create action, `FilteredEmptyState` with clear, error with retry.
6. `data-table/` is gone, `exceljs` is in no `package.json`, and no page sets `sticky top-0` on a table header.

## Open questions

1. Is the 100-row window a temporary API limit or the contract (SUMMARY Q6)? If permanent, `window` is the honest target and every list needs the "narrow the filters" affordance.
2. Phone floor: 375px cards or a 768px minimum (27 asks the same)? Cards are worth building only if the phone is a supported read client.
3. Are pinned views per user or per organization, and should selection be shareable at all? Per-user + copy-link is cheap; `?sel=` may name objects the recipient cannot act on.
4. Do image tags stay rows (shell needs expansion) or become a property (engine dies)?
5. Does the shell own row actions, or does 23's registry render its own trailing menu?
