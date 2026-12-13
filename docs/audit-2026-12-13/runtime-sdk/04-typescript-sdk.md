# 04 — TypeScript SDK plan

> **Status:** design proposal. The TypeScript SDK is the first and fully
> integrated client. It uses oRPC's typed **`OpenAPILink`** with a Unix-socket
> `fetch`; there is no RPC handler and no hand-written protocol on the socket.
> See [02-transport-and-protocol](./02-transport-and-protocol.md).

## 1. Name and scope

**Product name:** **Runtime API**. **Package:** `@deployer/runtime-sdk`.

- It is the SDK for **applications deployed by Deployer**, not for the Deployer
  control plane.
- `@deployer/sdk` already exists and is the **BFF HTTP client** (operator-facing
  sessions/API keys). See `docs/architecture/40-typescript-sdk.md`.
- `@deployer/orpc-utils` is a contract builder, not a client.
- `@deployer/capabilities` is the platform's settings vocabulary, not an app
  feature model. Do not use the word "capability" for SDK scopes or features;
  say "runtime feature".

The docs positioning is one line: *"`@deployer/sdk` drives Deployer.
`@deployer/runtime-sdk` is how the app you deployed talks back."*

Related packages:

| Package | Purpose |
| --- | --- |
| `@deployer/runtime-app-contracts` | The oRPC router contract (procedures, schemas, error codes) shared by the agent and the SDK |
| `@deployer/runtime-protocol` | Generated OpenAPI, JSON Schema, golden vectors and the conformance runner |
| `@deployer/effect-unix` | The reusable NestJS Unix transport that serves the OpenAPI handler |

Scope of the SDK:

- the oRPC `OpenAPILink` + a Unix-socket `fetch`;
- thin helpers for streams, pagination, waits and idempotency;
- error normalization and redaction;
- a fake agent and conformance-vector runner;
- generated API reference and examples.

Out of scope:

- the BFF/operator API (that is `@deployer/sdk`);
- a browser client (no UDS; a later gateway is a separate package);
- a CLI (the platform CLI may grow a `runtime call` debug command);
- platform service-to-service transport (`@deployer/service-client`).

**Backend boundary:** the SDK talks to the local node agent; the agent routes to
the owning domain service's app contract. It never calls the web BFF. See
[02a-routing](./02-routing.md).

## 2. Architecture

```
RuntimeClient
  ├── link: OpenAPILink(runtimeContract, {
  │       origin: 'http://deployer',
  │       url: '/api',
  │       fetch: unixSocketFetch({ socketPath, token, timeoutMs }),
  │       headers: { authorization, 'x-deployer-runtime-version': '1' },
  │       plugins: [new ObservableLinkPlugin(runtimeContract)],
  │     })
  ├── typed client: createORPCClient<RuntimeContractClient>(link)
  ├── helpers
  │     ├── streams (SSE → AsyncIterable, resume, bounded buffer)
  │     ├── pagination (cursor helpers)
  │     ├── waitFor (state without a stream)
  │     └── idempotency (keys for mutating calls)
  └── lifecycle: isAvailable(), connect(), close(), asyncDispose()
```

There is **no hand-written path table and no custom codec**. The contract is the
source of truth: procedure paths, input/output schemas, error codes and streaming
all come from `@deployer/runtime-app-contracts`. The SDK adds ergonomics, not a second
API design.

Design rules:

| Rule | Rationale |
| --- | --- |
| Use the contract's namespaces; no generic `call(path)` in the public surface | Keeps types honest; the raw OpenAPI surface is documented separately |
| Every stream is an `AsyncIterable` owned by a `signal` | Uniform cancellation; `break` releases the connection |
| Stable `kind`/`code` on every error, plus `retryable` | Portable taxonomy across SDKs |
| No implicit retries for mutations | Prevents duplicate side effects; `Idempotency-Key` makes retry explicit |
| `waitFor` only where no stream exists | Avoids polling where a stream is available |
| Explicit `close()` / `[Symbol.asyncDispose]()` | A socket has a lifetime; `fetch` does not |
| Never log or throw the token | The token is a workload credential |
| `isAvailable()` is explicit; no silent no-op client | "Works locally" must not ship broken detection |

## 3. Module layout

```
packages/runtime-sdk/
  package.json
  tsconfig.json
  pkg-build.config.ts
  src/
    index.ts
    client.ts                  RuntimeClient wrapper + helpers + close()
    options.ts                 RuntimeClientOptions, env fallbacks
    link.ts                    builds OpenAPILink + ObservableLinkPlugin
    transport/
      unix-fetch.ts            fetch() over node:http { socketPath }
      memory-fetch.ts          in-memory fetch for unit tests
      sse.ts                   SSE reader (event/id/data/retry, comments)
    helpers/
      streams.ts               AsyncIterable, resume, bounded buffer
      pagination.ts            cursor helpers
      wait.ts                  waitFor / waitForCondition
      idempotency.ts           key generation + replay semantics
      errors.ts                ORPCError → RuntimeError normalization
      redaction.ts             token/secret redaction
    testing/
      fake-agent.ts            real UDS server using OpenAPIHandler
      vectors.ts               conformance-vector runner
  scripts/
    generate-api-reference.ts
  test/                        unit + integration + protocol vectors
  README.md
```

`unix-fetch.ts` is the only transport code:

```ts
export function unixSocketFetch(options: {
  socketPath: string
  token: string
  timeoutMs?: number
}): FetchLike {
  return async (url, init) => {
    const target = new URL(url)
    const request = httpRequest({
      socketPath: options.socketPath,
      path: `${target.pathname}${target.search}`,
      method: init.method ?? 'GET',
      headers: init.headers,
      signal: init.signal,
    })
    // ... write the body, map the Node response to a Response,
    //     stream the body through ReadableStream, enforce the deadline.
  }
}
```

It must:

- keep only the path + query from the oRPC URL (the host is a placeholder);
- support `AbortSignal`, `timeoutMs`, request bodies, streamed responses;
- never follow a redirect, never use a proxy, never add cookies;
- map `ENOENT`, `ECONNREFUSED`, `EACCES` and `EPIPE` to typed errors;
- redact the token from any error it constructs.

## 4. Public API (indicative)

```ts
import { RuntimeClient } from '@deployer/runtime-sdk'

const deployer = new RuntimeClient()
// reads DEPLOYER_RUNTIME_SOCKET and DEPLOYER_RUNTIME_TOKEN
// or: new RuntimeClient({ socketPath, token })

if (!deployer.isAvailable()) {
  // not on Deployer; fail loudly or use the fake agent in tests
}

const me = await deployer.whoami()
// { service: 'api', deployment: 'dep_123', environment: 'prod',
//   project: 'prj_1', node: 'node_a', scopes: ['logs.read', ...] }

const worker = await deployer.discovery.resolve('worker')
// { service: 'worker', endpoint: 'http://worker:3000', healthy: true, replicas: 3 }

await deployer.discovery.waitFor('db', { timeoutMs: 30_000 })

const config = await deployer.config.all()
const enabled = await deployer.flags.evaluate('new-checkout', {
  subject: 'user_42',
  fallback: false,
})

for await (const line of deployer.logs.stream({ level: 'info', signal })) {
  console.log(line.timestamp, line.message)
}

const child = await deployer.processes.spawn({
  command: ['node', 'worker.js'],
  env: { QUEUE: 'emails' },
  cpu: '0.5',
  memory: '256MiB',
  ttlSeconds: 3600,
})

for await (const line of child.logs()) console.log(line.text)
await child.stop()
```

Stream helpers wrap the OpenAPI SSE response:

```ts
let lastId: string | undefined

for await (const line of deployer.logs.stream({
  after: lastId,
  onEventId: (id) => (lastId = id),
  signal: AbortSignal.timeout(10 * 60_000),
})) {
  // ...
}
// after a reconnect: call again with after: lastId
```

The exact resource shapes are the contract's; this page does not freeze them.
The oRPC types are the source of truth, and the OpenAPI document is generated
from the same contract.

## 5. Configuration and environment

The runtime will inject the platform environment into the workload. The SDK
reads it, with explicit options taking precedence:

| Variable | Purpose |
| --- | --- |
| `DEPLOYER_PLATFORM=deployer` | Presence sentinel |
| `DEPLOYER_RUNTIME_SOCKET=/run/deployer-runtime/runtime.sock` | Socket path; presence is the contract |
| `DEPLOYER_RUNTIME_TOKEN` | Bearer token for the workload |
| `DEPLOYER_SERVICE_ID` / `DEPLOYER_PROJECT_ID` / `DEPLOYER_ENVIRONMENT` | Identity without a call; useful for logs and `whoami` fallback |
| `DEPLOYER_RUNTIME_PROTOCOL=1` | Declared protocol major |

Rules:

- If `DEPLOYER_RUNTIME_SOCKET` is unset, `isAvailable()` is `false` and
  `connect()` throws `PlatformAbsentError`. Do **not** silently no-op.
- `socketPath` and `token` options override the environment.
- The default path is `/run/deployer-runtime/runtime.sock`; the socket lives in
  its **own volume**, not beside `agent.sock` (see 02 §7 and 06).
- The token may come from `DEPLOYER_RUNTIME_TOKEN` or `tokenFile`
  (`/run/deployer-runtime/token`), with the file read per request so rotation is
  picked up.
- `DEPLOYER_RUNTIME_PROTOCOL` is asserted before the first call; a mismatch
  fails with `PlatformProtocolError` before any request.

## 6. Auth and redaction

```ts
new RuntimeClient({
  socketPath: process.env.DEPLOYER_RUNTIME_SOCKET,
  token: process.env.DEPLOYER_RUNTIME_TOKEN,
  // or tokenFile: '/run/deployer-runtime/token'
  timeoutMs: 30_000,
})
```

- The SDK sends `Authorization: Bearer <token>`; it never puts the token in a
  URL, a log, an error message or a `cause`.
- Error bodies are recursively redacted against the token and against
  `Bearer`/`Basic` spellings, reusing the pattern from
  `packages/sdk/src/errors.ts:157-190`.
- `whoami()` is the only call that returns scope information; it never returns
  the token or a secret value.
- The SDK never logs request headers. Debug logging is opt-in and redacts.

## 7. Errors

oRPC's `OpenAPILink` surfaces contract errors; the SDK normalizes them to a
stable shape:

```ts
import { RuntimeError, isRuntimeError } from '@deployer/runtime-sdk'

try {
  await deployer.processes.spawn({ ... })
} catch (error) {
  if (isRuntimeError(error)) {
    console.error(error.code, error.status, error.retryable, error.requestId)
    if (error.code === 'PERMISSION_DENIED') {
      // the token lacks processes.manage
    }
  }
}
```

Classes:

| Class | `kind` | Extra |
| --- | --- | --- |
| `RuntimeHttpError` | `http` | `status`, `code`, `body`, `retryable` |
| `RuntimeNetworkError` | `network` | `errno` (ENOENT/ECONNREFUSED/EACCES/EPIPE) |
| `RuntimeTimeoutError` | `timeout` | `operationId?` |
| `RuntimeAbortError` | `aborted` | — |
| `RuntimeStreamError` | `stream` | `lastEventId?`, `reason` |
| `RuntimeProtocolError` | `protocol` | `expectedVersion`, `actualVersion` |
| `PlatformAbsentError` | `platform-absent` | the env var to set |

`isRuntimeError` checks a branded property, not only `instanceof`, so a
duplicated package copy does not break guards.

## 8. Retries and idempotency

- **Reads:** 3 attempts, exponential 250 ms → 2 s with jitter, only on
  `network`, `timeout`, `UNAVAILABLE` and `RESOURCE_EXHAUSTED` with
  `retryAfterMs`. Never on `INVALID_ARGUMENT`, `PERMISSION_DENIED`,
  `NOT_FOUND` or `FAILED_PRECONDITION`.
- **Mutations:** no automatic retry. The SDK can generate an `Idempotency-Key`
  for `processes.spawn`, `jobs.enqueue`, `schedules.create` and `storage.presign`
  when the caller opts in; the agent dedupes and returns the original result.
- **Ambiguous timeout:** return `DEADLINE_EXCEEDED` with `operationId` and
  `retryable: false`; the caller reads the resource to decide.
- **Streams:** reconnect with the last cursor; do not replay a mutation.

## 9. Lifecycle

```ts
const deployer = new RuntimeClient()
try {
  // ...
} finally {
  await deployer.close()
}
```

- `close()` aborts in-flight requests and streams, closes the keep-alive agent
  and is idempotent.
- The client is safe to reuse across requests; create one per process, not per
  call.
- On `SIGTERM`, the app should close the client after its own drain.
- The SDK does not install signal handlers.

## 10. Testing

| Layer | What it proves |
| --- | --- |
| Unit (memory fetch) | helpers, errors, pagination, retry policy |
| SSE parser | framing, comments, `id`/`event`/`data`, multi-line data, CRLF, split chunks, `retry:` |
| Integration (fake agent on a temp UDS) | real `node:http` + `socketPath`, abort, timeout, reconnect, `OpenAPILink` wiring |
| Conformance vectors | bytes and SSE frames match the spec; every language runs the same vectors |
| Raw protocol (no SDK) | `node:http` + `curl` can call `/api/v1/meta` and read a stream |
| E2E (nightly) | a sample app deployed on a real node calls `whoami`, resolves a peer, tails logs |

The fake agent must be a real `http.Server` + `OpenAPIHandler` on a temp UDS,
not a mock of the transport. The SDK's worst failures are socket semantics
(ENOENT, ECONNREFUSED, EACCES, EPIPE, half-close), and a mock hides them.

## 11. Documentation

Published docs will live in `apps/doc/content/docs/runtime/` (the published site
is the app-author source of truth):

| Page | Purpose |
| --- | --- |
| `runtime/index.mdx` | 5-minute TS quickstart: install, `whoami`, first call, first stream, `close()` |
| `runtime/concepts.mdx` | What the Runtime API is / is not; platform presence; lifecycle; failure |
| `runtime/typescript.mdx` | Full TS surface, module map, errors, retries, streams |
| `runtime/{python,go,rust}.mdx` | Per-language quickstarts (no tabbed code blocks; the docs app has no Tabs component) |
| `runtime/protocol.mdx` | Normative wire spec: paths, envelopes, pagination, idempotency, deadlines, SSE, errors |
| `runtime/without-an-sdk.mdx` | Raw `curl --unix-socket` + `node:http` with `socketPath` |
| `runtime/features/*.mdx` | One page per runtime feature, each with SDK **and** raw example |
| `runtime/versioning.mdx` | Major/minor policy, handshake, deprecation windows, migration |
| `runtime/troubleshooting.mdx` | Symptom → cause table: missing socket, `EACCES`, `ECONNREFUSED`, 401, 426, absent platform |

Also:

- retitle `apps/doc/content/docs/guides/sdk.mdx` in place to "BFF client
  (`@deployer/sdk`)" — do not rename the URL until redirects exist;
- add a "which package do I need?" table at the top of both SDK pages;
- add the terms to the glossary and status pages;
- generate the API reference from the OpenAPI document and gate drift in CI.

## 12. Packaging and release

- Package name: `@deployer/runtime-sdk`; public, `publishConfig.access: public`.
- Formats: ESM + CJS (Node apps still use CJS); types included. No browser
  condition in v1.
- `sideEffects: false`; Node builtins only `node:http`, `node:fs`, `node:path`.
- Engines: `node >= 20`; Bun `>= 1.4`.
- Versioning: independent semver; protocol major is separate
  (`X-Deployer-Runtime-Version`). A protocol major bump can ship as an SDK minor
  if the SDK supports both.
- Provenance and `repository`/`license`/`author` from day one. Do not inherit
  the BFF SDK's release blocker (`@deployer/bff-contracts` is private and points
  at raw `.ts`; `packages/contracts/bff/package.json:4,10-16`).
- Release workflow: build → type-check → unit → integration → conformance →
  docs check → publish. No publish from a dirty tree.

## 13. Milestones

| Milestone | Scope | Exit criteria |
| --- | --- | --- |
| **M0 — Skeleton** | package, `unixSocketFetch`, `OpenAPILink`, `meta/whoami`, errors, fake agent | one real UDS call from Node and Bun; unit + integration green |
| **M1 — Alpha** | discovery, config, flags, logs query/stream, SSE resume | 3 examples; conformance vectors for unary + SSE; docs quickstart |
| **M2 — Beta** | jobs, schedules, metrics, health, processes (behind scopes) | child lifecycle e2e; quota/audit tests; protocol v1 frozen |
| **M3 — 1.0** | API reference, migration page, raw-protocol CI, nightly e2e | publish dry run; a deployed sample app uses it in staging |
| **M4 — Ecosystem** | Python and Go SDKs against the same vectors | two non-TS clients pass the conformance suite |

## 14. Success measures

- A developer goes from "deployed app" to first successful `whoami` in **under
  five minutes**, with zero configuration beyond the injected env.
- A dropped SSE connection resumes without losing a log line in the integration
  test.
- Every mutation in the SDK is covered by an idempotency or audit test.
- The raw-protocol test passes without importing the SDK.
- The SDK never logs a token in any error path (redaction test).
- A local dev run with the socket unset fails with `PlatformAbsentError`, not a
  silent no-op.

## 15. Open questions

1. Token delivery (env vs file) — see 02 and 06.
2. Whether `processes.spawn` is in v1 or v2; the security bar decides.
3. Whether the SDK ships a `waitForDeployment`-style helper (the BFF SDK has
   one) or leaves release waits to the control plane.
4. Whether the helpers are generated from OpenAPI or hand-written; the
   recommendation is hand-written thin helpers over the typed link until the
   contract stabilizes.
