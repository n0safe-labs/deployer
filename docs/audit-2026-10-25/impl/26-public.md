# 26 — Public surfaces: invite, device, appliance console

## Done
- One landmark + one heading per page: `/invite` and `/device` now render `<main id="main-content" tabIndex={-1}>` around a real `<h1>`; the client views moved to route-local `_components/` so the server `page.tsx` can export metadata — `apps/web/src/app/{invite,device}/**`.
- Appliance view has a single `ConsoleShell` `<main>`; `AdministratorsOnly` lost its private `<main>` and the loading branch gained an `sr-only` `h1` — `apps/web/src/app/manage/web-app/web-app-view.tsx` — no nested or duplicate landmarks.
- Invite copy states the delivery truth: "No email is sent by this install — your administrator shares this link with you directly", and the invalid state tells the user to ask the inviting administrator — `invite/_components/invite-view.tsx`.
- Device approval humanises known scopes ("Can trigger deploys", "Can read projects") with the raw token kept only in `title`, shows `client_name` when the endpoint returns one, and normalises codes (`abcd 1234` → `ABCD-1234`) both from the URL and while typing — `device/_components/device-view.tsx`.
- Appliance raw palette/hex removed: `Led` → `StatusDot` with `StatusTone`, enabled/disabled and health use `StatusBadge` / `text-status-*`, ingress link uses `text-primary` — `web-app-view.tsx` — no `#hex`, `*-300`, `emerald|amber|red|sky` classes remain.
- Reach points are no longer server-prefetched anonymously: the loader reads the session first and only prefetches `getManagedWebState` for `isPlatformAdminRole`, and the admin console (which owns the state query) is only mounted for admins — `manage/web-app/page.tsx`, `web-app-view.tsx`.
- Metadata titles added: `Accept invitation`, `Approve device`, `Web appliance` — `invite/page.tsx`, `device/page.tsx`, `manage/web-app/page.tsx`.

## Skipped
- Invitation creation / "copy this link" affordance — no such surface exists under `app/invite/**`; the admin-side create dialog belongs to task 45.
- API-side reach-point gating (`getManagedWebState`) — contract change, forbidden in this wave. UI now hides and avoids prefetching them for non-admins, but the API still answers anonymous callers.
- A `<form>` wrapper + confirm field on `/invite` — not in this task's five items; Enter on the device code still works via `onKeyDown`.

## Risks
- Invite/device pages are now server wrappers around client views; verify `Route()` still receives params/searchParams and that no client `metadata` export is expected elsewhere.
- `StatusBadge`/`StatusDot` are being changed by task 01 in the same worktree; verify the rendered tones against that final `status.tsx`.
- Appliance console now mounts `useManagedWebState` only for admins; a stale hydrated cache from a previous admin session is not rendered for non-admins, but confirm no flash of reach points before `useSession` resolves.
- Type-check and build were not run per IMPL-RULES; only `bun lint --no-script` and `bun fmt --check` passed on the six touched files.
