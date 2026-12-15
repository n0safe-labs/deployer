# Deployer Runtime Protocol v1 (normative)

Status: **frozen v1** (2026-12-15). Applies to the local runtime API served by
the node agent on a Unix domain socket to deployed workloads. The generated
machine-readable artifacts live in [`protocol/`](../../protocol):

- `protocol/openapi.json` — OpenAPI **3.1.0** generated from
  `runtimeMetaContract`, `runtimeDiscoveryContract` and `runtimeLogsContract`;
- `protocol/schema/*.json` — JSON Schema draft 2020-12 bundle plus
  `manifest.json`;
- `protocol/vectors/*.json` — language-neutral conformance vectors.

The protocol version is **1**. It is independent of SDK and package semver.

## 1. Transport

- Transport is **HTTP/1.1 over a Unix domain socket**. The app door default is
  `/run/deployer-runtime/runtime.sock` (own volume/directory, mode `0660`).
- The socket is local only. There is no TCP fallback, no HTTP proxy, no
  redirect following and no cookie jar. Windows named pipes are not part of v1.
- Keep the socket path short (typical UDS limits: ~104 bytes on macOS, ~108 on
  Linux); a bind failure reports the exact OS error.
- One server may be bound per socket path. A stale socket file is removed only
  after probing that nothing live answers; a live socket is never stolen.
- Surface layout:
    - `/api/...` — the runtime API (all procedures under `/api/v1/...`);
    - `/openapi.json` — checked-in/generated OpenAPI document (auth-free, no
      version header required);
    - `/health` — liveness (`{ status: "ok", state, pid, startedAt, inFlight }`),
      auth-free and version-header-free;
    - anything outside `/api` is `404 NOT_FOUND` JSON error envelope.
- Request handling order:
    1. resolve/echo request id and set common response headers (`X-Request-Id`,
       `X-Deployer-Runtime-Version: 1`);
    2. serve `/health` and `/openapi.json` without auth/version checks;
    3. require the `/api` mount prefix (otherwise `404 NOT_FOUND`);
    4. declared `Content-Length` body-limit pre-check (`413 RESOURCE_EXHAUSTED`,
       `connection: close`);
    5. runtime protocol version check (`426 FAILED_PRECONDITION`);
    6. parse `Authorization: Bearer` (`401 UNAUTHENTICATED` if absent/malformed);
    7. verify the workload token (`401 UNAUTHENTICATED`, or `503` if credential
       verification itself is unavailable);
    8. authorize required scope (`403 PERMISSION_DENIED`) and check advertised
       feature (`412 FAILED_PRECONDITION`);
    9. parse deadline header, enforce idempotency/deadline, invoke handler;
    10. stream/encode response or canonical error envelope.

    When a request fails both scope and feature checks, either `403` or `412` is
    acceptable; callers must handle both refusals. Version refusal (`426`) always
    precedes bearer/auth (`401`) and routing (`404`), so an old/new client never
    receives a misleading `401`/`404`.

### 1.1 Socket errors

Clients must map OS socket errors to typed failures and never guess success:

| Condition                                 | OS error                                                                                      | Required behavior                                                                                                                                                                                                                                                                                    |
| ----------------------------------------- | --------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Runtime socket absent                     | `ENOENT`                                                                                      | Typed network error with `errno: "ENOENT"` (SDK: `PlatformAbsentError` when the env var is unset; otherwise socket unavailable). No fake no-op.                                                                                                                                                      |
| Socket exists but no listener / stale     | `ECONNREFUSED`                                                                                | Typed network error `errno: "ECONNREFUSED"`; reads may retry with bounded backoff; streams reconnect by cursor.                                                                                                                                                                                      |
| Permission denied on socket/dir           | `EACCES`                                                                                      | Typed network error `errno: "EACCES"`; fail loudly; never fall back to another socket or TCP.                                                                                                                                                                                                        |
| Peer closed while writing                 | `EPIPE` (some runtimes report `ECONNRESET`/socket hang up for the same peer-closed condition) | Typed network error; stop writing; for mutations do not retry without `Idempotency-Key`.                                                                                                                                                                                                             |
| Half-close (peer sends FIN on write side) | none                                                                                          | A client may half-close its write side after sending a complete request; a server MUST still send the response. A client MUST treat a clean server half-close/EOF after a complete SSE `close` frame or response as normal end, not as a failure; a partial/truncated response is a transport error. |

Connection errors are never protocol errors and must not be reported as a
successful empty response.

## 2. Headers, request id and version negotiation

### 2.1 Common headers

Request headers:

| Header                       | Required                                        | Meaning                                                                                    |
| ---------------------------- | ----------------------------------------------- | ------------------------------------------------------------------------------------------ |
| `X-Deployer-Runtime-Version` | **yes** on every `/api/...` request             | Integer major version; v1 sends `1`.                                                       |
| `Authorization`              | yes on every `/api/...` request                 | `Bearer <opaque token>` (scheme case-insensitive, one or more spaces, no trailing tokens). |
| `X-Request-Id`               | optional                                        | 1–200 chars of `[A-Za-z0-9._:-]`; echoed when safe, otherwise server mints a UUID.         |
| `X-Deployer-Timeout-Ms`      | optional                                        | Positive decimal integer request deadline; server caps at 30 000 ms by default.            |
| `Idempotency-Key`            | optional on reads; required to retry a mutation | Opaque non-empty mutation key.                                                             |
| `Last-Event-ID`              | optional on SSE                                 | Opaque durable cursor to resume after; `after` query wins if both are present.             |
| `Accept`                     | optional                                        | `application/json` for unary, `text/event-stream` for streams.                             |

Response headers are always sent on every response, including errors:

- `X-Request-Id: <resolved id>` — matches the id in a JSON error body;
- `X-Deployer-Runtime-Version: 1` — the version the server speaks.

`/health` and `/openapi.json` do not require the request version header but
still carry both response headers.

### 2.2 Version refusal (426)

The server accepts `X-Deployer-Runtime-Version` values in
`[minVersion, maxVersion]` (v1: `1..1`). Missing, empty, non-numeric or
out-of-range values answer **HTTP 426** with `Content-Type: application/json`
and body:

```json
{
    "code": "FAILED_PRECONDITION",
    "message": "Missing required x-deployer-runtime-version header",
    "requestId": "req_...",
    "minVersion": 1,
    "maxVersion": 1,
    "actualVersion": "2"
}
```

- `code` is `FAILED_PRECONDITION`; `minVersion`/`maxVersion` and `requestId`
  are required in the 426 body.
- `actualVersion` is present when a non-empty header was supplied, as the raw
  header string (e.g. `"2"`, `"0"`, `"abc"`); it is omitted when the header is
  missing/empty.
- Response headers MUST include `x-deployer-runtime-version-min` and
  `x-deployer-runtime-version-max` with the supported range (`1` in v1).
- Version mismatch is **never** answered with `404`.

### 2.3 Handshake

`GET /api/v1/meta` is the handshake (authenticated, version header required):

```json
{
    "protocolVersion": 1,
    "minProtocolVersion": 1,
    "maxProtocolVersion": 1,
    "features": ["identity", "discovery", "logs"]
}
```

`features` is a server-configurable subset of `identity`, `discovery`, `logs`
(v1 feature vocabulary). `meta.info` is always callable when the request is
authenticated, even if `identity` is not advertised, so a client can discover
the feature set. The SDK calls `info()` lazily before the first non-info call,
verifies the protocol range, and refuses locally with a typed protocol error
(`kind: "protocol"`, reason `feature-unsupported` or `version-mismatch`) when
the server cannot serve the call — it does not send the refused procedure.

## 3. Authentication and scopes

- Every `/api/...` request requires `Authorization: Bearer <token>`. Missing or
  malformed headers answer `401 UNAUTHENTICATED`; a detailed token failure also
  answers `401 UNAUTHENTICATED` with an optional advisory `reason` (for example
  `WORKLOAD_TOKEN_EXPIRED`, `WORKLOAD_TOKEN_UNSUPPORTED`,
  `WORKLOAD_TOKEN_WRONG_DEPLOYMENT`, `WORKLOAD_TOKEN_WRONG_NODE`,
  `WORKLOAD_CREDENTIAL_REVOKED`, `WORKLOAD_CREDENTIAL_UNKNOWN`). Clients branch
  on `code`/status; `reason` is diagnostic and may be absent on servers that
  cannot safely disclose it.
- Workload tokens are per-workload/per-deployment credentials with claims
  including audience (`aud: "deployer-runtime"`), deployment/node binding,
  expiry and scopes. A revoked, rotated-out, expired, wrong-audience,
  wrong-node or wrong-deployment token is rejected `401 UNAUTHENTICATED`.
- The known v1 scopes are `identity`, `discovery` and `logs.read`.
- A valid token lacking the procedure's required scope answers
  `403 PERMISSION_DENIED` (the runtime wire replaces `FORBIDDEN` with
  `PERMISSION_DENIED`).
- `GET /api/v1/meta/whoami` returns the workload identity and scopes:

```json
{
    "workloadId": "api:production",
    "serviceId": "api",
    "deploymentId": "dep_1",
    "projectId": "prj_1",
    "environment": "production",
    "node": "node_a",
    "scopes": ["identity", "discovery", "logs.read"],
    "protocolVersion": 1
}
```

- No response body, error message, header, log line or SSE frame ever contains
  a bearer token, secret, environment dump or database URL. SDKs redact the
  token from any error they construct.

## 4. Features and procedure authorization

| Procedure           | Path                                    | Feature                           | Required scope       |
| ------------------- | --------------------------------------- | --------------------------------- | -------------------- |
| `meta.info`         | `GET /api/v1/meta`                      | always callable (no feature gate) | none (authenticated) |
| `meta.whoami`       | `GET /api/v1/meta/whoami`               | `identity`                        | none (authenticated) |
| `discovery.list`    | `GET /api/v1/discovery/services`        | `discovery`                       | `discovery`          |
| `discovery.resolve` | `GET /api/v1/discovery/services/{name}` | `discovery`                       | `discovery`          |
| `logs.query`        | `GET /api/v1/logs`                      | `logs`                            | `logs.read`          |
| `logs.stream`       | `GET /api/v1/logs/stream`               | `logs`                            | `logs.read`          |

If the runtime does not advertise the required feature for a procedure, the
server refuses with **412 `FAILED_PRECONDITION`** and
`details: { feature, supportedFeatures }` where `supportedFeatures` is the
`info.features` array. Clients MUST NOT retry feature refusals.

## 5. Error taxonomy and envelope

All runtime errors use one JSON envelope. Required fields: `code`, `message`.

```json
{
    "code": "PERMISSION_DENIED",
    "message": "Workload token lacks required scope: logs.read",
    "requestId": "req_...",
    "reason": "SCOPE_MISSING",
    "retryable": false,
    "retryAfterMs": 1500,
    "details": { "feature": "logs", "supportedFeatures": ["identity"] },
    "data": {
        "statusCode": 403,
        "code": "PERMISSION_DENIED",
        "message": "Workload token lacks required scope: logs.read",
        "orpcCode": "PERMISSION_DENIED"
    }
}
```

Optional fields: `requestId`, `reason`, `retryable`, `retryAfterMs`
(non-negative integer), `minVersion`, `maxVersion`, `actualVersion` (number or
string), `details` (JSON object), `data` (oRPC typed-error payload). Unknown
fields are tolerated by clients. Error bodies are caller-safe: never include
tokens, secrets, env values or database URLs.

Canonical wire `code` taxonomy (11 codes):

| Code                  | Normal status | Default retryable                           |
| --------------------- | ------------- | ------------------------------------------- |
| `INVALID_ARGUMENT`    | 400           | false                                       |
| `UNAUTHENTICATED`     | 401           | false                                       |
| `PERMISSION_DENIED`   | 403           | false                                       |
| `NOT_FOUND`           | 404           | false                                       |
| `CONFLICT`            | 409           | false                                       |
| `FAILED_PRECONDITION` | 412           | false                                       |
| `RESOURCE_EXHAUSTED`  | 429           | true (rate/quota); false for 413 body limit |
| `UNAVAILABLE`         | 503           | true                                        |
| `DEADLINE_EXCEEDED`   | 504           | false                                       |
| `INTERNAL`            | 500           | true                                        |
| `ABORTED`             | 408           | false                                       |

Specific statuses with the same code:

- **413** body limit uses `code: "RESOURCE_EXHAUSTED"` (not a separate code) and
  `connection: close` on pre-handler refusal; `retryable: false`.
- **426** version mismatch uses `code: "FAILED_PRECONDITION"` with
  `minVersion`, `maxVersion`, optional `actualVersion` and the min/max headers.
- **412** also carries unsupported-feature refusals with
  `details: { feature, supportedFeatures }`.
- **429** rate/quota refusals use `code: "RESOURCE_EXHAUSTED"` with optional
  `retryAfterMs` and `retry-after: ceil(retryAfterMs / 1000)` header.
- **408** aborted requests use `code: "ABORTED"`.

The runtime wire never emits `FORBIDDEN`; `PERMISSION_DENIED` is canonical.
Unknown internal/oRPC error codes are mapped onto this taxonomy (for example
`FORBIDDEN` → `PERMISSION_DENIED`, `TOO_MANY_REQUESTS` →
`RESOURCE_EXHAUSTED`, `INTERNAL_SERVER_ERROR` → `INTERNAL`); an unknown throw
becomes `500 INTERNAL` with a fixed message.

## 6. Body limits

- Default maximum request body: **16 MiB** (`16 * 1024 * 1024` = 16 777 216
  bytes), server-configurable.
- Declared `Content-Length` above the limit is rejected **before auth/handler**
  with `413 RESOURCE_EXHAUSTED`, JSON envelope with `requestId` and
  `reason: "body_too_large"` (reason optional), and `connection: close`. The
  body is not read.
- Streaming/chunked bodies are counted as bytes arrive; exceeding the limit
  likewise rejects `413 RESOURCE_EXHAUSTED` and closes the connection. A
  pre-handler refusal never invokes the procedure.
- Exactly the limit is accepted; limit + 1 byte is rejected.

## 7. Server-sent events (`logs.stream`)

`GET /api/v1/logs/stream` (operationId `logs.stream`) is the live log stream.
Query parameters (all optional, validated; invalid values → 400
`INVALID_ARGUMENT`):

- `level`: `info | warn | error`
- `stream`: `stdout | stderr`
- `after`: opaque cursor, 1–256 chars
- `tail`: integer 0..5000 (default 200)
- `follow`: boolean (default `true`)

Success response: `200`, `Content-Type: text/event-stream`,
`Cache-Control: no-cache`, `X-Accel-Buffering: no`, plus the common
`X-Request-Id` and `X-Deployer-Runtime-Version: 1` headers.

Framing (SSE spec; LF emitted, clients accept LF/CRLF/CR and arbitrary chunk
boundaries including multibyte UTF-8 splits):

- **Message frame** — event type is `message` (servers may write explicit
  `event: message` or omit `event:` because SSE defaults to `message`), with
  `id: <opaque durable cursor>`, `data: <runtimeLogLine JSON>` and a blank
  terminating line:

    ```
    event: message
    id: 2026-01-01T00:00:01.000Z|cid|0
    data: {"id":"2026-01-01T00:00:01.000Z|cid|0","containerId":"cid","containerName":"web","at":"2026-01-01T00:00:01.000Z","stream":"stdout","level":"info","text":"hello"}

    ```

    `data` may be split across multiple `data:` lines; clients join them with
    `\n` before JSON parsing. `id` is durable and opaque: clients MUST NOT parse
    it; its format is server-defined.

- **Normal end** — `event: close` frame followed by stream end (or a clean
  stream end with all frames complete) means the finite stream ended normally.
  A close frame may have no data or `{"reason":"end"}`.
- **Slow-consumer close** — a server that buffers a slow consumer past its cap
  may emit `event: close` with data `{"reason":"slow_consumer"}` and close.
  The client closes/reconnects from the last received id.
- **Mid-stream error** — `event: error` with `data` being a canonical error
  envelope JSON, then stream end. Errors detected before the SSE response
  starts (auth, cursor validation, feature/scope) use a normal JSON error
  response with the matching status, not a 200 stream.
- **Heartbeat/comment** — comment lines start with `:` (for example
  `: heartbeat`), followed by a blank line; default interval 15 s. `retry: <ms>`
  is an optional reconnect hint (non-negative integer milliseconds). Clients
  ignore unknown fields and comments other than heartbeat accounting.
- Clients MUST tolerate comments, `retry:` hints, multi-line `data:` and split
  chunks. Empty lines without data/event fields dispatch nothing.

Resume and cursors:

- `Last-Event-ID` request header and/or `after` query carry an opaque cursor.
  If both are supplied, **`after` wins**. Malformed cursor → `400
INVALID_ARGUMENT` (JSON error, no SSE start).
- Servers that own a **bounded retention window** (retention metadata is
  known; for example the conformance fake-agent fixture with its fixed cursor
  range) MUST return **`412 FAILED_PRECONDITION`** with
  `reason: "cursor_expired"` (JSON error, no SSE start) when a valid cursor is
  older than retention. They MUST NOT silently replay from the beginning or
  drop the gap.
- A **live-tail server without retention metadata** (the node-agent Docker
  tail) resumes from the earliest lines still available after the cursor
  timestamp, filtering out lines at or before the cursor. This is the
  documented live-tail degradation: it has no retention window metadata, so
  it cannot signal a history gap and does not replay from the beginning. It
  MUST still reject malformed cursors with `400 INVALID_ARGUMENT` and honor
  `Last-Event-ID`/`after` precedence (`after` wins).
- The server honors the cursor and resumes with lines strictly after it; a
  cursor at the end returns only a normal close/stream end.
- Client reconnect: after **45 s of silence** (no bytes/frames/comments) the
  client aborts the connection and reconnects from the last received event id
  using bounded exponential backoff with jitter (default base 250 ms, max
  2000 ms, 3 reconnect attempts). A bounded client buffer (reference defaults:
  256 events / 1 MiB) closes a slow consumer with a typed stream error
  `reason: "slow_consumer"` carrying `lastEventId`; reconnecting with that
  cursor resumes without loss.

### 7.1 Limits and degraded paths

- **Bounded-retention servers** enforce the retention contract above:
  `cursor_expired` (`412`) is a precondition refusal, not a stream reset.
  Clients must not automatically retry it or silently restart without a
  cursor; a caller that accepts a history gap may explicitly start a fresh
  stream without `after`/`Last-Event-ID`. The conformance fake agent's
  `cur_0` fixture exercises this path (`requires: "fake-agent"`).
- **Live-tail servers without retention metadata** (node-agent Docker tail)
  back the cursor with the container engine's currently available log tail:
  a valid cursor resumes from the earliest retained line after its timestamp;
  lines older than the engine's live tail may be unavailable without a
  `cursor_expired` signal. Callers needing gap-free history must use a
  bounded-retention server/store; the wire still rejects malformed cursors
  (`400 INVALID_ARGUMENT`) and never silently restarts from the beginning.
- Stream buffering reflects the client buffer and server slow-consumer close
  limits in section 7; long-lived live tails may disconnect and be resumed by
  cursor rather than buffering unbounded history.

## 8. Pagination

List procedures that adopt cursor pagination use:

- Query: `limit` integer `1..100` (server default when omitted) and opaque
  `cursor`.
- Response: `{"items": [...], "nextCursor": "<opaque cursor>" | null}`.
  `nextCursor` is `null` on the final page.
- Invalid/malformed cursor → `400 INVALID_ARGUMENT`.
- Repeating the same cursor with the same limit is idempotent: the same items
  and `nextCursor` are returned; no duplicates or skips.
- Clients treat cursors as opaque and pass `nextCursor` unchanged; a repeated
  `nextCursor` loop is a protocol error on the server.

## 9. Idempotency

- Mutations may carry `Idempotency-Key: <opaque non-empty key>`.
- Within the server's bounded retention window, the same key + **byte-identical
  request body** returns the original result (same status and body) without
  re-executing the mutation.
- The same key with a different body → `409 CONFLICT` (do not re-execute).
- Retention is bounded (server-defined window and/or entry cap); after expiry
  the key is treated as new.
- Mutations must not be retried by an SDK unless the caller supplied an
  explicit `Idempotency-Key`. Keys are opaque; reference helpers generate e.g.
  `idem_<uuid>`.
- A replay does not consume another side effect; the conflict response never
  contains the original request body.

## 10. Deadlines and timeouts

- Request header `X-Deployer-Timeout-Ms`: positive decimal integer
  (`^[1-9][0-9]*$` semantically; leading-zero digits are parsed as a decimal
  integer); malformed, zero or negative → `400 INVALID_ARGUMENT`.
- Absent uses the server default cap (30 000 ms by default); values above the
  cap are clamped to the cap.
- When the handler has not produced a response before the deadline, the server
  answers `504 DEADLINE_EXCEEDED` (`retryable: false`), closing the connection
  if headers were not yet sent.
- A client-side per-call timeout produces the same code/kind classification
  (`DEADLINE_EXCEEDED`, kind `timeout`, retryable false) locally; a caller
  abort produces an abort error (not a retryable timeout). Ambiguous mutation
  timeouts return `DEADLINE_EXCEEDED` with `retryable: false`; callers read
  state or use idempotency keys instead of blindly retrying.

## 11. Retries (SDK policy)

- Reads: at most **3 total attempts** (initial + 2 retries), bounded exponential
  backoff with jitter, base 250 ms, cap 2000 ms. Retry only on network errors,
  client timeouts, `DEADLINE_EXCEEDED`, `UNAVAILABLE`, and `RESOURCE_EXHAUSTED`
  (rate limit; honor `retryAfterMs`). Never retry `INVALID_ARGUMENT`,
  `PERMISSION_DENIED`, `NOT_FOUND`, `FAILED_PRECONDITION` or aborts.
- Mutations: never automatic; retry only with an explicit `Idempotency-Key`.
  Without one, the SDK refuses mutation retries before the first attempt.
- Streams: reconnect by cursor (section 7), never replay a mutation.

## 12. Additive compatibility

- Protocol major stays `1` for additive changes: new optional fields in
  requests/responses/errors, new optional query parameters, new SSE event
  fields/comments, new features advertised via `info.features`, new procedures
  under `/api/v1/...`.
- Clients MUST tolerate unknown JSON fields, unknown error `details`/`data`
  keys, unknown features (ignore them) and unknown SSE fields/events.
- Servers MUST ignore unknown optional headers and additive request fields
  where input validation permits; unknown query params should be ignored or
  rejected with `INVALID_ARGUMENT` as documented by the contract.
- Removing/renaming fields, changing field types/status mappings, changing
  auth scope semantics or changing required request structure requires a new
  major protocol (`/api/v2`, header `2`, new spec directory `runtime-v2`); v1
  paths and header value remain `1` until then.
- Deprecations are announced in the spec and kept for at least one minor
  protocol version (target six months).

## 13. Raw protocol examples

```bash
SOCK=/run/deployer-runtime/runtime.sock
TOKEN="$DEPLOYER_RUNTIME_TOKEN"

# handshake
curl --silent --show-error --unix-socket "$SOCK" \
  -H "Authorization: Bearer $TOKEN" \
  -H "X-Deployer-Runtime-Version: 1" \
  http://deployer/api/v1/meta

# whoami
curl --silent --show-error --unix-socket "$SOCK" \
  -H "Authorization: Bearer $TOKEN" \
  -H "X-Deployer-Runtime-Version: 1" \
  http://deployer/api/v1/meta/whoami

# version refusal (426, min/max headers, JSON body)
curl -i --unix-socket "$SOCK" \
  -H "Authorization: Bearer $TOKEN" \
  -H "X-Deployer-Runtime-Version: 2" \
  http://deployer/api/v1/meta

# log stream, finite replay, resume from an opaque cursor
curl -N --silent --show-error --unix-socket "$SOCK" \
  -H "Authorization: Bearer $TOKEN" \
  -H "Accept: text/event-stream" \
  -H "X-Deployer-Runtime-Version: 1" \
  -H "Last-Event-ID: $CURSOR" \
  "http://deployer/api/v1/logs/stream?after=$CURSOR&follow=false"

# liveness / spec (no version header or auth)
curl --silent --show-error --unix-socket "$SOCK" http://deployer/health
curl --silent --show-error --unix-socket "$SOCK" http://deployer/openapi.json
```

Raw `node:http` uses `request({ socketPath, path, method, headers })`; set
`content-length` for request bodies and read the response stream incrementally.

## 14. Conformance vectors

### 14.1 Files and schema

`protocol/vectors/*.json`: one strict JSON object per file, sorted by filename.
Unknown schema fields, unknown categories, duplicate names or malformed values
are validation failures (typed `invalid-vector-schema`). Every vector:

```json
{
    "name": "unique-string",
    "category": "unary",
    "request": {
        "method": "GET",
        "path": "/api/v1/...",
        "headers": { "lower-case-name": "value" },
        "body": null,
        "socket": "live"
    },
    "expect": {
        "status": 200,
        "headers": { "content-type": "application/json" },
        "json": { "ok": true },
        "bodyContains": "string",
        "errorCode": "NOT_FOUND",
        "sse": {
            "frames": [{ "event": "message", "id": "cur_1", "data": {} }],
            "minComments": 0
        }
    },
    "requires": "live-socket"
}
```

- `category`: one of `unary`, `error`, `auth`, `version`, `pagination`,
  `idempotency`, `unicode`, `body-limit`, `sse`, `rate-limit`, `deadline`,
  `socket`. All 12 categories exist and all 11 taxonomy codes are represented.
- `request.method`: uppercase HTTP method. `request.path`: starts `/api/v1/`.
- `request.headers`: lower-case names, string values.
- `request.body`: omitted/`null`, a literal UTF-8 string, or
  `{"repeat": {"char": "a", "bytes": 1048576}}`. `repeat.bytes` is the exact
  UTF-8 byte count and must be divisible by the UTF-8 byte length of `char`
  (ASCII `char` is one byte). Large bodies use `repeat`, never megabytes of
  literal JSON.
- `request.socket`: optional, default `"live"`. Values: `"live"` (target
  socket), `"missing"` (fresh temp path that does not exist — ENOENT),
  `"refused"` (fresh temp stale Unix socket — ECONNREFUSED), `"half-close"`
  (client half-closes write after sending request; server must still answer).
- `requires`: optional, default `"live-socket"`:
    - `"live-socket"` — needs a reachable Unix socket target; if unreachable the
      vector is `unavailable` (never pass), CLI exit 2.
    - `"fake-agent"` — depends on the reference fake agent's conformance fixture
      routes, built-in tokens and/or deterministic fixtures. When running
      against an external `--socket`/`--server` target the vector is `skip`
      (`reason: "requires-fake-agent"`), CLI exit 2. `--fake-agent` runs it.
    - `"none"` — no live agent required (client-side socket failure modes such
      as `missing`/`refused`).

### 14.2 Matching semantics

- **status**: exact integer equality. `0` is the explicit sentinel for an
  expected transport-level failure with no HTTP response; if a response
  arrives or no transport error occurs, it fails.
- **headers**: subset match. Names are matched case-insensitively (vector names
  are lower-case). Expected string matches actual value exactly
  (case-sensitive, HTTP parser-trimmed), or as a prefix when the expected
  string ends with `*` (the `*` is not part of the prefix). Missing headers
  fail.
- **json**: recursive subset match of parsed JSON. Objects: every expected key
  must exist and match recursively; extra actual keys are allowed. Arrays:
  exact length and order, each element matching recursively. Primitives:
  strict equality (`Object.is`). Strings are compared by Unicode code points
  (emoji, accents, NUL `\u0000` are exact; NUL MUST be escaped as `\u0000` in
  JSON text, never sent as a raw NUL byte inside a JSON string).
- **bodyContains**: exact substring over the response body decoded as UTF-8.
- **errorCode**: for an HTTP response, parsed JSON top-level `code` must equal
  the expected string exactly. For a transport failure (with `status: 0` or no
  HTTP response), it names the expected OS/runtime error code; expected
  `EPIPE` also matches `ECONNRESET`/socket-hang-up because runtimes report
  peer-closed-before-response differently.
- **sse**: parse the response per section 7. `frames` is an exact ordered list
  (same length): `event` must match (omitted `event:` parses as `message`);
  if expected `id` is present it must equal actual `id`; if expected `data` is
  present it must recursively subset-match parsed JSON `data` (full exact data
  also matches). `minComments` requires at least that many comment lines.
  Response headers are checked by `headers` as usual (`content-type:
text/event-stream`).
- **body** omitted/`null`: no request body. If a string body is non-empty the
  runner sends `content-length` (UTF-8 bytes) unless the vector explicitly sets
  it or `transfer-encoding`.

### 14.3 Runner CLI

`packages/contracts/runtime-protocol/scripts/conformance.ts` (run with
`bun --bun`, or `bun run conformance` in the package):

```bash
bun --bun scripts/conformance.ts --vectors protocol/vectors --fake-agent --json
bun --bun scripts/conformance.ts --socket /path/to/runtime.sock --filter error
bun --bun scripts/conformance.ts --server "node fake-agent.js" --json
```

Flags:

- `--vectors <dir>` — vector directory (default repo `protocol/vectors`);
- `--socket <path>` — existing server socket;
- `--fake-agent` — start the in-process reference fake agent on a temp socket
  (bind failures return typed `fake-agent-unavailable` / `unavailable` with the
  exact reason, never pass);
- `--server <command>` — spawn a server command whose stdout prints exactly
  `READY <socket>` (within 15 s); the runner uses that socket and kills the
  server process/group on exit. Failure to start/print READY → typed
  `server-start-failed`/`server-start-timeout`, exit 2; stderr tail is included
  in the reason;
- `--filter <category>` — run only one category (unknown category → exit 2);
- `--json` — print the machine-readable report (status, exitCode, target,
  summary, per-vector results, optional typed error).

Exit codes: `0` every selected vector passed; `1` at least one assertion
failure; `2` configuration error, invalid vectors, unavailable target/socket,
or any skipped/unavailable vector ("skip-when-unavailable" is never treated as
pass). Per-vector statuses are `pass | fail | skip | unavailable`, each
non-pass with a typed `reason: { code, message, details? }`. Missing
socket/target yields per-vector `unavailable` (`socket-unavailable` or
`fake-agent-unavailable`), never `pass`. Vector schema validation errors are
typed `invalid-vector-schema` with issue file/path/message list and exit 2.

### 14.4 Reference fake agent fixtures

`packages/contracts/runtime-protocol/src/fake-agent.ts` binds a real
`node:http` server on a temp Unix socket and enforces v1 transport rules on
every `/api/...` request (version 426 with min/max headers, bearer auth 401
with `test-token` as a valid conformance token, body limit 413, canonical error
envelope, request id). Routes:

- Real protocol shapes: `GET /api/v1/meta`, `GET /api/v1/meta/whoami`,
  `GET /api/v1/discovery/services`, `GET /api/v1/discovery/services/{name}`,
  `GET /api/v1/logs`, `GET /api/v1/logs/stream` (bounded-retention fixture:
  log lines `cur_1`..`cur_4`, opaque cursor `cur_<n>`, malformed → 400,
  valid `cur_0` older than retention → 412 `cursor_expired`). Feature set
  configurable at start (default all three);
  a call for an unadvertised feature answers 412 with `details`.
- Conformance fixtures under `/api/v1/conformance/...`: `unary`,
  `empty-body`, `no-content`, `length`, `echo`, `items` (pagination),
  `idempotent` (pre-seeded key `idem-seed` so replay/conflict are standalone),
  `errors/{CODE}` for all 11 taxonomy codes, `rate-limit`, `slow?delayMs=`
  (deadline), `socket/close-early` (peer close), and `sse/{basic,split-chunks,
crlf,multiline-data,comments,retry,heartbeat,resume,slow-consumer,error}`.
- Built-in token fixtures: `test-token`/`tok_valid` (all scopes),
  `tok_limited` (identity only → missing-scope 403), `tok_expired`,
  `tok_wrong_audience`, `tok_wrong_deployment`, `tok_wrong_node`,
  `tok_revoked` (401 with advisory verifier reason codes). Never log or echo
  tokens.

The conformance runner is independent of `@deployer/runtime-sdk`; the SDK's
vector testing utilities consume the same files and schema.

## 15. Drift gate

`packages/contracts/runtime-protocol/scripts/check-drift.ts` regenerates
`protocol/openapi.json` and `protocol/schema/*.json` in memory from the
contracts and compares byte-for-byte with the checked-in files (deterministic
sorted-key JSON, 2-space indent, trailing newline). It also checks that every
OpenAPI path starts `/api/v1/`, that every required vector category exists,
that every taxonomy code is represented in vectors, and that vectors validate
against the strict schema. Any mismatch exits 1 with file/line/name details.
`scripts/generate.ts` rewrites the artifacts deterministically.
