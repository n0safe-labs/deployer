# F9 — Roles, users & access review

## Changed in the web area

- `settings/roles/roles-view.tsx` — `Rank` column replaced by `Accounts` (server `user.count` per role); the
  capability cell is a `<details>` listing every granted capability with its `PERMISSIONS` description (unknown keys
  dropped); delete is disabled with the holder count as its `title`; the consequence dialog carries the real count and
  blocks confirm while held.
- `settings/roles/_components/role-dialog.tsx` — "Start from an existing role" template (copies capabilities + rank,
  create only); Save on an edit computes the added/removed capability diff and shows a review region (removed tone,
  holder count) before `Confirm save`.
- `settings/users/users-view.tsx` — filters moved to the URL (`view,q,role,status,page` via
  `useSafeQueryParamStatesFromZod`); role and status are now **server** filters, so the page-local `filter()` and the
  "N on this page" badge are gone; People / Access review lens switch.
- `settings/users/_models/users-query.ts`, `_utils/users-filter.ts` (+ `.test.ts`) — URL schema and the pure
  `user.list` filter builder (search name OR email, exact role, `banned` from status).
- `settings/users/_components/access-review.tsx` — counts from `user.count`: super admins (with last-super-admin
  warning), admins, suspended; each links back to the filtered People view. **2FA row is "Not available" with the
  reason**: the user list exposes no per-account 2FA field, and `0` would read as "none".
- `domains/user/{endpoints,hooks}.ts` — `UserCountFilter`/`toUserFilter`, `useUserCount(filter, {enabled})` (server
  counts, not page lengths). `domains/role/hooks.ts` — `useRoleHolderCounts(names, {enabled})` via `useQueries` on
  `user.count`; `undefined` renders as `—`, never `0`.

## Contract / API (needed for real counts — item 2 of the task)

- `contracts/identity/modules/user/list.ts` — list filter gains `role` (plain string, so custom role slugs are
  filterable) and `banned`; `emailVerified` made an explicit `eq` field.
- `apps/api/tier/identity/.../user.filters.ts` — reads `role`, `banned`, and `_or` (recursive; empty clauses dropped);
  normalises `emailVerified` from the raw-boolean form `count` can send.
- `.../user.repository.types.ts` + `user.repository.sql.ts` — `role` (exact), `banned` (`false` also matches `null`),
  `_or` as `OR (...)`.
- Specs updated: `user.filters.spec.ts`, `user.repository.sql.spec.ts`.

## Could not / not done

- Role detail and user detail routes, the capability matrix columns, project-team parity, built-in-role read-only page:
  outside F9's four items.
- 2FA state per account: no read exists (confirmed: `userSchema` has no 2FA field).

## Coordinator

- Regenerate nothing for role list; `user.list` filter fields changed shape, so typecheck the BFF delegation and web
  `orpc` client once.
- `components/forms/confirm-destructive.tsx` gained `blockedReason` (additive, disables confirm + `aria-describedby`);
  it is a shared component, not in my area — keep it.
- Another writer is editing `users-view.tsx` / `roles-view.tsx` concurrently: re-read before applying this note's
  changes.
