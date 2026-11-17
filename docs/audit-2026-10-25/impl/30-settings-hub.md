# 30 — Settings hub

## Done
- `useSettingsAreas()` — `apps/web/src/app/dashboard/settings/_hooks/use-settings-areas.ts` (new) — one list of the settings areas that have a real route (account, users, roles, secrets, node, integrations, maintenance); each entry carries `key`, `title`, `description`, `href`, `visible`, `reason`, `audience`, `route`, `icon`.
- One gate — same file — `visible` is derived from the same `useCapabilities()` / `can()` catalog as the API; hidden areas carry `reason: Needs the <permission> capability.` No second `adminOnly` boolean.
- Section nav reads the hook — `_components/settings-nav.tsx` — no local `useCan` calls and no hand-written area list; Overview stays a nav-only entry.
- Hub reads the hook — `settings-view.tsx` — two groups (`Your account`, `This platform`) mapped from the same list, so Secrets and Roles now appear in the hub, strip and rail together (F13).
- No dead links — all areas point at existing `route.info.ts` exports; no route added, removed or moved.
- Stale comment — `page.tsx` — refers to `useSettingsAreas`, not `useIsPlatformAdmin`.

## Skipped
- Account password card / account split (F2, IA) — needs account pages and new routes, owned by other tasks.
- Users layout and states (F16) — `users-view.tsx` is not in this task's file list.
- Security / Sessions areas — those routes do not exist yet, so the hook does not advertise them.
- F10 custom-role capabilities — the web still resolves from the static role map; the server capability set is not on the session, and `packages/auth` is out of bounds.
- Maintenance removal (proposal 44 P3) — wave 1 forbids route deletions; it stays indexed until the cut.
- Rail (`navigation.ts`) consumption — not in this task's file list; it keeps its own admin flag for now.

## Risks
- `settings-view.tsx` was edited although the task file list named only `page.tsx`, `settings-nav.tsx` and the new hook; the hub had to consume the shared list to satisfy F13. Verify no other slice owns that file.
- `users` and `node` still use `settings:manage` while `roles` uses `role:read`; a viewer now sees the Roles tab but not Users. Confirm that matches the intended audience split.
- `integrations` and `maintenance` are kept in the list to avoid hiding live routes; drop them in the route-cut wave.
