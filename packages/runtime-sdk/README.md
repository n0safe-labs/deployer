# @deployer/runtime-sdk

`@deployer/sdk` drives Deployer. `@deployer/runtime-sdk` is how the app you
deployed talks back.

Typed TypeScript SDK (1.0 surface) for the **Runtime API** — runtime protocol
**v1** — served by the local node agent on the Unix socket mounted into a
workload. It is not the BFF client: it never calls the Deployer control plane,
has no operator credentials, and reaches only the socket it was given.

Runtime protocol v1 covers `meta.info` (negotiation), `meta.whoami`,
`discovery.resolve`, `discovery.list`, `logs.query` and the resumable SSE
`logs.stream`. The wire contract is frozen in `protocol/openapi.json` and the
normative spec; the SDK's generated endpoint reference is
[`API.md`](./API.md).

## Install and formats

```bash
bun add @deployer/runtime-sdk
# or
npm install @deployer/runtime-sdk
```

ESM only, Node `>=20`, `sideEffects: false`. There is no CommonJS entry, no
browser build and no TCP transport: the package imports `node:http` and talks to
a socket path. Entry point `dist/esm/index.mjs`; declarations
`dist/types/index.d.ts`; test harness `@deployer/runtime-sdk/testing` (requires
the optional peer `@orpc/server`).

In this workspace the package is `private` at `1.0.0`; consume it as a workspace
dependency until the release owner publishes it. A publish suggestion is
`"publishConfig": { "access": "public" }` plus a chosen `license`; neither is
guessed here.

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

const page = await runtime.logs.query({ query: { limit: 50 } })
console.log(page.lines.length, page.truncated)

for await (const line of runtime.logs.stream({ follow: false })) {
    console.log(line.at, line.level, line.text)
}

await runtime.close()
```

The constructor never dials and never throws when the platform is absent —
absence is reported by `isAvailable()` (`false`) and by the first call with
`PlatformAbsentError`. Every option is explicit if preferred:

```ts
const runtime = new RuntimeClient({
    socketPath: '/run/deployer-runtime/runtime.sock',
    token: process.env.DEPLOYER_RUNTIME_TOKEN,
    timeoutMs: 30_000,
})
```

`close()` is idempotent and also available as `Symbol.asyncDispose`:

```ts
await using runtime = new RuntimeClient()
const me = await runtime.whoami()
```

## Environment and precedence

| Variable                                                               | Default                              | Purpose                                                                                                      |
| ---------------------------------------------------------------------- | ------------------------------------ | ------------------------------------------------------------------------------------------------------------ |
| `DEPLOYER_PLATFORM`                                                    | —                                    | Presence sentinel (`deployer`); read, not branched on.                                                       |
| `DEPLOYER_RUNTIME_SOCKET`                                              | `/run/deployer-runtime/runtime.sock` | Socket path. Its presence is the platform contract; an explicit `socketPath` option also counts as presence. |
| `DEPLOYER_RUNTIME_TOKEN`                                               | —                                    | Workload bearer token, sent as `Authorization: Bearer …`.                                                    |
| `tokenFile` option                                                     | `/run/deployer-runtime/token`        | Fallback credential, read on every request/connection so rotation is picked up.                              |
| `DEPLOYER_RUNTIME_PROTOCOL`                                            | `1`                                  | Locally declared protocol major; a mismatch fails before any I/O with `PlatformProtocolError`.               |
| `DEPLOYER_SERVICE_ID` / `DEPLOYER_PROJECT_ID` / `DEPLOYER_ENVIRONMENT` | —                                    | Injected identity hints; `whoami()` is authoritative.                                                        |

Precedence: explicit option wins over environment; blank/whitespace counts as
unset. Token order is `token` option, then `DEPLOYER_RUNTIME_TOKEN`, then the
token file. The token is never logged, thrown, put in a URL, or retained as an
error cause.

## Client options and members

Constructor options: `socketPath`, `token`, `tokenFile`, `timeoutMs` (default
`30_000`, `0` disables), `fetch` (custom transport; the client never closes a
caller-provided fetch), `autoNegotiate` (default `true`), plus stream defaults
`lastEventId`, `maxReconnectAttempts` (`3`), `heartbeatTimeoutMs` (`45_000`),
`maxBufferEvents` (`256`), `maxBufferBytes` (`1 MiB`), `backoffBaseMs` (`250`),
`backoffMaxMs` (`2_000`). Invalid options throw `TypeError` from the
constructor; a missing platform does not.

| Member                                | Purpose                                                                                           |
| ------------------------------------- | ------------------------------------------------------------------------------------------------- |
| `whoami(options?)`                    | `GET /api/v1/meta/whoami`; returns identity and scopes.                                           |
| `info(options?)`                      | `GET /api/v1/meta`; caches the negotiated protocol range and features.                            |
| `discovery.resolve(input, options?)`  | `GET /api/v1/discovery/services/{name}`.                                                          |
| `discovery.list(input, options?)`     | `GET /api/v1/discovery/services`.                                                                 |
| `logs.query(input, options?)`         | `GET /api/v1/logs` (`{ query: { limit?, since? } }`).                                             |
| `logs.stream(input?, options?)`       | `GET /api/v1/logs/stream`; returns `AsyncIterable<RuntimeLogLine>`.                               |
| `meta`                                | `{ info(options?), whoami(options?) }` aliases.                                                   |
| `logs`                                | `{ query(input, options?), stream(input?, options?) }`.                                           |
| `isAvailable()`                       | Synchronous, no network: declaration, protocol, socket is a socket, token resolvable, not closed. |
| `close()` / `[Symbol.asyncDispose]()` | Aborts in-flight requests and streams, closes the transport, idempotent.                          |

Every unary wrapper accepts an optional second `RuntimeCallOptions` argument:

```ts
type RuntimeCallOptions = {
    signal?: AbortSignal
    timeoutMs?: number // adds x-deployer-timeout-ms and a local deadline
    idempotencyKey?: string // adds Idempotency-Key
}
```

A per-call `timeoutMs` deadline rejects with `RuntimeTimeoutError` (preserving
`timeoutMs`); aborting `signal` rejects with `RuntimeAbortError`. The header is
sent even when the local default deadline differs.

### Negotiation and feature gating

Before the first non-`info` call (lazy, cached), the client calls `meta.info`
and validates the SDK's protocol `1` against `[minProtocolVersion,
maxProtocolVersion]`. A mismatch throws `RuntimeProtocolError` with `reason:
'version-mismatch'`, `expectedVersion`, `actualVersion`, `minVersion` and
`maxVersion`. Feature gate: `meta.whoami` -> `identity`; `discovery.*` ->
`discovery`; `logs.*` -> `logs` (`meta.info` is always callable). An unadvertised
feature throws `RuntimeProtocolError` locally with `reason:
'feature-unsupported'`, `feature` and `supportedFeatures`; a server 412
`FAILED_PRECONDITION` with `details.feature` maps to the same typed error.
`autoNegotiate: false` skips lazy negotiation/gating for tests that inspect raw
behaviour. `DEPLOYER_RUNTIME_PROTOCOL` is still checked before any I/O as
`PlatformProtocolError` (a `RuntimeProtocolError` subclass with `source:
'platform'`; server errors use `source: 'server'`).

## Errors

Every failure derives from `RuntimeError` (`kind`, optional `status`/`code`,
`retryable`, branded by `Symbol.for` + `isRuntimeError`). No upstream error is
retained as `cause`; messages, bodies, details and nested error data are
recursively redacted against the token and credential spellings.

| Class                   | `kind`            | Fields                                                                                                                   | Retryable           |
| ----------------------- | ----------------- | ------------------------------------------------------------------------------------------------------------------------ | ------------------- |
| `RuntimeHttpError`      | `http`            | `status`, `code`, `body`, `requestId?`, `retryAfterMs?`, `details?`, `operationId?`                                      | by status (429/5xx) |
| `RuntimeNetworkError`   | `network`         | `errno`, `socketPath`                                                                                                    | yes                 |
| `RuntimeTimeoutError`   | `timeout`         | `timeoutMs`, `operationId?`                                                                                              | no                  |
| `RuntimeAbortError`     | `aborted`         | —                                                                                                                        | no                  |
| `RuntimeStreamError`    | `stream`          | `lastEventId?`, `reason`                                                                                                 | per error           |
| `RuntimeProtocolError`  | `protocol`        | `expectedVersion`, `actualVersion?`, `minVersion?`, `maxVersion?`, `reason?`, `feature?`, `supportedFeatures?`, `source` | no                  |
| `PlatformProtocolError` | `protocol`        | extends `RuntimeProtocolError`; `source: 'platform'`                                                                     | no                  |
| `PlatformAbsentError`   | `platform-absent` | `envVar`                                                                                                                 | no                  |

Canonical wire codes: `INVALID_ARGUMENT` 400, `UNAUTHENTICATED` 401,
`PERMISSION_DENIED` 403, `NOT_FOUND` 404, `CONFLICT` 409,
`FAILED_PRECONDITION` 412 (version 426), `RESOURCE_EXHAUSTED` 429 (body limit
413), `UNAVAILABLE` 503, `DEADLINE_EXCEEDED` 504, `INTERNAL` 500, `ABORTED` 408.
`normalizeRuntimeError` maps oRPC/http flat and nested envelopes, 426 with
min/max headers/body, 412 feature refusal, 429 `retryAfterMs`/`retry-after`,
stream errors, and redacts everything. `normalizeHttpResponseError` does the
same for an already-read HTTP response (used by streaming).

## Helpers

```ts
import {
    paginate,
    collectPages,
    createIdempotencyKey,
    withIdempotencyHeader,
    withTimeout,
    withAbortSignal,
    retry,
    retryRead,
    retryMutation,
    SseParser,
    parseSse,
} from '@deployer/runtime-sdk'
```

- **Pagination** (`helpers/pagination`): `paginate(fetchPage, { limit?,
cursor?, maxPages?, signal? })` lazily walks `{ items, nextCursor }` pages;
  `collectPages(...)` collects all items. Repeated cursors fail with
  `RuntimeProtocolError` (`reason: 'repeated-cursor'`) instead of looping.
- **Idempotency** (`helpers/idempotency`): `createIdempotencyKey(prefix?)`
  returns `idem_<uuid>`; `withIdempotencyHeader(headers, key)` copies and sets
  `Idempotency-Key` (single-argument form creates fresh `Headers`).
- **Deadline/abort** (`helpers/deadline`): `withTimeout(fnOrPromise, timeoutMs,
{ signal?, operationId? })` and `withAbortSignal(fnOrPromise, signal)` run
  cooperative work with a combined signal and always reject promptly with
  `RuntimeTimeoutError` / `RuntimeAbortError`.
- **Retry** (`helpers/retry`): `retry(op, { kind: 'read' | 'mutation' })`,
  `retryRead`, `retryMutation`. Reads default to 3 attempts, bounded
  exponential backoff 250 ms..2000 ms with full jitter, retrying network,
  timeout, 429, 502/503/504 and canonical `RESOURCE_EXHAUSTED` / `UNAVAILABLE`
  / `DEADLINE_EXCEEDED` errors, honoring `retryAfterMs`. Never retries
  `INVALID_ARGUMENT`, `PERMISSION_DENIED`, `NOT_FOUND`, `FAILED_PRECONDITION`
  (or body-limit 413). Mutations retry only when an explicit `idempotencyKey`
  is supplied; otherwise they throw `TypeError` before the first attempt. All
  helpers respect `AbortSignal`.

## Log streaming (`logs.stream`)

```ts
let cursor: string | undefined

for await (const line of runtime.logs.stream(
    { level: 'info', follow: true }, // also accepts { query: {...} }
    {
        lastEventId: cursor,
        signal: AbortSignal.timeout(10 * 60_000),
        onEventId: (id) => (cursor = id),
    }
)) {
    console.log(line.at, line.text)
}
```

SSE wire format: `text/event-stream`; frames `event: message`, `id: <opaque
cursor>`, `data: <runtimeLogLine JSON>`; `: comment` heartbeats; `event:
close`; `event: error`. The parser (`SseParser` / `parseSse`) is exported and
handles arbitrary chunk splits, CRLF/LF, multi-line `data`, comments, `id`,
`event` and `retry`. Input query accepts `level`, `stream`, `after`, `tail`,
`follow` (both direct and `{ query }` envelopes).

Stream options: `signal`, `lastEventId`, `onEventId`, `maxReconnectAttempts`,
`heartbeatTimeoutMs`, `maxBufferEvents`, `maxBufferBytes`, `backoffBaseMs`,
`backoffMaxMs` (plus per-call `timeoutMs`/`idempotencyKey` validation).
Behaviour:

- **Resume**: initial cursor is `lastEventId` or query `after`; every received
  `id` updates the cursor. Reconnects send both `Last-Event-ID` and the `after`
  query (the server gives `after` precedence) so no line is lost or replayed.
- **Reconnect**: network failures, retryable HTTP responses and heartbeat
  silence reconnect with bounded attempts and full-jitter exponential backoff
  (`backoffBaseMs`..`backoffMaxMs`); after exhaustion it throws
  `RuntimeStreamError` (`reason: 'heartbeat_timeout'` or
  `'reconnect_exhausted'`) with `lastEventId`.
- **Heartbeat silence**: default `45_000` ms without any bytes/chunk; a
  heartbeat comment resets the timer. `0` disables.
- **Slow consumer**: the reader pumps into a bounded queue (`maxBufferEvents`,
  `maxBufferBytes`). Overflow aborts the stream and throws `RuntimeStreamError`
  with `reason: 'slow_consumer'` and `lastEventId` for a manual resume.
- **Cancel**: `break`, iterator `return()`, `signal` abort or
  `client.close()` cancels the request/reader promptly (`RuntimeAbortError` on
  close/abort).
- **Server error frames**: `event: error` surfaces as `RuntimeStreamError`
  (`reason` from server `reason`/`code`, redacted message, `lastEventId`).

## Testing with the fake agent and vectors

`@deployer/runtime-sdk/testing` exports `FakeRuntimeAgent` /
`startFakeAgent`, vector loading and a vector runner. The fake agent is a real
`node:http` server + `OpenAPIHandler` on a temp UDS serving the real
`runtimeAppContract` (meta/discovery/logs query+stream) with fixture users,
services and log lines. It enforces the version header (426 with min/max),
bearer auth, body limit and canonical error envelope; `logs.stream` is a real
`eventIterator` SSE stream supporting `Last-Event-ID`/`after` resume, heartbeat
comments, `follow=false` close and configurable drop/silence faults.

```ts
import { FakeRuntimeAgent } from '@deployer/runtime-sdk/testing'
import { RuntimeClient } from '@deployer/runtime-sdk'

const agent = await FakeRuntimeAgent.start({
    token: 'test-token',
    features: ['identity', 'discovery', 'logs'],
})
const runtime = new RuntimeClient({
    socketPath: agent.socketPath,
    token: 'test-token',
})
try {
    await runtime.whoami()
} finally {
    await runtime.close()
    await agent.close()
}
```

Options include `socketPath`, `token` (`null` disables auth), `features`,
`rejectFeatures` (forces 412 feature refusal), `protocol` (range/enforce),
`whoami`, `services`, `logLines`, `bodyLimitBytes`, `delayMs`, and
`streamFaults` (`{ silent }` / `{ dropAfterEvents }` per stream connection).
Starting with an explicit socket whose parent directory is absent throws
`FakeAgentUnavailableError`; a closed/absent socket surfaces as
`RuntimeNetworkError` (`ENOENT`) through the SDK.

`loadVectors()` reads checked-in JSON vectors from repo `protocol/vectors`
(relative to the source tree) and returns a typed `vectors-unavailable` result
when the directory/files are absent; `requireVectors()` throws
`VectorsUnavailableError`. `runVectorsAgainstAgent(vectors, agent)` /
`runVector(...)` execute vectors over raw UDS HTTP and parse SSE with
`SseParser`. Vectors whose paths are not served by the fake agent (for example
conformance-only `/api/v1/conformance/*` fixtures) or whose socket mode is
unsupported return a typed `skip` (`unsupported-path`, `unsupported-socket`,
`unsupported-body`, `unsupported-requires`) — never a pass. Results are
`pass | skip | fail` with a `summary` (`passed/skipped/failed`).

## Generated API reference and drift check

`packages/runtime-sdk/API.md` is generated from `protocol/openapi.json` by
`scripts/generate-api-reference.ts` and checked in. Do not edit it by hand:

```bash
cd packages/runtime-sdk
bun run docs:api         # regenerate API.md
bun run docs:api:check   # exit 1 on drift / missing OpenAPI with typed message
```

If `protocol/openapi.json` is absent the script prints a
`PROTOCOL_OPENAPI_UNAVAILABLE` error and exits 1; generate protocol artifacts
first.

## Lifecycle and limits

- One client per process; safe across concurrent calls. The constructor is
  side-effect free.
- `close()` aborts in-flight calls and streams, closes the SDK-owned transport
  and is idempotent (`isAvailable()` becomes `false`, later calls fail
  `RuntimeAbortError`). `[Symbol.asyncDispose]()` is `close()`.
- No implicit retries in client methods: use `retryRead`/`retryMutation` or
  pass an explicit `idempotencyKey`.
- No redirects, proxy, cookie jar, browser build, CLI, or signal handlers.

## Validation

Run the package suite and gates from `packages/runtime-sdk`:

```bash
bun --bun vitest run
bun --bun scripts/generate-api-reference.ts --check
bun check --no-script src
bun fmt --check .
```

The integration specs do not mock the transport: they start real `node:http`
servers (`FakeRuntimeAgent` and the in-file router) and drive `RuntimeClient`
through real Unix sockets for unary calls, errors, auth, 426, negotiation,
feature gating, streaming resume/reconnect/slow-consumer, timeouts and close.
