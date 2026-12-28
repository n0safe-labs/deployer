# Runtime protocol v1 conformance vectors

These hand-authored JSON vectors are the cross-language compatibility checks
for the app-facing runtime Unix-socket HTTP API. They are validated offline
against the generated OpenAPI document and JSON Schema bundle, and can be sent
to a live node runtime with `scripts/runtime-conformance.ts`.

## Generated artifacts

`bun run protocol:generate` writes deterministic artifacts from the real
`@deployer/runtime-app-contracts` schemas:

- `protocol/openapi/runtime-v1.json` — OpenAPI 3.1.0 document for the
  thirteen procedures at `/v1/...`: eleven `GET` reads plus `POST /v1/jobs`
  (`jobs.enqueue`) and `GET /v1/jobs/{id}` (`jobs.get`). The server mounts them
  under `/api`, but the mount prefix is not part of the OpenAPI document.
- `protocol/schema/*.json` — draft 2020-12 JSON Schema files for the wire
  schemas, the `{ services: [...] }`, `{ jobs: [...] }` and `{ runs: [...] }`
  wrappers, the config snapshot, flags evaluations, job schedule/run items, and
  the standard domain error payload.

`bun run protocol:check` (also `check:protocol`) regenerates the artifacts in a
temporary directory and fails on any missing, extra, or byte-different file,
then runs the offline conformance checks. Do not edit generated files by hand.

## Vector format

Each file lives in `protocol/vectors/*.json` and has:

```json
{
  "name": "unique-name",
  "description": "what this proves",
  "procedure": "meta.info",
  "category": "happy",
  "requiresTokenVariant": "tokenNoLogs",
  "request": {
    "method": "GET",
    "path": "/api/v1/meta",
    "query": { "limit": 2000 },
    "headers": { "accept": "application/json", "authorization": "Bearer {{token}}" },
    "headersOnly": false
  },
  "expect": {
    "status": 200,
    "headers": {
      "content-type": { "prefix": "application/json" },
      "x-deployer-runtime-version": "1",
      "x-request-id": { "matches": "^\\S+$" }
    },
    "schema": "runtime-info.schema.json",
    "json": { "protocolVersion": 1 },
    "sse": {
      "accept": ["comment", "message", "close"],
      "timeoutMs": 1500,
      "messageSchema": "runtime-log-line.schema.json"
    }
  }
}
```

- `procedure` is one of the thirteen OpenAPI `operationId`s (`meta.info`,
  `meta.whoami`, `discovery.resolve`, `discovery.list`, `config.get`,
  `flags.evaluate`, `jobs.list`, `jobs.listRuns`, `jobs.enqueue`, `jobs.get`,
  `logs.query`, `logs.stream`, `metrics.snapshot`). The `jobs.enqueue`
  vector carries a JSON `request.body` object; the OpenAPI generator/checker
  must declare the new `POST /v1/jobs` and `GET /v1/jobs/{id}` operations and
  the `scripts/runtime-conformance.ts` `PROCEDURES` table must list
  `jobs.enqueue` (`POST /v1/jobs`) and `jobs.get` (`GET /v1/jobs/{id}`) before
  offline validation passes (generated artifacts are refreshed by the primary
  change; do not hand-edit them).
- `category` is one of `happy`, `auth`, `error`, `version`, `limits`, `sse`.
- `request.path` includes the server mount prefix `/api`; offline validation
  strips it before matching against the OpenAPI path template. Query parameters
  belong in `request.query`, not in `path`.
- `request.headersOnly: true` sends headers with `flushHeaders()` and does not
  send a body; it is used by the 16 MiB declared-length limit vector.
- `expect.headers` matches response headers case-insensitively. A string is an
  exact match; an object has exactly one of `equals`, `prefix`, or `matches`
  (regular expression).
- `expect.json` is a recursive subset match; `expect.schema` names a generated
  JSON Schema file that the complete response body must satisfy.
- `expect.sse.accept` lists acceptable frame kinds (`comment`, `message`,
  `close`, `error`). `timeoutMs` bounds how long the runner waits for the first
  accepted frame; `messageSchema` validates the JSON payload of a `message`
  event. The runner stops as soon as an accepted frame arrives and destroys the
  request.

## Placeholders

Only three placeholders exist:

- `{{token}}` — substituted with `--token` or `DEPLOYER_RUNTIME_TOKEN`.
- `{{tokenNoLogs}}` — substituted with `--token-no-logs`; a vector using it
  must set `"requiresTokenVariant": "tokenNoLogs"`. The fixture token omits
  `logs.read`.
- `{{tokenNoNewScopes}}` — substituted with `--token-no-new-scopes`; a vector
  using it must set `"requiresTokenVariant": "tokenNoNewScopes"`. The fixture
  token carries the older workload scopes (`identity`, `discovery`,
  `logs.read`, `metrics.read`) without `config.read`, `flags.read`,
  `jobs.read` or `jobs.run`, proving the new wrong-scope `403 FORBIDDEN`
  bodies.

Unknown placeholders fail offline validation. Tokens are never printed by the
runner; failure text is redacted.

## Offline mode vs real mode

`runtime-conformance.ts` with no `--socket` (or with `--offline`) runs
structural validation only: vector shape, procedure/path/method match against
the OpenAPI document, query/path parameter existence and bounds (invalid-input
vectors must expect `400 BAD_REQUEST`), expected error status/code against the
actual taxonomy, schema references, SSE expectations, placeholder names, unique
names, and coverage of all thirteen procedures and all categories. It exits
non-zero on any failure.

With `--socket <path> --token <token>` it sends every vector over the Unix
socket with `node:http`. Real mode requires a reachable socket, a valid token
with `discovery`, `config.read`, `flags.read`, `jobs.read`, `jobs.run`,
`logs.read`, and `metrics.read` scopes, and the discovery resolve happy vector
expects a registered service named `worker` on the node. The jobs `listRuns`
happy/limit vectors expect a schedule id `job-1` visible to the token's service;
the `jobs.enqueue` happy vector runs before `jobs-enqueue-idempotent-duplicate`
(which reuses its idempotency key) and the `jobs.get` happy vector expects a
job row with id `job-1` visible to the token's service (the enqueue vector's
generated id is not stable across runs). The config/flags/jobs procedures
require the node's owner gateway to the project and runtime services to be
available; an unavailable owner produces `502 BAD_GATEWAY` rather than a happy
response. Vectors with `requiresTokenVariant`
print an explicit `SKIP` when their token variant is not supplied
(`--token-no-logs` or `--token-no-new-scopes`). Each request has a bounded
timeout, and requests/streams are destroyed after completion.

The body-limit vector declares `content-length: 16777217` and is sent
headers-only so the server's immediate `413 RESOURCE_EXHAUSTED` response is
checked without transferring a body.

## Actual v1 behavior encoded here

- Responses carry `x-deployer-runtime-version: 1` and `x-request-id`.
- The server ignores the request `x-deployer-runtime-version` header; there is
  no `426` or `FAILED_PRECONDITION` negotiation failure. `meta.info` reports
  `protocolVersion`, `minProtocolVersion`, `maxProtocolVersion`, and
  `features` in the fixed order `identity`, `discovery`, `config`, `flags`,
  `logs`, `metrics`, `jobs`.
- Error taxonomy is the real one: `NOT_FOUND` 404, `BAD_REQUEST` 400,
  `CONFLICT` 409, `UNAUTHORIZED` 401, `FORBIDDEN` 403, `FAILED_DEPENDENCY`
  declared 424 (wire fallback 400 if raised), `BAD_GATEWAY` 502,
  `UNAUTHENTICATED` 401, `RESOURCE_EXHAUSTED`/`PAYLOAD_TOO_LARGE` 413,
  `WORKLOAD_TOKEN_SECRET_UNAVAILABLE`/`INTERNAL_SERVER_ERROR` 500.
- Missing or malformed bearer headers return `401 UNAUTHENTICATED` with
  `Missing or malformed bearer token`; invalid tokens return `401
  UNAUTHENTICATED` with `A valid workload token is required.`; wrong scope
  returns the typed oRPC `403 FORBIDDEN` body for `discovery`, `config.read`,
  `flags.read`, `jobs.read`, `jobs.run`, `logs.read` and `metrics.read`.
- `config.get` returns the token deployment's non-secret snapshot; secret
  variables have `secret: true` and `value: null`. `flags.evaluate` accepts
  optional `keys` (comma-separated, max 1000 characters) and `subjectId`
  (1..256 characters). `jobs.list` returns schedule definitions;
  `jobs.listRuns` bounds `limit` to integer `1..200` (default `50`) and `id` to
  a non-empty string.
- `jobs.enqueue` (`POST /api/v1/jobs`, scope `jobs.run`) accepts a strict JSON
  object: `command` 1..1024 trimmed characters, optional JSON object `payload`
  (default `{}`, serialized at most 16 KiB), optional `idempotencyKey`
  1..200 characters, optional integer `timeoutSeconds` 1..3600 (default 60,
  TTL 120; TTL is timeout + 60 seconds grace). It persists a `queued` row and
  returns that row (200), or the existing row on a duplicate
  `(serviceId, idempotencyKey)` without re-running. Invalid bodies return 400
  `BAD_REQUEST`. Uploading a body over 16 MiB uses the transport 413 responses.
  A service may hold at most 100 active (`queued` + `running`) jobs; over quota
  returns 409 `CONFLICT`. `jobs.get` (`GET /api/v1/jobs/{id}`, scope
  `jobs.run`) returns the row or 404 `NOT_FOUND` for an unknown id or another
  service's job. Execution is asynchronous: the worker resolves the service's
  deployed image and runtime environment (build-scoped keys stripped), runs a
  fresh one-shot container with the bounded timeout, and records `status`
  (`queued`/`running`/`succeeded`/`failed`/`cancelled`/`expired`), `result`
  (`{exitCode, containerId, durationMs}` or null) and a bounded redacted
  `error`; env values and captured logs never cross the wire. Poll `jobs.get`
  until terminal; a queued/running row past `expiresAt` settles `expired` by
  the TTL reaper. Schedule create/edit/pause/run writes remain absent.
- The config/flags/jobs handlers call the project/runtime owner through the
  node agent's gateway. Owner `UNAUTHORIZED` maps to 401 `UNAUTHORIZED`, owner
  `FORBIDDEN` is preserved as 403 `FORBIDDEN`, and standard owner errors keep
  their category; owner timeout/unreachable/unavailable maps to 502
  `BAD_GATEWAY` with fixed safe messages (no owner detail or token echoed).
- Query validation failures return `400 BAD_REQUEST`. `logs.query` bounds
  `limit` to integer `1..2000` (default `300`), `logs.stream` bounds `tail` to
  integer `0..2000` (default `200`); both accept an optional `since` date.
- SSE uses initial/heartbeat comment blocks (`: \n\n`), data frames
  `data: <json>\n\n`, normal end `event: close\n\n`, and mid-stream failure
  `event: error\ndata: <ORPCError JSON>\n\n`. There is no `event: message`
  line on data frames.
- The request body limit is 16 MiB (`16777216` bytes).

## Not encoded (unimplemented roadmap features)

The vectors intentionally do not claim procedures, errors, or features the
server does not implement: no `/v2` or extra procedures; no job schedule
create/edit/pause/manual-run/trigger endpoints on the runtime socket and no job
cancel/delete endpoint; no config or feature-flag write/CRUD endpoints on the
runtime socket (the runtime owns flag storage and writes, and the BFF screen API
delegates to it); no
`level` filter on logs; no cursor/pagination/resume, `Last-Event-ID`, event
`id`/`retry` emission, or `level` query param; no rate-limit `429`/`503`/
`Retry-After`; no `DEADLINE_EXCEEDED` or server deadline; idempotency keys
exist only on `jobs.enqueue` (no generic header or other procedure); no
`FAILED_PRECONDITION`/`426` version rejection; no `204` responses; and no
`INVALID_ARGUMENT`/`PERMISSION_DENIED`/`UNAVAILABLE`/`ABORTED`/`INTERNAL`
taxonomy codes (only the actual codes above are used).
