# F17 — ConfirmDestructive

## Created
- `apps/web/src/components/forms/confirm-destructive.tsx` — one confirm surface,
  levels `none` / `consequence` / `typed` (typed requires `typedValue` by type, not
  by runtime guard). Names the object in the body, states the consequence as the
  dialog's `aria-describedby` text, focuses Cancel, `autoFocus` + Radix focus trap,
  `dvh`-bounded sheet, `pending`/`pendingLabel` lock both buttons, `error` renders
  `role="alert"` inside the still-open dialog, typed name must match exactly.
- `apps/web/src/components/forms/__tests__/confirm-destructive.test.tsx` — focus on
  Cancel, typed gating, pending lock, error text.
- `apps/web/src/components/forms/index.ts` — barrel export.

## Local confirms deleted / migrated
- `settings/roles/roles-view.tsx` — dropped the local `DeleteRoleDialog`; role
  delete is now `level="consequence"`, keeps the server refusal open via `error`
  (`deleteError` state). `getErrorMessage` still used where it was.
- `settings/users/_components/user-dialogs.tsx` — deleted `RemoveUserDialog`.
- `settings/users/users-view.tsx` — user remove now `level="consequence"`;
  `confirmRemove`'s approval branch and loud `toast.error` unchanged (F14).
- `projects/[projectId]/team/team-view.tsx` — project member remove migrated;
  the last `ConfirmDialog` import here is gone (ban/impersonate/role dialogs were
  already semantic, not destructive confirms).

## Deliberately not done
- `settings/secrets/secrets-view.tsx` untouched: rotate and retire share one
  dialog, and retire needs a count read before it can enable — splitting it is a
  different change, not a confirm swap. Retire should be `typed` when it is done.
- `stepUp` prop not built: no migrated caller passes a password/passkey gate.
  Add it with the secret-retire / 2FA-disable migration.
- At `level="none"` the component still renders a plain confirm. No caller uses
  it yet; a reversible action should simply not mount it.
- `projects/_components/ConfirmDialog.tsx` kept — `environments-view.tsx` still
  uses it (other area).

## Coordinator
- No route changes, so no `dr:build` needed for this task.
- `bun x turbo run lint type-check test --filter=@deployer/web` to verify; the
  Radix dialog test relies on the existing jsdom `ResizeObserver` mock.
