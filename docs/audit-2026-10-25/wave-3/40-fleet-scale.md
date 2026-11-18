# 40 — Fleet at scale

Target: 50+ nodes, 100+ projects, 1 000+ deployments and containers. Today the console is
correct at ten rows and false at a thousand: every list fetches a 100-row window, filters it in
the browser, and renders it whole. The failure is not slowness — it is that row 101 does not
exist, and every number on screen is a property of the window rather than of the fleet.

The fix is one grammar, two list kinds, and a refusal to compute facts on the client.

## 1. Modern direction: inventory vs ledger

A list at scale is one of two things, and the console must say which:

- **Ledger** — append-only history (`/deployments`, `/operations/audit`, activity, decided
  approvals). Grows without bound. Server-paged, server-filtered, groupable, bulk across the
  filtered set, counts from `meta.total`.
- **Inventory** — current state (containers, images, nodes, projects, services). Bounded by the
  fleet, not by history. One authoritative snapshot plus live deltas, virtualized, searched over a
  client index, no page numbers, an honest total.

Both use one filter grammar, one URL state (`?q= &status= &env= &project= &node= &group= &sort=
&view= &sel=`), one row height, one empty-state pair. Density tightens at scale instead of
loosening: 32 px rows, 28 px group heads, 13 px tabular numerals, status as a 6 px dot plus a word,
hairline rules, no zebra, no row enter animation (a virtualized list must not animate).

### What breaks today (evidence)

| # | Break | Evidence |
|---|---|---|
| 1 | Every list is a 100-row window | `projects-view.tsx:94`, `services-view.tsx:64,73,75`, `deployments-view.tsx:99,174` — `limit: 100, offset: 0` |
| 2 | Contracts cannot go further | `deployment/list.ts:19-38`, `project/list.ts:16-20` — `maxLimit: 100`, offset only, and no `q` filter |
| 3 | Filtering/sorting is client-side over that window | `filterDeployments`/`sortDeployments`, `matchesProjectQuery`, service `filter(...)`; 1 000 deployments → 10 reachable pages, one loaded |
| 4 | Counts are window properties | services `activeCount`/`lastOk`/`lastFailed` (`services-view.tsx:143-150`), projects glance, deployments failure band |
| 5 | View state is not addressable | deployments filters/columns/starred in `usePersistedViewState` (`deployments-view.tsx:112-131`); node scope in React context (`node-context.tsx`) |
| 6 | Detail lookups are window joins | service names for runs come from a 100-row `useServiceList` (`deployments-view.tsx:181`) — an older run renders a blank service |
| 7 | No virtualization | `@tanstack/react-virtual` is installed (`apps/web/package.json:74`) with zero importers; containers render every SSE row |
| 8 | No supporting indexes | `packages/nest/schema/src/global/runtime/deployment.ts:53,146` — `deployments` and `deployment_logs` declare no `index()`; offset paging sorts a full scan |
| 9 | ⌘K searches the window | `command-palette.tsx:112-117` loads 100 projects + 100 services and fuzzy-matches them; project 101 is unreachable from the command bar |
| 10 | Bulk exists on one list only | containers only (`BULK_ACTIONS`, selection in `useState` at `containers-view.tsx:85`); approvals is `limit: 50` with no paging (`approvals/hooks.ts:30`) |
| 11 | Phone has no subset and no entry | no `pointer: coarse` layer, no `RequiresDesktop`; manifest is template text with `start_url: "/"` (`public/site.webmanifest`) |

## 2. Page organisation

No new top-level route. Scale is a mode of the existing pages, and one duplicate page dies.

| Current | Target | Action |
|---|---|---|
| `/deployments` | same | keep; becomes the ledger: `?q=&status=&env=&project=&service=&node=&group=&sort=&page=&view=&sel=` |
| `/services` | same | keep as the fleet service index; `?project=` scope, `?group=project`, server paged |
| `/projects/[projectId]/services` | `/services?project=[id]` | **delete route** — it and the project's Services tab are the same table with a scope; one paged owner instead of N windowed lists |
| `/projects` | same | keep; server facets: owner, collaborator, archived |
| `/nodes` | same | keep; `?group=zone\|status`, server facet counts; 50 rows is a virtualization problem, not a paging one |
| `/docker/containers` | same | keep; inventory mode — virtualized, live, `Showing all 1 284` from the snapshot total, no page numbers |
| `/docker/images` | same | keep; still on the vendor table (`images-view.tsx`) — moves to `DataTableShell` |
| `/operations` | same | keep; pending approvals paged; this is the phone home |
| `/deployments/[deploymentId]` | same | keep; the one phone-first detail (steps, last log lines, retry/rollback) |

A saved view is `?view=<slug>`, not a page: a named filter map pinned to the rail (3 max), resolved
locally now and by row later. No `/views` route — a page that only lists saved URLs cannot finish
its own job better than a picker in the filter bar.

## 3. Destructive actions

| Delete | Evidence | Why | Risk / prerequisite |
|---|---|---|---|
| Window fetch constants: `WINDOW`, `SERVICES_INPUT`, every `limit: 100, offset: 0` | breaks 1–2 | A constant that hides the ceiling is how the ceiling got believed | server filters must land first, per list |
| Client filter/sort/paging for **ledger** lists | break 3 | Row 101 is not a rendering bug; the pipeline is wrong | keep containers' client filter — its SSE snapshot is authoritative |
| `usePersistedViewState` filter/column half | break 5 | Filters in localStorage are unshareable and stale across teammates | favourites stay a preference; `?view=` replaces the rest |
| Window-derived counts (StatStrip values, glance chips, service activity trio) | break 4 | A wrong number is worse than none; "3 failed" over 100 of 1 000 misleads triage | replace with `meta.total` or a summary endpoint; until then delete the number, not the label |
| `?view=popular\|failed` hardcoded image enum | `docker/images/filter-config.ts:21-25` | Two invented views standing in for user views | saved views ship in the same change |
| `vendor/packages/ui/src/components/data-table/**` + `exceljs` | still reachable via images | 30 files, resizer/export/subrows, for one caller | images migrate to `DataTableShell` first |
| Local `useState` filters in nodes/projects/services | breaks 3, 5 | Reload and shared links lose the view | `useSafeQueryParamStatesFromZod` is already in use |
| Header `NodeScopePicker` | `node-scope-picker.tsx:72,87` | Scope is a context value, not a URL param | 27/31 own the `ScopeBar`; do not fork it here |

## 4. New features & actions

| # | Capability | Value | Surface | Data / API need | Effort | Depends on |
|---|---|---|---|---|---|---|
| 1 | Server-truth list pipeline (`useLedgerQuery`) | Filters, sort and page hit the API; `1–20 of 1 284` is real; 300 ms debounce + `placeholderData` keeps typing smooth | the five big lists | `deployment.list` gains `q` (service name via join), `status`/`environment` `in`, `name ilike` for projects/services — the filter config already supports operators; `meta.total` is already returned | M | indexes (#2) |
| 2 | Index migration for paging | Offset pages stay fast at 10 k rows without a cursor rewrite | DB only | `deployments(created_at desc)`, `(service_id, created_at desc)`, `(project_id, created_at desc)`, `(status, created_at desc)`; `deployment_logs(deployment_id, timestamp)` | S | — |
| 3 | Saved views | "Prod failures", "My project", "Draining nodes" as one-click, shareable links; pin 3 to the rail | every ledger/inventory list | none now — `?view=` map; later a `saved_views` row (user, scope, params JSON) | S→M | URL state |
| 4 | Group-by with server rollups | 1 000 runs become 40 service groups; the head carries count and worst status, so triage starts at the group | deployments, services, containers, nodes | `list.summary { groupBy, filters }` returning `{ key, label, count, worstStatus }`; client grouping of one page is a lie | M | #1 |
| 5 | Virtualized inventory | 1 000 containers scroll at 60 fps with sticky group heads and full keyboard traversal | containers, images, nodes, audit | none — `@tanstack/react-virtual` is already a dependency; needs a measured row height, not a CSS max-height | M | shell |
| 6 | Bulk across the filtered set | Retry 40 failed runs, stop 20 containers, without selecting page by page | deployments, containers, approvals | `?sel=` for explicit ids (≤50); `selectAll=matching` sends the filter, executes server-side or as a bounded fan-out with per-row results | M/L | action registry (23) |
| 7 | Fleet-wide ⌘K entity search | Find project 101, a run from last week, a container by image | palette | `search { q, kinds[], limit }` returning typed hits; replaces the two 100-row loads in the palette | M | #1 |
| 8 | Phone on-call subset | Four surfaces, one thumb: queue, run, node, container; read + retry/rollback/approve/stop | `/operations`, `/dashboard`, `/deployments/[id]`, `/nodes` | none new; manifest fixed (`start_url=/operations`, shortcuts), coarse-pointer layer, offline read of the last payload | M | 27, 10 |

## 5. Implementation plan

**P0 — truth on the server (2–3 days).** Add the index migration; add `q`/`in` operators to the
three list contracts; build `useLedgerQuery` on `useSafeQueryParamStatesFromZod`. Done when
/deployments at `?status=failed` returns runs older than the newest 100 and the header prints the
server total.

**P1 — the two worst lists (3–4 days).** Deployments and services move to it; delete their client
pipelines, `WINDOW`, `SERVICES_INPUT`, and the window-derived counts. Delete
`/projects/[projectId]/services`, repoint the project tab, redirect 308. Done when search for a
run from three weeks ago works and the project Services tab opens the same filtered index.

**P2 — shell capabilities (2–3 days).** Saved views, group-by (contract + summary endpoint),
column budget per breakpoint. Done when a group head's count equals the number of rows the same
filter returns, and a pasted `?view=` link reproduces it for a teammate.

**P3 — virtualization + bulk (3–4 days).** Containers/images/nodes/audit onto the virtualizer with
sticky groups; bulk selection with `?sel=`; images leave the vendor table; `exceljs` and
`data-table/` deleted. Done when 1 000 seeded rows scroll without dropped frames and retry of a
filtered selection reports per-row outcomes.

**P4 — palette, phone, cleanup (3–4 days).** `search` endpoint into ⌘K; the four on-call surfaces
with the coarse-pointer layer and a real manifest; delete `usePersistedViewState` filters and the
remaining local filter state. Done when a phone in airplane mode opens the queue from the home
screen and shows the last payload with its age.

## 6. Acceptance criteria

1. Every list page's header total, filter facets and page bounds come from the server; no displayed
   count is computed from the loaded rows (grep for `.length` in list headers finds none).
2. `/deployments?status=failed` finds a run created before the newest 100, and reloading the URL
   reproduces filters, sort, page, group and selection.
3. 1 000 seeded containers and 1 000 seeded deployments both scroll and filter with no visible jank,
   and the DOM row count stays bounded (virtualized) on the inventory lists.
4. Group-by shows a count per group equal to the count returned by the same filter without grouping.
5. Retrying a filtered selection acts on the whole matching set, reports per-row success/failure, and
   never reports success for a run the server rejected.
6. `/projects/[projectId]/services` returns a 308 to `/services?project=`, and no page calls a list
   contract with `limit > 100, offset: 0` as its only paging.
7. On a 375 px phone, the four on-call surfaces are reachable from the installed shortcut, and every
   other list is read-only with authoring routes refusing.

## Cross-slice notes

- 22 owns the shell contract; this slice adds `paging`, `grouping` and `selection` to it — do not
  build a second table to get them.
- 27 owns the mobile contract; this slice only names *which four* surfaces the on-call subset is.
- 23 owns bulk execution; this slice owns "matching the filter" as a selection source.
- 42 and 43 must not add a second deployments fetch or a second success-rate definition; the counts
  come from the same summary endpoint.
