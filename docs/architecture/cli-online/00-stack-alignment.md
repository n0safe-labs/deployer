# Stack Alignment — oRPC, NestJS, Effect

This is the binding implementation-stack contract for the CLI + online setup
architecture. It records what already exists, what must be reused, and the one
allowed transport shape. Reports that contradict this document are wrong unless
they explicitly propose a change to it.

## 1. What already exists

| Concern                       | Existing primitive                                                          | Location                                                                     |
| ----------------------------- | --------------------------------------------------------------------------- | ---------------------------------------------------------------------------- |
| Contract definition           | `oc.router`, `standard.*`, `route`, `eventIterator`                         | `packages/contracts/**`, `packages/transport/orpc`                           |
| Streaming contract            | `eventIterator`, `observable()`, `streamed()`                               | `packages/transport/orpc/src/observable/**`                                  |
| Server procedure              | `procedure(contract).effect(...)`                                           | `packages/nest/effect/src/requirements.ts`                                   |
| Effect-to-oRPC error boundary | `handle`, `catchDomainErrors`, `domainErrorInterceptor`                     | `packages/effect/orpc/src/**`                                                |
| HTTP oRPC host                | `createOrpcModule`, `ORPCModule`                                            | `apps/api/shared/src/server/orpc-host.ts`                                    |
| Service-to-service client     | `ServiceClient`, `effectClientFor`, `BaseClient`                            | `apps/api/shared/src/server/service-client.ts`, `packages/service-client/**` |
| Effect client wrapper         | `createEffectClient`                                                        | `@orpc/effect`                                                               |
| WebSocket server RPC          | `RPCHandler`                                                                | `@orpc/server/websocket`                                                     |
| WebSocket client RPC          | `RPCLink`, `WebSocketLinkTransport`                                         | `@orpc/client/websocket`                                                     |
| Hardened WS gateway           | `attachMeshWebSocket`                                                       | `packages/mesh/server/src/mesh-websocket.ts`                                 |
| Pooled WS connection          | `openWebSocketConnection`, `pooledLink`                                     | `packages/mesh/client/src/websocket-link.ts`, `pooled-link.ts`               |
| CLI command classes/modules   | `nest-commander` (`CommandFactory`, `@Command`, `CommandRunner`, `@Option`) | `tooling/dependency-builder/src/**`, `apps/cli/src/**`                       |
| Effect runtime host           | `EffectHost`, `EffectRuntime`                                               | `packages/nest/effect/src/effect-host.ts`, `effect-runtime.ts`               |
| Domain error catalog          | `standardDomainErrorContracts`                                              | `packages/transport/orpc/src/standard-errors.ts`                             |
| Env schema                    | `EnvService`                                                                | `packages/config/env/src/index.ts`                                           |

> `@orpc/*` is `2.0.0-beta.46` in the workspace catalog. Its `websocket`
> adapters are present and already used by the mesh transport. Do not add
> `socket.io`, `graphql-ws`, or a hand-rolled frame switch.

## 2. The one command execution pattern: nest-commander classes + modules

The CLI uses **`nest-commander` for the command surface but Effect DI for
everything inside it**. Nest is the parser/discovery/lifecycle shell; command
classes contain no injected domain services. The pattern is a thin adapter,
analogous to `@deployer/nest-effect`'s `procedure(...).effect(...)` wrapper for
oRPC.

```text
CommandFactory.run(CliModule)
  → Nest application context (lifecycle only)
  → EffectCommandRuntimeBootstrap injects EffectHost once
  → EffectCommandRunner.setHost(EffectHost)
  → nest-commander discovers @Command classes in modules
  → @Option methods define flags
  → EffectCommandRunner.run(args, options)       // the only async boundary
  → EffectHost.run(execute(args, options))       // Effect runtime
  → Effect.gen yields Context.Service tags       // Effect DI, not Nest DI
  → outcome → process.exitCode
```

The canonical shape:

```ts
@Command({
    name: 'status',
    description: 'Show this node’s state',
})
@Injectable()
export class StatusCommand extends EffectCommandRunner<StatusOptions> {
    // No constructor injection of StatusService/DockerEngine/etc.
    execute(_args: string[], options: StatusOptions) {
        return Effect.gen(function* () {
            const status = yield* StatusService // Effect DI
            return yield* status.read(options)
        })
    }

    @Option({ flags: '--json', description: 'Machine-readable output' })
    parseJson(): boolean {
        return true
    }
}
```

The adapter:

```ts
// apps/cli/src/runtime/effect-command.ts
export abstract class EffectCommandRunner<O> extends CommandRunner {
    private static host: EffectHostShape | undefined

    static setHost(host: EffectHostShape): void {
        EffectCommandRunner.host = host
    }

    abstract execute(
        args: string[],
        options: O
    ): Effect.Effect<CommandResult, CommandError, Requirements>

    async run(args: string[], options: O): Promise<void> {
        if (EffectCommandRunner.host === undefined) {
            process.exitCode = 1
            return
        }
        process.exitCode = await EffectCommandRunner.host.run(
            this.execute(args, options)
        )
    }
}
```

`EffectCommandRuntimeBootstrap` (an `@Injectable()` lifecycle provider in
`EffectCommandModule`) injects `EffectHost` once on module init and calls
`EffectCommandRunner.setHost(host)`; it clears it on module destroy. That is the
**only** Nest DI edge, and it is the runtime bridge, not domain DI. Command
classes receive no services through their constructor.

Rules:

- **Nest is the shell, not the DI container for command behavior.** Command
  classes are `@Injectable()` only so `nest-commander` can discover them. Their
  constructors are empty or accept only the runtime bridge; no `StatusService`,
  `DockerEngine`, `BffClient`, etc.
- **All command dependencies are Effect services.** `execute()` is
  `Effect.gen(function* () { const service = yield* ServiceTag; ... })`.
- **Command groups are modules** (`LocalCommandsModule`,
  `ClientCommandsModule`, `SetupCommandsModule`) that list command classes as
  providers. They do not provide domain services; those come from the Effect
  layer.
- **`CommandFactory.run(CliModule)` is the entrypoint.** A thin wrapper owns
  `abortOnError: false`, the `errorHandler`, logger config, and
  `process.exit(process.exitCode ?? 0)`. `EffectCommandModule` installs the
  `EffectHost` bridge.
- **`EffectCommandRunner.run` is the only async boundary.** It calls
  `EffectHost.run(execute(...))`, sets `process.exitCode`, and returns.
- **`@Option` methods parse and return values only.**
- **Domain failures use the same `DomainError` catalog as the API.** The runtime
  boundary maps them to exit codes.
- **Interruption (`Ctrl-C`) interrupts the fiber**, which aborts in-flight oRPC
  calls through `createEffectClient`.
- **No standalone Commander tree, no descriptor registry, no second DI
  container.**

Reference shell pattern (not the DI style): `tooling/dependency-builder/src/main.ts`,
`.../commands/build.command.ts`, `.../modules/dependency-builder.module.ts`,
and `archive/apps/api/tier/bff/src/cli.ts`. The new adapter deliberately
overrides their constructor-injection style with Effect DI.

### 2b. Module/runtime parity with the API services

The CLI and relay must use the same module/runtime discipline as
`apps/api/tier/*`:

- Every module is `createModuleContext({ ... })` (or `createGlobalModule`), never
  a bare `@Module`.
- The root module is passed through `assertRequirementsMet(CliModule)` /
  `assertRequirementsMet(RelayModule)` before boot.
- `EffectHostModule` + `EffectRuntimeModule` are imported by the root.
- The boundary is configured once (`configureBoundary({ service: 'cli' | 'relay',
passThroughFailures: true })` or the transport equivalent).
- Services are `Context.Service` tags with `static readonly live`; requirements
  are inferred by `procedure(...).effect(...)` / method return types.
- A DI smoke test uses `assertEveryProviderResolves` (`@deployer/nest-effect/testing`)
  so a provider with constructor parameters but no injectable metadata fails the
  test instead of booting broken.
- No `make*` factories, no `Ports` records, no second runtime, no bare Nest
  modules.

Reference: `apps/api/tier/health/src/app.module.ts` and `src/main.ts`.

## 3. The one client pattern

Every cross-process call is an oRPC client generated from a contract.

```ts
// Promise-facing (CLI edge, UI)
const client = createORPCClient<ContractRouterClient<typeof contract>>(link)

// Effect-facing (inside a command/service)
const effectClient = createEffectClient(client)
const result = yield * effectClient.someProcedure(input)
```

- HTTP services: `OpenAPILink` (existing) or `RPCLink` when the contract is
  served over WebSocket.
- Service-to-service: `ServiceClient.effectClientFor(service, contract)`; do not
  build a new link per call.
- Auth/actor headers, deadlines, retries, domain-error normalization: reuse
  `ServiceClient`, `service-fetch.ts`, `effect-orpc`, and the existing auth
  middleware.
- The CLI must not import server-only Nest code to get a client. It imports the
  contract package and the transport package.

## 4. The one streaming pattern

oRPC event iterators are the streaming primitive. They are one-way
server→client, and over HTTP they travel as SSE.

```ts
// Contract
.output((b) => b.streamed(chunkSchema))       // Effect Stream, service callers
// or
.output((b) => b.observable(chunkSchema))     // RxJS Observable, browser callers
// or raw
.output(eventIterator(chunkSchema))
```

- The server handler returns an Effect `Stream` (or `AsyncIterable`). The
  `procedure(...).effect(...)` boundary converts it with
  `Stream.toAsyncIterableEffect`.
- The client installs `StreamLinkPlugin` (Effect callers) or
  `ObservableLinkPlugin` (browser callers). Both are already in
  `@deployer/orpc-utils`; they translate the same wire `eventIterator` into the
  caller’s preferred shape.
- Reconnect/replay is the contract’s job: the stream emits a snapshot/sequence
  first, then deltas; the client resumes from the last sequence. Do not invent a
  second SSE framing.

### SSE vs WebSocket decision

| Surface                                 | Transport                                   | Why                                                                                                               |
| --------------------------------------- | ------------------------------------------- | ----------------------------------------------------------------------------------------------------------------- |
| Browser setup progress/logs             | oRPC HTTP + event-iterator SSE              | one-way, reconnectable, proxy-friendly, already the platform’s stream standard                                    |
| CLI ↔ relay tunnel                      | oRPC WebSocket RPC (`RPCHandler`/`RPCLink`) | CLI is behind NAT, dials out; relay must invoke CLI procedures and receive streams over one persistent connection |
| Browser commands                        | unary oRPC HTTP calls                       | request/response; no need for a socket                                                                            |
| Truly bidirectional, low-latency stream | oRPC WebSocket RPC                          | same contract; no custom protocol                                                                                 |

“Two-way SSE” is not a transport. The correct description is: **commands are
unary oRPC calls; events are oRPC event-iterator streams (SSE); the CLI tunnel is
oRPC over WebSocket because it is genuinely bidirectional.**

## 5. The one WebSocket pattern

Reuse the mesh implementation instead of writing a new gateway.

Server:

```ts
const handler = new RPCHandler(router) // @orpc/server/websocket
const wss = new WebSocketServer({ noServer: true, maxPayload })
server.on('upgrade', authenticateThenHandle)
ws.on('message', (data) => handler.message(ws, data, { context }))
ws.on('close', () => handler.close(ws))
```

The mesh gateway already implements the non-obvious parts:

- credential checked at upgrade, `Authorization: Bearer`, never a query param;
- `maxPayload` (1 MiB), max connections, keepalive ping/pong, drain;
- per-call context (not per-connection) so the Effect runtime is current;
- `handler.close` on socket close so streams abort.

Client:

```ts
const link = new RPCLink({
    connect: () => openSocket(),
    reconnect: { enabled: true, maxAttempt: 3, delay },
})
const client = createORPCClient(link)
const effectClient = createEffectClient(client)
```

The client connection helper already exists as
`openWebSocketConnection` and supports headers and Unix sockets. The CLI tunnel
should reuse it or a thin wrapper, not a new `WebSocket` class.

If the relay needs the same gateway on another service, extract the generic
`attachOrpcWebSocket` from `attachMeshWebSocket` and keep
`attachMeshWebSocket` as a thin mesh-specific wrapper. That is a refactor, not a
second implementation.

### 5b. Reverse-RPC tunnel: the CLI is the oRPC server

The WebSocket _dialer_ does not have to be the RPC client. For the setup tunnel:

```text
CLI dials out ──WSS──► relay accepts
CLI serves  RPCHandler(setupSessionContract)
relay binds an RPCLink whose connect() returns the accepted socket
relay calls session.* on the CLI
```

- The CLI is the **TCP client** (NAT-friendly) and the **oRPC server**.
- The relay is the **oRPC client** on that accepted socket. It owns session
  lifecycle/pairing but does not run setup logic.
- This is the same `RPCHandler`/`RPCLink` pair, not a new transport. The
  `handler.upgrade(socket)` API works on a dialed `ws` socket because it only
  needs `send` + event listeners.
- Reconnect: the CLI supervisor reopens the socket; the relay discards the old
  per-socket `RPCLink`, creates a new one, calls `session.snapshot`, then resumes
  `session.events({ afterSequence })`. An apply is never restarted.
- Backpressure is the oRPC iterator pull chain; a `ws.bufferedAmount` watermark
  guards the one buffering point.

This direction is deliberate: a relay-hosted `commands` iterator would force a
second contract and a relay-side command queue. The reverse-RPC tunnel lets the
relay forward the same `session.*` procedures the browser calls.

## 6. Contract layout rules

- One contract per domain, under `packages/contracts/<domain>`.
- Shared entity schemas live in `packages/contracts/entities`; no duplicate Zod
  definitions in CLI/setup/relay.
- Procedure names are resources/verbs, not transport names
  (`session.snapshot`, `session.apply`, `session.events`, `tunnel.command`).
- Every contract declares its domain errors with
  `standardDomainErrorContracts` (or a domain-specific extension).
- The CLI’s local session contract, the relay contract, and the setup UI
  contract are separate routers, but they share the same payload schemas and
  `PROTOCOL_VERSION`.

## 6b. Session surfaces (decided)

Reports 09 and 10 overlap and have reversed each other's reconciliation. This is
the binding decision; reports must align to it rather than re-litigate it.

| Decision             | Choice                                                                                    |
| -------------------- | ----------------------------------------------------------------------------------------- |
| Contract package     | **`@deployer/setup-contracts`** (new domain package)                                      |
| Router               | **`setupSessionContract`**, logical names `session.*`                                     |
| Wire paths           | **`/setup/session/*`** (not `/orchestrator/session/*`)                                    |
| Engine host          | orchestrator internal **`3100`**; never host-published                                    |
| Browser/local bridge | CLI bridge on **`127.0.0.1:3010`** (or Unix socket), `DEPLOYER_SESSION_BIND`              |
| Bridge role          | typed oRPC pass-through; holds engine token; no run state/event buffer                    |
| Durable journal      | SQLite **`setup_run` / `setup_run_step`**                                                 |
| Apply                | **`SetupRunService.apply`** is authoritative; gate opens at `installing`/`launching`      |
| Retry                | **phase-aware** from `failedPhase`; handover attempt only for booting/handover            |
| Three sessions       | setup run (orchestrator), local API session (orchestrator), transport session (CLI/relay) |
| Relay wire           | outer **`setupRelayContract`** envelope; inner `setupSessionContract` is ciphertext       |

Rationale: setup is a domain consumed by the UI, CLI, relay and orchestrator; a
dedicated contract package keeps the orchestrator boot contract
(`status`/`gate`/`boot`/`handover`) small and prevents the UI/relay from
depending on boot-authority internals. `/setup/*` names the domain; the
orchestrator is only the host. The engine stays on `3100`; the bridge exists
because the browser cannot reach a container-internal port, and `3010` is the
single security-owned bridge port (the `3110` proposal is rejected).

## 7. Banned patterns

- `fetch()` with a hand-built JSON body for a platform operation that has a
  contract.
- `new WebSocket(...)` plus `onmessage` switch statements.
- `socket.io`, `ws` event names as a protocol, custom frame envelopes.
- A CLI-only service container or a second DI/runtime.
- A second setup state machine, a second migration runner, a second Docker
  owner.
- Duplicating `eventIterator` payload schemas in `apps/setup` and `apps/cli`.
- “Two-way SSE” as a named protocol.

## 8. What this means for the reports

Each report must state, for its surface:

1. which existing contract/package it extends;
2. which oRPC transport it uses (HTTP unary, HTTP event iterator/SSE, WS RPC);
3. how it reuses `EffectHost`, `ServiceClient`, `createEffectClient`, and the
   domain-error boundary;
4. what it does **not** re-implement.

If a report cannot reuse the stack, it must name the missing primitive and
propose adding it to an existing package, not a new parallel layer.
