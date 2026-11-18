# 38 — Extreme data: 0, 1, 100, 1000 items; width extremes

Lens: each list/detail surface at four cardinalities and three widths. Settled
by wave 3 and **not reopened**: the ledger/inventory split, 32 px rows, the three
mobile card families (A/B/C), `meta.total` as the only count, server filters,
virtualized inventory, `?view=` saved views (`40-fleet-scale.md` §1–3,
`06-data-display.md` §1). This slice records what those decisions do *at the
edges* and what still contradicts them in the tree.

## 1. Scope & method

Enumerated: 14 list/detail surfaces, 40 files importing `shadcn/table`
(`grep -rl components/shadcn/table` = 40), 33 `overflow-x-auto` sites, 48
`<StatStrip>` uses, 43 `limit: 100` occurrences under `app/dashboard`, 5
`sticky top-0` headers, 5 `md:hidden` card branches. Counts are from
`apps/web/src` at this worktree's HEAD.

Cardinalities read as: **0** (true empty), **1** (single-row degeneracy), **100**
(the client window edge), **1000** (past every cap). Widths are the three slots
that exist in code: 320 px (phone, `px-4` → 288 px of canvas), 768 px (`md`),
1536 px (`max-w-screen-2xl`, `layout.tsx:105`). The shell has **one** width for
every page, so the four wave-3 templates (1200/1536/1200/880) exist only as
prose.

Row numbers cited below are from the files named in each row.

## 2. Current state, element by element

| surface | 0 | 1 | 100 | 1000 | 320 px | 1536 px | verdict |
|---|---|---|---|---|---|---|---|
| `/deployments` (ledger) | `EmptyState` “No deployments yet” replaces table **and** StatStrip (`deployments-view.tsx:400`) | StatStrip prints 5 cells, 4 of them meaningless (“Success rate 100% of finished runs”) | window edge: “first 100 only”, “older runs are not loaded” (`:428,:467`) — honest copy, wrong product | rows 101+ do not exist; `filterDeployments`/`sortDeployments` run over the window (`:212-221`); no pager | 4 filter controls each wrap to own line (`min-w-52`, `w-40`, `w-44` ×2, `:473-554`); table scrolls sideways via `table.tsx:21` | 8 columns + 2 action columns fit; no truncation on service name (`deployments-table.tsx:164`) so one long name widens the table | keep; must become server-paged (40 §1). Copy is the only thing at scale that is already correct |
| `/projects` (inventory) | `EmptyState` with create CTA (`projects-view.tsx:266`) | one row, same table, no special case | `100 of 100`; sorting “Last deployment” and service counts are window facts | projects 101+ hidden; search over 100 rows → `FilteredEmptyState` claims “No project matches” (`:333`) | 5-column table (name/desc/id, services, last deploy, updated, 3 buttons) scrolls; `max-w-72` without `truncate` on the name link (`:372`) | fine | rewrite: server facets + `meta.total`. The delete dialog under-reports blast radius — see D2 |
| `/services` (inventory) | `EmptyState` → projects (`services-view.tsx:190`) | “1 of 1 shown”, StatStrip 4 cells | `100 of 100 shown` (`:236`); active/ok/failed are window sums (`:143-149`) | hidden services past 100; project filter lists only projects also in a 100-window (`:73`) | 4-cell StatStrip above the table (`:204`) + 3 filters = first row below fold; table scrolls | 4 columns, roomy — sparse for a 1536 canvas | rewrite; delete the top StatStrip (AGENTS.md “no top KPI strip”; REWORK §5) |
| `/projects/[id]/services` | its own `EmptyState` | its own table | `limit:100` + `limit:50` (`:116,:125`) | a second windowed copy of `/services` | table scrolls, `sticky top-0` no-op (`:378`) | duplicate of the fleet table | delete route (settled, 40 §2); until then it must not diverge from `/services` |
| `/docker/containers` (inventory) | `EmptyState` “No containers on this node” (`containers-view.tsx:273`) | 1 row, checkbox + 8 actions | client page 20/100 over the full snapshot (`:120`); `Showing 1–20 of N` honest | all 1000 fetched, 50 pages of 20, DOM holds 20 — but `allRows` holds 1000 because `limit: 100` (`:90`) means 901+ never arrive | **only surface with cards**: `md:hidden` list, name/status/image/env/time/⋮ (`containers-table.tsx:132`) | 7 columns + checkbox + actions, own scroll region `max-h-[65dvh]` (`:181-190`) | best-behaved surface; cap at 100 contradicts the 500 the API allows (`containers/shared.ts:27-28`) |
| `/docker/images` | `EmptyState` (`images-view.tsx:218`) | sub-row of one tag | group count = join of a 100-deployment window and 100 images (`:46,:92`) | images 101+ invisible, usage counts false | vendor `DataTable` scrolls; no card branch (`:238`) | height-capped `calc(100vh-27rem)` scroll | migrate to `DataTableShell` (06 §3.1); the window join is D5 |
| `/docker/storage` volumes+networks | per-kind `EmptyState` | 1 row | client paging 20 over a 100 window (`volumes-view.tsx:32,42`; `networks-view.tsx:27,37`) | 101+ silently absent; “x of 100 volumes” reads as fleet truth (`volumes-view.tsx:232`) | both have `md:hidden` cards | 6–7 columns, fine | keep cards; fix the cap and the count |
| `/nodes` (inventory) | table empty branch in `nodes-table.tsx` | dedicated one-node advisory (“This fleet has one node”, `nodes-view.tsx:282`) — the one surface that treats 1 as a state | all 100 rows in one DOM pass, no pager | still all rows; no virtualization; 1000 nodes = 1000 × 8 cells | 8 columns (`nodes-table.tsx:111-118`) scroll sideways, node id + name untruncated (`:133`) | 8 columns is already over the 7-column cap (06 §1) | rewrite: 5 columns (40 §2 “5 columns”), rollup for the rest |
| `/operations` (queue) | `EmptyState` “Nothing is waiting on a human” (`inbox-view.tsx:302`) | 1 row, no pager | 100 rows in a `<ul>`, no cap, no paging | every attention item in the DOM, derived server-side with no `limit` (`:113`) | card-like rows, readable; header filters stack | list is single-column, wastes 1536 | keep shape; needs paging or a hard “first N + count” |
| `/operations/audit` (ledger) | `EmptyState` (`audit-view.tsx:400`) | 1 row + pager absent | `limit` select default 50 (`:83`) + infinite “Load older” (`:454`) + “newest N” copy (`:366`) | reachable, 20 pages of load-more; export caps at 5000 with a toast (`:114`) | `DataTableShell` scroll region only; no cards | fine | **the reference ledger**; copy its paging into the others |
| `/docker/activity` (journal) | `EmptyState` (`activity-view.tsx:96`) | 1 row | 300 stored + live merged (`use-activity-feed.ts:25`) | rows arrive but the list renders all with no pager; `max-h-[70vh]` scroll (`activity-table.tsx:41`) | 4 columns scroll | fine | keep; add count + “load older”, not a second pager |
| `/network` + `/network/dns` | DNS `EmptyState` explains why nothing is needed (`dns-view.tsx:52`) | one record / one peer | 3 lanes fixed; 100 peers is a long card list | peers render unbounded inside a card (`network-view.tsx:133`); no cap | `xl:grid-cols-3` collapses to 1 column — correct | 3-across lanes, 2-across mesh | keep; the mesh peer list is the only unbounded block |
| `/settings/access` | `EmptyState` (`users-view.tsx:585`) | 1 person | server paging 20, `meta.total` honest (`:132-133,:261`) | 50 pages of offset paging; works, monotonically slower | `DataTableShell` scroll; no cards | fine | keep as the **only** page that reads `meta.total`; extend the pattern |
| detail: run, node, project, service | not-found panels per route | full render | run logs capped at 500 lines (`deployment-logs-viewer.tsx:72`); node runs 10 (`node-detail-view.tsx:117`); project runs 50 then slice 8 (`overview-view.tsx:59,88`) | older log lines and older runs **unreachable** with no “more” affordance | run detail `overflow-x-auto` (`deployment-run-detail.tsx:93`); 4-up metric grid collapses at `sm` | detail column at 1536 stays 1536 wide — no 1200 slot | rewrite: logs paginate, node/project link to the filtered ledger instead of a capped list |

### Width slots

| slot | intent (REWORK §1.3) | code | consequence |
|---|---|---|---|
| list | 1536 | `layout.tsx:105` `max-w-screen-2xl` | correct, by accident |
| overview / detail | 1200 | same wrapper | 336 px of dead canvas; prose lines run past the 640 measure |
| form | 880 | same wrapper | configuration pages use `sm:grid-cols-2/3` to fill it — the thing REWORK §1.3 deleted |
| 320 | — | `px-4`, table `whitespace-nowrap` (`table.tsx:103`) | every non-container table scrolls the *page* region, not a labelled region |

## 3. Target specification

1. **Two list kinds, one component.** `LedgerList` (server page, `meta.total`,
   group heads, cursor or offset ≤ 10 k) and `InventoryList` (one snapshot,
   virtualized, `Showing all N`, client index search). Each surface declares its
   kind in one line; a third kind fails review.
2. **The 0 / 1 / 100 / 1000 contract per surface.** 0 → the `EmptyState` pair
   with one action; 1 → the same table, no decorative degeneration (nodes' advisory
   note is the model, not a rule); 100 → no visible seam (the old window edge must
   not print); 1000 → bounded DOM (≤ 60 rows) and a real total.
3. **Density at scale.** 32 px rows, 28 px group heads, 13 px tabular numerals,
   6 px status dot + word, hairlines, no zebra, no row enter animation. Card
   families A/B/C from 06 §1 are the only sub-`md` forms; a table does not
   survive at 375 px by scrolling.
4. **Width slots become real.** Templates own width: list 1536, overview/detail
   1200, form 880. Forms stop using `sm:grid-cols-3` to fill the canvas.
5. **Cards shrink or stack.** No `grid-cols-4` without a breakpoint. A metric
   group at 320 px is 2×2, at 768 px 4×1.
6. **Every cap is announced.** A window, slice or line cap that the user can hit
   prints `N of M` from the server, or offers “load older”. A cap that prints
   nothing is a data-loss bug, not a rendering choice.

## 4. Defect ledger

| # | Defect | Evidence | User-visible consequence |
|---|---|---|---|
| D1 | Eight lists fetch `limit: 100, offset: 0` and never page | `deployments-view.tsx:174`, `projects-view.tsx:94,96,98`, `services-view.tsx:64,73,75`, `volumes-view.tsx:32`, `networks-view.tsx:27`, `images-view.tsx:46`, `secrets-view.tsx:85,87`, `team-view.tsx:87` | row 101 does not exist; a fleet of 1000 renders 100 |
| D2 | Project service count is a 100-row window join, and the delete confirmation inherits it | `project-overview.ts:48` `counts.get(p.id) ?? 0`; `projects-view.tsx:397,544`; `project-dialogs.tsx:176-177` | a project with 5 services reads “0” and the delete dialog drops the “, its 5 services” clause — understated blast radius on a destructive action |
| D3 | Client paging over a 100-row window presented as a fleet total | `containers-view.tsx:120-127`, `volumes-view.tsx:76-96`, `networks-view.tsx:92`, `use-docker-data-table.ts:95-97` | “Showing 1–20 of 100” where the engine has 400; next page is a lie of omission |
| D4 | Ten tables overflow sideways instead of transforming; only containers has a card branch | `table.tsx:21,103`; `deployments-table.tsx:91`; `projects-view.tsx:345`; `services-view.tsx:319`; `project services-view.tsx:377`; `roles-view.tsx:169`; `secrets-view.tsx:263`; `nodes-table.tsx:108`; `activity-table.tsx:41` | at 320 px the user swipes horizontally to read one row; status leaves the viewport first |
| D5 | Image usage counts are a join of two 100-row windows | `images-view.tsx:46,92-95` | an image used by a run older than the newest 100 reads “0 uses” and looks prunable |
| D6 | Two list surfaces fetch more than they show, one fetches less than the API allows | `containers/shared.ts:27-28` (max 500) vs `containers-view.tsx:90`; `volumes/list.ts:16-17` (max 500) vs `volumes-view.tsx:32` | 400 containers exist, 100 are fetched, 20 are shown — three different numbers, one screen |
| D7 | Names and ids have no truncation in the widest tables | `services-view.tsx:359`, `nodes-table.tsx:133`, `deployments-table.tsx:164`, `projects-view.tsx:372` (cell `max-w-72`, link untruncated) | one long service or node name widens the table and pushes the actions column off-canvas |
| D8 | 0 rendered where “—” belongs | `projects-view.tsx:397` (`g?.servicesCount ?? 0`), `secrets-view.tsx:104` (`?? 0` on a sealed-column count) | “0” asserts absence; the truth is “not in the window” or “not counted” |
| D9 | Empty state fires on a window, not on the fleet | `services-view.tsx:190`/`projects-view.tsx:266` are correct only because `offset` is 0; `deployments-view.tsx:400` hides the StatStrip so a 0-run node looks like an unconfigured product | a filtered/incident view teaches the operator the fleet is empty when it is not |
| D10 | Four-across metric grid with no breakpoint | `docker-scan-stack-panel.tsx:244` `grid grid-cols-4` | 4 × 72 px cells at 320 px: labels wrap to three lines, values clip |
| D11 | Detail caps with no “more” affordance | `deployment-logs-viewer.tsx:72` (500 lines), `node-detail-view.tsx:117` (10 runs), `overview-view.tsx:59` (50 runs → 8 shown) | the line that explains the failure is the one past the cap; the node page shows 10 of 300 runs with no path to the rest |
| D12 | One page width for four templates | `layout.tsx:105` | detail/form pages waste a third of a 1536 display; prose exceeds the 640 measure |
| D13 | `sticky top-0` on a header in a non-height-capped container | `deployments-table.tsx:93`, `projects-view.tsx:347`, `services-view.tsx:321`, `project services-view.tsx:378` | the head scrolls away inside a page-level scroll; the promise is false |
| D14 | Unbounded queue and peer list | `inbox-view.tsx:113` (no limit), `network-view.tsx:133` (all active peers) | 1000 attention rows in one DOM pass, 60 fps lost before the operator reaches row 3 |

## 5. New features & actions

| # | Capability | Surface | Data need | Effort |
|---|---|---|---|---|
| 1 | **Scale fixture + DOM budget test** — seed 0/1/100/1000 rows per list and assert the rendered row count stays ≤ 60 and the total text matches `meta.total` | every list | test-only seed helper; no API | S |
| 2 | **Cardinality copy tokens** — one helper that renders `N of M`, `Showing all N`, `first N of M — older not loaded`, so no surface invents its own wording | all lists + detail caps | `meta.total` (exists) | S |
| 3 | **Template width slots** — `PageFrame` gains `width: 'list'\|'overview'\|'detail'\|'form'`; the shell stops hard-coding `max-w-screen-2xl` | shell | none | S |
| 4 | **Cap disclosure on detail** — logs and node/project run lists end with “Showing the last N of M — open the filtered ledger”, reusing `?node=` / `?project=` | run, node, project | counts on the run/log contract | S/M |
| 5 | **Window-edge telemetry** — when `rows.length === limit`, emit a counter so the console knows which lists are silently truncating in production | all list queries | none in the DTO | S |

Not proposed here (settled in 40/06): saved views, group-by, virtualization,
bulk-across-filter, `?cols=`. This slice only adds the edge contract they assume.

## 6. Acceptance criteria + cross-slice notes

1. Each list declares `ledger` or `inventory` in one line, and at 0/1/100/1000
   seeded rows: the DOM row count stays bounded, the printed total equals the
   server total, and no cap is silent.
2. No page prints a number derived from loaded rows: `grep -rn "\.length" ` in a
   list header finds no count that is not accompanied by `meta.total`.
3. At 320 px no list causes page-level horizontal scroll; container, volume,
   network and member tables keep their card branch, and every other table gains
   one or is deleted.
4. At 1536 px list pages use the full canvas; overview/detail pages stop at 1200;
   forms stop at 880 and no form uses `sm:grid-cols-3` to fill width.
5. `grid-cols-4` appears only with a `sm:` or `md:` prefix; at 320 px every
   metric group is 2×2.
6. Detail surfaces that truncate (logs, runs) print `N of M` and link to the
   filtered ledger; no silent 500-line or 10-row ceiling remains.

Cross-slice notes: this slice depends on 21 (column budget), 25 (empty states) and
39 (phone per route) for the card decision, and on 40 for the paging pipeline —
it adds only the 0/1/100/1000 contract and the width slots. D2 is a
destructive-action finding and belongs to 19's typed-name policy: a delete
confirmation may not under-state the object it deletes.
