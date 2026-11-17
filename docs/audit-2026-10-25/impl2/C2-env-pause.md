# C2 — Environment pause/resume

## Contract / API

- `packages/contracts/project/modules/project/environments/update.ts`:
  `isActive: z.boolean().optional()` added to the update body. No new endpoint —
  pause and resume are both `UPDATE environment`.
- `apps/api/tier/project/.../project.repository.types.ts`:
  `EnvironmentUpdateInput.isActive`.
- `apps/api/tier/project/.../project.repository.ts`: `updateEnvironment` writes
  `isActive` when present.
- `apps/api/tier/project/.../project.service.ts`: `updateEnvironment` rejects a
  non-boolean `isActive` with `ProjectInvalid` before touching the store.
- Existing `environment-status.service.ts` already derives `inactive` from
  `isActive`, so the status badge and `canDeployToEnvironment` need no change.

## Web

- `environments/environments-view.tsx`: `toggleActive` mutation (toast states
  "deploys stop; running services keep running"), per-row `pausingId`.
- `_components/environments/EnvironmentsTable.tsx` (row): Pause/Play action per
  environment with the same consequence in the tooltip/aria-label.
- `environments/[environmentId]/environment-view.tsx` (editor/detail): the dead
  disabled "Resume" placeholder is replaced by a working Pause/Resume button and
  a consequence sentence; the "API does not accept isActive" copy is gone.
- `useUpdateProjectEnvironment` is generated from the contract, so it exposes
  `isActive` with no hook change.

## Deviations / coordinator

- `EnvironmentsTable.tsx` lives at `projects/_components/environments/`, outside
  the listed owned paths, but it is the environment row the task requires;
  changed only the action column + props.
- `EnvironmentFormDialog` (edit dialog) was left unchanged: pause lives on the
  row and detail as specified; adding a form checkbox would duplicate it.
- Route `/environments/:envId` was moved by another wave during this work; the
  detail file's relative `_components` imports were fixed to the new depth.
- No `dr:build`, type-check or tests were run. `route.info.ts` still carries the
  old `...ConfigurationEnvironments...` route name until the coordinator regenerates.
