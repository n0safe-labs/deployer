# 18 — Users & roles

## Done
- Search now reaches the list contract instead of filtering the loaded 20: `filter._or` with `name`/`email` `ilike`, submitted on Enter (× clears it) — `settings/users/users-view.tsx` — the query receives `{ limit, offset, filter }`.
- The first-page prefetch uses the same `user.list` query the view reads, so PPR/hydration still paints page 1 — `settings/users/page.tsx` — `userEndpoints.list` replaces the `admin/listUsers` wrapper (no route change).
- Role and status are not contract fields (`user/list.ts` filters id/email/name/emailVerified/createdAt only), so they stay page-local; the controls say "Role and status filter within the loaded page", the badge says `N on this page`, and paging/totals come from `meta.total`.
- Role change no longer commits on select: `ChangeRoleDialog` shows `From → To`, the target description and "sessions end", then awaits `setRoleAsync` — a rejection keeps the dialog open with the server message — `users/_components/change-role-dialog.tsx`.
- Remove failure is loud: non-approval errors `toast.error` and leave `RemoveUserDialog` open; only success (or the approval branch) closes it — `users-view.tsx`.
- Role deletion opens a consequence dialog first (no one-click trash); a held-role refusal stays in the dialog — `settings/roles/roles-view.tsx`.
- Labels: the users column was already `Status` in this tree; roles `Name` → `Slug`; an uncatalogued stored role falls back to a humanised label, not the raw slug.
- One gate: both views use `useCan('settings:manage')`, the same capability as `SettingsNav`; no second `isAdmin`/boolean was added.

## Skipped
- Holder count and "disable confirm while held": the user-list contract has no `role`/`banned` filter and the role catalogue carries no count. The dialog states the server refuses a held role and surfaces its error; an exact count needs the API/contract change (`45` #7).

## Risks
- Runtime: server search depends on the identity service honouring `filter._or` + `ilike` for `name`/`email`; not executable in this wave. If unsupported, a search returns no rows.
- Moving the view to `user.list` keys means the admin-mutation invalidations (`admin/listUsers`) no longer hit it; ban/unban/role/remove call `refetch()` explicitly, but any other mutation path leaves the table at its 2-minute staleTime.
- The `settings:manage` page gate reproduces F10 for custom roles: the server may grant the capability while the static role map reads it as denied. Consistent with the tab strip, not with the API.
- `bun lint --no-script` clean on the four touched files.
