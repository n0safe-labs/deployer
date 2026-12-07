# 07 — Relay Service: hosted browser ↔ CLI session relay

|                    |                                                                                                                                                                                                 |
| ------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Agent**          | 07                                                                                                                                                                                              |
| **Scope**          | The hosted session relay: deployment shape, oRPC/WebSocket surface, sessions, pairing, credentials, persistence, scaling and operations.                                                        |
| **Status**         | `draft` — design review input, no code changed.                                                                                                                                                 |
| **Date**           | 2026-12-03                                                                                                                                                                                      |
| **Non-goal**       | This is **not** a platform service. It must never be added to `apps/api/tier/*`, scheduled by the orchestrator, or given a route to `/orchestrator/*`.                                          |
| **Security model** | Aligned with [`13-security-secrets.md`](./13-security-secrets.md). The relay is **untrusted for confidentiality and mutation integrity**; it routes opaque, end-to-end authenticated envelopes. |

---

## 1. Executive summary

- **The relay is one independently deployable artifact, `apps/relay`, with its own image and its own Redis.** It is not in `apps/api/tier`, does not import `@deployer/shared`, has no Docker socket, no `node_config`, no platform database, and no platform credential. It can be deployed before any node exists.
- **The wire is oRPC, not a bespoke frame protocol.** One relay contract, `setupRelayContract` in `packages/contracts/relay/`, is served over two transports: the CLI uses `@orpc/client/websocket` `RPCLink` on one persistent WebSocket; the browser uses oRPC HTTP for unary calls and an oRPC event iterator (SSE) for events. The server reuses the `@orpc/server/websocket` `RPCHandler` pattern already proven in `packages/mesh/server/src/mesh-websocket.ts`. No `ws.on('message')` JSON switch, no custom envelope codec.
- **The relay is an opaque router.** It sees only the outer `setupRelayContract` envelope: `sessionId`, `kind`, `sequence`, `expiresAt`, `nonce`, and AEAD `ciphertext`. It never sees a plaintext `setupSessionContract` payload. The CLI and browser decrypt and validate the inner contract end-to-end; the relay validates envelope shape, size, `kind` and sequence and routes.
- **The CLI mints the claim/pair secret; the relay never receives or issues it.** The CLI generates `sessionId`, `claimToken` (and the optional pairing code), the X25519 key pair and nonces. The relay receives at most a `claimCommitment` hash and HMAC proofs (`keyMac`, `claimProof`, `codeProof`). A compromised relay cannot derive the E2E key or forge a command, event or `session.paired`.
- **Credentials are separated by role.** The CLI tunnel credential rides the WebSocket upgrade as `Authorization: Bearer`, never a query parameter. The browser gets an HttpOnly, `Secure`, `SameSite=Lax`, `__Host-` cookie; no JS-readable browser token, no URL token. The session store holds hashes only.
- **Redis is the only session store.** Sessions are minutes-long and disposable; Redis gives TTL, atomic compare-and-set, pub/sub fanout and restart survival in one primitive. Postgres would add a schema, migrations, backups and a second place where credential hashes live, for data that is worthless after expiry. Durable audit goes to the log/OTel pipeline, not a database.
- **No sticky sessions are required for correctness.** Both sockets may land on different replicas; a Redis pub/sub fanout bridges them. Sticky routing is an optional latency optimization, never a dependency.
- **The relay's lifecycle is advisory.** The CLI owns the authoritative setup state (`claim-offered`, `paired`, `active`, `implementing`, `complete`). The relay mirrors a coarse state from envelope `kind`/control calls for routing, cleanup and metrics; it is never used for authorization.
- **The recommended stack is a thin NestJS shell plus the oRPC router and Effect services.** Nest owns DI, lifecycle, health and metrics; oRPC owns every product wire surface; Effect owns session, envelope routing, store, fanout and reaper logic. The relay does not use `bootstrapApiServer` (it would drag in the platform's auth/database/preflight graph), but it does use `procedure(...).effect(...)`, `EffectHost`/`EffectRuntime`, and the repository's Docker build pattern.
- **Dual mode is explicit:** `production` points at the hosted relay and fails clearly if it is not configured; `local` can run the same binary with an in-memory store in an optional standalone compose file, or use the direct local session bridge from report 09. The existing compose stacks are not edited, do not depend on the relay, and keep working unchanged.

**Decision in one line:** build a NestJS-hosted oRPC relay that routes opaque AEAD envelopes over a Redis session store and pub/sub fanout, deployed as its own container image; do not use Cloudflare Durable Objects for v1.

---

## 2. Current state

### 2.1 What exists and works

| Area                           | What exists                                                                                                                                               | Evidence                                                                                                           |
| ------------------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------ |
| Configurator message schemas   | A Zod package with commands, events, `Channel`, `PROTOCOL_VERSION` and `negotiate()`. It has **no security envelope** yet.                                | `packages/configurator-protocol/src/{commands,events,channel,version}.ts`                                          |
| oRPC WebSocket server          | A production-grade attach helper: `RPCHandler`, `noServer`, credential at upgrade, `maxPayload`, per-call in-flight tracking, ping/pong keepalive, drain. | `packages/mesh/server/src/mesh-websocket.ts:43-45,71-85,117-125,148-176,195-206,221-231,236+`                      |
| oRPC WebSocket client          | A persistent `RPCLink` with `ws` upgrade headers (`Authorization: Bearer`), reconnect delay and attempt cap.                                              | `packages/mesh/client/src/websocket-link.ts:10-24,40-65`                                                           |
| oRPC event iterators           | The contract builder supports `eventIterator`; the mesh relay contract is the reference.                                                                  | `packages/contracts/node-agent/mesh/relay/call.ts:73-86`                                                           |
| oRPC contract builders         | `standard`, `standardDomainErrorContracts`, route builders and Zod integration exist.                                                                     | `packages/transport/orpc/src/operations/index.ts`, `packages/transport/orpc/src/builder/`                          |
| Effect service style           | `Context.Service` tag + `static readonly live` is the enforced pattern; `procedure(...).effect(...)` infers requirements.                                 | `packages/nest/effect/src/requirements.ts:211-300`, `apps/api/AGENTS.md`                                           |
| Redis as a platform primitive  | Redis is a supervised platform service with a derived URL; health does a real `PING`.                                                                     | `packages/config/env/src/index.ts:953-980`, `apps/api/shared/src/server/health/indicators/redis.indicator.ts:1-80` |
| Rate limiting                  | An in-process sliding-window limiter with a clean shape; not sufficient for a multi-replica relay.                                                        | `packages/rate-limit/src/sliding-window.ts:1-100`                                                                  |
| Setup UI proxy and claim       | A Next app that streams `/setup/*` to the orchestrator and enforces a one-time claim.                                                                     | `apps/setup/src/lib/server/forward.ts`, `apps/setup/src/lib/server/claim.ts:35-73,152-220`                         |
| Compose/build conventions      | One generic API Dockerfile parameterised by `PRUNE_SCOPE`/`APP_DIR`; prod composes image producers; setup is the only long-running pre-auth service.      | `infra/docker/builder/api/Dockerfile.api.prod:1-35`, `infra/docker/compose/docker-compose.prod.yml:55-130,348-372` |
| Auth/session storage precedent | Better Auth's `session` table lives in Postgres (`id`, `token`, `expiresAt`, `userId`, ...).                                                              | `packages/nest/schema/src/global/identity/auth.ts:49-68`                                                           |

### 2.2 What is missing

- **No relay application, image or deployment.** There is no `apps/relay`, no relay contract, no session store, no envelope router, no fanout, no reaper, no relay metrics.
- **No relay contract or security envelope.** `packages/configurator-protocol` is currently unused by the applications; there is no `setupRelayContract`/`SetupRelayEnvelope` schema and no oRPC contract that carries opaque commands/events between a browser and a CLI.
- **No outbound tunnel client in the CLI.** `apps/cli` is a small direct-HTTP client (`apps/cli/src/api.ts:14-22`, `apps/cli/package.json` has only Commander); it has no WebSocket, no oRPC client, no local mode.
- **No local relay or direct bridge.** `apps/setup` still proxies `/setup/*` to the orchestrator and keeps its own claim token; the CLI cannot start or join a configurator session.
- **No relay observability.** No metrics, traces or audit events for sessions, pairing or tunnels.
- **No tests or failure-injection harness** for reconnect, split brain, expiry or backpressure.

### 2.3 Conflicts with the target docs / brief

| #   | Conflict                                                                                                                                                                                       | Resolution in this report                                                                                                                                                                                                                                                                                                            |
| --- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| C1  | `15-configurator.md` §15.7 says TLS terminates at the relay and the relay can read every frame; the shared brief and report 13 require opaque application envelopes.                           | The relay routes **opaque AEAD envelopes**; it sees metadata and ciphertext only. `structured` is **not** a relay mode: the canonical contract is `setupRelayContract`, and the inner `setupSessionContract` plaintext never reaches the relay.                                                                                      |
| C2  | `03-configurator-protocol.md` §3.4–3.5 describes raw JSON frames and `POST /session` / `WSS /ws/:id`; the **Stack reuse and transport** requirement makes every wire surface an oRPC contract. | The _inner_ payloads stay the configurator command/event schemas, encrypted into `SetupRelayEnvelope`; the _transport_ is oRPC. `POST /session` becomes `session.create`; `WSS /ws/:id` becomes the oRPC HTTP+SSE browser surface; `WSS /ws/:id/cli` becomes the oRPC tunnel WebSocket. The old raw paths are not implemented.       |
| C3  | `03` §3.5 says every message carries `commandId`; `packages/configurator-protocol/src/commands.ts` has no `commandId` (only `revision`, `patch`, `operationId`).                               | The **inner** protocol carries `commandId`/`eventId`/`revision`; the **outer** `SetupRelayEnvelope` carries only `sequence` for routing/replay. Report 06 adds `commandId` to the inner protocol. Until then the CLI dedupes by `(commandId, type, revision, operationId)` and the revision model keeps updates idempotent.          |
| C4  | `03` §3.9 and `15-configurator.md` §15.3 give different lifecycle lists; report 13 adds the E2E `claim-offered`/`paired` states.                                                               | The **CLI** owns the authoritative state (`created`, `cli-connected`, `claim-offered`, `paired`, `active`, `implementing`, `complete`, `expired`, `revoked`). The relay mirrors a coarse advisory state for routing/cleanup; it never uses it for authorization. This report uses the relay's advisory names and states the mapping. |
| C5  | `03` §3.2 says the relay owns "serving/pairing the versioned static UI"; `15` §15.1 and §15.6 say the UI is an immutable static artifact on a CDN.                                             | The relay **constructs the base browser URL** and validates the UI version; it does not serve artifacts. The CLI appends the claim fragment. The CDN serves `v<ui>.config.<domain>/s/<sessionId>`. In local mode the setup container serves the UI.                                                                                  |
| C6  | `04-services-and-bff.md:27-31` says there is no `configurator` service.                                                                                                                        | Confirmed. The relay is `apps/relay`, a separate artifact; no `apps/api/tier/configurator`, no entry in `API_SERVICES` (`packages/config/env/src/services.ts:18-51`).                                                                                                                                                                |
| C7  | `06-networking-and-dns.md:69` assigns `+20` (port 3020) to "configurator", but `packages/config/env/src/constants.ts:10` uses 3020 for docs.                                                   | The relay uses **3021** (`RELAY_PORT`) and never appears in the platform port catalog. This report records the conflict; report 12 owns the dev port table.                                                                                                                                                                          |
| C8  | `15` §15.3 says a CLI disconnect past the idle limit expires the session; `03` §3.9 says a CLI disconnect keeps the session `ACTIVE`.                                                          | The session stays alive while the CLI can reconnect within the relay's CLI-gone window; report 13's TTL table is the authority (`created → CLI attach` 5 min, `cli-connected → pair` 10 min, idle after paired 5 min, absolute 60 min / 120 min while implementing).                                                                 |
| C9  | Report 05 §3.8 says the relay returns the `pairSecret` to the CLI.                                                                                                                             | **Rejected.** The CLI generates the claim/pair secret; the relay receives only a commitment/hash. This is the C2 resolution in report 13 §3.3 and the basis of the E2E model.                                                                                                                                                        |
| C10 | The brief's "secrets never cross the relay in clear" cannot be enforced by TLS alone because TLS terminates at the relay.                                                                      | Enforced by **E2E AEAD envelopes** plus local prompting/sealing (report 13). The relay never sees a plaintext secret; it sees ciphertext and metadata only.                                                                                                                                                                          |

---

## 3. Proposed design

### 3.1 Deployment shape and technology decision

**Shape:** `apps/relay` is a standalone container image, published to the release registry like the tier and setup images, deployed on infrastructure that is independent of every node. It is not built or scheduled by the orchestrator, is not in `SWARM_APP_WIRING`, and has no compose service in `docker-compose.prod.yml`.

```
                         hosted / separate trust boundary
 ┌──────────────────────────────────────────────────────────────────┐
 │  CDN: v34-1.config.example.com  (immutable UI artifact)          │
 │                                                                  │
 │  relay (N replicas)  ──────►  Redis (sessions, presence, pub/sub)│
 │    ├─ HTTPS + SSE  ◄── browser (HttpOnly __Host- cookie)         │
 │    └─ WSS          ◄── CLI (Authorization: Bearer at upgrade)    │
 │                                                                  │
 │  egress allowlist: Redis, OTel collector. Nothing else.          │
 └──────────────────────────────────────────────────────────────────┘
                                   ▲ outbound WSS
                                   │  opaque AEAD envelopes
                    CLI on the operator's machine
                    └─ localhost:3010 session bridge / 3100 orchestrator
                       (never reached by the relay)
```

**Stack decision:**

| Option                                                          | Verdict         | Why                                                                                                                                                                                                                                                                                                                                           |
| --------------------------------------------------------------- | --------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **NestJS shell + oRPC router + Effect services + `ws` + Redis** | **Recommended** | Reuses the repository's oRPC contract/`procedure`/Effect stack, the mesh WebSocket helper, the Docker prune/build pattern and the existing observability conventions. Nest is used only for DI/lifecycle/health; every product wire surface is oRPC.                                                                                          |
| Plain Bun server + oRPC, no Nest                                | Viable fallback | Smaller image and fewer dependencies, but it reimplements lifecycle/config/health wiring and looks like a second service framework. Keep the router transport-agnostic so this remains an option.                                                                                                                                             |
| Cloudflare Durable Objects                                      | Rejected for v1 | Technically the best fit for one-writer-per-session and WebSocket hibernation, but it is a second runtime/toolchain (Workers, Wrangler), prevents self-hosting the relay, changes the deployment model, and does not reuse the repo's `ws`/Nest/Effect stack. Keep the `SessionStore`/`Fanout` interfaces so a DO adapter can be added later. |
| Serverless HTTP (Lambda/Cloud Run request model)                | Rejected        | Long-lived tunnels and SSE do not fit request-scoped runtimes; Cloud Run supports them but with timeouts and no cheap fanout. A container with a managed Redis is simpler.                                                                                                                                                                    |

**Why the relay can be deployed independently:** its only runtime dependencies are its own process, its own Redis and an OTel collector. It does not import `@deployer/shared`, `@deployer/nest-schema`, `@deployer/docker`, or `@deployer/orchestrator`, never reads the platform's `session`/`user` tables, and holds no platform credential. It uses `@deployer/nest-effect`'s `procedure(...)`, which transitively carries `@deployer/auth`'s pure authorization types; that is a library dependency, not a runtime trust dependency, and the relay configures no platform auth. Its image contains `apps/relay` plus the relay contract/core packages and their dependencies. A node can be offline, uninstalled or behind NAT; the relay never notices.

**No product Nest controllers.** `@Implement` binds a contract procedure to a Nest controller; the relay must mount the _same_ router on both HTTP and the tunnel WebSocket, so the procedures live in `RelayRouter` and are built with the same `procedure(contract).effect(handler)` builder. Ops endpoints (`/healthz`, `/readyz`, `/metrics`) are ordinary Nest controllers because they are not product wire surfaces. This is the one structural difference from a platform service, and it exists because the relay is not one.

### 3.2 Components and responsibilities

| Component             | Responsibility                                                                                                  | Must not                                                                                      |
| --------------------- | --------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------- |
| `RelayHttp`           | HTTPS listener, CORS/Origin checks, cookie handling, body limits, health/metrics, oRPC HTTP handler.            | Serve the UI artifact, proxy `/setup/*`, or reach a node.                                     |
| `RelayTunnel`         | One oRPC WebSocket per CLI; credential at upgrade; `RPCHandler`; keepalive; drain; session-bound context.       | Accept a second tunnel for the same session without a lease; parse inner payloads.            |
| `SessionService`      | Create/describe/revoke; advisory state; TTL; issue tunnel credential and browser cookie.                        | Mint the claim/pair secret; authorize on `sessionId` alone; execute a command.                |
| `EnvelopeRouter`      | Validate `SetupRelayEnvelope` shape/size/`kind`/`sequence`/`expiresAt`; route by session/direction; fanout.     | Decrypt, parse or validate the inner `setupSessionContract` payload.                          |
| `CredentialService`   | Mint the tunnel credential and browser cookie ticket; HMAC them; verify, rotate, revoke; scopes.                | Store plaintext tokens; issue a claim/pair secret; reuse a platform token.                    |
| `SessionStore` (port) | `get`, `create`, `compareAndSet`, `delete`, `touch`, `listExpired`, `appendEnvelope`, `readEnvelopes`.          | Contain business rules; be Redis-specific in its shape.                                       |
| `RedisSessionStore`   | Redis implementation: hashes, Lua CAS, TTL, envelope ring, idempotency keys.                                    | Store plaintext payloads, claim tokens, E2E keys or browser cookies.                          |
| `MemorySessionStore`  | Local/dev implementation with the same contract and an in-process TTL clock.                                    | Be used in production.                                                                        |
| `Fanout` (port)       | `publish(sessionId, direction, envelope)` and `subscribe(sessionId, direction): Stream`.                        | Persist messages; guarantee delivery.                                                         |
| `RedisFanout`         | Per-session Redis pub/sub channels; local fast path; epoch fencing.                                             | Use Redis Streams (payload persistence) or a global broadcast of every session.               |
| `MemoryFanout`        | Effect `PubSub` per session for local mode/tests.                                                               | —                                                                                             |
| `PresenceService`     | Instance/connection presence with TTL; emits `peer` control messages.                                           | Decide session expiry by itself.                                                              |
| `SessionReaper`       | Leased sweeper: expire sessions, publish `bye`, close local sockets, delete after grace.                        | Run on every replica without a lease.                                                         |
| `RelayRouter`         | The only product wire surface: oRPC procedures built from the relay contract with `procedure(...).effect(...)`. | Add an arbitrary procedure path or a generic `exec`.                                          |
| `RelayObservability`  | Structured logs, metrics, traces, audit events; redaction.                                                      | Log payloads, ciphertext bodies, credentials, cookies, fragments or `Sec-WebSocket-Protocol`. |

### 3.3 Wire surface: one oRPC contract, two transports

The relay mounts one router under `/relay`: **`setupRelayContract`**. The same contract is used by the browser and the CLI; the transport differs. The procedure list follows report 13 §4.11.1.

| Procedure          | HTTP method / path                                      | Transport                     | Auth                   | Purpose                                                                                                                                                                                                  |
| ------------------ | ------------------------------------------------------- | ----------------------------- | ---------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `session.create`   | `POST /relay/session/create`                            | HTTP                          | public, rate-limited   | Create a session from the CLI's metadata, `claimCommitment`, `cliPublicKey`, `cliNonce` and `keyMac`. Return `sessionId`, base `browserUrl` (no fragment), `tunnelUrl`, `tunnelCredential`, `expiresAt`. |
| `session.describe` | `GET /relay/session/describe?sessionId=…`               | HTTP                          | public, rate-limited   | Public descriptor for the browser: versions, `cliPublicKey`, `cliNonce`, `keyMac`, `expiresAt`. No secret.                                                                                               |
| `session.code`     | `POST /relay/session/code`                              | HTTP                          | public, rate-limited   | Pairing-code fallback: the browser sends `codeProof`; the relay forwards the opaque blob to the CLI.                                                                                                     |
| `session.hello`    | `POST /relay/session/hello`                             | HTTP                          | pending browser cookie | The browser's E2E hello (`browserPublicKey`, `browserNonce`, `claimProof`); forwarded to the CLI.                                                                                                        |
| `session.paired`   | `POST /relay/session/paired`                            | CLI WebSocket                 | CLI credential         | CLI → relay → browser opaque `session.paired` AEAD envelope.                                                                                                                                             |
| `session.command`  | `POST /relay/session/command`                           | HTTP or browser WS            | browser cookie         | One flat `SetupRelayEnvelope`: `{sessionId, kind, sequence, expiresAt, nonce, ciphertext}`.                                                                                                              |
| `session.publish`  | `POST /relay/session/publish`                           | CLI WebSocket                 | CLI credential         | One opaque event envelope from the CLI (batch allowed within caps).                                                                                                                                      |
| `session.commands` | `GET /relay/session/commands`                           | CLI WebSocket, event iterator | CLI credential         | CLI receives browser command envelopes and relay control messages.                                                                                                                                       |
| `session.events`   | `GET /relay/session/events?sessionId=…&afterSequence=…` | HTTP event iterator (SSE)     | browser cookie         | Sealed `SetupRelayEnvelope` events, `session.paired`, and relay control messages.                                                                                                                        |
| `session.snapshot` | `POST /relay/session/snapshot`                          | CLI WebSocket                 | CLI credential         | CLI publishes an opaque snapshot envelope; relay caches it for refresh.                                                                                                                                  |
| `session.revoke`   | `POST /relay/session/revoke`                            | HTTP or CLI WS                | CLI credential         | Revoke the session, close both sides, invalidate the cookie and tunnel credential.                                                                                                                       |
| `session.health`   | `GET /relay/session/health`                             | HTTP                          | none (private)         | Liveness of the relay itself; no session data.                                                                                                                                                           |
| ops health         | `GET /healthz`                                          | HTTP                          | none                   | Process liveness; no Redis call.                                                                                                                                                                         |
| ops readiness      | `GET /readyz`                                           | HTTP                          | none (private)         | Redis reachable, schema version supported, not draining.                                                                                                                                                 |
| metrics            | `GET /metrics`                                          | HTTP on `RELAY_METRICS_PORT`  | optional bearer        | Prometheus text format.                                                                                                                                                                                  |

**Transport choices:**

- **CLI:** one persistent `RPCLink` from `@orpc/client/websocket` to `wss://<relay>/relay/ws?sessionId=<id>`. The `ws` upgrade carries `Authorization: Bearer <tunnelCredential>`; the `ws` client is used because the global `WebSocket` cannot set upgrade headers (see `packages/mesh/client/src/websocket-link.ts:40-65`). `session.commands` is an event iterator on that socket; `session.publish`/`session.paired`/`session.snapshot` are unary calls on the same socket. One connection, no per-call setup.
- **Browser (default):** oRPC HTTP for `session.describe`, `session.code`, `session.hello`, `session.command`, `session.snapshot`; oRPC event iterator for `session.events` over SSE. The browser authenticates with the HttpOnly `__Host-` cookie (sent automatically; `credentials: 'include'`), never a JS-readable token. This is proxy-friendly and needs no sticky routing.
- **Browser (optional fallback):** the same oRPC router over the oRPC WebSocket transport when SSE is blocked by a proxy. The browser sends the `__Host-` cookie on the upgrade and the relay checks `Origin`; no token in the URL or subprotocol. If a deployment cannot use cookies, it can issue a single-use ticket in a header the oRPC client sets, never in a query string; the cookie is the default.

**Data plane vs control plane:** the data-plane procedures (`session.command`, `session.publish`, `session.commands`, `session.events`, `session.snapshot`, `session.paired`) carry sealed `SetupRelayEnvelope` values. Only relay control metadata (`peer`, `heartbeat`, `bye`, `resync`, `snapshot-request`) is plaintext; it contains no application payload.

**Why this is not a custom frame protocol:** the transport is oRPC's own RPC/stream framing. The relay has no `ws.on('message')` JSON switch, no `frame.type` dispatcher, no custom envelope codec. Each capability is a named procedure; oRPC validates input/output with Zod and routes by procedure path. The relay's own envelope schema (`SetupRelayEnvelope`) is data inside those procedures, not a transport.

**Why this is not a generic oRPC proxy:** the relay does not accept a `path`/`input` pair and forward it to the CLI. It exposes a closed set of procedures; each carries an opaque `SetupRelayEnvelope`. The CLI's local session API and the inner `setupSessionContract` are never exposed through the relay. This preserves the capability limit in `15` §15.5 and report 13 §4.11.1.

### 3.4 Pairing and credential flow (E2E; the relay never sees the secret)

The pairing handshake is report 13 §4.4.3. The relay's role is deliberately small: it stores public metadata, forwards opaque blobs, issues a routing cookie, and rate-limits.

```
CLI                                   relay                                   browser
 │  session.create                      │                                        │
 │  {sessionId, versions, mode,         │                                        │
 │   claimCommitment?, cliPublicKey,    │  store metadata + commitment;          │
 │   cliNonce, keyMac, ttl}             │  mint tunnelCredential;                │
 ├─────────────────────────────────────►│  mint pending browser cookie           │
 │◄─────────────────────────────────────┤  {sessionId, browserUrl(no fragment),  │
 │                                       │   tunnelUrl, tunnelCredential,         │
 │                                       │   expiresAt}                           │
 │  WSS upgrade                          │                                        │
 │  Authorization: Bearer dcli_…         │  verify HMAC at upgrade; lease         │
 ├─────────────────────────────────────►│                                        │
 │  session.commands (iterator)          │                                        │
 ├─────────────────────────────────────►│                                        │
 │                                       │◄──── GET browserUrl (no fragment) ─────┤
 │                                       │      static UI reads #s/#pair/#fp      │
 │                                       │◄──── session.describe ─────────────────┤
 │                                       │      {cliPublicKey, cliNonce, keyMac,  │
 │                                       │       versions, expiresAt}             │
 │                                       │      browser verifies keyMac with      │
 │                                       │      the claim token (never sent)      │
 │                                       │◄──── session.hello ────────────────────┤
 │                                       │      {browserPublicKey, browserNonce,  │
 │                                       │       claimProof}  (opaque to relay)   │
 │◄── session.hello envelope ────────────┤      forward, do not verify            │
 │  verify claim, prompt terminal,       │                                        │
 │  derive e2eKey, send session.paired   │                                        │
 ├─────────────────────────────────────►│  forward opaque session.paired         │
 │                                       ├───────────────────────────────────────►
 │                                       │      browser verifies proof, derives   │
 │                                       │      e2eKey, decrypts future envelopes │
 │                                       │      cookie is now a routing ticket    │
```

**Pairing rules (aligned with report 13):**

1. The **CLI** generates `sessionId` (32 bytes → 43 base64url chars; the relay may generate only if omitted and always enforces uniqueness), `claimToken` (32 bytes, 256 bits), the X25519 key pair, `cliNonce`, and the optional pairing code (12 Crockford chars, ~60 bits). It sends `claimCommitment` (optional; `SHA-256("deployer/claim/v1" || sessionId || nodeId || claimToken)`), `cliPublicKey`, `cliNonce` and `keyMac` to `session.create`. It **never sends the claim token**.
2. `session.create` returns a base `browserUrl` **without a fragment**, plus `tunnelUrl`, `tunnelCredential`, `expiresAt`. The CLI prints the final link:
   `https://<ui-origin>/<ui-version>/#s=<sessionId>&pair=<claimToken>&fp=<fingerprint>`
   (the fragment key is `pair`; the value is the CLI's claim token). The claim never reaches the relay.
3. The browser reads the fragment once, strips `pair`/`fp` with `history.replaceState`, and keeps the claim token in **memory only** (not `sessionStorage`/`localStorage`, not a request URL, not a header). It calls `session.describe` and verifies `keyMac` with the claim token. This is what stops the relay from substituting its own CLI key.
4. The browser opens `session.events` (with the pending cookie) and then calls `session.hello` with its ephemeral public key, nonce and `claimProof` (HMAC under the claim token). The relay forwards the opaque blob to the CLI; it does **not** verify the claim proof. `session.events` is where the CLI's sealed `session.paired`/`session.code` response arrives.
5. The CLI verifies the claim, the nonces and the proof, prompts the terminal (`A browser (relay-reported IP <ip>) wants to pair (fingerprint <fp>). Allow? [y/N]`), derives the E2E key, and sends `session.paired` (AEAD). The relay forwards it and may mark its advisory state `paired`; it cannot forge the AEAD envelope.
6. The browser verifies the proof, derives the same E2E key, compares the fingerprint with the terminal, and discards the claim token. Every subsequent command/event is an AEAD `SetupRelayEnvelope`; the relay sees `kind`/`sequence`/size only.
7. The relay issues the browser cookie (a pending cookie may be set on `session.describe`; it becomes the routing ticket after pairing). The cookie is `HttpOnly`, `Secure`, `SameSite=Lax`, `__Host-` prefixed, `Path=/`, and its value is a 32-byte opaque ticket. The relay stores only its HMAC. It is **not** the E2E key and does not authorize payload access: the CLI gates all data until the E2E handshake completes.
8. The optional pairing code is a CLI-generated fallback: the browser sends `codeProof` to `session.code`; the relay forwards it; the CLI verifies the code, prompts the terminal, and returns the claim token AEAD-sealed to the browser key. The sealed response travels as an opaque `session.code` envelope on `session.events`; the relay sees only the HMAC and ciphertext. `session.code`/`session.hello` themselves return only `{accepted:true}`; the authoritative `session.paired`/sealed-claim response is the CLI's envelope.
9. `session.revoke` (CLI) closes both sides, invalidates the tunnel credential and cookie, and retires the claim. `Ctrl-C`/`SIGTERM` do the same. The relay expiry closes with a typed code.

**Credential table:**

| Credential                 | Generated by                    | Entropy / format                       | TTL                                     | Where the relay stores it                          | Scope                                      |
| -------------------------- | ------------------------------- | -------------------------------------- | --------------------------------------- | -------------------------------------------------- | ------------------------------------------ |
| `sessionId`                | CLI (relay fallback if omitted) | 32 bytes → 43 base64url chars          | session                                 | plain (routing handle, not a credential)           | routing/audit only; never authorizes alone |
| `claimToken` / pair secret | **CLI**                         | 32 bytes → 43 base64url chars          | 60 min default, 24 h max; single-use    | **never**; optional `claimCommitment` SHA-256 only | fragment only; CLI verifies                |
| `claimCommitment`          | CLI                             | SHA-256 over domain/session/node/claim | until claim used/session end            | hash (abuse control only)                          | no authorization value                     |
| `keyMac`                   | CLI                             | HMAC-SHA-256(claimToken, "cli-key"     |                                         | …)                                                 | session                                    | HMAC (public descriptor) | lets the browser verify the CLI key |
| `pairingCode` (fallback)   | **CLI**                         | 12 Crockford chars (~60 bits)          | 5 min; single-use; 5 attempts           | **never** (the relay sees only `codeProof` HMACs)  | browser input only                         |
| `tunnelCredential`         | **relay**                       | 32 bytes, `dcli_` prefix               | session, max 2 h; one active connection | HMAC-SHA-256 + pepper                              | CLI tunnel only                            |
| `browserCookie`            | **relay**                       | 32 bytes opaque ticket                 | session                                 | HMAC-SHA-256 + pepper                              | browser HTTP/SSE/WS routing only           |
| `e2eKey`                   | CLI + browser (X25519/HKDF)     | 32 bytes                               | session/tab                             | **never**                                          | AEAD of inner payloads                     |

`sessionId` is not in the authorization column because it grants nothing. Every state read, command and event requires the tunnel credential (CLI), the browser cookie (browser), or a valid E2E envelope. The relay never mints, receives or stores the claim/pair secret.

### 3.5 Session lifecycle and TTL

The CLI owns the authoritative setup state. The relay keeps an **advisory mirror** for routing, cleanup and metrics; it is never used for authorization.

```
CLI authoritative:  created ──CLI attach──► cli-connected ──browser hello──► claim-offered
                                                                 │
                                                        terminal approval
                                                                 ▼
                                                              paired
                                                                 │
                                                               active
                                                                 │
                                                        implementation.start
                                                                 ▼
                                                           implementing
                                                                 │
                                                              complete
any state ──revoke/expiry──► revoked / expired
```

| Relay advisory state | Derived from (outer metadata only)                             | Used for                        |
| -------------------- | -------------------------------------------------------------- | ------------------------------- |
| `created`            | `session.create`                                               | TTL, metrics, cleanup.          |
| `cli_connected`      | tunnel upgrade + `session.commands` open                       | Presence, routing.              |
| `claim_offered`      | `session.hello` or `session.code` forwarded                    | Handshake timeout, metrics.     |
| `paired`             | CLI `session.paired` envelope (outer `kind`)                   | Routing; **not** authorization. |
| `active`             | first non-handshake envelope after `paired`                    | Metrics, idle timer.            |
| `implementing`       | outer `kind` = `implementation.start`/`implementation.started` | Metrics, extended TTL.          |
| `completed`          | CLI `session.complete` control call                            | Close browser after grace.      |
| `revoked`            | `session.revoke`                                               | Close both, delete.             |
| `expired`            | TTL/reaper                                                     | Close both, tombstone.          |

**TTL policy (aligned with report 13 §4.4.6):**

| Timer                          | Default                                  | Starts / resets                 | Effect                                                                  |
| ------------------------------ | ---------------------------------------- | ------------------------------- | ----------------------------------------------------------------------- |
| `created` → CLI attach         | 5 min                                    | `createdAt`                     | `expired` with `cli_never_connected`; no tunnel ever existed.           |
| `cli-connected` → browser pair | 10 min                                   | CLI attach                      | `expired` with `pair_window_elapsed`; the CLI can create a new session. |
| Idle after paired              | 5 min                                    | last command/event/heartbeat    | `expired`; a browser refresh/reconnect normally reattaches in seconds.  |
| Absolute session TTL           | 60 min; **120 min while `implementing`** | `createdAt`                     | `expired`; both sockets close `4001`; state readable for the grace.     |
| Claim TTL                      | 60 min default, 24 h max                 | CLI creation                    | CLI-side; the relay's handshake window is 10 min.                       |
| Tunnel credential TTL          | session TTL, max 2 h                     | creation/reconnect              | revoked on expiry/revoke.                                               |
| Browser cookie TTL             | session TTL                              | pairing                         | invalidated on revoke/expiry.                                           |
| Terminal grace                 | 5 min                                    | `completed`/`revoked`/`expired` | state readable; then delete; tombstone 5 min.                           |

**Cleanup is layered so no single failure leaks keys or sockets:**

1. **Lazy check** on every procedure and every WS/SSE tick: if `now >= expiresAt` or `now >= idleExpiresAt`, transition to `expired`, publish `bye`, close.
2. **Redis TTL** on every session key, set to `expiresAt + terminalGrace + 60s`. Backstop if the process dies.
3. **`SessionReaper`**, every 30 s, guarded by a Redis lease (`SET relay:reaper:<shard> <instance> NX PX 25000`) so only one replica per shard sweeps. It reads `relay:expiry` (`ZRANGEBYSCORE`), transitions expired sessions, publishes a control message so the replicas holding sockets close them, and deletes after the grace.
4. **Per-connection tick** every 15 s checks `expiresAt` and peer presence; this closes a socket when the reaper is on another replica.

### 3.6 Envelope routing over oRPC (the relay never decodes the inner contract)

The relay is a typed **envelope** relay, not a frame switch and not an inner-contract decoder. The inner `setupSessionContract` payload is AEAD ciphertext; the relay serves and forwards the outer `setupRelayContract` envelope.

**Outer contract and envelope (target, owned by report 06/13):**

```ts
// packages/configurator-protocol/src/security/envelope.ts
type SetupRelayEnvelope = {
    readonly sessionId: string
    readonly kind: SetupRelayEnvelopeKind // outer tag, e.g. 'configuration.update', 'implementation.start'
    readonly sequence: number // monotonic per producer, per direction
    readonly expiresAt: number // epoch ms; relay rejects expired/too-far envelopes
    readonly nonce: string // base64url, 12 bytes
    readonly ciphertext: string // AEAD ciphertext + 16-byte tag
}
```

`kind` is an allowlisted **outer** tag from the configurator protocol (e.g. `configuration.update`, `configuration.validate`, `implementation.start`, `implementation.cancel`, `session.ping`, `session.hello`, `session.code`, `session.paired`, `session.snapshot`, `session.state`, `configuration.validation`, `implementation.started`, `implementation.progress`, `implementation.log`, `implementation.completed`, `implementation.failed`). It is the only payload-adjacent field the relay reads; it is needed for rate limiting, routing and backpressure. The relay **does not** parse `ciphertext`, import the inner contract's schemas, verify the inner AEAD tag, or know the inner procedure path.

**How the relay remains an oRPC peer without interpreting payloads:**

| Layer | Contract               | Served by                               | What the relay does                                                                                                                                                 |
| ----- | ---------------------- | --------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Outer | `setupRelayContract`   | the relay                               | Validates `SetupRelayEnvelope` shape/size/`kind`/`sequence`/`expiresAt`; routes by `sessionId`/direction; stores/forwards ciphertext; emits relay control messages. |
| Inner | `setupSessionContract` | the CLI's local session API (report 09) | Nothing. The relay never imports it, never sees its plaintext, and never calls it.                                                                                  |

The browser and the CLI are peers of the **inner** contract: the browser serializes an inner call/event, encrypts it with the E2E key, and puts the ciphertext in a `SetupRelayEnvelope`; the CLI decrypts it and executes it against `setupSessionContract`. The relay is a peer of the **outer** contract: it accepts the envelope, validates the outer fields, and routes it. This is the separation that lets the relay be an oRPC server without decoding the inner contract.

**Browser → CLI (commands):**

1. Browser calls `session.command({sessionId, kind, sequence, expiresAt, nonce, ciphertext})` over HTTP (cookie auth). oRPC validates the flat outer envelope: shape, `kind` allowlist, `sessionId` match, `sequence` non-negative, `expiresAt` within the window, size ≤ 256 KiB.
2. The relay's `EnvelopeRouter` serializes commands per session with an Effect `Queue`/`Semaphore` (one browser lease means one producer; the queue guarantees arrival order).
3. The relay publishes the envelope on the session's `commands` fanout channel. If the CLI is local, it goes straight to the local `session.commands` queue; otherwise Redis pub/sub delivers it to the replica holding the CLI socket.
4. The CLI's `session.commands` iterator yields the envelope; the CLI decrypts/validates it against the inner `setupSessionContract`, then drives the local session API (report 08/09). The relay returns `{accepted: true}` after handing the envelope to the fanout, not after the CLI applied it. Delivery is **at-most-once**; the UI retries with the same inner `commandId` after a reconnect. The CLI dedupes by `commandId`.

**CLI → browser (events, sealed):**

1. CLI calls `session.publish({envelopes: SetupRelayEnvelope[]})` on its WebSocket (a batch of 1..64). oRPC validates each flat envelope: `sessionId` match, `kind`, size ≤ 256 KiB, batch ≤ 64 / 128 KiB, `sequence`, `expiresAt`.
2. The relay appends each envelope to the session's bounded ring (last 128 envelopes, 1 MiB total) and updates `lastEventSequence` to the maximum `sequence` seen. It caches the latest `session.snapshot` envelope separately.
3. The relay publishes the envelope on the session's `events` fanout channel.
4. The browser's `session.events` iterator yields the sealed envelope. The browser decrypts/validates it with the E2E key.
5. The relay returns `{accepted: n, dropped: 0, lastEventSequence}` to the CLI. If a browser queue is over its cap, the relay drops low-priority envelopes first (see §3.6.3) and reports `dropped`.

**Relay control messages** travel in the same iterators, as a typed union. They are relay metadata, not inner payloads:

```ts
type RelayTunnelMessage =
    | { kind: 'envelope'; envelope: SetupRelayEnvelope }
    | {
          kind: 'peer'
          peer: 'browser'
          state: 'connected' | 'disconnected' | 'replaced'
      }
    | { kind: 'snapshot-request' }
    | { kind: 'heartbeat'; at: string }
    | { kind: 'bye'; code: number; reason: string }

type RelayBrowserMessage =
    | { kind: 'envelope'; envelope: SetupRelayEnvelope }
    | { kind: 'peer'; peer: 'cli'; state: 'connected' | 'disconnected' }
    | { kind: 'resync'; reason: 'gap' | 'restart' }
    | { kind: 'heartbeat'; at: string }
    | { kind: 'bye'; code: number; reason: string }
```

The `envelope` variant is sealed ciphertext; the other variants are relay metadata. The adapters in report 06/08/09 own the mapping between these and the inner `Channel`/`setupSessionContract`. The relay never sends an inner payload the CLI did not produce, except that it may ask the CLI for a fresh snapshot (`snapshot-request`); the CLI answers with a normal `session.snapshot` envelope.

#### 3.6.1 Ordering

- Envelopes have one producer per direction. The CLI assigns `sequence` for events; the browser assigns `sequence` for commands. The relay forwards in arrival order; it does not reorder or rewrite.
- Commands are serialized per session; cross-replica ordering is guaranteed by the single browser lease and the per-session queue.
- Cross-instance fanout preserves order per channel because Redis pub/sub is ordered per publisher and there is one publisher per direction at a time. During a lease takeover, the new publisher starts with a higher `ownerEpoch`; receivers drop envelopes with a lower epoch. A gap is possible during takeover; the browser gets `resync` and the CLI sends a snapshot.
- The relay records `lastCommandSequence`/`lastEventSequence` for replay. It does not enforce monotonic `sequence` on incoming envelopes; the CLI/browser dedupe by the inner `commandId`/`eventId` and reject a replay via the AEAD AAD/seen-set. The relay dedupes the ring by `sequence` so a replay does not evict real envelopes.
- `expiresAt` is enforced on ingress and replay: an envelope whose `expiresAt` is in the past is rejected (`envelope_expired`); one too far in the future is rejected (`envelope_expiry_too_far`); the relay never replays an expired envelope.

#### 3.6.2 Size and queue limits

| Limit                  | Default                         | Enforced at                        | Behaviour on breach                                                                     |
| ---------------------- | ------------------------------- | ---------------------------------- | --------------------------------------------------------------------------------------- |
| Max WebSocket frame    | 1 MiB (`RELAY_MAX_FRAME_BYTES`) | `ws` `maxPayload`                  | `ws` closes with `1009`; metric `relay_frame_oversize_total`.                           |
| Max HTTP body          | 1 MiB                           | HTTP adapter / oRPC input          | `413` before parse.                                                                     |
| `session.create`       | 4 KiB                           | contract                           | `413`/`422`.                                                                            |
| `session.hello`        | 8 KiB                           | contract                           | `413`.                                                                                  |
| Command envelope       | 256 KiB                         | `session.command` contract         | `413`.                                                                                  |
| Event envelope         | 256 KiB                         | `session.publish` contract         | `413`.                                                                                  |
| Event batch            | 64 envelopes / 128 KiB          | `session.publish` contract         | `422 batch_too_large`; nothing forwarded.                                               |
| Snapshot               | 1 MiB                           | `session.snapshot`                 | Reject; the CLI must shrink.                                                            |
| Event ring             | 128 envelopes / 1 MiB           | `RedisSessionStore.appendEnvelope` | Oldest low-priority envelope evicted; `lastEventSequence` unchanged; `resync` on a gap. |
| Browser outbound queue | 256 messages / 1 MiB            | per-browser iterator               | Low-priority drops; if still full, close with `4409 backpressure`.                      |
| CLI outbound queue     | 64 commands                     | per-session command queue          | `429 backpressure` to the browser.                                                      |

#### 3.6.3 Slow-consumer policy

The relay classifies by the outer `kind` only (it cannot read the payload):

- **Never drop:** `session.paired`, `session.snapshot`, `configuration.validation`, `implementation.started`, `implementation.completed`, `implementation.failed`, `session.state`.
- **Drop first:** `implementation.log`, then `implementation.progress`. The relay cannot see `operationId`/`revision` (they are inside the ciphertext), so it keeps only the latest `implementation.progress` per `kind`; the inner UI can reconstruct the per-revision detail from the snapshot.
- **If a terminal envelope cannot be enqueued:** close the browser stream with `4409 backpressure`; the UI reconnects and calls `session.snapshot` + `session.events` with `afterSequence`, so it rebuilds from the encrypted snapshot rather than silently losing the outcome.
- **CLI backpressure:** `session.publish` returns `{accepted, dropped}`; the CLI is expected to coalesce logs/progress at the source (report 08). If the CLI ignores the signal and the relay's Redis output buffer grows, the relay closes the tunnel with `4409` and the CLI reconnects with a fresh snapshot.

#### 3.6.4 Replay and resync

- `session.events` accepts `afterSequence`. If the requested sequence is within the ring, the relay replays envelopes with `sequence > afterSequence` whose `expiresAt > now`, then switches to live.
- If the requested sequence is older than the ring, the relay sends `{kind:'resync', reason:'gap'}` and does not replay. The browser calls `session.snapshot`; if a cached opaque snapshot exists, it decrypts/applies it; if not, the relay sends `snapshot-request` to the CLI and forwards the resulting `session.snapshot` envelope.
- `session.commands` does **not** replay commands. The browser retries with the same `commandId`; the CLI dedupes. This is the at-most-once contract in `03` §3.7, made explicit.

### 3.7 Session store: Redis schema

Redis is the authoritative store for live sessions. There is no Postgres in v1. **The store holds hashes and opaque ciphertext only; no claim token, no pair secret, no E2E key, no plaintext payload.**

**Why Redis, not Postgres:**

| Concern                 | Redis                                                                                                                 | Postgres                                                             |
| ----------------------- | --------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------- |
| TTL / expiry            | Native `PEXPIRE` per key; no sweeper required for correctness.                                                        | Needs `expires_at` + a sweeper or `pg_cron`; expired rows linger.    |
| Hot-path latency        | Sub-millisecond, in-memory.                                                                                           | Network + WAL per envelope/update; heavier for a pipe.               |
| Pub/sub fanout          | Native `PUBLISH`/`SUBSCRIBE`, ordered per channel.                                                                    | `LISTEN`/`NOTIFY` payload limit (8 KB), no replay, connection-heavy. |
| Atomic pairing / leases | Lua CAS + `SET NX PX`.                                                                                                | `UPDATE ... WHERE` works, but more round trips and rows.             |
| Durability              | AOF everysec is enough for a session that lasts minutes; loss on failover is acceptable (clients reconnect/recreate). | Strong durability, but the data is worthless after the session ends. |
| Operational cost        | One managed Redis, no schema/migrations/backups.                                                                      | A database, schema, migrations, backups, retention jobs.             |
| Secret material         | HMACs + opaque ciphertext in a TTL'd hash; a dump without the pepper cannot verify a low-entropy value.               | Same, plus a durable table that must be protected and backed up.     |

If the operator later requires a durable audit trail, add an **append-only sink** (OTel/log pipeline or an external audit store) fed from audit events; do not put payloads or ciphertext bodies in Postgres.

**Key schema:**

```
relay:{env}:meta:schema                     string  "1"                     no TTL
relay:{env}:idem:{idempotencyKey}           hash    {sessionId, requestHash} EX 600
relay:{env}:session:{sessionId}             hash    fields below            PEXPIRE expiresAt + grace + 60s
relay:{env}:session:{sessionId}:presence    hash    {cli, browser, at}      PEXPIRE 30s, refreshed every 10s
relay:{env}:session:{sessionId}:owner       string  "<instance>:<epoch>"     PEXPIRE 15s, renewed every 5s
relay:{env}:session:{sessionId}:events      list    bounded ring (ciphertext) PEXPIRE session TTL
relay:{env}:session:{sessionId}:audit       list    last 100 audit records  PEXPIRE 1h
relay:{env}:expiry                          zset    {sessionId: expiresAt}  no TTL, pruned by reaper
relay:{env}:handshake:attempts:{sessionId}  string  counter                 PEXPIRE 15m
relay:{env}:handshake:attempts:ip:{ipHash}  string  counter                 PEXPIRE 1h
relay:{env}:create:ip:{ipHash}              string  counter                 PEXPIRE 1h
relay:{env}:tombstone:{sessionId}           hash    {reason, at}            PEXPIRE 5m
relay:{env}:reaper:{shard}                  string  instance id             PEXPIRE 25s
```

**Session hash fields:**

| Field                     | Type    | Notes                                                                                                                         |
| ------------------------- | ------- | ----------------------------------------------------------------------------------------------------------------------------- |
| `v`                       | int     | Record schema version; `1`.                                                                                                   |
| `id`                      | string  | 43-char base64url; routing handle, not a credential.                                                                          |
| `state`                   | enum    | Advisory: `created`, `cli_connected`, `claim_offered`, `paired`, `active`, `implementing`, `completed`, `revoked`, `expired`. |
| `protocolVersion`         | int     | From `session.create`; must be in `RELAY_SUPPORTED_PROTOCOLS`.                                                                |
| `uiVersion`               | string  | `34-1`; validated against `^\d+-\d+$`.                                                                                        |
| `deploymentVersion`       | string  | `34.2.7`; informational, returned to both sides.                                                                              |
| `mode`                    | enum    | `production`/`local`; from `session.create`.                                                                                  |
| `claimCommitment`         | string? | Optional SHA-256 commitment; no secret.                                                                                       |
| `keyMac`                  | string  | HMAC proof from the CLI; public descriptor.                                                                                   |
| `cliPublicKey`            | string  | X25519 public key, base64url.                                                                                                 |
| `cliNonce`                | string  | 32 bytes, base64url.                                                                                                          |
| `tunnelHash`              | string  | HMAC-SHA-256 of the tunnel credential.                                                                                        |
| `browserCookieHash`       | string? | HMAC-SHA-256 of the browser cookie ticket; set when issued.                                                                   |
| `handshakeAttempts`       | int     | Failed `hello`/`code` attempts.                                                                                               |
| `handshakeLockedUntil`    | int?    | Epoch ms.                                                                                                                     |
| `createdAt`               | int     | Epoch ms.                                                                                                                     |
| `updatedAt`               | int     | Epoch ms.                                                                                                                     |
| `expiresAt`               | int     | Absolute deadline (60 min / 120 min implementing).                                                                            |
| `idleExpiresAt`           | int?    | Set when both sockets are absent or the CLI is gone.                                                                          |
| `pairedAt`                | int?    | Epoch ms; set on `session.paired` envelope.                                                                                   |
| `completedAt`             | int?    | Epoch ms.                                                                                                                     |
| `cliConnectedAt`          | int?    | Epoch ms.                                                                                                                     |
| `browserConnectedAt`      | int?    | Epoch ms.                                                                                                                     |
| `lastFrameAt`             | int     | Epoch ms; updated on any envelope/control.                                                                                    |
| `lastCommandSequence`     | int     | Highest browser command `sequence` accepted.                                                                                  |
| `lastEventSequence`       | int     | Highest CLI event `sequence` accepted.                                                                                        |
| `replayFromSequence`      | int     | Oldest event `sequence` still in the ring.                                                                                    |
| `replayToSequence`        | int     | Newest event `sequence` in the ring.                                                                                          |
| `replayBytes`             | int     | Bytes currently held in the event ring.                                                                                       |
| `oldestEnvelopeExpiresAt` | int?    | Minimum `expiresAt` in the ring; replay prunes below `now`.                                                                   |
| `newestEnvelopeExpiresAt` | int?    | Maximum `expiresAt` in the ring.                                                                                              |
| `commandsWindowStartedAt` | int     | Start of the current per-session command window.                                                                              |
| `commandsInWindow`        | int     | Commands in the current window.                                                                                               |
| `eventsWindowStartedAt`   | int     | Start of the current per-session event window.                                                                                |
| `eventsInWindow`          | int     | Events in the current window.                                                                                                 |
| `rateLimitedUntil`        | int?    | Epoch ms; set when the per-session limit is exceeded.                                                                         |
| `rejectedEnvelopeCount`   | int     | Envelopes rejected for size/kind/expiry/sequence.                                                                             |
| `duplicateEnvelopeCount`  | int     | Envelopes deduped by `sequence`.                                                                                              |
| `sequenceGapCount`        | int     | Gaps observed; used for resync metrics.                                                                                       |
| `snapshot`                | string? | Last opaque `session.snapshot` envelope (ciphertext), ≤ 1 MiB.                                                                |
| `snapshotAt`              | int?    | Epoch ms.                                                                                                                     |
| `closeReason`             | string? | `completed`, `revoked`, `expired`, `cli_never_connected`, `pair_window_elapsed`, `idle`, `absolute_ttl`.                      |
| `ownerEpoch`              | int     | Fencing token; incremented on tunnel/browser takeover.                                                                        |
| `relayVersion`            | string  | Image version, for support.                                                                                                   |

**Type shape (server-side):**

```ts
type SessionRecord = {
    readonly id: string
    readonly state: RelaySessionState
    readonly protocolVersion: number
    readonly uiVersion: string
    readonly deploymentVersion: string
    readonly mode: 'production' | 'local'
    readonly claimCommitment: string | null
    readonly keyMac: string
    readonly cliPublicKey: string
    readonly cliNonce: string
    readonly tunnelHash: string
    readonly browserCookieHash: string | null
    readonly handshakeAttempts: number
    readonly handshakeLockedUntil: number | null
    readonly createdAt: number
    readonly updatedAt: number
    readonly expiresAt: number
    readonly idleExpiresAt: number | null
    readonly pairedAt: number | null
    readonly completedAt: number | null
    readonly cliConnectedAt: number | null
    readonly browserConnectedAt: number | null
    readonly lastFrameAt: number
    readonly lastCommandSequence: number
    readonly lastEventSequence: number
    readonly replayFromSequence: number
    readonly replayToSequence: number
    readonly replayBytes: number
    readonly oldestEnvelopeExpiresAt: number | null
    readonly newestEnvelopeExpiresAt: number | null
    readonly commandsWindowStartedAt: number
    readonly commandsInWindow: number
    readonly eventsWindowStartedAt: number
    readonly eventsInWindow: number
    readonly rateLimitedUntil: number | null
    readonly rejectedEnvelopeCount: number
    readonly duplicateEnvelopeCount: number
    readonly sequenceGapCount: number
    readonly snapshot: string | null // opaque ciphertext envelope
    readonly snapshotAt: number | null
    readonly closeReason: string | null
    readonly ownerEpoch: number
    readonly relayVersion: string
}
```

#### 3.7.1 Envelope sequence, expiry, replay window and rate limits

- **Sequence:** per direction, monotonic per producer. The relay stores `lastCommandSequence` and `lastEventSequence`; a duplicate `sequence` is dropped and counted (`duplicateEnvelopeCount`), not treated as an error. A `sequence` that skips ahead is accepted but counted (`sequenceGapCount`); a replay request below `replayFromSequence` triggers `resync`.
- **Expiry:** every envelope carries `expiresAt`. On ingress the relay rejects `expiresAt <= now - RELAY_ENVELOPE_CLOCK_SKEW_MS` with `envelope_expired`, and `expiresAt > now + RELAY_ENVELOPE_MAX_FUTURE_MS` with `envelope_expiry_too_far`. The ring prunes entries with `expiresAt <= now`; the relay never replays an expired envelope. `oldestEnvelopeExpiresAt`/`newestEnvelopeExpiresAt` are maintained from the ring.
- **Replay window:** the ring is the window. `replayFromSequence`, `replayToSequence` and `replayBytes` describe it; the relay replays only `sequence > afterSequence` and `expiresAt > now`. If `afterSequence` is older than `replayFromSequence`, or any requested envelope expired, the relay sends `resync` and the browser applies an encrypted snapshot.
- **Rate limits:** per-session command/event windows are kept in the session hash (`commandsWindowStartedAt`/`commandsInWindow`, `eventsWindowStartedAt`/`eventsInWindow`, `rateLimitedUntil`); per-IP counters are separate Redis keys (`create:ip:*`, `handshake:attempts:ip:*`). A Lua script increments and checks atomically. Limits come from `RELAY_COMMANDS_PER_MINUTE`/`RELAY_EVENTS_PER_MINUTE`/`RELAY_CREATE_PER_IP_*`/`RELAY_HANDSHAKE_*`.

**Atomic operations (Lua):**

- `attachTunnel`: `SET owner <instance>:<epoch> NX PX 15000`; if held by another live instance, return `tunnel_in_use`; if the lease is stale, `INCR ownerEpoch`, take it. The new tunnel closes the old one with `4009`.
- `attachBrowser`: one browser lease; a second cookie holder replaces the first (`4009`) rather than creating a second reader.
- `issueCookie`: `HSETNX browserCookieHash` (or rotate on a fresh handshake); the cookie is a routing ticket, not an E2E credential.
- `appendEnvelope`: `LPUSH` + `LTRIM` to 128, plus a byte-budget trim; update `lastEventSequence`, `replayFromSequence`, `replayToSequence`, `replayBytes`, `oldestEnvelopeExpiresAt`, `newestEnvelopeExpiresAt`; `PEXPIRE` the list to the session TTL. Expired entries are pruned before replay.
- `expire`: transition only if state is not terminal; set `closeReason`, `expiresAt = now + grace`; keep a tombstone.

**Presence:** `presence` is a separate hash with a 30 s TTL, refreshed every 10 s by the socket owner. The other side's iterator checks it every 10 s and emits a `peer` control message on change. If an instance dies, presence expires in ≤ 30 s and the peer sees `disconnected`. This is intentionally not a state transition.

**Idempotency:** `session.create` accepts an `Idempotency-Key` header (or `requestId` body field). The relay stores `{sessionId, requestHash}` for 10 min. A retry with the same key and the same request returns the original response (including the tunnel credential, which the caller already had). A retry with the same key but a different body returns `409 idempotency_conflict`. The key is treated as sensitive: never logged.

### 3.8 Horizontal scaling and fanout

**Topology:** N stateless relay replicas behind an L4/L7 load balancer that supports WebSocket upgrade and SSE. Each replica has two Redis connections: a command connection (reads/writes, Lua) and a subscriber connection (`SUBSCRIBE`/`UNSUBSCRIBE`). No replica owns a session permanently.

**Fanout:**

```
browser HTTP (replica A) ──► envelope router ──► Redis PUBLISH relay:{env}:session:{id}:commands
                                                         │
CLI WS (replica B) ◄── subscriber ───────────────────────┘
CLI WS (replica B) ──► Redis PUBLISH relay:{env}:session:{id}:events
                                                         │
browser SSE (replica A) ◄── subscriber ──────────────────┘
```

- Channels are per session and per direction: `relay:{env}:session:{id}:commands` and `relay:{env}:session:{id}:events`. A replica subscribes only while it has a local subscriber for that session; refcounts drive `SUBSCRIBE`/`UNSUBSCRIBE`.
- Local fast path: if the target peer is on the same replica, deliver directly and skip Redis. The presence hash says which replica holds the peer; if it is the local instance, no publish.
- Cross-replica messages carry `{sessionId, direction, senderInstance, ownerEpoch, envelope}`. The receiver drops messages with an `ownerEpoch` lower than the session's current epoch (fencing). It does not dedupe by message id; the outer `sequence` and the inner `eventId`/`commandId` handle that at the CLI/UI.
- Redis pub/sub is fire-and-forget. A message lost because the subscriber was reconnecting is recovered by `resync` + snapshot, not by a durable queue. This is deliberate: envelopes are transient; the encrypted snapshot is the source of truth.

**Sticky sessions:** not required. Both sockets can be on different replicas. If the hosting LB supports consistent hashing on the session ID in the path/query, enable it as an optimization: it keeps both sockets on one replica, removes the Redis hop and reduces presence races. Correctness must not depend on it; the acceptance test runs with stickiness disabled.

**Leases and split brain:**

- The CLI tunnel is the long-lived side; each session has a tunnel lease `relay:{env}:session:{id}:owner` = `<instance>:<epoch>`, `SET NX PX 15000`, renewed every 5 s. A new upgrade with a valid tunnel credential:
    - if the lease is held by a live instance, returns `409 tunnel_in_use` (or, if the credential is the same and the client explicitly reconnects, the relay can take over after the old socket is closed; default is refuse to avoid two writers);
    - if the lease is stale, `INCR ownerEpoch` and take it. The new epoch fences the old instance.
- A partitioned old instance may still hold a socket. When it resumes, its next lease renewal fails (`SET` with the old epoch fails because the key has a higher epoch). It must close its socket with `4009` and stop publishing. Any in-flight publish with the old epoch is dropped by the receivers. This is the split-brain answer.
- The browser lease is simpler: last writer wins. A second cookie connection replaces the first (`4009`), because the browser is not a source of truth and a duplicate reader is harmless to fence.
- Duplicate sessions (two `session.create` calls) are independent; the relay has no node identity to dedupe them. The CLI should revoke its previous session before creating a new one; the old one expires by the CLI attach timeout if it was never connected.

### 3.9 Local relay mode

**Same binary, same contract, same opaque envelope, different store.**

| Aspect      | Hosted (`RELAY_MODE=hosted`)                    | Local (`RELAY_MODE=local`)                                                |
| ----------- | ----------------------------------------------- | ------------------------------------------------------------------------- |
| Process     | `apps/relay` image, N replicas                  | Same image or `bun --cwd apps/relay run start:local`                      |
| Store       | `RedisSessionStore` + `RedisFanout`             | `MemorySessionStore` + `MemoryFanout`                                     |
| Redis       | Required                                        | Not required                                                              |
| TLS         | Terminated by the hosting LB/proxy              | Loopback HTTP/WS (`http://127.0.0.1:3021`)                                |
| UI artifact | CDN, `RELAY_UI_URL_TEMPLATE`                    | Setup container, `http://setup.deployer.localhost/s/{sessionId}`          |
| Scaling     | N replicas, no sticky requirement               | One process                                                               |
| Persistence | Redis AOF; sessions survive a process restart   | Sessions lost on restart; acceptable for dev                              |
| Auth        | Tunnel credential at upgrade + `__Host-` cookie | Same path, same cookie (loopback `Secure` exception documented), same E2E |
| Metrics     | OTel/Prometheus                                 | Optional, same endpoints                                                  |

**Compose service (optional, standalone):**

Create `infra/docker/compose/docker-compose.relay.yml` as a **new, separate file**:

```yaml
name: ${COMPOSE_PROJECT_NAME:-nextjs-nestjs}-relay
services:
    relay:
        build:
            context: ../../..
            dockerfile: ./infra/docker/builder/relay/Dockerfile.relay.prod
        image: ${DEPLOYER_RELAY_IMAGE:-deployer-relay:local}
        profiles: ['relay']
        ports:
            - '127.0.0.1:${RELAY_PORT:-3021}:3021'
        environment:
            RELAY_MODE: local
            RELAY_STORE: memory
            RELAY_PUBLIC_URL: http://127.0.0.1:${RELAY_PORT:-3021}
            RELAY_UI_URL_TEMPLATE: http://setup.deployer.localhost/s/{sessionId}
            RELAY_ALLOWED_ORIGINS: http://setup.deployer.localhost,http://localhost:3016
            RELAY_LOG_LEVEL: debug
        healthcheck:
            test: ['CMD', 'wget', '-qO-', 'http://127.0.0.1:3021/healthz']
            interval: 10s
            timeout: 3s
            retries: 5
        restart: unless-stopped
```

It is **not** included by `docker-compose.dev.yml`, `docker-compose.services.dev.yml` or `docker-compose.prod.yml`, and no existing service gains a `depends_on` to it. It does not join the platform network; the browser and the CLI reach it on the host loopback. Run it alongside the stack with:

```bash
docker compose -f infra/docker/compose/docker-compose.relay.yml up -d
```

or from source:

```bash
RELAY_MODE=local RELAY_STORE=memory bun --cwd apps/relay run start
```

**Direct mode (no relay):** `DEPLOYER_RELAY_MODE=direct` makes the CLI skip the relay entirely and use the local session API from report 09. The setup UI talks to that API through the setup container's proxy. The relay contract is not involved. This is the fallback when the operator does not want a second process; it must use the same inner `ConfiguratorCommand`/`ConfiguratorEvent` payloads and the same E2E envelope semantics where a browser is involved.

**How the CLI points at the local relay:** `DEPLOYER_ENV=local`, `DEPLOYER_RELAY_MODE=local`, `DEPLOYER_RELAY_URL=http://127.0.0.1:3021`. The CLI calls `session.create` and receives the base `browserUrl` from the relay; it appends the claim fragment itself (the relay never sees it). The relay's `RELAY_UI_URL_TEMPLATE` is the single source for the base URL.

### 3.10 Deployment, health and operations

**Image:** `infra/docker/builder/relay/Dockerfile.relay.prod`, modelled on `Dockerfile.api.prod` (prune → install → build → runner) with `PRUNE_SCOPE=@deployer/relay`, `APP_DIR=apps/relay`, `APP_PORT=3021`. Differences from the API image:

- No Docker CLI, buildpacks, Nixpacks/Railpack or engine socket; the relay has no Docker role.
- Runs as a non-root user (uid 1001), read-only root filesystem except a `tmpfs` `/tmp`.
- `HEALTHCHECK` uses `/healthz` (liveness), not `/health` on the platform's shared bootstrap.
- `CMD` runs the compiled/served `apps/relay` entrypoint; no platform `ORCHESTRATOR_URL`, no `waitForGate`.
- Image labels carry `org.opencontainers.image.version` = `RELAY_VERSION` and the source commit; `/healthz` and the tunnel's initial control message return the same version.

**Hosting:** any container platform with WebSocket/SSE support and a managed Redis (Fly.io, Render, ECS/Fargate, a small VM with compose, or Kubernetes). Minimum production shape: 2 replicas in one region, managed Redis with AOF, TLS at the LB, `RELAY_PUBLIC_URL` set to the public hostname. Multi-region is possible with a global Redis or per-region relays and a DNS/geo router; sessions are region-local and do not need to move. Do not put the relay behind a CDN that buffers SSE or caps request duration; if a CDN terminates TLS, it becomes part of the relay's transport boundary (it still cannot read AEAD payloads).

**Health:**

- `GET /healthz` — 200 if the process is alive; no dependencies. Used by the container orchestrator for liveness.
- `GET /readyz` — 200 only if Redis `PING` succeeds, the schema version is supported, and the process is not draining; 503 otherwise. Used by the LB to stop routing new connections during a deploy.
- `GET /metrics` — Prometheus; separate port `RELAY_METRICS_PORT=9464`, optionally bearer-protected. Do not expose it on the public listener.

**Migrations:** none in the SQL sense. Redis has a schema version at `relay:{env}:meta:schema`. On boot:

1. If absent, `SETNX` it to `1`.
2. If equal, proceed.
3. If lower, run idempotent key-shape migrations (or ignore old keys until TTL); the relay must support reading the previous shape for one release.
4. If higher, refuse to start with `relay_schema_too_new`; an older binary must not write a newer schema.

Destructive changes require a drain + prefix flush, not an in-place migration, because every session is short-lived.

**Backup and retention:**

- Redis AOF (`appendfsync everysec`) for process-restart survival; RDB optional. Sessions are **not** backed up: after a Redis loss, clients get `401/410` and create a new session.
- Redis `maxmemory-policy noeviction`; a full Redis returns `503 store_unavailable` for new sessions rather than silently evicting a live session. Alert at 70% memory.
- Envelope ring: 128 envelopes / 1 MiB per session, TTL = session TTL; ciphertext only.
- Snapshot: one opaque envelope per session, ≤ 1 MiB, TTL = session TTL.
- Audit records: last 100 per session in Redis (TTL 1 h) and shipped to the log pipeline (retention 30–90 days). No payloads, no ciphertext bodies, no credentials.
- Metrics: 30 days in the metrics backend; traces: 7–14 days depending on sampling.
- Tombstones: 5 min, so `session.describe`/`session.state` can return a typed `410` reason.

**Drain / rolling deploy:** on `SIGTERM`:

1. `/readyz` returns 503 immediately; the LB stops new connections.
2. Stop accepting new WS upgrades (`503` at upgrade) and new SSE subscriptions.
3. Send `{kind:'bye', code:4010, reason:'relay_draining'}` on active streams, then close WS with `4010` (relay_draining) or `1012` (service restart) and end SSE.
4. Wait up to `RELAY_DRAIN_MS` (30 s) for in-flight unary calls; subscriptions are ended, not awaited forever.
5. Release leases; do not delete sessions. Clients reconnect to another replica and resume from Redis.

**Backpressure at the edge:** the LB must not buffer SSE (`proxy_buffering off`, `X-Accel-Buffering: no`, `Cache-Control: no-cache, no-transform`), and its idle timeout must exceed the heartbeat interval (e.g., 120 s). WS upgrade must be enabled, with a max frame size at least 1 MiB. Disable `permessage-deflate` and response compression on authenticated streams (BREACH); send `Content-Encoding: identity` on SSE.

---

## 4. Contracts and schemas

### 4.1 Relay oRPC contract

New package: `packages/contracts/relay/` (`@deployer/relay-contracts`), built with `standard`, `route`, `standardDomainErrorContracts` and `eventIterator` from `@deployer/orpc-utils`. It imports only the **outer** envelope schema from `@deployer/configurator-protocol` (target: `src/security/envelope.ts`, owned by report 06/13). It does **not** import `@deployer/contracts-entities`, the inner `setupSessionContract`, or any platform contract.

```ts
// packages/configurator-protocol/src/security/envelope.ts (target, owned by 06/13)
export const relayEnvelopeKindSchema = z.enum([
    'configuration.update',
    'configuration.validate',
    'implementation.start',
    'implementation.cancel',
    'session.ping',
    'session.hello',
    'session.code',
    'session.paired',
    'session.snapshot',
    'session.state',
    'configuration.validation',
    'implementation.started',
    'implementation.progress',
    'implementation.log',
    'implementation.completed',
    'implementation.failed',
])

export const setupRelayEnvelopeSchema = z
    .object({
        sessionId: z.string().min(1).max(64),
        kind: relayEnvelopeKindSchema,
        sequence: z.number().int().nonnegative(),
        expiresAt: z.number().int().positive(),
        nonce: z.string().regex(/^[A-Za-z0-9_-]{16}$/), // 12 bytes base64url
        ciphertext: z.string().min(1), // AEAD ciphertext + 16-byte tag
    })
    .strict()
```

```ts
// packages/contracts/relay/schemas/session.ts
export const relaySessionStateSchema = z.enum([
    'created',
    'cli_connected',
    'claim_offered',
    'paired',
    'active',
    'implementing',
    'completed',
    'revoked',
    'expired',
])

export const createSessionInputSchema = z
    .object({
        sessionId: z
            .string()
            .regex(/^[A-Za-z0-9_-]{43}$/)
            .optional(),
        protocolVersion: z.number().int().positive(),
        uiVersion: z.string().regex(/^\d+-\d+$/),
        deploymentVersion: z.string().min(1).max(64),
        mode: z.enum(['production', 'local']),
        claimCommitment: z.string().min(1).max(128).optional(),
        cliPublicKey: z.string().min(1).max(64),
        cliNonce: z.string().min(1).max(64),
        keyMac: z.string().min(1).max(128),
        requestedTtlMs: z.number().int().positive().max(7_200_000).optional(),
    })
    .strict()

export const createSessionResultSchema = z.object({
    sessionId: z.string(),
    browserUrl: z.url(), // base URL, no fragment
    tunnelUrl: z.url(),
    tunnelCredential: z.string().regex(/^dcli_/),
    expiresAt: z.iso.datetime(),
    heartbeatMs: z.number().int().positive(),
})
```

```ts
// packages/contracts/relay/schemas/describe.ts
export const describeSessionResultSchema = z.object({
    sessionId: z.string(),
    uiVersion: z.string(),
    protocolVersion: z.number().int(),
    cliPublicKey: z.string(),
    cliNonce: z.string(),
    keyMac: z.string(),
    expiresAt: z.iso.datetime(),
})
```

```ts
// packages/contracts/relay/schemas/messages.ts
export const relayTunnelMessageSchema = z.discriminatedUnion('kind', [
    z.object({
        kind: z.literal('envelope'),
        envelope: setupRelayEnvelopeSchema,
    }),
    z.object({
        kind: z.literal('peer'),
        peer: z.literal('browser'),
        state: z.enum(['connected', 'disconnected', 'replaced']),
    }),
    z.object({ kind: z.literal('snapshot-request') }),
    z.object({ kind: z.literal('heartbeat'), at: z.iso.datetime() }),
    z.object({
        kind: z.literal('bye'),
        code: z.number().int(),
        reason: z.string(),
    }),
])

export const relayBrowserMessageSchema = z.discriminatedUnion('kind', [
    z.object({
        kind: z.literal('envelope'),
        envelope: setupRelayEnvelopeSchema,
    }),
    z.object({
        kind: z.literal('peer'),
        peer: z.literal('cli'),
        state: z.enum(['connected', 'disconnected']),
    }),
    z.object({
        kind: z.literal('resync'),
        reason: z.enum(['gap', 'restart']),
    }),
    z.object({ kind: z.literal('heartbeat'), at: z.iso.datetime() }),
    z.object({
        kind: z.literal('bye'),
        code: z.number().int(),
        reason: z.string(),
    }),
])
```

**`setupRelayContract` procedures (sketch, following report 13 §4.11.1):**

```ts
export const sessionCreateContract = relaySessionOps
    .create()
    .path('/session/create')
    .input((b) => b.body(createSessionInputSchema))
    .output(createSessionResultSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

export const sessionDescribeContract = relaySessionOps
    .create()
    .path('/session/describe')
    .route({ method: 'GET' })
    .input((b) => b.query(z.object({ sessionId: z.string() })))
    .output(describeSessionResultSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

export const sessionCodeContract = relaySessionOps
    .create()
    .path('/session/code')
    .input((b) =>
        b.body(
            z
                .object({
                    sessionId: z.string(),
                    codeProof: z.string(),
                    browserNonce: z.string(),
                    browserPublicKey: z.string(),
                })
                .strict()
        )
    )
    .output(z.object({ accepted: z.literal(true) }))
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

export const sessionHelloContract = relaySessionOps
    .create()
    .path('/session/hello')
    .input((b) =>
        b.body(
            z
                .object({
                    sessionId: z.string(),
                    browserNonce: z.string(),
                    browserPublicKey: z.string(),
                    claimProof: z.string(),
                    protocolVersion: z.number().int(),
                    uiVersion: z.string(),
                })
                .strict()
        )
    )
    .output(z.object({ accepted: z.literal(true) }))
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

export const sessionCommandContract = relaySessionOps
    .create()
    .path('/session/command')
    .input((b) => b.body(setupRelayEnvelopeSchema))
    .output(z.object({ accepted: z.literal(true) }))
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

export const sessionPublishContract = relaySessionOps
    .create()
    .path('/session/publish')
    .input((b) =>
        b.body(
            z
                .object({
                    envelopes: z.array(setupRelayEnvelopeSchema).min(1).max(64),
                })
                .strict()
        )
    )
    .output(
        z.object({
            accepted: z.number().int().nonnegative(),
            dropped: z.number().int().nonnegative(),
            lastEventSequence: z.number().int().nonnegative(),
        })
    )
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

export const sessionCommandsContract = relaySessionOps
    .create()
    .path('/session/commands')
    .output(eventIterator(relayTunnelMessageSchema))
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

export const sessionEventsContract = relaySessionOps
    .create()
    .path('/session/events')
    .route({ method: 'GET' })
    .input((b) =>
        b.query(
            z.object({
                sessionId: z.string(),
                afterSequence: z.coerce.number().int().nonnegative().optional(),
            })
        )
    )
    .output(eventIterator(relayBrowserMessageSchema))
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()
```

`session.paired`, `session.snapshot`, `session.revoke` and `session.health` follow the same pattern. The composed router is exported as `setupRelayContract`; the exact builder method names are the repository's, and the shapes above are the contract that matters.

**The relay does not import the inner contract.** It imports `setupRelayEnvelopeSchema` (outer), `relayTunnelMessageSchema`/`relayBrowserMessageSchema` (outer control), and the session metadata schemas. The inner `setupSessionContract` and the `ConfiguratorCommand`/`ConfiguratorEvent` payloads are the CLI/UI's concern; the relay never sees them in clear.

### 4.2 Error codes

| Code                      | oRPC/HTTP | When                                                                                                                                                |
| ------------------------- | --------- | --------------------------------------------------------------------------------------------------------------------------------------------------- |
| `invalid_request`         | 400       | Zod validation failure (oRPC default).                                                                                                              |
| `invalid_ui_version`      | 400       | `uiVersion` does not match the pattern.                                                                                                             |
| `credential_invalid`      | 401       | Missing/wrong tunnel credential or browser cookie.                                                                                                  |
| `claim_invalid`           | 403       | **CLI-originated**: the CLI verifies the claim and returns this generic failure; the relay only forwards it and does not distinguish wrong/expired. |
| `pairing_locked`          | 429       | Relay handshake attempt cap exceeded; `Retry-After`.                                                                                                |
| `forbidden_origin`        | 403       | Browser `Origin` not in the exact allowlist.                                                                                                        |
| `session_not_found`       | 401/404   | Only for an authenticated caller with a stale session; never for a public handshake.                                                                |
| `session_expired`         | 410       | TTL elapsed; includes `closeReason`.                                                                                                                |
| `session_revoked`         | 410       | CLI revoked.                                                                                                                                        |
| `tunnel_in_use`           | 409       | A live tunnel lease exists for the session.                                                                                                         |
| `browser_in_use`          | 409       | Optional: a second browser with a different cookie; the default replaces the first.                                                                 |
| `protocol_unsupported`    | 422       | `protocolVersion` not in `RELAY_SUPPORTED_PROTOCOLS`.                                                                                               |
| `batch_too_large`         | 422       | > 64 envelopes or > 128 KiB.                                                                                                                        |
| `envelope_too_large`      | 413       | Command/event/snapshot/create/hello over the cap.                                                                                                   |
| `envelope_expired`        | 422       | `expiresAt <= now - clock skew`; never routed/replayed.                                                                                             |
| `envelope_expiry_too_far` | 422       | `expiresAt > now + RELAY_ENVELOPE_MAX_FUTURE_MS`.                                                                                                   |
| `backpressure`            | 429       | Command/event queue full; `Retry-After`.                                                                                                            |
| `rate_limited`            | 429       | Create/handshake/connection limit; `Retry-After`.                                                                                                   |
| `idempotency_conflict`    | 409       | Same `Idempotency-Key`, different body.                                                                                                             |
| `store_unavailable`       | 503       | Redis down/loading; retryable.                                                                                                                      |
| `relay_draining`          | 503       | Rolling deploy; retry another replica.                                                                                                              |
| `internal_error`          | 500       | Unexpected defect; correlation id only.                                                                                                             |

### 4.3 WebSocket close codes

| Code   | Reason            | Meaning                                 |
| ------ | ----------------- | --------------------------------------- |
| `1000` | normal            | Client closed.                          |
| `1009` | frame too large   | `ws` `maxPayload`; no app handling.     |
| `1012` | service restart   | Server restart.                         |
| `1013` | try again later   | Overload/drain; retry.                  |
| `4001` | session_expired   | Absolute/idle TTL.                      |
| `4002` | session_revoked   | CLI revoked.                            |
| `4003` | session_completed | Setup finished.                         |
| `4004` | unauthorized      | Credential invalid/revoked.             |
| `4006` | invalid_envelope  | oRPC/Zod validation failure.            |
| `4007` | rate_limited      | Per-connection limit.                   |
| `4409` | backpressure      | Queue full; reconnect and resync.       |
| `4009` | peer_replaced     | A newer tunnel/browser took the lease.  |
| `4010` | relay_draining    | Server draining; retry another replica. |

### 4.4 Redis key schema

See §3.7 for the full table. The key prefix includes `RELAY_ENV` (`production`, `staging`, `local`) so two deployments can share a Redis instance without collisions; production should use a dedicated Redis. The store holds hashes and opaque ciphertext only.

---

## 5. Module / file layout

```
apps/relay/                                  @deployer/relay
  package.json
  tsconfig.json
  eslint.config.ts
  vitest.config.mts
  src/
    main.ts                                  composition root: Nest app, HTTP+WS listeners, signals
    relay.module.ts                          imports EffectRuntimeModule + feature modules
    relay.config.ts                          Zod env, parsed once
    http/
      relay-http.ts                          oRPC HTTP handler, CORS/Origin, cookie handling, body limits
      health.controller.ts                   /healthz, /readyz
      metrics.controller.ts                  /metrics
    ws/
      relay-ws.ts                            attachOrpcWebSocket + tunnel verify/context
      tunnel-auth.ts                         credential-at-upgrade, session binding
    router/
      relay-router.ts                        the only product oRPC router
      procedures/session-create.ts
      procedures/session-describe.ts
      procedures/session-code.ts
      procedures/session-hello.ts
      procedures/session-paired.ts
      procedures/session-command.ts
      procedures/session-publish.ts
      procedures/session-commands.ts
      procedures/session-events.ts
      procedures/session-snapshot.ts
      procedures/session-revoke.ts
      procedures/relay-auth.ts               role/scope middleware
    observability/
      relay-logger.ts
      relay-metrics.ts
      relay-audit.ts
      relay-tracing.ts
    lifecycle/
      session-reaper.ts
      presence-ticker.ts
      drain.ts

packages/contracts/relay/                    @deployer/relay-contracts
  package.json
  src/
    index.ts
    schemas/session.ts
    schemas/describe.ts
    schemas/messages.ts
    schemas/errors.ts
    modules/session/contract.ts
    modules/tunnel/contract.ts
    modules/browser/contract.ts

packages/relay-core/                         @deployer/relay-core
  package.json
  src/
    session/state.ts                         advisory state machine
    session/service.ts                       SessionService (Context.Service, static live)
    session/credentials.ts                   tunnel/cookie mint/HMAC/verify/scopes
    session/ids.ts                           sessionId/cookie generators
    envelope/router.ts                       outer envelope validation + routing
    envelope/ring.ts                         bounded ring
    store/store.ts                           SessionStore tag
    store/memory.ts
    store/redis.ts
    store/redis-scripts.ts                   Lua CAS/lease/append
    fanout/fanout.ts                         Fanout tag
    fanout/memory.ts
    fanout/redis.ts
    rate-limit/redis-limiter.ts
    errors.ts
    types.ts

packages/transport/websocket/                @deployer/transport-websocket
  package.json
  src/
    server/attach.ts                         attachOrpcWebSocket (generalized mesh helper)
    server/drain.ts
    client/open.ts                           openOrpcWebSocket (generalized mesh client)
    index.ts

infra/docker/builder/relay/Dockerfile.relay.prod
infra/docker/compose/docker-compose.relay.yml   (optional local mode only)
```

**Extraction note:** `packages/mesh/server/src/mesh-websocket.ts` and `packages/mesh/client/src/websocket-link.ts` are the reference implementations. Extract the generic `attachOrpcWebSocket` and `openOrpcWebSocket` into `packages/transport/websocket/`, keep `attachMeshWebSocket` and `openWebSocketConnection` as thin wrappers with their current signatures, and move the existing mesh specs to the shared helper. This is the "extract only if genuinely needed" case: the mesh and the relay/CLI both need the same upgrade/keepalive/drain/reconnect semantics.

**No `apps/api/tier/*` entry, no `API_SERVICES` entry, no orchestrator module, no compose service in the node stacks.** The relay is deployed from its own image and manifest.

---

## 6. Configuration / env

### 6.1 Relay service env

| Variable                                     | Default                                         | Hosted value                                            | Local value                                             | Notes                                                                                                                                    |
| -------------------------------------------- | ----------------------------------------------- | ------------------------------------------------------- | ------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------- |
| `RELAY_MODE`                                 | `hosted`                                        | `hosted`                                                | `local`                                                 | Selects the store/fanout defaults; `hosted` requires Redis.                                                                              |
| `RELAY_STORE`                                | `redis` when `RELAY_MODE=hosted`, else `memory` | `redis`                                                 | `memory`                                                | `redis` uses `RedisSessionStore`/`RedisFanout`; `memory` is local/test only.                                                             |
| `RELAY_ENV`                                  | `production`                                    | `production`/`staging`                                  | `local`                                                 | Redis key prefix and log field.                                                                                                          |
| `RELAY_PORT`                                 | `3021`                                          | `3021`                                                  | `3021`                                                  | Public HTTP/WS listener.                                                                                                                 |
| `RELAY_METRICS_PORT`                         | `9464`                                          | `9464`                                                  | `0` (disabled)                                          | Ops listener; never public.                                                                                                              |
| `RELAY_PUBLIC_URL`                           | —                                               | `https://relay.example.com`                             | `http://127.0.0.1:3021`                                 | Used in `tunnelUrl` and docs. Required in hosted.                                                                                        |
| `RELAY_UI_URL_TEMPLATE`                      | —                                               | `https://v{uiVersion}.config.example.com/s/{sessionId}` | `http://setup.deployer.localhost/s/{sessionId}`         | Base URL only; the CLI appends `#s=…&pair=…&fp=…`.                                                                                       |
| `RELAY_UI_VERSION_PATTERN`                   | `^\d+-\d+$`                                     | same                                                    | same                                                    | Prevents host injection.                                                                                                                 |
| `RELAY_ALLOWED_ORIGINS`                      | —                                               | exact list, e.g. `https://v34-1.config.example.com`     | `http://setup.deployer.localhost,http://localhost:3016` | **Exact origins, no wildcard** (report 13 §4.4.6); `Vary: Origin`.                                                                       |
| `RELAY_SUPPORTED_PROTOCOLS`                  | `1`                                             | `1` (and future)                                        | `1`                                                     | Comma-separated major versions.                                                                                                          |
| `RELAY_REDIS_URL`                            | —                                               | `rediss://…`                                            | unused                                                  | Required when `RELAY_STORE=redis`.                                                                                                       |
| `RELAY_REDIS_PREFIX`                         | `relay:{RELAY_ENV}`                             | same                                                    | same                                                    | Key namespace.                                                                                                                           |
| `RELAY_CREDENTIAL_PEPPER`                    | —                                               | 32+ random bytes                                        | dev-only value                                          | HMAC key for tunnel credentials/cookies; required in hosted; never logged.                                                               |
| `RELAY_SESSION_ABSOLUTE_TTL_MS`              | `3600000`                                       | `3600000`                                               | `3600000`                                               | 60 min; report 13 default.                                                                                                               |
| `RELAY_SESSION_IMPLEMENTING_TTL_MS`          | `7200000`                                       | `7200000`                                               | `7200000`                                               | 120 min while implementing; max 2 h.                                                                                                     |
| `RELAY_CLI_ATTACH_TIMEOUT_MS`                | `300000`                                        | `300000`                                                | `300000`                                                | 5 min from `created`.                                                                                                                    |
| `RELAY_HANDSHAKE_WINDOW_MS`                  | `600000`                                        | `600000`                                                | `600000`                                                | 10 min from CLI attach to pairing.                                                                                                       |
| `RELAY_IDLE_AFTER_PAIRED_MS`                 | `300000`                                        | `300000`                                                | `300000`                                                | 5 min without command/event/heartbeat.                                                                                                   |
| `RELAY_TERMINAL_GRACE_MS`                    | `300000`                                        | `300000`                                                | `300000`                                                | Readable after terminal.                                                                                                                 |
| `RELAY_HEARTBEAT_MS`                         | `15000`                                         | `15000`                                                 | `15000`                                                 | WS ping / SSE heartbeat.                                                                                                                 |
| `RELAY_PRESENCE_TTL_MS`                      | `30000`                                         | `30000`                                                 | `30000`                                                 | Presence key TTL.                                                                                                                        |
| `RELAY_BROWSER_COOKIE_NAME`                  | `__Host-deployer_relay`                         | same                                                    | `deployer_relay_local` (loopback exception)             | `__Host-` requires `Secure`; local loopback may use a non-prefixed cookie or HTTPS.                                                      |
| `RELAY_BROWSER_COOKIE_TTL_MS`                | session TTL                                     | session TTL                                             | session TTL                                             | Cookie lifetime.                                                                                                                         |
| `RELAY_MAX_FRAME_BYTES`                      | `1048576`                                       | `1048576`                                               | `1048576`                                               | WS `maxPayload`; 1 MiB.                                                                                                                  |
| `RELAY_MAX_BODY_BYTES`                       | `1048576`                                       | `1048576`                                               | `1048576`                                               | HTTP body.                                                                                                                               |
| `RELAY_MAX_CREATE_BYTES`                     | `4096`                                          | `4096`                                                  | `4096`                                                  | `session.create`.                                                                                                                        |
| `RELAY_MAX_HELLO_BYTES`                      | `8192`                                          | `8192`                                                  | `8192`                                                  | `session.hello`/`session.code`.                                                                                                          |
| `RELAY_MAX_COMMAND_BYTES`                    | `262144`                                        | `262144`                                                | `262144`                                                | `session.command`.                                                                                                                       |
| `RELAY_ENVELOPE_CLOCK_SKEW_MS`               | `60000`                                         | `60000`                                                 | `60000`                                                 | Reject an envelope older than `now - skew`.                                                                                              |
| `RELAY_ENVELOPE_MAX_FUTURE_MS`               | `300000`                                        | `300000`                                                | `300000`                                                | Reject an envelope whose `expiresAt` is too far ahead.                                                                                   |
| `RELAY_MAX_EVENT_BYTES`                      | `262144`                                        | `262144`                                                | `262144`                                                | `session.publish`.                                                                                                                       |
| `RELAY_MAX_SNAPSHOT_BYTES`                   | `1048576`                                       | `1048576`                                               | `1048576`                                               | `session.snapshot`.                                                                                                                      |
| `RELAY_MAX_BATCH_ENVELOPES`                  | `64`                                            | `64`                                                    | `64`                                                    | `session.publish`.                                                                                                                       |
| `RELAY_EVENT_RING_ENVELOPES`                 | `128`                                           | `128`                                                   | `128`                                                   | Replay ring.                                                                                                                             |
| `RELAY_EVENT_RING_BYTES`                     | `1048576`                                       | `1048576`                                               | `1048576`                                               | Replay ring byte cap.                                                                                                                    |
| `RELAY_MAX_CONNECTIONS`                      | `512`                                           | `512`                                                   | `1000`                                                  | Per replica (report 13 mesh default).                                                                                                    |
| `RELAY_MAX_CONNECTIONS_PER_IP`               | `20`                                            | `20`                                                    | `100`                                                   | Per IP.                                                                                                                                  |
| `RELAY_CREATE_PER_IP_PER_MINUTE`             | `10`                                            | `10`                                                    | `100`                                                   | Session creation.                                                                                                                        |
| `RELAY_CREATE_PER_IP_PER_HOUR`               | `60`                                            | `60`                                                    | `1000`                                                  | Session creation.                                                                                                                        |
| `RELAY_HANDSHAKE_ATTEMPTS_PER_SESSION`       | `20`                                            | `20`                                                    | `20`                                                    | Total `hello`/`code` attempts.                                                                                                           |
| `RELAY_HANDSHAKE_ATTEMPTS_PER_IP_PER_MINUTE` | `10`                                            | `10`                                                    | `100`                                                   | Handshake abuse.                                                                                                                         |
| `RELAY_COMMANDS_PER_MINUTE`                  | `60`                                            | `60`                                                    | `600`                                                   | Per session, burst 10.                                                                                                                   |
| `RELAY_EVENTS_PER_MINUTE`                    | `300`                                           | `300`                                                   | `3000`                                                  | Per session.                                                                                                                             |
| `RELAY_DRAIN_MS`                             | `30000`                                         | `30000`                                                 | `5000`                                                  | SIGTERM drain.                                                                                                                           |
| `RELAY_TRUST_PROXY`                          | `false`                                         | `true`                                                  | `false`                                                 | Set `true` **only** behind a trusted LB that overwrites `X-Forwarded-For`; otherwise IPs are spoofable and per-IP limits are bypassable. |
| `RELAY_LOG_LEVEL`                            | `info`                                          | `info`                                                  | `debug`                                                 | —                                                                                                                                        |
| `RELAY_OTEL_EXPORTER_OTLP_ENDPOINT`          | —                                               | collector URL                                           | —                                                       | Optional.                                                                                                                                |
| `RELAY_METRICS_TOKEN`                        | —                                               | optional                                                | —                                                       | Bearer for `/metrics` if the ops port is shared.                                                                                         |
| `RELAY_INSTANCE_ID`                          | hostname+pid                                    | platform-provided (task/pod id)                         | hostname+pid                                            | Presence/lease identity.                                                                                                                 |
| `RELAY_VERSION`                              | package version                                 | image tag                                               | package version                                         | Returned by `/healthz` and the initial tunnel control message.                                                                           |

### 6.2 CLI relay-facing env

Exact names/precedence are owned by report 12; this is the relay's required contract.

| Variable                   | Production                                                  | Local relay                       | Direct                               | Notes                                                                                   |
| -------------------------- | ----------------------------------------------------------- | --------------------------------- | ------------------------------------ | --------------------------------------------------------------------------------------- |
| `DEPLOYER_ENV`             | `production`                                                | `local`                           | `local`                              | Selects defaults; production never falls back to localhost.                             |
| `DEPLOYER_RELAY_MODE`      | `hosted`                                                    | `local`                           | `direct`                             | `hosted` = remote relay; `local` = local relay; `direct` = local session API.           |
| `DEPLOYER_RELAY_URL`       | from the release manifest, e.g. `https://relay.example.com` | `http://127.0.0.1:3021`           | unset                                | Base URL; the CLI appends `/relay/...` via the oRPC link.                               |
| `DEPLOYER_SESSION_API_URL` | unset                                                       | unset                             | e.g. `http://127.0.0.1:3010/session` | Report 09 owns the surface; report 13 says the bridge uses `127.0.0.1:3010` (not 3100). |
| `DEPLOYER_SETUP_UI_URL`    | not used for URL construction                               | `http://setup.deployer.localhost` | same                                 | Informational; the relay returns the base `browserUrl`.                                 |

**Precedence:** CLI flag (`--relay-url`, `--relay-mode`, `--no-relay`) > environment > mode default. In `production`, a missing/unreachable `DEPLOYER_RELAY_URL` is a hard error (`relay_not_configured` / `relay_unreachable`) with the exact env var to set; it must not probe `localhost`, and it must not start a local relay.

**Reported state:** `deployer status`, `start`, `stop`, `upgrade` and `doctor` print `mode=production|local`, `relay=hosted|local|direct`, the relay host, whether `/readyz` is healthy, the protocol versions accepted, and — in local mode — the artifact source (`local-build` vs `registry`). The CLI must not print the tunnel credential, the browser cookie, the claim token or the pairing secret.

---

## 7. Dual-mode impact

The relay exists in both deployment modes without forking the contract or the command surface.

| Concern           | `production`                                              | `local` (relay)                                              | `local` (direct)                                         |
| ----------------- | --------------------------------------------------------- | ------------------------------------------------------------ | -------------------------------------------------------- |
| Relay process     | Hosted, N replicas, independent of every node             | Same `apps/relay` binary, one process                        | None                                                     |
| Store             | Redis (managed, AOF)                                      | In-memory (`RELAY_STORE=memory`)                             | None; the CLI/orchestrator session API is the store      |
| Setup transport   | Hosted static UI + hosted relay                           | Local setup container UI + local relay                       | Local setup container UI + CLI local session API         |
| UI URL            | CDN `https://v<ui>.config.<domain>/s/<id>` + CLI fragment | `http://setup.deployer.localhost/s/<id>` + CLI fragment      | Same local UI, no relay URL                              |
| CLI discovery     | `DEPLOYER_RELAY_URL` from release manifest; required      | `DEPLOYER_RELAY_URL=http://127.0.0.1:3021`; default in local | `DEPLOYER_RELAY_MODE=direct`; `DEPLOYER_SESSION_API_URL` |
| Existing compose  | Unchanged; relay is not in the node stack                 | Unchanged; relay is a **separate, optional** file            | Unchanged                                                |
| Failure if absent | Clear `relay_not_configured`; no local fallback           | `relay_unreachable` + instructions to start it               | None; the direct API is the path                         |

**Compose coexistence rules (hard):**

1. Do not edit `docker-compose.prod.yml`, `docker-compose.dev.yml`, `docker-compose.services.dev.yml` or any `common/**` include to add the relay. The local relay lives in `infra/docker/compose/docker-compose.relay.yml`, a standalone file with its own project name.
2. No existing service gains a `depends_on` to the relay; the relay gains no dependency on the platform network. It publishes only `127.0.0.1:3021`.
3. The setup container remains a valid compose service in local mode. It keeps serving the local UI and its legacy `/setup/*` proxy; the new UI calls the relay (or the direct session API) from the browser. The relay never proxies `/setup/*` and never reaches the orchestrator.
4. `docker compose -f docker-compose.dev.yml config` must be byte-identical before and after this design. The relay file is invoked only when the operator wants it.
5. The CLI must not require the local relay. If it is absent, `DEPLOYER_RELAY_MODE=direct` is the supported fallback; if the operator chose `local` and the relay is down, fail with instructions, do not silently switch to direct or hosted.

**How discovery changes:**

- **Hosted:** the release manifest (report 11) carries `relayUrl` and `supportedProtocols`; the CLI reads them, or uses `DEPLOYER_RELAY_URL` as an override. `deployer doctor` checks TLS, `/readyz`, and that `PROTOCOL_VERSION` is accepted. A production CLI with no manifest and no env var fails clearly.
- **Local relay:** `DEPLOYER_ENV=local` defaults `DEPLOYER_RELAY_MODE=local` and `DEPLOYER_RELAY_URL=http://127.0.0.1:3021`. The relay's own `RELAY_UI_URL_TEMPLATE` decides the base browser URL; the CLI appends the claim fragment and does not guess the UI origin.
- **Direct:** `DEPLOYER_RELAY_MODE=direct` makes the CLI skip the tunnel entirely and use `DEPLOYER_SESSION_API_URL`; the UI uses the same local session API through the setup container. No relay URL is read.

**One image/tool resolver:** the relay image is selected by `DEPLOYER_IMAGE_SOURCE=registry|local-build` like every other artifact (report 11/12). In `local`, the CLI may build `Dockerfile.relay.prod` locally and tag it `deployer-relay:local`; in `production`, it pulls the registry digest. The command surface and protocol are identical.

---

## 8. End-to-end flows

### 8.1 First run, online

1. Operator runs `deployer start` (or `deployer configure`) on the node. The CLI resolves `DEPLOYER_ENV=production`, reads the release manifest, and gets `relayUrl` + `protocolVersion` + `uiVersion`.
2. CLI generates `sessionId`, `claimToken`, X25519 key pair, `cliNonce`, optional pairing code, and `claimCommitment`; writes only the claim hash/state to a `0600` file.
3. CLI `POST {relay}/relay/session/create` with `{sessionId, protocolVersion, uiVersion, deploymentVersion, mode, claimCommitment, cliPublicKey, cliNonce, keyMac}` and a fresh `Idempotency-Key`.
4. Relay validates the protocol, creates the session (`created`), mints the tunnel credential and a pending `__Host-` cookie, stores hashes/metadata, returns `{sessionId, browserUrl (no fragment), tunnelUrl, tunnelCredential, expiresAt}`.
5. CLI opens `wss://{relay}/relay/ws?sessionId=…` with `Authorization: Bearer dcli_…`; calls `session.commands` and waits. Relay verifies at upgrade, acquires the tunnel lease, marks `cli_connected`.
6. CLI prints `https://<ui>/#s=<sessionId>&pair=<claimToken>&fp=<fp>` and the optional pairing code.
7. Operator opens the link. The UI strips the fragment, calls `session.describe`, verifies `keyMac` with the claim token, then calls `session.hello` with `browserPublicKey`/`browserNonce`/`claimProof`.
8. Relay forwards the opaque hello to the CLI. CLI verifies the claim, prompts the terminal, derives the E2E key, sends `session.paired` (AEAD). Relay forwards it and issues/confirms the `__Host-` cookie; advisory state `paired`.
9. Browser verifies the proof, derives the E2E key, and starts exchanging AEAD envelopes. The relay sees only outer envelopes.
10. On `session.complete` (CLI), relay closes the browser with `4003`, keeps state readable for the grace, then deletes. The CLI exits 0.

### 8.2 First run, local relay

1. Operator runs the existing dev stack (`bun run dev`) and, optionally, `docker compose -f infra/docker/compose/docker-compose.relay.yml up -d`.
2. CLI `DEPLOYER_ENV=local DEPLOYER_RELAY_MODE=local DEPLOYER_RELAY_URL=http://127.0.0.1:3021 deployer configure`.
3. Same `session.create`/E2E handshake; the relay uses `MemorySessionStore`/`MemoryFanout`, returns `browserUrl=http://setup.deployer.localhost/s/…` (no fragment).
4. The browser opens the local setup UI; the UI pairs over `http://127.0.0.1:3021` (exact CORS origin; loopback cookie exception documented).
5. CLI tunnel is `ws://127.0.0.1:3021/relay/ws?sessionId=…`; same contract, same opaque envelopes.
6. On completion, the local relay exits its session; the setup container remains a valid compose service. If the relay is not running, the CLI fails with `relay_unreachable` and prints both the compose command and the `direct` alternative.

### 8.3 CLI reconnect

1. The tunnel drops (network, laptop sleep, relay deploy). The relay marks CLI presence down after ≤ 30 s and sends `{kind:'peer', peer:'cli', state:'disconnected'}` to the browser; the UI shows "reconnecting to node" and keeps its state.
2. The CLI reconnects with the same tunnel credential to any replica. The relay verifies, acquires/steals the stale lease with a higher epoch, and marks presence up.
3. The CLI reopens `session.commands`. The relay sends `{kind:'peer', peer:'browser', state}` and `{kind:'snapshot-request'}` if a browser is attached.
4. The CLI sends a fresh `session.snapshot` envelope; the relay caches and forwards it. The browser decrypts it and resets its revision/sequence from the snapshot.
5. No implementation is restarted. The CLI's local setup state machine is the source of truth; the relay only re-established the pipe.

### 8.4 Browser refresh

1. The UI reloads; the `__Host-` cookie is still valid and the E2E key is in `sessionStorage`/memory per report 13. It calls `session.describe` and opens `session.events` with the cookie; the relay sends the cached snapshot envelope on the stream.
2. The relay returns the public descriptor and, if cached, the opaque snapshot envelope; the UI decrypts it with the E2E key.
3. The UI opens `session.events?afterSequence=<sequence>`. The relay replays the ring after that sequence and switches to live.
4. If the sequence is older than the ring, the relay sends `{kind:'resync', reason:'gap'}`; the UI waits for a fresh encrypted snapshot (the relay asks the CLI). It never renders a partial state as current.
5. If the E2E key is gone (tab closed, storage cleared), the UI cannot decrypt; it shows "re-pair required" and the CLI prints a one-time recovery code or a rotated link (report 13 §4.6.5). The relay never has the key and cannot help decrypt.

### 8.5 Relay restart / rolling deploy

1. `SIGTERM` → `/readyz` 503; the LB stops new connections; active streams get `{kind:'bye', code:4010}`; WS closes `1012`; the process exits after ≤ 30 s.
2. Redis still holds sessions, presence expires, leases expire.
3. CLI reconnects to another replica with the same credential; browser SSE reconnects with the same cookie and `afterSequence`. Both get a fresh encrypted snapshot; the session continues without re-pairing if the E2E key is still in the browser.
4. If Redis was lost too, the credential lookup fails; the CLI gets `401/410`, creates a new session, prints a new link; the browser shows the typed expired screen. No stale state is served.

### 8.6 Completion, revoke, expiry

- **Complete:** CLI calls `session.complete`; relay transitions `completed`, sends `{kind:'bye', code:4003, reason:'session_completed'}` to the browser, closes its stream, keeps state readable for 5 min, then deletes.
- **Revoke:** CLI calls `session.revoke`; relay revokes the tunnel hash and cookie hash, sends `{kind:'bye', code:4002}`, closes both, keeps a tombstone, deletes after 5 min.
- **Expiry:** reaper/lazy check transitions `expired`, sends `{kind:'bye', code:4001, reason:...}`, closes both, tombstone for 5 min. `session.describe` returns `410` with the reason during the tombstone.

### 8.7 Duplicate session creation

1. CLI retries `session.create` after a timeout with the same `Idempotency-Key`: relay returns the same session (same tunnel credential) if the body is identical; `409 idempotency_conflict` otherwise.
2. CLI starts a second `configure` without a key: two sessions exist. The CLI should revoke the one it owns in its local state before creating a new one; the relay cannot dedupe by node (no node identity).
3. An old session that never attached a CLI expires after 5 min; one that attached but never paired expires after 10 min. Neither can be used after `session.revoke`.

---

## 9. Failure modes

| Failure                         | Detection                                                    | Behaviour                                                                                                                                         | Recovery                                                                                               |
| ------------------------------- | ------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------ |
| CLI tunnel drops                | WS close/ping timeout; presence TTL                          | Session stays `active`; browser gets `peer:cli disconnected`; no envelopes flow.                                                                  | CLI reconnects with the same credential; lease takeover with a higher epoch; fresh encrypted snapshot. |
| CLI never connects              | `created` + 5 min                                            | Session expires `cli_never_connected`.                                                                                                            | CLI creates a new session.                                                                             |
| Browser closes tab              | SSE/WS close; presence TTL                                   | Session stays; CLI continues; implementation is unaffected.                                                                                       | Reopen with the cookie + E2E key, or re-pair per report 13.                                            |
| Browser refresh                 | New `session.describe`/`session.snapshot` + `session.events` | Cookie + cached encrypted snapshot + replay after `sequence`.                                                                                     | If the key is gone, re-pair; if the gap is too old, `resync`.                                          |
| Relay replica dies              | LB health check; WS/SSE close                                | Clients reconnect to another replica; Redis state is intact.                                                                                      | Presence/lease TTL expires; new epoch.                                                                 |
| Redis down                      | `/readyz` 503; store errors                                  | Existing sockets may continue briefly, but new sessions/handshakes fail `503 store_unavailable`.                                                  | Restore Redis; clients reconnect/recreate. No silent fallback to memory.                               |
| Split brain (two tunnel owners) | Lease renewal failure / epoch mismatch                       | New owner increments `ownerEpoch`; old owner's publishes are dropped; old socket closes `4009`.                                                   | Clients reconnect to the new owner; encrypted snapshot.                                                |
| Duplicate session               | Two `session.create` results                                 | Independent sessions; no node-level dedupe.                                                                                                       | CLI revokes its previous session; unattached sessions expire.                                          |
| Expired/revoked session         | `expiresAt`/state                                            | `410`/`4001`/`4002` with reason; keys deleted after grace.                                                                                        | Run `deployer start` again; new session.                                                               |
| Protocol mismatch               | `session.create`                                             | `422 protocol_unsupported`; no session created.                                                                                                   | Upgrade the CLI/UI to a compatible pair; the relay never downgrades silently.                          |
| UI version invalid              | `session.create`                                             | `400 invalid_ui_version`; no session.                                                                                                             | Fix the release manifest/CLI.                                                                          |
| Oversized envelope              | `ws` `maxPayload` / contract cap                             | `1009`/`413`; metric.                                                                                                                             | Client batches/shrinks; no partial forward.                                                            |
| Slow browser                    | Queue cap                                                    | Drop logs/progress; then `4409`; browser resyncs.                                                                                                 | Reconnect; `session.snapshot` + encrypted snapshot.                                                    |
| Slow CLI                        | `session.publish` result / Redis buffer                      | `{accepted, dropped}`; then `4409`; CLI reconnects.                                                                                               | CLI coalesces logs; fresh snapshot.                                                                    |
| Claim/hello brute force         | Attempt counters                                             | `claim_invalid` then `pairing_locked`; per-IP cap.                                                                                                | CLI rotates the claim/link or creates a new session.                                                   |
| Relay deploy/drain              | SIGTERM                                                      | `/readyz` 503; `bye`/`4010`; close; sessions survive in Redis.                                                                                    | Clients reconnect to another replica.                                                                  |
| Clock skew                      | TTL checks                                                   | Use the relay's clock for all TTLs; Redis TTLs are server-side.                                                                                   | NTP on relay and Redis; no client-supplied timestamps.                                                 |
| Relay compromise                | Out of band                                                  | The relay can drop/delay/replay/DoS and serve a malicious UI if it serves the artifact; it cannot decrypt/forge AEAD envelopes or read the claim. | Terminal approval + apply code (report 13); revoke sessions; rotate relay TLS/store credentials.       |

---

## 10. Security

### 10.1 Threat model

| Threat                            | Mitigation                                                                                                                                                                                                     |
| --------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Session ID guessing / enumeration | 256-bit `sessionId`; ID alone grants nothing; the claim token never reaches the relay; handshake attempts are rate-limited; generic `claim_invalid`.                                                           |
| Claim/pair brute force            | CLI-generated 256-bit claim; optional 12-char code (~60 bits) with 5 attempts; per-session/IP counters; constant-time HMAC compare; no distinction between unknown/expired/wrong.                              |
| Session hijacking                 | Separate tunnel credential (CLI) and `__Host-` cookie (browser); no credential in query strings; TLS; short TTL; one browser lease.                                                                            |
| CLI impersonation                 | Tunnel credential HMAC, bound to one session, verified at upgrade; one live lease; revoke/rotation.                                                                                                            |
| Cross-session access              | Every credential is stored on its session and verified against the session ID in the URL/context; no global token; AEAD AAD binds `sessionId`.                                                                 |
| Replay                            | Bearer tokens over TLS; outer `sequence` and inner `commandId`/`eventId` dedupe; AEAD AAD and CLI seen-set reject a replay; one browser lease makes a replay visible.                                          |
| Tampering                         | TLS; Zod outer-envelope validation; inner AEAD tag verified end-to-end; the relay never executes.                                                                                                              |
| Malicious relay                   | The relay sees metadata and ciphertext, not the claim/E2E key/plaintext. It can drop/delay/replay/DoS; it cannot forge a command, event or `session.paired`. Terminal approval + apply code are the backstops. |
| Malicious UI / XSS / extension    | The UI is untrusted for secrets; local prompts are the default; sealed fields are E2E; the terminal approval and apply code gate destructive steps.                                                            |
| Redis compromise                  | HMACs + `RELAY_CREDENTIAL_PEPPER` (env, not Redis); opaque ciphertext only; TTL limits exposure; no claim/E2E key.                                                                                             |
| DoS / resource exhaustion         | Create/handshake/connection rate limits, frame/body caps, bounded queues, `noeviction`, per-IP caps, global max connections.                                                                                   |
| Cross-site WebSocket hijacking    | Browser `Origin` exact allowlist at upgrade; `__Host-` cookie + `SameSite=Lax`; no token in URL.                                                                                                               |
| CSRF on SSE                       | `SameSite=Lax/Strict`, exact `Origin`, `Sec-Fetch-Site` check, no state change on GET; the cookie is HttpOnly.                                                                                                 |
| Open redirect / host injection    | `browserUrl` built from a server-side template; `uiVersion` regex; never from caller-supplied URL.                                                                                                             |
| Secret leakage in logs            | No payload/ciphertext/credential/cookie/fragment logging; metadata only; tests grep for prefixes.                                                                                                              |
| BREACH / compression              | No compression on authenticated streams; `Content-Encoding: identity` on SSE; no `permessage-deflate` on the tunnel.                                                                                           |
| Secret in a config payload        | The relay cannot decrypt; report 13 owns sealing/prompting; the relay stores only opaque ciphertext, never logs it, deletes it with the session.                                                               |

### 10.2 What the relay can see

TLS terminates at the relay, so it sees transport metadata, but with the E2E envelope it **cannot read the inner payload**:

- It sees `sessionId`, `protocolVersion`, `uiVersion`, `deploymentVersion`, `mode`, timestamps, IPs/ASNs, connection state, byte counts, and the outer envelope `kind`/`sequence`/`expiresAt` (needed for routing/rate limiting). It does not see the inner `revision`/`commandId`/`eventId`.
- It sees `claimCommitment` (a hash), `keyMac`/`claimProof`/`codeProof` (HMACs), `cliPublicKey`, `cliNonce`, `browserPublicKey`, `browserNonce` (public values), and AEAD `ciphertext`/`nonce`.
- It does **not** see the claim/pair secret, the E2E key, the admin password, the database password/URL, the join token, the platform secret, API keys, registry credentials, or any plaintext `setupSessionContract` payload.
- It cannot forge a command, event, `session.paired`, or progress update; the AEAD tag is verified end-to-end.
- It cannot reach the node's `localhost:3010`/`3100`, Docker socket, `node_config`, or platform API.
- Residual powers: traffic analysis (sizes/timing), denial of service, UI substitution if it also serves the artifact, and phishing. Those are handled by terminal confirmation, local prompts, and the apply code (report 13), not by cryptography.

### 10.3 Security alignment

This section is normative for the relay and tracks [`13-security-secrets.md`](./13-security-secrets.md) §4.2, §4.4 and §4.11.

**Claim/pair secret ownership.**

- The **CLI generates** the `sessionId` (preferred), `claimToken`/pair secret, the X25519 key pair, the nonces and the optional pairing code. The relay may generate a `sessionId` only if the CLI omitted it, and always enforces uniqueness.
- The relay receives at most a **commitment/hash** (`claimCommitment`, optional), the public `cliPublicKey`/`cliNonce`, and **HMAC proofs** (`keyMac`, `claimProof`, `codeProof`). `session.create` has no claim-token or pair-secret field. The relay never receives, stores or issues the claim token or the pairing code value.
- The browser reads the claim token from the URL fragment (`#pair=…`), strips it before any request, keeps it in memory only, and verifies `keyMac` from `session.describe`. A compromised relay cannot substitute its own CLI key because it cannot produce the `keyMac`.
- The relay cannot derive the E2E key: it never sees the claim token, the X25519 private keys, or the shared secret. It sees public keys and ciphertext only.

**Opaque inner contract.**

- The relay sees only the **outer `setupRelayContract` envelope** (`SetupRelayEnvelope`): `sessionId`, `kind`, `sequence`, `expiresAt`, `nonce`, `ciphertext`. It validates shape, size, `kind` allowlist, `sequence` and `expiresAt`; it never parses `ciphertext` or imports the inner `setupSessionContract` schemas.
- The inner `setupSessionContract` (the configurator commands/events and the setup decision engine's payloads) is encrypted with the E2E key and authenticated with AEAD. The CLI and browser are the only parties that decrypt and validate it. The relay is an oRPC peer for the **outer** contract, not a participant in the inner contract.
- This is how the relay remains an oRPC peer without decoding the inner contract: it implements `session.create`, `session.describe`, `session.code`, `session.hello`, `session.paired`, `session.command`, `session.publish`, `session.commands`, `session.events`, `session.snapshot`, `session.revoke` and `session.health`; each carries an opaque envelope or public metadata. The relay's router is separate from the inner router; the two share only `PROTOCOL_VERSION` and the envelope `kind` list.
- The relay's advisory state is derived from `kind`/control calls, never from decrypted content. It is not trusted for authorization; the CLI gates every inner command and event.
- The relay's data-plane procedures are `session.command` (a flat `SetupRelayEnvelope`) and the sealed `session.events` event iterator. The CLI's mirror is `session.publish`/`session.commands`. The relay never maps `kind` to an inner procedure path; `kind` is only an outer routing/rate-limit tag.
- The relay **never issues `pairSecret` or `pairingCode` by default**. `session.create` returns `sessionId`, base `browserUrl`, `tunnelUrl`, `tunnelCredential` and `expiresAt`; the CLI appends the claim fragment. The optional pairing code is generated and printed by the CLI, never returned by the relay.

**Credentials.**

- **Tunnel credential at the WebSocket upgrade as `Authorization: Bearer`.** Never a query parameter, never a subprotocol, never a cookie. The relay verifies the HMAC before the upgrade and binds the connection to the session.
- **Browser gets an HttpOnly, `Secure`, `SameSite=Lax`, `__Host-` cookie.** No JS-readable browser token, no URL token, no `localStorage`. The cookie is a routing ticket, not the E2E key; the relay scopes it to the session server-side. CORS uses an exact `Origin` and `Access-Control-Allow-Credentials: true`, with `Vary: Origin`. The UI and relay must be **same-site** for `SameSite=Lax` (e.g. `v34-1.config.example.com` and `relay.example.com`); a cross-site deployment needs `SameSite=None; Secure` and must accept third-party-cookie restrictions, or use the optional header-ticket variant.
- **Session store holds hashes only:** `tunnelHash` (HMAC), `browserCookieHash` (HMAC), optional `claimCommitment` (SHA-256), `keyMac` (HMAC), public keys/nonces, and opaque ciphertext. No claim token, no pairing code, no E2E key, no plaintext payload.
- The relay never accepts a platform API token or a Better Auth session cookie; it has no platform scope.

**Trust boundary.**

- The relay is **untrusted for confidentiality and mutation integrity**; it is trusted only for availability/routing. It can drop, delay, reorder, duplicate, truncate or close; it cannot forge an AEAD envelope. The terminal approval and apply code are the controls that survive a compromised relay/UI.
- The relay must be deployed in a separate trust boundary from the platform: no egress to the platform API, node mesh, metadata service or private ranges; no Docker socket; non-root, read-only rootfs, seccomp, no shell in the image; TLS 1.3 preferred/1.2 minimum; HSTS; no `NODE_TLS_REJECT_UNAUTHORIZED=0` in production.

### 10.4 Credential scopes

| Credential                   | Can                                                                                                           | Cannot                                                                                                        |
| ---------------------------- | ------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------- |
| CLI tunnel credential        | `session.publish`, `session.paired`, `session.snapshot`, `session.commands`, `session.revoke` for its session | read another session, call the platform API, reach the orchestrator, execute a command, see the claim/E2E key |
| Browser cookie               | `session.describe`, `session.code`, `session.hello`, `session.command`, `session.events` for its session      | publish events, publish a snapshot, revoke, read another session, see the claim after pairing                 |
| Claim token / pairing code   | pair once (CLI verifies)                                                                                      | call any relay procedure after pairing; the relay never receives it                                           |
| Tunnel credential in a query | never accepted                                                                                                | —                                                                                                             |

### 10.5 Abuse controls

- **Handshake:** 5/min/session, 20 total; 10/min/IP; exponential backoff; 15 min lock. The CLI does the real claim verification and terminal prompt; the relay only rate-limits and forwards the CLI's generic `claim_invalid`.
- **Session creation:** 10/min/IP, 60/hour/IP; global concurrency cap; 5 min CLI attach timeout cleans abandoned sessions.
- **Connections:** 20/IP, 512/replica; per-session 1 CLI + 2 browser (a second browser replaces the first); upgrade refused before a socket exists if unauthenticated or over cap.
- **Envelopes:** 1 MiB WS frame, 1 MiB HTTP body, 256 KiB command/event, 1 MiB snapshot, 64 envelopes/128 KiB per publish; per-session 60 commands/min, 300 events/min.
- **Origins:** exact allowlist for browser HTTP and WS (no wildcard), `Vary: Origin`, `Origin: null` rejected; CLI has no `Origin` and is identified by its tunnel credential.
- **Redis:** private network, TLS/auth, `noeviction`, memory alerts; no public port.
- **No admin surface:** revocation is CLI-authenticated per session or an operator-only Redis operation; there is no public "list sessions" endpoint.

---

## 11. Observability

### 11.1 Logs

Structured JSON, one line per event, with `service=relay`, `instanceId`, `relayVersion`, `env`, `sessionId` (or a hash/truncation for long retention), `role`, `procedure`, `outcome`, `durationMs`, `bytes`, `protocolVersion`, `uiVersion`, `deploymentVersion`, `envelopeKind`, `sequence`, `errorCode`, `correlationId`.

**Never log:** `authorization`, `cookie`, `set-cookie`, `sec-websocket-protocol`, `browserUrl` (it may contain a fragment if a caller passes one), `claimToken`, `claimCommitment` (treat as sensitive), `pairingCode`, `tunnelCredential`, `browserCookie`, `nonce`, `ciphertext`, `e2eKey`, `snapshot`, `configuration`, `command`, `event`, or any frame body. Log the session ID (not a credential) and the envelope **kind**, not its payload.

### 11.2 Metrics (Prometheus)

| Metric                           | Type      | Labels                        |
| -------------------------------- | --------- | ----------------------------- |
| `relay_sessions_created_total`   | counter   | `outcome`, `protocol_version` |
| `relay_sessions_active`          | gauge     | `state`                       |
| `relay_sessions_expired_total`   | counter   | `reason`                      |
| `relay_handshake_attempts_total` | counter   | `outcome`                     |
| `relay_ws_connections`           | gauge     | `role`                        |
| `relay_ws_upgrades_total`        | counter   | `outcome`                     |
| `relay_envelopes_total`          | counter   | `role`, `kind`                |
| `relay_envelope_bytes`           | histogram | `role`                        |
| `relay_envelope_dropped_total`   | counter   | `role`, `reason`              |
| `relay_publish_batch_size`       | histogram | —                             |
| `relay_fanout_publish_total`     | counter   | `direction`, `local`          |
| `relay_fanout_latency_seconds`   | histogram | `direction`                   |
| `relay_redis_errors_total`       | counter   | `operation`                   |
| `relay_redis_latency_seconds`    | histogram | `operation`                   |
| `relay_queue_depth`              | gauge     | `role`                        |
| `relay_sse_streams`              | gauge     | —                             |
| `relay_drain_total`              | counter   | `reason`                      |
| `relay_rate_limited_total`       | counter   | `scope`                       |

### 11.3 Traces

OTel spans: `relay.session.create`, `relay.session.describe`, `relay.session.hello`, `relay.session.command`, `relay.session.publish`, `relay.ws.upgrade`, `relay.sse.open`, `relay.fanout.publish`, `relay.reaper.sweep`. Attributes: `sessionId`, `role`, `protocolVersion`, `uiVersion`, `envelopeKind`, `sequence`, `bytes`, `outcome`; **never** payloads, ciphertext bodies or credentials. Sample 100% of upgrades/session lifecycle, 1% of envelopes (or tail-sample errors/slow spans). Accept `traceparent` from the CLI/browser if present.

### 11.4 Audit events

`session.created`, `cli.attached`, `cli.refused`, `browser.hello`, `pair.approved`, `pair.refused`, `session.paired`, `command.received` (kind/size only), `event.published` (kind/size), `session.revoked`, `session.expired`, `frame.rejected`, `rate.limited`. Fields: timestamp, session ID (hashed/truncated), IP/ASN, versions, mode, outcome, byte count. No payload, no token, no claim, no cookie. Retain 30–90 days in the log pipeline; the last 100 per session in Redis (TTL 1 h) for support.

### 11.5 Health and alerts

- `/healthz` liveness; `/readyz` Redis + schema + draining.
- Alerts: Redis errors/latency, active sessions vs capacity, create/handshake error rate, 5xx rate, WS upgrade failures, dropped envelopes, reaper lease loss, memory > 70%, p99 fanout latency, claim failures per session/IP, pairing from a different ASN, the same tunnel credential from two IPs.
- A relay outage is visible as `relay_unreachable` in `deployer doctor`; the CLI prints the host and the last status.

---

## 12. Migration / rollout

| Phase                       | Deliverable                                                                                                                                                                                         | Gate                                                                                                                                 |
| --------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------ |
| **0. Contracts**            | `SetupRelayEnvelope` in `packages/configurator-protocol/src/security/`, `packages/contracts/relay`, `packages/relay-core` interfaces, `packages/transport/websocket` extraction; no runtime change. | Type-check + unit tests; mesh wrapper still passes its specs.                                                                        |
| **1. Local**                | `apps/relay` with `MemorySessionStore`/`MemoryFanout`; CLI tunnel client (report 08) behind `DEPLOYER_RELAY_MODE=local`; local setup UI uses the relay contract.                                    | Local e2e: first run, E2E handshake, opaque commands/events, refresh, reconnect, complete. Existing compose stacks unchanged.        |
| **2. Hosted single-region** | Redis store/fanout, 1–2 replicas, TLS, hosted UI artifact, `DEPLOYER_ENV=production` for internal users.                                                                                            | Online e2e: no inbound node port; no plaintext at the relay; claim never seen; cookie/tunnel credential; rate limits; relay restart. |
| **3. Scale/ops**            | N replicas, dashboards, alerts, drain, load test, split-brain test.                                                                                                                                 | 1k sessions/2k sockets per replica; p95 cross-replica fanout < 100 ms; no sticky requirement.                                        |
| **4. Default online**       | `production` is the default; `local` is explicit; release manifest carries `relayUrl`.                                                                                                              | Registry/relay default; local fallback documented.                                                                                   |
| **5. Deletion**             | Remove any raw `/ws/:id` prototype; remove the legacy `/setup/*` proxy path once the hosted UI + relay is the default (report 14).                                                                  | Upgrade from the previous release proven; no compatibility shim in `v3/`.                                                            |

**Feature flags:** `DEPLOYER_RELAY_MODE` (hosted/local/direct), `RELAY_ENABLED` (server kill switch: 503 for new sessions, existing sessions drain), `RELAY_SUPPORTED_PROTOCOLS`. The relay has **one** payload mode: opaque `setupRelayContract` envelopes. There is no `structured` relay mode; the inner `setupSessionContract` plaintext is never visible to the relay.

**What is deleted, when:** no `configurator` service is ever added; the old raw WebSocket endpoints are not built; the setup proxy/claim remains for local mode until report 14's cutover. The relay has no compatibility shims: one contract, one binary, two stores.

---

## 13. Acceptance criteria

1. **No inbound node connection.** With the CLI tunnel connected, the node has no listening port for the relay; the relay cannot resolve or reach `localhost:3010`/`3100`, `svc-orchestrator`, Docker, or `node_config`. A network-policy test from the relay namespace to the node fails.
2. **Independent deployment.** The relay image starts with only `RELAY_*` env and Redis; it does not import `@deployer/shared`/`@deployer/nest-schema`, and it starts with no node, no swarm and no platform database.
3. **oRPC surface.** `session.create`, `describe`, `code`, `hello`, `paired`, `command`, `publish`, `commands`, `events`, `snapshot`, `revoke`, `health` are served by one router; no `ws.on('message')` JSON switch exists; a malformed outer envelope is rejected by the contract before reaching the peer.
4. **Claim never at the relay.** `session.create` does not contain the claim token; `session.create` does not return a `pairSecret`/`pairingCode`; `session.describe` returns no secret; the relay's store contains no claim/pair plaintext; a relay dump cannot derive the claim or E2E key; `claimCommitment`/`keyMac`/`claimProof` are the only claim-derived values.
5. **Opaque inner contract.** The relay receives `SetupRelayEnvelope` ciphertext only; a test with a known inner payload proves the relay logs/metrics/store contain no plaintext field; the CLI/UI are the only parties that decrypt/validate the inner `setupSessionContract`.
6. **Tunnel credential.** It rides the WS upgrade as `Authorization: Bearer`, never a query/subprotocol/cookie; a wrong credential is rejected before the socket exists; a second tunnel is refused/replaced per the lease.
7. **Browser cookie.** The browser gets an HttpOnly, `Secure`, `SameSite=Lax`, `__Host-` cookie; it is not readable by JS, not in `localStorage`, not in a URL; CORS uses the exact origin and credentials.
8. **Session store hashes only.** `tunnelHash`, `browserCookieHash`, optional `claimCommitment`, `keyMac` are HMAC/SHA-256; no claim token, pairing code, E2E key, or plaintext payload is present.
9. **Handshake.** The fragment link works; `session.describe` + `keyMac` verification works; `session.hello` + terminal approval + `session.paired` works; a replayed/wrong `claimProof` is refused; a 6th/21st attempt is locked; the relay never sees the claim.
10. **State/refresh.** `session.describe` + `session.events` after a browser refresh returns the public descriptor and the encrypted snapshot; `session.events?afterSequence` replays without gaps/duplicates; an old sequence triggers `resync`.
11. **Envelope bookkeeping.** The store records `lastCommandSequence`, `lastEventSequence`, `replayFromSequence`, `replayToSequence`, `replayBytes`, `oldestEnvelopeExpiresAt`, `newestEnvelopeExpiresAt`, per-session rate-limit windows and `rateLimitedUntil`; an expired envelope is rejected, never replayed; a replay below the window resyncs; the per-session command/event limits return `429`.
12. **Reconnect.** A 30 s CLI disconnect resumes the same session with no implementation restart; a duplicate `implementation.start` is not executed twice; the browser sees `peer:cli disconnected/connected`.
13. **Limits.** A 1 MiB+ WS frame closes `1009`; a 256 KiB+ command/event is rejected; a slow browser never grows relay memory beyond the queue caps; terminal envelopes are never dropped (the stream closes instead).
14. **Horizontal scale.** With two replicas and no sticky routing, a browser on A and a CLI on B exchange envelopes through Redis; killing A moves both to B after reconnect; the session survives.
15. **Split brain.** A paused old replica cannot publish after a higher epoch takes over; its socket closes `4009`; the new owner's encrypted snapshot is authoritative.
16. **Restart.** A relay rolling restart with Redis intact preserves sessions and reconnects both sides; a Redis flush produces typed `401/410` and a clear "start again" screen, not a hang.
17. **Expiry.** `created`→5 min, `cli-connected`→10 min, idle→5 min, absolute 60/120 min, terminal grace 5 min all close with the documented codes; keys are gone after the grace; `session.describe` returns the reason during the tombstone.
18. **Dual mode.** `production` with no relay URL fails `relay_not_configured` and never probes localhost; `local` works with the standalone compose file or the same binary; `docker compose -f docker-compose.dev.yml config` is unchanged; the existing stack starts without the relay.
19. **Observability.** `/readyz` is 503 when Redis is down; `/metrics` exposes the listed metrics; audit events exist for create/attach/hello/pair/revoke/expire; a log/metric/trace scan finds no `dcli_`, `dbrw_`, `dpair_`, `#pair=`, `authorization`, `cookie`, `ciphertext` or plaintext payload.
20. **Load.** A documented load test (target: 1k concurrent sessions / 2k sockets per replica; p95 envelope latency < 100 ms; cross-replica fanout p95 < 100 ms) passes with bounded memory and no dropped terminal envelopes.
21. **Abuse.** Create/handshake/connection rate limits return `429` with `Retry-After`; per-IP and per-session caps hold; a brute-force handshake test cannot exceed the attempt budget.
22. **Security alignment.** A review against report 13 §4.2/§4.4/§4.11 finds no relay path that receives a claim/pair secret, no inner plaintext, no platform credential, and no query-string credential.

---

## 14. Open questions

| #   | Question                                                                                                        | Recommendation                                                                                                                                                                                                                                       |
| --- | --------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Q1  | May the relay cache the last `session.snapshot`?                                                                | Yes, but only the **opaque AEAD envelope**, ≤ 1 MiB, TTL = session TTL, never logged. It cannot decrypt it; it is a refresh optimization, not a plaintext cache.                                                                                     |
| Q2  | Redis-only, or Redis + Postgres for durable audit/session history?                                              | Redis-only for v1. Ship audit events to the log pipeline. Add an external append-only sink only if compliance requires it; do not put payloads or ciphertext bodies in Postgres.                                                                     |
| Q3  | Browser transport default: oRPC HTTP + SSE, or oRPC WebSocket?                                                  | HTTP + SSE default (proxy-friendly, cookie auth); oRPC WebSocket fallback with the same `__Host-` cookie and exact `Origin` for SSE-hostile networks.                                                                                                |
| Q4  | Claim/pair UX: fragment-only, code fallback, or both?                                                           | Both. The CLI generates the claim and the optional 12-char code; the fragment is primary; the code is a fallback that still requires terminal approval. The relay never sees either value.                                                           |
| Q5  | Hosting: own container + managed Redis, or Cloudflare Durable Objects?                                          | Own container + managed Redis for v1 (stack reuse, self-hosting, no vendor lock-in). Keep the store/fanout ports so a DO adapter can be added later.                                                                                                 |
| Q6  | NestJS shell or lean oRPC server?                                                                               | NestJS shell for DI/lifecycle/health consistency, with the oRPC router as the only product surface. If the operator wants the smallest image, the router is transport-agnostic and can run without Nest.                                             |
| Q7  | UI-version → protocol-version mapping: relay config or release manifest?                                        | Load the signed release manifest (report 11) at boot; fall back to `RELAY_SUPPORTED_PROTOCOLS` + the exact `RELAY_ALLOWED_ORIGINS`. The relay must reject an unsupported protocol at creation, never at first envelope.                              |
| Q8  | Session TTL values (60 min / 120 min implementing, 5 min idle after paired) — are they right for real installs? | Start with report 13's defaults; make them env-configurable; measure real setup durations and adjust. Do not exceed 2 h absolute.                                                                                                                    |
| Q9  | Sticky sessions: require or optimize?                                                                           | Optimize only. Run the acceptance test with stickiness off; enable consistent hashing if the LB supports it and it measurably reduces fanout.                                                                                                        |
| Q10 | Should the relay serve the UI artifact for a self-hosted deployment that has no CDN?                            | No for v1; a self-hoster can put any static host in front. If needed, add a separate static file server, not the relay.                                                                                                                              |
| Q11 | Is a relay-level `commandId` acceptable until the inner protocol has it?                                        | The outer envelope has only `sequence`; the inner protocol should carry `commandId`. Report 06 adds `commandId` to the inner contract; the CLI binds the inner `commandId` to the outer `sequence`. The relay does not need the inner id.            |
| Q12 | Do we need a relay admin API for revocation?                                                                    | No public API. CLI-authenticated `session.revoke` plus an operator-only Redis operation is enough; an admin API would be a second credential surface.                                                                                                |
| Q13 | Is a non-opaque (`structured`) relay mode ever allowed?                                                         | No. The canonical `setupRelayContract` carries only `sessionId`/`kind`/`sequence`/`expiresAt`/`nonce`/`ciphertext`; the inner plaintext never reaches the relay. A future non-opaque mode would be a new contract and a security review, not a flag. |

---

## 15. References

**Docs**

- `docs/architecture/cli-online/00-shared-brief.md` — mission, hard constraints, deployment modes, stack reuse/transport, report contract.
- `docs/architecture/cli-online/00-index.md` — review gates and decision list.
- `docs/architecture/cli-online/13-security-secrets.md` — **normative security model**: claim/pair ownership, E2E envelope, tunnel credential at upgrade, `__Host-` cookie, relay capabilities, TTLs, hardening, redaction.
- `docs/architecture/15-configurator.md` §15.1–15.7 — split, topology, lifecycle, pairing, capabilities, versions, secrets.
- `docs/architecture/03-configurator-protocol.md` §3.1–3.9 — original frame protocol, session creation, revisions, delivery, snapshot.
- `docs/architecture/04-services-and-bff.md:27-31` — no configurator service.
- `docs/architecture/06-networking-and-dns.md:37-45,60-72` — dev ports, prod planes.
- `docs/architecture/02-cli-onboarding.md`, `11-cli-as-a-client.md` — CLI session UX and client mode.
- Related reports: `05-hosted-setup-ui.md` (artifact/UI), `06-configurator-protocol.md` (inner contract/envelope), `08-cli-tunnel-client.md` (CLI WebSocket client), `09-orchestrator-session-api.md` (local session API/direct mode), `11-versioning-artifacts-registry.md` (release manifest/registry), `12-local-dev-env.md` (env precedence), `14-migration-rollout.md` (cutover), `15-observability-testing.md` (metrics/e2e).

**Code**

- `packages/configurator-protocol/src/commands.ts:1-40` — inner command schemas (no `commandId`; report 06 adds it).
- `packages/configurator-protocol/src/events.ts:1-106` — inner event schemas, envelope, snapshot.
- `packages/configurator-protocol/src/channel.ts:1-60` — `Channel` abstraction.
- `packages/configurator-protocol/src/version.ts:1-18` — `PROTOCOL_VERSION`, `negotiate`.
- `packages/configurator-protocol/src/security/envelope.ts` — **target** outer `SetupRelayEnvelope` schema (owned by 06/13).
- `packages/contracts/relay/` — **target** `setupRelayContract` (the outer oRPC router served by the relay).
- `packages/mesh/server/src/mesh-websocket.ts:43-45,71-85,117-125,148-176,195-206,221-231,236+` — oRPC WS attach, credential, max frame, keepalive, drain.
- `packages/mesh/client/src/websocket-link.ts:10-24,40-65` — oRPC WS client, upgrade headers.
- `packages/contracts/node-agent/mesh/relay/call.ts:73-86` — event iterator relay contract.
- `packages/transport/orpc/src/builder/`, `packages/transport/orpc/src/operations/` — contract builders.
- `packages/nest/effect/src/requirements.ts:211-300` — `procedure(...).effect(...)`.
- `packages/nest/effect/src/effect-host.ts:1-120` — Effect host/fork/context.
- `packages/rate-limit/src/sliding-window.ts:1-100` — in-process limiter shape (relay uses Redis for cross-replica).
- `packages/config/env/src/services.ts:18-51` — API service catalog (relay absent by design).
- `packages/config/env/src/index.ts:953-980` — `resolveRedisUrl`.
- `apps/api/shared/src/server/health/indicators/redis.indicator.ts:1-80` — Redis PING health.
- `packages/nest/schema/src/global/identity/auth.ts:49-68` — Better Auth session table (not reused).
- `apps/setup/src/lib/env.ts:26-52` — setup's six-key env.
- `apps/setup/src/lib/server/forward.ts:1-150` — streaming proxy pattern.
- `apps/setup/src/lib/server/claim.ts:35-73,152-220` — single-use claim, constant-time compare (legacy local path).
- `apps/api/tier/runtime/src/main.ts:31-65` — tier entrypoint/port catalog (relay is not this).
- `infra/docker/compose/docker-compose.prod.yml:55-130,348-372` — image producers and setup service.
- `infra/docker/compose/common/setup/docker-compose.config.dev.yml:11-62` — setup dev config (no privileged mounts).
- `infra/docker/builder/api/Dockerfile.api.prod:1-35` — prune/build pattern to mirror.
- `apps/cli/src/api.ts:14-22`, `apps/cli/src/credentials.ts:53-63` — current CLI HTTP/credential conventions.
