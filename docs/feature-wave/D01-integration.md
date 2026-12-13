# D01 integration — operator actions

Feature 1 (node lifecycle, W1), Feature 2 (replica scale, W2 runtime + W3
BFF/dashboard) and Feature 3 (deployment action centre, W3). Workers edited no
shared files; this doc is the primary's wiring record. Items already on disk
are stated with `file:line` instead of a snippet; the snippets that remain are
exact and ready to apply.

State at writing (verified against the working tree):

| Piece                                               | State                                                  |
| --------------------------------------------------- | ------------------------------------------------------ |
| W1 fleet node lifecycle                             | Committed (`b25514552`)                                |
| W2 runtime scale contracts + `auditRecorded`        | Committed (`0ca9294d8`)                                |
| W2 runtime controller handler + module providers    | Wired in the primary's working tree (uncommitted diff) |
| W3 BFF contracts/service/controller + dashboard     | In the working tree (W3 owned paths only)              |
| W1 schema barrel/ownership/migration                | On disk (see §1)                                       |
| Schema `package.json` export for node-drain-state   | **Missing — snippet in §1**                            |
| Runtime deployment barrel `export * from './scale'` | **Missing — snippet in §2**                            |

---

## 1. Schema (W1) — node drain state

Already on disk, verified:

- `packages/schema/src/global/fleet/index.ts:14`

    ```ts
    export * from './node-drain-state'
    ```

- `packages/schema/src/ownership/table-ownership.ts:334-335` (with its `// D01:` comment)

    ```ts
    node_drain_states: 'fleet',
    ```

- Migration already present:
  `packages/schema/migrations/global/20261215000000_0179_node_drain_states/migration.sql`
  (note: the directory timestamp is `20261215000000`, not the `20261213133000`
  quoted in early briefs).

Remaining snippet — `packages/schema/package.json`, insert immediately after
the `node-network-config` export block (currently lines 78–82), mirroring its
types/dist paths exactly:

```json
        "./global/fleet/node-drain-state": {
            "types": "./dist/types/global/fleet/node-drain-state.d.ts",
            "import": "./dist/esm/global/fleet/node-drain-state.mjs",
            "require": "./dist/cjs/global/fleet/node-drain-state.js"
        },
```

## 2. Runtime scale wiring (W2)

Already wired by the primary — stated with locations, no snippet needed:

- **Contract import** — `packages/contracts/runtime/modules/deployment/index.ts:43`
  (committed in `0ca9294d8`):

    ```ts
    import { deploymentScalePreviewContract } from './scale'
    ```

- **Router** — `packages/contracts/runtime/modules/deployment/index.ts:148-149`,
  `scalePreview` immediately after `scale`, before `trigger` (committed):

    ```ts
    scale: deploymentScaleContract,
    scalePreview: deploymentScalePreviewContract,
    ```

- **`auditRecorded` on the apply output** —
  `packages/contracts/runtime/modules/deployment/crud.ts:579-580` (committed).
  The wording on disk differs slightly from W2's suggested comment; both say
  the same thing:

    ```ts
    /** False when the scale succeeded but its audit row did not (said, never disguised). */
    auditRecorded: z.boolean(),
    ```

- **Controller imports repointed** —
  `apps/api/tier/runtime/src/modules/deployment/controllers/deployment.controller.ts:38-39`:

    ```ts
    import { DeploymentScalePreviewService } from '../services/deployment-scale/deployment-scale-preview.service'
    import { DeploymentScaleService } from '../services/deployment-scale/deployment-scale.service'
    ```

- **Controller handler** — `deployment.controller.ts:389-404`: `@Implement(deploymentContract.scalePreview)`
  after `scale()`, `requireAuth()` + the single `accessDeferred(READ_SCOPE_REASON)`,
  calling `DeploymentScalePreviewService.preview({ serviceId: input.params.serviceId, replicas: input.body.replicas, requesterId: callerId(context), requesterPlatformRole: DeploymentController.resolvePlatformRole(context) })`.
  Preview proves **read** access inside the service (`assertReadAccess`); apply
  proves write access. (Working-tree diff at writing; commit with the rest of
  the runtime wiring.)

- **Module imports + providers** —
  `apps/api/tier/runtime/src/modules/deployment/deployment.module.ts:151-152`
  (imports repointed to the `deployment-scale/` subdir) and `:896-903`:

    ```ts
    {
        provide: DeploymentScalePreviewService,
        useClass: DeploymentScalePreviewService.live,
    },
    ```

    immediately after the existing `DeploymentScaleService` provider.

Remaining snippet — **barrel export** in
`packages/contracts/runtime/modules/deployment/index.ts`, after
`export * from './crud'` (currently line 232):

```ts
export * from './scale'
```

Nothing else in W2 needs wiring. Optional simplification, not required: the
BFF binds the preview through its own one-procedure router
(`runtimeScalePreviewRouter` in
`apps/api/tier/bff/src/modules/releases/releases.ports.ts`, mirroring the
passport router precedent) because the aggregate client did not carry
`scalePreview` when W3 was written. Now that the aggregate does, the primary
may instead call `deployments.scalePreview(...)` in
`ReleasesService.scalePreview` and delete the local router; behaviour and
paths are identical either way.

Guardrail facts the UI copy relies on (W2 audit): one shared evaluator for
preview and apply, precedence `no_successful_deployment → non_swarm_service →
quota → environment min/max → autoscale ceiling → scale-to-zero → capacity`.
Scale-to-zero is declared via autoscaling `minReplicas == 0` **or** an enabled
auto-sleep policy for the environment. The autoscaling minimum never refuses a
manual scale-down (only the ceiling binds), and unknown capacity never blocks
apply.

## 3. W1 contract rename — done

`bffFleetPreviewNodeLifecycleContract` / `bffFleetApplyNodeLifecycleContract`
in `packages/contracts/bff/modules/fleet.ts:1190,1199` (router keys at
`:1558-1559`). No action.

## 4. W3's own wiring needs, final gates, degraded paths

### W3 wiring needs (primary)

- **Nothing in shared files.** W3's BFF additions live entirely in owned
  paths: contracts + router keys (`actionCentre`, `scalePreview`,
  `scaleApply`) in `packages/contracts/bff/modules/releases.ts`, service
  methods on the existing `ReleasesService.live` (already provided by
  `releases.module.ts` — no new provider), controller procedures each with
  exactly one access middleware (`accessDelegated`), dashboard endpoints/
  hooks/models/components.
- **Regenerate the usual artifacts** for the three new BFF procedures
  (`releases.actionCentre`, `releases.scalePreview`, `releases.scaleApply`)
  the way commit `08324a661` regenerated snapshot/SDK/reference for the
  wave's procedures: contracts `dist` rebuild + the repo's snapshot regen.
  Until the BFF contracts `dist` is rebuilt, consumers typed from `dist`
  cannot see the new exports (source-mapped checks in this tree already can).
- **Optional tightening:** the BFF apply schema keeps
  `auditRecorded: z.boolean().nullable()` with `null` = "runtime did not
  report it". Since `crud.ts` now requires the field, the primary may tighten
  it to `z.boolean()` and simplify the mapping in `ReleasesService.scaleApply`
  after the dist rebuild. Not required for correctness.
- **Commit order note:** `releases.controller.ts` / `releases.service.ts` /
  `page.tsx` also carry other bundles' in-flight hunks (release insights E09).
  Cherry-pick by hunk if needed; W3's hunks are the additive blocks around
  cancel/retry/rollback, the three new procedures, and the action bar/scale
  control mounts.

### Blockers found in the shared tree (not W3's files, primary's call)

- **`check:contract-implementations` — resolved during the run.** It
  initially exited 1 on duplicate constants owned by another bundle
  (`serviceVariables*Contract` declared in both
  `packages/contracts/project/modules/service/env-import-contracts.ts` and
  `packages/contracts/bff/modules/services.ts`); that bundle renamed its
  side, and the final pass (below) exits 0 with all 1,719 procedures
  implemented. W3's three constants (`bffReleaseActionCentreContract`,
  `bffReleaseScalePreviewContract`, `bffReleaseScaleApplyContract`) were
  each declared exactly once throughout.
- **One dashboard models test failure, another bundle's hunk:**
  `models.spec.ts > node-step timeline wording > signs a delta…` expects
  `signedDurationMs(-400)` to be `−0.4 s` but E04's `signedDurationMs`
  (kept byte-for-byte, not W3's to edit) returns `−400 ms`. W3's scale
  tests in the same file pass (37 passed / 1 failed in the file overall).
- **Transient (resolved during the run):** the existing BFF releases suites
  initially failed to load on another bundle's in-flight
  `@deployer/project-contracts/modules/project/collaborators` subpath
  (`packages/contracts/bff/modules/projects.ts:20,119`). That bundle landed
  its export mid-run; on the final pass those suites run green (below).
- **Runtime tier baseline (~2,033 errors, W2 audit):** the services-move
  breakage, including grouped errors in W2's committed files from upstream
  degraded types. Targeted runtime specs are the gate there (W2: 2 files /
  33 tests passed, workspace-form). Not W3's to fix.

### Degraded paths (honest by design)

- **Action centre, rollback:** offered only for a settled release. The
  runtime's default state-machine policy also allows some in-flight sources;
  the centre keeps the release page's long-standing gate and says so
  ("still moving … Cancel it first") instead of offering a race.
- **Action centre, retry:** refused unless the sealed manifest was read and
  verified. The runtime retry endpoint itself would rebuild from the saved
  source configuration without a verified manifest; the centre is
  deliberately fail-closed and its refusal sentence says the basis
  ("a retry that reuses the sealed manifest is not offered"), never claiming
  the endpoint would refuse.
- **Action centre unread facts:** approval unread, rollback targets unread,
  or passport read failed ⇒ the dependent action is unavailable with that
  reason stated. Cancel does not depend on the approval read (the runtime
  settles a parked approval itself on cancel).
- **Action centre read failure:** the bar shows the typed error verbatim and
  offers nothing. In practice the centre fails only when the release detail
  itself fails (the page is already blank then); a passport failure is
  absorbed into the manifest-unread refusal above.
- **Scale preview against an older runtime build:** if the runtime tier
  serving the BFF predates the `scalePreview` handler, the preview call
  fails and the dashboard shows that error verbatim; Apply (the pre-existing
  `scale` procedure) is unaffected.
- **Scale apply audit:** `auditRecorded: false` (engine scaled, audit write
  failed) renders as its own sentence in the dashboard, never as success or
  failure of the scale itself.

### Final gate list (commands run by W3, exact results)

Targeted vitest (workspace form; the root form fails pre-existing on the
`example-nest-runtime` vitest config — not D01's to fix):

```
apps/api/tier/bff:  bun --bun x vitest run release-action-centre.spec.ts
  releases-scale.service.spec.ts releases.service.spec.ts
  release-mappers.spec.ts release-diagnosis.spec.ts
  → Test Files 5 passed (5), Tests 108 passed (108)
apps/dashboard:     bun --bun x vitest run src/domains/releases/models.spec.ts
  → 37 passed, 1 failed — the failure is E04's `signedDurationMs` timeline
    test above (foreign hunk, kept as-is); W3's scale tests pass.
```

Type checks, one workspace at a time (`bun check --no-script`, final pass —
the tree moved during the run as other bundles landed; counts below are the
last run's exact output):

```
packages/contracts/bff → ✓ No type errors in 97 files.
apps/api/tier/bff      → 5 errors / 4 files (main.ts,
  watch-delivery.consumer.spec, environment-pause.service ×2,
  service-runtime.service). None in W3's releases files.
apps/dashboard         → 8 errors / 6 files (services runtime-view,
  settings/notifications/page.tsx, access template-model.spec,
  inbox maintenance-hooks, services-index model + spec). None in
  domains/releases or the release page/components.
```

Other gates:

```
bun run check:contract-implementations → exit 0:
  "OK: 1719 procedures across 7 contract packages are implemented, and every
  @Implement/procedure() and delegation resolves." (1 deferred:
  setupContract.getPreflight, by design.)
bun fmt <all W3-touched files>        → done (9 files reformatted).
Root guards check:access-requirements / abort-signal / dashboard-polling /
design-tokens: already red pre-existing per brief; not run, not touched, no
baseline/ledger entries added. W3 adds no refetchInterval/setInterval, no
literal style values, no un-abortable Effect.tryPromise, and no type
assertions in production code (one `as never` in the scale spec's port fake,
following this tier's existing spec pattern).
```
