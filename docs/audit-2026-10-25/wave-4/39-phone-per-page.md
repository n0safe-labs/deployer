# 39 — Phone, per page

> Wave 3 decided the phone is a pager: nine jobs it must serve, eleven routes it
> must refuse, five card families, one sheet contract. This slice walks all 36
> destinations below 768 px and finds the boundary does not exist — **zero routes
> refuse**, five lists have a card projection, and the shell is a 56 px sticky
> header over an `h-dvh` body with a 24–36 px control language.

## 1. Scope & method

Every screen in `apps/web/src/app`: 63 `page.tsx`, 3 `route.ts`, 30 `layout.tsx`.
Excluded 2 OAuth callbacks, 1 `(dev)`, 1 `(internal)`, and `/` (pure redirect,
`page.tsx:9-12`); parameterised families and the 12 admin-provider screens collapse
by prefix → **36 destinations**, all in 2.2. Read at 375×667 and 320×568.

| Fact | Count | Where |
|---|---|---|
| Table importers / `<Table>` sites / `overflow-x-auto` wrappers | 41 / 39 / 33 | `apps/web/src`, 27 files |
| Card projections below `md` | 5 | containers, volumes, networks, members, analytics bars |
| Dialogs / `max-h-[90dvh]` / `max-h-[90vh]` | 57 / 11 / 2 | 49 files import `dialog` |
| `96dvw` or `92vw` dialogs | 5 | docker detail modals |
| `RequiresDesktop` / `--tap-min` or `pointer: coarse` / `export const viewport` | **0 / 0 / 0** | nowhere; `globals.css` is 491 lines |
| `hidden sm:*` masks / `md:hidden` swaps / `title=` attributes | 6 / 5 / 263 | `apps/web/src` |

## 2. Current state, element by element

### 2.1 The shell at 375

`body` is `flex h-dvh w-dvw` (`apps/web/src/app/layout.tsx:113`); the dashboard
scrolls an inner `overflow-y-auto` `<main>` (`dashboard/layout.tsx:96`) inside
that frozen body, so the URL bar never collapses and pull-to-refresh gives way to
inner scroll. `env(safe-area-inset-*)` appears 0 times in the tree.

The header is `sticky top-0 h-14` (`dashboard/layout.tsx:78`) holding trigger,
separator, breadcrumbs, node picker, status pill, bell and a `max-w-64` search —
~230 px of chrome at 375, none hidden below `sm` except the word "Mesh" and the
status label (`node-scope-picker.tsx:72`, `HeaderLiveStatus.tsx:81`). The rail
is a real `<Sheet>` (`sidebar.tsx:198-223`) but `[&>button]:hidden` removes its
close button (`:205`) and it is `h-full` right-side `w-3/4` with no footer. The
manifest is still the template's: "Next.js NestJS Turborepo Template", "NestJS
App", `start_url: "/"`, one shortcut "Home"
(`apps/web/public/site.webmanifest:2-4,38`).

### 2.2 Every route

Touch column: `32/28` = default button 32 px, icon 28 px; `row 40` = list row
`px-4 py-2.5`.

| Route | What renders at <768 px | Touch | Verdict |
|---|---|---|---|
| `/dashboard` | one column: verdict sentence, queue rows, changed feed, vitals; env badge hidden (`changed-feed.tsx:55`) | 28 | works |
| `/operations` | card list `ul/li` (`inbox-view.tsx:330`), review opens a `Dialog` keyed by `useState` (`:344`) | 28 | degrades |
| `/operations/audit` | `DataTableShell`, 5 columns, focusable scroll region | 28 | degrades |
| `/operations/delivery` | channel cards + dialog | 28 | works |
| `/nodes` | 8-column table only (`nodes-table.tsx:111-118`) | row 40 | breaks |
| `/nodes/[nodeId]` | 5 tabs in a 36 px strip, last two off-screen (`node-detail-view.tsx:218-229`) | 32/28 | degrades |
| `/network` | card grids, `xl:grid-cols-3` → 1 | 32 | works |
| `/network/dns` | 4-column records table (`dns-records-table.tsx:34`), `90dvh` dialogs | 32 | degrades |
| `/projects` | 6-column table only (`projects-view.tsx:345`) | 32 | breaks |
| `/projects/[id]` | fact line + cards | 32 | works |
| `/projects/[id]/environments` | table (`EnvironmentsTable.tsx:68`); compare is a 5-col matrix | 32 | breaks |
| `/projects/[id]/environments/[envId]` | editor sections, 1-col base, sticky save bar | 32 | degrades |
| `/projects/[id]/services` | 5-column table only | 32 | breaks |
| `/projects/[id]/services/[s]` | masthead + cards + run strip | 32 | degrades |
| `…/[s]/logs` | two 60–72 vh panes, replica rail `max-h-[60vh]` (`replica-sidebar.tsx:66`) | 32 | degrades |
| `…/[s]/configuration/*` | forms, 1-col base, subnav in a scroller | 32 | degrades (should refuse) |
| `/projects/[id]/settings` | section list + forms | 32 | degrades |
| `/projects/[id]/team` | cards `md:hidden` (`MembersTable.tsx:103`) + role matrix | 32 | works |
| `/services` | 5-column table + filter row (`services-view.tsx:319`) | 32 | breaks |
| `/deployments` | 10-column table, double wrapper (`deployments-table.tsx:91` + `table.tsx:24`), run detail in a `Dialog` | row 40 | breaks |
| `/analytics` | charts `hidden md:block`, `<details>` fallback (`deployment-activity-card.tsx:289,344`) | 32 | works |
| `/docker` | five bands, embedded tables (`docker-view.tsx:256`) | 32 | degrades |
| `/docker/containers` | cards `md:hidden` + 65dvh table (`containers-table.tsx:135,182`) | 32 | works |
| `/docker/images` | vendored `DataTable`, capped `calc(100vh-27rem)` = 235 px at 667 (`images-view.tsx:238`) | 32 | breaks |
| `/docker/storage` | volume/network cards + tables | 32 | works |
| `/docker/logs` | `h-[60vh]` reader (`logs-viewer.tsx:49`), toolbar wraps to 3–4 rows | 28/32 | degrades |
| `/docker/activity` | 70vh scroll table (`activity-table.tsx:41`) | row 40 | breaks |
| `/settings`, `/settings/account` | card grid + stacked form sections, 1-col below `md` | 32 | works |
| `/settings/{users,roles}` | `DataTableShell` + role matrix (`role-matrix.tsx:52`) | 32 | breaks |
| `/settings/{secrets,node,webhooks}` | 5–6 column tables (`secrets-view.tsx:264`, `webhooks-view.tsx:369`) | 32 | breaks |
| `/admin/providers/**` | `90dvh` dialogs, provider tables | 32 | degrades |
| public screens (`/auth/{signin,reset,verify,error}`, `/invite`, `/device`, `/manage/web-app`) | centred `max-w-md` cards (`signin/page.tsx:220`) | 32 | works |
| `/setup` | `min-h-screen` steps (`setup/page.tsx:38`) | 32 | degrades |
| `not-found` | centred block, `flex-wrap` links | 32 | works |

**10 breaks, 13 degrade, 13 work, 0 refuse** (36 destinations; two rows cover
several screens). Three of the ten breaks are routes wave 3 already refused —
each still mounts its editor and lets a sideways scroll become a wrong tap.

### 2.3 Primitives at 375

| Primitive | Measured | Consequence |
|---|---|---|
| `Button` / `TabsList` / `SectionNav` | `h-8`/`h-7`/`h-6`, icons 32/28/24/36 (`button.tsx:33-37`); 36 px strips (`tabs.tsx:24`, `SectionNav.tsx:60`) | nothing reaches 44 px |
| `Input` / `Select` / `Checkbox` | `h-8` at 14 px text (`input.tsx:11`); checkbox `size-4` + 40×32 pseudo-hit (`checkbox.tsx:17`) | iOS zooms on focus and never returns |
| `Table` | always `overflow-x-auto` (`table.tsx:24`), cell `nowrap` (`:103`) | clipped, unfocusable columns |
| `DialogContent` / `SheetContent` | base dialog is a `100dvh-1rem` bottom sheet (`dialog.tsx:63`); sheet is right `w-3/4 h-full`, no footer or safe area (`sheet.tsx:58`) | base right, 13 overrides break it; detail sheets unreachable by thumb |

## 3. Target specification

### 3.1 One refusal branch

`RequiresDesktop` enters `PageFrame` with a `minWidth` prop, server-rendered
below 1024 px: title, one reason sentence, full URL, copy button, **no** form,
table or mutation. Marks: `…/configuration/*`, `/projects/[id]/settings`,
`/projects/[id]/environments/[envId]`,
`/settings/{users,roles,secrets,node,integrations}`, DNS edit, image
pull/tag/push, `/setup?step=`. Read-only views stay — a phone may read a
fingerprint, not rotate a secret.

### 3.2 The four on-call surfaces

| Surface | Anatomy below `md` | Must not render |
|---|---|---|
| Queue | header sentence + 4 chip filters; card: kind lamp, subject · env, age, one verb, `⋮`; provenance note collapses to an info icon | table, bulk bar, 6 header buttons |
| Run | route-backed sheet `h-dvh`: sticky header (service · env · status · duration), one verdict sentence, vertical timeline, 44 px Retry/Rollback footer | the 10-column row as detail |
| Node | 3 tabs with the active one scrolled into view; capacity as `ceiling − committed` rows | 5 tabs, "Swarm resources" table |
| Container | route replaces the modal; facts, log mode, actions in the footer sheet | the 13-tab `96dvw × 85dvh` dialog |

### 3.3 Card families, declared per route

An explicit prop, never a column-count heuristic. **A (entity)** — nodes,
projects, services, users, images, webhooks: name link, status, ≤3 facts, one
action, `⋮`. **B (journal)** — deployments, audit, activity, approvals: verb +
target, env/started/actor, detail in the sheet. **C (inspector)** — role matrix,
node capacity, image layers, container processes: a labelled focusable scroll
region with sticky first column and edge fade, inside the sheet.
**E (chart)** — analytics is already correct; reuse its `<details>` fallback.

### 3.4 Sheets and route-backed decisions

One overlay level, every detail a URL: `?approval=`, `?deployment=`,
`?container=`, `?file=`, `?event=`. Today `reviewId` is `useState`
(`inbox-view.tsx:344`), so a shared approval link cannot be reproduced and back
closes nothing; the run panel and four docker modals share the shape. Contract:
`h-dvh` below `md`, sticky header, `min-h-0 flex-1 overflow-y-auto
overscroll-contain` body, sticky footer padded with `env(safe-area-inset-bottom)`,
44 px close.

### 3.5 Log reader

One `LogConsole`, two modes. Phone: newest at bottom, follow on, level filter as
one chip row, ≤2 toolbar rows at 375 (container + search; the rest in `⋮`),
`calc(100dvh-…)` not `60vh`, tap-select-copy, no font stepper or stream badges.
It replaces `logs-viewer.tsx:49`, `service-output-tab.tsx:424` and
`service-events-tab.tsx:508`.

## 4. Defect ledger

| # | Defect | Evidence | Consequence |
|---|---|---|---|
| 1 | Horizontal scroll as the read strategy | `table.tsx:24,103`; 33 wrappers; 14 routes render their primary list as a table with no card projection (audit, nodes, node detail, DNS, projects, environments, nested services, services, deployments, docker, images, activity, users/roles, secrets/webhooks) | columns 4–10 invisible and unfocusable; the double wrapper makes the sticky header stick to the wrong scroller (`deployments-table.tsx:91,93`) |
| 2 | Dialogs taller than the viewport | 11 × `max-h-[90dvh]`, 2 × `max-h-[90vh]` (`env-editor-toolbar.tsx:186`), `container-file-dialogs.tsx:149` | keyboard open → save buttons below the fold; `vh` does not shrink |
| 3 | `96dvw` modals | `container-detail-modal-content.tsx:130`, `docker-image-detail-modal.tsx:154`, `docker-network-detail-modal.tsx:81`, `docker-volume-detail-modal.tsx:74` | 32 px gutter at 375, none at 320 |
| 4 | No `RequiresDesktop` anywhere | 0 matches tree-wide | phone mounts config form, role matrix, secret rotation, DNS editor; a mistap writes |
| 5 | Tap targets under 44 px | `button.tsx:33-37`, `input.tsx:11`, `tabs.tsx:24`, `select.tsx:123`; `inbox-item-row.tsx:107,129` uses `sm`/`icon-sm` on approve/deny | the decision surface is the smallest control on the page |
| 6 | Sticky chrome eats the fold | `dashboard/layout.tsx:78` (56 px) + page header + `SectionNav` + `form-save-bar.tsx:39` | at 568 px a form shows ~3 content rows between two bands |
| 7 | Environment hidden on phone | `changed-feed.tsx:55-57` plus 5 other `hidden sm:*` | two identical service names stop being distinguishable |
| 8 | Manifest still the template's | `site.webmanifest:2-4` | installed app named "NestJS App", starts on a redirect, only shortcut "Home" |
| 9 | No viewport declaration, 14 px fields | 0 `export const viewport`; `layout.tsx:113` `w-dvw`; `input.tsx:11` | no `viewport-fit=cover`/`resizes-content`; phantom 15 px scrollbar; first focus zooms the page |
| 10 | Hover-only information | 263 `title=`; 6 tooltips; `images/columns.tsx:149,173` keeps hover-only colour | hints unreachable on touch |
| 11 | Tabs off-screen | `node-detail-view.tsx:218-229`, `docker-section-tabs.tsx:52`, `SectionNav.tsx:47` | active section can sit outside the visible strip, no indicator |
| 12 | Fixed `vh` panes | `logs-viewer.tsx:49`, `activity-table.tsx:41`, `service-output-tab.tsx:424`, `replica-sidebar.tsx:66` | keyboard shrinks the viewport but not the pane |

Absent, counted: 0 long-press or double-tap interactions, 0 hover-revealed row
actions, 0 custom pull-to-refresh, 0 bottom nav.

## 5. New features & actions

| # | Capability | Surface | Data need | Effort |
|---|---|---|---|---|
| 1 | Per-route `phone: works\|cards\|refuse` on route info, consumed by one test that renders each route at 375 and asserts no horizontal overflow | route metadata + CI | none | S |
| 2 | `data-audit="tap"` mode outlining every control under `--tap-min`, toggled from ⌘K | shell | none | XS |
| 3 | Sheet footer registry (`primary`/`secondary`/`destructive`) rendering 44 px with safe-area padding | all route-backed sheets | `ActionDef` | S |
| 4 | Inline evidence on queue cards: last 3 Error lines when `incident.severity=err` | `/operations` | existing log tail | S |

Skipped: mobile-only route tree, bottom tab bar, phone bulk actions — add the
tree only if refusals exceed 12, the bar only if the bell stops being the one tap.

## 6. Acceptance criteria

1. At 375×667 and 320×568 no console route has `scrollWidth > clientWidth`.
2. On a coarse pointer every interactive element is ≥44×44 CSS px, 8 px apart,
   on `/operations`, `/deployments`, `/docker/containers`, `/nodes/[nodeId]`.
3. The 10 breaking routes either render family A/B cards or mount
   `RequiresDesktop`, and no dialog or sheet uses `vw`/`vh` sizing — footers stay
   visible with the keyboard open.
4. Every notifiable subject is a URL (`?approval=`, `?deployment=`,
   `?container=`, `?file=`); back closes the sheet first; the installed app is
   named "Deployer", starts at `/dashboard`, shortcuts Inbox / Deployments / Nodes.
5. Logs open at the newest line, ≤2 toolbar rows at 375, one tap to Error.

## Cross-slice notes

- **13 accessibility + 14 (wave-2 responsive)**: targets, focus rings and
  `pointer: coarse` are one layer in the UI package; never fixed per page.
- **21 tables / 38 extreme data**: card projection and width extremes are one
  decision; family C is the only place horizontal scroll survives.
- **08 states / 27 errors**: the offline band is retryable, the refusal is not —
  different components, different copy.
