# 13 — Accessibility

WCAG 2.2 AA lens over the shared primitives, the three layouts, the auth/setup
surfaces, representative forms and tables, the ⌘K palette and the dialogs. Nothing
was clicked; every rendering claim comes from code or from token values. Contrast
numbers were computed from the literal OKLCH values in
`vendor/packages/ui/src/styles/globals.css` (sRGB conversion, WCAG relative
luminance, alpha compositing in sRGB and `color-mix` in OKLCH).

## Scorecard

| Dimension | Score | One line |
|---|---|---|
| **Hierarchy** | 3 | `PageHeader` gives every dashboard page a real `h1`, but cards contribute no headings and 74 of 79 pages have no document title. |
| **Consistency** | 3 | Two correct but route-local field primitives, and the two tables that sort do it two different ways — one with `aria-sort`, one without. |
| **Density** | 4 | Density itself is not the problem; 12px-floor type is mostly respected. |
| **States** | 3 | `PageStates`/`PageFrame` announce loading, `PageErrorState` alerts — but the query-error fallback and the setup progress do not. |
| **Access** | 2 | Landmark model, document titles, palette naming, sort-header focus and form error association are all broken in shared code, so the breakage is everywhere. |
| **Copy** | 3 | Status copy is good and never colour-only; palette/step labels are terse but clear. |

## What already works

- Radix backs every dialog and sheet: focus trap, focus return, `aria-labelledby`
  from a real `DialogTitle` (`vendor/packages/ui/src/components/shadcn/dialog.tsx:50-86`,
  `sheet.tsx:48-86`). Every app dialog checked supplies title + description
  (`projects/_components/team/InviteMemberDialog.tsx:70-76`).
- Status is never colour-only: `StatusBadge` always carries icon + label, and
  `StatusDot` is `aria-hidden` unless it is given a label
  (`components/dashboard/status.tsx:238-260,268-305`).
- Charts have text alternatives: the analytics bar chart is `role="img"` with a
  sentence plus "the same numbers are in the table below"
  (`app/dashboard/analytics/_components/deployment-activity-card.tsx:104-105`);
  `Sparkline` is `aria-hidden` and its value is rendered as text
  (`app/dashboard/projects/_components/sparkline.tsx:32-43`).
- The containers table is the reference table: named `<Table aria-label>`,
  labelled checkboxes, `aria-sort` on the header cell and an `aria-hidden` sort
  icon (`app/dashboard/docker/containers/_components/containers-table.tsx:60-84,123-143`).
- `<html lang="en">`, the `%s · Deployer` title template, a `prefers-reduced-motion`
  block, focus rings on `Button`/`Input`/`TableRow`, and a skip link exist
  (`app/layout.tsx:74-79`, `dashboard/layout.tsx:56-61`, `globals.css:441-463`).

## Findings

| ID | Sev | Area | Evidence | Problem | Impact | Fix | Effort |
|---|---|---|---|---|---|---|---|
| A1 | **S1** | Auth & setup landmarks/headings | `app/auth/signin/page.tsx:256-275` (`Card` → `CardTitle`); no `app/auth/layout.tsx`; `vendor/packages/ui/src/components/shadcn/card.tsx:36-44` renders `CardTitle` as a `div`; `app/setup/page.tsx:39-45`; `packages/ui/src/components/setup/setup-wizard.tsx:334-346` (a `<header>` of spans); `setup/_component/ErrorScreen.tsx:21` (`h2` with no `h1`); recorded as known gaps in `src/e2e/a11y.e2e.spec.ts:78-91` | The seven auth pages and the setup wizard render inside `body` with **no `<main>` landmark and no `<h1>`** — the two e2e `it.fails` markers confirm both. | Sign-in is the gate to every other task: a screen-reader operator gets no landmark to jump to and no page heading; they must serialise the whole document to find the form. WCAG 1.3.1 (A), 2.4.6 (AA). | Add `app/auth/layout.tsx` rendering `<main id="main-content">`, do the same around the wizard in `setup/page.tsx`, and render the card title as `h1` (or add a visually-hidden `h1`). Promote the two `it.fails` cases to `it`. | S |
| A2 | S2 | Document titles | 79 `page.tsx` files; only 5 export `metadata` (`setup`, `(app)`, `dashboard`, `auth/error`, `(internal)/middleware/error/env`); 0 `generateMetadata`. `route.info.ts` carries no title (`app/dashboard/deployments/route.info.ts`) | Every dashboard page resolves to the root default title, **"Deployer"**. | Browser tab, history and bookmarks are indistinguishable, and a screen reader announces "Deployer" on every navigation. WCAG 2.4.2 (A). | Add `export const metadata = { title: … }` per route — or one `generateMetadata` in `dashboard/layout.tsx` derived from the breadcrumb model that already exists (`breadcrumbs-model.ts`). | M |
| A3 | S2 | Landmark model | `dashboard/layout.tsx:69` renders `SidebarInset`; `vendor/packages/ui/src/components/shadcn/sidebar.tsx:325-336` makes `SidebarInset` a `<main>`; `dashboard/layout.tsx:87` then opens a second `<main id="main-content">` | **`<main>` is nested inside `<main>`** on every dashboard page; the skip link targets the inner one, which has no `tabIndex={-1}` | Screen readers list two "main" landmarks for one page; fragment navigation sets the sequential-focus start point but some AT/browser pairs do not actually move focus, so "Skip to main content" can appear to do nothing. WCAG 1.3.1, 2.4.1. | Render `SidebarInset` as a `div` (`sidebar.tsx` slot is over-eager), keep the single `<main id="main-content" tabIndex={-1}>`. | S |
| A4 | S2 | Primary navigation | `dashboard/layout.tsx:67` → `DashboardSidebar.tsx:169`; `sidebar.tsx:229-236,391-403,473-482` render `div`/`ul` only; no `<nav>` anywhere in `components/dashboard/`; active links get `data-active` and no `aria-current` (`DashboardSidebar.tsx:63-67,81-91`) | The rail — the app's primary navigation — is **not a navigation landmark**, and the current page is announced only visually. | Landmark cycling (`NVDA d`, VoiceOver rotor) cannot find the main nav; keyboard users cannot tell which entry is current. WCAG 1.3.1, 2.4.8. | Wrap `SidebarContent` in `<nav aria-label="Main">`, add `aria-current="page"` on the active `Link` (the pattern exists in `SectionNav.tsx:62`). | S |
| A5 | S2 | ⌘K palette semantics | `vendor/packages/ui/src/components/shadcn/command.tsx:71` renders `<Command>` with **no `label`**; `command-palette.tsx:209-213` passes only a `placeholder`; cmdk sets `aria-labelledby` on the input from `Command`'s `label` and always renders that `<label>` element (`cmdk/dist/index.mjs`, `me`/`Se`) | The palette search field's accessible name resolves to an **empty string** from `aria-labelledby`; the placeholder is not used because `aria-labelledby` wins. | A screen-reader user opens ⌘K and lands in an unnamed text field — "edit text, blank". Placeholder disappears on first keystroke, so the only remaining cue is gone. WCAG 4.1.2, 3.3.2. | `<Command label="Search the console">` in `CommandDialog`, or pass `aria-label` on `CommandInput`. One line. | S |
| A6 | S2 | Sortable table headers | `vendor/packages/ui/src/components/data-table/column-header.tsx:52-65` adds `focus-visible:ring-0 focus-visible:ring-offset-0` and emits no `aria-sort`; used by `app/dashboard/docker/images/columns.tsx` (8 sortable headers) and `docker/_components/docker-scan-findings-data-table.tsx` | Sortable header buttons have the shared ring explicitly removed (only a 1px transparent→ring border remains) and the sort direction is conveyed by an icon whose paths are not exposed; no `aria-sort` anywhere on the cell | Keyboard focus on a sort header is effectively invisible, and a screen reader reads "Name, button" before *and* after sorting. WCAG 2.4.7 (A), 1.3.1 (A) — and it contradicts the correct containers table. | Delete the two `focus-visible:ring-0*` classes and put `aria-sort` on the parent `TableHead`, as `containers-table.tsx:60-68` already does. | S |
| A7 | S2 | Error announcement | `components/error/QueryErrorFallback.tsx:59-141` has no `role`, no `aria-live`, no focus move; `QueryErrorBoundary.tsx:96-104` renders it inside `dashboard/layout.tsx:88-96` | When a query throws, the page content is replaced by an error panel that **announces nothing**; focus stays on the control that was used. | A screen-reader user keeps navigating a subtree that no longer exists and gets no "Failed to Load Data" message. WCAG 4.1.3 (AA). | Wrap the block in `role="alert"` (as `PageErrorState.tsx:116-119`, `RouteError.tsx:47-49` and `NoAccess.tsx:17-19` already do) and move focus to the retry button. | S |
| A8 | S2 | Form errors & required fields | `app/dashboard/settings/account/profile-form.tsx:79-81` (empty name → `toast.error` only); `app/dashboard/projects/_components/environments/EnvironmentFormDialog.tsx:116-180` (labels, no `aria-invalid`/`aria-describedby`, no inline error); 109 `toast.error`/`toast.success` calls under `dashboard/projects`; only 7 files in `apps/web/src` use `aria-describedby` | Validation messages are delivered as toasts, not associated with the field, and required fields carry no `required`/`aria-required` or visible marker. Correct primitives exist but are route-local: `admin/providers/_components/text-field.tsx:42-45,99-107` and `docker/_components/create-container-modal/form-primitives.tsx` (the only `required` in the app: `text-field.tsx:39`) | A screen-reader user submitting a bad value hears a toast, then lands back on a field that still claims to be valid (`aria-invalid` absent) with no message reachable from the input. WCAG 3.3.1, 3.3.2, 1.3.1. | Promote the providers `TextField` to a shared component, use it in the settings and project forms, and standardise `aria-invalid` + `aria-describedby` + `role="alert"` + `required`. | M |
| A9 | S2 | Setup wizard progress | `packages/ui/src/components/setup/setup-wizard.tsx:334-358` (no `h1`), `:523-529` ("Start over" is a bare button with `hover:` only, no focus style); `steps/progress-step.tsx:121-127` (`h2`), `:425-447` (`<ol aria-label>` with **no `aria-live`**); `step-indicator.tsx:22-28` (`role="progressbar"` with no accessible name) | Advancing a step unmounts the focused Continue button (focus falls to `body`), nothing announces the new step, and the streaming task list never announces status changes; the progress bar is unnamed. | On a six-step install, a screen-reader user must re-navigate from the top after every Continue and cannot hear progress or failure. WCAG 2.4.3, 4.1.3, 4.1.2. | Focus the step heading (`tabIndex={-1}`) on step change, add `aria-live="polite"` to the task list, `aria-label="Setup progress"` + `aria-valuetext` on the progressbar, and a `focus-visible` ring to "Start over". | M |
| A10 | S2 | Competing live regions | `components/dashboard/HeaderLiveStatus.tsx:74-83` (`role="status" aria-atomic="true" tabIndex={0}`, mounted by `dashboard/layout.tsx:82`); `PageFrame` also declares `role="status"` (`PageHeader.tsx:100-104`); `PageLoadingState` a third (`PageStates.tsx:44`); `StatStripItem` a fourth per figure (`StatStrip.tsx:106-110`) | A global live region sits in the sticky header of **every** dashboard page and re-announces its whole text (label *plus* the long explanation, because of `aria-atomic`) whenever the cluster snapshot refetches | Announcements fire repeatedly while the operator is reading or typing, and can interrupt page-level status messages. WCAG 4.1.3 in the "too much" direction. | Drop `aria-atomic`/`role="status"` from the persistent header indicator and announce only on tone change (`danger`↔`live`), with the short label. | S |
| A11 | S2 | Public nav markup | `components/navigation/MainNavigation.tsx:54-63`, `:71-83`, `:142-147` — `<Home.Link><Button>…</Button></Home.Link>`, `<a href={docsUrl}><Button/></a>` | Interactive content nested inside a link: invalid HTML, and **two tab stops per destination** | Keyboard users tab twice per nav item and screen readers announce "link … button"; some AT announce only the inner control and drop the destination. WCAG 1.3.1, 2.4.3. | Style the `Link` itself (`buttonVariants` through `Route.Link`) instead of wrapping a `Button`. | S |
| A12 | S2 | Current-section state | `app/dashboard/projects/[projectId]/services/[serviceId]/_components/service-config-subnav.tsx:67-84` — a `<nav>` with no `aria-label`, links with no `aria-current`, active state only `bg-primary text-primary-foreground` | The service configuration tabs communicate the current section **by colour alone** and the nav is unnamed. | Colour-blind and screen-reader users cannot tell which of the six configuration sections is displayed; landmark cycling shows an unnamed "navigation". WCAG 1.4.1 (A), 2.4.8, 1.3.1. | Pass `aria-label="Service configuration"` and `aria-current={isActive ? 'page' : undefined}` (exactly what `SectionNav.tsx:45-62` does). | S |
| A13 | S3 | Table semantics | `app/dashboard/nodes/_components/nodes-table.tsx:92-101` and `deployments/_components/deployments-table.tsx:73-102` — `<Table>` with no caption or `aria-label`, `<th>` without `scope`, first cell not a row header; `vendor/packages/ui/src/components/data-table/data-table.tsx:1499-1502` puts `aria-label="Data table"` on a plain `<div>` (not exposed), `:1943-1944` puts `aria-selected` on a `<tr>` in a `table` (not a valid property for that role) | Data tables are unnamed, and the row's identifying cell is not a header | A screen reader announces "table, 6 columns, 12 rows" with no subject, and cell-by-cell reading never says which node/deployment the row belongs to. WCAG 1.3.1. | `<Table aria-label="Registered nodes">`, `<th scope="col">`, and make the name cell `<th scope="row">`; move the DataTable label onto the `<table>` element. | M |
| A14 | S3 | Non-text & status contrast | `globals.css:130,209` (`--border`), computed below | `--border` is **2.26:1** on `--background` (light) and **1.26:1** (dark); the light-theme destructive status badge text sits at **4.19–4.50:1** | Structural edges (table container, card outlines, section underline) vanish for low-vision users; the light "Failed" chip is a hair under AA and fails outright on the page background. WCAG 1.4.11, 1.4.3. | Raise `--border` to ≥3:1 against `--background` in both themes, or use `--control-border` wherever the border carries the boundary; nudge `--status-danger` from `L .53` to ~`.48` in light. | S |
| A15 | S3 | Token misuse in a shared primitive | `components/dashboard/StatStrip.tsx:113-116` — `tone ? statusToneClasses[tone] : 'text-foreground'`, where `statusToneClasses` maps to `bg-status-*` (`status.tsx:43-49`) | Setting `tone` on a value paints a **solid status-coloured block behind the text** instead of colouring the text. No caller passes `tone` today, so this is latent. | Measured for the intended usage: foreground on the status fill is 1.46–3.20:1 — anyone adopting the prop ships an illegible figure. | Map `tone` to a text class (`text-status-live`, …); keep `statusToneClasses` for dots and bars only. | S |
| A16 | S3 | Heading hierarchy | `card.tsx:36-44` (`CardTitle` is a `div`); `settings/account/profile-form.tsx:153` (`h3` directly under the page `h1`); `setup/_component/ErrorScreen.tsx:21` (`h2`-only page) | Card titles contribute no headings, and where real headings exist they skip levels | A heading list on the account page shows "Account" then jumps to `h3`; the eleven security cards are unreachable by heading navigation. WCAG 1.3.1, 2.4.6. | Give `CardTitle` an `as` prop (default `h2` for section cards), and fix the two level skips. | M |
| A17 | S3 | Reduced motion | `globals.css:441-463` reduces only `*.animate-pulse/bounce/ping`, `[data-state]` transitions and (deliberately) slows `animate-spin`; `packages/ui/src/components/setup/progress-tasks.tsx:580` uses `animate-in fade-in slide-in-from-left-1` on every log line inside a `grid-rows` transition (`:522-531`) | The reduced-motion block is a class allow-list, so entrance animations that are not attached to `data-state` still play; log lines slide in and the log panel animates its height for 300 ms | Continues for users who asked for less motion. WCAG 2.3.3 (AAA) / widely expected at AA. | Replace the allow-list with `*, ::before, ::after { animation-duration: .01ms !important; animation-iteration-count: 1 !important }` and keep the explicit `.animate-spin` exception. | S |

## Contrast table

Computed from the literal token values (`globals.css:113-260`). Text pairs use the
4.5:1 threshold, non-text boundaries 3:1. "Badge" rows composite the badge's own
translucent fill over the surface behind it.

| Theme | Pair | Ratio | Min | Verdict |
|---|---|---|---|---|
| light | foreground / background | 15.41:1 | 4.5 | pass |
| light | foreground / card | 16.61:1 | 4.5 | pass |
| light | muted-foreground / background | 6.86:1 | 4.5 | pass |
| light | muted-foreground / card | 7.40:1 | 4.5 | pass |
| light | muted-foreground / muted | 4.75:1 | 4.5 | pass |
| light | primary / primary-foreground | 5.52:1 | 4.5 | pass |
| light | status-live / card | 5.51:1 | 4.5 | pass |
| light | status-pending / card | 5.79:1 | 4.5 | pass |
| light | status-danger / card | 5.28:1 | 4.5 | pass |
| light | status-busy / card | 5.20:1 | 4.5 | pass |
| light | status-idle / card | 7.40:1 | 4.5 | pass |
| light | status-live on its `/10` badge over card | 4.78:1 | 4.5 | pass |
| light | status-pending on its `/10` badge over card | 5.03:1 | 4.5 | pass |
| light | **status-danger on its `/10` badge**, over card | **4.50:1** | 4.5 | **fail** |
| light | **status-danger on its `/10` badge**, over background | **4.19:1** | 4.5 | **fail** |
| light | **status-danger on `--danger-bg`** (12% `color-mix`) | **4.46:1** | 4.5 | **fail** |
| light | **status-busy on `--info-bg`** (12% `color-mix`) | **4.43:1** | 4.5 | **fail** |
| light | **border / background** | **2.26:1** | 3 | **fail** |
| light | **border / card** | **2.44:1** | 3 | **fail** |
| light | control-border / effective input surface (`bg-input/20` over card) | 3.43:1 | 3 | pass |
| light | ring / background | 4.36:1 | 3 | pass |
| dark | foreground / background | 17.44:1 | 4.5 | pass |
| dark | foreground / card | 17.15:1 | 4.5 | pass |
| dark | muted-foreground / background | 9.30:1 | 4.5 | pass |
| dark | muted-foreground / card | 9.15:1 | 4.5 | pass |
| dark | muted-foreground / muted | 9.04:1 | 4.5 | pass |
| dark | primary / primary-foreground | 7.73:1 | 4.5 | pass |
| dark | status-live / card | 11.26:1 | 4.5 | pass |
| dark | status-pending / card | 11.84:1 | 4.5 | pass |
| dark | status-danger / card | 9.15:1 | 4.5 | pass |
| dark | status-busy / card | 10.01:1 | 4.5 | pass |
| dark | status-idle / card | 9.15:1 | 4.5 | pass |
| dark | every status on its `/10` badge or 12% role fill | 8.14–10.59:1 | 4.5 | pass |
| dark | **border / background** | **1.26:1** | 3 | **fail** |
| dark | **border / card** | **1.24:1** | 3 | **fail** |
| dark | control-border / effective input surface (`bg-input/30` over card) | 3.36:1 | 3 | pass |
| dark | ring / background | 7.34:1 | 3 | pass |

The token design is sound where it was deliberately tuned: every status tone clears
4.5:1 on `--card` in both themes, `--control-border` clears 3:1 on the surface it
actually borders, and `--ring` clears 3:1 as a focus indicator. The failures are
the two pairs nobody tuned — `--border` (light and dark) and the light-theme
danger/busy badge fills.

## Systemic issues

1. **The shell's landmark model is wrong in one place and propagated everywhere.**
   `SidebarInset` being a `<main>` while the layout opens another `<main>`, plus a
   rail that is never a `<nav>`, means every one of the 65 dashboard pages has two
   main landmarks and no navigable primary nav. One fix in
   `vendor/packages/ui/src/components/shadcn/sidebar.tsx` + `dashboard/layout.tsx` +
   `DashboardSidebar.tsx` covers all of them.

2. **Document titles were never wired.** 74/79 pages ship as "Deployer". Because the
   `page({ … })` wrapper and `route.info.ts` already know the route name, a single
   `generateMetadata` in `dashboard/layout.tsx` fixes the whole surface.

3. **Form error association is per-author, not per-primitive.** The two correct
   implementations are route-local (`admin/providers/_components/text-field.tsx`,
   `docker/_components/create-container-modal/form-primitives.tsx`) and everything
   else falls back to toasts. Promoting one to `components/` and deleting the other
   is the only fix that survives the next 60 forms.

4. **Two table idioms with opposite quality.** `containers-table.tsx` gets
   `aria-sort`, labelled headers and a table name; `column-header.tsx` (used by the
   Docker images and scan-findings tables) strips the focus ring and omits
   `aria-sort`; the route tables in `nodes`/`deployments` have no name and no row
   headers. Fixing `column-header.tsx` in `vendor/packages/ui` is a three-line
   change with a two-screen blast radius.

5. **Status messaging is announced by the chrome, not by the content.** A global
   `role="status" aria-atomic` in the header competes with page-level status
   regions, while the two surfaces that most need announcing — the ⌘K result list
   and the setup task list — have no live region at all.

## Quick wins

1. `command.tsx:71` → `<Command label="Search the console">` — names the ⌘K field
   (A5). One attribute.
2. `column-header.tsx:55` → delete `focus-visible:ring-0 focus-visible:ring-offset-0`,
   add `aria-sort` on the `TableHead` (A6). Two lines, two screens.
3. `dashboard/layout.tsx:87` → add `tabIndex={-1}` to `<main id="main-content">` and
   render `SidebarInset` as a `div` (A3). Removing a duplicate landmark and making
   the skip link land.
4. `QueryErrorFallback.tsx:59` → wrap in `role="alert"` (A7). One attribute, matching
   three sibling error surfaces.
5. `service-config-subnav.tsx:67-84` → `aria-label` + `aria-current="page"` (A12),
   by copying the already-correct `SectionNav`.

## Open questions

- Should `--border` be raised globally (visible change to every table, card and
  divider) or should each structural edge opt into `--control-border`? The token
  comment at `globals.css:131` says the latter, but nothing enforces it.
- Is the auth/setup surface meant to stay outside the dashboard shell? If a shared
  `(auth)/layout.tsx` with `<main>` and an `h1` is acceptable, A1 is a small change;
  if the auth pages must keep their centred card edge-to-edge, the `h1` needs to be
  visually hidden.
- Should the ⌘K palette move focus to the result list on open, or stay in the input
  with `aria-activedescendant` (current cmdk behaviour)? The latter is correct for a
  combobox; it just needs a result-count announcement to be usable.
