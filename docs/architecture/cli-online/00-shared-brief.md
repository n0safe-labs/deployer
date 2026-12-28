# CLI + Online Setup Architecture — Shared Brief

Status: design phase. **No code changes.** These documents are the input to an
architecture review; implementation starts only after the operator approves.

## Mission

Build the CLI-first onboarding and client experience described by
`docs/architecture/02-cli-onboarding.md`, `docs/architecture/03-configurator-protocol.md`,
`docs/architecture/11-cli-as-a-client.md`, and `docs/architecture/15-configurator.md`,
using the existing orchestrator as the local engine, and make it work in two modes:

1. **Online (default)** — the wizard UI and relay are hosted; the CLI on the
   operator's machine dials the relay outbound; the relay proxies browser
   commands/events to the CLI; the CLI drives the local orchestrator. Setup
   container images, the tier, and the node agent come from a registry.
2. **Local development** — no hosted relay is required. Env variables point the
   CLI at the local setup UI, local relay (or direct orchestrator session API),
   local orchestrator, and local registry/images. The same command surface and
   the same protocol are used; only the endpoints change.

The CLI must eventually be the only thing that has to exist for a node to come
up. The current `apps/setup` wizard remains a supported presentation during the
transition, but the target architecture is the hosted UI + CLI tunnel model.

## Deployment modes (hard requirement)

The CLI must run in two deployment environments without forking the command
surface or the protocol:

| Mode                   | Image/tool source                                                                  | Setup transport                                            | Intended use                                                            |
| ---------------------- | ---------------------------------------------------------------------------------- | ---------------------------------------------------------- | ----------------------------------------------------------------------- |
| `production` (default) | real images from the online registry / release manifest                            | hosted setup UI + hosted relay                             | real installs; may be structurally wired before the hosted side is live |
| `local` / `dev`        | locally built **production** images and local tools (prod Dockerfiles, local tags) | local compose setup UI + local relay or direct session API | development and offline verification                                    |

Rules:

- The existing Docker Compose stacks (`docker-compose.prod.yml`,
  `docker-compose.dev.yml`, `docker-compose.services.dev.yml`, and the
  `common/**` includes) must keep working unchanged. The CLI must not require
  edits to them, must not make new services mandatory, and must not rewrite them
  at runtime.
- One image/tool resolver chooses between the registry and local builds. The
  command surface, protocol, and setup state machine are identical in both modes.
- `production` may be non-functional until the registry/hosted side exists, but
  it must fail clearly and must not silently fall back to local artifacts.
- `local` must be able to build/run the same production images locally (not a
  reduced dev image) and point the CLI at the local compose services.
- The setup container must remain a valid compose service in local mode. The
  hosted relay is optional in local mode; a direct local session bridge is
  acceptable.
- `deployer status`, `start`, `stop`, `upgrade`, and `doctor` must report which
  mode is active and where each artifact came from.

Exact variable names and precedence are owned by report 12; the recommended
baseline is `DEPLOYER_ENV=production|local` plus `DEPLOYER_IMAGE_SOURCE=
registry|local-build`, with flags able to override env for one run.

## Stack reuse and transport (hard requirement)

Everything must use the stack already in this repository. No parallel transport,
no bespoke JSON frame protocol, no second client layer.

### Contracts and clients

- Every wire surface is an **oRPC contract** in `packages/contracts/**`, built
  with the existing `@deployer/orpc-utils` builders (`standard`, `route`,
  `eventIterator`, `observable`, `streamed`, `standardDomainErrorContracts`).
- Servers implement contracts with `@deployer/nest-effect` `procedure(...)`
  (`@Implement` in Nest controllers) and the existing domain-error mapping.
- Clients are typed oRPC clients: `createORPCClient` with `RPCLink`,
  `OpenAPILink`, or `RPCLink` from `@orpc/client/websocket`. Inside Effect code,
  wrap with `createEffectClient` (`@orpc/effect`) so calls stay in the error
  channel, are interruptible, and use the existing `ServiceClient` /
  `effectClientFor` conventions where service-to-service.
- Reuse `@deployer/service-client` (`BaseClient`, `ServiceClientRegistry`),
  `@deployer/effect-orpc` (`handle`, `catchDomainErrors`), and the shared auth /
  access middleware. Do not re-implement retries, deadlines, actor forwarding,
  or error normalization.

### WebSocket and streaming

The repo already has the standard WebSocket RPC transport:

- server: `@orpc/server/websocket` `RPCHandler`, used by
  `packages/mesh/server/src/mesh-websocket.ts` (`attachMeshWebSocket`);
- client: `@orpc/client/websocket` `RPCLink`, used by
  `packages/mesh/client/src/websocket-link.ts` (`openWebSocketConnection`).

Reuse that pattern (and extract/generalize it only if a shared helper is
genuinely needed; keep the mesh wrapper working). The relay and CLI tunnel are
**oRPC RPC peers over one persistent WebSocket**, not custom frames.

For one-way event streams (setup progress, logs), use oRPC **event iterators**
(`eventIterator` / `observable()` / `streamed()`), which travel as SSE over HTTP.
Commands are ordinary unary oRPC calls; the “two-way” flow is commands in one
direction and event-iterator events in the other. Do not market or implement
“two-way SSE” as a new protocol: SSE is one-way. If a surface truly needs
bidirectional streaming, it uses the oRPC WebSocket transport, not a hand-rolled
socket.

### CLI command execution

The CLI uses the **`nest-commander` command-class pattern**, not a standalone
Commander tree. `CommandFactory.run(CliModule)` boots the Nest application
context and builds the command tree from `@Command` classes in modules.

- Each command is an `@Injectable()` class extending an Effect-aware
  `CommandRunner` adapter, with `@Command` metadata and `@Option` methods,
  listed in a module's `providers`.
- **No NestJS DI for domain services.** Command constructors do not inject
  `StatusService`, `DockerEngine`, `BffClient`, etc. The command body is
  `Effect.gen`, yielding `Context.Service` tags exactly like an oRPC `.effect()`
  handler. The only bridge is the `EffectHost` installed by
  `EffectCommandRuntimeBootstrap`; Effect DI provides every dependency.
- `EffectCommandRunner.run(args, options)` is the only async boundary. It calls
  `EffectHost.run(execute(...))` and sets `process.exitCode`.
- Command groups get their own Nest modules (`LocalCommandsModule`,
  `ClientCommandsModule`, `SetupCommandsModule`); `CliModule` imports them.
  These modules register commands and the runtime bridge, not domain services.
- No parallel descriptor registry, no second Commander program, no `make*`
  factory, no second DI container.

Reference pattern: `tooling/dependency-builder/src/main.ts`,
`tooling/dependency-builder/src/commands/build.command.ts`, and
`archive/apps/api/tier/bff/src/cli.ts`.

### Non-negotiables

- No `socket.io`, no raw `ws.on('message')` JSON switch, no custom event bus over
  the wire, no stringly-typed procedure paths.
- No duplicate Zod schemas: contracts/entities own the schemas and both sides
  import them.
- No duplicate setup state machine: the orchestrator owns it; the CLI/UI speak
  contracts.
- Browser-facing streaming uses the same oRPC contract and event-iterator
  semantics as the rest of the platform.

## Hard constraints

- **CLI stack:** NestJS + `nest-commander` command classes and modules, with
  **Effect DI only** for command dependencies. `CommandFactory.run(CliModule)`
  builds the command tree; each command is an `@Injectable()`
  `EffectCommandRunner` with `@Command`/`@Option`; `execute()` is an
  `Effect.gen` that yields `Context.Service`s, and `run()` calls
  `EffectHost.run(...)` as the only async boundary. Do not inject domain
  services through Nest constructors, build a standalone Commander tree, a
  second descriptor registry, a `make*` factory, or an `async` command body that
  re-implements Effect composition.
- **Service style:** `Context.Service` tag with `static readonly live`, no
  `make<X>()`, `serviceOver`, `Ports` record, or `implOverPorts` factories.
- **Effect requirements are yielded in the method that needs them**, not captured
  in a constructor closure.
- **No inbound connection to the node.** The CLI dials out. The relay never
  reaches `/orchestrator/*`.
- **Three versions, never collapsed:** deployment/build, UI artifact, protocol.
- **Secrets never cross the relay in clear.** Credentials are prompted locally or
  sealed to an ephemeral CLI key. The relay routes opaque frames.
- **Online is the default.** Local development is an explicit env-driven
  override, not a separate code path.
- **Reuse the orchestrator's setup/provisioning decisions.** Do not create a
  second setup state machine, a second migration runner, or a second Docker/swarm
  owner.
- **No compatibility shims in `v3/`.** If a current path is replaced, the report
  must say what is deleted, when, and what proves the replacement.
- **No edits to code or tests in this phase.** Each agent owns exactly one report
  file under `docs/architecture/cli-online/`.

## Baseline terminology

| Term                      | Meaning                                                                                                                                                                                                                                   |
| ------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Local mode**            | Commands that must work with no platform running: `status`, `start`, `stop`, `join`, `upgrade`, `doctor`, `version`. They read `node_config` and the local engine.                                                                        |
| **Client mode**           | Commands that need a running platform and call the API/BFF through typed contracts: `login`, `logout`, `configure`, `config *`, `projects *`, `services *`, `deployments *`, `nodes *`, `users *`, `health`, `logs`, `restart`, `events`. |
| **Orchestrator**          | The local process on the node. Owns Docker, swarm, ingress, setup gate, in-process provisioning, migrations, handover.                                                                                                                                |
| **Setup UI**              | The wizard presentation. Today `apps/setup` (Next). Target: a versioned static artifact served by the hosted side; locally served by the setup container.                                                                                 |
| **Relay**                 | Hosted session service. Owns session lifecycle, pairing, and an opaque browser↔CLI frame pipe. Not a platform service.                                                                                                                    |
| **Tunnel**                | The CLI's outbound WebSocket to the relay. Carries configurator protocol frames.                                                                                                                                                          |
| **Configurator protocol** | `@deployer/configurator-protocol`: commands, events, revisions, `PROTOCOL_VERSION`.                                                                                                                                                       |
| **Session API**           | The local HTTP/SSE surface the CLI exposes or consumes on `localhost:3100` so the browser UI's protocol can be adapted to the orchestrator.                                                                                               |
| **Registry mode**         | The CLI/orchestrator pull versioned images (tier, setup, node agent, optionally orchestrator) instead of building them locally.                                                                                                           |

## Baseline architecture hypothesis (validate or challenge)

```text
browser ──HTTPS/WSS──► hosted setup UI + relay ◄──outbound WSS── CLI on node
                                                              │
                                                              ├─ localhost:3100 orchestrator
                                                              └─ Docker / swarm / node_config

local dev: browser ──► local setup UI ──► local relay (or direct session API) ◄── CLI
```

- The CLI owns the setup session: it creates the session, dials out, validates
  locally, runs the implementation, and streams progress/logs.
- The orchestrator remains the only component that writes `node_config`, founds
  the swarm, provisions the database, runs migrations, retargets ingress, and
  withdraws setup.
- The setup UI remains presentation-only: no Docker socket, no `node_config`, no
  ingress volume.
- The CLI's local session API is the adapter between the configurator protocol
  and the orchestrator's existing setup APIs.

## Required report format

Each report must be a standalone Markdown document with:

1. **Header** — title, agent number, scope, status `draft`, date.
2. **Executive summary** — 5–10 bullets, including the decision you recommend.
3. **Current state** — what exists today, with file paths and line references.
   Separate "works" from "missing" and "conflicts with the target docs".
4. **Proposed design** — concrete components, responsibilities, interfaces, and
   data flow. Include TypeScript-shaped types/signatures where useful.
5. **Contracts and schemas** — new/changed oRPC contracts, Zod schemas, protocol
   messages, error codes.
6. **Module/file layout** — exact paths under `apps/cli`, `apps/setup`,
   `packages/*`, `apps/api/tier/orchestrator`, etc.
7. **Configuration/env** — every new env var, default, local-dev value, online
   value, and precedence rules.
8. **End-to-end flows** — numbered sequence diagrams for first run, join, restart,
   upgrade, reconnect, and local-dev.
9. **Failure modes** — timeouts, relay loss, CLI loss, browser refresh, ingress
   swap, duplicate apply, version mismatch.
10. **Security** — threat model, credentials, pairing, secret handling, relay
    capabilities, what the relay can see.
11. **Migration/rollout** — phases, feature flags, what is deleted, acceptance
    gates.
12. **Open questions** — decisions the operator must make, with a recommendation.
13. **References** — docs and code inspected.

Keep it specific. Prefer file paths, type names, and sequence numbers over prose.
Do not duplicate another report's scope; link to it by filename.

## Report assignments

| #   | File                                  | Scope                                                                                 |
| --- | ------------------------------------- | ------------------------------------------------------------------------------------- |
| 01  | `01-command-surface.md`               | Full CLI command tree, local vs client, flags, output, exit codes, UX                 |
| 02  | `02-cli-nest-effect-runtime.md`       | NestJS + nest-commander + Effect DI (no Nest DI for commands), module layout, testing |
| 03  | `03-local-lifecycle.md`               | `status/start/stop/join/upgrade/doctor/version` over node_config/engine/swarm         |
| 04  | `04-client-mode-auth.md`              | Login/device flow, tokens, typed API client, command→contract mapping                 |
| 05  | `05-hosted-setup-ui.md`               | Hosted static UI, versions, local fallback, what `apps/setup` becomes                 |
| 06  | `06-configurator-protocol.md`         | Protocol package, commands/events, revisions, reconnect, transport adapters           |
| 07  | `07-relay-service.md`                 | Relay deployment, sessions, pairing, credentials, persistence, ops                    |
| 08  | `08-cli-tunnel-client.md`             | Outbound WSS, reconnect, frame bridge, backpressure, Nest module                      |
| 09  | `09-orchestrator-session-api.md`      | Local session HTTP/SSE surface, orchestrator integration, host process                |
| 10  | `10-setup-decision-engine.md`         | Reuse gate/cluster/install/progress/handover; snapshot/apply semantics                |
| 11  | `11-versioning-artifacts-registry.md` | Three versions, release manifest, image registry, upgrade matrix                      |
| 12  | `12-local-dev-env.md`                 | Online default vs local env overrides, compose, registry, dev loop                    |
| 13  | `13-security-secrets.md`              | Claim/pairing, relay trust, secret sealing, threat model, TLS                         |
| 14  | `14-migration-rollout.md`             | Phased migration from current setup app, flags, deletion, compatibility               |
| 15  | `15-observability-testing.md`         | Logs/events, failure injection, e2e/CI, acceptance tests, metrics                     |

## Source documents to read first

- `docs/architecture/02-cli-onboarding.md`
- `docs/architecture/03-configurator-protocol.md`
- `docs/architecture/11-cli-as-a-client.md`
- `docs/architecture/15-configurator.md`
- `docs/architecture/14-orchestrator.md`
- `docs/architecture/08-boot-sequences.md`
- `docs/architecture/01-lifecycle-and-ownership.md`
- `docs/architecture/13-readiness-and-preflight.md`

## Source code to inspect first

- `apps/cli/src/{main,commands,api,device-flow,credentials}.ts`
- `apps/setup/src/**` (especially `proxy.ts`, `lib/server/*`, `lib/setup/*`)
- `packages/configurator-protocol/src/{commands,events,channel,version}.ts`
- `apps/api/tier/orchestrator/src/modules/setup-{wizard,cluster,install,progress,handover,ingress,health,session}/**`
- `apps/api/shared/src/core/modules/setup/services/{local-initialization,remote-initialization,initialization}.service.ts`
- `packages/contracts/bff/modules/setup/{app.contract.ts,index.ts}`
- `packages/nest/effect/src/{effect-host,effect-runtime,procedure}.ts` (and related)
- `apps/api/shared/src/server/service-client.ts`
- `apps/api/tier/bff/src/modules/setup/**`
- `infra/docker/compose/{docker-compose.prod.yml,docker-compose.dev.yml,docker-compose.services.dev.yml,common/**}`

## Rules for agents

- Do **not** edit application code, tests, package manifests, or another agent's
  report. Only write your assigned report file.
- Do **not** run `bun install`, builds, type-checks, or test suites. This is a
  read-and-design phase; `rg`, `sed`, `find`, `git`, and the docs are enough.
- Do **not** spawn additional subagents.
- If you find a conflict with this brief, state it in your report and recommend a
  resolution; do not silently widen scope.
- Cite exact paths and line numbers where possible.
- Write for an operator who will approve or reject the architecture: make the
  trade-offs explicit.
