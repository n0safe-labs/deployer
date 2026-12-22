# I06 — Delivery, setup, upgrade & game days: integration handoff

Bundle **I06** of the I-wave (`docs/feature-wave/I00-roadmap.md`): Setup v2 signed join
codes + cluster spec revisions + join preview; pull-by-agent canary self-upgrade with
signed release target + SLO soak + pre-authorized rollback + migration compatibility
preflight + agent-last rollout; migration compatibility / N-1 version-skew + expand/contract
gates + schema-version writers/consensus + join/readiness refusals; safe-fault Game Day
drills (reversible fault injection catalogue, preconditions, fault ports, timeline/metrics,
RTO report); service-draft deploy gate + queue/schedule/scale guards.

Worktree `/Users/mathis/.local/share/opencode/worktree/iwave`, branch `iwave`, base
`7e403e6b8` (includes H-wave). No manager or worker committed or pushed. Primary owns shared
wiring/artifacts. Concurrent I-wave changes in the tree were preserved; I06 did **not** edit
shared integration files (global schema/service/local barrels, `table-ownership.ts`,
contracts/BFF barrels, app module registrations, root `package.json`/`bun.lock`/turbo,
`infra/**`, `.github/workflows/ci.yml`, dashboard shell/nav/routes/settings-areas). Exact
snippets are in §4; primary applies them and regenerates OpenAPI/SDK/docs/allowlists once.

## 1. Slots, tables and migrations

I06 owns slots **0393–0397** (`20261216023400`–`20261216023800`, one minute per slot).

| Slot | Migration                                                                                  | Status / change                                                                                                                                                                                                                                                                         |
| ---- | ------------------------------------------------------------------------------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 0393 | `packages/schema/migrations/global/20261216023400_0393_cluster_setup/migration.sql`        | **used** — `cluster_spec_revisions`, `cluster_join_capabilities`, `cluster_setup_signing_keys` (Drizzle `packages/schema/src/global/fleet/cluster-setup.ts`, migration spec `packages/schema/src/global/fleet/cluster-setup-migration.spec.ts`).                                        |
| 0394 | `20261216023500_0394_*`                                                                    | **unused / reserved** — no global migration. Feature 2 keeps orchestrator-local canary state in SQLite migration `packages/schema/migrations/local/0019_canary_upgrade.sql` (sequential local migration after `0018_deployed_release.sql`; not a global slot).                          |
| 0395 | `20261216023600_0395_*`                                                                    | **unused / reserved** — feature 3 writes existing `schema_version` and `cluster_migration_state` tables (migration `0011_mesh_coordination_tables`); no schema change.                                                                                                                  |
| 0396 | `packages/schema/migrations/global/20261216023700_0396_safe_fault_game_days/migration.sql` | **used** — `fleet_safe_fault_drills`, `fleet_safe_fault_injections`, `fleet_safe_fault_timeline`, `fleet_safe_fault_audit_events` (Drizzle `packages/schema/src/global/fleet/game-day-drills.ts`, migration spec `packages/schema/src/global/fleet/game-day-drills-migration.spec.ts`). |
| 0397 | `20261216023800_0397_*`                                                                    | **unused / reserved** — feature 5 adds no schema; it guards existing `services.state = 'draft'`.                                                                                                                                                                                        |

No shipped slot reused; no old migration edited. Local SQLite migration 0019 is in the local
migration sequence (not a global slot); `canary_upgrade_*` tables are node-local and not in
`TABLE_OWNERSHIP`.

## 2. Files changed (all feature-owned)

### Feature 1 — Setup v2 signed join codes + cluster spec revisions + join preview

- Schema: `packages/schema/src/global/fleet/cluster-setup.ts`, `packages/schema/src/global/fleet/cluster-setup-migration.spec.ts`, `packages/schema/migrations/global/20261216023400_0393_cluster_setup/migration.sql`
- Contracts: `packages/contracts/entities/src/entities/setup/index.ts` (appended setup cluster/join-code schemas), `packages/contracts/bff/modules/setup/app.contract.ts` (appended `previewJoinCode`), `packages/contracts/fleet/modules/cluster-setup/{schemas.ts,contract.ts,index.ts}`
- Fleet: `apps/api/tier/fleet/src/modules/cluster-setup/{cluster-setup.rules.ts,cluster-setup.errors.ts,cluster-setup.repository.ts,cluster-setup.service.ts,cluster-setup.module.ts,controllers/cluster-setup.controller.ts}` + specs `cluster-setup.rules.spec.ts`, `cluster-setup.service.spec.ts`, `controllers/cluster-setup.controller.spec.ts`
- Orchestrator setup wizard: `apps/api/tier/orchestrator/src/modules/setup-wizard/mesh-onboarding/signed-join-code.ts`, `signed-join-code.spec.ts`, `mesh-onboarding.service.ts` (+ spec), `apps/api/tier/orchestrator/src/modules/setup-wizard/wizard.controller.ts` (+ spec)

### Feature 2 — Pull-by-agent canary self-upgrade

- Local schema/migration: `packages/schema/src/local/canary-upgrade.ts`, `packages/schema/src/local/canary-upgrade-migration.spec.ts`, `packages/schema/migrations/local/0019_canary_upgrade.sql`
- Contracts: `packages/contracts/orchestrator/modules/orchestrator/index.ts` (appended canary schemas + 7 procedures: `canaryPrepare`, `canaryStart`, `canaryReportAgentStatus`, `canaryCompleteSoak`, `canaryRollback`, `canaryStatus`, `canaryReport`)
- Orchestrator module: `apps/api/tier/orchestrator/src/modules/canary-upgrade/{canary-upgrade.rules.ts,canary-upgrade.ports.ts,canary-upgrade.errors.ts,canary-upgrade.repository.ts,canary-upgrade.service.ts,canary-upgrade.controller.ts,canary-upgrade.module.ts}` + specs `canary-upgrade.rules.spec.ts`, `canary-upgrade.repository.spec.ts`, `canary-upgrade.service.spec.ts`
- Existing `modules/upgrade/**` and `service-release/**` were **not** edited (kept self-contained; new module + registration snippet).

### Feature 3 — Migration compatibility / N-1 skew + expand/contract gates

- Fleet: `apps/api/tier/fleet/src/modules/schema-compatibility/{schema-compatibility.rules.ts,schema-compatibility.errors.ts,schema-compatibility.repository.ts,schema-compatibility.service.ts,schema-compatibility.module.ts,controllers/schema-compatibility.controller.ts}` + specs `schema-compatibility.rules.spec.ts`, `schema-compatibility.service.spec.ts`, `controllers/schema-compatibility.controller.spec.ts`
- Contracts: `packages/contracts/fleet/modules/schema-compatibility/{schemas.ts,contract.ts,index.ts}`
- Scripts: `scripts/check-migrations-expand-contract.ts`, `scripts/check-schema-compatibility.ts`, `scripts/__tests__/check-migrations-expand-contract.spec.ts`, `scripts/__tests__/check-schema-compatibility.spec.ts`

### Feature 4 — Safe-fault Game Day drills

- Schema: `packages/schema/src/global/fleet/game-day-drills.ts`, `packages/schema/src/global/fleet/game-day-drills-migration.spec.ts`, `packages/schema/migrations/global/20261216023700_0396_safe_fault_game_days/migration.sql`
- Contracts: `packages/contracts/fleet/modules/game-day-drills/{schemas.ts,contract.ts,index.ts}`
- Fleet: `apps/api/tier/fleet/src/modules/game-day-drills/{game-day-drills.rules.ts,game-day-drills.errors.ts,game-day-drills.ports.ts,game-day-drills.repository.ts,game-day-drills.service.ts,game-day-drills.module.ts,controllers/game-day-drills.controller.ts}` + specs `game-day-drills.rules.spec.ts`, `game-day-drills.service.spec.ts`, `controllers/game-day-drills.controller.spec.ts`
- No edits under `failover-execution/**` (I03 concurrent work preserved); no new `fleet_game_day_drills` reuse.

### Feature 5 — Service-draft deploy gate + queue/schedule/scale guards

- New guard: `apps/api/tier/runtime/src/modules/deployment/rules/service-draft.guard.ts` (+ spec)
- Existing runtime files: `apps/api/tier/runtime/src/core/runtime.errors.ts`; `modules/deployment/repositories/{service-draft-gate.ts,service-draft-gate.spec.ts,deployment.repository.ts}`; `modules/deployment/triggers/deploy-hook/deploy-hook.service.ts` (+ spec); `modules/deployment/queue/deployment-queue/deployment-queue.worker.service.ts` (+ spec); `modules/schedules/repositories/{deployment-schedule.repository.ts,service-schedule.repository.ts}`; `modules/schedules/services/{deployment-schedule-scheduler/deployment-schedule-scheduler.service.ts,service-schedule-runner/service-schedule-runner.service.ts,service-schedule-scheduler/service-schedule-scheduler.service.ts,service-schedule/service-schedule.service.ts}` (+ their specs); `modules/schedule-executors/{schedule-executor.errors.ts,schedule-executor.source.ts,schedule-executor.source.spec.ts}`; `modules/deployment/services/deployment-scale/{deployment-scale.guardrails.ts,deployment-scale.service.ts,deployment-scale.service.spec.ts,deployment-scale-preview.service.spec.ts}`
- Runtime contract enum parity: `packages/contracts/runtime/modules/deployment/scale.ts` (`service_draft`), `packages/contracts/runtime/modules/schedule-executors/schemas.ts` (`service_draft`)
- Did **not** edit `deployment.service.ts`, `deployment.module.ts`, `deployment-execution-workflow/**`, `runtime-door-provisioning/**`, `runtime-app/**`, `database/**` (concurrent I01/I02 work preserved).

### Docs

- `docs/feature-wave/I06-integration.md` (this file)

## 3. Feature summaries

1. **Setup v2 signed join codes + cluster spec revisions + join preview.**
    - Fleet owns persisted numbered cluster spec revisions (`cluster_spec_revisions`, Ed25519-signed
      spec hash, expected-revision CAS conflict), one-time signed join capabilities
      (`cluster_join_capabilities`, only SHA-256 token hash persisted, atomic `issued → used` update
      with expiry/revocation/role-cap checks), and node-local Ed25519 signing keys
      (`cluster_setup_signing_keys`). Token format: `v1.<base64url(JSON payload)>.<base64url(ed25519
signature)>`, signature over UTF-8 bytes of `v1.<payloadB64Url>`; payload carries
      `v:1, kind:'deployer.join', clusterId, clusterName, specRevision, founderAddrs, roleCap
(worker|manager), jti, issuedAt, expiresAt, databaseMode, dashboardEnabled, publicKeyJwk`.
    - Orchestrator `mesh-onboarding` previews the same token locally with no door call/mutation
      (`MeshOnboardingService.previewJoinCode` + `WizardController.previewJoinCode` bound to
      `setupAppContract.previewJoinCode`, `/setup/mesh/join/preview`); malformed/tampered/expired is
      returned as `{valid:false, reasonCode, preview:null}`. Fleet preview additionally checks
      persisted used/revoked/expired/unknown capability state without consuming.
    - Platform-scoped (no tenant org): reads require authenticated `cluster:read`, mutations require
      `cluster:operate` + operator platform role; actor comes from `CurrentActor`, never input.
      Settings→Cluster UI/BFF wiring is primary-applied (§4.4).
2. **Pull-by-agent canary self-upgrade.**
    - Orchestrator-local SQLite journal (`canary_upgrade_rollout`, `canary_upgrade_agent_step`,
      `canary_upgrade_event`, `canary_upgrade_signing_key`) with Ed25519-signed release target and
      signed pre-authorized rollback authorization (persisted, verified for signature+expiry on use;
      no second approval needed for automatic rollback). Migration preflight runs before a rollout is
      persisted and refuses with `SCHEMA_BEHIND`/`SCHEMA_AHEAD`/`SCHEMA_INCOMPATIBLE`/
      `MIGRATION_PREFLIGHT_UNAVAILABLE`. Rollout is control-plane first via `CanaryProvisionerPort`,
      then one canary agent target publish (pull-by-agent), SLO soak (`CanarySoakPort`; burning OR
      unknown metrics trigger automatic pre-authorized rollback), then remaining agents
      (agent-last: remaining agent wave only after soak passes), `succeeded` only after every
      remaining agent reports healthy; failures revert all published agents + control plane and
      persist honest `rolled_back`/`failed`. No polling loop: status is event-driven via
      `reportAgentStatus` and `completeSoak`; clock port controls soak window.
    - Live ports (`CanaryProvisionerPort`, `CanaryAgentPort`, `CanarySoakPort`,
      `MigrationCompatibilityPreflightPort`) refuse typed `dependency_missing` naming dependency +
      manual path until adapters are wired; tests inject fakes.
3. **Migration compatibility / N-1 skew + expand/contract gates.**
    - Fleet `SchemaCompatibilityService` over existing `schema_version` and
      `cluster_migration_state`: `reportNodeSchemaVersion` writer (upsert + `lastVerification`),
      `recomputeConsensus` (active node rows required; consensus = common applied migration or shared
      schema version; optimistic `recordVersion` CAS; conflict typed; missing rows/state refused, never
      fabricated), `checkJoin`, `checkReadiness`, `checkUpgrade`, `matrix`, `status`.
    - Pure rules: codes `SCHEMA_BEHIND`, `SCHEMA_AHEAD`, `SCHEMA_INCOMPATIBLE`, `SCHEMA_STATE_UNKNOWN`;
      local behind consensus or app below required → `SCHEMA_BEHIND`; local ahead → `SCHEMA_AHEAD`;
      unparseable/missing state → refusal naming dependency; N-1 join allowed only when explicitly
      enabled and local schema equals the previous schema and app meets floor; upgrade accepts N→N+1
      minor, refuses N→N+2, downgrade, schema regression, major mismatch.
    - New scripts: `scripts/check-migrations-expand-contract.ts` (CI expand/contract lint: additive
      passes; destructive DDL requires `-- expand-contract: contract` + earlier migration touching
      same table; `ADD COLUMN NOT NULL` without DEFAULT requires `-- backfill:` marker; pure exported
      checker + CLI `--base`/`--files`) and `scripts/check-schema-compatibility.ts` (pre-pull schema
      gate CLI with manifest/flags; typed JSON refusal + exit 1; missing inputs never healthy).
4. **Safe-fault Game Day drills.**
    - New fleet module `game-day-drills` (distinct from I03-owned `failover-execution`/H09
      `fleet_game_day_drills`) over new tenant-scoped tables `fleet_safe_fault_drills`,
      `fleet_safe_fault_injections`, `fleet_safe_fault_timeline`, `fleet_safe_fault_audit_events`.
      Catalogue: `stop_replica`, `kill_pg_task`, `drop_wireguard`, `block_api_door` — all reversible
      with inject/restore ports.
    - Preconditions before any injection: multi-node (`multi_node_required`, active nodes ≥2),
      fresh backup (`fresh_backup_required`, completed backup within `maxBackupAgeMs`; unavailable
      facts never healthy), blast cap (`blast_cap_exceeded`, affected targets/services > `blastCap`),
      abort availability (`abort_unavailable`); refusals persist `blocked` + code/dependency/manual
      path and throw typed `SAFE_FAULT_REFUSED` (424).
    - Execution persists timeline/injection state, injects sequentially, observes via one-shot clock
      wait, checks cooperative abort, reverts/verifies in reverse order (stop replica restore; PG
      recovery verification; WireGuard restore; API door unblock), computes `injectionMs`,
      `observationMs`, `recoveryMs`, `rtoMs` and persists a signed-shape RTO report only when
      completed/aborted; injection/revert failures persist `failed`/`revert_failed` honestly and
      `report` refuses `report_not_ready` until a persisted report exists. Cross-tenant
      list/get/abort/report are scoped by `currentOrganizationId()`; actor from `CurrentActor`.
    - Live fault/facts ports refuse typed `dependency_missing` naming capability + manual path;
      tests inject fakes proving effectful inject/revert and persistence.
5. **Service-draft deploy gate + queue/schedule/scale guards.**
    - New pure `service-draft.guard.ts` (`service_draft`, reason, `assertServiceNotDraft`,
      `evaluateServiceDraftGate`); `DeploymentRefusalCode` gains `'service_draft'`;
      `assertServiceDeployable` now delegates so seed-reading resolution paths fail with
      `DeploymentRefused({code:'service_draft'})` instead of generic `RuntimeInvalid`.
    - Explicit guards: deploy-hook checks `findServiceDeployHook().state === 'draft'` before
      dispatch; queue worker re-checks `DeploymentRepository.getServiceDeployState` before build;
      service schedules create/update/runNow refuse, tick query filters `services.state='active'`,
      runner/scheduler skip drafts; external schedule executor source refuses `service_draft` and
      deployment schedule repository filters `state='active'` + scheduler skips defensively; scale
      apply/preview refuse `service_draft` before seed/engine (preview result code `service_draft`
      mapped to typed `DeploymentRefused`). Legacy active/null rows still allowed.

## 4. Shared wiring snippets (primary applies)

### 4.1 Schema barrels + table ownership

`packages/schema/src/global/fleet/index.ts` — append:

```ts
export * from './cluster-setup'
export * from './game-day-drills'
```

`packages/schema/src/service/fleet/index.ts` — append:

```ts
export {
    clusterJoinCapabilities,
    clusterSetupSigningKeys,
    clusterSpecRevisions,
} from '../../global/fleet/cluster-setup'
export {
    fleetSafeFaultAuditEvents,
    fleetSafeFaultDrills,
    fleetSafeFaultInjections,
    fleetSafeFaultTimeline,
} from '../../global/fleet/game-day-drills'
```

`packages/schema/src/local/index.ts` — append (deep import `@deployer/schema/local/canary-upgrade` is
used by the orchestrator repository; barrel export is for parity):

```ts
export * from './canary-upgrade'
```

`packages/schema/src/ownership/table-ownership.ts` — add to `TABLE_OWNERSHIP`:

```ts
    // I06 F1: cluster setup spec revisions, join capabilities, signing keys.
    cluster_spec_revisions: 'fleet',
    cluster_join_capabilities: 'fleet',
    cluster_setup_signing_keys: 'fleet',
    // I06 F4: safe-fault game day drills.
    fleet_safe_fault_drills: 'fleet',
    fleet_safe_fault_injections: 'fleet',
    fleet_safe_fault_timeline: 'fleet',
    fleet_safe_fault_audit_events: 'fleet',
```

(`schema_version` is already owned by `platform`; `cluster_migration_state` by `fleet`. Local
`canary_upgrade_*` tables are node-local and not in the ownership registry.)

### 4.2 Fleet contracts (`packages/contracts/fleet/index.ts`)

Add exports/imports/namespaces:

```ts
export * from './modules/cluster-setup'
export * from './modules/schema-compatibility'
export * from './modules/game-day-drills'

import { clusterSetupContract } from './modules/cluster-setup'
import { schemaCompatibilityContract } from './modules/schema-compatibility'
import { safeFaultDrillsContract } from './modules/game-day-drills'

// fleetServiceContract type: add
    clusterSetup: typeof clusterSetupContract
    schemaCompatibility: typeof schemaCompatibilityContract
    safeFaultDrills: typeof safeFaultDrillsContract

// oc.router({ ... }): add
    clusterSetup: clusterSetupContract,
    schemaCompatibility: schemaCompatibilityContract,
    safeFaultDrills: safeFaultDrillsContract,
```

Contract namespaces/paths: `clusterSetup` (`/cluster-setup/spec`, `/spec` POST, `/revisions`,
`/join-codes`, `/join-codes/preview`, `/join-codes/redeem`, `/join-codes/revoke`);
`schemaCompatibility` (`/schema-compatibility/report`, `/consensus/recompute`, `/check-join`,
`/check-readiness`, `/check-upgrade`, `/matrix`, `/status`); `safeFaultDrills`
(`/safe-fault-drills/catalogue`, `/drills`, `/drills/start`, `/drills/abort`, `/drills/get`,
`/drills/report`).

### 4.3 Fleet app module (`apps/api/tier/fleet/src/app.module.ts`)

```ts
import { ClusterSetupModule } from './modules/cluster-setup/cluster-setup.module'
import { GameDayDrillsModule } from './modules/game-day-drills/game-day-drills.module'
import { SchemaCompatibilityModule } from './modules/schema-compatibility/schema-compatibility.module'

// imports array:
    ClusterSetupModule,
    SchemaCompatibilityModule,
    GameDayDrillsModule,
```

### 4.4 BFF delegation + dashboard Settings → Cluster (unified surface)

All three fleet modules follow the existing `failover-execution` BFF pattern (new feature-owned
files; do not edit shared barrels except the listed BFF index/app-module wiring):

- `packages/contracts/bff/modules/cluster-setup/{schemas.ts,contract.ts,index.ts}`: re-export fleet
  cluster-setup schemas/errors; `bffClusterSetupContract` paths under `/fleet/cluster-setup/*`
  (`getSpec` GET `/spec`, `reviseSpec` POST `/spec`, `listRevisions` GET `/revisions`,
  `issueJoinCode` POST `/join-codes`, `previewJoinCode` POST `/join-codes/preview`, `redeemJoinCode`
  POST `/join-codes/redeem`, `revokeJoinCode` POST `/join-codes/revoke`). Export from
  `packages/contracts/bff/index.ts`, add `clusterSetup` namespace to BFF contract shape/router.
- `packages/contracts/bff/modules/schema-compatibility/{...}`: re-export fleet schemas/errors; paths
  `/fleet/schema-compatibility/*`; add `schemaCompatibility` namespace.
- `packages/contracts/bff/modules/game-day-drills/{...}`: re-export fleet schemas/errors; paths
  `/fleet/safe-fault-drills/*`; add `safeFaultDrills` namespace.
- BFF modules `apps/api/tier/bff/src/modules/{cluster-setup,schema-compatibility,game-day-drills}/`
  each follow this exact shape (swap names/contracts):
    ```ts
    // <feature>.clients.port.ts
    export class ClusterSetupClientsPort extends Context.Service<
        ClusterSetupClientsPort,
        Pick<ServiceClientRegistry, 'effectFor'>
    >()('bff/ClusterSetupClientsPort') {}

    // <feature>.service.ts
    const fleet = (yield * ClusterSetupClientsPort).effectFor(
        'fleet',
        clusterSetupContract
    )
    // methods delegate: clusterSetup.getSpec({ query }), reviseSpec(input),
    // listRevisions({ query }), issueJoinCode(input), previewJoinCode(input),
    // redeemJoinCode(input), revokeJoinCode(input)
    // schemaCompatibility: schemaCompatibilityReport(input),
    // schemaCompatibilityRecomputeConsensus(input), schemaCompatibilityCheckJoin(input),
    // schemaCompatibilityCheckReadiness(input), schemaCompatibilityCheckUpgrade(input),
    // schemaCompatibilityMatrix({ query }), schemaCompatibilityStatus()
    // safeFaultDrills: catalogue({}), create/start/abort(input),
    // get({ query: { drillId } }), list({ query }), report({ query: { drillId } })

    // <feature>.module.ts
    export class ClusterSetupModule extends createModuleContext(
        {
            controllers: [ClusterSetupController],
            providers: [
                {
                    provide: ClusterSetupClientsPort,
                    useExisting: ServiceClientRegistry,
                },
                {
                    provide: ClusterSetupService,
                    useClass: ClusterSetupService.live,
                },
            ],
        },
        ClusterSetupClientsPort,
        ClusterSetupService
    ) {}

    // controller: requireAuth() on every handler; reads accessDelegated(READ_DELEGATED);
    // mutations use accessDelegated(WRITE_DELEGATED) + requirePlatformRole([...CLUSTER_OPERATOR_ROLES])
    ```
    Register the three modules in `apps/api/tier/bff/src/bff.module.ts` imports.
- Dashboard Settings→Cluster wiring (primary; no I06 dashboard edits): add
  `apps/dashboard/src/app/(app)/settings/cluster/{route.info.ts,page.tsx}` (`Route.name:
'SettingsCluster'`), regenerate `apps/dashboard/src/routes/index.ts`, add `SettingsCluster` to
  `apps/dashboard/src/lib/nav/nav.ts` and a `platform` entry in `SETTINGS_AREAS`
  (`apps/dashboard/src/app/(app)/settings/settings-areas.ts`):
    ```ts
    {
        href: SettingsCluster(),
        title: 'Cluster',
        description:
            'The cluster spec, signed join codes and spec revisions every node inherits.',
        icon: Layers,
        group: 'platform',
    }
    ```
    The page reads `clusterSetup.getSpec`/`listRevisions`; mutations (revise spec, issue/preview/revoke
    join code) are operator-gated (`cluster:operate` + operator role). Add `SettingsCluster` import to
    settings-areas and nav imports; regenerate routes/OpenAPI/SDK.

### 4.5 Orchestrator registrations

`apps/api/tier/orchestrator/src/app.module.ts` — add to `OrchestratorServiceModule` imports (next to
`SetupEngineModule`/`OrchestratorDomainModule`):

```ts
import { CanaryUpgradeModule } from './modules/canary-upgrade/canary-upgrade.module'

    CanaryUpgradeModule,
```

Setup preview is already wired through existing `WizardModule`/`WizardController` and
`setupAppContract`; no new module registration. Setup claim edge `/^\/setup\/mesh(?:\/|$)/` already
guards `/setup/mesh/join/preview` (no `apps/setup` change needed).

Build artifact note: orchestrator repository imports `@deployer/schema/local/canary-upgrade` by deep
path; schema package wildcard exports point at `dist`. Primary must emit schema package artifacts
(`build`/`build:types`) so `dist/esm/local/canary-upgrade.mjs`, `dist/types/local/canary-upgrade.d.ts`
and copied `0019_canary_upgrade.sql` exist; likewise rebuild `@deployer/contracts-entities` /
`@deployer/orchestrator-contracts` after the appended schemas/procedures.

### 4.6 CI / scripts / pre-pull gate

Root `package.json` scripts:

```json
"check:migrations-expand-contract": "bun --bun scripts/check-migrations-expand-contract.ts",
"check:migrations-expand-contract:test": "bun --bun vitest run --config scripts/vitest.config.mts scripts/__tests__/check-migrations-expand-contract.spec.ts scripts/__tests__/check-schema-compatibility.spec.ts"
```

`scripts/vitest.config.mts` include additions:

```ts
'scripts/__tests__/check-migrations-expand-contract.spec.ts',
'scripts/__tests__/check-schema-compatibility.spec.ts',
```

`.github/workflows/ci.yml` `checks.scripts` add the script/test names; add a step:

```yaml
- run: bun --bun scripts/check-migrations-expand-contract.ts --base origin/rewrite-v3
```

`scripts/upgrade.sh` — add before `pull_compose_images()` in both dry-run and real paths:

```bash
schema_compatibility_gate() {
    bun --bun "${SCRIPT_DIR}/check-schema-compatibility.ts" \
        --current-version "${DEPLOYER_INSTALLED_VERSION:?current release version required}" \
        --current-schema "${DEPLOYER_INSTALLED_SCHEMA_GLOBAL:?current global schema required}" \
        --manifest "${DEPLOYER_RELEASE_MANIFEST_FILE:?resolved release manifest required}" \
        ${DEPLOYER_CLUSTER_SCHEMA_GLOBAL:+--cluster-schema "$DEPLOYER_CLUSTER_SCHEMA_GLOBAL"} ||
        die "schema compatibility gate refused the upgrade; no image was pulled"
}
```

Manifest JSON must carry `{release:{version,schema:{global,minAppVersion}}}`; flags override
manifest fields; `--required-app-version`/`--min-app-version` also accepted.

Schema-version writer + consensus hook (wire where node identity + applied global migration folders
are available, e.g. fleet boot/health or orchestrator bootstrap; readiness must run after writer):

```ts
const compatibility = yield * SchemaCompatibilityService
yield *
    compatibility.reportNodeSchemaVersion({
        nodeId,
        schemaVersion: latestAppliedGlobalMigrationFolder,
        appliedMigrations: appliedGlobalMigrationFolders,
        appVersion: DEPLOYER_VERSION,
    })
yield * compatibility.recomputeConsensus({ activeNodeIds })
```

Join/readiness hook snippets:

```ts
// Enrollment.enroll before registry.register:
yield *
    compatibility.checkJoin({
        nodeId: input.nodeId ?? agentNodeId,
        localSchemaVersion: localSchemaFolder,
        appVersion: appVersion ?? DEPLOYER_VERSION,
        allowNMinusOne,
        previousSchemaVersion,
    })
// Fleet readiness / health:
const readiness =
    yield *
    compatibility.checkReadiness({
        nodeId,
        allowNMinusOne,
        previousSchemaVersion,
    })
```

### 4.7 Documentation gate follow-up (primary)

`scripts/check-docs-same-change.ts` maps `packages/schema/src/global/**`,
`packages/contracts/**/modules/**`, `scripts/**` and `docs/feature-wave/**` to docs outside
`docs/feature-wave/**`. Besides this file, the commit must update `docs/architecture/**` (or
`docs/ORPC-TYPE-CONTRACTS.md` for contracts, `docs/docs-governance.md`/`docs/runbooks/**` for
scripts) and regenerate `docs/feature-catalogue.md` (`bun --bun scripts/gen-docs-catalogue.ts`) so
the docs-same-change gate is satisfied. I06 owns no files outside
`docs/feature-wave/I06-integration.md`; primary applies those doc/regeneration edits.

## 5. Typed refusals and degraded paths

### Setup v2 signed join codes

Fleet `CLUSTER_SETUP_REFUSED` (424; payload code/dependency/reason/manualPath) and
`CLUSTER_SETUP_CONFLICT` (409; payload code/reason/currentRevision) cover `cluster_spec_missing`,
`cluster_spec_conflict`, `role_cap_exceeded`, `signing_key_unavailable`,
`join_code_malformed`, `join_code_signature_invalid`, `join_code_expired`, `join_code_used`,
`join_code_revoked`, `join_code_not_found`, `join_code_role_exceeds_spec`. Manual path:
`docs/feature-wave/I06-integration.md#setup-v2-signed-join-codes`. Orchestrator local preview never
throws: `{valid:false, reasonCode:'join_code_malformed'|'join_code_signature_invalid'|
'join_code_expired', preview:null}`; fleet preview adds persisted-state reasons. Raw join codes are
returned once and never persisted/logged (only SHA-256 hash). Platform-scoped: no org tenant; role
gate + `CurrentActor` only; controller spec covers viewer refusal/operator allow and actor identity.

### Migration compatibility

Codes `SCHEMA_BEHIND` (local behind consensus or app below required), `SCHEMA_AHEAD` (local ahead of
consensus / schema regression), `SCHEMA_INCOMPATIBLE` (unparseable schema, downgrade, N→N+2 minor,
major mismatch, no common migration), `SCHEMA_STATE_UNKNOWN` (missing cluster state/node row).
Missing state never fabricated: `matrix()` returns `{available:false, reason:
'cluster_migration_state_missing', dependency:'cluster-migration-state', manualPath}`; join/readiness
throw typed `SchemaCompatibilityRefused` (`SCHEMA_COMPATIBILITY_REFUSED`, 409) with code/dependency/
manualPath; `recomputeConsensus` refuses missing node rows / no common migration / CAS conflict
instead of inventing consensus. Manual path: `docs/feature-wave/I06-integration.md#migration-compatibility`.

### Safe-fault Game Day drills

Typed `SAFE_FAULT_REFUSED` (424; code/dependency/reason/manualPath/drillId) for precondition
refusals `multi_node_required` (`cluster-membership`), `fresh_backup_required` (`platform-backup`),
`blast_cap_exceeded`, `abort_unavailable`, invalid plans, `report_not_ready` (`drill-run-not-completed`)
and live fault-port unavailability (`fault_port_unavailable` naming `swarm-service-control` /
`postgres-control` / `wireguard-control` / `api-door-control` / `cluster-membership` /
`platform-backup` / `drill-facts` + manual path). `SAFE_FAULT_CONFLICT` (409) for terminal/start
conflicts. Missing facts are never treated as healthy; live ports honestly refuse until adapters are
wired. Manual path: `docs/feature-wave/I06-integration.md#safe-fault-game-day-drills`.
Cross-tenant reads/mutations return not-found/empty and are tested; actor/org from
`CurrentActor`/`currentOrganizationId()`.

### Service-draft guards

`DeploymentRefused({code:'service_draft', reason:'This service is a draft. Publish it before
deploying.'})` (conflict) from resolution seed gate, deploy-hook, queue worker re-check, schedule
create/update/runNow/runner/scheduler, external schedule executor source (`ScheduleExecutorRefused`
code `service_draft`) and scale apply/preview (`ScaleRefusalCode`/scale-preview enum `service_draft`).
Active/null legacy rows remain allowed. No fabricated success; refused paths touch no engine/build.

## 6. Validation actually run

All commands targeted `bun --bun vitest run <specs>` only (no tsc, no root build, no `bun install`,
no `bun lint`/`bun check`); touched files formatted with `bun fmt <files>` only.

- **Feature 1 orchestrator + preview:** `cd apps/api/tier/orchestrator && bun --bun vitest run
src/modules/setup-wizard/mesh-onboarding/mesh-onboarding.service.spec.ts
src/modules/setup-wizard/mesh-onboarding/signed-join-code.spec.ts
src/modules/setup-wizard/wizard.controller.spec.ts
src/modules/canary-upgrade/canary-upgrade.service.spec.ts
src/modules/canary-upgrade/canary-upgrade.repository.spec.ts
src/modules/canary-upgrade/canary-upgrade.rules.spec.ts` → **6 files / 69 tests passed**.
  Type-cast follow-up (`signed-join-code.ts`, `canary-upgrade.rules.ts`): 2 focused specs → **2
  files / 22 tests passed**.
- **Feature 1 fleet + schema:** `cd apps/api/tier/fleet && bun --bun vitest run
src/modules/cluster-setup/cluster-setup.rules.spec.ts
src/modules/cluster-setup/cluster-setup.service.spec.ts
src/modules/cluster-setup/controllers/cluster-setup.controller.spec.ts` → **3 files / 22 tests
  passed**; `cd packages/schema && bun --bun vitest run
src/global/fleet/cluster-setup-migration.spec.ts` → **1 file / 4 tests passed**.
- **Feature 2 schema local:** `cd packages/schema && bun --bun vitest run
src/local/canary-upgrade-migration.spec.ts` → **1 file / 5 tests passed**.
- **Feature 3 fleet:** `cd apps/api/tier/fleet && bun --bun vitest run
src/modules/schema-compatibility/schema-compatibility.rules.spec.ts
src/modules/schema-compatibility/schema-compatibility.service.spec.ts
src/modules/schema-compatibility/controllers/schema-compatibility.controller.spec.ts` → **3 files
  / 35 tests passed**.
- **Feature 3 scripts:** temp workspace-source vitest config (`/private/var/folders/.../opencode/
schema-scripts.vitest.config.mts`) over `scripts/__tests__/check-migrations-expand-contract.spec.ts`
    - `scripts/__tests__/check-schema-compatibility.spec.ts` → **2 files / 13 tests passed**; CLI smoke
      `bun --bun scripts/check-schema-compatibility.ts ...` → PASS exit 0; behind-cluster case → typed
      JSON `SCHEMA_BEHIND` exit 1.
- **Feature 4 fleet:** `cd apps/api/tier/fleet && bun --bun vitest run
src/modules/game-day-drills/game-day-drills.rules.spec.ts
src/modules/game-day-drills/game-day-drills.service.spec.ts
src/modules/game-day-drills/controllers/game-day-drills.controller.spec.ts` → **3 files / 33
  tests passed** (first run had failures fixed in owned files; green after fixes and post-format).
- **Feature 4 schema:** `cd packages/schema && bun --bun vitest run
src/global/fleet/game-day-drills-migration.spec.ts` → **1 file / 4 tests passed**.
- **Feature 5 runtime:** `cd apps/api/tier/runtime && bun --bun vitest run
src/modules/deployment/rules/service-draft.guard.spec.ts
src/modules/deployment/repositories/service-draft-gate.spec.ts
src/modules/deployment/triggers/deploy-hook/deploy-hook.service.spec.ts
src/modules/deployment/queue/deployment-queue/deployment-queue.worker.service.spec.ts
src/modules/schedules/services/service-schedule/service-schedule.service.spec.ts
src/modules/schedules/services/service-schedule-runner/service-schedule-runner.service.spec.ts
src/modules/schedules/services/service-schedule-scheduler/service-schedule-scheduler.service.spec.ts
src/modules/schedules/services/deployment-schedule-scheduler/deployment-schedule-scheduler.service.spec.ts
src/modules/schedule-executors/schedule-executor.source.spec.ts
src/modules/deployment/services/deployment-scale/deployment-scale.service.spec.ts
src/modules/deployment/services/deployment-scale/deployment-scale-preview.service.spec.ts
src/modules/deployment/services/deployment-scale/deployment-scale-pause.spec.ts` → **12 files /
  145 tests passed**.
- Formatting: `bun fmt <touched files>` run by each worker (SQL files skipped where Bun formatter has
  no SQL parser) and on this doc. No repo-wide format/lint/type-check/build run per I00 resource
  rules.
- **Manager final verification (sequential, one workspace at a time):**
    - `cd apps/api/tier/fleet && bun --bun vitest run
src/modules/cluster-setup/cluster-setup.rules.spec.ts
src/modules/cluster-setup/cluster-setup.service.spec.ts
src/modules/cluster-setup/controllers/cluster-setup.controller.spec.ts
src/modules/schema-compatibility/schema-compatibility.rules.spec.ts
src/modules/schema-compatibility/schema-compatibility.service.spec.ts
src/modules/schema-compatibility/controllers/schema-compatibility.controller.spec.ts
src/modules/game-day-drills/game-day-drills.rules.spec.ts
src/modules/game-day-drills/game-day-drills.service.spec.ts
src/modules/game-day-drills/controllers/game-day-drills.controller.spec.ts` → **9 files / 90
      tests passed**.
    - `cd packages/schema && bun --bun vitest run src/global/fleet/cluster-setup-migration.spec.ts
src/global/fleet/game-day-drills-migration.spec.ts
src/local/canary-upgrade-migration.spec.ts` → **3 files / 13 tests passed**.
    - `cd apps/api/tier/orchestrator && bun --bun vitest run
src/modules/setup-wizard/mesh-onboarding/mesh-onboarding.service.spec.ts
src/modules/setup-wizard/mesh-onboarding/signed-join-code.spec.ts
src/modules/setup-wizard/wizard.controller.spec.ts
src/modules/canary-upgrade/canary-upgrade.service.spec.ts
src/modules/canary-upgrade/canary-upgrade.repository.spec.ts
src/modules/canary-upgrade/canary-upgrade.rules.spec.ts` → **6 files / 69 tests passed**.
    - `cd apps/api/tier/runtime && bun --bun vitest run <the 12 Feature 5 specs above>` → **12 files /
      145 tests passed**.
    - `bun --bun vitest run --config <temp scripts config>` over the two new script specs → **2 files /
      13 tests passed** (config import unresolved warnings only; tests ran).

## 7. Blockers / primary follow-ups / concurrent work preserved

Primary follow-ups now applied: BFF delegation modules/contracts, dashboard Settings →
Cluster screen, docs-governance/catalogue updates, CI migration gate invocation fix,
`scripts/upgrade.sh` schema compatibility gate, and expand-contract marker on migration
0373. Remaining external follow-ups: schema-version writer/consensus and join/readiness
hooks in fleet/orchestrator boot paths, and dedicated engine-broker process topology.

1. Apply §4 shared wiring: schema barrels + ownership, fleet contract barrel/namespaces, fleet app
   module registrations, BFF delegation modules/contracts, orchestrator `CanaryUpgradeModule`
   registration, CI/root package scripts + `scripts/upgrade.sh` pre-pull gate, boot writer/join/
   readiness hooks, Settings→Cluster dashboard wiring. Regenerate BFF OpenAPI snapshot/SDK/docs/
   literal allowlist/feature catalogue once.
2. Rebuild workspace artifacts (`@deployer/schema`, `@deployer/contracts-entities`,
   `@deployer/orchestrator-contracts`, `@deployer/fleet-contracts`, `@deployer/runtime-contracts`)
   so new deep subpaths/dist files exist for non-vitest runtime/type-check.
3. Docs-same-change gate: update `docs/architecture/**` or `docs/ORPC-TYPE-CONTRACTS.md` and
   `docs/docs-governance.md`/runbooks for new contracts/scripts, and regenerate
   `docs/feature-catalogue.md` (see §4.7).
4. Live adapter wiring (honest refusals today, typed dependency + manual path): canary
   provisioner/agent/SLO/migration-preflight ports; safe-fault fault ports/facts ports; schema
   compatibility boot writer/consensus/join/readiness hooks. Game-day live fault ports currently
   refuse until real swarm/PG/WireGuard/API-door adapters are bound; tests inject fakes.
5. `scripts/check-migrations-expand-contract.ts --base` compares `<base>...HEAD`; local uncommitted
   migrations are checked with `--files` or after commit (CI clean tree matches). Its own new
   migration specs are additive and pass the rules.
6. Concurrent work preserved: I03 `failover-execution/**` + `providers/edge/mesh-gateway/**`, I01/I02
   `deployment.module.ts`/`deployment.service.ts`/`deployment-execution-workflow/**`/
   `runtime-door-provisioning/**`/`runtime-app/**`/`database/**`, and other managers' schema/contracts
   files were not edited by I06.
7. No blockers for the bundle-level implementation; no commits/pushes performed.

## 8. Commit plan (primary owns commits/pushes)

1. **Setup v2** → `packages/schema/src/global/fleet/cluster-setup.ts`,
   `packages/schema/migrations/global/20261216023400_0393_cluster_setup/**`,
   `packages/contracts/entities/src/entities/setup/index.ts`,
   `packages/contracts/bff/modules/setup/app.contract.ts`,
   `packages/contracts/fleet/modules/cluster-setup/**`,
   `apps/api/tier/fleet/src/modules/cluster-setup/**`,
   `apps/api/tier/orchestrator/src/modules/setup-wizard/**` →
   `feat(setup): add cluster spec revisions, signed join codes and join preview`.
2. **Canary self-upgrade** → `packages/schema/src/local/canary-upgrade.ts`,
   `packages/schema/migrations/local/0019_canary_upgrade.sql`,
   `packages/contracts/orchestrator/modules/orchestrator/index.ts`,
   `apps/api/tier/orchestrator/src/modules/canary-upgrade/**` →
   `feat(upgrade): add pull-by-agent canary self-upgrade with soak and pre-authorized rollback`.
3. **Schema compatibility + gates** → `apps/api/tier/fleet/src/modules/schema-compatibility/**`,
   `packages/contracts/fleet/modules/schema-compatibility/**`,
   `scripts/check-migrations-expand-contract.ts`, `scripts/check-schema-compatibility.ts`,
   `scripts/__tests__/check-*.spec.ts` →
   `feat(fleet): add schema compatibility consensus and expand/contract gates`.
4. **Safe-fault Game Day drills** → `packages/schema/src/global/fleet/game-day-drills.ts`,
   `packages/schema/migrations/global/20261216023700_0396_safe_fault_game_days/**`,
   `packages/contracts/fleet/modules/game-day-drills/**`,
   `apps/api/tier/fleet/src/modules/game-day-drills/**` →
   `feat(fleet): add safe-fault game-day drills with RTO reports`.
5. **Service-draft guards** → `apps/api/tier/runtime/src/modules/deployment/rules/service-draft.guard.ts`,
   runtime files listed in §2 Feature 5, `packages/contracts/runtime/modules/deployment/scale.ts`,
   `packages/contracts/runtime/modules/schedule-executors/schemas.ts` →
   `feat(runtime): guard drafts in deploy, queue, schedule and scale paths`.
6. **Shared wiring (primary)** → §4 snippets (schema barrels/ownership, fleet contract barrel, app
   modules, BFF delegation, orchestrator registration, CI/scripts/upgrade gate, dashboard
   Settings→Cluster) → `feat(wiring): apply I06 shared integration snippets`.
7. **Docs** → `docs/feature-wave/I06-integration.md` (+ primary docs/feature-catalogue regen) →
   `docs(feature-wave): record I06 delivery integration handoff`.
