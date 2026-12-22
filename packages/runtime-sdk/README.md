# @deployer/runtime-sdk

`@deployer/sdk` drives Deployer. `@deployer/runtime-sdk` is how the app you
deployed talks back.

Typed TypeScript SDK (1.0 surface) for the **Runtime API** — runtime protocol
**v1** — served by the local node agent on the Unix socket mounted into a
workload. It is not the BFF client: it never calls the Deployer control plane,
has no operator credentials, and reaches only the socket it was given.

Runtime protocol v1 covers `meta.info` (negotiation), `meta.whoami`,
`meta.deployment`, `discovery.resolve`, `discovery.list`, `discovery.wait`,
`config.get`, resumable SSE `config.watch`, `config.history`,
`config.watchPoll`, `flags.snapshot`, `flags.evaluate`, resumable SSE
`flags.watch`, `flags.history`, `flags.watchPoll`, `flags.evaluateBatch`,
`logs.query`, resumable SSE `logs.stream`, `logs.emit`, `logs.history`,
resumable SSE `logs.historyStream`, resumable SSE `logs.tail`,
`metrics.catalog`, `metrics.series`, `metrics.scrape`, `metrics.emit`,
resumable SSE `metrics.stream`, `metrics.scrapeConfig.get/set/delete`,
`metrics.collectors.list/run`, `usage.get`, `health.get`, `health.report`,
`storage.*`, `databases.*` (including branches), `secrets.*`, `processes.*`
(including exec/tasks), `jobs.*`, `schedules.*`, `events.*`, peer workload auth
(`auth.peerAssertion` / `auth.peerVerify`) and own-service access logs
(`accessLog.query` / `accessLog.sources`). The wire contract is frozen in
`protocol/openapi.json` and the normative spec; the SDK's generated endpoint
reference is [`API.md`](./API.md).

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

Published as `@deployer/runtime-sdk` 1.0 (MIT, public, npm provenance). Private
workspace packages (`@deployer/runtime-app-contracts`, `@deployer/orpc-utils`)
are bundled at build time; emitted declarations depend only on Node builtins
and the pinned public `@orpc/*` packages. `scripts/g05/check-runtime-sdk-publish.ts`
verifies the manifest, build config and (after build) the declaration/import
surface.

## Quick start

```ts
import { RuntimeClient } from '@deployer/runtime-sdk'

const runtime = new RuntimeClient()

if (!runtime.isAvailable()) {
    throw new Error('Not running on a Deployer runtime')
}

const me = await runtime.whoami()
console.log(me.serviceId, me.environment, me.scopes, me.quota?.source)

const deployment = await runtime.meta.deployment()
console.log(deployment.release, deployment.image)

const worker = await runtime.discovery.resolve({ params: { name: 'worker' } })
console.log(worker.endpoint, worker.healthy)
await runtime.discovery.waitFor('db', { timeoutMs: 30_000 })

const config = await runtime.config.all()
console.log(config.revision, config.env, config.settings)
const enabled = await runtime.flags.evaluate('new-checkout', {
    subject: 'user_42',
    fallback: false,
})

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
    tokenFile: process.env.DEPLOYER_RUNTIME_TOKEN_FILE,
    timeoutMs: 30_000,
})
```

`close()` is idempotent and also available as `Symbol.asyncDispose`:

```ts
await using runtime = new RuntimeClient()
const me = await runtime.whoami()
```

## Environment and precedence

| Variable                                                               | Default                                      | Purpose                                                                                                                                         |
| ---------------------------------------------------------------------- | -------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------- |
| `DEPLOYER_PLATFORM`                                                    | —                                            | Presence sentinel (`deployer`); read, not branched on.                                                                                          |
| `DEPLOYER_RUNTIME_SOCKET`                                              | `/run/deployer-runtime/runtime.sock`         | Socket path. Its presence is the platform contract; an explicit `socketPath` option also counts as presence.                                    |
| `DEPLOYER_RUNTIME_TOKEN_FILE`                                          | `/run/deployer-runtime-token/token`          | Token file path when the `tokenFile` option is unset; read-only mount of the 0400 credential file.                                              |
| `DEPLOYER_RUNTIME_TOKEN_FILE_PREVIOUS`                                 | `/run/deployer-runtime-token/token.previous` | Writer-side rotation-overlap file (0400); the SDK reads only the current token file.                                                            |
| `DEPLOYER_RUNTIME_TOKEN`                                               | —                                            | Legacy workload bearer fallback, sent as `Authorization: Bearer …` only when the token file is missing/unreadable or empty.                     |
| `tokenFile` option                                                     | `/run/deployer-runtime-token/token`          | Primary credential path (explicit option > `DEPLOYER_RUNTIME_TOKEN_FILE` > default), read on every request/connection so rotation is picked up. |
| `DEPLOYER_RUNTIME_PROTOCOL`                                            | `1`                                          | Locally declared protocol major; a mismatch fails before any I/O with `PlatformProtocolError`.                                                  |
| `DEPLOYER_SERVICE_ID` / `DEPLOYER_PROJECT_ID` / `DEPLOYER_ENVIRONMENT` | —                                            | Injected identity hints; `whoami()` is authoritative.                                                                                           |

Precedence: explicit option wins over environment; blank/whitespace counts as
unset. Token order is the `token` option, then the token file (`tokenFile`
option > `DEPLOYER_RUNTIME_TOKEN_FILE` > `/run/deployer-runtime-token/token`),
then legacy `DEPLOYER_RUNTIME_TOKEN` only when the file is unreadable or empty.
Rotation overlap (`DEPLOYER_RUNTIME_TOKEN_FILE_PREVIOUS`) remains a writer-side
feature; the SDK reads only the current token file on each call. The token is
never logged, thrown, put in a URL, or retained as an error cause.

## Client options and members

Constructor options: `socketPath`, `token`, `tokenFile`, `timeoutMs` (default
`30_000`, `0` disables), `fetch` (custom transport; the client never closes a
caller-provided fetch), `autoNegotiate` (default `true`), plus stream defaults
`lastEventId`, `maxReconnectAttempts` (`3`), `heartbeatTimeoutMs` (`45_000`),
`maxBufferEvents` (`256`), `maxBufferBytes` (`1 MiB`), `backoffBaseMs` (`250`),
`backoffMaxMs` (`2_000`). Invalid options throw `TypeError` from the
constructor; a missing platform does not.

| Member                                        | Purpose                                                                                                                                                                                             |
| --------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `whoami(options?)`                            | `GET /api/v1/meta/whoami`; identity and scopes plus optional claims (`gen`, `exp`, `jti`, `aud`, `nodes`), `features`, `effectivePolicy`, `quota` and `organizationId`/`environmentId`.             |
| `info(options?)`                              | `GET /api/v1/meta`; caches the negotiated protocol range and features.                                                                                                                              |
| `meta.deployment(options?)`                   | `GET /api/v1/meta/deployment`; current deployment metadata.                                                                                                                                         |
| `discovery.resolve(input, options?)`          | `GET /api/v1/discovery/services/{name}`.                                                                                                                                                            |
| `discovery.list(input, options?)`             | `GET /api/v1/discovery/services`.                                                                                                                                                                   |
| `discovery.wait(input, options?)`             | `GET /api/v1/discovery/services/{name}/wait` (`{ params: { name }, query? }`).                                                                                                                      |
| `discovery.waitFor(name, options?)`           | Calls `discovery.wait` with `{ timeoutMs?, pollIntervalMs? }` and returns the service.                                                                                                              |
| `config.get(options?)` / `config.all`         | `GET /api/v1/config`; returns the config snapshot (alias).                                                                                                                                          |
| `config.watch(input?, options?)`              | `GET /api/v1/config/watch`; returns `AsyncIterable<RuntimeConfigWatchEvent>`.                                                                                                                       |
| `config.history(input?, options?)`            | `GET /api/v1/config/history`; persisted config watch history page (`after?`, `limit?`).                                                                                                             |
| `config.watchPoll(input?, options?)`          | `GET /api/v1/config/watch/poll`; long-poll response typed with `httpStatus: 200 \| 304`; conditional headers via `ifNoneMatch`/`ifModifiedSince` call options or generic `headers`.                 |
| `flags.snapshot(input?, options?)`            | `GET /api/v1/flags`; optional `subjectId` sent as `x-deployer-subject-id`.                                                                                                                          |
| `flags.evaluate(input, options?)`             | `POST /api/v1/flags/evaluate`; accepts contract input or `(key, { fallback, subject?, subjectId? })`.                                                                                               |
| `flags.watch(input?, options?)`               | `GET /api/v1/flags/watch`; returns `AsyncIterable<RuntimeFlagWatchEvent>`.                                                                                                                          |
| `flags.history(input?, options?)`             | `GET /api/v1/flags/history`; flag watch history page (`after?`, `limit?`, `subjectId?`).                                                                                                            |
| `flags.watchPoll(input?, options?)`           | `GET /api/v1/flags/watch/poll`; long-poll response typed with `httpStatus: 200 \| 304`, optional `subjectId`.                                                                                       |
| `flags.evaluateBatch(input, options?)`        | `POST /api/v1/flags/evaluate-batch`; deterministic per-item results/errors; accepts `Idempotency-Key` via call options.                                                                             |
| `logs.query(input, options?)`                 | `GET /api/v1/logs` (`{ query: { limit?, since? } }`).                                                                                                                                               |
| `logs.stream(input?, options?)`               | `GET /api/v1/logs/stream`; returns `AsyncIterable<RuntimeLogLine>`.                                                                                                                                 |
| `logs.emit(input, options?)`                  | `POST /api/v1/logs/emit`; accepts `Idempotency-Key` via call options.                                                                                                                               |
| `logs.history(input?, options?)`              | `GET /api/v1/logs/history`; returns a persisted log page.                                                                                                                                           |
| `logs.historyStream(input?, options?)`        | `GET /api/v1/logs/history/stream`; returns `AsyncIterable<RuntimeLogHistoryLine>`.                                                                                                                  |
| `logs.resume(cursor, input?, options?)`       | Alias of `logs.historyStream` with the `after` cursor.                                                                                                                                              |
| `logs.tail(input?, options?)`                 | `GET /api/v1/logs/tail`; structured live tail stream yielding `line` / `error` / `end` `RuntimeLogTailEvent`s; resumable via `after` / Last-Event-ID.                                               |
| `metrics.catalog(options?)`                   | `GET /api/v1/metrics`; metric catalog.                                                                                                                                                              |
| `metrics.series(input, options?)`             | `GET /api/v1/metrics/series`; `labels` accepts an object and is sent as JSON.                                                                                                                       |
| `metrics.scrape(options?)`                    | `GET /api/v1/metrics/scrape`; scrape descriptor.                                                                                                                                                    |
| `metrics.emit(input, options?)`               | `POST /api/v1/metrics/emit`; `metrics.write` scope, accepts `Idempotency-Key` via call options.                                                                                                     |
| `metrics.stream(input?, options?)`            | `GET /api/v1/metrics/stream`; SSE `sample` / `histogram` / `error` / `end` events; cursor resumes from event payloads (`msm_...`).                                                                  |
| `metrics.scrapeConfig.get/set/delete`         | `GET`/`POST`/`DELETE /api/v1/metrics/scrape-config`; version-conflict `409 CONFLICT` typed error; mutations accept `Idempotency-Key`.                                                               |
| `metricsCollectors.list(options?)`            | `GET /api/v1/metrics/collectors`; metric/log collector state.                                                                                                                                       |
| `metricsCollectors.run(id, input?, options?)` | `POST /api/v1/metrics/collectors/{collectorId}/run`; `metrics.write` scope, accepts `Idempotency-Key`.                                                                                              |
| `usage.get(input?, options?)`                 | `GET /api/v1/usage`; usage buckets, totals and effective quota (`runtime_defaults` or `runtime_policy` with policy metadata; failed policy lookup is `503 UNAVAILABLE` `quota_policy_unavailable`). |
| `health.get(input?, options?)`                | `GET /api/v1/health`; health history page.                                                                                                                                                          |
| `health.report(input, options?)`              | `POST /api/v1/health/report`; accepts `Idempotency-Key` via call options.                                                                                                                           |
| `storage.*`                                   | `volumes`, `presignGet/Put`, `redeemCredential` (`/api/v1/storage/...`).                                                                                                                            |
| `databases.*`                                 | `list`, `connectionHelper`, `rotateCredentials`, `branches.list/create/remove`.                                                                                                                     |
| `secrets.*`                                   | `list`, `read`, `rotate` (`/api/v1/secrets/...`).                                                                                                                                                   |
| `processes.*`                                 | `list/get/create/stop/restart/logs/exec/tasks.run/tasks.get`.                                                                                                                                       |
| `jobs.*`                                      | `list/get/create/await/cancel` (`/api/v1/jobs...`).                                                                                                                                                 |
| `schedules.*`                                 | `list/get/create/update/delete/pause/resume/runNow/runs/getRun`.                                                                                                                                    |
| `events.publish` / `events.lifecycle`         | `POST /api/v1/events` and resumable SSE `GET /api/v1/events/lifecycle`.                                                                                                                             |
| `peer.assertion/verify`                       | `POST /api/v1/auth/peer-assertion` (`auth.peer`) and `/api/v1/auth/peer/verify` (`auth.verify`).                                                                                                    |
| `accessLog.query(input?, options?)`           | `GET /api/v1/access-log` (`access_log.read`); own-service aggregates and redacted event sample, optional `source` filter.                                                                           |
| `accessLog.sources(options?)`                 | `GET /api/v1/access-log/sources`; per-source availability report (`traefik`/`docker`/`kubernetes`/`nomad`).                                                                                         |
| `meta`                                        | `{ info(options?), whoami(options?), deployment(options?) }` aliases.                                                                                                                               |
| `config`                                      | `{ get, all, watch, history, watchPoll }`.                                                                                                                                                          |
| `flags`                                       | `{ snapshot, evaluate, watch, history, watchPoll, evaluateBatch }`.                                                                                                                                 |
| `logs`                                        | `{ query, stream, emit, history, historyStream, resume, tail }`.                                                                                                                                    |
| `metrics`                                     | `{ catalog, series, scrape, emit, stream, scrapeConfig: { get, set, delete } }`.                                                                                                                    |
| `metricsCollectors`                           | `{ list, run }` (contract/router key `metricsCollectors`; feature `metrics`).                                                                                                                       |
| `usage`                                       | `{ get }`.                                                                                                                                                                                          |
| `health`                                      | `{ get, report }`.                                                                                                                                                                                  |
| `peer`                                        | `{ assertion, verify }`.                                                                                                                                                                            |
| `accessLog`                                   | `{ query, sources }`.                                                                                                                                                                               |
| `isAvailable()`                               | Synchronous, no network: declaration, protocol, socket is a socket, token resolvable, not closed.                                                                                                   |
| `close()` / `[Symbol.asyncDispose]()`         | Aborts in-flight requests and streams, closes the transport, idempotent.                                                                                                                            |

Every unary wrapper accepts an optional second `RuntimeCallOptions` argument:

```ts
type RuntimeCallOptions = {
    signal?: AbortSignal
    timeoutMs?: number // adds x-deployer-timeout-ms and a local deadline
    idempotencyKey?: string // adds Idempotency-Key
    subjectId?: string // adds x-deployer-subject-id
    traceparent?: string // adds W3C traceparent
    ifNoneMatch?: string // adds If-None-Match
    ifModifiedSince?: string // adds If-Modified-Since
    headers?: Readonly<Record<string, string>> // extra headers; SDK headers win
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
`maxVersion`. Feature gate: `meta.*` (including `meta.deployment`) ->
`identity`; `discovery.*` (including `discovery.wait`) -> `discovery`;
`config.*` -> `config`; `flags.*` -> `flags`; `logs.*` -> `logs`;
`metrics.*` and `metricsCollectors.*` -> `metrics`; `usage.*` -> `usage`;
`health.*` -> `health`;
`storage.*` -> `storage`; `databases.*` -> `database`; `secrets.*` ->
`secrets`; `processes.*` -> `processes`; `jobs.*` -> `jobs`; `schedules.*` ->
`schedules`; `events.*` -> `events`; peer auth -> `auth`; access log ->
`access_log` (`meta.info` is always callable). An unadvertised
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

`logs.tail` uses the same resumable SSE machinery and yields the structured
tail event union (`line`, `error`, `end`); the `line` payload carries the
opaque `tail_...` cursor, which is sent as `after` and `Last-Event-ID` on
reconnect. `metrics.stream` yields `sample`, `error` and `end` events; its
`msm_...` cursor is read from the event payload when a frame has no `id`.
Both honour `signal`, `maxBufferEvents`/`maxBufferBytes`, reconnect/backoff and
`onEventId`. `config.watchPoll` / `flags.watchPoll` return the typed long-poll
body (`httpStatus: 200 | 304`, `notModified`, `timedOut`, ...); conditional
`If-None-Match` / `If-Modified-Since` headers can be sent via call options
(`ifNoneMatch`, `ifModifiedSince`, `headers`) or as accepted query fields.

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
`runtimeAppContract` (meta/discovery/config/flags/logs/metrics/usage/health)
with fixture users, services, deployment metadata, config snapshot/events,
flags (`checkout.new`), live and persisted log lines, metrics, usage and health
records. `whoami` defaults include deterministic token claims (`gen: 1`,
`exp: 1900000000`, `jti: "cred_conformance_1"`, `aud: "deployer-runtime"`,
`nodes: ["node_conformance"]`), `features`, an unrestricted `effectivePolicy`
and `runtime_defaults` `quota`; override them through `whoami` options.
`usage.get` returns the configured quota summary (`runtime_defaults` or
`runtime_policy`) and supports `x-deployer-test-case` fixtures `no-samples`,
`runtime-policy` (policy metadata) and `quota-policy-unavailable` (`503
UNAVAILABLE`). The `tok_app_full`/`tok_g01` builtin tokens hold all runtime scopes
(`identity`, `discovery`, `config.read`, `flags.read`, `logs.read`,
`logs.write`, `metrics.read`, `metrics.write`, `usage.read`, `health.read`,
`health.report`,
`storage.read`/`write`, `database.read`/`write`, `secrets.metadata`/`read`/
`write`/`rotate`, `processes.read`/`write`/`exec`, `jobs.read`/`write`,
`schedules.read`/`manage`, `events.read`/`publish`, `auth.peer`, `auth.verify`,
`access_log.read`); `tok_valid` and `tok_limited` intentionally lack the newer
scopes. The fake agent also serves the G05 peer-auth and access-log fixtures
(including `x-deployer-test-case` refusals) and the H05 fixtures: structured
`logs.tail` (`tail_...` frames, mid-stream errors), `metrics.emit`,
`metrics.stream` (`ms_...` samples/histograms), scrape config (provider
refusal + version conflict), five metric collectors, access-log source
availability/filtering, config/flags history cursors (`wcur_...`), conditional
`watchPoll` (`httpStatus: 304` with ETag/Last-Modified headers) and
`flags.evaluateBatch` (`checkout.new` + invalid key item errors). It enforces the version header (426 with min/max), bearer auth,
body limit and canonical error envelope; streams are real SSE with
`Last-Event-ID`/`after` resume; `logs.stream` also supports heartbeat comments,
`follow=false` close and configurable drop/silence faults.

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
`whoami` (identity plus optional claims `gen`, `exp`, `jti`, `aud`, `nodes`,
`features`, `effectivePolicy` and `quota`), `services`, `logLines`, `deployment`, `configSnapshot`,
`configWatchEvents`, `flagSnapshot`, `flagWatchEvents`, `bodyLimitBytes`,
`delayMs`, and `streamFaults` (`{ silent }` / `{ dropAfterEvents }` per stream
connection). `agent.requests` records method, URL and headers for assertions.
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
