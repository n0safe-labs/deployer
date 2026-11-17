# 23 — Navigation (N1, N2, N6, N7, N9, N13)

Scope was `31-app-shell.md`, which does not exist in this tree; worked from
`02-shell-navigation.md` only.

## Done
- Service pre-filter requires `projectId` only (`s.projectId != null`); `project_id` dropped from `ServiceLike` and from the route-param fallback — `command-palette.tsx` — the contract only ever sends camelCase, so `filteredServices` is no longer always empty.
- Palette results pass cmdk's second filter again: every `CommandItem`'s `value` is now `label + hint + keywords` (project/service name + id) instead of `nav:<id>`/`project:<id>` — `command-palette.tsx` — a keyword/hint/name hit survives filtering. `shouldFilter={false}` is unreachable through `CommandDialog`: it spreads props onto `Dialog`, and the cmdk root is rendered inside it without props (`vendor/packages/ui/.../command.tsx:71`).
- One name per route: rail item "Engine" → "Docker" (`navigation.ts`), crumbs `shell: 'Terminal'`, `activity/events: 'Events'`, `code: 'Code providers'`, `github: 'GitHub'`, `gitlab: 'GitLab'`, `docker-hub: 'Docker Hub'`, `google-dns: 'Google Cloud DNS'`, `audit: 'Audit log'` (`breadcrumbs-model.ts`) — trail, rail, palette and shortcut help now spell the same page the same way.
- Dead path labels removed (no such route, or disagreed): `security`, `demo`, `stacks`, `registry`, `terminal` — `breadcrumbs-model.ts`.
- Shortcut help is derived from `NAV_GROUPS`: `GO_TO_BINDINGS` and the `g` rows come from `item.shortcut`/`item.title`/`item.url` — `keyboard-shortcuts.tsx` — kills the second label list, adds the missing `g n`, renames "admin system"→Settings, "profile"→Account, and documents `⌘B` (the sidebar's own binding).
- `?` no longer stacks the help sheet on an open dialog; it still toggles its own — `keyboard-shortcuts.tsx` — guard uses the functional state update, so no new effect dependency and ⌘K handling is untouched.
- Active rail links carry `aria-current="page"`, on both the top-level and nested links — `DashboardSidebar.tsx` — current page is announceable, not colour-only.

## Skipped
- Root crumb "Dashboard" → "Command center" (N6) — `buildBreadcrumbs` tests assert `'Dashboard'` (`__tests__/models.test.ts:80,94`) and that file is outside this slice; changing it would leave the tree red.
- `shouldFilter={false}` itself — needs `vendor/packages/ui/.../command.tsx` (gitignored, generated) to forward props to `<Command>`.
- Settings tab strip vs rail group (N7) — `settings-nav.tsx` belongs to task 30; rail group is untouched here.
- Group label "Node engine" — a section label, not a route label; item is now "Docker".
- N12 (phone separator, live-loader placeholder) — different finding, not in this task's list.

## Risks
- `value` now doubles as search text, so two rows (a recent entry and its nav twin with an empty query) can share a value; cmdk keys items by index, React keys are still unique — reviewer should confirm arrow-key movement in a populated palette.
- `fuzzyMatch` is a loose subsequence test while cmdk uses `command-score`; both accept every subsequence, so the manual pass may keep an entry cmdk scores very low (ordering is worse, never empty).
- `⌘B` row is documented but the binding lives in `SidebarProvider`; if that provider is ever unmounted from the dashboard shell the help row becomes a lie.
- No test added: the only plausible target (`__tests__/`) is outside the owned file list.
