# @deployer/runtime-sdk

`@deployer/sdk` drives Deployer. `@deployer/runtime-sdk` is how the app you
deployed talks back.

This is the typed TypeScript client for the **Runtime API**: the API served by
the local node agent on the Unix socket the platform mounts into a workload. An
app uses it to learn who it is (`whoami`), to find its peers (`discovery`), to
read its resolved configuration (`config`), evaluate feature flags (`flags`), read
its job schedules and runs (`jobs`), read and follow its own logs (`logs`) and
read its own resource-metrics snapshot (`metrics`).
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

In this workspace the source package stays `private` as a publish guard; release
tags `runtime-sdk-vX.Y.Z` publish the bundled public artifact prepared by
`bun run pack:prepare` (see `docs/protocol/publishing.md`).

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
- `timeoutMs`: option only, default `30_000`; `0` disables the deadline. It
  bounds the wait for response headers, so a followed stream is not cut. There
  is no environment variable for it.

## API

### Constructor options

| Option       | Type                               | Default                                                              | Notes                                                                                                                |
| ------------ | ---------------------------------- | -------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------- |
| `socketPath` | `string`                           | `DEPLOYER_RUNTIME_SOCKET`, else `/run/deployer-runtime/runtime.sock` | Supplying it counts as platform presence. A blank string throws `TypeError`.                                         |
| `token`      | `string`                           | `DEPLOYER_RUNTIME_TOKEN`                                             | Workload credential; wins over `tokenFile`.                                                                          |
| `tokenFile`  | `string`                           | `/run/deployer-runtime/token`                                        | Read per request when no `token` resolves. A blank string throws `TypeError`.                                        |
| `timeoutMs`  | `number`                           | `30_000`                                                             | Response-headers deadline; `0` disables it. A followed stream is not cut. Negative or non-finite throws `TypeError`. |
| `fetch`      | `(url, init) => Promise<Response>` | built-in `unixSocketFetch`                                           | Tests and instrumentation. The client never closes a fetch it did not create.                                        |

Invalid options throw `TypeError` from the constructor. A missing platform does
not.

### Members

| Member                    | Type                        | What it does                                                                |
| ------------------------- | --------------------------- | --------------------------------------------------------------------------- |
| `socketPath`              | `readonly string`           | The resolved path this client targets.                                      |
| `timeoutMs`               | `readonly number`           | The response-headers deadline; a followed stream is not cut.                |
| `meta`                    | contract `meta` router      | `info` and `whoami`, typed from `runtimeMetaContract`.                      |
| `discovery`               | contract `discovery` router | `resolve` and `list`, typed from `runtimeDiscoveryContract`.                |
| `config`                  | contract `config` router    | `get` — the deployment's resolved config snapshot.                          |
| `flags`                   | contract `flags` router     | `evaluate` — evaluated feature flags with source and reason.                |
| `jobs`                    | contract `jobs` router      | `list`, `listRuns`, `enqueue` (durable app job) and `get` (poll status/result). |
| `logs`                    | contract `logs` router      | `query` (bounded window) and `stream` (followed SSE as an `AsyncIterable`). |
| `metrics`                 | contract `metrics` router   | `snapshot` — the deployment's own CPU/memory samples.                       |
| `whoami()`                | `Promise<Whoami>`           | `meta.whoami({})`. The only call that returns `scopes`.                     |
| `info()`                  | `Promise<Info>`             | `meta.info({})`. Protocol range and advertised `features`.                  |
| `isAvailable()`           | `boolean`                   | Synchronous hint; see below.                                                |
| `close()`                 | `Promise<void>`             | Ends the client. Idempotent.                                                |
| `[Symbol.asyncDispose]()` | `Promise<void>`             | Calls `close()`.                                                            |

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

`logs.query({ query: { limit } })` returns one unary window of this deployment's
own Docker logs: `lines` (`id`, `containerId`, `containerName`, `at`, `stream`,
`level`, `text`) plus `truncated`. `since` optionally narrows the window. The
deployment is the one the workload token names, never a request parameter.

`logs.stream({ query: { tail, since } })` follows this deployment's own
containers on this node as an `AsyncIterable` of the same line shape. `tail`
bounds the replay before following (`0` replays nothing); `since` narrows the
Docker window. Breaking out of the `for await` closes the agent-side stream, and
so does `close()`. The deployment is the one the workload token names, never a
request parameter.

```ts
import { RuntimeClient } from '@deployer/runtime-sdk'

const client = new RuntimeClient({
    socketPath: '/run/deployer-runtime/runtime.sock',
    token: 'the workload token',
})

const seenEnough = (): boolean => false // replace with real logic

try {
    for await (const line of client.logs.stream({
        query: { tail: 100, since: new Date(Date.now() - 60_000) },
    })) {
        console.log(line.at, line.stream, line.text)
        if (seenEnough()) break // closes the agent-side stream
    }
} finally {
    await client.close()
}
```

`metrics.snapshot({})` returns this deployment's own resource-metrics snapshot:
`{ containers, at }`. Each sample has `containerId`, `containerName`, `cpuUsage`
(percent of host CPU, 2 decimals), `memoryUsage` and `memoryLimit` (bytes) and
`at` (ISO time the sample was read). There is one sample per container whose
stats Docker could read. The deployment is the one the workload token names,
never a request parameter.

`config.get({})` returns `RuntimeConfigSnapshot`: `deploymentId`, `serviceId`,
`projectId`, `environment`, `environmentId`, `environmentName`,
`environmentKind`, `generatedAt`, and `variables`. Each variable has `key`,
`source` (`project`, `dependency`, `environment`, `group`, `service`,
`preview`), `scope` (`build`, `runtime`, `both`), `secret`, and `value`
(withheld as `null` for secrets). The snapshot belongs to the deployment the
workload token names.

`flags.evaluate({ query: { keys?, subjectId? } })` returns
`RuntimeFlagsEvaluations`: `{ evaluations, generatedAt }`. Each evaluation has
`key`, `value` (boolean, string, number, JSON object, or JSON array), `kind`
(`boolean`, `string`, `number`, `json`), `source` (`flag`, `fallback`), `reason`
(`matched`, `rollout_excluded`, `unknown`, `disabled`, `kind_mismatch`),
`flagId` (`string | null`), and `scopeKind` (`platform`, `project`,
`environment`, `service`, or `null`). `keys` is a comma-separated list of flag
keys (max 1000 characters); omit it to evaluate every visible flag. `subjectId`
overrides the rollout subject (1..256 characters). Both are optional query
fields.

`jobs.list({})` returns `{ jobs: RuntimeJobSchedule[] }`. A schedule carries its
definition and derived state: `id`, `serviceId`, `name`, `enabled`, `kind`
(`cron`, `interval`), `expression`, `timezone`, `overlap` (`skip`, `allow`,
`replace`), `command`, `steps` (or `null`), `retries`, `pausedAt`, `pausedBy`,
`missedRunPolicy` (`skip`, `run_once`), `retryBackoffSeconds`, `timeoutSeconds`,
`ttlSeconds`, `rowVersion`, `refusal`, `nextRunAt`, `createdAt`, `updatedAt`.
Each step has `name`, `image`, `command`, `timeoutSeconds` (nullable fields are
`null` when unset). `jobs.listRuns({ params: { id }, query: { limit? } })`
returns `{ runs: RuntimeJobRun[] }`; `limit` defaults to `50` and must be
`1..200`. A run has `id`, `scheduleId`, `status` (`queued`, `running`,
`success`, `failed`, `skipped`), `trigger` (`clock`, `manual`, `webhook`),
`actor`, `scheduledFor`, `attempt`, `hasLogs`, `startedAt`, `finishedAt`,
`exitCode`, `containerId`, `error`, `createdAt`. The schedule procedures are
read-only: the SDK cannot create, edit, pause or trigger a schedule.

`jobs.enqueue({ command, payload?, idempotencyKey?, timeoutSeconds? })` sends
`POST /api/v1/jobs` and returns the durable `RuntimeAppJob` row (initially
`status: 'queued'`, or the existing row for a repeated `idempotencyKey` within
the same service — it is never re-run). `command` is 1..1024 characters,
`payload` is a JSON object whose serialized form is at most 16 KiB,
`idempotencyKey` is 1..200 characters, and `timeoutSeconds` is `1..3600`
(default `60`; TTL is the timeout plus a 60-second grace). The service allows at
most 100 active (`queued` + `running`) jobs per service. Enqueue returns the
persisted row, not the final result: poll `jobs.get({ params: { id } })`
(`GET /api/v1/jobs/{id}`) until `status` is terminal (`succeeded`, `failed`,
`cancelled` or `expired`). The row has `id`, `serviceId`, `deploymentId`
(nullable), `status`, `command`, `result` (`{ exitCode, containerId, durationMs }`
or `null`), `error` (safe bounded sentence or `null`), `attempt`, `maxAttempts`,
`timeoutSeconds`, `ttlSeconds`, `createdAt`, `startedAt`, `finishedAt` and
`expiresAt`. Container environment values and captured logs never appear in the
row. Both procedures require the `jobs.run` workload-token scope; a job of
another service answers `404 NOT_FOUND`.

```ts
const snapshot = await runtime.config.get({})
const flags = await runtime.flags.evaluate({
    query: { keys: 'new-ui,billing', subjectId: me.serviceId },
})
const { jobs } = await runtime.jobs.list({})
const { runs } = await runtime.jobs.listRuns({
    params: { id: jobs[0]?.id ?? 'missing' },
    query: { limit: 10 },
})
const queued = await runtime.jobs.enqueue({
    command: 'bun run backup',
    payload: { dryRun: false },
    idempotencyKey: 'backup-2026-12-16',
    timeoutSeconds: 120,
})
const finished = await runtime.jobs.get({ params: { id: queued.id } })
```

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

`RuntimeClient` composes `runtimeMetaContract`, `runtimeDiscoveryContract`,
`runtimeConfigContract`, `runtimeFlagsContract`, `runtimeJobsContract`,
`runtimeLogsContract` and `runtimeMetricsContract` from
`@deployer/runtime-app-contracts` with `oc.router` and derives the typed surface
with `ContractRouterClient` (exported as `RuntimeContractClient`). There is no
hand-written endpoint table: a renamed procedure is a compile error in the SDK
instead of a runtime 404. The convenience types `RuntimeConfigSnapshot`,
`RuntimeFlagsEvaluations`, `RuntimeJobSchedule` and `RuntimeJobRun` are derived
from the same contract client. The link is oRPC's `OpenAPILink`; its origin
(`http://deployer`) is a placeholder because nothing is dialed, and the agent
mounts the handler at `/api`. Every request carries
`x-deployer-runtime-version: 1`.

| Procedure                                              | Request                                 | Returns                                                      |
| ------------------------------------------------------ | --------------------------------------- | ------------------------------------------------------------ |
| `meta.info` / `info()`                                 | `GET /api/v1/meta`                      | protocol range and `features`                                |
| `meta.whoami` / `whoami()`                             | `GET /api/v1/meta/whoami`               | identity, `scopes`, `protocolVersion`                        |
| `discovery.resolve({ params: { name } })`              | `GET /api/v1/discovery/services/{name}` | `{ name, endpoint, healthy, replicas, deploymentId }`        |
| `discovery.list({})`                                   | `GET /api/v1/discovery/services`        | `{ services: [...] }`                                        |
| `config.get({})`                                       | `GET /api/v1/config`                    | `RuntimeConfigSnapshot` (`{ deploymentId, ..., variables }`) |
| `flags.evaluate({ query: { keys?, subjectId? } })`     | `GET /api/v1/flags?keys=&subjectId=`    | `RuntimeFlagsEvaluations` (`{ evaluations, generatedAt }`)   |
| `jobs.list({})`                                        | `GET /api/v1/jobs`                      | `{ jobs: RuntimeJobSchedule[] }`                             |
| `jobs.listRuns({ params: { id }, query: { limit? } })` | `GET /api/v1/jobs/{id}/runs?limit=`     | `{ runs: RuntimeJobRun[] }`                                  |
| `jobs.enqueue({ command, payload?, ... })`              | `POST /api/v1/jobs`                     | `RuntimeAppJob` (queued or existing idempotent row)          |
| `jobs.get({ params: { id } })`                          | `GET /api/v1/jobs/{id}`                 | `RuntimeAppJob` (poll until terminal)                        |
| `logs.query({ query: { limit } })`                     | `GET /api/v1/logs?since=&limit=`        | `{ lines, truncated }`                                       |
| `logs.stream({ query: { tail, since } })`              | `GET /api/v1/logs/stream?tail=&since=`  | `AsyncIterable` of log lines (SSE)                           |
| `metrics.snapshot({})`                                 | `GET /api/v1/metrics`                   | `{ containers, at }`                                         |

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
  OpenAPI paths — `logs` included; the host in the URL is a placeholder and
  there is no TCP connection.
- **No redirects, no proxy, no cookie jar.** The transport never follows a
  redirect, never reads a proxy variable and never adds a cookie or a credential
  header of its own.
- **No implicit retries.** `retryable` describes the failure; replaying a call is
  the caller's decision.
- **No CLI.**
- **No control-plane writes.** `config` and `flags` are read-only and job
  schedules cannot be created, edited, paused or triggered. The one write is
  `jobs.enqueue` / `jobs.get`: a durable one-shot job for the token's own
  service, scoped by `jobs.run`, carrying an optional idempotency key. There are
  no other mutation procedures. `logs.stream` is the one followed procedure.
  `info().features` may advertise more than the client exposes.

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
`info`, `resolve`, `list`, `config.get`, `flags.evaluate`, `jobs.list`,
`jobs.listRuns`, `logs`, `metrics`, contract errors (`404`, `403`, `502`), a
missing socket, a protocol mismatch and `close()`. `src/transport/unix-fetch.spec.ts`
does the same for the transport itself.

That is deliberate. The failures this package must get right are socket and
HTTP semantics: `ENOENT` versus `ECONNREFUSED`, `EACCES`, `EPIPE` after a
half-close, chunked bodies and response framing. A mocked `fetch` replaces
exactly those with whatever the mock author assumed.

`unixSocketFetch()` is exported and can be tested on its own. Like the client it
owns a keep-alive agent, so call `close()` when you are done — otherwise open
connections also keep a test server from finishing `close()`.
