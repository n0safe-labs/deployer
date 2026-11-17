# 31 — App shell redesign

## Verdict

The shell is the product's navigation model, not a frame around pages. Today it is six
navigation surfaces that each learned the routes separately: the rail, the breadcrumb,
the `SectionNav` strip, the shortcut sheet, the palette and the page titles. They already
disagree about names (N5, N6, N7, N13 — one systemic bug, four symptoms), about
membership (rail vs settings tabs, N7/F13), and about how much data they load (three
project lists at 50/50/100, `02` systemic 3). The shell also lies about scope: a global
node picker that only two page families honour (N3); a ⌘K that claims services but can
never return one (N1, N2); a header status region that announces the whole fleet on every
refetch (A10); a mobile sheet with no close control (R4) and a 320–380px header of four
unlabelled icons (R6).

Target: **one route model, four projections**. Rail = destinations, pins, one project
context. Header (48px) = where am I + is the platform reachable. ⌘K = everything
searchable plus real shell actions. Node scope = per-page, in the URL, never global.
The rail is real markup before hydration (already true) and stays stable through session
resolution (N4).

Decisions this proposal makes:

- **Groups go from six to five**: Observability (one item) folds into Platform.
- **A group whose landing page shares its name links its label** to that page and drops
  the duplicate item (Network, Settings). Two rows, two duplicate labels gone.
- **Node scope is a URL param** (`?node=`), rendered only by the sections that read it.
- **The project tree is pinned + current only**, with a real total. Never "all projects".
- **⌘K is the only search.** The duplicate in-rail search button and the in-rail
  project filter are removed, not restyled; the sheet gets the same trigger.

## Target design

Job: answer *where am I*, *how do I get elsewhere*, *what is this scoped to*, and *is the
platform reachable* — in one stable layout, at every width.

### Desktop — 1440px

```
┌ rail 248 (200–320, drag ⇔, ⌘B collapses to 48) ┬ header 48, sticky ─────────────────────────┐
│ Deployer                    ⌘K                 │ ☰ │ Projects / api / web / Logs    ⛁ b-1 ● │
│                                                ├─────────────────────────────────────────────┤
│ PINNED                                         │ Overview  Logs  Deployments  Monitoring     │ ← section strip,
│  ★ api-web                                     │                                             │   sticky, 1 row
│  ★ infra                                       ├─────────────────────────────────────────────┤
│ PLATFORM                                       │ PageHeader (painted by the shell; A2 title) │
│  Command center  Analytics  Nodes  Cluster     │   page body                                 │
│ WORKLOADS                                      │                                             │
│  Projects  Services  Deployments               │                                             │
│   ▾ api            ← current, prefix-matched   │                                             │
│       web                                      │                                             │
│     All projects (128) →                       │                                             │
│ NETWORK            ← group label links here    │                                             │
│  Ingress & edge  Mesh  DNS  Domains            │                                             │
│ NODE ENGINE                                    │                                             │
│  Docker  Containers  Images  Networks          │                                             │
│  Volumes  Logs  Terminal  Events               │                                             │
│ SETTINGS           ← group label links here    │                                             │
│  Account  Users & access  Approvals  Audit log │                                             │
│  Integrations  This node                       │                                             │
│ ─────────────────────────────────────────────  │                                             │
│  ◐ Account · admin                    ☾        │                                             │
└────────────────────────────────────────────────┴─────────────────────────────────────────────┘
```

`<nav aria-label="Main">` wraps the rail. One `<main id="main-content" tabIndex={-1}>`
(`SidebarInset` becomes a `div`, A3). Focus order: skip link → rail → header → section
strip → content. Current row carries `aria-current="page"` (N9), not colour alone.

### Mobile — 375px

```
┌ header 48 ────────────────────────────────┐
│ ☰   Logs · api               ●    ⌕       │   title = last crumb, never a run-together trail (N12)
├───────────────────────────────────────────┤
│ [node: node-b ×]   only when ?node= is set│   page-owned scope row, scrolls away
│ Overview · Logs · Deploys · Monitoring    │   section strip, auto-scrolled to active (R7)
├───────────────────────────────────────────┤
│  content: read + light actions; wide tables → cards (R2, guardrail 8) │
└───────────────────────────────────────────┘

☰ opens a sheet, min(20rem, 88vw), 44px rows (R3), always a 44px close (R4):
┌──────────────────────────────┐
│ Deployer                  ×  │
│ ⌕ Search or jump…      ⌘K    │  ← same PaletteTrigger, row variant
│ ★ api-web    ★ infra         │
│ Platform                    ▸│
│ Workloads                   ▾│  ← only the active group opens by default
│   Projects · Services · Deps │
│   api  ▸  web                │
│ Network  ·  Node engine     ▸│
│ Settings                    ▸│
│ ◐ Account · Sign out         │
└──────────────────────────────┘
```

### Page inventory

No route moves here — slice 25 owns the tree. Shell-related paths:

| Current | Target | Action |
|---|---|---|
| `/dashboard/*` | same | keep; shell owns rail, header, strip, titles |
| `/dashboard/docker/*` | same | keep URL; label is **Docker** everywhere (N6, N13) |
| `/dashboard/admin/providers/*` | same | keep URL (OAuth callbacks); label Integrations |
| `/dashboard/settings/{roles,maintenance,secrets}` | same | keep, `rail:false`, tab-only (N7/F13) |
| `/dashboard/settings/{approvals,audit}` | same | keep, `rail:true` |
| `/dashboard/projects?new=1` | new param | opens the existing create dialog; replaces the lying "New" link (N8) |
| `?node=<id>` | new param | scope on Deployments, Engine, Nodes capacity/diagnostics only (N3) |

### Component inventory

| Component | Action | Detail |
|---|---|---|
| `components/dashboard/navigation.ts` | keep + split | keeps `NAV_GROUPS`, `isNavItemActive`, `visibleNavGroups`; becomes a projection of `shell/routes.ts` |
| `components/dashboard/shell/routes.ts` | **new** | one record per destination: builder, title, icon, group, section, `rail`, gate, `shortcut`, keywords |
| `components/dashboard/sections.ts` | **new** | one `SectionNavItem[]` per section with `rail`/`tabs`/gate; rail group, strip, crumbs, shortcuts and titles all read it (N7, systemic 1–2) |
| `DashboardSidebar.tsx` | rewrite entry | `aria-current`, group label as link, group foldable even when active (N10); delete the rail search block |
| `DashboardSidebarSkeleton.tsx` | **delete** | 136 lines of a second, wrong vocabulary (N16) |
| `DashboardSidebarShell` | keep | generated from the same tree; nothing to drift |
| `SidebarProjectTree.tsx` | rewrite | pinned + current + total; lazy services per expanded project; prefix active (N8) |
| `node-scope-picker.tsx` | move | becomes `ScopeBar`, mounted in deployments + docker layouts; header only shows a read-only chip |
| `domains/node/node-context.tsx` | **delete** | `useNodeScope()` reads/writes `?node=` with `router.replace` |
| `command-palette.tsx` | rewrite | `shouldFilter={false}`, service filter = `projectId` only, server search, actions, recents, `aria-live` count |
| `SearchTrigger.tsx` | rename | `PaletteTrigger` with `field` (header) and `row` (sheet) variants |
| `breadcrumbs-model.ts` | trim | delete `pathLabels` route names (derive from routes); keep id/short-name helpers |
| `keyboard-shortcuts.tsx` | trim | rows + `g` map derived from `shortcut`; bail when any `[role="dialog"]` is open (N13) |
| `HeaderLiveStatus.tsx` | trim | drop `role="status"`/`aria-atomic`; announce tone change only (A10); add diagnostics popover |
| `SectionNav.tsx` | keep | sticky under the header; `scrollIntoView` the active item (R7) |

## Destructive actions

| Delete | Evidence | Why | Risk / prerequisite |
|---|---|---|---|
| `DashboardSidebarSkeleton.tsx` + its barrel export | N16 | dead rail with the old vocabulary | none; the shell already is the fallback |
| rail search button | N1/N2 context; 3 palette triggers today | one trigger (header) + ⌘K; a third is drift | keep a `⌘K` hint in the sheet |
| `NodeScopePicker` in the header | N3 | reads as global scope, is not | `ScopeBar` must land in both honouring layouts first |
| `NodeScopeProvider` / `node-context.tsx` state | N3 | refresh resets scope; links unshareable | replace all consumers in the same change (2 files) |
| `pathLabels` route names | N6 | fourth naming authority | breadcrumb must resolve via `routes.ts` first |
| `SHORTCUT_ROWS` + `GO_TO_BINDINGS` | N13 | stale labels, two missing bindings | rows need `shortcut` on every rail item |
| `SettingsNav` hand list | N7/F13 | disagrees with rail and hub | `sections.ts` must own gates; slice 45 owns Roles UI |
| "New" tree link → projects list | N8 | control does not do what it says | `?new=1` handler in `projects-view.tsx` |
| `role="status" aria-atomic` on header chip | A10 | re-announces the fleet on every refetch | tone-change announcement + popover |
| `Observability` group; duplicate `Settings`/`Network` rows | N5 | one-item group; labels repeat | Analytics moves into Platform; needs the group-label link pattern |
| nested `<main>` (`SidebarInset`) | A3 | two main landmarks | render as `div`, keep one `<main tabIndex={-1}>` |

## New features & actions

| # | Capability | User value | Surface | Data / API | Effort | Depends on |
|---|---|---|---|---|---|---|
| 1 | **Action palette v2** | one field for pages, projects, services and shell actions | ⌘K | service search via existing `name ilike` + `projectId eq`; projects `limit:8`; recents/pins local | L | N1/N2 fix; slice 23 for entity mutations |
| 2 | **Pins** (max 5) | the 3 projects an operator lives in are one click away | rail top, palette | `deployer.shell.pins` (`{kind,id}`), labels resolved, unresolved pruned | S | #1 resolver |
| 3 | **Recents across kinds** | "that service I looked at" without typing | palette | ids + hrefs only, cap 6, resolved at render | S | #1 |
| 4 | **Rail resize + collapse** | logs-heavy operators buy width without a settings page | rail edge | `deployer.shell.railWidth` 200–320; `--sidebar-width`; separator role + arrow keys; ⌘B | S | — |
| 5 | **Focus mode** (`⌘.`, Esc exits) | hide chrome while reading logs/terminal | global | session state only; floating "Exit focus" pill | S | — |
| 6 | **URL node scope + ScopeBar** | shareable, refresh-safe scope; no lying header | Deployments, Engine, Nodes | `?node=`; existing node queries; last-used only orders options | M | consumers migrated (2) |
| 7 | **Status popover** | API, control plane, last check, link to Cluster | header chip | `useClusterSnapshot` + query state | S | A10 fix |
| 8 | **Trail-derived titles & breadcrumb** | tab/history/AT say where you are | `generateMetadata` + header | `sections.ts` trail | S | A2 |

Capability 1's v1 action set is shell-only and all real: New project (`?new=1`), Toggle
theme, Toggle rail, Focus mode, Copy link, Refresh, Show shortcuts, Sign out. Entity
mutations join only when the action registry (slice 23) gives them a confirmation.

## Implementation plan

**P0 — one model (no visible change).** Add `shell/routes.ts` + `sections.ts`; derive
`NAV_GROUPS`, `SectionNav` items, crumb labels, shortcut rows and `generateMetadata` from
them. Acceptance: every rail item appears once in a section, every label is unique within
its group, and `g` bindings are generated (N5/N6/N7/N13 cannot recur). Delete
`pathLabels`, `SHORTCUT_ROWS`, `SettingsNav`'s hand list.

**P1 — palette.** `shouldFilter={false}`; service filter `projectId != null`; debounced
server search (2+ chars, 8 per kind); recents keyed by kind; pins group; action list;
`aria-live` result count; `Command label` (A5). Acceptance: search "terminal" (keyword),
a service name and a project all return the expected row; empty state explains why.

**P2 — scope.** Replace the provider with a `useNodeScope` read/write of `?node=`;
mount `ScopeBar` in `deployments/layout.tsx` and `docker/layout.tsx`; header renders a
chip only when the param is present. Delete the global picker. Acceptance: two tabs with
the same `?node=` show the same data; a page that does not read scope shows no picker.

**P3 — rail.** Pins; tree rewrite (pinned + current expanded, total from the list
envelope, services fetched per project with `parentId isNull`, prefix active); one
`useShellCatalogue` (projects + total) shared by crumbs, tree and palette idle lists;
resize; group label links; `aria-current`; foldable active group (N10); delete the
skeleton and the rail search. Acceptance: at 128 projects the tree never renders more
than 5 pins + the current project; no row is active on a child route (N8).

**P4 — header & mobile.** 48px header; mobile title = last crumb; ancestor overflow
"…" from `md`; sheet with close + palette trigger, 44px rows; sticky section strip with
active scroll; `(app)/layout.tsx` skip link mirror (N11). Acceptance: 320px header has
zero unlabelled icon buttons; the sheet closes by button, overlay and navigation.

**P5 — shell extras.** Focus mode, status popover, `⌘B`/`⌘.` in the shortcut sheet,
`?` guarded against open dialogs (N13). Acceptance: no live region announces on refetch;
`Esc` leaves focus mode and returns focus to the trigger.

## Acceptance criteria

1. Rail, section strip, breadcrumbs, shortcut sheet and palette contain **no hand-written
   route labels**: a renamed route changes all five or none.
2. Requesting any dashboard page issues **one** projects list query from the shell, not
   three (breadcrumb, palette, tree).
3. The node scope is visible only on routes that consume it, survives reload, and is
   shareable by URL.
4. At 375px the header has no control without a text or accessible name; the rail sheet
   has a ≥44px close control and 44px rows.
5. The active rail link carries `aria-current="page"`; the page has exactly one `<main>`
   and one `<nav aria-label="Main">`.
6. With 100+ projects the tree renders pins + current only, and its count equals the API
   total, not the loaded page length.

## Open questions

- Does the standard list envelope expose `total`? If not, `meta.total` is an API change;
  until it lands the count reads "100+" rather than a false total.
- Should pins live per user (localStorage) or per membership (server) so they follow an
  operator across devices? Local first; server when slice 45 defines preferences.
- Slice 25 may collapse `docker/*` under a runtime section. If so, `sections.ts` is the
  only file that changes — the shell must not encode the group's URL prefix twice.
