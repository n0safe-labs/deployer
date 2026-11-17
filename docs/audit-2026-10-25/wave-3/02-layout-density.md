# 02 — Layout & density

## 1. Modern direction

**One instrument panel, four page templates, one content spine.** Today every
route composes itself: the shell pins every page to 1536px (`dashboard/layout.tsx:105`),
each view picks its own root gap (`space-y-5` / `space-y-6` / `space-y-8`), and five
tab implementations exist. The rework makes layout a **product decision made once**:
a page declares its job; the job selects a template; the template owns header
anatomy, grid, width, rhythm, and collapse behaviour. Views supply slots only.

The visual idea is a fixed instrument cluster over a calm field: one eyebrow + h1 +
at most two status chips + one action cluster, then the page's single decision
(queue, table, workspace, or form). Width is a signal: long tables get the full
canvas, forms get a readable column, prose gets a measure. No page is a component
sampler stacked to the viewport edge.

## 2. Templates and page organisation

### Grid and width contract

12 columns, 24px gutter ≥1024 / 16px below, 4px baseline, all vertical space on a
token. The shell keeps padding only; width becomes a template slot.

| Width | Max | Used by |
|---|---|---|
| `prose` | 40rem / 640 | auth card, confirmations, empty/error text |
| `form` | 55rem / 880 | config, settings forms, environment editor, setup wizard (42rem) |
| `standard` | 75rem / 1200 | analytics, admin lists, settings hub, node detail |
| `wide` | 96rem / 1536 | command center, deployments, docker, logs, fleet |

Rhythm tokens: `--space-page-y` 28/20, `--space-section` 24/16,
`--space-block` 16/12, `--space-row` 40/32, `--space-card-pad` 20/12. One
`PageBody` owns them. Header→tabs = 24, tabs→body = 20, section stack = 24,
instrument tiles = 16. A view never sets a root `space-y-*`.

### The four archetypes

| Template | Job | Pages |
|---|---|---|
| **Overview** | Answer "is it okay / what needs me" in the first viewport | `/dashboard`, `/analytics`, `/docker` |
| **List** | Find, filter, compare, act on many | projects, services, deployments, nodes, containers, images, storage, audit, users, roles, inbox, settings hub, DNS |
| **Detail workspace** | Understand and operate one entity | project, service, node, deployment run, container, image, environment, logs |
| **Form/config** | Change one record safely | service configuration ×4, project settings/team, settings account/node/security/sessions, users/roles/secrets/integrations, setup |

**Shared header** (`PageHeader` v2): optional eyebrow = kind ("Project",
"Service", "Settings"); h1; **≤2** badges; one context line; one action cluster.
One primary action, one secondary, everything else in a `⋯` menu. Breadcrumbs and
"back" belong to the shell, never the page. Tab strips are one `SectionNav`;
sections own header+tabs only when they shell ≥2 sibling routes (slice 50 rule).

- **Overview** — header → status band (one sentence + evidence) → decision queue →
  body `8/4` at `xl` only. The aside is one card; no vitals wall, no second
  fleet count. First viewport is the queue, not metrics.
- **List** — header → optional `StatStrip` (≤5 figures) → one toolbar → table or
  cards, all inside one `Card`. Filter/empty states render inside the table.
  A strip exists only when the list has a fleet-level fact the table cannot show.
- **Detail workspace** — header (identity + status + actions) → tabs → body
  `8/4` at `xl`, stacked at `lg`; `SplitPane` only at `lg` (primary) or `xl`
  (dense aside). Logs/run detail are `wide` and full-bleed inside the card.
- **Form/config** — header → optional section index (sticky rail at `xl`) →
  form column (`form` width), one column; two columns only for paired short
  fields at `lg`, never at `sm`. One sticky footer save bar per page. Below
  1024px the template renders a read-only field summary with an "editing needs a
  wider screen" escape (slice 27), except auth/setup which are phone-first.

### Density modes

`data-density="comfortable|compact"` on `<html>`, persisted like the theme
(30-C7). Comfortable: row 40, control 36, page-y 28, section 24. Compact: row 32,
control 32, page-y 20, section 16, card pad 12. `@media (pointer: coarse)` forces
44px hit targets and comfortable row spacing, and ignores `compact`. Density never
changes the width or the type scale; phones are never compact.

### Responsive transformation

Two split widths only: content splits at `lg` (1024), dense asides at `xl` (1280);
`sm` is typography/spacing only. Below `lg`: header actions move under the title,
tabs scroll with the active tab centred, overview body stacks queue → stream, list
toolbar wraps under the title, split panes become one column with the aside behind
a `<details>` summary. Below `md`, tables of >5 columns render as stacked cards;
the remaining scroll regions get `tabIndex`, a label and an edge fade. No
horizontal page scroll at 320px.

### What violates the templates

| Page / surface | Evidence | Violation | Move |
|---|---|---|---|
| Every route | `dashboard/layout.tsx:105` `max-w-screen-2xl` | One width for tables and 880px forms; measure and density are unlearnable | Shell pads; template selects `wide/standard/form/prose` |
| Command center | `dashboard-view.tsx:178,198` | `space-y-5` + bespoke 7/5 grid with `VitalsPanel` beside the stream | Overview template; queue, then stream; 32 deletes the vitals wall |
| Service workspace | `service-detail-layout-inner.tsx:283` | Hand-rolled breadcrumb, 5 badges, second meta line under the h1 | Shell crumbs; `DetailHeader` with ≤2 badges; deploy facts in the context line |
| Project workspace | `project-detail-layout-inner.tsx:124` | In-page back arrow + `PageHeader` inside the layout | Detail template header; back affordance only via breadcrumbs |
| Analytics | `analytics-view-client.tsx:137,207` | `lg:grid-cols-2` at 1536 gives two ~750px charts | `standard` width, one chart stack; 2-up only ≥1280 with 560 minimum |
| Reachability | `network-view.tsx:68,133` | `xl:grid-cols-3` then `xl:grid-cols-2` for the same page | Detail 8/4; lane table full width; one aside |
| Service config | `general-view.tsx:317,366,436,532` | `sm:grid-cols-2/3` at 640, fields ~700px wide at 1536 | `form` 880, one column; pairs at `lg`; one save bar (wave-1 F-05/F-06) |
| Settings hub / node | `settings-view.tsx:52,64`; `node-view.tsx:41` | `space-y-8` and a 3-up card grid that stretches to 500px cards | `standard`, section token, 2-up max |
| Tab strips | `SectionNav.tsx:43`, `ScopedSectionNav.tsx:31`, `docker-section-tabs.tsx:51` | Three implementations; docker hard-codes tabs and cannot scroll the active one into view | One `SectionNav` taking `href`; route-label table feeds labels |
| Docker chrome | `docker/layout.tsx:23` + `docker-section-header.tsx:21-68` | Header, tabs, scope notice, then page toolbar: three chrome rows before data | Template header/tabs; one toolbar from the page |
| Auth / public / setup | `signin/page.tsx:220`, `setup/page.tsx:39`, `manage/web-app/page.tsx:48`, `invite-view.tsx:146` | Four centred shells at 448/672/672/448 | One `CenteredShell` with `prose`/`form` variants (49 owns the shell) |

## 3. Destructive actions

| Remove | Evidence | Replaced by |
|---|---|---|
| Shell content width (`mx-auto max-w-screen-2xl`) | `dashboard/layout.tsx:105` | `PageBody` width slot per template |
| Per-view root gaps: `space-y-5/6/8` | `dashboard-view.tsx:178`, `projects-view.tsx:213`, `nodes-view.tsx:251`, `analytics:137`, `inbox:157`, `settings-view:52`, `node-view:41`, project/service shells, `docker/layout:23` | One `PageBody` rhythm contract |
| `DockerPageHeader`, `DockerSectionHeader` `HEADERS` map, `DockerSectionTabs` | `docker-page-header.tsx`, `docker-section-header.tsx:21-68`, `docker-section-tabs.tsx` | Template header + `SectionNav` + route labels (D6) |
| `ScopedSectionNav` | `projects/_components/workload/ScopedSectionNav.tsx:31` | `SectionNav` with `href` items |
| Service in-page breadcrumb block | `service-detail-layout-inner.tsx:287-323` | Shell breadcrumbs |
| Project in-page back-arrow row | `project-detail-layout-inner.tsx:125-131` | Shell breadcrumbs |
| Analytics / network bespoke grids | `analytics-view-client.tsx:207`, `network-view.tsx:68,133` | Template `main`/`aside` slots |
| Page-level auth/public widths | `signin:220`, `invite:146`, `manage:48` | `CenteredShell` width variants |

## 4. Layout capabilities

| # | Capability | User value | Surface | Data/API | Effort | Depends on |
|---|---|---|---|---|---|---|
| L1 | Template registry + `PageBody` slots | Every page predictable; one diff changes all like-kind pages | `app/_templates/{overview,list,detail,form}.tsx` | static | S | 01, 04 |
| L2 | Width contract + prose measure | Tables use the canvas, forms stop at 880, text stays readable | `globals.css` + template width slot | static | S | 01 |
| L3 | Density modes with touch override | 1440p operators see more; phones keep 44px targets | Account settings + `<html data-density>` | client preference (persisted) | M | 30-C7 |
| L4 | `SplitPane` + semantic breakpoints | The same detail page behaves the same at 1024/1280 | Detail template, logs, events, docker inspectors | none | M | 06, 10 |
| L5 | `PageActions` overflow + badge budget | One obvious action instead of five badges and four buttons | Shared header | none | S | 05, 23 |
| L6 | Sticky form footer + section index | Save is always visible; long config pages get a jump list | Form template | none | M | 07, D3 |
| L7 | Layout fixture matrix | Regressions caught before an operator's phone does | Dev gallery + CI snapshots | fixtures only | M | 30-C1/C4, 09 |
| L8 | Narrow read-only projection for authoring | Phone users can read a config and know where to edit it | Form template rule | none | M | 10, D11 |

## 5. Implementation plan

**P0 — tokens (1 PR).** Add width, space and density tokens; no visual change.
Acceptance: `styles/README.md` documents the four widths and five rhythm tokens.

**P1 — `PageBody` + templates (1 PR).** Build the four templates and migrate one
route each: `/dashboard` (overview), `/projects` (list), service workspace
(detail), `/settings/node` (form). Delete those routes' root gaps and widths in
the same PR.

**P2 — delete the forks (1 PR).** `DockerPageHeader`/`DockerSectionHeader`/
`DockerSectionTabs`, `ScopedSectionNav`, the service breadcrumb block, the
project back row, page-level auth widths. Migrate remaining routes to templates.

**P3 — density and responsive (1 PR).** `data-density`, the coarse-pointer layer,
`SplitPane`, active-tab scroll, table→card below `md`, action row below `lg`.

**P4 — fixtures and lint (1 PR + CI).** Template matrix at 375/768/1280/1536 ×
both densities; lint bans `max-w-screen` in `app/**` views, root `space-y-*` in
views, and a fifth tab implementation.

## 6. Acceptance criteria

1. Every dashboard route renders through exactly one template; `rg 'max-w-screen'
   apps/web/src/app/dashboard` → 0 outside the template.
2. No view root sets `space-y-*`; block gaps match the token at both densities.
3. At 1536px: form bodies ≤880px, reading text ≤72ch, tables fill their template
   width. At 375px: no page-level horizontal scroll, no clipped primary action.
4. One header anatomy: ≤2 badges, one primary action, no in-page breadcrumb or
   back arrow; the frame and the loaded view use the same header box (50-1).
5. One tab component remains; the active tab is visible on load at 375px.
6. Both densities switch row height, control height and section gap together and
   persist; coarse pointer forces 44px and comfortable.
7. The fixture matrix passes at 4 widths × 2 densities; a deliberate `space-y-8`
   root or page `max-w-screen-2xl` fails lint.

## Cross-slice notes

- 01 owns the type scale and width tokens; this slice only assigns roles.
- 03 owns motion inside the templates (tab indicator, density-free).
- 04 owns `Card`/`SectionNav`; 05 owns breadcrumbs and ⌘K.
- 07 owns the save bar's form semantics; this slice only pins its footer slot.
- 10 owns the phone projection; L8 is its layout rule, not a second proposal.
- 50's `PageFrame` must accept `template` + `width` so the frame and view share
  the same geometry.
