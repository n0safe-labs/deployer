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
   OpenAPI document from the contract router
   (`oc.router({ meta, discovery, config, flags, logs, metrics, jobs })`), and wires the request
   runner through the Effect host (`host.run`).
3. Per request, the transport parses the bearer token and verifies it with `TokenVerifier`
   (`src/transport/token-verifier.ts`) before any handler runs. The verifier accepts two plain
   configured fixture tokens: a full-scope default and a limited no-logs token. The context
   builder (`src/transport/context-builder.ts`) then injects the verified workload plus the
   app-wide Effect context (`host.context()`, under the `'effect/context'` key) into the oRPC
   context.
4. The controller (`src/runtime/controllers/runtime.controller.ts`) declares each procedure as
   `procedure(contract).$context<UnixContext>().effect(...)`, enforces the same workload scope
   gates as the node agent, and delegates to `RuntimeService`. Config, flags, jobs, logs and
   metrics come from deterministic in-memory fixtures, not Docker. The transport assembly binds those procedures
   into the router the `OpenAPIHandler` serves at the `/api` prefix. The pre-generated spec is
   served verbatim, auth-free, at `/openapi.json`; `/health` is auth-free too.

## Procedures and scopes

`none` means no scope beyond transport authentication (a valid workload token is still
required). Missing scopes fail with the contract's standard `403 FORBIDDEN` payload whose
message is `Workload token lacks required scope: <scope>` before any handler work runs.

| Procedure          | HTTP request                             | Required scope |
| ------------------ | ---------------------------------------- | -------------- |
| `meta.info`        | `GET /api/v1/meta`                       | none           |
| `meta.whoami`      | `GET /api/v1/meta/whoami`                | none           |
| `discovery.resolve`| `GET /api/v1/discovery/services/{name}`  | `discovery`    |
| `discovery.list`   | `GET /api/v1/discovery/services`         | `discovery`    |
| `config.get`       | `GET /api/v1/config`                     | `config.read`  |
| `flags.evaluate`   | `GET /api/v1/flags`                      | `flags.read`   |
| `jobs.list`        | `GET /api/v1/jobs`                       | `jobs.read`    |
| `jobs.listRuns`    | `GET /api/v1/jobs/{id}/runs`             | `jobs.read`    |
| `jobs.enqueue`     | `POST /api/v1/jobs`                      | `jobs.run`     |
| `jobs.get`         | `GET /api/v1/jobs/{id}`                  | `jobs.run`     |
| `logs.query`       | `GET /api/v1/logs`                       | `logs.read`    |
| `logs.stream`      | `GET /api/v1/logs/stream`                | `logs.read`    |
| `metrics.snapshot` | `GET /api/v1/metrics`                    | `metrics.read` |

The discovery roster comes from `EXAMPLE_SERVICES`; config, flags, jobs, logs and metrics are
fixture-only, served from deterministic in-memory state in
`src/runtime/services/runtime.service.ts` (including an idempotent job map and a seeded `job-1`).
Production reads the authenticated principal's deployment; the example ignores the deployment id
and serves the deterministic fixture to any scoped caller.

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

| Variable                        | Default                              | Meaning                                                                                                                                    |
| ------------------------------- | ------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------ |
| `RUNTIME_EXAMPLE_SOCKET`        | `/run/deployer-runtime/runtime.sock` | Socket path the transport binds; read by the transport factory at boot.                                                                    |
| `RUNTIME_EXAMPLE_TOKEN`         | `example-token`                      | Full-scope bearer token (`identity`, `discovery`, `config.read`, `flags.read`, `logs.read`, `metrics.read`, `jobs.read`, `jobs.run`) accepted by `TokenVerifier`; captured at instantiation. |
| `RUNTIME_EXAMPLE_TOKEN_NO_LOGS` | `example-token-no-logs`              | Limited bearer token (`identity`, `discovery`, `metrics.read`; no `logs.read`, `config.read`, `flags.read`, `jobs.read`, `jobs.run`) accepted by `TokenVerifier`; captured at instantiation. |

All three are picked up at instantiation, so restart the app to rotate any value in this
example. These are plain configured fixture tokens, not production HS256-signed workload
tokens: production verifies HS256 workload tokens, while this example compares the bearer
token directly against the configured fixture values.

## Try it

With the app running, talk to the socket directly. Authenticated routes need a bearer token;
`/health` and `/openapi.json` do not.

```bash
SOCK="${RUNTIME_EXAMPLE_SOCKET:-/run/deployer-runtime/runtime.sock}"
TOKEN="example-token"
NO_LOGS_TOKEN="example-token-no-logs"

curl --unix-socket "$SOCK" http://localhost/health
curl --unix-socket "$SOCK" http://localhost/openapi.json
curl --unix-socket "$SOCK" -H "Authorization: Bearer $TOKEN" http://localhost/api/v1/meta
curl --unix-socket "$SOCK" -H "Authorization: Bearer $TOKEN" http://localhost/api/v1/meta/whoami
curl --unix-socket "$SOCK" -H "Authorization: Bearer $TOKEN" http://localhost/api/v1/discovery/services
curl --unix-socket "$SOCK" -H "Authorization: Bearer $TOKEN" http://localhost/api/v1/discovery/services/worker
curl --unix-socket "$SOCK" -H "Authorization: Bearer $TOKEN" http://localhost/api/v1/config
curl --unix-socket "$SOCK" -H "Authorization: Bearer $TOKEN" "http://localhost/api/v1/flags?keys=new-ui"
curl --unix-socket "$SOCK" -H "Authorization: Bearer $TOKEN" http://localhost/api/v1/jobs
curl --unix-socket "$SOCK" -H "Authorization: Bearer $TOKEN" "http://localhost/api/v1/jobs/job-1/runs?limit=5"
curl --unix-socket "$SOCK" -H "Authorization: Bearer $TOKEN" -H "Content-Type: application/json" \
  -d '{"command":"echo job","idempotencyKey":"example-1"}' http://localhost/api/v1/jobs
curl --unix-socket "$SOCK" -H "Authorization: Bearer $TOKEN" http://localhost/api/v1/jobs/job-1
curl --unix-socket "$SOCK" -H "Authorization: Bearer $TOKEN" "http://localhost/api/v1/logs?limit=2"
curl --unix-socket "$SOCK" -N -H "Authorization: Bearer $TOKEN" -H "Accept: text/event-stream" \
   "http://localhost/api/v1/logs/stream?tail=2"
curl --unix-socket "$SOCK" -H "Authorization: Bearer $TOKEN" http://localhost/api/v1/metrics
```

The stream endpoint is SSE (`text/event-stream`); in this example it replays the selected
fixture tail and closes rather than following forever. `tail=0` yields no lines and closes.

A wrong or absent token on a protected route is answered `401 UNAUTHENTICATED` before the
handler runs. A valid token missing the required scope gets `403 FORBIDDEN`; for example, the
no-logs token on a logs route:

```bash
curl --unix-socket "$SOCK" -H "Authorization: Bearer $NO_LOGS_TOKEN" \
  http://localhost/api/v1/logs
```

returns the contract's `FORBIDDEN` body with
`Workload token lacks required scope: logs.read`.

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
const config = await client.config.get({})
const flags = await client.flags.evaluate({ query: { keys: 'new-ui' } })
const { jobs } = await client.jobs.list({})
const runs = await client.jobs.listRuns({ params: { id: 'job-1' }, query: { limit: 5 } })
const queued = await client.jobs.enqueue({
    body: { command: 'echo job', idempotencyKey: 'example-1' },
})
const job = await client.jobs.get({ params: { id: queued.id } })
const logs = await client.logs.query({ query: { limit: 2 } })
const metrics = await client.metrics.snapshot({})

for await (const line of client.logs.stream({ query: { tail: 2 } })) {
    console.log(line.at, line.stream, line.level, line.text)
}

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
harness, no TCP. `src/raw-socket.spec.ts` covers the raw HTTP/socket wire contract, and
`src/conformance.spec.ts` boots the example and runs the real-mode protocol conformance
vectors (including the no-logs token's `403`), so the suite exercises the same checks
described below.

To run real-mode conformance against an already-running example (for example one started with
`RUNTIME_EXAMPLE_SOCKET=/tmp/deployer-runtime-example.sock`), from the repository root:

```bash
SOCK=/tmp/deployer-runtime-example.sock
bun --bun scripts/runtime-conformance.ts --socket "$SOCK" --token example-token \
  --token-no-logs example-token-no-logs --token-no-new-scopes example-token-no-logs
```

## Files

| Path                                            | Role                                                                                     |
| ----------------------------------------------- | ---------------------------------------------------------------------------------------- |
| `src/main.ts`                                   | Boot: `NestFactory.create` + `app.init()` (no `listen()`), signals.                      |
| `src/app.module.ts`                             | Root module: Effect runtime, domain module, transport binding.                           |
| `src/transport/runtime-transport.module.ts`     | The app-owned binding: auth, context, router (meta/discovery/config/flags/logs/metrics/jobs), spec, transport. |
| `src/transport/token-verifier.ts`               | Demo bearer-token auth, full/no-logs tokens and principal fixtures.                      |
| `src/transport/context-builder.ts`              | Per-request context: workload + `host.context()` as `effect/context`.                    |
| `src/runtime/runtime.module.ts`                 | Domain module: controller + service wiring.                                              |
| `src/runtime/controllers/runtime.controller.ts` | oRPC procedures and scope gates over `RuntimeService`.                                   |
| `src/runtime/services/runtime.service.ts`       | In-memory roster, config/flags/jobs fixtures and log/metrics fixtures.                   |
| `src/runtime/runtime.errors.ts`                 | The domain `NOT_FOUND` error the controller maps to the contract.                        |
| `src/example.spec.ts`                           | Wire-level spec through the real Nest binding and socket.                                |
| `src/raw-socket.spec.ts`                        | Raw `node:http` wire checks over the real Unix socket.                                    |
| `src/conformance.spec.ts`                       | Boots the example and runs real-mode runtime conformance vectors.                        |

## Why no `@Implement`

`@Implement` binds a controller to the Nest HTTP adapter and its default context. The Unix
door is not the HTTP adapter: it uses `OpenAPIHandler` directly, so procedures are data the
transport assembly binds into its router (the node-agent mesh controllers' precedent), typed
against `UnixContext` via `procedure(...).$context<UnixContext>().effect()`.

For the same reason the access middlewares (`requireAuth`, `accessRequired`) are not used
here: they operate on the HTTP door's auth context. Transport auth already ran before the
handler; the controller enforces the workload-token scope gates (`discovery`, `config.read`,
`flags.read`, `jobs.read`, `jobs.run`, `logs.read`, `metrics.read`) itself, matching the node agent.

## Security notes

`example-token`, `example-token-no-logs`, `EXAMPLE_PRINCIPAL`, `EXAMPLE_NO_LOGS_PRINCIPAL`,
`EXAMPLE_SERVICES`, config/flags/jobs fixtures, `EXAMPLE_LOG_LINES` and
`EXAMPLE_METRICS_SNAPSHOT` are demo fixtures —
never production auth or data. This example does not verify HS256 signatures: production
workload tokens are HS256-signed and verified by the production verifier, while this example
compares the bearer token to two plain configured fixture values and mints a fresh principal
with the matching fixture's scopes per call. The verifier does not log tokens. There is no
workload registry behind it.

`expiresAt` is guarded in the verifier (an already-expired principal is rejected there,
because the transport trusts `expiresAt` and never enforces it — expiry is the provider's
job). The binding sets the socket file mode to `0o660`; the socket's file permissions and
parent directory remain the trust boundary, as with any Unix-socket service.

## How this mirrors a future node-agent binding

The shape here is the one the node agent uses to serve the runtime contract beside its mesh
doors: an app-owned binding module providing the Effect host, running request effects through
`host.run`, building the per-request context from `host.context()`, generating the spec from
the contract router, and riding `serviceLifecycle` for bind/drain. Only the auth
implementation, the backing collaborators (Docker instead of fixtures) and the module location
differ.

## Related packages

- `@deployer/effect-unix` — the framework-free Unix transport: [README](../../../packages/effect/unix/README.md)
- `@deployer/nest-effect` — the Nest/Effect bridge (`effectHostProvider`, `serviceLifecycle`, `procedure`): [package](../../../packages/nest/effect)
- `@deployer/runtime-app-contracts` — the meta/discovery/config/flags/jobs/logs/metrics contract modules served here: [package](../../../packages/contracts/runtime-app)
- `@deployer/runtime-sdk` — the typed `RuntimeClient` used in the snippet and the spec: [package](../../../packages/runtime-sdk)
