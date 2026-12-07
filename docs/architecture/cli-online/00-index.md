# CLI + Online Setup — Architecture Review Index

Status: **implemented — local and hosted paths wired**. The architecture and
plan are approved by the implementation work; the current state, validation and
remaining operational gaps are in
[`18-implementation-status.md`](./18-implementation-status.md).

## Read in this order

1. [`16-master-architecture.md`](./16-master-architecture.md) — the approved-design
   proposal: components, contracts, state machines, flows, security, modes,
   versioning, and gates.
2. [`17-implementation-plan.md`](./17-implementation-plan.md) — the phased build,
   file map, acceptance matrix, and deletion plan.
3. [`18-implementation-status.md`](./18-implementation-status.md) — what is wired
   now, what is validated, and the remaining gaps.
4. [`19-hosted-setup-e2e.md`](./19-hosted-setup-e2e.md) — the real-browser
   end-to-end test for the hosted path.
5. [`00-shared-brief.md`](./00-shared-brief.md) — mission, constraints,
   terminology, baseline hypothesis, report contract.
6. [`00-stack-alignment.md`](./00-stack-alignment.md) — the binding oRPC / Nest /
   Effect / WebSocket / SSE rules and the final session-surface decision.
7. The 15 reports below, grouped by decision area.
8. [`00-review-log.md`](./00-review-log.md) — report status, accepted points,
   conflicts, and how they were resolved.

## Reports

### CLI foundation

| #   | Report                                                             | Question it answers                                                       |
| --- | ------------------------------------------------------------------ | ------------------------------------------------------------------------- |
| 01  | [`01-command-surface.md`](./01-command-surface.md)                 | What commands exist, local vs client, flags, output, exit codes           |
| 02  | [`02-cli-nest-effect-runtime.md`](./02-cli-nest-effect-runtime.md) | How nest-commander command classes/modules run through NestJS + Effect    |
| 03  | [`03-local-lifecycle.md`](./03-local-lifecycle.md)                 | How `status/start/stop/join/upgrade/doctor/version` work without a server |
| 04  | [`04-client-mode-auth.md`](./04-client-mode-auth.md)               | Login, credentials, typed API access, command→contract mapping            |
| 12  | [`12-local-dev-env.md`](./12-local-dev-env.md)                     | Online-by-default env contract and local-dev override                     |

### Hosted setup

| #   | Report                                                               | Question it answers                                   |
| --- | -------------------------------------------------------------------- | ----------------------------------------------------- |
| 05  | [`05-hosted-setup-ui.md`](./05-hosted-setup-ui.md)                   | What the hosted UI is, how the same UI runs locally   |
| 06  | [`06-configurator-protocol.md`](./06-configurator-protocol.md)       | The canonical browser↔CLI protocol                    |
| 07  | [`07-relay-service.md`](./07-relay-service.md)                       | The hosted relay, sessions, pairing, scaling, ops     |
| 08  | [`08-cli-tunnel-client.md`](./08-cli-tunnel-client.md)               | The CLI's outbound WSS and bridge to the orchestrator |
| 09  | [`09-orchestrator-session-api.md`](./09-orchestrator-session-api.md) | The local HTTP/SSE surface the CLI adapts             |
| 10  | [`10-setup-decision-engine.md`](./10-setup-decision-engine.md)       | What validates/provisions/decides setup, and where    |
| 13  | [`13-security-secrets.md`](./13-security-secrets.md)                 | Threat model, claim/pairing, sealed secrets           |

### Delivery

| #   | Report                                                                         | Question it answers                                        |
| --- | ------------------------------------------------------------------------------ | ---------------------------------------------------------- |
| 11  | [`11-versioning-artifacts-registry.md`](./11-versioning-artifacts-registry.md) | Three versions, release manifest, online registry, upgrade |
| 14  | [`14-migration-rollout.md`](./14-migration-rollout.md)                         | Phased path from today's setup app to the target           |
| 15  | [`15-observability-testing.md`](./15-observability-testing.md)                 | Logs, metrics, failure injection, e2e acceptance           |

## Decisions (resolved — approval requested)

The synthesis resolved every report conflict. These are the decisions the
operator is asked to approve; details are in
[`16-master-architecture.md`](./16-master-architecture.md).

| Decision         | Resolution                                                                                                                                                                                                           |
| ---------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| CLI runtime      | `nest-commander` command classes/modules via `CommandFactory.run(CliModule)`; `EffectCommandRunner.execute` is Effect DI; `EffectCommandRuntimeBootstrap` installs `EffectHost`; no Nest DI for command dependencies |
| Transport        | all wire surfaces are oRPC; event iterators/SSE; WebSocket RPC; no custom frames                                                                                                                                     |
| Tunnel direction | reverse-RPC: CLI serves `setupTunnelContract`, relay is the `RPCLink` client                                                                                                                                         |
| Local ownership  | orchestrator owns Docker/Swarm + `node_config`; CLI owns the Compose project lifecycle                                                                                                                               |
| Hosted UI        | Vite/React static artifact; `apps/setup` remains the local shim                                                                                                                                                      |
| Relay            | standalone `apps/relay`, Nest + oRPC + Effect + `ws` + Redis; port `3021`                                                                                                                                            |
| Session API      | `@deployer/setup-contracts`, `setupSessionContract`, `/setup/session/*`; engine `3100` internal; bridge `3010`/UDS                                                                                                   |
| Protocol         | two-layer E2E: outer `setupRelayContract`/`setupTunnelContract`, inner `setupSessionContract` ciphertext                                                                                                             |
| Setup engine     | orchestrator `SetupRunService`; SQLite `setup_run`; gate at `installing`/`launching`; phase-aware retry                                                                                                              |
| Versioning       | signed manifest + digest-pinned images; local-build override; three product versions separate                                                                                                                        |
| Modes            | `DEPLOYER_ENV=production                                                                                                                                                                                             | local`, `DEPLOYER_IMAGE_SOURCE=registry | local-build`; Compose unchanged |
| Security         | CLI-generated claim, terminal trust anchor, X25519/HKDF/AES-GCM, local prompt default                                                                                                                                |
| Migration        | 8 phases: contracts/P0 → CLI → local lifecycle → local setup → hosted → registry → client surface → deletion                                                                                                         |
| Acceptance       | Gate A–E matrix in `17-implementation-plan.md`                                                                                                                                                                       |

## Review gates

- **Gate A — architecture accepted:** all 15 reports read; conflicts resolved in
  the synthesis; no open question blocks the first implementation phase.
- **Gate B — local-first milestone:** CLI + local session + local setup UI works
  end to end on a dev machine with no hosted relay.
- **Gate C — hosted milestone:** relay + tunnel works with the hosted UI and the
  CLI's local orchestrator; secrets never traverse the relay in clear.
- **Gate D — registry milestone:** online registry is the default; local build
  remains an explicit override.
- **Gate E — deletion:** the old setup proxies/contracts are removed only after
  Gate D passes and an upgrade from the previous release is proven.

## Current-code caveat

The target documents are partly aspirational. The current implementation still
uses:

- `apps/setup` as a Next app with `/setup/*` and `/api/auth/*` proxies;
- `apps/cli` as a small direct-HTTP client with no local mode;
- `packages/configurator-protocol` as unused schemas;
- orchestrator setup modules that serve `/setup/*` and hand over to the BFF.

The migration report (14) owns the path from this state to the target; the
synthesis will not pretend the target already exists.
