# F02 integration — runtime protocol and TypeScript SDK

Bundle **F02** of the F-wave roadmap (`docs/feature-wave/F00-roadmap.md`): canonical
runtime protocol v1 artifacts + conformance runner/fake agent/raw protocol example; version
negotiation + feature gating in the Effect Unix transport and node agent; TypeScript SDK 1.0
surface with SSE resume, helpers, fake-agent/vector integration and generated API reference.

Worktree: `/Users/mathis/.local/share/opencode/worktree/fwave`, branch `fwave`. Nothing committed
or pushed. F02-owned paths only were edited; F01 dirty/untracked files in the same areas were
preserved and extended (see **Overlap with F01** below). Excluded shared files are listed at the
end with exact snippets for the primary.

## Status

- Protocol v1 normative spec, OpenAPI 3.1 (`/api/v1/...`), JSON Schema bundle, 62 language-neutral
  vectors, conformance CLI + real `node:http` fake agent + drift gate, raw-protocol example:
  **landed and tested** (Worker A).
- Transport version negotiation/headers/426, canonical error wire mapping, body-limit/deadline
  behavior, SSE `logs.stream` contract + node-agent Docker streaming, feature gating from
  `info.features`, OpenAPI prefix fix matching checked-in artifact: **landed and tested**
  (Worker B).
- TypeScript SDK 1.0 surface: lazy `info()` negotiation, `PlatformProtocolError` /
  `RuntimeProtocolError` / `RuntimeStreamError`, canonical error fields, resumable SSE
  `logs.stream` with bounded reconnect/backoff/buffer/silence, pagination/idempotency/deadline/
  abort helpers, bounded retry (reads only; mutations only with idempotency key), fake agent +
  vector runner, generated `API.md` drift check, package metadata/README: **landed and tested**
  (Worker C).
- Shared/excluded wiring (root scripts/CI/bun.lock): **not edited by F02 — snippets below**.
- Pre-existing cross-package build resolution blockers noted under **Blockers** (no `tsc` /
  root build-type tasks were run, per roadmap rules).

## Slots and tables

- **No schema/migration changes.** Assigned slots **0242–0244 are reserved and intentionally
  unused**.
- No tables created/changed, no `packages/schema` barrel, ownership registry or table-ownership
  edits. No new controllers with access middleware were added (runtime controller is the existing
  Unix-socket procedure controller, not a Nest HTTP access-ledger controller).

## Frozen protocol v1 (summary; normative doc `docs/protocol/runtime-v1.md`)

- **Transport/paths:** one Unix socket, HTTP/1.1 JSON; mount prefix `/api`; procedure paths
  `/api/v1/...`; `/openapi.json` spec; `/health` auth-free; OpenAPI `3.1.0` with
  `x-deployer-runtime-protocol: 1`; checked-in `protocol/openapi.json` has only `/api/v1/...`
  paths (node-agent served spec is deep-equal to it; drift gate enforces).
- **Versioning:** request `X-Deployer-Runtime-Version: 1` required on every `/api/...` request.
  Response always carries `X-Deployer-Runtime-Version: 1` and `X-Request-Id`. Missing,
  non-numeric or out-of-range version -> HTTP **426** with
  `{ code: "FAILED_PRECONDITION", message, requestId, minVersion, maxVersion, actualVersion? }`
  and response headers `x-deployer-runtime-version-min` / `-max`. Handshake `GET /api/v1/meta`
  returns `{ protocolVersion, minProtocolVersion, maxProtocolVersion, features }`.
- **Canonical error taxonomy (wire top-level `code`):** `INVALID_ARGUMENT`(400),
  `UNAUTHENTICATED`(401), `PERMISSION_DENIED`(403 — replaces wire `FORBIDDEN`),
  `NOT_FOUND`(404), `CONFLICT`(409), `FAILED_PRECONDITION`(412; version 426),
  `RESOURCE_EXHAUSTED`(429 rate/quota + 413 body-limit), `UNAVAILABLE`(503),
  `DEADLINE_EXCEEDED`(504), `INTERNAL`(500), `ABORTED`(408). Envelope required `code`,`message`;
  optional `requestId`, `reason`, `retryable`, `retryAfterMs`, `minVersion`, `maxVersion`,
  `details`, `data` (typed oRPC payload). Detailed auth/verifier/quota reasons stay in `reason` or
  `details.reason`; no token/secret/URL/env value.
- **Body limit:** 16 MiB default (`RUNTIME_DEFAULT_BODY_LIMIT_BYTES`). Declared over-limit and
  streamed enforcement -> 413 `RESOURCE_EXHAUSTED`, `reason: "body_too_large"`,
  `retryable: false`; declared refusal sets `connection: close`.
- **Feature gating:** `info.features` is a subset of `identity`, `discovery`, `logs`. Mapping:
  `meta.info` always callable when authenticated (no feature gate); `meta.whoami` -> `identity`;
  `discovery.*` -> `discovery`; `logs.query`/`logs.stream` -> `logs`. Unsupported feature ->
  412 `FAILED_PRECONDITION` with `details: { feature, supportedFeatures }`. Node agent reads
  optional env `NODE_AGENT_RUNTIME_FEATURES` (comma-separated; default all three; unknown feature
  fails boot with a typed error naming variable/feature).
- **SSE (`logs.stream`):** `GET /api/v1/logs/stream?level=&stream=&after=&tail=&follow=`,
  contract output `eventIterator(runtimeLogLineSchema)`, `Content-Type: text/event-stream`.
  Frames: `event: message`, `id: <opaque durable cursor>`, `data: <runtimeLogLine JSON>`;
  normal end `event: close`/clean end; mid-stream `event: error` canonical JSON; heartbeat comment
  every 15 s (transport configures `sendStandardResponse.eventStream.keepAlive`); optional `retry:`.
  Cursor: `Last-Event-ID` header and/or `after` query; **`after` wins**; malformed -> 400
  `INVALID_ARGUMENT`; resume filters lines strictly after cursor, no replay/dup.
  **Retention reconciliation:** bounded-retention servers (conformance fake-agent fixture `cur_0`)
  MUST return 412 `FAILED_PRECONDITION` `reason: "cursor_expired"` for a cursor older than
  retention; node-agent's live Docker tail has no retention metadata and resumes from earliest
  retained lines after the cursor timestamp (documented live-tail degradation in spec §7.1; no
  silent replay from beginning). Client reconnect after 45 s silence, bounded backoff/jitter,
  bounded buffer; slow consumer -> typed `RuntimeStreamError` `reason: "slow_consumer"` with
  `lastEventId`.
- **Pagination convention:** query `limit` 1..100 + opaque `cursor`; response
  `{ items, nextCursor }` (`null` end); invalid cursor 400 `INVALID_ARGUMENT`; repeated cursor
  idempotent.
- **Idempotency convention:** mutation `Idempotency-Key`; same key + byte-identical body returns
  original result; same key + different body -> 409 `CONFLICT`; bounded retention.
- **Deadlines:** optional `X-Deployer-Timeout-Ms` positive integer, server cap 30_000 ms default;
  malformed -> 400 `INVALID_ARGUMENT`; unary timeout before response headers -> 504
  `DEADLINE_EXCEEDED` with `retryable: false`, `reason: "deadline_exceeded"`; once streaming
  headers are sent the server no longer kills the stream (client silence/heartbeat governs).
- **Retries:** reads only, 3 attempts, 250 ms..2000 ms full-jitter, on network/timeout/429/
  502/503/504 and canonical `RESOURCE_EXHAUSTED`/`UNAVAILABLE`/`DEADLINE_EXCEEDED` (honors
  `retryAfterMs`); never `INVALID_ARGUMENT`/`PERMISSION_DENIED`/`NOT_FOUND`/
  `FAILED_PRECONDITION`; mutations retry only with explicit idempotency key.
- **Additive v1:** optional fields/features/procedures allowed; removals/renames require v2;
  unknown fields/features/SSE events tolerated.

## What is real

### 1. Protocol artifacts, conformance and raw protocol (Worker A)

- `packages/contracts/runtime-protocol/` — new `@deployer/runtime-protocol` package:
    - `src/openapi.ts`, `src/json-schemas.ts`, `src/artifacts.ts`, `scripts/generate.ts`: generate
      `protocol/openapi.json` and `protocol/schema/*.json` deterministically from
      `@deployer/runtime-app-contracts` (meta/info/whoami, discovery/list/resolve, logs/query +
      logs/stream, canonical error schemas, version headers, bearer auth, 426/412/413/5xx schemas,
      SSE media type). OpenAPI version `3.1.0`, paths `/api/v1/...`.
    - `src/drift.ts`, `scripts/check-drift.ts`: regenerate + compare checked-in artifacts; checks
      OpenAPI paths all `/api/v1/`, every vector category present, every taxonomy code covered,
      vectors schema-valid.
    - `src/fake-agent.ts`: real `node:http` server on a temp Unix socket implementing protocol v1
      enforcement (version 426 + min/max headers, bearer/token fixtures, body limit 413, canonical
      errors, request id), real protocol routes (`/api/v1/meta`, whoami, discovery, logs query,
      logs stream with cursor/Last-Event-ID/retention fixture), conformance fixtures (unary/204/
      empty, errors all 11, pagination, idempotency, unicode, body-limit, rate-limit, deadline,
      SSE split/CRLF/multiline/comments/retry/heartbeat/resume/slow-consumer/error, socket cases).
      Bind/config failure raises typed `FakeAgentUnavailableError`; never fake pass.
    - `src/runner.ts`, `src/cli.ts`, `scripts/conformance.ts`: language-neutral runner CLI
      `--vectors`, `--socket`, `--fake-agent`, `--server <cmd>` (stdout `READY <socket>`),
      `--filter <category>`, `--json`; statuses `pass|fail|skip|unavailable` with typed reasons;
      exit 0 all pass, 1 assertion fail, 2 config/invalid/unavailable/any skip (absent door/socket
      is never pass).
    - Checked-in artifacts: `protocol/openapi.json`; `protocol/schema/{manifest,runtimeInfo,
runtimeWhoami,runtimeService,runtimeLogsPage,runtimeLogLine,runtimeLogStreamQuery,
runtimeErrorBody,runtimeErrorPayload,runtimePaginationPage}.json`; 62 vectors under
      `protocol/vectors/*.json` covering all 12 categories (unary/204, all taxonomy errors, auth,
      version, pagination, idempotency, unicode/NUL/long, 1/8 MiB accept + 16 MiB+1 reject, SSE
      split/CRLF/multiline/comments/retry/heartbeat/Last-Event-ID/after-wins/retention/slow-
      consumer/error, rate-limit retryAfterMs, deadline client/server, socket ENOENT/ECONNREFUSED/
      EPIPE/half-close).
- `docs/protocol/runtime-v1.md` — normative frozen v1 spec incl. vector schema, CLI, limits,
  degraded paths, additive rules.
- `examples/runtime-raw-protocol/`: `whoami.ts`, `curl.sh`, README and executable
  `raw-protocol.check.ts` — **no SDK import**; starts real `TestUnixTransport` with real runtime
  contracts over a real Unix socket, asserts raw `node:http` meta/whoami/426 min+max/401/SSE
  frames and `curl --unix-socket` meta; missing socket fails, absent curl reports SKIP/typed
  unavailable rather than fake pass (`--allow-missing-curl` controls strict exit).

### 2. Transport negotiation, errors and SSE (Worker B)

- `packages/contracts/runtime-app/modules/meta/protocol.ts`: frozen constants/schemas
  (version/min/max, headers, limits, canonical error codes/status map, `runtimeErrorBodySchema`,
  `runtimeErrorPayloadSchema`, `runtimeErrorContracts(e)`, `runtimeProcedureFeature`). All
  runtime-app contracts use `runtimeErrorContracts(e)` (canonical codes).
- `packages/contracts/runtime-app/modules/logs/index.ts`: added `runtimeLogStreamQuerySchema`
    - `runtimeLogStreamContract` (`GET /v1/logs/stream`, `eventIterator(runtimeLogLineSchema)`,
      query `level/stream/after/tail/follow`) and `stream` on `runtimeLogsContract`.
- `packages/effect/unix/src/unix-protocol.ts`: wire constants, canonical code/status mapping,
  oRPC error status map. `unix-transport.options.ts` adds `protocol?: { version, minVersion,
maxVersion, enforce?, maxTimeoutMs? }` (defaults 1/1/1/enforce true/30_000).
- `unix-transport.service.ts` pipeline order preserved:
  request id -> health/spec -> prefix -> body limit precheck -> **version negotiation (426)** ->
  bearer -> auth -> context -> policy -> quota/audit -> handler (deadline timer wraps handler;
  504 `DEADLINE_EXCEEDED` with `retryable: false` before headers). Handler configured with
  canonical oRPC error encoder/status map + `X-Request-Id` context; response always has
  version/request id. `http/error-response.ts` maps verifier/auth/audit/rate-limit/internal
  errors to canonical taxonomy with `reason`; quota refusals wire `RESOURCE_EXHAUSTED` +
  `details.reason` (`TOO_MANY_REQUESTS`/`QUOTA_EXCEEDED` internal codes unchanged); policy
  denial wire `PERMISSION_DENIED`; body-limit 413 `RESOURCE_EXHAUSTED` reason
  `body_too_large`; 504 extras fixed. `http/request-timeout.ts` parses/clamps
  `X-Deployer-Timeout-Ms`.
- `apps/api/tier/node-agent/src/modules/runtime/`:
    - `runtime.service.ts`: configurable `features` (constructor; `RuntimeTransportModule` wires
      `NODE_AGENT_RUNTIME_FEATURES`), `info()` returns protocol range + advertised features;
      `stream()` opens Docker `containerLogs` follow/tail per deployment container, parses frames,
      merges multiple containers, filters level/stream, applies opaque sortable cursor
      (`<at ISO>|<containerId>|<sequence>`, `runtime-log-cursor.ts`), malformed cursor typed
      invalid, resume from cursor timestamp/skip `<=` cursor.
    - `runtime.controller.ts`: scope checks (`PERMISSION_DENIED`), feature gates
      (`FAILED_PRECONDITION` + details), `meta.info` always callable; `logs.stream` uses
      `after` query over `Last-Event-ID` header, emits `withEventMeta` id per line; Docker errors
      map to typed `UNAVAILABLE`/`NOT_FOUND`/`INVALID_ARGUMENT`.
    - `runtime-policy.service.ts`: maps `/v1/logs/stream` to `logs.stream` scope `logs.read`;
      denial code becomes `PERMISSION_DENIED` in transport.
    - `transport/runtime-transport.module.ts`: OpenAPI generation fixed to `/api/v1/...` paths,
      `3.1.0`, bearer security scheme, required version header, common response headers, error/
      426/SSE schemas; node-agent spec asserts served `/openapi.json` deep-equals checked-in
      `protocol/openapi.json`; passes envelope keys to transport; disabled-by-default and F01
      governance wiring/order preserved.
- F01 governance F01 auth/quota/policy/audit behavior preserved; wire codes canonicalized
  (`PERMISSION_DENIED`, `RESOURCE_EXHAUSTED`, auth reason codes, 413/504 extra fields).
  `packages/effect/unix/src/unix-transport.protocol.spec.ts` covers version 426, canonical
  errors, SSE eventIterator/id/resume, timeout 504 retryable false, body limit, pipeline order.

### 3. TypeScript SDK 1.0 (Worker C)

- `packages/runtime-sdk/src/client.ts` + `options.ts`: lazy `meta.info()` negotiation before first
  non-info call (cached, failure resets), validates `min <= 1 <= max`; local feature gate for
  identity/discovery/logs; per-call `RuntimeCallOptions` (`signal`, `timeoutMs`, `idempotencyKey`)
  wrapping contract namespaces; `whoami/info/discovery.resolve/list/logs.query`; `logs.stream`
  returns `AsyncIterable<RuntimeLogLine>` with cursor/`Last-Event-ID` resume, `onEventId`, bounded
  reconnect attempts/full-jitter backoff, 45 s heartbeat silence timeout, bounded buffer (events/
  bytes) -> `RuntimeStreamError` `slow_consumer` with `lastEventId`, abort/close/break cancel;
  `unixSocketFetch` unchanged binary behavior (streaming request bodies explicitly skipped).
  Preserved F01 token precedence (`token` option > `DEPLOYER_RUNTIME_TOKEN` > per-request token
  file), token redaction and `isAvailable()` no-I/O semantics.
- `src/errors.ts`: branded `RuntimeError` kinds `http|network|timeout|aborted|stream|protocol|
platform-absent`; `RuntimeHttpError` (`status`, `code`, `body`, `requestId`, `retryAfterMs`,
  `details`, `operationId`); `RuntimeNetworkError` (`errno`, `socketPath`); `RuntimeTimeoutError`
  (`timeoutMs`, `operationId`); `RuntimeAbortError`; `RuntimeStreamError` (`reason`,
  `lastEventId`); `RuntimeProtocolError` (`expectedVersion`, `actualVersion`, `minVersion`,
  `maxVersion`, `reason`, `feature`, `supportedFeatures`, `source`, `status`, `code`);
  `PlatformProtocolError extends RuntimeProtocolError` (`source: 'platform'` for
  `DEPLOYER_RUNTIME_PROTOCOL` mismatch pre-I/O); `PlatformAbsentError`. 426 -> protocol error
  with min/max; 412 feature -> feature-unsupported; 429 extracts retryAfterMs/retry-after;
  recursive redaction, no upstream cause.
- `src/transport/sse.ts`: standalone SSE parser tested for split chunks, CRLF/CR, BOM,
  multi-line data, comments/heartbeats, `id`, `retry`, ignored fields, invalid ids.
- `src/helpers/`: `pagination.ts` (`paginate`/`collectPages` for `{ items, nextCursor }`),
  `idempotency.ts` (`createIdempotencyKey`/`withIdempotencyHeader`), `deadline.ts`
  (`withTimeout`/`withAbortSignal`), `retry.ts` (`retry`/`retryRead`/`retryMutation`, bounded
  reads, mutations require explicit key, honors retryAfterMs/AbortSignal).
- `src/testing/fake-agent.ts` + `vectors.ts` + `vectors.spec.ts`: real `node:http` +
  `OpenAPIHandler` over real `runtimeAppContract` (incl. real `eventIterator` SSE, version
  check 426, auth/scopes, canonical errors, body limit, Last-Event-ID/after cursor errors,
  conformance fixture tokens, stream fault scripts, typed `FakeAgentUnavailableError`); vector
  loader/runner reads checked-in `protocol/vectors` (62), runs SDK-served vectors over UDS
  (auth/version/sse/socket/body-limit/deadline/unicode/errors), skips conformance-only paths
  with typed `unsupported-path` reason (never pass); missing vectors dir -> typed
  `VectorsUnavailableError`.
- `scripts/generate-api-reference.ts` + `API.md`: deterministic API reference generated from
  `protocol/openapi.json`; `--check` drift gate exit 1 with clear message; missing OpenAPI ->
  typed `PROTOCOL_OPENAPI_UNAVAILABLE`.
- `package.json` version `1.0.0` (kept `private: true` per workspace convention), updated
  description/keywords/files (`API.md`), `./testing` export, optional `@orpc/server` peer,
  `docs:api`/`docs:api:check` scripts; README rewritten for SDK 1.0/protocol v1, streaming,
  errors, helpers, fake agent/vectors, API drift. Publish suggestion (not applied): add
  `publishConfig.access: public` and chosen `license` when release owner decides.

## Degraded / refused paths (exact behaviour)

- Runtime door disabled/absent (still default): no Unix socket, `DisabledRuntimeTransport` state
  `closed`, no OpenAPI generation; existing F01 behaviour. SDK `isAvailable()` false;
  `PlatformAbsentError('DEPLOYER_RUNTIME_SOCKET'/'DEPLOYER_RUNTIME_TOKEN')` before I/O.
- Conformance runner: missing `--socket` target/bind failure -> every required vector
  `unavailable` with typed reason, exit 2; `--server` start/READY timeout -> exit 2 with stderr
  tail; `skip`/unavailable never counts as pass. Raw check missing socket fails; missing curl
  reports SKIP/typed unavailable (strict default, `--allow-missing-curl` opt-in).
- Version: local `DEPLOYER_RUNTIME_PROTOCOL` mismatch -> `PlatformProtocolError` (extends
  `RuntimeProtocolError`, `source: 'platform'`, expected/actual) before I/O; server 426/range
  mismatch -> `RuntimeProtocolError` (`source: 'server'`, min/max/status/code). 426 body always
  has min/max (+ actualVersion when sent).
- Feature: server unadvertised feature -> 412 `FAILED_PRECONDITION` `details: { feature,
supportedFeatures }`; SDK pre-call -> `RuntimeProtocolError` reason `feature-unsupported`.
  Invalid `NODE_AGENT_RUNTIME_FEATURES` entry fails node-agent boot naming var/feature.
- SSE resume beyond retention: fake-agent/bounded-retention server -> 412 `FAILED_PRECONDITION`
  `reason: "cursor_expired"`; node-agent live Docker tail has no retention metadata -> resumes
  from earliest available lines after cursor timestamp (spec §7.1 documented degradation);
  malformed cursor always 400 `INVALID_ARGUMENT`; `after` wins over `Last-Event-ID`.
- Stream client: 45 s silence reconnect with bounded attempts/backoff; exhausted reconnect or
  protocol/stream errors -> `RuntimeStreamError`/`RuntimeProtocolError` preserving
  `lastEventId`; slow consumer buffer overflow -> `RuntimeStreamError` `slow_consumer` with
  `lastEventId`.
- Deadline: invalid/zero/negative `X-Deployer-Timeout-Ms` -> 400 `INVALID_ARGUMENT`; accepted
  value clamped to cap; timeout before response headers -> 504 `DEADLINE_EXCEEDED`,
  `retryable: false`, `reason: "deadline_exceeded"`; streaming headers already sent -> stream
  continues (client silence/abort governs). Client timeout -> `RuntimeTimeoutError`
  (`timeoutMs`, optional `operationId`, retryable false); abort -> `RuntimeAbortError`.
- Body limit: 413 `RESOURCE_EXHAUSTED` (`reason: "body_too_large"`, `retryable: false`),
  `connection: close` on pre-handler rejection.
- Retries: non-retryable codes/statuses rethrow immediately; mutation retry without explicit
  key throws `TypeError` before first attempt; `retryAfterMs`/`retry-after` honored.
- Validation blockers below: `packages/effect/unix/src/runtime-sdk.spec.ts` requires built
  `@deployer/runtime-sdk` `dist` (package exports point `dist/esm/index.mjs`; no build was run);
  node-agent `bun check --no-script` blocked by pre-existing missing built workspace
  `dist/types` for untouched packages.

## Overlap with F01 (primary reconciliation)

F01 changes were already uncommitted in the worktree. F02 edited on top of these F01 dirty/
untracked files (preserve F01 semantics; stage during integration):
`packages/effect/unix/src/http/error-response.ts`, `unix-transport.service.ts`, `index.ts`,
`testing/test-socket.ts`, `unix-transport.governance.spec.ts` (F01 untracked),
`apps/api/tier/node-agent/src/modules/runtime/runtime.module.ts`,
`runtime/services/runtime-policy.service.ts` + `.spec.ts` (F01 untracked),
`transport/runtime-transport.module.ts`, `transport/runtime-transport.spec.ts`.
F02 also changed F01 wire naming consistent with frozen protocol: policy denial 403
`PERMISSION_DENIED` (was `FORBIDDEN`), quota refusal top-level 429 `RESOURCE_EXHAUSTED` with
`details.reason` (`TOO_MANY_REQUESTS`/`QUOTA_EXCEEDED` service decision codes unchanged), auth
verifier detail codes under `reason` with canonical top-level code, body-limit 413
`RESOURCE_EXHAUSTED` + `retryable: false`, 504 retryable false. No F01 credential files
(`workload-token-verifier*`, workload credential services/controllers) were edited by F02.

## Shared / excluded snippets the primary must apply

F02 did not edit these files. Apply in the integration pass.

### 1. Root `package.json` scripts

```jsonc
"protocol:generate": "bun --bun packages/contracts/runtime-protocol/scripts/generate.ts",
"check:protocol-drift": "bun --bun packages/contracts/runtime-protocol/scripts/check-drift.ts",
"test:runtime-protocol": "bun run --cwd packages/contracts/runtime-protocol test",
"check:runtime-raw-protocol": "bun --bun examples/runtime-raw-protocol/raw-protocol.check.ts",
"conformance:runtime": "bun --bun packages/contracts/runtime-protocol/scripts/conformance.ts",
"docs:api:check:runtime": "bun run --cwd packages/runtime-sdk docs:api:check"
```

(`docs:api:check` already exists in root pointing at `packages/sdk`; the runtime SDK check is
separate so BFF docs behavior is unchanged.)

### 2. CI job (raw protocol + conformance + drift + SDK docs)

```yaml
- name: Runtime protocol conformance and raw-protocol gate
  run: |
      bun --bun packages/contracts/runtime-protocol/scripts/check-drift.ts
      bun run --cwd packages/contracts/runtime-protocol test
      bun --bun packages/contracts/runtime-protocol/scripts/conformance.ts --fake-agent --json
      bun --bun examples/runtime-raw-protocol/raw-protocol.check.ts
      bun run --cwd packages/runtime-sdk docs:api:check
      bun run --cwd packages/runtime-sdk test
```

### 3. `bun.lock` workspace entries

New package `packages/contracts/runtime-protocol` is covered by root workspace glob
`packages/**`; add the lockfile workspace block between `packages/contracts/runtime-app` and
`packages/contracts/setup` (then run `bun install`):

```jsonc
"packages/contracts/runtime-protocol": {
  "name": "@deployer/runtime-protocol",
  "version": "0.0.0",
  "dependencies": {
    "@deployer/runtime-app-contracts": "*",
    "@orpc/contract": "catalog:orpc",
    "@orpc/openapi": "catalog:orpc",
    "@orpc/zod": "catalog:orpc",
    "zod": "catalog:utils",
  },
  "devDependencies": {
    "@deployer/config-eslint": "^0.1.0",
    "@n0safe-labs/config-eslint": "^0.1.0",
    "@n0safe-labs/config-prettier": "^1.0.0",
    "@n0safe-labs/config-typescript": "^0.1.0",
    "@n0safe-labs/pkg-build": "^1.0.3",
    "@types/node": "catalog:build",
    "chokidar": "catalog:build",
    "eslint": "catalog:linting",
    "typescript": "catalog:build",
    "vitest": "catalog:testing",
  },
},
```

Workspace map entry (alphabetical between `runtime-contracts` and `runtime-sdk`):

```jsonc
"@deployer/runtime-protocol": ["@deployer/runtime-protocol@workspace:packages/contracts/runtime-protocol"],
```

Verify the generated lockfile with `bun install` after applying the entry.

Ignored local resolution artifacts created by workers (never commit):
`packages/contracts/runtime-protocol/node_modules/**` symlinks to runtime-app deps and
`@deployer/runtime-app-contracts`/`@deployer/orpc-utils`/config-eslint; ignored local
`packages/transport/orpc/dist/**` build output.

### 4. Optional env/config documentation

`NODE_AGENT_RUNTIME_FEATURES` (comma-separated subset of `identity,discovery,logs`; default all
three) is read directly in `RuntimeTransportModule`/`RuntimeModule`; no app config schema edit
was made. If env validation is centralized later, add it as optional string here.

No schema barrel/index, table-ownership, app root module, dashboard, infra or CI edits are
required by F02 beyond the snippets above.

## Validation run

All commands executed in `/Users/mathis/.local/share/opencode/worktree/fwave` (package `cd`
shown); no `tsc` / `bun x tsc` / root build-type tasks were run.

| Command                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  | Result                                                                                                                                                                                                                                                                                                  |
| -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `cd packages/contracts/runtime-app && bun --bun vitest run`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                              | 3 files, 21 tests passed                                                                                                                                                                                                                                                                                |
| `cd packages/contracts/runtime-app && bun check --no-script .`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           | no type errors in 15 files                                                                                                                                                                                                                                                                              |
| `cd packages/contracts/runtime-protocol && bun --bun vitest run`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         | 5 files, 28 tests passed                                                                                                                                                                                                                                                                                |
| `cd packages/contracts/runtime-protocol && bun --bun scripts/check-drift.ts`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             | `Protocol artifacts are in sync with source.` exit 0                                                                                                                                                                                                                                                    |
| `cd packages/contracts/runtime-protocol && bun --bun scripts/conformance.ts --fake-agent`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                | `SUMMARY status=passed pass=62 fail=0 skip=0 unavailable=0 total=62 exit=0`                                                                                                                                                                                                                             |
| `cd packages/runtime-sdk && bun --bun vitest run`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        | 8 files, 99 tests passed                                                                                                                                                                                                                                                                                |
| `cd packages/runtime-sdk && bun --bun scripts/generate-api-reference.ts --check`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         | exit 0 (API.md in sync)                                                                                                                                                                                                                                                                                 |
| `cd packages/runtime-sdk && bun check --no-script src scripts`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           | no type errors in 34 files across 2 projects                                                                                                                                                                                                                                                            |
| `cd packages/effect/unix && bun --bun vitest run src/unix-transport.protocol.spec.ts src/unix-transport.spec.ts src/unix-transport.auth.spec.ts src/unix-transport.fakes.spec.ts src/unix-transport.governance.spec.ts src/unix-transport.lifecycle.spec.ts`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             | 6 files, 48 tests passed                                                                                                                                                                                                                                                                                |
| `cd packages/effect/unix && bun check --no-script src/unix-transport.service.ts src/unix-transport.options.ts src/http/error-response.ts src/http/request-timeout.ts src/unix-protocol.ts src/testing/test-socket.ts src/unix-transport.protocol.spec.ts src/index.ts`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   | no type errors in 34 files                                                                                                                                                                                                                                                                              |
| `cd apps/api/tier/node-agent && bun --bun vitest run src/transport/runtime-transport.spec.ts src/modules/runtime/controllers/runtime.controller.spec.ts src/modules/runtime/services/runtime.service.spec.ts src/modules/runtime/services/runtime-policy.service.spec.ts src/modules/runtime/services/runtime-quota.service.spec.ts src/modules/runtime/services/runtime-audit.service.spec.ts src/modules/runtime/services/runtime-logs.parse.spec.ts src/modules/runtime/services/workload-token-verifier.service.spec.ts src/modules/runtime/controllers/workload-credentials.controller.spec.ts src/modules/runtime/services/workload-credential-sync.service.spec.ts src/local/runtime-audit-store/runtime-audit-store.spec.ts --hookTimeout=60000` | 11 files, 91 tests passed                                                                                                                                                                                                                                                                               |
| `bun --bun examples/runtime-raw-protocol/raw-protocol.check.ts`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          | `PASS raw node:http: meta, whoami, 426 min/max, 401, SSE frames`; `PASS curl --unix-socket: meta`; exit 0                                                                                                                                                                                               |
| `bun check --no-script packages/contracts/runtime-protocol examples/runtime-raw-protocol`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                | no type errors in 77 files across 2 projects                                                                                                                                                                                                                                                            |
| `cd packages/contracts/runtime-app && bun run format:check`; `cd packages/contracts/runtime-protocol && bun run format:check`; `cd packages/runtime-sdk && bun run format:check`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         | all matched files Prettier style                                                                                                                                                                                                                                                                        |
| `bun fmt --check <F02 touched TS/docs excluding shell>`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  | all matched files Prettier style (`curl.sh` is shell; no Prettier parser)                                                                                                                                                                                                                               |
| Worker A `scripts/conformance.ts --server ... --json` smoke                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                              | exit 0, child killed, READY socket used                                                                                                                                                                                                                                                                 |
| Worker A `loadVectors()` check from SDK                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  | available true, 62 vectors                                                                                                                                                                                                                                                                              |
| `cd packages/effect/unix && bun --bun vitest run src/runtime-sdk.spec.ts`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                | **FAIL (pre-existing resolution)**: `Error: Failed to resolve entry for package "@deployer/runtime-sdk". The package may have incorrect main/module/exports specified in its package.json.` (no `dist` built; test imports package export `dist/esm/index.mjs`; no build-type task run per roadmap)     |
| `bun check --no-script apps/api/tier/node-agent/src/modules/runtime apps/api/tier/node-agent/src/transport/runtime-transport.module.ts`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  | **FAIL (pre-existing environment)**: `Found 97 errors in 44 files, checked 616 files across 2 projects`; missing built workspace type declarations such as `Cannot find module '@deployer/environment'` / `@deployer/env`, untouched files across shared/node-agent; covered by targeted vitest instead |

## Blockers

- `packages/effect/unix/src/runtime-sdk.spec.ts` cannot run without built
  `@deployer/runtime-sdk` `dist` (package exports point `dist/esm/index.mjs`); cross-package
  vitest config aliases only `@deployer/effect-unix` to source. Run after primary's build/types
  gate or add `@deployer/runtime-sdk` source alias in integration (outside F02 owned paths).
- `bun check --no-script` on node-agent paths fails on pre-existing missing built workspace
  `dist/types` (`@deployer/environment`, `@deployer/env`, `@deployer/nest-effect`, etc.) in 44
  files; targeted runtime vitest suite passes 91/91. Not caused by F02.
- No runtime protocol blockers; `protocol:check`, conformance 62/62 and raw check pass.

## Commit plan

None from F02 workers/manager (per roadmap, primary integrates and commits). Suggested grouping
for primary:

1. protocol artifacts + conformance package + docs + raw example (Worker A paths, plus CI/root
   script/bun.lock snippets) — `feat(runtime): freeze protocol v1 artifacts, conformance runner and raw-protocol gate`
2. transport contract/version/feature/SSE/error wiring + node-agent runtime (Worker B paths,
   preserving F01 changes) — `feat(runtime): negotiate protocol version, gate features and stream logs`
3. TypeScript SDK 1.0 (Worker C paths) — `feat(runtime-sdk): ship 1.0 client, resumable SSE and conformance testing`
4. integration doc — included with final F-wave docs commit.
