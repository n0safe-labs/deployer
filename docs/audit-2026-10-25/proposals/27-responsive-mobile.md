# 27 — Responsive & mobile redesign

## Verdict

The console survives 375px by scrolling, not by deciding. There is no mobile contract, no `pointer: coarse` layer (`grep pointer-coarse` → 0), and the only table strategy is an anonymous `overflow-x-auto` (`table.tsx:16-24`) whose clipped columns are unreachable by keyboard (R2). Master-detail switches at `md`, `lg` or `xl` depending on the file (R14), overlays override a `dvh`-aware base with `85vh` (R5), and the two things an on-call operator does on a phone — read a log, approve a request — are the most crowded surfaces (R11, D-07).

Fix the strategy once, in the UI package, then make every page obey it. A phone is **a read-and-decide client**: watch, open, retry, rollback, approve, stop/start. It is not an authoring client. A form longer than one field, a terminal, or a 9-column table is refused with a reason instead of silently degraded.

## Target design

**Mobile contract** (`<768px` or `pointer: coarse`). Three jobs, end to end:

| Job | Surfaces | Guarantee |
|---|---|---|
| Status triage | Command center, Nodes, Deployments, Services, Docker containers | Name, status, environment, one time fact visible without horizontal scroll; one primary action |
| Incident read | Deployment detail + logs, service output, audit, analytics | Log opens at the newest line, wrap on, level filter reachable; chart legible at 375px |
| Decisions | Approvals, retry/rollback, container start/stop/restart | One sheet deep; destructive verbs repeat the object name |

Not supported: configuration authoring, env vars, terminal, docker create/pull/tag/push, file write, role changes, setup forms. Those routes render `RequiresDesktop` (below), never a broken editor.

### Breakpoints, decided once

| Token | px | Owns |
|---|---|---|
| base | 0 | one column, card lists, full-height sheets, 44px hit areas |
| `sm` | 640 | type and spacing only — **no layout change** (ends R14) |
| `md` | 768 | rail ↔ drawer, card list ↔ table, header actions ↔ `ScopeBar`; matches `use-mobile.ts:3` |
| `lg` | 1024 | content splits (list + detail), configuration authoring allowed |
| `xl` | 1280 | dense side panels: replica picker, scan panes |

Layout by **width**, density by **pointer**. A 1024px coarse tablet keeps the desktop split and gets 44px targets; a 375px-tall landscape phone gets cards and a page scroll, never a 0-height table (R1). CSS does layout; `useIsMobile` only gates behaviour that cannot be CSS (rail vs sheet). No content is gated on a JS media query, so the PPR shell never flashes the wrong table.

### One density/pointer layer

```css
@custom-variant coarse (@media (pointer: coarse));
:root { --tap-min: 2.75rem; --tap-pad: .5rem; }
```

The layer raises **hit areas**, not visual density: WCAG 2.2 AA 2.5.8 measures the target, not the painted box. Opt-in, all in `vendor/packages/ui`:

- `Button`: sizes keep their height, `after:-inset-2` expands the target; icon buttons get `min-w-11 min-h-11` only at page/sheet/footer boundaries, not in dense table cells.
- `Checkbox`: 24px box plus 44px label/hit box (R3's 16px box fails 2.5.8).
- `SelectTrigger`, `Toggle`, `Tabs` trigger, `DropdownMenuItem`, `SidebarTrigger`, `SectionNav` link: `min-height: var(--tap-min)`.
- Copy the existing `after:-inset-*` pattern (`sidebar.tsx:587`); do not invent a second one.

Opt-out is exactly one attribute, `data-density="compact"`, allowed only on log and terminal toolbars. Per-page `h-8` overrides are forbidden — that is how the drift happened.

### Tables: five families, two renders

`Table` becomes self-describing: required `aria-label`; wrapper gets `role="region" tabIndex={0}` and `aria-label="… (scrolls horizontally)"` (R2); a right-edge fade while `scrollWidth > clientWidth`; `scrollbar-gutter: stable`; `TableCell` defaults to `whitespace-normal` with `data-nowrap` per column; sticky headers use the existing `stickyHeader` + `containerClassName="max-h-[65vh]"` (R9), and R1's `calc(100vh-27rem)` is deleted, not patched.

Below `md`, a table that is a **list** renders a card list instead. Both trees are emitted (`<ul class="md:hidden">`, `<div class="hidden md:block">`); the hidden side is `display:none`, so no duplicate tab stops and no hydration flip.

| Family | Pages | Phone render |
|---|---|---|
| A — entity | nodes, users, projects, services, containers, images, volumes, networks, domains | Name (link), status badge, ≤3 facts (env, image/role, relative time), one `⋮` menu. 44px row, 13px meta |
| B — journal | deployments, per-service deployments, audit, docker activity, approvals | Verb + target + status; facts = env, started, actor. Retry/Details stay card actions; audit's Detail JSON moves to a row sheet — the `max-w-72 truncate` cell is unreadable (R2) |
| C — inspector | container modal tables, image layers, scan findings, replica lists | No cards. Scroll region inside the sheet, sticky first column, fade, `tabIndex=0`; a card per CVE is worse |
| D — log/terminal | logs, service output, shell | Viewer rules below |
| E — chart/pivot | analytics | Aggregated list below `md` |

Column-count heuristics are banned: the family is declared where the table is written, so a 12th column cannot silently change the phone layout. Delete the four second `overflow-x-auto` wrappers (`MembersTable.tsx:85`, `domains-table.tsx:65`, `projects-view.tsx:373`, `project-deployments-table.tsx:64`).

### Overlays: one sheet, sticky footer, `dvh` only

`DialogContent` already becomes a bottom sheet below `sm` (`dialog.tsx:64`). Promote that to the only detail variant:

- Below `md`: `inset-0 h-dvh max-h-dvh w-full rounded-none`; `sm+`: `h-[calc(100dvh-4rem)]`. Header `sticky top-0`, body `min-h-0 flex-1 overflow-y-auto overscroll-contain`, footer `sticky bottom-0` with `pb-[max(1rem,env(safe-area-inset-bottom))]`.
- Delete six `h-[85vh] max-h-[85vh] w-[96vw]!` overrides and three `max-h-[90vh]` project dialogs (R5). Root viewport export gains `viewport-fit=cover` + `interactiveWidget: 'resizes-content'` so `dvh` tracks the keyboard.
- One overlay level on a phone: file dialogs become steps (`?file=…`), never a second dialog.
- Row detail is route-backed: `?container=`, `?deployment=`, `?event=` (D-05, D-15). Local `useState` selection dies; a shared link opens the same sheet.

### Shell, navigation, palette

```
┌──────────────────────────────────────┐
│ ☰   ← Deployments           ●   ⌕   │ 56px, all 44px targets
├──────────────────────────────────────┤
│ Node · edge-1 ▾            Mesh|Node │ ScopeBar, node-scoped pages only
├──────────────────────────────────────┤
│ Overview  Deployments  Logs  …  →    │ active scrolled into view + fade
├──────────────────────────────────────┤
│ api · prod             failed    ⋮   │ card: primary line
│ 4m ago · 12s · jane                  │ ≤3 facts, 13px
│ [Retry]                    [Details] │ 44px, card-scoped
├──────────────────────────────────────┤
│ worker · prod          live      ⋮   │
│ 1h ago · 8s · ci                     │
└──────────────────────────────────────┘
```

- Header below `sm`: 44px trigger, back + current breadcrumb only, live status dot opens a status sheet with the sentence it hides today, search becomes a 44px icon that opens the palette (R6). `⌘K` hints disappear on coarse pointers.
- `NodeScopePicker` leaves the header; `ScopeBar` carries the scope as a labelled full-width select and moves it to `?node=` (today it is `useState` and lost on reload — guardrail 4 as well as R6).
- Rail: keep the sheet, drop `[&>button]:hidden` (`sidebar.tsx:200-223`), width `min(20rem, 100vw)`, 44px close row, search field, project tree expanded. **No bottom nav**: it duplicates the rail and palette, and the destinations are deep, not five.
- `SectionNav`: sticky under the header, 44px items, active `scrollIntoView({ inline:'center', block:'nearest' })` on mount and route change, right-edge fade (R7). Docker adopts it and deletes its hand-rolled strip (D-17). Service events' replica selector becomes a toolbar multi-select below `xl` instead of a 60vh card above the stream (R10).
- Palette: full-screen `h-dvh` sheet on a phone, 44px rows, no shortcut hints, `Command label` (A5), recent first, groups as headings. One store, no fork.

### Logs, terminal, charts

- **Logs are readable on a phone.** Wrap stays on; toolbar collapses to `Replica` + `View` (level, follow, font, download) + `Pause`; the second toolbar row and duplicate badges go (R11). Viewport `h-[calc(100dvh-14rem)]`, `min-h-0`, virtualized; level filter over `line.status` (D-07); tap a line to select and copy. Page and modal viewers become one organism (D-06).
- **Terminal is refused.** `/dashboard/docker/shell` and the modal terminal tab render `RequiresDesktop` with the exact command to run instead (`docker exec -it <id> sh`). The current input is not a shell and the badge lies when the stream dies (D-09); a soft keyboard over it is worse than refusal. Desktop keeps it, labelled honestly.
- **Charts aggregate below `md`.** `BarChart` at `md+`; below, at most 12 buckets as rows (bucket, deployments, rollbacks, 4px bar) plus range as a `Select` — 168 groups at 1.6px is a smear (R15). The `sr-only` table stays.
- **Pull-to-refresh rejected.** The browser already reloads on overscroll; a custom PTR fights `overflow-y` containers for a job Refresh already does. Add only if telemetry shows repeated manual reloads on coarse pointers.

### Routes that refuse (and say so)

One `RequiresDesktop` component: server renders the notice (never the editor), `useSyncExternalStore` on `(min-width:1024px) and (pointer:fine)` swaps in the real surface after hydration. The notice states the reason and the two ways out: "Open on a desktop" and a copyable command/URL.

| Route | Phone behaviour |
|---|---|
| `docker/shell` | Notice + `docker exec` command; no input rendered |
| container modal → Terminal tab | Tab absent, one-line reason linking to the shell page |
| `projects/[projectId]/configuration/**` (incl. environment editor), `services/[serviceId]/configuration/**` | Read-only summary + "Edit on a desktop"; no inputs |
| `setup` wizard | Live progress only; shows the LAN URL to finish on a desktop |
| docker create, image pull/tag/push/export | Absent (no endpoint — D-01, D-02); when APIs land, disabled with reason |
| `settings/users` role change | Card roster; role is text, not a `Select` |

Everything else is read + light actions.

## Destructive actions

- Delete `[&>button]:hidden` on the mobile rail and the fixed 18rem width (R4).
- Delete six `h-[85vh]`/`w-[96vw]!` overrides and three `max-h-[90vh]` overrides (R5); edit the base once.
- Delete `[&_.table-container]:max-h-[calc(100vh-27rem)]` (R1) and the four page-level second `overflow-x-auto` wrappers (R2).
- Delete `whitespace-nowrap` from `TableCell`; `data-nowrap` replaces it.
- Delete the `hidden sm:*` masks for scope (R6), environment (R12) and the file preview control (R8); replace with short tokens (`prod`, `Mesh`), never absence.
- Delete local selection state for container, deployment and audit rows (D-05, D-15, guardrail 4).
- Delete the icon-only node glyph in the header (R6).
- No routes are deleted. Refusals are new render branches on existing routes.

## New features & actions

| # | Name | Value | Surface | Data/API | Effort | Depends |
|---|---|---|---|---|---|---|
| 1 | `CardTable` family renderer | Every list usable at 375px without per-page work | UI package + A/B tables | none | M | family declared |
| 2 | Quick actions sheet | Start/stop/restart/logs/details, thumb-reachable | containers, services, deployments cards | one `CONTAINER_ACTIONS` registry (D-18) | S | conventions |
| 3 | `ScopeBar` + `?node=` | Scope survives reload and is readable | all node-scoped pages | URL param via `useSafeQueryParamStates` | S | guardrail 4 |
| 4 | Mobile log reader | Read an incident without pinching | deployment/service logs | `line.status` exists (D-07) | S | one log organism |
| 5 | Approvals on phone | The decision on-call must make away from a desk | `settings/approvals` card list + sheet | approve/deny exists; mobile passkey | M | proof flow |
| 6 | Installable PWA + offline read | Last 24h of status/logs readable in a tunnel | shell + query persistence | no new API; manifest is template junk | M/L | proposal 50 |
| 7 | `RequiresDesktop` wall | Refusal instead of a broken form | shell, configuration, setup, roles | none | S | — |

Offline is reads only. No mutation queue: an approval or rollback sent offline must fail loudly, never replay later.

## Implementation plan

**P0 — tokens and shell.** `globals.css` coarse variant + tokens; hit areas in `button.tsx`, `checkbox.tsx`, `select.tsx`, `toggle.tsx`, `tabs.tsx`, `dropdown-menu.tsx`; header below `sm`; `ScopeBar`; rail close + full-height sheet; `SectionNav` scroll/fade (`dashboard/layout.tsx`, `DashboardSidebar.tsx`, `node-scope-picker.tsx`); docker's tab skeleton mirrors the real 8-item strip (R13). Done when 375×667 measures ≥44px on every interactive element, the rail is dismissable without guessing, and the active tab is visible.

**P1 — overlays.** Sheet variant in `dialog.tsx`; delete the nine `vh` overrides; root `viewport` export; route-backed `?container=`, `?deployment=`, `?event=`. Done when a 375×340 visual viewport keeps the create footer and log input visible, and no route opens two dialogs.

**P2 — tables.** `Table` region/fade/nowrap; `CardTable` + family descriptors; migrate A and B; delete the second wrappers. Done when 375px containers and audit show every field in the card, keyboard reaches every scroll region, and the page never scrolls horizontally.

**P3 — logs, charts, palette, refusals.** One log organism with `View` sheet and level filter; terminal refusal; analytics aggregation; full-screen palette; `RequiresDesktop` on the refusal routes. Done when the log toolbar is ≤2 rows at 375px, the chart has ≤12 buckets plus a text equivalent, and `/docker/shell` renders no input.

**P4 — PWA/offline/approvals.** Fix `site.webmanifest` (name `Deployer`, `start_url=/dashboard`, shortcuts: Deployments, Approvals, Docker), persist query cache, stale banner, install prompt, approvals card list. Done when Chrome Android installs it, airplane mode shows the last payload with a stale timestamp, and an offline approve fails without queueing.

## Acceptance criteria

1. At 375×667, every A/B page shows name, status, environment and time without horizontal scrolling; the page itself never scrolls horizontally.
2. On a coarse pointer, rail trigger, checkbox, icon button, select and section tab measure ≥44×44 CSS px in the DOM (tablet included, regardless of width).
3. No overlay uses `vh`; every sheet has a visible footer with the keyboard open and a close control that does not require the backdrop.
4. `docker/shell`, all configuration routes and `setup` render the refusal notice below 1024px and never mount their form or terminal inputs.
5. Keyboard: every remaining scroll region is focusable and labelled; card lists expose one link and one menu per row.
6. `?node=`, `?container=`, `?deployment=` and `?event=` restore the view on reload and in a shared link.

## Open questions

- Refusing all configuration on phones is the opinionated call. Is a single-field exception (rename, toggle) worth a second pattern, or does it reopen authoring?
- Does the mesh ever expect a phone-first operator (appliance install on-site)? If yes, `setup` needs a three-step phone flow, not just progress.
- PWA cache ownership: proposal 50 defines stale/offline state; this slice only decides what is cached. Confirm 24h retention and whether logs (potentially sensitive) may be persisted on disk.
- Should a 1024px+ coarse tablet get the card list? Today's rule says no (layout by width). Test with one on-call device before freezing.
