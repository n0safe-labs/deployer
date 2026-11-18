# F6 — Environment clone manifest, diff, promotion

## Created

- `environments/compare/{route.info.ts,page.tsx,compare-view.tsx}` — URL-backed
  compare at `/projects/:id/environments/compare?a=&b=`; pair written with
  `router.replace`, stale/partial pairs fall back to the first two environments.
  Sections: rules (changed rows only), variables (disabled, reason shown),
  service membership (union of enabled links).
- `_components/environments/environment-diff.ts` — pure `diffRules` /
  `diffMembership` (+ `isEnabledIn`); used by compare and the promote dry run.
  Self-check: `environment-diff.test.ts`.
- `_components/environments/CloneManifest.tsx` — copied / not-copied list shown
  inside the existing clone dialog.
- `_components/environments/PromoteEnvironmentDialog.tsx` — target select,
  dry-run rules table (target now → source after), apply via
  `useUpdateProjectEnvironment({ rules })`. No deploy is triggered.

## Edited

- `environments/environments-view.tsx` — header `Compare` action (disabled with
  a reason below two environments); description no longer claims per-environment
  variables.
- `environments/[environmentId]/environment-view.tsx` — `Promote to…` in the
  header (disabled when there is no other environment), wired to the dialog.
- `environments/[environmentId]/page.tsx` — prefetch `listEnvironments` for the
  dialog's target list.
- `_components/environments/EnvironmentFormDialog.tsx` — renders
  `CloneManifest` in clone mode. Pause/resume (C2) untouched.

## Sources of truth used (no new API)

- Clone payload = `project.service.ts#cloneEnvironment`: kind, rules, trigger,
  description, domainConfig, deploymentConfig; metadata dropped. No `include`
  flags exist in the clone contract, so the manifest states what the server
  already does instead of pretending to opt in/out.
- Promotion payload = `PUT /projects/:id/environments/:environmentId` `rules`
  only (the update contract's remaining fields are identity/danger).

## Could not do

- **Variables diff / promotion** — environments have no `variables` column or
  field; `/config/environment` returns project-level `default|production|
  staging|development…` keys only. Compare section says "Not available" with
  the reason; promotion copies rules only. Needs the env-level variables
  contract (proposal 39, feature #4) before either can ship.
- **Clone `include` flags** — would need a contract change; out of this wave.
- **Audit entry for promotion** — no audit write endpoint exists; nothing is
  logged client-side.
- Membership promotion was not offered (not part of the env payload).

## Coordinator

- Run `dr:build`: new route `AuthDashboardProjectsProjectIdEnvironmentsCompare`
  must be generated before the app type-checks.
- Route `/environments/compare` needs no redirect (new path).
- `EnvironmentsTable.tsx` still renders the legacy `env.type` column and the
  legacy "Legacy type" fact on the detail — proposal 39 deletes both, left here
  because this task did not include the cut.
