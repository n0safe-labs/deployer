# 22 — Every filter, search and sort

## 1. Scope & method

Enumerated every control in `apps/web/src` that narrows, orders or pages rows, and
asked of each: where its state lives, whether it reaches the API, whether it
survives a reload and a pasted link, whether the count and empty state reflect it,
and how it is cleared. Counts from the tree (tests excluded):

| Measure | Count |
|---|---|
| Files with a control whose explicit name is `Search…`/`Filter…`/`Sort…` | 21 |
| Such controls | 45 |
| Raw `<select>` elements (4 are not filters: file path, 3 node-config fields) | 29 → **25 filters** |
| `placeholder="Search…”` / `"Filter…”` inputs | 21 |
| `useSafeQueryParamStatesFromZod` call sites (11 files) | 12 |
| Hand-rolled URL writers (`router.replace` + `URLSearchParams`) | 1 (analytics) |
| Filter state in `useState` | 14 surfaces |
| Filter state in localStorage | 2 (deployments view, images saved view) |
| Filter state in React context | 1 (node scope) |
| Surfaces with **no** search/filter/sort control at all | 4 (Network DNS, Delivery, Roles, Secrets) |

The table below is the enumeration: **28 surfaces, 82 controls**. Anything already
settled in `wave-3/REWORK.md §2.1`, `wave-3/05-navigation-ia.md` (N4, N5) and
`wave-3/40-fleet-scale.md §1–3` is cited, not re-proposed.

## 2. Current state, element by element

State: **URL** = `useSafeQueryParamStatesFromZod`; **LS** = localStorage;
**CTX** = React context; **US** = `useState`. "API?" = does the value leave the
browser.

| # | Surface | Controls | State | API? | Reload | Share | Count / empty | Clear |
|---|---|---|---|---|---|---|---|---|
| 1 | ⌘K palette | query, cmdk's own filter | US (`command-palette.tsx:101`) | no — `limit:100` ×2 (`:113,116`) | n/a | no | no total; "Nothing found for “q”" (`:219`) | Esc only |
| 2 | Header search | 1 button | none | — | — | — | — | — |
| 3 | Rail search | 1 button (`DashboardSidebar.tsx:219`) | none | — | — | — | — | — |
| 4 | Rail project tree | filter | US (`SidebarProjectTree.tsx:52`) | no — `limit:50` ×2 (`:57,60`) | no | no | "No project matches “q”" (`:170`) | native ×, no button |
| 5 | Node scope | picker | CTX (`node-context.tsx:38`) | only deployments (`deployments-view.tsx:180`) | **no** | **no** | scope-free | picker → Whole mesh |
| 6 | Deployments | search, status, env, sort, starred, columns | LS (`deployments-view.tsx:120`) | no — `filterDeployments`/`sortDeployments` over `WINDOW=100` (`:99,213-231`) | yes | **no** | "Showing N matching of the first 100" (`:467`); empty = "No deployments yet" (`:403`) | Clear filters (`:571`) |
| 7 | Projects | search, sort | US (`projects-view.tsx:112-113`) | no — `matchesProjectQuery`/`sortProjects` (`:135-140`) | no | no | "N of M" (`:329`); filtered pair (`:334`) | search only |
| 8 | Project → Services | search, switch | US (`services-view.tsx:130-131`) | no (`:143-157`) | no | no | "N of M shown" (`:319`) | Clear filters (`:359`) |
| 9 | Services index | search, project, switch | US (`services-view.tsx:68-70`) | no (`:100-113`) | no | no | `FilteredEmptyState` (`:314`) | Clear filters (`:302`) |
| 10 | Service · Output | container, search | US (`service-output-tab.tsx:329`) | no | no | no | line count | native × |
| 11 | Service · Events | search, source, replica | US (`:422,426,442`) | no | no | no | — | Clear (`:405`) |
| 12 | Replica sidebar | filter | US (`replica-sidebar.tsx:44`) | no | no | no | "M of N" | clear selection |
| 13 | Service env editor | search keys | US (`env-editor-toolbar.tsx:85`) | no | no | no | — | none |
| 14 | Containers | q, view, status, env, ownership, sortBy, dir, page, size | **URL** (`container-list.model.ts:6-20`) | no — filters the SSE snapshot | yes | yes | `FilteredEmptyState` (`containers-table.tsx:120`) | Clear filters |
| 15 | Images | q, view, sortBy, dir | **URL + LS** (`docker-operations-controls.tsx:23-32`) | no | yes | **overwritten** | "N of M" (`images-view.tsx:312`); filtered pair (`:227`) | Clear (`:233`) |
| 16 | Volumes | q, view, sortBy, dir, page, size | URL (`volumes-view.tsx:36-43`) | no | yes | yes | "N of M volumes" (`:233`) | Clear (`:262`) |
| 17 | Networks | q, view, sortBy, dir, page, size | URL (`networks-view.tsx:31-38`) | no | yes | yes | "N of M" (`:225`) | Clear |
| 18 | Docker logs | container, q | US (`logs-workspace.tsx:46-47`) | no | no | no | "N matches in M lines" (`logs-toolbar.tsx:99`) | Eraser |
| 19 | Docker activity | q, kind, severity, status | URL (`activity-view.tsx:32`) | no — filters history+live buffer | yes | yes | "N of M events" (`:74`) | none (no clear-all) |
| 20 | Image security results | search, severity, scanner, sort | US (`security-results-pane.tsx:166-214`) | no | no | no | — | none |
| 21 | Image security logs | tool, stage, event | US (`security-logs-pane.tsx:147-182`) | no | no | no | — | none |
| 22 | Nodes | presence segmented | US (`nodes-view.tsx:114`) | no — `matchesFilter` (`:248`) | no | no | count per segment (`:240-244`) | press All |
| 23 | Inbox | state, type | URL (`inbox-view.tsx:86`) | state yes, type no (`:92-99`) | yes | yes | badge from `bff.attention` | segmented |
| 24 | Audit | action, actor, target, limit | US (`audit-view.tsx:80-83`) | **yes** — exact match | no | no | "N+" (`:226`); filtered pair (`:390`) | Clear (filtered pair) |
| 25 | Network DNS | — | — | — | — | — | no count at all (`dns-view.tsx:34-64`) | — |
| 26 | Cloudflare records | zone, type, q, page | URL (`records-tab.tsx:95`) | **yes** — name/type SQL | yes | yes | server `total` (`:120`) | zone→blank |
| 27 | Users | q, role, status, view, page | URL (`users-view.tsx:63`) | **yes** (submit-only q) | yes | yes | server total | × clears |
| 28 | Analytics | range, compare | **URL, hand-rolled** (`analytics-view-client.tsx:60-82`) | yes | yes | yes | — | none |

**Client-side over a bounded window** (not merely "client-side"): 6, 7, 8, 9, 14,
15, 16, 17, 19. Of those, 14–17 and 19 are legitimate per `40-fleet-scale.md §1`
(inventory over an authoritative snapshot); 6–9 are the defect that slice already
named, filtering 100 rows and printing a count that is a property of the window.

## 3. Target specification

### 3.1 One grammar

One key set, one meaning, for every list, taken from `40-fleet-scale.md §1` and
extended only where this slice found a gap:

```
?q= &status= &env= &project= &service= &node= &group= &sort= &page= &view= &sel=
?from= &to=            (ledgers only: audit, activity, deployments)
```

`q` is the only free text; every other key is an enum or an id; absent means
"unfiltered"; `sort` is `<key>` or `<key>.desc` (one key, not two controls);
`page` is 1-based; `from`/`to` are inclusive ISO dates. `sel` is a selection, not
a filter (23 owns it).

### 3.2 One URL owner

`useListQuery(schema)` — a thin wrapper over `useSafeQueryParamStatesFromZod`
that also exposes `{ activeCount, clearAll, toView }`. Every list gets a zod
schema module under `_models/`, exactly as `container-list.model.ts:6` and
`users-query.ts:10` already do. Four owners must be rewritten: `deployments`
(LS → URL), `projects`/`services`/`project services` (US → URL), `nodes`
(US → URL), `analytics` (`router.replace` → the wrapper). No page reads
`useSearchParams` directly after this slice.

### 3.3 What may stay out of the URL

| Value | Where | Why |
|---|---|---|
| Favourites (starred ids) | LS per user | a preference, not a view (`40 §3`) |
| Visible columns | LS per user | display, not filter |
| Node scope | **URL `?node=`** + a bar under the header | `REWORK §2.1`: scope is never a context |
| Saved-view *old* selection (images) | **deleted** | it overwrites the link's `?view=` |

### 3.4 Saved views — the `?view=` map

A saved view is a named filter map, never a page (`40 §2`); `view` is a slug
resolved by a per-list module:

| List | Slugs | Params behind the slug |
|---|---|---|
| Deployments | `failed-7d`, `mine`, `prod` | `status=failed&from=-7d`, `service=@mine`, `env=production` |
| Services | `switched-off`, `no-run` | `status=inactive`, `lastRun=none` |
| Containers | `orphans`, `unhealthy` | `ownership=orphan`, `view=failed` |
| Images | `failed`, `popular` | `minFailed=1`, `minUses=2` — replaces the invented enum at `filter-config.ts:21-25` |
| Audit | `role-changes`, `last-24h` | `action=role-*`, `from=-24h` |

Max 3 pinned per list, each a chip; an unknown slug renders "view not found" with
the plain filters, never an empty list; one slug, one param set, for every user.

### 3.5 The filter bar anatomy

One row, above the table, in this order — and only this order:

1. `q` field (300 ms debounce; `placeholder` names the fields searched).
2. Facet selects from the server's facet list, never from the loaded rows.
3. `sort` as one control (key + direction in one popover).
4. Saved-view picker + up to 3 pinned chips.
5. `Clear all` (only when `activeCount > 0`), plus a removable chip per active key.

Below the bar: `1–20 of 1 284` from `meta.total`, then the table. Empty states are
one pair, everywhere: `EmptyState` ("nothing exists — here is how to create one")
and `FilteredEmptyState` ("nothing matches *these* filters — Clear all"). Never
"none exist" for "none match".

### 3.6 Keep / rewrite / merge / delete

| Decision | Elements |
|---|---|
| **Keep** | containers/volumes/networks/images/activity/cloudflare/users URL state (the model); ⌘K as the only text search; audit server-side exact filters; inbox `?state=&type=` |
| **Rewrite** | deployments, projects, project services, services, nodes → `useListQuery` + server filters; analytics → the wrapper; audit → add `q` + `from`/`to`, drop `limit` (page size) |
| **Merge** | node scope picker → the `?node=` ScopeBar (27/31 own it); two log viewers → `LogConsole`; `Starred` + status facet → one `view=starred`; containers `view` + `status` facet → one facet |
| **Delete** | rail search button, tree filter (N4); deployments LS view state (`persisted-state.ts:190` filter half); `DockerSavedViewSelect`'s localStorage replay; every `useState` filter in rows 8, 9, 22, 24 |

## 4. Defect ledger

| # | Sev | Defect | Evidence | Consequence |
|---|---|---|---|---|
| F1 | S1 | Deployments filters live in localStorage, per user per browser | `deployments-view.tsx:120`; `deployment-view-state.ts:66` | A teammate cannot be sent a filtered run list; the same URL shows different rows on two machines |
| F2 | S1 | A shared images link is overwritten on mount by the browser's last saved view | `docker-operations-controls.tsx:23-32` | `?view=failed` pasted to a colleague shows *their* `popular`; the link silently lies |
| F3 | S1 | Deployments/Projects/Services filter and sort **100 rows in the browser** | `deployments-view.tsx:99,213`; `projects-view.tsx:135`; `services-view.tsx:100` | Run 101 does not exist; search "finds nothing" for a run that exists |
| F4 | S1 | Empty state says the fleet is empty when the filter is | `deployments-view.tsx:403` renders "No deployments yet" for `deployments.length===0` regardless of `filters`; `projects-view.tsx:266` | Operator concludes nothing has ever deployed while a filter hides everything |
| F5 | S1 | `?project=` and `?service=` are declared on `/deployments` and never read | `deployments/route.info.ts:10-12` vs `deployments-view.tsx:190` (only `deploymentId`) | Every "open in context" link built by `deploymentDetailsHref` loses its scope; the trail and the table disagree |
| F6 | S1 | Node scope is React context, not URL; the picker also hides on a one-node mesh (`node-scope-picker.tsx:70`) | `node-context.tsx:38`; `node-scope-picker.tsx:70-90` | Reload resets to mesh; no link can point at one node; only deployments reads it, so Docker warns instead (`docker-node-context.tsx:66`) |
| F7 | S2 | Palette search double-filters: `fuzzyMatch` then cmdk's own scorer | `command-palette.tsx:150,87`; `fuzzy.ts:2` | A hit found on `keywords`/`hint` can be filtered straight back out; the comment at `:85-90` is a workaround, not a fix |
| F8 | S2 | Palette searches the first 100 projects + 100 services only | `command-palette.tsx:113,116` | Project 101 is unreachable from the keyboard (N4) |
| F9 | S2 | Two entry points for one search | `layout.tsx:91` (`SearchTrigger`) and `DashboardSidebar.tsx:219` | Two "Search…" affordances on one screen; neither is the field it looks like |
| F10 | S2 | Audit filters are `useState` despite the audit being a ledger | `audit-view.tsx:80-83` | Cannot share "the role changes last week"; reload loses them |
| F11 | S2 | Audit has no `q`, no `from`/`to`; matching is exact-only | `audit-view.tsx:262-320`; `audit-filter.ts:1-9` | Investigating an incident needs the exact action slug and actor UUID; you cannot ask "what happened between 14:00 and 15:00" |
| F12 | S2 | No clear-all on activity, images security, env editor, dependencies, analytics; projects clears search only while the header keeps a filtered count | `activity-toolbar.tsx:130-190`; `security-results-pane.tsx`; `projects-view.tsx:334-341` | Four filters, four separate resets the operator must remember; projects still reads "N of M" after Clear |
| F13 | S2 | Sorting is done in the browser over a window | `deployments-view.tsx:220`; `projects-view.tsx:135` | "Sort by last deploy" orders 100 projects by data that is itself windowed (`projects-view.tsx:94`) |
| F14 | S2 | `Clear filters` on deployments also resets sort | `deployments-view.tsx:346-348` sets `DEPLOYMENT_VIEW_DEFAULTS.filters` | Clearing a status filter silently reorders the table |
| F15 | S3 | Two controls for one fact: containers quick-view vs status facet; images `view=failed` vs `sortBy=failed` | `containers-toolbar.tsx:70`; `filter-config.ts:21-32` | Two paths to overlapping results; the second looks like a sort but is a filter |
| F16 | S3 | Service Logs `tab` and replica/source filters are `useState`, though the target says `?source=&replicaId=` | `logs-view.tsx:47`; `service-events-tab.tsx:426,442` | A pasted log view loses the replica you were reading (REWORK §2.2 row "Service logs") |
| F17 | S3 | Network DNS prints no count and offers no filter | `dns-view.tsx:34-64` | On a 40-lane mesh you cannot answer "which record is failing" without reading the whole table |
| F18 | S3 | Two owners for URL state: `useSafeQueryParamStatesFromZod` everywhere and raw `router.replace` in analytics | `analytics-view-client.tsx:64-82` | Back/forward, debounce and zod defaults behave differently on one page |

## 5. New features & actions

| # | Capability | Surface | Data need | Effort |
|---|---|---|---|---|
| 1 | `useListQuery(schema)` + `ActiveFilterChips` | every list header | none — wraps the existing hook, adds `clearAll`/`activeCount`/`toView` | S |
| 2 | Saved-view registry per list (`?view=` slug → params) | 5 lists, 3 pins each | none now; `saved_views` row later | S |
| 3 | Server facet counts (`{key, count}` per facet) | deployments, services, audit, activity | `list.facets { filters }` on the same contract that returns `meta.total` | M |
| 4 | Audit `q` + `from`/`to` (inclusive, server-timed) | `/operations?tab=audit` | `audit.list` gains `q` (action/actor/target ILIKE) and a time range; export reuses the same payload (`audit-view.tsx:104`) | S |
| 5 | ⌘K server search replacing the two 100-row loads | palette | `search { q, kinds[], limit }` (40 §4 #7) | M |

## 6. Acceptance criteria & cross-slice notes

1. `grep -r "usePersistedViewState" apps/web/src` finds only favourites/columns;
   no filter value is read from localStorage.
2. A list URL pasted into a fresh profile reproduces rows, order, page and saved
   view — proven for `/deployments`, `/docker/images`, `/services`, `/users`.
3. `?project=`/`?service=` on `/deployments` narrow the list, and the header count
   equals `meta.total` for that filter.
4. `/deployments?status=failed` returns a run older than the newest 100 and the
   header reads `1–20 of N` with `N` from the server.
5. For every list, filtering to zero renders `FilteredEmptyState` with a working
   `Clear all`, never the "nothing exists" state.
6. No surface has two entry points to one search; `Clear all` resets every active
   key; no page filters twice (the palette uses cmdk's filter **or** `fuzzyMatch`).

Cross-slice: 21 owns table chrome and column sort affordances — this slice owns
what the sort writes into the URL. 27/31 own the ScopeBar; F6 and feature 2's
`?node=` key are requests to them, not a second bar. 40 owns the ledger/inventory
split and the server pipeline; this slice adds only the `from`/`to` keys and the
view registry. 23 owns `sel=` and bulk execution. 02 owns header layout; the
filter bar's position is settled there.
