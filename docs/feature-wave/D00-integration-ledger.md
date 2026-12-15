# D-wave integration ledger

The primary keeps this file while the ten bundles land. A bundle is only
"integrated" when every line below is true for its rows, and the shared-file
wiring from its `Dxx-integration.md` has been applied.

## Shared-file wiring (primary-owned)

These files are edited by the primary only, once per bundle, from the snippets
in `docs/feature-wave/Dxx-integration.md`:

| File                                               | What a bundle adds                           |
| -------------------------------------------------- | -------------------------------------------- |
| `packages/schema/src/global/<home>/index.ts`       | one `export * from './<module>'`             |
| `packages/schema/src/ownership/table-ownership.ts` | one claim per exported table                 |
| `packages/contracts/<tier>/index.ts`               | one contract re-export                       |
| `apps/api/tier/bff/src/bff.module.ts`              | one module registration                      |
| `apps/api/tier/bff/src/orpc/*`                     | endpoint map entries                         |
| dashboard nav / app modules                        | a route mount, where the bundle has a screen |

## Schema registration state

Every D table must be (a) defined in a schema source, (b) re-exported from the
barrel above it, and (c) claimed exactly once in `table-ownership.ts`.
`table-ownership.spec.ts` and `global-migrations.spec.ts` are the checks.

| Slot | Table                              | Schema source                            | Barrel | Claimed | Bundle |
| ---- | ---------------------------------- | ---------------------------------------- | ------ | ------- | ------ |
| 0179 | `node_drain_states`                | `global/fleet/node-drain-state.ts`       | ☐      | ☐       | D01    |
| 0185 | `template_verifications`           | `global/project/template-marketplace.ts` | ☐      | ☐       | D03    |
| 0188 | `dev_sessions`                     | `global/runtime/dev-session.ts`          | ☑      | ☑       | D04    |
| 0189 | `service_environment_capabilities` | `global/runtime/dev-session.ts`          | ☑      | ☑       | D04    |
| 0190 | `dev_session_events`               | `global/runtime/dev-session.ts`          | ☑      | ☑       | D04    |
| 0191 | `resource_comments`                | `global/project/resource-comment.ts`     | ☐      | ☐       | D05    |
| 0191 | `resource_comment_mentions`        | `global/project/resource-comment.ts`     | ☐      | ☐       | D05    |
| 0191 | `resource_comment_revisions`       | `global/project/resource-comment.ts`     | ☐      | ☐       | D05    |
| 0192 | `project_activity_events`          | `global/project/project-activity.ts`     | ☐      | ☐       | D05    |
| 0193 | `watch_subscriptions`              | `global/project/watch-subscription.ts`   | ☐      | ☐       | D05    |
| 0194 | `saved_views`                      | `global/platform/saved-view.ts`          | ☐      | ☐       | D06    |
| 0195 | `recent_resources`                 | `global/platform/recent-resource.ts`     | ☐      | ☐       | D06    |
| 0196 | `favourite_resources`              | `global/platform/recent-resource.ts`     | ☐      | ☐       | D06    |
| 0197 | `billing_plan_change`              | `global/billing/plan-change.ts`          | ☐      | ☐       | D07    |
| 0198 | `billing_invoice_artifact`         | `global/billing/invoice-artifact.ts`     | ☐      | ☐       | D07    |
| 0200 | `diagnostic_bundles`               | `global/platform/diagnostic-bundle.ts`   | ☐      | ☐       | D08    |
| 0201 | `diagnostic_bundle_uploads`        | `global/platform/diagnostic-bundle.ts`   | ☐      | ☐       | D08    |
| 0203 | `onboarding_progress`              | `global/platform/onboarding-progress.ts` | ☐      | ☐       | D09    |
| 0204 | `health_sweep_runs`                | `global/platform/health-sweep.ts`        | ☐      | ☐       | D09    |

Slots `0180`–`0184`, `0186`–`0187`, `0199`, `0202`, `0205`–`0208` are reserved
but not yet used by any bundle; the renumbering pass keeps the final sequence
dense in slot order, so an unused slot simply does not appear.

## Migration renumbering

The migrator sorts **directory names**, and independent managers chose
colliding timestamps (`20261213133000` appears in four bundles; D05 used the
next day). The primary renumbers all D migrations into one monotonic sequence
`2026121400<nn>00_<slot>_<name>` at integration, so directory order equals slot
order. Verified safe: the only cross-slot foreign key in the D range is
`0201 → diagnostic_bundles` (created by `0200`, i.e. earlier). Re-run that check
after the last bundle lands.

## Two worktree-only gates that cannot run here

- `bun run check:quality-ratchet` drives turbo over every workspace. This
  worktree has `vendor/` copied in (needed for the pre-built package types) and
  the committed standalone lockfile, which does not list the vendor workspaces,
  so turbo discovery fails with `Workspace 'vendor/packages/…' not found in
lockfile`. Run it in CI, where the lockfile and the tree agree.
- Root `bun run build:types` likewise: the relay app no longer declares it, but
  a root turbo run in this worktree hits the same vendor/lock tension. Per-
  workspace `bun check --no-script` is the gate used here.

Both are worktree artifacts, not branch defects: the pushed tree is the same
commit CI will check out.

## Guard state expected at the end

All of these are green on `dwave` today and must stay green:

`check:access-requirements`, `check:abort-signal`, `check:dashboard-polling`,
`check:design-tokens`, `check:a11y-audit`, `check:package-subpath-imports`.
