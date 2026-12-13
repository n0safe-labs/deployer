# 09 — `@deployer/effect-unix`: the Effect-first Unix transport

> **Superseded in ownership (2026-12-13):** this page designed
> `@deployer/nest-unix`. Per the operator rule — nothing Nest-related in
> `packages/*` — the transport now ships as the framework-free
> `@deployer/effect-unix` core (`packages/effect/unix`), and its Nest binding
> (dynamic module + `serviceLifecycle`) lives in the consuming app. The
> lifecycle, pipeline and test design below applies unchanged; only the
> package/Nest placement changed.

> **Purpose:** one reusable NestJS module that owns a Unix-socket HTTP server,
> mounts an oRPC `OpenAPIHandler`, applies the workload auth and Effect/Nest
> request context, and manages the socket lifecycle (bind, permissions, drain,
> unlink, tests).
>
> **Status:** design. No package exists yet. It is the transport layer for the
> Runtime API and, later, the existing agent doors and the CLI's local mode.

## 1. Why a package

The agent already hand-binds two Unix sockets in
`apps/api/tier/node-agent/src/transport/mesh-transport.service.ts:208-252`:
mkdir, remove stale, `node:http` server, oRPC gateway, chown, chmod, drain,
unlink. The app door needs the same lifecycle; the CLI local mode will need it
too. Copying that code a third time is how the doors drift.

`@deployer/nest-unix` is to Unix sockets what `nest-commander` is to CLI
commands: a small, documented integration module that owns the transport so
feature code does not have to.

It is **not** a Nest microservice transporter. Nest's custom transporters are a
different protocol and lifecycle; this module serves HTTP/oRPC on a UDS inside
the normal Nest application.

## 2. Design principles

1. **One module instance owns one socket.** Multi-socket deployments create
   multiple module instances (or use a future `sockets: []` option); the module
   never guesses.
2. **HTTP/oRPC only.** The module mounts `OpenAPIHandler` at a prefix. It does
   not mount an RPC handler, a WebSocket, or a second codec.
3. **Auth before the handler.** There is no `verify: () => true`. A request
   without a valid workload token is rejected before any procedure runs.
4. **Context per request.** The handler's `context` is built from the request,
   the verified workload, the request id and the Effect host's services.
5. **Fail closed.** Chown failure, a live socket at the path, a bad prefix, a
   missing auth provider or a body over the limit are errors, not warnings.
6. **Lifecycle is observed.** `socketPath`, `state`, `inFlight()` and a ready
   file are exposed for probes and tests.
7. **The package owns the ugly parts:** stale sockets, permissions, drain,
   unlink, body limits, error mapping, request ids, metrics hooks.

## 3. Public API

### 3.1 Module

```ts
@Module({})
export class UnixTransportModule {
    static forRoot(options: UnixTransportOptions): DynamicModule
    static forRootAsync(options: {
        imports?: ModuleMetadata['imports']
        inject?: InjectionToken[]
        useFactory: (...args: unknown[]) => Promise<UnixTransportOptions> | UnixTransportOptions
    }): DynamicModule
}
```

### 3.2 Options

```ts
export type UnixTransportOptions = {
    /** Absolute socket path; the parent directory is created. */
    path: string
    /** File mode after bind. Default 0o660. */
    mode?: number
    /** Owner after bind; default is the process uid/gid. Failure is fatal. */
    owner?: { uid: number; gid: number }
    /** Parent directory mode. Default 0o755. */
    directoryMode?: number
    /** Max request body. Default 16 MiB. */
    bodyLimitBytes?: number
    /** Grace period for in-flight requests on shutdown. Default 10 s. */
    drainTimeoutMs?: number
    /** Write `<path>.ready` after bind; default true. */
    readyFile?: boolean
    /** The public OpenAPI surface. */
    openapi: {
        router: Router
        prefix: `/${string}`
        /** Default `${prefix}/openapi.json`. */
        specPath?: `/${string}`
        /** A pre-generated document; if omitted, generate at boot. */
        spec?: unknown
        handlerOptions?: OpenAPIHandlerOptions
    }
    /** Required. A provider token or a class. */
    auth: InjectionToken<UnixAuthProvider> | Type<UnixAuthProvider>
    /** Build the oRPC context for one request. */
    context: (request: UnixRequest) => Promise<UnixContext> | UnixContext
    /** oRPC standard handler plugins (request id, redaction, ...). */
    plugins?: StandardHandlerPlugin<UnixContext>[]
    /** Logger; defaults to Nest's Logger. */
    logger?: LoggerService
}

export type UnixRequest = {
    readonly method: string
    readonly path: string
    readonly headers: IncomingHttpHeaders
    readonly requestId: string
    readonly workload: WorkloadPrincipal
    readonly signal: AbortSignal
}

export type UnixContext = {
    readonly workload: WorkloadPrincipal
    readonly request: { readonly headers: IncomingHttpHeaders }
    readonly requestId: string
    readonly 'effect/context': EffectContext
}
```

### 3.3 Auth provider

```ts
export interface UnixAuthProvider {
    /**
     * Verify the bearer token. Return the workload principal or throw a
     * typed auth error. The provider may cache verification for the request
     * lifetime, never across requests.
     */
    verify(input: {
        token: string | undefined
        headers: IncomingHttpHeaders
        signal: AbortSignal
    }): Promise<WorkloadPrincipal>
}

export type WorkloadPrincipal = {
    readonly workloadId: string
    readonly serviceId: string
    readonly deploymentId: string
    readonly projectId: string
    readonly environment: string
    readonly node: string
    readonly scopes: readonly string[]
    readonly expiresAt: number
}
```

The module ships a `BearerAuthProvider` base class that parses
`Authorization: Bearer`, calls a verifier, and maps failures to 401/403. The
actual verifier is the platform's workload-token service; the module does not
own token minting.

### 3.4 Service

```ts
@Injectable()
export class UnixTransportService implements OnApplicationBootstrap, OnModuleDestroy {
    readonly socketPath: string
    readonly state: 'idle' | 'binding' | 'listening' | 'draining' | 'closed'
    isListening(): boolean
    inFlight(): number
    close(): Promise<void>
}
```

`close()` is idempotent and is also called by the module's destroy hook.

## 4. Request pipeline

```
incoming socket request
  │
  ├─ 1. request id (generate/propagate X-Request-Id)
  ├─ 2. body limit check (413 before reading the body)
  ├─ 3. auth provider.verify(token) -> WorkloadPrincipal | 401/403
  ├─ 4. context(request) -> { workload, request, requestId, effect/context }
  ├─ 5. route:
  │       /health            -> 200 (no auth? configurable; default auth-free liveness)
  │       specPath           -> 200 application/json
  │       `${prefix}/*`      -> OpenAPIHandler.handle(req, res, { context })
  │       else               -> 404
  ├─ 6. handler error -> typed JSON 500 with requestId, no stack/secret
  └─ 7. metrics/log line (method, path, status, duration, workload, requestId)
```

Auth is **before** the handler, so an unauthenticated request never reaches a
procedure. `/health` is liveness only: no database, no token, no secrets.

## 5. Socket lifecycle

```
idle
  └─ bind:
       1. validate path (absolute, not a directory, parent exists/created)
       2. if a socket exists:
            - connect probe
            - ECONNREFUSED/ENOENT -> unlink stale
            - connected -> fail boot (do not steal a live socket)
       3. create node:http server + OpenAPIHandler
       4. listen(path)
       5. chown (fatal on failure), chmod, write ready file
       6. state = listening
  └─ drain (on shutdown):
       1. state = draining; stop accepting new connections
       2. wait for in-flight <= 0 or drainTimeoutMs
       3. close the server
       4. remove the ready file and the socket (idempotent)
       5. state = closed
```

Rules:

- **Never unlink a live socket.** A second agent on the same volume must fail
  loudly, not delete the first's socket.
- **Chown failure is fatal.** A root agent on a non-prod volume must not silently
  leave the socket `root:root`.
- **Directory mode** is `0755` by default; the socket is `0660`. The parent
  directory must not be world-writable.
- **Ready file** (`<path>.ready`) is written after chmod and removed on close;
  probes can watch it without connecting.
- **Signal handling is the host's job.** The module hooks Nest's destroy; the
  app's `SIGTERM` handler calls `app.close()`.

## 6. Handler wiring

```ts
const handler = new OpenAPIHandler(options.openapi.router, {
    plugins: options.plugins,
    ...options.openapi.handlerOptions,
})

const server = createServer(async (req, res) => {
    const requestId = readOrCreateRequestId(req)
    try {
        if (req.url === '/health') return health(res)
        if (req.url === specPath) return spec(res, document)
        await enforceBodyLimit(req, options.bodyLimitBytes)
        const workload = await auth.verify({ token: bearer(req), headers: req.headers, signal })
        const context = await options.context({ ...req, requestId, workload, signal })
        const result = await handler.handle(req, res, {
            prefix: options.openapi.prefix,
            context,
        })
        if (!result.matched) notFound(res)
    } catch (error) {
        sendError(res, error, requestId)
    }
})
```

Notes:

- `OpenAPIHandler` is constructed once, not per request.
- The handler's `prefix` is a **`handle` option** in this oRPC version, not a
  constructor option; the `handle` call gets both the prefix and the context.
- If the generated spec is checked in, `spec` is served as-is; a `spec:check`
  script compares it to the router and fails CI on drift.
- A `BodyLimitPlugin` is not enough on its own for a UDS; the module checks
  `Content-Length` and streams with a byte counter. Over-limit is `413` and the
  connection is closed.

## 7. File layout

```
packages/nest/unix/
  package.json
  tsconfig.json
  pkg-build.config.ts
  src/
    index.ts
    unix-transport.module.ts
    unix-transport.service.ts
    unix-transport.options.ts
    unix-transport.tokens.ts
    auth/
      unix-auth.provider.ts
      bearer-auth.provider.ts
      auth.errors.ts
    http/
      serve-openapi.ts
      serve-spec.ts
      serve-health.ts
      request-id.ts
      body-limit.ts
      error-response.ts
    lifecycle/
      socket-lifecycle.ts
      socket-ownership.ts
      stale-socket.ts
    testing/
      test-socket.ts
      unix-fetch.ts
  test/
    bind.spec.ts
    auth.spec.ts
    openapi.spec.ts
    lifecycle.spec.ts
    limits.spec.ts
  README.md
```

`testing/test-socket.ts` creates a temp dir + module; `testing/unix-fetch.ts` is
a tiny `node:http` fetch for assertions. Both are exported under
`@deployer/nest-unix/testing` so consumers can test their own procedures.

## 8. Integration

### App door (node agent)

```ts
UnixTransportModule.forRootAsync({
    imports: [NodeAgentModule],
    inject: [ConfigService, EffectHost, WorkloadTokenService],
    useFactory: (config, effectHost, tokens) => ({
        path: config.getOrThrow('NODE_AGENT_RUNTIME_SOCKET'),
        mode: 0o660,
        owner: { uid: 1001, gid: 1001 },
        openapi: {
            router: runtimeAppRouter,
            prefix: '/api',
            specPath: '/openapi.json',
        },
        auth: tokens,                 // implements UnixAuthProvider
        context: async (request) => ({
            workload: request.workload,
            request: { headers: request.headers },
            requestId: request.requestId,
            'effect/context': await effectHost.context(),
        }),
        plugins: [requestIdPlugin(), redactionPlugin()],
    }),
})
```

### Service/admin doors (later)

The same module can serve the existing `node`/`admin` routers on their sockets
(HTTP/oRPC instead of the legacy WS), but that is a **separate migration**. Do
not change the internal mesh protocol as part of the runtime SDK delivery; the
module is designed to be reusable, not to force a cutover.

### CLI local mode

The CLI can mount a small router on a UDS for `deployer dev`; the same module
gives it lifecycle and tests.

## 9. Observability

- Log one line per request: method, route, status, duration, workload id,
  request id. Never log headers, tokens or bodies.
- Metrics (names are proposals): `unix_transport_requests_total`,
  `unix_transport_request_duration_seconds`, `unix_transport_in_flight`,
  `unix_transport_bind_failures_total`, `unix_transport_drain_timeouts_total`.
- Ready file + `/health` for probes.
- A `state` gauge for `idle|binding|listening|draining|closed`.

## 10. Tests the package must ship with

- binds a socket in a temp dir; a real `node:http` request reaches a procedure;
- a stale socket file is replaced; a live socket is not stolen;
- mode is `0660`/`0600` as configured; chown failure is fatal;
- an unauthenticated request is `401`; a wrong-scope request is `403`;
- an unknown path is `404`; the spec is served; `/health` is `200`;
- a body over the limit is `413`; a slow request is drained on shutdown;
- in-flight streams finish or are cancelled within the drain timeout;
- the socket file is gone after `close()`, and `close()` is idempotent;
- the generated spec matches the checked-in document (`--check`);
- a request id is generated when absent and propagated when present;
- an error response contains no token, no stack and no secret.

## 11. Why not `@orpc/nest`

`@orpc/nest` binds procedures to the **Nest HTTP adapter's routes** (Express or
Fastify on TCP). A Unix socket needs its own `node:http` server, so the module
uses `OpenAPIHandler` from `@orpc/openapi/node` directly. We keep the
`@Implement`/`ORPCModule` vocabulary for the BFF, where the Nest adapter is the
server.

Why not a Nest custom transporter: that is a different abstraction (message
patterns, channels) and would not serve HTTP/OpenAPI. The runtime SDK is an HTTP
API on a socket, not a Nest microservice.

## 12. Acceptance criteria

- [ ] One module binds one socket and serves the OpenAPI document.
- [ ] Auth and context are per request; no ambient `verify: () => true`.
- [ ] Stale/live socket handling is correct and tested.
- [ ] Chown/chmod are fail-closed and logged.
- [ ] Drain finishes or cancels within the timeout.
- [ ] The package ships a test harness and is used by the app door first.
- [ ] No secret is ever written to a log or an error by the transport itself.

## 13. Evidence

- Existing lifecycle: `apps/api/tier/node-agent/src/transport/mesh-transport.service.ts:208-252`.
- Existing oRPC server: `packages/mesh/server/src/mesh-websocket.ts`.
- OpenAPI handler: `node_modules/.bun/node_modules/@orpc/openapi/dist/adapters/node/index.d.ts`.
- OpenAPI link/custom fetch: `packages/sdk/src/client.ts:254-266`.
- Effect/Nest context: `packages/nest/effect/src/index.ts`,
  `packages/nest/effect/src/orpc-effect-context.ts`.
- Nest module ergonomics: `packages/nest/mesh/src/mesh-transport.module.ts`,
  `packages/nest/mesh/src/mesh-transport.options.ts`.
