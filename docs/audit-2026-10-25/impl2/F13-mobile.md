# F13 — mobile: docker storage/containers tables + project members

## Changed

- `docker/containers/_components/containers-table.tsx`
    - 0-height risk gone: region is `max-h-[65dvh] min-h-40` (was `max-h-[65vh]`), so a
      375×340 viewport never clamps the body to nothing.
    - Scroll region is now `role="region" tabIndex={0} aria-label="Containers on this node
      (scrolls horizontally)"` and is the actual scrollport: `Table` gets
      `containerClassName="contents"` so the vendor `overflow-x-auto` div stops being a
      second, unfocusable scroller. `stickyHeader` kept (thead sticks to the new scrollport).
    - Below `md`: card list (name trigger, status, image/env/relative time, row actions menu).
      Table branch is `hidden md:block`, so no duplicate tab stops.
    - Filtered-empty state moved out of a `colSpan` row to a `role="status"` block shared by
      both branches (`COLUMN_COUNT` const deleted).
- `docker/storage/_components/networks-table.tsx`, `volumes-table.tsx`
    - Same treatment: labelled focusable scroll region, `65dvh` + `min-h-40`, `md:hidden`
      card list (name, badges, driver/subnet or size/usage, time, Inspect), table `md:block`.
    - Networks gains the local `LINK_BUTTON` already used by volumes (desktop Inspect too).
- `projects/_components/team/MembersTable.tsx`
    - Deleted the second `overflow-x-auto` wrapper (audit R2 list); region is now
      `role="region" tabIndex={0} aria-label="Project members (scrolls horizontally)"`.
    - Below `md`: card list (avatar, name/email, role Select, access badge, added time,
      remove button). Role control extracted to `RoleSelect` so row and card share it.

## Not done (out of scope)

- Overlays: no `vh` left in `docker/containers/**` or `docker/storage/**`; the docker
  dialogs (`docker/_components/*-detail-modal.tsx`, `container-file-dialogs.tsx`) are
  already `dvh` and belong to another area. Nothing to change here.
- Mobile rail close control (R4) lives in `vendor/packages/ui/.../sidebar.tsx` (generated,
  cannot edit) and `components/dashboard/DashboardSidebar.tsx` — not this task.

## Coordinator

- `docker/images/images-view.tsx:197` still carries the `calc(100vh-27rem)` wrapper (R1) —
  outside this task's paths.
- Vendor `table.tsx` still hard-codes `whitespace-nowrap` on `TableCell` and ships no
  `aria-label`/`role`/fade on its wrapper; every page-level region above works around it
  with `containerClassName="contents"`. If the shared primitive gets R2's
  region/fade/`data-nowrap`, drop the `contents` workaround here.
