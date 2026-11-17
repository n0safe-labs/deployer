# 11 — App shell

## Verdict

The shell won wave-2's main fight: one `NAV_GROUPS` feeds rail and palette, active
links carry `aria-current`, keywords match, `/dashboard` ships real `<a>` links
before hydration. What remains is that it behaves like three shells at once.

- **56px and busy.** `layout.tsx` packs `NodeScopePicker`, `HeaderLiveStatus`,
  `AttentionBell` and `SearchTrigger` into one row on every page, while the trail
  repeats the last crumb as the page `<h1>` 40px below (`PageHeader`).
- **Two scope statements.** The header select reads global (N3) though only
  Deployments and Engine consume it; `ScopeLabel` prints a second badge at page tops.
- **Catalogue fetched three times.** `DashboardBreadcrumbs` (`limit:50`),
  `SidebarProjectTree` (`limit:50`) and `command-palette` (`limit:100`) each own a
  project query per navigation — three definitions of "all".

Direction: **the shell is a thin, quiet instrument.** 232px rail, 48px header, one
search entry, one scope statement, one trail that stops where the title starts.

## Target design

Job: answer *where am I*, *how do I get elsewhere*, *what is scoped*, *anything
waiting for me* — without taking a row from the page.

### Desktop — 1440px

```
┌ rail 232 (208–320, drag edge ⇔, ⌘B → 48) ┬ header 48 sticky ─────────────────────────┐
│ ◆ Deployer            ⌘K                  │ ☰ │ Projects › api › web · ⛁ node-b ✕ │ ◔ │ ⌕ │
│                                           ├──────────────────────────────────────────┤
│ PINNED                                    │ Overview  Logs  Deployments  Monitoring   │ ← strip
│  ★ api-web        ★ infra                 ├──────────────────────────────────────────┤
│ PLATFORM                                  │ [node: node-b] ← ScopeBar, consuming      │
│  Command center   Nodes                   │                  pages only, scrolls away  │
│ WORKLOADS                                 │ PageHeader h1 (the trail terminus)        │
│  Projects  Services  Deployments          │   page body                              │
│   ★ api ▾ (current)  web  worker          │                                          │
│     All projects (128) →                  │                                          │
│ NETWORK · NODE ENGINE · SETTINGS          │  each label links to its landing page    │
│  Ingress & edge   Mesh   DNS              │                                          │
│  Docker  Containers  Images  Logs         │                                          │
│  Storage  Events                          │                                          │
│  Account  Users & access  Approvals        │                                          │
│  Audit log  Integrations  This node        │                                          │
│ ◐ Account · admin                   ☾     │                                          │
└───────────────────────────────────────────┴──────────────────────────────────────────┘
```

Density: rows 30px (icon 15px, label 13px/1.25); group labels 11px uppercase
`tracking-[0.14em]`; one hairline above each group; groups stay collapsible when
they hold the current route (`DashboardSidebar.tsx:262-266` disables that); two
nesting levels max. The tree is **5 pins + the current project + its services**,
ending in `All projects (total) →`.

### Mobile — 375px

```
┌ header 56 ─────────────────────────────────┐
│ ☰   Logs · api            ◔ 3    ⌕          │  title = current crumb, never the full trail
├────────────────────────────────────────────┤
│ Overview · Logs · Deploys · Monitoring     │  strip auto-scrolls to active
│ [node-b ×]                                 │  ScopeBar, page-owned, scrolls away
├────────────────────────────────────────────┤
│  content: read + one primary action         │
└────────────────────────────────────────────┘
```

`☰` sheet, `min(20rem, 88vw)`, 44px rows, always a 44px `×` — the vendored sheet
hides it today (`[&>button]:hidden`, `vendor/.../sidebar.tsx:207`). Groups are an
accordion; only the active group opens by default; the palette is a `row` trigger.

### Page organisation

No route moves — slice 25 owns the tree, slice 05 the taxonomy. The shell owns
surfaces: rail + pins + current project; trail (last 2 ancestors); section strip;
ScopeBar (deployments, docker, nodes capacity); palette, bell, focus mode.

| Component | Action |
|---|---|
| `navigation.ts` | keep; add `group.url` so the label links to its landing page |
| `shell/sections.ts` | **new**; rail groups, strip items, crumb labels, shortcuts read it |
| `DashboardSidebar.tsx` | pins, group-label links, drop search block, foldable active group |
| `SidebarProjectTree.tsx` | pins + current + total; prefix active; services only when open |
| `useShellCatalogue` | **new**; one query shared by trail, tree, palette idle |
| `command-palette.tsx` | actions group, server search, per-kind recents, result count |
| `NodeScopePicker` → `ScopeBar` | leave the header; read/write `?node=`; `node-context.tsx` deleted |
| `DashboardBreadcrumbs.tsx` | ancestors only; its project query folds into `useShellCatalogue` |
| `HeaderLiveStatus.tsx` | drop `role="status"`/`aria-atomic`; announce tone changes |
| `DashboardSidebarSkeleton.tsx` | delete |
| `FocusMode` | **new**; ⌘. in, Esc out |

## What the shell may never do

1. **No fake scope.** A scope control renders only where query keys consume it; the
   value lives in `?node=`. An ignoring page shows no picker, no badge.
2. **No duplicate counts.** One query key per number; a capped page prints `100+`,
   never a false total.
3. **No blocking reads.** Nothing above `children` awaits; real links paint first.
4. **No second vocabulary.** Labels, shortcuts and crumbs come from the route model
   — no `pathLabels`, no literal `SHORTCUT_ROWS`, no settings tab list.
5. **No third search entry.** Header trigger + ⌘K only.
6. **No unnamed icon-only control**, no live region that fires on refetch.
7. **No chrome that outlives its job.** Focus mode hides rail and header, never the
   scope chip or the bell count.

## Destructive actions

| Delete | Evidence | Why | Prerequisite |
|---|---|---|---|
| `NodeScopePicker` in the header + `ScopeLabel` badge | `layout.tsx:113`; `ScopeLabel.tsx`; N3 | two scope statements, neither global | `ScopeBar` in both honouring layouts |
| `NodeScopeProvider` / `node-context.tsx` | `domains/node/node-context.tsx` | scope resets on refresh; links unshareable | migrate 2 consumers at once |
| rail search button + tree filter input | `DashboardSidebar.tsx:200-228`; `SidebarProjectTree.tsx:107-131` | two mini-searches beside the real one | sheet keeps a `row` trigger; pins replace the filter |
| `DashboardSidebarSkeleton.tsx` + export | N16 | dead rail, old vocabulary | none; the shell is the fallback |
| `pathLabels`, `SHORTCUT_ROWS`, `GO_TO_BINDINGS` | `breadcrumbs-model.ts`; `keyboard-shortcuts.tsx:24-40` | fourth naming authority; stale names | `sections.ts` owns both |
| header copy of the page title | trail last crumb vs `PageHeader` h1 | same string twice | every page has an h1 |
| `role="status" aria-atomic` on the chip | `HeaderLiveStatus.tsx:66-68`; A10 | re-announces the fleet on refetch | tone-change announcement ships with it |

## New features & actions (5–8)

| # | Capability | Value | Surface | Data / API | Effort | Depends on |
|---|---|---|---|---|---|---|
| 1 | **Action palette** | one field: pages, entities, shell actions | ⌘K | server search (`limit:8`/kind, 2+ chars); per-kind recents; actions: New project (`?new=1`), theme, rail, focus, copy link, refresh, shortcuts, sign out | L | slice 23 registry |
| 2 | **Pins (max 5)** | the 3 projects an operator lives in, one click | rail top + palette | `deployer.shell.pins` `{kind,id}`; labels resolved, unresolved pruned | S | #1 resolver |
| 3 | **URL node scope + ScopeBar** | shareable, reload-safe scope; no lying header | Deployments, Engine, Nodes capacity | `?node=`; existing node list; last-used only orders options | M | consumers migrated |
| 4 | **Focus mode** (⌘. / Esc) | logs without chrome | global | session state; 32px strip + exit pill | S | — |
| 5 | **Rail resize + collapse** | buy width in logs | rail edge, ⌘B | `deployer.shell.railWidth` 208–320; separator arrow keys | S | — |
| 6 | **One shell catalogue** | one query, one total | shell | `useShellCatalogue` + envelope `total` | S | `total` in envelope (else `100+`) |
| 7 | **Status popover** | reachability with a next step | header chip | `useClusterSnapshot` + query state; link to Cluster | S | A10 fix |
| 8 | **Trail-derived titles** | tab, history, AT say where you are | header + `generateMetadata` | `sections.ts` trail | S | A2 |

## Implementation plan

**P0 — one model.** `shell/sections.ts`; derive rail groups, strip, crumb labels,
shortcut rows, metadata. Delete `pathLabels`, `SHORTCUT_ROWS`, `GO_TO_BINDINGS`,
`SettingsNav`. Check: every rail item appears once; no label repeats in a group.

**P1 — one catalogue.** `useShellCatalogue` shared by trail, tree, palette idle.
Delete the two `limit:50` queries and the palette's `limit:100`. Check: one
projects request per dashboard navigation.

**P2 — rail.** Pins; tree = 5 pins + current + services of open projects +
`All projects (total)`; group label as link; drop search block and tree filter;
foldable active group; 30px rows. Check: at 128 projects the tree renders ≤7 rows.

**P3 — header & scope.** 48px header; trail = ancestors only, `…` overflow from
`md`; read-only chip only when `?node=` is set; `ScopeBar` in
`deployments/layout.tsx`, `docker/layout.tsx`, nodes capacity; delete picker,
provider and page badges. Check: same `?node=` in two tabs shows the same data.

**P4 — palette.** Actions group; debounced server search; per-kind recents;
`aria-live` count; guard `?` while any `[role="dialog"]` is open. Check:
"terminal", a service name, a project and "focus" all resolve.

**P5 — mobile & focus.** Unhide or add the sheet close; 44px rows; palette `row`
trigger; mobile title = current crumb. Focus mode with ⌘., Esc exit, focus back on
the trigger. Check: 320px header has no unnamed control.

## Acceptance criteria

1. `grep -r "limit: 50\|limit: 100" components/dashboard` returns nothing; one
   projects query per dashboard navigation.
2. `grep -rn "pathLabels\|SHORTCUT_ROWS\|NodeScopePicker\|ScopeLabel" src` returns
   nothing after P3.
3. Selecting a node writes `?node=`; reload and a pasted link show the same data,
   and pages that ignore scope render no scope control.
4. Rail, strip, crumbs, shortcuts and palette contain no hand-written labels: a
   renamed route changes all five or none.
5. `⌘.` enters focus mode, `Esc` exits and returns focus to the trigger; the bell
   and scope chip stay visible; no live region fires on background refetch.
6. 375px: zero unnamed header controls; the sheet has a ≥44px close and closes by
   button, overlay and navigation; with 100+ projects the tree shows pins + current
   only and prints `100+` or the envelope total.

## Cross-slice notes

Slice 05 owns the group taxonomy; a rename must touch only `sections.ts` — the rail
never encodes a URL prefix twice. Slice 10 owns mobile reading; this slice
guarantees only that chrome costs 56px and never covers content. The palette's
action registry is the shell's half of slice 23: shell-only actions ship first.
