# @deployer/effect-unix

A framework-free, Effect-first Unix-domain-socket HTTP transport that serves one oRPC
`OpenAPIHandler` at a prefix. It handles binding, permissions, authentication, the per-request
context and the error shape, so feature code can expose an HTTP API on a socket without touching
`node:http` or the socket file.

It imports no NestJS framework package and is usable from any Effect host. A Nest binding, if one is
wanted later, would be a separate future package built on this one — it does not exist yet, and
this package never claims otherwise. One transport instance owns one socket; a second socket is a
second instance.

## Quick start

Construct the impl directly with the service shapes, then bind explicitly:

```ts
import { Effect } from 'effect'

import {
    SocketFiles,
    SocketProbe,
    UnixContextBuilder,
    UnixTransport,
    type RunBridge,
    type UnixAuthProviderShape,
} from '@deployer/effect-unix'

const run: RunBridge = (effect) => Effect.runPromise(effect)

const impl = new UnixTransport.live({
    options,
    ports: {
        run,
        auth: hostAuthShape satisfies UnixAuthProviderShape,
        contextBuilder: new UnixContextBuilder.live(),
        probe: new SocketProbe.live(),
        files: new SocketFiles.live(),
    },
})
await Effect.runPromise(impl.bind())
```

Or provide the transport as a layer. `UnixTransport.layer(options, run)` requires the four tags
below; the host supplies `UnixAuthProvider` itself (it has no live layer), alongside the three
live layers:

```ts
import { Layer } from 'effect'

import { UnixAuthProvider } from '@deployer/effect-unix'

const transportLayer = UnixTransport.layer(options, run).pipe(
    Layer.provide(
        Layer.mergeAll(
            Layer.succeed(UnixAuthProvider, UnixAuthProvider.of(hostAuthShape)),
            UnixContextBuilder.layer,
            SocketProbe.layer,
            SocketFiles.layer
        )
    )
)
```

Construction does not bind, in either form. Bind with an explicit `bind()` (or
`onApplicationBootstrap()`) after constructing/resolving the transport; for the layer form, the
scope finalizer closes it idempotently when the scope ends.

`run` is only the `node:http` callback bridge (`RunBridge`): the transport uses it solely where
`node:http` hands it a plain callback — to run the request-pipeline Effect from the request
listener, and to log server `error` events. It is not how this package's own programs run:
`bind`, `close` and the Effects returned by the auth, context-builder, probe and files services
are Effects the host runs itself (as in `Effect.runPromise(impl.bind())` above), never through
`run`. The bridge the host passes does decide the environment (services, clock) that requests
run in.

## Services

Direct construction takes the service shapes; the layer resolves the tags. The four collaborators:

| Tag                                          | Shape (methods)                                                                    | Live layer/impl                                                  | Test fake                                                               |
| -------------------------------------------- | ---------------------------------------------------------------------------------- | ---------------------------------------------------------------- | ----------------------------------------------------------------------- |
| `UnixAuthProvider` (`unix/AuthProvider`)     | `verify(input)`                                                                    | Host-provided only — no live layer/impl and no allow-all default | Harness adapts the plain auth stub; a fake shape can be passed directly |
| `UnixContextBuilder` (`unix/ContextBuilder`) | `build(request)`                                                                   | `UnixContextBuilder.layer`; `new UnixContextBuilder.live()`      | Harness `context` fn adapted to the shape, or a fake shape directly     |
| `SocketProbe` (`unix/SocketProbe`)           | `clearStale(path)`                                                                 | `SocketProbe.layer`; `new SocketProbe.live()`                    | Harness `probe` option                                                  |
| `SocketFiles` (`unix/SocketFiles`)           | `ensureDirectory`, `applyPermissions`, `writeReady`, `removeSocket`, `removeReady` | `SocketFiles.layer`; `new SocketFiles.live()`                    | Harness `files` option (e.g. a recording fake)                          |

## Options

| Option                   | Default                  | Meaning                                                                                                                                       |
| ------------------------ | ------------------------ | --------------------------------------------------------------------------------------------------------------------------------------------- |
| `path`                   | — (required)             | Absolute socket path. The parent directory is created with `directoryMode`.                                                                   |
| `mode`                   | `0o660`                  | Socket file mode after bind.                                                                                                                  |
| `owner`                  | process owner            | `{ uid, gid }` applied after bind. Failure is fatal.                                                                                          |
| `directoryMode`          | `0o755`                  | Mode for the parent directory when the transport creates it; an existing directory keeps its mode.                                            |
| `bodyLimitBytes`         | 16 MiB                   | Largest request body. `content-length` over it is rejected before the handler; the body-limit plugin is the backstop for chunked bodies.      |
| `drainTimeoutMs`         | 10 s                     | How long `close()` waits for in-flight requests before `closeAllConnections()`.                                                               |
| `readyFile`              | `true`                   | Write `<path>.ready` (`{ pid, startedAt, socket }`) after chmod, remove it on close.                                                          |
| `openapi.router`         | — (required)             | The oRPC router.                                                                                                                              |
| `openapi.prefix`         | — (required)             | Mount point, e.g. `/api`.                                                                                                                     |
| `openapi.specPath`       | `${prefix}/openapi.json` | Only used when `spec` is given.                                                                                                               |
| `openapi.spec`           | —                        | A pre-generated OpenAPI document, served verbatim. Omit it and the transport exposes no spec route; it never generates a document at runtime. |
| `openapi.handlerOptions` | —                        | `OpenAPIHandlerOptions` minus `plugins` (the transport owns the plugin chain).                                                                |
| `plugins`                | `[]`                     | oRPC handler plugins that run after the body limit.                                                                                           |

`auth`, `context` and `logger` are not options: auth and context building are the
`UnixAuthProvider` and `UnixContextBuilder` services supplied through the deps above (direct
construction) or provided to `UnixTransport.layer`, and there is no logger option.

## Lifecycle

```
idle -> binding -> listening -> draining -> closed
```

Call `bind()` to bind and `close()` to drain and close; effects are idempotent where the state
machine allows it. `onApplicationBootstrap()` and `onModuleDestroy()` are lifecycle aliases for
the same transitions, so a host bridge can drive them from its own bootstrap/destroy hooks without
this package importing the host framework.

The service exposes `socketPath`, `state()`, `isListening()` and `inFlight()` alongside `bind()`
and `close()`. There is no `run()` member: a bound server is not a forked loop to run, and
service lifecycle interrupts a `run()`-shaped loop first — binding is a one-shot transition on an
already-created server, and closing (explicitly or via the scope finalizer) is its counterpart.

The server and handler are created at construction. On bind, in order: `files.ensureDirectory` for
the parent directory, `probe.clearStale` for any existing socket, listen, mark the socket bound,
`files.applyPermissions` (`chown` when `owner` is set — fatal on failure — then `chmod`), read
`Clock.currentTimeMillis` into the started-at instant used by the ready file and `/health`,
`files.writeReady` when `readyFile` is enabled, attach the server `error` listener, enter
`listening`, then log. If bind fails, the state becomes `closed` and the failure is a
`UnixTransportError`; cleanup discards the server if it is listening and removes the ready file
and socket only when this instance actually bound (`bound`-only cleanup) — a socket this process
did not bind is never unlinked.

On close: wait out an in-progress bind if there is one (from `idle`, go straight to `closed`);
stop accepting, close idle connections, then race waiting for in-flight requests to drain
against `Effect.sleep(drainTimeoutMs)` — a timeout is logged — then `closeAllConnections()`,
await the server close, remove the ready file and the socket (only if bound), enter `closed` and
log. Both `bind()` and `close()` are idempotent: concurrent callers await the one owning attempt,
binding while listening and closing while closed are no-ops, and `close()` never fails — a close
failure is logged and swallowed. A crash leaves the socket file behind; the probe on the next bind
removes it if it is stale.

## Request pipeline and errors

1. **Request id.** `x-request-id` is propagated when it matches `[A-Za-z0-9._:-]{1,200}`;
   otherwise one is generated. It is echoed in responses and error bodies.
2. **Health/spec, then prefix.** `/health` and the configured spec path are served without auth,
   as is a 404 for a path outside the prefix. A path under the prefix that no procedure serves is
   answered 404 `NOT_FOUND` by the handler, after auth.
3. **`content-length` body check.** A declared body over `bodyLimitBytes` is a 413
   `RESOURCE_EXHAUSTED` before the handler sees it.
4. **Bearer parse.** `Authorization` is parsed once; a missing or malformed bearer is a 401
   `UNAUTHENTICATED` before the provider runs.
5. **Auth service.** The `UnixAuthProvider` service's `verify` runs inside the pipeline Effect.
   A `UnixAuthError` is sent with its own status and code (e.g. 401/403); any other failure
   becomes a generic 500 `INTERNAL_SERVER_ERROR` with a caller-safe message, so a dependency's
   message — or a token — cannot leak through an error path.
6. **Context builder service.** `UnixContextBuilder.build` builds the oRPC context from the
   verified workload, the request id and the headers.
7. **`OpenAPIHandler.handle`.** The one handler, constructed at setup, serves the request; its
   typed errors keep their status and code.

Error bodies are always `{ code, message, requestId }` and never carry the token, headers, a
stack, or a dependency's message.

## Testing

`@deployer/effect-unix/testing` exports `TestUnixTransport` and `unixFetch`:

```ts
import { TestUnixTransport } from '@deployer/effect-unix/testing'

const transport = await TestUnixTransport.start({
    router,
    auth: { verify: (input) => verifyToken(input) }, // a plain promise stub
})
try {
    const response = await transport.fetch('/api/ping', {
        headers: { authorization: 'Bearer test' },
    })
    expect(response.status).toBe(200)
} finally {
    await transport.stop()
}
```

The harness is framework-free: it constructs `UnixTransport.live` directly with service-shape deps
(no Nest testing module), binds a real socket in a temp directory, and adapts the plain auth stub
to the `UnixAuthProvider` shape. The `context` override is adapted to the context-builder shape;
without one, the default is the live context builder. The `probe` and `files` options default to
the live implementations, and `clock` fixes time: when supplied, the harness provides it via
`Effect.provideService(..., Clock.Clock, ...)` to the effects it runs — `bind`, `close`, and
requests through its bridge — so the ready file's `startedAt` is deterministic (the live clock is
the default otherwise). It exposes `fetch()` (one real HTTP request over the socket, via
`unixFetch`), `stop()`, `service`, `socketPath`, `directory` and `readyFilePath`. Pass
`socketPath` to bind at a path the spec prepared itself (the stale/live socket cases); the harness
then removes only the socket and the ready file, never a directory it did not create.

Fake-driven failure paths are covered in `src/unix-transport.fakes.spec.ts` with plain
shape-object fakes (no mocking library): a recording `files` fake asserts the bind order
(`ensureDirectory`, `applyPermissions`, `writeReady`), a failing `probe` rejects bind before the
transport ever listens, a failing `applyPermissions` cleans up the bound socket, a fake auth
rejection maps to 403 `SCOPE_MISSING` over a real socket, and a fixed `clock` pins the ready
file's `startedAt`. The existing real-socket specs still cover the wire behaviour.

## Security notes

- The socket's file mode (`0o660` by default) and owner are the trust boundary; give each
  instance its own socket on its own volume/directory, and keep the parent directory from being
  world-writable.
- Auth is required, runs before the handler, and has no allow-all default: the
  `UnixAuthProvider` service must be wired to a real provider — this package ships no live auth
  implementation.
- Chown failure is fatal (fail-closed), runs before chmod because chown can clear permission
  bits, and the ready file is written last, only once the socket is fully secured and listening.
- A live socket is never unlinked: binding probes an existing entry first — `ECONNREFUSED` means
  stale and the file is removed; a successful connect, or a probe that cannot prove the socket is
  dead, fails the boot. Cleanup only ever removes a socket this transport bound.
- `/health` and the spec are unauthenticated on purpose (liveness and shape only), so never put a
  secret in the document.
- `UnixContextBuilder.build` is per request; the transport keeps no ambient request state.

## What it does not do

- No RPC handler and no WebSocket.
- No second codec.
- No spec generation.
- No signal handling; the host closes the transport itself.
- No metrics; hooks are the plugins.
