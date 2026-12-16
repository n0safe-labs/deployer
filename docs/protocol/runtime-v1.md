# Deployer Runtime Protocol v1 (normative)

Status: **frozen v1** (2026-12-15). Applies to the local runtime API served by
the node agent on a Unix domain socket to deployed workloads. The generated
machine-readable artifacts live in [`protocol/`](../../protocol):

- `protocol/openapi.json` — OpenAPI **3.1.0** generated from
  `runtimeMetaContract`, `runtimeDiscoveryContract`, `runtimeLogsContract`,
  `runtimeMetricsContract`, `runtimeUsageContract`, `runtimeHealthContract`,
  `runtimeConfigContract`, `runtimeFlagsContract`, `runtimeStorageContract`,
  `runtimeDatabasesContract`, `runtimeSecretsContract`,
  `runtimeProcessesContract`, `runtimeJobsContract`,
  `runtimeSchedulesContract`, `runtimeEventsContract`, `runtimePeerContract`
  and `runtimeAccessLogRouterContract`;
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
| `X-Deployer-Subject-Id`      | optional on flag snapshots/watches              | Opaque rollout subject id (`x-deployer-subject-id`); never echoed in logs or errors.       |
| `traceparent`                | optional                                        | W3C trace context forwarded diagnostically to domain apps; no protocol semantics.          |

Domain app calls under `/app/v1/...` (internal node-agent to domain-service
calls, outside the `/api/v1` runtime surface) carry
`X-Deployer-Workload-Assertion: <payload>.<signature>` (HMAC-SHA256 delegation
claim, 60 s default TTL, 120 s max) instead of a workload bearer token. The
peer/access-log domain routes `/app/v1/runtime/peer/assertion`,
`/app/v1/runtime/peer/verify` and `/app/v1/runtime/access-log` require the
delegated audience `runtime` and workload scope `identity`; the runtime domain
verifies signature, audience, expiry, request/trace binding and tenant/service
ownership before serving the request.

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
    "features": ["identity", "discovery", "config", "flags", "logs"]
}
```

`features` is a server-configurable subset of `identity`, `discovery`,
`config`, `flags`, `logs`, `metrics`, `usage`, `health`, `storage`, `database`,
`secrets`, `processes`, `jobs`, `schedules`, `events`, `auth` and `access_log`
(v1 served-feature vocabulary; legacy clients ignore unknown features). The
database procedures use the singular feature name `database`.
`meta.info` is always callable when the request is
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
- The known v1 scope catalogue (30 scopes) is `identity`, `discovery`,
  `config.read`, `flags.read`, `logs.read`, `logs.write`, `metrics.read`,
  `usage.read`, `health.read`, `health.report`, `storage.read`, `storage.write`,
  `database.read`, `database.write`, `secrets.metadata`, `secrets.read`,
  `secrets.write`, `secrets.rotate`, `processes.read`, `processes.write`,
  `processes.exec`, `jobs.read`, `jobs.write`, `schedules.read`,
  `schedules.manage`, `events.read`, `events.publish`, `auth.peer`,
  `auth.verify` and `access_log.read`.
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

`whoami` may also carry additive optional `organizationId` and `environmentId`
UUIDs when the credential binds them; older clients tolerate their absence.

- No response body, error message, header, log line or SSE frame ever contains
  a bearer token, secret, environment dump or database URL. SDKs redact the
  token from any error they construct.

## 4. Features and procedure authorization

| Procedure                     | Path                                              | Feature                           | Required scope       |
| ----------------------------- | ------------------------------------------------- | --------------------------------- | -------------------- |
| `meta.info`                   | `GET /api/v1/meta`                                | always callable (no feature gate) | none (authenticated) |
| `meta.whoami`                 | `GET /api/v1/meta/whoami`                         | `identity`                        | none (authenticated) |
| `meta.deployment`             | `GET /api/v1/meta/deployment`                     | `identity`                        | `identity`           |
| `discovery.list`              | `GET /api/v1/discovery/services`                  | `discovery`                       | `discovery`          |
| `discovery.resolve`           | `GET /api/v1/discovery/services/{name}`           | `discovery`                       | `discovery`          |
| `discovery.wait`              | `GET /api/v1/discovery/services/{name}/wait`      | `discovery`                       | `discovery`          |
| `logs.query`                  | `GET /api/v1/logs`                                | `logs`                            | `logs.read`          |
| `logs.stream`                 | `GET /api/v1/logs/stream`                         | `logs`                            | `logs.read`          |
| `logs.emit`                   | `POST /api/v1/logs/emit`                          | `logs`                            | `logs.write`         |
| `logs.history`                | `GET /api/v1/logs/history`                        | `logs`                            | `logs.read`          |
| `logs.historyStream`          | `GET /api/v1/logs/history/stream`                 | `logs`                            | `logs.read`          |
| `metrics.catalog`             | `GET /api/v1/metrics`                             | `metrics`                         | `metrics.read`       |
| `metrics.series`              | `GET /api/v1/metrics/series`                      | `metrics`                         | `metrics.read`       |
| `metrics.scrape`              | `GET /api/v1/metrics/scrape`                      | `metrics`                         | `metrics.read`       |
| `usage.get`                   | `GET /api/v1/usage`                               | `usage`                           | `usage.read`         |
| `health.get`                  | `GET /api/v1/health`                              | `health`                          | `health.read`        |
| `health.report`               | `POST /api/v1/health/report`                      | `health`                          | `health.report`      |
| `config.get`                  | `GET /api/v1/config`                              | `config`                          | `config.read`        |
| `config.watch`                | `GET /api/v1/config/watch`                        | `config`                          | `config.read`        |
| `flags.snapshot`              | `GET /api/v1/flags`                               | `flags`                           | `flags.read`         |
| `flags.evaluate`              | `POST /api/v1/flags/evaluate`                     | `flags`                           | `flags.read`         |
| `flags.watch`                 | `GET /api/v1/flags/watch`                         | `flags`                           | `flags.read`         |
| `storage.volumes`             | `GET /api/v1/storage/volumes`                     | `storage`                         | `storage.read`       |
| `storage.presignGet`          | `POST /api/v1/storage/presign/get`                | `storage`                         | `storage.read`       |
| `storage.presignPut`          | `POST /api/v1/storage/presign/put`                | `storage`                         | `storage.write`      |
| `storage.credentialRedeem`    | `POST /api/v1/storage/credentials/redeem`         | `storage`                         | `storage.write`      |
| `databases.list`              | `GET /api/v1/databases`                           | `database`                        | `database.read`      |
| `databases.connectionHelper`  | `GET /api/v1/databases/connection-helper`         | `database`                        | `database.read`      |
| `databases.rotateCredentials` | `POST /api/v1/databases/rotate-credentials`       | `database`                        | `database.write`     |
| `databases.branches.list`     | `GET /api/v1/databases/branches`                  | `database`                        | `database.read`      |
| `databases.branches.create`   | `POST /api/v1/databases/branches`                 | `database`                        | `database.write`     |
| `databases.branches.delete`   | `DELETE /api/v1/databases/branches/{branchId}`    | `database`                        | `database.write`     |
| `secrets.list`                | `GET /api/v1/secrets`                             | `secrets`                         | `secrets.metadata`   |
| `secrets.read`                | `POST /api/v1/secrets/read`                       | `secrets`                         | `secrets.read`       |
| `secrets.rotate`              | `POST /api/v1/secrets/rotate`                     | `secrets`                         | `secrets.rotate`     |
| `processes.list`              | `GET /api/v1/processes`                           | `processes`                       | `processes.read`     |
| `processes.get`               | `GET /api/v1/processes/{processId}`               | `processes`                       | `processes.read`     |
| `processes.create`            | `POST /api/v1/processes`                          | `processes`                       | `processes.write`    |
| `processes.stop`              | `POST /api/v1/processes/{processId}/stop`         | `processes`                       | `processes.write`    |
| `processes.restart`           | `POST /api/v1/processes/{processId}/restart`      | `processes`                       | `processes.write`    |
| `processes.logs`              | `GET /api/v1/processes/{processId}/logs`          | `processes`                       | `processes.read`     |
| `processes.exec`              | `POST /api/v1/processes/exec`                     | `processes`                       | `processes.exec`     |
| `processes.tasks.run`         | `POST /api/v1/processes/tasks`                    | `processes`                       | `processes.write`    |
| `processes.tasks.get`         | `GET /api/v1/processes/tasks/{taskId}`            | `processes`                       | `processes.read`     |
| `jobs.list`                   | `GET /api/v1/jobs`                                | `jobs`                            | `jobs.read`          |
| `jobs.get`                    | `GET /api/v1/jobs/{jobId}`                        | `jobs`                            | `jobs.read`          |
| `jobs.create`                 | `POST /api/v1/jobs`                               | `jobs`                            | `jobs.write`         |
| `jobs.await`                  | `POST /api/v1/jobs/{jobId}/await`                 | `jobs`                            | `jobs.read`          |
| `jobs.cancel`                 | `DELETE /api/v1/jobs/{jobId}`                     | `jobs`                            | `jobs.write`         |
| `schedules.list`              | `GET /api/v1/schedules`                           | `schedules`                       | `schedules.read`     |
| `schedules.get`               | `GET /api/v1/schedules/{scheduleId}`              | `schedules`                       | `schedules.read`     |
| `schedules.create`            | `POST /api/v1/schedules`                          | `schedules`                       | `schedules.manage`   |
| `schedules.update`            | `POST /api/v1/schedules/{scheduleId}/update`      | `schedules`                       | `schedules.manage`   |
| `schedules.delete`            | `DELETE /api/v1/schedules/{scheduleId}`           | `schedules`                       | `schedules.manage`   |
| `schedules.pause`             | `POST /api/v1/schedules/{scheduleId}/pause`       | `schedules`                       | `schedules.manage`   |
| `schedules.resume`            | `POST /api/v1/schedules/{scheduleId}/resume`      | `schedules`                       | `schedules.manage`   |
| `schedules.runNow`            | `POST /api/v1/schedules/{scheduleId}/run-now`     | `schedules`                       | `schedules.manage`   |
| `schedules.runs`              | `GET /api/v1/schedules/{scheduleId}/runs`         | `schedules`                       | `schedules.read`     |
| `schedules.getRun`            | `GET /api/v1/schedules/{scheduleId}/runs/{runId}` | `schedules`                       | `schedules.read`     |
| `events.publish`              | `POST /api/v1/events`                             | `events`                          | `events.publish`     |
| `events.lifecycle`            | `GET /api/v1/events/lifecycle`                    | `events`                          | `events.read`        |
| `auth.peerAssertion`          | `POST /api/v1/auth/peer-assertion`                | `auth`                            | `auth.peer`          |
| `auth.peerVerify`             | `POST /api/v1/auth/peer/verify`                   | `auth`                            | `auth.verify`        |
| `accessLog.query`             | `GET /api/v1/access-log`                          | `access_log`                      | `access_log.read`    |

If the runtime does not advertise the required feature for a procedure, the
server refuses with **412 `FAILED_PRECONDITION`** and
`details: { feature, supportedFeatures }` where `supportedFeatures` is the
`info.features` array. Clients MUST NOT retry feature refusals.

The shared registry (`runtimeProcedureRegistry`) also records `stream: true`
for `logs.stream`, `logs.historyStream`, `config.watch`, `flags.watch`,
`processes.logs` and `events.lifecycle`, and `mutation: true` for
`flags.evaluate`, `logs.emit`, `health.report`, the POST/DELETE procedures under
`storage`, `databases`, `secrets`, `processes`, `jobs`, `schedules`,
`events.publish`, `auth.peerAssertion` and `auth.peerVerify` (with `jobs.await`
read-scoped/non-mutating). Mutating POST
procedures accept `Idempotency-Key`: the same key with a byte-identical body
replays the original result, and the same key with a different body answers
`409 CONFLICT` (`reason: "idempotency_conflict"`); mutations are audited
server-side. Requests over the procedure or body limits answer `413
RESOURCE_EXHAUSTED` (`reason: "payload_too_large"`), and quota refusals answer
`429 RESOURCE_EXHAUSTED` with optional `retryAfterMs`.

### 4.1 Deployment metadata (`meta.deployment`)

`GET /api/v1/meta/deployment` returns the deployment bound to the caller's
credential: `organizationId`, `projectId`, `environmentId`, `environment`,
`deploymentId`, `serviceId`, `node`, `release` (string or `null`), `image`
(string or `null`), `replicas` (non-negative integer or `null`) and `startedAt`
(ISO datetime or `null`). Organization/environment ids are UUIDs. The response
is derived from the credential, never from caller-supplied identifiers.

### 4.2 Discovery wait (`discovery.wait`)

`GET /api/v1/discovery/services/{name}/wait` accepts optional query
`timeoutMs` (coerced integer `1..30000`) and `pollIntervalMs` (coerced integer
`50..5000`). It returns the same service row as `discovery.resolve`, or
`504 DEADLINE_EXCEEDED` when the service does not become available before the
timeout. `/wait` is a distinct route and is never swallowed by `resolve`.

### 4.3 Config (`config.get`, `config.watch`)

`config.get` returns a snapshot:
`{ revision, etag, updatedAt, env, settings, redactedKeys }`. `env` is a
string-to-string map; `settings` is arbitrary JSON; `redactedKeys` names
sensitive keys without exposing their values. `config.watch` accepts optional
`after` (1–512 chars) and streams `runtimeConfigWatchEvent` frames:
`{ revision, etag, updatedAt, changedKeys, env, settings, redactedKeys }`.
The wire never carries secret values or unredacted environment dumps.

### 4.4 Flags (`flags.snapshot`, `flags.evaluate`, `flags.watch`)

Flag vocabulary mirrors the platform BFF: `kind` is `boolean | string | number |
json`; keys match `/^[a-z0-9][a-z0-9._-]{0,119}$/`; scope kinds are
`platform | project | environment | service`. `flags.snapshot` returns
`{ version, etag, generatedAt, subjectId, flags }`. `flags.evaluate` accepts
`{ key, fallback, subjectId? }` and returns
`{ key, value, kind, source, reason, flagId, scopeKind }` where `source` is
`flag | fallback` and `reason` is `matched | rollout_excluded | unknown |
disabled | kind_mismatch`; the caller's fallback is returned untouched on every
refusal. `flags.watch` accepts optional `after` (1–512 chars) and streams
`runtimeFlagWatchEvent` frames `{ version, etag, generatedAt, subjectId,
changedKeys, flags }`.

### 4.5 Structured logs (`logs.emit`, `logs.history`, `logs.historyStream`)

`logs.emit` accepts `{ lines: [{ level, stream?, message, fields?, traceId?,
spanId?, at? }], traceparent? }` (1..1000 lines; level `debug|info|warn|error`;
stream `stdout|stderr` default `stdout`). Responses are
`{ accepted, duplicates, firstId, lastId, receivedAt }`. Per-line message and
fields are capped at 16 KiB, a batch at 256 KiB; oversize payloads answer `413
RESOURCE_EXHAUSTED` (`reason: "payload_too_large"`). `logs.history` accepts
`cursor`, `limit` 1..500 (default 100), `since`/`until`, `level`, `stream`,
`text` and JSON-object `fields` filters and returns `{ lines, nextCursor,
truncated, retentionFrom, generatedAt }` oldest first. Malformed cursors →
`400 INVALID_ARGUMENT` (`invalid_cursor`); `hist_0` or a cursor beyond retention
→ `412 FAILED_PRECONDITION` (`reason: "cursor_expired"`). `logs.historyStream`
replays persisted lines after `after`/`Last-Event-ID` and hands off to live
frames (for example cursor `hist_3` yields live frame `hist_4` before `close`).
Missing history or metrics data returns empty series with `source: "none"` and
`coverage: "none"` — never fabricated zero samples or healthy state.

### 4.6 Metrics (`metrics.catalog`, `metrics.series`, `metrics.scrape`)

`metrics.catalog` returns `{ serviceId, deploymentId, environment, metrics:
[{ name, kind, seriesCount, oldestAt, newestAt }], generatedAt }`.
`metrics.series` accepts `metric`, `range` (`1h|6h|24h|7d|30d`, default `1h`),
`stepSeconds` 10..86400, `from`/`to` and JSON-object `labels`, returning
`{ metric, serviceId, deploymentId, environment, from, to, stepSeconds,
aggregation: "avg", source, coverage, sampleCount, points, retentionFrom,
generatedAt }`. Unknown metrics → `404 NOT_FOUND` (`reason: "unknown_metric"`);
no matching samples → `200` with empty `points`, `sampleCount: 0`,
`source: "none"`, `coverage: "none"`. `metrics.scrape` returns the scrape
descriptor `{ configured: true, source, descriptor: { enabled, path, port,
scheme, intervalSeconds, labels }, generatedAt }`; absent scrape configuration
→ `412 FAILED_PRECONDITION` (`reason: "scrape_unconfigured"`).

### 4.7 Usage and quota (`usage.get`)

`usage.get` accepts `range` (`1h|24h|7d|30d`, default `24h`, invalid →
`400 INVALID_ARGUMENT`, `invalid_range`) and returns `{ range, bucketSeconds:
60, series: [bucket...], totals, sampleCount, quota, generatedAt }`. Each bucket
carries `bucketStart`, `requests`, `mutations`, `streamOpens`,
`rateLimitRefusals`, `bytesIn`, `bytesOut` and `sampleCount`. `quota` mirrors
`RUNTIME_USAGE_QUOTA_DEFAULTS` (`source: "runtime_defaults"`, request/mutation
windows and maxima, concurrency/stream caps) with nullable `used` and
`remaining`. With no samples, `series` is `[]`, `totals` is `null`,
`sampleCount` is `0` and quota `used`/`remaining` fields are `null` (no
fabricated zeros). Exceeding limits answers `429 RESOURCE_EXHAUSTED` with
optional `retryAfterMs`.

### 4.8 Health (`health.get`, `health.report`)

`health.report` accepts `{ runner, reportedAt?, components: [{ name, liveness,
readiness, dependencies?, details? }], details? }` where `runner` is
`node-agent|process|container`; bodies over 64 KiB answer `413
RESOURCE_EXHAUSTED` (`payload_too_large`), JSON/schema failures answer `400
INVALID_ARGUMENT` (`invalid_json`/`invalid_report`), and unsupported runners
answer `412 FAILED_PRECONDITION` (`reason: "unsupported_runner"`). The server
derives liveness (`alive` when all components are alive, `dead` on any dead,
otherwise `unknown`), readiness (`not_ready` on any component not_ready or
unhealthy dependency, `degraded` on degraded/unknown, else `ready`), flattens
dependencies deduped by name, records `transition` (`first|changed|unchanged`)
against the previous report, and returns `{ id, serviceId, deploymentId,
environment, environmentId, runner, liveness, readiness, transition,
previousReadiness, components, dependencies, details, reportedAt, receivedAt }`.
`health.get` accepts `limit` 1..200 (default 50) and cursor (`hrec_<n>`;
malformed → `400 invalid_cursor`, `hrec_0`/expired → `412 cursor_expired`) and
returns `{ serviceId, deploymentId, environment, state, source, latestReport,
latestProbe, reports, nextCursor, truncated, generatedAt }`. With no health
reports the state is `unknown`, source `none`, probe `unknown` and reports `[]`
— never a fabricated healthy state.

### 4.9 Storage (`storage.*`)

- `storage.volumes` (`GET /api/v1/storage/volumes`, scope `storage.read`)
  returns `{ serviceId, deploymentId, environment, storageType, volumes,
objectStore, generatedAt }`. Volume rows carry `name`, `storageType`
  (`volume|local|nfs`), `mountPath`, `readOnly` and typed `freeSpace`
  (`{ status: "known", bytes }` or `{ status: "unknown", bytes: null, reason }`).
  `objectStore` is `null` or `{ bucketId, bucketName, endpoint, region, prefix,
forcePathStyle }`; it never carries access keys or session tokens.
- `storage.presignGet` / `storage.presignPut` (`POST`, scopes `storage.read` /
  `storage.write`) accept `{ key, expiresSeconds?, contentType? }` (TTL
  10..3600 s, default 300; strict — caller-supplied bucket ids are rejected) and
  return `{ url, method, key, ttlSeconds, expiresAt }`. Keys outside the bound
  object-store prefix or traversal-looking keys answer `400 INVALID_ARGUMENT`
  (`reason: "invalid_key"`); unconfigured object storage or missing STS
  exchange answers `503 UNAVAILABLE` (`reason: "not_configured"`) for presign
  and `412 FAILED_PRECONDITION` (`reason: "not_configured"`) for credential
  exchange.
- `storage.credentialRedeem` (`POST /api/v1/storage/credentials/redeem`, scope
  `storage.write`) accepts `{ ref, ttlSeconds? }` (900..3600 s, default 900)
  and returns a lease `{ leaseId, ref, status, bucketId, bucketName, endpoint,
region, prefix, forcePathStyle, issuedAt, expiresAt, revokedPriorLeaseIds,
credentials: { accessKeyId, secretAccessKey, sessionToken } }`. Unknown or
  unbound refs answer `404 NOT_FOUND`.

### 4.10 Databases (`databases.*`)

- `databases.list` (`GET /api/v1/databases`, scope `database.read`) returns
  `{ serviceId, deploymentId, environment, databases, generatedAt }` with
  binding metadata (`databaseId`, `name`, `engine`, `status`, `databaseName`,
  `username`, `host`, `port`, `publicPort`, `credentialRef`, `serviceId`,
  `projectId`). Passwords and connection URLs are never included.
- `databases.connectionHelper` (`GET /api/v1/databases/connection-helper`,
  optional `databaseId`, scope `database.read`) returns `{ databaseId, name,
engine, credentialRef, source: "managed_database_binding", helper,
generatedAt }`. `helper` carries host/port/database/username, nullable
  `publicPort`, a placeholder `urlTemplate`/`envSnippet`, command examples and
  a note; it never contains passwords. Unknown databases answer `404 NOT_FOUND`.
- `databases.rotateCredentials` (`POST`, body `{ databaseId? }`, scope
  `database.write`) returns `{ databaseId, engine, rotated: true, operationId,
operationStatus, rotatedAt }`; it is idempotent for a given request and never
  echoes credentials.
- `databases.branches.list` (`GET /api/v1/databases/branches`, query
  `sourceDatabaseId?`, `status?`, `limit?` 1..100 default 50, scope
  `database.read`) returns `{ serviceId, deploymentId, sourceDatabaseId,
branches, generatedAt }`. Branch rows include typed `mode`
  (`live|backup|pitr`), `status`, `usable`, nullable `expiresAt`, metadata and
  nullable connection metadata (no passwords).
- `databases.branches.create` (`POST /api/v1/databases/branches`, scope
  `database.write`) accepts `{ sourceDatabaseId?, name, mode?, ttlSeconds?,
backupExecutionId?, pitrTargetAt?, cloneOfBranchId? }` with strict keys,
  `name` <= 40 chars and TTL 60..2592000 s; invalid bodies answer `400
INVALID_ARGUMENT`. `engine_unsupported` refusals are `412
FAILED_PRECONDITION`; branch quota exhaustion is `429 RESOURCE_EXHAUSTED`
  (`reason: "quota_exceeded"`).
- `databases.branches.delete` (`DELETE /api/v1/databases/branches/{branchId}`,
  scope `database.write`) returns `{ deleted: true, branchId, message }` or
  `404 NOT_FOUND` for an unknown branch. The GET and POST on
  `/api/v1/databases/branches` and DELETE on `/api/v1/databases/branches/
{branchId}` are distinct procedures with distinct operation ids.

### 4.11 Secrets (`secrets.*`)

- `secrets.list` (`GET /api/v1/secrets`, scope `secrets.metadata`, optional
  `includeValues`) returns `{ serviceId, deploymentId, environment, secrets,
generatedAt }` where each row is `runtimeSecretMetadata` (`ref`, `kind`,
  `key`, `name`, `scope`, `isSecret`, `secretVersion`, `rotatedAt`,
  `updatedAt`, `readable`, `rotatable`, nullable `refusal`). List responses
  never contain secret values; `includeValues=true` answers `403
PERMISSION_DENIED` (`reason: "bulk_read_forbidden"`).
- `secrets.read` (`POST /api/v1/secrets/read`, scope `secrets.read`) accepts
  `{ ref }` or `{ refs: [...] }` (strict) and returns `{ ref, kind, value,
lease, revealedAt }` with a bounded `read` lease. Reading more than one ref
  answers `403 PERMISSION_DENIED` (`reason: "bulk_read_forbidden"`); unknown
  refs answer `404 NOT_FOUND`; step-up policy refusal is `412
FAILED_PRECONDITION` (`reason: "step_up_required"`); provider outage is `503
UNAVAILABLE` (`reason: "provider_unavailable"`).
- `secrets.rotate` (`POST /api/v1/secrets/rotate`, scope `secrets.rotate`,
  body `{ ref }`) returns `{ ref, kind, rotated: true, secretVersion, rotatedAt,
lease, revokedLeaseIds }`. Unsupported rotation is `412
FAILED_PRECONDITION` (`reason: "unsupported"`); platform-managed secret
  bindings are refused with `412 FAILED_PRECONDITION` (`reason:
"platform_secret_binding"`, `details.dependency: "platform-secrets"`).
  Refusals carry typed `refusal` metadata in list rows (`code`, `reason`,
  `dependency`, `manualPath`) without disclosing values.

### 4.12 Processes (`processes.*`)

- `processes.list` (`GET /api/v1/processes`, scope `processes.read`) returns
  `{ serviceId, deploymentId, environment, processes, quota, generatedAt }`.
  Each `runtimeProcess` carries identity (`id`, `serviceId`, `deploymentId`,
  `environment`, `workloadId`, `nodeId`), `name`, `image`, `imageDigest`,
  `command`, `status` (`starting|running|stopped|failed`), nullable
  `containerId`/`exitCode`/`stoppedAt`/`lastError`, limits (`pidsLimit`,
  `memoryBytes`, `nanoCpus`, `diskBytes`), `logConfig`
  (`{ driver: "json-file", maxSize, maxFile }`), `ownershipLabels` and expiry
  timestamps. `quota` is `{ maxChildren, createRateLimitPerMinute, killSwitch,
execEnabled, execRequiresApproval }`.
- `processes.create` (`POST`, scope `processes.write`, strict input) accepts
  `{ name?, image, command, env?, ttlSeconds? }` where `image` MUST be a digest
  pinned reference (`<repo>@sha256:<64 lowercase hex>`), `name` matches
  `^[a-z0-9][a-z0-9-]*$` (max 32), `command` is 1..64 non-empty args and
  `ttlSeconds` is 60..86400 (default 3600). Strict unknown keys (ports, mounts,
  network, dockerSocket) are rejected `400 INVALID_ARGUMENT`. Typed refusals:
  cosign enforcement unavailable → `412 FAILED_PRECONDITION`
  (`reason: "cosign_enforce_unavailable"`); default-deny egress policy
  unavailable → `412` (`egress_default_deny_unavailable`); kill switch →
  `412` (`kill_switch_active`); child quota → `429 RESOURCE_EXHAUSTED`
  (`quota_exceeded`, optional `retryAfterMs`); container engine outage →
  `503 UNAVAILABLE` (`engine_unavailable`); oversize → `413 RESOURCE_EXHAUSTED`
  (`payload_too_large`). Responses are `runtimeProcess`.
- `processes.get` (`GET /api/v1/processes/{processId}`), `processes.stop`
  (`POST .../stop`) and `processes.restart` (`POST .../restart`) return the
  updated `runtimeProcess`; unknown ids answer `404 NOT_FOUND`
  (`process_not_found`), malformed ids answer `400 INVALID_ARGUMENT`. Stop
  marks the process stopped and sets `stoppedAt`; restart clears stop state and
  increments `restartCount`.
- `processes.logs` (`GET /api/v1/processes/{processId}/logs`, SSE) accepts
  `after?` (1..512 chars opaque cursor; `Last-Event-ID` fallback, `after` wins),
  `tail` 0..500 (default 100) and `limit` 1..500 (default 100), replays
  `runtimeProcessLogLine` frames (`id: <line cursor>`, `event: message`) then
  closes with `event: close`. Missing process answers `404` JSON before SSE;
  malformed cursor answers `400 INVALID_ARGUMENT` (`invalid_cursor`); a cursor
  older than retention answers `412 FAILED_PRECONDITION`
  (`reason: "cursor_expired"`).
- `processes.exec` (`POST /api/v1/processes/exec`, scope `processes.exec`)
  accepts `{ processId, command, timeoutMs?, maxOutputBytes? }` (strict;
  timeout 100..30000 ms default 10000; maxOutputBytes 256..65536 default 65536)
  and returns `runtimeProcessExec` (`execId`, `processId`, `exitCode`, `output`,
  `outputTruncated`, `timedOut`, `durationMs`, `commandDigest`, nullable
  `auditId`, `executedAt`). Unknown process → `404 NOT_FOUND`
  (`process_not_found`); non-running process → `412`
  (`process_not_running`); approval policy refusal → `412 FAILED_PRECONDITION`
  (`exec_approval_required`); egress/kill-switch/engine/quota refusals match
  process-create reasons.
- `processes.tasks.run` (`POST /api/v1/processes/tasks`, scope
  `processes.write`) and `processes.tasks.get` (`GET
/api/v1/processes/tasks/{taskId}`, scope `processes.read`) run a port-less
  one-off task in the workload image. Input is strict
  `{ command, timeoutMs?, ttlSeconds?, maxOutputBytes? }` (command 1..32 args;
  timeout 100..30000 ms default 10000; TTL 30..3600 s default 600;
  maxOutputBytes 256..262144 default 65536). Output `runtimeProcessTask`
  carries `taskId`, service/deployment/environment, image digest,
  `commandDigest`, `status` (`pending|running|succeeded|failed|timed_out|
cancelled`), nullable `exitCode`/`startedAt`/`finishedAt`/`expiresAt`/`error`,
  `output`, `outputTruncated`, `timedOut` and effective limits. Unknown task →
  `404 NOT_FOUND` (`task_not_found`).

### 4.13 Jobs (`jobs.*`)

- `jobs.create` (`POST /api/v1/jobs`, scope `jobs.write`, strict input) accepts
  `{ name, payload?, maxAttempts?, timeoutMs?, ttlSeconds? }` (name
  `^[A-Za-z0-9][A-Za-z0-9._-]*$` max 128; payload JSON object ≤ 64 KiB; max
  attempts 1..10 default 3; timeout 100..300000 ms default 30000; TTL 30..604800
  s default 3600) and returns a queued `runtimeJob`. Duplicate names are
  allowed; `Idempotency-Key` drives replay. Oversized payload →
  `413 RESOURCE_EXHAUSTED` (`payload_too_large`); quota/kill-switch/engine
  refusals use `429 quota_exceeded`, `412 kill_switch_active` and
  `503 engine_unavailable`.
- `runtimeJob` fields: `id`, service/deployment/environment/workload ids,
  `name`, `status` (`queued|leased|completed|failed|cancelled`), `payload`,
  `attempts`, `maxAttempts`, `timeoutMs`, `ttlSeconds`, `runAt`, `expiresAt`,
  nullable `leaseOwner`/`leaseExpiresAt`, `result`, `error`, `completedAt`,
  `cancelledAt`, `createdAt`, `updatedAt`.
- `jobs.list` (`GET /api/v1/jobs`, scope `jobs.read`) accepts optional
  `status`, `limit` 1..100 (default 50) and opaque `cursor`, returning
  `{ serviceId, deploymentId, environment, jobs, nextCursor, truncated,
generatedAt }`. `jobs.get` (`GET /api/v1/jobs/{jobId}`) returns one job or
  `404 NOT_FOUND` (`job_not_found`).
- `jobs.await` (`POST /api/v1/jobs/{jobId}/await`, scope `jobs.read`) accepts
  strict `{ timeoutMs? }` (100..30000 ms default 5000) and returns the job.
  Typed await refusals are `409 CONFLICT` (`reason: "job_conflict"`) and
  `412 FAILED_PRECONDITION` (`reason: "await_timeout"`); unknown jobs answer
  `404`.
- `jobs.cancel` (`DELETE /api/v1/jobs/{jobId}`, scope `jobs.write`) returns
  the job with `status: "cancelled"` and `cancelledAt`; cancelling an already
  terminal completed/failed job answers `409 CONFLICT`
  (`reason: "job_not_cancellable"`), unknown jobs `404`.

### 4.14 Schedules (`schedules.*`)

- `schedules.list` (`GET /api/v1/schedules`, scope `schedules.read`) returns
  `{ serviceId, deploymentId, environment, schedules, generatedAt }`;
  `schedules.get` (`GET /api/v1/schedules/{scheduleId}`) returns one
  `runtimeSchedule` or `404 NOT_FOUND` (`schedule_not_found`).
- `runtimeSchedule` carries `id`, service/deployment/environment/workload ids,
  `name`, nullable `description`/`timezone`, `kind` (`cron|interval`),
  `expression`, `overlap` (`skip|allow|replace`), `command`, `placement`
  (`docker|kubernetes|nomad`), `enabled`, optimistic-lock `rowVersion`,
  nullable `pausedAt`/`lastRunAt`/`nextRunAt`, `runCount`, `createdAt`,
  `updatedAt`. `rowVersion` increments on every successful mutation; stale
  expected versions answer `409 CONFLICT` (`reason: "row_version_conflict"`).
- `schedules.create` (`POST /api/v1/schedules`, scope `schedules.manage`,
  strict input `{ name, description?, kind, expression, timezone?, overlap?,
command?, placement? }`; name `^[A-Za-z0-9][A-Za-z0-9._-]*$` max 100,
  description max 500, expression max 128, ≤ 32 command args, placement default
  `docker`) returns the created schedule. Placements unsupported by the bound
  runtime answer `412 FAILED_PRECONDITION` (`reason: "placement_unsupported"`,
  `details.supportedPlacements`); quota answers `429 RESOURCE_EXHAUSTED`.
- `schedules.update` (`POST /api/v1/schedules/{scheduleId}/update`, scope
  `schedules.manage`) accepts any create field plus nullable `description`/
  `timezone` and optional expected `rowVersion`; the response is the updated
  schedule. `schedules.delete` (`DELETE /api/v1/schedules/{scheduleId}`, scope
  `schedules.manage`) returns the deleted schedule snapshot.
- `schedules.pause` / `schedules.resume` / `schedules.runNow` (`POST
/api/v1/schedules/{scheduleId}/pause|resume|run-now`, scope
  `schedules.manage`, body `{ rowVersion? }`) pause (`enabled: false`,
  `pausedAt` set), resume (`enabled: true`, `pausedAt: null`) or enqueue a
  manual run. `runNow` returns `runtimeScheduleRun`. Pause/resume/runNow also
  enforce `rowVersion` (`409 row_version_conflict`).
- `schedules.runs` (`GET /api/v1/schedules/{scheduleId}/runs`, scope
  `schedules.read`) accepts `limit` 1..100 (default 50) and opaque `cursor`,
  returning `{ scheduleId, runs, nextCursor, truncated, generatedAt }`.
  `schedules.getRun` (`GET
/api/v1/schedules/{scheduleId}/runs/{runId}`) returns one
  `runtimeScheduleRun` carrying `id`, `scheduleId`, service/deployment/
  environment, `trigger` (`manual|schedule`), `actorType`
  (`workload|scheduler`), nullable `actorId`/`jobId`, `status`
  (`enqueued|succeeded|failed|skipped`), nullable
  `scheduledFor`/`startedAt`/`finishedAt`/`error`, `createdAt`, `updatedAt`.
  Unknown schedules/runs answer `404 NOT_FOUND` (`schedule_not_found`/
  `run_not_found`); malformed or expired cursors answer `400 invalid_cursor` /
  `412 cursor_expired`.

### 4.15 Events (`events.*`)

- `events.publish` (`POST /api/v1/events`, scope `events.publish`, strict input
  `{ eventId, type, category?, payload?, occurredAt? }`) accepts `eventId`
  matching `^[A-Za-z0-9][A-Za-z0-9._:-]*$` (max 128), namespaced `type`
  matching `^app\.[a-z0-9][a-z0-9_-]*(\.[a-z0-9][a-z0-9_-]*){1,5}$` (max 160),
  publishable `category` `lifecycle|custom` (default `custom`), JSON-object
  `payload` ≤ 16 KiB (default `{}`) and optional ISO `occurredAt`. Success
  returns `{ eventId, type, category, accepted: true, replayed, publishedAt }`.
  Publishing the same `eventId` with the same type/category/payload returns
  `200` with `replayed: true`; same `eventId` with a different payload/type
  answers `409 CONFLICT` (`reason: "event_conflict"`). Oversize payloads answer
  `413 RESOURCE_EXHAUSTED` (`payload_too_large`). `Idempotency-Key` replay
  returns the original response unchanged; same key with a different body
  answers `409 CONFLICT` (`idempotency_conflict`).
- `events.lifecycle` (`GET /api/v1/events/lifecycle`, scope `events.read`, SSE)
  accepts optional `after` (1..512 chars opaque cursor; `Last-Event-ID`
  fallback, `after` wins), `tail` 0..500 (default 100) and
  `category` (`lifecycle|child|job|schedule|custom`). It streams ordered
  `runtimeLifecycleEvent` frames (`event: message`, `id: <opaque durable
cursor>`, data `{ eventId, sequence, type, category, source, serviceId,
deploymentId, environment, payload, publishedAt }`) then closes with
  `event: close`. Cursors are ordered by `(publishedAt, sequence)`; malformed
  cursors answer `400 INVALID_ARGUMENT` (`invalid_cursor`) before SSE; a cursor
  older than retention (or sequence `0`) answers `412 FAILED_PRECONDITION`
  (`reason: "cursor_expired"`) and MUST NOT silently restart from the
  beginning. `x-deployer-test-case` hooks in the reference fake agent cover
  `cosign-unavailable`, `egress-unavailable`, `kill-switch`, `quota`,
  `approval`, `engine`, `row-version`, `cursor-expired` and
  `payload-too-large`.

### 4.16 Peer workload auth (`auth.peerAssertion`, `auth.peerVerify`)

Peer workload auth issues and verifies short-lived, service-to-service assertions
for an explicitly granted source/target service pair in the caller's tenant.
Neither procedure trusts caller-supplied identity headers; source identity is
always derived from the verified workload credential (or, on the delegated
domain route, from the verified workload delegation assertion), and the
platform secret ring derives per-key HMAC-SHA256 material (only its hash is
stored).

- `auth.peerAssertion` (`POST /api/v1/auth/peer-assertion`, feature `auth`,
  scope `auth.peer`, mutation) accepts a strict body
  `{ audience, targetServiceId, scopes, ttlSeconds? }` (`audience` 1..200,
  `targetServiceId` 1..200, `scopes` 1..32 lowercase peer scope identifiers,
  `ttlSeconds` 1..120 default 60; TTL is clamped to 120 s) and returns
  `{ assertion, tokenType: "Bearer", audience, sourceServiceId, targetServiceId,
expiresAt, keyId, keyGeneration }`. `Idempotency-Key` replay returns the
  original assertion. Typed refusals: malformed body → `400 INVALID_ARGUMENT`
  (`invalid_peer_input`/`scopes_required`); minting for the caller's own service
  → `403 PERMISSION_DENIED` (`source_target_conflict`); missing/inactive grant
  → `403` (`grant_missing`, `grant_revoked`, `grant_disabled`,
  `grant_expired`); audience not allowed by grant → `403` (`wrong_audience`);
  scope not granted → `403` (`scope_not_granted`); missing platform secret /
  signing failure / store outage → `503 UNAVAILABLE`
  (`platform_secret_unavailable`, `assertion_signing_failed`,
  `peer_unavailable`). Both successes and refusals are audited without storing
  assertions or key material.
- `auth.peerVerify` (`POST /api/v1/auth/peer/verify`, feature `auth`, scope
  `auth.verify`, mutation) accepts strict `{ assertion, audience }` (`assertion`
  1..16384 chars in `payload.signature` form, `audience` 1..200) and returns
  `{ verified: true, audience, sourceServiceId, targetServiceId, organizationId,
projectId, environmentId, environment, deploymentId, workloadId, scopes,
keyId, keyGeneration, jti, requestId, traceparent, issuedAt, expiresAt }`.
  Verification is fail-closed: malformed envelope, unknown/revoked/retired/
  not-yet-valid/expired key or signature/issuer/TTL/expiry failure answers
  `401 UNAUTHENTICATED` (`malformed`, `signature_invalid`, `wrong_audience`,
  `expired`, `not_yet_valid`, `issuer_invalid`, `ttl_exceeded`, `key_unknown`,
  `key_revoked`, `key_retired`, `key_not_yet_valid`, `key_expired`); audience
  mismatch, self-target, wrong target service, missing/inactive grant, source/
  target/tenant/project/environment mismatch, ungranted scope or a revoked
  grant/key/service/deployment/credential `jti` answers `403 PERMISSION_DENIED`
  (`wrong_audience`, `source_target_conflict`, `target_mismatch`,
  `grant_missing`, `grant_revoked`, `grant_disabled`, `grant_expired`,
  `source_mismatch`, `identity_mismatch`, `scope_not_granted`,
  `assertion_revoked`); missing platform secret or non-derivable key →
  `503 UNAVAILABLE` (`platform_secret_unavailable`, `peer_key_unavailable`,
  `peer_unavailable`). The verifier's service/tenant must match the assertion
  target and grant, and error responses never echo the assertion or key
  material.
- The delegated runtime-domain routes are `POST /app/v1/runtime/peer/assertion`
  and `POST /app/v1/runtime/peer/verify` (audience `runtime`, workload scope
  `identity`); they are internal node-agent→runtime-domain calls and are not
  part of the `/api/v1` runtime socket surface.

### 4.17 Access log query (`accessLog.query`)

`accessLog.query` (`GET /api/v1/access-log`, feature `access_log`, scope
`access_log.read`) returns aggregates and a bounded event sample for the
caller's own service only. Query parameters: `window` (`1h|6h|24h|7d`, default
`1h`), optional `hostname` (exact hostname or leading wildcard `*.example.com`),
optional opaque `cursor` (1..1024 chars) and `limit` 1..200 (default 100).
Host attribution comes only from ingress routes and service domain mappings
owned by the caller's service in the verified credential tenant; callers cannot
query foreign tenants or unowned hosts.

The response is `{ serviceId, window, from, to, generatedAt, totalRequests,
sampleCount, truncated, nextCursor, statusClasses: { "1xx": n, "2xx": n,
"3xx": n, "4xx": n, "5xx": n }, hostnames: [{ hostname, requests }], paths:
[{ path, requests }], latency: { count, avgMs, p50Ms, p95Ms, maxMs, buckets:
[{ label, count }] }, events: [{ id, occurredAt, method, hostname, path,
status, statusClass, durationMs, bytes }] }`. `from`/`to` bound the requested
window, `sampleCount` is capped at 5000, `nextCursor` is an opaque cursor bound
to service, tenant, window and expiry (900 s), and `paths`/`events[].path` are
redacted (query strings, fragments and credential-shaped path segments removed).
Responses never include client address, user agent, raw query strings or
credentials.

Typed refusals: invalid `window` → `400 INVALID_ARGUMENT` (`invalid_window`);
malformed cursor → `400 INVALID_ARGUMENT` (`invalid_cursor`); expired/foreign
cursor → `412 FAILED_PRECONDITION` (`cursor_expired`); malformed hostname or
wildcard → `403 PERMISSION_DENIED` (`invalid_host`); host not owned by the
caller's service → `403 PERMISSION_DENIED` (`host_not_owned`); no ingress host
attributed to the service / access-log source unconfigured →
`412 FAILED_PRECONDITION` (`access_log_source_unconfigured`, with
`details.dependency: "traefik-access-log"` and `details.manualPath`); store or
query outage → `503 UNAVAILABLE` (`access_log_unavailable`, retryable, with
dependency/manual path details). The internal delegated route is
`GET /app/v1/runtime/access-log` (audience `runtime`, workload scope
`identity`).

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

## 7. Server-sent events (`logs.stream`, `logs.historyStream`, `config.watch`, `flags.watch`, `processes.logs`, `events.lifecycle`)

`GET /api/v1/logs/stream` (operationId `logs.stream`) is the live log stream.
`GET /api/v1/logs/history/stream` (operationId `logs.historyStream`) is the
persisted log history stream; it uses the same framing/resume rules with query
`after`, `tail` (0..500), `level`, `stream`, `text` and `fields`, replaying
`runtimeLogHistoryLine` frames then handing off to live frames before `close`.
All watch streams use the same framing, comments, `Last-Event-ID`/`after`
precedence and terminal close/error rules: `config.watch`
(`/api/v1/config/watch`) emits `runtimeConfigWatchEvent` frames and
`flags.watch` (`/api/v1/flags/watch`) emits `runtimeFlagWatchEvent` frames,
each with `id: <opaque durable cursor>` and a blank terminating line.
`processes.logs` (`/api/v1/processes/{processId}/logs`) emits
`runtimeProcessLogLine` frames with `id: <line cursor>` and
`events.lifecycle` (`/api/v1/events/lifecycle`) emits `runtimeLifecycleEvent`
frames with an `evt_` opaque cursor id, both following the same cursor
precedence, retention refusal (`412 cursor_expired`) and `event: close`
semantics.
Non-streaming errors before the SSE response starts use the normal JSON error
envelope. `logs.stream` query parameters (all optional, validated; invalid
values → 400 `INVALID_ARGUMENT`):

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
- In runtime v1 `flags.evaluate` is a POST but is a pure evaluation over the
  current snapshot; callers MAY send `Idempotency-Key` and only retry with an
  explicit key, matching the mutation retry policy. Reads and watch streams do
  not require idempotency keys.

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
  `GET /api/v1/meta/deployment`, `GET /api/v1/discovery/services`,
  `GET /api/v1/discovery/services/{name}`,
  `GET /api/v1/discovery/services/{name}/wait`, `GET /api/v1/logs`,
  `GET /api/v1/logs/stream` (bounded-retention fixture: log lines
  `cur_1`..`cur_4`, opaque cursor `cur_<n>`, malformed → 400, valid `cur_0`
  older than retention → 412 `cursor_expired`), `POST /api/v1/logs/emit`
  (in-memory `emitted_<n>` lines, idempotency and payload caps),
  `GET /api/v1/logs/history` (seeded `hist_1`..`hist_3` plus emitted lines,
  cursor errors), `GET /api/v1/logs/history/stream` (seeded history then live
  `hist_4` handoff after `hist_3`), `GET /api/v1/metrics` (catalog fixture
  `container.cpu`/`container.memory`), `GET /api/v1/metrics/series`
  (`labels={"empty":"1"}` no-data fixture, unknown metric → 404), `GET
/api/v1/metrics/scrape` (`x-deployer-test-case: unscrapeable` → 412),
  `GET /api/v1/usage` (seeded buckets/quota; `x-deployer-test-case:
no-samples` → null totals/quota), `GET /api/v1/health` (seeded `hrec_1`
  report, `hrec_<n>` cursor rules; `x-deployer-test-case: no-health`),
  `POST /api/v1/health/report` (derived liveness/readiness/transition, runner
  validation, idempotency), `GET /api/v1/config`,
  `GET /api/v1/config/watch` (one `message` frame with id `rev_conformance_1`
  then `close`), `GET /api/v1/flags`,
  `POST /api/v1/flags/evaluate` (fixture flag `checkout.new`), and
  `GET /api/v1/flags/watch` (one `message` frame with id
  `flags_conformance_1` then `close`). Feature set configurable at start
  (default all seventeen served features); a call for an unadvertised feature
  answers 412 with `details`. Storage/database/secrets fixtures cover volumes,
  presign get/put, credential redeem, database bindings/helper/rotation and
  branch create/list/delete, and secret metadata/read/rotate, including
  `x-deployer-test-case` refusals (`unpaired`, `outside-prefix`, `unavailable`,
  `sts-unconfigured`, `engine-unsupported`, `quota`, `step-up-required`,
  `provider-unavailable`, `unsupported`, `platform-secret`). Process/job/
  schedule/event fixtures cover seeded process
  `00000000-0000-4000-8000-0000000000f1` with log cursor `plog_<n>`, port-less task fixture, completed
  and queued jobs, schedule + run history, and ordered seed lifecycle events
  (`evt_seed_1`/`evt_seed_2` with `evt_` opaque cursors), plus
  `x-deployer-test-case` refusals (`cosign-unavailable`, `egress-unavailable`,
  `kill-switch`, `quota`, `engine`, `approval`, `row-version`, `cursor-expired`,
  `payload-too-large`, `placement-unsupported`, `await-conflict`,
  `await-timeout`). Peer/access-log fixtures cover
  `POST /api/v1/auth/peer-assertion` (deterministic `pk_conformance_1`
  assertion for a granted target/audience/scope; `svc_ungranted` or
  `x-deployer-test-case: grant-missing` → 403 `grant_missing`; test cases
  `wrong-audience` and `unavailable`), `POST /api/v1/auth/peer/verify`
  (well-formed two-part assertion accepted; malformed assertion → 401
  `malformed`; test cases `malformed`, `expired`, `revoked`, `unavailable`;
  non-`peer` audience → 403 `wrong_audience`), and `GET /api/v1/access-log`
  (one fixture event for owned host `api.example.com`; windows `1h|6h|24h|7d`;
  `al_<n>` cursors; test cases `source-unconfigured` → 412 and `unavailable`
  → 503; unowned host → 403 `host_not_owned`; malformed cursor → 400
  `invalid_cursor`; `al_0` → 412 `cursor_expired`).
- Conformance fixtures under `/api/v1/conformance/...`: `unary`,
  `empty-body`, `no-content`, `length`, `echo`, `items` (pagination),
  `idempotent` (pre-seeded key `idem-seed` so replay/conflict are standalone),
  `errors/{CODE}` for all 11 taxonomy codes, `rate-limit`, `slow?delayMs=`
  (deadline), `socket/close-early` (peer close), and `sse/{basic,split-chunks,
crlf,multiline-data,comments,retry,heartbeat,resume,slow-consumer,error}`.
- Built-in token fixtures: `test-token`/`tok_valid` (legacy scopes
  `identity`, `discovery`, `logs.read`), `tok_app_full` (all scopes including
  `config.read`, `flags.read`, `logs.write`, `metrics.read`, `usage.read`,
  `health.read`, `health.report`, `storage.read`, `storage.write`,
  `database.read`, `database.write`, `secrets.metadata`, `secrets.read`,
  `secrets.write`, `secrets.rotate`, `processes.read`, `processes.write`,
  `processes.exec`, `jobs.read`, `jobs.write`, `schedules.read`,
  `schedules.manage`, `events.read`, `events.publish`, `auth.peer`,
  `auth.verify`, `access_log.read` and additive organization/environment ids),
  `tok_limited` (identity only → missing-scope
  403), `tok_expired`,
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
The same gate runs registry-driven coverage (`scripts/g05/protocol-coverage.ts`)
via `checkProtocolCoverage({ rootDir })`: every `runtimeProcedureRegistry`
procedure must have at least one conformance vector and at least one 2xx
success vector, an OpenAPI operation with a 2xx response schema, a matching
manifest/schema artifact, and a routed fake-agent handler (no fallthrough 404);
coverage issues push into drift failures. `scripts/generate.ts` rewrites the
artifacts deterministically, writes the coverage snapshot to
`scripts/g05/protocol-coverage.json`, and exits 1 if coverage reports gaps.
