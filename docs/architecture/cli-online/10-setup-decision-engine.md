# 10 — Setup Decision Engine

**Agent:** 10
**Scope:** the setup decision engine — what validates, persists, provisions, advances phases, and decides setup is done. The UI and CLI must not duplicate it.
**Status:** `draft`
**Date:** 2026-12-03
**Binding inputs:** [`00-shared-brief.md`](./00-shared-brief.md), [`00-stack-alignment.md`](./00-stack-alignment.md), `docs/architecture/14-orchestrator.md`, `docs/architecture/15-configurator.md` §15.9.

---

## 1. Executive summary

- **The orchestrator is the only setup decision engine.** It validates the
  configuration against node facts, persists `node_config`, opens the start gate,
  provisions the database, runs the install, advances phases, decides that setup
  succeeded, and withdraws the wizard. The UI and CLI never make a setup decision.
- **The setup surface is a typed oRPC contract, not a bespoke frame protocol.**
  A single oRPC contract (`@deployer/setup-contracts`, `setupSessionContract`; §12) owns `session.snapshot`,
  `session.update`, `session.validate`, `session.apply`, `session.cancel`,
  `session.retry`, `session.events` (event iterator), `session.preflight`,
  `session.probeDatabase`, and the mesh reads. The orchestrator serves it; the
  CLI and UI consume it through `createORPCClient` / `createEffectClient`.
  `session.events` is an event iterator that emits a snapshot first, then deltas
  after a sequence number — the same replay rule the current stream implements by
  hand.
- **The CLI owns the transport session, not the setup run.** It creates the
  relay session, pairs the browser, holds the tunnel, prompts for or seals
  secrets, and calls the orchestrator. The durable run and the decision live in
  the orchestrator. This resolves the ambiguous "CLI owns the setup session" line
  in the brief (see §2.3 and §4.5).
- **One canonical state machine.** Replace the three setup vocabularies
  (`SetupPhase`, `setupStateSchema`, `node_config.setupState`) with a run status
  (`idle | draft | ready | applying | succeeded | failed | cancelled`) plus an
  apply phase (`preflight | clustering | installing | booting | handover |
verifying | withdrawn`). The old enums become projections with a published
  mapping table (§4.2.4).
- **Apply is the irreversible point.** `session.apply` re-validates, persists the
  choices, sets `setup_in_progress`, and starts the run. The **gate** — "the API
  may start" — opens when the run enters `installing` (the `launching` phase
  projection): immediately in compose, and after the cluster is active in swarm. Before apply, the operator can edit and cancel
  freely. After it, the configuration is immutable until the run is terminal; a
  failed apply is retried with the same configuration, or the node is reset from
  the host. `session.cancel` after the gate returns `SETUP_NOT_CANCELLABLE`.
- **In-process provisioning in the orchestrator is the canonical first-install executor.**
  `InstallJobService.runLocalProvisioning` + `ServiceDatabaseProvisioner` apply
  the global ops baseline, create all five split service databases and mandatory
  `platform_db`, and seed the administrator into `identity_db`. It is the only
  component allowed to create the schema and the first administrator on a local
  install. `LocalInitializationService` is the legacy API-side duplicate and is
  deleted at cutover. `RemoteInitializationService` remains the enrollment
  executor, but its `node_config` write moves to the orchestrator (§6.4).
- **There are four defects in the current local provisioning path** that must be
  fixed regardless of this architecture: `markDone()` does not set
  `configuredAt`; the gate does not persist the full choices (`swarmConfig`,
  remote `strategy`, `managedWeb`); `setup_in_progress` is never written; and
  `SetupPhase.isReady()` closes the gate again on `failed` after it has opened.
  These are catalogued in §2.2 and §9.
- **Failure is retryable and convergent.** `setup_done` means "database
  provisioned and seeded", not "converged". The run can be `failed` while the
  node is `configured`; a restart re-arms the handover, not the destructive
  install. An orchestrator restart mid-apply is converted to
  `failed / SETUP_ORCHESTRATOR_RESTARTED`; there is no silent auto-resume.
- **The migration is additive first, then deleting.** Phase 0 extracts the pure
  state machine and snapshot; phase 1 serves the contract beside the current
  surface; phase 2 moves the UI to the contract and the CLI tunnel; phase 3 flips
  the local-provisioning default and deletes the API-side setup stack. The exact
  deletions and acceptance gates are in §11.

---

## 2. Current state

### 2.1 What works

| Capability                      | Where                                                                                                                                | Why it is reusable                                                                                                                                                                              |
| ------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Gate/phase ordering             | `apps/api/tier/orchestrator/src/modules/setup-wizard/setup-gate.service.ts:33-55, 178-279`; `setup-health/setup-phase.types.ts:7-26` | The insight is correct and hard-won: the gate means "the API may start", the swarm must exist first, and the gate opens from the cluster pipeline. Keep it.                                     |
| Pre-gate reads                  | `setup-wizard/wizard-state.service.ts:12-49, 69-99`                                                                                  | The wizard's first request cannot be proxied to an API that starts behind the gate. Reading the shared `node_config` row locally is the right split.                                            |
| Claim enforcement               | `setup-wizard/wizard.controller.ts:291, 330-358`; `apps/api/shared/src/core/modules/setup/setup-claim.ts:43-73`                      | Constant-time, derived from `AUTH_SECRET`, no new env (current; the target replaces the derivation with a CLI-generated per-run claim — §12.7). The shape is reusable as the local token check. |
| Sticky failure + explicit retry | `setup-health/setup-phase.service.ts:145-205`; `wizard.controller.ts:517-537`                                                        | A failed run does not silently erase the error; the operator retries. Keep the semantics, fix the target phase.                                                                                 |
| Idempotent restart path         | `setup-gate.service.ts:116-176`; `setup-session/setup-session.service.ts:44-71`                                                      | A `setup_done` node skips the wizard and converges (the legacy local/remote path writes `configuredAt`; local provisioning does not — see §2.2). Every installer step is already idempotent.  |
| Stream re-sync                  | `setup-wizard/wizard-stream.service.ts:227-302`; `setup-progress/services/orchestration-stream.service.ts:216-345`                   | The "count, snapshot, live tail" order is the correct replay algorithm; it becomes the contract's `snapshot` + `afterSequence` behaviour.                                                       |
| Provisioning timeline           | `setup-install/install-job/install-job.service.ts` (`runLocalProvisioning`); `install-job.timeline.ts:16-51`                          | In-process provisioning, in-memory secrets, redaction, six-step timeline. This is the canonical local install executor.                                                                             |
| Database precedence             | `shared/src/core/modules/setup/services/local-initialization.service.ts:1260-1289`; `setup-install/install-job/install-job.payload.ts:69-89` | A deployment-managed URL wins; a conflicting operator URL is refused instead of silently ignored. Keep the rule, move it into the engine's validation.                                          |
| Remote version check            | `shared/src/core/modules/setup/services/remote-initialization.service.ts:388-425`                                                    | "A node cannot join a fleet running a higher version" is the correct rule; it becomes a pre-apply validation issue.                                                                             |
| Preflight purity                | `shared/src/core/modules/setup/setup-preflight.ts:22-43, 250-267, 387-406`                                                           | Probe facts and judgement are separated; `null` becomes `skipped`, never a fabricated `ok`.                                                                                                     |
| Step tracker                    | `shared/src/core/modules/setup/services/setup-step-tracker.ts:33-207`                                                                | Pure per-run state; the canonical step vocabulary and logs can be reused.                                                                                                                       |

### 2.2 What is missing

| Missing                                           | Evidence                                                                                                                                                                                                                                                                                                 | Consequence                                                                                                                                                                                                                                                     |
| ------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| One canonical state machine                       | Six vocabularies: §2.4                                                                                                                                                                                                                                                                                   | Every consumer re-derives "done", "failed", "running"; they disagree (§2.3).                                                                                                                                                                                    |
| Durable run journal                               | `OrchestrationStreamService` keeps `emitted`, `latestStatus`, `terminal`, `emittedCount` in memory (`orchestration-stream.service.ts:84-154`)                                                                                                                                                            | An orchestrator restart loses the run; the UI cannot distinguish "restarted" from "idle".                                                                                                                                                                       |
| Revisioned configuration + typed validation       | The only mutation is `triggerInitialize` with one payload (`wizard.controller.ts:275-320`); there is no `configuration.update`/`configuration.validate` implementation                                                                                                                                   | A second tab can overwrite the first; there is no stale-revision protection; validation issues are a single string.                                                                                                                                             |
| `setup_in_progress` write at gate open            | `setup-gate.service.ts:428-455` keeps `setupState: existing?.setupState ?? 'not_started'`                                                                                                                                                                                                                | The durable state never records an apply in flight.                                                                                                                                                                                                             |
| `configuredAt` on the local provisioning path     | `setup-completion.service.ts:42-73` writes only `setupState`; `local-initialization.service.ts:1176-1196` and `remote-initialization.service.ts:482-527` write `configuredAt`, but local provisioning does not                                                                                        | After a successful local provisioning run, `setup_done + databaseUrl` but `configuredAt === null`, so `InitializationService.isSetupComplete` and `WizardStateService.isConfigured` say "not configured"; the API never reports ready, and the handover times out. **P0.** |
| Full choices persisted at the gate                | `setup-gate.service.ts:367-375` passes only the database choice; `writeChoices` (`428-455`) preserves the rest. `swarmConfig` is written later by `LocalInitializationService` (`local-initialization.service.ts:945-966`) or `RemoteInitializationService` (`remote-initialization.service.ts:506-525`) | A restart between gate and API re-founds a swarm (`setup-gate.service.ts:318-348`) instead of joining; `strategy` stays `local` for a remote node until the API runs. **P0.**                                                                                   |
| `managedWeb` persistence                          | The contract says it is persisted to `app_config` (`packages/contracts/entities/src/entities/setup/index.ts:92-113`), but no setup writer exists; only `SetupGateService.managedWebEnabled()` reads the in-memory payload (`setup-gate.service.ts:107-114`)                                              | On restart the choice is `null`; the deployment default wins even though the operator chose. **P1.**                                                                                                                                                            |
| Capabilities/versions/destination in the snapshot | `setupStateSnapshotSchema` has nine fields (`entities/setup/index.ts:77-88`); `availableStrategies` is hardcoded `['local','remote']` in two places                                                                                                                                                      | The UI cannot explain why a strategy is unavailable, and the CLI cannot show versions or the destination.                                                                                                                                                       |
| Correct terminal timing                           | In-process provisioning emits `completed` before `markDone` and the ingress swap (`install-job.timeline.ts:142-156`); the API emits `completed` before the ingress (`initialization.service.ts:555-562`)                                                                                               | A client can render "setup complete" while `api.<host>` is still being retargeted.                                                                                                                                                                              |
| Retry from the failed phase                       | `retryHandover` resets to `launching` regardless of where the run failed (`wizard.controller.ts:529-530`)                                                                                                                                                                                                | A cluster failure retries the handover, not the cluster; the API is never scheduled because no swarm exists. **P1.**                                                                                                                                            |
| Cancel/operation lease                            | No `operationId`, no lease, no idempotency key                                                                                                                                                                                                                                                           | A transport retry can start a second apply; an orchestrator crash leaves "applying" forever.                                                                                                                                                                    |
| Contract-first surface                            | The orchestrator implements `setupAppContract` from `@deployer/bff-contracts` (`wizard.controller.ts:5, 128-150`)                                                                                                                                                                                        | The orchestrator depends on the BFF's public contract package — the layering inversion the target forbids.                                                                                                                                                      |

### 2.3 Conflicts with the target docs

| Conflict                                                                                                                                                                                                                           | Where                                                                                                                      | Resolution this report recommends                                                                                                                                          |
| ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `02-cli-onboarding.md` says the CLI writes `node_config` and deletes `SetupGateService`, `setupPhaseService`, `/setup/health`, and `/setup/*`; `14-orchestrator.md` and `15-configurator.md` §15.9 say the orchestrator owns them. | `docs/architecture/02-cli-onboarding.md:216-224` vs `14-orchestrator.md:48-59, 80-104` and `15-configurator.md:147-175`    | 14/15 win. 02's table predates the orchestrator owning the gate/cluster/handover. Update 02 to say "the CLI invokes the orchestrator's setup contract".                    |
| "The CLI owns the setup session" vs "the orchestrator serves its session over localhost HTTP; the CLI adapts it".                                                                                                                  | `00-shared-brief.md:174-175, 181-182` vs `15-configurator.md:171-175`                                                      | Distinguish **transport session** (CLI/relay) from **setup run/decision session** (orchestrator). The CLI owns the former; the orchestrator owns the latter.               |
| `apps/setup/AGENTS.md` says setup must not read phases or persist choices; `apps/setup` reads `/setup/health` and computes surface/completion.                                                                                     | `apps/setup/AGENTS.md` ("What it must never do"); `apps/setup/src/lib/setup/surface.ts:53-63, 108-127`; `tasks.ts:201-226` | Move to snapshot-driven rendering. The UI may keep a pure page reducer for navigation, but not a setup decision.                                                           |
| Configurator protocol defines bespoke `ConfiguratorCommand`/`ConfiguratorEvent` unions.                                                                                                                                            | `packages/configurator-protocol/src/commands.ts:8-37`; `events.ts:21-103`                                                  | The hard stack requirement forbids a bespoke frame protocol. Replace the unions with the setup oRPC contract + `PROTOCOL_VERSION`; keep only version/negotiation metadata. |
| `SetupStateSnapshot.completedAt` is `z.date()` but the wire is JSON.                                                                                                                                                               | `entities/setup/index.ts:77-87`                                                                                            | Use an ISO string in `SetupSnapshot`; keep a `Date` adapter only at the server boundary if needed.                                                                         |
| `step_detail.stepId` is `z.string()`, while snapshots use `setupStepIdSchema`.                                                                                                                                                     | `entities/setup/index.ts:215-226` vs `254-261`                                                                             | One `setupStepIdSchema` for both; unknown ids are rejected, not silently logged.                                                                                           |
| `availableStrategies` is hardcoded, not a capability answer.                                                                                                                                                                       | `wizard-state.service.ts:87,146`; `initialization.service.ts:251,283`                                                      | Replace with `capabilities.strategies.*` computed from node facts.                                                                                                         |

### 2.4 The six current vocabularies

| Layer                   | Type                  | File:line                                                                        | Values                                                                                                          |
| ----------------------- | --------------------- | -------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------- |
| Contract snapshot       | `setupStateSchema`    | `packages/contracts/entities/src/entities/setup/index.ts:9-17`                   | `not_started`, `awaiting_strategy`, `awaiting_credentials`, `awaiting_remote_auth`, `provisioning`, `completed` |
| Durable node row        | `SetupState`          | `packages/nest/schema/src/local/node-config.ts:16-22, 46-57`                     | `not_started`, `setup_in_progress`, `setup_done`, `upgrade_pending`, `upgrade_in_progress`, `upgrade_failed`    |
| Boot projection         | `PersistedSetupState` | `packages/orchestrator/src/phase.ts:33-34`                                       | `not_started`, `setup_in_progress`, `setup_done`                                                                |
| Setup process phase     | `SetupPhase`          | `apps/api/tier/orchestrator/src/modules/setup-health/setup-phase.types.ts:18-26` | `awaiting`, `clustering`, `collecting`, `launching`, `provisioning`, `handover`, `ready`, `failed`              |
| Boot authority phase    | `Phase`               | `packages/orchestrator/src/phase.ts:8-25`                                        | `inactive`, `collecting`, `clustering`, `launching`, `ready`, `running`, `recovering`, `failed`                 |
| Transport session phase | `SessionPhase`        | `packages/configurator-protocol/src/events.ts:81-92`                             | `idle`, `editing`, `validating`, `implementing`, `completed`, `failed`                                          |

The disagreement is observable, not theoretical:

- `SetupGateService.bootstrap` treats `setup_done` as configured
  (`setup-gate.service.ts:147-165`).
- `SetupSessionService.configured` treats `setup_done` as configured
  (`setup-session.service.ts:73-83`).
- `WizardStateService.isConfigured` requires `configuredAt && databaseUrl`
  (`wizard-state.service.ts:63-66`).
- `InitializationService.isSetupComplete` requires the same pair
  (`initialization.service.ts:50-53`).

A row with `setup_done` and no `configuredAt` is "configured" to the gate and
"not configured" to the wizard and the API. That is exactly the row the
local provisioning path produces (§2.2, P0).

---

## 3. Stack alignment (hard requirement)

### 3.1 One contract, one server, typed clients

The setup snapshot/apply/stream surface is **one engine oRPC contract** owned by
the setup engine and served by the orchestrator; the relay and CLI routers are
thin transport adapters over the same payload schemas (see below). It is not a
second protocol and it is not a custom SSE envelope. The orchestrator must stop
importing `@deployer/bff-contracts` (`wizard.controller.ts:5, 128-150`); that
import is the current layering inversion and is deleted in phase 2.

> **Final decision (`00-stack-alignment.md` §6b):** the contract lives in
> `@deployer/setup-contracts` (`packages/contracts/setup/modules/session`), its
> router is `setupSessionContract`, and its paths are `/setup/session/*`. The
> payload schemas stay in `@deployer/contracts-entities`; the operations and
> semantics in this report are unchanged.

- **Contract package:** `packages/contracts/setup/modules/session`
  (`@deployer/setup-contracts`), following the existing contract
  conventions (`oc.router`,
  `standard.zod`, `standardDomainErrorContracts`, explicit `.path(...)`).
- **Shared schemas:** `packages/contracts/entities/src/entities/setup/*.schema.ts`.
  The CLI, UI, relay, orchestrator, and BFF import the same Zod schemas; no
  duplicate definitions.
- **Server:** `apps/api/tier/orchestrator/src/modules/setup-engine/controllers/setup-session.controller.ts`
  with `@Implement(setupSessionContract.session.snapshot)` etc. and
  `procedure(...).effect(...)`, exactly like every tier controller.
- **Clients:** `createORPCClient<ContractRouterClient<typeof setupSessionContract>>`
  with `RPCLink`/`OpenAPILink`; inside Effect code,
  `createEffectClient(client)`.
- **Streaming:** `session.events` is an `eventIterator`/`streamed` procedure. The
  server returns an Effect `Stream`; `procedure(...).effect(...)` converts it with
  `Stream.toAsyncIterableEffect`; the browser installs `ObservableLinkPlugin`, the
  CLI installs `StreamLinkPlugin`. The first event is always a `snapshot`; then
  deltas with a monotonic `seq`.
- **Transport map** (from `00-stack-alignment.md` §4):

| Surface                                                                                                              | Transport                                                                                                                                                                                        |
| -------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Browser setup commands (`session.update`/`validate`/`apply`/`cancel`/`retry`/`snapshot`/`preflight`/`probeDatabase`) | unary oRPC HTTP                                                                                                                                                                                  |
| Browser setup progress/logs (`session.events`)                                                                       | oRPC HTTP + event-iterator SSE                                                                                                                                                                   |
| CLI ↔ relay tunnel                                                                                                   | oRPC WebSocket RPC (`RPCHandler`/`RPCLink`, reuse `attachMeshWebSocket`/`openWebSocketConnection`)                                                                                               |
| CLI → orchestrator                                                                                                   | oRPC HTTP `RPCLink` to `svc-orchestrator:3100` inside the compose network, or through the CLI bridge's loopback port (`DEPLOYER_SESSION_BIND`, e.g. `127.0.0.1:3010`); `3100` is never published |
| Orchestrator → BFF (delegated enrollment/verification facts)                                                         | `ServiceClient.effectClientFor(...)`                                                                                                                                                             |

There is exactly one link per hop. The CLI does not parse SSE by hand; the
current `parseFrames` / `openUpstream` code in
`setup-wizard/wizard-stream.service.ts:94-149, 419-439` is deleted and replaced
by the oRPC client. The browser does not post JSON to a wildcard route; the
current `apps/setup/src/app/setup/[[...path]]` proxy is deleted.

**Three routers, one schema source.** Per `00-stack-alignment.md` §6, the
surfaces are separate routers but share payloads:

- `setupSessionContract` — the **engine** contract, served by the orchestrator.
  It is the source of truth for `session.*` semantics.
- `relayContract` — the hosted relay's router. It adds pairing/session/tunnel
  management and forwards the same `session.*` procedures to the CLI; it imports
  the same payload schemas and never reinterprets them.
- `cliSessionContract` — the CLI's local bridge for the local UI. It serves (or
  proxies) the same `session.*` procedures; in local mode the orchestrator can
  serve `setupSessionContract` directly and the bridge is a thin link.

The setup/CLI routers import `@deployer/setup-contracts` and
`PROTOCOL_VERSION`; the relay's `setupRelayContract` carries the inner
`setupSessionContract` payload as ciphertext and imports the same schemas. A
payload change is made once, in `contracts-entities`, and the routers fail to
compile until they agree.

The engine contract is **internal**. It is not composed into the BFF's public
router, and the BFF never proxies `/setup/*` in the target. The CLI is its only
client; the local UI reaches it through the CLI bridge, and the hosted UI reaches
it through the relay → CLI tunnel. This is the opposite of today's
`setupAppContract` arrangement, where the orchestrator imports the BFF's public
contract package.

### 3.2 Procedure map

| Procedure                                  | Kind           | Replaces                                                                             | Semantics                                                                                                                                                |
| ------------------------------------------ | -------------- | ------------------------------------------------------------------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `session.snapshot`                         | unary          | `GET /setup/state`, `WizardStateService.getState`, `SetupPhase.current`              | Full current state (§5.1). Idempotent.                                                                                                                   |
| `session.update`                           | unary          | `triggerInitialize`'s payload, in part                                               | Claim-gated. Revisioned non-secret patch + sealed secrets. Rejects stale revisions.                                                                      |
| `session.validate`                         | unary          | nothing (new)                                                                        | Claim-gated. Runs node-dependent validation for a revision; returns typed issues.                                                                        |
| `session.apply`                            | unary          | `POST /setup/trigger` → `SetupGateService.open` + `ClusterOrchestratorService.start` | Claim-gated. Re-validates, persists choices, starts the run. The gate opens when the run enters `installing` (`launching`). Idempotent by `operationId`. |
| `session.cancel`                           | unary          | nothing (new)                                                                        | Claim-gated. Allowed only before the gate opens.                                                                                                         |
| `session.retry`                            | unary          | `POST /setup/handover/retry`                                                         | Claim-gated. Allowed only in `failed`; re-enters the failed phase.                                                                                       |
| `session.events`                           | event iterator | `GET /setup/stream` (`wizard-stream.service.ts`)                                     | `snapshot` first, then `step`/`log`/`status`/`terminal` deltas after `afterSequence`.                                                                    |
| `session.preflight`                        | unary          | `SetupPreflightService.run`, `WizardController.getPreflight`                         | Pure report from node facts; read-only.                                                                                                                  |
| `session.probeDatabase`                    | unary          | `WizardController.probeDatabase`                                                     | Claim-gated. SSRF-checked `SELECT 1`; a result, never a failure.                                                                                         |
| `session.mesh.status` / `.join` / `.token` | unary          | `MeshOnboardingService`                                                              | Claim-gated. Pre-platform mesh reads through the node door. `.token` is CLI-only and never routed to the hosted UI.                                      |
| `session.destination`                      | unary          | BFF `PostSetupDestinationService`                                                    | Claim-gated. After success only; the engine caches the API's answer.                                                                                     |

Every mutating procedure requires the claim or CLI bridge token. The read-only
`session.snapshot`/`session.preflight` require the same token on the local API;
only the discovery `health` is unauthenticated (report 09).

### 3.3 What the CLI and UI do **not** do

- They do not compute `needsSetup`, `progressPercent`, `currentStep`, step
  completion, or a surface (`wizard`/`running`/`done`). They render
  `snapshot.status`, `snapshot.phase`, `snapshot.steps`, and
  `snapshot.capabilities`.
- They do not validate the configuration against node facts. They may format-check
  a field for an instant hint, but the engine's `issues` are the only issues the
  Apply button is gated on.
- They do not persist the run. The UI may keep a non-secret draft in
  `sessionStorage` for a reload; the engine's `revision` is authoritative and a
  stale draft is discarded on `REVISION_CONFLICT`.
- They do not open or close the gate, found a swarm, provision a database, run
  migrations, or retarget the ingress.

### 3.4 Domain errors

Every procedure declares its errors with `standardDomainErrorContracts` plus the
setup codes in §5.5. The oRPC boundary maps a `SetupRunError` to
`ORPCError` with `{ code, message, data: { path, phase, retryable } }`. The CLI
maps the same codes to exit codes ([01](./01-command-surface.md)); the UI maps them to field issues
or a failure card. There is no string matching.

---

## 4. Proposed design

### 4.1 Responsibility matrix

| Concern                                                      | UI                                       | CLI                                                                | Orchestrator (setup engine)                                              | Relay                                 | BFF / tier                                                                          |
| ------------------------------------------------------------ | ---------------------------------------- | ------------------------------------------------------------------ | ------------------------------------------------------------------------ | ------------------------------------- | ----------------------------------------------------------------------------------- |
| Render the wizard / progress                                 | **decides**                              | —                                                                  | provides snapshot/events                                                 | routes oRPC calls/events              | —                                                                                   |
| Field format hints                                           | shows only                               | —                                                                  | **decides** (authoritative)                                              | —                                     | —                                                                                   |
| Node-dependent validation (ports, Docker, DB, mesh, version) | —                                        | may supply a probe fact                                            | **decides**                                                              | —                                     | supplies DB probe / fleet facts when asked                                          |
| Persist `node_config`                                        | —                                        | **never**                                                          | **only writer**                                                          | —                                     | never during setup                                                                  |
| Persist run state / revision / operation                     | —                                        | —                                                                  | **only writer** (`setup_run`, SQLite)                                    | session metadata only                 | —                                                                                   |
| Preflight judgement                                          | renders                                  | may trigger `deployer doctor`                                      | **decides** (`runSetupPreflight`)                                        | —                                     | —                                                                                   |
| Claim / pairing                                              | opens URL                                | **creates** a per-run claim + pairing secret; gates every mutation | verifies the claim/CLI bridge token; **no `AUTH_SECRET` derivation**     | **pairs** browser, validates protocol | —                                                                                   |
| Secrets                                                      | never holds admin password / DB password | **prompts locally or seals**                                       | holds in memory for one operation; never writes                          | must not see plaintext                | —                                                                                   |
| Gate                                                         | reads `gate.open`                        | reads                                                              | **opens** (`SetupGateService`)                                           | —                                     | —                                                                                   |
| Found/join swarm                                             | —                                        | —                                                                  | **decides** (`ClusterOrchestratorService` / `SwarmBootstrapService`)     | —                                     | remote enrollment facts only                                                        |
| Provision database                                           | —                                        | —                                                                  | **decides** (`InstallJobService.ensureDatabase` / `PostgresProvisioner`) | —                                     | legacy executor only                                                                |
| Migrations                                                   | —                                        | —                                                                  | **decides**; executes in-process in the orchestrator                     | —                                     | restart delta via the orchestrator's boot pipeline (`BootstrapOrchestratorService`) |
| First admin                                                  | —                                        | —                                                                  | **decides**; executes in-process in the orchestrator                     | —                                     | legacy executor only                                                                |
| API readiness                                                | —                                        | —                                                                  | **observes** (`ApiReadinessWatcherService`)                              | —                                     | reports `/health/ready`                                                             |
| Ingress swap                                                 | —                                        | —                                                                  | **decides** (`HandoverOrchestratorService` + `IngressHandoverService`)   | —                                     | —                                                                                   |
| Setup done                                                   | renders                                  | reports                                                            | **decides** (`SetupCompletionService.markProvisioned`)                   | —                                     | —                                                                                   |
| Withdraw                                                     | —                                        | —                                                                  | **decides** (`withdraw()`)                                               | —                                     | —                                                                                   |
| Destination / post-setup verification                        | renders                                  | prints URL                                                         | **decides** after success; may ask BFF for the API's flag                | —                                     | owns the dashboard flag / probe facts                                               |
| Stream replay                                                | consumes                                 | buffers + reconnects                                               | **owns the run buffer + snapshot**                                       | bounded session buffer                | —                                                                                   |

The rule: **facts may come from anywhere; decisions happen in the engine.**

### 4.2 Canonical setup state machine

#### 4.2.1 Two dimensions, not one

A setup run has a **status** and, only while applying, a **phase**. The durable
node row is a third, independent axis.

```ts
type SetupRunStatus =
    | 'idle' // no run; nothing persisted
    | 'draft' // answers are being collected or revised
    | 'ready' // validation passed at the current revision
    | 'applying' // exactly one operation in flight
    | 'succeeded' // terminal: converged and withdrawn
    | 'failed' // terminal until an explicit retry
    | 'cancelled' // terminal: cancelled or superseded before apply

type SetupRunPhase =
    | 'preflight' // apply accepted; final checks
    | 'clustering' // founding or joining the swarm
    | 'installing' // database + migrations + first admin
    | 'booting' // API released; waiting for /health/ready
    | 'handover' // entry-port release, ingress retarget
    | 'verifying' // API/web reachable through the new ingress
    | 'withdrawn' // setup host rewritten; run terminal

type NodeSetupState =
    | 'unconfigured' // node_config.setupState = not_started
    | 'configuring' // setup_in_progress
    | 'configured' // setup_done
    | 'blocked' // upgrade_pending / upgrade_in_progress / upgrade_failed
```

`setup_done` is written when **provisioning** succeeds (database + schema +
admin), not when the ingress converges. `succeeded` is written when the run is
**converged and withdrawn**. This distinction is what lets a failed handover be
retried without re-running the install, and it is what makes `deployer status`
able to say "configured but degraded" instead of "not installed".

#### 4.2.2 Transition table

| #   | From                  | Trigger                                     | Guards                                                                                                                                          | To                                     | Effects                                                                                                                                                                            |
| --- | --------------------- | ------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 1   | `idle`                | `session.update` (first)                    | node unconfigured; claim/session valid; revision 1                                                                                              | `draft`                                | persist draft; `revision=1`                                                                                                                                                        |
| 2   | `draft`               | `session.update`                            | `revision == current+1`; `!gateOpened`                                                                                                          | `draft`                                | replace draft; invalidate validation                                                                                                                                               |
| 3   | `draft`               | `session.validate`                          | required fields present                                                                                                                         | `draft`                                | run node-dependent validation; store `validation@revision`                                                                                                                         |
| 4   | `draft`               | `validate` returns ok                       | preflight has no required failure                                                                                                               | `ready`                                | `capabilities.canApply=true`                                                                                                                                                       |
| 5   | `ready`               | `session.update`                            | `!gateOpened`                                                                                                                                   | `draft`                                | invalidate validation                                                                                                                                                              |
| 6   | `ready`               | `session.apply`                             | `validation.ok@revision`; `preflight.ready`; `!inFlight`; claim; strategy available; secrets present; DB choice coherent; swarm choice coherent | `applying/preflight`                   | assign `runId` + `operationId`; persist **all** choices atomically; `setupState=setup_in_progress`; start the run (the gate opens at `installing`/`launching`)                     |
| 7   | `applying/preflight`  | checks pass, strategy local, cluster needed | `SETUP_MODE=prod` or join                                                                                                                       | `applying/clustering`                  | `ClusterOrchestratorService.start(...)`                                                                                                                                            |
| 8   | `applying/preflight`  | checks pass, compose/dev or no cluster      | —                                                                                                                                               | `applying/installing`                  | open gate immediately (compose)                                                                                                                                                    |
| 9   | `applying/clustering` | cluster active                              | engine state `active`                                                                                                                           | `applying/installing`                  | `SetupPhase.record('launching')`; gate open                                                                                                                                        |
| 10  | `applying/installing` | database resolved                           | —                                                                                                                                               | `applying/installing`                  | persist `databaseUrl`; `databaseProvisioning` is `local` or `external`                                                                                                             |
| 11  | `applying/installing` | in-process provisioning / API provisioning done | migrations + admin succeeded                                                                                                               | `applying/booting` + `node=configured` | `SetupCompletionService.markProvisioned({databaseUrl, configuredAt})`; release tier; `setupState=setup_done` (the managed-web flag written to `platform_db.app_config` by provisioning) |
| 12  | `applying/booting`    | API `/health/ready` 200                     | —                                                                                                                                               | `applying/handover`                    | `phase.record('handover')`                                                                                                                                                         |
| 13  | `applying/handover`   | entry port claimed; API routed              | `BootstrapIngressService` returns true                                                                                                          | `applying/verifying`                   | `promote_ingress` completed                                                                                                                                                        |
| 14  | `applying/verifying`  | server verification passes                  | API + web (if requested) answer                                                                                                                 | `succeeded/withdrawn`                  | `pointSetupAtDonePage`; terminal `completed`; withdraw                                                                                                                             |
| 15  | `applying/*`          | step error / timeout                        | —                                                                                                                                               | `failed`                               | sticky `error`; record `failedPhase`; **no teardown**; the gate stays latched if it had opened                                                                                     |
| 16  | `failed`              | `session.retry`                             | `retryable`; if `gateOpened`, the same revision; if not, the validated revision                                                                 | `applying/<failedPhase>`               | clear terminal; re-run from the failed phase; idempotent                                                                                                                           |
| 17  | `failed`              | `session.update`                            | `!gateOpened` (pre-gate failure only)                                                                                                           | `draft`                                | allow editing                                                                                                                                                                      |
| 18  | `draft`/`ready`       | `session.cancel`                            | `!gateOpened`                                                                                                                                   | `cancelled`                            | drop run; no `node_config` write                                                                                                                                                   |
| 19  | `applying`            | `session.cancel`                            | —                                                                                                                                               | `applying`                             | reject `SETUP_NOT_CANCELLABLE`                                                                                                                                                     |
| 20  | `succeeded`           | host reset (`deployer reset --purge`)       | operator confirmation                                                                                                                           | `idle`                                 | out of scope; only this path clears `setup_done`                                                                                                                                   |
| 21  | `cancelled`           | `session.update` (new run)                  | `!gateOpened`                                                                                                                                   | `draft`                                | new `runId`; the cancelled run is kept as history                                                                                                                                  |

#### 4.2.3 Restart recovery

`SetupSessionService.start()` currently decides "configured → arm handover +
withdraw; otherwise serve the wizard" (`setup-session.service.ts:44-71`). The
engine keeps that order but adds a journal check:

| Durable evidence                                      | Recovered state                               | Action                                                                                                                                                      |
| ----------------------------------------------------- | --------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `setupState=setup_done` + journal `succeeded`         | `succeeded/withdrawn`                         | arm handover, `withdraw()`, no wizard                                                                                                                       |
| `setupState=setup_done` + journal `applying`/`failed` | `failed` at the last phase, `gateOpened=true` | **re-arm the handover and re-enter `launching`**, then `withdraw()` only after convergence. Today the configured branch never re-runs the handover. **P1.** |
| `setupState=setup_in_progress` + journal `applying`   | `failed / SETUP_ORCHESTRATOR_RESTARTED`       | in-process provisioning was interrupted and no container is orphaned; do **not** auto-resume; `session.retry` re-runs                                         |
| `setupState=setup_in_progress` + journal `failed`     | `failed`                                      | retry                                                                                                                                                       |
| `setupState=setup_in_progress` + no journal (legacy)  | `failed`                                      | infer phase from evidence (`databaseUrl` present? tables? swarm active?) and retry                                                                          |
| `setupState=not_started` + draft journal              | `draft`                                       | restore non-secret draft; secrets absent → `SETUP_SECRETS_REQUIRED`                                                                                         |
| `setupState=not_started` + no journal                 | `idle`                                        | serve the wizard                                                                                                                                            |
| `setupState=upgrade_*`                                | `blocked`                                     | setup refuses; the upgrade flow owns the node ([11](./11-versioning-artifacts-registry.md)/[14](./14-migration-rollout.md))                                 |

The restart rule is deliberately conservative: **an apply is never silently
resumed.** Every install step is idempotent, so a retry is safe; an automatic
resume could race a half-removed container or a half-written ingress file with no
operator watching.

#### 4.2.4 Mapping the current enums

| Current                                                                                | Canonical                                                                    |
| -------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------- |
| `SetupPhase.awaiting`                                                                  | `idle` (or `failed` if the journal says a previous run failed)               |
| `SetupPhase.collecting`                                                                | `draft` if validation is not ok, `ready` if it is; gate still closed         |
| `SetupPhase.clustering`                                                                | `applying/clustering`                                                        |
| `SetupPhase.launching`                                                                 | `applying/installing` (gate open)                                            |
| `SetupPhase.provisioning`                                                              | `applying/installing` (in-process provisioning) or `applying/booting` (API provisioning) |
| `SetupPhase.handover`                                                                  | `applying/handover`                                                          |
| `SetupPhase.ready`                                                                     | `applying/verifying` (just before terminal) or `succeeded/withdrawn`         |
| `SetupPhase.failed`                                                                    | `failed`                                                                     |
| `setupStateSchema.not_started`                                                         | `idle`                                                                       |
| `setupStateSchema.awaiting_strategy` / `awaiting_credentials` / `awaiting_remote_auth` | `draft` + `awaiting` reason                                                  |
| `setupStateSchema.provisioning`                                                        | `applying`                                                                   |
| `setupStateSchema.completed`                                                           | `succeeded`                                                                  |
| `node_config.setupState=not_started`                                                   | `idle`/`draft`/`ready`/`failed` (pre-gate)                                   |
| `node_config.setupState=setup_in_progress`                                             | `applying`/`failed`                                                          |
| `node_config.setupState=setup_done`                                                    | `succeeded` (or `failed` after a post-provisioning handover failure)         |
| `node_config.setupState=upgrade_*`                                                     | `blocked` (separate axis)                                                    |
| `Phase.inactive`                                                                       | `idle`                                                                       |
| `Phase.collecting`                                                                     | `draft`/`ready`                                                              |
| `Phase.clustering`                                                                     | `applying/clustering`                                                        |
| `Phase.launching`                                                                      | `applying/installing` (gate open)                                            |
| `Phase.ready`                                                                          | `applying/booting`/`handover` (tier released)                                |
| `Phase.running`                                                                        | `succeeded`                                                                  |
| `Phase.recovering`/`failed`                                                            | `applying`/`failed`                                                          |
| `SessionPhase.idle`                                                                    | `idle`                                                                       |
| `SessionPhase.editing`                                                                 | `draft`                                                                      |
| `SessionPhase.validating`                                                              | `draft` (validation in flight)                                               |
| `SessionPhase.implementing`                                                            | `applying`                                                                   |
| `SessionPhase.completed`                                                               | `succeeded`                                                                  |
| `SessionPhase.failed`                                                                  | `failed`                                                                     |

The `SetupPhase` and `Phase` types stay as **internal projections**, not as the
wire vocabulary. `setupStateSchema` is replaced by `SetupRunStatus` +
`NodeSetupState` with a compatibility mapper for old clients during the
migration.

#### 4.2.5 Gate is a latch, not a status

Today `SetupPhase.isReady()` returns false for `failed`
(`setup-phase.service.ts:195-205`). Once the gate has opened, a later handover
failure closes it again. In compose this can hold the API at
`depends_on: setup: service_healthy` even though the API may already be running;
in swarm it makes the healthcheck lie about a resource decision that has already
been made.

The target records `gateOpenedAt` on the run and projects:

```ts
gate.open = gateOpenedAt !== null || status === 'succeeded'
```

A failed run after the gate is a **run** failure, not a permission reversal. The
operator retries; the gate stays open.

### 4.3 Apply semantics

#### 4.3.1 What `session.update` contains

```ts
interface SetupConfigurationUpdate {
    readonly revision: number // must equal current + 1
    readonly commandId: string // idempotency key for this update
    readonly patch: {
        readonly strategy?: 'local' | 'remote'
        readonly serverUrl?: string
        readonly admin?: { readonly name?: string; readonly email?: string }
        readonly database?: { readonly mode?: 'managed' | 'existing' }
        readonly swarm?: {
            readonly policy?: 'auto' | 'manager' | 'worker'
            readonly advertiseAddr?: string | null
        }
        readonly managedWeb?: 'managed' | 'api-only'
        readonly remote?: {
            readonly joinTokenReceived?: boolean
            readonly meshJoinTokenReceived?: boolean
        }
    }
    readonly secrets?: {
        readonly adminPassword?: SetupSecretInput
        readonly databaseUrl?: SetupSecretInput
        readonly joinToken?: SetupSecretInput
        readonly meshJoinToken?: SetupSecretInput
    }
}

type SetupSecretInput = SealedSecret | { readonly plaintext: string }

type SetupSecretField =
    'admin.password' | 'database.url' | 'join.token' | 'join.meshToken'

type SealedSecret =
    | { readonly alg: 'cli-prompt'; readonly field: SetupSecretField }
    | {
          readonly alg: 'x25519-hkdf-sha256-aes-256-gcm'
          readonly v: 1
          readonly keyId: string
          readonly ephemeralPublicKey: string
          readonly nonce: string
          readonly ciphertext: string
          readonly aad: {
              readonly sessionId: string
              readonly revision: number
              readonly field: SetupSecretField
              readonly commandId: string
              readonly expiresAt: number
          }
      }
```

The non-secret patch is persisted in `setup_run.configuration`. The sealed
secrets are held **in memory only** for the session/operation, never written to
SQLite, never included in a snapshot or an event. `cli-prompt` means "the CLI
already has it and will inject it at apply"; the engine then reports
`secrets.adminPassword = 'provided'` without ever seeing the value until apply.

Sealing is a hop between the browser and the CLI, not between the CLI and the
engine. The CLI unseals and forwards the plaintext over the authenticated
loopback link; the orchestrator holds it in memory only. That is what lets
`session.validate` probe the database URL before apply. In local mode, where the
UI calls the orchestrator directly, the engine receives the plaintext directly.
Either way, the snapshot and the event stream expose only
`missing`/`provided`.

#### 4.3.2 Revisions

- Monotonic integers. The snapshot returns the current `revision`.
- `session.update` requires `revision === current + 1`. A lower value is
  `REVISION_CONFLICT`; a gap is `REVISION_GAP`.
- A conflicting update does **not** overwrite anything. The response carries the
  current `revision` so the client can re-base.
- `session.validate` and `session.apply` name the revision they were computed
  against. `apply` rejects unless `validation.ok && validation.revision ===
revision`.

#### 4.3.3 When validation runs

| Moment                                       | What runs                                                                                                                        | Where                         |
| -------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------- | ----------------------------- |
| Snapshot mount                               | preflight (Docker, ports, WireGuard, memory, disk, already-installed) + capability probes (node agent, mesh)                     | engine, read-only             |
| Every `session.update`                       | shape + coherence (email, URL, min length, strategy/database/swarm combinations)                                                 | engine, synchronous           |
| `session.validate` (debounced by the client) | node-dependent: DB probe, managed-vs-explicit conflict, join-token shape, mesh reachability, fleet version, capabilities         | engine, async with a deadline |
| `session.apply`                              | **all of the above again**, plus claim, gate-not-already-open, `setupState` not `setup_done`, version compatibility              | engine, authoritative         |
| Before opening the gate                      | the checks whose failure would make an install unusable (DB unreachable, no Docker, no WireGuard when required, `create+worker`) | engine                        |

The UI may show a field hint before the engine answers; it must not enable Apply
from its own rule. The engine's `validation.ok` is the only enablement.

#### 4.3.4 When the gate opens

`session.apply` starts the run after the guards in row 6 of §4.2.2, but the gate
opens when the run enters `installing` — the `SetupPhase.launching` projection —
not at `update`, not at `validate`, and not when the first page renders.

- **Compose/dev:** the gate opens immediately after persistence (`launching`),
  because compose owns the API.
- **Swarm:** the gate opens when `ClusterOrchestratorService` reports the engine
  active (`launching`), because the API's supervisors schedule onto that swarm.
- **Restart:** a `setup_done` node opens the gate from the persisted row, without
  a wizard.

#### 4.3.5 Idempotency

| Operation                                        | Idempotent?     | Key                                                                                      |
| ------------------------------------------------ | --------------- | ---------------------------------------------------------------------------------------- |
| `session.snapshot`, `preflight`, `probeDatabase` | yes (read-only) | —                                                                                        |
| `session.update`                                 | yes             | `commandId` + `revision`; a replay returns the accepted revision                         |
| `session.validate`                               | yes             | `revision`                                                                               |
| `session.apply`                                  | yes             | `operationId` + `revision`; a replay returns the same operation                          |
| `session.retry`                                  | yes             | `operationId`; a retry while `applying` returns 409                                      |
| `session.cancel`                                 | yes             | returns `cancelled` if already cancelled                                                 |
| `markProvisioned`                                | yes             | sets the fields if absent; never overwrites a newer URL with null                        |
| `ensureDatabase`                                 | yes             | derived password from the platform secret ring (`setup-gate.service.ts:391-419`)         |
| `ensure_empty` / migrations / seed               | yes             | `install.ts:134-246`; existing admin is reused, never promoted                           |
| `found/join swarm`                               | yes             | `SwarmBootstrapService.bootstrap` converges (`swarm-bootstrap.service.ts:24-27, 51-112`) |
| ingress writes                                   | yes             | atomic overwrite of `dynamic-api.yml` / `dynamic-setup.yml`                              |
| `withdraw`                                       | yes             | rewrite, never delete                                                                    |

#### 4.3.6 What cannot be undone

- **Opening the gate.** The API may start. Closing it is not a cancel; it is a
  node reset.
- **`docker swarm init`.** A node cannot un-init without destroying Raft state.
  A wrong "found" on a node that should have joined is a host-level repair.
- **Database creation / volume.** `ensureDatabase` creates a Postgres service and
  volume; dropping it is an operator action, not a setup cancel.
- **Migrations.** There are no down migrations. A failed migration is resumed,
  not rolled back.
- **The first administrator.** Created once; deleting it later is a product
  action.
- **`setup_done`.** Cleared only by `deployer reset --purge` (operator
  confirmation) — never by the setup API.
- **The strategy/database/swarm choice after the gate.** `session.update` returns
  `SETUP_PHASE_IMMUTABLE` until the run is terminal.

### 4.4 Local vs remote flows

#### 4.4.1 Entry points

| Flow                                        | Canonical entry point                                                                                                                                                                                      | Existing collaborator                                             |
| ------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------- |
| Local founding (in-process provisioning)    | `SetupRunService.apply({strategy:'local'})` → `SetupGateService.open(input)` → `ClusterOrchestratorService.start({kind:'found'})` → `HandoverOrchestratorService.execute()` → `InstallJobService.runLocalProvisioning(...)` | `setup-install/install-job/install-job.service.ts:347-430`        |
| Local founding (legacy API executor)        | `SetupRunService.apply` → gate → handover → `deliverTrigger` → BFF `InitializationService.triggerInitialize` → `LocalInitializationService.initialize`                                                     | `shared/.../local-initialization.service.ts:860-1239`             |
| Local database provisioned by the platform  | `InstallJobService.ensureDatabase(password)` → `SetupGateService.adoptProvisionedDatabase(url)` → `InstallJobService.runLocalProvisioning(...)`                                                            | `install-job.service.ts:231-249`; `setup-gate.service.ts:421-426` |
| Remote join (fleet grant)                   | `SetupRunService.apply({strategy:'remote'})` → gate → `RemoteEnrollmentService.enroll(input)` (BFF) → orchestrator persists the returned facts + `SwarmBootstrapService.bootstrap({kind:'join'})`          | `shared/.../remote-initialization.service.ts:304-593`             |
| Remote join (wizard supplies token + addrs) | `SetupGateService.entryModeFrom` returns `{kind:'join'}` → `ClusterOrchestratorService.start` → `SwarmBootstrapService.bootstrap`                                                                          | `setup-gate.service.ts:318-348`                                   |
| Compose dev, no swarm                       | gate opens directly; no cluster step                                                                                                                                                                       | `setup-gate.service.ts:233-271`                                   |
| Managed web                                 | engine records the choice; in-process provisioning writes `platform_db.app_config.managed_web_app.enabled`; handover waits for `web.<host>` only when enabled                                              | `handover-orchestrator.service.ts:542-609`                        |

#### 4.4.2 Database provisioning choices

| Choice                                     | Who resolves                                                                                                         | Persisted                                                   | Supervision                  |
| ------------------------------------------ | -------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------- | ---------------------------- |
| `managed` (operator asks the platform)     | `InstallJobService.ensureDatabase` (swarm) or `LocalInitializationService.provisionDockerDatabase` (compose, legacy) | `databaseUrl=<provisioned>`, `databaseProvisioning='local'` | global-db supervisor owns it |
| `existing` (operator URL)                  | `resolveInstallDatabaseUrl` / `resolveSetupDatabaseUrl`; probe first                                                 | `databaseUrl=<operator>`, `databaseProvisioning='external'` | never supervised             |
| deployment-managed (`MANAGED_GLOBAL_DB_*`) | `resolveManagedGlobalDbUrl` wins; a different operator URL is refused                                                | `databaseProvisioning='external'`                           | deployment owns it           |
| fleet (remote join)                        | the fleet's enrollment result                                                                                        | `databaseProvisioning='external'`                           | the founding fleet owns it   |

The precedence rule is load-bearing and must not be re-derived in the UI:
`managed > explicit` when managed is enabled, and a different explicit URL is a
**validation error**, not a silent override (`local-initialization.service.ts:1260-1289`;
`setup-install/install-job/install-job.payload.ts:69-89`).

#### 4.4.3 Swarm modes

| Mode                               | Choice           | Persisted before converge                                                          | Engine action                                                                       |
| ---------------------------------- | ---------------- | ---------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------- |
| `create` + `auto`/`manager`        | local founding   | `swarmConfig={mode:'create', policy, advertiseAddr, joinToken:null, joinAddrs:[]}` | `SwarmBootstrapService.bootstrap({kind:'found'})` + `SwarmParticipation.converge()` |
| `join` + `worker`/`auto`/`manager` | remote join      | `swarmConfig={mode:'join', policy, joinToken, joinAddrs}`                          | `bootstrap({kind:'join'})`                                                          |
| `create` + `worker`                | **impossible**   | —                                                                                  | rejected by `swarmParticipationIssues` (`swarm-config.schema.ts:48-69`)             |
| no swarm / compose dev             | `SETUP_MODE=dev` | no `swarmConfig`                                                                   | engine untouched                                                                    |

The current gate does not write `swarmConfig`; it founds from the transient
payload and relies on the API to write the row later. That is why a restart
between gate and API founds a new swarm for a node that was supposed to join
(`setup-gate.service.ts:318-348`). The engine must persist the full participation
before converging and must read it on restart.

#### 4.4.4 Managed web

`managedWeb` is a deployment-shape choice:
`managed` spawns the platform dashboard; `api-only` serves the API console.
The contract says it is persisted to `app_config.managed_web_app.enabled`
(`entities/setup/index.ts:92-113`), but no setup code writes it. The target:

1. `SetupConfigurationService` records the choice in the run.
2. In-process provisioning writes the `app_config` key in `platform_db` in the
   same transaction as the admin seed (it already has the migrated DB).
3. The legacy API path writes it through `PlatformConfigService` after
   migrations.
4. The handover waits for `web.<host>` only when the choice is `managed` or the
   deployment declares `DEPLOYER_WEB_TARGET` (`handover-orchestrator.service.ts:575-584`).

For a **remote join**, the dashboard is a cluster-wide swarm service; a joining
node must not spawn a second one. The recommendation is to force `api-only` for
remote joins unless the fleet explicitly delegates a dashboard to that node
(open question §13).

### 4.5 Where the session lives, and how replay works

Report [`09-orchestrator-session-api.md`](./09-orchestrator-session-api.md) owns
the host and lifecycle of the local HTTP/SSE surface; this report owns the state
it serves and the decisions behind it. The table below is the ownership boundary.

| State                                                                  | Lives in                    | Lifetime                                                                                             | Persistence                                                                                           |
| ---------------------------------------------------------------------- | --------------------------- | ---------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------- |
| Setup **run** (status, phase, revision, operation, steps, error)       | orchestrator process        | across browser/CLI/relay disconnects; reset by an orchestrator restart (then reconciled to `failed`) | `setup_run` + `setup_run_step` rows in the local SQLite, plus a bounded in-memory event/log buffer    |
| Setup **draft** (non-secret configuration)                             | orchestrator process        | until apply/cancel; restored after restart                                                           | `setup_run.configuration` JSON                                                                        |
| Secrets                                                                | orchestrator process memory | one operation                                                                                        | never persisted; `SECRETS_REQUIRED` after a restart                                                   |
| **Transport session** (pairing, tunnel, command dedupe, last sequence) | CLI process                 | CLI lifetime; reconnectable                                                                          | file/Keychain (tunnel credential); memory (sequence)                                                  |
| **Relay session** (session id, pairing state, tunnel)                  | relay                       | idle TTL + absolute max                                                                              | relay store; bounded frame buffer                                                                     |
| Provisioning run                                                       | orchestrator process (in-process) | one operation                                                                                   | `setup_run` journal and timeline; no container or image                                              |

**Replay protocol.** `session.snapshot` returns the current state and `sequence`.
`session.events({ afterSequence })` returns an event iterator whose **first
event is always a `snapshot`**, followed by deltas with `seq > afterSequence`.
If `afterSequence` is older than the buffer, the snapshot carries
`reset: true` and the client replaces its step list instead of appending. This is
the same algorithm as `WizardStreamService.orchestratedStream`'s
count/snapshot/tail (`wizard-stream.service.ts:244-302`), expressed in the
contract rather than in a hand-written SSE reader.

Disconnect matrix:

| Disconnect                | What continues                      | What the client does                                                                                                                                                        |
| ------------------------- | ----------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Browser refresh / WS drop | the run; the relay session          | `session.snapshot` first; then `session.events` from the snapshot's `sequence`                                                                                              |
| Browser closes            | the run; the CLI tunnel             | nothing; on return, snapshot                                                                                                                                                |
| CLI loses the relay       | the run (it is in the orchestrator) | CLI reconnects outbound with the same tunnel credential and session id; re-calls `session.events` from its last `seq`                                                       |
| Relay loses frames        | the run                             | the browser's snapshot + `afterSequence` re-syncs; a gap yields `reset: true`                                                                                               |
| CLI process dies          | the run (orchestrator side)         | a new `deployer start` reads `session.snapshot`, finds the active/failed run, and attaches; it does not start a second apply                                                |
| Orchestrator restarts     | in-process provisioning is interrupted | on boot, `SetupRunService.reconcile()` marks an `applying` journal `failed / SETUP_ORCHESTRATOR_RESTARTED`; no install container is scheduled; `session.retry` re-runs       |
| Node reboots mid-apply    | nothing                             | same as orchestrator restart; `deployer status` reports configured/degraded, never "install in progress" forever                                                            |

### 4.6 What moves out of `apps/setup`, and what stays

`apps/setup` becomes a presentation artifact: a static/SSR view that renders
`SetupSnapshot` and sends `session.*` commands. It holds no state, no proxy, no
Docker socket, no `node_config`, no ingress volume — the rule in
`apps/setup/AGENTS.md` is finally structural, not aspirational.

| Concern                      | Today                                                                                                       | Target                                                                                                                         |
| ---------------------------- | ----------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------ |
| `getState` / `getNodeStatus` | `src/lib/setup/orpc.ts` calls the setup proxy; the proxy forwards to the orchestrator's `wizard.controller` | delete; `session.snapshot` from the typed client                                                                               |
| Preflight                    | forwarded to the orchestrator's `getPreflight`                                                              | `session.preflight`                                                                                                            |
| Trigger                      | `src/lib/setup/machine.ts:192-226` builds the payload; `sessionStorage` draft; POST                         | `session.apply`; the engine builds nothing from the UI                                                                         |
| Validation                   | `src/lib/setup/validation.ts:20-70`; `machine.ts:86-129`                                                    | engine-owned; UI keeps only hint formatting (or imports the same pure predicates)                                              |
| Step order / completion      | `tasks.ts:69-91, 201-226`; `surface.ts:53-63`                                                               | `snapshot.steps` + `snapshot.status`; `tasks.ts` becomes a pure renderer of events, no `SETUP_OWNED_STEP_IDS` retirement logic |
| SSE parsing                  | `src/lib/setup/sse.ts`; `wizard-stream.service.ts:419-439`                                                  | deleted; oRPC event iterator client                                                                                            |
| Claim                        | `src/proxy.ts`, `src/lib/server/claim.ts`, `src/lib/setup/claim.ts`                                         | CLI pairing + local session token; the setup container's claim is transitional only                                            |
| Post-setup hints             | `complete.ts` localStorage flag                                                                             | keep (dashboard concern), not a setup decision                                                                                 |
| Progress view                | `src/components/setup/progress.tsx`, `steps.tsx`                                                            | keep; render `snapshot.steps` and `snapshot.capabilities`                                                                      |
| Done screen                  | `status-screens.tsx`                                                                                        | keep; render `snapshot.destination`                                                                                            |
| Verification                 | `src/lib/setup/verification.ts` (browser probe)                                                             | server verdict from `snapshot`; browser probe becomes advisory (§4.6, §9)                                                      |

Stays in `apps/setup`:

- the React components, tokens, layout, accessibility;
- a pure **page** reducer for Back/Next within the form (`machine.ts` reduced to
  navigation; `StepId` is a page id, not an engine step id);
- a non-secret draft (`draft.ts`) for reload convenience, explicitly marked
  "not applied";
- `tasks.ts` as a pure projection of stream events for rendering;
- the done/status screens and post-setup hint flag.

Moves out (already in the orchestrator, now reached through the contract):

- state, preflight judgement, validation, persistence, gate, cluster, install,
  handover, verification, withdrawal, claim verification, phase, stream.

### 4.7 Order of operations

The exact order, with the owner of each step. This is the answer to
"version check, preflight, claim, account creation, migrations, first admin,
handover, withdrawal".

| #   | Step                                                                               | Owner                                                                                         | Precondition / note                                                                                                                                                                                          |
| --- | ---------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| 0   | CLI resolves deployment version, UI artifact version, protocol version; negotiates | CLI ([11](./11-versioning-artifacts-registry.md)/[06](./06-configurator-protocol.md))         | Before a session exists. Three versions, never collapsed.                                                                                                                                                    |
| 1   | Create session, print pairing URL/code, pair browser                               | CLI + relay                                                                                   | Single-use, short TTL, rate-limited.                                                                                                                                                                         |
| 2   | Authenticate the CLI to the orchestrator (claim or CLI bridge token)               | CLI → engine                                                                                  | The claim is CLI-generated per run; the bridge token is per-process, 0600. The engine `3100` is internal; the bridge uses `DEPLOYER_SESSION_BIND`.                                                           |
| 3   | `session.snapshot`                                                                 | engine                                                                                        | Read-only; answers `idle`/`draft`/`failed` from `node_config` + journal.                                                                                                                                     |
| 4   | `session.preflight`                                                                | engine                                                                                        | Docker, ports, WireGuard, memory, disk, already-installed, node agent, DB probe if a URL is present. Read-only.                                                                                              |
| 5   | `session.update` / `session.validate`                                              | engine                                                                                        | Shape first, then node-dependent facts. Rejects stale revisions.                                                                                                                                             |
| 6   | `session.apply`                                                                    | engine                                                                                        | Final validation + claim + `!setup_done`; persists **all** choices; `setupState=setup_in_progress`; starts the run. **Irreversible point.** The gate opens at `installing` (`launching`, next row).          |
| 7   | Found/join swarm; open the gate                                                    | engine (`ClusterOrchestratorService`/`SwarmBootstrapService`)                                 | Before the DB when the DB is a swarm service. The gate opens when the cluster is active (`installing`/`launching`); compose skips this and opens the gate immediately.                                       |
| 8   | Resolve/provision database                                                         | engine (`InstallJobService.ensureDatabase` / `PostgresProvisioner`)                           | Persist the URL **before** migrations so a retry reuses it.                                                                                                                                                  |
| 9   | Converge split service DBs                                                         | in-process provisioning                                                                       | `ServiceDatabaseProvisioner` creates roles/databases idempotently; five split service DBs plus mandatory `platform_db`.                                                                                        |
| 10  | Migrations                                                                         | in-process provisioning                                                                       | Global ops baseline and split service migrations under the bootstrap advisory lock; resume from the Drizzle journal.                                                                                           |
| 11  | First administrator                                                                | in-process provisioning                                                                       | `seed_initial_data` into `identity_db`; idempotent by email; never promote an existing account.                                                                                                              |
| 12  | Managed-web flag                                                                   | in-process provisioning (target)                                                              | `platform_db.app_config.managed_web_app.enabled`; one transaction with the seed.                                                                                                                              |
| 13  | `markProvisioned`                                                                  | engine (`SetupCompletionService`)                                                             | Writes `setupState=setup_done`, `configuredAt`, `databaseUrl`, `databaseProvisioning`, `strategy`, `swarmConfig`. The managed-web choice is already in `app_config` (step 12). No `configuredAt` today — P0. |
| 14  | Release the tier                                                                   | engine (`OrchestratorService.handover`)                                                       | Phase `launching`/`ready`; swarm schedules the API, compose starts it.                                                                                                                                       |
| 15  | API boot/provision                                                                 | tier + orchestrator boot pipeline                                                             | Restart path migrations, supervisors, readiness. Remote enrollment (if delegated) happens here.                                                                                                              |
| 16  | Handover                                                                           | engine (`HandoverOrchestratorService` + `IngressHandoverService` + `BootstrapIngressService`) | Point `api.<host>`, wait `/health/ready`, release entry port, promote ingress, verify, wait web if requested, rewrite `setup.<host>`.                                                                        |
| 17  | Verify                                                                             | engine                                                                                        | Server-side ingress probes are authoritative; the browser probe is advisory.                                                                                                                                 |
| 18  | Terminal `succeeded`                                                               | engine                                                                                        | Emit `completed` only now; withdraw; the setup container exits 0 / the CLI stops the local UI.                                                                                                               |
| 19  | Post-setup                                                                         | BFF/dashboard                                                                                 | Destination, hints, verification stream for the console. Not a setup decision.                                                                                                                               |

### 4.8 How the new engine composes the existing services

Do **not** rewrite the proven gate/cluster/handover. Wrap them.

```text
SetupRunService (new; owns status/phase/journal/operation)
  ├─ SetupConfigurationService (new; draft, revisions, issues)
  ├─ SetupValidationService (new; pure rules from @deployer/orchestrator/setup)
  ├─ SetupSnapshotService (new; projection)
  ├─ SetupEventsService (new; wraps OrchestrationStreamService + upstream)
  ├─ SetupPreflightService (existing; pure preflight)
  ├─ SetupGateService (existing; persist + gate)
  ├─ ClusterOrchestratorService (existing; found/join)
  ├─ InstallJobService (existing; canonical in-process local provisioning)
  ├─ HandoverOrchestratorService (existing; readiness + ingress)
  ├─ BootstrapIngressService (existing; entry port)
  ├─ IngressHandoverService (existing; route files)
  ├─ SetupCompletionService (existing; but `markProvisioned`, full row)
  └─ MeshOnboardingService (existing; pre-platform mesh)
```

`SetupRunService` is the **only** caller of these collaborators' start methods
from the contract; they remain independently testable. `SetupGateService` keeps
its single-writer rule and its in-memory secret payload; it no longer decides
"done" — it persists and opens.

### 4.9 Trade-offs

| Decision                                         | Cost                                                                                       | Why it is worth it                                                                                                                  |
| ------------------------------------------------ | ------------------------------------------------------------------------------------------ | ----------------------------------------------------------------------------------------------------------------------------------- |
| The orchestrator owns the decision, not the CLI  | The CLI cannot work with a node whose orchestrator is down; the CLI is not a second engine | One authority; the CLI can be replaced/upgraded without changing setup semantics; no split-brain.                                   |
| A durable `setup_run` journal                    | More SQLite writes and a migration                                                         | Restart honesty; replay after a CLI/relay disconnect; no "applying forever".                                                        |
| No cancel after the gate                         | The operator cannot abort a bad apply                                                      | Migrations, swarm init and the first admin are not safely reversible; a cancel would leave a half-built node.                       |
| In-process provisioning is canonical             | The orchestrator holds the DB client and admin password transiently in memory              | One engine, no extra image/container/job protocol; secrets are redacted and never persisted.                                        |
| `setup_done` = provisioned, not converged        | Two states to explain (`configured` vs `succeeded`)                                        | A failed handover is retryable without re-installing; `deployer status` can say "configured but degraded".                          |
| The browser probe is advisory                    | A browser that cannot reach the platform still sees "done"                                 | A CLI-only install has no browser; the engine's server-side probe is the only universal fact. The UI shows the warning and the URL. |
| The relay forwards typed oRPC, not custom frames | The relay must know the contract router (but not its business meaning)                     | One protocol; no bespoke parser; the relay remains version-neutral and cannot execute anything.                                     |

---

## 5. Contracts and schemas

### 5.1 Snapshot TypeScript schema

Put this in
`packages/contracts/entities/src/entities/setup/run.schema.ts` (new), and import
the preflight/destination/verification schemas from the same package (the
preflight schema moves there from the BFF, §5.6). The UI and CLI both import it;
neither defines its own.

```ts
import z from 'zod/v4'

export const setupRunStatusSchema = z.enum([
    'idle',
    'draft',
    'ready',
    'applying',
    'succeeded',
    'failed',
    'cancelled',
])

export const setupRunPhaseSchema = z.enum([
    'preflight',
    'clustering',
    'installing',
    'booting',
    'handover',
    'verifying',
    'withdrawn',
])

export const setupIssueSchema = z.object({
    path: z.array(z.string()),
    code: z.string().min(1),
    message: z.string().min(1),
    severity: z.enum(['error', 'warning']),
    fix: z.string().optional(),
})

export const setupRunErrorSchema = z.object({
    code: z.string().min(1),
    message: z.string().min(1),
    phase: setupRunPhaseSchema.nullable(),
    stepId: setupStepIdSchema.nullable(),
    retryable: z.boolean(),
    details: z.record(z.string(), z.json()).optional(),
})

export const setupConfigurationViewSchema = z.object({
    strategy: setupBootstrapStrategySchema.nullable(),
    serverUrl: z.string().nullable(),
    admin: z.object({
        name: z.string().nullable(),
        email: z.string().nullable(),
    }),
    database: z.object({
        mode: z.enum(['managed', 'existing']).nullable(),
        host: z.string().nullable(),
        database: z.string().nullable(),
    }),
    swarm: z.object({
        policy: z.enum(['auto', 'manager', 'worker']).nullable(),
        advertiseAddr: z.string().nullable(),
    }),
    managedWeb: z.enum(['managed', 'api-only']).nullable(),
    secrets: z.object({
        adminPassword: z.enum(['missing', 'provided']),
        databaseUrl: z.enum(['missing', 'provided']),
        joinToken: z.enum(['missing', 'provided']),
    }),
})

export const setupValidationViewSchema = z.object({
    revision: z.number().int().nonnegative(),
    ok: z.boolean(),
    checkedAt: z.string().datetime().nullable(),
    issues: z.array(setupIssueSchema),
})

export const setupCapabilitiesSchema = z.object({
    strategies: z.object({
        local: z.object({
            available: z.boolean(),
            blockers: z.array(setupIssueSchema),
            databaseModes: z.array(z.enum(['managed', 'existing'])),
            swarmPolicies: z.array(z.enum(['auto', 'manager'])),
        }),
        remote: z.object({
            available: z.boolean(),
            blockers: z.array(setupIssueSchema),
            requiresNodeAgent: z.boolean(),
            versionCompatibility: z.enum(['ok', 'node-behind', 'node-ahead']),
        }),
    }),
    managedWeb: z.object({
        available: z.boolean(),
        choices: z.array(z.enum(['managed', 'api-only'])),
        default: z.enum(['managed', 'api-only']),
    }),
    canApply: z.boolean(),
    canRetry: z.boolean(),
    canCancel: z.boolean(),
})

export const setupProgressSchema = z.object({
    percent: z.number().int().min(0).max(100),
    completed: z.number().int().nonnegative(),
    total: z.number().int().nonnegative(),
})

export const setupSnapshotSchema = z.object({
    protocolVersion: z.number().int().positive(),
    runId: z.string().nullable(),
    revision: z.number().int().nonnegative(),
    sequence: z.number().int().nonnegative(),

    status: setupRunStatusSchema,
    phase: setupRunPhaseSchema.nullable(),
    detail: z.string(),

    strategy: setupBootstrapStrategySchema.nullable(),
    configuration: setupConfigurationViewSchema,
    validation: setupValidationViewSchema,
    preflight: setupPreflightReportSchema,
    capabilities: setupCapabilitiesSchema,
    progress: setupProgressSchema,
    steps: z.array(setupStreamStepStateSchema),

    operation: z
        .object({
            operationId: z.string(),
            revision: z.number().int().nonnegative(),
            attempt: z.number().int().positive(),
            startedAt: z.string().datetime(),
        })
        .nullable(),

    gate: z.object({
        open: z.boolean(),
        openedAt: z.string().datetime().nullable(),
        waitFor: z.array(z.string()),
    }),

    error: setupRunErrorSchema.nullable(),
    issues: z.array(setupIssueSchema),

    destination: setupPostSetupDestinationSchema.nullable(),
    node: z.object({
        nodeId: z.uuid().nullable(),
        configured: z.boolean(),
        hasUsers: z.boolean(),
        setupState: z.enum([
            'not_started',
            'setup_in_progress',
            'setup_done',
            'upgrade_pending',
            'upgrade_in_progress',
            'upgrade_failed',
        ]),
    }),
    versions: z.object({
        deployer: z.string(),
        api: z.string().nullable(),
        ui: z.string().nullable(),
        protocol: z.number().int(),
        compatibility: z.enum(['ok', 'upgrade-required', 'blocked']),
    }),
    managedWeb: z.object({
        choice: z.enum(['managed', 'api-only']).nullable(),
        effective: z.boolean().nullable(),
        source: z.enum(['setup', 'env', 'app_config', 'unknown']),
    }),
    database: z.object({
        mode: z.enum(['managed', 'existing', 'fleet']).nullable(),
        host: z.string().nullable(),
        database: z.string().nullable(),
        provisioned: z.boolean(),
        supervised: z.boolean(),
    }),
    swarm: z.object({
        mode: z.enum(['create', 'join']).nullable(),
        policy: z.enum(['auto', 'manager', 'worker']).nullable(),
        role: z.enum(['manager', 'worker', 'none']).nullable(),
        nodes: z.number().int().nonnegative().nullable(),
        managers: z.number().int().nonnegative().nullable(),
        state: z.enum(['active', 'inactive', 'pending', 'locked', 'unknown']),
    }),

    startedAt: z.string().datetime().nullable(),
    completedAt: z.string().datetime().nullable(),
    updatedAt: z.string().datetime(),
})
```

Design notes:

- `configuration` is the **redacted view**. A secret is `provided`/`missing`,
  never a value. `database.host`/`database.database` are parsed from the URL with
  credentials removed (`draft.ts:84-100` already does this).
- `steps` reuses `setupStreamStepStateSchema` (`entities/setup/index.ts:215-226`)
  so there is one step shape on both the snapshot and the stream.
- `destination` is `null` until `succeeded`; then it is the
  `setupPostSetupDestinationSchema` the BFF already owns.
- `versions.compatibility` is the answer to "can this node run setup?"; it is not
  a UI guess.
- The wire uses ISO strings for every timestamp. The current
  `setupPreflightReportSchema.checkedAt` is `z.date()` (`preflight.schema.ts:51`)
  and `setupStateSnapshotSchema.completedAt` is `z.date()`
  (`entities/setup/index.ts:86`); both are normalized to `z.string().datetime()`
  in the new schemas. The server may keep `Date` internally and map at the
  boundary.

### 5.2 Configuration update and validation schemas

```ts
export const setupSecretFieldSchema = z.enum([
    'admin.password',
    'database.url',
    'join.token',
    'join.meshToken',
])

export const sealedSecretSchema = z.discriminatedUnion('alg', [
    z.object({
        alg: z.literal('cli-prompt'),
        field: setupSecretFieldSchema,
    }),
    z.object({
        alg: z.literal('x25519-hkdf-sha256-aes-256-gcm'),
        v: z.literal(1),
        keyId: z.string().min(1),
        ephemeralPublicKey: z.string().min(1),
        nonce: z.string().min(1),
        ciphertext: z.string().min(1),
        aad: z.object({
            sessionId: z.string().min(1),
            revision: z.number().int().nonnegative(),
            field: setupSecretFieldSchema,
            commandId: z.string().min(1),
            expiresAt: z.number().int(),
        }),
    }),
])

// The crypto path is the repo's X25519 + HKDF-SHA256 + AES-256-GCM
// (`packages/effect/infra/src/crypto/x25519.ts`,
// `apps/api/shared/src/core/modules/secrets/sealed-box.ts`); no libsodium box,
// no `age` (report 13 §4.5.3).
//
// `plaintext` is accepted only on the authenticated loopback engine contract.
// The relay router uses `sealedSecretSchema` alone, so plaintext cannot cross it.
export const setupSecretInputSchema = z.union([
    sealedSecretSchema,
    z.object({ plaintext: z.string().min(1) }),
])

export const setupConfigurationUpdateSchema = z.object({
    revision: z.number().int().nonnegative(),
    commandId: z.string().min(1),
    patch: z.object({
        strategy: setupBootstrapStrategySchema.optional(),
        serverUrl: z.url().optional(),
        admin: z
            .object({
                name: z.string().min(1).optional(),
                email: z.email().optional(),
            })
            .optional(),
        database: z
            .object({
                mode: z.enum(['managed', 'existing']).optional(),
            })
            .optional(),
        swarm: z
            .object({
                policy: z.enum(['auto', 'manager', 'worker']).optional(),
                advertiseAddr: z.string().trim().nullable().optional(),
            })
            .optional(),
        managedWeb: z.enum(['managed', 'api-only']).optional(),
        remote: z
            .object({
                joinTokenReceived: z.boolean().optional(),
                meshJoinTokenReceived: z.boolean().optional(),
            })
            .optional(),
    }),
    secrets: z
        .object({
            adminPassword: setupSecretInputSchema.optional(),
            databaseUrl: setupSecretInputSchema.optional(),
            joinToken: setupSecretInputSchema.optional(),
            meshJoinToken: setupSecretInputSchema.optional(),
        })
        .optional(),
})

export const setupApplySchema = z.object({
    revision: z.number().int().nonnegative(),
    operationId: z.string().min(1),
    // A retry may re-send the same operationId; a new apply uses a new one.
    retry: z.boolean().optional(),
})
```

The engine stores `commandId` → `revision` for a bounded window (e.g. the last
100 commands) so a transport replay is a no-op. It never stores sealed secrets.

### 5.3 Event schema (reuse, don't duplicate)

The existing `setupStreamEventSchema` (`entities/setup/index.ts:323-342`) is the
event type. Add the fields the contract needs, rather than a second event type:

```ts
// v2 additions
{
    runId: z.string(),
    seq: z.number().int().nonnegative(),   // existing
    ts: z.string().datetime(),             // existing
    revision: z.number().int().nonnegative(),
}
```

`session.events` input:

```ts
export const setupEventsInputSchema = z.object({
    afterSequence: z.number().int().nonnegative().optional(),
})
```

The first event is always `{ type: 'snapshot', ... }`; if the requested
`afterSequence` is older than the buffer, the snapshot carries `reset: true`.
`heartbeat` remains an event type for liveness. Terminal events are `completed`
or `error`; a client must treat the run's `status` in the snapshot as
authoritative if a terminal is missed.

### 5.4 The oRPC contract

```ts
// packages/contracts/setup/modules/session/index.ts
import { oc } from '@orpc/contract'
import { openapi } from '@orpc/openapi'
import z from 'zod/v4'
import { standard, standardDomainErrorContracts } from '@deployer/orpc-utils'
import {
    setupSnapshotSchema,
    setupConfigurationUpdateSchema,
    setupApplySchema,
    setupValidationViewSchema,
    setupPreflightReportSchema,
    setupProbeDbInputSchema,
    setupProbeDbResultSchema,
    setupStreamEventSchema,
    setupEventsInputSchema,
    setupPostSetupDestinationSchema,
} from '@deployer/contracts-entities'

// `standard.zod` clones an entity schema's fields. These procedures override the
// input/output; the anchor only supplies the operation builder.
const snapshotOps = standard.zod(setupSnapshotSchema, 'setupSessionSnapshot')
const updateOps = standard.zod(setupSnapshotSchema, 'setupSessionUpdate')
const validateOps = standard.zod(
    setupValidationViewSchema,
    'setupSessionValidate'
)
const applyOps = standard.zod(setupSnapshotSchema, 'setupSessionApply')
const retryOps = standard.zod(setupSnapshotSchema, 'setupSessionRetry')
const cancelOps = standard.zod(setupSnapshotSchema, 'setupSessionCancel')
const eventOps = standard.zod(setupSnapshotSchema, 'setupSessionEvents')
const preflightOps = standard.zod(
    setupPreflightReportSchema,
    'setupSessionPreflight'
)
const probeOps = standard.zod(setupProbeDbResultSchema, 'setupSessionProbeDb')
const destinationOps = standard.zod(
    setupPostSetupDestinationSchema,
    'setupSessionDestination'
)

export const setupSessionContract = oc
    .meta(openapi({ tags: ['SetupSession'], prefix: '/setup/session' }))
    .router({
        session: {
            snapshot: snapshotOps
                .list()
                .path('/snapshot')
                .input(z.object({}))
                .output(setupSnapshotSchema)
                .errors((e) => [...standardDomainErrorContracts(e)])
                .build(),

            update: updateOps
                .create()
                .path('/update')
                .input(setupConfigurationUpdateSchema)
                .output(setupSnapshotSchema)
                .errors((e) => [...standardDomainErrorContracts(e)])
                .build(),

            validate: validateOps
                .create()
                .path('/validate')
                .input(z.object({ revision: z.number().int().nonnegative() }))
                .output(setupValidationViewSchema)
                .errors((e) => [...standardDomainErrorContracts(e)])
                .build(),

            apply: applyOps
                .create()
                .path('/apply')
                .input(setupApplySchema)
                .output(setupSnapshotSchema)
                .errors((e) => [...standardDomainErrorContracts(e)])
                .build(),

            retry: retryOps
                .create()
                .path('/retry')
                .input(z.object({ operationId: z.string().min(1) }))
                .output(setupSnapshotSchema)
                .errors((e) => [...standardDomainErrorContracts(e)])
                .build(),

            cancel: cancelOps
                .create()
                .path('/cancel')
                .input(z.object({ operationId: z.string().min(1) }))
                .output(setupSnapshotSchema)
                .errors((e) => [...standardDomainErrorContracts(e)])
                .build(),

            // The server returns an Effect Stream; `procedure(...).effect(...)`
            // converts it with `Stream.toAsyncIterableEffect`. The wire is an oRPC
            // event iterator (SSE over HTTP); the browser/CLI choose the plugin.
            events: eventOps
                .list()
                .path('/events')
                .input(setupEventsInputSchema)
                .output((b) => b.streamed(setupStreamEventSchema))
                .errors((e) => [...standardDomainErrorContracts(e)])
                .build(),

            preflight: preflightOps
                .list()
                .path('/preflight')
                .input(z.object({}))
                .output(setupPreflightReportSchema)
                .errors((e) => [...standardDomainErrorContracts(e)])
                .build(),

            probeDatabase: probeOps
                .create()
                .path('/probe-database')
                .input(setupProbeDbInputSchema)
                .output(setupProbeDbResultSchema)
                .errors((e) => [...standardDomainErrorContracts(e)])
                .build(),

            destination: destinationOps
                .list()
                .path('/destination')
                .input(z.object({}))
                .output(setupPostSetupDestinationSchema)
                .errors((e) => [...standardDomainErrorContracts(e)])
                .build(),
        },

        // `mesh` is a sibling router (or a separate `setupMeshContract`) that
        // reuses `setupMeshStatusSchema`, `setupMeshJoinInputSchema`/`ResultSchema`,
        // and `setupMeshTokenInputSchema`/`ResultSchema`. Omitted for brevity.
        mesh: {},
    })
```

Notes:

- The paths above are illustrative; report 09 §4.4 is the canonical endpoint
  list (`/setup/session/*`).
- `session.events` compiles to an oRPC event iterator, which is SSE over HTTP.
  `.streamed(...)` is the Effect-`Stream` builder; `eventIterator(...)` is the raw
  wire primitive and is equivalent. Choose `.streamed` on the server so the
  handler returns a `Stream`; the browser installs `ObservableLinkPlugin`, the CLI
  installs `StreamLinkPlugin`, and both see the same events. Do not write a second
  SSE parser.
- The `mesh` sub-router is a convenience; it can be a separate
  `meshOnboardingContract` if the team prefers one router per resource. It must
  reuse the existing `setupMesh*` schemas.
- The contract has no `getState`/`getNodeStatus`/`getInitializeStream` aliases.
  Those are the old surface and are deleted, not wrapped.

### 5.5 Error codes

| Code                           | Kind                 | Meaning                                                       |
| ------------------------------ | -------------------- | ------------------------------------------------------------- |
| `SETUP_ALREADY_COMPLETE`       | `conflict`           | `setupState=setup_done`; setup is closed.                     |
| `SETUP_RUN_IN_FLIGHT`          | `conflict`           | An apply is already running; attach, don't start another.     |
| `SETUP_NOT_READY`              | `validation`         | The configuration is not validated at the requested revision. |
| `SETUP_VALIDATION_FAILED`      | `validation`         | One or more `issues` block apply.                             |
| `SETUP_REVISION_CONFLICT`      | `conflict`           | The client edited a stale revision; re-base.                  |
| `SETUP_REVISION_GAP`           | `validation`         | The revision is not `current + 1`.                            |
| `SETUP_SECRETS_REQUIRED`       | `validation`         | A required secret was not provided; prompt or re-seal.        |
| `SETUP_SESSION_UNAUTHORIZED`   | `forbidden`          | Missing/invalid local session token.                          |
| `SETUP_CLAIM_REFUSED`          | `forbidden`          | Transitional claim token missing/invalid.                     |
| `SETUP_STRATEGY_UNAVAILABLE`   | `validation`         | The capability says this strategy is not usable on this node. |
| `SETUP_VERSION_MISMATCH`       | `conflict`           | Remote fleet is ahead of this node.                           |
| `SETUP_UPGRADE_REQUIRED`       | `conflict`           | The node needs the upgrade flow before setup.                 |
| `SETUP_DATABASE_CONFLICT`      | `conflict`           | A managed DB and a different explicit URL.                    |
| `SETUP_DATABASE_UNREACHABLE`   | `dependency_missing` | The probe could not connect.                                  |
| `SETUP_SWARM_INVARIANT`        | `validation`         | `create+worker`, missing join addrs, etc.                     |
| `SETUP_NOT_CANCELLABLE`        | `conflict`           | Cancel after the gate opened.                                 |
| `SETUP_PHASE_IMMUTABLE`        | `conflict`           | Update after the gate opened.                                 |
| `SETUP_ORCHESTRATOR_RESTARTED` | `dependency_missing` | The run was interrupted by a process restart; retry.          |
| `SETUP_INSTALL_FAILED`         | `internal`           | In-process provisioning reported a step failure.              |
| `SETUP_HANDOVER_FAILED`        | `dependency_missing` | Ingress/readiness did not converge.                           |
| `SETUP_VERIFICATION_FAILED`    | `dependency_missing` | The new ingress does not route the API/web.                   |
| `SETUP_TIMEOUT`                | `dependency_missing` | A bounded step exceeded its budget.                           |
| `SETUP_CAPABILITY_UNAVAILABLE` | `validation`         | No Docker socket / no WireGuard / no disk.                    |

The oRPC data payload is `{ code, message, path, phase, stepId, retryable }`.
The CLI maps these to exit codes ([01](./01-command-surface.md)); the UI maps them to the field or
the failure card. There is no message parsing.

### 5.6 Compatibility with the current schemas

| Current schema                     | Target                                                | Migration                                                                                                                                                         |
| ---------------------------------- | ----------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `setupStateSnapshotSchema`         | `setupSnapshotSchema`                                 | Dual-return for one release; `status`/`phase` are the new fields; old clients get a derived `state`/`progressPercent` shim in the BFF adapter, not in the engine. |
| `setupInitializeInputSchema`       | `setupConfigurationUpdateSchema` + `setupApplySchema` | The trigger payload is accepted as a legacy apply body during phase 1; it maps to a draft + apply. Deleted in phase 3.                                            |
| `setupStreamEventSchema`           | same + `runId`/`revision`/`reset`                     | Additive fields only; old clients ignore them.                                                                                                                    |
| `setupStateSchema` (six values)    | `setupRunStatusSchema` + `node.setupState`            | Compatibility mapper in `SetupSnapshotService`; the durable enum stays as-is.                                                                                     |
| `setupPreflightReportSchema` (BFF) | move to `entities/setup/preflight.schema.ts`          | One schema; the BFF imports it. The mirrored type in `setup-preflight.ts` is deleted.                                                                             |

---

## 6. Module/file layout

### 6.1 New

> **§12 supersedes the package/route rows below:** use
> `packages/contracts/setup/modules/session/` and
> `/setup/session/*`; the setup engine paths remain.

| Path                                                                         | Purpose                                                                               |
| ---------------------------------------------------------------------------- | ------------------------------------------------------------------------------------- |
| `packages/contracts/setup/modules/session/index.ts`                          | `setupSessionContract` (reconciled name)                                              |
| `packages/contracts/setup/modules/session/schemas.ts`                        | Session + setup payload composition                                                   |
| `packages/contracts/setup/modules/session/*.spec.ts`                         | Contract/schema round-trip                                                            |
| `packages/contracts/entities/src/entities/setup/run.schema.ts`               | `SetupRunStatus`, `SetupRunPhase`, `SetupSnapshot`, `SetupIssue`, `SetupCapabilities` |
| `packages/contracts/entities/src/entities/setup/preflight.schema.ts`         | The one preflight schema (moved from BFF)                                             |
| `packages/orchestrator/src/setup/state-machine.ts`                           | Pure transitions/guards (`reduceSetupRun`)                                            |
| `packages/orchestrator/src/setup/validation.ts`                              | Pure node-fact validation (`validateSetupConfiguration`)                              |
| `packages/orchestrator/src/setup/snapshot.ts`                                | `toSetupSnapshot(...)` projection                                                     |
| `packages/orchestrator/src/setup/steps.ts`                                   | Canonical step definitions/order                                                      |
| `packages/orchestrator/src/setup/errors.ts`                                  | `SetupRunError` codes                                                                 |
| `packages/orchestrator/src/setup/index.ts`                                   | Exports                                                                               |
| `apps/api/tier/orchestrator/src/modules/setup-engine/setup-engine.module.ts` | The module                                                                            |
| `.../setup-engine/controllers/setup-session.controller.ts`                   | `@Implement(setupSessionContract...)`                                                 |
| `.../setup-engine/services/setup-run.service.ts`                             | Run lifecycle, lock, journal, orchestration of collaborators                          |
| `.../setup-engine/services/setup-configuration.service.ts`                   | Draft, revisions, `commandId` dedupe                                                  |
| `.../setup-engine/services/setup-validation.service.ts`                      | Wraps the pure validator with node facts                                              |
| `.../setup-engine/services/setup-snapshot.service.ts`                        | Snapshot projection                                                                   |
| `.../setup-engine/services/setup-events.service.ts`                          | `session.events`, replay buffer, upstream forwarding                                  |
| `.../setup-engine/repositories/setup-run.repository.ts`                      | `setup_run`/`setup_run_step` SQLite                                                   |
| `.../setup-engine/setup-engine.errors.ts`                                    | Domain errors                                                                         |
| `apps/cli/src/modules/setup/setup.module.ts`                                 | CLI setup module                                                                      |
| `apps/cli/src/modules/setup/services/setup-session.service.ts`               | Transport session, pairing, tunnel attach                                             |
| `apps/cli/src/modules/setup/services/setup-client.service.ts`                | `createEffectClient` over the orchestrator contract                                   |
| `apps/cli/src/modules/setup/services/setup-secrets.service.ts`               | Prompt/seal; never persist                                                            |
| `apps/cli/src/modules/setup/services/setup-events.service.ts`                | Event iterator consumer, reconnect from `seq`                                         |
| `apps/cli/src/modules/setup/setup.errors.ts`                                 | CLI error mapping                                                                     |

### 6.2 Changed

| Path                                                                        | Change                                                                                                                                           |
| --------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------ |
| `apps/api/tier/orchestrator/src/modules/setup-wizard/setup-gate.service.ts` | Keep as a collaborator; `open()` persists the **full** choices; add `gateOpenedAt`; read persisted `swarmConfig` on restart.                     |
| `.../setup-handover/services/handover-orchestrator.service.ts`              | Keep the pipeline; split `notifyOrchestrator` into `markProvisioned` + `releaseTier`; emit terminal only after verification.                     |
| `.../setup-install/install-job/install-job.service.ts`                      | `runLocalProvisioning` runs the global ops baseline, split service DBs, mandatory `platform_db`, and identity admin seed; returns a result object. |
| `.../setup-session/setup-session.service.ts`                                | Become the boot reconciler: journal-aware, re-arm handover for a configured-but-unconverged run.                                                 |
| `.../setup-progress/services/orchestration-stream.service.ts`               | Becomes the buffer behind `SetupEventsService`; add `runId`/`revision`/`reset`; keep `snapshot`/`log`/terminal semantics.                        |
| `.../setup-health/setup-phase.service.ts`                                   | Gate latch (`gateOpenedAt`); keep the phase projection for `/setup/health`.                                                                      |
| `packages/contracts/orchestrator/modules/orchestrator/index.ts`             | No setup procedures here; keep `handover`/`provision` internal.                                                                                  |
| `apps/api/tier/bff/src/modules/setup/**`                                    | Shrink to post-setup facts (`destination`, `verification`, `hints`); remove `getState`/`getNodeStatus`/`trigger`/`stream`/`probe` after phase 2. |
| `apps/setup/src/lib/setup/orpc.ts`                                          | Repoint to `@deployer/setup-contracts` + the configured link (relay or local).                                                                   |
| `apps/setup/src/lib/setup/machine.ts`                                       | Reduce to page navigation; delete `buildTrigger`/`startBlockers` (engine owns them).                                                             |
| `apps/setup/src/lib/setup/validation.ts`                                    | Keep only instant field hints; import the schema/predicates, never re-implement.                                                                 |
| `apps/setup/src/lib/setup/tasks.ts`                                         | Render `snapshot.steps`/events; delete `SETUP_OWNED_STEP_IDS` retirement and `CANONICAL_STEP_ORDER` (engine owns the order).                     |
| `apps/setup/src/lib/setup/surface.ts`                                       | Derive from `snapshot.status`/`phase`; no `/setup/health` parsing.                                                                               |
| `apps/setup/src/lib/setup/verification.ts`                                  | Browser probe becomes advisory display; the engine's `verifying` step is authoritative.                                                          |

### 6.3 Deleted (phase 3, after the gates in §11.3)

| Path                                                                               | Replacement                                                                   |
| ---------------------------------------------------------------------------------- | ----------------------------------------------------------------------------- |
| `packages/contracts/bff/modules/setup/app.contract.ts`                             | `@deployer/setup-contracts` (`setupSessionContract`)                          |
| `apps/api/tier/bff/src/modules/setup/controllers/setup.controller.ts` (setup half) | orchestrator `setup-session.controller.ts`                                    |
| `apps/api/shared/src/core/modules/setup/services/initialization.service.ts`        | orchestrator `SetupRunService`                                                |
| `apps/api/shared/src/core/modules/setup/services/local-initialization.service.ts`  | `InstallJobService` (canonical)                                               |
| `apps/api/shared/src/core/modules/setup/services/setup-step-tracker.ts`            | `packages/orchestrator/src/setup/steps.ts` + `SetupEventsService`             |
| `apps/api/shared/src/core/modules/setup/services/setup-event.service.ts`           | `SetupEventsService` (event iterator)                                         |
| `apps/api/shared/src/core/modules/setup/services/remote-initialization.service.ts` | `RemoteEnrollmentService` (facts only; node_config write moves to the engine) |
| `apps/api/tier/orchestrator/src/modules/setup-wizard/wizard.controller.ts`         | `setup-session.controller.ts`                                                 |
| `.../setup-wizard/wizard-state.service.ts`                                         | `SetupSnapshotService`                                                        |
| `.../setup-wizard/wizard-stream.service.ts`                                        | `SetupEventsService`                                                          |
| `.../setup-wizard/wizard-upstream.service.ts`                                      | typed `ServiceClient` to the BFF (only where a fact is delegated)             |
| `apps/setup/src/lib/server/{boot,forward,claim,claim-runtime,origin}.ts`           | CLI/session/relay                                                             |
| `apps/setup/src/app/setup/[[...path]]/route.ts`                                    | typed client                                                                  |
| `apps/setup/src/app/api/auth/[...path]/route.ts`                                   | dashboard handles auth; setup is pre-auth                                     |
| `apps/setup/src/proxy.ts`                                                          | CLI pairing + local session token                                             |
| `apps/setup/src/instrumentation.ts`                                                | CLI starts/stops the setup surface                                            |
| `apps/setup/src/lib/setup/sse.ts`                                                  | oRPC event iterator client                                                    |
| `apps/setup/src/lib/setup/claim.ts`                                                | CLI pairing                                                                   |
| `packages/configurator-protocol/src/{commands,events,channel}.ts`                  | `setupSessionContract` + `PROTOCOL_VERSION`                                   |
| `packages/contracts/bff/modules/setup/preflight.schema.ts`                         | moved to `contracts-entities`                                                 |

### 6.4 Remote enrollment split

The remote join currently does two different things in one service:

1. **Enrollment** — agent join, mesh handshake, fleet describe, version check,
   fleet enroll. Needs `@deployer/fleet-contracts` and the mesh client; stays in
   the BFF as `RemoteEnrollmentService`.
2. **Persistence + swarm convergence** — writes `node_config` and calls
   `SwarmBootstrap.converge` (`remote-initialization.service.ts:478-579`). Moves
   to the orchestrator: `SetupRemoteJoinService` receives
   `{ nodeId, databaseUrl, platformSecret, platformSecretGeneration,
platformSecretPrevious, swarmGrant }` and writes the row + converges.

This preserves the "single writer of `node_config`" rule while keeping the fleet
contract out of the orchestrator. The BFF returns facts; the engine decides and
persists.

---

## 7. Configuration/env

Report 12 owns the complete environment surface. These are the setup-specific
keys this design needs; names are recommendations, not a second env system.

| Variable                         | Default                                   | Local-dev value                         | Online value                  | Precedence                                              |
| -------------------------------- | ----------------------------------------- | --------------------------------------- | ----------------------------- | ------------------------------------------------------- |
| `SETUP_ENGINE`                   | `contract` after phase 2; `legacy` before | `contract`                              | `contract`                    | CLI flag `--setup-engine` > env                         |
| `DEPLOYER_SESSION_BIND`          | `127.0.0.1:3010` (or UDS path)            | same                                    | same                          | CLI bridge only; engine `3100` stays internal           |
| `SETUP_SESSION_TOKEN_FILE`       | `<state-dir>/bridge-token`                | same                                    | same                          | CLI bridge per-process token, 0600; not an engine token |
| `SETUP_SESSION_TTL_MS`           | `1800000` (30 min)                        | same                                    | relay idle TTL may be shorter | min(env, relay)                                         |
| `SETUP_APPLY_TIMEOUT_MS`         | `900000` (15 min)                         | same                                    | same                          | env                                                     |
| `SETUP_HANDOVER_TIMEOUT_MS`      | `300000` (5 min)                          | same                                    | same                          | env                                                     |
| `SETUP_VERIFY_TIMEOUT_MS`        | `60000` (1 min)                           | same                                    | same                          | env                                                     |
| `SETUP_EVENTS_BUFFER`            | `1000` events                             | same                                    | same                          | env                                                     |
| `SETUP_LOG_TAIL`                 | `500` lines/step                          | same                                    | same                          | env                                                     |
| `SETUP_MANAGED_WEB_DEFAULT`      | `managed`                                 | `managed`                               | `managed`                     | env; the operator's choice wins                         |
| `SETUP_ALLOW_REMOTE_MANAGED_WEB` | `false`                                   | `false`                                 | `false`                       | env; open question                                      |
| `SETUP_CLAIM_TTL_MS`             | existing `claim-runtime` value            | same                                    | n/a (relay pairing)           | transitional only                                       |

Rules:

- The CLI flags override env for one run; env overrides the node's persisted
  choice only for **defaults**, never for an applied run. A `setup_done` node's
  choices are read from `node_config`/`app_config`, not from env.
- `SETUP_MODE` (`dev`/`prod`) remains the mode switch for "who starts the API"
  (`setup-gate.service.ts:293-295`). The new engine reads it; it does not add a
  second cluster flag.
- `DEPLOYER_ENV`/`DEPLOYER_IMAGE_SOURCE` ([12](./12-local-dev-env.md)) are orthogonal: they choose
  the artifact source, not the setup behaviour.

---

## 8. End-to-end flows

### 8.1 First run, local founding, online relay

```text
browser            relay             CLI                    orchestrator (3100)          Docker/DB
  │                  │                │                          │                          │
  │  open /s/ABC     │                │  create session          │                          │
  ├─────────────────►│◄───────────────┤  (outbound WSS)          │                          │
  │  pair            │                │                          │                          │
  ├─────────────────►├───────────────►│  session.snapshot        │                          │
  │                  │                ├─────────────────────────►│  read node_config        │
  │  snapshot        │                │◄─────────────────────────┤  (idle/draft/failed)     │
  │◄─────────────────┼────────────────┤                          │                          │
  │  preflight       │                │  session.preflight       │  Docker/ports/disk/…     │
  ├─────────────────►├───────────────►├─────────────────────────►├─────────────────────────►│
  │  update/validate │                │  session.update/validate │  shape + DB probe        │
  ├─────────────────►├───────────────►├─────────────────────────►├─────────────────────────►│
  │  Apply           │                │  session.apply           │                          │
  ├─────────────────►├───────────────►├─────────────────────────►│  persist choices         │
  │                  │                │                          │  setup_in_progress       │
  │                  │                │                          │  gateOpenedAt            │
  │                  │                │                          │  cluster found ─────────►│ swarm init
  │                  │                │                          │  ensureDatabase ────────►│ Postgres
  │                  │                │                          │  in-process provisioning ─►│ global ops + split DBs + seed
  │                  │                │                          │  markProvisioned         │
  │                  │                │                          │  release tier ──────────►│ API starts
  │  events (SSE)    │                │  session.events          │  snapshot + step/log     │
  │◄─────────────────┼────────────────┼◄─────────────────────────┤  (readiness, handover)   │
  │                  │                │                          │  ingress swap ──────────►│ Traefik
  │  terminal        │                │                          │  verify + withdraw       │
  │◄─────────────────┼────────────────┼◄─────────────────────────┤  setup_done + configured │
  │  destination     │                │  session.destination     │                          │
  │◄─────────────────┼────────────────┼◄─────────────────────────┤                          │
```

1. CLI resolves the deployment/UI/protocol versions, creates the relay session,
   dials out, prints the URL.
2. Browser pairs; the relay forwards `session.*` to the CLI; the CLI calls the
   orchestrator with the local session token.
3. `session.snapshot` returns `idle` or a restored draft; `session.preflight`
   runs the read-only checks.
4. The operator edits; `session.update` persists non-secret fields; secrets are
   prompted/sealed. `session.validate` returns issues.
5. `session.apply` re-validates, persists all choices, sets
   `setup_in_progress`, records `gateOpenedAt`, opens the gate.
6. The engine founds the swarm, provisions the DB if needed, runs the install
   job, and `markProvisioned` writes `setup_done` + `configuredAt`.
7. The tier is released; the API boots; the engine watches readiness.
8. The handover points `api.<host>`, releases the entry port, promotes the
   swarm ingress, waits for the dashboard if requested, rewrites `setup.<host>`.
9. The engine verifies, emits terminal `completed`, and withdraws.
10. The CLI prints/returns the destination; the browser leaves the wizard.

### 8.2 Remote join

1. The operator runs `deployer join <url>` (or chooses remote in the same
   wizard). The CLI creates a session; the snapshot is `idle`.
2. `session.update` records `strategy=remote`, the role policy, and
   `joinTokenReceived`; the token is sealed/prompted.
3. `session.validate` contacts the fleet through the node agent (or asks the BFF
   to describe it), checks the version, and returns `VERSION_MISMATCH` if the
   node is behind.
4. `session.apply` opens the gate. If the payload carries token + control-plane
   addrs, the engine joins the swarm directly. Otherwise the engine founds a
   lone swarm (so the API can be scheduled), releases the tier, and the BFF
   `RemoteEnrollmentService` enrolls this node over the mesh.
5. The BFF returns `{nodeId, databaseUrl, platformSecret, swarmGrant}`. The
   orchestrator writes `node_config` (`strategy=remote`, `setup_done`,
   `configuredAt`, external DB, `swarmConfig` from the grant) and converges the
   swarm as the granted role.
6. The engine waits for readiness, promotes the ingress, verifies, and
   withdraws. The fleet's DB is shared; this node never supervises it.

### 8.3 Restart, configured

1. The orchestrator boots; `SetupSessionService.start()` reads `node_config`.
2. `setup_done` + journal `succeeded`: arm the handover, `withdraw()`, no
   wizard. The phase runner advances the boot authority; the tier starts on
   compose or is provisioned on swarm.
3. `setup_done` + journal `applying`/`failed` (configured but not converged):
   re-arm the handover, re-enter `launching`, run readiness/ingress, then
   withdraw. This is the missing path today.
4. `setup.<host>` always answers: rewritten to the API's done page, never
   deleted.

### 8.4 Restart mid-install

1. The orchestrator restarts. `setup_run.status=applying` but no live operation.
2. `SetupRunService.reconcile()` marks `failed /
SETUP_ORCHESTRATOR_RESTARTED`, records the last phase, and removes orphan
   install containers by label.
3. `node_config.setupState` is still `setup_in_progress`; `configuredAt` is null
   unless `markProvisioned` already ran.
4. The snapshot shows `failed`, `canRetry=true`, the failed phase, and
   `secrets=missing`. The UI prompts for the secrets and offers Retry.
5. Retry re-runs from the failed phase: `ensureDatabase` reuses the derived
   password; `ensure_empty` sees the migration journal; migrations resume; the
   admin seed is idempotent; `markProvisioned` writes the row; the handover
   proceeds.

### 8.5 Upgrade

1. `deployer upgrade` ([11](./11-versioning-artifacts-registry.md)) compares `node_config.deployerVersion` with
   the running build and the release manifest.
2. Setup is not involved. If the node is `setup_done`, the upgrade flow owns the
   migration/rollout; the setup snapshot reports `node.setupState=upgrade_*` and
   `status=blocked`.
3. A node that has never completed setup and is behind the fleet must be
   upgraded first; `session.validate` returns `SETUP_VERSION_MISMATCH` before the
   gate.
4. After the upgrade, the boot pipeline applies the delta; `deployer status`
   reports the new version.

### 8.6 Reconnect

1. Browser reconnects: `session.snapshot` first (current `revision`,
   `sequence`, `status`, `steps`), then `session.events({afterSequence})`.
2. If the sequence is behind the buffer, the first event is a `snapshot` with
   `reset: true`; the client replaces its list.
3. CLI reconnects to the relay with the same tunnel credential and session id;
   it re-calls `session.events` from its last `seq`.
4. The run never restarts because a socket reconnected. `session.apply` is only
   called by an operator action, never by a reconnect.

### 8.7 Local development

1. `DEPLOYER_ENV=local` and the local image resolver ([12](./12-local-dev-env.md)) point the CLI
   at the compose setup UI and the local orchestrator.
2. The browser uses the same `setupSessionContract` through the local UI; the
   CLI may be absent or act as the local bridge.
3. No hosted relay is required. The same contract, the same state machine, the
   same event iterator. Only the `RPCLink` URL changes.

---

## 9. Failure modes and retry semantics

### 9.1 The failure table

| Failure                                 | Durable state                    | Run state                                 | Retry                                             | Owner / recovery                      |
| --------------------------------------- | -------------------------------- | ----------------------------------------- | ------------------------------------------------- | ------------------------------------- |
| Validation fails before apply           | `not_started`                    | `draft`/`ready`                           | fix the field; no gate                            | engine; `issues`                      |
| Preflight fails before apply            | `not_started`                    | `draft`                                   | fix the host; no gate                             | engine; `preflight`                   |
| Claim/session refused                   | `not_started`                    | unchanged                                 | re-open the installer URL / re-pair               | CLI/relay/engine                      |
| Apply rejected (`REVISION_CONFLICT`)    | `not_started`                    | unchanged                                 | re-base on the snapshot revision                  | UI/CLI                                |
| Swarm found/join fails                  | `setup_in_progress`              | `failed/clustering`                       | `session.retry` re-enters `clustering`            | engine (`ClusterOrchestratorService`) |
| Database provision fails                | `setup_in_progress`              | `failed/installing`                       | retry `ensureDatabase` (same password)            | engine/in-process provisioning        |
| Split database convergence fails        | `setup_in_progress`              | `failed/installing`                       | retry converges roles/databases idempotently      | in-process provisioning               |
| Migrations fail mid-way                 | `setup_in_progress`              | `failed/installing`                       | retry resumes from the journal                    | in-process provisioning               |
| Admin seed fails                        | `setup_in_progress`              | `failed/installing`                       | retry; an existing email is reused                | in-process provisioning               |
| `markProvisioned` cannot write          | `setup_in_progress`              | `failed/installing`                       | retry; if the DB is migrated, the seed is skipped | engine (`SetupCompletionService`)     |
| Gate opened, API never starts           | `setup_in_progress`/`setup_done` | `failed/booting`                          | retry handover; `deployer doctor`                 | engine + tier                         |
| API starts, `/health/ready` never 200   | `setup_done`                     | `failed/booting`                          | retry; check the API logs                         | engine + tier                         |
| Entry port not claimed by swarm ingress | `setup_done`                     | `failed/handover`                         | `releaseEntryPort` restores the bootstrap; retry  | `BootstrapIngressService`             |
| API not routed after promotion          | `setup_done`                     | `failed/verifying`                        | retry; the API is up, only the route is wrong     | `IngressHandoverService`              |
| Dashboard not routed                    | `setup_done`                     | `failed/handover`                         | retry; `api-only` skips it                        | `HandoverOrchestratorService`         |
| Handover timeout (300 s)                | `setup_done`                     | `failed/handover`                         | retry; nothing is torn down                       | engine                                |
| Duplicate apply (second tab)            | unchanged                        | `applying`                                | attach to the running operation                   | engine (`SETUP_RUN_IN_FLIGHT`)        |
| Stale revision                          | unchanged                        | unchanged                                 | re-base                                           | engine                                |
| Orchestrator restart mid-apply          | `setup_in_progress`              | `failed` + `SETUP_ORCHESTRATOR_RESTARTED` | explicit retry                                    | `SetupRunService.reconcile`           |
| Node reboot mid-apply                   | same                             | same                                      | explicit retry                                    | same                                  |
| CLI process dies                        | unchanged                        | unchanged                                 | new CLI attaches; no new apply                    | CLI + engine                          |
| Relay dies                              | unchanged                        | unchanged                                 | CLI reconnects; browser re-syncs                  | relay + CLI                           |
| Browser refresh                         | unchanged                        | unchanged                                 | snapshot + events                                 | UI                                    |
| Version mismatch (remote)               | `not_started`                    | `draft` + issue                           | upgrade the node; never join behind               | BFF/engine                            |
| Upgrade in progress                     | `upgrade_*`                      | `blocked`                                 | finish the upgrade                                | upgrade flow                          |
| Disk full during install                | `setup_in_progress`              | `failed/installing`                       | free space; retry                                 | in-process provisioning               |
| Claim expired                           | `not_started`                    | unchanged                                 | new installer URL                                 | CLI/relay                             |

### 9.2 Partial-install rules

- **Database provisioned, migrations failed.** Keep the database and the
  volume. The URL is already persisted (`adoptProvisionedDatabase`), so a retry
  uses it. `ensure_empty` sees a migrated database and lets the migration
  journal resume. Never mint a second database with a different password; the
  derived password exists for exactly this reason (`setup-gate.service.ts:391-419`).
- **Migrations succeeded, admin failed.** Retry skips the migration
  (`ensure_empty` reports migrated), re-runs `seed_initial_data`; an existing
  email is reused and never promoted (`local-initialization.service.ts:784-793`;
  `install.ts:217-221`).
- **Admin succeeded, API failed.** `markProvisioned` has written
  `setup_done` + `configuredAt`; the run is `failed/booting`. Retry re-runs the
  handover, not the install. If the API never comes up, `deployer status` shows
  `DEGRADED`; `deployer start` retries the boot, not the setup.
- **Gate opened, API failed, install never ran** (legacy API path): the node is
  `setup_in_progress`; the operator retries the trigger; the API's
  `LocalInitializationService` re-runs and writes `setup_done` only after the
  seed. The gate stays latched.
- **Handover stalled after `setup_done`.** Nothing is torn down: the bootstrap
  ingress is restored if the swarm does not claim the port; `dynamic-api.yml` is
  already pointing at the API; `dynamic-setup.yml` is only rewritten at the very
  end. Retry is safe.

### 9.3 The "gate opened but API failed" contract

`gate.open` is a latch. A failed run after the gate does not close it. This
prevents three real problems:

1. compose's `depends_on: setup: service_healthy` cannot hold the API forever
   after a handover retry;
2. a running API is not told its permission was revoked by a phase change;
3. a retry from `failed` can go straight back to `launching` without re-opening
   a gate that is already open.

The UI still shows the failure and the retry; the gate is not the error channel.

---

## 10. Security

### 10.1 Threat model

| Threat                                                     | Surface                               | Mitigation                                                                                                                                                                                                                      |
| ---------------------------------------------------------- | ------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| A stranger on the LAN reaches the setup port               | setup container / orchestrator `3100` | No inbound in the target; the orchestrator port is internal (compose network, no published host port). Transitional setup uses the claim token.                                                                                 |
| A malicious relay reads credentials                        | relay                                 | Secrets are prompted by the CLI or sealed to an ephemeral CLI key. The relay sees ciphertext and non-secret fields only.                                                                                                        |
| A stolen pairing URL                                       | browser URL fragment                  | Single-use, short TTL, rate-limited; the fragment is stripped before the first request (`15-configurator.md:73-82`).                                                                                                            |
| A local unprivileged process calls the CLI bridge / `3100` | orchestrator local API                | CLI bridge per-process token in a 0600 file; claim-gated mutations; constant-time compare. `3100` is internal, not published.                                                                                                   |
| SSRF through the database probe                            | `session.probeDatabase`               | Keep `databaseProbeRefusal` / `assertDatabaseProbeAllowed` (`initialization.service.ts:326-360`): no loopback, no link-local, no metadata, no private addresses except the platform's own DB.                                   |
| Secret leakage in logs/events                              | in-process provisioning, stream       | `redactSecrets` / `redactDatabaseUrl` on every line (`install-job.redact.ts`); snapshots never contain secret values.                                                                                                            |
| Secret leakage in process memory                           | in-process provisioning               | Secrets stay in the setup payload/registrar memory only for one operation; never written to argv, journal, or logs.                                                                                                               |
| Database URL at rest                                       | `node_config.database_url`            | The row is local SQLite on the node's data volume. It necessarily contains credentials; document it, keep the file 0600, and treat read access to the data dir as root-equivalent. A sealed column is a future hardening (§13). |
| A second operator starts a run                             | claim/pairing                         | `isRunInFlight` + `SETUP_RUN_IN_FLIGHT`; the UI attaches instead of starting.                                                                                                                                                   |
| A stale tab overwrites a live run                          | revisions                             | `REVISION_CONFLICT`; no write.                                                                                                                                                                                                  |

### 10.2 What the relay can see

- Procedure names and session metadata (`session.snapshot`, `session.apply`,
  revisions, sequences).
- Non-secret configuration fields (hostnames, email, role policy, managed-web
  choice).
- Progress/log lines. These may contain a database host or a service name, but
  never a password: the engine redacts before emitting.
- Ciphertext of sealed secrets. It cannot decrypt without the CLI's ephemeral
  key.
- It cannot reach `node_config`, the Docker socket, the ingress volume, or
  `/orchestrator/*` (`15-configurator.md:20-23`).

### 10.3 Secret flow

1. The UI collects a secret field.
2. If the CLI is attached and can prompt, the UI sends a `cli-prompt` secret
   marker (`SealedSecret.alg = 'cli-prompt'`) and the CLI prompts on the
   operator's terminal; the value goes CLI → orchestrator over the local link,
   never through the relay.
3. Otherwise the UI seals the value to the CLI's ephemeral public key (published
   at pairing) and sends the ciphertext; the CLI unseals and forwards it to the
   orchestrator over the local link.
4. The engine holds it in memory for one operation; in-process provisioning
   receives it in memory and never writes it.
5. On an orchestrator restart mid-apply, the secret is gone; the snapshot says
   `secrets.adminPassword='missing'`; the operator re-enters it.

### 10.4 Claim vs session token

- The **transitional** setup container keeps `deriveSetupClaimToken` /
  `verifySetupClaim` (`setup-claim.ts:43-73`) so a bookmarked setup URL still
  works during the migration.
- The **target** claim/pair secret is 32 random bytes generated by the CLI per
  run (report 13 §4.4.1), stored only as a hash in a 0600 state file, and placed
  in the URL fragment. It is not derived from `AUTH_SECRET`.
- The **CLI bridge** (the local UI's loopback surface) uses its own per-process
  256-bit token from a 0600 file and its own port (`DEPLOYER_SESSION_BIND`,
  e.g. `127.0.0.1:3010` or a UDS path). The engine's `3100` stays internal and is
  never published.
- The browser never holds the bridge token; the CLI injects it on every call.
  The engine verifies the claim/bridge token before every mutation, including
  `joinMesh`, `issueMeshToken` and `probeDatabase`.

---

## 11. Migration/rollout

### 11.1 Phases

| Phase | Change                                                                                                                                                                                                             | Flag                                | Proof                                                   |
| ----- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ----------------------------------- | ------------------------------------------------------- |
| 0     | Extract the pure state machine, validation, snapshot, and step order into `@deployer/orchestrator/setup`. Fix `markProvisioned`/`configuredAt`, persist full choices, latch the gate, add the `setup_run` journal. | none (behavioural fixes)            | unit tests + the existing orchestrator suite            |
| 1     | Add `setupSessionContract` in `@deployer/setup-contracts` and `setup-session.controller.ts`. Dual-serve the new snapshot beside the old `getState`; the current `apps/setup` keeps working through an adapter.     | `SETUP_ENGINE=legacy` or `contract` | contract round-trip + parity snapshot test              |
| 2     | Point `apps/setup` at the contract (typed client), add the CLI tunnel/local bridge, and move the event stream to `session.events`. Delete `wizard-stream`'s SSE parser and the setup proxy.                        | `SETUP_ENGINE=contract` default     | e2e first run through the relay + local mode            |
| 3     | Make in-process provisioning the only local executor — it always runs in-process in the orchestrator (the old install flag is removed). Delete the API `InitializationService`/`LocalInitializationService` path and the BFF setup controller half. | no flag                             | provisioning e2e; no `setup_done` without `configuredAt` |
| 4     | Delete `@deployer/configurator-protocol` command/event unions; keep `PROTOCOL_VERSION` + `negotiate` (or move them into the contract package). Delete the transitional claim path.                                 | no flag                             | grep proves no references; protocol spec passes         |

### 11.2 Deletions and when

- **Phase 2:** `apps/setup/src/lib/server/{boot,forward,claim,claim-runtime,origin}.ts`,
  `src/app/setup/[[...path]]/route.ts`, `src/app/api/auth/[...path]/route.ts`,
  `src/proxy.ts`, `src/instrumentation.ts`, `src/lib/setup/sse.ts`,
  `src/lib/setup/claim.ts`; the orchestrator's
  `setup-wizard/{wizard-stream,wizard-state}.service.ts`.
- **Phase 3:** `apps/api/shared/src/core/modules/setup/services/{initialization,local-initialization,setup-step-tracker,setup-event}.service.ts`;
  the BFF `setup.controller.ts` setup procedures; `packages/contracts/bff/modules/setup/app.contract.ts`.
  `remote-initialization.service.ts` is split: the enrollment half becomes
  `RemoteEnrollmentService` (BFF, kept); the `node_config`/swarm half becomes
  `SetupRemoteJoinService` (orchestrator).
- **Phase 4:** `packages/configurator-protocol/src/{commands,events,channel}.ts`;
  the transitional `setup-claim` path.
- **Never deleted:** `setup-gate.service.ts` (refactored), `cluster-orchestrator.service.ts`,
  `swarm-bootstrap.service.ts`, `handover-orchestrator.service.ts`,
  `ingress-handover.service.ts`, `bootstrap-ingress.service.ts`,
  `install-job.service.ts`, `setup-phase.service.ts` (as the health projection).

### 11.3 Acceptance gates

1. `session.snapshot` and the old `getState` agree on a node with each of
   `not_started`, `setup_in_progress`, `setup_done`, and `upgrade_*`.
2. A local install with in-process provisioning writes `setup_done` **and**
   `configuredAt`; the boot pipeline reports the node configured; `/health/ready`
   goes green.
3. A retry after a failed migration does not mint a second database and does not
   re-create the admin.
4. A restart after a failed handover re-arms the handover and converges; a
   restart mid-install reports `failed` + `SETUP_ORCHESTRATOR_RESTARTED` and
   retries.
5. A second tab's `session.update` on a stale revision gets
   `REVISION_CONFLICT`; a second `session.apply` gets `SETUP_RUN_IN_FLIGHT`.
6. `session.events` replays correctly for `afterSequence` older, equal, and
   newer than the buffer; a browser refresh and a relay drop both re-sync.
7. A remote join behind the fleet version fails **before** the gate with
   `SETUP_VERSION_MISMATCH`; a same-version join completes.
8. The setup UI has no `fetch('/setup/...')`, no `node_config`, no Docker socket,
   and no SSE parser.
9. `rg` proves no `ConfiguratorCommand`/`ConfiguratorEvent` references after
   phase 4.
10. The compose profiles still work unchanged (brief rule); the orchestrator
    port is internal.

### 11.4 Test plan

| Layer                    | Spec                                                                                                | What it proves                                                                                                                          |
| ------------------------ | --------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------- |
| Pure state machine       | `packages/orchestrator/src/setup/state-machine.spec.ts`                                             | Every transition/guard in §4.2.2; terminal states; no transition out of `succeeded` except reset; `failed` retry only when retryable.   |
| Pure validation          | `packages/orchestrator/src/setup/validation.spec.ts`                                                | Managed-vs-explicit DB conflict; `create+worker`; join without addrs; version compatibility; capability blockers.                       |
| Snapshot                 | `packages/orchestrator/src/setup/snapshot.spec.ts`                                                  | Redaction (no secret values); `destination` only after success; `gate.open` latch; version fields; step ordering.                       |
| Contract                 | `packages/contracts/setup/modules/session/contract.spec.ts`                                         | Schema round-trip; error catalog; `session.events` is an event iterator; no duplicate schema import.                                    |
| Replay                   | `apps/api/tier/orchestrator/src/modules/setup-engine/services/setup-events.service.spec.ts`         | `afterSequence` older/equal/newer; `reset: true`; terminal replay; disconnect/reconnect.                                                |
| Run lifecycle            | `.../setup-run.service.spec.ts`                                                                     | Duplicate apply; `commandId` dedupe; revision conflicts; cancel before/after gate; retry from the failed phase; restart reconciliation. |
| Orchestrator integration | `.../setup-engine/__tests__/setup-local-install.integration.spec.ts`                                | Gate → cluster → in-process provisioning → `markProvisioned` → readiness → handover; `configuredAt` written; no second DB.              |
| Failure recovery         | `.../setup-engine/__tests__/setup-failure-recovery.spec.ts`                                         | Migration failure + retry; admin failure + retry; ingress failure + retry; orchestrator restart mid-apply.                              |
| Remote join              | `.../setup-engine/__tests__/setup-remote-join.spec.ts`                                              | Version mismatch before gate; enrollment facts persisted by the engine; external DB; granted role.                                      |
| CLI                      | `apps/cli/src/modules/setup/services/setup-session.service.spec.ts`, `setup-client.service.spec.ts` | Tunnel reconnect; `createEffectClient` error channel; secret prompt/seal; no second state machine.                                      |
| UI                       | `apps/setup/src/lib/setup/*.spec.ts` + Playwright                                                   | Renders only snapshot/events; no `fetch('/setup/...')`; no step invented; stale revision shows the conflict.                            |
| E2E                      | [15](./15-observability-testing.md) harness                                                         | First run online + local; join; restart; upgrade; relay drop; browser refresh.                                                          |

---

## 12. Cross-report reconciliation (10 vs 09)

Report 09 and this report describe the same local surface from two angles: 09
owns the session API, token model, revision CAS and event envelope; 10 owns the
setup decision engine, the state machine and the durable run. The binding
resolution is `00-stack-alignment.md` §6b. This section records how 09 and 10
merge under that decision; it does not re-litigate the package or route.

| Topic                 | 09 says                                                                                                                                 | 10 says                                                                                                                                    | Recommendation                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           |
| --------------------- | --------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Contract package**  | `@deployer/orchestrator-contracts/modules/session`                                                                                      | a new `@deployer/setup-contracts`                                                                                                          | **§6b / 10 wins: `@deployer/setup-contracts`.** Setup is a domain consumed by the UI, CLI, relay and orchestrator. A dedicated package keeps the boot contract (`status`/`gate`/`boot`/`handover`) small and prevents the UI/relay from depending on boot-authority internals. The setup payload schemas stay in `@deployer/contracts-entities`; 09’s package location is superseded.                                                                                                                                                                    |
| **Route / names**     | `/orchestrator/session/*`; procedures `health`, `open`, `snapshot`, `update`, `validate`, `apply`, `cancel`, `retry`, `events`, `close` | `/setup/session/*`; `session.snapshot`, `session.update`, …                                                                                | **§6b / 10 wins: `setupSessionContract`, `/setup/session/*`, logical `session.*`.** `/setup/*` names the domain; the orchestrator is only the host. Keep 09’s procedure set (`health`, `open`, `close` as local-API-session lifecycle; `session.snapshot`/`update`/`validate`/`apply`/`cancel`/`retry`/`events`), but rename the router and paths.                                                                                                                                                                                                       |
| **Durable journal**   | JSON `SESSION_LEDGER_PATH` (0600, atomic temp+rename)                                                                                   | SQLite `setup_run` / `setup_run_step` (+ `setup_run_operation`)                                                                            | **§6b / 10 wins: SQLite.** One local database with `node_config`, one backup/reset story, real transactions. 09’s own Q4 says “use a table in the local SQLite with a migration, not memory” if a second file is rejected; this report chooses SQLite as the primary. Keep 09’s ledger **fields and semantics**; implement them as columns/rows (table below) plus `setup_run_step` for the timeline. Drop `SESSION_LEDGER_PATH`; `SESSION_LEDGER_UNAVAILABLE` becomes `SETUP_JOURNAL_UNAVAILABLE`. The session **token registry** stays in memory (09). |
| **Apply semantics**   | `ConfiguratorSessionService` checks revision/operation, calls `SetupGateService.open(input)`                                            | `SetupRunService` re-validates, persists all choices, sets `setup_in_progress`, starts the run; the gate opens at `installing`/`launching` | **§6b / 10 wins: `SetupRunService.apply` is authoritative.** `ConfiguratorSessionService.apply` does auth, session state, revision CAS, `operationId` dedupe, `RETRY_REQUIRED` / `SETUP_ALREADY_CONFIGURED` / `setupTriggerRefusal`; then it calls `SetupRunService.apply`. `SetupRunService` performs the authoritative validation and persistence and calls `SetupGateService.open(input)` as the gate/converge primitive. The gate opens at `installing`/`launching`; the session layer never owns the state machine.                                 |
| **Retry semantics**   | only when `phase === 'failed'`; `clearFailure`, `phase.reset()`, `record('launching')`, `handover.attempt()`                            | phase-aware: re-enter the recorded `failedPhase`                                                                                           | **§6b / 10 wins: phase-aware from `failedPhase`.** 09’s sequence is only correct for a handover failure. If `clustering`, `installing` or `booting` failed, resetting to `launching` skips the failed phase and re-runs the handover, which cannot fix it. `SetupRunService.retry(operationId)` re-enters `clustering` / `installing` / `booting` / `handover`; `handover.attempt()` is used only for `booting`/`handover`. Keep 09’s `RETRY_REQUIRED`, `CREDENTIALS_REQUIRED`, the same `operationId` and the new `attempt` record.                     |
| **Session ownership** | the orchestrator hosts one active session per node; the CLI is its only client                                                          | the orchestrator owns the run/decision; the CLI owns the transport session (relay pairing/tunnel)                                          | **Both, with three terms.** The CLI bridge is a typed pass-through inside the transport session, not a fourth session. See below.                                                                                                                                                                                                                                                                                                                                                                                                                        |
| **Relay wire**        | the relay forwards the session API directly                                                                                             | outer `setupRelayContract` envelope; inner `setupSessionContract` is ciphertext                                                            | **§6b: outer `setupRelayContract`.** The relay routes the envelope; it never sees the inner payload. This is report 06/07’s contract, not a new session router.                                                                                                                                                                                                                                                                                                                                                                                          |

### 12.1 Three “sessions”, named once

| Term                  | Owner                                                  | What it is                                                                                           | Durable?                                       |
| --------------------- | ------------------------------------------------------ | ---------------------------------------------------------------------------------------------------- | ---------------------------------------------- |
| **Setup run**         | orchestrator (`SetupRunService`)                       | the decision state machine, `setup_run` journal, operation, terminal outcome                         | Yes, SQLite                                    |
| **Local API session** | orchestrator (`ConfiguratorSessionService` + registry) | bearer token, TTL, `clientId`, revision CAS, one active session per node                             | Token in memory; revision/draft in `setup_run` |
| **Transport session** | CLI + relay + bridge                                   | pairing, tunnel, protocol adaptation, browser reconnect; the 3010/UDS bridge is a typed pass-through | Relay/CLI store; not a setup decision          |

The CLI is the only client of the **local API session** (09). It is also the
owner of the **transport session** (this report, 07, 08). The orchestrator is the
only owner of the **setup run** (this report). “One active session per node” in
09 means the local API session; “one active run per node” in 10 means the setup
run. They can both be true, and they must be named separately in code and docs.

The **CLI bridge** (`DEPLOYER_SESSION_BIND=127.0.0.1:3010` or a Unix socket) is a
typed oRPC pass-through inside the transport session. It holds the engine token,
forwards `session.*`, and keeps no run state and no event buffer. It is not a
fourth session and never writes `node_config`.

### 12.2 What 09 keeps (with 13's corrections)

09's **semantics** below are kept; its package and paths are not (see §6b).

- `open`/claim handshake (the `bootstrap` credential becomes the bridge/engine token; no `AUTH_SECRET` derivation), the 32-byte random bearer, SHA-256 hash,
  timing-safe compare, TTL, `client.id`, one active local API session, `Origin`
  rejection, no CORS, `SESSION_API_VERSION`/426, `health`, `close`.
- Revision CAS (`revision <= current` + same hash → idempotent; different hash →
  `REVISION_CONFLICT`; `revision > current` → accept). This supersedes my
  stricter “`revision === current + 1`” wire rule; the CLI still normally sends
  `current + 1`, but a reconnecting client may re-base higher.
- `operationId` idempotency, `IMPLEMENTATION_IN_FLIGHT`, `RETRY_REQUIRED`,
  `CREDENTIALS_REQUIRED`, `CANCEL_NOT_POSSIBLE`.
- The `events` envelope (`session.snapshot`, `session.state`, `setup.event` with
  the existing `SetupStreamEvent` unchanged, `heartbeat`), snapshot first,
  `after` sequence, bounded per-subscriber queue, overflow → fresh snapshot.
- Discovery and env (`DEPLOYER_SESSION_API_URL`, `ORCHESTRATOR_URL`,
  `DEPLOYER_SESSION_BIND`, `SESSION_API_ENABLED`, `SESSION_API_VERSION`, TTLs),
  loopback-only exposure, no auth-stack import, the `configure` read-only gap.

### 12.3 What 10 is authoritative for

- The package/router/paths per §6b: `@deployer/setup-contracts`,
  `setupSessionContract`, `/setup/session/*`.
- The canonical `SetupRunStatus` / `SetupRunPhase` machine and the mapping of
  `SetupPhase`, `setupStateSchema` and `node_config.setupState`.
- The setup fields of the snapshot: `preflight`, `progress`, `gate`, `error`,
  `issues`, `destination`, `versions`, `managedWeb`, `database`, `swarm`,
  `capabilities` blockers, and the `setup_done` (provisioned) vs `succeeded`
  (converged) distinction.
- The four current-path fixes: `markProvisioned` writes `configuredAt`; apply
  persists **all** choices; `setup_in_progress` is written; the gate is latched
  after it opens.
- Phase-aware retry; in-process provisioning as the canonical first-install executor;
  the remote-enrollment split; the failure/partial-install rules; the
  migration/deletion plan and the test plan.
- SQLite `setup_run` / `setup_run_step` as the durable journal.

### 12.4 What this reconciliation retracts

- 09’s `@deployer/orchestrator-contracts/modules/session` →
  `@deployer/setup-contracts` (§6b).
- 09’s `/orchestrator/session/*` → `/setup/session/*` (§6b).
- 09’s JSON `SESSION_LEDGER_PATH` → SQLite `setup_run` / `setup_run_step`.
- 09’s always-`launching` retry → phase-aware from `failedPhase`;
  `handover.attempt()` only for `booting`/`handover`.
- 09’s direct `SetupGateService.open` apply → `SetupRunService.apply` is
  authoritative; `open` is the gate/converge primitive it calls.
- `SETUP_SESSION_TOKEN_FILE` as an **engine** token → the CLI bridge's
  per-process token file; the claim is CLI-generated per run, not derived from
  `AUTH_SECRET`. 09's `deriveSessionBootstrapToken(AUTH_SECRET)` is not kept.
- The strict `revision === current + 1` wire rule → 09’s CAS (10’s monotonic
  revision and state machine remain).

### 12.5 Merged contract shape

```text
setupSessionContract   @deployer/setup-contracts/modules/session
  health, open, close                         # local API session lifecycle
  session.snapshot, session.update,
  session.validate, session.apply,
  session.cancel, session.retry,
  session.events                              # setup run + event iterator
  paths: /setup/session/*

relay:  setupRelayContract (outer envelope); inner setupSessionContract is ciphertext
engine: orchestrator 3100 (internal; never host-published)
bridge: DEPLOYER_SESSION_BIND=127.0.0.1:3010 or UDS; typed pass-through; holds the
        engine token; no run state and no event buffer
```

`ConfiguratorSessionService` = auth/session/revision/operation adapter.
`SetupRunService` = the setup decision engine. `SessionEventsService` = the
envelope over `OrchestrationStreamService`; it does not produce a second
timeline. The snapshot is 09’s session envelope plus 10’s `setup` payload;
`session.state` (local API session) and `setup.status` (run) are separate fields;
`node.configured` (`setup_done`) and `setup.status===succeeded` (converged) are
separate facts.

### 12.6 Ledger fields → SQLite

| 09 ledger field                | SQLite                                                                                              |
| ------------------------------ | --------------------------------------------------------------------------------------------------- |
| `revision`                     | `setup_run.revision`                                                                                |
| `appliedRevision`              | `setup_run.applied_revision`                                                                        |
| `draft`                        | `setup_run.configuration_json`                                                                      |
| `draftHash`                    | `setup_run.configuration_hash`                                                                      |
| `operations`                   | `setup_run_operation` rows (`operationId`, `revision`, `attempt`, `state`, `error`)                 |
| `terminal`                     | `setup_run.terminal_type`, `terminal_revision`, `terminal_message`, `completed_at`                  |
| `updatedAt`                    | `setup_run.updated_at`                                                                              |
| `sessionId` / `clientId`       | in-memory local API session; an optional `setup_api_session` row only if TTL must survive a restart |
| `steps` (snapshot, not ledger) | `setup_run_step` rows (`step_id`, `status`, `logs`, `started_at`, `completed_at`, `error`)          |

09’s ledger had no step table; `setup_run_step` is the timeline, while
`setup_run` holds the run/revision/operation/terminal fields.

### 12.7 Security alignment (report 13)

Report 13 owns the security decisions. These four rules are binding and
supersede the corresponding statements in this report:

| #   | Rule                                                                                                                                                                                                                                                     | Where this report changes                                     |
| --- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------- |
| 1   | Sealed envelopes use only the repo's `x25519-hkdf-sha256-aes-256-gcm` path (`packages/effect/infra/src/crypto/x25519.ts`, `apps/api/shared/src/core/modules/secrets/sealed-box.ts`) plus `cli-prompt`. `x25519-xsalsa20-poly1305` and `age` are removed. | §4.3.1 `SealedSecret`; §5.2 `sealedSecretSchema`; §10.3–10.4. |
| 2   | The claim/pair secret is CLI-generated per run (32 random bytes, hash-only state, URL fragment), not derived from `AUTH_SECRET`. 09's `deriveSessionBootstrapToken(AUTH_SECRET)` is not kept.                                                            | §10.4; §12.2; §12.4; open question 13.                        |
| 3   | Every mutating procedure is claim-gated, including `session.mesh.join`, `session.mesh.token` and `session.probeDatabase` (today `joinMesh`/`issueMeshToken`/`probeDatabase`). `issueMeshToken` is CLI-only and never exposed to the hosted UI.           | §4.1; §3.2 mesh/probe rows; §10.                              |
| 4   | The engine's `3100` stays internal. The CLI bridge uses `DEPLOYER_SESSION_BIND=127.0.0.1:3010` (or UDS), holds the engine token, and is a typed pass-through with no run state/event buffer.                                                             | §3.1 transport map; §4.7 step 2; §7; §10.4; §12.5.            |

What this report changes, concretely:

- **Crypto:** `SealedSecret` / `sealedSecretSchema` accept only `cli-prompt` and
  `x25519-hkdf-sha256-aes-256-gcm`; the envelope carries `v`, `keyId`,
  `ephemeralPublicKey`, `nonce`, `ciphertext`, and the AAD
  (`sessionId`, `revision`, `field`, `commandId`, `expiresAt`). No libsodium
  box, no `age`. The local engine contract may additionally receive `plaintext`
  already resolved by the CLI; that is not a sealed envelope and never crosses
  the relay.
- **Claim:** the target removes `deriveSetupClaimToken(AUTH_SECRET)` from the
  setup path. The CLI mints a per-run claim; the orchestrator verifies its hash
  (or the CLI bridge token), never a value derived from `AUTH_SECRET`. 09's
  `credential.kind = 'bootstrap'` becomes `kind = 'bridge'` (the per-process
  token file); `kind = 'claim'` remains.
- **Authorization:** `session.mesh.join`, `session.mesh.token` and
  `session.probeDatabase` (today `joinMesh`/`issueMeshToken`/`probeDatabase`)
  are in the same claim/session-token gate as `apply`/`cancel`/`retry`.
  `issueMeshToken` is not routed to the hosted UI.
- **Network:** the browser/UI never calls `3100`. The CLI bridge listens on
  `DEPLOYER_SESSION_BIND=127.0.0.1:3010` (or UDS); the engine listens on `3100`
  inside the compose network only. The bridge is a typed oRPC pass-through: it
  holds the engine token and no run state/event buffer.
- **Token file:** `SETUP_SESSION_TOKEN_FILE` is the CLI bridge's per-process
  token file, not an engine token; the bridge holds the engine token in memory
  and never exposes either to the browser.
- **Relay:** the wire is the outer `setupRelayContract` envelope; the inner
  `setupSessionContract` payload is ciphertext (report 06/07).

The result: report 09's session envelope, report 13's security rules, and this
report's decision engine are one design, not three.

**One-line rule:** 09 owns who may call and how the stream is framed; 10 owns
what the call means and what is durable. Where they disagree on the engine, 10
wins; where they disagree on the API envelope, token or revision CAS, 09 wins.

---

## 13. Open questions

| #   | Question                                                                                                           | Recommendation                                                                                                                                                                                                    |
| --- | ------------------------------------------------------------------------------------------------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 1   | Is the setup contract a new `@deployer/setup-contracts` package or a module in `@deployer/orchestrator-contracts`? | **Resolved by §6b / §12:** `@deployer/setup-contracts` (new domain package), `setupSessionContract`, `/setup/session/*`; payload schemas stay in `@deployer/contracts-entities`.                                  |
| 2   | Does the relay implement oRPC forwarding, or is it a transparent WS pipe?                                          | oRPC peer with a typed router that forwards the same `session.*` procedures. It validates shapes, never business fields. This is the only way to keep "no bespoke frames" while preserving the relay's role.      |
| 3   | Is `@deployer/configurator-protocol` deleted?                                                                      | Reduce it to `PROTOCOL_VERSION` + `negotiate` + the UI/CLI version matrix; delete the command/event unions. If the contract package owns version metadata, delete the package.                                    |
| 4   | Who executes remote enrollment?                                                                                    | The BFF (`RemoteEnrollmentService`), because it owns `@deployer/fleet-contracts` and the mesh client. The orchestrator persists the returned facts and converges the swarm.                                       |
| 5   | Does `setup_done` mean "provisioned" or "converged"?                                                               | Provisioned (database + schema + admin). `succeeded` means converged. This is what makes a handover retry safe and `deployer status` honest.                                                                      |
| 6   | Is the browser probe a gate for "Continue"?                                                                        | No. The engine's server-side verification is authoritative; the browser probe is advisory, displayed as a warning with the URL. A CLI-only install has no browser to probe.                                       |
| 7   | Can a remote node run a managed web app?                                                                           | Default no: force `api-only` for remote joins; the dashboard is a cluster service owned by the founding fleet. Allow it only with an explicit fleet grant.                                                        |
| 8   | Can an apply be cancelled after the gate?                                                                          | No. Use 09's `CANCEL_NOT_POSSIBLE`; 10's `SETUP_NOT_CANCELLABLE` is the same outcome but the wire code should be 09's. Before the gate, cancel is free.                                                           |
| 9   | Where do secrets live during an apply?                                                                             | In orchestrator memory, one operation. CLI prompt is the default; sealed-to-CLI is the fallback for a headless browser. Never SQLite, never the relay.                                                            |
| 10  | Should `node_config.database_url` be encrypted at rest?                                                            | Keep the plaintext row for now (the SQLite file is on the node's data volume; treat read access to that directory as root-equivalent), document it, and add a sealed-column migration when a secret store exists. |
| 11  | Do we keep the last N runs?                                                                                        | One active run + the last terminal run per node; a `--purge` clears the journal. Enough for diagnostics without a history product.                                                                                |
| 12  | What is the exact step for `managedWeb` on the local provisioning path?                                            | Write `platform_db.app_config.managed_web_app.enabled` inside in-process provisioning's `seed_initial_data` transaction. If that is too coupled, add a `configure_platform` step before `register_node`.          |
| 13  | Does the CLI or the orchestrator own the local session token?                                                      | **Resolved in §12:** the orchestrator issues the random bearer; the CLI holds it in memory and re-opens with the claim or CLI bridge token. The CLI generates the per-run claim, not the bearer.                  |
| 14  | What happens to `setup.<host>` in the hosted-UI model?                                                             | It is a redirect/done page owned by the orchestrator (or the CLI's local server); the bookmark must answer. Same rule as today: rewrite, never delete.                                                            |

---

## 14. References

### Related reports

- [`01-command-surface.md`](./01-command-surface.md) — `deployer start`/`join` UX, exit codes.
- [`02-cli-nest-effect-runtime.md`](./02-cli-nest-effect-runtime.md) — CLI Nest/Effect runtime.
- [`06-configurator-protocol.md`](./06-configurator-protocol.md) — protocol/version negotiation (the setup contract supersedes its command/event unions).
- [`07-relay-service.md`](./07-relay-service.md) — relay sessions, pairing, forwarding.
- [`08-cli-tunnel-client.md`](./08-cli-tunnel-client.md) — outbound WS, reconnect, backpressure.
- [`09-orchestrator-session-api.md`](./09-orchestrator-session-api.md) — the local HTTP/SSE host that exposes this contract.
- [`11-versioning-artifacts-registry.md`](./11-versioning-artifacts-registry.md) — deployment/UI/protocol versions and the upgrade matrix.
- [`12-local-dev-env.md`](./12-local-dev-env.md) — env names, precedence, local compose.
- [`13-security-secrets.md`](./13-security-secrets.md) — full threat model, sealing, relay trust.
- [`14-migration-rollout.md`](./14-migration-rollout.md) — cross-cutting rollout plan.
- [`15-observability-testing.md`](./15-observability-testing.md) — logs, metrics, failure injection, e2e.

### Docs

- `docs/architecture/cli-online/00-shared-brief.md` — mission, deployment modes, stack reuse, required report format.
- `docs/architecture/cli-online/00-stack-alignment.md` — binding oRPC/Nest/Effect contract and transport rules.
- `docs/architecture/14-orchestrator.md` — boot authority, phases, gate, modes.
- `docs/architecture/15-configurator.md` §15.9 — what setup is and is not.
- `docs/architecture/03-configurator-protocol.md` — revisions, snapshots, reconnect (superseded by the oRPC contract where it conflicts).
- `docs/architecture/02-cli-onboarding.md` — first-run flow; its §2.7 deletion table is superseded for the engine (§2.3).
- `docs/architecture/08-boot-sequences.md` — node lifecycle.
- `docs/architecture/13-readiness-and-preflight.md` — readiness/preflight conventions.

### Code inspected

- `apps/api/tier/orchestrator/src/modules/setup-wizard/{setup-gate.service,wizard-state.service,wizard.controller,wizard-stream.service,wizard-upstream.service,mesh-onboarding.service,wizard.module}.ts`
- `apps/api/tier/orchestrator/src/modules/setup-health/{setup-phase.service,setup-phase.types,setup-run,setup-readiness.indicator,setup-health.controller}.ts`
- `apps/api/tier/orchestrator/src/modules/setup-session/{setup-session.service,setup-session.module}.ts`
- `apps/api/tier/orchestrator/src/modules/setup-cluster/services/{cluster-orchestrator,swarm-bootstrap,setup-preflight,node-agent-launcher}.service.ts`
- `apps/api/tier/orchestrator/src/modules/setup-progress/services/orchestration-stream.service.ts`
- `apps/api/tier/orchestrator/src/modules/setup-handover/services/{handover-orchestrator,ingress-handover,api-readiness-watcher}.service.ts`
- `apps/api/tier/orchestrator/src/modules/setup-ingress/services/bootstrap-ingress.service.ts`
- `apps/api/tier/orchestrator/src/modules/setup-install/install-job/{install-job.service,install-job.payload,install-job.timeline,install-job.redact}.ts`
- `apps/api/tier/orchestrator/src/modules/orchestrator/{orchestrator.service,phase-runner,setup-completion.service}.ts`
- `apps/api/tier/orchestrator/src/app.module.ts`, `src/main.ts`
- `apps/api/shared/src/core/modules/setup/services/{initialization,local-initialization,remote-initialization,setup-step-tracker,setup-event}.service.ts`
- `apps/api/shared/src/core/modules/setup/{setup-preflight,setup-claim,setup.errors}.ts`
- `apps/api/shared/src/core/modules/bootstrap/bootstrap-orchestrator.service.ts`
- `apps/api/shared/src/core/modules/node-state/local-node-config.service.ts`
- `apps/api/tier/bff/src/modules/setup/{controllers/setup.controller,services/post-setup-destination.service,services/post-setup-verification.service,setup.module}.ts`
- `apps/api/tier/orchestrator/src/modules/service-release/{service-database,service-database-bootstrap}.ts`
- `packages/contracts/entities/src/entities/setup/index.ts`
- `packages/contracts/entities/src/entities/swarm/swarm-config.schema.ts`
- `packages/contracts/bff/modules/setup/{index,app.contract,preflight.schema}.ts`
- `packages/contracts/orchestrator/modules/orchestrator/index.ts`
- `packages/orchestrator/src/{phase,gate,client,runner,resources}.ts`
- `packages/nest/schema/src/local/node-config.ts`
- `packages/node-state/src/nodes/node-config.repository.ts`
- `packages/configurator-protocol/src/{commands,events,channel,version}.ts`
- `packages/transport/orpc/src/**` (builders, `observable`, error catalog)
- `apps/setup/src/lib/setup/{machine,validation,draft,tasks,surface,verification,complete}.ts`
- `apps/setup/src/lib/server/{boot,forward,claim,claim-runtime,origin}.ts`
- `apps/setup/src/proxy.ts`, `src/instrumentation.ts`
- `apps/cli/src/{main,commands,api,device-flow,credentials}.ts` (current CLI; no setup commands yet)
