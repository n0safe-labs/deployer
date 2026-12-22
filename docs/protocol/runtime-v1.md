# Deployer Runtime Protocol v1 (normative)

Status: **frozen v1** (2026-12-15). Applies to the local runtime API served by
the node agent on a Unix domain socket to deployed workloads. The generated
machine-readable artifacts live in [`protocol/`](../../protocol):

- `protocol/openapi.json` — OpenAPI **3.1.0** generated from
  `runtimeMetaContract`, `runtimeDiscoveryContract`, `runtimeLogsContract`,
  `runtimeMetricsContract`, `runtimeMetricsCollectorsContract`,
  `runtimeUsageContract`, `runtimeHealthContract`,
  `runtimeConfigContract`, `runtimeFlagsContract`, `runtimeStorageContract`,
  `runtimeVolumeBackupsContract`, `runtimeDatabasesContract`,
  `runtimeSecretsContract`, `runtimePlatformSecretBindingsContract`,
  `runtimeProcessesContract`, `runtimeJobsContract`,
  `runtimeSchedulesContract`, `runtimeEventsContract`,
  `runtimeVolumeSnapshotsContract`, `runtimePeerContract`,
  `runtimeAccessLogRouterContract`, `runtimeGatewayContract`,
  `runtimeNetworkContract`, `runtimeWebhooksContract`,
  `runtimeCdnContract` and `runtimeSidecarsContract`;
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
- **Remote HTTPS runtime gateway (`gateway.*`).** The node agent can expose the
  same `/api/v1/...` runtime surface over a remote gateway listener, disabled
  by default (`RUNTIME_GATEWAY_ENABLED`). Non-loopback listeners **require
  TLS** using `RUNTIME_GATEWAY_TLS_CERT_FILE` and
  `RUNTIME_GATEWAY_TLS_KEY_FILE`; missing or invalid TLS material refuses the
  bind with typed `gateway_tls_unavailable` naming both env variables and the
  manual certificate path instead of silently falling back to plaintext.
  Plaintext `node:http` is permitted only when the listen host is loopback
  **and** `RUNTIME_GATEWAY_ALLOW_INSECURE_LOOPBACK_DEV=true`. Listener address
  comes from `RUNTIME_GATEWAY_LISTEN_HOST`/`RUNTIME_GATEWAY_LISTEN_PORT`.
- Remote callers exchange a workload or app-instance credential for a session
  token at `POST /api/v1/gateway/token` (`gateway.tokenExchange`, audience
  default `RUNTIME_GATEWAY_AUDIENCE=runtime-gateway`); session tokens are
  opaque `dgs_...` bearer tokens with bounded TTL and scopes, verified locally
  on every proxied request (`gateway.auth-provider`). The gateway proxies all
  `/api/v1/...` procedures — including server-sent event streams — to the
  local runtime Unix socket using the session identity, enforcing identical
  scope/feature/quota/idempotency logic. Proxy forwarding headers are trusted
  only when `RUNTIME_GATEWAY_TRUST_PROXY_HEADERS` enables them for the
  configured proxy hop; otherwise client-supplied forwarding/identity headers
  are ignored or overwritten. Gateway timeouts and silent upstream connections
  answer typed `504 DEADLINE_EXCEEDED`/`503 UNAVAILABLE` errors; token replay,
  revocation, expired sessions and wrong audience map to `401`/`409`/`412`
  as documented in §4.18. Any remote gateway rejection happens before the
  request reaches the runtime socket and never bypasses the local rules.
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
| `If-None-Match`              | optional on config/flags `watchPoll`            | Conditional entity-tag match; takes precedence over `If-Modified-Since`; typed 304 body.   |
| `If-Modified-Since`          | optional on config/flags `watchPoll`            | Conditional HTTP-date check; typed 304 body when not newer.                                |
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
- `X-Deployer-Runtime-Version: 1` — the version the server speaks;
- `ETag` and `Last-Modified` — sent on config/flags `watchPoll` responses
  (and echoed in the typed body) for conditional polling.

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
- Token delivery is file-based: the platform writes the token as a `0400` file
  under `/run/deployer-runtime-token` (bound read-only at
  `/run/deployer-runtime-token` in the workload) and sets
  `DEPLOYER_RUNTIME_TOKEN_FILE=/run/deployer-runtime-token/token`; when a
  previous token is retained for rotation overlap it also exposes
  `DEPLOYER_RUNTIME_TOKEN_FILE_PREVIOUS=/run/deployer-runtime-token/token.previous`
  (also `0400`). The plaintext token is never injected as
  `DEPLOYER_RUNTIME_TOKEN` and any user-supplied `DEPLOYER_RUNTIME_TOKEN` is
  stripped. Clients resolve the credential in this order: explicit `token`
  option, then the token file (`tokenFile` option >
  `DEPLOYER_RUNTIME_TOKEN_FILE` > default
  `/run/deployer-runtime-token/token`), then legacy
  `DEPLOYER_RUNTIME_TOKEN` only when the token file is missing/unreadable or
  empty. The token file is re-read on every request/connection so rotation is
  picked up; the overlap file is retained writer-side while the previous
  credential remains valid.
- The known v1 scope catalogue (42 scopes) is `identity`, `discovery`,
  `config.read`, `flags.read`, `logs.read`, `logs.write`, `metrics.read`,
  `metrics.write`, `usage.read`, `health.read`, `health.report`, `storage.read`, `storage.write`,
  `database.read`, `database.write`, `secrets.metadata`, `secrets.read`,
  `secrets.write`, `secrets.rotate`, `processes.read`, `processes.write`,
  `processes.exec`, `jobs.read`, `jobs.write`, `schedules.read`,
  `schedules.manage`, `events.read`, `events.publish`, `auth.peer`,
  `auth.verify`, `access_log.read`, `gateway.exchange`, `gateway.read`,
  `gateway.revoke`, `network.read`, `network.manage`, `webhooks.read`,
  `webhooks.manage`, `cdn.read`, `cdn.write`, `sidecars.read` and
  `sidecars.manage`.
- Default workload-token scopes are derived from the shared procedure registry:
  a minted token carries the scopes required by shipped procedures (currently
  every catalogue scope except `secrets.write`). When a capability policy
  matches, defaults are intersected with policy: only shipped scopes listed in
  `allowedScopes` whose required procedure has no feature or a feature in
  `allowedFeatures` remain; unknown entries are ignored and a matching policy
  with empty lists fails closed (no scopes). `secrets.write` stays valid in the
  catalogue for explicit requests/grants but is not minted by default.
- A valid token lacking the procedure's required scope answers
  `403 PERMISSION_DENIED` (the runtime wire replaces `FORBIDDEN` with
  `PERMISSION_DENIED`).
- `GET /api/v1/meta/whoami` returns the workload identity, scopes and additive
  introspection fields:

```json
{
    "workloadId": "api:production",
    "serviceId": "api",
    "deploymentId": "dep_1",
    "projectId": "prj_1",
    "environment": "production",
    "node": "node_a",
    "scopes": ["identity", "discovery", "logs.read"],
    "protocolVersion": 1,
    "organizationId": "00000000-0000-4000-8000-000000000001",
    "environmentId": "00000000-0000-4000-8000-000000000002",
    "gen": 3,
    "exp": 1900000000,
    "jti": "credential-1",
    "aud": "deployer-runtime",
    "nodes": ["node_a", "node_b"],
    "features": ["identity", "discovery", "logs"],
    "effectivePolicy": {
        "allowedFeatures": ["identity", "discovery", "logs"],
        "deniedProcedures": [],
        "allowedScopes": ["identity", "discovery", "logs.read"],
        "scopeKind": "organization",
        "scopeRef": "org_1",
        "revision": 4
    },
    "quota": {
        "source": "runtime_policy",
        "requestWindowMs": 60000,
        "requestMax": 120,
        "mutationWindowMs": 60000,
        "mutationMax": 30,
        "maxConcurrency": 8,
        "maxStreams": 2,
        "policyId": "quota_policy_1",
        "scopeKind": "workload",
        "scopeRef": "wl_1",
        "revision": 2,
        "fetchedAt": "2026-01-01T00:00:00.000Z",
        "leaseRetryAfterMs": 500
    }
}
```

The additive introspection fields are optional; older clients tolerate their
absence. `organizationId`/`environmentId` are UUIDs when the credential binds
them. Verified token claims are projected when present: `gen` is the positive
credential generation, `exp` the non-negative Unix expiry (seconds), `jti` the
non-empty credential id, `aud` is literally `"deployer-runtime"`, and `nodes`
is a non-empty array of target node ids. `features` repeats the advertised
feature list (`meta.info.features`). `effectivePolicy` is
`{ allowedFeatures, deniedProcedures, allowedScopes, scopeKind?, scopeRef?,
revision? }` from the active capability policy; it is omitted when policy
introspection is unavailable rather than fabricated. `quota` is the effective
quota summary `{ source, requestWindowMs, requestMax, mutationWindowMs,
mutationMax, maxConcurrency, maxStreams, policyId?, scopeKind?, scopeRef?,
revision?, fetchedAt?, leaseRetryAfterMs? }` where `source` is
`runtime_defaults` or `runtime_policy`. `runtime_defaults` is only reported
when no policy exists or policy sync is disabled; a failed quota-policy lookup
omits `quota` in `whoami` and answers `503 UNAVAILABLE` (`reason:
"quota_policy_unavailable"`) on `usage.get`, never mislabeled defaults.

- No response body, error message, header, log line or SSE frame ever contains
  a bearer token, secret, environment dump or database URL. SDKs redact the
  token from any error they construct.

## 4. Features and procedure authorization

| Procedure                     | Path                                                     | Feature                           | Required scope       | Mutation |
| ----------------------------- | -------------------------------------------------------- | --------------------------------- | -------------------- | -------- |
| `meta.info`                   | `GET /api/v1/meta`                                       | always callable (no feature gate) | none (authenticated) | yes      |
| `meta.whoami`                 | `GET /api/v1/meta/whoami`                                | `identity`                        | none (authenticated) | yes      |
| `meta.deployment`             | `GET /api/v1/meta/deployment`                            | `identity`                        | `identity`           | yes      |
| `discovery.list`              | `GET /api/v1/discovery/services`                         | `discovery`                       | `discovery`          | yes      |
| `discovery.resolve`           | `GET /api/v1/discovery/services/{name}`                  | `discovery`                       | `discovery`          | yes      |
| `discovery.wait`              | `GET /api/v1/discovery/services/{name}/wait`             | `discovery`                       | `discovery`          | yes      |
| `logs.query`                  | `GET /api/v1/logs`                                       | `logs`                            | `logs.read`          | yes      |
| `logs.stream`                 | `GET /api/v1/logs/stream`                                | `logs`                            | `logs.read`          | yes      |
| `logs.emit`                   | `POST /api/v1/logs/emit`                                 | `logs`                            | `logs.write`         | yes      |
| `logs.history`                | `GET /api/v1/logs/history`                               | `logs`                            | `logs.read`          | yes      |
| `logs.historyStream`          | `GET /api/v1/logs/history/stream`                        | `logs`                            | `logs.read`          | no       |
| `logs.tail`                   | `GET /api/v1/logs/tail`                                  | `logs`                            | `logs.read`          | no       |
| `metrics.catalog`             | `GET /api/v1/metrics`                                    | `metrics`                         | `metrics.read`       | no       |
| `metrics.series`              | `GET /api/v1/metrics/series`                             | `metrics`                         | `metrics.read`       | no       |
| `metrics.scrape`              | `GET /api/v1/metrics/scrape`                             | `metrics`                         | `metrics.read`       | no       |
| `metrics.emit`                | `POST /api/v1/metrics/emit`                              | `metrics`                         | `metrics.write`      | yes      |
| `metrics.stream`              | `GET /api/v1/metrics/stream`                             | `metrics`                         | `metrics.read`       | no       |
| `metrics.scrapeConfig.get`    | `GET /api/v1/metrics/scrape-config`                      | `metrics`                         | `metrics.read`       | no       |
| `metrics.scrapeConfig.set`    | `POST /api/v1/metrics/scrape-config`                     | `metrics`                         | `metrics.write`      | yes      |
| `metrics.scrapeConfig.delete` | `DELETE /api/v1/metrics/scrape-config`                   | `metrics`                         | `metrics.write`      | yes      |
| `metrics.collectors.list`     | `GET /api/v1/metrics/collectors`                         | `metrics`                         | `metrics.read`       | no       |
| `metrics.collectors.run`      | `POST /api/v1/metrics/collectors/{collectorId}/run`      | `metrics`                         | `metrics.write`      | yes      |
| `usage.get`                   | `GET /api/v1/usage`                                      | `usage`                           | `usage.read`         | yes      |
| `health.get`                  | `GET /api/v1/health`                                     | `health`                          | `health.read`        | yes      |
| `health.report`               | `POST /api/v1/health/report`                             | `health`                          | `health.report`      | yes      |
| `config.get`                  | `GET /api/v1/config`                                     | `config`                          | `config.read`        | no       |
| `config.watch`                | `GET /api/v1/config/watch`                               | `config`                          | `config.read`        | no       |
| `config.history`              | `GET /api/v1/config/history`                             | `config`                          | `config.read`        | no       |
| `config.watchPoll`            | `GET /api/v1/config/watch/poll`                          | `config`                          | `config.read`        | no       |
| `flags.snapshot`              | `GET /api/v1/flags`                                      | `flags`                           | `flags.read`         | no       |
| `flags.evaluate`              | `POST /api/v1/flags/evaluate`                            | `flags`                           | `flags.read`         | yes      |
| `flags.watch`                 | `GET /api/v1/flags/watch`                                | `flags`                           | `flags.read`         | no       |
| `flags.history`               | `GET /api/v1/flags/history`                              | `flags`                           | `flags.read`         | no       |
| `flags.watchPoll`             | `GET /api/v1/flags/watch/poll`                           | `flags`                           | `flags.read`         | no       |
| `flags.evaluateBatch`         | `POST /api/v1/flags/evaluate-batch`                      | `flags`                           | `flags.read`         | yes      |
| `storage.volumes`             | `GET /api/v1/storage/volumes`                            | `storage`                         | `storage.read`       | yes      |
| `storage.presignGet`          | `POST /api/v1/storage/presign/get`                       | `storage`                         | `storage.read`       | yes      |
| `storage.presignPut`          | `POST /api/v1/storage/presign/put`                       | `storage`                         | `storage.write`      | yes      |
| `storage.credentialRedeem`    | `POST /api/v1/storage/credentials/redeem`                | `storage`                         | `storage.write`      | yes      |
| `databases.list`              | `GET /api/v1/databases`                                  | `database`                        | `database.read`      | yes      |
| `databases.connectionHelper`  | `GET /api/v1/databases/connection-helper`                | `database`                        | `database.read`      | yes      |
| `databases.rotateCredentials` | `POST /api/v1/databases/rotate-credentials`              | `database`                        | `database.write`     | yes      |
| `databases.branches.list`     | `GET /api/v1/databases/branches`                         | `database`                        | `database.read`      | yes      |
| `databases.branches.create`   | `POST /api/v1/databases/branches`                        | `database`                        | `database.write`     | yes      |
| `databases.branches.delete`   | `DELETE /api/v1/databases/branches/{branchId}`           | `database`                        | `database.write`     | yes      |
| `secrets.list`                | `GET /api/v1/secrets`                                    | `secrets`                         | `secrets.metadata`   | yes      |
| `secrets.read`                | `POST /api/v1/secrets/read`                              | `secrets`                         | `secrets.read`       | yes      |
| `secrets.rotate`              | `POST /api/v1/secrets/rotate`                            | `secrets`                         | `secrets.rotate`     | yes      |
| `processes.list`              | `GET /api/v1/processes`                                  | `processes`                       | `processes.read`     | yes      |
| `processes.get`               | `GET /api/v1/processes/{processId}`                      | `processes`                       | `processes.read`     | yes      |
| `processes.create`            | `POST /api/v1/processes`                                 | `processes`                       | `processes.write`    | yes      |
| `processes.stop`              | `POST /api/v1/processes/{processId}/stop`                | `processes`                       | `processes.write`    | yes      |
| `processes.restart`           | `POST /api/v1/processes/{processId}/restart`             | `processes`                       | `processes.write`    | yes      |
| `processes.policy.get`        | `GET /api/v1/processes/policy`                           | `processes`                       | `processes.read`     | yes      |
| `processes.policy.update`     | `POST /api/v1/processes/policy`                          | `processes`                       | `processes.write`    | yes      |
| `processes.start`             | `POST /api/v1/processes/{processId}/start`               | `processes`                       | `processes.write`    | yes      |
| `processes.signal`            | `POST /api/v1/processes/{processId}/signal`              | `processes`                       | `processes.write`    | yes      |
| `processes.logs`              | `GET /api/v1/processes/{processId}/logs`                 | `processes`                       | `processes.read`     | yes      |
| `processes.exec`              | `POST /api/v1/processes/exec`                            | `processes`                       | `processes.exec`     | yes      |
| `processes.tasks.run`         | `POST /api/v1/processes/tasks`                           | `processes`                       | `processes.write`    | yes      |
| `processes.tasks.get`         | `GET /api/v1/processes/tasks/{taskId}`                   | `processes`                       | `processes.read`     | yes      |
| `jobs.list`                   | `GET /api/v1/jobs`                                       | `jobs`                            | `jobs.read`          | yes      |
| `jobs.get`                    | `GET /api/v1/jobs/{jobId}`                               | `jobs`                            | `jobs.read`          | yes      |
| `jobs.create`                 | `POST /api/v1/jobs`                                      | `jobs`                            | `jobs.write`         | yes      |
| `jobs.await`                  | `POST /api/v1/jobs/{jobId}/await`                        | `jobs`                            | `jobs.read`          | no       |
| `jobs.cancel`                 | `DELETE /api/v1/jobs/{jobId}`                            | `jobs`                            | `jobs.write`         | yes      |
| `schedules.list`              | `GET /api/v1/schedules`                                  | `schedules`                       | `schedules.read`     | yes      |
| `schedules.get`               | `GET /api/v1/schedules/{scheduleId}`                     | `schedules`                       | `schedules.read`     | yes      |
| `schedules.create`            | `POST /api/v1/schedules`                                 | `schedules`                       | `schedules.manage`   | yes      |
| `schedules.update`            | `POST /api/v1/schedules/{scheduleId}/update`             | `schedules`                       | `schedules.manage`   | yes      |
| `schedules.delete`            | `DELETE /api/v1/schedules/{scheduleId}`                  | `schedules`                       | `schedules.manage`   | yes      |
| `schedules.pause`             | `POST /api/v1/schedules/{scheduleId}/pause`              | `schedules`                       | `schedules.manage`   | yes      |
| `schedules.resume`            | `POST /api/v1/schedules/{scheduleId}/resume`             | `schedules`                       | `schedules.manage`   | yes      |
| `schedules.runNow`            | `POST /api/v1/schedules/{scheduleId}/run-now`            | `schedules`                       | `schedules.manage`   | yes      |
| `schedules.runs`              | `GET /api/v1/schedules/{scheduleId}/runs`                | `schedules`                       | `schedules.read`     | yes      |
| `schedules.getRun`            | `GET /api/v1/schedules/{scheduleId}/runs/{runId}`        | `schedules`                       | `schedules.read`     | yes      |
| `events.publish`              | `POST /api/v1/events`                                    | `events`                          | `events.publish`     | yes      |
| `events.lifecycle`            | `GET /api/v1/events/lifecycle`                           | `events`                          | `events.read`        | yes      |
| `auth.peerAssertion`          | `POST /api/v1/auth/peer-assertion`                       | `auth`                            | `auth.peer`          | yes      |
| `auth.peerVerify`             | `POST /api/v1/auth/peer/verify`                          | `auth`                            | `auth.verify`        | yes      |
| `accessLog.query`             | `GET /api/v1/access-log`                                 | `access_log`                      | `access_log.read`    | no       |
| `accessLog.sources`           | `GET /api/v1/access-log/sources`                         | `access_log`                      | `access_log.read`    | no       |
| storage.freeSpace             | GET /api/v1/storage/free-space                           | storage                           | storage.read         | no       |
| storage.volumeBackups.list    | GET /api/v1/storage/volume-backups                       | storage                           | storage.read         | no       |
| storage.volumeBackups.get     | GET /api/v1/storage/volume-backups/{backupId}            | storage                           | storage.read         | no       |
| storage.volumeBackups.create  | POST /api/v1/storage/volume-backups                      | storage                           | storage.write        | yes      |
| storage.volumeBackups.restore | POST /api/v1/storage/volume-backups/{backupId}/restore   | storage                           | storage.write        | yes      |
| storage.volumeBackups.drill   | POST /api/v1/storage/volume-backups/{backupId}/drill     | storage                           | storage.write        | yes      |
| storage.volumeBackups.delete  | DELETE /api/v1/storage/volume-backups/{backupId}         | storage                           | storage.write        | yes      |
| secrets.write                 | POST /api/v1/secrets/write                               | secrets                           | secrets.write        | yes      |
| secrets.bind                  | POST /api/v1/secrets/bind                                | secrets                           | secrets.write        | yes      |
| secrets.revoke                | POST /api/v1/secrets/revoke                              | secrets                           | secrets.write        | yes      |
| secretBindings.list           | GET /api/v1/secret-bindings                              | secrets                           | secrets.metadata     | no       |
| secretBindings.resolve        | POST /api/v1/secret-bindings/resolve                     | secrets                           | secrets.read         | yes      |
| stepUp.issue                  | POST /api/v1/secrets/step-up                             | secrets                           | secrets.read         | yes      |
| databases.credentials.list    | GET /api/v1/databases/credentials                        | database                          | database.read        | no       |
| databases.credentials.lease   | POST /api/v1/databases/credentials/lease                 | database                          | database.write       | yes      |
| databases.credentials.redeem  | POST /api/v1/databases/credentials/redeem                | database                          | database.read        | yes      |
| databases.credentials.revoke  | POST /api/v1/databases/credentials/revoke                | database                          | database.write       | yes      |
| databases.connectionDelivery  | GET /api/v1/databases/connection-delivery                | database                          | database.read        | no       |
| volumeSnapshots.list          | GET /api/v1/volume-snapshots                             | storage                           | storage.read         | no       |
| volumeSnapshots.backup        | POST /api/v1/volume-snapshots                            | storage                           | storage.write        | yes      |
| volumeSnapshots.restore       | POST /api/v1/volume-snapshots/{operationId}/restore      | storage                           | storage.write        | yes      |
| volumeSnapshots.delete        | DELETE /api/v1/volume-snapshots/{operationId}            | storage                           | storage.write        | yes      |
| gateway.tokenExchange         | POST /api/v1/gateway/token                               | gateway                           | gateway.exchange     | yes      |
| gateway.session               | GET /api/v1/gateway/session                              | gateway                           | gateway.read         | no       |
| gateway.revoke                | POST /api/v1/gateway/revoke                              | gateway                           | gateway.revoke       | yes      |
| network.urls.list             | GET /api/v1/network/urls                                 | network                           | network.read         | no       |
| network.hostnames.add         | POST /api/v1/network/hostnames                           | network                           | network.manage       | yes      |
| network.hostnames.verify      | POST /api/v1/network/hostnames/{requestId}/verify        | network                           | network.manage       | yes      |
| network.hostnames.remove      | DELETE /api/v1/network/hostnames/{requestId}             | network                           | network.manage       | yes      |
| network.ports.list            | GET /api/v1/network/ports                                | network                           | network.read         | no       |
| network.ports.allocate        | POST /api/v1/network/ports                               | network                           | network.manage       | yes      |
| network.ports.expose          | POST /api/v1/network/ports/{publicationId}/expose        | network                           | network.manage       | yes      |
| network.ports.release         | POST /api/v1/network/ports/{publicationId}/release       | network                           | network.manage       | yes      |
| webhooks.inbound.list         | GET /api/v1/webhooks/inbound                             | webhooks                          | webhooks.read        | no       |
| webhooks.inbound.create       | POST /api/v1/webhooks/inbound                            | webhooks                          | webhooks.manage      | yes      |
| webhooks.inbound.rotateSecret | POST /api/v1/webhooks/inbound/{endpointId}/rotate-secret | webhooks                          | webhooks.manage      | yes      |
| webhooks.inbound.delete       | DELETE /api/v1/webhooks/inbound/{endpointId}             | webhooks                          | webhooks.manage      | yes      |
| webhooks.inbound.deliveries   | GET /api/v1/webhooks/inbound/deliveries                  | webhooks                          | webhooks.read        | no       |
| webhooks.outbound.list        | GET /api/v1/webhooks/outbound                            | webhooks                          | webhooks.read        | no       |
| webhooks.outbound.create      | POST /api/v1/webhooks/outbound                           | webhooks                          | webhooks.manage      | yes      |
| webhooks.outbound.delete      | DELETE /api/v1/webhooks/outbound/{subscriptionId}        | webhooks                          | webhooks.manage      | yes      |
| webhooks.outbound.deliveries  | GET /api/v1/webhooks/outbound/deliveries                 | webhooks                          | webhooks.read        | no       |
| cdn.purges.create             | POST /api/v1/cdn/purges                                  | cdn                               | cdn.write            | yes      |
| cdn.purges.list               | GET /api/v1/cdn/purges                                   | cdn                               | cdn.read             | no       |
| cdn.purges.get                | GET /api/v1/cdn/purges/{purgeId}                         | cdn                               | cdn.read             | no       |
| sidecars.list                 | GET /api/v1/sidecars                                     | sidecars                          | sidecars.read        | no       |
| sidecars.create               | POST /api/v1/sidecars                                    | sidecars                          | sidecars.manage      | yes      |
| sidecars.get                  | GET /api/v1/sidecars/{sidecarId}                         | sidecars                          | sidecars.read        | no       |
| sidecars.start                | POST /api/v1/sidecars/{sidecarId}/start                  | sidecars                          | sidecars.manage      | yes      |
| sidecars.stop                 | POST /api/v1/sidecars/{sidecarId}/stop                   | sidecars                          | sidecars.manage      | yes      |
| sidecars.logs                 | GET /api/v1/sidecars/{sidecarId}/logs                    | sidecars                          | sidecars.read        | no       |
| sidecars.remove               | DELETE /api/v1/sidecars/{sidecarId}                      | sidecars                          | sidecars.manage      | yes      |

If the runtime does not advertise the required feature for a procedure, the
server refuses with **412 `FAILED_PRECONDITION`** and
`details: { feature, supportedFeatures }` where `supportedFeatures` is the
`info.features` array. Clients MUST NOT retry feature refusals.

The shared registry (`runtimeProcedureRegistry`) also records `stream: true`
for `logs.stream`, `logs.historyStream`, `logs.tail`, `metrics.stream`,
`config.watch`, `flags.watch`, `processes.logs` and `events.lifecycle`, and
`mutation: true` for `flags.evaluate`, `flags.evaluateBatch`, `logs.emit`,
`metrics.emit`, `metrics.scrapeConfig.set`, `metrics.scrapeConfig.delete`,
`metrics.collectors.run`, `health.report`, the POST/DELETE procedures under
`storage`, `databases`, `secrets`, `secret-bindings`, `volume-snapshots`,
`processes`, `jobs`, `schedules`, `events.publish`, `auth.peerAssertion`,
`auth.peerVerify`, `gateway.tokenExchange`, `gateway.revoke`,
`network.hostnames.add`, `network.hostnames.verify`,
`network.hostnames.remove`, `network.ports.allocate`,
`network.ports.expose`, `network.ports.release`, `webhooks.inbound.create`,
`webhooks.inbound.rotateSecret`, `webhooks.inbound.delete`,
`webhooks.outbound.create`, `webhooks.outbound.delete`, `cdn.purges.create`,
`sidecars.create`, `sidecars.start`, `sidecars.stop` and `sidecars.remove`
(with `jobs.await`, `gateway.session`, list/get/logs/deliveries reads and the
`webhooks.*.deliveries`/`network.urls.list`/`cdn.purges.list` reads
read-scoped/non-mutating). Mutating POST/DELETE procedures accept
`Idempotency-Key`: the same key with a byte-identical body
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
`config.history` (`GET /api/v1/config/history`, query `after` 1–512 chars,
`limit` 1..100 default 50) returns `{ events, nextCursor, hasMore,
retentionFrom, generatedAt }` oldest first; each event extends
`runtimeConfigWatchEvent` with `sequence` (positive integer), `cursor` (opaque
`wcur_...`) and `lastModified` (ISO datetime). `config.watchPoll`
(`GET /api/v1/config/watch/poll`, query `after`, `waitMs` 0..30000 default 0,
`ifNoneMatch`, `ifModifiedSince`; HTTP headers `If-None-Match` /
`If-Modified-Since` are also accepted) returns the typed body
`{ httpStatus: 200|304, notModified, timedOut, cursor, revision, etag,
lastModified, event?, snapshot?, changedKeys? }`: unchanged/conditional polls
answer `httpStatus: 304`, `notModified: true` (HTTP response 200 with the typed
JSON body), modified polls answer `httpStatus: 200`, `notModified: false` with
`event`, `snapshot` and `changedKeys`. Poll responses carry `ETag` and
`Last-Modified` headers; `If-None-Match` takes precedence over
`If-Modified-Since` and malformed dates are ignored. Malformed history/poll
cursors (not opaque `wcur_...`) → `400 INVALID_ARGUMENT`
(`reason: "invalid_cursor"`); unknown/expired cursors → `412
FAILED_PRECONDITION` (`reason: "cursor_expired"`). The wire never carries
secret values or unredacted environment dumps.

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
changedKeys, flags }`. `flags.history` (`GET /api/v1/flags/history`, query
`after`, `limit` 1..100 default 50, `subjectId`; `X-Deployer-Subject-Id` header
also applies) returns `{ events, nextCursor, hasMore, retentionFrom,
generatedAt }` where each event extends `runtimeFlagWatchEvent` with
`sequence`, `cursor` (`wcur_...`) and `lastModified`. `flags.watchPoll`
(`GET /api/v1/flags/watch/poll`, query `after`, `waitMs` 0..30000, `subjectId`,
`ifNoneMatch`, `ifModifiedSince`, plus conditional headers) returns the typed
`{ httpStatus: 200|304, notModified, timedOut, cursor, version, etag,
lastModified, event?, snapshot?, changedKeys? }` with `ETag` and
`Last-Modified` headers. Malformed cursors → `400 INVALID_ARGUMENT`
(`invalid_cursor`); unknown/expired cursors → `412 FAILED_PRECONDITION`
(`cursor_expired`). `flags.evaluateBatch` (`POST /api/v1/flags/evaluate-batch`,
mutation) accepts `{ items: [{ key, fallback, subjectId? }], subjectId? }`
(1..100 items, key 1..120 chars, optional subjectId) and returns `{ etag,
version, generatedAt, subjectId, results }` in input order. Each item yields
either `{ index, key, ok: true, evaluation }` or `{ index, key, ok: false,
error: { code: "INVALID_ARGUMENT" | "FAILED_PRECONDITION", reason:
"invalid_flag_key" | "invalid_subject" | "kind_mismatch" | "evaluation_failed",
message } }`; per-item failures do not reject the batch. Use `Idempotency-Key`
to retry ambiguous batches.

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
`logs.tail` (`GET /api/v1/logs/tail`, SSE) tails the authenticated workload
deployment's log source with query `mode` (`text|structured|json|fields`,
default `structured`), `level` (`trace|debug|info|warn|error|fatal`), `stream`
(`stdout|stderr`), `text` (1..512-char substring), `fields` (comma-separated
dotted selectors: ≤32 selectors, each ≤128 chars, total ≤2048), `after`
(opaque `tail_...` cursor 1..512 chars; `Last-Event-ID` fallback), `since` /
`until` (ISO datetimes), `tail` 0..5000 (default 200), `follow` (default
`true`; `true|1|yes|on` / `false|0|no|off|""`) and `maxBuffer` 1..10000. Each
SSE `message` frame carries a `runtimeLogTailEvent` discriminated union:
`{ type: "line", line: { id, cursor, at, containerId, containerName, source:
"docker"|"kubernetes"|"nomad"|"process"|"local-file", stream, level, format,
text?, message?, fields?, truncated? } }`; `{ type: "error", code:
"log_source_unavailable"|"log_stream_failed"|"cursor_expired"|"cursor_invalid"|
"backpressure", message, reason?, retryable, details? }`; or `{ type: "end",
cursor, reason: "completed"|"until_reached"|"source_closed"|"cancelled"|
"backpressure", at }`. The stream ends with `event: close`. `after` resumes
strictly after the opaque tail cursor; malformed cursor → `400 INVALID_ARGUMENT`
(`invalid_cursor`), expired cursor → `412 FAILED_PRECONDITION`
(`cursor_expired`). Missing history or metrics data returns empty series with
`source: "none"` and `coverage: "none"` — never fabricated zero samples or
healthy state.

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

`metrics.emit` (`POST /api/v1/metrics/emit`, scope `metrics.write`, mutation)
accepts `{ points: [{ name, kind: "gauge"|"counter", value, labels?, at? }],
idempotencyKey? }`: 1..500 points, metric name
`/^[a-zA-Z_:][a-zA-Z0-9_:.-]{0,119}$/`, ≤32 labels (key ≤64, value ≤256 chars),
finite values ≤1e15 in magnitude, batch ≤256 KiB. It returns `{ accepted,
duplicates, rejected?, firstAt?, lastAt?, receivedAt, sampleIds? }`; oversize
payloads answer `413 RESOURCE_EXHAUSTED` (`reason: "payload_too_large"`).
`metrics.stream` (`GET /api/v1/metrics/stream`, SSE) accepts `metric`, `labels`
(JSON object), `after` (opaque `msm_...` cursor or `Last-Event-ID`), `tail`
0..500 (default 100), `follow` (default `true`), `mode` `raw|histogram`
(default `raw`), `bucketSeconds` 5..3600, `since` / `until`. `message` frames
carry `runtimeMetricStreamEvent`: `{ type: "sample", sample: { id?, metric,
kind, value, labels, at, cursor }, histogram?: { bucketStart, min, max, avg,
sum, count }, cursor }`; `{ type: "error", code: "metrics_stream_failed"|
"cursor_invalid"|"backpressure", message, reason?, retryable, details? }`; or
`{ type: "end", cursor, reason, at }`; malformed cursor → `400 INVALID_ARGUMENT`
(`invalid_cursor`), expired cursor → `412 FAILED_PRECONDITION`
(`cursor_expired`).

`metrics.scrapeConfig.get|set|delete` manage the workload scrape config
(`GET`/`POST`/`DELETE /api/v1/metrics/scrape-config`, read scope for GET,
`metrics.write` for POST/DELETE; POST and DELETE are mutations). The config
shape is `{ configured, enabled, path, port, scheme, intervalSeconds,
timeoutMs, labels, authSecretConfigured, authSecretRefMasked, version,
updatedAt, source: "runtime-app"|"none", applied, provider: { available,
status: "available"|"unavailable"|"refused"|"not_checked", dependency?,
manualPath?, reason? } }`. `set` accepts `{ enabled, path, port, scheme,
intervalSeconds, timeoutMs, labels?, authSecretRef?, expectedVersion? }`
(path starts `/`, no `..`/whitespace/query/fragment; port 1..65535; interval
1..3600; timeout 100..60000 ms), increments `version`, returns the config and
answers `409 CONFLICT` (`reason: "version_conflict"`) when `expectedVersion`
does not match; `delete` returns `{ deleted }`. Provider availability is
reported honestly (`applied: false` when the provider is unavailable/refused)
and secret references are masked.

`metrics.collectors.list` (`GET /api/v1/metrics/collectors`, `metrics.read`)
returns `{ collectors: [{ id, provider, kind, enabled, availability,
dependency?, manualPath?, refusalReason?, lastRun?, state? }], generatedAt }`
for `metric-history`, `kubernetes-logs`, `kubernetes-metrics`, `nomad-logs` and
`nomad-metrics`. `metrics.collectors.run` (`POST
/api/v1/metrics/collectors/{collectorId}/run`, `metrics.write`, mutation)
accepts optional `{ at? }` and returns `{ run: { id, status: "succeeded"|
"partial"|"failed"|"skipped"|"refused", startedAt, finishedAt?, counts?,
error?, refusalReason?, dependency? }, collector }`. Missing provider
dependencies report `status: "refused"` with `refusalReason`/`dependency`
instead of fabricated success; invalid collector ids answer `400
INVALID_ARGUMENT` (`invalid_collector_id`).

### 4.7 Usage and quota (`usage.get`)

`usage.get` accepts `range` (`1h|24h|7d|30d`, default `24h`, invalid →
`400 INVALID_ARGUMENT`, `invalid_range`) and returns `{ range, bucketSeconds:
60, series: [bucket...], totals, sampleCount, quota, generatedAt }`. Each bucket
carries `bucketStart`, `requests`, `mutations`, `streamOpens`,
`rateLimitRefusals`, `bytesIn`, `bytesOut` and `sampleCount`. `quota` is the
effective quota summary: `source` is `runtime_defaults` (shipped defaults) or
`runtime_policy` when a persisted policy applies; limits are `requestWindowMs`,
`requestMax`, `mutationWindowMs`, `mutationMax`, `maxConcurrency` and
`maxStreams`, and `runtime_policy` may add `policyId`, `scopeKind`, `scopeRef`,
`revision`, `fetchedAt` (ISO datetime) and `leaseRetryAfterMs`. `used` and
`remaining` are nullable and computed from samples inside the quota windows.
`runtime_defaults` is honest only when no policy exists or quota policy sync is
disabled: a failed policy lookup answers `503 UNAVAILABLE` (`reason:
"quota_policy_unavailable"`), never defaults. With no samples, `series` is
`[]`, `totals` is `null`, `sampleCount` is `0` and quota `used`/`remaining`
fields are `null` (no fabricated zeros). Exceeding limits answers `429
RESOURCE_EXHAUSTED` with optional `retryAfterMs`.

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
- `storage.freeSpace` (`GET /api/v1/storage/free-space`, scope
  `storage.read`, query `volumeName?`, `staleAfterMs?` 1000..3600000 default
  60000, `warnFreeBytes?`, `warnFreePercent?`) returns `{ serviceId,
deploymentId, environment, volumes, generatedAt }`. Each volume stat carries
  `volumeName`, `mountPath`, `provider` (`local|volume|nfs|s3|unknown`),
  `status` (`ok|stale|unknown`), nullable `totalBytes`/`freeBytes`/`usedBytes`/
  `inodesTotal`/`inodesFree`/`collectedAt`, `staleAfterMs`, nullable `reason`/
  `dependency`/`manualPath` and typed `warnings` (`free_space_low`,
  `free_space_critical`, `inodes_low`). Unknown or stale stats are reported
  truthfully with `null` measurements, never as zero or a fabricated value;
  dependencies/manual paths identify operator remediation. Invalid queries
  answer `400 INVALID_ARGUMENT` (`invalid_query`).
- `storage.volumeBackups.list` / `get` (`GET /api/v1/storage/volume-backups`,
  `GET .../{backupId}`, scope `storage.read`) return a paged list `{ backups,
nextCursor, generatedAt }` (`limit` 1..100 default 20, `cursor?`,
  `volumeName?`) or one backup (`id`, `volumeName`, `provider`
  `local|docker|kubernetes|nomad|s3`, `destination` `local|s3`, `status`
  `pending|running|ready|failed`, `sizeBytes`, nullable `checksum`/`error`/
  `credentialRef`/`createdBy`/`deletedAt`, `compression` `none|gzip|zstd`,
  `storageLocation`, `manifest`, timestamps). Unknown ids answer `404
NOT_FOUND` (`reason: "backup_not_found"`); malformed ids/queries answer `400
INVALID_ARGUMENT` (`invalid_backup_id`/`invalid_query`).
- `storage.volumeBackups.create` (`POST /api/v1/storage/volume-backups`, scope
  `storage.write`) accepts strict `{ volumeName, destination?, compression?,
provider? }` (defaults `local`, `gzip`, `local`) and returns `{ backup, run }`
  (`run` carries `id`, `backupId`, `kind`, `status`, nullable `error`/
  `finishedAt`, timestamps). Invalid bodies answer `400 INVALID_ARGUMENT`
  (`invalid_backup_input`).
- `storage.volumeBackups.restore` (`POST .../{backupId}/restore`, scope
  `storage.write`) accepts strict `{ confirm: true, targetVolumeName? }` and
  returns `{ backupId, volumeName, restoredAt, source?, run, message }`;
  missing/false `confirm` answers `400 INVALID_ARGUMENT`
  (`invalid_restore_input`). `storage.volumeBackups.drill` (`POST
.../{backupId}/drill`, scope `storage.write`) verifies checksum and manifest
  and returns `{ backupId, status, checksumVerified, manifestValid,
restoredFileCount, message, run }`. `storage.volumeBackups.delete` (`DELETE
.../{backupId}`, scope `storage.write`) returns `{ deleted: true, backupId }`.
  Unknown ids answer `404 NOT_FOUND`; mutations accept `Idempotency-Key` and
  never echo credential values.
- `volumeSnapshots.list` (`GET /api/v1/volume-snapshots`, scope
  `storage.read`, query `limit?` 1..100 default 20, `cursor?`, `volumeName?`,
  `provider?`, `status?`) returns `{ operations, nextCursor, generatedAt }`.
  `volumeSnapshots.backup` (`POST /api/v1/volume-snapshots`, scope
  `storage.write`) accepts strict `{ volumeName, provider:
"kubernetes"|"nomad", snapshotClass? }` and returns `{ operation }`.
  `volumeSnapshots.restore` (`POST .../{operationId}/restore`, scope
  `storage.write`) accepts strict `{ confirm: true, targetVolumeName? }` and
  returns `{ operation }`; `volumeSnapshots.delete` (`DELETE
.../{operationId}`, scope `storage.write`) returns `{ deleted: true,
operation }`. Operations carry `id`, tenant/workload identity, `provider`,
  `volumeName`, `kind` (`backup|restore|delete|status`), truthful `status`
  (`pending|running|ready|failed|refused`), nullable `externalNamespace`/
  `externalName`/`externalUid`/`snapshotClass`/`artifactRef`/
  `restoreTargetVolume`/`checksum`/`error`, `sizeBytes`, typed `refusal`
  (`code`, nullable `dependency`/`manualPath`, `message`) and timestamps.
  Missing `confirm` answers `400 INVALID_ARGUMENT` (`invalid_restore_input`);
  malformed ids answer `400 INVALID_ARGUMENT` (`invalid_operation_id`); unknown
  operations answer `404 NOT_FOUND` (`reason: "operation_not_found"`).
  Providers are never faked; refusal/dependency/manual-path metadata is
  returned instead of false success, and mutations accept `Idempotency-Key`.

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
- `databases.credentials.list` (`GET /api/v1/databases/credentials`, scope
  `database.read`, query `limit?` 1..100 default 20, `cursor?`, `status?`)
  returns `{ leases, nextCursor, generatedAt }`. Lease rows carry `id`,
  `databaseId`, `engine`, `databaseName`, `username`, nullable `role`,
  `secretRef`, `generation`, `status` (`active|overlap|used|expired|revoked|
failed`), `issuedAt`, `expiresAt`, nullable `overlapExpiresAt`/`redeemedAt`/
  `revokedAt`; they never carry plaintext passwords or connection URLs.
- `databases.credentials.lease` (`POST /api/v1/databases/credentials/lease`,
  scope `database.write`) accepts strict `{ databaseId?, ttlSeconds?`
  60..86400 default 900, `overlapSeconds?` 0..3600, `role?` <= 64 chars } and
  returns the lease object directly. Unknown databases answer `404 NOT_FOUND`
  (`database_not_found`); invalid bodies answer `400 INVALID_ARGUMENT`
  (`invalid_lease_input`).
- `databases.credentials.redeem` (`POST /api/v1/databases/credentials/redeem`,
  scope `database.read`) accepts strict `{ leaseId }` and returns `{ leaseId,
databaseId, engine, host, port, databaseName, username, password, url,
generation, expiresAt, status: "active"|"overlap" }`. Plaintext credentials
  are returned only here for the bounded lease and are one-shot/redeemable while
  active; unknown/expired/revoked leases answer `404 NOT_FOUND`
  (`lease_not_found`). Invalid bodies answer `400 INVALID_ARGUMENT`
  (`invalid_redeem_input`).
- `databases.credentials.revoke` (`POST /api/v1/databases/credentials/revoke`,
  scope `database.write`) accepts strict `{ leaseId, reason?` <= 200 chars }
  and returns `{ leaseId, revoked: true, revokedAt }`; unknown leases answer
  `404 NOT_FOUND` (`lease_not_found`). `databases.connectionDelivery` (`GET
/api/v1/databases/connection-delivery`, scope `database.read`, query
  `databaseId?`) returns `{ databaseId, engine, credentialRef, source:
"managed_database_binding", files, env, mount, leaseRequired: true,
generatedAt }`. `files` (`env`/`dsn`, mode `0400`, `previousPath`), read-only
  `mount` and `env` contain no password and no password-bearing variable; the
  workload must redeem a lease to obtain credentials. Unknown databases answer
  `404 NOT_FOUND` (`database_not_found`), invalid queries `400
INVALID_ARGUMENT` (`invalid_query`).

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
  `dependency`, `manualPath`) without disclosing values. Refusals/errors for
  `secrets.*` remain typed (`code`/`reason`) and never echo secret values.
- `secrets.write` (`POST /api/v1/secrets/write`, scope `secrets.write`)
  accepts strict `{ name }` matching `^[A-Za-z][A-Za-z0-9._-]{0,127}$`,
  `value` 1..65536 bytes, `expectedVersion?` positive int, `stepUpProof?`, and returns
  `{ ref: "app-secret:<name>", name, version, sizeBytes, status: "active",
createdAt, rotatedAt: null }`; the write response never contains the value.
  Invalid bodies answer `400 INVALID_ARGUMENT`
  (`invalid_secret_write_input`).
- `secrets.bind` (`POST /api/v1/secrets/bind`, scope `secrets.write`) accepts
  strict `{ name, bindingName?, expiresSeconds?` 60..2592000,
  `stepUpProof?` } and returns `{ binding: { bindingId, ref, name,
bindingName, secretVersion, status: "active"|"revoked"|"expired", expiresAt,
lease } }` with a bounded `read` lease. `secrets.revoke` (`POST
/api/v1/secrets/revoke`, scope `secrets.write`) accepts strict `{ name,
bindingId?, reason?` <= 200 chars } and returns `{ revoked: true, ref,
revokedBindingIds, revokedLeaseIds }`. Invalid bodies answer `400
INVALID_ARGUMENT` (`invalid_secret_bind_input`/`invalid_secret_revoke_input`).
  Mutations accept `Idempotency-Key` and never return secret values.
- `secretBindings.list` (`GET /api/v1/secret-bindings`, scope
  `secrets.metadata`, query `limit?` 1..100 default 20, `cursor?`, `status?`)
  returns `{ bindings, nextCursor, generatedAt }` where each metadata row
  carries `id`, tenant identity, `grantId`, `platformSecretId`,
  `platformSecretKey`, `versionMode` (`pinned|latest`), nullable
  `pinnedVersion`, `status` (`active|revoked|expired`), nullable `expiresAt`/
  `rotatedAt`, `revision`, `createdBy` and timestamps; list rows never expose
  sealed references or plaintext values.
- `secretBindings.resolve` (`POST /api/v1/secret-bindings/resolve`, scope
  `secrets.read`) accepts strict `{ bindingId?, ref?, stepUpProof }` with
  `bindingId` or `ref` required (both must agree when supplied; proof
  `resourceRef` must be the binding id) and returns `{ bindingId, ref,
secretKind: "string"|"secret"|"file", value, platformSecretId,
platformSecretKey, version, versionId, lease, resolvedAt }`. Unknown bindings
  answer `404 NOT_FOUND` (`binding_not_found`), invalid bodies `400
INVALID_ARGUMENT` (`invalid_resolve_input`), and missing/invalid step-up proof
  is refused with `412 FAILED_PRECONDITION` (`step_up_required`) without
  disclosing the secret; resolved values are redacted from logs/audit.
- `stepUp.issue` (`POST /api/v1/secrets/step-up`, scope `secrets.read`)
  accepts strict `{ action: "secret.resolve"|"secret.bind"|"secret.reveal"|"secret.write",
resourceRef }` (ref <= 300 chars) and returns `{ proof, proofId, nonce,
action, resourceRef, issuedAt, expiresAt }` with a short bounded TTL. Invalid
  bodies answer `400 INVALID_ARGUMENT` (`invalid_step_up_input`). Platform
  secret bindings carry typed refusal metadata (`code`, `dependency`,
  `manualPath`) when the platform-managed secret cannot be served locally;
  dependencies and manual paths point operators at platform secret settings
  rather than fabricating a local secret.

### 4.12 Processes (`processes.*`)

- `processes.list` (`GET /api/v1/processes`, scope `processes.read`) returns
  `{ serviceId, deploymentId, environment, processes, quota, generatedAt }`.
  Each `runtimeProcess` carries identity (`id`, `serviceId`, `deploymentId`,
  `environment`, `workloadId`, `nodeId`), `name`, `image`, `imageDigest`,
  `command`, `status` (`starting|running|stopped|failed`), nullable
  `containerId`/`exitCode`/`stoppedAt`/`lastError`, limits (`pidsLimit`,
  `memoryBytes`, `nanoCpus`, `diskBytes`), `logConfig`
  (`{ driver: "json-file", maxSize, maxFile }`), `ownershipLabels`, expiry
  timestamps and optional `health` (`{ status: "healthy"|"unhealthy"|"unknown",
source: "engine"|"none", checkedAt: datetime|null, reason: string|null }`).
  `health` is probed live on get/list/start/signal; missing containers report
  `source: "none"`, `reason: "not_running"`; probe failures report honest
  `unknown` with a `probe_unavailable*` reason rather than failing reads.
  `quota` is `{ maxChildren, createRateLimitPerMinute, killSwitch,
execEnabled, execRequiresApproval }`.
- `processes.create` (`POST`, scope `processes.write`, strict input) accepts
  `{ name?, image, command, env?, ttlSeconds? }` where `image` MUST be a digest
  pinned reference (`<repo>@sha256:<64 lowercase hex>`), `name` matches
  `^[a-z0-9][a-z0-9-]*$` (max 32), `command` is 1..64 non-empty args and
  `ttlSeconds` is 60..86400 (default 3600). Strict unknown keys (ports, mounts,
  network, dockerSocket) are rejected `400 INVALID_ARGUMENT`. Hardening gates
  run before create/restart/start/exec/task: non-root numeric uid/gid,
  non-privileged, no added capabilities, `CapDrop` includes `ALL`, read-only
  rootfs, `no-new-privileges`, seccomp `RuntimeDefault`, workload network and
  no host binds/ports. The applied spec is persisted, and the created container
  is inspected before start; inspect mismatches remove the container, mark the
  row failed and answer `412 FAILED_PRECONDITION` (`hardening_not_applied`,
  `details.dependency: "process-engine"`); missing/unavailable engine inspect
  answers `503 UNAVAILABLE` (`process_engine_unavailable`) and never starts an
  unverified container. Other typed refusals: cosign enforcement unavailable →
  `412 FAILED_PRECONDITION` (`reason: "cosign_enforce_unavailable"`);
  default-deny egress policy unavailable → `412`
  (`egress_default_deny_unavailable`); image policy → `412`
  (`image_policy_unavailable`); kill switch → `412` (`kill_switch_enabled`);
  policy hardening reasons `run_as_root_forbidden`, `privileged_forbidden`,
  `capabilities_add_forbidden`, `capabilities_drop_required`,
  `readonly_rootfs_required`, `no_new_privileges_required`,
  `seccomp_profile_unsupported`; child quota → `429 RESOURCE_EXHAUSTED`
  (`quota_exceeded`, optional `retryAfterMs`); container engine outage →
  `503 UNAVAILABLE` (`engine_unavailable`, `details.dependency:
"process-engine"`); oversize → `413 RESOURCE_EXHAUSTED` (`payload_too_large`).
  Responses are `runtimeProcess`.
- `processes.get` (`GET /api/v1/processes/{processId}`), `processes.stop`
  (`POST .../stop`) and `processes.restart` (`POST .../restart`) return the
  updated `runtimeProcess`; unknown ids answer `404 NOT_FOUND`
  (`process_not_found`), malformed ids answer `400 INVALID_ARGUMENT`. Stop
  marks the process stopped and sets `stoppedAt`; restart rebuilds the hardened
  spec from the current policy, clears stop state and increments `restartCount`.
- `processes.start` (`POST /api/v1/processes/{processId}/start`, scope
  `processes.write`, idempotency key supported) returns the current process
  with live health when already running; otherwise it applies current policy,
  creates+verifies+starts a new container, refreshes TTL and emits
  `app.process.started`. Missing/unverifiable engine paths answer `503
UNAVAILABLE` (`process_engine_unavailable`) with `details.manualPath`.
- `processes.signal` (`POST /api/v1/processes/{processId}/signal`, scope
  `processes.write`, strict body `{ signal }` where signal is one of
  `SIGTERM|SIGKILL|SIGHUP|SIGINT|SIGUSR1|SIGUSR2|SIGSTOP|SIGCONT`, idempotency
  key supported) returns the process with live health and emits
  `app.process.signaled`. Non-running processes answer `412`
  (`process_not_running`); signals the Docker engine adapter cannot express
  answer `412` (`signal_unsupported`, `details.dependency: "docker-engine"`);
  engine outages answer `503` (`process_engine_unavailable`).
- `processes.policy.get` (`GET /api/v1/processes/policy`, scope
  `processes.read`) returns the full workload process policy:
  `{ maxChildren, createRateLimitPerMinute, killSwitch, execEnabled,
execRequiresApproval, taskCommandAllowlist, maxCpuNano, maxMemoryBytes,
runAsUid, runAsGid, privileged, capabilitiesDrop, capabilitiesAdd,
readonlyRootfs, noNewPrivileges, seccompProfile: "RuntimeDefault", revision }`.
  `processes.policy.update` (`POST /api/v1/processes/policy`, scope
  `processes.write`, strict partial body, at least one field, optional
  `revision` optimistic expected version) merges base policy and hardening
  policy rows, increments `revision`, audits `processes.policy.get|update` with
  actor/origin metadata, and rejects any weakening (`privileged: true`,
  non-empty `capabilitiesAdd`, `readonlyRootfs: false`,
  `noNewPrivileges: false`, non-`RuntimeDefault` `seccompProfile`, uid/gid ≤ 0)
  with `412 FAILED_PRECONDITION` (`hardening_policy_weakening_forbidden`,
  `details: { field, dependency: "process-policy", manualPath }`); dropping
  `ALL` answers `412` (`capabilities_drop_required`); stale `revision` answers
  `409 CONFLICT` (`row_version_conflict`); missing policy store answers `503`
  (`runtime_store_unavailable`).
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
optional `source` (`all|traefik|docker|kubernetes|nomad`, default `all`),
optional opaque `cursor` (1..1024 chars) and `limit` 1..200 (default 100).
Host attribution comes only from ingress routes and service domain mappings
owned by the caller's service in the verified credential tenant; callers cannot
query foreign tenants or unowned hosts.

The response is `{ serviceId, window, from, to, generatedAt, totalRequests,
sampleCount, truncated, nextCursor, statusClasses: { "1xx": n, "2xx": n,
"3xx": n, "4xx": n, "5xx": n }, hostnames: [{ hostname, requests }], paths:
[{ path, requests }], latency: { count, avgMs, p50Ms, p95Ms, maxMs, buckets:
[{ label, count }] }, events: [{ id, occurredAt, method, hostname, path,
status, statusClass, durationMs, bytes }], sources: [{ source, available,
status, eventCount?, dependency?, manualPath?, reason? }] }`. `sources` reports
honest availability for `traefik`, `docker`, `kubernetes` and `nomad`; selecting
an unavailable source filter yields empty aggregates/events rather than
fabricated data. `from`/`to` bound the requested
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
dependency/manual path details). `accessLog.sources`
(`GET /api/v1/access-log/sources`, feature `access_log`, scope
`access_log.read`) returns `{ sources: [{ source, available, status:
"available"|"unavailable"|"refused"|"not_checked", eventCount?, dependency?,
manualPath?, reason? }], generatedAt }` for the caller's own service. The
internal delegated routes are `GET /app/v1/runtime/access-log` and
`GET /app/v1/runtime/access-log/sources` (audience `runtime`, workload scope
`identity`).

### 4.18 Remote runtime gateway (`gateway.*`)

`gateway.tokenExchange` (`POST /api/v1/gateway/token`, feature `gateway`,
scope `gateway.exchange`, mutation) accepts a strict optional body
`{ audience?, scopes?, ttlSeconds?, nonce? }` (`audience` 1–200 chars,
`ttlSeconds` integer 60..3600 default 900, `scopes` up to 64 catalogue scopes,
`nonce` 1–200 chars). It exchanges the caller's verified workload credential
(or an app-instance token verified via the internal runtime-domain route
`POST /app/v1/runtime/gateway/app-instance/verify`) for a session token and
returns `{ sessionId, token, tokenType: "Bearer", principalKind:
"workload"|"app_instance", workloadId, serviceId, deploymentId, appInstanceId,
appInstanceLabel, organizationId, nodeId, audience, scopes, issuedAt,
expiresAt, jti }`. The raw session token is returned once (only a hash is
stored) and starts with `dgs_`; it is never logged, echoed in errors or cached
in idempotency state. `gateway.session` (`GET /api/v1/gateway/session`,
feature `gateway`, scope `gateway.read`) returns the same principal fields for
the current session plus `revokedAt` (ISO or `null`) without the token.
`gateway.revoke` (`POST /api/v1/gateway/revoke`, feature `gateway`, scope
`gateway.revoke`, mutation) accepts `{ sessionId?, jti?, all? }` selecting the
caller's own session(s) and returns `{ revoked, revokedAt, sessionIds }`;
`Idempotency-Key` is supported for the non-secret revoke result.

Typed failures: malformed body → `400 INVALID_ARGUMENT`
(`invalid_gateway_exchange_input`, `invalid_gateway_revoke_input`); missing,
expired, revoked or wrong-audience workload/app-instance credential →
`401 UNAUTHENTICATED` (advisory reasons such as `expired`, `revoked`,
`wrong_audience`); scope denial → `403 PERMISSION_DENIED`; unknown
session/jti → `404 NOT_FOUND` (`session_not_found`); audience mismatch →
`412 FAILED_PRECONDITION` (`gateway_audience_mismatch`); replayed nonce →
`409 CONFLICT` (`gateway_nonce_replayed`); exchange rate limit →
`429 RESOURCE_EXHAUSTED`; session/token store outage → `503 UNAVAILABLE`
(`gateway_store_unavailable`, retryable). `gateway_tls_unavailable` is a
listener-level refusal documented in §1 naming
`RUNTIME_GATEWAY_TLS_CERT_FILE`/`RUNTIME_GATEWAY_TLS_KEY_FILE` and the manual
certificate provisioning path; the gateway never silently binds plaintext.

### 4.19 App URLs, hostnames and TLS read model (`network.urls.list`, `network.hostnames.*`)

`network.urls.list` (`GET /api/v1/network/urls`, feature `network`, scope
`network.read`) returns `{ serviceId, deploymentId, environment,
organizationId, urls, sources, generatedAt }`. Each URL row has `{ id, scheme:
"https"|"http", host, path, url, targetPort, visibility:
"public"|"private"|"unknown", lane, source:
"ingress_route"|"service_domain_mapping"|"external_url", status:
"active"|"pending"|"disabled"|"unknown", verification: { status:
"verified"|"pending"|"unverified"|"unknown", method, checkedAt, verifiedAt,
reason }, ownership: { routeId, projectDomainId, mappingId, hostnameRequestId
}, tls: { enabled, status:
"valid"|"expiring"|"expired"|"missing"|"pending"|"unknown", provider, issuer,
sans, notBefore, notAfter, lastCheckedAt, source:
"assignment"|"domain_probe"|"route"|"none"|"unknown", reason } }`. `sources`
reports each of `ingress`, `domains`, `tls` and `bindings` as
`{ source, status: "available"|"empty"|"unavailable", dependency, manualPath,
reason }`; missing data is reported honestly as `unknown`/`empty`/`unavailable`
and never fabricated as verified or issued. A platform database failure answers
`503 UNAVAILABLE` (`runtime_store_unavailable` with
`details.dependency: "platform-database"`).

`network.hostnames.add` (`POST /api/v1/network/hostnames`, feature `network`,
scope `network.manage`, mutation) accepts strict `{ host, pathPrefix?,
scheme? }` (lowercase DNS host ≤ 253 chars, not an IP address; absolute path
prefix without query/fragment; default `/` and `https`) and returns
`{ request, recordName, recordValue, instructions, routingDependency,
routingManualPath }`. A new request is persisted as
`status: "pending_verification"` with a TXT record `_deployer-verify.<host>`
and deterministic record value; it reports `verification.method: "txt_record"`
and `routing: { status: "unrouted", provider, ref, refusal }` — it never claims
verified or routed. Invalid host/path/scheme answers `400 INVALID_ARGUMENT`
(`invalid_hostname_input`). `network.hostnames.verify` (`POST
/api/v1/network/hostnames/{requestId}/verify`, feature `network`, scope
`network.manage`, mutation) validates the UUID path, performs the DNS TXT
check, and returns `{ request, verification: { ok, reason, checkedAt,
recordName, recordValue } }`. Successful verification updates the request to
`verified_unrouted` when the route provider is missing and records the typed
refusal `{ code: "hostname_routing_unavailable", dependency:
"project-domain-manager", manualPath, message }` (never fake `routed`); DNS
failure or mismatch reports honest `failed`/`pending`. Unknown ids answer `404
NOT_FOUND` (`hostname_not_found`); malformed ids answer `400 INVALID_ARGUMENT`
(`invalid_request_id`). `network.hostnames.remove` (`DELETE
/api/v1/network/hostnames/{requestId}`, feature `network`, scope
`network.manage`, mutation) returns `{ removed: true }`, marks the caller's own
request `removed`, and revokes any applied route when available; cross-tenant
or unknown ids answer `404 NOT_FOUND`. Non-secret hostname mutations accept
`Idempotency-Key` with same-body replay and `409 CONFLICT`
(`idempotency_conflict`).

### 4.20 Webhooks (`webhooks.inbound.*`, `webhooks.outbound.*`)

Inbound procedures (feature `webhooks`): `webhooks.inbound.list` (`GET
/api/v1/webhooks/inbound`, scope `webhooks.read`) returns `{ serviceId,
deploymentId, environment, endpoints, generatedAt }`; each endpoint view has
`{ id, name, enabled, eventFilters, maxBodyBytes, rateLimitPerMinute,
forwardTimeoutMs, publicPath, publicBaseUrlConfigured, signingSecretRotatedAt,
createdAt, updatedAt }`. `webhooks.inbound.create` (`POST
/api/v1/webhooks/inbound`, scope `webhooks.manage`, mutation) takes strict
`{ name, enabled?, eventFilters?, maxBodyBytes?, rateLimitPerMinute?,
forwardTimeoutMs? }` (name 1–100, body 256..1048576 default 65536, rate
1..10000 default 60, timeout 100..60000 ms default 10000, up to 50 event
filters) and returns `{ endpoint, publicToken, publicPath, signingSecret,
webhookSecretHeader, signatureHeader }` with the token and signing secret
revealed **once** (only hashes/sealed values persist). `publicPath` is
`/app-webhooks/inbound/<token>`; the public raw receiver `POST
/app-webhooks/inbound/:token` is not a runtime procedure and answers unknown or
disabled tokens with a generic 404 (no oracle), verifies `x-deployer-signature:
t=<unix>,v1=<hex>` over the raw body, dedupes via `Idempotency-Key`/delivery
id, enforces body size (`413`), event filter, persisted rate limit (`429`) and
forwards to the app workload (missing forwarder → typed refusal
`webhook_forward_unavailable`, dependency `app-workload-forward`, manual
path). `webhooks.inbound.rotateSecret` (`POST
/api/v1/webhooks/inbound/{endpointId}/rotate-secret`, scope
`webhooks.manage`, mutation) accepts strict `{ rotateToken? }` (default false)
and returns `{ endpoint, signingSecret, publicToken, publicPath }`, rotating
the secret and optionally the public token/path (new values revealed once).
`webhooks.inbound.delete` (`DELETE /api/v1/webhooks/inbound/{endpointId}`,
scope `webhooks.manage`, mutation) returns `{ deleted: true }`.
`webhooks.inbound.deliveries` (`GET /api/v1/webhooks/inbound/deliveries`,
scope `webhooks.read`) accepts query `{ endpointId?, status?, limit? (1..100
default 50), cursor? }` and returns `{ deliveries, nextCursor, generatedAt }`;
status enum `received|forwarded|failed|refused|rejected|rate_limited|ignored`.

Outbound procedures: `webhooks.outbound.list` (`GET
/api/v1/webhooks/outbound`, scope `webhooks.read`) returns `{ serviceId,
deploymentId, environment, subscriptions, generatedAt }` where a subscription
view is `{ id, name, url, enabled, eventFilters, timeoutMs, maxAttempts,
backoffBaseMs, backoffMaxMs, secretRotatedAt, createdAt, updatedAt }`.
`webhooks.outbound.create` (`POST /api/v1/webhooks/outbound`, scope
`webhooks.manage`, mutation) takes strict `{ name, url, eventFilters?,
enabled?, timeoutMs?, maxAttempts?, backoffBaseMs?, backoffMaxMs?, secret? }`
(URL must be `http(s)://...`, SSRF-blocked private/loopback targets refused;
timeout 100..30000 ms default 10000, attempts 1..20 default 5, backoff
100..60000 base default 1000, max up to 3600000 default 60000 and ≥ base) and
returns `{ subscription, signingSecret, signatureHeader }` with the secret
revealed once. `webhooks.outbound.delete` (`DELETE
/api/v1/webhooks/outbound/{subscriptionId}`, scope `webhooks.manage`,
mutation) returns `{ deleted: true }`. `webhooks.outbound.deliveries` (`GET
/api/v1/webhooks/outbound/deliveries`, scope `webhooks.read`) accepts query
`{ subscriptionId?, status?, limit?, cursor? }` and returns `{ deliveries,
nextCursor, generatedAt }`; outbound delivery rows carry `{ id, subscriptionId,
eventId, eventType, payload, status, attempts, maxAttempts, nextAttemptAt,
lastStatusCode, lastError, refusal, deliveredAt, completedAt, createdAt,
updatedAt }` with status
`pending|delivering|retrying|delivered|failed|dead_letter|refused`. Outbound
worker retries with exponential backoff up to `maxAttempts`, dedupes on
`(subscription_id, event_id)`, records leases/dead-letter rows and redacted
errors, and reports unavailable transport as typed refusal
`webhook_delivery_unavailable` (`outbound-network` + manual path).

Typed failures across webhook procedures: invalid body/query →
`400 INVALID_ARGUMENT` (`invalid_webhook_endpoint_input`,
`invalid_webhook_subscription_input`, `invalid_rotate_secret_input`,
`invalid_query`, `webhook_url_blocked`); unknown endpoint/subscription →
`404 NOT_FOUND` (`webhook_endpoint_not_found`,
`webhook_subscription_not_found`); malformed ids → `400`
(`invalid_endpoint_id`, `invalid_subscription_id`); unsupported store →
`503 UNAVAILABLE`. Secret-returning mutations reveal secrets once and are
never persisted in plaintext; delivery errors never contain response bodies,
tokens or signing secrets.

### 4.21 CDN purge self-service (`cdn.purges.*`)

`cdn.purges.create` (`POST /api/v1/cdn/purges`, feature `cdn`, scope
`cdn.write`, mutation) accepts strict `{ kind: "all"|"urls"|"tags"|"prefix",
urls?, tags?, prefixes?, dryRun? }` (up to 100 targets each; `urls` requires
≥1 URL, `tags` requires ≥1 tag, `prefix` requires prefixes starting `/`,
`all` accepts no targets; invalid combinations → `400 INVALID_ARGUMENT`
`invalid_cdn_purge_input`) and returns `{ request, dryRun, plan: { hosts,
configs: [{ configId, host, provider }], providerConfigured, refusal } }`.
`dryRun: true` returns `request: null` with the planned hosts/configs and no
side effects; a real request persists a purge request ledger row and returns
the persisted request with `status: "pending"|"succeeded"|"partial"|"failed"|
"refused"`, per-host `hostResults: [{ host, configId, provider, status:
"purged"|"failed"|"refused", reasonCode, detail }]`, `hosts`, `configIds`,
`targets`, `refusal`, `idempotencyKey`, `requestFingerprint`, timestamps and
`completedAt`. The provider is called via the configured
`CdnPurgeProviderPort`; the service never claims `purged` unless the provider
confirms it. Unmanaged hosts yield typed refusal `cdn_host_unmanaged`
(`cdn-configuration` + manual path); missing provider configuration yields
`cdn_provider_unavailable` (`CDN_PURGE_ENDPOINT`/`CDN_PURGE_TOKEN` + manual
path). `Idempotency-Key` replays the same key + body and answers `409 CONFLICT`
(`idempotency_conflict`) for a different body. `cdn.purges.list` (`GET
/api/v1/cdn/purges`, feature `cdn`, scope `cdn.read`) accepts query
`{ status?, limit? (1..100 default 50), cursor? }` and returns `{ purges,
nextCursor, generatedAt }`; `cdn.purges.get` (`GET
/api/v1/cdn/purges/{purgeId}`, scope `cdn.read`) returns one purge request or
`404 NOT_FOUND` (`purge_not_found`) for unknown/foreign ids. Quota/rate limits
answer `429 RESOURCE_EXHAUSTED`; store outages answer `503 UNAVAILABLE`.

### 4.22 Dynamic sidecars & public child ports (`sidecars.*`, `network.ports.*`)

Sidecars (feature `sidecars`, scopes `sidecars.read`/`sidecars.manage`) are
persisted child workloads bound to the caller's service/deployment. A sidecar
view carries `{ id, serviceId, deploymentId, environment, workloadId, nodeId,
parentProcessId, name, image, imageDigest, command, status:
"starting"|"running"|"stopped"|"failed"|"removed", containerId, exitCode,
restartCount, pidsLimit, memoryBytes, nanoCpus, diskBytes, spec,
ownershipLabels, expiresAt, stoppedAt, removedAt, lastError, health:
{ status: "healthy"|"unhealthy"|"unknown", source: "engine"|"none", reason },
createdAt, updatedAt }`. `sidecars.list` (`GET /api/v1/sidecars`, scope
`sidecars.read`) returns `{ serviceId, deploymentId, environment, sidecars,
quota: { maxSidecars, active }, generatedAt }`. `sidecars.create` (`POST
/api/v1/sidecars`, scope `sidecars.manage`, mutation) requires a strict body
with digest-pinned `image` (`repo@sha256:<64 hex>`), non-empty `command`, and
optional `name`, `parentProcessId`, `env`, `envRefs`, `envRefProofs`, `ports`, `volumes`,
`resources`, `hardening`, `readiness`, `restartPolicy` (`no|on_failure|always`
default `no`), `ttlSeconds` (60..86400 default 3600). Hardening cannot weaken
the workload policy (privileged, root UID, additive capabilities,
writable-rootfs override, disabled no-new-privileges or non-default seccomp →
`400 INVALID_ARGUMENT` `hardening_weakened` / `process-policy` gate); resource
limits must stay within policy; foreign parent processes answer `404`; sidecar
quota exhaustion answers `429 RESOURCE_EXHAUSTED`. Missing secret resolver /
engine failure answers `503 UNAVAILABLE` (`secret_binding_unavailable` with
`platform-secrets` + manual path, `process_engine_unavailable` with
`process-engine`). `sidecars.get` (`GET /api/v1/sidecars/{sidecarId}`, scope
`sidecars.read`) returns the sidecar or `404 NOT_FOUND`
(`sidecar_not_found`); `sidecars.start`/`sidecars.stop` (`POST
/api/v1/sidecars/{sidecarId}/start|stop`, scope `sidecars.manage`, mutations)
drive the engine and return the updated view; `sidecars.logs` (`GET
/api/v1/sidecars/{sidecarId}/logs`, scope `sidecars.read`, non-stream bounded
snapshot) accepts query `{ after?, tail? (0..500 default 100), limit?
(1..500 default 100) }` and returns `{ sidecarId, lines: [{ id, sidecarId,
at, stream: "stdout"|"stderr", level: "debug"|"info"|"warn"|"error", message }],
generatedAt }` with secrets redacted; `sidecars.remove` (`DELETE
/api/v1/sidecars/{sidecarId}`, scope `sidecars.manage`, mutation) stops/removes
the container snapshot, marks `removed` and returns `{ removed: true }`.
Malformed ids/body/query answer `400 INVALID_ARGUMENT`
(`invalid_sidecar_id`, `invalid_sidecar_input`, `invalid_query`). Sidecar TTL
expiry is handled by the H04 GC (stop/remove, status stopped, `error:
"ttl_expired"`).

Public child ports use feature `network` + scopes `network.read`/`network.manage`.
`network.ports.list` (`GET /api/v1/network/ports`, scope `network.read`)
returns `{ serviceId, deploymentId, environment, publications, quota: {
maxActive, active }, generatedAt }`. A publication carries `{ id, leaseId,
targetPort, publicPort, publicHost, protocol: "tcp"|"udp", publicUrl, status:
"allocated"|"exposed"|"refused"|"released"|"expired", processId, sidecarId,
ingress: { provider, routeId, routeName }, refusal, expiresAt, releasedAt,
createdAt, updatedAt }`. `network.ports.allocate` (`POST
/api/v1/network/ports`, scope `network.manage`, mutation) takes `{ targetPort
(1..65535), protocol?, processId?, sidecarId?, publicHost?, ttlSeconds?
(60..86400 default 3600) }` and allocates a public port from the configured
pool (`RUNTIME_APP_PUBLIC_PORT_POOL_START`/`END`); missing pool configuration
is a typed refusal `public_port_pool_unavailable` (`public-port-pool` +
manual path), lease conflict/exhaustion answers `409 CONFLICT`
(`port_lease_conflict`/`port_pool_exhausted`), quota answers `429
RESOURCE_EXHAUSTED`, and malformed input answers `400 INVALID_ARGUMENT`
(`invalid_port_allocate_input`). `network.ports.expose` (`POST
/api/v1/network/ports/{publicationId}/expose`, scope `network.manage`,
mutation) accepts optional `{ publicHost? }` and configures the ingress route;
success returns the publication `exposed` with `publicUrl` and `ingress`
provider/route ids, while a missing live ingress provider records the typed
refusal `ingress_provider_unavailable` (`ingress-provider`/`fleet-ingress` +
manual path) and never fakes exposure. `network.ports.release` (`POST
/api/v1/network/ports/{publicationId}/release`, scope `network.manage`,
mutation) revokes the route (missing provider records typed refusal) and
releases the port lease, returning the `released` publication. Unknown ids
answer `404 NOT_FOUND` (`publication_not_found`), inactive releases `412
FAILED_PRECONDITION` (`publication_not_active`), and non-secret port mutations
accept `Idempotency-Key` with `409 CONFLICT` (`idempotency_conflict`) on a
different body. Publications/leases past `expiresAt` are expired by the H04 GC
and marked `expired`.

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

## 7. Server-sent events (`logs.stream`, `logs.historyStream`, `logs.tail`, `metrics.stream`, `config.watch`, `flags.watch`, `processes.logs`, `events.lifecycle`)

`GET /api/v1/logs/stream` (operationId `logs.stream`) is the live log stream.
`GET /api/v1/logs/history/stream` (operationId `logs.historyStream`) is the
persisted log history stream; it uses the same framing/resume rules with query
`after`, `tail` (0..500), `level`, `stream`, `text` and `fields`, replaying
`runtimeLogHistoryLine` frames then handing off to live frames before `close`.
`logs.tail` (`/api/v1/logs/tail`, operationId `logs.tail`) emits
`runtimeLogTailEvent` frames (`type: line|error|end`) with opaque `tail_`
cursor ids, query modes/filters and typed terminal end events; `metrics.stream`
(`/api/v1/metrics/stream`, operationId `metrics.stream`) emits
`runtimeMetricStreamEvent` frames (`type: sample|error|end`) with opaque `msm_`
cursor ids and optional histogram buckets. Both terminate with `event: close`
and reject malformed cursors before the SSE response starts (`400
invalid_cursor`).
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
- **Remote gateway pass-through.** The remote HTTPS runtime gateway (§1,
  §4.18) proxies every existing SSE procedure (`logs.stream`,
  `logs.historyStream`, `logs.tail`, `metrics.stream`, `config.watch`,
  `flags.watch`, `processes.logs`, `events.lifecycle`) byte-for-byte after
  authenticating the session token and
  enforcing scope/feature checks. It preserves `text/event-stream` framing,
  `event:`/`id:`/`data:` lines, heartbeat comment lines, `retry:` hints,
  `Last-Event-ID`/`after` resume precedence, backpressure, terminal
  `close`/`error` frames and client cancellation (an aborted proxied request
  cancels the upstream stream). No new SSE procedures or stream-specific
  framing are added by the gateway; upstream/response timeouts and SSE silence
  timeouts terminate the proxied stream with the canonical error/close
  behavior instead of buffering or faking completion.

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
TOKEN="$(cat "${DEPLOYER_RUNTIME_TOKEN_FILE:-/run/deployer-runtime-token/token}")"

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
  The checked-in suite currently contains **349** vectors: every procedure
  (134 total, including the 30 H04 `gateway`/`network`/`webhooks`/`cdn`/
  `sidecars` procedures and 14 H05 `logs.tail`, `metrics.*`/collectors,
  `accessLog.sources`, `config.history`/`watchPoll` and
  `flags.history`/`watchPoll`/`evaluateBatch` procedures) has at least one
  `unary`/`sse` success vector and targeted `auth`/`error` vectors, with
  additional `error` vectors for H04/H05 invalid/unknown/blocked inputs and the
  existing conformance categories unchanged.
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

- Real protocol shapes: `GET /api/v1/meta`, `GET /api/v1/meta/whoami`
  (conformance principal with deterministic claims `gen: 1`,
  `exp: 1900000000`, `jti: "cred_conformance_1"`, `aud: "deployer-runtime"`,
  `nodes: ["node_conformance"]`, advertised `features`, unrestricted
  `effectivePolicy` and `runtime_defaults` `quota`),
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
no-samples` → null totals/quota; `runtime-policy` → `source:
"runtime_policy"` with policy metadata; `quota-policy-unavailable` → `503
UNAVAILABLE` `reason: "quota_policy_unavailable"`), `GET /api/v1/health` (seeded `hrec_1`
  report, `hrec_<n>` cursor rules; `x-deployer-test-case: no-health`),
  `POST /api/v1/health/report` (derived liveness/readiness/transition, runner
  validation, idempotency), `GET /api/v1/config`,
  `GET /api/v1/config/watch` (one `message` frame with id `rev_conformance_1`
  then `close`), `GET /api/v1/flags`,
  `POST /api/v1/flags/evaluate` (fixture flag `checkout.new`), and
  `GET /api/v1/flags/watch` (one `message` frame with id
  `flags_conformance_1` then `close`). Feature set configurable at start
  (default all 22 served features: `identity`, `discovery`, `config`, `flags`,
  `logs`, `metrics`, `usage`, `health`, `storage`, `database`, `secrets`,
  `processes`, `jobs`, `schedules`, `events`, `auth`, `access_log`, `gateway`,
  `network`, `webhooks`, `cdn`, `sidecars`); a call for an unadvertised
  feature answers 412 with `details`. Storage/database/secrets fixtures cover volumes,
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
  non-`peer` audience → 403 `wrong_audience`), `GET /api/v1/access-log`
  (one fixture event for owned host `api.example.com`; windows `1h|6h|24h|7d`;
  `al_<n>` cursors; test cases `source-unconfigured` → 412 and `unavailable`
  → 503; unowned host → 403 `host_not_owned`; malformed cursor → 400
  `invalid_cursor`; `al_0` → 412 `cursor_expired`) and
  `GET /api/v1/access-log/sources` (traefik available, docker unavailable,
  kubernetes/nomad refused). H05 fixtures cover `GET /api/v1/logs/tail`
  (`tail_<n>` cursors over `cur_1`..`cur_4`, `line`/`end` events,
  `x-deployer-test-case: stream-error` mid-stream `error` event), `POST
/api/v1/metrics/emit` (deterministic sample ids), `GET
/api/v1/metrics/stream` (`container.cpu` `ms_1`/`ms_2`, `container.memory`
  `ms_3`, opaque `msm_` cursors), scrape-config get/set/delete (default
  `version: 0`; `x-deployer-test-case: provider-refused` reports honest
  refusal; `expectedVersion` mismatch → 409 `version_conflict`), collectors
  list/run (five collectors; `metric-history` succeeds, Kubernetes/Nomad
  collectors refuse with `collector_dependency_missing`), config/flags history
  (`wcur_<kind>_0000` expired, malformed cursor invalid,
  `wcur_<kind>_0001`/`0002` pages), config/flags `watch/poll` (200 with
  event/snapshot; conditional `If-None-Match`/`If-Modified-Since` → typed
  `httpStatus: 304` body with `ETag`/`Last-Modified` headers), and `POST
/api/v1/flags/evaluate-batch` (ordered results with per-item
  `invalid_flag_key` errors). H03 fixtures cover storage
  free-space stat, volume backup list/get/create/restore/drill/delete,
  `app-secret` write/bind/revoke, platform secret binding list/resolve and
  step-up proof issue, database credential lease/list/redeem/revoke and
  password-free connection delivery, and native volume snapshot
  list/backup/restore/delete (deterministic conformance ids
  `00000000-0000-4000-8000-0000000000d1`/`d2`, `e2`..`e7`, `f1`..`f4`/`f6`).
  H04 fixtures cover `POST /api/v1/gateway/token` (deterministic
  `dgs_conformance_session_token` session `...0902`, `principalKind:
"workload"`, audience `runtime-gateway`, fixed `2026-01-02T00:00:00.000Z`
  timestamps and 900 s expiry), `GET /api/v1/gateway/session` (same session
  view with `revokedAt: null`), `POST /api/v1/gateway/revoke` (seeded session
  `...0902`; unknown session/jti → 404 `session_not_found`), the URL read
  model fixture (`https://api.example.com/` active route with valid TLS,
  `https://www.example.com/app` domain mapping with expiring TLS, sources
  `ingress`/`domains`/`tls` available and `bindings` empty), hostname requests
  (`...0911` pending `app.conformance.example`, `...0912`
  `remove.conformance.example`; add/verify → `verified_unrouted` with
  `hostname_routing_unavailable`, remove → `{ removed: true }`), port
  publications (seed `...0922` lease `...0921`, public port `30080`; allocate
  returns `...0923`/port `30081`; expose/release mutate the seed), inbound
  webhooks (seed endpoint `...0931`, deletable `...0933`; encrypted-looking
  deterministic fixture tokens/secrets such as `whpub_conformance_inbound` and
  `whsec_conformance_inbound_secret`; seeded delivery `...0951`), outbound
  subscriptions (seed `...0941`, deletable `...0942`; seeded delivery `...0961`;
  loopback/private target URLs → 400 `webhook_url_blocked`), CDN purges (seed
  purged request `...0971` with config `...0972`; created purge `...0981`;
  dry-run returns `request: null` and the same plan), and sidecars (seed
  `...09a1` running, removable seed `...09a3`, created `...09a4`; logs snapshot
  line `slog_conformance_1` with redacted message; hardening weakening → 400
  `hardening_weakened`). H04 error/auth fixtures also cover malformed/unknown
  resource ids and invalid query parameters for every new resource family.
- Conformance fixtures under `/api/v1/conformance/...`: `unary`,
  `empty-body`, `no-content`, `length`, `echo`, `items` (pagination),
  `idempotent` (pre-seeded key `idem-seed` so replay/conflict are standalone),
  `errors/{CODE}` for all 11 taxonomy codes, `rate-limit`, `slow?delayMs=`
  (deadline), `socket/close-early` (peer close), and `sse/{basic,split-chunks,
crlf,multiline-data,comments,retry,heartbeat,resume,slow-consumer,error}`.
- Built-in token fixtures: `test-token`/`tok_valid` (legacy scopes
  `identity`, `discovery`, `logs.read`), `tok_app_full` (all scopes including
  `config.read`, `flags.read`, `logs.write`, `metrics.read`, `metrics.write`,
  `usage.read`, `health.read`, `health.report`, `storage.read`, `storage.write`,
  `database.read`, `database.write`, `secrets.metadata`, `secrets.read`,
  `secrets.write`, `secrets.rotate`, `processes.read`, `processes.write`,
  `processes.exec`, `jobs.read`, `jobs.write`, `schedules.read`,
  `schedules.manage`, `events.read`, `events.publish`, `auth.peer`,
  `auth.verify`, `access_log.read`, `gateway.exchange`, `gateway.read`,
  `gateway.revoke`, `network.read`, `network.manage`, `webhooks.read`,
  `webhooks.manage`, `cdn.read`, `cdn.write`, `sidecars.read`,
  `sidecars.manage` and additive organization/environment ids),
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
