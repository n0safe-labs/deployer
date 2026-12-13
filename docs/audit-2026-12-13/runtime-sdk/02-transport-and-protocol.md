# 02 — Transport: OpenAPI over a Unix socket

> **Decision (2026-12-13):** the runtime socket serves **one** protocol:
> **oRPC's OpenAPI handler**. There is no RPC handler, no WebSocket, no Connect,
> no protobuf and no hand-written JSON protocol on this door.
>
> TypeScript uses oRPC's typed **`OpenAPILink`** with a Unix-socket `fetch`.
> Every other language uses the **same OpenAPI paths** with a standard HTTP
> client over the socket. SDK-less use is `curl`.
>
> The socket is served by the **local node agent**, not the web BFF. See
> [02a-routing](./02-routing.md).

## 1. One contract, one handler, three clients

```
                      ┌────────────────────────────────────────────┐
  TS SDK              │ node:http server on runtime.sock           │
  OpenAPILink ───────▶│                                            │
  (oRPC, typed)       │   OpenAPIHandler(appRouter)                │
                      │     ├── auth middleware (workload token)   │
  Python/Go/etc.      │     ├── Nest + Effect request context      │
  fetch/HTTP ────────▶│     ├── typed JSON errors                   │
                      │     └── SSE for event-iterator outputs     │
  curl ──────────────▶│                                            │
                      └──────────────────┬─────────────────────────┘
                                         │ OpenAPILink (service-client)
                                         ▼
                              owning domain services
                              (project, runtime, fleet, ...)
```

The **contract is the source of truth**. The OpenAPI document is generated from
the same oRPC router with `@orpc/openapi`; it is not a second schema and not
hand-maintained. A procedure added to the runtime contract appears in:

- the TypeScript client's types (through `OpenAPILink`);
- the OpenAPI document and every non-TS SDK;
- the SDK-less `curl` surface;
- the conformance vectors.

That is the whole point: **one contract, one wire protocol, no drift**.

## 2. Why OpenAPI only

| Requirement | How OpenAPI-only satisfies it |
| --- | --- |
| TypeScript type safety | `OpenAPILink` is an oRPC link: it is typed by the router contract and returns the contract's output types |
| Multi-language SDKs | Standard HTTP + JSON; every language already has a client |
| SDK-less by default | `curl --unix-socket` works; no codec to reimplement |
| Effect/Nest backend | `OpenAPIHandler` mounts on a `node:http` server; the context factory yields the Effect runtime and Nest providers |
| Streaming | The handler emits `text/event-stream` for `eventIterator`/`observable` outputs; the BFF already uses this (`docs/architecture/transport-standard.md`) |
| Errors | oRPC `ORPCError` maps to HTTP status + JSON; TypeScript still sees typed contract errors |
| Versioning | One OpenAPI `info.version` + one runtime protocol header |
| No dual schema | The OpenAPI document is generated from the oRPC contract |

What we give up by not mounting an RPC handler:

- the RPC envelope is slightly more compact than OpenAPI's HTTP envelope;
- RPC-only client features (if any) are not available on this door.

Neither matters for an app runtime API whose payloads are JSON and whose
bottleneck is the platform, not the envelope. The TS SDK still gets the oRPC
programming model and type inference; it just uses the OpenAPI codec.

## 3. The TypeScript client: oRPC `OpenAPILink` over UDS

`OpenAPILink` accepts a custom `fetch`, which is the one seam needed for a Unix
socket. The existing BFF SDK already uses this seam
(`packages/sdk/src/client.ts:254-266`); the runtime SDK reuses the pattern with a
socket-aware fetch.

```ts
import { createORPCClient } from '@orpc/client'
import type { ContractRouterClient } from '@orpc/contract'
import { oc } from '@orpc/contract'
import { OpenAPILink } from '@orpc/openapi/fetch'

import {
    runtimeDiscoveryContract,
    runtimeMetaContract,
} from '@deployer/runtime-app-contracts'
import { unixSocketFetch } from './transport/unix-socket-fetch'

const runtimeAppContract = oc.router({
    meta: runtimeMetaContract,
    discovery: runtimeDiscoveryContract,
})
type RuntimeClient = ContractRouterClient<typeof runtimeAppContract>

const link = new OpenAPILink(runtimeAppContract, {
    origin: 'http://deployer',          // host is irrelevant on UDS
    url: '/api',                        // the OpenAPI prefix
    fetch: unixSocketFetch({
        socketPath: process.env.DEPLOYER_RUNTIME_SOCKET!,
        timeoutMs: 30_000,
        token: process.env.DEPLOYER_RUNTIME_TOKEN!,
    }),
    headers: {
        authorization: `Bearer ${process.env.DEPLOYER_RUNTIME_TOKEN!}`,
        'x-deployer-runtime-version': '1',
    },
})

export const deployer = createORPCClient<RuntimeClient>(link)
```

`unixSocketFetch` is a small adapter:

- parses the URL (`http://deployer/api/...`) and keeps only the path;
- calls `node:http.request({ socketPath, path, method, headers })`;
- converts the Node response to a `Response` with a `ReadableStream` body so
  `OpenAPILink` and the existing SSE/stream helpers can consume it;
- forwards `AbortSignal`;
- never follows redirects and never uses a proxy;
- redacts the token from errors.

This is the **only** transport code the TS SDK owns. Types, paths, input/output
encoding, error decoding and streaming all come from oRPC.

For observable outputs, install the existing plugin:

```ts
import { ObservableLinkPlugin } from '@deployer/orpc-utils/observable/link-plugin'

const link = new OpenAPILink(runtimeContract, {
    // ...
    plugins: [new ObservableLinkPlugin(runtimeContract)],
})
```

The plugin converts `Observable` ↔ `AsyncIterable` at the link boundary; it is
already used by the dashboard and is the supported way to consume
`observable()` contracts through `OpenAPILink`
(`packages/transport/orpc/src/observable/link-plugin.ts`).

## 4. The socket server: `OpenAPIHandler` in Nest + Effect

The agent creates one `node:http` server bound to the socket and mounts the
handler:

```ts
import { createServer } from 'node:http'
import { OpenAPIHandler } from '@orpc/openapi/node'

const handler = new OpenAPIHandler(appRouter, {
    plugins: [/* auth, request id, redaction */],
})

const server = createServer(async (req, res) => {
    const result = await handler.handle(req, res, {
        prefix: '/api',
        context: {
            // The workload verified by the auth middleware.
            workload,
            // The Effect runtime + the module's services, exactly like an
            // HTTP controller gets them.
            'effect/context': await effectHost.context(),
            request: { headers: req.headers },
        },
    })

    if (!result.matched) {
        res.writeHead(404).end()
    }
})
```

Key points:

- **`prefix: '/api'`** is a `handle` option (not a constructor option in this
  oRPC version): the handler only answers the app API. `/openapi.json` is
  served by the same server (generated spec), `/health` is a tiny liveness
  endpoint.
- **Context per request**, not per connection: the Effect runtime's services are
  resolved for the request, exactly like `effectMiddleware` does for the BFF.
- **Auth before the handler**: a small middleware reads the bearer token,
  verifies it, and either rejects with `401`/`403` (typed JSON) or attaches
  `workload` to the context. The handler never sees an unauthenticated call.
- **Nest DI**: the router's procedures are implemented by Nest providers
  (services/controllers). The handler is a thin adapter; the business rules stay
  in the domain module.
- **No `@orpc/nest` for this door.** `@orpc/nest` binds procedures to the Nest
  HTTP adapter's routes (TCP). A UDS needs its own `node:http` server, so we use
  `OpenAPIHandler` directly. We keep the `@orpc/nest` decorator/context
  vocabulary where it fits (`@Implement`, `ORPCModule` for the BFF), but the
  Unix transport is a separate module.

## 5. The reusable Unix transport (Effect-first core, app-owned Nest binding)

> Full design: [09 — `@deployer/effect-unix`](./09-nest-unix-transport.md)
> (superseded in ownership: the core is Effect-first; the Nest module lives in
> the consuming app).

The agent already hand-binds two Unix sockets in
`apps/api/tier/node-agent/src/transport/mesh-transport.service.ts:208-252`
(mkdir, remove stale, `node:http` server, oRPC gateway, chown, chmod, drain,
unlink). The app door needs the same lifecycle, and the CLI/local mode will need
it too. Copying that code a third time is how the doors drift.

Create **`@deployer/effect-unix`** (`packages/effect/unix`), a complete
Effect-first Unix transport (`Context.Service` + `static live`, ports for auth
and context). The Nest binding — a dynamic module using `declareModule`,
`useFactory` and `serviceLifecycle` — lives in the consuming app
(`apps/api/tier/node-agent`), never in `packages/*`. It is the UDS equivalent of
what `nest-commander` is for CLI commands: a small, documented module that owns
the transport lifecycle so feature code does not.

### 5.1 API sketch

```ts
UnixTransportModule.forRoot({
    path: process.env.DEPLOYER_RUNTIME_SOCKET!,
    mode: 0o660,
    owner: { uid: 1001, gid: 1001 },       // optional; defaults to the process
    bodyLimitBytes: 16 * 1024 * 1024,
    drainTimeoutMs: 10_000,
    openapi: {
        prefix: '/api',
        router: runtimeAppRouter,
        specPath: '/openapi.json',
        spec: runtimeOpenApiDocument,
    },
    context: async (request) => ({
        'effect/context': await effectHost.context(),
        request: { headers: request.headers },
    }),
    auth: WorkloadAuthMiddleware,           // provider token, not a function
    plugins: [requestIdPlugin, redactionPlugin],
})
```

The module:

- binds `node:http` to the socket path (creating the directory, removing a stale
  socket, refusing a path that is not a socket);
- mounts the `OpenAPIHandler` at `openapi.prefix`;
- serves `openapi.specPath` and `/health` (liveness) itself;
- applies the auth middleware before the handler;
- resolves the context per request (Effect + Nest);
- sets `chown`/`chmod` after bind, warns (does not silently ignore) on failure;
- writes a `ready` file next to the socket for probes;
- on shutdown: stop accepting, drain in-flight requests for
  `drainTimeoutMs`, close the server, unlink the socket (idempotent);
- exposes `socketPath`, `isListening()` and `inFlight()` for tests and probes.

### 5.2 Why a module, not a service in the agent

| Reason | Detail |
| --- | --- |
| Three doors, one lifecycle | Service, admin and app sockets all need bind/cleanup/drain/permissions |
| Tests | A temp socket + a real HTTP client is the only way to test UDS semantics (ENOENT, ECONNREFUSED, EPIPE, half-close) |
| CLI/local | The CLI's local mode already speaks to a socket; it can reuse the same module |
| Consistency | One place for stale-socket handling, mode, ownership, body limits, drain |
| Documentation | A package with a README and examples is easier to review than a 300-line service |

### 5.3 Prior art to follow

- `MeshTransportService` (`apps/api/tier/node-agent/src/transport/mesh-transport.service.ts`)
  for the bind/chown/chmod/drain/unlink lifecycle.
- `@deployer/mesh-server` for a framework-free oRPC server with a verify hook.
- `@orpc/nest` for the `@Implement`/context vocabulary (not the transport).
- `nest-commander` for the "one module owns the integration" ergonomics.
- `@deployer/nest-effect` for the per-request Effect context and lifecycle.

### 5.4 Tests the package must ship with

- binds a socket in a temp dir; a real `node:http` request reaches a procedure;
- a stale socket file is replaced; a live socket is not stolen;
- mode is `0660`/`0600` as configured; chown failure is warned, not swallowed;
- an unauthenticated request is `401`; a wrong-scope request is `403`;
- an unknown path is `404`; `/openapi.json` is served; `/health` is `200`;
- body over the limit is `413`; a slow request is drained on shutdown;
- in-flight streams finish or are cancelled within the drain timeout;
- the socket file is gone after `close()`, and `close()` is idempotent.

## 6. Non-TypeScript and SDK-less clients

The same socket, same paths, standard HTTP:

```bash
# who am I?
curl --unix-socket /run/deployer-runtime/runtime.sock \
  -H "Authorization: Bearer $DEPLOYER_RUNTIME_TOKEN" \
  http://deployer/api/v1/meta/whoami

# resolve a peer
curl --unix-socket /run/deployer-runtime/runtime.sock \
  -H "Authorization: Bearer $DEPLOYER_RUNTIME_TOKEN" \
  http://deployer/api/v1/discovery/services/worker

# tail logs (SSE)
curl -N --unix-socket /run/deployer-runtime/runtime.sock \
  -H "Authorization: Bearer $DEPLOYER_RUNTIME_TOKEN" \
  http://deployer/api/v1/logs/stream?level=info
```

Python, Go, Java/.NET, Rust, PHP and Ruby use their own HTTP client with a Unix
socket transport. They do **not** implement oRPC's RPC codec; they consume the
OpenAPI document and the SSE stream. This is why the OpenAPI-only decision is
what makes the multi-language SDK tractable.

## 7. Door and credential

**One new unix door per node, not a filtered `agent.sock`.** The door is served
by the node agent, not the BFF.

```
/run/deployer-runtime/runtime.sock      mode 0660, owned by the workload group
  ├── /api/...                       OpenAPI (all clients)
  ├── /openapi.json                  generated spec
  └── /health                        liveness
```

- Mount the socket into app workloads; never mount `/var/run/docker.sock` or the
  admin volume.
- The socket lives in its **own volume and directory** (`/run/deployer-runtime`),
  not in `/run/deployer-node`. That directory already holds `agent.sock` (mode
  `0660`, `verify = () => true`) and the admin volume; placing the app socket
  beside it would hand every workload a sibling that acts as the node. The
  separate volume is a security property, not a layout preference.
- `DEPLOYER_RUNTIME_SOCKET=/run/deployer-runtime/runtime.sock`.
- The image-default uid must be able to open the socket: `chown` to a group the
  workload joins, or a per-workload socket with matching ownership.
- Credential options are in [06-security-and-tenancy](./06-security-and-tenancy.md);
  the recommendation is a per-workload, per-deployment token with scopes.

## 8. Protocol conventions

### 8.1 Paths and versioning

- Prefix: `/api`; spec: `/openapi.json`; health: `/health`.
- Every request: `Authorization: Bearer <token>`,
  `X-Deployer-Runtime-Version: 1`.
- Every response: `X-Deployer-Runtime-Version: 1`, `X-Request-Id`.
- `GET /api/v1/meta` returns `{ version, minVersion, maxVersion, capabilities }`.
- A mismatch is `426 Upgrade Required` (or `FAILED_PRECONDITION` in the body),
  never a generic `404`.
- The OpenAPI `info.version` is the same runtime protocol version.

### 8.2 Errors

oRPC maps `ORPCError` to HTTP status + JSON. The runtime contract defines a stable
error `code` for each domain error; the OpenAPI document lists them. The TS SDK
still sees the contract's typed errors through `OpenAPILink`.

```json
{
  "code": "PERMISSION_DENIED",
  "message": "logs.read is required",
  "data": {
    "requestId": "req_...",
    "retryable": false
  }
}
```

No error carries a token, a secret, a database URL or a raw env value. The
redaction plugin runs before the response is written.

### 8.3 Streaming

- A streaming procedure declares `eventIterator()` (pull) or `observable()`
  (push) in the contract.
- The OpenAPI handler emits `text/event-stream`; the BFF already relies on this
  (`docs/architecture/transport-standard.md` §3).
- The TS SDK consumes it through `OpenAPILink` + `ObservableLinkPlugin`, or the
  `streams` helper if the procedure returns an `AsyncIterable`.
- SSE framing: `id` (durable cursor when available), `event` (`log`, `metric`,
  `event`, `heartbeat`, `close`, `error`), `data` (JSON), `retry` (hint).
- Resume: the stream input carries `after`/`cursor`; the client reconnects with
  the last id. `Last-Event-ID` is honored where the handler can map it; otherwise
  the cursor input is the contract.
- Heartbeat every 15 s; the client reconnects after 45 s of silence.
- The client caps its buffer; a slow consumer is closed with
  `event: close`, `reason: slow_consumer`, and resumes from the last id.

### 8.4 Pagination, idempotency and deadlines

- Lists: `?limit=1..100&cursor=...`; response
  `{ items, nextCursor }`. Cursor only; the runtime data is append-heavy.
- Mutations: `Idempotency-Key` header; the agent dedupes for a bounded window
  and returns the original result. A repeated key with a different body is
  `CONFLICT`.
- Deadlines: `X-Deployer-Timeout-Ms` (server-capped) and per-call `timeoutMs` in
  the SDK. A timeout on a mutation returns `DEADLINE_EXCEEDED` with the
  operation id and `retryable: false`.
- Retries: the SDK retries reads only (bounded exponential + jitter); mutations
  retry only with an idempotency key.

## 9. Lifecycle and failure

| Event | Required behavior |
| --- | --- |
| Agent start | Remove a stale socket, bind, chmod/chown, write `ready`, log the path |
| Agent restart | Clients get `ECONNREFUSED`/`ENOENT`; reconnect with backoff + jitter; streams resume by cursor |
| Socket rotation | New path announced through `DEPLOYER_RUNTIME_SOCKET`; old path unlinked after drain |
| Workload redeploy | New token, new deployment id; old token rejected immediately |
| Node drain | App door returns `503` with `retryable: true` for new calls; in-flight requests drain |
| Platform upgrade | Version mismatch is `426` with `minVersion`/`maxVersion`; no generic 404 |
| Token expiry | `401` with `expired` detail; the app re-reads the token after restart |
| Rate limit | `429` with `retryAfterMs`; the SDK honors it for reads |
| Auth service down | The agent fails closed for mutating scopes; cached read-only checks may be allowed if explicitly designed |

## 10. What this replaces

The previous draft considered Connect/protobuf and a hand-written JSON protocol.
Both are rejected:

- **Connect/protobuf** adds a second schema and a toolchain that the platform
  does not use. The OpenAPI document already gives multi-language codegen.
- **Hand-written JSON** duplicates what `OpenAPIHandler` already emits and loses
  oRPC's contract typing.
- **oRPC RPC handler** is not mounted on this door: one protocol is simpler, and
  the OpenAPI codec is what non-TS clients can actually consume.

The internal agent/mesh doors keep their existing oRPC-over-WebSocket protocol.
That is an internal protocol, not the app contract; it does not change here.

## 11. Open decisions

1. **Spec generation cadence:** generate `/openapi.json` at boot from the router,
   or check in a generated file and diff it in CI? Recommendation: both — check
   in for review, serve the generated one at runtime, fail CI on drift.
2. **SSE resume:** implement `Last-Event-ID` in a handler plugin, or require a
   cursor input on every stream? Recommendation: cursor input first (portable),
   `Last-Event-ID` as a convenience.
3. **Token delivery:** env for MVP, `0400` file for v1.1. See 06.
4. **OpenAPI 3.1 vs 3.0.3:** generate 3.1 for the platform, also emit a 3.0.3
   compatibility document for codegen tools that lag. Decide after the protocol
   spike.
5. **Body limits:** 16 MiB default for unary; streams unbounded but buffered.
   Confirm with the storage/presign and log-history use cases.

## 12. Evidence

- `OpenAPIHandler`: `node_modules/.bun/node_modules/@orpc/openapi/dist/adapters/node/index.d.ts`.
- `OpenAPILink` + custom `fetch`: `node_modules/.bun/node_modules/@orpc/openapi/dist/adapters/fetch/index.d.ts`;
  existing use in `packages/sdk/src/client.ts:254-266`.
- SSE event streams: `@standard-server/node` (`text/event-stream`);
  `docs/architecture/transport-standard.md`.
- Observable plugin: `packages/transport/orpc/src/observable/link-plugin.ts`.
- Existing UDS lifecycle: `apps/api/tier/node-agent/src/transport/mesh-transport.service.ts:208-252`.
- Existing framework-free oRPC server: `packages/mesh/server/src/mesh-websocket.ts`.
- Effect/Nest context: `packages/nest/effect/src/index.ts`,
  `packages/nest/effect/src/orpc-effect-context.ts`.
- Contract builder: `packages/transport/orpc/src/builder/**`.
