# 03 — Local Lifecycle Commands

> **Agent:** 03
> **Scope:** `status`, `start`, `stop`, `join`, `upgrade`, `doctor`, `version` — the
> commands that must work with no platform server running and read local facts.
> **Status:** draft
> **Date:** 2026-12-03

---

## 1. Executive summary

- **The CLI is the only thing the operator must install; the orchestrator is its
  local engine, not a second product.** `deployer start` brings the existing
  Compose stack up, then asks the orchestrator to boot. The CLI never replaces
  the orchestrator's phase machine, setup gate, migration runner, or swarm
  scheduling.
- **One Docker owner per resource class.** The orchestrator owns Swarm services,
  host containers, Swarm membership and the volumes it creates. The CLI owns the
  Compose project's own lifecycle (`svc-orchestrator`, `setup-prod`, the one-shot
  image producers) through `docker compose`. CLI direct Docker API use is
  read-only, plus explicitly labelled maintenance one-shots (node-config
  reader, backup, DB probe) and a recovery teardown when the orchestrator is
  unreachable. Normal operation never has two writers of the same resource
  class.
- **`status` is derived, never announced.** It reads `node_config`, the Docker
  engine, Swarm membership, and the orchestrator's typed status/services
  contract, then maps them to `INACTIVE | PROVISIONING | HEALTHY | DEGRADED |
STOPPED | FAILED`. It answers with Docker down, with a cached/unknown
  confidence marker, and never claims `HEALTHY` from a cache.
- **`start` has one boot decision, made by the orchestrator.** It ensures the
  Compose entry (`svc-orchestrator`) is up, then calls
  `orchestrator.boot()`. `boot()` decides setup vs tier; the CLI only chooses
  whether to open a configurator session (phase `collecting`) or wait for
  convergence (phase `launching`/`ready`/`running`).
- **`stop` quiesces through the orchestrator**, then `docker compose down`
  without volumes. It leaves the Swarm only when this node founded it and is the
  only manager; a joined node never leaves on stop. `--purge` removes platform
  volumes by an explicit ownership whitelist and refuses to kill unrelated
  holders.
- **`join` is the same setup engine with a remote strategy.** The CLI validates
  the target/token locally, opens a join session, and submits the remote apply to
  the orchestrator. The orchestrator (through the node agent) redeems the token,
  joins the mesh/Swarm and writes `node_config`. The CLI writes only its own
  non-secret join record and journal.
- **`upgrade` is CLI-sequenced but orchestrator-executed.** The CLI resolves
  artifacts, takes a verified backup, records a journal, replaces the
  orchestrator image under an explicit upgrade hold, then asks the new
  orchestrator to roll the tier and node agent with health-gated rollback. A
  failed upgrade never silently restores the database; the verified snapshot is
  the recovery point.
- **`doctor` reuses `runSetupPreflight`** for the engine/ports/WireGuard/disk
  judgements and adds configuration, Swarm-vs-config, database, orchestrator,
  tier and artifact checks. `version` reports the three versions separately and
  never collapses them.
- **Dual mode is one resolver, not a fork.** `DEPLOYER_ENV=production|local` and
  `DEPLOYER_IMAGE_SOURCE=registry|local-build` feed the artifact resolver owned
  by report 12. Production never falls back to a local build; local mode builds
  the **production** Dockerfiles and reports every artifact's source.
- **Stack alignment is non-negotiable.** Commands are Effect programs over
  `Context.Service` classes; Docker/Swarm/node-state facts use `@deployer/docker`,
  `@deployer/swarm` and `@deployer/node-state`; orchestrator calls use its typed
  oRPC contract through `createORPCClient` + `OpenAPILink` + `createEffectClient`.
  The only subprocess is `docker compose`, isolated in one service.

---

## 2. Current state

### 2.1 What works

| Area              | What exists                                                                                                                                                                                | Evidence                                                                                                                                                                                 |
| ----------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Boot authority    | The orchestrator owns the boot decision, phase, gate, handover and tier provisioning. `decideBoot`, `gateFor`, `PhaseRunner`.                                                              | `packages/orchestrator/src/phase.ts:33-68`, `gate.ts`, `runner.ts:12-74`; `apps/api/tier/orchestrator/src/modules/orchestrator/orchestrator.service.ts:79-149`; `phase-runner.ts:61-122` |
| Setup persistence | `SetupGateService` persists the wizard's choices and opens the gate; `SetupCompletionService` writes `setup_done`; the install job runs migrations/admin as a one-shot container.          | `setup-gate.service.ts:205-279,367-461`; `setup-completion.service.ts:42-73`; `setup-install/install-job.service.ts:231-335`                                                             |
| Setup session     | `SetupSessionService.start()` is the one explicit entry for the setup side effects; a configured node only arms the handover and withdraws.                                                | `setup-session.service.ts:44-83`                                                                                                                                                         |
| Swarm             | `SwarmBootstrapService` founds/joins and applies policy; `SwarmParticipation.converge()` is idempotent; the node agent starts before the swarm.                                            | `setup-cluster/services/swarm-bootstrap.service.ts:51-112,144-159`; `packages/swarm/src/participation/swarm-participation.ts:63-100`; `node-agent-launcher.service.ts:47-98`             |
| Tier scheduling   | `ServicesTierProvisioner` schedules `svc-*` + BFF as Swarm services with health-gated start-first rollback; `ApiServiceProvisioner` joins the overlay and hands over.                      | `provisioning/services-tier-provisioner.service.ts:48-84,176-209,262-366`; `provisioning/api-service-provisioner.service.ts:108-159`                                                     |
| Node status       | `deriveNodeState` and `exitCodeForState` are pure and tested; they already encode the six states.                                                                                          | `apps/api/shared/src/server/node-status.ts:38-44,75-139`; `__tests__/node-status.test.ts:15-108`                                                                                         |
| Preflight         | `runSetupPreflight` is a pure judgement over an injected probe (docker, ports, WireGuard, memory, disk, already-installed).                                                                | `apps/api/shared/src/core/modules/setup/setup-preflight.ts:23-60,70-180`                                                                                                                 |
| Engine services   | `DockerEngine` exposes containers, images, Swarm services, networks, volumes, logs and info as Effects; `SwarmCluster` exposes info/init/join/leave.                                       | `packages/docker/src/engine/docker-engine.ts:29-73`; `packages/docker/src/engine/swarm/swarm-cluster.ts:37-55`; `packages/docker/src/engine/networking/volumes.ts:10-20`                 |
| Node state        | `NodeConfigRepository` reads/writes the local SQLite row; `LocalDatabase` is `bun:sqlite` + Drizzle.                                                                                       | `packages/node-state/src/nodes/node-config.repository.ts:45-103`; `packages/node-state/src/database/local-database.ts:1-45`                                                              |
| Compose           | Prod stack has one long-running `svc-orchestrator` plus the wizard; image producers exit. Dev stack runs the tier as compose services.                                                     | `infra/docker/compose/docker-compose.prod.yml:187-347,349-370`; `docker-compose.dev.yml:18-19,155-178`                                                                                   |
| Installer         | `install.sh` does preflight, `.env`, pull-or-build, `compose up`, claim URL; `upgrade.sh` does a verified backup + health-gated tier rollout; `bootstrap.sh` verifies the release archive. | `scripts/install.sh:384-430`; `scripts/upgrade.sh:119-253`; `scripts/bootstrap.sh:1-23`                                                                                                  |
| Versions          | `DEPLOYER_VERSION` from `@deployer/shared` package.json; `PROTOCOL_VERSION` in the configurator protocol.                                                                                  | `apps/api/shared/src/core/utils/deployer-version.ts:61`; `packages/configurator-protocol/src/version.ts:1`                                                                               |

### 2.2 What is missing

1. **No local commands.** `apps/cli/src/main.ts` only has `login`, `status`
   (projects list), `deploy`, `logs`, `rollback`, `exec`, `mesh`, `env`,
   `whoami`. There is no `start`, `stop`, `join`, `upgrade`, `doctor` or
   `version` beyond Commander's `--version` (`main.ts:23-31`).
2. **No local engine access.** The CLI talks only to the public API over raw
   `fetch` (`apps/cli/src/api.ts:27-88`). It has no Docker/Swarm/node-state
   service, no compose control, no `--json`, no exit-code mapping.
3. **No way to reach the orchestrator from the host.** The `svc-orchestrator`
   service block has no `ports:` mapping (`docker-compose.prod.yml:187-347`),
   and `createInternalOrpcModule` says port 3100 is published nowhere and exists
   only on the compose network
   (`apps/api/shared/src/server/mesh-orpc-host.ts:102-157`). A host CLI can
   reach the setup proxy (`/setup/*`) but cannot call the full
   `/orchestrator/*` contract (`status`, `services`, `boot`) today.
4. **No lifecycle/upgrade contract.** `orchestratorContract` has `status`,
   `services`, `gate`, `boot`, `handover`, `provision`, `advance`,
   `managedWeb*` (`packages/contracts/orchestrator/modules/orchestrator/index.ts:260-271`).
   There is no `quiesce`, `upgrade.*` or `doctor.*`.
5. **Upgrade states are declared but unused.** `SetupState` includes
   `upgrade_pending|upgrade_in_progress|upgrade_failed`
   (`packages/nest/schema/src/local/node-config.ts:16-22`), but no code writes
   them. `asSetupState` drops every upgrade value, so the orchestrator cannot
   reason about an interrupted upgrade (`orchestrator.module.ts:39-47`).
   The setup gate also keeps `not_started` while it applies
   (`setup-gate.service.ts:428-461`), so `status` cannot report `PROVISIONING`
   during a first run until the gate writes `setup_in_progress` (report 10 §4.2).
6. **No upgrade state machine or version stamping.** `deployerVersion` is written
   at setup (`local-initialization.service.ts:956,1180`), `upgradedAtVersion` is
   declared but never set by any upgrade path (`node-config.ts:66-72`).
   `scripts/upgrade.sh` only updates tier images; it explicitly excludes the
   orchestrator, setup and node agent (`upgrade.sh:11-19`).
7. **No artifact resolver / dual mode.** There is no `DEPLOYER_ENV`, no
   `DEPLOYER_IMAGE_SOURCE`, no release manifest, no image-provenance reporting.
8. **No verified backup service usable from the CLI.** The only implementation is
   `scripts/backup.sh`/`restore.sh`; `upgrade.sh` calls them as a subprocess
   (`upgrade.sh:152-165`).
9. **No lifecycle lock/journal.** Two `install.sh`/`upgrade.sh` runs can overlap;
   there is no operation lock, no crash journal, no `status` of an in-flight
   operation.
10. **`status` cannot read `node_config` from the host.** The prod stack stores
    it in the named volume `<project>_api_local_db_data_prod`
    (`docker-compose.prod.yml:408-410`), not at the documented
    `/var/lib/deployer/local.db` (`02-cli-onboarding.md:32`).

### 2.3 Conflicts with the target docs

| Conflict                          | Where                                                                                                                                                                                                                                                                                    | Resolution                                                                                                                                                            |
| --------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Who writes `node_config`**      | `01-lifecycle-and-ownership.md:12-18,81-100` says the CLI is the sole writer and "the orchestrator app" is rejected; `14-orchestrator.md:48-59` and the current code make the orchestrator the writer. The shared brief's hard constraint says the orchestrator remains the only writer. | **Orchestrator writes; CLI submits.** Update 01/02 to match 14 and the brief. See §3.                                                                                 |
| **Who creates Swarm services**    | `07-swarm-runtime.md:79-95` and `08-boot-sequences.md:84-91` say the CLI creates services; `14-orchestrator.md:48-59` and `services-tier-provisioner.service.ts` say the orchestrator does.                                                                                              | **Orchestrator schedules; CLI starts it.** Update 07/08.                                                                                                              |
| **"No orchestrator" in the plan** | `09-implementation-plan.md` definition of done says "no orchestrator"; the orchestrator is implemented and canonical in 14.                                                                                                                                                              | The plan is stale; remove that line.                                                                                                                                  |
| **CLI writes `setup_done`**       | `02-cli-onboarding.md:168` step 9 says the CLI writes `node_config`.                                                                                                                                                                                                                     | Replace with "CLI submits apply; orchestrator persists".                                                                                                              |
| **Data path**                     | `02-cli-onboarding.md:32` says `/var/lib/deployer/local.db`; the prod stack uses a named volume.                                                                                                                                                                                         | Target: host bind mount; transition: reader fallback (§5.1).                                                                                                          |
| **Protocol version**              | `packages/configurator-protocol/src/version.ts:1` is `1`; docs examples say "protocol 4" (`02-cli-onboarding.md:24`, `08-boot-sequences.md:16`).                                                                                                                                         | Print the actual constant; reconcile docs/code before release (report 11).                                                                                            |
| **`stop` leaves the swarm**       | `02-cli-onboarding.md:191` says leave when this node created the cluster; `scripts/reset-prod.sh:200-206` makes leave opt-in; the examples assume a single node.                                                                                                                         | Refined rule in §7.0: single-node founder leaves; multi-node drains this node and keeps the cluster; explicit `--stop-cluster`/`--force-leave` for destructive scope. |
| **Upgrade is a script**           | `scripts/upgrade.sh:3-20` has no manifest, no orchestrator/setup/agent update, no `node_config` stamp.                                                                                                                                                                                   | CLI upgrade supersedes it; script becomes a wrapper then is deleted (§18).                                                                                            |

---

## 3. Ownership decision

### 3.1 The decision

**The orchestrator is the single owner of Docker/Swarm and the single writer of
`node_config`. The CLI is the single operator entrypoint, the Compose-project
owner, the configurator-session owner, and the local observer.**

"CLI is the only thing that must exist" means: the operator installs one binary
and points it at a Docker engine. The orchestrator is an image the CLI starts,
not a service the operator must provision first. The Compose stack is an
implementation detail of the orchestrator runtime, not a second control plane.

The CLI's local-mode responsibilities are:

1. read `node_config` and engine facts for `status`/`doctor`/`version`;
2. start/stop the Compose project that hosts the orchestrator (and, in local
   mode, the setup presentation);
3. create and run the configurator session, validate operator input, and submit
   the apply to the orchestrator;
4. sequence `upgrade` (artifact resolution, backup gate, journal, orchestrator
   replacement) and ask the orchestrator to roll the platform;
5. surface the same domain errors and exit codes as the rest of the stack.

It never:

- writes `node_config`;
- runs migrations, seeds, creates the admin, or provisions the database;
- founds/joins the Swarm or schedules/converges platform services;
- rewrites a Compose file;
- opens an inbound relay connection.

### 3.2 Resource partition — one Docker owner per class

| Resource                                                                       | Normal owner | Writer                                | CLI read                                    | CLI write                                                           |
| ------------------------------------------------------------------------------ | ------------ | ------------------------------------- | ------------------------------------------- | ------------------------------------------------------------------- |
| Compose project containers (`svc-orchestrator`, `setup-prod`, image producers) | CLI          | `ComposeStack` (`docker compose`)     | `DockerEngine.containers` by compose labels | `up`/`down`/`build` only                                            |
| Compose networks/volumes created by the project                                | CLI          | `docker compose`                      | engine                                      | `down -v` on purge                                                  |
| Swarm services (`svc-*`, `deployer-managed-web`, platform infra)               | Orchestrator | `SwarmServicesShape`                  | `DockerEngine.swarmServices`                | **none** in normal operation                                        |
| Swarm membership (`init`/`join`/`leave`)                                       | Orchestrator | `SwarmCluster` / `SwarmParticipation` | `SwarmCluster.info`                         | **none** except recovery/purge (§3.4)                               |
| Host containers (node agent, bootstrap ingress, scanners)                      | Orchestrator | `NodeAgentLauncher`, supervisors      | `DockerEngine.containers`                   | **none** except recovery/purge                                      |
| Platform volumes (Postgres, Traefik config, node-agent, Redis)                 | Orchestrator | supervisors/provisioners              | engine                                      | **none** except purge                                               |
| Maintenance one-shots (backup, DB probe)                                       | CLI          | `BackupGate`/`DoctorProbe`            | engine                                      | create/remove a labelled container; no service, no volume ownership |
| `node_config`                                                                  | Orchestrator | `NodeConfigRepository`                | `NodeStateReader`                           | **never**                                                           |
| Configurator session                                                           | CLI          | `SessionService`                      | —                                           | session files only                                                  |
| Upgrade journal / installed-image record                                       | CLI          | `OperationJournal` / `InstalledState` | —                                           | yes (CLI state dir)                                                 |

The hand-off boundary is explicit:

- `start`: Compose creates the orchestrator container; once `/health` answers,
  the orchestrator owns everything it schedules.
- `stop`: the orchestrator quiesces its resources first; only then does the CLI
  remove the Compose project.
- `upgrade`: the CLI owns the **orchestrator image replacement** (it is a Compose
  service); the new orchestrator owns the tier/agent rollout.

### 3.3 Why this is not "two Docker owners"

Two processes touch the Docker socket, but they never write the same resource
class. Compose writes containers it created and labelled
`com.docker.compose.project=<project>`; the orchestrator writes Swarm services
and host containers it labels. `status`/`doctor` only read. The only overlap is
the recovery teardown, which is sequential and explicitly not concurrent with a
healthy orchestrator.

### 3.4 The recovery exception

If `stop`/`stop --purge` cannot reach the orchestrator, the CLI may remove the
orchestrator's resources directly through `@deployer/docker`/`@deployer/swarm`:

- it first removes the Compose orchestrator (so nothing re-converges);
- it removes only resources matching this deployment's labels/prefix and the
  known platform names;
- it prints `recovery: true` and the exact list in the result and in `--json`;
- it never creates, updates or converges anything.

This is a decommissioning path, not a second scheduler. `start` never uses it.

---

## 4. Stack alignment

### 4.1 Local lifecycle as Effect programs

Every command is a thin Commander adapter over an Effect program, run through the
existing `EffectHost`/`EffectRuntime` (report 02 owns the exact Nest wiring):

```ts
// apps/cli/src/commands/local/status.command.ts (shape, not final syntax)
program
    .command('status')
    .option('--json')
    .action((options) =>
        runCliEffect(StatusService, (status) => status.read(options))
    )
```

`runCliEffect` is the single async boundary: it resolves the command's
`Context.Service`, provides the CLI layer, runs the Effect, maps a typed failure
to an exit code, and writes output. No command body composes `Effect.gen`
itself, and no `make*` factory is introduced.

Each lifecycle service is a `Context.Service` tag with `static readonly live`,
and it yields collaborators in the method that needs them:

```ts
export class StatusService extends Context.Service<
    StatusService,
    StatusShape
>()('cli/StatusService') {
    static readonly live = class implements StatusShape {
        read(
            options: StatusOptions
        ): Effect.Effect<NodeStatusReport, LifecycleFailure> {
            return Effect.gen(function* () {
                const node = yield* NodeStateReader
                const engine = yield* EngineFacts
                const orchestrator = yield* OrchestratorClient
                const artifacts = yield* ArtifactResolver
                return yield* buildStatusReport({
                    node,
                    engine,
                    orchestrator,
                    artifacts,
                    options,
                })
            })
        }
    }
}
```

### 4.2 Reuse map

| Need                        | Reuse                                                                                                     | Do not                                                                 |
| --------------------------- | --------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------- |
| Docker engine facts/actions | `DockerEngine` (`@deployer/docker`), `DockerClient`                                                       | `docker` CLI, dockerode directly, a new client                         |
| Swarm membership/facts      | `SwarmClusterShape`, `SwarmParticipation` (`@deployer/swarm`)                                             | `docker swarm` CLI                                                     |
| `node_config`               | `LocalDatabase` + `NodeConfigRepository` (`@deployer/node-state`)                                         | a second SQLite client/schema                                          |
| Node state derivation       | `deriveNodeState`/`exitCodeForState` (`apps/api/shared/src/server/node-status.ts`, to be extracted — §14) | a second state table                                                   |
| Preflight judgement         | `runSetupPreflight` + `setupPreflightProbeFrom`                                                           | a second doctor rules engine                                           |
| Boot decision/gate          | `decideBoot`/`gateFor` (`@deployer/orchestrator`)                                                         | re-deriving phases in the CLI                                          |
| Orchestrator calls          | `orchestratorContract` + `createORPCClient`/`OpenAPILink`/`createEffectClient`                            | raw `fetch('/orchestrator/*')`                                         |
| Setup calls                 | `setupSessionContract` (report 10)                                                                        | the legacy `/setup/trigger` path                                       |
| Compose project             | `docker compose` subprocess in one `ComposeStack` service                                                 | rewriting compose files, a compose library, per-command shell snippets |
| Images                      | `DockerEngine.images` (`exists`, `ensurePresent`, `inspect`, `tag`)                                       | `docker pull`/`docker tag` shell-outs                                  |
| Errors                      | domain error tags + `standardDomainErrorContracts`                                                        | string matching on messages                                            |

The **only** subprocess is `docker compose`, because Compose is itself a CLI and
the repository has no Compose service API. It is isolated in `ComposeStack` and
used only for `up`, `down`, `build`, `config` and `ps` of the project's own
services. It is never used to inspect Swarm services, volumes or health.

### 4.3 Orchestrator transport

The orchestrator is an oRPC server (`createInternalOrpcModule`,
`mesh-orpc-host.ts:102-157`). The CLI uses the same typed client primitives as
the rest of the stack:

```ts
// apps/cli/src/services/orchestrator-client.service.ts
import { createORPCClient } from '@orpc/client'
import { OpenAPILink } from '@orpc/openapi/fetch'
import { createEffectClient } from '@orpc/effect'
import { orchestratorContract } from '@deployer/orchestrator-contracts'

// The orchestrator implements its contracts with @Implement, which serves each
// procedure at its OpenAPI route — the same transport `ServiceClient` uses.
const link = new OpenAPILink(orchestratorContract, { origin: baseUrl })
const raw =
    createORPCClient<ContractRouterClient<typeof orchestratorContract>>(link)
const client = createEffectClient(raw)
```

- The base URL is `DEPLOYER_ORCHESTRATOR_URL` (default
  `http://127.0.0.1:3100`, report 12 §3.7). In compose modes the port is not
  published today; the transition uses a CLI-generated override that adds
  `127.0.0.1:${DEPLOYER_ORCHESTRATOR_PORT:-3100}:3100` to `svc-orchestrator`
  (§16). The target is the same one-line publish in the prod Compose.
- The setup contract is reached at `DEPLOYER_SETUP_CONTRACT_URL` (report 12):
  loopback in online/native, `http://setup.deployer.localhost` in compose modes
  where the setup proxy forwards to the orchestrator.
- No CLI code calls `fetchStatus`, `waitForGate` or `fetch` for `/orchestrator/*`.
  Those raw-fetch helpers remain for tier boot gating (`packages/orchestrator/src/client.ts:1-140`),
  not for the CLI.
- Mutating lifecycle procedures (`quiesce`, `resume`, `upgrade.*`) require a
  local control token, sent as `x-deployer-control`; `status`/`services`/`gate` stay open
  because tier apps need them before auth exists. See §19.

The two central service shapes:

```ts
type ComposeStackShape = {
    readonly up: (input: {
        readonly services: readonly string[]
        readonly build: boolean
        readonly env: Readonly<Record<string, string>>
    }) => Effect.Effect<ComposeResult, ComposeFailure>
    readonly down: (input: {
        readonly volumes: boolean
    }) => Effect.Effect<void, ComposeFailure>
    readonly build: (input: {
        readonly services: readonly string[]
    }) => Effect.Effect<void, ComposeFailure>
    readonly ps: () => Effect.Effect<
        readonly ComposeServiceStatus[],
        ComposeFailure
    >
}

type OrchestratorClientShape = {
    readonly status: () => Effect.Effect<
        OrchestratorStatus,
        OrchestratorFailure
    >
    readonly services: () => Effect.Effect<
        OrchestratorServices,
        OrchestratorFailure
    >
    readonly boot: () => Effect.Effect<OrchestratorStatus, OrchestratorFailure>
    readonly quiesce: (
        input: LifecycleQuiesceInput
    ) => Effect.Effect<LifecycleQuiesceResult, OrchestratorFailure>
    readonly resume: (input: {
        activateNode: boolean
    }) => Effect.Effect<LifecycleStatus, OrchestratorFailure>
    readonly upgrade: {
        readonly plan: (
            input: UpgradePlanInput
        ) => Effect.Effect<UpgradePlan, OrchestratorFailure>
        readonly begin: (
            input: UpgradeBeginInput
        ) => Effect.Effect<UpgradeBeginResult, OrchestratorFailure>
        readonly apply: (
            input: UpgradeApplyInput
        ) => Effect.Effect<UpgradeApplyResult, OrchestratorFailure>
        readonly status: () => Effect.Effect<UpgradeStatus, OrchestratorFailure>
        readonly rollback: (
            input: UpgradeRollbackInput
        ) => Effect.Effect<UpgradeApplyResult, OrchestratorFailure>
    }
}
```

### 4.4 Same domain errors, same exit codes

The CLI's failure channel is one tagged union, built from the real domain errors
where the call is in-process and from the oRPC error code where the call is over
the wire:

```ts
type LifecycleFailure =
    | {
          _tag: 'EngineUnavailable'
          code: 'E_ENGINE_UNAVAILABLE'
          message: string
      }
    | {
          _tag: 'NodeStateUnreadable'
          code: 'E_NODE_STATE_UNREADABLE'
          message: string
      }
    | { _tag: 'SwarmUnavailable'; code: 'E_SWARM_UNAVAILABLE'; message: string }
    | {
          _tag: 'OrchestratorUnreachable'
          code: 'E_ORCHESTRATOR_UNREACHABLE'
          message: string
      }
    | {
          _tag: 'SetupFailed'
          code: 'E_SETUP_FAILED'
          message: string
          phase?: string
      }
    | {
          _tag: 'ArtifactUnavailable'
          code: 'E_ARTIFACT_UNAVAILABLE'
          message: string
      }
    | {
          _tag: 'UpgradeFailed'
          code: 'E_UPGRADE_FAILED'
          message: string
          backupId?: string
      }
    | { _tag: 'JoinRefused'; code: 'E_JOIN_TOKEN_REFUSED'; message: string }
    | { _tag: 'Busy'; code: 'E_BUSY'; message: string; holder?: string }
    | { _tag: 'InvalidUsage'; code: 'E_INVALID_USAGE'; message: string }
```

The presenter uses `publicMessage()` when the error has it, otherwise the
message; it never rewrites a domain error into "something went wrong". The exit
codes are the documented table (`13-readiness-and-preflight.md:229-238`,
`11-cli-as-a-client.md:169-181`), extended by report 01:

| Exit | Meaning                                          | Lifecycle examples                                                      |
| ---- | ------------------------------------------------ | ----------------------------------------------------------------------- |
| `0`  | success, already done, or provisioning in flight | `start` converged; `stop` already stopped; `upgrade` up to date         |
| `1`  | generic failure                                  | backup failed; unexpected exception                                     |
| `2`  | invalid usage                                    | unknown flag; bad target                                                |
| `3`  | configuration required                           | `status` INACTIVE; `join` on an unconfigured target                     |
| `4`  | platform unhealthy / operation failed            | DEGRADED, FAILED, upgrade rolled back, setup failed                     |
| `5`  | engine or dependency unavailable                 | Docker down; orchestrator unreachable; artifact/registry unavailable    |
| `6`  | authentication required                          | client mode only                                                        |
| `7`  | environment/configuration invalid                | report 12's `DEPLOYER_REGISTRY_MISSING`; final table owned by report 01 |

---

## 5. `status`

### 5.1 Data sources

`status` never requires a server. It reads, in this order:

1. **`node_config`** through `NodeStateReader`:
    - direct file at `DEPLOYER_NODE_DB_PATH` / `NODE_LOCAL_DB_PATH` when it is a
      host path (native/local dev);
    - the Docker volume `<project>_api_local_db_data_prod`
      (`docker-compose.prod.yml:408-410`) via a **read-only** `bun:sqlite`
      connection when the mountpoint is readable;
    - a one-shot reader container using the installed orchestrator image,
      mounting the volume read-only, when the file is not readable by the CLI
      user (the transition path for root-owned volumes);
    - the CLI's last authoritative snapshot (`status-cache.json`, `0600`) only as
      a cache, never as proof of health;
    - the CLI lifecycle marker (`lifecycle.json`: last stop/start, drained node,
      recovery flag), which distinguishes an intentional stop from a crash.
2. **Engine facts** through `DockerEngine.ping`/`info` and
   `SwarmCluster.info` (`docker-engine.ts:29-73`, `swarm-cluster.ts:37-55`):
   reachability, server version, Swarm `LocalNodeState`, node role/count,
   manager count.
3. **Orchestrator facts** through `OrchestratorClient.status()` and
   `.services()`: phase, setup state, per-service desired/running replicas,
   process health, engine image. In a Compose profile where 3100 is not
   published, this source is `unreachable`; `status` still answers from the
   config and engine/tier facts and reports `orchestrator.error`.
4. **Compose facts** through `DockerEngine.containers.list` filtered by
   `com.docker.compose.project=<project>`; never through `docker compose`.
5. **Tier facts when the orchestrator is down**: `SwarmServices.list()` filtered
   by this deployment's names/prefix, so `status` can distinguish "nothing is
   running" from "the tier is running but the control plane is not".
6. **Artifact facts** through `DockerEngine.images.inspect/list` and the
   `ArtifactResolver` plan (report 12): mode, source, image refs, digests,
   presence.

`NodeStateReader` opens SQLite **read-only**. The existing `LocalDatabase` sets
`PRAGMA journal_mode = WAL` and a busy timeout (`local-database.ts:68-82`), which
is a write; the reader must not use that path against a live file. If a
read-only WAL connection cannot read, copy `local.db`, `-wal` and `-shm` to a
private temp directory and read the copy, or fall back to the reader container.
It never opens the live file read-write.

### 5.2 Derived states

The six states are derived from facts, never announced by a process. The
existing `deriveNodeState` covers the simple two-fact case; local lifecycle adds
the orchestrator/engine/tier facts in a pure `deriveLocalNodeState` (extracted,
§14) that returns the same `NodeState` union.

| `setupState`            | Configuration            | Engine      | Orchestrator                                                                | Tier                  | State                                |
| ----------------------- | ------------------------ | ----------- | --------------------------------------------------------------------------- | --------------------- | ------------------------------------ |
| missing / `not_started` | readable                 | any         | any                                                                         | any                   | `INACTIVE`                           |
| missing / `not_started` | unreadable, path absent  | any         | any                                                                         | any                   | `INACTIVE` (confidence `unknown`)    |
| `setup_in_progress`     | readable                 | any         | phase `failed`                                                              | any                   | `FAILED`                             |
| `setup_in_progress`     | readable                 | any         | reachable / active operation                                                | any                   | `PROVISIONING`                       |
| `setup_in_progress`     | readable                 | any         | unreachable, no active operation                                            | any                   | `FAILED` (interrupted)               |
| `upgrade_in_progress`   | readable                 | any         | any                                                                         | any                   | `PROVISIONING`                       |
| `upgrade_failed`        | readable                 | any         | any                                                                         | any                   | `FAILED`                             |
| `setup_done`            | `databaseUrl` empty      | any         | any                                                                         | any                   | `FAILED` (corrupt)                   |
| `setup_done`            | unreadable, path present | any         | any                                                                         | any                   | `FAILED` (state unreadable)          |
| `setup_done`            | readable                 | unreachable | unreachable                                                                 | unknown               | `STOPPED` (engine unavailable)       |
| `setup_done`            | readable                 | active      | unreachable                                                                 | no tier services      | `STOPPED`                            |
| `setup_done`            | readable                 | active      | unreachable                                                                 | tier services present | `DEGRADED` (control plane down)      |
| `setup_done`            | readable                 | active      | phase `failed`                                                              | any                   | `FAILED`                             |
| `setup_done`            | readable                 | active      | phase `inactive`/`collecting`/`clustering`/`launching`/`ready`/`recovering` | any                   | `PROVISIONING`                       |
| `setup_done`            | readable                 | active      | phase `running`                                                             | all healthy           | `HEALTHY`                            |
| `setup_done`            | readable                 | active      | phase `running`                                                             | ≥1 unhealthy/unknown  | `DEGRADED`                           |
| `upgrade_pending`       | readable                 | any         | any                                                                         | healthy               | `HEALTHY` + "upgrade pending" detail |
| `upgrade_pending`       | readable                 | any         | any                                                                         | not running           | `STOPPED` + pending detail           |

Rules:

- `INACTIVE` beats everything: nothing to boot.
- `PROVISIONING` beats "unreachable" only while an operation is genuinely in
  flight; an interrupted setup with no orchestrator and no active journal is
  `FAILED`, not an eternal spinner.
- `upgrade_failed` is reported even if the old platform still answers; the
  answer is about the old version.
- `upgrade_pending` does not make a working platform unhealthy.
- `DEGRADED` includes "unknown" service health: a state that cannot be proven
  healthy must not be printed as healthy.
- On a worker, tier health is cluster-wide (`desiredReplicas === runningReplicas`
  plus the service's update/health state), not the local `processes` list, which
  is empty by design when no task lands on this node.
- In `compose-dev`, where the CLI intentionally does not own the stack and the
  full orchestrator contract may be unpublished, an unreachable full contract is
  not a "control plane down" failure; `status` uses the setup proxy and engine
  facts. The DEGRADED control-plane rule applies when the CLI is configured to
  manage the stack (production/`compose-prod`).
- On a joined node that was stopped with `stop` (drained, `lifecycle.json`
  `stoppedAt` newer than the last start), cluster-wide services running on other
  nodes are expected; this node is `STOPPED`, not `DEGRADED`. The local node's
  `availability=drain` plus the stop marker is the evidence.
- A `setup_done` row with an empty `databaseUrl` is always corrupt (`01:78-79`).
- `databaseProvisioning: external` means a missing local Postgres is not a
  degraded service; only the operator's external DB is required (probed by
  `doctor`, not inferred from a missing container).
- `setup` is not a tier service. After `setup_done` its container is withdrawn
  by design (`14-orchestrator.md:71-75,136-142`); its absence must never make
  `status` DEGRADED.
- While `orchestrator.suspended` is true (a `stop` in flight), `status` reports
  `STOPPED` with "stopping"; it must not report HEALTHY from a platform that is
  being torn down.

### 5.3 When Docker is down

`status` still answers:

- configuration comes from the file/cache; engine is `reachable: false` with the
  error;
- orchestrator and tier are `unknown`;
- a configured node is `STOPPED` with detail "Docker is not reachable, so the
  platform state cannot be confirmed; start Docker, then run `deployer start`";
- an unconfigured node is `INACTIVE`;
- exit code is `5` for a configured node (`STOPPED` maps to 5) and `3` for
  `INACTIVE`;
- `--json` carries `engine.error`, `confidence: 'cached'|'unknown'` and
  `config.source`.

`status` never tries to start Docker, pull an image, or run a compose command.
An artifact-resolution failure is reported in `artifacts.error`; it does not
change the node state or fail `status`.

### 5.4 `status --json`

One stable object, `schemaVersion: 1`. It is a report, not a wire contract; the
Zod schema lives with the lifecycle contracts so `status`, `doctor` and tests
share it.

```ts
type NodeStatusReport = {
    schemaVersion: 1
    generatedAt: string
    mode: 'production' | 'local'
    artifactSource: 'registry' | 'local-build'
    state:
        | 'inactive'
        | 'provisioning'
        | 'healthy'
        | 'degraded'
        | 'stopped'
        | 'failed'
    exitCode: number
    detail: string
    confidence: 'authoritative' | 'cached' | 'unknown'
    node: {
        nodeId: string
        strategy: 'local' | 'remote'
        setupState: SetupState | null
        configuredAt: string | null
        deployerVersion: string | null
        upgradedAtVersion: string | null
        databaseProvisioning: 'local' | 'external' | null
    } | null
    config: {
        source: 'file' | 'docker-volume' | 'reader-container' | 'cache' | 'none'
        path?: string
        observedAt?: string
        error?: { code: string; message: string }
    }
    engine: {
        reachable: boolean
        version?: string
        apiVersion?: string
        error?: string
        swarm: {
            state: 'inactive' | 'active' | 'pending' | 'error'
            nodeId?: string
            role?: 'manager' | 'worker'
            nodes?: number
            managers?: number
        }
    }
    orchestrator: {
        reachable: boolean
        url: string
        phase?: Phase
        setupState?: string
        detail?: string
        upgradeHold?: boolean
        suspended?: boolean
        error?: string
    }
    platform: {
        source: 'orchestrator' | 'engine' | 'none'
        services: {
            name: string
            role: string
            desiredReplicas: number | null
            runningReplicas: number | null
            healthy: boolean | null
            state: string | null
            image: string | null
            error?: string
        }[]
        healthy: number
        unhealthy: number
        unknown: number
    }
    ingress: {
        publicUrl?: string
        privateUrl?: string
        edge?: string
    } | null
    artifacts: {
        source: 'registry' | 'local-build'
        releaseVersion?: string
        error?: { code: string; message: string }
        images: {
            key: string
            reference: string
            digest?: string
            present: boolean
            pinned: boolean
            source: 'registry' | 'local-build' | 'preinstalled'
        }[]
    }
    operation: {
        command: 'start' | 'stop' | 'join' | 'upgrade'
        pid: number
        startedAt: string
    } | null
    versions: {
        cli: string
        deployment: string | null
        protocol: number
        configurator: string | null
    }
}
```

`--json` never includes `databaseUrl`, passwords, join tokens, platform secrets
or registry credentials. `status --quiet` prints nothing and exits with the
state's code.

### 5.5 Human output

The current example (`02-cli-onboarding.md:22-55`) is extended with the two hard
requirements — mode and artifact provenance — and a confidence line when it is
not authoritative:

```console
$ deployer status
Deployer 34.2.7 (protocol 4)
Mode     production (registry ghcr.io/acme)
Node     a3f1c9e2-...  (this machine)

State    HEALTHY
         Platform converged 2 days ago (2026-10-07T09:14:02Z).

Services
  bff              healthy   1/1
  svc-health       healthy   1/1
  svc-identity     healthy   1/1
  svc-project      healthy   1/1
  svc-fleet        healthy   1/1
  svc-runtime      healthy   1/1

Ingress  public: https://app.example.com   (edge: cloudflare-tunnel)
         private: http://10.42.0.7:8080     (mesh)
Engine   docker 27.3.1   swarm: active (1 manager, 3 nodes)
Data     <project>_api_local_db_data_prod/local.db   (read via docker-volume)
Images   registry: 8/8 present, digests pinned
```

When the state is not authoritative:

```console
State    STOPPED
         Docker is not reachable, so the platform state cannot be confirmed.
         Start Docker, then run `deployer start`.
Config   last known setup_done, observed 2026-12-02T18:11:04Z (cached)
```

---

## 6. `start`

### 6.1 Boot-existing path (the common case)

`start` does not branch on `setupState`; it asks the orchestrator's own boot
decision. This is the core anti-duplication rule.

1. **Acquire the operation lock** (`start`; §17).
2. **Read local facts** for the artifact plan and a preflight: node config,
   mode, installed-image record (`installed.json`), engine reachability.
3. **Resolve artifacts** through report 12's `ArtifactResolver`:
    - boot-existing with a matching `installed.json`: use the recorded digests if
      every image **this node runs** is present and verifies (orchestrator, local
      setup, agent; tier images may be absent on a worker until a task lands); no
      registry call is required (the installed release is the authority, not a
      fresh manifest);
    - boot-existing without `installed.json` (an installer-created stack): adopt
      the images of the existing orchestrator/tier tasks via
      `DockerEngine`/`SwarmServices.inspect`, record them in `installed.json`, and
      continue; this is the migration path, not a fallback;
    - production/registry without a matching installed record: require the
      release manifest and pull every image by digest; a missing
      manifest/registry is a hard failure, no local fallback;
    - local/local-build: build the **production** Dockerfiles through the
      existing `build-svc-*` producers; a build failure is a hard failure.
4. **Ensure the Compose entry**:
    - `svc-orchestrator` is up via `ComposeStack.up({ services: ['svc-orchestrator'], build: plan.build })`;
    - when the resolved **setup transport** is local (typically
      `DEPLOYER_ENV=local`), `setup-prod` is started too; the hosted transport
      does not need it;
    - the command is `docker compose ... --profile all up -d --no-deps --no-build svc-orchestrator`
      after the artifact step built or pulled the images. For local transport,
      `setup-prod` is started after `/health` answers (a second `up`), so the
      wizard never races its own backend. `--no-deps` is safe because the image
      producers are not runtime dependencies; the artifact resolver proved the
      images exist.
5. **Wait for `/health`** through the typed `OrchestratorClient` (or its
   `/health` probe), with `DEPLOYER_START_TIMEOUT_MS` (default 300s).
6. **Call `orchestrator.boot()` only when the phase is `inactive` or
   `failed`** (or when `boot` is explicitly a retry). A phase already in
   `collecting`/`clustering`/`launching`/`ready`/`running` is in flight and must
   not be rewound. When called, this is the only boot decision:
    - `setup_done` + swarm → phase `launching`, then `PhaseRunner` schedules the
      tier (`phase-runner.ts:74-103`);
    - `setup_done` + compose → phase `ready`, then the runner advances when the
      services answer (`phase-runner.ts:93-102,106-118`);
    - unconfigured → phase `collecting` (first-run path, §6.2).
      If `status.suspended` is true (a stop was interrupted) or the previous stop
      drained this node, call `lifecycle.resume({ activateNode: true })` after boot
      so the node's Swarm availability returns to `active` and the suspended flag
      clears; this is the symmetric half of `drainNode`.
7. **Wait for convergence** by polling `OrchestratorClient.status()` every 2s:
    - `running` → success;
    - `failed` → fetch `services()` and recent logs, fail with the orchestrator's
      detail;
    - `launching`/`ready`/`recovering` → continue;
    - timeout → fail, leaving the stack up for inspection.
8. **Read `services()`** for the table, derive the dashboard URL from the
   ingress/config (report 06), print it, write `installed.json` and complete the
   journal.

If the orchestrator is already `running` and all services are healthy, step 6 is
skipped and `start` exits 0 with "already running". If the phase is `running`
but `services()` shows an unhealthy or missing tier service, `start` calls
`boot()` to re-converge (the tier reconciler is idempotent) and waits. If the
phase is `failed`, `boot()` is the explicit retry: it re-takes the decision and
the phase runner re-provisions. This is the same recovery path the orchestrator
exposes to `setupSession.retry`.

`start` refuses when `setupState=upgrade_failed`: the old platform may still be
serving, and a boot must not paper over a failed upgrade. It prints
`deployer upgrade --rollback` / `upgrade --resume`; `--force` re-enters the
upgrade recovery path, it does not clear the state. When
`setupState=upgrade_in_progress`, `start` reports "upgrade in progress" and
points at `upgrade --resume`/`status`; it does not start a second rollout.

### 6.2 First-run path

The CLI still only starts the stack and asks the orchestrator; the difference is
that `boot()` lands in `collecting`, so the CLI opens a configurator session.

1. Steps 1–6 above. `boot()` returns `phase: collecting`.
2. **Resolve the configurator pair**: `deploymentVersion` (CLI/build),
   `configuratorVersion` (UI artifact), `protocolVersion`
   (`PROTOCOL_VERSION`). The CLI sends all three at session creation
   (`03-configurator-protocol.md:81-102`).
3. **Create or attach the session** through the transport selected by the
   deployment mode:
    - production: hosted relay (`DEPLOYER_RELAY_URL`); the CLI dials outbound
      (`08-cli-tunnel-client.md`), no inbound port;
    - local: local setup UI/direct session bridge (report 12); the setup container
      remains a valid Compose service.
    - If the orchestrator is already `clustering`/`launching` and the run has an
      `operationId`, attach to it; do not start a second apply. Only a
      `collecting` phase with no in-flight run opens a new session.
4. **Validate locally** using the orchestrator's setup contract (report 10):
   `setupSession.update`/`validate`; the UI renders issues the engine produced.
   The CLI does not have its own field rules.
5. **Apply** with `setupSession.apply`. The orchestrator's `SetupGateService`
   persists the choices, sets `setup_in_progress`, founds/joins the Swarm, runs
   the install job, marks `setup_done` and hands over
   (`setup-gate.service.ts:205-279,367-461`;
   `setup-completion.service.ts:42-73`). The CLI never writes the row.
6. **Stream** `setupSession.events` to the browser transport. The CLI is a
   forwarder; the orchestrator is the producer.
7. **Wait for `running`** as in §6.1, then print the destination from
   `setupSession.destination` and the dashboard URL.
8. **Ctrl-C / cancel**:
    - before `apply`: drop the session; no config was written;
    - after `apply`: the orchestrator continues; the CLI says "setup continues;
      re-run `deployer start` to attach". Cancelling the CLI must not kill the
      install job. A `session.cancel` after the gate opened is refused
      (`SETUP_NOT_CANCELLABLE`, report 10).

### 6.3 Why this does not duplicate phase/setup logic

- The CLI never computes `setup vs tier`. `orchestrator.boot()` does
  (`decideBoot`, `phase.ts:55-68`).
- The CLI never advances phases. `PhaseRunner` is the only writer of
  `launching → ready → running` (`phase-runner.ts:61-122`).
- The CLI never schedules a Swarm service. `PhaseRunner` calls
  `ProvisioningService` (`phase-runner.ts:74-92`), which calls
  `ApiServiceProvisioner`/`ServicesTierProvisioner`.
- The CLI never opens the gate, runs migrations or creates the admin. It calls
  the setup contract; the orchestrator's services do the work.
- The CLI's only "branch" is presentation: `collecting` means open a browser,
  everything else means wait.

### 6.4 Joined workers do not schedule

A worker's local orchestrator can join the Swarm, run the node agent and serve
its own contract, but it must not call `ProvisioningService`: only a manager can
create/update services. `PhaseRunner` therefore checks
`SwarmCluster.getLocalClusterSnapshot().localNode.swarmRole`:

- `manager` → the existing `launching → provision → ready` path;
- `worker` → `launching → ready` without provisioning, then the normal health
  probe. If the cluster's tier is not up yet, the worker stays `ready` and
  `status` reports `PROVISIONING` until the manager's services answer, instead
  of retrying a forbidden create every 2 seconds.

`start` on a worker still starts the local Compose orchestrator/agent and waits;
it never tries to schedule the platform. `upgrade` on a worker is
`--node-only` (§9.1).

### 6.5 Interrupted start

The CLI writes a journal before each externally visible step
(`~/.local/state/deployer/operations/<id>.json`, §17). On the next `start`:

| Journal phase       | Evidence                            | Action                                                                                                 |
| ------------------- | ----------------------------------- | ------------------------------------------------------------------------------------------------------ |
| `lock`/`artifacts`  | no stack change                     | re-resolve and continue                                                                                |
| `compose-up`        | Compose partially up                | `up` is idempotent; continue                                                                           |
| `wait-orchestrator` | orchestrator may be up              | probe; continue                                                                                        |
| `boot`              | phase may be `launching`/`ready`    | do not call `boot` again if already advancing; wait                                                    |
| `setup-session`     | phase `collecting`; no apply        | open a new session                                                                                     |
| `setup-applied`     | `setup_in_progress` or `setup_done` | attach/await; never re-apply; if the orchestrator is gone, `start` reports FAILED and offers `--retry` |
| `await-health`      | phase `launching`/`ready`           | continue waiting                                                                                       |
| `completed`         | `running`                           | no-op                                                                                                  |

An interrupted `start` never rolls back a persisted setup. The install job is a
one-shot container; `lifecycle.quiesce` removes orphan
`deployer.install-job=true` containers on `stop`, and the setup engine's restart
recovery (report 10 §4.2.3) decides whether a retry is safe.

---

## 7. `stop` and `stop --purge`

### 7.0 Scope: one node or the whole cluster

The target document's `stop` examples are single-node. On a multi-node cluster,
removing `svc-bff`/`svc-*` from one node's CLI would take the platform down for
every node. `stop` therefore has a scope, computed from facts, not guessed:

| Cluster shape                                                                     | Default `stop`                                                                                                | `--stop-cluster`                                              |
| --------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------- |
| single node, founder (`nodeCount=1`, `managerCount=1`, `swarmConfig.mode=create`) | remove the platform services and leave the Swarm                                                              | same                                                          |
| multi-node, founder (manager)                                                     | **drain this node** (`availability=drain`), stop local Compose containers, keep the cluster and its services  | remove the cluster-wide services, then stop                   |
| joined manager (`strategy=remote`, manager)                                       | **drain this node**, stop local Compose containers, keep membership and the cluster                           | refused unless the operator is a manager and passes `--force` |
| joined worker (`strategy=remote`, worker)                                         | stop local Compose containers; the manager reschedules after failure detection (a worker cannot drain itself) | refused                                                       |
| no Swarm                                                                          | stop local Compose containers                                                                                 | same                                                          |

Draining is the Swarm-native way to stop workloads on one node: tasks move to
healthy nodes, and `start` sets the node back to `active`. It is not a leave, so
the configuration and membership survive.

If this node is the **only manager** of a multi-node cluster, stopping it takes
the control plane down even though tasks keep running. `stop` warns loudly and
requires `--force`; it never pretends the cluster is still manageable. In that
case it does not remove the node agent (the manager's control-plane address)
unless the operator also passes `--stop-cluster`.

### 7.1 `stop` (configuration preserved)

1. Acquire the lock.
2. Read `node_config`; if `INACTIVE` and no Compose project exists, exit 0
   ("nothing to stop"). If `setup_in_progress`, refuse without `--force`: an
   install job may be running. `--force` quiesces and removes the orphan
   `deployer.install-job=true` container; the next `start` retries the setup.
   If `upgrade_in_progress`, refuse without `--force`; an upgrade must be
   finished or rolled back, not interrupted silently.
3. Compute the scope from `SwarmNodes.list()` + `swarmConfig` + `strategy`
   (§7.0), then call the orchestrator:
   `lifecycle.quiesce({ keepVolumes: true, removeServices, drainNode,
leaveSwarm, reason: 'stop' })`:
    - first set the orchestrator's `lifecycle.suspended` flag and stop the phase
      runner/supervisor reconcile, so removing a service cannot race a
      re-convergence; `boot()` clears the flag on the next start;
    - if `drainNode` (manager only; a worker sets it false), set this node's
      availability to `drain` and wait for its tasks to stop/move; do **not**
      leave the cluster;
    - if `removeServices`, remove `deployer-managed-web`, then `svc-bff`, then
      `svc-*` in reverse dependency order, then Traefik, Redis and Postgres;
    - remove the node agent and bootstrap ingress host containers (local only),
      except the node agent of the only manager without `--stop-cluster` (it
      carries the manager's control-plane address);
    - remove orphan install-job containers (`deployer.install-job=true`);
    - if `leaveSwarm`, leave the Swarm (the orchestrator owns membership);
    - never remove a volume.
4. `ComposeStack.down({ volumes: false })`: `docker compose ... down
--remove-orphans` (no `-v`). This removes `svc-orchestrator`/`setup-prod` and
   the Compose networks; named volumes persist. When
   `DEPLOYER_MANAGE_COMPOSE=false` (a `compose-dev` or `native` stack owned by
   `bun run dev`), the CLI skips this step and only quiesces the orchestrator;
   it prints who owns the stack.
5. **Swarm leave** was already decided in step 3 and performed by
   `lifecycle.quiesce` when `leaveSwarm` is true. The rule is: leave only when
   `strategy === 'local'`, `swarmConfig.mode === 'create'` (this node founded
   the cluster), and this node is the only manager, or the operator passed
   `--force-leave`. Otherwise print "cluster preserved (N managers); other
   members still use it". A joined node (`strategy: remote` /
   `swarmConfig.mode: 'join'`) never leaves on stop
   (`02-cli-onboarding.md:191`, `08-boot-sequences.md:271-273`). Only the
   recovery teardown calls `SwarmCluster.leave` directly.
6. Write `lifecycle.json` (`{ stoppedAt, servicesRemoved, swarmLeft, drained, mode }`)
   and print "Configuration preserved. Run `deployer start` to resume."

If the orchestrator is unreachable — or is an older image that does not serve
`lifecycle.quiesce` — steps 3 and 4 swap: stop Compose first (so the reconciler
cannot recreate services), then perform the labelled recovery teardown (§3.4).
The result says `recovery: true`.

### 7.2 `stop --purge` (destructive)

`--purge` is `stop` plus deletion of the node's configuration and data. It
prompts with the project name (or `--yes`), and its dry run (`--dry-run`) prints
the full deletion list.

Order matters:

1. `lifecycle.quiesce({ keepVolumes: false, removeServices, drainNode: manager,
leaveSwarm: true, reason: 'purge' })` if reachable, or the recovery teardown.
   On a joined/multi-node cluster `removeServices=false`: the other nodes keep
   serving; this node drains, leaves and is purged. On a single-node founder
   `removeServices=true`. `quiesce` never removes a volume itself; the flag
   records the intent and prevents a volume-holding task from being recreated.
   Services and tasks must be gone before volumes can be removed.
2. `ComposeStack.down({ volumes: true })`: `docker compose ... down -v
--remove-orphans`. This removes the Compose-created volumes, including the
   local SQLite volume.
3. Remove the **runtime volumes** by an explicit whitelist, matching
   `scripts/reset-prod.sh:144-176`:
    - `deployer_postgres_data`, `deployer-traefik-config`,
      `deployer-node-agent-{run,admin,data}`, `deployer-mesh-{run,state}`,
      `deployer-redis-data`, `deployer-scanner-cache`, `deployer-storage-*`,
      `<project>_*_prod`.
    - Never use `docker volume prune`; never remove an image.
    - Refuse to kill a holder that is not part of this project. If a dev-stack
      container holds a shared volume (`deployer-traefik-config`,
      `deployer-node-agent-*`), list it and stop with exit 4 instead of removing
      the dev stack.
4. Remove the platform networks (`deployer-platform-overlay`,
   `deployer-platform`) after disconnecting only this deployment's endpoints.
5. **Leave the Swarm** with `force` because purge destroys this node's identity.
   The reachable path already did it in step 1 (`leaveSwarm: true`); the
   recovery path does it directly. Warn when this node is a manager in a
   multi-manager cluster: quorum may be affected; require `--force-leave` for
   that case.
6. Rename the deployment env file to `.env.purged-<timestamp>` (never silently
   delete secrets; the operator can inspect/remove it). Remove the CLI state
   directory (`installed.json`, journal, status cache, join records). Keep
   `backups/` by default; `--purge-backups` removes it.

Idempotency: a second `--purge` finds nothing and exits 0. A partial purge
(volume still held) exits 4 with the remaining volumes and holders.

### 7.3 Volume safety invariants

- Services/tasks first; volumes second; networks third.
- Ownership by label/name, never by a broad `deployer*` prefix.
- `databaseProvisioning: external` means the platform does not own a local
  Postgres volume; do not remove one on its behalf.
- A volume that still has a holder is never forced away; the operator gets the
  holder name and the exact command.
- `stop` never removes a volume. `--purge` is the only path that does.

---

## 8. `join`

### 8.1 Inputs and validation

`deployer join <target>` accepts:

| Target                                               | Meaning             | Token                                           |
| ---------------------------------------------------- | ------------------- | ----------------------------------------------- |
| `https://host/join#<token>` or a Deployer invite URL | a fleet invitation  | Deployer enrollment token (opaque, short-lived) |
| `https://host` + `--token SWMTKN-1-...`              | a raw Swarm manager | Swarm join token                                |
| `http://127.0.0.1:...` only in local mode            | local test cluster  | either                                          |

Validation happens **before** any stack change:

1. URL: HTTPS in production; `http` only for loopback/private with
   `--allow-insecure`; no embedded credentials; normalize to an origin.
2. Token shape: `SWMTKN-1-...` for raw Swarm; otherwise treat it as a Deployer
   invite and call the target's public `describe` endpoint. A refusal (expired,
   revoked, wrong cluster) is `E_JOIN_TOKEN_REFUSED`; no local state changes.
3. Cluster preview: name/id, expiry, expected role. Print it; require
   confirmation unless `--yes`.
4. Existing config: if `node_config` exists and is `setup_done`/`remote`, a join
   to the same cluster is a no-op; a different cluster is
   `E_JOIN_CLUSTER_MISMATCH` and requires `stop --purge` first. A node with a
   local database is never silently converted. `setup_in_progress` or
   `upgrade_*` refuses: finish/roll back that operation first.
5. Engine: if already in a different Swarm, refuse; do not `leave` someone
   else's cluster.

### 8.2 Flow

1. Acquire the lock.
2. Resolve artifacts (the join node still runs the same orchestrator image; it
   does not need a local Postgres image) and ensure `svc-orchestrator` is up.
3. `orchestrator.boot()` → `collecting` (unconfigured).
4. Open a join session. The token is prompted locally (hidden input) or sealed to
   the CLI key if the hosted UI collects it; it is never written to the session
   snapshot, the relay log, or the CLI journal.
5. `setupSession.update({ strategy: 'remote', serverUrl, token, swarm: { policy, advertiseAddr, joinToken, joinAddrs } })`,
   then `setupSession.apply`. For a Deployer invite the token is the enrollment
   token and `joinAddrs` is empty; for a raw Swarm manager the token is
   `SWMTKN-1-…` and `joinAddrs` is `[manager]`, which the gate's
   `entryModeFrom` uses to join directly.
6. The orchestrator's remote initialization (report 10, `RemoteInitializationService`)
   redeems the token with the node agent, joins the mesh, gets the cluster DB
   URL, enrolls, writes `node_config` (`strategy: remote`, `swarmConfig.mode:
'join'`, `setup_done`) and releases the tier.
7. The CLI waits for `running`; verifies `strategy === 'remote'` and that no
   local Postgres volume was created.
8. The CLI writes `~/.config/deployer/clusters/<clusterId>.json`:
   `{ clusterId, url, nodeId, role, joinedAt }` — no token — and completes the
   journal.

### 8.3 What the CLI writes

| File                                           | Contents                               | Mode   |
| ---------------------------------------------- | -------------------------------------- | ------ |
| `~/.config/deployer/clusters/<clusterId>.json` | non-secret join record                 | `0600` |
| `~/.local/state/deployer/operations/<id>.json` | join journal                           | `0600` |
| `installed.json`                               | image refs/versions used for this node | `0600` |

It does **not** write `node_config`, `.env`, or a Swarm token file. The node
agent may persist its own admission; that is the agent's record, not the CLI's.

### 8.4 Failure and idempotency

- Token expired/revoked → `E_JOIN_TOKEN_REFUSED`, exit 4; nothing changed.
- Target unreachable → `E_JOIN_TARGET_UNREACHABLE`, exit 5; nothing changed.
- Join fails after the agent redeemed the token → the orchestrator reports the
  stage; the CLI leaves the stack up and prints `deployer start` to retry. A
  retry must reuse the same cluster id and not create a second local DB.
- Already joined to the same cluster → exit 0 with "already a member".
- The token is single-use; a retry needs a fresh invite if the target revoked
  it. The CLI says so rather than replaying a spent token.

---

## 9. `upgrade`

### 9.1 Inputs and resolution

`upgrade` is the only local command that changes the running platform. Its
inputs are the current installed record, the target release, and the artifact
resolver (report 12):

- **production/registry**: `DEPLOYER_REGISTRY_URL` + a signed release manifest
  (`DEPLOYER_RELEASE_VERSION` or `DEPLOYER_RELEASE_MANIFEST_URL`). Every image
  is resolved by digest; a tag-only reference is accepted only when it is a
  version tag and the manifest says `pinned`. Missing registry/manifest is
  `E_ARTIFACT_UNAVAILABLE` before any Docker call; no local build fallback.
- **local/local-build**: build the production Dockerfiles through the Compose
  producers; resolve the `:local` tags. A build failure is
  `E_LOCAL_BUILD_FAILED`; no registry fallback.
- `--allow-local-build` is the only way to combine `production` with
  `local-build` (report 12 §3.1); `doctor` prints it as a warning.

`upgrade` refuses when `setupState` is not `setup_done` or `upgrade_failed`:
there is no installed platform to upgrade. `upgrade_in_progress` is
`E_UPGRADE_IN_PROGRESS` (resume/rollback instead).

A full `upgrade` requires this node to be a Swarm **manager** (only a manager
can create/update services). On a worker, it fails with `E_NOT_SWARM_MANAGER`
unless `--node-only` is passed. `--node-only` is the second half of a multi-node
rollout: it verifies the shared tier is already on the target images, updates
this node's agent and version stamps, and never changes a service. It does not
try to elevate or to schedule from a worker.

The release manifest is report 11's type. This report consumes at least:

```ts
type UpgradeTarget = {
    version: string
    protocolVersion: number
    minUpgradeFrom: string | null
    images: Record<
        ImageKey,
        { reference: string; digest: string | null; pinned: boolean }
    >
    migrations: { count: number; hash: string }
    notes?: string[]
}
```

### 9.2 Version stamps

| Column                                         | Set at                | Meaning                                                                      |
| ---------------------------------------------- | --------------------- | ---------------------------------------------------------------------------- |
| `deployerVersion`                              | setup                 | the version that **created** the configuration; never overwritten by upgrade |
| `upgradedAtVersion`                            | successful upgrade    | the version last applied                                                     |
| `upgradeTargetVersion` (new)                   | upgrade begin         | the version being applied                                                    |
| `upgradePlan` (new, JSON)                      | upgrade begin         | target images/digests, backup id, from/to, protocol                          |
| `upgradeStartedAt` / `upgradeFinishedAt` (new) | begin/success         | timestamps                                                                   |
| `upgradeLastError` (new)                       | failure               | redacted reason                                                              |
| `setupState`                                   | begin/success/failure | `upgrade_pending` → `upgrade_in_progress` → `setup_done` or `upgrade_failed` |

The **effective installed version** is
`upgradedAtVersion ?? deployerVersion`. `status` prints both; `upgrade` plans
from the effective version. A CLI whose version is newer than the effective
version reports "upgrade available" but does not fail `status`.

The row is **per node**, while the tier images are cluster-wide. The first
`upgrade` (run on a manager) rolls the shared services and stamps that node;
every other node still runs its own orchestrator/agent and must run
`deployer upgrade` (managers) or `deployer upgrade --node-only` (workers) to
stamp its local row and update its host agent. Until it
does, `status` there reports the old effective version and `upgrade available`;
the services are already on the target image, so the second run is a no-op for
the tier. Fully automatic multi-node scheduling is report 11/14's upgrade
matrix, not this local command.

### 9.3 Ordering

```text
plan → backup → pull/build → replace orchestrator (hold) → begin
     → tier rollout → node agent → verify → complete
```

1. **Plan** (no writes): semver direction, `minUpgradeFrom`, protocol
   compatibility, migration set, disk space, required images. A downgrade or an
   unsupported stepping stone is refused.
2. **Backup gate**: a verified snapshot of the platform database is mandatory
   for a full upgrade. `--node-only` changes no service and applies no
   migration, so it skips the backup (it still refuses if the target version's
   migrations are not already applied).
   The CLI's `BackupGate` runs a one-shot `pg_dump` container on the platform
   overlay (or the orchestrator's backup job once it exists), writes a manifest
   and verifies it with `pg_restore --list` + checksum. A failed backup aborts
   before any image or service change. An external database requires an explicit
   `--accept-no-backup`; the CLI never pretends it took one.
3. **Pull/build**: every target image is present and digest-verified. A failure
   changes nothing.
4. **Replace the orchestrator under a hold.** The CLI sets the target
   orchestrator image and `ORCHESTRATOR_UPGRADE_HOLD=1`, then
   `docker compose up -d --no-deps svc-orchestrator`. The hold is read at boot:
   `boot()`/`reconcile()` land in `running` with the gate open, and
   `PhaseRunner` skips provisioning while `upgradeHold` is true. The new
   orchestrator therefore does **not** auto-provision the tier before the
   upgrade plan is recorded. This is what makes the first upgrade (where the
   old orchestrator has no upgrade contract) safe. When the setup transport is
   local, the CLI replaces `setup-prod` from the target setup image in the same
   Compose step; the hosted transport has no local setup image to replace.
5. **Begin**: the new orchestrator's `upgrade.begin` writes
   `upgrade_in_progress`, `upgradeTargetVersion`, `upgradePlan` and
   `upgradeStartedAt`. It validates the plan (images present, protocol) and
   waits for the orchestrator's own boot pipeline to be READY with the
   manifest's migration set applied before changing a service. Migrations stay
   in the existing `BootstrapOrchestratorService` restart path; there is no
   second migration runner.
6. **Tier rollout**: `upgrade.apply` reconciles services in dependency order —
   health, identity, project, fleet, runtime, bff, managed web — using the
   existing `SwarmServiceSpec`/`reconcile` with `start-first`,
   `failureAction: rollback`. Each step waits for the service's update state and
   health, not just the API returning. `--node-only` skips this step entirely;
   it verifies the services already run the target image and fails
   `E_CLUSTER_NOT_UPGRADED` otherwise.
7. **Node agent**: recreate/replace the host container (or Swarm GLOBAL service
   when `NODE_AGENT_SWARM_MODE=true`) with the target `NODE_AGENT_IMAGE`, after
   the tier so a mesh restart does not interrupt the rollout.
8. **Verify**: `status`/`services` healthy, version stamps match, protocol
   compatible, and the API answers through the ingress.
9. **Complete**: `setup_done`, `upgradedAtVersion = target`,
   `upgradeFinishedAt`, clear the plan; the CLI writes `installed.json` and the
   journal `completed`.

### 9.4 Rollback

- On a tier step failure, the orchestrator rolls back every service it already
  updated, newest first (`docker service update --rollback` semantics via
  `SwarmServicesShape.rollback`), records `upgrade_failed`, keeps the plan and
  the backup id, and returns the failed service + reason.
- `upgrade --rollback` after `upgrade_failed`:
    - rolls the tier back to the previous specs;
    - if the orchestrator itself is the broken part, the CLI rolls the Compose
      service back to the previous orchestrator image from `installed.json`
      (`docker compose up -d --no-deps svc-orchestrator`), then lets the old
      orchestrator roll the tier;
    - sets `setup_done`, keeps `upgradedAtVersion` at the old version, records the
      error.
- **The database is not automatically restored.** The verified snapshot is the
  recovery point; restoring it is `upgrade --restore-db <backup-id>` with an
  explicit confirmation, because data written after the backup would be lost.
- If rollback itself fails, the node stays `upgrade_failed`; the CLI prints the
  failed service, the backup path, and `doctor` steps. It never claims success.

### 9.5 Partial upgrade and the hold

The journal records `from`, `to`, `phase`, `updatedServices`, `backupId`,
`previousImages`, `targetImages`. On `upgrade --resume`:

| Journal / orchestrator state                    | Action                                                             |
| ----------------------------------------------- | ------------------------------------------------------------------ |
| `planned`/`backup`                              | redo from the failed step; reuse a verified backup id              |
| `images-pulled`                                 | skip pull; continue                                                |
| orchestrator replaced, `upgradeHold: true`      | call `upgrade.begin` then `apply`                                  |
| `upgrade_in_progress`                           | call `upgrade.status`; if idle, `apply`; if failed, offer rollback |
| `upgrade_failed`                                | `--rollback` or `--resume` (operator choice)                       |
| `setup_done` and `upgradedAtVersion === target` | mark journal completed                                             |
| orchestrator old (no upgrade contract)          | re-replace with hold or roll back the Compose image                |

A partial tier is healed by **converging every service to the target**, not by
continuing from the first unupdated one: `reconcile` is idempotent, and this
also repairs a service someone changed by hand.

### 9.6 Upgrade in each deployment mode

| Mode                                                          | Orchestrator/setup image                                                                                            | Tier/node agent                                 | Rollback source                                      |
| ------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------- | ---------------------------------------------------- |
| `production` + `registry`                                     | pull by digest from the manifest; tag the setup image to the Compose default; replace `svc-orchestrator` under hold | `upgrade.apply` uses the manifest's digest refs | previous digests from `installed.json`; backup id    |
| `local` + `local-build`                                       | build the production Dockerfiles, tag `:local`; replace under hold                                                  | same contract with local tags                   | previous local tags from `installed.json`; backup id |
| `production` + `local-build` (explicit `--allow-local-build`) | local tags, hosted setup still required; `doctor` warns                                                             | same                                            | same                                                 |
| `local` + `registry`                                          | pull the released set into the local stack                                                                          | same                                            | same                                                 |

`upgrade` never changes mode. A local install upgraded with registry images
keeps `DEPLOYER_ENV=local` and reports `artifactSource=registry`; the next
`start` uses the installed record. `--node-only` is available in every mode; it
updates this node's agent/stamps and never changes a cluster service.

---

## 10. `doctor`

`doctor` is local and must answer when the platform is down. It reuses the pure
`runSetupPreflight` judgement and probe shape
(`setup-preflight.ts:23-60,70-180`) and adds lifecycle checks.

| Check             | Probe                                                                                                            | Reuse / new                                       | Failure meaning                                                                                                  |
| ----------------- | ---------------------------------------------------------------------------------------------------------------- | ------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------- |
| `configuration`   | `NodeStateReader`                                                                                                | new probe, same report shape                      | no row (INACTIVE, not a failure) / unreadable / corrupt (`setup_done` + empty `databaseUrl`)                     |
| `engine`          | `DockerEngine.ping`/`info`                                                                                       | `runSetupPreflight` `docker` check                | Docker absent/too old                                                                                            |
| `swarm`           | `SwarmCluster.info` vs `swarmConfig`/`setupState`                                                                | new                                               | config says create/join but engine inactive; stray cluster on INACTIVE                                           |
| `ports`           | published ports by container                                                                                     | `runSetupPreflight` `ports` check, `operate` mode | 80/443 held by the wrong container; 2377/7946/4789/51820 unavailable                                             |
| `wireguard`       | kernel module                                                                                                    | `runSetupPreflight` `wireguard` check             | mesh cannot come up                                                                                              |
| `memory` / `disk` | host values                                                                                                      | `runSetupPreflight` `memory`/`disk` checks        | below the install floor                                                                                          |
| `database`        | orchestrator `doctor.probeDatabase` (typed); else `pg_isready` one-shot on the overlay; else skipped with reason | new, reuses `checkDatabase` semantics             | unreachable / auth failure                                                                                       |
| `migrations`      | orchestrator probe (shared `checkMigrations` semantics)                                                          | new wire procedure                                | schema not applied                                                                                               |
| `orchestrator`    | `OrchestratorClient.status()` + `/health`                                                                        | typed contract                                    | down / phase failed                                                                                              |
| `tier`            | `OrchestratorClient.services()`                                                                                  | typed contract                                    | any service not 1/1 or unhealthy                                                                                 |
| `ingress`         | Traefik service/container + published 80/443; optional `api.<host>`/`web.<host>` probe                           | new                                               | no ingress / not routing                                                                                         |
| `artifacts`       | `ArtifactResolver` plan + `DockerEngine.images.inspect`                                                          | report 12 resolver                                | missing image / digest mismatch / registry unreachable; the setup image is required only for the local transport |

Rules:

- Every check is bounded (`Effect.timeout`); a check that throws is a failed
  check, not a crashed doctor.
- A check the CLI cannot observe is `skipped` with the reason (the same rule as
  `setup-preflight.ts:12-20`), never `ok`.
- On a configured node, ports 80/443 are expected to be held by the platform;
  `doctor` checks the **owner**, not mere availability. On an unconfigured node,
  it checks availability.
- On an `INACTIVE` node the artifact and tier checks are `skipped` ("nothing
  installed yet"), not failures; `doctor` must not call a fresh host broken
  because it has not pulled images.
- The withdrawn `setup` container is not a tier check after `setup_done`.
- On a worker, tier images may not be pulled until a task lands there; the
  artifact check requires only the images this node runs (orchestrator, agent)
  and reports the tier images as `skipped` with that reason. The tier check uses
  cluster replica counts, not the local process list.
- Output: `✓`/`!`/`✗` rows with `id`, `label`, `outcome`, `detail`, `fix`,
  `required`; then prioritized suggested actions.
- Exit: `0` all required pass; `4` a platform check fails; `5` engine or a
  required dependency is unreachable; `1` doctor itself failed.
- `--json` emits the `DoctorReport` (`schemaVersion`, `mode`, `artifactSource`,
  `checks`, `actions`, `exitCode`).

---

## 11. `version`

`version` never needs Docker or a server. It reports the three versions
separately and adds artifact provenance.

```console
$ deployer version
deployer 34.2.7 (commit 7c1e2a9, bun 1.4.3)
Deployment  34.2.7  (configured by 34.1.2, last upgraded 34.2.7)
Protocol    4
Configurator 34-1  (hosted artifact sha256:…)
Mode        production (registry ghcr.io/acme)
Node        a3f1c9e2-…  strategy local  setup_done
```

| Field                   | Source                                                                                                                             |
| ----------------------- | ---------------------------------------------------------------------------------------------------------------------------------- |
| CLI/build version       | the CLI's own build constant (injected at build; never read from the installed platform)                                           |
| Deployment version      | `node_config.upgradedAtVersion ?? deployerVersion`; `null` when unconfigured                                                       |
| Protocol version        | `PROTOCOL_VERSION` (`packages/configurator-protocol/src/version.ts:1`); the orchestrator's `status.protocolVersion` when reachable |
| Configurator/UI version | `CONFIGURATOR_VERSION` from the CLI build/release manifest; local mode may read the setup image label                              |
| Artifact source         | `ArtifactResolver` / `installed.json`                                                                                              |
| Node identity           | `node_config.nodeId`, `strategy`, `setupState`                                                                                     |

`version --json` returns:

```ts
type VersionReport = {
    schemaVersion: 1
    cli: { version: string; commit?: string; bun?: string; os?: string }
    deployment: {
        version: string | null
        configuredWith: string | null
        upgradedTo: string | null
        images: {
            key: string
            reference: string
            digest?: string
            source: string
        }[]
    }
    protocol: { version: number; orchestratorVersion?: number }
    configurator: {
        version: string | null
        artifact: 'hosted' | 'local' | 'unknown'
        digest?: string
    }
    mode: 'production' | 'local'
    artifactSource: 'registry' | 'local-build'
}
```

`version --check` compares the CLI/protocol with the installed deployment and the
release manifest: `0` compatible; `4` upgrade required; `5` manifest/registry
unreachable. Plain `version` always exits 0.

---

## 12. Dual-mode impact

The mode contract is report 12's: `DEPLOYER_ENV=production|local`,
`DEPLOYER_IMAGE_SOURCE=registry|local-build`, `DEPLOYER_LOCAL_STACK` for the
local shape, `ORCHESTRATOR_MODE`/`SETUP_MODE` unchanged and derived. This section
states how each local lifecycle command behaves.

| Command   | `production` (registry + hosted setup)                                                                                | `local` (local-build + local setup)                                                                                                                |
| --------- | --------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------- |
| `status`  | reads local facts; prints `Mode production (registry …)` and each image's digest/source; hosted session not required  | reads local facts; prints `Mode local (local-build …)`; setup container may be running; direct session                                             |
| `start`   | pulls the release manifest images by digest, starts `svc-orchestrator` only, opens a hosted session when `collecting` | builds the production Dockerfiles through the Compose producers, starts `svc-orchestrator` + `setup-prod`, opens the local setup UI/direct session |
| `stop`    | quiesce → compose down; never touches registry images                                                                 | same; local build cache/images are kept unless `--purge` (images are never removed)                                                                |
| `upgrade` | target = manifest digest set; orchestrator/setup/tier/agent from the registry; backup gate mandatory                  | target = rebuilt local production tags; same orchestrator/tier/agent contract; backup gate mandatory                                               |
| `doctor`  | engine/ports/WireGuard/disk + database + tier + artifact digests; registry unreachable is a failed artifact check     | same checks with local tags; a missing local image is a build problem, not a registry problem                                                      |
| `version` | CLI + deployment + protocol + hosted UI artifact digest                                                               | same + local setup image/tag                                                                                                                       |

### 12.1 Driving the existing Compose stacks without rewriting them

The CLI treats the Compose files as immutable inputs. It invokes the existing
files with `-f`, `--project-name`, `--env-file` and `--profile`:

```bash
# production (after pulling by digest and retagging setup)
docker compose \
  --project-name "$DEPLOYER_COMPOSE_PROJECT" \
  --env-file "$DEPLOYER_ENV_FILE" \
  -f infra/docker/compose/docker-compose.prod.yml \
  --profile all \
  up -d --no-deps --no-build svc-orchestrator

# local production-image fidelity
docker compose \
  --project-name "$DEPLOYER_COMPOSE_PROJECT" \
  --env-file "$DEPLOYER_ENV_FILE" \
  -f infra/docker/compose/docker-compose.prod.yml \
  --profile all \
  build
docker compose ... up -d --no-deps --no-build svc-orchestrator
# after /health answers, for local transport only:
docker compose ... up -d --no-deps --no-build setup-prod
```

- No service is added to a Compose file. No file is rewritten. The image
  producers (`build-svc-*`) keep their existing role; `start` does not need them
  at runtime once the images exist.
- Image tags are passed through the **process environment** (Compose's
  interpolation), not by editing `.env`. Process env outranks the env file.
- The only generated Compose input is an optional override file in the CLI state
  directory that publishes `127.0.0.1:${DEPLOYER_ORCHESTRATOR_PORT:-3100}:3100`
  for `svc-orchestrator` (and nothing else). It adds no service. If the file
  already publishes 3100, the override is skipped. The target is the same
  one-line publish in the prod Compose (report 12 §3.7).
- `compose-dev` is not owned by the CLI: `bun run dev` starts it. `start` in
  `DEPLOYER_LOCAL_STACK=compose-dev` attaches and waits; if the stack is not up
  it fails with "run `bun run dev` first" rather than starting a second stack.
  `compose-prod` is the shape `local` owns.

### 12.2 When production artifacts are unavailable

Production must fail clearly and must not silently fall back:

- missing `DEPLOYER_REGISTRY_URL` / release version / manifest on a first
  install or an `upgrade` → `E_ARTIFACT_UNAVAILABLE`, exit 5, **before** any
  Docker call. A boot-existing node with a matching `installed.json` is not
  "unavailable": it starts the exact installed release;
- manifest present but an image cannot be pulled / digest mismatch →
  `E_ARTIFACT_UNAVAILABLE`, exit 5, no image is replaced;
- a local image with the same tag but a different digest is not accepted; the
  resolver reports `digest mismatch` and refuses;
- `DEPLOYER_ENV=production` + `DEPLOYER_IMAGE_SOURCE=local-build` is refused
  unless `--allow-local-build`; even then `status`/`doctor` print
  `local-build (explicit override)` and `doctor` exits 0 only with a warning
  action;
- `start` never falls back from a failed registry pull to `docker compose build`;
  `upgrade` never falls back from a failed manifest to `.env` tags;
- in production, an unreachable hosted relay/setup transport is
  `E_SETUP_TRANSPORT_UNAVAILABLE` (exit 5). It does not silently open the local
  setup container; local transport is an explicit mode, not a fallback.

Local mode has the mirror rule: a failed local build is
`E_LOCAL_BUILD_FAILED`; it never pulls `:latest` from a registry to "make it
work".

### 12.3 Upgrade resolution per mode

- **production/registry**: the report 12 `ArtifactResolver` (registry mode)
  reads the signed manifest, maps each `ImageKey` to the existing Compose env var
  (report 12 §3.4), pulls by digest with
  `DockerImages.ensurePresent(ref, 'Always')`, retags the setup image to the
  Compose default name, and passes the refs to the orchestrator's upgrade plan.
  `installed.json` records the digest set.
- **local/local-build**: the same resolver in local-build mode builds the
  production images through the existing `build-svc-*` producers, tags them
  `:local`, and passes those refs. `installed.json` records the local tags plus
  the git SHA/build id.
- **production + `--allow-local-build`**: local tags, but the hosted setup
  transport and production mode remain; `doctor` prints the divergence.
- **local + registry**: pulls the released digest set into the local stack; the
  next `start` uses `installed.json`, not the local build defaults.

`status`/`doctor`/`version` always print `mode`, `artifactSource`, and the
source of each image, satisfying the hard requirement.

---

## 13. State machines and sequences

### 13.0 First run and upgrade, at a glance

```mermaid
sequenceDiagram
    participant B as Browser
    participant R as Relay
    participant C as CLI
    participant O as Orchestrator
    participant D as Docker/Swarm
    participant G as Registry

    C->>D: compose up svc-orchestrator
    C->>O: boot() -> collecting
    C->>R: create session (versions)
    B->>R: pair + configuration
    R->>C: configuration.update/apply
    C->>O: setupSession.update/validate/apply
    O->>D: swarm init/join, DB, install job, tier
    O-->>C: setupSession.events
    C-->>R: events
    R-->>B: progress
    O->>O: setup_done -> running
    C->>O: status() = running

    Note over C,G: upgrade
    C->>G: resolve manifest + pull by digest
    C->>O: backup (verified)
    C->>D: compose up svc-orchestrator (hold)
    C->>O: upgrade.begin/apply
    O->>D: roll tier + node agent
    C->>O: status()/services() verify
```

### 13.1 Node lifecycle

```mermaid
stateDiagram-v2
    [*] --> INACTIVE
    INACTIVE --> PROVISIONING: start / apply
    PROVISIONING --> HEALTHY: converge
    PROVISIONING --> FAILED: setup/upgrade failure
    HEALTHY --> DEGRADED: service unhealthy
    DEGRADED --> HEALTHY: recovered
    HEALTHY --> STOPPED: stop
    DEGRADED --> STOPPED: stop
    STOPPED --> PROVISIONING: start
    STOPPED --> HEALTHY: start converges
    FAILED --> PROVISIONING: start --retry / upgrade --rollback
    FAILED --> INACTIVE: stop --purge
    HEALTHY --> INACTIVE: stop --purge
    STOPPED --> INACTIVE: stop --purge
```

`INACTIVE` and `STOPPED` are deliberately distinct: the first opens the
configurator, the second boots existing configuration (`01:49-60`).

### 13.2 Restart of a configured node

1. `deployer start` acquires the lock and reads `setup_done`.
2. `ArtifactResolver` verifies the installed image set is present (no pull if
   `installed.json` matches and policy is `missing`).
3. `ComposeStack.up` starts `svc-orchestrator` (`--no-deps`, no build).
4. CLI waits for `/health`; if the phase is `inactive`/`failed`, it calls
   `orchestrator.boot()`, which returns `launching`. A phase already in flight
   is left alone.
5. Orchestrator's `PhaseRunner` calls `ProvisioningService`; the tier is
   reconciled; supervisors converge Postgres/Redis/Traefik.
6. CLI polls `status()` until `running`; reads `services()`; prints the URL.
7. CLI writes `installed.json` (if needed) and completes the journal.

### 13.3 Interrupted start

```text
start
  │ lock
  │ read config / artifacts
  │ compose up
  │ wait orchestrator
  │ boot ──► phase collecting (first run) or launching (configured)
  │
  ├─ CLI dies before apply ──► no node_config change; next start opens a new session
  ├─ CLI dies after apply, before done ──► orchestrator continues; status=PROVISIONING
  │                                           next start attaches/awaits; never re-applies
  └─ orchestrator dies mid-install ──► status=FAILED (interrupted); start --retry
                                        quiesce removes orphan install-job containers
```

### 13.4 Upgrade

1. `upgrade --dry-run` resolves the target and prints the plan; no writes.
2. `BackupGate` creates and verifies the snapshot; a failure aborts.
3. The artifact resolver pulls/builds every target image and verifies digests.
4. The CLI writes the journal (`images-ready`) and replaces
   `svc-orchestrator` with `ORCHESTRATOR_UPGRADE_HOLD=1`.
5. The new orchestrator answers `/health`; `upgrade.begin` writes
   `upgrade_in_progress` + the plan.
6. `upgrade.apply` rolls health → identity → project → fleet → runtime → bff →
   managed web → node agent, waiting for each service's update state and health.
7. The CLI verifies `status`/`services`, writes `installed.json`, and completes
   the journal.
8. On failure: the orchestrator rolls updated services back and writes
   `upgrade_failed`; the CLI prints the backup id and `upgrade --rollback`.

### 13.5 Partial upgrade

```mermaid
stateDiagram-v2
    [*] --> planned
    planned --> backup_verified
    backup_verified --> images_ready
    images_ready --> orchestrator_held
    orchestrator_held --> upgrading
    upgrading --> verifying
    verifying --> completed
    upgrading --> failed
    failed --> rolling_back
    rolling_back --> rolled_back
    rolled_back --> [*]
    failed --> upgrading: resume
    completed --> [*]
```

The journal is the source of truth for the CLI; `node_config` is the source of
truth for the node. A crash between any two states is recoverable because the
next action is idempotent.

### 13.6 First run (local founding)

1. `start` → lock → artifact plan → `compose up svc-orchestrator` (and
   `setup-prod` locally).
2. `boot()` → `collecting`.
3. CLI creates the configurator session (hosted or local) with
   `deploymentVersion`, `configuratorVersion`, `protocolVersion`.
4. Operator fills the form; CLI validates via `setupSession.update/validate`.
5. Operator applies; CLI calls `setupSession.apply`.
6. Orchestrator persists choices, sets `setup_in_progress`, founds the Swarm,
   provisions the DB, runs the install job, marks `setup_done`, schedules the
   tier, retargets the ingress.
7. CLI forwards `setupSession.events`; polls `status()` to `running`.
8. CLI prints the dashboard URL; completes the journal.

### 13.7 Join

1. `join <target>` → lock → validate URL/token → describe/preview.
2. Ensure `svc-orchestrator`; `boot()` → `collecting`.
3. Open a join session; prompt for the token locally (or unseal it).
4. `setupSession.update({ strategy: 'remote', … })` → `apply`.
5. Orchestrator redeems the token via the node agent, joins the mesh/Swarm,
   enrolls, writes `node_config` (`remote`, `setup_done`), releases the tier.
6. CLI waits for `running`, verifies no local DB, writes the join record.
7. If the target refuses, nothing local changed; if the join fails mid-way, the
   stack stays up for `start`/retry.

### 13.8 Reconnect

1. The relay/tunnel drops while the setup run is applying.
2. The CLI reconnects with the same session credential while valid
   (report 08); it does **not** restart the implementation.
3. It fetches `setupSession.snapshot` and resumes the `events` iterator from the
   last sequence.
4. The browser refreshes and does the same; the snapshot is the truth.
5. If the session expired, the CLI prints a new code; the orchestrator keeps
   working. `status` reports `PROVISIONING`; `start` attaches or waits.

### 13.9 Local dev

1. `bun run dev` starts the compose-dev stack (not the CLI).
2. `DEPLOYER_ENV=local DEPLOYER_LOCAL_STACK=compose-dev bun run dev:cli -- start`
   resolves the setup contract URL (`http://setup.deployer.localhost`), waits
   for `svc-orchestrator`/`setup-dev`, and opens the local UI.
3. `compose-prod` (production-image fidelity) is started by the CLI itself with
   `:local` tags.
4. `native` uses `DEPLOYER_ORCHESTRATOR_URL=http://127.0.0.1:3100`; the CLI
   calls the contract directly.

---

## 14. Module/file layout

```text
apps/cli/
  src/
    main.ts                         # Commander wiring; exit-code mapping
    app.module.ts                   # Nest application context
    cli.module.ts                   # local lifecycle + client modules
    runtime/
      run-command.ts                # EffectHost boundary; one async edge
      exit-codes.ts                 # state/error -> exit code
      present-error.ts              # domain error -> human/JSON
    commands/
      local/
        status.command.ts
        start.command.ts
        stop.command.ts
        join.command.ts
        upgrade.command.ts
        doctor.command.ts
        version.command.ts
    modules/local-lifecycle/
      local-lifecycle.module.ts
      services/
        status.service.ts           # Context.Service tag + static live
        start.service.ts
        stop.service.ts
        join.service.ts
        upgrade.service.ts
        doctor.service.ts
        version.service.ts
        node-state-reader.service.ts
        engine-facts.service.ts
        compose-stack.service.ts
        orchestrator-client.service.ts
        setup-client.service.ts
        artifact-resolver.service.ts
        backup-gate.service.ts
        operation-lock.service.ts
        operation-journal.service.ts
        installed-state.service.ts
      support/
        compose-override.ts         # the one generated override (loopback port)
        redact.ts
    config/
      deployer-env.ts               # imports report 12's deployerEnvSchema; no duplicate schema
      state-paths.ts
```

No `ports/` record and no `make*` factory: each service is a tag with
`static readonly live`, and a method yields the tags it needs.

New pure package (shared by the CLI and `apps/api/shared`):

```text
packages/node-lifecycle/
  src/
    node-status.ts                  # deriveNodeState/exitCodeForState (moved)
    local-status.ts                 # deriveLocalNodeState over richer facts
    doctor.ts                       # evaluateDoctor + check ids
    upgrade-plan.ts                 # semver/minUpgradeFrom/protocol/migrations
    index.ts
```

`apps/api/shared/src/server/node-status.ts` is moved here and its imports
updated; no duplicate function remains. The existing tests move with it.

New contracts (the orchestrator serves them):

```text
packages/contracts/orchestrator/modules/lifecycle/
  index.ts                          # lifecycle + upgrade + doctor routers
  schemas.ts                        # NodeStatusReport, DoctorReport, VersionReport,
                                    # LifecycleQuiesce, UpgradePlan/Begin/Apply/Status/Rollback
```

`orchestratorContract` composes this router (`...lifecycleContract`) alongside
the existing `status`/`services`/`gate`/`boot`/`handover`/`provision`.

Orchestrator implementation:

```text
apps/api/tier/orchestrator/src/modules/
  lifecycle/
    lifecycle.module.ts
    lifecycle.controller.ts
    lifecycle.service.ts            # quiesce/resume: services, drain, leave, no volumes
    lifecycle.guard.ts              # local control token for mutating procedures
    lifecycle.types.ts
  upgrade/
    upgrade.module.ts
    upgrade.controller.ts
    upgrade.service.ts              # begin/apply/status/rollback
    upgrade.runner.ts               # ordered rollout + wait + rollback
    upgrade.errors.ts
  doctor/
    doctor.module.ts
    doctor.controller.ts
    doctor.service.ts               # DB/migrations/tier probes
```

The lifecycle controller is a normal Nest controller using `@Implement` and
`procedure(contract.x).effect(...)`, like every other orchestrator endpoint.

`apps/setup` is unchanged in this report: it remains the local presentation and
the Compose service. The hosted UI and its retirement are report 05/14.

---

## 15. Contracts and schemas

### 15.1 Lifecycle procedures

Add to `packages/contracts/orchestrator/modules/lifecycle/index.ts` and compose
into `orchestratorContract`:

```ts
export const lifecycleQuiesceContract = standard
    .zod(lifecycleQuiesceResultSchema, 'lifecycleQuiesce')
    .create()
    .path('/orchestrator/lifecycle/quiesce')
    .input(lifecycleQuiesceInputSchema)
    .output(lifecycleQuiesceResultSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

export const lifecycleStatusContract = standard
    .zod(lifecycleStatusSchema, 'lifecycleStatus')
    .list()
    .path('/orchestrator/lifecycle/status')
    .input(z.object({}))
    .output(lifecycleStatusSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

export const lifecycleResumeContract = standard
    .zod(lifecycleStatusSchema, 'lifecycleResume')
    .create()
    .path('/orchestrator/lifecycle/resume')
    .input(z.object({ activateNode: z.boolean().default(true) }))
    .output(lifecycleStatusSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

export const upgradePlanContract = /* POST /orchestrator/upgrade/plan */
export const upgradeBeginContract = /* POST /orchestrator/upgrade/begin */
export const upgradeApplyContract = /* POST /orchestrator/upgrade/apply */
export const upgradeStatusContract = /* GET  /orchestrator/upgrade/status */
export const upgradeRollbackContract = /* POST /orchestrator/upgrade/rollback */
export const doctorProbeContract = /* GET  /orchestrator/doctor/probe */
```

Schemas:

```ts
export const lifecycleQuiesceInputSchema = z.object({
    // Intent only: quiesce removes services/containers, never volumes.
    // Volume deletion is the CLI's purge step, after Compose down.
    keepVolumes: z.boolean(),
    // The CLI decides from node_config/node counts; the orchestrator performs it.
    removeServices: z.boolean().default(true),
    drainNode: z.boolean().default(false),
    leaveSwarm: z.boolean().default(false),
    reason: z.enum(['stop', 'purge', 'recovery']),
})

export const lifecycleQuiesceResultSchema = z.object({
    removedServices: z.array(z.string()),
    removedContainers: z.array(z.string()),
    warnings: z.array(z.string()),
    swarmActive: z.boolean(),
    recovery: z.boolean(),
})

export const lifecycleStatusSchema = z.object({
    suspended: z.boolean(),
    nodeAvailability: z.enum(['active', 'pause', 'drain']).nullable(),
    swarmActive: z.boolean(),
    removedServices: z.array(z.string()),
    removedContainers: z.array(z.string()),
})

export const upgradeImageSchema = z.object({
    key: z.enum([
        'orchestrator',
        'bff',
        'health',
        'identity',
        'project',
        'fleet',
        'runtime',
        'setup',
        'nodeAgent',
        'web',
        'install',
        'traefik',
        'redis',
        'door',
        'cloudflared',
    ]), // ImageKey, report 12
    reference: z.string().min(1),
    digest: z.string().nullable(),
})

export const upgradePlanInputSchema = z.object({
    fromVersion: z.string().min(1),
    toVersion: z.string().min(1),
    protocolVersion: z.number().int().positive(),
    images: z.array(upgradeImageSchema),
    backupId: z.string().nullable(),
})

export const upgradePlanOutputSchema = z.object({
    planId: z.string(),
    fromVersion: z.string(),
    toVersion: z.string(),
    migrations: z.number().int().nonnegative(),
    compatible: z.boolean(),
    reasons: z.array(z.string()),
})

export const upgradeBeginInputSchema = upgradePlanInputSchema.extend({
    planId: z.string(),
})

export const upgradeBeginOutputSchema = z.object({
    upgradeId: z.string(),
    startedAt: z.string(),
})

export const upgradeApplyInputSchema = z.object({
    upgradeId: z.string(),
})

export const upgradeApplyOutputSchema = z.object({
    status: z.enum(['completed', 'failed', 'rolled-back']),
    updated: z.array(z.string()),
    failedService: z.string().nullable(),
    error: z.string().nullable(),
})

export const upgradeStatusOutputSchema = z.object({
    upgradeId: z.string().nullable(),
    phase: z.enum([
        'idle',
        'planned',
        'backup',
        'images',
        'held',
        'upgrading',
        'verifying',
        'completed',
        'failed',
        'rolled-back',
    ]),
    targetVersion: z.string().nullable(),
    updatedServices: z.array(z.string()),
    failedService: z.string().nullable(),
    error: z.string().nullable(),
    startedAt: z.string().nullable(),
})

export const upgradeRollbackInputSchema = z.object({
    upgradeId: z.string(),
    restoreDatabase: z.boolean().default(false),
})
```

`NodeStatusReport`, `DoctorReport` and `VersionReport` live in `schemas.ts` and
are imported by the CLI and its tests; they are not duplicated.

### 15.2 Changes to existing schemas

- `orchestratorStatusSchema` (`contracts/orchestrator/.../index.ts:17-22`):
    - add `protocolVersion: z.number().int().positive()`;
    - add `deploymentVersion: z.string().nullable()`;
    - add `upgradeHold: z.boolean().default(false)`;
    - add `suspended: z.boolean().default(false)` (set by `lifecycle.quiesce`,
      cleared by `boot`);
    - tighten `setupState` from `z.string()` to the six-value enum.
- `setupState` (node_config): the durable enum stays as-is; the upgrade path
  uses the existing `upgrade_*` values.
- `PersistedSetupState` (`packages/orchestrator/src/phase.ts:33-34`): add
  `upgrade_pending | upgrade_in_progress | upgrade_failed`.
- `decideBoot` (`phase.ts:55-68`):
    - `upgrade_pending` → tier release (old platform keeps serving);
    - `upgrade_in_progress` → `running` with the gate open, so a restart mid-
      upgrade does not take a working platform down; the upgrade service owns the
      rollout;
    - `upgrade_failed` → `running` with the gate open, so the old platform keeps
      serving; `status` still reports FAILED from the durable row.
    - `failed` remains for boot/converge failures, not for upgrade failures.
- `asSetupState` (`orchestrator.module.ts:39-47`) must return the upgrade states
  instead of `null`.
- `node_config` adds `upgradeTargetVersion`, `upgradePlan`, `upgradeStartedAt`,
  `upgradeFinishedAt`, `upgradeLastError` (all nullable; the local SQLite
  migration is additive).

### 15.3 Error codes

| Code                            | Origin                                           | Exit |
| ------------------------------- | ------------------------------------------------ | ---- |
| `E_ENGINE_UNAVAILABLE`          | `DockerUnavailable` / ping false                 | 5    |
| `E_SWARM_UNAVAILABLE`           | `SwarmUnavailable`/`SwarmTimeout`                | 5    |
| `E_NODE_STATE_UNREADABLE`       | `LocalDatabaseError`                             | 4    |
| `E_NODE_STATE_CORRUPT`          | `setup_done` + empty DB / unreadable row         | 4    |
| `E_ORCHESTRATOR_UNREACHABLE`    | typed client connection failure                  | 5    |
| `E_ORCHESTRATOR_TIMEOUT`        | bounded wait expired                             | 5    |
| `E_SETUP_ALREADY_RUNNING`       | `SETUP_RUN_IN_FLIGHT`                            | 4    |
| `E_SETUP_NOT_CANCELLABLE`       | `SETUP_NOT_CANCELLABLE`                          | 4    |
| `E_SETUP_FAILED`                | `SETUP_*` failure with retryable=false           | 4    |
| `E_TIER_PROVISIONING_FAILED`    | `TierProvisioningFailed`                         | 4    |
| `E_ARTIFACT_UNAVAILABLE`        | resolver/manifest/pull                           | 5    |
| `E_SETUP_TRANSPORT_UNAVAILABLE` | hosted relay/setup unreachable in production     | 5    |
| `E_ARTIFACT_DIGEST_MISMATCH`    | resolver                                         | 5    |
| `E_LOCAL_BUILD_FAILED`          | local build                                      | 5    |
| `E_BACKUP_FAILED`               | backup gate                                      | 4    |
| `E_UPGRADE_UNSUPPORTED_PATH`    | plan                                             | 4    |
| `E_UPGRADE_IN_PROGRESS`         | begin/apply conflict                             | 4    |
| `E_NOT_SWARM_MANAGER`           | full upgrade on a worker                         | 4    |
| `E_CLUSTER_NOT_UPGRADED`        | `--node-only` before the manager rolled the tier | 4    |
| `E_UPGRADE_FAILED`              | apply                                            | 4    |
| `E_UPGRADE_ROLLED_BACK`         | apply/rollback                                   | 4    |
| `E_JOIN_TOKEN_REFUSED`          | target describe/agent                            | 4    |
| `E_JOIN_CLUSTER_MISMATCH`       | local config                                     | 4    |
| `E_JOIN_TARGET_UNREACHABLE`     | target                                           | 5    |
| `E_BUSY`                        | lock                                             | 1    |
| `E_INVALID_USAGE`               | Commander                                        | 2    |
| `E_CANCELLED`                   | Ctrl-C                                           | 130  |

The wire payload for setup errors is report 10's
`{ code, message, path, phase, stepId, retryable }`; the CLI maps the code, never
the message. The lifecycle/upgrade errors use the same `standardDomainErrorContracts`
mapping, so the CLI sees `FAILED_DEPENDENCY`/`CONFLICT`/`BAD_REQUEST` plus a
`code` in `data`.

---

## 16. Configuration/env

The mode/artifact variables are report 12's contract; this table lists only what
local lifecycle adds or consumes. Precedence is
`--flag > process env > saved profile > derived default`; `.env` is read only in
local mode or with `--env-file` (report 12 §3.3).

| Variable                        | Default                                                            | Production                        | Local                                                         | Purpose                                                                                       |
| ------------------------------- | ------------------------------------------------------------------ | --------------------------------- | ------------------------------------------------------------- | --------------------------------------------------------------------------------------------- |
| `DEPLOYER_ENV`                  | `production`                                                       | `production`                      | `local`                                                       | delivery environment                                                                          |
| `DEPLOYER_IMAGE_SOURCE`         | derived                                                            | `registry`                        | `local-build`                                                 | artifact source                                                                               |
| `DEPLOYER_LOCAL_STACK`          | derived                                                            | —                                 | `compose-prod`                                                | local shape                                                                                   |
| `DEPLOYER_REGISTRY_URL`         | unset                                                              | required                          | optional                                                      | OCI prefix                                                                                    |
| `DEPLOYER_RELEASE_VERSION`      | unset                                                              | required or manifest              | unset                                                         | target release                                                                                |
| `DEPLOYER_RELEASE_MANIFEST_URL` | manifest default                                                   | optional                          | unset                                                         | signed manifest                                                                               |
| `DEPLOYER_ORCHESTRATOR_URL`     | `http://127.0.0.1:3100`                                            | loopback                          | loopback/native                                               | typed orchestrator client                                                                     |
| `DEPLOYER_ORCHESTRATOR_PORT`    | `3100`                                                             | `3100`                            | `3100`                                                        | generated override publish                                                                    |
| `DEPLOYER_SETUP_CONTRACT_URL`   | derived                                                            | loopback                          | setup proxy/native                                            | setup contract                                                                                |
| `DEPLOYER_SETUP_TRANSPORT`      | derived                                                            | `hosted`                          | `local`                                                       | which presentation the CLI opens; the orchestrator skips the local setup ingress for `hosted` |
| `DEPLOYER_CONTROL_TOKEN_FILE`   | `<state>/control-token`                                            | required                          | required                                                      | local control auth                                                                            |
| `DEPLOYER_CONTROL_TOKEN`        | unset                                                              | optional override                 | optional override                                             | same, env form                                                                                |
| `DEPLOYER_STATE_DIR`            | `$XDG_STATE_HOME/deployer` or `~/.local/state/deployer`            | `/var/lib/deployer/cli` when root | XDG                                                           | journal/cache/installed                                                                       |
| `DEPLOYER_NODE_DB_PATH`         | unset                                                              | unset                             | optional                                                      | direct node_config file                                                                       |
| `DEPLOYER_COMPOSE_FILE`         | `infra/docker/compose/docker-compose.prod.yml`                     | prod                              | prod                                                          | Compose input                                                                                 |
| `DEPLOYER_COMPOSE_PROJECT`      | from `.env` / `nextjs-nestjs`                                      | same                              | same                                                          | project name                                                                                  |
| `DEPLOYER_ENV_FILE`             | `<repo>/.env`                                                      | read for Compose                  | read for Compose                                              | Compose interpolation                                                                         |
| `DEPLOYER_MANAGE_COMPOSE`       | `true`                                                             | `true`                            | `true` for `compose-prod`; `false` for `compose-dev`/`native` | whether `start/stop` own Compose                                                              |
| `DEPLOYER_START_TIMEOUT_MS`     | `300000`                                                           | same                              | same                                                          | orchestrator convergence budget                                                               |
| `DEPLOYER_STOP_TIMEOUT_MS`      | `120000`                                                           | same                              | same                                                          | quiesce budget                                                                                |
| `DEPLOYER_UPGRADE_TIMEOUT_MS`   | `900000`                                                           | same                              | same                                                          | backup + rollout budget                                                                       |
| `DEPLOYER_HEALTH_POLL_MS`       | `2000`                                                             | same                              | same                                                          | status/start polling                                                                          |
| `DEPLOYER_BACKUP_DIR`           | `<repo>/backups`                                                   | `/var/lib/deployer/backups`       | `<repo>/backups`                                              | verified snapshots                                                                            |
| `DEPLOYER_ACCEPT_NO_BACKUP`     | `false`                                                            | false                             | false                                                         | explicit external-DB waiver                                                                   |
| `DEPLOYER_ALLOW_LOCAL_BUILD`    | `false`                                                            | false                             | n/a                                                           | production + local-build escape                                                               |
| `DEPLOYER_PROTOCOL_VERSION`     | `PROTOCOL_VERSION`                                                 | same                              | same                                                          | diagnostics override only                                                                     |
| `DEPLOYER_CONFIGURATOR_VERSION` | build constant                                                     | same                              | same                                                          | UI version                                                                                    |
| `DEPLOYER_STATUS_CACHE_TTL_MS`  | `86400000`                                                         | same                              | same                                                          | cache staleness                                                                               |
| `DEPLOYER_LOCK_PATH`            | `/run/deployer/lifecycle.lock` (fallback `<state>/lifecycle.lock`) | same                              | same                                                          | operation lock                                                                                |
| `DEPLOYER_LOCK_WAIT_MS`         | `0`                                                                | same                              | same                                                          | optional `--wait` budget                                                                      |
| `DEPLOYER_JOURNAL_DIR`          | `<state>/operations`                                               | same                              | same                                                          | crash journal                                                                                 |
| `DEPLOYER_LOG_FORMAT`           | `text`                                                             | `text`/`json`                     | same                                                          | CLI output                                                                                    |

Rules:

- `NODE_ENV` is **not** the deployment mode. Production images run with
  `NODE_ENV=production` even when built locally (report 12 §3.1 rule 4).
- `DEPLOYER_MODE`/`ORCHESTRATOR_MODE` remain `swarm|compose`; never reuse them
  for `production|local` (`12-local-dev-env.md` C1).
- `SETUP_MODE` is derived: `local` + `compose-dev` → `dev`; otherwise `prod`.
- A production run refuses `local-build` unless `--allow-local-build`; a local
  run never reads the hosted manifest by default.
- The CLI never writes `.env`; it passes image refs/project/profile through the
  Compose subprocess environment.
- Secrets (join token, admin password, DB password) are never in the CLI
  journal, `status --json`, or `installed.json`.
- Variables not in report 12's table (`DEPLOYER_CONTROL_TOKEN*`,
  `DEPLOYER_MANAGE_COMPOSE`, `DEPLOYER_SETUP_TRANSPORT`, the journal/cache paths)
  are CLI-internal and must be added to report 12's `deployerEnvSchema` before
  implementation; they are not a second mode contract.

---

## 17. Failure modes, idempotency, locking

### 17.1 Lock and concurrency

- One per-node lock: `flock` on `/run/deployer/lifecycle.lock` when that
  directory is writable, else `<state>/lifecycle.lock` (fallback
  `O_CREAT|O_EXCL` with pid + start time). `start`, `stop`, `join`, `upgrade`
  take it; `status`/`doctor`/`version` do not, but they read the lock metadata
  and report `operation`. A root install and a user install that do not share a
  lock path are a documented limitation of the transition; the target uses the
  node-wide `/run/deployer` path.
- A second mutator fails fast with `E_BUSY` and names the holder
  (`command`, `pid`, `startedAt`). `--wait` optionally waits up to
  `DEPLOYER_LOCK_WAIT_MS`.
- A stale lock is detected by pid liveness + age; the CLI never removes a lock
  whose pid is alive.
- `status` reports an in-flight operation even if it is another user's: the
  lock file is world-readable, the journal is `0600` but its header is readable.

### 17.2 Journal and idempotency

```ts
type OperationJournal = {
    schemaVersion: 1
    id: string
    command: 'start' | 'stop' | 'join' | 'upgrade'
    pid: number
    startedAt: string
    phase: string
    fromVersion?: string
    toVersion?: string
    backupId?: string
    updatedServices?: string[]
    lastError?: { code: string; message: string }
    outcome: 'running' | 'completed' | 'failed' | 'interrupted'
}
```

Written atomically (`write temp + rename`) before each step, with `0600`.
Every step is convergent:

| Operation          | Re-run behaviour                                               |
| ------------------ | -------------------------------------------------------------- |
| `compose up`       | creates or leaves the existing container                       |
| `boot`             | re-takes the decision; no-op if already advancing              |
| `setup apply`      | refused as in-flight/completed; never re-applied               |
| `quiesce`          | removing an absent service/container is success                |
| `compose down`     | idempotent                                                     |
| `volume rm`        | absent is success; holder is a refusal                         |
| `upgrade begin`    | same plan/upgradeId is a no-op; a different plan is a conflict |
| `upgrade apply`    | converges all target services; safe to repeat                  |
| `upgrade rollback` | absent previous spec is a no-op; records the outcome           |

### 17.3 Failure table

| Failure                                            | Detection                       | Behaviour                                                                                                          | State               | Exit                |
| -------------------------------------------------- | ------------------------------- | ------------------------------------------------------------------------------------------------------------------ | ------------------- | ------------------- |
| Docker daemon down                                 | `ping` false                    | `status` reports cached/unknown; `start`/`stop`/`upgrade` refuse before changes                                    | STOPPED/INACTIVE    | 5                   |
| `node_config` unreadable                           | reader error                    | `status` FAILED; `doctor` configuration failed                                                                     | FAILED              | 4                   |
| `node_config` corrupt (`setup_done` + empty DB)    | row validation                  | FAILED; `start` refuses; `doctor` points at reset                                                                  | FAILED              | 4                   |
| Orchestrator unreachable                           | typed client failure            | `status` DEGRADED if tier runs, STOPPED if not; `start` starts Compose; `upgrade` aborts                           | DEGRADED/STOPPED    | 5                   |
| Compose up fails                                   | subprocess non-zero             | print stderr; keep journal; `start` retries                                                                        | unchanged           | 5                   |
| Hosted setup/relay unreachable (production)        | session create/tunnel           | fail `E_SETUP_TRANSPORT_UNAVAILABLE`; never open the local setup container                                         | unchanged           | 5                   |
| Image pull/digest fails                            | resolver                        | abort before any change; production never falls back                                                               | unchanged           | 5                   |
| Local build fails                                  | compose build                   | abort; no image replaced                                                                                           | unchanged           | 5                   |
| Backup fails                                       | backup gate                     | abort before image changes                                                                                         | unchanged           | 4                   |
| Setup fails                                        | `setupSession` error            | no teardown; sticky failure; retry from failed phase                                                               | FAILED              | 4                   |
| Handover fails                                     | `HandoverResult`                | no teardown; retry; gate stays latched                                                                             | FAILED              | 4                   |
| Relay/tunnel loss during apply                     | tunnel close                    | CLI reconnects with the same session; never restarts the implementation; browser gets a snapshot                   | PROVISIONING        | 0 (still running)   |
| CLI process dies during apply                      | journal + phase                 | orchestrator continues; next `start` attaches/awaits; never re-applies                                             | PROVISIONING        | 4 if orphaned       |
| Browser refresh                                    | reconnect                       | UI fetches `setupSession.snapshot` then resumes events; no duplicate apply                                         | unchanged           | n/a                 |
| Ingress swap window                                | handover probe                  | setup stays up; `api.<host>` returns the API's 503, then retries; no false success                                 | PROVISIONING        | 0/4                 |
| Duplicate apply                                    | `SETUP_RUN_IN_FLIGHT` / journal | attach to the running run; never start a second implementation                                                     | unchanged           | 0 (attach)          |
| CLI newer than deployment                          | version compare                 | `status` reports upgrade available; `start` refuses only on protocol major mismatch                                | unchanged           | 0/4                 |
| Orchestrator dies mid-upgrade                      | health/hold probe               | CLI rolls the Compose image back; node_config untouched                                                            | HEALTHY/FAILED      | 4                   |
| `upgrade` on a worker                              | manager count/role              | full upgrade refuses `E_NOT_SWARM_MANAGER`; `--node-only` updates the agent/stamps after a manager rolled the tier | unchanged           | 4                   |
| Tier rollout fails                                 | `upgrade.apply`                 | orchestrator rolls updated services back; `upgrade_failed`                                                         | FAILED              | 4                   |
| Rollback fails                                     | rollback result                 | print manual steps + backup path; never claim success                                                              | FAILED              | 4                   |
| Setup migration fails                              | install job/probe               | setup fails; DB left at previous migration; retry/backup                                                           | FAILED              | 4                   |
| Upgrade migration fails                            | boot pipeline / `upgrade.begin` | abort before any tier change; old platform keeps serving; fix/retry                                                | HEALTHY (old)       | 4                   |
| `stop` on a multi-node cluster                     | node/manager counts             | default drains this node and leaves cluster services running; `--stop-cluster` is explicit                         | STOPPED (this node) | 0                   |
| `stop` on the only manager of a multi-node cluster | manager count                   | warn; require `--force`; control plane is lost while tasks keep running                                            | STOPPED (this node) | 4 without `--force` |
| Swarm leave drops quorum                           | manager count                   | refuse unless `--force-leave`; explain quorum                                                                      | unchanged           | 4                   |
| Volume removal blocked                             | holder list                     | refuse; list holder + command; no `-f` on a foreign holder                                                         | partial purge       | 4                   |
| Join token expired/revoked                         | describe/agent                  | nothing changed                                                                                                    | unchanged           | 4                   |
| Join wrong cluster                                 | local config                    | refuse; require purge                                                                                              | unchanged           | 4                   |
| Protocol mismatch                                  | status/version                  | `start`/`join`/`upgrade` refuse with the two versions                                                              | unchanged           | 4/5                 |
| Concurrent CLI                                     | lock                            | `E_BUSY` + holder                                                                                                  | unchanged           | 1                   |
| Port 3100 conflict                                 | compose/health                  | `doctor` reports; `start` fails; override port env                                                                 | unchanged           | 5                   |
| Registry auth failure                              | `DockerUnavailable`             | report the registry host, not credentials; abort                                                                   | unchanged           | 5                   |
| Disk full                                          | backup/pull/build               | abort before changes; doctor disk check                                                                            | unchanged           | 5                   |

### 17.4 Timeouts

- `start` waits for the orchestrator's convergence, not a fixed sleep; default
  300s (migrations + a cold tier can take minutes). A timeout leaves the stack
  up and prints `deployer status`/logs.
- `stop` waits for tasks to drain (default 120s); a stuck task is reported, not
  force-killed unless `--force`.
- `upgrade` bounds the backup (600s) and the rollout (900s); each service wait is
  bounded by its own update state + health.
- The setup session's own timeouts live in the orchestrator/report 10; the CLI
  does not invent a second one.

---

## 18. Migration from the installer-only flow

### 18.1 Phases

| Phase | Change                                                                                        | Gate                                                                     |
| ----- | --------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------ |
| 0     | Extract `packages/node-lifecycle`; add lifecycle/upgrade contracts; no behavior change        | type-check + existing node-status tests                                  |
| 1     | `status`/`version`/`doctor` read-only against installer-created stacks                        | `status` correct with Docker down and platform down; `doctor` exit codes |
| 2     | `stop`/`start` boot-existing; `install.sh --check` still works; keep `install.sh` as fallback | stop/start round-trip on a clean VM; volumes preserved                   |
| 3     | First-run `start` through the setup contract; local mode first, then hosted                   | first run with no `install.sh`; setup UI/hosted parity                   |
| 4     | `join`; `upgrade` (registry + local-build); dual-mode resolver                                | join from a fresh node; upgrade/rollback matrix                          |
| 5     | Delete the duplicate paths                                                                    | acceptance gates below                                                   |

Feature flags during the rollout:

- `DEPLOYER_CLI_LOCAL=1` enables `start`/`stop` (phase 2);
- `DEPLOYER_CLI_ONBOARD=1` enables the first-run/join session path (phase 3);
- `DEPLOYER_CLI_UPGRADE=1` enables `upgrade` (phase 4);
- `DEPLOYER_DUAL_MODE=1` enables the production/local artifact split (phase 4).

Each flag defaults off in the release that introduces it and is removed with the
old path in phase 5; it is not a permanent compatibility shim.

### 18.2 What is deleted, when

| Deleted                                                     | Replaced by                                   | When                | Proof                                         |
| ----------------------------------------------------------- | --------------------------------------------- | ------------------- | --------------------------------------------- |
| `apps/cli/src/commands.ts` project/deploy/logs/exec bodies  | `commands/client/*` over typed contracts      | phase 4 (report 04) | client-mode acceptance                        |
| `install.sh` install/pull/build/up body                     | `ComposeStack` + `ArtifactResolver` + `start` | phase 3             | `start` on a clean VM, no script              |
| `upgrade.sh` tier rollout                                   | `UpgradeService` + `upgrade.apply`            | phase 4             | upgrade/rollback matrix                       |
| `reset-prod.sh` destructive body                            | `stop --purge`                                | phase 3             | purge idempotency + volume safety             |
| `apps/setup` (whole app)                                    | hosted UI + local setup container             | report 14's gate    | Gate E                                        |
| `SetupGateService`/`setupPhaseService`/`/setup/health` gate | node states + setup contract                  | report 10/14        | status/doctor acceptance                      |
| raw `fetch` for `/orchestrator/*` in the CLI                | typed `OrchestratorClient`                    | phase 1             | grep: no `fetch('/orchestrator` in `apps/cli` |
| `deriveNodeState` in `apps/api/shared`                      | `packages/node-lifecycle`                     | phase 0             | one import graph, tests moved                 |

`bootstrap.sh` remains the release downloader/verifier; it execs the extracted
CLI (`deployer start` or `deployer install`) instead of `scripts/install.sh`.
During phase 3, `install.sh` keeps its `.env`/secret bootstrap (the Compose
interpolation still needs it) and delegates the pull/build/up/claim steps to
`deployer start`; the `.env` generation is deleted only when the orchestrator
owns every secret it needs. `backup.sh`/`restore.sh` remain operator tools and
are reused by `BackupGate` semantics.

### 18.3 Acceptance gates

1. `deployer status` answers correctly with Docker stopped and with the platform
   stopped; `--json` has `confidence` and no secrets.
2. `deployer start` from `STOPPED` reaches `HEALTHY` on a clean VM without
   running `install.sh`; `start` again is a no-op.
3. `deployer stop` on a single-node test leaves no platform containers/services;
   `start` restores `HEALTHY`; volumes and `node_config` survive. On a multi-node
   cluster, `stop` drains only this node and leaves the other nodes' services
   running.
4. `deployer stop --purge` twice: second exits 0; no whitelisted volume/network
   remains; a foreign holder is refused, not killed.
5. `deployer join` on a fresh node: `strategy=remote`, no local Postgres volume,
   visible in the manager's node list; same-cluster join is a no-op.
6. `deployer upgrade` from V1 to V2 with a bad image rolls the tier back, leaves
   `upgrade_failed`, and `upgrade --rollback` returns to `setup_done` with the
   old `upgradedAtVersion`.
7. `deployer doctor` exits 0/4/5 for healthy/degraded/engine-down; every failure
   names a check and a fix.
8. `deployer version` reports CLI, deployment, protocol and UI versions
   separately; `--check` catches a protocol mismatch.
9. Production with no registry/manifest fails with `E_ARTIFACT_UNAVAILABLE` and
   never runs a local build; local with no build fails with
   `E_LOCAL_BUILD_FAILED` and never pulls `latest`.
10. No Compose edit is required by the CLI; the only permitted change is the
    approved one-line loopback publish for `svc-orchestrator` (open question 1).
    The CLI otherwise passes only `-f`/env/profile.
11. Grep gates: no `docker service`/`docker swarm`/`docker run` shell-outs in
    `apps/cli`; no raw `/orchestrator/*` fetch; no second `setupState` writer.

---

## 19. Security

| Threat                                      | Boundary              | Control                                                                                        |
| ------------------------------------------- | --------------------- | ---------------------------------------------------------------------------------------------- |
| Malicious hosted relay                      | relay ↔ CLI           | outbound-only tunnel; opaque frames; no `/orchestrator/*` reachability; per-session credential |
| Malicious browser/user with the session URL | browser ↔ relay ↔ CLI | pairing secret in fragment; short session lifetime; apply requires the engine's validation     |
| Another local user calling the orchestrator | loopback              | `127.0.0.1` bind + local control token on mutating procedures                                  |
| Stolen join token                           | CLI ↔ target          | short-lived/single-use, prompted locally or sealed; never journaled                            |
| Tampered release image                      | registry ↔ node       | signed manifest + digest pinning; `productionImageProblems` for agent/door                     |
| Stolen backup                               | disk                  | `0600` directory, operator-controlled location; restore is explicit                            |
| Compromised CLI user                        | host                  | already root-equivalent via the Docker socket; `doctor` warns                                  |

- **Local control auth.** The orchestrator's existing contract is intentionally
  unauthenticated on the platform network (`mesh-orpc-host.ts:102-157`). The new
  mutating lifecycle procedures (`quiesce`, `resume`, `upgrade.*`) are guarded by a local
  control token generated by the CLI, stored `0600` in the CLI state dir
  (`DEPLOYER_CONTROL_TOKEN_FILE`) and passed to the orchestrator as
  `DEPLOYER_CONTROL_TOKEN` when Compose starts it; the target replaces that env
  hand-off with a read-only file mount. Read-only `status`/`services`/`gate`
  stay open for tier boot. The port is published on `127.0.0.1` only.
- **No inbound relay.** The CLI dials out; the relay never reaches
  `/orchestrator/*`. The loopback publish is local-only.
- **Pairing.** The CLI creates the session and a per-session pairing secret; the
  browser receives it in the URL fragment (`#pair=…`), never a query string or a
  log, and the relay pairs the two peers without learning the platform
  credentials (report 13).
- **Secrets.** `node_config` contains the platform secret and DB URL; the CLI
  redacts both from human and JSON output. Join tokens are prompted locally or
  sealed to the CLI key (report 13); they are never journaled, logged, put in
  argv, or persisted by the CLI. Admin passwords exist only in the setup
  session's sealed payload/one-shot install container env.
- **Docker socket = root-equivalent.** `doctor` warns when the CLI user can read
  the socket; the CLI's normal write path is Compose + the orchestrator, not
  arbitrary containers.
- **Supply chain.** Production pulls by digest from a signed manifest; floating
  tags are refused by `productionImageProblems` for the agent/door
  (`packages/config/env/src/pinned-image.ts:176-210`). Local mode's `:local` tags
  are reported as unpinned, never silently treated as a release.
- **Purge.** Confirmation by project name, explicit volume whitelist, foreign
  holder refusal, env-file rename rather than silent deletion, backups kept by
  default.
- **Registry credentials** come from the Docker credential store via
  `resolveRegistryAuth` (`packages/docker/src/engine/images/registry-auth.ts`),
  never from CLI flags or `.env`.

### 19.1 What the relay can see

The relay is a routing service, not a platform component. For the local
lifecycle it sees only:

| Data                                                     | Visible to relay?    | Why                                                                                          |
| -------------------------------------------------------- | -------------------- | -------------------------------------------------------------------------------------------- |
| Session id, pairing code, protocol/deployment versions   | yes                  | session lifecycle and version negotiation                                                    |
| Configurator command/event envelopes                     | yes (opaque payload) | routing; payload is protocol-typed but not interpreted                                       |
| Admin password, DB password, join token, platform secret | **no**               | prompted locally or sealed to the ephemeral CLI key (report 13); the relay routes ciphertext |
| `node_config` contents                                   | **no**               | read only by the CLI/orchestrator on the node                                                |
| Docker/Swarm state, service logs                         | **no**               | the CLI emits only the progress events the UI needs                                          |
| Registry credentials                                     | **no**               | Docker credential store, never in a frame                                                    |

The relay never reaches `/orchestrator/*`; the CLI dials out. The loopback
orchestrator port is a local operator surface, not a relay surface.

---

## 20. Open questions

| #   | Question                                                                                                                     | Recommendation                                                                                                                                                                                          |
| --- | ---------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 1   | Should the CLI publish the orchestrator port via a generated override, or should the prod Compose add `127.0.0.1:3100:3100`? | Add the one-line publish to the prod Compose in the implementation phase; use the override only during the transition. No new service.                                                                  |
| 2   | Should `stop` remove Swarm services or scale them to 0?                                                                      | Remove. Scaling leaves the control plane's desired state alive and `start` would not re-provision deterministically.                                                                                    |
| 3   | Should `stop` leave the Swarm by default?                                                                                    | Only founder + single manager; otherwise preserve and print why. `--purge` leaves with force.                                                                                                           |
| 4   | Should `upgrade` restore the database automatically on failure?                                                              | No. Roll images/specs back; restore only with `--restore-db <backup-id>` and confirmation.                                                                                                              |
| 5   | Where does the verified backup live?                                                                                         | Orchestrator one-shot job (reusing `pg_dump`/`pg_restore` semantics) in the target; `BackupGate` in the CLI for the first upgrade until the contract exists.                                            |
| 6   | Should the local setup container run in production?                                                                          | No in the target (hosted UI only); yes in `local`. During the transition, `start` may start it only in local mode. The orchestrator skips the bootstrap ingress when `DEPLOYER_SETUP_TRANSPORT=hosted`. |
| 7   | Should `status` add an `UNKNOWN` state?                                                                                      | No. Keep the six states; use `confidence: unknown` + `FAILED`/`STOPPED` detail. Report 01 owns the final exit-code table.                                                                               |
| 8   | Should the CLI write a non-secret `installed.json`?                                                                          | Yes. It is the only way `start` can reproduce the exact digests without re-reading a manifest; `node_config` stays the version authority.                                                               |
| 9   | Protocol version: code `1` or docs `4`?                                                                                      | Make the release manifest the source and print `PROTOCOL_VERSION`; bump the constant or the docs before Gate D.                                                                                         |
| 10  | Who owns `upgrade_pending`?                                                                                                  | The orchestrator writes it when an upgrade is approved but not started; the CLI never writes node_config. For the first upgrade, skip it and go straight to `upgrade_in_progress` under the hold.       |

---

## 21. References

### Documents

- `docs/architecture/cli-online/00-shared-brief.md` — mission, hard constraints,
  deployment modes, stack alignment.
- `docs/architecture/cli-online/00-index.md` — review gates and decisions.
- `docs/architecture/cli-online/10-setup-decision-engine.md` — canonical setup
  state machine, setup session contract, `node_config` ownership.
- `docs/architecture/cli-online/12-local-dev-env.md` — `DEPLOYER_ENV` /
  `DEPLOYER_IMAGE_SOURCE`, artifact resolver, precedence, local topologies.
- `docs/architecture/01-lifecycle-and-ownership.md` — actors, states, ownership
  (partly stale; see §2.3).
- `docs/architecture/02-cli-onboarding.md` — command UX, status/boot/stop
  examples.
- `docs/architecture/07-swarm-runtime.md` — swarm decisions, placement, image
  distribution.
- `docs/architecture/08-boot-sequences.md` — worked boot/join/upgrade sequences.
- `docs/architecture/11-cli-as-a-client.md` — command surface, exit codes.
- `docs/architecture/13-readiness-and-preflight.md` — preflight, health, exit
  codes.
- `docs/architecture/14-orchestrator.md` — boot authority, phase, gate, modes.
- `docs/architecture/03-configurator-protocol.md` — three versions, session
  creation, revisions.

### Code

- `apps/cli/src/{main,commands,api,credentials}.ts`
- `apps/api/tier/orchestrator/src/main.ts`
- `apps/api/tier/orchestrator/src/app.module.ts`
- `apps/api/tier/orchestrator/src/modules/orchestrator/{orchestrator.service,orchestrator.controller,orchestrator.module,phase-runner,platform-services.service,setup-completion.service}.ts`
- `apps/api/tier/orchestrator/src/modules/setup-cluster/services/{swarm-bootstrap,cluster-orchestrator,node-agent-launcher,setup-preflight}.service.ts`
- `apps/api/tier/orchestrator/src/modules/setup-wizard/{setup-gate.service,wizard.controller}.ts`
- `apps/api/tier/orchestrator/src/modules/setup-handover/services/handover-orchestrator.service.ts`
- `apps/api/tier/orchestrator/src/modules/setup-install/install-job.service.ts`
- `apps/api/tier/orchestrator/src/modules/setup-session/setup-session.service.ts`
- `apps/api/tier/orchestrator/src/modules/provisioning/{api-service-provisioner,services-tier-provisioner,provisioning}.service.ts`
- `apps/api/shared/src/server/{node-status.ts,preflight/checks.ts,mesh-orpc-host.ts,service-client.ts}`
- `apps/api/shared/src/core/modules/setup/setup-preflight.ts`
- `apps/api/shared/src/core/modules/node-state/{node-state.module,local-node-config.service,node-config.snapshot}.ts`
- `apps/api/shared/src/core/utils/deployer-version.ts`
- `packages/nest/schema/src/local/node-config.ts`
- `packages/node-state/src/{database/local-database,nodes/node-config.repository}.ts`
- `packages/docker/src/{engine/docker-engine,engine/swarm/swarm-cluster,engine/swarm/swarm-services,engine/images/images,engine/networking/volumes,engine/containers/containers}.ts`
- `packages/swarm/src/{bootstrap/swarm-bootstrap,participation/swarm-participation,cluster/swarm-cluster}.ts`
- `packages/orchestrator/src/{phase,gate,runner,client,resources}.ts`
- `packages/contracts/orchestrator/modules/orchestrator/index.ts`
- `packages/configurator-protocol/src/version.ts`
- `packages/config/env/src/{index,services,pinned-image}.ts`
- `infra/docker/compose/{docker-compose.prod.yml,docker-compose.dev.yml,docker-compose.services.dev.yml}`
- `infra/docker/compose/common/setup/docker-compose.config.prod.yml`
- `scripts/{install.sh,upgrade.sh,bootstrap.sh,backup.sh,restore.sh,reset-prod.sh}`
