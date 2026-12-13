# @deployer/runtime-sdk

`@deployer/sdk` drives Deployer. `@deployer/runtime-sdk` is how the app you
deployed talks back.

This is the typed TypeScript client for the **Runtime API**: the API served by
the local node agent on the Unix socket the platform mounts into a workload. An
app uses it to learn who it is (`whoami`) and to find its peers (`discovery`).
It is not the BFF client: it never calls the Deployer control plane, it has no
operator credentials and it only reaches the socket it was given.

## Install

```bash
bun add @deployer/runtime-sdk
# or
npm install @deployer/runtime-sdk
```

ESM only, Node 20+ (`engines.node >= 20`). There is no CommonJS entry, no
browser build and no TCP transport: the package imports `node:http` and talks to
a socket path. The entry point is `dist/esm/index.mjs`; declarations are
`dist/types/index.d.ts`.

In this workspace the package is `private` at `0.0.0`; consume it as a workspace
dependency until it is published to a registry your project uses.

## Quick start

```ts
import { RuntimeClient } from '@deployer/runtime-sdk'

const runtime = new RuntimeClient()

if (!runtime.isAvailable()) {
    throw new Error('Not running on a Deployer runtime')
}

const me = await runtime.whoami()
console.log(me.serviceId, me.environment, me.scopes)

const worker = await runtime.discovery.resolve({ params: { name: 'worker' } })
console.log(worker.endpoint, worker.healthy)

await runtime.close()
```

`new RuntimeClient()` reads the injected environment (see below). The
constructor does not dial and does not throw when the platform is absent —
absence is reported by `isAvailable()` and by the first call.

Every option is explicit if you prefer:

```ts
const runtime = new RuntimeClient({
    socketPath: '/run/deployer-runtime/runtime.sock',
    token: process.env.DEPLOYER_RUNTIME_TOKEN,
    timeoutMs: 30_000,
})
```

An explicit `socketPath` or `token` wins over the environment; `tokenFile` is the
credential fallback. `close()` is also available as `Symbol.asyncDispose`, so
explicit resource management closes the client at scope exit:

```ts
await using runtime = new RuntimeClient()
const me = await runtime.whoami()
// `[Symbol.asyncDispose]()` runs `close()` when the block ends
```

## Environment

| Variable                                                               | Default                              | Purpose                                                                                                                                                                           |
| ---------------------------------------------------------------------- | ------------------------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `DEPLOYER_PLATFORM`                                                    | —                                    | Presence sentinel (`deployer`). Read and kept; this client does not branch on it.                                                                                                 |
| `DEPLOYER_RUNTIME_SOCKET`                                              | `/run/deployer-runtime/runtime.sock` | Socket path. Presence is the contract: unset means `isAvailable()` is `false` and calls fail with `PlatformAbsentError`; an explicit `socketPath` option also counts as presence. |
| `DEPLOYER_RUNTIME_TOKEN`                                               | —                                    | Workload bearer token; sent as `Authorization: Bearer …`.                                                                                                                         |
| `tokenFile` (option)                                                   | `/run/deployer-runtime/token`        | Fallback credential, read per request so a rotation is picked up.                                                                                                                 |
| `DEPLOYER_RUNTIME_PROTOCOL`                                            | `1`                                  | Declared protocol major; a mismatch fails with `RuntimeProtocolError` before I/O.                                                                                                 |
| `DEPLOYER_SERVICE_ID` / `DEPLOYER_PROJECT_ID` / `DEPLOYER_ENVIRONMENT` | —                                    | Injected identity hints; `whoami()` is authoritative.                                                                                                                             |

**Precedence.** An explicit option wins over the environment, and a blank or
whitespace-only value counts as unset.

- `socketPath`: the option, else `DEPLOYER_RUNTIME_SOCKET`, else the default
  path. The default path alone is not a declaration — it does not make the
  platform present.
- `tokenFile`: the option, else `/run/deployer-runtime/token`.
- Token, highest first: the `token` option, then `DEPLOYER_RUNTIME_TOKEN`, then
  the contents of the token file. The file is read per request, so a rotated
  credential is picked up without rebuilding the client; a missing, unreadable
  or empty file simply means "no token from that source".
- `timeoutMs`: option only, default `30_000`; `0` disables the deadline. There is
  no environment variable for it.

## API

### Constructor options

| Option       | Type                               | Default                                                              | Notes                                                                                    |
| ------------ | ---------------------------------- | -------------------------------------------------------------------- | ---------------------------------------------------------------------------------------- |
| `socketPath` | `string`                           | `DEPLOYER_RUNTIME_SOCKET`, else `/run/deployer-runtime/runtime.sock` | Supplying it counts as platform presence. A blank string throws `TypeError`.             |
| `token`      | `string`                           | `DEPLOYER_RUNTIME_TOKEN`                                             | Workload credential; wins over `tokenFile`.                                              |
| `tokenFile`  | `string`                           | `/run/deployer-runtime/token`                                        | Read per request when no `token` resolves. A blank string throws `TypeError`.            |
| `timeoutMs`  | `number`                           | `30_000`                                                             | Deadline for one unary call; `0` disables it. Negative or non-finite throws `TypeError`. |
| `fetch`      | `(url, init) => Promise<Response>` | built-in `unixSocketFetch`                                           | Tests and instrumentation. The client never closes a fetch it did not create.            |

Invalid options throw `TypeError` from the constructor. A missing platform does
not.

### Members

| Member                    | Type                        | What it does                                                 |
| ------------------------- | --------------------------- | ------------------------------------------------------------ |
| `socketPath`              | `readonly string`           | The resolved path this client targets.                       |
| `timeoutMs`               | `readonly number`           | The per-call deadline; `0` means none.                       |
| `meta`                    | contract `meta` router      | `info` and `whoami`, typed from `runtimeMetaContract`.       |
| `discovery`               | contract `discovery` router | `resolve` and `list`, typed from `runtimeDiscoveryContract`. |
| `whoami()`                | `Promise<Whoami>`           | `meta.whoami({})`. The only call that returns `scopes`.      |
| `info()`                  | `Promise<Info>`             | `meta.info({})`. Protocol range and advertised `features`.   |
| `isAvailable()`           | `boolean`                   | Synchronous hint; see below.                                 |
| `close()`                 | `Promise<void>`             | Ends the client. Idempotent.                                 |
| `[Symbol.asyncDispose]()` | `Promise<void>`             | Calls `close()`.                                             |

The output types are the contract's, so they can be named without a
hand-written interface:

```ts
import type { RuntimeInfo, RuntimeWhoami } from '@deployer/runtime-sdk'

const me: RuntimeWhoami = await runtime.whoami()
const capabilities: RuntimeInfo = await runtime.info()
```

`whoami()` returns `workloadId`, `serviceId`, `deploymentId`, `projectId`,
`environment`, `node`, `scopes` and `protocolVersion`. `info()` returns
`protocolVersion`, `minProtocolVersion`, `maxProtocolVersion` and `features`; the
feature list can be wider than the procedures this SDK exposes.

### `isAvailable()`

A cheap, synchronous predicate — "is a call worth attempting right now?". It is
`true` only when all of these hold:

1. the client is not closed;
2. a socket is configured — the `socketPath` option or
   `DEPLOYER_RUNTIME_SOCKET`;
3. the declared protocol major matches `1` (an absent declaration counts as
   matching);
4. the path exists and is a socket;
5. a token can be resolved — option, environment, or the token file, read now.

It never dials. A socket file can exist with nothing listening, so `true` is a
hint, not a guarantee: the agent can still refuse, or a `close()` can race the
call. The call's typed error is the source of truth. After `close()` it is
always `false`.

## Contract

`RuntimeClient` composes `runtimeMetaContract` and `runtimeDiscoveryContract`
from `@deployer/runtime-app-contracts` with `oc.router` and derives the typed
surface with `ContractRouterClient` (exported as `RuntimeContractClient`). There
is no hand-written endpoint table: a renamed procedure is a compile error in the
SDK instead of a runtime 404. The link is oRPC's `OpenAPILink`; its origin
(`http://deployer`) is a placeholder because nothing is dialed, and the agent
mounts the handler at `/api`. Every request carries
`x-deployer-runtime-version: 1`.

| Procedure                                 | Request                                 | Returns                                               |
| ----------------------------------------- | --------------------------------------- | ----------------------------------------------------- |
| `meta.info` / `info()`                    | `GET /api/v1/meta`                      | protocol range and `features`                         |
| `meta.whoami` / `whoami()`                | `GET /api/v1/meta/whoami`               | identity, `scopes`, `protocolVersion`                 |
| `discovery.resolve({ params: { name } })` | `GET /api/v1/discovery/services/{name}` | `{ name, endpoint, healthy, replicas, deploymentId }` |
| `discovery.list({})`                      | `GET /api/v1/discovery/services`        | `{ services: [...] }`                                 |

The procedures are the contract's `/v1/...` paths under the agent's `/api`
prefix; neither the composition nor the client adds a segment. `name` is a
lowercase DNS label. `deploymentId` is `null` while a known service has nothing
deployed, and `replicas` is the desired count.

## Errors

Every call failure derives from `RuntimeError`, so one `catch` at the transport
boundary is enough and `kind` keeps it machine-readable.

| Class                  | `kind`            | Extra fields                       | Retryable |
| ---------------------- | ----------------- | ---------------------------------- | --------- |
| `RuntimeHttpError`     | `http`            | `status`, `code`, `body`           | by status |
| `RuntimeNetworkError`  | `network`         | `errno`, `socketPath`              | yes       |
| `RuntimeTimeoutError`  | `timeout`         | `timeoutMs`                        | no        |
| `RuntimeAbortError`    | `aborted`         | —                                  | no        |
| `RuntimeProtocolError` | `protocol`        | `expectedVersion`, `actualVersion` | no        |
| `PlatformAbsentError`  | `platform-absent` | `envVar`                           | no        |

`RuntimeHttpError` is an oRPC/HTTP refusal: `status` is the HTTP status and
`code` is the agent's code, preserved (for example `NOT_FOUND`). `body` is the
decoded error body — oRPC's `{ defined, code, message, data }` shape for a
contract error. A successful response whose body cannot be parsed is reported
the same way with `code: 'MALFORMED_RESPONSE'`.
`RuntimeNetworkError.errno` carries the socket error — `ENOENT`,
`ECONNREFUSED`, `EACCES` and `EPIPE` have dedicated messages — and `socketPath`
says where the client looked.

The base class carries `kind`, `status`, `code`, `body` and `retryable`.
`retryable` is `true` for a network failure, a `429` and most `5xx` (`501`
excepted); it is `false` for a `4xx` refusal, a timeout, an abort, a protocol
mismatch and an absent platform. The SDK never retries on its own: `retryable`
is advice for the caller.

`isRuntimeError()` checks a `Symbol.for` brand as well as the class, so a guard
keeps working when two copies of the package are installed. Errors are built
fresh — no upstream error is kept as `cause` — and messages and decoded bodies
are recursively redacted against the token, `Bearer`/`Basic` spellings and
`authorization`/`x-api-key` values before they reach the caller.

```ts
import { RuntimeNetworkError, isRuntimeError } from '@deployer/runtime-sdk'

try {
    await runtime.discovery.resolve({ params: { name: 'worker' } })
} catch (error) {
    if (!isRuntimeError(error)) throw error

    if (error.code === 'NOT_FOUND') {
        // the agent answered: no such service right now
    } else if (error instanceof RuntimeNetworkError) {
        console.error(error.errno, error.socketPath, error.retryable)
    } else if (error.retryable) {
        // a read may be attempted again; the SDK did not retry it
    }
}
```

## Lifecycle

- One client per process, not per call. It is safe to reuse across requests and
  across concurrent calls.
- `close()` aborts in-flight requests (one lifetime `AbortSignal` is combined
  into every call), closes the transport and keep-alive agent it created, and is
  idempotent — later calls return the same promise.
- After `close()`, calls fail with `RuntimeAbortError` and `isAvailable()` is
  `false`.
- `[Symbol.asyncDispose]()` is `close()`, for `await using`.
- On `SIGTERM`, close after your own drain, in a `finally`. The SDK installs no
  signal handlers.

## What it is not

- **Not `@deployer/sdk`.** That package drives Deployer's BFF for operators
  (sessions, API keys, projects, releases); this one is the reverse direction,
  from a deployed app to its local node agent. See
  [`docs/architecture/40-typescript-sdk.md`](../../docs/architecture/40-typescript-sdk.md).
- **Not a browser client.** Browsers have no Unix-socket `fetch`, and this
  package imports `node:http`. A gateway for browsers would be a separate
  package.
- **Not a second protocol.** It is oRPC `OpenAPILink` over the contract's
  OpenAPI paths; the host in the URL is a placeholder and there is no TCP
  connection.
- **No redirects, no proxy, no cookie jar.** The transport never follows a
  redirect, never reads a proxy variable and never adds a cookie or a credential
  header of its own.
- **No implicit retries.** `retryable` describes the failure; replaying a call is
  the caller's decision.
- **No CLI.**
- **No stream, config, flags or logs API in this slice.** `meta` and
  `discovery` are the whole surface; `info().features` may advertise more than
  the client exposes.

## Testing

Run the suite from this package:

```bash
bun run test        # vitest run, once
bun run test:watch  # vitest, watch mode
```

`bun test` is Bun's built-in runner; these files import `vitest` and run through
the `test` script.

The integration test does not mock the transport. `src/client.spec.ts` starts a
real `node:http` server with a real oRPC `OpenAPIHandler`, listens on a socket
in a temporary directory, and drives `RuntimeClient` through it — `whoami`,
`info`, `resolve`, `list`, a contract `NOT_FOUND`, a missing socket, a protocol
mismatch and `close()`. `src/transport/unix-fetch.spec.ts` does the same for the
transport itself.

That is deliberate. The failures this package must get right are socket and
HTTP semantics: `ENOENT` versus `ECONNREFUSED`, `EACCES`, `EPIPE` after a
half-close, chunked bodies and response framing. A mocked `fetch` replaces
exactly those with whatever the mock author assumed.

`unixSocketFetch()` is exported and can be tested on its own. Like the client it
owns a keep-alive agent, so call `close()` when you are done — otherwise open
connections also keep a test server from finishing `close()`.
