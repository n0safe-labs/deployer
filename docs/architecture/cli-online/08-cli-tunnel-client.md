# 08 — CLI Tunnel Client

|                       |                                                                                                                                                                                                                                                                                                                                                                                                                                                                  |
| --------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Agent**             | 08                                                                                                                                                                                                                                                                                                                                                                                                                                                               |
| **Scope**             | The CLI's outbound reverse-RPC tunnel to the relay, its `setupTunnelContract` server and inner session router, reconnect/resume, the command/event adapter to the orchestrator, and the CLI-side UX of a hosted setup session.                                                                                                                                                                                                                                   |
| **Status**            | `draft`                                                                                                                                                                                                                                                                                                                                                                                                                                                          |
| **Date**              | 2026-12-03                                                                                                                                                                                                                                                                                                                                                                                                                                                       |
| **Companion reports** | [`00-shared-brief.md`](./00-shared-brief.md), [`00-stack-alignment.md`](./00-stack-alignment.md), [`05-hosted-setup-ui.md`](./05-hosted-setup-ui.md), [`06-configurator-protocol.md`](./06-configurator-protocol.md), [`07-relay-service.md`](./07-relay-service.md), [`09-orchestrator-session-api.md`](./09-orchestrator-session-api.md), [`10-setup-decision-engine.md`](./10-setup-decision-engine.md), [`13-security-secrets.md`](./13-security-secrets.md) |

---

## 1. Executive summary

- **The tunnel is reverse-RPC over one outbound WebSocket, not a frame pipe.** The CLI dials out (TCP client) and **serves** `setupTunnelContract` via `RPCHandler` on the accepted socket; the relay is the `RPCLink` **client** and invokes the CLI. The browser↔relay hop is `setupRelayContract`, served by the relay (`RPCHandler`) for the browser. The CLI authenticates the upgrade with `Authorization: Bearer <tunnelCredential>`. There is no `ws.on('message')` JSON switch, no custom frame envelope, no second SSE parser.
- **Three contracts, two outer layers.** `setupRelayContract` is relay-served for the browser; `setupTunnelContract` is CLI-served for the relay; both carry only `session.command({sessionId, kind, sequence, expiresAt, nonce, ciphertext})` and sealed `session.events`. The **inner** `setupSessionContract` (reports 05/10) is ciphertext inside those envelopes; only the CLI and the browser hold the E2E key. The CLI's inner router forwards engine procedures to the orchestrator's `setupEngineContract` (report 10). The relay never decodes the inner contract.
- **The relay is a forwarder, not a peer of the setup engine.** It owns session lifecycle, pairing, the browser credential, and bounded forwarding. It invokes the CLI's `setupTunnelContract`; it does not own revisions, validation, apply, or setup state, and it cannot forge an inner command or event (AEAD tag + terminal approval).
- **The claim/pair secret is CLI-generated.** `deployer start` generates the 256-bit `claimToken`, `sessionId`, `cliEphemeralKey`, and `cliNonce`; the relay receives only an optional `claimCommitment`, `cliPublicKey`, `cliNonce`, and `keyMac` (HMAC under the claim). The relay returns `sessionId`, `browserUrl` (no fragment), `tunnelUrl`, `tunnelCredential`, `expiresAt`; it **never** returns a `pairingCode`/`pairSecret`. The CLI prints the fragment and a CLI-generated fallback code.
- **Reconnect is envelope replay, not re-apply.** The CLI's socket supervisor reconnects and re-serves `setupTunnelContract`; the relay creates a new per-socket `RPCLink` and invokes `session.snapshot` + `session.events({ afterSeq })` on the CLI. The browser's stream stays open across a CLI reconnect; the relay emits an advisory `reconnecting` status and reconciles from the CLI's sealed snapshot. **An apply is never restarted because a socket reconnected.**
- **Backpressure is the oRPC iterator pull chain.** The browser pulls `setupRelayContract.session.events`; the relay pulls the CLI's `setupTunnelContract.session.events`; the CLI pulls the orchestrator's stream. A slow consumer slows the source; there is no unbounded buffer. The relay's queue caps and the `ws.bufferedAmount` watermark are the only buffers.
- **Idempotency is owned by the orchestrator, not the tunnel.** Every inner mutation carries a `commandId`/`operationId`; the engine stores the result for a bounded TTL and a durable `operationId` record. A duplicate after a reconnect returns the same revision/operation instead of applying twice.
- **Local transport has two surfaces.** The CLI browser bridge is `DEPLOYER_SESSION_BIND=127.0.0.1:3010` (or `DEPLOYER_LOCAL_SESSION_SOCKET`); it serves the local UI/`--set` and is never exposed to the relay. The CLI reaches the orchestrator's internal `3100` at `DEPLOYER_ORCHESTRATOR_URL` or `DEPLOYER_ORCHESTRATOR_SOCKET`; `3100` is never published.
- **Security:** TLS-only (`wss:`), credential at the upgrade header, `Redacted` in memory, structured-log redaction, relay sees only envelope metadata and ciphertext, local bridge loopback/UDS only, claim single-use and terminal-approved.
- **Report 13 is binding and the conflicts are closed.** The outer envelope contract, CLI-generated claim, X25519/HKDF-SHA256/AES-256-GCM-only sealing, and the 3010/3100 split are adopted in §12. There is no remaining RPC-direction or relay-visibility question; the remaining schema/policy details are listed in §12.8.

---

## 2. Current state

### 2.1 What works today

| Piece                              | Where                                                                                                                                                | What it gives us                                                                                                                                                                      |
| ---------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Hardened oRPC WebSocket gateway    | `packages/mesh/server/src/mesh-websocket.ts:110-271`                                                                                                 | Auth at the upgrade (`authorization` header, never a query param), `maxPayload` 1 MiB, connection cap, ping/pong keepalive, per-call context, `handler.close` on socket close, drain. |
| oRPC WebSocket client              | `packages/mesh/client/src/websocket-link.ts:46-117`                                                                                                  | `RPCLink` with `connect`, `reconnect`, `maxAttempt`, `delay`, upgrade headers, Unix-socket support.                                                                                   |
| Event-iterator contract precedent  | `packages/contracts/node-agent/mesh/relay/call.ts:73-86`; `packages/contracts/runtime/mesh/node/index.ts:164-179`                                    | `eventIterator(schema)` for server→client streams over the same transport.                                                                                                            |
| Server-side event-iterator handler | `apps/api/tier/runtime/src/modules/docker/domains/containers/mesh/node-router.ts:117-125`                                                            | An `AsyncIterable` returned from an Effect handler is a valid streaming output.                                                                                                       |
| HTTP event-iterator client         | `apps/api/shared/src/server/service-client.ts:141-159`                                                                                               | `withLinkPlugins(link, [streamLinkPlugin(contract)])` decodes an event iterator/SSE.                                                                                                  |
| Effect lifecycle                   | `packages/nest/effect/src/effect-lifecycle.ts:50-64, 99-144, 153-165`                                                                                | `ServiceLifecycleShape` (`onModuleInit`, `run`, `onModuleDestroy`), one runner per tag, `serviceLifecycle(tag)`.                                                                      |
| Effect host                        | `packages/nest/effect/src/effect-host.ts:21-45`                                                                                                      | `run`, `runUnwrapped`, `fork`, `context`, `contextFor` for non-request work.                                                                                                          |
| Orchestrator setup engine          | `apps/api/tier/orchestrator/src/modules/setup-wizard/**`, `setup-progress/**`, `setup-cluster/**`, `setup-install/**`, `setup-handover/**`           | The actual decisions: gate, cluster, install, progress, ingress swap, withdraw.                                                                                                       |
| Current setup stream               | `setup-wizard/wizard-stream.service.ts:227-302`; `setup-progress/services/orchestration-stream.service.ts:44-45, 157-160, 232-246, 327-345, 359-385` | Snapshot-first, replay-after-sequence, terminal-event replay, heartbeat. This is the semantics the new contract must preserve.                                                        |
| Setup UI's reconnect behaviour     | `apps/setup/src/lib/setup/use-setup-stream.ts:30-38, 120-236`; `sse.ts:26-81`; `tasks.ts:207-226`                                                    | The UX to preserve: a silent socket is dead, a clean end is not necessarily the end, dedupe by whole payload.                                                                         |
| Configurator protocol schemas      | `packages/configurator-protocol/src/{commands,events,channel,version}.ts`                                                                            | The command/event vocabulary and `PROTOCOL_VERSION`; currently unused (see §2.3).                                                                                                     |
| CLI command surface                | `apps/cli/src/main.ts:23-31, 36-44, 167-172`; `apps/cli/src/commands.ts`                                                                             | Commander, direct `fetch`, no Nest/Effect/WS yet.                                                                                                                                     |

### 2.2 What is missing

| Missing                                                      | Consequence                                                                                                                                | Owner    |
| ------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------ | -------- |
| CLI Nest application context + Effect runtime                | `deployer start` cannot run an Effect program, cannot `yield*` a service, cannot interrupt cleanly.                                        | 02       |
| A tunnel module/service                                      | No outbound WSS, no session creation, no credential handling.                                                                              | **08**   |
| A relay app + outer contract                                 | Nothing to dial; no `setupRelayContract`/opaque envelope forwarder.                                                                        | 07       |
| A revisioned local session contract                          | The only mutation is `triggerInitialize` (`wizard.controller.ts:275-320`); no draft/validate/apply/cancel, no stale-revision protection.   | 09/10    |
| A canonical session snapshot/event schema                    | Report 05's `SetupSessionEvent` and the existing `SetupStreamEvent` are different shapes; the tunnel would otherwise need a mapping layer. | 05/06/10 |
| A local session auth mechanism                               | The orchestrator's port `3100` has no published host port and no CLI token.                                                                | 09       |
| An extracted generic WS gateway                              | The relay cannot import `@deployer/mesh-server` without dragging the mesh name into a hosted service; the helper is generic already.       | 08/07    |
| `commandId`/`configuration.accepted` in the protocol package | Reconnect dedupe and the UI's optimistic revision cannot be reconciled.                                                                    | 06       |

### 2.3 Conflicts with the target docs and the new hard requirement

1. **"Opaque frames, version-neutral relay" vs typed oRPC.** `15-configurator.md:43-50` and `03-configurator-protocol.md:31-56` describe the relay as a frame router that validates without interpreting. `00-shared-brief.md` "Stack reuse and transport" and `00-stack-alignment.md` §4-§5 require oRPC contracts and `RPCHandler`/`RPCLink`. The resolved model is **outer-contract-aware but inner-contract-blind**: the relay knows the `setupRelayContract` envelope (`kind`/`seq`/size) and validates it; it does not import or validate `setupSessionContract`/`setupEngineContract`. The inner payload is AEAD ciphertext (report 13 §4.11.1/§5.1). Docs 03/15 need that wording change (report 05 §5.5 already records it).
2. **`packages/configurator-protocol` is unused and diverges from `03-configurator-protocol.md` §3.5.** `commands.ts:8-37` has no `commandId`; `configuration.update` carries `patch`, not `payload`; `events.ts:21-27` has `session.snapshot` but no `configuration.accepted`; `implementation.completed` (`events.ts:64-71`) has `success` but the doc's union does not. `00-index.md:104` confirms the package is unused. It must be reconciled with the canonical entity schemas before the tunnel is built (report 06).
3. **`SetupSessionService` is not a tunnel session.** `apps/api/tier/orchestrator/src/modules/setup-session/setup-session.service.ts:32-83` releases the setup ingress/gate at boot and withdraws on a configured node. It has no per-session lifecycle, no credential, no socket. The name collides with the new concept; rename it (e.g. `SetupBootService`) when the engine module lands.
4. **`localhost:3100` is not reachable today.** `15-configurator.md:17,38` and `00-shared-brief.md` §Baseline show the CLI talking to `localhost:3100`. The `svc-orchestrator` service block in `infra/docker/compose/docker-compose.prod.yml:187-346` has **no `ports:` entry**; it is reachable only on the compose/swarm network (`http://svc-orchestrator:3100`, line 363). A host-run CLI cannot dial it. Report 09 must choose a Unix socket or a `127.0.0.1` publish; this report assumes a loopback-only endpoint (see §3.10).
5. **The current setup surface is not a session API.** `setupAppContract` (`packages/contracts/bff/modules/setup/app.contract.ts:161-381`) has `getState`, `triggerInitialize`, `getInitializeStream`, probes, mesh, hints, destination — but no `session.update`/`validate`/`apply`/`cancel`, no revision, no operation id, no idempotency key. Building the bridge on it would create the second state machine the brief forbids.
6. **The CLI has no Nest/Effect/WS/oRPC dependencies.** `apps/cli/package.json:21-23` lists only `commander`. `apps/cli/src/main.ts:36-44` and `commands.ts` are direct `async`/`fetch`. This is report 02/12's migration, but the tunnel cannot land before it.
7. **`@nestjs/websockets` is banned by lint.** `tooling/config-eslint/src/rules/nest-roles.ts:241` bans the package. The correct stack is `ws` + `@orpc/server/websocket`, as the mesh does.
8. **The browser cannot set an `Authorization` header on a WebSocket upgrade.** The CLI can (`ws` supports upgrade headers). The browser's pairing credential must travel in the first oRPC call's headers/input, not the upgrade. Report 07 owns that; this report only covers the CLI side, which uses the upgrade header.
9. **Report 05 places the browser contract in `packages/contracts/bff/modules/setup/session.contract.ts`; report 10 places the engine contract in `packages/contracts/setup`.** They must share payload schemas, and the outer relay contract must be separate. Recommendation in §4.1/§11 Q3: `packages/contracts/configurator` for the outer `setupRelayContract`; `@deployer/setup-contracts` for the inner `setupSessionContract` and engine `setupEngineContract`, sharing `contracts/entities` schemas.

---

## 3. Proposed design

### 3.1 The shape

```text
browser                    hosted relay                         CLI on the node                  orchestrator
   │                            │                                      │                               │
   │ setupRelayContract         │  setupTunnelContract                 │  inner router                 │
   │ (relay-served)             │  (CLI-served, relay invokes)         │  (decrypt/dispatch/seal)      │
   ├── session.command ────────►│  RPCLink client                      │  RPCHandler server            │
   │   {sessionId, kind,        ├── session.command ──── WSS ─────────►│  ── openEnvelope ──► session.*│
   │    sequence, expiresAt,    │                                      │  ── setupEngineContract ─────►│
   │    nonce, ciphertext}      │◄── sealed result ────────────────────┤◄── snapshot/events ───────────┤
   │◄── session.events ─────────┤◄── session.events ───────────────────┤  seal(inner result/event)     │
   │   (sealed iterator)        │    (event iterator)                  │                               │
   │                            │                                      │                               │
   │  (one outbound socket, initiated by the CLI; the relay never dials) │                               │
```

Three facts decide everything:

1. **The CLI is the TCP client and the oRPC server.** It dials the relay (NAT-friendly, no inbound port) and **serves** `setupTunnelContract` on the accepted socket with `RPCHandler`. The relay is the `RPCLink` client and invokes the CLI; it never opens a connection to the node. The browser is the `RPCLink` client of the relay's `setupRelayContract`.
2. **The relay is a bounded envelope forwarder, not a state machine.** It owns session lifecycle, pairing, the browser credential, and per-session forwarding. It sees only `sessionId`, `kind`, `sequence`, `expiresAt`, `nonce`, ciphertext length, and connection metadata. It does not own revisions, validation, apply, or setup state.
3. **The inner `setupSessionContract` is ciphertext only.** The CLI and browser share the E2E key; the CLI's inner router decrypts the envelope, dispatches the inner procedure, and seals the result/event. The relay never imports `setupSessionContract` or `setupEngineContract`; there is no duplicate Zod definition.

### 3.2 Components and responsibilities

| Component              | Kind                                     | Responsibility                                                                                                                                                                                   | Does **not**                                   |
| ---------------------- | ---------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ---------------------------------------------- |
| `TunnelModule`         | Nest module (`createModuleContext`)      | Wire the tunnel services, the local session client, the setup command service, and the Effect host.                                                                                              | Own a second runtime or a second DI container. |
| `TunnelSessionService` | `Context.Service`                        | Create the relay session, hold the credential in memory, open the tunnel, register active sessions, enforce the concurrency cap, close on cancel/expiry.                                         | Parse or apply configuration.                  |
| `TunnelSocketService`  | `Context.Service`                        | Own one outbound `ws` socket and serve `setupTunnelContract` with `RPCHandler`: upgrade headers, `session.command`/`events`/`snapshot` handlers, `bufferedAmount` watermark, reconnect schedule. | Decode the inner contract; call the relay.     |
| `EnvelopeHandler`      | Pure adapter                             | Validate the outer envelope, open the AEAD payload (`openEnvelope`), map `kind` to the inner procedure, dispatch the inner router, and seal the result/event (`sealEnvelope`).                   | Contain setup logic.                           |
| `InnerSessionRouter`   | Pure router builder                      | Implement the inner `setupSessionContract` by forwarding to `LocalSessionClient` and handling sealed credential fields locally.                                                                  | Be reachable from the relay in clear.          |
| `LocalSessionClient`   | `Context.Service`                        | Typed oRPC client (`RPCLink`/`OpenAPILink` + `createEffectClient`) to the orchestrator's internal `3100` setup contract via `DEPLOYER_ORCHESTRATOR_URL`/`_SOCKET`.                               | Retry a mutation without an idempotency key.   |
| `LocalSessionBridge`   | `Context.Service`                        | Serve the inner `setupSessionContract` to the local setup UI/`--set` on `DEPLOYER_SESSION_BIND=127.0.0.1:3010` or a UDS; forward to `LocalSessionClient`.                                        | Be exposed to the relay or the hosted UI.      |
| `SetupCommandService`  | `Context.Service`                        | The `deployer start`/`deployer configure` UX: resolve versions, create the session, print the URL/QR, wait, render progress, map exit codes.                                                     | Validate the configuration.                    |
| `PairingPresenter`     | Pure functions + a small terminal writer | Print the CLI-generated claim URL/fingerprint and fallback pairing code, open the browser when allowed, render the waiting state.                                                                | Store the credential or the claim.             |
| `Redactor`             | Pure                                     | Redact `authorization`, `cookie`, `set-cookie`, `pairingCode`, `tunnelCredential`, `password`, `token`, `secret`, `ciphertext`.                                                                  | Be optional.                                   |

There is no `TunnelOutbox`: the event path is pull-based (browser → relay → CLI → engine), so a queue would only add latency and an unbounded buffer. The only buffering is the engine's bounded replay window.

### 3.3 Nest module and service shape

The module follows `packages/nest/effect` exactly: `createModuleContext`, `Context.Service` tags with `static readonly live`, collaborators yielded in the method that needs them, no `make*`, no `Ports` record.

```ts
// apps/cli/src/modules/tunnel/tunnel.module.ts
import { createModuleContext } from '@deployer/nest-effect'
import { EnvModule } from '@deployer/shared/config/env/env.module'

import { LocalSessionModule } from '../local-session/local-session.module'
import { LocalSessionClient } from '../local-session/local-session.client'
import { TunnelSessionService } from './tunnel-session.service'
import { TunnelSocketService } from './tunnel-socket.service'
import { SetupRelayClient } from './setup-relay.client'

export class TunnelModule extends createModuleContext({
    imports: [EnvModule, LocalSessionModule],
    providers: [
        { provide: SetupRelayClient, useClass: SetupRelayClient.live },
        { provide: TunnelSocketService, useClass: TunnelSocketService.live },
        {
            provide: TunnelSessionService,
            useFactory: (
                ...deps: ConstructorParameters<typeof TunnelSessionService.live>
            ) => new TunnelSessionService.live(...deps),
            inject: [SetupRelayClient, TunnelSocketService, LocalSessionClient],
        },
    ],
    exports: [TunnelSessionService],
}) {}
```

The service shape:

```ts
export interface TunnelSessionShape {
    /** Create the relay session and open the tunnel. One call = one session. */
    readonly open: (
        request: OpenTunnelRequest
    ) => Effect.Effect<ActiveTunnel, TunnelError, Scope>

    /** The active session, if this process already holds one for this id. */
    readonly get: (sessionId: string) => Effect.Effect<ActiveTunnel | null>

    /** Active session count, for the concurrency cap and diagnostics. */
    readonly size: Effect.Effect<number>
}

export interface ActiveTunnel {
    readonly sessionId: string
    readonly browserUrl: string
    /** CLI-generated, 256-bit; never leaves the CLI except in the URL fragment. */
    readonly claimToken: Redacted.Redacted<string>
    /** CLI-generated fallback code; not a relay value. */
    readonly pairingCode: string
    readonly fingerprint: string
    readonly expiresAt: number
    /** The tunnel is attached and the router is serving. */
    readonly ready: Deferred.Deferred<void, TunnelError>
    /** Resolves on terminal close (relay expiry, cancel, or a fatal error). */
    readonly closed: Deferred.Deferred<TunnelClose, never>
    readonly close: (reason: TunnelCloseReason) => Effect.Effect<void>
}
```

`open` is scoped: the command action wraps the wait in `Effect.scoped(...)`; the scope's release closes the socket, cancels the in-flight `RPCLink` calls, and removes the session from the registry. This is per-operation lifetime, not app lifetime, so `serviceLifecycle` is **not** used for the tunnel. The service's only state is the registry (`Map<string, ActiveTunnel>`), passed as a constructor argument with a default so a spec can inject its own — the pattern the repo mandates for stateful services. `ready` completes when `session.create` succeeds and the CLI's `setupTunnelContract` `RPCHandler` is serving on the accepted socket (the relay's first `session.hello`/`session.snapshot` call proves it); `TunnelSocketService.connect` owns that signal.

Why not `serviceLifecycle`: a `run` hook would open a tunnel on every CLI invocation (`deployer status`, `deployer version`), which is wrong. The tunnel is command-scoped; `Effect.acquireRelease` is the correct owner.

### 3.4 Lifecycle and concurrency

**One tunnel per relay session.** The registry is keyed by `sessionId`; `open` with an existing id returns the existing `ActiveTunnel` and increments its refcount instead of opening a second socket. The scope release decrements; the socket closes only at zero. The relay enforces the same rule: a second socket for a session replaces the old one only if it presents the same `connectionId` (the CLI's per-process random id); a different `connectionId` is `SESSION_TAKEN_OVER` and the old socket is closed with 4004.

**Multiple concurrent sessions.** The CLI process allows up to `DEPLOYER_TUNNEL_MAX_SESSIONS` (default 2) active tunnels, because `deployer start` in one terminal and `deployer configure` in another are legitimate. They are independent relay sessions with independent credentials. The orchestrator serializes the irreversible part: at most one `session.apply` can be in flight (`setup_run.operationId`), and a second apply returns `SETUP_OPERATION_IN_PROGRESS` (report 10). The second browser sees the first operation's progress through its own `session.snapshot`/`session.events`; it does not start a second install. Above the cap, `open` fails with `TUNNEL_TOO_MANY_SESSIONS` and the command prints the existing session URLs.

**Across CLI processes.** Two `deployer start` processes are allowed by the relay (different sessions) but the orchestrator's operation lease rejects the second apply. Recommendation: keep the cap per process and rely on the engine lease; do not add a cross-process lock file (it would need a credential at rest to be useful, which §9 forbids).

**Close paths.**

- Normal completion: the CLI keeps the tunnel open until the relay session expires or the operator's browser closes; `deployer start` exits after the local boot path completes and closes the tunnel with `1000`.
- Ctrl-C: the command's fiber is interrupted; the scope closes the socket with `1000` and calls `setupRelay.cancelSession` best-effort. The orchestrator's apply is **not** cancelled unless the operator confirms (see §3.12).
- Terminal relay close (`4001`/`4002`/`4003`/`4004`): the socket supervisor stops reconnecting and resolves `closed` with the mapped reason.
- Process crash: the TCP socket closes; the relay marks the session `cli-disconnected`, keeps it until the idle TTL, and the browser shows "reconnecting to node". A restarted CLI creates a **new** session (the credential was memory-only); the old session expires.

### 3.5 Session creation

`session.create` is a unary oRPC call over HTTPS (`RPCLink` from `@orpc/client/fetch`; the CLI is the client). It is the oRPC form of `03-configurator-protocol.md` §3.4's `POST /session`, but the **CLI owns the identity**: it generates `sessionId`, `claimToken`, `cliEphemeralKey`, and `cliNonce` before the call. The relay receives only a commitment and the public key material; it never sees the claim. This is the report 13 §4.4.1/§4.6.1 ownership rule.

```ts
// packages/contracts/configurator/modules/relay/session.ts
export const createSetupSessionInputSchema = z.object({
    sessionId: z.string().min(22).max(64), // CLI-generated, 256-bit
    uiVersion: z.string().min(1), // "34-1"
    protocolVersion: z.number().int().positive(), // 1 or 2
    deploymentVersion: z.string().min(1), // "34.2.7"
    mode: z.enum(['first-run', 'configure']),
    /** Optional: SHA-256("deployer/claim/v1" || sessionId || nodeId || claimToken). */
    claimCommitment: z.string().optional(),
    cliPublicKey: z.string().regex(/^[A-Za-z0-9_-]{43}$/),
    cliNonce: z.string().min(16).max(64),
    /** HMAC-SHA256(claimToken, "cli-key" || sessionId || cliPublicKey || cliNonce). */
    keyMac: z.string().min(16).max(128),
})

export const createSetupSessionOutputSchema = z.object({
    sessionId: z.string().min(22).max(64),
    browserUrl: z.url(), // https://v34-1.config.example.com/s/ABC (no fragment)
    tunnelUrl: z.url(), // wss://config.example.com/ws/ABC
    tunnelCredential: z.string().min(32), // relay-issued, single session, max 2 h
    expiresAt: z.iso.datetime(),
})
```

The rest of the outer contract (`session.describe`, `session.code`, `session.hello`,
`session.hello`, `session.code`, `session.command`, `session.events`, `session.snapshot`,
`session.ping`) is defined in §4.2 and report 13 §4.11.1. The CLI prints the browser URL as
`<browserUrl>#s=<sessionId>&pair=<claimToken>&fp=<fingerprint>`; the relay's `browserUrl` has
no fragment.

Rules:

1. **Validate before printing.** `browserUrl` must be `https:` and its origin must equal the configured UI origin (or a configured allow-list). `tunnelUrl` must be `wss:` and its host must equal the relay host (or the allow-list). A compromised relay that returns `https://evil.example` must not be rendered as "continue here"; the CLI refuses with `TUNNEL_UNTRUSTED_URL`. This is a real mitigation because TLS only proves the relay, not the URL it hands back.
2. **Print after the tunnel is serving.** `deployer start` creates the session, opens the outbound socket, and prints the URL/QR after `session.create` succeeds and the CLI's `setupTunnelContract` `RPCHandler` is serving. The relay queues browser calls until the tunnel is attached, so an eager browser sees "waiting for node", not a dead URL.
3. **Idempotency.** `sessionId` is the idempotency key: a retried `session.create` with the same `sessionId` returns the same session; the relay rejects a duplicate `sessionId` from a different attempt. A new `deployer start` generates a new `sessionId` and claim.
4. **Credential handling.** The output is parsed with Zod; `tunnelCredential` is immediately wrapped in `Redacted.make(...)`. It is never assigned to a plain string field that a logger can reach.
5. **Version negotiation.** The relay rejects an unsupported `protocolVersion` at `session.create` with `SETUP_PROTOCOL_MISMATCH` (HTTP 426), before a session exists. If the relay supports the version but the UI artifact is missing, it returns `SETUP_UI_PREPARING` with `retryAfterMs`; the CLI prints "Preparing configurator…" and retries (bounded).
6. **Claim ownership.** The CLI generates a 256-bit `claimToken` and stores only `claimHash` in a `0600` state file. It prints the fragment and a **CLI-generated** fallback pairing code (12-char Crockford base32, ~60 bits, 5 min, 5 attempts). The relay sees `claimCommitment` (optional), `cliPublicKey`, `cliNonce`, and `keyMac`; it never sees the claim and never returns a `pairingCode`.
7. **Pairing.** The browser calls `session.describe` (verifies `keyMac`), then `session.hello` with `claimProof`. The relay invokes the CLI's `setupTunnelContract.session.hello`; the CLI verifies the proof, prompts the terminal (`IP + fingerprint, allow?`), and returns the sealed `session.paired`. The relay sees HMACs, public keys, and ciphertext only.
8. **`configure` authentication.** On a live platform, `session.create` carries the operator's CLI credential (report 04). On a fresh node there is no platform user; the relay accepts an anonymous create, rate-limited, with a short TTL (report 07/13). The tunnel credential is still single-use and scoped.

### 3.6 Outbound WSS: the reverse-RPC server socket

**Connect.** The CLI creates a `ws` client to `tunnelUrl` with
`Authorization: Bearer <tunnelCredential>` at the upgrade, then **serves** the CLI-side
`setupTunnelContract` with `RPCHandler` on that socket:

```ts
const socket = new WebSocket(tunnelUrl, {
    headers: { authorization: `Bearer ${Redacted.value(tunnelCredential)}` },
    handshakeTimeout: 10_000,
    perMessageDeflate: false,
})
const handler = new RPCHandler<TunnelContext>(setupTunnelRouter)
// `upgrade` attaches the message/close/error listeners; it needs only
// `send` + add/removeEventListener, which the `ws` client socket has.
handler.upgrade(socket, { context: { sessionId } })
socket.addEventListener('close', (event) =>
    supervisor.onClose(event.code, event.reason)
)
```

There is **no `message` listener in the CLI** and no payload branching. The credential is at
the upgrade, not in the URL: the same rule the mesh gateway enforces
(`mesh-websocket.ts:71-85, 166-172`) and `websocket-link.ts:14-17` documents.

**Relay side.** The relay accepts the upgrade through the hardened gateway (auth, limits,
keepalive, drain; report 13 §4.13.1), binds the credential to the session, and creates a
per-socket `RPCLink` whose `connect` returns the accepted socket:

```ts
const link = new RPCLink<TunnelContext>({
    connect: () => acceptedSocket,
    reconnect: { enabled: false }, // the CLI reconnects; a new socket gets a new link
})
const tunnel = createEffectClient(createORPCClient<TunnelContractClient>(link))
```

The relay **invokes** `setupTunnelContract`:

- `session.hello`/`session.code` → opaque pairing payloads; the CLI verifies the HMAC and
  prompts the terminal, then returns/publishes the sealed result.
- `session.command({ sessionId, kind, sequence, expiresAt, nonce, ciphertext })` → the
  browser's command envelope; the CLI opens it, runs the inner procedure, and returns the
  sealed result/ack.
- `session.events({ afterSeq })` → event iterator; the CLI yields sealed events, and the relay
  forwards them to the browser's `setupRelayContract.session.events` iterator.
- `session.snapshot` → sealed snapshot request/response.
- `session.ping` → liveness/expiry.

**Why this direction.** The CLI dials out (TCP client, NAT-friendly, no inbound port) but is
the oRPC **server**; the relay is the `RPCLink` **client** and invokes the CLI. This is the
only direction in which the relay can push commands without a second contract and a
relay-side queue, and it keeps the CLI as the only node-side listener. The inner
`setupSessionContract` is ciphertext, so the relay cannot decode the engine contract.

### 3.7 Reconnect, heartbeat, close codes, resume

**Reconnect (CLI side).** The `TunnelSocketService` supervisor owns a state machine:

```text
idle → connecting → open → closing → waiting → connecting …
                     │
                     └─ terminal (4001/4002/4003/4004) → closed
```

- Backoff: `attempt === 1 ? 0 : min(30_000, 500 * 2^(attempt-2))`, multiplied by a uniform jitter in `[0.8, 1.2]`. The first retry is immediate (0 ms) because the common cause is a relay restart; the second is ~500 ms, then 1 s, 2 s, … capped at 30 s.
- Reset the attempt counter after a connection has been open for ≥ 30 s.
- Retry while `now < expiresAt - 60_000` and the failure is retryable (`1006`, `1012`, `1013`, `4005`, or an HTTP 503 during the upgrade). Stop on `4001` (expired), `4002` (credential invalid), `4003` (protocol mismatch), `4004` (taken over), or a TLS certificate failure (a retry cannot fix a MITM).
- The supervisor never re-applies anything. After reconnect the CLI re-serves `setupTunnelContract`; the relay creates a new `RPCLink` and invokes `session.snapshot` + `session.events({ afterSeq })`. The CLI's sealed snapshot/events are the truth; no inner mutation is replayed.

**Reconnect (relay side).** The relay's per-socket `RPCLink` is discarded when the socket closes; it does not hold a second queue. When the CLI socket closes:

1. the relay marks the CLI detached and emits an **advisory** `session.state { phase: 'reconnecting' }` to the browser (unencrypted metadata; the browser stream stays open),
2. it keeps the browser's `session.events` iterator and buffers sealed events up to the per-session cap,
3. the CLI reconnects and serves `setupTunnelContract`; the relay creates a new `RPCLink` and invokes `session.snapshot` + `session.events({ afterSeq })`,
4. the CLI returns the sealed snapshot and resumes sealed deltas; the relay caches the last opaque snapshot for reconnect, never interpreting it,
5. the relay emits an advisory `session.state { phase: 'active' }`.

If the CLI never returns before the TTL, the relay ends the browser stream with `session.expired { reason: 'cli_disconnected' }`. The authoritative state is always the CLI's sealed snapshot, not the relay's advisory phase.

**Heartbeat.** The relay's WS gateway pings every 15 s and terminates a peer that misses a pong (`mesh-websocket.ts:221-231`). The CLI's `ws` client answers pings automatically. The browser's `session.ping` is answered by the relay's advisory session state, or by invoking the CLI's `setupTunnelContract.session.ping` when an engine answer is needed; the CLI does not call the relay for liveness. No application-level heartbeat frame is added.

**Close codes.** The relay closes with RFC 6455 codes where possible and an application code in the 4000–4999 range when the reason is semantic:

| Code   | Name                        | CLI behaviour                                                         |
| ------ | --------------------------- | --------------------------------------------------------------------- |
| `1000` | normal                      | close, no retry                                                       |
| `1001` | going away (relay shutdown) | retry with backoff                                                    |
| `1006` | abnormal (TCP drop)         | retry with backoff                                                    |
| `1012` | service restart             | retry with backoff                                                    |
| `1013` | try again later             | retry with backoff                                                    |
| `4001` | `session_expired`           | stop, print "Session expired; run `deployer start` again", exit 8     |
| `4002` | `credential_invalid`        | stop, print "The tunnel credential was refused", exit 8               |
| `4003` | `protocol_mismatch`         | stop, print required/supported versions, exit 9                       |
| `4004` | `session_taken_over`        | stop, print "This session was taken over by another terminal", exit 8 |
| `4005` | `relay_draining`            | retry with backoff for up to 60 s, then exit 7                        |
| `4006` | `session_cancelled`         | stop, print "Session cancelled", exit 8                               |
| `4409` | `queue_full`                | back off, then resume from `afterSeq`; never silently drop a command  |

**Resume.** The outer resume token is `EnvelopeMeta.seq` (per producer), not a frame buffer in the relay:

- The CLI's `setupTunnelContract.session.events({ afterSeq })` handler replays from the orchestrator's bounded `session.events` buffer and seals each event with an outer `sequence` (and an inner `eventId`). The relay forwards the sealed iterator to the browser's `setupRelayContract.session.events`.
- The relay keeps a bounded per-session buffer for a **browser** reconnect; the browser's `session.events({ afterSeq })` replays after it. The relay does not replay commands to the CLI; the CLI re-serves `session.command`/`session.events` after its own reconnect.
- If the engine's buffer has evicted the requested sequence, the CLI's first event is a fresh sealed `session.snapshot`; the browser resets from it (the same rule as `03-configurator-protocol.md` §3.8).
- If the **CLI process** restarts, the session credential is gone, so there is no resume; a new session starts at sequence 0. This is intentional (§9).

### 3.8 The inner session router and the outer envelope handler

There is no frame bridge and no relay-decoded session contract. There are three pure
adapters:

1. **Tunnel router** (`apps/cli/src/modules/tunnel/tunnel-router.ts`): the CLI-side
   `setupTunnelContract` served by `RPCHandler`; it invokes `handleEnvelope` for
   `session.command` and returns sealed event iterators for `session.events`.
2. **Outer envelope handler** (`apps/cli/src/modules/tunnel/envelope-handler.ts`): validates
   the `outerEnvelopeSchema` fields, opens the AEAD tag with `e2eKey`, maps `kind` to the
   inner procedure, and seals the result/event back. The relay never sees this code's input or
   output.
3. **Inner session router** (`apps/cli/src/modules/tunnel/inner-session-router.ts`):
   implements `setupSessionContract` by forwarding to `LocalSessionClient` (the orchestrator's
   engine contract) and opening sealed credential fields locally.

```ts
// apps/cli/src/modules/tunnel/envelope-handler.ts
export function handleEnvelope(
    e2eKey: Uint8Array,
    envelope: OuterEnvelope // { sessionId, kind, sequence, expiresAt, nonce, ciphertext }
): Effect.Effect<OuterEnvelope, EnvelopeError> {
    return Effect.gen(function* () {
        const call = yield* openEnvelope(e2eKey, envelope) // tag + AAD + reconstructed meta
        const result = yield* innerRouter.dispatch(envelope.kind, call)
        return yield* sealEnvelope(e2eKey, envelope, result)
    })
}
```

```ts
// apps/cli/src/modules/tunnel/tunnel-router.ts
// The CLI serves this with RPCHandler; the relay is the RPCLink client.
export function buildSetupTunnelRouter(
    host: EffectHostShape,
    sessionId: string,
    e2eKey: Uint8Array
): Router {
    return {
        session: {
            command: os
                .input(outerEnvelopeSchema)
                .handler(({ input }) =>
                    host.runPromiseUnwrapped(handleEnvelope(e2eKey, input))
                ),
            events: os
                .input(setupTunnelEventsInputSchema)
                .handler(({ input }) =>
                    host.runPromiseUnwrapped(streamSealedEvents(e2eKey, input))
                ),
            snapshot: os
                .input(outerEnvelopeSchema)
                .handler(({ input }) =>
                    host.runPromiseUnwrapped(handleEnvelope(e2eKey, input))
                ),
            hello: os
                .input(pairingHelloSchema)
                .handler(({ input }) =>
                    host.runPromiseUnwrapped(
                        pairing.handleHello(sessionId, input)
                    )
                ),
            code: os
                .input(pairingCodeSchema)
                .handler(({ input }) =>
                    host.runPromiseUnwrapped(
                        pairing.handleCode(sessionId, input)
                    )
                ),
            ping: os
                .input(z.object({}))
                .handler(() =>
                    host.runPromiseUnwrapped(pairing.ping(sessionId))
                ),
        },
    }
}
```

```ts
// apps/cli/src/modules/tunnel/inner-session-router.ts
// A pure adapter: it returns a router, it is not a service factory. Every
// handler yields its collaborator inside the Effect program that needs it.
export function buildInnerSessionRouter(
    host: EffectHostShape,
    sessionId: string
): Router {
    const run = <A, E>(
        effect: Effect.Effect<A, E, LocalSessionClient | SecretVault>
    ) => host.runPromiseUnwrapped(effect)

    return {
        session: {
            snapshot: os.input(z.object({})).handler(() =>
                run(
                    Effect.gen(function* () {
                        const local = yield* LocalSessionClient
                        return yield* local.snapshot()
                    })
                )
            ),
            update: os
                .input(setupConfigurationUpdateSchema)
                .handler(({ input }) =>
                    run(
                        Effect.gen(function* () {
                            const local = yield* LocalSessionClient
                            const secrets = yield* SecretVault
                            // Sealed fields (SealedSecret) are opened here, never forwarded as ciphertext.
                            const clear = yield* secrets.openFields(
                                sessionId,
                                input
                            )
                            return yield* local.update(clear)
                        })
                    )
                ),
            validate: os.input(setupValidateInputSchema).handler(({ input }) =>
                run(
                    Effect.gen(function* () {
                        const local = yield* LocalSessionClient
                        return yield* local.validate(input)
                    })
                )
            ),
            apply: os.input(setupApplySchema).handler(({ input }) =>
                run(
                    Effect.gen(function* () {
                        const local = yield* LocalSessionClient
                        const secrets = yield* SecretVault
                        const clear = yield* secrets.openFields(
                            sessionId,
                            input
                        )
                        return yield* local.apply(clear)
                    })
                )
            ),
            retry: os.input(setupRetryInputSchema).handler(({ input }) =>
                run(
                    Effect.gen(function* () {
                        const local = yield* LocalSessionClient
                        return yield* local.retry(input)
                    })
                )
            ),
            cancel: os.input(setupCancelInputSchema).handler(({ input }) =>
                run(
                    Effect.gen(function* () {
                        const local = yield* LocalSessionClient
                        return yield* local.cancel(input)
                    })
                )
            ),
            events: os.input(setupEventsInputSchema).handler(({ input }) =>
                run(
                    Effect.gen(function* () {
                        const local = yield* LocalSessionClient
                        return yield* local.events(input) // AsyncIterable, forwarded unchanged
                    })
                )
            ),
            preflight: os.input(z.object({})).handler(() =>
                run(
                    Effect.gen(function* () {
                        const local = yield* LocalSessionClient
                        return yield* local.preflight()
                    })
                )
            ),
            probeDatabase: os
                .input(setupProbeDbInputSchema)
                .handler(({ input }) =>
                    run(
                        Effect.gen(function* () {
                            const local = yield* LocalSessionClient
                            return yield* local.probeDatabase(input)
                        })
                    )
                ),
            destination: os.input(z.object({})).handler(() =>
                run(
                    Effect.gen(function* () {
                        const local = yield* LocalSessionClient
                        return yield* local.destination()
                    })
                )
            ),
            ping: os.input(z.object({})).handler(() =>
                run(
                    Effect.gen(function* () {
                        const local = yield* LocalSessionClient
                        return yield* local.snapshot()
                    })
                )
            ),
        },
    }
}
```

There is no separate outer `provideSecret` kind. A credential field is a `SealedSecret`
inside the inner `configuration.update` payload (report 13 §4.5.3); `SecretVault.openFields`
opens it in the CLI and never forwards the ciphertext to the orchestrator.

`run` is the CLI's `EffectHost`, the one Promise boundary; the handlers are the same Effect programs a command action would run. The routers must be built **from the contracts** (`procedure(...).effect(...)` or `implement`), not from bare `os` handlers, so both input and output are validated against the shared schemas; the sketch uses `os` only to show the forwarding shape. The **tunnel router** is the CLI-side `RPCHandler` that the relay invokes; the **inner router** is not an `RPCHandler` and is called only by `handleEnvelope` (hosted) or `LocalSessionBridge` (local), after the AEAD tag/AAD verify or the local token/Origin checks. `LocalSessionClient` is `createEffectClient(createORPCClient(link))`; no handler captures a service in a constructor closure. The sketch omits the mesh reads (`session.mesh.status/join/token`); they are forwarded 1:1 like `preflight`.

**Command mapping.** The first column is the **outer `kind`** (the relay sees it); the second
is the **inner `setupSessionContract` procedure** (ciphertext). The CLI's `handleEnvelope`
maps one to the other.

| Outer `kind` / protocol command (`03` §3.5)        | Inner procedure    | Local engine call (report 10)   | Success event                                    | Failure event                                                                         |
| -------------------------------------------------- | ------------------ | ------------------------------- | ------------------------------------------------ | ------------------------------------------------------------------------------------- |
| `configuration.update { revision, configuration }` | `session.update`   | `session.update` (revision CAS) | `configuration.accepted { revision }`            | `configuration.validation` / `session.state { phase:'failed' }` + `REVISION_CONFLICT` |
| `configuration.validate { revision }`              | `session.validate` | `session.validate`              | `configuration.validation { revision, issues }`  | `configuration.validation` with an issue carrying the error code                      |
| `implementation.start { revision, operationId }`   | `session.apply`    | `session.apply` (gate + run)    | `implementation.plan`/`started`/`progress`/`log` | `implementation.failed { code, message }`                                             |
| `implementation.cancel { operationId }`            | `session.cancel`   | `session.cancel`                | `session.state { phase:'cancelled' }`            | `SETUP_NOT_CANCELLABLE` → `implementation.failed { code:'not_cancellable' }`          |
| `session.ping`                                     | `session.ping`     | `session.snapshot`              | `session.state`                                  | `SETUP_ORCHESTRATOR_UNAVAILABLE`                                                      |

`session.hello`, `session.code`, and `session.paired` are handled by the **pairing handler**, not
the inner session router: they carry HMAC proofs and opaque/sealed payloads, and they run
before any inner `setupSessionContract` call. Only the post-pairing command kinds
(`configuration.*`, `implementation.*`, `session.ping`) reach `handleEnvelope` → inner router.

The canonical phase union must include `cancelled` and `reconnecting` (report 05's snapshot union has `paired/editing/validating/implementing/completed/failed/expired`; report 10's status has `cancelled`, and the relay needs a phase while the CLI is away). Recommendation: add both to the snapshot phase; `cancelled` covers a pre-gate cancel/superseded draft, `reconnecting` covers a live session whose CLI socket dropped.

**Event mapping.** The canonical inner events are `SetupSessionEvent` (report 05 §5.2): `session.snapshot`, `configuration.accepted`, `configuration.validation`, `configuration.probe-result`, `implementation.plan`, `implementation.started`, `implementation.progress`, `implementation.log`, `implementation.completed`, `implementation.failed`, `session.state`, `session.expired`. The preferred arrangement is that the orchestrator's session controller maps its internal `SetupStreamEvent` (`packages/contracts/entities/src/entities/setup/index.ts:323-342`) to this union once; the CLI then seals each event with the matching outer `kind` (`implementation.progress`, etc.). The relay sees only the outer kind, never the message. If the schemas are not unified (reports 05/10), the CLI's inner router is the one place that maps:

| Engine `SetupStreamEvent` | Wire `SetupSessionEvent`                                                 |
| ------------------------- | ------------------------------------------------------------------------ |
| `step_detail`             | `implementation.plan` (first) / `implementation.progress` (subsequent)   |
| `snapshot`                | `implementation.progress` per step, or one `implementation.plan` update  |
| `log`                     | `implementation.log` (carry `stepId`)                                    |
| `heartbeat`               | not forwarded; the WS/SSE transport owns liveness                        |
| `completed`               | `implementation.completed` with `result`                                 |
| `error`                   | `implementation.failed` with `{ code:'implementation_failed', message }` |

The mapping must not invent progress: if the engine reports 3 of 9 steps, the wire reports 3 of 9, not an interpolated percentage.

### 3.9 Ordering, dedupe, idempotency, backpressure, cancellation

**Ordering.**

- Commands: the browser serializes its own `setupRelayContract.session.command` calls; the relay invokes the CLI's `setupTunnelContract.session.command` in arrival order per session; the CLI's handler dispatches the inner procedure sequentially. The orchestrator's revision CAS (`revision == current + 1`) is the final arbiter; a stale update is rejected, not reordered.
- Events: the CLI's `setupTunnelContract.session.events` handler seals each inner event with an outer `sequence`; the relay forwards one ordered stream per browser; the browser drops `sequence <= lastApplied`. The relay does not merge two CLI producers.
- A terminal event is replayed with the sealed snapshot on reconnect (the engine's `terminalEvent` behaviour); a reconnecting browser cannot miss the outcome.

**Dedupe.**

- Outer: the relay dedupes `setupRelayContract.session.command` by `(sessionId, kind, sequence)` before invoking the CLI; the CLI's `session.command` handler dedupes by the inner `commandId` after opening the envelope. The browser dedupes events by the inner `eventId`/outer `sequence`.
- Inner: `session.update` carries `commandId`; `session.apply`/`cancel`/`retry` carry `operationId`. The engine keeps a `commandId → result` record for 10 minutes (updates/validates) and a **durable** `operationId → run` record in `setup_run` for the run's lifetime. A duplicate after a reconnect returns the same snapshot/revision/operation; it never applies twice.
- Events: the inner `eventId` (or `sessionId:seq`) is stable; the browser's `lastEventId` is the dedupe key.

**Backpressure.**

- Event path: browser SSE write → relay's `setupRelayContract.session.events` → relay pulls the CLI's `setupTunnelContract.session.events` iterator → CLI pulls the inner engine stream. Each hop is pull-based; the relay must not `collect()` an iterator.
- Socket path: the CLI tracks `ws.bufferedAmount` on the serving socket. If it exceeds `HIGH_WATERMARK` (4 MiB), the `setupTunnelContract.session.events` handler pauses until it falls below `LOW_WATERMARK` (1 MiB) or `DRAIN_TIMEOUT` (5 s) expires. On timeout, the CLI ends the stream with `SETUP_STREAM_BACKPRESSURE` and the relay reconnects/resumes. This is the only place the transport can buffer; the guard is a few lines and is tested.
- Command path: the relay caps in-flight `setupTunnelContract.session.command` invocations per session at 8. A ninth returns `SETUP_TOO_MANY_REQUESTS` (429); the browser's UI serializes commands, so this is an abuse guard, not normal flow.
- No unbounded queues. The relay's per-session buffer is bounded (report 13 §4.11.2); the engine's replay buffer is a replay window, not a delivery buffer.

**Cancellation.**

- `session.cancel({ operationId })` is an **inner** call sealed inside a `setupRelayContract.session.command` envelope. The relay invokes the CLI's `setupTunnelContract.session.command` with it; the engine allows it only before the gate opens, after which it returns `SETUP_NOT_CANCELLABLE` (report 10 §4.2.2 row 19). The CLI maps that to `implementation.failed { code:'not_cancellable' }`; the relay never sees or interprets the cancel.
- Browser disconnect: the relay's `setupRelayContract.session.events` handler ends; the relay aborts its `setupTunnelContract.session.events` call, and the CLI's event handler stops pulling the engine. The **apply continues** (the engine owns it); the browser rejoins later and gets the sealed snapshot.
- Ctrl-C: interrupts the command fiber; the scope closes the CLI's outbound socket; the apply continues unless the operator confirms cancellation. The CLI prints the distinction.
- Tunnel close: the CLI's `RPCHandler.close(socket)` aborts in-flight `session.command`/`session.events` calls; the relay's `RPCLink.closeAll` does the same on its side. That is the transport-level cancellation; no custom cancel frame.

### 3.10 Local transport

**Decision: a new `/setup/session/*` oRPC contract served by the orchestrator, not the legacy `/setup/*` app surface.** Reasons:

1. `/setup/*` is `setupAppContract`, the setup app's UI surface (`app.contract.ts:161-381`); it is scheduled for deletion and has a claim-cookie auth model for browsers. The CLI needs a machine surface with a token, revisions, and operations.
2. `triggerInitialize` is a single irreversible call; the configurator needs `update` → `validate` → `apply` → `cancel`/`retry`, with stale-revision protection.
3. The orchestrator already owns the engine; a `/setup/session` controller next to the existing setup modules is the smallest correct placement (report 09/10).
4. The CLI bridge serves the same **inner** `setupSessionContract` in local mode that the relay carries in hosted mode; the orchestrator's `setupEngineContract` is the upstream engine. The browser sees one protocol in both modes.

The alternative namespace `/orchestrator/session/*` is equivalent mechanically; only the contract prefix and the relay's client base URL change. Recommendation: **`/setup/session`**, because the payloads are the setup engine's and `/orchestrator/*` is already the boot-authority contract (`orchestratorContract`), so a session under it would mix two domains. If the operator prefers `/orchestrator/session`, the adapter interface and error mapping are unchanged.

**Two local surfaces, not one.**

| Surface                | Serves                                                                                          | Address                                                                                                                                                 |
| ---------------------- | ----------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **CLI browser bridge** | the inner `setupSessionContract` to the local setup UI, `deployer configure --set`, diagnostics | `DEPLOYER_SESSION_BIND=127.0.0.1:3010` or `DEPLOYER_LOCAL_SESSION_SOCKET=$XDG_RUNTIME_DIR/deployer/session.sock` (`0600`)                               |
| **CLI → orchestrator** | the upstream `setupEngineContract`                                                              | `DEPLOYER_ORCHESTRATOR_URL` (default `http://127.0.0.1:3100`, loopback only; compose: `http://svc-orchestrator:3100`) or `DEPLOYER_ORCHESTRATOR_SOCKET` |

`3100` is the orchestrator's internal port; it is **never published**. The bridge is the only
local listener the CLI owns, and it is never exposed to the relay or the hosted UI. In hosted
mode the browser talks to the relay; the bridge still runs for local commands/`--set`.

**Client shape.**

```ts
export interface LocalSessionClientShape {
    readonly snapshot: () => Effect.Effect<
        SetupSessionSnapshot,
        LocalSessionError
    >
    readonly update: (
        input: SetupConfigurationUpdate
    ) => Effect.Effect<SetupSessionSnapshot, LocalSessionError>
    readonly validate: (input: {
        revision: number
    }) => Effect.Effect<SetupValidationView, LocalSessionError>
    readonly apply: (
        input: SetupApplyInput
    ) => Effect.Effect<SetupSessionSnapshot, LocalSessionError>
    readonly retry: (input: {
        operationId: string
    }) => Effect.Effect<SetupSessionSnapshot, LocalSessionError>
    readonly cancel: (input: {
        operationId: string
    }) => Effect.Effect<SetupSessionSnapshot, LocalSessionError>
    readonly events: (input: {
        afterSequence?: number
    }) => Effect.Effect<AsyncIterable<SetupSessionEvent>, LocalSessionError>
    readonly preflight: () => Effect.Effect<
        SetupPreflightReport,
        LocalSessionError
    >
    readonly probeDatabase: (
        input: SetupProbeDbInput
    ) => Effect.Effect<SetupProbeDbResult, LocalSessionError>
    readonly destination: () => Effect.Effect<
        SetupDestination,
        LocalSessionError
    >
    readonly mesh: {
        readonly status: () => Effect.Effect<SetupMeshStatus, LocalSessionError>
        readonly join: (
            input: SetupMeshJoinInput
        ) => Effect.Effect<SetupMeshJoinResult, LocalSessionError>
        readonly token: (
            input: SetupMeshTokenInput
        ) => Effect.Effect<SetupMeshTokenResult, LocalSessionError>
    }
}
```

It is built with `RPCLink` (HTTP) + `createEffectClient`, and `withLinkPlugins(link, [streamLinkPlugin(contract)])` for `events` (the `ServiceClient.effectClientFor` pattern, `service-client.ts:141-159`). No hand-written SSE parser; `apps/setup/src/lib/setup/sse.ts` is legacy and is not imported by the CLI.

**Endpoint and auth.**

- **Upstream:** `DEPLOYER_ORCHESTRATOR_URL` default `http://127.0.0.1:3100` (loopback only; compose `http://svc-orchestrator:3100`) or `DEPLOYER_ORCHESTRATOR_SOCKET`. The orchestrator must bind **loopback or a 0600 UDS**, never `0.0.0.0`; `3100` is never published to the host. Today's compose service has no host port (§2.3 item 4); report 09 owns the publish/UDS decision.
- **Bridge:** `DEPLOYER_SESSION_BIND=127.0.0.1:3010` or `DEPLOYER_LOCAL_SESSION_SOCKET` (`0600`). It serves the inner contract to the local UI/`--set`; it is not a relay endpoint.
- **Per-boot bearer token:** the orchestrator writes `$XDG_RUNTIME_DIR/deployer/orchestrator.token` with mode `0600` (or the CLI passes `DEPLOYER_ORCHESTRATOR_TOKEN` when it spawns the orchestrator). The CLI reads it once, wraps it in `Redacted`, and sends `Authorization: Bearer <token>` on every upstream call. The browser never sees it.
- **Bridge auth:** per-process 256-bit token in a `0600` file, exact `Host`/`Origin`, `x-deployer-local-session: 1`, peer UID on the UDS, and the rest of report 13 §4.8.2 in full.
- The upstream controller and the bridge both reject a request whose socket address is not loopback/peer-owned, even if the token leaks (defense in depth).
- `Idempotency-Key` header = `commandId`/`operationId`; the engine stores the result (§3.9).

**Error mapping.**

| Local failure                               | Inner response (sealed)                        | CLI/browser surface                                                                                |
| ------------------------------------------- | ---------------------------------------------- | -------------------------------------------------------------------------------------------------- |
| `ORPCError('BAD_REQUEST', ...)` / Zod issue | `BAD_REQUEST` with the issue path              | `configuration.validation` issue; no apply                                                         |
| `SETUP_REVISION_CONFLICT`                   | `CONFLICT` + `{ currentRevision, snapshot }`   | `session.snapshot` + `configuration.validation` "revision is stale"                                |
| `SETUP_OPERATION_IN_PROGRESS`               | `CONFLICT`                                     | `implementation.failed { code:'operation_in_progress' }`                                           |
| `SETUP_NOT_CANCELLABLE`                     | `CONFLICT`                                     | `implementation.failed { code:'not_cancellable' }`                                                 |
| `SETUP_SECRETS_REQUIRED`                    | `PRECONDITION_FAILED`                          | `implementation.failed { code:'secrets_required' }`                                                |
| `SETUP_ORCHESTRATOR_RESTARTED`              | `SERVICE_UNAVAILABLE`                          | `session.state { phase:'failed' }`; retry is explicit                                              |
| `ECONNREFUSED` / `ECONNRESET` / timeout     | `SERVICE_UNAVAILABLE`                          | `session.state { phase:'reconnecting' }`; the tunnel stays up, the CLI retries the local call      |
| `UNAUTHORIZED` (local token)                | `INTERNAL_SERVER_ERROR` (never echo the token) | log the reason locally; the browser sees a generic failure                                         |
| `INTERNAL_SERVER_ERROR` / defect            | `INTERNAL_SERVER_ERROR` with a correlation id  | `implementation.failed { code:'internal' }`; the correlation id is in the CLI log, not the browser |

The mapping is one function, `toTunnelError(localError)`, tested against every domain error code; no string matching in the router.

### 3.11 Revisions and the apply lifecycle

- The engine owns `revision` (report 10). The browser sends `session.update({ revision, configuration, commandId })`, where `revision` is the next revision it is proposing; the engine accepts only `revision === current + 1` and returns the snapshot at that revision. The inner router forwards; the AEAD meta binds `revision`/`kind` in the AAD, so the relay cannot rewrite the revision without breaking the tag.
- `session.validate({ revision })` validates **that** revision; the result is stamped with the revision. A later `update` invalidates it.
- `session.apply({ revision, operationId, ... })` re-validates, persists, opens the gate, and returns the snapshot with `implementation.operationId`. The operation is idempotent by `operationId`.
- Every implementation event carries `revision` and `operationId`. The browser renders a failure for revision 2 as history when the editor is on revision 3 (`03-configurator-protocol.md` §3.6).
- At most one operation is in flight. A new apply for a newer revision while one is running is rejected (`SETUP_OPERATION_IN_PROGRESS`); the UI shows the running operation and offers **Cancel** only if the engine says it is cancellable. This is stricter than doc 03's "a new start cancels the in-flight one"; report 10's engine semantics win, because cancel-after-gate is unsafe.

### 3.12 User experience

**`deployer start` (first run, online).**

```console
$ deployer start
Deployer 34.2.7 (protocol 2)

No configuration found on this node.

→ Determining configurator version ... 34-1 (protocol 2)
→ Opening a secure session ..........  ABC123
→ Claim generated on this terminal ..  7H4K-92PD (single-use)
→ Tunnel connected ..................  wss (outbound, no inbound port)

  Continue in your browser:

    https://v34-1.config.example.com/s/ABC123#s=ABC123&pair=7H4K-92PD&fp=AB-CD-EF-12

  Or enter the pairing code: 7H4K-92PD

  Waiting for configuration...       (Ctrl-C to cancel)
```

The example shortens the 43-character session ID and the 32-byte claim for readability; the
real values are 256-bit. The URL is printed only after `session.create` succeeds and the CLI's
`setupTunnelContract` `RPCHandler` is serving. The relay queues browser calls until the tunnel
is attached, so an eager browser sees "waiting for node", not a dead URL.

- The QR code is printed when `--qr` is set or when the terminal is a TTY and `DEPLOYER_QR=1`; it encodes the same URL (with the fragment). The pairing code is CLI-generated and printed separately for a human who cannot scan; the relay never sees it.
- Browser open: `--open` (default on a TTY, off when `CI` is set or `--no-browser`). It uses `open` (macOS), `xdg-open` (Linux), `start` (Windows); a failure is a warning, never a command failure. `--print-url` prints only the URL (for scripts).
- Waiting state: a spinner plus a line every 30 s (`Still waiting for the browser (2m)…`). On the first sealed inner command from the browser: `Browser connected.` On an inner `session.update`: `Configuration received (revision N).` On an inner `session.apply`: `Applying revision N…`. On an inner `session.events`: render the step/progress/log lines with the same vocabulary as the browser; the relay sees only the outer `kind`.
- Terminal success: `Configuration applied.` then the boot-existing output (`08-boot-sequences.md` §8.1). Terminal failure: the engine's error message and a suggested action (`deployer doctor`, `deployer start`), exit 4 or 1.
- Session expiry while waiting: `Session expired. Run deployer start again.` exit 8.
- Relay unreachable: `Cannot reach the configurator relay at <host> (…). Check your network, or run with DEPLOYER_SETUP_TRANSPORT=local.` exit 7.

**`deployer configure`.**

- No `--set`: opens the same session with `mode: 'configure'`; the snapshot is pre-filled from the engine; the browser edits and applies.
- `--set key=value --yes`: runs the same pipeline without a relay. The CLI reads the snapshot, builds a full `SetupConfiguration` at `revision + 1`, calls `session.update` + `session.validate` + `session.apply`, streams progress, and exits non-zero on any validation issue. This is the CI path.
- `--diff`: prints the current vs proposed configuration (secrets redacted) and exits; no apply.
- `--prompt-secrets`: reads the admin password/DB password/join token from the TTY with echo off, stores them in memory, and never sends them to the relay or the browser.

**Ctrl-C.**

- First SIGINT: interrupt the command fiber. If no apply is running, close the tunnel and exit 130 with `Cancelled.` If an apply is running, print:
  `An implementation is in progress. It will continue on the node. Press Ctrl-C again to cancel it too, or wait.`
  The default (second Ctrl-C) calls `session.cancel`; if the engine says `SETUP_NOT_CANCELLABLE`, it prints that and leaves the apply running.
- SIGTERM: same as the first SIGINT, no prompt.
- The scope release always closes the socket and clears the in-memory credential.

**Headless/CI.**

- `--json` emits NDJSON on stdout: `session.created`, `session.state`, `configuration.accepted`, `implementation.progress`, `implementation.completed`/`failed`, `session.expired`. No secret or ciphertext is ever in a JSON line.
- `--no-browser`, `--pairing-code-only` (prints just the code and URL, no spinner), `--wait-timeout <duration>` (default: the session TTL), `--quiet` (exit code only).
- Exit codes (proposal; report 01 owns the final table): `0` success, `1` generic, `2` usage, `3` configuration required, `4` platform unhealthy, `5` engine unavailable, `6` authentication required, `7` relay unreachable, `8` session expired/cancelled/taken over, `9` protocol mismatch, `10` local orchestrator unavailable, `130` SIGINT.

---

## 4. Contracts and schemas

### 4.1 The session contract

There are **four routers**, in two packages:

| Router                                | Package                           | Served by                        | Seen by the relay?                        |
| ------------------------------------- | --------------------------------- | -------------------------------- | ----------------------------------------- |
| `setupRelayContract` (browser-facing) | `packages/contracts/configurator` | relay (`RPCHandler`)             | Yes — envelope metadata + ciphertext only |
| `setupTunnelContract` (tunnel-facing) | `packages/contracts/configurator` | CLI (`RPCHandler`)               | Yes — envelope metadata + ciphertext only |
| `setupSessionContract` (inner, E2E)   | `@deployer/setup-contracts`       | CLI inner router; browser client | No — ciphertext inside the outer envelope |
| `setupEngineContract` (engine)        | `@deployer/setup-contracts`       | orchestrator (`3100`)            | No                                        |

The engine router is report 10's contract; the CLI's inner router implements the browser-facing
`setupSessionContract` by forwarding to it. The tunnel-relevant engine subset:

```ts
// packages/contracts/setup/modules/engine/index.ts (report 10's router)
export const setupEngineContract = oc
    .meta(openapi({ tags: ['SetupEngine'], prefix: '/setup/session' }))
    .router({
        session: {
            snapshot: /* unary -> setupSnapshotSchema */,
            update: /* unary(setupConfigurationUpdateSchema) -> setupSnapshotSchema */,
            validate: /* unary(setupValidateInputSchema) -> setupValidationViewSchema */,
            apply: /* unary(setupApplySchema) -> setupSnapshotSchema */,
            retry: /* unary(setupRetryInputSchema) -> setupSnapshotSchema */,
            cancel: /* unary(setupCancelInputSchema) -> setupSnapshotSchema */,
            events: /* eventIterator(setupStreamEventSchema) */,
            preflight: /* unary -> setupPreflightReportSchema */,
            probeDatabase: /* unary(setupProbeDbInputSchema) -> setupProbeDbResultSchema */,
            destination: /* unary -> setupPostSetupDestinationSchema */,
            mesh: {
                status: /* unary -> setupMeshStatusSchema */,
                join: /* unary(setupMeshJoinInputSchema) -> setupMeshJoinResultSchema */,
                token: /* unary(setupMeshTokenInputSchema) -> setupMeshTokenResultSchema */,
            },
        },
    })
```

The inner session view adds only the transport-local `ping`; credential fields are not a
separate procedure — they are `SealedSecret` values inside `configuration.update` (report 13
§4.5.3):

```ts
// packages/contracts/setup/modules/session/index.ts (same package, session view)
export const setupSessionContract = oc.router({
    session: {
        ...setupEngineContract.session, // snapshot/update/validate/apply/retry/cancel/events/...
        ping: /* unary -> setupSnapshotSchema */,
    },
})
```

The tunnel-only input shapes (all exported by `@deployer/setup-contracts`, not re-declared in the CLI):

```ts
export const setupValidateInputSchema = z.object({
    revision: z.number().int().nonnegative(),
})
export const setupRetryInputSchema = z.object({
    operationId: z.string().min(1),
})
export const setupCancelInputSchema = z.object({
    operationId: z.string().min(1),
})
export const setupEventsInputSchema = z.object({
    /** Resume after this engine sequence; the first event is a snapshot when it is absent. */
    afterSequence: z.number().int().nonnegative().optional(),
    /** The browser's last event id, for the relay's own reconnect bookkeeping. */
    lastEventId: z.string().optional(),
})
// Sealed credential fields use `sealedSecretSchema` from report 13 §5.2; there is no
// separate `provideSecret` procedure and no `iv`/`adminPassword` field names.
```

**Rule:** the CLI's **inner router** implements `setupSessionContract`; for every engine procedure it calls the orchestrator's `setupEngineContract` procedure of the same name; sealed credential fields are opened locally before the engine call. The CLI's **tunnel router** implements `setupTunnelContract` and is served by `RPCHandler`; the relay is its `RPCLink` client. The relay implements `setupRelayContract` for the browser and never imports the inner or engine routers. The browser imports the inner contract as its client type; the CLI and relay import the outer contracts. One payload schema set per layer, no duplicate Zod.

### 4.2 Outer relay contract

Two outer contracts share `outerEnvelopeSchema`. The browser-facing one is relay-served; the
tunnel-facing one is CLI-served.

**`setupRelayContract` (relay-served for the browser).** The browser is the `RPCLink` client;
the relay is the `RPCHandler` server.

```ts
// packages/contracts/configurator/modules/relay/session.ts
export const setupRelayContract = oc
    .meta(openapi({ tags: ['SetupRelay'], prefix: '/setup/relay' }))
    .router({
        session: {
            create: /* unary(createSetupSessionInputSchema) -> createSetupSessionOutputSchema */,
            describe: /* unary({ sessionId }) -> {
                sessionId, uiVersion, protocolVersion,
                cliPublicKey, cliNonce, keyMac, expiresAt
            } */,
            code: /* unary({ sessionId, codeProof, browserNonce, browserPublicKey })
                     -> { accepted: true } */,
            hello: /* unary({ sessionId, browserNonce, browserPublicKey, claimProof, versions })
                      -> { accepted: true } */,
            command: /* unary({ sessionId, kind, sequence, expiresAt, nonce, ciphertext })
                        -> { accepted: true, sequence } */,
            events: /* eventIterator(outerEnvelopeSchema);
                       input { sessionId, afterSeq? } — browser pulls */,
            snapshot: /* unary({ sessionId, kind, sequence, expiresAt, nonce, ciphertext })
                        -> outerEnvelopeSchema */,
            revoke: /* unary({ sessionId }) -> { revoked: true } */,
            health: /* unary -> { ok: true } */,
        },
    })
```

**`setupTunnelContract` (CLI-served for the relay).** The CLI is the `RPCHandler` server on
its outbound socket; the relay is the `RPCLink` client.

```ts
// packages/contracts/configurator/modules/tunnel/session.ts
export const setupTunnelContract = oc
    .meta(openapi({ tags: ['SetupTunnel'], prefix: '/setup/tunnel' }))
    .router({
        session: {
            hello: /* unary({ sessionId, browserNonce, browserPublicKey, claimProof, versions })
                      -> { accepted: true } */,
            code: /* unary({ sessionId, codeProof, browserNonce, browserPublicKey })
                     -> { accepted: true } */,
            command: /* unary({ sessionId, kind, sequence, expiresAt, nonce, ciphertext })
                        -> { accepted: true, sequence } */,
            events: /* eventIterator(outerEnvelopeSchema);
                       input { sessionId, afterSeq? } — relay pulls */,
            snapshot: /* unary({ sessionId, kind, sequence, expiresAt, nonce, ciphertext })
                        -> outerEnvelopeSchema */,
            ping: /* unary -> { ok: true } */,
        },
    })
```

The relay forwards:

- `setupRelayContract.session.command` → `setupTunnelContract.session.command`; the CLI's
  handler returns the sealed ack/result.
- `setupRelayContract.session.events` → subscribes
  `setupTunnelContract.session.events` and yields each sealed envelope.
- `hello`/`code` → `setupTunnelContract.session.hello/code`; the CLI verifies the HMAC and
  prompts the terminal, then returns the sealed result.
- `snapshot` → `setupTunnelContract.session.snapshot`.
- `create` is the CLI's pre-tunnel call; `describe` is answered by the relay; `revoke`/`health`
  are relay-local.

Rules:

- `create` input/output is §3.5. The CLI sends `sessionId`, versions, `mode`,
  `claimCommitment` (optional), `cliPublicKey`, `cliNonce`, `keyMac`; the relay returns
  `sessionId`, `browserUrl` (no fragment), `tunnelUrl`, `tunnelCredential`, `expiresAt`.
  **No `pairingCode`, no `pairSecret`, no `pair`.**
- `describe` is answered from the relay's stored descriptor; it contains no secret.
- `hello`/`code` invoke the CLI's `setupTunnelContract`; the relay never interprets the
  HMAC/proof payload.
- `command`/`events` carry outer envelopes; the relay forwards them; `snapshot` is opaque.
- `revoke` is authenticated by the tunnel credential; `health` carries no session data.
- **`deployer status` stays local**; a future `deployer status --session` may call a
  relay-side status, but it is not required for boot.

The shared outer shape is:

```ts
// packages/configurator-protocol/src/security/envelope.ts
export const outerEnvelopeSchema = z
    .object({
        sessionId: z.string().min(22).max(64),
        kind: envelopeMetaSchema.shape.kind,
        sequence: z.number().int().positive(),
        expiresAt: z.number().int().positive(),
        nonce: z.string().regex(/^[A-Za-z0-9_-]{16}$/), // 12 bytes
        ciphertext: z
            .string()
            .regex(/^[A-Za-z0-9_-]+$/)
            .max(350_000),
    })
    .strict()
```

The procedure field is `sequence`; it maps one-to-one to `EnvelopeMeta.seq`. The full
`EnvelopeMeta` also carries `id`, `revision`, and `v`, which are reconstructed for the AEAD
AAD and are not separate relay-visible fields. The relay's dependency graph is
`setupRelayContract` (server), `setupTunnelContract` (client type), `outerEnvelopeSchema`, the
session store, and the auth primitives. It must **not** import `setupSessionContract` or
`setupEngineContract` (report 13 §4.11.1).

### 4.3 Protocol package changes

`packages/configurator-protocol` must be reconciled with the canonical entity schemas (report 06). The minimum changes this report depends on:

1. **New security schemas:** add `packages/configurator-protocol/src/security/envelope.ts` (`envelopeMetaSchema`, `sealedEnvelopeSchema`, `outerEnvelopeSchema`) and `security/fields.ts` (`secretFieldSchema`, `sealedSecretSchema`) exactly as report 13 §5.1/§5.2. Both outer contracts import them; no duplicate definitions in `apps/cli`, `apps/relay`, or `apps/setup`.
2. **`commands.ts`:** add `commandId: z.uuid()` to every command. If the package keeps `configuration.update.patch`, the engine must apply patches in order and the relay must not coalesce them; recommendation: carry the full `configuration` document, so latest-wins is safe.
3. **`events.ts`:** add `configuration.accepted { revision }`; add `session.expired { reason }`; add `session.state.error?: { code, message }`; align `implementation.completed` with the canonical `result` (the package's `success` boolean is redundant with `failed`). Add `session.state`/`session.expired` to `envelopeMetaSchema.kind` if the CLI seals lifecycle events.
4. **`channel.ts`:** the `Channel` interface is no longer a transport. The CLI-served `setupTunnelContract` over oRPC WebSocket is the tunnel; the inner `setupSessionContract` is ciphertext; the CLI's `EnvelopeHandler` is the adapter. Keep the type only if a pure in-process adapter is still useful for tests; otherwise delete it (report 06/05 §5.4).
5. **`version.ts`:** bump `PROTOCOL_VERSION` to `2` if the event union/envelope changes; `negotiate` already compares the major. The relay must support the previous major during the rollout window (report 14).

If the synthesis instead makes `@deployer/configurator-protocol` the single schema authority, then the entity session schemas must re-export from it, not duplicate it. Either direction is acceptable; **two definitions are not**.

### 4.4 Error codes

| Code                             | HTTP | Meaning                                                                                                        | Retryable                  |
| -------------------------------- | ---- | -------------------------------------------------------------------------------------------------------------- | -------------------------- |
| `SESSION_UNAUTHORIZED`           | 401  | The tunnel credential is missing/wrong at the upgrade.                                                         | no                         |
| `CLAIM_INVALID`                  | 403  | The claim proof/HMAC failed; generic, no detail.                                                               | no                         |
| `CLAIM_ALREADY_USED`             | 410  | The claim was already consumed.                                                                                | no                         |
| `PAIRING_RATE_LIMITED`           | 429  | Too many claim/code attempts.                                                                                  | yes (after backoff)        |
| `ENVELOPE_INVALID`               | 400  | `EnvelopeMeta`/nonce/ciphertext shape is invalid.                                                              | no                         |
| `PAYLOAD_TOO_LARGE`              | 413  | Envelope over the 256 KiB/1 MiB cap.                                                                           | no                         |
| `SEQ_GAP`                        | 409  | A producer skipped a sequence; resync from the snapshot.                                                       | yes (snapshot)             |
| `REPLAY_REJECTED`                | 409  | Duplicate/old sequence outside the replay window.                                                              | no                         |
| `SETUP_PROTOCOL_MISMATCH`        | 426  | The relay/CLI/UI protocol major differs.                                                                       | no                         |
| `SETUP_SESSION_EXPIRED`          | 410  | The session TTL passed.                                                                                        | no (new session)           |
| `SETUP_SESSION_CANCELLED`        | 410  | The operator cancelled.                                                                                        | no                         |
| `SETUP_SESSION_TAKEN_OVER`       | 409  | Another CLI connection owns the session.                                                                       | no                         |
| `SETUP_CLI_DISCONNECTED`         | 503  | The relay lost the CLI socket.                                                                                 | yes (relay waits)          |
| `SETUP_ORCHESTRATOR_UNAVAILABLE` | 503  | The CLI cannot reach the local orchestrator.                                                                   | yes                        |
| `SETUP_ORCHESTRATOR_RESTARTED`   | 503  | The engine restarted mid-apply; the run is `failed`.                                                           | retry explicitly           |
| `SETUP_REVISION_CONFLICT`        | 409  | `revision` is not `current + 1`; the snapshot carries the current revision.                                    | yes (rebase)               |
| `SETUP_OPERATION_IN_PROGRESS`    | 409  | Another apply is in flight.                                                                                    | yes (wait)                 |
| `SETUP_NOT_CANCELLABLE`          | 409  | The gate is open; the apply cannot be stopped.                                                                 | no                         |
| `SETUP_SECRETS_REQUIRED`         | 428  | A required secret was not provided.                                                                            | yes                        |
| `SETUP_TOO_MANY_REQUESTS`        | 429  | Per-session in-flight cap or pairing rate limit.                                                               | yes                        |
| `SETUP_INVALID_CONFIGURATION`    | 400  | The configuration fails schema/engine validation.                                                              | yes (fix)                  |
| `SETUP_TIMEOUT`                  | 504  | An outer unary call exceeded the per-call deadline (30 s).                                                     | yes (same idempotency key) |
| `SETUP_INTERNAL`                 | 500  | A defect; the correlation id is in the CLI log.                                                                | maybe                      |
| `SETUP_RELAY_UNAVAILABLE`        | 503  | The relay is unreachable or draining.                                                                          | yes                        |
| `SETUP_UI_PREPARING`             | 503  | The pinned UI artifact is not ready; `retryAfterMs` is set.                                                    | yes                        |
| `SETUP_STREAM_BACKPRESSURE`      | 503  | The CLI→relay socket stayed above the high watermark for the drain timeout; the stream reconnects and resumes. | yes                        |
| `SETUP_UNTRUSTED_URL`            | 502  | The relay returned a URL outside the configured origins.                                                       | no                         |

`TUNNEL_TOO_MANY_SESSIONS` and `SETUP_UNTRUSTED_URL` are CLI-local errors (not on the wire). The first means the process already holds `DEPLOYER_TUNNEL_MAX_SESSIONS` tunnels (exit 8, lists the existing session URLs); the second means `session.create` returned a URL outside the configured origins and the CLI refused before connecting (exit 7).

Every contract declares these with `standardDomainErrorContracts` plus the setup-specific extension; the CLI maps them to the exit codes in §3.12. No string matching.

### 4.5 Close-code schema

The WS close reason is a JSON object capped at 123 bytes (the RFC 6455 limit), or a short token:

```ts
export const tunnelCloseReasonSchema = z.object({
    code: z.enum([
        'session_expired',
        'credential_invalid',
        'protocol_mismatch',
        'session_taken_over',
        'relay_draining',
        'session_cancelled',
    ]),
    message: z.string().max(80),
})
```

The CLI reads `event.reason`, tries `JSON.parse`, and falls back to the numeric code. It never logs the reason at `info` if it contains a credential (it cannot; the relay constructs it).

---

## 5. Module and file layout

```text
apps/cli/src/
  main.ts                                  # Commander; action -> EffectHost.runPromise
  app.module.ts                            # Nest application context root
  commands/
    start.command.ts                       # deployer start
    configure.command.ts                   # deployer configure
  modules/
    setup/
      setup.module.ts
      setup-command.service.ts             # UX orchestration, exit codes, --json
      pairing-presenter.ts                 # URL/QR/code, browser open, waiting state
      setup.errors.ts
      exit-codes.ts
    tunnel/
      tunnel.module.ts                     # createModuleContext
      tunnel-session.service.ts            # Context.Service: create/open/registry/cap
      tunnel-socket.service.ts             # Context.Service: outbound ws + RPCHandler (setupTunnelContract)
      tunnel-router.ts                     # pure: setupTunnelContract handlers -> handleEnvelope
      envelope-handler.ts                  # pure: openEnvelope -> inner router -> sealEnvelope
      inner-session-router.ts              # pure: setupSessionContract -> LocalSessionClient
      setup-relay.client.ts                # setupRelayContract client (create/describe over HTTPS)
      tunnel-errors.ts
      tunnel-close.ts                      # close-code parsing/classification (pure)
      backoff.ts                           # jittered exponential backoff (pure)
      redact.ts                            # log redaction (pure)
      secret-vault.ts                      # sealedSecretSchema open; X25519/HKDF/AES-GCM
      buffered-socket.ts                   # bufferedAmount high/low watermark
    bridge/
      local-session-bridge.service.ts      # inner setupSessionContract on 3010/UDS
      local-session-bridge.module.ts
    local-session/
      local-session.module.ts
      local-session.client.ts              # upstream to 3100 via DEPLOYER_ORCHESTRATOR_URL/_SOCKET
      local-session.errors.ts
      local-session.token.ts               # 0600 token file / UDS
  __tests__/
    tunnel-session.spec.ts
    tunnel-socket.spec.ts
    tunnel-router.spec.ts
    envelope-handler.spec.ts
    inner-session-router.spec.ts
    local-session-bridge.spec.ts
    local-session.client.spec.ts
    backoff.spec.ts
    buffered-socket.spec.ts
    secret-vault.spec.ts
    setup-command.spec.ts

packages/contracts/configurator/            # @deployer/configurator-contracts (outer)
  index.ts
  modules/relay/session.ts                  # setupRelayContract (relay-served for browser)
  modules/tunnel/session.ts                 # setupTunnelContract (CLI-served for relay)
  modules/schemas.ts                        # re-exports envelope/field schemas; no duplicates

packages/contracts/setup/                   # @deployer/setup-contracts (inner + engine)
  index.ts
  modules/engine/index.ts                   # setupEngineContract (orchestrator)
  modules/session/index.ts                  # setupSessionContract (browser/CLI inner)
  modules/schemas.ts                        # re-exports entities; no duplicates

packages/configurator-protocol/src/security/
  envelope.ts                               # envelopeMetaSchema, sealedEnvelopeSchema,
                                            # outerEnvelopeSchema
  fields.ts                                 # secretFieldSchema, sealedSecretSchema

packages/contracts/entities/src/entities/setup/
  session.schema.ts                         # SetupConfiguration, SetupSessionSnapshot,
                                            # SetupSessionEvent, SetupValidationIssue,
                                            # SetupApplyInput
  index.ts                                  # existing setup schemas + re-exports

packages/transport/ws-rpc/                  # new, tiny, Node-only
  src/gateway.ts                            # acceptAuthenticatedWebSocket (extracted from mesh:
                                            # auth at upgrade, maxPayload, cap, keepalive, drain;
                                            # delegates the RPC role to onConnection)
  src/client.ts                             # openRpcWebSocket (extracted from mesh: dialing RPCLink)
  src/index.ts

packages/mesh/server/src/mesh-websocket.ts  # gateway + RPCHandler (mesh wrapper)
packages/mesh/client/src/websocket-link.ts  # thin wrapper over openRpcWebSocket

apps/api/tier/orchestrator/src/modules/
  setup-engine/                             # report 10
    controllers/setup-session.controller.ts
    services/setup-session.service.ts       # the revision/apply/event engine
    setup-engine.module.ts
  setup-session/                            # rename the boot-only service
    setup-boot.service.ts                   # today's SetupSessionService
```

**Why a new `@deployer/ws-rpc` package.** The relay needs the same upgrade hardening as the mesh, but `@deployer/mesh-server` is named for a different domain and hardcodes `RPCHandler`. Extracting the generic `acceptAuthenticatedWebSocket` (auth, limits, keepalive, drain, `onConnection`) and the dialing `openRpcWebSocket` into a Node-only package keeps both consumers honest and lets the mesh wrapper stay a one-file adapter. It depends on `@orpc/server`, `@orpc/client`, and `ws`; it has no Nest or platform dependencies. `openWebSocketConnection` is the **dialing client** helper: the mesh uses it, but the CLI tunnel is the RPC **server** on its outbound socket, so it uses `ws` + `RPCHandler.upgrade`; the relay is the RPC **client** on the accepted socket, so it uses `RPCLink` (optionally via an `openRpcWebSocket` overload that accepts an existing socket). If the operator prefers no new package, the relay can import `@deployer/mesh-server`'s gateway after the extraction; either way, there is **one** gateway implementation, not two.

**Tests.**

| Test                                | Proves                                                                                                                                                                                                                                                                                                                                                      |
| ----------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `ws-rpc/gateway.spec.ts`            | The extracted gateway refuses a missing/wrong credential before a connection; enforces `maxPayload` and the connection cap; pings and terminates a dead peer; drains; calls `onConnection` with the accepted socket. The mesh wrapper and the relay wrapper both use it.                                                                                    |
| `tunnel-socket.spec.ts`             | Upgrade carries `Authorization`; a missing/wrong credential is refused before a connection; the CLI's `RPCHandler` serves `setupTunnelContract` and a real relay `RPCLink` invokes it; a relay close with 4001 stops the supervisor; a 1006 reconnects with jitter; `RPCHandler.close` aborts an in-flight `session.command`/`session.events`.              |
| `tunnel-router.spec.ts`             | `setupTunnelContract.session.command` dispatches to `handleEnvelope`; `session.events` yields sealed events; `hello`/`code` invoke the pairing handler; `ping` answers; the relay-shaped input never contains the inner payload.                                                                                                                            |
| `envelope-handler.spec.ts`          | A valid outer envelope opens and dispatches to the inner router; a wrong AAD/tag/nonce/expiry is rejected; `kind` maps to the correct inner procedure; the result is sealed with the same `e2eKey`; the relay-shaped input never contains the inner payload.                                                                                                |
| `inner-session-router.spec.ts`      | Every inner procedure forwards to the local engine client; `SealedSecret` fields are opened before the engine call and never forwarded as ciphertext; `session.events` is the local iterator; local domain errors map to the documented inner codes; no string matching.                                                                                    |
| `tunnel-session.spec.ts`            | One tunnel per session; the concurrency cap; scope release closes the socket and clears the credential; Ctrl-C does not cancel an apply unless confirmed; the registry is empty after close.                                                                                                                                                                |
| `local-session.client.spec.ts`      | `RPCLink` + `streamLinkPlugin` decode `session.events`; a 409 `REVISION_CONFLICT` carries the snapshot; a connection refused is `ORCHESTRATOR_UNAVAILABLE`, not a defect; the token is read from a 0600 file and never logged.                                                                                                                              |
| `backoff.spec.ts`                   | Full jitter bounds; reset after 30 s; cap at 30 s; no negative/NaN delay.                                                                                                                                                                                                                                                                                   |
| `buffered-socket.spec.ts`           | High/low watermark pauses and resumes; a drain timeout ends the stream with `SETUP_STREAM_BACKPRESSURE`; no unbounded growth.                                                                                                                                                                                                                               |
| `secret-vault.spec.ts`              | A sealed secret decrypts once; a duplicate `(revision, field)` is idempotent; the plaintext is zeroed/dropped after apply; `toString()`/JSON never contains it.                                                                                                                                                                                             |
| `setup-command.spec.ts`             | `--json` lines contain no secret; `--no-browser` never calls the opener; exit codes map from the documented errors; the URL is not printed before the tunnel is serving.                                                                                                                                                                                    |
| Integration `tunnel.e2e.spec.ts`    | A real `ws` relay (`RPCLink` client) + the CLI's `RPCHandler` (`setupTunnelContract`) + `EnvelopeHandler`/inner router + a fake local session HTTP server: first-run happy path, duplicate `session.update`, drop mid-`session.events`, reconnect and resume from `afterSequence`, relay 4001, orchestrator restart, and a relay that sees only ciphertext. |
| Contract `session.contract.spec.ts` | The tunnel contract round-trips every `SetupSessionEvent`; an unknown event type is rejected; the engine and session routers share the same schema objects.                                                                                                                                                                                                 |

The integration test must use the real `acceptAuthenticatedWebSocket`/`openRpcWebSocket`, not a mock socket; the mesh's `mesh-websocket.spec.ts:136-174` is the model (a real WS server, a real `RPCLink`, an Effect client).

---

## 6. Configuration and env

| Variable                               | Default (production)                                      | Local/dev value                                      | Precedence            | Notes                                                                           |
| -------------------------------------- | --------------------------------------------------------- | ---------------------------------------------------- | --------------------- | ------------------------------------------------------------------------------- |
| `DEPLOYER_ENV`                         | `production`                                              | `local`                                              | flag > env            | Report 12 owns the full contract.                                               |
| `DEPLOYER_SETUP_TRANSPORT`             | `relay`                                                   | `local`                                              | flag > env > manifest | `relay` = hosted tunnel; `local` = direct session API + local UI.               |
| `DEPLOYER_RELAY_URL`                   | release manifest value, e.g. `https://config.example.com` | `http://127.0.0.1:8787`                              | flag > env > manifest | The CLI derives the relay origin; `tunnelUrl` must match it.                    |
| `DEPLOYER_UI_VERSION`                  | release manifest, e.g. `34-1`                             | local manifest                                       | flag > env > manifest | Sent as `uiVersion`.                                                            |
| `DEPLOYER_DEPLOYMENT_VERSION`          | package/build version                                     | package/build version                                | build only            | Sent as `deploymentVersion`; not env-overridable in a release.                  |
| `DEPLOYER_ORCHESTRATOR_URL`            | `http://127.0.0.1:3100` (loopback)                        | `http://svc-orchestrator:3100` (compose) or loopback | flag > env            | Upstream setup contract; `3100` is internal and never published.                |
| `DEPLOYER_ORCHESTRATOR_SOCKET`         | unset                                                     | `$XDG_RUNTIME_DIR/deployer/orchestrator.sock`        | env                   | If set, wins over the URL.                                                      |
| `DEPLOYER_ORCHESTRATOR_TOKEN_FILE`     | `$XDG_RUNTIME_DIR/deployer/orchestrator.token`            | same                                                 | env                   | Mode `0600`; read once; `Redacted`.                                             |
| `DEPLOYER_SESSION_BIND`                | `127.0.0.1:3010`                                          | `127.0.0.1:3010`                                     | env                   | CLI browser bridge; loopback only, never `3100`, never `0.0.0.0`.               |
| `DEPLOYER_SESSION_URL`                 | `http://127.0.0.1:3010`                                   | same                                                 | env                   | Consumer URL for the bridge.                                                    |
| `DEPLOYER_LOCAL_SESSION_SOCKET`        | `$XDG_RUNTIME_DIR/deployer/session.sock`                  | same                                                 | env                   | Preferred over TCP; `0600`.                                                     |
| `DEPLOYER_RELAY_PAYLOAD`               | `opaque`                                                  | `opaque` (debug `structured`)                        | env                   | `opaque` = relay sees ciphertext only; `structured` is the explicit downgrade.  |
| `DEPLOYER_TUNNEL_MAX_SESSIONS`         | `2`                                                       | `2`                                                  | env                   | Per CLI process.                                                                |
| `DEPLOYER_TUNNEL_CONNECT_TIMEOUT_MS`   | `10000`                                                   | `10000`                                              | env                   | Upgrade handshake.                                                              |
| `DEPLOYER_TUNNEL_HEARTBEAT_MS`         | `15000`                                                   | `15000`                                              | relay env (report 07) | The relay's ping interval; the CLI's `ws` answers automatically.                |
| `DEPLOYER_TUNNEL_BACKOFF_MAX_MS`       | `30000`                                                   | `30000`                                              | env                   | Backoff cap.                                                                    |
| `DEPLOYER_TUNNEL_HIGH_WATERMARK_BYTES` | `4194304`                                                 | same                                                 | env                   | `bufferedAmount` pause threshold.                                               |
| `DEPLOYER_TUNNEL_LOW_WATERMARK_BYTES`  | `1048576`                                                 | same                                                 | env                   | Resume threshold.                                                               |
| `DEPLOYER_TUNNEL_DRAIN_TIMEOUT_MS`     | `5000`                                                    | same                                                 | env                   | Then `SETUP_STREAM_BACKPRESSURE`.                                               |
| `DEPLOYER_NO_BROWSER`                  | unset                                                     | unset                                                | flag > env > `CI`     | `CI=1` implies no browser.                                                      |
| `DEPLOYER_QR`                          | unset                                                     | unset                                                | flag > env            | Print a QR when a TTY.                                                          |
| `DEPLOYER_ALLOW_INSECURE_RELAY`        | `0`                                                       | `1` only for loopback                                | env                   | Refuses `http://`/`ws://` unless the host is `127.0.0.1`/`::1` and this is set. |
| `DEPLOYER_RELAY_CA_FILE`               | unset                                                     | unset                                                | env                   | Optional private CA for a self-hosted relay; no pinning by default.             |

**Precedence:** command flag → environment → release manifest → compiled default. `DEPLOYER_ENV=production` must never silently use a local relay or local UI artifact; if the relay is unset, fail with `SETUP_RELAY_UNAVAILABLE` (report 12).

---

## 7. End-to-end flows

### 7.1 First run, online (local strategy)

```text
operator        CLI                         relay                        browser                 orchestrator
   │             │                            │                            │                        │
   │ deployer start                           │                            │                        │
   ├────────────►│ read node_config           │                            │                        │
   │             │ setupState=not_started     │                            │                        │
   │             │ generate sessionId/claim   │                            │                        │
   │             ├── session.create ──────────►│                            │                        │
   │             │   {sessionId, claimCommitment, cliPublicKey, cliNonce, keyMac}
   │             │◄─ urls, tunnelCredential ──┤  (no pairingCode)          │                        │
   │             ├── WSS upgrade ────────────►│ verify Bearer              │                        │
   │             │   RPCHandler serves        │ RPCLink client             │                        │
   │             │   setupTunnelContract      │                            │                        │
   │             │ print URL + CLI code       │                            │                        │
   │             │                            │◄── session.describe ───────┤                        │
   │             │                            │── descriptor (keyMac) ────►│                        │
   │             │                            │◄── session.hello ──────────┤                        │
   │             │◄── session.hello (opaque) ─┤    (claimProof)            │                        │
   │             │ verify + terminal prompt   │                            │                        │
   │             ├── session.paired (sealed) ─►│── sealed paired ──────────►│                        │
   │             │                            │◄── session.command(sealed) ┤                        │
   │             │◄── session.command(sealed) ┤                            │                        │
   │             ├── openEnvelope + inner update ──────────────────────────►│                        │
   │             │◄── inner snapshot ─────────┼─────────────────────────────┤                        │
   │             ├── command result (sealed) ─►│── sealed snapshot ────────►│                        │
   │             │                            │◄── session.command(sealed) ┤                        │
   │             │◄── session.command(sealed) ┤                            │                        │
   │             ├── inner validate/apply ─────┼────────────────────────────►│                        │
   │             ├── session.events(sealed) ──►│── sealed progress/log ────►│                        │
   │             │  (event iterator served)   │                            │                        │
   │             ├── session.events(sealed completed) ─────────────────────►│                        │
   │             │ boot-existing (02 §2.3)    │                            │                        │
```

1. `deployer start` reads `node_config`; `not_started` selects the configurator.
2. It resolves `deploymentVersion` (build), `uiVersion` and `protocolVersion` (release manifest).
3. It generates `sessionId`, a 256-bit `claimToken`, `cliEphemeralKey`, and `cliNonce`; it computes `claimCommitment` (optional) and `keyMac`. `session.create` sends these and the versions; the relay returns `sessionId`, `browserUrl` (no fragment), `tunnelUrl`, `tunnelCredential`, `expiresAt`. The relay rejects an unknown UI version or protocol before creating a session; it never returns a pairing code.
4. The CLI opens the outbound WSS with `Authorization: Bearer <tunnelCredential>` and **serves** `setupTunnelContract` with `RPCHandler`; the relay creates a per-socket `RPCLink` client. The CLI never listens on a local port.
5. The CLI prints the URL with the fragment (`#s=…&pair=…&fp=…`) and the CLI-generated fallback code/QR.
6. The browser loads the immutable static artifact, calls `session.describe` to verify `keyMac`, then `session.hello` with `claimProof`. The relay invokes the CLI's `setupTunnelContract.session.hello`; the CLI verifies the claim, prompts the terminal, and returns the sealed `session.paired`; the relay forwards it to the browser.
7. Every browser command is an inner `setupSessionContract` call sealed into `setupRelayContract.session.command`; the relay invokes `setupTunnelContract.session.command`; the CLI's `EnvelopeHandler` opens it, and the inner router forwards to the orchestrator. The sealed result returns through the same call; progress/log events are served by `setupTunnelContract.session.events` (the relay pulls) and forwarded to the browser's `setupRelayContract.session.events`.
8. On the sealed `implementation.completed`, the CLI finishes the boot-existing path and prints the dashboard URL.

### 7.2 Join (remote strategy)

1. `deployer join <url>` (or `start` with a join intent) creates the same session with `mode: 'first-run'` and a `strategy: 'remote'` pre-selection.
2. The browser picks the join strategy, seals the join token (or the CLI prompts for it), and applies.
3. The CLI forwards `session.apply`; the engine's `ClusterOrchestratorService` joins the target swarm and records `strategy: 'remote'` in `node_config` (report 10).
4. The progress stream shows `initialize_swarm`/join, install, boot, handover; the CLI prints the cluster address on success.
5. No local database is created for a remote strategy; the engine enforces that (report 10).

### 7.3 Restart of a configured node

1. `deployer start` reads `node_config`; `setup_done` selects the boot-existing path, **not** the configurator.
2. No relay session is created. The CLI converges the swarm/tier locally (`02-cli-onboarding.md` §2.3).
3. If the operator wants to change configuration, `deployer configure` creates a session with `mode: 'configure'`; the CLI pre-fills the snapshot from the engine; the same revision/apply pipeline runs.
4. A relay outage cannot block a configured node's boot; the tunnel is only for the configurator.

### 7.4 Upgrade

1. `deployer upgrade` is a local command (report 03/11); it does not need a relay.
2. Before upgrading, the CLI reads the release manifest and checks the protocol/UI versions. If the new CLI's `protocolVersion` is not supported by the relay, `deployer configure` fails closed with `SETUP_PROTOCOL_MISMATCH`; it never silently talks to an older relay.
3. After the upgrade, a `configure` session uses the new UI artifact (`v35-0` → protocol 3, say); the old session, if any, is expired. The relay keeps serving the old artifact for sessions already created (immutable artifacts; report 11).
4. `deployer status` prints the active `DEPLOYER_ENV`, image source, deployment/UI/protocol versions, and the relay origin (report 12).

### 7.5 Reconnect (WS drop mid-apply)

```text
CLI                         relay                        browser
 │                            │                            │
 ├── WSS (apply in flight) ──►│                            │
 │        ✂ TCP drop          │                            │
 │                            │── advisory session.state(reconnecting) ──►│
 │                            │   (browser stream stays open)            │
 ├── WSS reconnect ──────────►│ verify credential          │
 │  serves setupTunnelContract│ create RPCLink             │
 │◄── session.snapshot ───────┤ (relay invokes)            │
 │── sealed snapshot ────────►│── sealed snapshot ────────►│
 │◄── session.events(after) ──┤                            │
 │── sealed progress ────────►│── sealed progress ────────►│
 │── sealed completed ───────►│── sealed completed ───────►│
```

1. The CLI's socket supervisor reconnects with jittered backoff; the engine's apply continues because it is a local process, not a socket child.
2. The relay creates a new `RPCLink` on the accepted socket and invokes `session.snapshot` + `session.events({ afterSeq })` on the CLI. The CLI returns the sealed snapshot and resumes sealed events.
3. The relay's browser `session.events` stream never closed; it saw the advisory `reconnecting` then `active`. If the browser did close, it calls `session.events({ afterSeq })` itself and resets from the sealed snapshot.
4. No apply is restarted. The engine's operation id is unchanged; the CLI's inner `session.apply` is not re-called.

### 7.6 Local development

1. `DEPLOYER_ENV=local`, `DEPLOYER_SETUP_TRANSPORT=local`, `DEPLOYER_ORCHESTRATOR_URL=http://127.0.0.1:3100` (or `http://svc-orchestrator:3100` in compose), `DEPLOYER_SESSION_BIND=127.0.0.1:3010` (or `DEPLOYER_LOCAL_SESSION_SOCKET`).
2. The CLI does not call the hosted relay. It serves the setup UI locally (report 05's local artifact) and runs `LocalSessionBridge` on 3010/UDS; the bridge forwards the inner `setupSessionContract` to the upstream `setupEngineContract` at `3100`.
3. The browser's local UI calls the bridge's inner contract; the bridge is a forwarder, not a second state machine. `3100` remains internal and is never published.
4. There is no hosted tunnel in local mode; the tunnel code is exercised by the integration test and by `DEPLOYER_SETUP_TRANSPORT=relay` against a local relay (`ws://127.0.0.1:8788`), which is the recommended dev loop for tunnel changes.
5. `DEPLOYER_ALLOW_INSECURE_RELAY=1` permits `ws://127.0.0.1` only; any non-loopback host is refused even with the flag.

---

## 8. Failure modes

| Failure                                         | Detection                                                    | CLI behaviour                                                                                     | Browser behaviour                                                                                                                                                          | Recovery                                                                                                     |
| ----------------------------------------------- | ------------------------------------------------------------ | ------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------ |
| Relay unreachable at `session.create`           | `ECONNREFUSED`/DNS/TLS                                       | 3 retries (0.5 s, 1 s, 2 s), then exit 7 with the relay host and a `--setup-transport=local` hint | n/a                                                                                                                                                                        | Fix network/relay URL; retry.                                                                                |
| Relay reachable, WS upgrade refused 401/410/426 | HTTP status on the upgrade                                   | Map to credential invalid / session expired / protocol mismatch; no retry                         | n/a                                                                                                                                                                        | New `deployer start`; upgrade the CLI/relay.                                                                 |
| WS drop mid-apply                               | `close` event                                                | Reconnect with jitter; keep the local apply running                                               | Advisory `session.state(reconnecting)`; stream stays open                                                                                                                  | Relay creates a new `RPCLink`; invokes `session.snapshot`/`events`; CLI serves sealed state; no restart.     |
| Relay dies permanently                          | Backoff exceeds `expiresAt - 60 s`                           | Stop reconnecting, print "relay lost"; keep driving the local apply and print local progress      | `session.expired`; "run `deployer start` again"                                                                                                                            | The engine finishes locally; `deployer status` shows the result.                                             |
| Local orchestrator restarts                     | `ECONNREFUSED`/`ECONNRESET` on a local call                  | Retry the local call with backoff; the tunnel stays up                                            | Advisory `session.state(reconnecting)` for the local hop                                                                                                                   | New sealed snapshot; if the engine reports `failed/SETUP_ORCHESTRATOR_RESTARTED`, show it and offer `retry`. |
| Orchestrator restarts mid-apply                 | The engine's journal says `applying` + `setup_in_progress`   | Do **not** auto-resume; the engine reports `failed` (report 10 §4.2.3)                            | Failure card with `retry`                                                                                                                                                  | `session.retry` re-runs from the failed phase; every step is idempotent.                                     |
| Ingress swap                                    | The browser's connection drops; the CLI's local hop does not | Nothing; the CLI is loopback                                                                      | The browser reconnects to the relay (hosted) or the local UI reconnects via oRPC                                                                                           | The relay's stream is unaffected; the local UI's stream resumes.                                             |
| Browser refresh                                 | The browser's `session.events` ends and a new page loads     | Nothing; the tunnel and the apply continue                                                        | Reconnects with the `__Host-` cookie, calls `session.events({ afterSeq })`; drops duplicates by `sequence`; resets from the sealed snapshot if the buffer gap is too large | The sealed snapshot reconciles; the timeline continues.                                                      |
| Protocol/UI version mismatch                    | `session.create` 426 / WS close 4003                         | Print required vs supported versions; exit 9; no downgrade                                        | "Configurator version unsupported; upgrade the CLI"                                                                                                                        | Upgrade the CLI or the relay; a matching UI artifact must exist.                                             |
| Duplicate `session.update`                      | Same `commandId`                                             | Return the cached snapshot; do not bump the revision                                              | `configuration.accepted` with the same revision                                                                                                                            | Idempotent.                                                                                                  |
| Duplicate `session.apply`                       | Same `operationId`                                           | Return the existing operation snapshot                                                            | The same `implementation.*` stream                                                                                                                                         | Idempotent; no second install.                                                                               |
| Two sessions apply at once                      | Engine operation lease                                       | Second apply returns `SETUP_OPERATION_IN_PROGRESS`                                                | "Another session is applying"; shows the running operation                                                                                                                 | Wait, or cancel the other session (pre-gate only).                                                           |
| Unary call timeout                              | The relay's per-call deadline (30 s)                         | Abort the call; do not retry a mutation without its idempotency key                               | `SETUP_TIMEOUT`; the UI may retry                                                                                                                                          | Retry with the same `commandId`/`operationId`; the engine dedupes.                                           |
| Session expiry                                  | Relay close 4001 / `SETUP_SESSION_EXPIRED`                   | Stop reconnecting; if an apply is in flight, keep local progress until terminal; exit 8           | "Session expired"; the browser cannot re-pair this session                                                                                                                 | `deployer start` creates a new session; the engine's state is the truth.                                     |
| Pairing code guessed                            | Relay rate limit                                             | n/a                                                                                               | 429/locked; the CLI can print a fresh code via `deployer setup link`                                                                                                       | Report 07/13.                                                                                                |
| Slow browser / slow relay                       | `bufferedAmount` high watermark                              | Pause the event iterator; on 5 s timeout end the stream with `SETUP_STREAM_BACKPRESSURE`          | Reconnect and resume from `lastEventId`                                                                                                                                    | The engine's replay buffer serves the gap or a fresh snapshot.                                               |
| Malicious/compromised relay returns an evil URL | Origin check                                                 | `SETUP_UNTRUSTED_URL`; refuse to print/open                                                       | n/a                                                                                                                                                                        | Configure the correct relay origin; investigate.                                                             |
| Clock skew                                      | `expiresAt` vs local time                                    | Use a 60 s safety margin; refresh from `session.create`                                           | n/a                                                                                                                                                                        | NTP.                                                                                                         |
| TLS certificate error                           | `ws` error                                                   | Terminal; do not retry                                                                            | n/a                                                                                                                                                                        | Fix the certificate/CA.                                                                                      |
| CLI process crash                               | TCP close                                                    | n/a                                                                                               | `reconnecting` then `expired`                                                                                                                                              | New session; the engine's apply may still be running.                                                        |

---

## 9. Security

### 9.1 Threat model

| Adversary                            | Can                                                                                                                | Cannot                                                                                                                                                                                                       | Mitigation                                                                                                                                                                                                    |
| ------------------------------------ | ------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Network attacker                     | Observe/modify the TLS hop                                                                                         | Read TLS 1.2+ traffic; forge the relay certificate                                                                                                                                                           | TLS-only; certificate validation; no `ws://` except loopback + explicit flag.                                                                                                                                 |
| Compromised relay                    | Read envelope metadata/ciphertext, invoke/drop/replay/delay `session.command`, forge outer responses, deny service | Decrypt the inner `setupSessionContract` or forge an inner command/event (AEAD tag); read the claim, sealed secrets, the local token, or the admin password; reach `/orchestrator/*`; execute arbitrary code | AEAD envelope + terminal approval; the outer contract is a closed routing set; the relay never imports the inner contract; the CLI validates and displays the final diff; the relay has no route to the node. |
| Malicious local user (same UID)      | Read the CLI's memory, the token file, the socket                                                                  | Read another user's session                                                                                                                                                                                  | Same-UID is the trust boundary; files `0600`, UDS `0600`; no credentials on disk.                                                                                                                             |
| Malicious local user (different UID) | Nothing                                                                                                            | Read the token, connect to the UDS/loopback                                                                                                                                                                  | `0600` token, `0700` dir, loopback bind, peer-credential check.                                                                                                                                               |
| Session-ID guesser                   | Guess `sessionId`                                                                                                  | Authenticate without the credential                                                                                                                                                                          | High-entropy id + separate credential; pairing rate limit.                                                                                                                                                    |
| Replay attacker                      | Replay a captured command/event                                                                                    | Apply twice                                                                                                                                                                                                  | TLS; `commandId`/`operationId` idempotency; session-scoped credential; short TTL.                                                                                                                             |
| Malicious browser tab                | Send commands with the browser token                                                                               | Escalate to another session or the platform                                                                                                                                                                  | Browser token scoped to one session; pairing single-use; rate limit.                                                                                                                                          |

### 9.2 Credential handling

- `tunnelCredential` is returned once by `session.create`, wrapped in `Redacted.make`, and stored only in the `ActiveTunnel` object. It is not written to `~/.config/deployer`, not put in an env var, not passed in argv, and not included in any error message.
- The upgrade header is constructed at the last moment: `authorization: Bearer ${Redacted.value(credential)}`. The `ws` library does not log headers; the CLI's structured logger redacts `authorization`, `cookie`, `set-cookie`, `tunnelCredential`, `pairingCode`, `password`, `token`, `secret`, `ciphertext`, `privateKey`.
- The credential is cleared on scope release (`Redacted` cannot be zeroed; the reference is dropped, and the socket is closed). The process exits after the command, so a heap dump is the only residual risk.
- The relay's credential is single-session, short-lived, and revoked on session expiry/cancel. A new session gets a new credential.
- The CLI never stores the **claim token** or the fallback pairing code; they are printed and dropped. `deployer setup link` reprints the current link or rotates the **CLI-generated** claim (report 01/13) without restarting the session; the relay sees only the new commitment/HMAC.

### 9.3 TLS and URL trust

- `session.create` and all browser/relay HTTP calls are HTTPS. The tunnel is `wss:`. The CLI refuses `http:`/`ws:` unless the host is loopback and `DEPLOYER_ALLOW_INSECURE_RELAY=1`.
- The returned `browserUrl` and `tunnelUrl` are validated against the configured relay/UI origins. A relay that returns a different host is not trusted, even over TLS; this prevents a compromised relay from turning the CLI into a phishing vector.
- Optional `DEPLOYER_RELAY_CA_FILE` for a self-hosted relay with a private CA. No certificate pinning by default (it would break rotation); pinning is a report 13 decision.

### 9.4 Pairing

- The claim is generated by the **CLI**, 256 bits, single-use, short-lived, and terminal-approved. The fallback pairing code is also CLI-generated (12-char Crockford base32, ~60 bits, 5 min, 5 attempts). The relay receives only `claimCommitment`/`keyMac`/`claimProof`/`codeProof` (HMACs) and public keys; it never sees the claim.
- The claim travels in the URL fragment (`#s=…&pair=…&fp=…`), never a query parameter, so it does not reach relay access logs or `Referer` headers. The static UI sets `Referrer-Policy: no-referrer` and strips the fragment before the first request.
- The browser proves the claim with `claimProof`; the CLI verifies it, prompts the terminal (`IP + fingerprint, allow?`), and returns the sealed `session.paired` from the `session.hello` call. The relay cannot forge the acceptance because the proof is inside the AEAD envelope.
- The browser exchanges the proof for a session-scoped relay cookie/token; the CLI's tunnel credential is separate. A stolen browser token cannot impersonate the CLI, and a stolen claim still needs the terminal approval.

### 9.5 Local session API

- **Bridge:** `DEPLOYER_SESSION_BIND=127.0.0.1:3010` or `DEPLOYER_LOCAL_SESSION_SOCKET` (`0600`); never `0.0.0.0`, never `3100`, never a published compose port. Per-process 256-bit token in a `0600` file, exact `Host`/`Origin`, `x-deployer-local-session: 1`, peer UID on the UDS (report 13 §4.8.2).
- **Upstream:** the CLI reaches the orchestrator's internal `3100` at `DEPLOYER_ORCHESTRATOR_URL` (loopback or compose network) or `DEPLOYER_ORCHESTRATOR_SOCKET`; `3100` is never published.
- The browser never receives the bridge token or the upstream token.
- Reject non-loopback/peer-mismatched socket addresses even with a valid token.
- The bridge's inner contract is the only local surface; no `/setup/*` wildcard proxy, no shell, no filesystem API.
- The CLI's inner router is not a listener; it is only reachable through the bridge or the sealed tunnel envelope.

### 9.6 What the relay can see

With `DEPLOYER_RELAY_PAYLOAD=opaque` (production default), the relay sees: `sessionId`, the outer routing fields (`kind`, `sequence`, `expiresAt`; `id`/`revision` only where the event envelope carries them), nonce, ciphertext length, connection metadata, and pairing HMACs/public keys. It does **not** see: `SetupConfiguration`, hostnames/domains/topology, validation issues, progress/log text, the admin password, the database password/URL credentials, the join token, the local orchestrator/bridge tokens, or the CLI's private sealing/E2E key.

With `DEPLOYER_RELAY_PAYLOAD=structured` (explicit debug/local downgrade), the relay decodes the inner `setupSessionContract` and sees non-secret configuration, validation issues, and progress/log text; credential fields remain sealed. This is the exact trust downgrade; it is not the default and is refused in production unless the operator passes an audited flag. The log/progress messages are produced by the engine; the CLI must redact any accidental secret before sealing (a defense-in-depth filter, not the primary control).

---

## 10. Migration and rollout

### 10.1 Phases

| Phase | Deliverable                                                                                                                                                                                                                                                                                                                              | Flag                                      | Acceptance                                                                                                               |
| ----- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------- | ------------------------------------------------------------------------------------------------------------------------ |
| 0     | Extract `acceptAuthenticatedWebSocket`/`openRpcWebSocket` into `@deployer/ws-rpc`; keep mesh wrappers; add `envelopeMetaSchema`/`sealedEnvelopeSchema`/`outerEnvelopeSchema`/`sealedSecretSchema` + both outer contracts (`setupRelayContract`, `setupTunnelContract`); add `commandId`/`configuration.accepted`; no user-facing change. | none                                      | Mesh WS tests pass unchanged; contract tests pass; no duplicate schemas.                                                 |
| 1     | Orchestrator `setupEngineContract` + `/setup/session` controller; CLI `LocalSessionClient` + `LocalSessionBridge` (3010/UDS); local `deployer start`/`configure`; local UI uses the inner contract.                                                                                                                                      | `DEPLOYER_SETUP_TRANSPORT=local`          | First run on a dev machine with no relay; revision conflict; apply; cancel pre-gate; orchestrator restart.               |
| 2     | Relay app implements `setupRelayContract` and its `RPCLink` client of `setupTunnelContract`; CLI serves `setupTunnelContract` via `RPCHandler` with `TunnelRouter`/`EnvelopeHandler`/`InnerSessionRouter`; hosted mode opt-in.                                                                                                           | `DEPLOYER_SETUP_TRANSPORT=relay` (opt-in) | Hosted first run on staging; WS drop mid-apply; relay restart; duplicate update; slow consumer; relay sees no plaintext. |
| 3     | Online is the default; local is explicit.                                                                                                                                                                                                                                                                                                | default                                   | Gate C from `00-index.md`.                                                                                               |
| 4     | Delete the legacy setup proxies/contract; remove `setupAppContract` usage and `apps/setup`'s SSE parser from the new path.                                                                                                                                                                                                               | none                                      | Gate D; an upgrade from the previous release is proven.                                                                  |

### 10.2 What is deleted, and what proves it

| Deleted                                                                                 | When      | Replacement proof                                                                                                       |
| --------------------------------------------------------------------------------------- | --------- | ----------------------------------------------------------------------------------------------------------------------- |
| `apps/setup/src/app/setup/[[...path]]` proxy and `apps/setup/src/lib/server/forward.ts` | Phase 4   | The UI calls `setupSessionContract`; no route matches `/setup/*`; the e2e suite has no legacy proxy.                    |
| `apps/setup/src/lib/setup/sse.ts`, `use-setup-stream.ts` from the new UI                | Phase 2/4 | The UI uses `session.events` via oRPC; the legacy adapter may keep a temporary copy until `SETUP_UI=legacy` is removed. |
| `packages/contracts/bff/modules/setup/app.contract.ts` (`setupAppContract`)             | Phase 4   | The orchestrator serves `setupEngineContract`; the setup app is presentation-only.                                      |
| `packages/configurator-protocol/src/channel.ts` (`Channel`/`createLoopbackChannel`)     | Phase 1/4 | The outer `setupRelayContract` + inner `setupSessionContract` replace it; no production import.                         |
| `apps/cli/src/api.ts` setup calls (not the client-mode BFF calls)                       | Phase 1   | The CLI uses `LocalSessionClient`/`setupRelayContract`; no hand-built setup JSON.                                       |
| `SetupSessionService` (boot-only) name                                                  | Phase 1   | Renamed `SetupBootService`; the new engine service is `SetupEngineService` (report 10).                                 |

**No compatibility shims in `v3/`.** The legacy `/setup/*` surface stays only while `apps/setup` is the supported presentation; it is removed at Gate D, not kept behind an alias.

### 10.3 Feature flags

- `DEPLOYER_SETUP_TRANSPORT=relay|local` — one switch, no forked command surface.
- `DEPLOYER_TUNNEL_ENABLED=0` — kill switch; `deployer start` fails closed with `SETUP_RELAY_UNAVAILABLE` rather than falling back to a legacy path silently.
- `DEPLOYER_SETUP_UI=hosted|local|legacy` — report 05's UI selector; independent of the transport (local transport can serve the hosted artifact locally).
- `DEPLOYER_ENV=production|local` — report 12's image/tool resolver; production must never silently use local builds.

### 10.4 Acceptance gates (tunnel-specific)

1. A hosted first run completes through a real relay and a real CLI tunnel, with the browser open and the CLI printing the same progress.
2. A WS drop during `applying/installing` reconnects and resumes; the engine's operation id is unchanged and no second install starts.
3. A relay restart during a session: the CLI reconnects, the browser shows `reconnecting`, then `active`, and the snapshot reconciles.
4. A duplicate `session.update` and a duplicate `session.apply` produce one revision and one operation.
5. A slow browser (paused SSE) does not grow the CLI's memory; the `bufferedAmount` guard pauses the iterator and resumes.
6. A protocol mismatch fails at `session.create` with `SETUP_PROTOCOL_MISMATCH` and no session is created.
7. The relay's logs and the CLI's logs contain no `tunnelCredential`, `pairingCode`, admin password, database password, or join token (a grep-based test on the e2e output).
8. The local mode works with the relay stopped and `DEPLOYER_SETUP_TRANSPORT=local`.
9. The mesh's `attachMeshWebSocket`/`openWebSocketConnection` tests still pass after the extraction.

---

## 11. Open questions

**Note:** Q1, Q5, Q8, and Q9 are resolved or amended by §12 (report 13 reconciliation). Read
that section before acting on them.

| #   | Question                                                                                                                                                                                                                        | Recommendation                                                                                                                                                                                                                                                                                                              |
| --- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Q1  | **RPC direction on the tunnel.** `00-stack-alignment.md` §4 says the relay must invoke CLI procedures; §5 shows `RPCLink` on the dialing side (relay as server). Which is binding?                                              | **Resolved: reverse-RPC.** The CLI dials out (TCP client) but **serves `setupTunnelContract` via `RPCHandler`**; the relay is the `RPCLink` client and invokes the CLI. `setupRelayContract` is relay-served for the browser. The relay never decodes the inner contract.                                                   |
| Q2  | **One contract or two?** Browser `setupSessionContract` vs engine `setupEngineContract` vs a separate tunnel contract.                                                                                                          | **Four routers:** `setupRelayContract` (relay-served for browser), `setupTunnelContract` (CLI-served for relay), inner `setupSessionContract` (E2E, browser/CLI), engine `setupEngineContract` (orchestrator). Both outer contracts live in `packages/contracts/configurator`; inner/engine in `@deployer/setup-contracts`. |
| Q3  | **Where do the contracts live, and under what paths?** Report 05 says `packages/contracts/bff/modules/setup/session.contract.ts` with prefix `/setup-session`; report 10 says `packages/contracts/setup` with `/setup/session`. | **Outer:** `packages/contracts/configurator`, prefixes `/setup/relay` and `/setup/tunnel`. **Inner/engine:** `packages/contracts/setup`, prefix `/setup/session`. `bff-contracts` is the BFF's screen contract and is being retired; the relay and CLI should not depend on it.                                             |
| Q4  | **Procedure names.** Report 05 uses `session.start`; report 10 uses `session.apply`. The protocol uses `implementation.start`.                                                                                                  | **Browser outer:** `setupRelayContract.session.command`/`events`. **Tunnel outer:** `setupTunnelContract.session.command`/`events`. **Inner:** `session.apply` is the irreversible point. Do not create `session.start` or a third name.                                                                                    |
| Q5  | **Local transport: TCP loopback vs Unix socket.**                                                                                                                                                                               | **Bridge:** `DEPLOYER_SESSION_BIND=127.0.0.1:3010` or `DEPLOYER_LOCAL_SESSION_SOCKET` (`0600`). **Upstream:** `DEPLOYER_ORCHESTRATOR_URL` (loopback or compose) / `DEPLOYER_ORCHESTRATOR_SOCKET` at internal `3100`; never publish `3100`.                                                                                  |
| Q6  | **Session resume across a CLI process restart.**                                                                                                                                                                                | **Do not support it.** The credential is memory-only; persisting it to disk is a worse risk than re-running `deployer start`. A restarted CLI creates a new session; the engine's state is the truth.                                                                                                                       |
| Q7  | **Multiple concurrent sessions.**                                                                                                                                                                                               | **Allow up to 2 per CLI process; rely on the engine's operation lease across processes.** Do not add a cross-process lock file.                                                                                                                                                                                             |
| Q8  | **Secrets: sealed-to-CLI vs local prompt.**                                                                                                                                                                                     | **Local prompt is the production default** for admin password, database password, and join token; sealed (`x25519-hkdf-sha256-aes-256-gcm`, report 13 §5.2) is the fallback for non-TTY/CI and a pasted DB URL. No libsodium/age; no plaintext to the relay.                                                                |
| Q9  | **First-run `session.create` authentication.**                                                                                                                                                                                  | The CLI generates the 256-bit claim; the relay receives only `claimCommitment`/`cliPublicKey`/`cliNonce`/`keyMac` and never returns a `pairingCode`. Anonymous create + strict rate limit + short TTL is the minimum; a signed release manifest/attestation is better if report 11 ships one.                               |
| Q10 | **Browser stream across a CLI reconnect.**                                                                                                                                                                                      | **The relay keeps the browser stream open**, emits an advisory `reconnecting`, and invokes `session.snapshot`/`events({afterSeq})` on the reconnected CLI. The CLI serves a fresh sealed snapshot; the relay forwards it. The browser's hook still handles a full reconnect as a fallback.                                  |
| Q11 | **Protocol version bump.**                                                                                                                                                                                                      | **Bump to 2** if the event union/`commandId` changes; the relay supports the previous major during the rollout. `negotiate` already compares the major only.                                                                                                                                                                |
| Q12 | **Should the CLI print the pairing code as a QR by default?**                                                                                                                                                                   | **No.** Print the URL and the code; print a QR only with `--qr` or `DEPLOYER_QR=1`, because a QR in a terminal is noise for most operators and a shoulder-surfing risk in a shared screen.                                                                                                                                  |

---

## 12. Cross-report reconciliation (08 vs 13)

Report 13 is the security authority for the hosted setup architecture. The four resolutions
below are **applied in §§1–11**; this section records the final model and the deltas. §12.6
lists what changed; §12.7 lists what still stands.

### 12.1 The resolved conflict

| Concern             | Earlier draft of this report                                                                                             | Report 13                                                                                                                                                                                                                                    | Applied resolution                                                                                            |
| ------------------- | ------------------------------------------------------------------------------------------------------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------- |
| Tunnel RPC role     | CLI serves `setupSessionContract`; relay is an `RPCLink` client; the relay decodes non-secret configuration and events.  | Reverse-RPC: CLI dials out but serves `setupTunnelContract` via `RPCHandler`; relay is the `RPCLink` client. `setupRelayContract` is relay-served for the browser. The tunnel carries opaque AEAD envelopes.                                 | **Applied:** CLI serves `setupTunnelContract`; relay invokes it; inner E2E contract is ciphertext only.       |
| Relay visibility    | Session metadata plus non-secret `SetupConfiguration`, validation issues, progress and logs.                             | Ciphertext, `EnvelopeMeta` (`kind`/`id`/`seq`/`revision`/`expiresAt`), sizes, connection metadata; pairing HMACs and public keys.                                                                                                            | **Adopted 13:** `DEPLOYER_RELAY_PAYLOAD=opaque` is the production default; `structured` is a debug downgrade. |
| Claim / pair secret | Relay returns `pairingCode`; CLI prints it.                                                                              | CLI generates `sessionId`, `claimToken`, `cliEphemeralKey`, `cliNonce`; relay receives only an optional `claimCommitment` and HMAC proofs; never the claim.                                                                                  | **Adopted 13:** CLI-generated claim; relay sees a commitment/HMAC only.                                       |
| Sealed secrets      | `provideSecret` with `ephemeralPublicKey`/`iv`/`ciphertext`; field names `adminPassword`/`databasePassword`/`joinToken`. | `SealedSecret` union: `cli-prompt` or `x25519-hkdf-sha256-aes-256-gcm` with `v`, `keyId`, `ephemeralPublicKey`, `nonce`, `ciphertext`, `aad`; dotted field names.                                                                            | **Adopted 13:** exact schema; existing X25519/HKDF/AES-GCM primitives only.                                   |
| Local transport     | CLI talks to `http://127.0.0.1:3100`; no separate bridge port.                                                           | `3100` is the orchestrator's internal port, never published; the CLI bridge is `DEPLOYER_SESSION_BIND=127.0.0.1:3010` or a UDS; the upstream is `DEPLOYER_ORCHESTRATOR_URL`/`_SOCKET` (compose network or an explicitly published loopback). | **Adopted 13:** bridge 3010/UDS; upstream 3100 loopback/compose; never publish 3100.                          |

### 12.2 Resolution 1 — reverse-RPC + outer envelopes + inner E2E session contract

The production tunnel is **reverse-RPC with three contracts**:

| Layer             | Contract                                                                    | Who implements                                          | Who sees it                                                            |
| ----------------- | --------------------------------------------------------------------------- | ------------------------------------------------------- | ---------------------------------------------------------------------- |
| **Browser outer** | `setupRelayContract` (`packages/contracts/configurator/relay/session.ts`)   | Relay = `RPCHandler` server; browser = `RPCLink` client | Relay sees `EnvelopeMeta`, ciphertext length, and connection metadata. |
| **Tunnel outer**  | `setupTunnelContract` (`packages/contracts/configurator/tunnel/session.ts`) | CLI = `RPCHandler` server; relay = `RPCLink` client     | Relay sees `EnvelopeMeta`, ciphertext length, and connection metadata. |
| **Inner E2E**     | `setupSessionContract` (`@deployer/setup-contracts`, reports 05/10)         | CLI = server (inner router); browser = client           | Only the CLI and the browser, after deriving `e2eKey` at pairing.      |

**Tunnel outer contract (CLI-served).** The CLI dials out (TCP client) but serves
`setupTunnelContract` with `RPCHandler` on the accepted socket; the relay is the `RPCLink`
client and invokes the CLI:

```ts
// packages/contracts/configurator/tunnel/session.ts
export const setupTunnelContract = oc.router({
    session: {
        hello: /* unary({ sessionId, browserNonce, browserPublicKey, claimProof, versions }) -> ack */,
        code: /* unary({ sessionId, codeProof, browserNonce, browserPublicKey }) -> ack */,
        command: /* unary({ sessionId, kind, sequence, expiresAt, nonce, ciphertext })
                    -> { accepted: true, sequence } */,
        events: /* eventIterator(outerEnvelopeSchema);
                   input { sessionId, afterSeq? } — relay pulls */,
        snapshot: /* unary({ sessionId, kind, sequence, expiresAt, nonce, ciphertext })
                    -> outerEnvelopeSchema */,
        ping: /* unary -> { ok: true } */,
    },
})
```

**Browser outer contract (relay-served).** The relay serves `setupRelayContract` to the
browser and forwards the tunnel-facing calls to `setupTunnelContract`:

```ts
// packages/contracts/configurator/relay/session.ts
export const setupRelayContract = oc.router({
    session: {
        create: /* unary(createSessionInput) -> createSessionOutput; no claim secret */,
        describe: /* unary({ sessionId }) -> descriptor; cliPublicKey/cliNonce/keyMac */,
        code: /* unary({ sessionId, codeProof, browserNonce, browserPublicKey }) -> ack */,
        hello: /* unary({ sessionId, browserNonce, browserPublicKey, claimProof, versions }) -> ack */,
        command: /* unary({ sessionId, kind, sequence, expiresAt, nonce, ciphertext })
                    -> { accepted: true, sequence } */,
        events: /* eventIterator(outerEnvelopeSchema);
                   input { sessionId, afterSeq? } — browser pulls */,
        snapshot: /* unary({ sessionId, kind, sequence, expiresAt, nonce, ciphertext })
                    -> outerEnvelopeSchema */,
        revoke: /* unary({ sessionId }) -> { revoked: true } */,
        health: /* unary -> { ok: true } */,
    },
})
```

The outer procedure carries `outerEnvelopeSchema`
(`sessionId/kind/sequence/expiresAt/nonce/ciphertext`). The AEAD payload is report 13's full
`SealedEnvelope` (§5.1): `meta` (`v:1`, `sessionId`, `kind`, `id`, `seq`, `revision`,
`expiresAt`), a 12-byte `nonce`, and `ciphertext` (AES-256-GCM + tag). The `id`, `revision`,
and `v` are reconstructed for the AAD and are not separate relay-visible fields. The relay
validates the subset it sees and the ciphertext length; it **cannot** validate the tag and
never parses the inner payload.

**Inner contract (E2E).** `setupSessionContract` is the same contract this report's §4.1
describes, but it is never sent to the relay in clear. The browser wraps each inner call in
an envelope; the relay invokes the CLI's `setupTunnelContract.session.command` with it; the
CLI decrypts, dispatches the inner procedure, and returns/streams the sealed result:

```text
browser ── inner setupSessionContract call ──► seal(e2eKey)
   │
   └─ relay.setupRelayContract.session.command ──► relay
                                                    │ RPCLink client
                                                    ▼
                                      CLI setupTunnelContract.session.command
                                                    │ RPCHandler server
                                                    ├─ openEnvelope(e2eKey, envelope)
                                                    │    └─ inner router → setupEngineContract
                                                    └─ seal(e2eKey, result) ──► relay ──► browser
```

Progress/log events use `setupTunnelContract.session.events` (the relay pulls the CLI's sealed
iterator) and are forwarded to the browser's `setupRelayContract.session.events`. The relay
never imports `setupSessionContract` or `setupEngineContract`; its dependency graph is the two
outer contracts, the envelope schema, the session store, and the auth primitives (report 13
§4.11.1).

**Applied in this report.** §3.1's topology, §3.6's reverse-RPC roles, §3.7's relay-side
resume, §3.8's tunnel/inner routers, §4.1/§4.2's four routers, §5's layout, and §6's env table
now reflect this model. The production CLI uses `ws` + `RPCHandler.upgrade` for
`setupTunnelContract`; the relay uses `acceptAuthenticatedWebSocket` + `RPCLink` for the tunnel
and `RPCHandler` for `setupRelayContract`. Report 13 names the extracted gateway
`attachOrpcWebSocket`; this report's §5 calls the same helper `acceptAuthenticatedWebSocket`.
They are one extraction; the synthesis should pick one name (recommendation: keep 13's
`attachOrpcWebSocket`, because the mesh and relay both use it).

**Reconnect and backpressure.** The CLI's socket supervisor reconnects and re-serves
`setupTunnelContract`; the relay creates a new `RPCLink` and invokes `session.snapshot` +
`session.events({ afterSeq })`. The browser re-calls `setupRelayContract.session.events({ afterSeq })`
only if its own stream dropped. The relay's per-session buffer is bounded (report 13 §4.11.2:
close with `4409` or drop the oldest event with a gap marker; never silently drop a command).
The relay may emit a **relay-origin advisory** `session.state`/`session.expired` outside the
AEAD (it cannot forge a CLI event); the CLI's encrypted `session.state`/`session.snapshot`
remains authoritative. Report 13's `EnvelopeMeta.kind` enum must add `session.state` and
`session.expired` for the CLI-origin versions, or carry lifecycle in the relay's advisory
status; this is the one schema amendment this reconciliation requires (§12.8).

**Trust statement — the exact downgrade.** With the production default
`DEPLOYER_RELAY_PAYLOAD=opaque`, the relay sees:

- `sessionId`, the outer routing fields (`kind`, `sequence`, `expiresAt`; `id`/`revision`
  only where the event envelope carries them), nonce, ciphertext length, connection metadata,
  pairing HMACs/public keys;
- **not** `SetupConfiguration`, hostnames/domains/topology, validation issues, progress or
  log text, or any secret.

With `DEPLOYER_RELAY_PAYLOAD=structured` (debug/local only), the relay decodes the inner
`setupSessionContract` and sees the non-secret configuration, validation issues, and
progress/log text; credential fields remain sealed. That is a deliberate trust downgrade, not
the default.

### 12.3 Resolution 2 — claim and pairing ownership

Adopt report 13 §4.4.1/§4.6.1:

- **CLI generates** `sessionId` (32 bytes → 43 base64url chars), `claimToken` (32 bytes),
  `cliEphemeralKey`, `cliNonce`; it writes only `claimHash` and session metadata to a `0600`
  state file; it prints the fragment
  `#s=<sessionId>&pair=<claimToken>&fp=<fingerprint>` and a CLI-generated pairing code
  (12-char Crockford base32, ~60 bits, 5 min, 5 attempts) for the fallback path.
- **`session.create` sends** `sessionId`, `uiVersion`, `protocolVersion`,
  `deploymentVersion`, `mode`, an optional `claimCommitment`
  (`SHA-256("deployer/claim/v1" || sessionId || nodeId || claimToken)`), `cliPublicKey`,
  `cliNonce`, and `keyMac` (`HMAC-SHA256(claimToken, "cli-key" || sessionId ||
cliPublicKey || cliNonce)`). It **does not** send the claim token.
- **The relay returns** `sessionId`, `browserUrl` (no fragment), `tunnelUrl`,
  `tunnelCredential`, `expiresAt`. It **does not** return a `pairingCode` or `pairSecret`;
  it never sees the claim.
- **The browser** reads the fragment, calls `session.describe` to verify `keyMac` against the
  claim, then calls `session.hello` with `claimProof` (HMAC under the claim). The relay invokes
  the CLI's `setupTunnelContract.session.hello`; the CLI verifies the proof, prompts the
  terminal (`IP + fingerprint, allow?`), and returns the sealed `session.paired` (AEAD) with
  the proof inside. The CLI zeroizes the claim.
- **The pairing-code fallback** is `session.code`: the browser sends `codeProof`
  (`HMAC-SHA256(code, "code" || sessionId || browserNonce || browserPublicKey)`); the CLI
  verifies, prompts, and returns the claim **sealed to the browser key** through the
  `setupTunnelContract.session.code` response. The relay sees only the HMAC and ciphertext.

**What the relay sees:** `claimCommitment` (optional), `keyMac`, `claimProof`, `codeProof`,
public keys, ciphertext. It cannot derive the claim or the E2E key. This is report 13's C2
resolution; report 05's relay-returned `pairSecret` is **superseded**.

**Applied in this report:** §3.5's `session.create` input now carries
`sessionId`/`claimCommitment`/`cliPublicKey`/`cliNonce`/`keyMac` and its output drops
`pairingCode`; §3.12's "pairing code" is CLI-generated, not relay-returned; §4.2's `pair`
procedure is removed (the relay's `session.describe`/`hello`/`code` replace it; the sealed
paired result returns from the CLI's `setupTunnelContract.session.hello` handler); §9.4's
pairing section follows 13's ownership. The `tunnelCredential` remains relay-issued and
separate from the claim (32 bytes, session-scoped, max 2 h, one active connection).

### 12.4 Resolution 3 — sealed-secret algorithms and envelope crypto

Adopt report 13 §5.1/§5.2 exactly; no new crypto stack:

```ts
// packages/configurator-protocol/src/security/fields.ts
export const secretFieldSchema = z.enum([
    'admin.password',
    'database.url',
    'join.token',
    'join.meshToken',
    'registry.password',
])

export const sealedSecretSchema = z.discriminatedUnion('alg', [
    z
        .object({ alg: z.literal('cli-prompt'), field: secretFieldSchema })
        .strict(),
    z
        .object({
            alg: z.literal('x25519-hkdf-sha256-aes-256-gcm'),
            v: z.literal(1),
            keyId: z.string().min(1).max(128),
            ephemeralPublicKey: z.string().regex(/^[A-Za-z0-9_-]{43}$/),
            nonce: z.string().regex(/^[A-Za-z0-9_-]{16}$/), // 12 bytes
            ciphertext: z
                .string()
                .regex(/^[A-Za-z0-9_-]+$/)
                .max(22_000),
            aad: z
                .object({
                    sessionId: z.string().min(22).max(64),
                    revision: z.number().int().nonnegative(),
                    field: secretFieldSchema,
                    commandId: z.string().min(16).max(64),
                    expiresAt: z.number().int().positive(),
                })
                .strict(),
        })
        .strict(),
])
```

- **Primitives:** `packages/effect/infra/src/crypto/x25519.ts`
  (`importX25519PrivateKey`, `importX25519PublicKey`, `x25519SharedSecret`,
  `hkdfAesGcmKey`) and the `sealBox`/`openBox` pattern in
  `apps/api/shared/src/core/modules/secrets/sealed-box.ts`. **No libsodium, no `age`, no
  second crypto library.**
- **E2E envelope:** X25519 (CLI/browser ephemeral) + HKDF-SHA256 + AES-256-GCM;
  `e2eKey = HKDF-SHA256(shared, salt = SHA-256("deployer/configurator/v1" || sessionId),
info = "aead")`; AAD = `canonical(meta)`; 12-byte nonce; ciphertext + 16-byte tag
  (report 13 §4.4.3/§5.1).
- **Default path:** `cli-prompt` for the admin password, database password, and join token;
  sealed is the fallback for non-TTY/CI and a pasted database URL (report 13 §4.5.1). This
  report's `--prompt-secrets` is therefore the **default**, not an option.

**Applied in this report:** §3.8/§4.1 now use `sealedSecretSchema` (dotted field names,
`nonce`, `aad`) instead of the old `provideSecretSchema`; §5's `secret-vault.ts` uses the
existing primitives and the dotted field names; §9.2's sealed-secret description follows 13
§5.2.

### 12.5 Resolution 4 — bridge port and the orchestrator's `3100`

Adopt report 13 §4.8/§4.8.4 and its §6 env table. There are **two local surfaces**, and this
report previously conflated them:

| Surface                                          | Who calls it                                            | Address                                                                                                                                                                                           | Auth                                                                                                                                                            |
| ------------------------------------------------ | ------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **CLI bridge** (local session API)               | local setup UI, `deployer configure --set`, diagnostics | `DEPLOYER_SESSION_BIND=127.0.0.1:3010` or `DEPLOYER_LOCAL_SESSION_SOCKET=$XDG_RUNTIME_DIR/deployer/session.sock` (`0600`)                                                                         | per-process 256-bit token in a `0600` file, exact `Host`/`Origin`, `x-deployer-local-session: 1`, peer UID on the UDS, and the rest of report 13 §4.8.2 in full |
| **CLI → orchestrator** (upstream setup contract) | the CLI bridge and the CLI's inner router               | `DEPLOYER_ORCHESTRATOR_URL` (default `http://127.0.0.1:3100`, loopback only; compose: `http://svc-orchestrator:3100`; or an explicitly published loopback port) or `DEPLOYER_ORCHESTRATOR_SOCKET` | local per-boot token; loopback/UDS only                                                                                                                         |

- **`3100` is the orchestrator's internal port.** It is never published to the host, the
  ingress, or the relay. The CLI bridge is **3010** or a UDS; `deployer status`/`doctor`
  report the bridge address.
- **How the CLI reaches `3100`:** when the CLI runs in the compose network, it dials
  `http://svc-orchestrator:3100`; when it runs on the host, the orchestrator must publish a
  **loopback-only** `127.0.0.1:3100` (or expose a UDS the CLI can mount), or the CLI must run
  in the compose network. The orchestrator never exposes `/orchestrator/*` publicly. If the
  operator cannot publish a loopback port, the CLI bridge and the orchestrator share a UDS
  volume; there is no third option.
- **Hosted mode:** the browser calls the relay, not the bridge. The bridge still runs for
  local commands/`--set` and is never reachable from the relay.
- **Applied in this report:** §3.10's `DEPLOYER_ORCHESTRATOR_URL`/`_SOCKET` and the
  `LocalSessionClient` are the **upstream** client; the layout adds `LocalSessionBridge`
  (`apps/cli/src/modules/bridge/`) and the three env names above; §6, §7.6, §9.5, §2.3 item 4,
  and §11 Q5 follow 13. The bridge serves the inner `setupSessionContract` and forwards to
  the upstream `setupEngineContract`; it does not serve `/orchestrator/*`.

### 12.6 What changed in this report

| Section         | Earlier draft                                                                                         | Now (applied)                                                                                                                                                                                |
| --------------- | ----------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| §1 bullet 3     | CLI serves `setupSessionContract`; relay is the `RPCLink` client.                                     | **Reverse-RPC:** CLI dials out but serves `setupTunnelContract` via `RPCHandler`; relay is the `RPCLink` client. `setupRelayContract` is relay-served for the browser.                       |
| §3.1            | Topology shows the CLI serving `setupSessionContract` and the relay forwarding it.                    | Relay serves `setupRelayContract`; CLI serves `setupTunnelContract`; inner `setupSessionContract` is ciphertext only.                                                                        |
| §3.6            | `handler.upgrade` on the CLI's outbound socket; relay `RPCLink`.                                      | CLI `ws` + `RPCHandler.upgrade` for `setupTunnelContract`; relay `acceptAuthenticatedWebSocket` + `RPCLink` invokes it.                                                                      |
| §3.7 relay side | Per-socket `RPCLink`; relay resumes `session.events`.                                                 | CLI reconnects and re-serves; relay creates a new `RPCLink`, invokes `session.snapshot`/`events({afterSeq})`; browser stream stays open.                                                     |
| §3.8            | The tunnel router implements `setupSessionContract` 1:1.                                              | A `setupTunnelContract` router serves `session.command`/`events`; `handleEnvelope` decrypts the inner command and the inner router forwards it.                                              |
| §3.9            | Backpressure described only for the 1:1 forwarder.                                                    | Relay pulls the CLI's `setupTunnelContract.session.events`; inner pull chain stays; gap/resync by `afterSeq`.                                                                                |
| §4.1/§4.2       | `setupSessionContract` on the tunnel; `session.create` returns `pairingCode`; `pair` relay procedure. | Four routers: `setupRelayContract` (relay-served), `setupTunnelContract` (CLI-served), inner `setupSessionContract`, engine `setupEngineContract`. No `pairingCode`/`pair`.                  |
| §4.3            | Protocol changes list.                                                                                | `envelopeMetaSchema`/`sealedEnvelopeSchema`/`outerEnvelopeSchema`/`sealedSecretSchema` added; `session.state`/`session.expired` to `kind` remains an open schema amendment (§12.8).          |
| §6              | `DEPLOYER_ORCHESTRATOR_URL` as the CLI's local default.                                               | `DEPLOYER_ORCHESTRATOR_URL`/`_SOCKET` upstream (internal 3100); add `DEPLOYER_SESSION_BIND=127.0.0.1:3010`, `DEPLOYER_SESSION_URL`, `DEPLOYER_LOCAL_SESSION_SOCKET`; `3100` never published. |
| §7.1/§7.5       | Relay forwards session calls/events in clear.                                                         | Every command/event is sealed; the relay invokes the CLI's `setupTunnelContract`; it sees `kind`/`sequence` and ciphertext.                                                                  |
| §9              | Relay sees non-secret configuration.                                                                  | Relay sees metadata/ciphertext only; `structured` is the exact downgrade.                                                                                                                    |
| §11 Q1          | CLI-as-server recommendation.                                                                         | Closed: reverse-RPC. CLI serves `setupTunnelContract`; relay is the `RPCLink` client.                                                                                                        |
| §11 Q5          | TCP loopback `3100` vs UDS.                                                                           | Closed: bridge 3010/UDS; upstream 3100 loopback/compose.                                                                                                                                     |
| §11 Q8/Q9       | Sealed envelope and first-run auth.                                                                   | Aligned with 13: CLI-generated claim; X25519/HKDF/AES-GCM only; relay sees commitment/HMAC.                                                                                                  |

### 12.7 What still stands

The **reverse-RPC** direction (CLI serves `setupTunnelContract`; relay invokes it), the
`setupRelayContract` browser surface, the inner `setupSessionContract`/`setupEngineContract`
split, the canonical snapshot/event schemas, revision CAS, `commandId`/`operationId`
idempotency, the durable `operationId` record, cancellation rules, the
reconnect/backoff/jitter policy, heartbeat/close codes, the UX (`start`/`configure`, waiting,
Ctrl-C, headless), the redaction floor, the failure-mode table, and the module/test layout all
stand. The only changes are the direction correction, the envelope layer, claim ownership, the
sealed-secret schema, and the local port split.

### 12.8 Open items created by this reconciliation

1. **`EnvelopeMeta.kind` needs `session.state` and `session.expired`** for CLI-origin
   lifecycle events, or the relay's unencrypted session status must be advisory and the inner
   `session.snapshot` authoritative. Recommendation: add both kinds; keep the relay status
   advisory.
2. **Outer `session.snapshot` semantics.** Is it an encrypted inner snapshot request/response,
   or a relay-cached opaque snapshot? Recommendation: encrypted inner request/response; the
   relay caches the last opaque envelope only for reconnect, never interprets it.
3. **Bridge scope.** Confirm `DEPLOYER_SESSION_BIND=127.0.0.1:3010` and whether local mode
   needs the bridge when the CLI serves the UI in-process. Recommendation: keep the bridge
   for the local UI and `--set`; it is not part of the hosted path.
4. **`structured` refusal.** Confirm with 12/13 that `DEPLOYER_RELAY_PAYLOAD=structured` is
   refused in production unless the operator passes an explicit audited flag, and that it is
   never a silent fallback.
   **Resolved in this report:** the separate `session.provideSecret` procedure is removed.
   Sealed credential fields are `SealedSecret` values inside the inner `configuration.update`
   payload (report 13 §4.5.3); the CLI opens them with `SecretVault` and never forwards
   ciphertext to the orchestrator. No `secret.provide`/`secret.accepted` outer kind is needed.

---

## 13. References

### Documents

- `docs/architecture/03-configurator-protocol.md` §3.4–3.9 (session creation, messages, revisions, delivery, snapshot).
- `docs/architecture/15-configurator.md` §15.2–15.5, §15.9 (topology, lifecycle, pairing, capabilities, what setup is).
- `docs/architecture/02-cli-onboarding.md` §2.3–2.4 (start, first-run flow).
- `docs/architecture/11-cli-as-a-client.md` §11.4 (configure), §11.6 (exit codes).
- `docs/architecture/14-orchestrator.md` §14.3–14.7 (ownership, phases, gate).
- `docs/architecture/08-boot-sequences.md` §8.1–8.3 (first run, restart, join).
- `docs/architecture/cli-online/00-shared-brief.md` (mission, hard constraints, stack reuse).
- `docs/architecture/cli-online/00-stack-alignment.md` (binding transport/client/server rules).
- `docs/architecture/cli-online/05-hosted-setup-ui.md` §3.8–3.9, §5 (session contract, pairing, event union).
- `docs/architecture/cli-online/10-setup-decision-engine.md` §3.1–3.4, §4.2 (contract, procedure map, state machine, restart recovery).
- `docs/architecture/cli-online/13-security-secrets.md` §4.4–4.5 (claim/pairing, sealing), §4.8 (local session API), §4.11 (relay capabilities), §4.13 (oRPC roles), §5.1–5.2 (envelope and sealed-field schemas).

### Code

- `apps/cli/src/main.ts:23-31, 36-44, 167-172` — Commander surface, direct async actions.
- `apps/cli/src/commands.ts:21-37, 44-54` — login/status; no setup session.
- `apps/cli/package.json:21-23` — only `commander`; no Nest/Effect/WS/oRPC.
- `packages/configurator-protocol/src/{commands,events,channel,version}.ts` — the current command/event/channel/version shapes.
- `packages/mesh/server/src/mesh-websocket.ts:71-85, 110-271` — credential at upgrade, `RPCHandler`, keepalive, drain.
- `packages/mesh/client/src/websocket-link.ts:14-17, 46-117` — upgrade header, `RPCLink`, reconnect.
- `packages/contracts/node-agent/mesh/relay/call.ts:73-86` — `eventIterator` precedent.
- `packages/contracts/runtime/mesh/node/index.ts:164-179` — event-iterator stream contract.
- `apps/api/tier/runtime/src/modules/docker/domains/containers/mesh/node-router.ts:117-125` — `AsyncIterable` from an Effect handler.
- `apps/api/shared/src/server/service-client.ts:141-159` — `streamLinkPlugin` over HTTP.
- `packages/nest/effect/src/effect-lifecycle.ts:50-64, 99-144, 153-165` — `ServiceLifecycleShape`, `serviceLifecycle`.
- `packages/nest/effect/src/effect-host.ts:21-45` — `EffectHost`.
- `packages/nest/effect/src/create-module-context.ts:432-474` — `createModuleContext`/`createGlobalModule`.
- `packages/effect/infra/src/crypto/x25519.ts` — the X25519/HKDF/AES-GCM primitives for sealed fields and the E2E envelope.
- `apps/api/shared/src/core/modules/secrets/sealed-box.ts` — the existing `sealBox`/`openBox` ECIES pattern and AAD binding.
- `apps/api/tier/orchestrator/src/modules/setup-session/setup-session.service.ts:32-83` — the boot-only "setup session" (to be renamed).
- `apps/api/tier/orchestrator/src/modules/setup-wizard/wizard.controller.ts:154-159, 275-320, 408-413` — the current state/trigger/stream surface.
- `apps/api/tier/orchestrator/src/modules/setup-wizard/wizard-stream.service.ts:227-302` — snapshot-first, live tail, heartbeat.
- `apps/api/tier/orchestrator/src/modules/setup-progress/services/orchestration-stream.service.ts:44-45, 157-160, 232-246, 327-345, 359-385` — replay window, snapshot, terminal event, re-stamped sequence.
- `apps/api/tier/orchestrator/src/modules/setup-wizard/setup-gate.service.ts:83, 204-279, 367-461` — the gate, the retained trigger, the persistence.
- `packages/contracts/bff/modules/setup/app.contract.ts:161-381` — the legacy setup app contract.
- `packages/contracts/orchestrator/modules/orchestrator/index.ts:164-271` — the orchestrator's current contract (no session).
- `packages/contracts/entities/src/entities/setup/index.ts:9-88, 178-342` — the current setup state/input/stream schemas.
- `apps/setup/src/lib/setup/use-setup-stream.ts:30-38, 120-236` — the reconnect/inactivity/dedupe behaviour to preserve.
- `apps/setup/src/lib/setup/sse.ts:26-81, 83-90, 145-147` — the hand-rolled SSE parser to delete from the new path.
- `apps/setup/src/lib/setup/tasks.ts:207-226` — `isSetupRunFinished` (the terminal rule).
- `apps/setup/src/lib/setup/draft.ts:43-81`; `claim.ts:36-59` — secret redaction and claim handling (the model for the pairing/secret code).
- `infra/docker/compose/docker-compose.prod.yml:187-346, 360-363` — the orchestrator has no published host port; it is reachable as `svc-orchestrator:3100`.
- `tooling/config-eslint/src/rules/nest-roles.ts:241` — `@nestjs/websockets` is banned.
