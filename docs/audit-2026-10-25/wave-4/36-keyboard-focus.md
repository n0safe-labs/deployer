# 36 — Keyboard and focus, per page

Wave-4 slice. Lens: the tab order a browser actually produces, route by route.
Settled and not reopened: `wave-3/REWORK.md` §2.1 (14-row rail; scope is a bar,
not a context) and §2.2; `wave-3/09-accessibility.md` (skip map = feature 2, list
cursor = 4, focus mode = 1); `wave-3/39-power-user.md` (layer 0/2/3, `Esc`
unwinds). This slice measures the per-route gap and adds what those area-level
slices could not see: the stop count, the element that eats focus, the dialog
whose first stop is wrong.

## 1. Scope & method

Baseline: `ui-wave-2` (branch checked out, `4471d8cef`). Counted from the tree,
not from prose:

| Fact | Count | Evidence |
|---|---|---|
| Dashboard pages / route models | 51 / 52 | `find app/dashboard -name page.tsx\|route.info.ts` |
| `DialogContent` / `AlertDialog` sites | 54 / 8 | `app`; AlertDialogs are one file (`channel-grid.tsx`) |
| Files rendering `<Table>` | 34 (26 dirs) | 1 dev gallery, 1 provider callback page |
| `tabIndex={0}` / focusable table regions | 12 / 5 kinds | 1 hint, 5 tables, 4 log viewers, 1 file browser, 1 header status; tables = `DataTableShell`, containers, volumes, networks, members |
| `aria-sort` / `<caption>` / `scope="col"` | 1 / 3 / 13 | `containers-table.tsx:60`; `TableHead` sets no scope (`table.tsx:85`) |
| Manual `Tab` handlers / route-change focus code | 0 / 0 | `grep "key === 'Tab'"`; `grep ".focus()"` finds one retry button |

Method: shell (`layout.tsx`), keymap (`keyboard-shortcuts.tsx`), table primitives
(`DataTableShell.tsx`, `vendor/.../data-table.tsx`, `column-header.tsx`,
`table-config.ts`), and the twelve route views with their tables, filters and
dialogs. Stop counts are fixed controls plus per-row controls.

## 2. Current state, element by element

### 2.1 The chrome every route inherits

DOM order is: skip link → rail → header → `main` → page.

| Segment | Stops | Evidence |
|---|---|---|
| Skip link | 1 | `layout.tsx:57-60`, targets `#main-content` |
| Rail logo, search | 2 | `DashboardSidebar.tsx:190`, `:212` |
| Rail group triggers | 5–6 | `DashboardSidebar.tsx:279`; the active group's trigger is `disabled` |
| Rail entries | 26 non-admin / 30 admin | `navigation.ts:130-390`; 4 `adminOnly` items |
| Rail footer | 2 | user menu + theme (`DashboardSidebar.tsx:331-338`) |
| Header | 6–8 | `layout.tsx:80-91`: trigger, 1–3 breadcrumb links, scope picker, live status, bell, search |

A non-admin reaches page content after roughly **40–44 stops**; an admin adds 4
entries + 8 sub-entries when Integrations is open. The settled rail is 14 rows
(`REWORK.md` §2.1); today it is 30 entries / 6 groups.

### 2.2 Route table

Counts are page-level after the chrome; "rows" is the per-row multiplier.

| Route | Tab stops | Traps | Focus ring | Verdict |
|---|---|---|---|---|
| `/dashboard` Command center | 3 quick actions, queue action, onboarding dismiss, status retry, 1 per feed row (`dashboard-view.tsx:181`, `quick-actions.tsx:14`) | none | buttons yes; feed links UA outline | reachable, ~7 + rows, no skip to queue |
| `/dashboard/operations` Inbox | refresh, 2 `Select` filters, 3–4 per row (`inbox-view.tsx:171,241,274`; `inbox-item-row.tsx:106-127`) | none | present | reachable; every row action is a tab stop |
| `/dashboard/nodes` | Add node, 4 filter buttons, 3 per row: name link, copy id, actions menu (`nodes-view.tsx:254-270,401`; `nodes-table.tsx:124`) | none | present | **table not scrollable by keyboard** (`nodes-view.tsx:398`) |
| `/dashboard/network` | 1 link to DNS (`network-view.tsx:43,180`) | none | UA outline | clean, read-only |
| `/dashboard/projects` | 3 header controls, 4 per row: name, copy id, Open, Settings (`projects-view.tsx:216,345-388,436-455`) | none | buttons yes | table wrapper `overflow-x-auto` without `tabIndex` (`:345`) |
| `/dashboard/services` | 3 header controls, 3–4 per row (`services-view.tsx:162,303,375`) | none | buttons yes | same wrapper defect (`:376`) |
| `/dashboard/deployments` | search, 7 selects, star filter, columns menu, reset; **up to 7 per row × 100 rows** (`deployments-view.tsx:475-641`; `deployments-table.tsx:135-282`) | none | buttons yes | worst tab order in the console: up to ~700 stops, no cursor, no region |
| `/dashboard/analytics` | 2 selects, refresh, 2 `<details>` toggles (`analytics-view-client.tsx:140-200`; `deployment-activity-card.tsx:345`) | none | native | clean; chart alternative is native disclosure |
| `/dashboard/docker` | "All containers" link, 2 per row × 12 (`docker-view.tsx:252-280`) | none | buttons yes | table scrolls but is not focusable (`:256`) |
| `/dashboard/docker/containers` | search, 3 native selects, export, refresh; region; checkbox + menu per row; pagination (`containers-toolbar.tsx:80-120`; `containers-table.tsx:180`) | none | region ring present | best table: labelled, focusable, `aria-sort` on 1 of 6 columns |
| `/dashboard/settings/users` | Invite, refresh, 2 view toggles, search, 2 selects; region; 1–2 per row × 20; pagination (`users-view.tsx:374-433,553`) | none | present | best semantics; still no cursor |
| `/dashboard/settings/account` | ~33 controls across 10 cards (`account/page.tsx:55`; `components/account/**`) | none | present | reachable, no table, no ordering problem |

**Traps outside dialogs: zero.** No `Tab` handler exists anywhere; the only traps
are Radix `Dialog`, `AlertDialog` and the mobile rail `Sheet`
(`vendor/.../sidebar.tsx:190`); the desktop rail is not modal.

### 2.3 Focus ring and scroll regions

- `column-header.tsx:55` removes the ring (`focus-visible:ring-0
  focus-visible:ring-offset-0`): the sort trigger is the only control on images
  and scan findings with **no visible focus**.
- `SectionNav.tsx:53-73`, `DashboardBreadcrumbs.tsx:100-110` and native selects
  in `containers-toolbar.tsx:26-39` set no `focus-visible:*`: UA outline, not the
  2 px `--ring` (09 §1).
- `DataTableShell.tsx:136-145` is the model (`role="region"`, name,
  `tabIndex={0}`, inset ring); only audit and users use it.
  `containers-table.tsx:179-183` and members/networks/volumes copy it.
- `activity-table.tsx:41` clips at `max-h-[70vh]` with **no** `tabIndex`, so the
  region cannot be scrolled; `processes-tab.tsx:65-68` makes a `<tr>` clickable
  with no `tabIndex`/`onKeyDown` — process expansion is pointer-only.
- `data-table.tsx:1502-1507` puts the cursor handler on a `div` labelled "Data
  table"; `table-config.ts:67` defaults `enableKeyboardNavigation: false`, and
  the two call sites that enable it (images, scan findings) get Space/Enter but
  **no `j`/`k`/`/`/`x`** (`keyboard-navigation.ts:15-64`). Its rows are
  themselves `tabIndex={0}` (`:1791,1869,1943`), so a list is one stop per row
  on top of each row's buttons — tabbing *into* the region without a cursor.

### 2.4 Dialogs, skip link, route change

- 54 dialogs. Radix focuses the first tabbable; the close `X` renders after
  children (`vendor/.../dialog.tsx:71-81`), so plain confirms land on **Cancel**
  (`ConfirmDialog.tsx:53-60`, `docker-confirm-dialog.tsx:44-50`) — correct —
  while typed confirms land on the **text input** (`project-dialogs.tsx:191`,
  `node-lifecycle-dialog.tsx:220`, `prune-images-dialog.tsx:88`) and forms on
  the first field, some with explicit `autoFocus` (`project-dialogs.tsx:86`,
  `container-file-dialogs.tsx:61,114`).
- The skip link skips rail + header (`layout.tsx:57`) but has **one** target:
  no jump to page tools or the table (09 feature 2), and it lands on
  `<main tabIndex={-1}>` (`:96-97`), not the `h1`.
- Route change moves focus nowhere: `PageHeader` renders a bare `h1` with no
  `tabIndex`/ref (`PageHeader.tsx:38`), no effect reads `usePathname` to focus
  it, and the palette closes then pushes (`command-palette.tsx:196-205`). Every
  link-driven navigation leaves focus on a removed node → `body`.
- The `?` sheet derives rows from unfiltered `NAV_GROUPS`
  (`keyboard-shortcuts.tsx:15,22-43`) with no "On this page" section
  (`:143-157`). `g`/`?` are guarded in text fields (`:45-55,91`) but only `?`
  checks for an open dialog (`:97-101`); `g` then a letter still navigates
  behind a modal (`:106-122`). No focus mode, no keymap registry, no scope
  bindings: the bindings are `⌘K`, 8 `g` chords, `⌘B`, `?` (`:34-43`); `Esc`
  is not globally bound but the sheet advertises it (`:42`).

## 3. Target specification

### 3.1 One focus model (keep/rewrite/delete)

| Element | Decision | Anatomy |
|---|---|---|
| Skip link | keep, extend | `Content` → `#main-content`; `Page tools` → `#page-tools`; `Table` when a list exists (09 feature 2) |
| Rail | rewrite order | 14 rows (`REWORK.md` §2.1), `<nav aria-label="Main">`, `aria-current="page"`; collapsed groups leave the tab order |
| Header | keep, reorder | trigger → breadcrumb → scope → search; `HeaderLiveStatus` out of the tab order (`:77`) |
| Route change | **rewrite** | focus the page `h1` (`tabIndex={-1}`) once after commit, announce it once; back/forward restores the prior target |
| Ring | **rewrite** | `focus-visible:ring-2 ring-ring ring-offset-1` on every focusable; delete the `column-header` override; nav/breadcrumbs use the token, not the UA outline |
| Scroll region | make universal | every clipping `overflow-*` gets `tabIndex={0}`, `role="region"`, a name, inset ring |
| Traps | keep | Radix only; `Esc` unwinds exactly one layer: dialog → palette → focus mode → page |

### 3.2–3.4 Cursor, scope bindings, help

`use-list-cursor` lives on the region: `j`/`k` move the row cursor (left
hairline + 10 % tint, not a second ring), `↵` opens, `x` selects, `/` focuses
the filter, `Esc` clears, `a` reaches row actions. One tab stop enters the table;
the vendored `DataTable` stops putting `tabIndex={0}` on every row. Applies to
deployments, services, projects, nodes, containers, images, volumes, networks,
users, audit, activity.

Bindings: layer 0 `⌘K`, `⌘B`, `⌘.`, `?`, `g <key>`, `Esc` in one registry
(`shell/keymap.ts`); layer 2 the cursor; layer 3 `r`/`c`/`t`/`l`/`y` through
`ActionDef`, absent (not disabled) when the page or role cannot act. Nothing
fires while `isTypingTarget` or while a dialog owns focus.

`?` has **Global** (registry, role-filtered via `visibleNavGroups`) and **On this
page** (declared by the focused surface), no Tip block; `g` shows a 600 ms HUD.
`⌘.` sets `data-focus="on"`: rail + header leave the grid, one `Exit focus · Esc`
control; `main` and the skip target stay (09 feature 1, cross-slice note).

## 4. Defect ledger

| # | Defect | Evidence | Consequence |
|---|---|---|---|
| A1 | Wide tables are not keyboard-scrollable | `deployments-table.tsx:91`, `projects-view.tsx:345`, `services-view.tsx:376`, `docker-view.tsx:256`, `nodes-view.tsx:398` | A keyboard-only operator cannot see the right-hand columns (actions, duration) at 1024 px |
| A2 | 100-row tables have no cursor; every row action is a tab stop | `data-table.tsx:1502-1507`, `table-config.ts:67`, `deployments-table.tsx:135-282` (up to 7/row × 100) | Reaching the table footer takes hundreds of `Tab` presses; there is no way to skip a row |
| A3 | Sort trigger has no focus ring | `column-header.tsx:55` | The only control that changes ordering is invisible when focused |
| A4 | Route change loses focus | `PageHeader.tsx:38` (no `tabIndex`), `layout.tsx:96` (main only), no focus effect | Screen-reader and keyboard users restart from the document top after every navigation; the new page is never announced |
| A5 | Typed destructive dialogs focus the text input, not Cancel | `project-dialogs.tsx:191`, `node-lifecycle-dialog.tsx:220`, `prune-images-dialog.tsx:88` | A stray keystroke edits the confirmation field; the safe exit is two stops away, and the pattern differs from plain confirms |
| A6 | `g` chords fire inside open dialogs and open `Select`s | `keyboard-shortcuts.tsx:91` (only typing targets return), `:97-101` (`?` guards dialogs, `g` does not), `:106-122` | Pressing `g n` while a confirm dialog is open navigates the page underneath; the decision in front of the operator disappears |
| A7 | `?` help is global-only and unfiltered | `keyboard-shortcuts.tsx:22-43,143-157` | It lists eight jumps but none of the keys that work where the operator is standing; it also advertises `esc` which is not globally bound (`:42`) |
| A8 | Read-only header status is a tab stop | `HeaderLiveStatus.tsx:77` | One useless stop on every route; 09 already deletes it |
| A9 | Focus ring language is inconsistent | `SectionNav.tsx:53-73`, `DashboardBreadcrumbs.tsx:100-110`, native selects in `containers-toolbar.tsx:26-39` | Some stops show a 2 px token ring, others the browser's 1 px outline at different contrast |
| A10 | Container process rows expand on click only | `processes-tab.tsx:65-68` (`<tr onClick>` without `tabIndex`) | The process log is unreachable without a pointer |
| A11 | Cursor is opt-in and incomplete | `table-config.ts:67` (default off), `keyboard-navigation.ts:15-64` (Space/Enter only) | Two tables have a cursor that is not the cursor the spec describes; the rest have none |
| A12 | Skip link stops at `main`, never at the table | `layout.tsx:57-60`, `:96-97` | On deployments the skip link saves the rail and still leaves ~700 stops between the operator and the footer |

Checked and **not** reproduced: bindings firing inside `<input>`/`<textarea>`/
`<select>`/`contenteditable`/`role="textbox"` (`:45-55,91`); traps outside
dialogs (0 `Tab` handlers); a missing skip link.

## 5. New features & actions (not in wave 3)

| # | Capability | Surface | Data need | Effort |
|---|---|---|---|---|
| 1 | **Focus contract test** — navigate to each of the 12 routes and assert `document.activeElement` is the page `h1` and the title was announced once | Playwright, shell | none | S |
| 2 | **Row-action budget** — at most one visible row action plus a menu; the menu is the single stop per row | every list | none | S |
| 3 | **Region pan keys** — `Shift+←/→` scrolls the focused region without leaving it; edge fade shows there is more | all focusable regions | none | S |
| 4 | **Dialog focus policy** — a dialog declares `focus: 'cancel' \| 'first-field'`; destructive without a typed name defaults to Cancel, typed confirm defaults to the field | `DecisionDialog`/`FormSheet` | none | S |
| 5 | **Per-route restore stack** — store the last focused element per route; back/forward and `Esc` from focus mode return to it | shell, `sessionStorage` | none | S |

Skipped: a second keymap authority, a per-page focus provider, any trap of our own.

## 6. Acceptance criteria + cross-slice notes

1. From `/deployments`, `Tab` reaches the table in ≤ 3 stops after `main`, and
   `j j ↵` opens the third row; no route takes more than one enter/leave stop.
2. A client navigation focuses the new `h1` exactly once and announces the title;
   a refetch announces nothing (`/dashboard/nodes` and `/dashboard/deployments`).
3. Every sortable header is reachable and shows the token ring; `aria-sort` is
   present on every sortable column (only `containers-table.tsx:60` has it today).
4. In the three typed-confirm dialogs the first stop is Cancel until the dialog
   declares typed confirmation, then the field; `Esc` returns focus to the trigger.
5. `g` and `?` do nothing while a dialog or `Select` is open; `?` gains an "On
   this page" section; no `g` row exists for a route the role cannot open.
6. The skip link has two targets (content, page tools), both landing on a focusable element with a visible ring.

Cross-slice: 09 owns ring/contrast, the announcer and the 44 px layer; 21 owns
column semantics/sort; 17 owns dialog anatomy; 39 owns the keymap, cursor and
focus mode. A2/A3/A10 must be fixed in the primitives (`DataTableShell`,
`column-header`, `processes-tab`), not per route, or twelve fixes become 34.
