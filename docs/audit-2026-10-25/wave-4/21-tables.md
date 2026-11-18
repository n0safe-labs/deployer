# 21 — Every table

Settled upstream: `wave-3/REWORK.md` §1.2 (`DataTableShell` absorbs 41 raw `Table`
importers, `vendor/.../data-table/**`, `exceljs`), §1.3 (`list` template = one table, no
wrapping card, sticky head), `wave-3/06-data-display.md` (7-column cap, row anatomy,
mobile families A/B/C, four states). Not reopened. What follows counts what is on disk.

## 1. Scope & method

Enumerated: every JSX `<Table>` in `apps/web/src`, every `ul`/`li`/`divide-y` list that
stands in for a table, and every table-shaped surface inside a dialog.

- `grep -rl 'components/shadcn/table'` → **41 files** (wave 3's number is right; the
  composition changed — `components/data-table/DataTableShell.tsx` is one of the 41).
- **44 `<TableHeader>` blocks**; the shell owns 1 block called at 2 sites
  (`users-view.tsx:553`, `audit-view.tsx:374`) → **45 render sites**, **43 distinct tables**.
- Implementation split: **39 shadcn-direct**, **2 `DataTableShell`** (users, audit),
  **2 vendor TanStack `DataTable`** (`docker/images/images-view.tsx:238`,
  `docker/_components/docker-scan-findings-data-table.tsx`), **3 `useDockerDataTable`**
  (`containers-view.tsx:120`, `networks-view.tsx:87`, `volumes-view.tsx:92`).
- Non-table lists: **26 `divide-y` surfaces** — **8 real lists** (ops inbox, attention
  queue, changed feed, join tokens, pending invitations, service health, reports,
  exposure) and **12 detail-tab scroll lists** (`container-detail-modal/tabs/*` ×6,
  `image-detail-modal/*` ×2, four modal panes).
- Column distribution over the 44 blocks: 2→4, 3→4, 4→7, 5→20, 6→4, 7→3, **8→1**,
  **9→1**.

## 2. Current state, element by element

Legend: `—` absent, `✓` present, `f` fake (declared, cannot stick).

| Surface | file:line | cols | Sort | Sticky | Sel | Row target | Mobile | Empty | Load | Pager | Impl |
|---|---|---|---|---|---|---|---|---|---|---|---|
| Nodes fleet | `nodes-table.tsx:109` | 8 | — | — | — | name link **+** Open link | — | ✓ | — | — | shadcn |
| Deployments | `deployments-table.tsx:93` | 9 (2 hidden) | — | **f** | — | service link only | — | — | — | — | shadcn |
| Containers | `containers-table.tsx:189` | 9 | **✓** | ✓ | ✓ bulk | modal button | ✓ A | ✓ | ✓ | ✓ | shadcn+hook |
| Networks | `networks-table.tsx` | 6 | — | f | — | modal button | ✓ A | ✓ | ✓ | ✓ | shadcn+hook |
| Volumes | `volumes-table.tsx` | 6 | — | f | — | modal button | ✓ A | ✓ | ✓ | ✓ | shadcn+hook |
| Docker engine | `docker-view.tsx:258` | 5 | — | **f** | — | — | — | ✓ | ✓ | — | shadcn |
| Activity | `activity-table.tsx:43` | 4 | — | **f** | ✓ single | button | — | — | — | — | shadcn |
| Images | `images-view.tsx:238` | 6 | — | ✓ cap | — | — | — | ✓ | ✓ | ✓ | **vendor** |
| Scan findings | `docker-scan-findings-data-table.tsx` | 4 | — | ✓ | — | — | — | ✓ | ✓ | ✓ | **vendor** |
| Projects | `projects-view.tsx:347` | 5 | — | **f** | — | name link **+** Open link | — | ✓ | ✓ | — | shadcn |
| Project services | `…/[projectId]/services/services-view.tsx:378` | 5 | — | **f** | — | name link **+** Open link | — | ✓ | ✓ | — | shadcn |
| Services (all) | `services/services-view.tsx:321` | 4 | — | **f** | — | name link + id chip | — | ✓ | ✓ | — | shadcn |
| Environments | `EnvironmentsTable.tsx` | 5 | — | — | — | actions only | — | ✓ | — | — | shadcn |
| Env matrix | `ServiceEnvironmentMatrix.tsx` | 2+1 | — | — | ✓ | — | — | ✓ | — | — | shadcn |
| Env compare | `compare-view.tsx` | 3+3 | — | — | — | — | — | ✓ | ✓ | — | shadcn |
| Domain rows | `ProjectDomainRow.tsx` | — | — | — | — | — | — | — | — | — | bare `<tr>` |
| DNS records card | `DnsRecordsCard.tsx` | 5 | — | — | — | — | — | — | — | — | shadcn |
| Variable templates | `VariableTemplatesCard.tsx` | 4 | — | — | — | — | — | ✓ | — | — | shadcn |
| Promote dialog | `PromoteEnvironmentDialog.tsx` | 3 | — | — | — | — | — | — | — | — | shadcn |
| Node tabs (4 files) | `node-{overview,capacity,deployments,fleet}-tab.tsx` | 5 ×3, 5+5 | — | — | — | — | — | ✓ | ✓ | — | shadcn |
| DNS records (page) | `dns-records-table.tsx:30` | 4 | — | — | — | — | — | — | — | — | shadcn |
| Team members | `MembersTable.tsx` | 4 | — | — | — | — | ✓ A | ✓ | — | — | shadcn |
| Users | `users-view.tsx:553` | 5 | — | ✓ | — | — | — | ✓ | ✓ | ✓ | **Shell** |
| Audit | `audit-view.tsx:374` | 6 | — | ✓ | — | expand | — | ✓ | ✓ | — | **Shell** |
| Roles | `roles-view.tsx:170` | 5 | — | — | — | **none** | — | — | ✓ | — | shadcn |
| Secrets | `secrets-view.tsx:264` | 5 | — | — | — | **none** | — | — | ✓ | — | shadcn |
| Webhooks | `webhooks-view.tsx:369` | 7 | — | — | — | **none** | — | ✓ | ✓ | — | shadcn |
| Delivery channels | `channel-grid.tsx` | 5 | — | — | — | — | — | — | — | — | shadcn |
| Code providers | `github/page.tsx`, `gitlab-view.tsx` | 5 / 4 | — | — | — | — | — | ✓ | ✓ | — | shadcn |
| DNS provider records | `cloudflare/[providerId]/records-tab.tsx` | 6 | — | — | — | — | — | ✓ | ✓ | ✓ | shadcn |
| Account security / role matrix | `security-cards.tsx` (4 tables), `role-matrix.tsx` | 5,5,6,4 / 2 | — | — | — | — | — | — | ✓ | — | shadcn |
| Dev gallery, 4 devtools panels, secret picker | `(dev)/…gallery.tsx`, `components/devtools/plugins/*.tsx`, `secret-reference-picker.tsx` | 2–7 | — | — | — | — | — | — | ✓ | — | shadcn |

Aggregates: **44 of 45 sites have no sort**; **41 of 45 have no defined row target**;
**2 of 45 have selection**, both in `useState`; **4 of 45 have a mobile form**; **7 sites
carry a fake `sticky top-0`**; **36 of 41 files have no labelled, focusable scroll
region**; **40 of 41 have no `<caption>`**.

## 3. Target specification — the `DataTableShell` contract

One shell, one file, no second wrapper. Today `DataTableShell.tsx` is 225 lines, 17 props,
and owns four states + `subRow` + `stickyHeader`; it has no sort, no `rowHref`, no
selection, no pager, no column cap, no mobile family. Wave 3 said wave 3 would add them to
that file. Nothing landed. The contract, complete:

**Columns.** `DataTableColumn<T>` gains `priority: 1..7` and `sortKey`. Priority 1 (name) is sticky-left, truncated with `title`, and **is** the row link; priority 2 (status) is mandatory; ids, enums and JSON are never columns. Cap 7 at `lg`, 5 at `md`, 3 facts on a card: the shell renders `columns.filter(c => c.priority <= cap)`, so a 12-column table becomes two tables or a detail panel. Past 5 is `?cols=`, defaulted from priority.

**Row height and density.** `data-density` on `<html>` yields `--table-row-height` 2/2.5/3rem and `--table-head-height` 2/2.25/2.5rem (`globals.css:294-296`, today unconsumed). Default **compact 32px**, because the job is scanning 100+ rows. Padding derives from the token; `h-9`/`h-10` and the vendor `whitespace-nowrap` (`table.tsx:90,103`) die, replaced by `whitespace-normal` with opt-in `data-nowrap`.

**Header anatomy.** One `<thead>`, `<caption class="sr-only">` from `label`, then per column: label + optional unit, a real `<button>` inside `<th>`, `aria-sort` = `none|ascending|descending` — copy `containers-table.tsx:35-83`. Sort is `?sort=key:dir`, never component state. `sticky` is the default inside a height-capped region (`max-h-[70vh]`), never bare `sticky top-0` on an uncapped `<thead>`.

**Row target.** One per row, `rowHref(row)`. The name cell renders a stretched link; no table has both a name link and an `Open` button. Row detail is a route or a `subRow`, never a 96dvw dialog.

**Selection.** `?sel=` (≤50 ids), a bar above the pager with count, actions and Clear; ids the actor cannot act on are rejected, not skipped; selection prunes against the fetched id set and survives reload and back.

**States.** First load → skeleton with the real column count; refetch → `data-pending` dim, rows kept; empty → `EmptyState` with the create action; filtered-empty → `FilteredEmptyState` + Clear; error → `role="alert"` + Try again. All five reuse the labelled, `tabIndex=0`, `role="region"` wrapper the shell already builds (`DataTableShell.tsx:133-147`).

**Paging.** Family A: offset pager. Family B: cursor paging with "Load older", no pager. The pager lives inside the shell; `docker-table-pagination.tsx` becomes it.

**Mobile families**, declared at the call site, never inferred. **A (entity)** — name, status, ≤3 facts, `⋮`: containers, images, volumes, networks, domains, nodes, users, projects, services, roles, allocations. **B (journal)** — subject, status, scope, relative time, actor, Load older: deployments, audit, activity, approvals. **C (inspector)** — labelled focusable scroll region inside the sheet: scan findings, container tabs, image layers. Target: no page-level horizontal scroll at 375px, status visible unopened.

## 4. Defect ledger

1. **41 importers, 4 implementations** — shadcn ×39, shell ×2, vendor ×2, hook ×3. Five empty/loading/sort behaviours on adjacent screens.
2. **44 of 45 tables cannot sort.** Only `containers-table.tsx:60` sets `aria-sort`; deployments keeps a `sort` in `ViewState` with no header button — the API query exists, the mouse cannot reach it.
3. **7 fake `sticky top-0` headers on uncapped `<thead>`**: `deployments-table.tsx:93`, `activity-table.tsx:43`, `docker-view.tsx:258`, `projects-view.tsx:347`, `services/services-view.tsx:321`, `[projectId]/services/services-view.tsx:378`, `container-detail-modal/tabs/processes-tab.tsx:44`. Column meaning is lost after one screenful; on short viewports the `bg-card` band covers the first row.
4. **Vendor defaults force page-level scroll.** `table.tsx:103` `whitespace-nowrap` + `h-10` on every `<td>`, `table.tsx:90` `h-9` on `<th>`, no `data-density` in `apps/web/src`. `nodes-table` (8 cols) and `deployments-table` (9) overflow below 1280px; every row is 40px against a 32px target. `--table-row-height` / `--table-head-height` (`globals.css:294-296`) have zero consumers, so the density setting cannot exist until §3 lands.
5. **3 tables duplicate the destination** — name link *and* Open button: `nodes-table.tsx:132,195`, `projects-view.tsx:373,441`, `[projectId]/services/services-view.tsx:403,474`. Two tab stops, two meanings, one click.
6. **3 tables have no way in**: roles (`roles-view.tsx`), secrets (`secrets-view.tsx`), webhooks (`webhooks-view.tsx`) — reachable only through an actions-column dialog, so no role, secret generation or webhook rule is linkable.
7. **UUIDs rendered as content.** `containers-table.tsx:311-317` spends column 7 of 9 on `serviceId`; `nodes-table.tsx:139` prints `nodeId.slice(0,8)`; `services/services-view.tsx:375` and `[projectId]/services/services-view.tsx:415` put an 8-char `IdChip` (+ copy) beside the name. An opaque string takes the primary reading column and the column budget, and means nothing without the copy button.
8. **8 columns** — `nodes-table.tsx:111-118`, at the ceiling, and the eighth is the redundant Open. **9 columns** — `deployments-table.tsx:95-120`, two hidden by a `visibleColumns` array that is not in the URL.
9. **4 modals at `w-[96dvw] h-[85dvh]` with nested scrolling tables** — `container-detail-modal-content.tsx:130`, `docker-volume-detail-modal.tsx:74`, `docker-network-detail-modal.tsx:81`, `docker-image-detail-modal.tsx:154`. Wave 3 found one; there are four. At 1440px the dialog is 1382px wide with a table inside that scrolls a second time.
10. **Scroll regions keyboard users cannot reach.** The vendor `Table` wraps every table in `div[data-slot=table-container]` with `overflow-x-auto` (`table.tsx:18-22`) but no `role`, no `tabIndex`, no `aria-label`; only 5 of 41 files add their own (`containers-table.tsx:178`, `networks-table.tsx:112`, `volumes-table.tsx:109`, `MembersTable.tsx`, `DataTableShell.tsx:133`). 36 tables scroll by pointer only and have no accessible name.
11. **Selection lives in `useState`.** `containers-view.tsx:85` (`useState<ReadonlySet<string>>`), activity single id. Neither is in the URL: lost on reload and back, and ids of departed rows linger because the set is only filtered for display (`containers-view.tsx:131-134`), never pruned. No `?sel=`, no 50-id cap.
12. **Empty state missing on 18 files, loading on 13.** A filtered table shows a bare header row; a first visit shows nothing rather than "nothing yet" (`dns-records-table.tsx`, `activity-table.tsx`, `channel-grid.tsx`, `DnsRecordsCard.tsx`, `nodes-table.tsx` loading).
13. **Paging on 7 of 45 surfaces** — containers, networks, volumes, images, scan findings, DNS provider records, users. Elsewhere the client holds `limit:50` (`operations/audit/page.tsx:40`), `limit:100` (`deployments/page.tsx:35`, `services-view.tsx:64`) or `limit:5000` (`audit-view.tsx:114`) and calls it a page.
14. **No `<caption>` on 40 of 41 files.** Table navigation announces "table, 9 columns" with no name.
15. **Deployment view state is `localStorage`, not the URL** (`deployments-view.tsx:120` `usePersistedViewState`), so a filtered deployments list cannot be sent to a colleague.
16. **Vendor `data-table/` is 23 files, not 10**, 2 importers (`images-view.tsx:8`, `docker-scan-findings-data-table.tsx:6`), and `exceljs` is still in `apps/web/package.json:90` and `vendor/packages/ui/package.json:129`; `images-view.tsx:266` exposes `enableExcel: true`. `url-state.ts` and `history-sync.ts` sit in the vendor tree with no caller — the part wave 3 wants (URL state) is written, unbundled, unused.
17. **Height caps are magic numbers**, one per page: `max-h-[70vh]` (vendor default, `activity-table.tsx:41`), `max-h-[65dvh]` (containers/networks/volumes), `max-h-[calc(100vh-27rem)]` (`images-view.tsx:238`, hard-coding today's chrome).

## 5. New features & actions

Only those wave 3 did not name.

1. **Row-target lint rule.** Fail if a `<TableRow>` holds both a link and a button with
   the same `href`. Surface: shell + CI. Data: none. Effort S. Stops defect 5 regrowing.
2. **`?sel=` with server-side capability validation.** Wave 3 named selection; this adds
   the pruning rule and the actor filter the API must apply. Surface: shell +
   `container.batch*`. Effort M.
3. **Column-budget report per route.** Build-time dump of `priority` per table so review
   sees "nodes = 8" before merge. Surface: dev script. Data: column schema. Effort S.
4. **Real `Load older` button on family B** carrying the cursor, so audit and deployments
   stop pulling 5000 rows into memory. Surface: audit, deployments, activity. Effort S.
5. **One id chip, second line of the name cell.** Fold `DockerCopyableId`, `IdChip` and
   the raw `font-mono` cells in roles/secrets into one component. Surface: 6 tables.
   Data: none. Effort S.

## 6. Acceptance criteria + cross-slice notes

1. One implementation: `grep -rl 'components/shadcn/table' apps/web/src` returns 1 file.
2. No table renders more than 7 columns at `lg` or 5 at `md`; `nodes-table.tsx` and
   `deployments-table.tsx` are rewritten to 7 and 6.
3. Every sortable header exposes `aria-sort` and `?sort=`; reload restores it; no table
   keeps sort in `useState` or `localStorage`.
4. Zero `<thead>` carries a bare `sticky top-0`; every sticky header sits inside a
   height-capped region; one height token, no `calc(100vh-27rem)`.
5. Every table has a `<caption>` or `aria-label` and one focusable labelled scroll region;
   36 unlabelled regions becomes 0.
6. Every row has exactly one target; the name cell is the link; no `Open` column.
7. `data-table/` (23 files) is deleted, `exceljs` is in no `package.json`, and
   `useDockerDataTable.ts` survives only as `lib/table/sort.ts`.
8. At 375px every family-A and family-B table renders cards with status visible and zero
   page-level horizontal scroll; the four 96dvw modals are routes or sheets ≤720px.

Cross-slice: 02 owns the `list` template width (1536) and the header above the table; 05
owns the detail routes `rowHref` points at; 09 inherits the scroll-region and `aria-sort`
contract; 10 owns the family-B card and must not add a fourth family; 22 owns filter
serialization (`?sort=`, `?cols=`, `?sel=` are one object); 26 owns the skeleton the shell
renders.
