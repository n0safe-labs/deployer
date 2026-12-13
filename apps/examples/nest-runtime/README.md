# @deployer/example-nest-runtime

A standalone, runnable example (`@deployer/example-nest-runtime`, private) showing how a
NestJS application serves the Runtime API contracts (`@deployer/runtime-app-contracts`) over a
Unix socket via `@deployer/effect-unix`. The whole Nest binding lives in one app-owned module
under `src/transport/` — there is no Nest socket code in `packages/*`. This is example code,
not production code, and it is not part of the node agent.

## How it works

1. `main.ts` creates the Nest app and calls `app.init()` — never `listen()`. The Unix
   transport is the server; the process logs the socket path once the graph is up.
2. `serviceLifecycle(UnixTransport)` in `src/transport/runtime-transport.module.ts` binds the
   socket on bootstrap and drains/unlinks it on destroy, so Nest init/close own the socket
   lifecycle. The transport factory reads the socket path from the environment, generates the
   OpenAPI document from the contract router (`oc.router({ meta, discovery })`), and wires the
   request runner through the Effect host (`host.run`).
3. Per request, the transport parses the bearer token and verifies it with `TokenVerifier`
   (`src/transport/token-verifier.ts`) before any handler runs. The context builder
   (`src/transport/context-builder.ts`) then injects the verified workload plus the app-wide
   Effect context (`host.context()`, under the `'effect/context'` key) into the oRPC context.
4. The controller (`src/runtime/controllers/runtime.controller.ts`) declares each procedure as
   `procedure(contract).$context<UnixContext>().effect(...)` and delegates to
   `RuntimeService`. The transport assembly binds those procedures into the router the
   `OpenAPIHandler` serves at the `/api` prefix. The pre-generated spec is served verbatim,
   auth-free, at `/openapi.json`; `/health` is auth-free too.

## Run

Prerequisite: `bun install` at the repository root (this app is a workspace member via
`apps/**`; its dependencies are declared in this app's `package.json` — do not edit the root
lockfile by hand). From this directory:

```bash
bun run dev     # watch mode
bun run start   # one-shot
```

Local tip: the default socket path, `/run/deployer-runtime/runtime.sock`, may not be writable
off-host. Point the app at a temp path instead — the transport creates the parent directory on
bind:

```bash
RUNTIME_EXAMPLE_SOCKET=/tmp/deployer-runtime-example.sock bun run start
```

## Environment variables

| Variable                 | Default                              | Meaning                                                                             |
| ------------------------ | ------------------------------------ | ----------------------------------------------------------------------------------- |
| `RUNTIME_EXAMPLE_SOCKET` | `/run/deployer-runtime/runtime.sock` | Socket path the transport binds; read by the transport factory at boot.             |
| `RUNTIME_EXAMPLE_TOKEN`  | `example-token`                      | Bearer token `TokenVerifier` accepts; captured when Nest instantiates the verifier. |

Both are picked up at instantiation, so restart the app to rotate either value in this example.

## Try it

With the app running, talk to the socket directly. Authenticated routes need a bearer token;
`/health` and `/openapi.json` do not.

```bash
SOCK="${RUNTIME_EXAMPLE_SOCKET:-/run/deployer-runtime/runtime.sock}"
TOKEN="example-token"

curl --unix-socket "$SOCK" http://localhost/health
curl --unix-socket "$SOCK" http://localhost/openapi.json
curl --unix-socket "$SOCK" -H "Authorization: Bearer $TOKEN" http://localhost/api/v1/meta
curl --unix-socket "$SOCK" -H "Authorization: Bearer $TOKEN" http://localhost/api/v1/meta/whoami
curl --unix-socket "$SOCK" -H "Authorization: Bearer $TOKEN" http://localhost/api/v1/discovery/services
curl --unix-socket "$SOCK" -H "Authorization: Bearer $TOKEN" http://localhost/api/v1/discovery/services/worker
```

A wrong or absent token on a protected route is answered `401 UNAUTHENTICATED` before the
handler runs.

## Use the SDK

`@deployer/runtime-sdk` is a devDependency here (only the spec consumes it); in a real consumer
it would be a regular dependency.

```ts
import { RuntimeClient } from '@deployer/runtime-sdk'

const client = new RuntimeClient({
    socketPath: '/run/deployer-runtime/runtime.sock',
    token: 'example-token',
})

const whoami = await client.whoami()
const info = await client.info()
const worker = await client.discovery.resolve({ params: { name: 'worker' } })
const { services } = await client.discovery.list({})

await client.close()
```

## Test

```bash
bun run test
```

from this directory. The vitest config sets `fileParallelism: false` so socket specs do not
race for a path. `src/example.spec.ts` boots the real `AppModule` over a temp socket (it sets
`RUNTIME_EXAMPLE_SOCKET`/`RUNTIME_EXAMPLE_TOKEN` before compiling the testing module) and
asserts against the wire protocol through `RuntimeClient` and `unixFetch` — no test transport
harness, no TCP.

## Files

| Path                                            | Role                                                                  |
| ----------------------------------------------- | --------------------------------------------------------------------- |
| `src/main.ts`                                   | Boot: `NestFactory.create` + `app.init()` (no `listen()`), signals.   |
| `src/app.module.ts`                             | Root module: Effect runtime, domain module, transport binding.        |
| `src/transport/runtime-transport.module.ts`     | The app-owned binding: auth, context, router, spec, transport.        |
| `src/transport/token-verifier.ts`               | Demo bearer-token auth and the example principal fixture.             |
| `src/transport/context-builder.ts`              | Per-request context: workload + `host.context()` as `effect/context`. |
| `src/runtime/runtime.module.ts`                 | Domain module: controller + service wiring.                           |
| `src/runtime/controllers/runtime.controller.ts` | oRPC procedures over `RuntimeService`.                                |
| `src/runtime/services/runtime.service.ts`       | In-memory roster (`EXAMPLE_SERVICES`) and the info/whoami answers.    |
| `src/runtime/runtime.errors.ts`                 | The domain `NOT_FOUND` error the controller maps to the contract.     |
| `src/example.spec.ts`                           | Wire-level spec through the real Nest binding and socket.             |

## Why no `@Implement`

`@Implement` binds a controller to the Nest HTTP adapter and its default context. The Unix
door is not the HTTP adapter: it uses `OpenAPIHandler` directly, so procedures are data the
transport assembly binds into its router (the node-agent mesh controllers' precedent), typed
against `UnixContext` via `procedure(...).$context<UnixContext>().effect()`.

For the same reason the access middlewares (`requireAuth`, `accessRequired`) are not used
here: they operate on the HTTP door's auth context. Transport auth already ran before the
handler; any scope checks would live in the handler or the service.

## Security notes

`example-token`, `EXAMPLE_PRINCIPAL` and the in-memory `EXAMPLE_SERVICES` roster are demo
fixtures — never production auth or data. There is no workload registry behind the verifier:
it compares the bearer token to one configured value and stamps a fresh principal per call.
`expiresAt` is guarded in the verifier (an already-expired principal is rejected there,
because the transport trusts `expiresAt` and never enforces it — expiry is the provider's
job). The binding sets the socket file mode to `0o660`; the socket's file permissions and
parent directory remain the trust boundary, as with any Unix-socket service.

## How this mirrors a future node-agent binding

The shape here is the one the node agent will use to serve the runtime contract beside its
mesh doors: an app-owned binding module providing the Effect host, running request effects
through `host.run`, building the per-request context from `host.context()`, generating the
spec from the contract router, and riding `serviceLifecycle` for bind/drain. Only the module
location and the real auth implementation would differ.

## Related packages

- `@deployer/effect-unix` — the framework-free Unix transport: [README](../../../packages/effect/unix/README.md)
- `@deployer/nest-effect` — the Nest/Effect bridge (`effectHostProvider`, `serviceLifecycle`, `procedure`): [package](../../../packages/nest/effect)
- `@deployer/runtime-app-contracts` — the meta/discovery contract modules served here: [package](../../../packages/contracts/runtime-app)
- `@deployer/runtime-sdk` — the typed `RuntimeClient` used in the snippet and the spec: [package](../../../packages/runtime-sdk)
