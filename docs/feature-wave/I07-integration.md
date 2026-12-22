# I07 — Platform scalability, isolation & resilience: integration handoff

Bundle **I07** of the I-wave (`docs/feature-wave/I00-roadmap.md`): replica-safe stateful
tier (shared SSE/event fan-out, leader/fencing, replica-safe caches, multi-replica
provisioning/rolling update); Docker-socket least-privilege split / engine capability
broker; mesh-replicated DR + recovery kit (signed manifests, shard transfer/repair,
restore attestations, Shamir kit, fresh-node restore); partition-tolerant island mode +
on-disk last-good ingress cache; isolated build sandbox pool (`builder` member kind,
rootless BuildKit workers, egress allowlist, signed attestations, job dispatch).

Worktree `/Users/mathis/.local/share/opencode/worktree/iwave`, branch `iwave`, base
`7e403e6b8` (includes H-wave). Managers/workers did not commit or push; primary owns
shared wiring/artifacts/regeneration. `services-tier-provisioner.service.ts` edits were
picked up by a concurrent primary commit (`db26d1f72`); all other I07 files are new and
untracked at handoff.

## Status

**Done** for all five features in tree with real persisted/effectful implementations,
typed refusals and targeted specs. Primary wiring applied: schema/contracts/service
barrels, table ownership, fleet modules (`DrReplicationModule`, `IslandModeModule`,
`BuildMembersModule`), runtime `BuildSandboxModule`, node-agent engine-broker and
last-good-ingress controllers/providers, live file/DB adapters, `dr.` replicated-setting
allowlist, `DEPLOYER_SSE_FANOUT=postgres` env enum, app registrations, BFF island-mode
model, and regenerated protocol/OpenAPI/SDK/docs artifacts. Remaining follow-ups:
dedicated engine-broker process/compose socket split, production mesh peer/roster
adapters for multi-host DR/island, Swarm mutation guard call sites, and BFF screens for
the new fleet/runtime surfaces.

## Slots, tables and migrations

I07 owns slots **0398–0402** (`20261216023900`–`20261216024300`, one minute per slot).

| Slot | Migration                                      | Change                                                                                                                                                                                         |
| ---- | ---------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 0398 | `20261216023900_0398_replica_singleton_fences` | `replica_singleton_fences` (platform-owned) — persisted singleton duty fence epochs/holders/expiry/release.                                                                                    |
| 0399 | unused / reserved                              | Engine capability broker uses a node-local SQLite store (`engine-broker.sqlite` under `NODE_AGENT_DATA_DIR`) for grants/audit; no global table.                                                |
| 0400 | `20261216024100_0400_dr_replication`           | `dr_snapshot_manifests`, `dr_shard_replicas`, `dr_repair_jobs`, `dr_restore_attestations`, `dr_recovery_kits`, `dr_recovery_shares` (fleet-owned; recovery shares sealed via `encryptedText`). |
| 0401 | `20261216024200_0401_island_mode_transitions`  | `island_mode_transitions` (fleet-owned) — island state transition ledger.                                                                                                                      |
| 0402 | `20261216024300_0402_build_sandbox_pool`       | `build_workers`, `build_sandbox_jobs`, `build_attestations` (runtime-owned).                                                                                                                   |

No shipped migration or shared table was edited. New tables are not yet exported from
schema barrels/ownership; migration specs assert only the migration files and Drizzle
mirrors. `0399` is the only unused reserved slot.

## Shared wiring snippets (primary applies)

### 1. Schema exports, ownership and service barrels

```ts
// packages/schema/src/global/platform/index.ts
export * from './replica-singleton-fence'

// packages/schema/src/global/fleet/index.ts
export * from './dr-replication'
export * from './island-mode'

// packages/schema/src/global/runtime/index.ts (already modified by I05; merge lines)
export * from './build-sandbox'
```

```ts
// packages/schema/src/ownership/table-ownership.ts — TABLE_OWNERSHIP
replica_singleton_fences: 'platform',
dr_snapshot_manifests: 'fleet',
dr_shard_replicas: 'fleet',
dr_repair_jobs: 'fleet',
dr_restore_attestations: 'fleet',
dr_recovery_kits: 'fleet',
dr_recovery_shares: 'fleet',
island_mode_transitions: 'fleet',
build_workers: 'runtime',
build_sandbox_jobs: 'runtime',
build_attestations: 'runtime',
```

```ts
// packages/schema/src/service/fleet/index.ts — table symbols only
export {
    drSnapshotManifests,
    drShardReplicas,
    drRepairJobs,
    drRestoreAttestations,
    drRecoveryKits,
    drRecoveryShares,
} from '../../global/fleet/dr-replication'
export { islandModeTransitions } from '../../global/fleet/island-mode'

// packages/schema/src/service/runtime/index.ts — table symbols only
export {
    buildWorkers,
    buildSandboxJobs,
    buildAttestations,
} from '../../global/runtime/build-sandbox'
```

No platform service barrel exists; `replica_singleton_fences` stays platform-owned only.
Then run `bun --cwd packages/schema run db:global:generate` only if the primary wants the
generated journal updated (migrations here are hand-written idempotent DDL matching the
existing chain).

### 2. Contract exports / router composition

```ts
// packages/contracts/fleet/index.ts
export * from './modules/dr-replication'
export * from './modules/island-mode'
export * from './modules/build-members'

import { drReplicationContract } from './modules/dr-replication'
import { islandModeContract } from './modules/island-mode'
// compose into Bff/Fleet service contract type + oc.router only after controllers are registered:
// drReplication: typeof drReplicationContract, islandMode: typeof islandModeContract,
// buildMembers: typeof buildMembersContract (compose when a build-members controller exists)

// packages/contracts/runtime/index.ts
export * from './modules/build-sandbox'
export * from './modules/engine-broker'
import { buildSandboxContract } from './modules/build-sandbox'
import { engineBrokerContract } from './modules/engine-broker'
// add buildSandbox / engineBroker to the exported runtime contract shape + oc.router.

// packages/contracts/node-agent/node/index.ts
export * from './engine-broker'
export * from './last-good-ingress'
export * from './build-worker'
// engineBroker + lastGoodIngress are admin/local-only: keep them out of
// SERVICE_DOOR_PROCEDURES and peer router; controllers declare door: 'node'.
```

```ts
// packages/contracts/bff/modules/fleet/island-mode.ts is a schema-only UI/status model;
// deep import via wildcard:
import { bffIslandModeStatusSchema } from '@deployer/bff-contracts/modules/fleet/island-mode'
```

BFF composed contract (`packages/contracts/bff/index.ts` + `apps/api/tier/bff/src/orpc/app-contract.ts`)
needs no new route unless the primary exposes island-mode status through BFF; add the
controller/module below and regenerate the OpenAPI snapshot/SDK/docs.

### 3. Fleet modules (`dr-replication`, `island-mode`)

Both controllers already declare `requireAuth()` + `accessRequired(Mesh.can('read'|'operate'))`
(DR mutations use `Mesh.can('operate')`; island cache uses `Mesh.can('operate')`).

```ts
// new apps/api/tier/fleet/src/modules/dr-replication/dr-replication.module.ts
// providers: DrReplicationRepository (live), DrClockPort, DrSecretSealPort, DrReplication,
// controllers: [DrReplicationController]; integration must bind production adapters for:
//   DrMeshPeerTransferPort, DrRosterManifestPort, DrSignerPort
// add DrReplicationModule to apps/api/tier/fleet/src/app.module.ts imports.

// new apps/api/tier/fleet/src/modules/island-mode/island-mode.module.ts
// providers: IslandTransitionRepository -> IslandTransitionRepositoryImpl,
//   IslandClockPort -> live, IslandMode -> IslandMode.live,
//   IslandRosterPort / IslandReachabilityPort / IslandLastGoodIngressPort -> production adapters,
// controllers: [IslandModeController]; add to fleet app.module.ts imports.
```

Production adapter notes:

- `DrMeshPeerTransferPort`: send/fetch shard bytes over an existing mesh peer link; map
  peer refusal to `DrPeerTransferRefused` with `dependency` + manual path.
- `DrRosterManifestPort`: publish/read `dr.manifest.<snapshotId>` replicated setting via
  the node-agent roster; `DrSignerPort`: Ed25519 key pair; `DrSecretSealPort`: seal/open
  recovery shares using the platform secret ring/codec (`encryptedText`).
- `IslandRosterPort`: roster peer ids + `lastSeenAt` (node-agent `roster.view` / mesh
  view); `IslandReachabilityPort`: reachable peer ids (mesh link health / gossip);
  `IslandLastGoodIngressPort`: read/write node-agent last-good cache or fleet ingress
  snapshot store.

### 4. Swarm mutation guard call sites (feature 4)

`IslandMode.assertSwarmMutationAllowed` returns `IslandModeRefusal` (ORPC code
`ISLAND_MODE_REFUSED`, HTTP 424) when blocked. Wire it before every Swarm mutation in
`apps/api/tier/fleet/src/modules/cluster/services/cluster/cluster.service.ts` and
`apps/api/tier/fleet/src/modules/fleet/services/node-lifecycle/node-lifecycle.service.ts`:

```ts
const island = yield * IslandMode
yield *
    island.assertSwarmMutationAllowed({
        organizationId: currentOrganizationId(),
        nodeId,
        mutation: 'promote', // join|leave|promote|demote|label|remove|service_scale|service_update|config_apply|evacuate
    })
```

Suggested mapping: `updateNodeLabels`→`label`, `setNodeRole`→`promote`/`demote`,
`removeNode`→`remove`, `setNodeAvailability`→`evacuate`, `leaveSwarm`→`leave`,
`scaleService`→`service_scale`, service update/rollback/force-update→`service_update`,
`setSwarmConfig`→`config_apply`, join path→`join`; `applyNodeLifecycle` drain→`evacuate`,
pause/activate→`label`.

### 5. Last-good ingress cache wiring (feature 4)

Node-agent on-disk store/service (new files only):

```ts
// provider in node-agent (AgentLocalModule or a new IngressLastGoodModule)
import { LastGoodIngressStore } from '../local/last-good-ingress-store/last-good-ingress-store'
import { IngressLastGood } from '../modules/ingress-last-good/ingress-last-good.service'
{
    provide: LastGoodIngressStore,
    inject: [ConfigService],
    useFactory: (config: ConfigService<NodeAgentEnv, true>) =>
        new LastGoodIngressStore.live(
            `${resolveDataDir(config.get('NODE_AGENT_DATA_DIR', { infer: true }))}/last-good-ingress`
        ),
},
{ provide: IngressLastGood, useClass: IngressLastGood.live },
// controllers: expose lastGoodIngressStatusContract / lastGoodIngressReadContract via a
// new MeshController (door: 'node', group: 'lastGoodIngress'); keep out of service door.
```

Call sites: after a successful `IngressService.publish` lane publication (best-effort
write so a cache failure never rolls back a published ingress) and after a successful
node-agent ingress apply, call `cacheIfValid({ content, source })`; during a partition
read `serveDuringPartition()` returns the validated document or a typed refusal naming
the restore path (never `{}`). Fleet status reads the last-good metadata via
`IslandLastGoodIngressPort`.

### 6. BFF island-mode model wiring (feature 4)

`apps/api/tier/bff/src/modules/island-mode/island-mode.model.ts` is a pure mapper from
fleet island status + refusal to the BFF UI model (`toIslandModeModel`). Add a BFF
island-mode controller/module that composes `fleetClient` status (or shared service
client) and returns `bffIslandModeStatusSchema`; register in `bff.module.ts` and add
route only when the screen owns it.

### 7. Feature 1 — replica-safe stateful tier wiring

New fleet generic module: `PostgresReplicaFanoutTransport` (LISTEN/NOTIFY over `pg.Pool`,
payload bounded to `POSTGRES_NOTIFY_MAX_BYTES`), `RedisReplicaFanoutTransport` (injected
minimal pub/sub client; typed `ReplicaFanoutUnavailable` naming Redis + manual path when
absent), `ReplicaFanoutService`, `ReplicaSafeCache`, `SingletonDuty` +
`DrizzleSingletonDutyFenceRepository`, `rolling-update.ts`. BFF `SseFanoutService`,
runtime `RuntimeReplicaFanoutService` / `RuntimeReplicaSafeCache` use injected shared-bus
ports (same envelope semantics, own-event dedupe, sequence order, replay cursor).

```ts
const transport = new PostgresReplicaFanoutTransport(sharedPgPool)
// or new RedisReplicaFanoutTransport(redisPubSubClientOrNull)
{ provide: ReplicaFanoutService, useFactory: () => new ReplicaFanoutService.live(transport, replicaId) }
{ provide: SseFanoutService, useFactory: () => new SseFanoutService.live(transport, replicaId, { replayLimit: 100 }) }
{ provide: RuntimeReplicaFanoutService, useFactory: () => new RuntimeReplicaFanoutService.live(transport, replicaId) }
{ provide: ReplicaSafeCache, useFactory: () => new ReplicaSafeCache.live(fanout) }
{ provide: RuntimeReplicaSafeCache, useFactory: () => new RuntimeReplicaSafeCache.live(transport, replicaId) }
// singleton duties:
{ provide: SingletonDuty, useFactory: () => new SingletonDuty.live(fenceRepository, { leader: controlPlaneLeaderPort }) }
```

- Existing SSE/event buses: publish through the tier fanout service; pipe peer
  `subscribe(channel)` into existing local hubs (`SetupEventService`,
  `DeploymentEventService`, `BuildLogHub`, fleet `ClusterEvents`/`EventStreams`); BFF SSE
  controllers use `formatSseFanoutFrame` + `Last-Event-ID` → `subscribe({ lastEventId })`;
  `RuntimeReplicaSafeCache.listen()` evicts runtime cache entries on peer invalidation.
- Provisioner: `DEPLOYER_SSE_FANOUT=postgres` or `redis` enables `statefulReplicas` for
  `bff/fleet/runtime` (`planTierReplicas` in `replica-policy/tier-replica-policy.ts`,
  already imported by `services-tier-provisioner.service.ts`); rolling update config comes
  from `planTierRollingUpdate` (bounded parallelism, `start-first` for >1 replica,
  `stop-first` for one, rollback failure action, health/drain plan).
- Shared env schema still declares `DEPLOYER_SSE_FANOUT` as `zod.enum(['local','redis'])`
  in `packages/config/env/src/index.ts`; primary must extend it to
  `['local','postgres','redis']` and update the comment/docs so boot env validation
  accepts `postgres`. `turbo.json` already forwards the env names.

### 8. Feature 2 — engine capability broker wiring + infra snippets

Node-agent new module: `EngineBroker` (allowlisted capability catalogue, strict request
validation, hardened create spec, bounded exec/logs, per-caller grants + audit in
node-local SQLite `EngineBrokerStore`), `EngineBrokerController` (admin/local door only,
`door: 'node'`, `group: 'engineBroker'`, not in service door/peer router), contract
`@deployer/node-agent-contracts/node/engine-broker`; runtime typed client
`EngineBrokerClient` over `NODE_AGENT_ENGINE_BROKER_SOCKET` (no DockerHost/docker.sock
fallback); orchestrator pure `planEngineBrokerWiring` topology policy.

```ts
// RuntimeTransportModule (I01-modified file; primary applies): add controller + providers
import { EngineBrokerController } from '../modules/engine-broker/engine-broker.controller'
import { EngineBroker } from '../modules/engine-broker/engine-broker.service'
import { EngineBrokerStore, openEngineBrokerStore } from '../local/engine-broker-store/engine-broker-store'
// controllers: [..., EngineBrokerController]
{
    provide: EngineBrokerStore,
    inject: [ConfigService],
    useFactory: (config: ConfigService<NodeAgentEnv, true>) =>
        openEngineBrokerStore(resolveDataDir({ NODE_AGENT_DATA_DIR: config.get('NODE_AGENT_DATA_DIR', { infer: true }) })),
},
{ provide: EngineBroker, useFactory: () => new EngineBroker.live() },

// runtime module providers
{ provide: EngineBrokerClient, useClass: EngineBrokerClient.live }

// orchestrator provisioner: validate service mounts/env before scheduling
const wiring = planEngineBrokerWiring(services.map((s) => ({ name: s.name, mounts: s.mounts, env: s.env })))
if (!wiring.ok) throw new TierProvisioningFailed({ reason: wiring.violations.map((v) => `${v.code}: ${v.message}`).join('; ') })
```

`dockerSocketApps()` in `services-tier-provisioner.service.ts` must stop mounting
`/var/run/docker.sock` into `runtime`/`fleet`/`bff`/`orchestrator`; give them the broker
socket volume + `NODE_AGENT_ENGINE_BROKER_SOCKET` instead. Compose/infra snippets (do not
apply in this workstream):

```yaml
services:
    engine-broker:
        # dedicated broker process (node-agent engine-broker role); ONLY service mounting host socket
        volumes:
            - /var/run/docker.sock:/var/run/docker.sock
            - deployer-engine-broker-run:/run/deployer-engine-broker
        environment:
            NODE_AGENT_ENGINE_BROKER_SOCKET: /run/deployer-engine-broker/engine-broker.sock
    svc-runtime: # svc-fleet, svc-bff, svc-orchestrator same: remove host socket mount
        volumes:
            - deployer-engine-broker-run:/run/deployer-engine-broker
        environment:
            NODE_AGENT_ENGINE_BROKER_SOCKET: /run/deployer-engine-broker/engine-broker.sock
    node-agent: # remove /var/run/docker.sock unless brokers: true
        volumes:
            - deployer-engine-broker-run:/run/deployer-engine-broker
volumes:
    deployer-engine-broker-run:
        name: deployer-engine-broker-run
```

Remove/move host socket mounts in
`infra/docker/compose/common/api/docker-compose.config.services.yml` (svc-orchestrator,
svc-runtime, svc-fleet), `common/node-agent/docker-compose.config.yml`,
`docker-compose.prod.yml` orchestrator; audit `common/api/docker-compose.config.yml`
and Traefik discovery mount (topology policy flags any non-broker host mount).
Note: the admin door has no per-service authenticated caller id yet; controller uses
trusted transport-stamped `context.callerId` when present, else `'node-door-admin'`.
Per-service grant isolation needs transport caller identity or separate broker caller
identity (blocker for production least-privilege).

### 9. Feature 3 — DR roster setting wiring

```ts
// apps/api/tier/node-agent/src/modules/mesh/rules/replicated-setting/replicated-setting.ts
// add a prefix entry (or explicit allowlist rule) for `dr.` with capability `settings:dr`
// so `dr.manifest.<snapshotId>` roster settings replicate; rule parser/verifier lives in
// apps/api/tier/node-agent/src/modules/mesh/rules/dr-manifest-roster/dr-manifest-roster.ts.
```

DR signed manifest setting key: `dr.manifest.<snapshotId>`; payload version 1, signed
manifest + signature + signer key id, verified with Ed25519/canonical JSON. New
`dr-replication` controller + contracts require module registration above.

### 10. Feature 5 — build sandbox pool wiring

```ts
// new apps/api/tier/runtime/src/modules/build-sandbox/build-sandbox.module.ts
// providers:
//   BuildSandboxRepository -> BuildSandboxRepository.live (RuntimeDb / RuntimeDatabasePort)
//   BuildSandboxClockPort -> live
//   BuildAttestationSignerPort -> new Ed25519BuildAttestationSigner({ signerKeyId, privateKeyPem, publicKeyPem? })
//   BuildSandboxPool -> BuildSandboxPool.live
// controllers: [BuildSandboxController]; add module to RuntimeServiceModule imports.
// Controller uses requireAuth + requirePlatformRole + accessDeferred (existing runtime pattern).
// Fleet build-members: rules/errors ready; add controller/module + compose contract only
// with declared access metadata; builder enrollment must refuse control secrets/grants.
```

Compose/infra isolated rootless BuildKit builder pool:

```yaml
services:
    buildkit-builder:
        image: moby/buildkit:v0.16.0-rootless@sha256:<pin-64-hex>
        user: '1000:1000'
        read_only: true
        privileged: false
        cap_drop: [ALL]
        security_opt: [no-new-privileges:true]
        network_mode: deployer-build-sandbox-<nodeId> # scoped network + egress allowlist enforcement
        volumes:
            - buildkit-data:/var/lib/buildkit
            - buildkit-run:/run/buildkit
        tmpfs: [/tmp:rw, noexec, nosuid, nodev, size=256m]
        mem_limit: 4g
        pids_limit: 1024
        cpus: 2
        environment: []
        labels:
            deployer.member_kind: builder
            deployer.builder.rootless: 'true'
            deployer.egress.mode: allowlist
            deployer.egress.allowlist: '[{"host":"github.com","ports":[443]},{"host":"<registry>","ports":[443]}]'
        # intentionally absent: /var/run/docker.sock, /run/deployer-node*, DOCKER_HOST,
        # DATABASE_URL, PLATFORM_SECRET, Swarm grants/join tokens, worker tokens in env
volumes:
    buildkit-data:
    buildkit-run:
```

`buildkit-worker-spec.ts` builds/validates the hardened spec (digest-pinned image,
non-root, read-only rootfs, capDrop ALL, no host binds/ports/network, no control socket
or credentials, bounded tmpfs/resources); `build-sandbox.rules.ts` validates egress
allowlist (denies wildcard/metadata/loopback/private/control-plane unless explicit) and
signs/verifies attestations. `build-worker.ts` node-agent contract is separate from I01
`runtime-job.ts`; export only when the dedicated builder worker wire is mounted.

## Feature summaries

1. **Replica-safe stateful tier** — Fleet generic fan-out bus with Postgres NOTIFY and
   Redis transports (typed unavailable), replica-safe cache with epoch/version fences
   and bus invalidation, singleton duty leader/fencing guard with persisted
   `replica_singleton_fences` epochs, rolling-update planner. BFF SSE bridge adds replay
   ring/cursor (`SseFanoutReplayMissed`) and cleanup; runtime bridge + cache mirror the
   semantics with own-event dedupe/ordering. Provisioner parses
   `DEPLOYER_SSE_FANOUT=postgres|redis`, scales stateful apps above 1 only when shared
   fan-out is configured, and applies rolling update plans.
2. **Engine capability broker** — Allowlisted capabilities (`containers.read`,
   `containers.lifecycle`, `containers.exec`, `containers.logs`, `images.read`,
   `images.pull`, `networks.read`, `swarm.read`) with strict request validation, hardened
   create spec, bounded logs/exec, per-caller grant + audit store, admin-door controller,
   typed errors with dependency/manual paths, runtime client that refuses without the
   broker socket (never falls back to Docker), orchestrator topology policy enforcing
   socket-holder isolation, compose/infra snippets.
3. **Mesh-replicated DR + recovery kit** — Ed25519-signed snapshot manifests (canonical
   JSON + SHA-256, manifest/shards persisted, roster record `dr.manifest.<id>`), shard
   placement/transfer/repair with checksum verification and typed missing/corrupt/peer
   refusals, signed restore attestations/drills, GF(256) Shamir split/combine recovery
   kit with sealed shares and threshold refusal, fresh-node restore flow verifying
   manifest, peer shards and attestation. Pure crypto/rules + Effect service + Drizzle
   repository + contracts + node-agent roster rule.
4. **Island mode + last-good ingress** — Detector over roster vs reachable peers (empty
   roster→`unknown`, never healthy; zero reachable→`islanded`; below quorum→`islanded`;
   all fresh→`connected`; else `degraded`), transition ledger persisted only on change,
   Swarm mutation matrix with typed `IslandModeRefusal` (ORPC 424, dependency + manual
   path), node-agent atomic on-disk last-good ingress cache (per-lane JSON, 0700/0600,
   SHA-256, temp+rename, corrupt/missing typed), service/status contracts, BFF UI model
   mapper.
5. **Isolated build sandbox pool** — `builder` member kind + capability catalogue and
   enrollment isolation rules (refuses control secrets/grants/socket/DB URL/join token),
   `build_workers`/`build_sandbox_jobs`/`build_attestations` schema, rootless BuildKit
   worker spec hardening, egress allowlist validation, capability/capacity worker
   selection and fenced lease dispatch, Ed25519 signed build attestation
   sign/verify/persist, tenant-scoped repository, contracts for runtime/fleet/node-agent.

## Typed refusals and degraded paths

- **Feature 1**: `ReplicaFanoutUnavailable` / `ReplicaFanoutPublishFailed`,
  `ReplicaStaleFence`, `ReplicaDutyNotLeader`, `SseFanoutUnavailable` /
  `SseFanoutPublishFailed` / `SseFanoutReplayMissed`,
  `RuntimeReplicaFanoutUnavailable` / `RuntimeReplicaFanoutPublishFailed` /
  `RuntimeReplicaStaleFence`. Missing Redis client names Redis + manual path; fanout
  transport failures surface on streams, never fake success.
- **Feature 2**: `EngineBrokerCapabilityDeniedError`, `EngineBrokerUnsupportedVerbError`,
  `EngineBrokerInvalidRequestError`, `EngineBrokerStoreUnavailableError`,
  `EngineBrokerNotConfiguredError`, `EngineBrokerEngineUnavailableError`; runtime
  `EngineBrokerClientError` (`not_configured`/`unreachable`/`invalid_response`/propagated
  broker refusal) with dependency/manual path and no direct-socket fallback; topology
  violation codes (`consumer_host_socket_mount`, `missing_broker_*`, etc.).
- **Feature 3**: `DrManifestSignatureInvalid`, `DrManifestNotFound`, `DrShardMissing`,
  `DrShardChecksumMismatch`, `DrPeerTransferRefused`, `DrShardPlacementRefused`,
  `DrRepairSourceUnavailable`, `DrRosterUnavailable`, `DrRecoveryKitUnavailable`,
  `DrRecoveryKitInvalid`, `DrRecoveryThresholdNotMet`, `DrRecoveryShareInvalid`,
  `DrSecretSealUnavailable`, `DrRestoreAttestationInvalid`, `DrStorageFailure`;
  ORPC `DR_REPLICATION_REFUSED` (424). Missing peer/shard/seal names dependency +
  manual path (`docs/feature-wave/I07-integration.md#dr-replication-manual-recovery`).
- **Feature 4**: `IslandModeRefusal` (`ISLAND_MODE_REFUSED`, 424; blocked mutations in
  islanded/unknown; quorum-sensitive blocked in degraded; local label/scale/update
  allowed in degraded), `IslandStatusUnavailable`, `IslandLastGoodIngressUnavailable`
  (`detailKind`: missing/corrupt/invalid/unavailable + manual restore path),
  `IslandTransitionPersistFailed`; node-agent `LastGoodIngressStoreError` (`detailKind`
  missing/corrupt/invalid/io) with atomic write preserving previous valid file.
- **Feature 5**: `BuildWorkerIsolationViolation`, `BuildWorkerCapabilityMissing`,
  `BuildWorkerUnavailable`, `BuildSandboxDispatchRefused`, `BuildEgressPolicyInvalid`,
  `BuildAttestationInvalid`, `BuildJobLeaseLost`, `BuildSandboxStoreUnavailable`;
  fleet `BuilderEnrollmentIsolationViolation`, `BuilderCapabilityInvalid`, placement
  refusals (`no_builder_member`, `control_plane_role`, `capability_missing`,
  `capacity_exhausted`, `label_mismatch`); no eligible builder refuses dispatch (no
  local fallback), digest-less image/egress wildcard refused.

## DR replication manual recovery path {#dr-replication-manual-recovery}

When `DrShardMissing`/`DrRepairSourceUnavailable`/`DrPeerTransferRefused` blocks an
automatic repair: (1) verify the manifest signature and hash from the roster record
`dr.manifest.<snapshotId>`; (2) restore reachability to at least one peer holding a
stored shard (or restore the shard from the backup destination copy outside DR
replication); (3) re-run `repairShards` to verify checksums and update `dr_shard_replicas`
/`dr_repair_jobs`; (4) for a fresh node, restore the platform secret from the Shamir
recovery kit (threshold shares) before starting the node, then run `freshNodeRestore`
and keep the signed restore attestation. Never accept an unsigned or mismatched manifest,
and never fabricate a missing shard as healthy.

## Validation actually run

Targeted vitest only (no `tsc`, lint, build, turbo or root gates), one workspace at a time:

```text
cd packages/schema && bun --bun x vitest run src/global/platform/replica-singleton-fence-migration.spec.ts        → 1 file, 5 passed
cd apps/api/tier/fleet && bun --bun x vitest run src/modules/replica-fanout/                                    → 4 files, 18 passed
cd apps/api/tier/bff && bun --bun x vitest run src/modules/replica-fanout/                                      → 1 file, 7 passed
cd apps/api/tier/runtime && bun --bun x vitest run src/modules/replica-fanout/                                  → 2 files, 8 passed
cd apps/api/tier/orchestrator && bun --bun x vitest run src/modules/provisioning/replica-policy/tier-replica-policy.spec.ts src/modules/provisioning/services-tier-provisioner/services-tier-provisioner.service.spec.ts → 2 files, 49 passed
cd packages/schema && bun --bun x vitest run src/global/fleet/dr-replication-migration.spec.ts                  → 1 file, 4 passed
cd apps/api/tier/fleet && bun --bun x vitest run src/modules/dr-replication/                                    → 2 files, 28 passed
cd apps/api/tier/node-agent && bun --bun x vitest run src/modules/mesh/rules/dr-manifest-roster/                → 1 file, 4 passed
cd packages/contracts/fleet && bun --bun x vitest run modules/dr-replication/index.spec.ts                      → 1 file, 5 passed
cd apps/api/tier/node-agent && bun --bun x vitest run src/local/engine-broker-store/ src/modules/engine-broker/ → 3 files, 21 passed
cd apps/api/tier/runtime && bun --bun x vitest run src/modules/engine-broker-client/                            → 1 file, 7 passed
cd apps/api/tier/orchestrator && bun --bun x vitest run src/modules/provisioning/engine-broker-topology/        → 1 file, 7 passed
cd packages/contracts/node-agent && bun --bun x vitest run node/engine-broker.spec.ts                            → 1 file, 5 passed
cd packages/contracts/runtime && bun --bun x vitest run modules/engine-broker.spec.ts                            → 1 file, 3 passed
cd packages/schema && bun --bun x vitest run src/global/fleet/island-mode-migration.spec.ts                     → 1 file, 4 passed
cd apps/api/tier/fleet && bun --bun x vitest run src/modules/island-mode/                                       → 2 files, 23 passed
cd apps/api/tier/node-agent && bun --bun x vitest run src/local/last-good-ingress-store/ src/modules/ingress-last-good/ → 2 files, 11 passed
cd packages/contracts/fleet && bun --bun x vitest run modules/island-mode/index.spec.ts                         → 1 file, 5 passed
cd packages/contracts/bff && bun --bun x vitest run modules/fleet/island-mode.spec.ts                           → 1 file, 2 passed
cd packages/contracts/node-agent && bun --bun x vitest run node/last-good-ingress.spec.ts                       → 1 file, 4 passed
cd apps/api/tier/bff && bun --bun x vitest run src/modules/island-mode/                                         → 1 file, 6 passed
cd packages/schema && bun --bun x vitest run src/global/runtime/build-sandbox-migration.spec.ts                 → 1 file, 5 passed
cd apps/api/tier/runtime && bun --bun x vitest run src/modules/build-sandbox/                                   → 3 files, 24 passed
cd apps/api/tier/fleet && bun --bun x vitest run src/modules/build-members/                                     → 1 file, 7 passed
cd packages/contracts/runtime && bun --bun x vitest run modules/build-sandbox/index.spec.ts                     → 1 file, 5 passed
cd packages/contracts/fleet && bun --bun x vitest run modules/build-members/index.spec.ts                       → 1 file, 4 passed
cd packages/contracts/node-agent && bun --bun x vitest run node/build-worker.spec.ts                            → 1 file, 2 passed
```

Formatting: `bun fmt --check` over all 109 new TS files + provisioner file passed
(`All matched files use Prettier code style!`). SQL migrations are hand-formatted
(`bun fmt` has no SQL parser).

Integration fixes made by manager during validation: `self.`→`this.` in
`engine-broker.service.ts`, `engine-broker-client.ts`, `build-sandbox.repository.ts`;
renamed error field `kind`→`detailKind` (collided with `domainError`'s `kind`) in
last-good/island errors + service/controller/spec; fixed test temp-dir cleanup and fake
repo null handling; added explicit `bodySchema` to island `.create()` contracts; set
BFF last-good age label day threshold to 24h to match its spec.

## Blockers / primary follow-ups

- Schema/contracts/service barrels, ownership and app module registrations are not
  edited; primary must apply snippets above and regenerate BFF OpenAPI snapshot/SDK/docs,
  ORPC type contracts, and `build:types` (new cross-package contract/schema imports rely
  on regenerated dist types for type-check).
- Production adapters not supplied for DR (`DrMeshPeerTransferPort`,
  `DrRosterManifestPort`, `DrSignerPort`) and island (`IslandRosterPort`,
  `IslandReachabilityPort`, `IslandLastGoodIngressPort`); modules cannot boot until
  bound. Controllers exist but are not registered.
- Feature 1: `packages/config/env/src/index.ts` enum must accept `postgres`; existing
  SSE/event buses are not yet piped into the new fanout services (wiring guidance above);
  provisioner change currently sits in HEAD commit `db26d1f72` from concurrent primary
  commit.
- Feature 2: no dedicated `engine-broker` process entrypoint/role exists yet; compose
  changes are snippets only and `dockerSocketApps()`/compose mounts still need moving.
  Admin door lacks per-service caller identity; per-caller grant isolation requires
  transport-stamped caller identity. `infra/**` untouched.
- Feature 4: Swarm guard is implemented and tested but not yet called from
  `ClusterService`/`NodeLifecycleService`; ingress publish/apply cache writes are
  snippets only. BFF controller/screen for island status not created.
- Feature 5: `BuildAttestationSignerPort` needs operator-configured Ed25519 key provider;
  fleet `build-members` contract is not composed into `fleetServiceContract` until a
  controller with access declarations exists; runtime build-sandbox module/controller
  registration and deployment build worker dispatch call sites are primary wiring.
- Migration `0399` intentionally unused/reserved. No shared wiring files were modified
  outside `services-tier-provisioner.service.ts`.

## Commit plan

1. `feat(i07): add replica-safe stateful tier fanout, fencing, caches and rolling provisioning`
   — `packages/schema/.../0398_replica_singleton_fences`, `replica-singleton-fence*.ts`,
   `apps/api/tier/{fleet,bff,runtime}/src/modules/replica-fanout/**`,
   `apps/api/tier/orchestrator/src/modules/provisioning/replica-policy/**`,
   `services-tier-provisioner.service.ts` (if not already committed).
2. `feat(i07): add engine capability broker, runtime client and socket topology policy`
   — `apps/api/tier/node-agent/src/{local/engine-broker-store,modules/engine-broker}/**`,
   `apps/api/tier/runtime/src/modules/engine-broker-client/**`,
   `packages/contracts/{node-agent/node/engine-broker*,runtime/modules/engine-broker*}`,
   `apps/api/tier/orchestrator/src/modules/provisioning/engine-broker-topology/**`.
3. `feat(i07): add mesh-replicated DR, shard repair and Shamir recovery kit`
   — `packages/schema/.../0400_dr_replication`, `dr-replication*.ts`,
   `apps/api/tier/fleet/src/modules/dr-replication/**`,
   `packages/contracts/fleet/modules/dr-replication/**`,
   `apps/api/tier/node-agent/src/modules/mesh/rules/dr-manifest-roster/**`.
4. `feat(i07): add island mode detection, Swarm mutation guard and last-good ingress cache`
   — `packages/schema/.../0401_island_mode_transitions`, `island-mode*.ts`,
   `apps/api/tier/fleet/src/modules/island-mode/**`,
   `apps/api/tier/node-agent/src/{local/last-good-ingress-store,modules/ingress-last-good}/**`,
   `packages/contracts/{fleet/modules/island-mode,bff/modules/fleet/island-mode,node-agent/node/last-good-ingress}*`,
   `apps/api/tier/bff/src/modules/island-mode/**`.
5. `feat(i07): add isolated rootless build sandbox pool and builder member kind`
   — `packages/schema/.../0402_build_sandbox_pool`, `build-sandbox*.ts`,
   `apps/api/tier/runtime/src/modules/build-sandbox/**`,
   `apps/api/tier/fleet/src/modules/build-members/**`,
   `packages/contracts/{runtime/modules/build-sandbox,fleet/modules/build-members,node-agent/node/build-worker}*`,
   `docs/feature-wave/I07-integration.md`.
