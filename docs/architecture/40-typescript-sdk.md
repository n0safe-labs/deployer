# 40 — TypeScript SDK

> **Status:** canonical
> **Answers:** how to install and use `@deployer/sdk`, how auth and the base URL
> work, how the typed namespaces are derived from `bffContract`, how errors,
> pagination, long-running releases and resumable SSE streams behave, and what
> the SDK deliberately does not do.

## 40.1 What it is

`packages/sdk` (`@deployer/sdk`) is the typed TypeScript client for the public
BFF contract. It is a client of the BFF, exactly like the dashboard, the CLI and
the MCP server:

```text
app ──@deployer/sdk──▶ BFF ──▶ services
```

It is not a second API, not a service, and not a wrapper around a service's
contract. Every namespace and procedure is `ContractRouterClient<BffContract>`,
so the SDK has no hand-maintained endpoint list: changing a procedure in
`packages/contracts/bff` changes the SDK's types (and breaks a caller at compile
time) in the same change.

The package is ESM-only, side-effect free and framework-free. It uses the
standard web platform (`fetch`, `AbortController`, `ReadableStream`), so it runs
in Node 20+ and modern browsers without a Node builtin in the bundle.

## 40.2 Install and import

```bash
bun add @deployer/sdk
# or
npm install @deployer/sdk
```

```ts
import { DeployerClient } from '@deployer/sdk'

const deployer = new DeployerClient({
    baseUrl: 'https://deployer.example.com',
    token: process.env.DEPLOYER_TOKEN!,
})
```

The package entry is `dist/esm/index.mjs`; declarations are in
`dist/types/index.d.ts`. There is no CommonJS entry point on purpose: the
workspace packages and apps that share this contract are ESM.

## 40.3 Authentication

The constructor takes one credential. It is sent on every call:

| Token                     | Header(s)                                                | Convention                                                                                     |
| ------------------------- | -------------------------------------------------------- | ---------------------------------------------------------------------------------------------- |
| Better Auth session token | `Authorization: Bearer <token>`                          | Any non-`dk_` token.                                                                           |
| API key (`dk_…`)          | `Authorization: Bearer <token>` and `x-api-key: <token>` | Better Auth's API-key plugin reads `x-api-key`; the bearer spelling reaches the same verifier. |

The server resolves the session or API key itself; the SDK never widens the
credential, never logs in and never stores the token. Get a token or an API key
from the platform's access settings, out of band.

```ts
new DeployerClient({
    baseUrl: 'https://deployer.example.com',
    token: 'dk_live_…',
})
```

Headers supplied through `headers` are merged, but `accept`, `authorization`
and `x-api-key` are owned by the SDK and cannot be overridden. The token is
never placed in a URL, a thrown message or an error body; error bodies are
recursively redacted.

## 40.4 Base URL

`baseUrl` is the BFF URL. A path prefix is kept:

```ts
// GET https://deployer.example.com/api/projects
new DeployerClient({
    baseUrl: 'https://deployer.example.com/api/',
    token,
})
```

A trailing slash is tolerated and removed, so you do not need to add one. In a
browser a relative path such as `'/api'` is accepted (same origin); Node's
`fetch` needs an absolute `http(s)` URL. A URL with credentials, a query string
or a fragment is rejected.

## 40.5 Typed namespaces

The public surface mirrors `bffContract`:

```ts
await deployer.projects.list({ query: { limit: 20 } })
await deployer.services.get({ params: { serviceId } })
await deployer.releases.get({ params: { id: releaseId } })
await deployer.serviceRuntime.overview({ params: { serviceId } })
await deployer.access.users.list({ query: { limit: 20, offset: 0 } })
await deployer.backups.list({})
```

Some procedures use the contract's **compact** input because the whole input is
one body (`releases.trigger` is the notable one); others use the **detailed**
`{ params, query, body }` structure. The types tell you which:

```ts
// compact: the body IS the input
const started = await deployer.releases.trigger({
    serviceId,
    environmentId,
})

// detailed: params/body stay separate
const rolledBack = await deployer.releases.rollback({
    params: { id: releaseId },
    body: { targetId: previousReleaseId },
})
```

There is no `deployer.projects()`-style generic endpoint method and no raw path
API in the normal surface. If an application needs one procedure that is not
part of the screen-shaped contract, the contract is the place to add it.

## 40.6 Deploy, logs and rollback

```ts
const started = await deployer.releases.trigger({
    serviceId,
    branch: 'main',
})

console.log('started', started.releaseId, started.status)

for await (const line of deployer.streams.releaseLogs(started.releaseId, {
    signal: AbortSignal.timeout(10 * 60_000),
})) {
    console.log(line.level, line.text)
}

const release = await deployer.waitForRelease(started, {
    timeoutMs: 10 * 60_000,
})

if (release.status === 'success') {
    console.log('live at', release.domainUrl)
}
```

`releases.trigger` returns `{ releaseId, status, message }`; retry, rollback,
promote and `serviceRuntime.restart` return `{ id, message }`. Both shapes are
accepted by `waitForRelease` (a bare release id is accepted too).

Rollback uses a target from the release detail:

```ts
const detail = await deployer.releases.get({ params: { id: releaseId } })
const target = detail.rollbackTargets[0]
if (target === undefined) throw new Error('no earlier successful release')

await deployer.releases.rollback({
    params: { id: releaseId },
    body: { targetId: target.id, reason: 'bad build' },
})
```

## 40.7 Scale

```ts
const scaled = await deployer.serviceRuntime.scale({
    params: { serviceId },
    body: { replicas: 4 },
})

console.log(scaled.replicas, scaled.runningReplicas)
```

The procedure's shape is the contract's: a scale call is a write, so it is
never retried by the SDK. The runtime remains the authority on whether the
service may scale.

## 40.8 Resumable SSE streams

`deployer.streams` exposes the contract's live streams over plain `fetch` SSE.
Nothing polls; one connection stays open and the caller appends.

| Method                                       | Contract procedure                   | Resume                                                  |
| -------------------------------------------- | ------------------------------------ | ------------------------------------------------------- |
| `streams.releaseLogs(releaseId, options)`    | `releases.logStream`                 | Yes: pass the last line id as `lastEventId`.            |
| `streams.serviceLogs(serviceId, options)`    | `serviceObservability.logsStream`    | Live tail; ids are reported when the server sends them. |
| `streams.serviceMetrics(serviceId, options)` | `serviceObservability.metricsStream` | Live samples; no history.                               |

```ts
let resumeAfter: string | undefined

for await (const line of deployer.streams.releaseLogs(releaseId, {
    level: 'info',
    phase: 'build',
    lastEventId: resumeAfter,
    onEventId(id) {
        resumeAfter = id
    },
    signal,
})) {
    console.log(line.text)
}

// After a dropped connection, call again with `lastEventId: resumeAfter`.
// The client sends `Last-Event-ID`; the release-log procedure advances by
// that log-row id, so the new connection does not replay the old tail.
```

`onEventId` receives every SSE id the server sends; `onEvent` receives the
decoded event `{ id?, data }`. Each frame's `data` is JSON, decoded into the
contract's row type. A frame with `event: error` throws `DeployerStreamError`;
an `event: close` frame ends the iterator normally.

The stream's lifetime is controlled by its `signal`, **not** by the client's
`timeoutMs`. Abort it with a network-scoped `AbortController` or a timeout
signal. Breaking out of `for await` cancels the reader and releases the
connection.

The typed oRPC client also exposes the streaming procedures directly
(`deployer.releases.logStream(input, { lastEventId, signal })`). Those are the
contract's raw client methods; prefer `deployer.streams` for the hand-held
resume loop and for typed `AsyncIterable` output.

## 40.9 Pagination

The BFF uses more than one list envelope. The helpers take the typed procedure
call, so the contract still types the input and output:

```ts
// Offset lists: projects.list, releases.list, access.users.list, ...
const projects = await deployer.pagination.collectOffset(
    (offset, limit) => deployer.projects.list({ query: { offset, limit } }),
    { pageSize: 50 }
)

for await (const release of deployer.pagination.iterateOffset(
    (offset, limit) => deployer.releases.list({ query: { offset, limit } }),
    { pageSize: 50 }
)) {
    console.log(release.id)
}
```

The offset helpers read `items` or `data`, then stop on `total`, `meta.total`,
`hasMore`, or a short page. Pass `getItems` for an envelope like
`serviceBuild.runs` (`{ runs }`) and `hasMore` for a rule the helper cannot
infer.

Cursor envelopes use the same idea:

```ts
for await (const run of deployer.pagination.iterateCursor(
    (cursor, limit) =>
        deployer.serviceBuild.runs({
            params: { serviceId },
            query: { cursor, limit },
        }),
    {
        pageSize: 50,
        getItems: (page) => page.runs,
        getNextCursor: (page) => page.nextCursor,
    }
)) {
    console.log(run.id)
}
```

`paginateOffset`/`paginateCursor` yield pages; `iterateOffset`/`iterateCursor`
yield rows; `collectOffset`/`collectCursor` return all rows. `maxPages` is a
safety stop on every helper, and a repeated cursor ends a cursor loop.

## 40.10 Errors

Every failure at the transport boundary is a `DeployerError` with a stable
`kind`:

| Class                          | `kind`             | Extra fields                          |
| ------------------------------ | ------------------ | ------------------------------------- |
| `DeployerHttpError`            | `http`             | `status`, `code`, `body`, `retryable` |
| `DeployerInvalidResponseError` | `invalid-response` | `status?`, `body?`                    |
| `DeployerTimeoutError`         | `timeout`          | —                                     |
| `DeployerAbortError`           | `aborted`          | —                                     |
| `DeployerNetworkError`         | `network`          | —                                     |
| `DeployerStreamError`          | `stream`           | `code?`, `body?`                      |

```ts
import {
    DeployerError,
    DeployerHttpError,
    isDeployerError,
} from '@deployer/sdk'

try {
    await deployer.releases.trigger({ serviceId })
} catch (error) {
    if (error instanceof DeployerHttpError) {
        if (error.status === 409) {
            // a runtime state conflict (for example, the service is not ready)
        }
        console.error(error.code, error.message, error.body)
    } else if (isDeployerError(error)) {
        console.error(error.kind, error.retryable)
    } else {
        throw error
    }
}
```

For a declared oRPC error the body is the wire body:

```ts
{
    defined: true,
    code: 'NOT_FOUND',
    message: 'Project missing',
    data: { statusCode: 404, code: 'NOT_FOUND', message: 'Project missing', orpcCode: 'NOT_FOUND' }
}
```

The `data` payload is server-defined and is part of the error body, not a
separate untyped escape hatch. A bare guard refusal (a plain-text 401) is still
a `DeployerHttpError` with the HTTP status.

`retryable` is advisory: `network`, `stream`, `429` and most `5xx` answers are
marked retryable; a `4xx` refusal and a timeout are not (a timeout may have
applied the write). The SDK never retries on its own, because a replayed POST
can start a second release.

No error carries the token: the message and body are redacted against the
configured token and against `Bearer`/`Basic`/`x-api-key` spellings. The raw
upstream error is not attached as `cause`.

## 40.11 Timeouts and abort

```ts
const deployer = new DeployerClient({
    baseUrl,
    token,
    timeoutMs: 15_000, // default 30_000; 0 disables the deadline
})

const controller = new AbortController()
await deployer.projects.list(
    { query: { limit: 20 } },
    { signal: controller.signal }
)
```

The deadline covers one unary call from request to body. A call aborted by its
caller throws `DeployerAbortError`; the SDK's own deadline throws
`DeployerTimeoutError`. A stream helper's `signal` controls the whole stream and
is not subject to `timeoutMs`; use `AbortSignal.timeout()` for a stream deadline.

## 40.12 Long-running operations

`waitForRelease(handle, options)` reads `releases.get` once immediately and then
at `intervalMs` until the release reaches a settled status (`success`, `failed`,
`cancelled`, or `awaiting_approval`) or the overall `timeoutMs` expires.

```ts
const release = await deployer.waitForRelease(started, {
    intervalMs: 1_000,
    timeoutMs: 15 * 60_000,
    signal,
    onUpdate: (current) => console.log(current.status),
})
```

`awaiting_approval` is not terminal, but it is settled for the client: waiting
through it would hang until a human decides. Pass `settledStatuses` to keep the
wait open for a different set.

The generic `waitFor(read, isDone, options)` covers another long-running object
that has a read procedure (a job, a report); `releaseIdOf` normalizes the start
answers. Log tails stay on SSE; `waitForRelease` does not stream or poll logs.

## 40.13 Browser and Node notes

- **Runtime:** Node 20+ or a modern browser. Required globals are `fetch`,
  `AbortController`, `AbortSignal`, `ReadableStream`, `TextDecoder` and
  `Response`. No Node builtin is imported.
- **ESM only:** import from the package root; there is no `require` entry.
- **Browser:** the BFF must allow the origin (CORS). Do not ship a long-lived
  platform token to an untrusted browser; use a short-lived token or a
  server-side proxy. A relative `baseUrl` keeps the request same-origin.
- **Node:** pass an absolute URL. The OpenAPI link does not follow redirects
  (a redirect is an error, so a token cannot be forwarded to another host).
- **Build:** the package builds with `bun --bun pkg-build` into
  `dist/esm/*.mjs` and declares types into `dist/types/*.d.ts`.

## 40.14 Non-goals

- **No automatic retries.** Writes are not replayed; a caller that wants a retry
  must make that decision with the operation's semantics.
- **No credential storage, OAuth or device flow.** Get a token out of band; the
  SDK holds it in memory for the client's lifetime.
- **No cookie sessions or browser auth.** It is a bearer/API-key client.
- **No service-direct calls or database access.** The BFF is the only surface.
- **No OpenAPI code generation at runtime.** The types come from the oRPC
  contract; the OpenAPI document remains the HTTP description for other tools.
- **No per-endpoint convenience wrappers.** The typed contract client and the
  named helpers are the API; a wrapper per procedure would recreate the
  duplicate surface the SDK exists to avoid.
- **No log polling.** Live logs are SSE with `Last-Event-ID` resume. The only
  polling helper is `waitForRelease`/`waitFor`, for state that has no stream.
