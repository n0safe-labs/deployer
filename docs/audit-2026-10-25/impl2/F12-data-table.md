# F12 — DataTableShell + users/audit migration

## Created

- `apps/web/src/components/data-table/DataTableShell.tsx` — `DataTableShell<T>` +
  `DataTableColumn<T>`. No new dependency; renders the existing `Table*` primitives.

## Behaviour (what the shell enforces)

- Scroll region is `role="region" tabIndex={0} aria-label="<label> (scrolls horizontally)"`
  with a focus ring; `<caption class="sr-only">` gives the table the same name.
- `stickyHeader` caps the region at `70vh` and pins `thead th` (vendor `stickyHeader` prop,
  which the shell keeps from nesting a second scroller via `containerClassName="overflow-visible"`).
- Cells default to `whitespace-normal` (vendor default is `nowrap`); a column opts into
  `nowrap`. `align: 'end'` right-aligns header + cell (`data-numeric`).
- Four states: error + retry (only when there are no rows, so a failed refetch keeps the
  stale list), `TableSkeleton` with the real column count, caller `empty` (an `EmptyState`),
  and `FilteredEmptyState` when `filtered.active` — no bare centred `<td>` left.
- Slots: `rowActions` (trailing cell + header), `subRow` (full-width expanded row), `label`,
  `className`. No prop reads the router, so URL wiring stays with the caller.

## Migrated (owned paths only)

- `settings/users/users-view.tsx` — columns `name/email/role/status`, five row actions kept
  verbatim; the page-level skeleton and `PageErrorState` early returns are gone (the shell
  owns both). Search + role/status page-local filters and Prev/Next paging unchanged.
- `operations/audit/audit-view.tsx` — columns `when/what happened/actor/target/source`;
  Detail toggle + History in `rowActions`, redacted detail in `subRow`. Filters, limit
  select, Load older, export and error/retry wiring unchanged.

## Deliberately not done (later slices)

- No sort heads, `useTableFilters`/`defineFilters`, URL serialization, selection bar,
  column chooser or mobile cards — F12 asks for the shell and two migrations only;
  those need the URL-filter slice and route-backed rows (27/23).
- Columns stay inline in both views instead of `_data-table/columns.tsx`: the user row
  type is only reachable through the query hook (no exported domain type), so extracting
  would mean hand-writing a structural type that can drift from the contract. Add the
  `_data-table/` split in the URL-filter slice, where the row type gets a home.
- Nothing in `vendor/**` was edited (generated): `table.tsx` keeps its `nowrap` default and
  anonymous scroll container, so the shell overrides both locally.

## Coordinator

- Rule 5: no build/lint/type-check/test run. Please run
  `bun x turbo run lint type-check test --filter=@deployer/web`.
- `users-view.tsx` in this worktree also carries another slice's `ConfirmDestructive` swap;
  my diff there is limited to the imports, the removed page-level loading/error blocks and
  the table body → `DataTableShell`.
- Sticky `th` background comes from the vendor component (`bg-card`) while the users card is
  `bg-card/40`; if that reads too opaque, tune the class in the shell, not `table.tsx`.
