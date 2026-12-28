# 17 — Implementation Plan: CLI, Hosted Setup, Relay, and Dual-Mode Releases

| Field        | Value                                                                       |
| ------------ | --------------------------------------------------------------------------- |
| Status       | **Proposed for approval** — no code changed                                 |
| Date         | 2026-12-03                                                                  |
| Architecture | [`16-master-architecture.md`](./16-master-architecture.md)                  |
| Review log   | [`00-review-log.md`](./00-review-log.md)                                    |
| Rule         | One phase at a time; each phase has a gate, a rollback, and a deletion list |

---

## 1. How to use this plan

- **Phase 0 is mandatory before any presenter change.** It fixes the P0 setup
  defects and establishes the contracts/schema. Without it, every later phase
  inherits a broken handover.
- **Local-first.** Phases 1–3 must work on a developer machine with no hosted
  relay and no online registry.
- **Hosted second.** Phase 4 adds the relay/tunnel/hosted UI. Production mode is
  structurally wired but not declared usable until Gate D.
- **Registry third.** Phase 5 makes the signed registry the default; local-build
  remains an explicit override.
- **Client surface fourth.** Phase 6 completes the documented CLI commands.
- **Delete last.** Phase 7 removes the replaced paths only after Gate E.

Each phase lists: goal, work packages, files, contracts, tests, gate, rollback,
and deletions.

---

## 2. Global principles

1. **No parallel stack.** Every wire surface is oRPC; every command is an
   `EffectCommandRunner` whose `execute()` is an Effect program; every service is
   `Context.Service` + `static live`. Command dependencies come from **Effect
   DI**, not NestJS constructor injection.
2. **No second setup engine.** The orchestrator owns validation, persistence,
   provisioning, phases, gate, handover and withdrawal.
3. **No second Docker owner.** Orchestrator owns Swarm/host containers;
   CLI owns the Compose project.
4. **No tracked Compose edits.** Untracked `-f` override or UDS only.
5. **No secret in a log/snapshot/event/metric label.**
6. **No production fallback to local artifacts/endpoints.**
7. **Every phase leaves the existing Compose stack bootable.**

---

## 3. Phase 0 — Contracts, schema, and P0 fixes

### Goal

Establish the typed setup/release contracts, the local SQLite journal, the
lifecycle contract additions, and fix the setup defects that would invalidate
every later phase.

### Work packages

#### 0.1 Create `@deployer/setup-contracts`

New package `packages/contracts/setup/`:

```text
package.json
index.ts
modules/session/setup-session.contract.ts
modules/relay/setup-relay.contract.ts
modules/relay/setup-tunnel.contract.ts
modules/relay/configurator-control.contract.ts
modules/security/envelope.ts
modules/security/sealed-secret.ts
```

Exports:

- `.` — session + security schemas.
- `./session` — inner engine contract.
- `./relay` — outer browser contract + tunnel contract + control contract.
- `./security` — `SealedEnvelope`, sealed-secret schemas, error codes.

Shared payloads stay in `packages/contracts/entities/src/entities/setup/`.
No duplicate Zod definitions.

#### 0.2 Add the local setup journal

New schema/migration in `packages/nest/schema/src/local/`:

- `setup_run`
- `setup_run_step`
- `setup_run_operation`

Repository in the orchestrator:

```text
apps/api/tier/orchestrator/src/modules/setup-engine/repositories/setup-run.repository.ts
```

#### 0.3 Fix the P0/P1 setup defects

- `SetupCompletionService.markDone()` writes `configuredAt`.
- `SetupGateService.writeChoices()` persists `swarmConfig`, remote `strategy`,
  `managedWeb`, database.
- Gate writes `setup_in_progress`.
- `SetupPhase.isReady()` is a latch; a failure after open does not close it.
- `retryHandover` becomes phase-aware (`failedPhase`).
- In-process provisioning emits `completed` only after `markDone` + ingress swap.
- `managedWeb` is persisted, not read from the in-memory payload.

#### 0.4 Add orchestrator lifecycle procedures

In `packages/contracts/orchestrator/modules/orchestrator/index.ts`:

- `quiesce`, `resume`
- `upgrade.plan`, `upgrade.begin`, `upgrade.apply`, `upgrade.status`,
  `upgrade.rollback`
- `platformLogs`, `restartPlatformService`

Mutating procedures require `x-deployer-control`; read-only `status`/`services`/
`gate` stay open.

#### 0.5 Add the typed env contract

New `packages/config/env/src/deployer.ts`:

- `DEPLOYER_ENV`, `DEPLOYER_IMAGE_SOURCE`, `DEPLOYER_LOCAL_STACK`
- `DEPLOYER_RELEASE_REGISTRY`, `DEPLOYER_RELEASE_VERSION`,
  `DEPLOYER_RELEASE_MANIFEST_URL`
- `DEPLOYER_SETUP_URL`, `DEPLOYER_RELAY_URL`
- `DEPLOYER_SESSION_BIND`, `DEPLOYER_ORCHESTRATOR_URL`,
  `DEPLOYER_ORCHESTRATOR_SOCKET`
- `DEPLOYER_CONTROL_TOKEN_FILE`, `DEPLOYER_STATE_DIR`
- `DEPLOYER_API_URL`, `DEPLOYER_TOKEN_FILE`

Spread the shared deployment-mode keys into `apiEnvSchema`; keep CLI-only keys in
`deployerEnvSchema`.

#### 0.6 Extract the generic WebSocket gateway

- Extract `attachOrpcWebSocket` from
  `packages/mesh/server/src/mesh-websocket.ts` into a reusable helper
  (`packages/transport/orpc/src/websocket/` or a new
  `packages/transport/ws/`).
- Keep `attachMeshWebSocket` as a thin wrapper; no behavior change.
- Reuse the same helper in the relay and the CLI tunnel.

### Tests

- Contract compile/type-check; no duplicate schema.
- Local migration applies; journal round-trips.
- P0 regression tests: `configuredAt`, full choices, `setup_in_progress`, gate
  latch, phase-aware retry, completion ordering.
- `docker compose config -q` for dev/prod/services.
- Existing orchestrator/setup tests remain green.

### Gate A

- Type-check across touched workspaces.
- DI graph/import checks pass.
- Compose validation passes.
- P0 regression tests pass.
- No behavior change outside setup internals.

### Rollback

Revert the phase; no data migration is destructive (new tables only).

### Deletions

None.

---

## 4. Phase 1 — CLI runtime, read-only commands, auth foundation

### Goal

Turn `apps/cli` into a **NestJS + nest-commander + Effect** application and ship
`status`, `version`, `doctor`, `login`, `logout`, `whoami` with the output/exit
contract.

### Work packages

#### 1.1 CLI runtime (nest-commander)

```text
apps/cli/src/runtime/effect-command.ts     # thin adapter: re-exports + runner + bootstrap
apps/cli/src/runtime/commander-errors.ts   # CommandFactory error/exit mapping
apps/cli/src/main.ts                       # CommandFactory.run(CliModule)
apps/cli/src/cli.module.ts                 # imports command modules
apps/cli/src/modules/local/local-commands.module.ts
apps/cli/src/modules/client/client-commands.module.ts
apps/cli/src/modules/setup/setup-commands.module.ts
apps/cli/src/commands/local/status.command.ts
apps/cli/src/commands/local/version.command.ts
apps/cli/src/commands/local/doctor.command.ts
apps/cli/src/commands/auth/login.command.ts
apps/cli/src/commands/auth/logout.command.ts
apps/cli/src/commands/auth/whoami.command.ts
apps/cli/src/runtime/cli-output.ts
apps/cli/src/runtime/cli-signals.ts
apps/cli/src/runtime/cli.module.ts         # EffectHost/EffectRuntime imports only
```

- `runCliCommandFactory(CliModule)` wraps `nest-commander` `CommandFactory.run`
  with `abortOnError: false`, the error handler, and `process.exit`.
- Each command is `@Injectable()`, extends `EffectCommandRunner<Options>`, has
  `@Command`/`@Option`, and is listed in a module's `providers`.
- **No NestJS DI for domain services.** Command constructors are empty or take
  only the runtime bridge. `execute(args, options)` is an `Effect.gen` that
  yields `Context.Service` tags (Effect DI).
- Add a narrow lint ledger override for `@Injectable()` command adapter classes
  only. Domain services stay `Context.Service` + `static live`.
- Use `createModuleContext`/`createGlobalModule` for every CLI module, call
  `assertRequirementsMet(CliModule)` before boot, configure the boundary once,
  and add an `assertEveryProviderResolves` DI smoke test. No bare `@Module`.
- `EffectCommandRunner.run` is the only async boundary; it calls
  `EffectHost.run(execute(...))`, sets `process.exitCode`, and returns.
  `EffectCommandRuntimeBootstrap` installs the host once on module init.
- Command modules register command classes and the runtime bridge only; they do
  not provide `StatusService`, `DockerEngine`, `BffClient`, etc.
- Reuse `provideRequest` + `handle`; map `ORPCError`/domain errors to exit codes.
- Output: `--json` stdout, progress stderr, `--quiet`.
- Shell reference: `tooling/dependency-builder/src/main.ts`,
  `build.command.ts`, and `archive/apps/api/tier/bff/src/cli.ts`. The adapter
  deliberately replaces their constructor-injection style with Effect DI.

#### 1.2 Mode and config

- `DeploymentMode` in Effect context, resolved once.
- `ArtifactResolver` interface (implementation in Phase 5).
- Profile store `~/.config/deployer/config.json` (`0600`, non-secret).
- Credentials v2 origin-scoped store.

#### 1.3 Local read-only commands

- `status`: `NodeConfigRepository`, `DockerEngine`, `SwarmCluster`,
  `deriveNodeState`, orchestrator `status/services` when reachable.
- `version`: CLI/build/protocol/UI/deployment; `--json`.
- `doctor`: `runSetupPreflight` + config/engine/db/orchestrator/artifact checks.
- `logout`, `whoami` (local part).

#### 1.4 Auth foundation

- Register Better Auth `bearer()` (or mint scoped `dk_` API key).
- Add `apps/dashboard/src/app/device/page.tsx` approval page.
- Make `verificationUri` absolute (`APP_URL/device`).
- Device-flow client uses the typed auth path; raw `fetch` only for the Better
  Auth endpoints.
- Add `auth.session` + `system.info` contracts for `whoami`/version.

### Tests

- Command runtime: `CommandFactory` wiring, `@Command`/`@Option` classes,
  help/version, exit codes, JSON, interruption.
- `status` with Docker down/platform down.
- `doctor` exit codes 0/4/5.
- Device flow pending/success/denied/expired.
- Credential file mode and origin scoping.

### Gate

- `deployer status --json` is correct on a fresh, stopped and running node.
- `deployer version --json` reports three versions separately.
- `deployer doctor` exits 0/4/5 for healthy/degraded/engine-down.
- `deployer login` completes against a dev BFF with the `/device` page.
- No command body contains `async`/`await` outside the action boundary.

### Rollback

Keep the old CLI entry behind a feature flag (`DEPLOYER_CLI_RUNTIME=legacy`)
until Phase 2; the new commands are additive.

### Deletions

None yet; old `api.ts`/`commands.ts` remain behind the flag.

---

## 5. Phase 2 — Local lifecycle (start/stop/join)

### Goal

Make `deployer start`, `stop`, `join` and the local Compose lifecycle work
without `install.sh`, while preserving the existing Compose stacks.

### Work packages

#### 2.1 ComposeStack

```text
apps/cli/src/modules/compose/compose-stack.service.ts
apps/cli/src/modules/compose/compose-stack.types.ts
```

- Only subprocess allowed: `docker compose`.
- `up`, `down`, `build`, `config`, `ps` for the project's own services.
- Never inspect Swarm services/volumes/health via the CLI.
- Never edit tracked Compose files.
- Optional generated override (`-f`) for `127.0.0.1:3100` or UDS mount.

#### 2.2 OrchestratorClient

```text
apps/cli/src/modules/orchestrator/orchestrator-client.service.ts
```

- `createORPCClient` + `OpenAPILink` + `createEffectClient`.
- `DEPLOYER_ORCHESTRATOR_URL` / `_SOCKET`.
- `x-deployer-control` from `DEPLOYER_CONTROL_TOKEN_FILE`.
- `status`, `services`, `boot`, `quiesce`, `resume`.

#### 2.3 Local lifecycle commands

- `start`: ensure Compose `svc-orchestrator`; call `orchestrator.boot()`;
  if setup needed, open the configurator session (Phase 3); else wait for
  convergence.
- `stop`: `orchestrator.quiesce()`, then `docker compose down` without volumes;
  leave Swarm only for a single-node founder; `--purge` uses a volume whitelist.
- `join`: validate target/token; open the remote setup session; apply; write a
  non-secret join record.
- `logs`/`restart <platform-service>`: orchestrator `platformLogs` /
  `restartPlatformService`.

#### 2.4 Upgrade state placeholders

- Add `UpgradeCoordinator` skeleton and `upgrade_*` state writes; full registry
  resolution lands in Phase 5.

### Tests

- `start` from stopped reaches healthy on a clean VM.
- `stop` preserves volumes and `node_config`; `start` restores.
- Single-node vs multi-node stop behavior.
- `--purge` idempotent; foreign holder refused.
- `join` on a fresh node; same-cluster no-op.
- `scripts/e2e/prod-handover.sh` still passes.
- Compose config unchanged.

### Gate B (partial)

- `deployer start/stop` round-trip on a clean VM without `install.sh`.
- No tracked Compose edit; no `docker service`/`docker swarm` shell-outs in
  `apps/cli`.
- `status` reflects the lifecycle state.

### Rollback

Keep `install.sh` as the fallback; the new commands are behind
`DEPLOYER_CLI_LOCAL=1`.

### Deletions

None; `install.sh` remains the fallback.

---

## 6. Phase 3 — Setup engine, local bridge, local setup UI

### Goal

Serve the setup engine contract, persist the run, and complete a first run
locally through the CLI bridge and the static setup UI.

### Work packages

#### 6.1 Orchestrator setup engine

```text
apps/api/tier/orchestrator/src/modules/setup-engine/
  setup-engine.module.ts
  controllers/setup-session.controller.ts
  services/setup-run.service.ts
  services/setup-configuration.service.ts
  services/setup-validation.service.ts
  services/setup-snapshot.service.ts
  services/setup-events.service.ts
  repositories/setup-run.repository.ts
```

- `@Implement(setupSessionContract.session.*)` with `procedure(...).effect(...)`.
- `SetupRunService` authoritative; `SetupGateService.open` collaborator.
- `session.events` = event iterator; snapshot first, then deltas after
  `afterSequence`.
- Claim/session token; every mutation gated.
- No secret in snapshot/draft/event/journal.

#### 6.2 CLI local session client + bridge

```text
apps/cli/src/modules/session/local-session.client.ts
apps/cli/src/modules/session/session-bridge.service.ts
apps/cli/src/modules/session/bridge-router.ts
```

- `LocalSessionClient` typed oRPC to orchestrator `/setup/session`.
- Bridge on `DEPLOYER_SESSION_BIND=127.0.0.1:3010` or UDS.
- Bridge is a typed pass-through; holds engine token; no run state/event buffer.
- `configure` and first-run `start` open the session and print the local URL.

#### 6.3 Setup UI static artifact

```text
apps/setup/ui/
  index.html
  src/
    transport/channel.ts
    transport/orpc-http.ts
    transport/orpc-ws.ts
    screens/*
    runtime-config.ts
```

- Vite/React; reuse the current client-only wizard components/logic.
- `setup-runtime.json` selects local bridge vs hosted relay.
- No Next imports in the artifact.
- `apps/setup` keeps the Next local shim: `/setup/*`, `/api/auth/*`, claim edge,
  boot gate.
- Remove `packages/ui/src/components/setup/**` only after no consumer.

#### 6.4 Setup engine integration

- `SetupRunService.apply` re-validates, persists all choices, writes
  `setup_in_progress`, calls `SetupGateService.open`.
- Gate at `installing`/`launching`; latch.
- In-process provisioning (`InstallJobService.runLocalProvisioning`) remains canonical; `LocalInitializationService` becomes legacy.
- `RemoteInitializationService` enrollment writes move to the orchestrator.

### Tests

- Local first run through the bridge and UI.
- Snapshot/replay, refresh, reconnect.
- Apply idempotency (`operationId`), revision CAS, cancel pre-gate, retry
  phase-aware.
- No secrets in snapshot/events/journal.
- P0 regression: `configuredAt`, full choices, gate latch.
- Existing setup app legacy path still works.

### Gate B (complete)

- Local first run reaches the dashboard without a hosted relay.
- Browser refresh/reconnect resumes correctly.
- `deployer configure` opens a read-only session on a configured node (apply
  refused until a reconfigure engine exists).
- Compose stack unchanged.

### Rollback

Keep the legacy setup app/`setupAppContract` path behind
`DEPLOYER_SETUP_ENGINE=legacy`; the new contract is additive.

### Deletions

None; the legacy path remains for dual-run.

---

## 7. Phase 4 — Hosted relay, tunnel, and hosted setup UI

### Goal

Ship the hosted relay and reverse-RPC tunnel, the E2E envelope, pairing, and
the hosted static UI. Production mode becomes structurally usable against
staging.

### Work packages

#### 7.1 Relay app

```text
apps/relay/
  src/main.ts
  src/app.module.ts
  src/modules/session/*
  src/modules/envelope/*
  src/modules/store/*
  src/modules/fanout/*
  src/modules/pairing/*
  src/modules/observability/*
  Dockerfile
```

- Standalone NestJS shell + oRPC router + Effect services + `ws` + Redis.
- Every relay module is `createModuleContext`; `assertRequirementsMet` at the
  root; boundary configured once; `assertEveryProviderResolves` smoke test.
- `setupRelayContract` HTTP + SSE; `setupTunnelContract` over WSS.
- Opaque `SealedEnvelope`; no inner contract import.
- Redis session store, pub/sub, reaper; no sticky sessions.
- Tunnel credential at upgrade; browser `__Host-` cookie; hashes only.
- Port `3021`; `RELAY_PORT`.

#### 7.2 CLI tunnel

```text
apps/cli/src/modules/tunnel/
  tunnel.module.ts
  tunnel-session.service.ts
  tunnel-socket.service.ts
  tunnel-router.ts
  setup-relay.client.ts
```

- Reverse-RPC: CLI serves `setupTunnelContract` via `RPCHandler` on the outbound
  socket.
- Reconnect with jittered backoff; relay recreates `RPCLink`; snapshot +
  `session.events({ afterSequence })`.
- Backpressure via iterator pull + `ws.bufferedAmount`.
- Terminal pairing approval; E2E key; `session.paired`.

#### 7.3 E2E security

- `packages/contracts/setup/modules/security/envelope.ts`.
- X25519/HKDF-SHA256/AES-256-GCM using the existing primitives.
- CLI-generated claim; commitment/keyMac; browser fragment.
- Sealed secrets; local prompt default; terminal apply code.

#### 7.4 Hosted UI

- Publish the Vite artifact to the CDN under `/v<ui>/`.
- `setup-runtime.json` with hosted relay transport.
- Browser pairing: fragment → describe → hello → events → paired.
- Hosted final sign-in handoff; no `/api/auth/*` proxy.

#### 7.5 Local optional relay

- Same relay binary with `MemorySessionStore`/`MemoryFanout`; optional compose
  file, not included by default.
- Direct bridge remains the preferred local path.

### Tests

- Relay session create/pair/revoke/expiry.
- Reverse-RPC tunnel; reconnect mid-apply; browser stream stays open.
- E2E: relay cannot decrypt/forge; claim never reaches relay.
- Secret sealing and terminal apply code.
- Hosted UI first run against staging.
- Failure matrix: relay down, WS drop, CLI kill, browser refresh, orchestrator
  restart, ingress swap, version mismatch, duplicate frames, slow consumer,
  expired session.
- Existing Compose stacks still boot.

### Gate C

- Hosted first run completes against staging.
- Reconnect/resume works; apply never restarts.
- Relay sees only envelope metadata/ciphertext.
- Compose stacks unchanged.

### Rollback

Hosted mode is behind `DEPLOYER_ENV=production` + `DEPLOYER_RELAY_URL`; local
mode remains on the bridge. A relay failure does not affect existing installs.

### Deletions

None; legacy setup remains for dual-run.

---

## 8. Phase 5 — Registry, signed manifest, upgrade

### Goal

Make the signed registry the production default and implement upgrade/rollback
with real version stamps.

### Work packages

#### 8.1 Release source

- Add root `release.json` (or use the BFF package temporarily) as the declared
  product version.
- Build-stamp `DEPLOYER_BUILD_VERSION`, `DEPLOYER_BUILD_SHA`,
  `DEPLOYER_BUILD_CHANNEL` into the CLI and every image.
- Delete hard-coded `.version('0.1.0')`.

#### 8.2 Manifest and resolver

```text
packages/release/src/manifest.ts
packages/release/src/resolver.ts
packages/release/src/signature.ts
packages/release/src/channel-index.ts
```

- Signed `release-manifest.json` (Ed25519, JCS canonical bytes).
- `images` closed typed map with digests; setup UI artifact hash/protocol.
- `ReleaseResolver` registry/local-build; fail closed.
- `DEPLOYER_RELEASE_REGISTRY` (not `DEPLOYER_REGISTRY`).
- Registry auth from Docker credential store/`X-Registry-Auth`.

#### 8.3 Release workflow

- New `.github/workflows/release.yml` building all platform images from the
  tier paths, including orchestrator and setup.
- Publish digests + signed manifest + channel index.
- Add `DEPLOYER_SETUP_IMAGE` and `DEPLOYER_SVC_ORCHESTRATOR_IMAGE` to
  `IMAGE_VARS`.
- Setup image retag to the Compose-generated name until `image:` is added.

#### 8.4 Upgrade

```text
apps/cli/src/modules/upgrade/
  upgrade.service.ts
  upgrade-journal.ts
  backup-gate.ts
```

- Resolve target manifest/digests.
- Verified backup; abort on failure.
- Replace orchestrator Compose image under a hold.
- Ask the new orchestrator to roll tier/agent.
- Stamp `deployerVersion`, `upgradedAtVersion`, `upgrade_*`.
- Rollback images/services; never auto-restore the DB.

#### 8.5 Version surfaces

- `version.get` oRPC; image labels
  (`org.opencontainers.image.version`/`revision`).
- `VersionCompatibilityService` over `VersionInfo`; join/mesh/upgrade gates.
- Write `schema_version`/`cluster_migration_state`.

### Tests

- Manifest schema/signature/canonicalization.
- Digest-pinned pull; missing/bad manifest fails closed.
- Local-build uses production Dockerfiles and `:local`.
- Upgrade from previous release; bad image rollback; `upgrade_failed` stamp.
- Setup/orchestrator included in release.
- Compose stacks unchanged.

### Gate D

- Production install pulls/verifies all images by digest.
- Local install builds the same production images locally.
- Upgrade/rollback matrix passes; version stamps correct.
- No production fallback to local.

### Rollback

Keep `scripts/install.sh`/`upgrade.sh` as wrappers until Gate D; the resolver
can be disabled with `DEPLOYER_IMAGE_SOURCE=local-build`.

### Deletions

None until Gate E; scripts delegate to the CLI.

---

## 9. Phase 6 — Client-mode command surface

### Goal

Complete the documented CLI client commands over typed BFF contracts.

### Work packages

#### 9.1 BFF contracts

- `projects.list/get`
- `services.list`
- `platform.health`
- `config.get/set/export/diff`
- `events.stream`
- `auth.session`, `system.info`
- `releases.list` `projectId`/`statuses[]`
- `mesh.describe`, `fleet.issueGuest.scope`

#### 9.2 CLI client commands

- `projects list/show/logs`
- `services list/redeploy`
- `deployments list/logs/create/rollback`
- `nodes list`
- `users list/invite`
- `health`
- `events`
- `containers exec`
- `env list/set/unset`
- `mesh admission/retry-admission/guests/connect`
- `config get/set/export/diff`

#### 9.3 Auth and output

- Origin-scoped credentials; `--api`/`DEPLOYER_API_URL` precedence.
- `--json`/`--quiet`; NDJSON streams.
- Exit codes 0–6; 401 → 6, 403 → 1, transport/5xx → 4/5 per canonical table.
- Deprecated aliases: `deploy`, `rollback`, `exec`, `mesh admissions`.

### Tests

- Command→contract table; every command has a typed procedure.
- Device flow end-to-end with `/device`.
- Auth/exit mapping; JSON output; streaming logs.
- No raw fetch except Better Auth endpoints.

### Gate

- Every documented client command works against the dev BFF.
- `deployer health --json | jq '.services[]'` works.
- `deployer login`/`logout`/`whoami` complete.
- No private CLI API.

### Rollback

Keep old commands behind `DEPLOYER_CLI_LEGACY=1` until Gate E.

### Deletions

None until Gate E; old `api.ts`/`commands.ts` remain behind the flag.

---

## 10. Phase 7 — Deletion and compatibility close

### Goal

Remove the replaced paths after all gates pass.

### Deletions

- `apps/setup` hosted Next wizard/proxy/claim/SSE; keep only the local shim.
- `setupAppContract` and the BFF setup half.
- `packages/configurator-protocol` command/event/Channel transport; keep only
  the protocol version/negotiation if still needed.
- `apps/cli/src/api.ts`, `apps/cli/src/commands.ts` legacy bodies.
- `packages/ui/src/components/setup/**` stale wizard.
- `scripts/upgrade.sh` tier-only body; delegate to CLI or delete.
- Stale docs: `02-cli-onboarding.md` deletion table, `11-cli-as-a-client.md`
  paths, `03/15` opaque-frame wording, port tables.
- Old `.env` compatibility aliases after one release.

### Gate E

- Upgrade from the previous release works in both modes.
- Compose stacks boot without the CLI.
- `prod-handover.sh` passes.
- Full acceptance matrix (online/local, join, restart, upgrade, reconnect,
  sealing, registry failure).
- Grep gates:
    - no `docker service`/`docker swarm`/`docker run` shell-outs in `apps/cli`;
    - no raw `/orchestrator/*` fetch in `apps/cli`;
    - no second `setupState` writer;
    - no `ConfiguratorCommand`/`ConfiguratorEvent` on the wire;
    - no `pairSecret`/`pairingCode` from the relay;
    - no `3110` references.

### Rollback

The previous release remains installable; the old paths are deleted only after
Gate E.

---

## 11. Cross-cutting workstreams

### Documentation

- Update `docs/architecture/01,02,03,08,11,14,15` to the new vocabulary.
- Add `docs/architecture/cli-online/` as the canonical CLI/setup docs.
- Update `docs/runbooks/install.md` and `upgrade.md`.
- Add ADRs for the decisions in `16-master-architecture.md` §1.

### Observability

- Structured JSON logs with correlation tuple.
- Metrics: relay sessions, tunnel reconnects, setup phases, upgrade outcomes,
  CLI command latency/exit codes.
- Traces: browser → relay → CLI → orchestrator.
- Redaction at source and sink; support code.
- No payloads/secrets in logs/metrics/traces.

### Security

- Threat model tests: malicious relay, stolen claim, stolen tunnel credential,
  stolen browser cookie, local session token, registry compromise.
- Secret sealing tests: AAD, nonce, replay, fingerprint.
- Terminal apply code tests.
- Claim/session token constant-time comparison.
- Image signature/digest tests.

### CI

- Host-only PR tier: contracts, command runtime, protocol, redaction, fake
  relay/orchestrator, Compose static validation.
- Nightly: Compose dev/prod first run, join, restart, upgrade, reconnect.
- Staging: hosted relay + hosted UI + registry.
- No Docker daemon required for the host-only tier.

---

## 12. File map

### Contracts

```text
packages/contracts/setup/...
packages/contracts/orchestrator/modules/orchestrator/index.ts
packages/contracts/bff/...
packages/contracts/entities/src/entities/setup/...
```

### CLI

```text
apps/cli/src/runtime/effect-command.ts   # EffectCommandRunner + EffectCommandRuntimeBootstrap
apps/cli/src/main.ts                     # CommandFactory.run(CliModule)
apps/cli/src/cli.module.ts
apps/cli/src/commands/local/*.command.ts
apps/cli/src/commands/client/*.command.ts
apps/cli/src/commands/setup/*.command.ts
apps/cli/src/modules/local/local-commands.module.ts
apps/cli/src/modules/client/client-commands.module.ts
apps/cli/src/modules/setup/setup-commands.module.ts
apps/cli/src/runtime/...
apps/cli/src/modules/compose/...
apps/cli/src/modules/orchestrator/...
apps/cli/src/modules/session/...
apps/cli/src/modules/tunnel/...
apps/cli/src/modules/upgrade/...
apps/cli/src/modules/client/...
```

### Orchestrator

```text
apps/api/tier/orchestrator/src/modules/setup-engine/...
apps/api/tier/orchestrator/src/modules/setup-{wizard,cluster,install,progress,handover,ingress,health}/...
apps/api/tier/orchestrator/src/modules/orchestrator/...
```

### Relay

```text
apps/relay/...
infra/docker/builder/relay/Dockerfile.relay
infra/docker/compose/docker-compose.relay.yml   # optional local only
```

### Setup UI

```text
apps/setup/ui/...
apps/setup/src/...        # local shim only after Gate E
infra/docker/builder/setup/Dockerfile.setup.prod
```

### Release

```text
packages/release/...
release.json
.github/workflows/release.yml
scripts/install.sh
scripts/upgrade.sh
scripts/bootstrap.sh
```

### Schema

```text
packages/nest/schema/src/local/setup-run.ts
packages/nest/schema/migrations/local/...
```

---

## 13. Acceptance matrix

| Scenario            | Gate B | Gate C | Gate D | Gate E |
| ------------------- | ------ | ------ | ------ | ------ |
| Local first run     | ✓      | ✓      | ✓      | ✓      |
| Hosted first run    | —      | ✓      | ✓      | ✓      |
| Join                | ✓      | ✓      | ✓      | ✓      |
| Restart             | ✓      | ✓      | ✓      | ✓      |
| Upgrade/rollback    | —      | —      | ✓      | ✓      |
| Reconnect mid-apply | —      | ✓      | ✓      | ✓      |
| Secret sealing      | —      | ✓      | ✓      | ✓      |
| Registry failure    | —      | —      | ✓      | ✓      |
| Compose unchanged   | ✓      | ✓      | ✓      | ✓      |
| No secrets in relay | —      | ✓      | ✓      | ✓      |
| Device login        | ✓      | ✓      | ✓      | ✓      |

---

## 14. Definition of done

- All five gates pass.
- `deployer` is the documented operator entrypoint.
- Hosted and local setup use the same UI, protocol and state machine.
- Relay sees only opaque envelopes; claim never reaches it.
- Orchestrator is the only setup decision engine and `node_config` writer.
- Production uses signed, digest-pinned registry images; local-build is an
  explicit override.
- Compose stacks still work unchanged.
- The old setup proxy, configurator unions, and legacy CLI raw paths are gone.
- Documentation and runbooks match the code.
- No open P0/P1 setup defects remain.
