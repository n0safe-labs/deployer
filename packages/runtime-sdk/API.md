# `@deployer/runtime-sdk` API reference

> Generated from `protocol/openapi.json` by `packages/runtime-sdk/scripts/generate-api-reference.ts`.
> Do not edit by hand: run `bun run docs:api` in `packages/runtime-sdk`.

OpenAPI document: **Deployer Runtime API** (version `1.0.0`).

## Protocol v1 transport contract

- Prefix: `/api`; the OpenAPI paths below already include it.
- Authentication: every procedure requires `Authorization: Bearer <workload token>`; `meta.info` authenticates too and is the only pre-negotiation call.
- Request header: `x-deployer-runtime-version: 1` on every request (missing/unsupported -> HTTP 426 `FAILED_PRECONDITION` with `x-deployer-runtime-version-min`/`-max`).
- Optional headers: `x-deployer-timeout-ms` (per-call deadline), `Idempotency-Key` (mutations), `x-deployer-subject-id` (flag evaluation/subject context), `traceparent` (W3C trace propagation), `Last-Event-ID` (SSE resume; `after` query wins).
- Response headers: `x-deployer-runtime-version`, `x-request-id`.
- Error envelope: `{ code, message, requestId?, reason?, retryable?, retryAfterMs?, minVersion?, maxVersion?, actualVersion?, details?, data? }`; tokens are redacted recursively.
- Feature gating: `meta.info` advertises `{ protocolVersion, minProtocolVersion, maxProtocolVersion, features }`; `meta.*` (including `meta.deployment`) -> `identity`, `discovery.*` (including `discovery.wait`) -> `discovery`, `config.*` -> `config`, `flags.*` -> `flags`, `logs.*` -> `logs`, `metrics.*` -> `metrics`, `usage.*` -> `usage`, `health.*` -> `health`, `storage.*` -> `storage`, `databases.*` -> `database`, `secrets.*` -> `secrets`, `processes.*` -> `processes`, `jobs.*` -> `jobs`, `schedules.*` -> `schedules`, `events.*` -> `events`, `auth.peerAssertion`/`auth.peerVerify` -> `auth`, `accessLog.query` -> `access_log`. An unsupported feature is a 412 `FAILED_PRECONDITION` with `details.feature` (or a client-side `RuntimeProtocolError` with reason `feature-unsupported`).
- SSE framing: `text/event-stream`, frames `event: message`, `id: <opaque cursor>`, `data: <JSON>`; `: comment` heartbeats; `event: close` and `event: error`; 45 000 ms silence timeout.

### Canonical error codes

| Code | HTTP status |
| --- | --- |
| `INVALID_ARGUMENT` | 400 |
| `UNAUTHENTICATED` | 401 |
| `PERMISSION_DENIED` | 403 |
| `NOT_FOUND` | 404 |
| `CONFLICT` | 409 |
| `FAILED_PRECONDITION` | 412 |
| `RESOURCE_EXHAUSTED` | 429 |
| `UNAVAILABLE` | 503 |
| `DEADLINE_EXCEEDED` | 504 |
| `INTERNAL` | 500 |
| `ABORTED` | 408 |

## Endpoints

### `GET /api/v1/access-log`

- Operation ID: `accessLog.query`
- Summary: List runtimeAccessLogs
- Description: Retrieve a list of runtimeAccessLogs
- Auth: Bearer workload token
- Version header: `x-deployer-runtime-version: 1` required
- Parameters:
  - `X-Deployer-Runtime-Version` (header, required): string
  - `X-Request-Id` (header, optional): string
  - `X-Deployer-Timeout-Ms` (header, optional): string
  - `window` (query, optional): enum("1h", "6h", "24h", "7d")
  - `hostname` (query, optional): string
  - `cursor` (query, optional): string
  - `limit` (query, optional): integer
- Request body: none
- Responses:
  - `200` `application/json` — OK: object { events: array<{ bytes: integer | null; durationMs: integer | null; hostname: string; id: string; method: string; occurredAt: string; path: string; status: integer; statusClass: enum("1xx", "2xx", "3xx", "4xx", "5xx") }>; from: string; generatedAt: string; hostnames: array<{ hostname: string; requests: integer }>; latency: { avgMs: number | null; buckets: array<{ count: integer; label: string }>; count: integer; maxMs: number | null; p50Ms: number | null; p95Ms: number | null }; nextCursor: unknown; paths: array<{ path: string; requests: integer }>; sampleCount: integer; serviceId: string; statusClasses: { 1xx: integer; 2xx: integer; 3xx: integer; 4xx: integer; 5xx: integer }; to: string; totalRequests: integer; truncated: boolean; window: enum("1h", "6h", "24h", "7d") }
  - `400` `application/json` — Invalid argument (400 INVALID_ARGUMENT).: `RuntimeErrorBody`
  - `401` `application/json` — Missing, malformed or rejected bearer token (401 UNAUTHENTICATED).: `RuntimeErrorBody`
  - `403` `application/json` — Token lacks a required scope (403 PERMISSION_DENIED).: `RuntimeErrorBody`
  - `404` `application/json` — Resource not found (404 NOT_FOUND).: `RuntimeErrorBody`
  - `408` `application/json` — Request aborted (408 ABORTED).: `RuntimeErrorBody`
  - `409` `application/json` — Conflicting state or Idempotency-Key reuse with a different body (409 CONFLICT).: `RuntimeErrorBody`
  - `412` `application/json` — Precondition or advertised runtime feature not supported (412 FAILED_PRECONDITION).: `RuntimeErrorBody`
  - `413` `application/json` — Request body exceeds the body limit (413 RESOURCE_EXHAUSTED).: `RuntimeErrorBody`
  - `426` `application/json` — Missing, non-numeric or unsupported X-Deployer-Runtime-Version (426 FAILED_PRECONDITION).: `RuntimeVersionMismatchError`
  - `429` `application/json` — Rate limited or quota exceeded; `retryAfterMs` may be present (429 RESOURCE_EXHAUSTED).: `RuntimeErrorBody`
  - `500` `application/json` — Internal server error (500 INTERNAL).: `RuntimeErrorBody`
  - `503` `application/json` — Runtime temporarily unavailable (503 UNAVAILABLE).: `RuntimeErrorBody`
  - `504` `application/json` — Request deadline exceeded (504 DEADLINE_EXCEEDED).: `RuntimeErrorBody`

### `POST /api/v1/auth/peer-assertion`

- Operation ID: `auth.peerAssertion`
- Auth: Bearer workload token
- Version header: `x-deployer-runtime-version: 1` required
- Parameters:
  - `X-Deployer-Runtime-Version` (header, required): string
  - `X-Request-Id` (header, optional): string
  - `X-Deployer-Timeout-Ms` (header, optional): string
- Request body: required
  - `application/json`: object { audience: string; scopes: array<string>; targetServiceId: string; ttlSeconds?: integer }
- Responses:
  - `200` `application/json` — OK: object { assertion: string; audience: string; expiresAt: string; keyGeneration: integer; keyId: string; sourceServiceId: string; targetServiceId: string; tokenType: const "Bearer" }
  - `400` `application/json` — Invalid argument (400 INVALID_ARGUMENT).: `RuntimeErrorBody`
  - `401` `application/json` — Missing, malformed or rejected bearer token (401 UNAUTHENTICATED).: `RuntimeErrorBody`
  - `403` `application/json` — Token lacks a required scope (403 PERMISSION_DENIED).: `RuntimeErrorBody`
  - `404` `application/json` — Resource not found (404 NOT_FOUND).: `RuntimeErrorBody`
  - `408` `application/json` — Request aborted (408 ABORTED).: `RuntimeErrorBody`
  - `409` `application/json` — Conflicting state or Idempotency-Key reuse with a different body (409 CONFLICT).: `RuntimeErrorBody`
  - `412` `application/json` — Precondition or advertised runtime feature not supported (412 FAILED_PRECONDITION).: `RuntimeErrorBody`
  - `413` `application/json` — Request body exceeds the body limit (413 RESOURCE_EXHAUSTED).: `RuntimeErrorBody`
  - `426` `application/json` — Missing, non-numeric or unsupported X-Deployer-Runtime-Version (426 FAILED_PRECONDITION).: `RuntimeVersionMismatchError`
  - `429` `application/json` — Rate limited or quota exceeded; `retryAfterMs` may be present (429 RESOURCE_EXHAUSTED).: `RuntimeErrorBody`
  - `500` `application/json` — Internal server error (500 INTERNAL).: `RuntimeErrorBody`
  - `503` `application/json` — Runtime temporarily unavailable (503 UNAVAILABLE).: `RuntimeErrorBody`
  - `504` `application/json` — Request deadline exceeded (504 DEADLINE_EXCEEDED).: `RuntimeErrorBody`

### `POST /api/v1/auth/peer/verify`

- Operation ID: `auth.peerVerify`
- Auth: Bearer workload token
- Version header: `x-deployer-runtime-version: 1` required
- Parameters:
  - `X-Deployer-Runtime-Version` (header, required): string
  - `X-Request-Id` (header, optional): string
  - `X-Deployer-Timeout-Ms` (header, optional): string
- Request body: required
  - `application/json`: object { assertion: string; audience: string }
- Responses:
  - `200` `application/json` — OK: object { audience: string; deploymentId: string; environment: string; environmentId: string; expiresAt: string; issuedAt: string; jti: string; keyGeneration: integer; keyId: string; organizationId: string; projectId: string; requestId: string; scopes: array<string>; sourceServiceId: string; targetServiceId: string; traceparent: unknown; verified: const true; workloadId: string }
  - `400` `application/json` — Invalid argument (400 INVALID_ARGUMENT).: `RuntimeErrorBody`
  - `401` `application/json` — Missing, malformed or rejected bearer token (401 UNAUTHENTICATED).: `RuntimeErrorBody`
  - `403` `application/json` — Token lacks a required scope (403 PERMISSION_DENIED).: `RuntimeErrorBody`
  - `404` `application/json` — Resource not found (404 NOT_FOUND).: `RuntimeErrorBody`
  - `408` `application/json` — Request aborted (408 ABORTED).: `RuntimeErrorBody`
  - `409` `application/json` — Conflicting state or Idempotency-Key reuse with a different body (409 CONFLICT).: `RuntimeErrorBody`
  - `412` `application/json` — Precondition or advertised runtime feature not supported (412 FAILED_PRECONDITION).: `RuntimeErrorBody`
  - `413` `application/json` — Request body exceeds the body limit (413 RESOURCE_EXHAUSTED).: `RuntimeErrorBody`
  - `426` `application/json` — Missing, non-numeric or unsupported X-Deployer-Runtime-Version (426 FAILED_PRECONDITION).: `RuntimeVersionMismatchError`
  - `429` `application/json` — Rate limited or quota exceeded; `retryAfterMs` may be present (429 RESOURCE_EXHAUSTED).: `RuntimeErrorBody`
  - `500` `application/json` — Internal server error (500 INTERNAL).: `RuntimeErrorBody`
  - `503` `application/json` — Runtime temporarily unavailable (503 UNAVAILABLE).: `RuntimeErrorBody`
  - `504` `application/json` — Request deadline exceeded (504 DEADLINE_EXCEEDED).: `RuntimeErrorBody`

### `GET /api/v1/config`

- Operation ID: `config.get`
- Summary: Get runtimeConfigSnapshot by id
- Description: Retrieve a specific runtimeConfigSnapshot by their id
- Auth: Bearer workload token
- Version header: `x-deployer-runtime-version: 1` required
- Parameters:
  - `X-Deployer-Runtime-Version` (header, required): string
  - `X-Request-Id` (header, optional): string
  - `X-Deployer-Timeout-Ms` (header, optional): string
- Request body: none
- Responses:
  - `200` `application/json` — OK: object { env: object; etag: string; redactedKeys: array<string>; revision: string; settings: object; updatedAt: string }
  - `400` `application/json` — Invalid argument (400 INVALID_ARGUMENT).: `RuntimeErrorBody`
  - `401` `application/json` — Missing, malformed or rejected bearer token (401 UNAUTHENTICATED).: `RuntimeErrorBody`
  - `403` `application/json` — Token lacks a required scope (403 PERMISSION_DENIED).: `RuntimeErrorBody`
  - `404` `application/json` — Resource not found (404 NOT_FOUND).: `RuntimeErrorBody`
  - `408` `application/json` — Request aborted (408 ABORTED).: `RuntimeErrorBody`
  - `409` `application/json` — Conflicting state or Idempotency-Key reuse with a different body (409 CONFLICT).: `RuntimeErrorBody`
  - `412` `application/json` — Precondition or advertised runtime feature not supported (412 FAILED_PRECONDITION).: `RuntimeErrorBody`
  - `413` `application/json` — Request body exceeds the body limit (413 RESOURCE_EXHAUSTED).: `RuntimeErrorBody`
  - `426` `application/json` — Missing, non-numeric or unsupported X-Deployer-Runtime-Version (426 FAILED_PRECONDITION).: `RuntimeVersionMismatchError`
  - `429` `application/json` — Rate limited or quota exceeded; `retryAfterMs` may be present (429 RESOURCE_EXHAUSTED).: `RuntimeErrorBody`
  - `500` `application/json` — Internal server error (500 INTERNAL).: `RuntimeErrorBody`
  - `503` `application/json` — Runtime temporarily unavailable (503 UNAVAILABLE).: `RuntimeErrorBody`
  - `504` `application/json` — Request deadline exceeded (504 DEADLINE_EXCEEDED).: `RuntimeErrorBody`

### `GET /api/v1/config/watch`

- Operation ID: `config.watch`
- Summary: List runtimeConfigWatchEvents
- Description: Retrieve a list of runtimeConfigWatchEvents
- Auth: Bearer workload token
- Version header: `x-deployer-runtime-version: 1` required
- Parameters:
  - `X-Deployer-Runtime-Version` (header, required): string
  - `X-Request-Id` (header, optional): string
  - `X-Deployer-Timeout-Ms` (header, optional): string
  - `after` (query, optional): string
  - `?` (?, optional): unknown
- Request body: none
- Responses:
  - `200` `text/event-stream` — Event stream of runtime config watch events: `RuntimeConfigWatchStream`
  - `400` `application/json` — Invalid argument (400 INVALID_ARGUMENT).: `RuntimeErrorBody`
  - `401` `application/json` — Missing, malformed or rejected bearer token (401 UNAUTHENTICATED).: `RuntimeErrorBody`
  - `403` `application/json` — Token lacks a required scope (403 PERMISSION_DENIED).: `RuntimeErrorBody`
  - `404` `application/json` — Resource not found (404 NOT_FOUND).: `RuntimeErrorBody`
  - `408` `application/json` — Request aborted (408 ABORTED).: `RuntimeErrorBody`
  - `409` `application/json` — Conflicting state or Idempotency-Key reuse with a different body (409 CONFLICT).: `RuntimeErrorBody`
  - `412` `application/json` — Precondition or advertised runtime feature not supported (412 FAILED_PRECONDITION).: `RuntimeErrorBody`
  - `413` `application/json` — Request body exceeds the body limit (413 RESOURCE_EXHAUSTED).: `RuntimeErrorBody`
  - `426` `application/json` — Missing, non-numeric or unsupported X-Deployer-Runtime-Version (426 FAILED_PRECONDITION).: `RuntimeVersionMismatchError`
  - `429` `application/json` — Rate limited or quota exceeded; `retryAfterMs` may be present (429 RESOURCE_EXHAUSTED).: `RuntimeErrorBody`
  - `500` `application/json` — Internal server error (500 INTERNAL).: `RuntimeErrorBody`
  - `503` `application/json` — Runtime temporarily unavailable (503 UNAVAILABLE).: `RuntimeErrorBody`
  - `504` `application/json` — Request deadline exceeded (504 DEADLINE_EXCEEDED).: `RuntimeErrorBody`

### `GET /api/v1/databases`

- Operation ID: `databases.list`
- Summary: List runtimeDatabasesLists
- Description: Retrieve a list of runtimeDatabasesLists
- Auth: Bearer workload token
- Version header: `x-deployer-runtime-version: 1` required
- Parameters:
  - `X-Deployer-Runtime-Version` (header, required): string
  - `X-Request-Id` (header, optional): string
  - `X-Deployer-Timeout-Ms` (header, optional): string
- Request body: none
- Responses:
  - `200` `application/json` — OK: object { databases: array<{ credentialRef: string; databaseId: string; databaseName: string; engine: enum("postgres", "mysql", "mariadb", "mongodb", "redis"); host: string; name: string; port: integer; projectId: string; publicPort: integer | null; serviceId: string; status: enum("provisioning", "running", "stopped", "failed", "removing"); username: string }>; deploymentId: string; environment: string; generatedAt: string; serviceId: string }
  - `400` `application/json` — Invalid argument (400 INVALID_ARGUMENT).: `RuntimeErrorBody`
  - `401` `application/json` — Missing, malformed or rejected bearer token (401 UNAUTHENTICATED).: `RuntimeErrorBody`
  - `403` `application/json` — Token lacks a required scope (403 PERMISSION_DENIED).: `RuntimeErrorBody`
  - `404` `application/json` — Resource not found (404 NOT_FOUND).: `RuntimeErrorBody`
  - `408` `application/json` — Request aborted (408 ABORTED).: `RuntimeErrorBody`
  - `409` `application/json` — Conflicting state or Idempotency-Key reuse with a different body (409 CONFLICT).: `RuntimeErrorBody`
  - `412` `application/json` — Precondition or advertised runtime feature not supported (412 FAILED_PRECONDITION).: `RuntimeErrorBody`
  - `413` `application/json` — Request body exceeds the body limit (413 RESOURCE_EXHAUSTED).: `RuntimeErrorBody`
  - `426` `application/json` — Missing, non-numeric or unsupported X-Deployer-Runtime-Version (426 FAILED_PRECONDITION).: `RuntimeVersionMismatchError`
  - `429` `application/json` — Rate limited or quota exceeded; `retryAfterMs` may be present (429 RESOURCE_EXHAUSTED).: `RuntimeErrorBody`
  - `500` `application/json` — Internal server error (500 INTERNAL).: `RuntimeErrorBody`
  - `503` `application/json` — Runtime temporarily unavailable (503 UNAVAILABLE).: `RuntimeErrorBody`
  - `504` `application/json` — Request deadline exceeded (504 DEADLINE_EXCEEDED).: `RuntimeErrorBody`

### `GET /api/v1/databases/branches`

- Operation ID: `databases.branches.list`
- Summary: List runtimeDatabaseBranchesLists
- Description: Retrieve a list of runtimeDatabaseBranchesLists
- Auth: Bearer workload token
- Version header: `x-deployer-runtime-version: 1` required
- Parameters:
  - `X-Deployer-Runtime-Version` (header, required): string
  - `X-Request-Id` (header, optional): string
  - `X-Deployer-Timeout-Ms` (header, optional): string
  - `sourceDatabaseId` (query, optional): string
  - `status` (query, optional): enum("creating", "restoring", "ready", "failed", "expiring", "expired", "deleting", "deleted")
  - `limit` (query, optional): integer
- Request body: none
- Responses:
  - `200` `application/json` — OK: object { branches: array<{ connection: { credentialRef: string; database: string; engine: enum("postgres", "mysql", "mariadb", "mongodb", "redis"); host: string; port: integer; username: string } | null; createdAt: string; createdBy: unknown; databaseName: string; engine: enum("postgres", "mysql", "mariadb", "mongodb", "redis"); expiresAt: string | null; id: string; lastError: unknown; metadata: object | null; mode: enum("live", "backup", "pitr"); name: string; sourceDatabaseId: string; status: enum("creating", "restoring", "ready", "failed", "expiring", "expired", "deleting", "deleted"); updatedAt: string; usable: boolean }>; deploymentId: string; generatedAt: string; serviceId: string; sourceDatabaseId: string }
  - `400` `application/json` — Invalid argument (400 INVALID_ARGUMENT).: `RuntimeErrorBody`
  - `401` `application/json` — Missing, malformed or rejected bearer token (401 UNAUTHENTICATED).: `RuntimeErrorBody`
  - `403` `application/json` — Token lacks a required scope (403 PERMISSION_DENIED).: `RuntimeErrorBody`
  - `404` `application/json` — Resource not found (404 NOT_FOUND).: `RuntimeErrorBody`
  - `408` `application/json` — Request aborted (408 ABORTED).: `RuntimeErrorBody`
  - `409` `application/json` — Conflicting state or Idempotency-Key reuse with a different body (409 CONFLICT).: `RuntimeErrorBody`
  - `412` `application/json` — Precondition or advertised runtime feature not supported (412 FAILED_PRECONDITION).: `RuntimeErrorBody`
  - `413` `application/json` — Request body exceeds the body limit (413 RESOURCE_EXHAUSTED).: `RuntimeErrorBody`
  - `426` `application/json` — Missing, non-numeric or unsupported X-Deployer-Runtime-Version (426 FAILED_PRECONDITION).: `RuntimeVersionMismatchError`
  - `429` `application/json` — Rate limited or quota exceeded; `retryAfterMs` may be present (429 RESOURCE_EXHAUSTED).: `RuntimeErrorBody`
  - `500` `application/json` — Internal server error (500 INTERNAL).: `RuntimeErrorBody`
  - `503` `application/json` — Runtime temporarily unavailable (503 UNAVAILABLE).: `RuntimeErrorBody`
  - `504` `application/json` — Request deadline exceeded (504 DEADLINE_EXCEEDED).: `RuntimeErrorBody`

### `POST /api/v1/databases/branches`

- Operation ID: `databases.branches.create`
- Auth: Bearer workload token
- Version header: `x-deployer-runtime-version: 1` required
- Parameters:
  - `X-Deployer-Runtime-Version` (header, required): string
  - `X-Request-Id` (header, optional): string
  - `X-Deployer-Timeout-Ms` (header, optional): string
- Request body: required
  - `application/json`: object { backupExecutionId?: string; cloneOfBranchId?: string; mode?: enum("live", "backup", "pitr"); name: string; pitrTargetAt?: string; sourceDatabaseId?: string; ttlSeconds?: integer }
- Responses:
  - `200` `application/json` — OK: object { connection: { credentialRef: string; database: string; engine: enum("postgres", "mysql", "mariadb", "mongodb", "redis"); host: string; port: integer; username: string } | null; createdAt: string; createdBy: unknown; databaseName: string; engine: enum("postgres", "mysql", "mariadb", "mongodb", "redis"); expiresAt: string | null; id: string; lastError: unknown; metadata: object | null; mode: enum("live", "backup", "pitr"); name: string; sourceDatabaseId: string; status: enum("creating", "restoring", "ready", "failed", "expiring", "expired", "deleting", "deleted"); updatedAt: string; usable: boolean }
  - `400` `application/json` — Invalid argument (400 INVALID_ARGUMENT).: `RuntimeErrorBody`
  - `401` `application/json` — Missing, malformed or rejected bearer token (401 UNAUTHENTICATED).: `RuntimeErrorBody`
  - `403` `application/json` — Token lacks a required scope (403 PERMISSION_DENIED).: `RuntimeErrorBody`
  - `404` `application/json` — Resource not found (404 NOT_FOUND).: `RuntimeErrorBody`
  - `408` `application/json` — Request aborted (408 ABORTED).: `RuntimeErrorBody`
  - `409` `application/json` — Conflicting state or Idempotency-Key reuse with a different body (409 CONFLICT).: `RuntimeErrorBody`
  - `412` `application/json` — Precondition or advertised runtime feature not supported (412 FAILED_PRECONDITION).: `RuntimeErrorBody`
  - `413` `application/json` — Request body exceeds the body limit (413 RESOURCE_EXHAUSTED).: `RuntimeErrorBody`
  - `426` `application/json` — Missing, non-numeric or unsupported X-Deployer-Runtime-Version (426 FAILED_PRECONDITION).: `RuntimeVersionMismatchError`
  - `429` `application/json` — Rate limited or quota exceeded; `retryAfterMs` may be present (429 RESOURCE_EXHAUSTED).: `RuntimeErrorBody`
  - `500` `application/json` — Internal server error (500 INTERNAL).: `RuntimeErrorBody`
  - `503` `application/json` — Runtime temporarily unavailable (503 UNAVAILABLE).: `RuntimeErrorBody`
  - `504` `application/json` — Request deadline exceeded (504 DEADLINE_EXCEEDED).: `RuntimeErrorBody`

### `DELETE /api/v1/databases/branches/{branchId}`

- Operation ID: `databases.branches.delete`
- Auth: Bearer workload token
- Version header: `x-deployer-runtime-version: 1` required
- Parameters:
  - `X-Deployer-Runtime-Version` (header, required): string
  - `X-Request-Id` (header, optional): string
  - `X-Deployer-Timeout-Ms` (header, optional): string
  - `branchId` (path, required): string
- Request body: none
- Responses:
  - `200` `application/json` — OK: object { branchId: string; deleted: const true; message: string }
  - `400` `application/json` — Invalid argument (400 INVALID_ARGUMENT).: `RuntimeErrorBody`
  - `401` `application/json` — Missing, malformed or rejected bearer token (401 UNAUTHENTICATED).: `RuntimeErrorBody`
  - `403` `application/json` — Token lacks a required scope (403 PERMISSION_DENIED).: `RuntimeErrorBody`
  - `404` `application/json` — Resource not found (404 NOT_FOUND).: `RuntimeErrorBody`
  - `408` `application/json` — Request aborted (408 ABORTED).: `RuntimeErrorBody`
  - `409` `application/json` — Conflicting state or Idempotency-Key reuse with a different body (409 CONFLICT).: `RuntimeErrorBody`
  - `412` `application/json` — Precondition or advertised runtime feature not supported (412 FAILED_PRECONDITION).: `RuntimeErrorBody`
  - `413` `application/json` — Request body exceeds the body limit (413 RESOURCE_EXHAUSTED).: `RuntimeErrorBody`
  - `426` `application/json` — Missing, non-numeric or unsupported X-Deployer-Runtime-Version (426 FAILED_PRECONDITION).: `RuntimeVersionMismatchError`
  - `429` `application/json` — Rate limited or quota exceeded; `retryAfterMs` may be present (429 RESOURCE_EXHAUSTED).: `RuntimeErrorBody`
  - `500` `application/json` — Internal server error (500 INTERNAL).: `RuntimeErrorBody`
  - `503` `application/json` — Runtime temporarily unavailable (503 UNAVAILABLE).: `RuntimeErrorBody`
  - `504` `application/json` — Request deadline exceeded (504 DEADLINE_EXCEEDED).: `RuntimeErrorBody`

### `GET /api/v1/databases/connection-helper`

- Operation ID: `databases.connectionHelper`
- Summary: List runtimeDatabaseConnectionHelpers
- Description: Retrieve a list of runtimeDatabaseConnectionHelpers
- Auth: Bearer workload token
- Version header: `x-deployer-runtime-version: 1` required
- Parameters:
  - `X-Deployer-Runtime-Version` (header, required): string
  - `X-Request-Id` (header, optional): string
  - `X-Deployer-Timeout-Ms` (header, optional): string
  - `databaseId` (query, optional): string
- Request body: none
- Responses:
  - `200` `application/json` — OK: object { credentialRef: string; databaseId: string; engine: enum("postgres", "mysql", "mariadb", "mongodb", "redis"); generatedAt: string; helper: { commands: array<{ command: string; id: string; label: string }>; database: string; engine: enum("postgres", "mysql", "mariadb", "mongodb", "redis"); envSnippet: string; host: string; note: string; port: integer; publicPort: integer | null; urlTemplate: string; username: string }; name: string; source: const "managed_database_binding" }
  - `400` `application/json` — Invalid argument (400 INVALID_ARGUMENT).: `RuntimeErrorBody`
  - `401` `application/json` — Missing, malformed or rejected bearer token (401 UNAUTHENTICATED).: `RuntimeErrorBody`
  - `403` `application/json` — Token lacks a required scope (403 PERMISSION_DENIED).: `RuntimeErrorBody`
  - `404` `application/json` — Resource not found (404 NOT_FOUND).: `RuntimeErrorBody`
  - `408` `application/json` — Request aborted (408 ABORTED).: `RuntimeErrorBody`
  - `409` `application/json` — Conflicting state or Idempotency-Key reuse with a different body (409 CONFLICT).: `RuntimeErrorBody`
  - `412` `application/json` — Precondition or advertised runtime feature not supported (412 FAILED_PRECONDITION).: `RuntimeErrorBody`
  - `413` `application/json` — Request body exceeds the body limit (413 RESOURCE_EXHAUSTED).: `RuntimeErrorBody`
  - `426` `application/json` — Missing, non-numeric or unsupported X-Deployer-Runtime-Version (426 FAILED_PRECONDITION).: `RuntimeVersionMismatchError`
  - `429` `application/json` — Rate limited or quota exceeded; `retryAfterMs` may be present (429 RESOURCE_EXHAUSTED).: `RuntimeErrorBody`
  - `500` `application/json` — Internal server error (500 INTERNAL).: `RuntimeErrorBody`
  - `503` `application/json` — Runtime temporarily unavailable (503 UNAVAILABLE).: `RuntimeErrorBody`
  - `504` `application/json` — Request deadline exceeded (504 DEADLINE_EXCEEDED).: `RuntimeErrorBody`

### `POST /api/v1/databases/rotate-credentials`

- Operation ID: `databases.rotateCredentials`
- Auth: Bearer workload token
- Version header: `x-deployer-runtime-version: 1` required
- Parameters:
  - `X-Deployer-Runtime-Version` (header, required): string
  - `X-Request-Id` (header, optional): string
  - `X-Deployer-Timeout-Ms` (header, optional): string
- Request body: required
  - `application/json`: object { databaseId?: string }
- Responses:
  - `200` `application/json` — OK: object { databaseId: string; engine: enum("postgres", "mysql", "mariadb", "mongodb", "redis"); operationId: unknown; operationStatus: string; rotated: const true; rotatedAt: string }
  - `400` `application/json` — Invalid argument (400 INVALID_ARGUMENT).: `RuntimeErrorBody`
  - `401` `application/json` — Missing, malformed or rejected bearer token (401 UNAUTHENTICATED).: `RuntimeErrorBody`
  - `403` `application/json` — Token lacks a required scope (403 PERMISSION_DENIED).: `RuntimeErrorBody`
  - `404` `application/json` — Resource not found (404 NOT_FOUND).: `RuntimeErrorBody`
  - `408` `application/json` — Request aborted (408 ABORTED).: `RuntimeErrorBody`
  - `409` `application/json` — Conflicting state or Idempotency-Key reuse with a different body (409 CONFLICT).: `RuntimeErrorBody`
  - `412` `application/json` — Precondition or advertised runtime feature not supported (412 FAILED_PRECONDITION).: `RuntimeErrorBody`
  - `413` `application/json` — Request body exceeds the body limit (413 RESOURCE_EXHAUSTED).: `RuntimeErrorBody`
  - `426` `application/json` — Missing, non-numeric or unsupported X-Deployer-Runtime-Version (426 FAILED_PRECONDITION).: `RuntimeVersionMismatchError`
  - `429` `application/json` — Rate limited or quota exceeded; `retryAfterMs` may be present (429 RESOURCE_EXHAUSTED).: `RuntimeErrorBody`
  - `500` `application/json` — Internal server error (500 INTERNAL).: `RuntimeErrorBody`
  - `503` `application/json` — Runtime temporarily unavailable (503 UNAVAILABLE).: `RuntimeErrorBody`
  - `504` `application/json` — Request deadline exceeded (504 DEADLINE_EXCEEDED).: `RuntimeErrorBody`

### `GET /api/v1/discovery/services`

- Operation ID: `discovery.list`
- Summary: List runtimeServices
- Description: Retrieve a list of runtimeServices
- Auth: Bearer workload token
- Version header: `x-deployer-runtime-version: 1` required
- Parameters:
  - `X-Deployer-Runtime-Version` (header, required): string
  - `X-Request-Id` (header, optional): string
  - `X-Deployer-Timeout-Ms` (header, optional): string
- Request body: none
- Responses:
  - `200` `application/json` — OK: object { services: array<{ deploymentId: unknown; endpoint: string; healthy: boolean; name: string; replicas: integer }> }
  - `400` `application/json` — Invalid argument (400 INVALID_ARGUMENT).: `RuntimeErrorBody`
  - `401` `application/json` — Missing, malformed or rejected bearer token (401 UNAUTHENTICATED).: `RuntimeErrorBody`
  - `403` `application/json` — Token lacks a required scope (403 PERMISSION_DENIED).: `RuntimeErrorBody`
  - `404` `application/json` — Resource not found (404 NOT_FOUND).: `RuntimeErrorBody`
  - `408` `application/json` — Request aborted (408 ABORTED).: `RuntimeErrorBody`
  - `409` `application/json` — Conflicting state or Idempotency-Key reuse with a different body (409 CONFLICT).: `RuntimeErrorBody`
  - `412` `application/json` — Precondition or advertised runtime feature not supported (412 FAILED_PRECONDITION).: `RuntimeErrorBody`
  - `413` `application/json` — Request body exceeds the body limit (413 RESOURCE_EXHAUSTED).: `RuntimeErrorBody`
  - `426` `application/json` — Missing, non-numeric or unsupported X-Deployer-Runtime-Version (426 FAILED_PRECONDITION).: `RuntimeVersionMismatchError`
  - `429` `application/json` — Rate limited or quota exceeded; `retryAfterMs` may be present (429 RESOURCE_EXHAUSTED).: `RuntimeErrorBody`
  - `500` `application/json` — Internal server error (500 INTERNAL).: `RuntimeErrorBody`
  - `503` `application/json` — Runtime temporarily unavailable (503 UNAVAILABLE).: `RuntimeErrorBody`
  - `504` `application/json` — Request deadline exceeded (504 DEADLINE_EXCEEDED).: `RuntimeErrorBody`

### `GET /api/v1/discovery/services/{name}`

- Operation ID: `discovery.resolve`
- Summary: Get runtimeService by id
- Description: Retrieve a specific runtimeService by their id
- Auth: Bearer workload token
- Version header: `x-deployer-runtime-version: 1` required
- Parameters:
  - `X-Deployer-Runtime-Version` (header, required): string
  - `X-Request-Id` (header, optional): string
  - `X-Deployer-Timeout-Ms` (header, optional): string
  - `name` (path, required): string
- Request body: none
- Responses:
  - `200` `application/json` — OK: object { deploymentId: unknown; endpoint: string; healthy: boolean; name: string; replicas: integer }
  - `400` `application/json` — Invalid argument (400 INVALID_ARGUMENT).: `RuntimeErrorBody`
  - `401` `application/json` — Missing, malformed or rejected bearer token (401 UNAUTHENTICATED).: `RuntimeErrorBody`
  - `403` `application/json` — Token lacks a required scope (403 PERMISSION_DENIED).: `RuntimeErrorBody`
  - `404` `application/json` — Resource not found (404 NOT_FOUND).: `RuntimeErrorBody`
  - `408` `application/json` — Request aborted (408 ABORTED).: `RuntimeErrorBody`
  - `409` `application/json` — Conflicting state or Idempotency-Key reuse with a different body (409 CONFLICT).: `RuntimeErrorBody`
  - `412` `application/json` — Precondition or advertised runtime feature not supported (412 FAILED_PRECONDITION).: `RuntimeErrorBody`
  - `413` `application/json` — Request body exceeds the body limit (413 RESOURCE_EXHAUSTED).: `RuntimeErrorBody`
  - `426` `application/json` — Missing, non-numeric or unsupported X-Deployer-Runtime-Version (426 FAILED_PRECONDITION).: `RuntimeVersionMismatchError`
  - `429` `application/json` — Rate limited or quota exceeded; `retryAfterMs` may be present (429 RESOURCE_EXHAUSTED).: `RuntimeErrorBody`
  - `500` `application/json` — Internal server error (500 INTERNAL).: `RuntimeErrorBody`
  - `503` `application/json` — Runtime temporarily unavailable (503 UNAVAILABLE).: `RuntimeErrorBody`
  - `504` `application/json` — Request deadline exceeded (504 DEADLINE_EXCEEDED).: `RuntimeErrorBody`

### `GET /api/v1/discovery/services/{name}/wait`

- Operation ID: `discovery.wait`
- Summary: Get runtimeService by id
- Description: Retrieve a specific runtimeService by their id
- Auth: Bearer workload token
- Version header: `x-deployer-runtime-version: 1` required
- Parameters:
  - `X-Deployer-Runtime-Version` (header, required): string
  - `X-Request-Id` (header, optional): string
  - `X-Deployer-Timeout-Ms` (header, optional): string
  - `name` (path, required): string
  - `timeoutMs` (query, optional): integer
  - `pollIntervalMs` (query, optional): integer
- Request body: none
- Responses:
  - `200` `application/json` — OK: object { deploymentId: unknown; endpoint: string; healthy: boolean; name: string; replicas: integer }
  - `400` `application/json` — Invalid argument (400 INVALID_ARGUMENT).: `RuntimeErrorBody`
  - `401` `application/json` — Missing, malformed or rejected bearer token (401 UNAUTHENTICATED).: `RuntimeErrorBody`
  - `403` `application/json` — Token lacks a required scope (403 PERMISSION_DENIED).: `RuntimeErrorBody`
  - `404` `application/json` — Resource not found (404 NOT_FOUND).: `RuntimeErrorBody`
  - `408` `application/json` — Request aborted (408 ABORTED).: `RuntimeErrorBody`
  - `409` `application/json` — Conflicting state or Idempotency-Key reuse with a different body (409 CONFLICT).: `RuntimeErrorBody`
  - `412` `application/json` — Precondition or advertised runtime feature not supported (412 FAILED_PRECONDITION).: `RuntimeErrorBody`
  - `413` `application/json` — Request body exceeds the body limit (413 RESOURCE_EXHAUSTED).: `RuntimeErrorBody`
  - `426` `application/json` — Missing, non-numeric or unsupported X-Deployer-Runtime-Version (426 FAILED_PRECONDITION).: `RuntimeVersionMismatchError`
  - `429` `application/json` — Rate limited or quota exceeded; `retryAfterMs` may be present (429 RESOURCE_EXHAUSTED).: `RuntimeErrorBody`
  - `500` `application/json` — Internal server error (500 INTERNAL).: `RuntimeErrorBody`
  - `503` `application/json` — Runtime temporarily unavailable (503 UNAVAILABLE).: `RuntimeErrorBody`
  - `504` `application/json` — Request deadline exceeded (504 DEADLINE_EXCEEDED).: `RuntimeErrorBody`

### `POST /api/v1/events`

- Operation ID: `events.publish`
- Auth: Bearer workload token
- Version header: `x-deployer-runtime-version: 1` required
- Parameters:
  - `X-Deployer-Runtime-Version` (header, required): string
  - `X-Request-Id` (header, optional): string
  - `X-Deployer-Timeout-Ms` (header, optional): string
- Request body: required
  - `application/json`: object { category?: enum("lifecycle", "custom"); eventId: string; occurredAt?: string; payload?: object; type: string }
- Responses:
  - `200` `application/json` — OK: object { accepted: const true; category: enum("lifecycle", "custom"); eventId: string; publishedAt: string; replayed: boolean; type: string }
  - `400` `application/json` — Invalid argument (400 INVALID_ARGUMENT).: `RuntimeErrorBody`
  - `401` `application/json` — Missing, malformed or rejected bearer token (401 UNAUTHENTICATED).: `RuntimeErrorBody`
  - `403` `application/json` — Token lacks a required scope (403 PERMISSION_DENIED).: `RuntimeErrorBody`
  - `404` `application/json` — Resource not found (404 NOT_FOUND).: `RuntimeErrorBody`
  - `408` `application/json` — Request aborted (408 ABORTED).: `RuntimeErrorBody`
  - `409` `application/json` — Conflicting state or Idempotency-Key reuse with a different body (409 CONFLICT).: `RuntimeErrorBody`
  - `412` `application/json` — Precondition or advertised runtime feature not supported (412 FAILED_PRECONDITION).: `RuntimeErrorBody`
  - `413` `application/json` — Request body exceeds the body limit (413 RESOURCE_EXHAUSTED).: `RuntimeErrorBody`
  - `426` `application/json` — Missing, non-numeric or unsupported X-Deployer-Runtime-Version (426 FAILED_PRECONDITION).: `RuntimeVersionMismatchError`
  - `429` `application/json` — Rate limited or quota exceeded; `retryAfterMs` may be present (429 RESOURCE_EXHAUSTED).: `RuntimeErrorBody`
  - `500` `application/json` — Internal server error (500 INTERNAL).: `RuntimeErrorBody`
  - `503` `application/json` — Runtime temporarily unavailable (503 UNAVAILABLE).: `RuntimeErrorBody`
  - `504` `application/json` — Request deadline exceeded (504 DEADLINE_EXCEEDED).: `RuntimeErrorBody`

### `GET /api/v1/events/lifecycle`

- Operation ID: `events.lifecycle`
- Summary: List runtimeLifecycleEvents
- Description: Retrieve a list of runtimeLifecycleEvents
- Auth: Bearer workload token
- Version header: `x-deployer-runtime-version: 1` required
- Parameters:
  - `X-Deployer-Runtime-Version` (header, required): string
  - `X-Request-Id` (header, optional): string
  - `X-Deployer-Timeout-Ms` (header, optional): string
  - `after` (query, optional): string
  - `tail` (query, optional): integer
  - `category` (query, optional): enum("lifecycle", "child", "job", "schedule", "custom")
  - `?` (?, optional): unknown
- Request body: none
- Responses:
  - `200` `text/event-stream` — Event stream of runtime lifecycle events: `RuntimeEventLifecycleStream`
  - `400` `application/json` — Invalid argument (400 INVALID_ARGUMENT).: `RuntimeErrorBody`
  - `401` `application/json` — Missing, malformed or rejected bearer token (401 UNAUTHENTICATED).: `RuntimeErrorBody`
  - `403` `application/json` — Token lacks a required scope (403 PERMISSION_DENIED).: `RuntimeErrorBody`
  - `404` `application/json` — Resource not found (404 NOT_FOUND).: `RuntimeErrorBody`
  - `408` `application/json` — Request aborted (408 ABORTED).: `RuntimeErrorBody`
  - `409` `application/json` — Conflicting state or Idempotency-Key reuse with a different body (409 CONFLICT).: `RuntimeErrorBody`
  - `412` `application/json` — Precondition or advertised runtime feature not supported (412 FAILED_PRECONDITION).: `RuntimeErrorBody`
  - `413` `application/json` — Request body exceeds the body limit (413 RESOURCE_EXHAUSTED).: `RuntimeErrorBody`
  - `426` `application/json` — Missing, non-numeric or unsupported X-Deployer-Runtime-Version (426 FAILED_PRECONDITION).: `RuntimeVersionMismatchError`
  - `429` `application/json` — Rate limited or quota exceeded; `retryAfterMs` may be present (429 RESOURCE_EXHAUSTED).: `RuntimeErrorBody`
  - `500` `application/json` — Internal server error (500 INTERNAL).: `RuntimeErrorBody`
  - `503` `application/json` — Runtime temporarily unavailable (503 UNAVAILABLE).: `RuntimeErrorBody`
  - `504` `application/json` — Request deadline exceeded (504 DEADLINE_EXCEEDED).: `RuntimeErrorBody`

### `GET /api/v1/flags`

- Operation ID: `flags.snapshot`
- Summary: Get runtimeFlagSnapshot by id
- Description: Retrieve a specific runtimeFlagSnapshot by their id
- Auth: Bearer workload token
- Version header: `x-deployer-runtime-version: 1` required
- Parameters:
  - `X-Deployer-Runtime-Version` (header, required): string
  - `X-Request-Id` (header, optional): string
  - `X-Deployer-Timeout-Ms` (header, optional): string
- Request body: none
- Responses:
  - `200` `application/json` — OK: object { etag: string; flags: array<{ description: string; enabled: boolean; environmentId: unknown; id: string; key: string; kind: enum("boolean", "string", "number", "json"); name: string; priority: integer; projectId: unknown; rolloutPercentage: integer; rowVersion: integer; scopeKind: enum("platform", "project", "environment", "service"); scopeRef: string; serviceId: unknown; updatedAt: string; value: boolean | string | number | array<unknown> | object }>; generatedAt: string; subjectId: unknown; version: string }
  - `400` `application/json` — Invalid argument (400 INVALID_ARGUMENT).: `RuntimeErrorBody`
  - `401` `application/json` — Missing, malformed or rejected bearer token (401 UNAUTHENTICATED).: `RuntimeErrorBody`
  - `403` `application/json` — Token lacks a required scope (403 PERMISSION_DENIED).: `RuntimeErrorBody`
  - `404` `application/json` — Resource not found (404 NOT_FOUND).: `RuntimeErrorBody`
  - `408` `application/json` — Request aborted (408 ABORTED).: `RuntimeErrorBody`
  - `409` `application/json` — Conflicting state or Idempotency-Key reuse with a different body (409 CONFLICT).: `RuntimeErrorBody`
  - `412` `application/json` — Precondition or advertised runtime feature not supported (412 FAILED_PRECONDITION).: `RuntimeErrorBody`
  - `413` `application/json` — Request body exceeds the body limit (413 RESOURCE_EXHAUSTED).: `RuntimeErrorBody`
  - `426` `application/json` — Missing, non-numeric or unsupported X-Deployer-Runtime-Version (426 FAILED_PRECONDITION).: `RuntimeVersionMismatchError`
  - `429` `application/json` — Rate limited or quota exceeded; `retryAfterMs` may be present (429 RESOURCE_EXHAUSTED).: `RuntimeErrorBody`
  - `500` `application/json` — Internal server error (500 INTERNAL).: `RuntimeErrorBody`
  - `503` `application/json` — Runtime temporarily unavailable (503 UNAVAILABLE).: `RuntimeErrorBody`
  - `504` `application/json` — Request deadline exceeded (504 DEADLINE_EXCEEDED).: `RuntimeErrorBody`

### `POST /api/v1/flags/evaluate`

- Operation ID: `flags.evaluate`
- Auth: Bearer workload token
- Version header: `x-deployer-runtime-version: 1` required
- Parameters:
  - `X-Deployer-Runtime-Version` (header, required): string
  - `X-Request-Id` (header, optional): string
  - `X-Deployer-Timeout-Ms` (header, optional): string
- Request body: required
  - `application/json`: object { fallback: boolean | string | number | array<unknown> | object; key: string; subjectId?: string }
- Responses:
  - `200` `application/json` — OK: object { flagId: unknown; key: string; kind: enum("boolean", "string", "number", "json"); reason: enum("matched", "rollout_excluded", "unknown", "disabled", "kind_mismatch"); scopeKind: enum("platform", "project", "environment", "service") | null; source: enum("flag", "fallback"); value: boolean | string | number | array<unknown> | object }
  - `400` `application/json` — Invalid argument (400 INVALID_ARGUMENT).: `RuntimeErrorBody`
  - `401` `application/json` — Missing, malformed or rejected bearer token (401 UNAUTHENTICATED).: `RuntimeErrorBody`
  - `403` `application/json` — Token lacks a required scope (403 PERMISSION_DENIED).: `RuntimeErrorBody`
  - `404` `application/json` — Resource not found (404 NOT_FOUND).: `RuntimeErrorBody`
  - `408` `application/json` — Request aborted (408 ABORTED).: `RuntimeErrorBody`
  - `409` `application/json` — Conflicting state or Idempotency-Key reuse with a different body (409 CONFLICT).: `RuntimeErrorBody`
  - `412` `application/json` — Precondition or advertised runtime feature not supported (412 FAILED_PRECONDITION).: `RuntimeErrorBody`
  - `413` `application/json` — Request body exceeds the body limit (413 RESOURCE_EXHAUSTED).: `RuntimeErrorBody`
  - `426` `application/json` — Missing, non-numeric or unsupported X-Deployer-Runtime-Version (426 FAILED_PRECONDITION).: `RuntimeVersionMismatchError`
  - `429` `application/json` — Rate limited or quota exceeded; `retryAfterMs` may be present (429 RESOURCE_EXHAUSTED).: `RuntimeErrorBody`
  - `500` `application/json` — Internal server error (500 INTERNAL).: `RuntimeErrorBody`
  - `503` `application/json` — Runtime temporarily unavailable (503 UNAVAILABLE).: `RuntimeErrorBody`
  - `504` `application/json` — Request deadline exceeded (504 DEADLINE_EXCEEDED).: `RuntimeErrorBody`

### `GET /api/v1/flags/watch`

- Operation ID: `flags.watch`
- Summary: List runtimeFlagWatchEvents
- Description: Retrieve a list of runtimeFlagWatchEvents
- Auth: Bearer workload token
- Version header: `x-deployer-runtime-version: 1` required
- Parameters:
  - `X-Deployer-Runtime-Version` (header, required): string
  - `X-Request-Id` (header, optional): string
  - `X-Deployer-Timeout-Ms` (header, optional): string
  - `after` (query, optional): string
  - `?` (?, optional): unknown
- Request body: none
- Responses:
  - `200` `text/event-stream` — Event stream of runtime flag watch events: `RuntimeFlagWatchStream`
  - `400` `application/json` — Invalid argument (400 INVALID_ARGUMENT).: `RuntimeErrorBody`
  - `401` `application/json` — Missing, malformed or rejected bearer token (401 UNAUTHENTICATED).: `RuntimeErrorBody`
  - `403` `application/json` — Token lacks a required scope (403 PERMISSION_DENIED).: `RuntimeErrorBody`
  - `404` `application/json` — Resource not found (404 NOT_FOUND).: `RuntimeErrorBody`
  - `408` `application/json` — Request aborted (408 ABORTED).: `RuntimeErrorBody`
  - `409` `application/json` — Conflicting state or Idempotency-Key reuse with a different body (409 CONFLICT).: `RuntimeErrorBody`
  - `412` `application/json` — Precondition or advertised runtime feature not supported (412 FAILED_PRECONDITION).: `RuntimeErrorBody`
  - `413` `application/json` — Request body exceeds the body limit (413 RESOURCE_EXHAUSTED).: `RuntimeErrorBody`
  - `426` `application/json` — Missing, non-numeric or unsupported X-Deployer-Runtime-Version (426 FAILED_PRECONDITION).: `RuntimeVersionMismatchError`
  - `429` `application/json` — Rate limited or quota exceeded; `retryAfterMs` may be present (429 RESOURCE_EXHAUSTED).: `RuntimeErrorBody`
  - `500` `application/json` — Internal server error (500 INTERNAL).: `RuntimeErrorBody`
  - `503` `application/json` — Runtime temporarily unavailable (503 UNAVAILABLE).: `RuntimeErrorBody`
  - `504` `application/json` — Request deadline exceeded (504 DEADLINE_EXCEEDED).: `RuntimeErrorBody`

### `GET /api/v1/health`

- Operation ID: `health.get`
- Summary: List runtimeHealthHistoryPages
- Description: Retrieve a list of runtimeHealthHistoryPages
- Auth: Bearer workload token
- Version header: `x-deployer-runtime-version: 1` required
- Parameters:
  - `X-Deployer-Runtime-Version` (header, required): string
  - `X-Request-Id` (header, optional): string
  - `X-Deployer-Timeout-Ms` (header, optional): string
  - `limit` (query, optional): integer
  - `cursor` (query, optional): string
- Request body: none
- Responses:
  - `200` `application/json` — OK: object { deploymentId: string; environment: string; generatedAt: string; latestProbe: { checkedAt: string | null; source: enum("probe", "none"); status: enum("healthy", "unhealthy", "unknown", "starting") }; latestReport: { components: array<{ dependencies?: array<{ details?: object; name: string; status: enum("healthy", "unhealthy", "unknown") }>; details?: object; liveness: enum("alive", "dead", "unknown"); name: string; readiness: enum("ready", "degraded", "not_ready", "unknown") }>; dependencies: array<{ details?: object; name: string; status: enum("healthy", "unhealthy", "unknown") }>; deploymentId: string; details: object | null; environment: string; environmentId: unknown; id: string; liveness: enum("alive", "dead", "unknown"); previousReadiness: enum("ready", "degraded", "not_ready", "unknown") | null; readiness: enum("ready", "degraded", "not_ready", "unknown"); receivedAt: string; reportedAt: string; runner: string; serviceId: string; transition: enum("first", "changed", "unchanged") } | null; nextCursor: unknown; reports: array<{ components: array<{ dependencies?: array<{ details?: object; name: string; status: enum("healthy", "unhealthy", "unknown") }>; details?: object; liveness: enum("alive", "dead", "unknown"); name: string; readiness: enum("ready", "degraded", "not_ready", "unknown") }>; dependencies: array<{ details?: object; name: string; status: enum("healthy", "unhealthy", "unknown") }>; deploymentId: string; details: object | null; environment: string; environmentId: unknown; id: string; liveness: enum("alive", "dead", "unknown"); previousReadiness: enum("ready", "degraded", "not_ready", "unknown") | null; readiness: enum("ready", "degraded", "not_ready", "unknown"); receivedAt: string; reportedAt: string; runner: string; serviceId: string; transition: enum("first", "changed", "unchanged") }>; serviceId: string; source: enum("report", "probe", "none"); state: enum("ready", "degraded", "not_ready", "unknown"); truncated: boolean }
  - `400` `application/json` — Invalid argument (400 INVALID_ARGUMENT).: `RuntimeErrorBody`
  - `401` `application/json` — Missing, malformed or rejected bearer token (401 UNAUTHENTICATED).: `RuntimeErrorBody`
  - `403` `application/json` — Token lacks a required scope (403 PERMISSION_DENIED).: `RuntimeErrorBody`
  - `404` `application/json` — Resource not found (404 NOT_FOUND).: `RuntimeErrorBody`
  - `408` `application/json` — Request aborted (408 ABORTED).: `RuntimeErrorBody`
  - `409` `application/json` — Conflicting state or Idempotency-Key reuse with a different body (409 CONFLICT).: `RuntimeErrorBody`
  - `412` `application/json` — Precondition or advertised runtime feature not supported (412 FAILED_PRECONDITION).: `RuntimeErrorBody`
  - `413` `application/json` — Request body exceeds the body limit (413 RESOURCE_EXHAUSTED).: `RuntimeErrorBody`
  - `426` `application/json` — Missing, non-numeric or unsupported X-Deployer-Runtime-Version (426 FAILED_PRECONDITION).: `RuntimeVersionMismatchError`
  - `429` `application/json` — Rate limited or quota exceeded; `retryAfterMs` may be present (429 RESOURCE_EXHAUSTED).: `RuntimeErrorBody`
  - `500` `application/json` — Internal server error (500 INTERNAL).: `RuntimeErrorBody`
  - `503` `application/json` — Runtime temporarily unavailable (503 UNAVAILABLE).: `RuntimeErrorBody`
  - `504` `application/json` — Request deadline exceeded (504 DEADLINE_EXCEEDED).: `RuntimeErrorBody`

### `POST /api/v1/health/report`

- Operation ID: `health.report`
- Auth: Bearer workload token
- Version header: `x-deployer-runtime-version: 1` required
- Parameters:
  - `X-Deployer-Runtime-Version` (header, required): string
  - `X-Request-Id` (header, optional): string
  - `X-Deployer-Timeout-Ms` (header, optional): string
- Request body: required
  - `application/json`: object { components: array<{ dependencies?: array<{ details?: object; name: string; status: enum("healthy", "unhealthy", "unknown") }>; details?: object; liveness: enum("alive", "dead", "unknown"); name: string; readiness: enum("ready", "degraded", "not_ready", "unknown") }>; details?: object; reportedAt?: string; runner: string }
- Responses:
  - `200` `application/json` — OK: object { components: array<{ dependencies?: array<{ details?: object; name: string; status: enum("healthy", "unhealthy", "unknown") }>; details?: object; liveness: enum("alive", "dead", "unknown"); name: string; readiness: enum("ready", "degraded", "not_ready", "unknown") }>; dependencies: array<{ details?: object; name: string; status: enum("healthy", "unhealthy", "unknown") }>; deploymentId: string; details: object | null; environment: string; environmentId: unknown; id: string; liveness: enum("alive", "dead", "unknown"); previousReadiness: enum("ready", "degraded", "not_ready", "unknown") | null; readiness: enum("ready", "degraded", "not_ready", "unknown"); receivedAt: string; reportedAt: string; runner: string; serviceId: string; transition: enum("first", "changed", "unchanged") }
  - `400` `application/json` — Invalid argument (400 INVALID_ARGUMENT).: `RuntimeErrorBody`
  - `401` `application/json` — Missing, malformed or rejected bearer token (401 UNAUTHENTICATED).: `RuntimeErrorBody`
  - `403` `application/json` — Token lacks a required scope (403 PERMISSION_DENIED).: `RuntimeErrorBody`
  - `404` `application/json` — Resource not found (404 NOT_FOUND).: `RuntimeErrorBody`
  - `408` `application/json` — Request aborted (408 ABORTED).: `RuntimeErrorBody`
  - `409` `application/json` — Conflicting state or Idempotency-Key reuse with a different body (409 CONFLICT).: `RuntimeErrorBody`
  - `412` `application/json` — Precondition or advertised runtime feature not supported (412 FAILED_PRECONDITION).: `RuntimeErrorBody`
  - `413` `application/json` — Request body exceeds the body limit (413 RESOURCE_EXHAUSTED).: `RuntimeErrorBody`
  - `426` `application/json` — Missing, non-numeric or unsupported X-Deployer-Runtime-Version (426 FAILED_PRECONDITION).: `RuntimeVersionMismatchError`
  - `429` `application/json` — Rate limited or quota exceeded; `retryAfterMs` may be present (429 RESOURCE_EXHAUSTED).: `RuntimeErrorBody`
  - `500` `application/json` — Internal server error (500 INTERNAL).: `RuntimeErrorBody`
  - `503` `application/json` — Runtime temporarily unavailable (503 UNAVAILABLE).: `RuntimeErrorBody`
  - `504` `application/json` — Request deadline exceeded (504 DEADLINE_EXCEEDED).: `RuntimeErrorBody`

### `GET /api/v1/jobs`

- Operation ID: `jobs.list`
- Summary: List runtimeJobsLists
- Description: Retrieve a list of runtimeJobsLists
- Auth: Bearer workload token
- Version header: `x-deployer-runtime-version: 1` required
- Parameters:
  - `X-Deployer-Runtime-Version` (header, required): string
  - `X-Request-Id` (header, optional): string
  - `X-Deployer-Timeout-Ms` (header, optional): string
  - `status` (query, optional): enum("queued", "leased", "completed", "failed", "cancelled")
  - `limit` (query, optional): integer
  - `cursor` (query, optional): string
- Request body: none
- Responses:
  - `200` `application/json` — OK: object { deploymentId: string; environment: string; generatedAt: string; jobs: array<{ attempts: integer; cancelledAt: string | null; completedAt: string | null; createdAt: string; deploymentId: string; environment: string; error: unknown; expiresAt: string; id: string; leaseExpiresAt: string | null; leaseOwner: unknown; maxAttempts: integer; name: string; payload: object; result: unknown | null; runAt: string; serviceId: string; status: enum("queued", "leased", "completed", "failed", "cancelled"); timeoutMs: integer; ttlSeconds: integer; updatedAt: string; workloadId: string }>; nextCursor: unknown; serviceId: string; truncated: boolean }
  - `400` `application/json` — Invalid argument (400 INVALID_ARGUMENT).: `RuntimeErrorBody`
  - `401` `application/json` — Missing, malformed or rejected bearer token (401 UNAUTHENTICATED).: `RuntimeErrorBody`
  - `403` `application/json` — Token lacks a required scope (403 PERMISSION_DENIED).: `RuntimeErrorBody`
  - `404` `application/json` — Resource not found (404 NOT_FOUND).: `RuntimeErrorBody`
  - `408` `application/json` — Request aborted (408 ABORTED).: `RuntimeErrorBody`
  - `409` `application/json` — Conflicting state or Idempotency-Key reuse with a different body (409 CONFLICT).: `RuntimeErrorBody`
  - `412` `application/json` — Precondition or advertised runtime feature not supported (412 FAILED_PRECONDITION).: `RuntimeErrorBody`
  - `413` `application/json` — Request body exceeds the body limit (413 RESOURCE_EXHAUSTED).: `RuntimeErrorBody`
  - `426` `application/json` — Missing, non-numeric or unsupported X-Deployer-Runtime-Version (426 FAILED_PRECONDITION).: `RuntimeVersionMismatchError`
  - `429` `application/json` — Rate limited or quota exceeded; `retryAfterMs` may be present (429 RESOURCE_EXHAUSTED).: `RuntimeErrorBody`
  - `500` `application/json` — Internal server error (500 INTERNAL).: `RuntimeErrorBody`
  - `503` `application/json` — Runtime temporarily unavailable (503 UNAVAILABLE).: `RuntimeErrorBody`
  - `504` `application/json` — Request deadline exceeded (504 DEADLINE_EXCEEDED).: `RuntimeErrorBody`

### `POST /api/v1/jobs`

- Operation ID: `jobs.create`
- Auth: Bearer workload token
- Version header: `x-deployer-runtime-version: 1` required
- Parameters:
  - `X-Deployer-Runtime-Version` (header, required): string
  - `X-Request-Id` (header, optional): string
  - `X-Deployer-Timeout-Ms` (header, optional): string
- Request body: required
  - `application/json`: object { maxAttempts?: integer; name: string; payload?: object; timeoutMs?: integer; ttlSeconds?: integer }
- Responses:
  - `200` `application/json` — OK: object { attempts: integer; cancelledAt: string | null; completedAt: string | null; createdAt: string; deploymentId: string; environment: string; error: unknown; expiresAt: string; id: string; leaseExpiresAt: string | null; leaseOwner: unknown; maxAttempts: integer; name: string; payload: object; result: unknown | null; runAt: string; serviceId: string; status: enum("queued", "leased", "completed", "failed", "cancelled"); timeoutMs: integer; ttlSeconds: integer; updatedAt: string; workloadId: string }
  - `400` `application/json` — Invalid argument (400 INVALID_ARGUMENT).: `RuntimeErrorBody`
  - `401` `application/json` — Missing, malformed or rejected bearer token (401 UNAUTHENTICATED).: `RuntimeErrorBody`
  - `403` `application/json` — Token lacks a required scope (403 PERMISSION_DENIED).: `RuntimeErrorBody`
  - `404` `application/json` — Resource not found (404 NOT_FOUND).: `RuntimeErrorBody`
  - `408` `application/json` — Request aborted (408 ABORTED).: `RuntimeErrorBody`
  - `409` `application/json` — Conflicting state or Idempotency-Key reuse with a different body (409 CONFLICT).: `RuntimeErrorBody`
  - `412` `application/json` — Precondition or advertised runtime feature not supported (412 FAILED_PRECONDITION).: `RuntimeErrorBody`
  - `413` `application/json` — Request body exceeds the body limit (413 RESOURCE_EXHAUSTED).: `RuntimeErrorBody`
  - `426` `application/json` — Missing, non-numeric or unsupported X-Deployer-Runtime-Version (426 FAILED_PRECONDITION).: `RuntimeVersionMismatchError`
  - `429` `application/json` — Rate limited or quota exceeded; `retryAfterMs` may be present (429 RESOURCE_EXHAUSTED).: `RuntimeErrorBody`
  - `500` `application/json` — Internal server error (500 INTERNAL).: `RuntimeErrorBody`
  - `503` `application/json` — Runtime temporarily unavailable (503 UNAVAILABLE).: `RuntimeErrorBody`
  - `504` `application/json` — Request deadline exceeded (504 DEADLINE_EXCEEDED).: `RuntimeErrorBody`

### `GET /api/v1/jobs/{jobId}`

- Operation ID: `jobs.get`
- Summary: List runtimeJobs
- Description: Retrieve a list of runtimeJobs
- Auth: Bearer workload token
- Version header: `x-deployer-runtime-version: 1` required
- Parameters:
  - `X-Deployer-Runtime-Version` (header, required): string
  - `X-Request-Id` (header, optional): string
  - `X-Deployer-Timeout-Ms` (header, optional): string
  - `jobId` (path, required): string
- Request body: none
- Responses:
  - `200` `application/json` — OK: object { attempts: integer; cancelledAt: string | null; completedAt: string | null; createdAt: string; deploymentId: string; environment: string; error: unknown; expiresAt: string; id: string; leaseExpiresAt: string | null; leaseOwner: unknown; maxAttempts: integer; name: string; payload: object; result: unknown | null; runAt: string; serviceId: string; status: enum("queued", "leased", "completed", "failed", "cancelled"); timeoutMs: integer; ttlSeconds: integer; updatedAt: string; workloadId: string }
  - `400` `application/json` — Invalid argument (400 INVALID_ARGUMENT).: `RuntimeErrorBody`
  - `401` `application/json` — Missing, malformed or rejected bearer token (401 UNAUTHENTICATED).: `RuntimeErrorBody`
  - `403` `application/json` — Token lacks a required scope (403 PERMISSION_DENIED).: `RuntimeErrorBody`
  - `404` `application/json` — Resource not found (404 NOT_FOUND).: `RuntimeErrorBody`
  - `408` `application/json` — Request aborted (408 ABORTED).: `RuntimeErrorBody`
  - `409` `application/json` — Conflicting state or Idempotency-Key reuse with a different body (409 CONFLICT).: `RuntimeErrorBody`
  - `412` `application/json` — Precondition or advertised runtime feature not supported (412 FAILED_PRECONDITION).: `RuntimeErrorBody`
  - `413` `application/json` — Request body exceeds the body limit (413 RESOURCE_EXHAUSTED).: `RuntimeErrorBody`
  - `426` `application/json` — Missing, non-numeric or unsupported X-Deployer-Runtime-Version (426 FAILED_PRECONDITION).: `RuntimeVersionMismatchError`
  - `429` `application/json` — Rate limited or quota exceeded; `retryAfterMs` may be present (429 RESOURCE_EXHAUSTED).: `RuntimeErrorBody`
  - `500` `application/json` — Internal server error (500 INTERNAL).: `RuntimeErrorBody`
  - `503` `application/json` — Runtime temporarily unavailable (503 UNAVAILABLE).: `RuntimeErrorBody`
  - `504` `application/json` — Request deadline exceeded (504 DEADLINE_EXCEEDED).: `RuntimeErrorBody`

### `DELETE /api/v1/jobs/{jobId}`

- Operation ID: `jobs.cancel`
- Auth: Bearer workload token
- Version header: `x-deployer-runtime-version: 1` required
- Parameters:
  - `X-Deployer-Runtime-Version` (header, required): string
  - `X-Request-Id` (header, optional): string
  - `X-Deployer-Timeout-Ms` (header, optional): string
  - `jobId` (path, required): string
- Request body: none
- Responses:
  - `200` `application/json` — OK: object { attempts: integer; cancelledAt: string | null; completedAt: string | null; createdAt: string; deploymentId: string; environment: string; error: unknown; expiresAt: string; id: string; leaseExpiresAt: string | null; leaseOwner: unknown; maxAttempts: integer; name: string; payload: object; result: unknown | null; runAt: string; serviceId: string; status: enum("queued", "leased", "completed", "failed", "cancelled"); timeoutMs: integer; ttlSeconds: integer; updatedAt: string; workloadId: string }
  - `400` `application/json` — Invalid argument (400 INVALID_ARGUMENT).: `RuntimeErrorBody`
  - `401` `application/json` — Missing, malformed or rejected bearer token (401 UNAUTHENTICATED).: `RuntimeErrorBody`
  - `403` `application/json` — Token lacks a required scope (403 PERMISSION_DENIED).: `RuntimeErrorBody`
  - `404` `application/json` — Resource not found (404 NOT_FOUND).: `RuntimeErrorBody`
  - `408` `application/json` — Request aborted (408 ABORTED).: `RuntimeErrorBody`
  - `409` `application/json` — Conflicting state or Idempotency-Key reuse with a different body (409 CONFLICT).: `RuntimeErrorBody`
  - `412` `application/json` — Precondition or advertised runtime feature not supported (412 FAILED_PRECONDITION).: `RuntimeErrorBody`
  - `413` `application/json` — Request body exceeds the body limit (413 RESOURCE_EXHAUSTED).: `RuntimeErrorBody`
  - `426` `application/json` — Missing, non-numeric or unsupported X-Deployer-Runtime-Version (426 FAILED_PRECONDITION).: `RuntimeVersionMismatchError`
  - `429` `application/json` — Rate limited or quota exceeded; `retryAfterMs` may be present (429 RESOURCE_EXHAUSTED).: `RuntimeErrorBody`
  - `500` `application/json` — Internal server error (500 INTERNAL).: `RuntimeErrorBody`
  - `503` `application/json` — Runtime temporarily unavailable (503 UNAVAILABLE).: `RuntimeErrorBody`
  - `504` `application/json` — Request deadline exceeded (504 DEADLINE_EXCEEDED).: `RuntimeErrorBody`

### `POST /api/v1/jobs/{jobId}/await`

- Operation ID: `jobs.await`
- Auth: Bearer workload token
- Version header: `x-deployer-runtime-version: 1` required
- Parameters:
  - `X-Deployer-Runtime-Version` (header, required): string
  - `X-Request-Id` (header, optional): string
  - `X-Deployer-Timeout-Ms` (header, optional): string
  - `jobId` (path, required): string
- Request body: optional
  - `application/json`: object { timeoutMs?: integer }
- Responses:
  - `200` `application/json` — OK: object { attempts: integer; cancelledAt: string | null; completedAt: string | null; createdAt: string; deploymentId: string; environment: string; error: unknown; expiresAt: string; id: string; leaseExpiresAt: string | null; leaseOwner: unknown; maxAttempts: integer; name: string; payload: object; result: unknown | null; runAt: string; serviceId: string; status: enum("queued", "leased", "completed", "failed", "cancelled"); timeoutMs: integer; ttlSeconds: integer; updatedAt: string; workloadId: string }
  - `400` `application/json` — Invalid argument (400 INVALID_ARGUMENT).: `RuntimeErrorBody`
  - `401` `application/json` — Missing, malformed or rejected bearer token (401 UNAUTHENTICATED).: `RuntimeErrorBody`
  - `403` `application/json` — Token lacks a required scope (403 PERMISSION_DENIED).: `RuntimeErrorBody`
  - `404` `application/json` — Resource not found (404 NOT_FOUND).: `RuntimeErrorBody`
  - `408` `application/json` — Request aborted (408 ABORTED).: `RuntimeErrorBody`
  - `409` `application/json` — Conflicting state or Idempotency-Key reuse with a different body (409 CONFLICT).: `RuntimeErrorBody`
  - `412` `application/json` — Precondition or advertised runtime feature not supported (412 FAILED_PRECONDITION).: `RuntimeErrorBody`
  - `413` `application/json` — Request body exceeds the body limit (413 RESOURCE_EXHAUSTED).: `RuntimeErrorBody`
  - `426` `application/json` — Missing, non-numeric or unsupported X-Deployer-Runtime-Version (426 FAILED_PRECONDITION).: `RuntimeVersionMismatchError`
  - `429` `application/json` — Rate limited or quota exceeded; `retryAfterMs` may be present (429 RESOURCE_EXHAUSTED).: `RuntimeErrorBody`
  - `500` `application/json` — Internal server error (500 INTERNAL).: `RuntimeErrorBody`
  - `503` `application/json` — Runtime temporarily unavailable (503 UNAVAILABLE).: `RuntimeErrorBody`
  - `504` `application/json` — Request deadline exceeded (504 DEADLINE_EXCEEDED).: `RuntimeErrorBody`

### `GET /api/v1/logs`

- Operation ID: `logs.query`
- Summary: List runtimeLogss
- Description: Retrieve a list of runtimeLogss
- Auth: Bearer workload token
- Version header: `x-deployer-runtime-version: 1` required
- Parameters:
  - `X-Deployer-Runtime-Version` (header, required): string
  - `X-Request-Id` (header, optional): string
  - `X-Deployer-Timeout-Ms` (header, optional): string
  - `limit` (query, optional): integer
  - `since` (query, optional): string
- Request body: none
- Responses:
  - `200` `application/json` — OK: object { lines: array<{ at: string; containerId: string; containerName: string; id: string; level: enum("info", "warn", "error"); stream: enum("stdout", "stderr"); text: string }>; truncated: boolean }
  - `400` `application/json` — Invalid argument (400 INVALID_ARGUMENT).: `RuntimeErrorBody`
  - `401` `application/json` — Missing, malformed or rejected bearer token (401 UNAUTHENTICATED).: `RuntimeErrorBody`
  - `403` `application/json` — Token lacks a required scope (403 PERMISSION_DENIED).: `RuntimeErrorBody`
  - `404` `application/json` — Resource not found (404 NOT_FOUND).: `RuntimeErrorBody`
  - `408` `application/json` — Request aborted (408 ABORTED).: `RuntimeErrorBody`
  - `409` `application/json` — Conflicting state or Idempotency-Key reuse with a different body (409 CONFLICT).: `RuntimeErrorBody`
  - `412` `application/json` — Precondition or advertised runtime feature not supported (412 FAILED_PRECONDITION).: `RuntimeErrorBody`
  - `413` `application/json` — Request body exceeds the body limit (413 RESOURCE_EXHAUSTED).: `RuntimeErrorBody`
  - `426` `application/json` — Missing, non-numeric or unsupported X-Deployer-Runtime-Version (426 FAILED_PRECONDITION).: `RuntimeVersionMismatchError`
  - `429` `application/json` — Rate limited or quota exceeded; `retryAfterMs` may be present (429 RESOURCE_EXHAUSTED).: `RuntimeErrorBody`
  - `500` `application/json` — Internal server error (500 INTERNAL).: `RuntimeErrorBody`
  - `503` `application/json` — Runtime temporarily unavailable (503 UNAVAILABLE).: `RuntimeErrorBody`
  - `504` `application/json` — Request deadline exceeded (504 DEADLINE_EXCEEDED).: `RuntimeErrorBody`

### `POST /api/v1/logs/emit`

- Operation ID: `logs.emit`
- Auth: Bearer workload token
- Version header: `x-deployer-runtime-version: 1` required
- Parameters:
  - `X-Deployer-Runtime-Version` (header, required): string
  - `X-Request-Id` (header, optional): string
  - `X-Deployer-Timeout-Ms` (header, optional): string
- Request body: required
  - `application/json`: object { lines: array<{ at?: string; fields?: object; level: enum("debug", "info", "warn", "error"); message: string; spanId?: string; stream?: enum("stdout", "stderr"); traceId?: string }>; traceparent?: string }
- Responses:
  - `200` `application/json` — OK: object { accepted: integer; duplicates: integer; firstId: unknown; lastId: unknown; receivedAt: string }
  - `400` `application/json` — Invalid argument (400 INVALID_ARGUMENT).: `RuntimeErrorBody`
  - `401` `application/json` — Missing, malformed or rejected bearer token (401 UNAUTHENTICATED).: `RuntimeErrorBody`
  - `403` `application/json` — Token lacks a required scope (403 PERMISSION_DENIED).: `RuntimeErrorBody`
  - `404` `application/json` — Resource not found (404 NOT_FOUND).: `RuntimeErrorBody`
  - `408` `application/json` — Request aborted (408 ABORTED).: `RuntimeErrorBody`
  - `409` `application/json` — Conflicting state or Idempotency-Key reuse with a different body (409 CONFLICT).: `RuntimeErrorBody`
  - `412` `application/json` — Precondition or advertised runtime feature not supported (412 FAILED_PRECONDITION).: `RuntimeErrorBody`
  - `413` `application/json` — Request body exceeds the body limit (413 RESOURCE_EXHAUSTED).: `RuntimeErrorBody`
  - `426` `application/json` — Missing, non-numeric or unsupported X-Deployer-Runtime-Version (426 FAILED_PRECONDITION).: `RuntimeVersionMismatchError`
  - `429` `application/json` — Rate limited or quota exceeded; `retryAfterMs` may be present (429 RESOURCE_EXHAUSTED).: `RuntimeErrorBody`
  - `500` `application/json` — Internal server error (500 INTERNAL).: `RuntimeErrorBody`
  - `503` `application/json` — Runtime temporarily unavailable (503 UNAVAILABLE).: `RuntimeErrorBody`
  - `504` `application/json` — Request deadline exceeded (504 DEADLINE_EXCEEDED).: `RuntimeErrorBody`

### `GET /api/v1/logs/history`

- Operation ID: `logs.history`
- Summary: List runtimeLogHistoryPages
- Description: Retrieve a list of runtimeLogHistoryPages
- Auth: Bearer workload token
- Version header: `x-deployer-runtime-version: 1` required
- Parameters:
  - `X-Deployer-Runtime-Version` (header, required): string
  - `X-Request-Id` (header, optional): string
  - `X-Deployer-Timeout-Ms` (header, optional): string
  - `cursor` (query, optional): string
  - `limit` (query, optional): integer
  - `since` (query, optional): string
  - `until` (query, optional): string
  - `level` (query, optional): enum("debug", "info", "warn", "error")
  - `stream` (query, optional): enum("stdout", "stderr")
  - `text` (query, optional): string
  - `fields` (query, optional): string
- Request body: none
- Responses:
  - `200` `application/json` — OK: object { generatedAt: string; lines: array<{ at: string; containerId: string; containerName: string; deploymentId: unknown; environment: unknown; fields: object; id: string; level: enum("debug", "info", "warn", "error"); message: string; receivedAt: string; serviceId: unknown; source: string; spanId: unknown; stream: enum("stdout", "stderr"); traceId: unknown; traceparent: unknown }>; nextCursor: unknown; retentionFrom: string; truncated: boolean }
  - `400` `application/json` — Invalid argument (400 INVALID_ARGUMENT).: `RuntimeErrorBody`
  - `401` `application/json` — Missing, malformed or rejected bearer token (401 UNAUTHENTICATED).: `RuntimeErrorBody`
  - `403` `application/json` — Token lacks a required scope (403 PERMISSION_DENIED).: `RuntimeErrorBody`
  - `404` `application/json` — Resource not found (404 NOT_FOUND).: `RuntimeErrorBody`
  - `408` `application/json` — Request aborted (408 ABORTED).: `RuntimeErrorBody`
  - `409` `application/json` — Conflicting state or Idempotency-Key reuse with a different body (409 CONFLICT).: `RuntimeErrorBody`
  - `412` `application/json` — Precondition or advertised runtime feature not supported (412 FAILED_PRECONDITION).: `RuntimeErrorBody`
  - `413` `application/json` — Request body exceeds the body limit (413 RESOURCE_EXHAUSTED).: `RuntimeErrorBody`
  - `426` `application/json` — Missing, non-numeric or unsupported X-Deployer-Runtime-Version (426 FAILED_PRECONDITION).: `RuntimeVersionMismatchError`
  - `429` `application/json` — Rate limited or quota exceeded; `retryAfterMs` may be present (429 RESOURCE_EXHAUSTED).: `RuntimeErrorBody`
  - `500` `application/json` — Internal server error (500 INTERNAL).: `RuntimeErrorBody`
  - `503` `application/json` — Runtime temporarily unavailable (503 UNAVAILABLE).: `RuntimeErrorBody`
  - `504` `application/json` — Request deadline exceeded (504 DEADLINE_EXCEEDED).: `RuntimeErrorBody`

### `GET /api/v1/logs/history/stream`

- Operation ID: `logs.historyStream`
- Summary: List runtimeLogHistoryLines
- Description: Retrieve a list of runtimeLogHistoryLines
- Auth: Bearer workload token
- Version header: `x-deployer-runtime-version: 1` required
- Parameters:
  - `X-Deployer-Runtime-Version` (header, required): string
  - `X-Request-Id` (header, optional): string
  - `X-Deployer-Timeout-Ms` (header, optional): string
  - `after` (query, optional): string
  - `tail` (query, optional): integer
  - `level` (query, optional): enum("debug", "info", "warn", "error")
  - `stream` (query, optional): enum("stdout", "stderr")
  - `text` (query, optional): string
  - `fields` (query, optional): string
  - `?` (?, optional): unknown
- Request body: none
- Responses:
  - `200` `text/event-stream` — Event stream of persisted runtime log lines: `RuntimeLogHistoryStream`
  - `400` `application/json` — Invalid argument (400 INVALID_ARGUMENT).: `RuntimeErrorBody`
  - `401` `application/json` — Missing, malformed or rejected bearer token (401 UNAUTHENTICATED).: `RuntimeErrorBody`
  - `403` `application/json` — Token lacks a required scope (403 PERMISSION_DENIED).: `RuntimeErrorBody`
  - `404` `application/json` — Resource not found (404 NOT_FOUND).: `RuntimeErrorBody`
  - `408` `application/json` — Request aborted (408 ABORTED).: `RuntimeErrorBody`
  - `409` `application/json` — Conflicting state or Idempotency-Key reuse with a different body (409 CONFLICT).: `RuntimeErrorBody`
  - `412` `application/json` — Precondition or advertised runtime feature not supported (412 FAILED_PRECONDITION).: `RuntimeErrorBody`
  - `413` `application/json` — Request body exceeds the body limit (413 RESOURCE_EXHAUSTED).: `RuntimeErrorBody`
  - `426` `application/json` — Missing, non-numeric or unsupported X-Deployer-Runtime-Version (426 FAILED_PRECONDITION).: `RuntimeVersionMismatchError`
  - `429` `application/json` — Rate limited or quota exceeded; `retryAfterMs` may be present (429 RESOURCE_EXHAUSTED).: `RuntimeErrorBody`
  - `500` `application/json` — Internal server error (500 INTERNAL).: `RuntimeErrorBody`
  - `503` `application/json` — Runtime temporarily unavailable (503 UNAVAILABLE).: `RuntimeErrorBody`
  - `504` `application/json` — Request deadline exceeded (504 DEADLINE_EXCEEDED).: `RuntimeErrorBody`

### `GET /api/v1/logs/stream`

- Operation ID: `logs.stream`
- Summary: List runtimeLogStreams
- Description: Retrieve a list of runtimeLogStreams
- Auth: Bearer workload token
- Version header: `x-deployer-runtime-version: 1` required
- Parameters:
  - `X-Deployer-Runtime-Version` (header, required): string
  - `X-Request-Id` (header, optional): string
  - `X-Deployer-Timeout-Ms` (header, optional): string
  - `level` (query, optional): enum("info", "warn", "error")
  - `stream` (query, optional): enum("stdout", "stderr")
  - `after` (query, optional): string
  - `tail` (query, optional): integer
  - `follow` (query, optional): boolean
  - `?` (?, optional): unknown
- Request body: none
- Responses:
  - `200` `text/event-stream` — Event stream of runtime log lines: `RuntimeLogStream`
  - `400` `application/json` — Invalid argument (400 INVALID_ARGUMENT).: `RuntimeErrorBody`
  - `401` `application/json` — Missing, malformed or rejected bearer token (401 UNAUTHENTICATED).: `RuntimeErrorBody`
  - `403` `application/json` — Token lacks a required scope (403 PERMISSION_DENIED).: `RuntimeErrorBody`
  - `404` `application/json` — Resource not found (404 NOT_FOUND).: `RuntimeErrorBody`
  - `408` `application/json` — Request aborted (408 ABORTED).: `RuntimeErrorBody`
  - `409` `application/json` — Conflicting state or Idempotency-Key reuse with a different body (409 CONFLICT).: `RuntimeErrorBody`
  - `412` `application/json` — Precondition or advertised runtime feature not supported (412 FAILED_PRECONDITION).: `RuntimeErrorBody`
  - `413` `application/json` — Request body exceeds the body limit (413 RESOURCE_EXHAUSTED).: `RuntimeErrorBody`
  - `426` `application/json` — Missing, non-numeric or unsupported X-Deployer-Runtime-Version (426 FAILED_PRECONDITION).: `RuntimeVersionMismatchError`
  - `429` `application/json` — Rate limited or quota exceeded; `retryAfterMs` may be present (429 RESOURCE_EXHAUSTED).: `RuntimeErrorBody`
  - `500` `application/json` — Internal server error (500 INTERNAL).: `RuntimeErrorBody`
  - `503` `application/json` — Runtime temporarily unavailable (503 UNAVAILABLE).: `RuntimeErrorBody`
  - `504` `application/json` — Request deadline exceeded (504 DEADLINE_EXCEEDED).: `RuntimeErrorBody`

### `GET /api/v1/meta`

- Operation ID: `meta.info`
- Summary: List runtimeInfos
- Description: Retrieve a list of runtimeInfos
- Auth: Bearer workload token
- Version header: `x-deployer-runtime-version: 1` required
- Parameters:
  - `X-Deployer-Runtime-Version` (header, required): string
  - `X-Request-Id` (header, optional): string
  - `X-Deployer-Timeout-Ms` (header, optional): string
- Request body: none
- Responses:
  - `200` `application/json` — OK: object { features: array<enum("identity", "discovery", "config", "flags", "logs", "metrics", "health", "processes", "jobs", "schedules", "events", "storage", "usage", "database", "secrets", "auth", "access_log")>; maxProtocolVersion: const 1; minProtocolVersion: const 1; protocolVersion: const 1 }
  - `400` `application/json` — Invalid argument (400 INVALID_ARGUMENT).: `RuntimeErrorBody`
  - `401` `application/json` — Missing, malformed or rejected bearer token (401 UNAUTHENTICATED).: `RuntimeErrorBody`
  - `403` `application/json` — Token lacks a required scope (403 PERMISSION_DENIED).: `RuntimeErrorBody`
  - `404` `application/json` — Resource not found (404 NOT_FOUND).: `RuntimeErrorBody`
  - `408` `application/json` — Request aborted (408 ABORTED).: `RuntimeErrorBody`
  - `409` `application/json` — Conflicting state or Idempotency-Key reuse with a different body (409 CONFLICT).: `RuntimeErrorBody`
  - `412` `application/json` — Precondition or advertised runtime feature not supported (412 FAILED_PRECONDITION).: `RuntimeErrorBody`
  - `413` `application/json` — Request body exceeds the body limit (413 RESOURCE_EXHAUSTED).: `RuntimeErrorBody`
  - `426` `application/json` — Missing, non-numeric or unsupported X-Deployer-Runtime-Version (426 FAILED_PRECONDITION).: `RuntimeVersionMismatchError`
  - `429` `application/json` — Rate limited or quota exceeded; `retryAfterMs` may be present (429 RESOURCE_EXHAUSTED).: `RuntimeErrorBody`
  - `500` `application/json` — Internal server error (500 INTERNAL).: `RuntimeErrorBody`
  - `503` `application/json` — Runtime temporarily unavailable (503 UNAVAILABLE).: `RuntimeErrorBody`
  - `504` `application/json` — Request deadline exceeded (504 DEADLINE_EXCEEDED).: `RuntimeErrorBody`

### `GET /api/v1/meta/deployment`

- Operation ID: `meta.deployment`
- Summary: Get runtimeDeployment by id
- Description: Retrieve a specific runtimeDeployment by their id
- Auth: Bearer workload token
- Version header: `x-deployer-runtime-version: 1` required
- Parameters:
  - `X-Deployer-Runtime-Version` (header, required): string
  - `X-Request-Id` (header, optional): string
  - `X-Deployer-Timeout-Ms` (header, optional): string
- Request body: none
- Responses:
  - `200` `application/json` — OK: object { deploymentId: string; environment: string; environmentId: string; image: unknown; node: string; organizationId: string; projectId: string; release: unknown; replicas: integer | null; serviceId: string; startedAt: string | null }
  - `400` `application/json` — Invalid argument (400 INVALID_ARGUMENT).: `RuntimeErrorBody`
  - `401` `application/json` — Missing, malformed or rejected bearer token (401 UNAUTHENTICATED).: `RuntimeErrorBody`
  - `403` `application/json` — Token lacks a required scope (403 PERMISSION_DENIED).: `RuntimeErrorBody`
  - `404` `application/json` — Resource not found (404 NOT_FOUND).: `RuntimeErrorBody`
  - `408` `application/json` — Request aborted (408 ABORTED).: `RuntimeErrorBody`
  - `409` `application/json` — Conflicting state or Idempotency-Key reuse with a different body (409 CONFLICT).: `RuntimeErrorBody`
  - `412` `application/json` — Precondition or advertised runtime feature not supported (412 FAILED_PRECONDITION).: `RuntimeErrorBody`
  - `413` `application/json` — Request body exceeds the body limit (413 RESOURCE_EXHAUSTED).: `RuntimeErrorBody`
  - `426` `application/json` — Missing, non-numeric or unsupported X-Deployer-Runtime-Version (426 FAILED_PRECONDITION).: `RuntimeVersionMismatchError`
  - `429` `application/json` — Rate limited or quota exceeded; `retryAfterMs` may be present (429 RESOURCE_EXHAUSTED).: `RuntimeErrorBody`
  - `500` `application/json` — Internal server error (500 INTERNAL).: `RuntimeErrorBody`
  - `503` `application/json` — Runtime temporarily unavailable (503 UNAVAILABLE).: `RuntimeErrorBody`
  - `504` `application/json` — Request deadline exceeded (504 DEADLINE_EXCEEDED).: `RuntimeErrorBody`

### `GET /api/v1/meta/whoami`

- Operation ID: `meta.whoami`
- Summary: Get runtimeWhoami by id
- Description: Retrieve a specific runtimeWhoami by their id
- Auth: Bearer workload token
- Version header: `x-deployer-runtime-version: 1` required
- Parameters:
  - `X-Deployer-Runtime-Version` (header, required): string
  - `X-Request-Id` (header, optional): string
  - `X-Deployer-Timeout-Ms` (header, optional): string
- Request body: none
- Responses:
  - `200` `application/json` — OK: object { deploymentId: string; environment: string; environmentId?: string; node: string; organizationId?: string; projectId: string; protocolVersion: const 1; scopes: array<string>; serviceId: string; workloadId: string }
  - `400` `application/json` — Invalid argument (400 INVALID_ARGUMENT).: `RuntimeErrorBody`
  - `401` `application/json` — Missing, malformed or rejected bearer token (401 UNAUTHENTICATED).: `RuntimeErrorBody`
  - `403` `application/json` — Token lacks a required scope (403 PERMISSION_DENIED).: `RuntimeErrorBody`
  - `404` `application/json` — Resource not found (404 NOT_FOUND).: `RuntimeErrorBody`
  - `408` `application/json` — Request aborted (408 ABORTED).: `RuntimeErrorBody`
  - `409` `application/json` — Conflicting state or Idempotency-Key reuse with a different body (409 CONFLICT).: `RuntimeErrorBody`
  - `412` `application/json` — Precondition or advertised runtime feature not supported (412 FAILED_PRECONDITION).: `RuntimeErrorBody`
  - `413` `application/json` — Request body exceeds the body limit (413 RESOURCE_EXHAUSTED).: `RuntimeErrorBody`
  - `426` `application/json` — Missing, non-numeric or unsupported X-Deployer-Runtime-Version (426 FAILED_PRECONDITION).: `RuntimeVersionMismatchError`
  - `429` `application/json` — Rate limited or quota exceeded; `retryAfterMs` may be present (429 RESOURCE_EXHAUSTED).: `RuntimeErrorBody`
  - `500` `application/json` — Internal server error (500 INTERNAL).: `RuntimeErrorBody`
  - `503` `application/json` — Runtime temporarily unavailable (503 UNAVAILABLE).: `RuntimeErrorBody`
  - `504` `application/json` — Request deadline exceeded (504 DEADLINE_EXCEEDED).: `RuntimeErrorBody`

### `GET /api/v1/metrics`

- Operation ID: `metrics.catalog`
- Summary: List runtimeMetricsCatalogs
- Description: Retrieve a list of runtimeMetricsCatalogs
- Auth: Bearer workload token
- Version header: `x-deployer-runtime-version: 1` required
- Parameters:
  - `X-Deployer-Runtime-Version` (header, required): string
  - `X-Request-Id` (header, optional): string
  - `X-Deployer-Timeout-Ms` (header, optional): string
- Request body: none
- Responses:
  - `200` `application/json` — OK: object { deploymentId: string; environment: string; generatedAt: string; metrics: array<{ kind: enum("gauge", "counter"); name: string; newestAt: string | null; oldestAt: string | null; seriesCount: integer }>; serviceId: string }
  - `400` `application/json` — Invalid argument (400 INVALID_ARGUMENT).: `RuntimeErrorBody`
  - `401` `application/json` — Missing, malformed or rejected bearer token (401 UNAUTHENTICATED).: `RuntimeErrorBody`
  - `403` `application/json` — Token lacks a required scope (403 PERMISSION_DENIED).: `RuntimeErrorBody`
  - `404` `application/json` — Resource not found (404 NOT_FOUND).: `RuntimeErrorBody`
  - `408` `application/json` — Request aborted (408 ABORTED).: `RuntimeErrorBody`
  - `409` `application/json` — Conflicting state or Idempotency-Key reuse with a different body (409 CONFLICT).: `RuntimeErrorBody`
  - `412` `application/json` — Precondition or advertised runtime feature not supported (412 FAILED_PRECONDITION).: `RuntimeErrorBody`
  - `413` `application/json` — Request body exceeds the body limit (413 RESOURCE_EXHAUSTED).: `RuntimeErrorBody`
  - `426` `application/json` — Missing, non-numeric or unsupported X-Deployer-Runtime-Version (426 FAILED_PRECONDITION).: `RuntimeVersionMismatchError`
  - `429` `application/json` — Rate limited or quota exceeded; `retryAfterMs` may be present (429 RESOURCE_EXHAUSTED).: `RuntimeErrorBody`
  - `500` `application/json` — Internal server error (500 INTERNAL).: `RuntimeErrorBody`
  - `503` `application/json` — Runtime temporarily unavailable (503 UNAVAILABLE).: `RuntimeErrorBody`
  - `504` `application/json` — Request deadline exceeded (504 DEADLINE_EXCEEDED).: `RuntimeErrorBody`

### `GET /api/v1/metrics/scrape`

- Operation ID: `metrics.scrape`
- Summary: Get runtimeMetricsScrape by id
- Description: Retrieve a specific runtimeMetricsScrape by their id
- Auth: Bearer workload token
- Version header: `x-deployer-runtime-version: 1` required
- Parameters:
  - `X-Deployer-Runtime-Version` (header, required): string
  - `X-Request-Id` (header, optional): string
  - `X-Deployer-Timeout-Ms` (header, optional): string
- Request body: none
- Responses:
  - `200` `application/json` — OK: object { configured: const true; deploymentId: string; descriptor: { enabled: boolean; intervalSeconds: number; labels: object; path: string; port: integer; scheme: enum("http", "https") }; environment: string; generatedAt: string; serviceId: string; source: enum("service", "project", "none") }
  - `400` `application/json` — Invalid argument (400 INVALID_ARGUMENT).: `RuntimeErrorBody`
  - `401` `application/json` — Missing, malformed or rejected bearer token (401 UNAUTHENTICATED).: `RuntimeErrorBody`
  - `403` `application/json` — Token lacks a required scope (403 PERMISSION_DENIED).: `RuntimeErrorBody`
  - `404` `application/json` — Resource not found (404 NOT_FOUND).: `RuntimeErrorBody`
  - `408` `application/json` — Request aborted (408 ABORTED).: `RuntimeErrorBody`
  - `409` `application/json` — Conflicting state or Idempotency-Key reuse with a different body (409 CONFLICT).: `RuntimeErrorBody`
  - `412` `application/json` — Precondition or advertised runtime feature not supported (412 FAILED_PRECONDITION).: `RuntimeErrorBody`
  - `413` `application/json` — Request body exceeds the body limit (413 RESOURCE_EXHAUSTED).: `RuntimeErrorBody`
  - `426` `application/json` — Missing, non-numeric or unsupported X-Deployer-Runtime-Version (426 FAILED_PRECONDITION).: `RuntimeVersionMismatchError`
  - `429` `application/json` — Rate limited or quota exceeded; `retryAfterMs` may be present (429 RESOURCE_EXHAUSTED).: `RuntimeErrorBody`
  - `500` `application/json` — Internal server error (500 INTERNAL).: `RuntimeErrorBody`
  - `503` `application/json` — Runtime temporarily unavailable (503 UNAVAILABLE).: `RuntimeErrorBody`
  - `504` `application/json` — Request deadline exceeded (504 DEADLINE_EXCEEDED).: `RuntimeErrorBody`

### `GET /api/v1/metrics/series`

- Operation ID: `metrics.series`
- Summary: List runtimeMetricsSeriess
- Description: Retrieve a list of runtimeMetricsSeriess
- Auth: Bearer workload token
- Version header: `x-deployer-runtime-version: 1` required
- Parameters:
  - `X-Deployer-Runtime-Version` (header, required): string
  - `X-Request-Id` (header, optional): string
  - `X-Deployer-Timeout-Ms` (header, optional): string
  - `metric` (query, required): string
  - `range` (query, optional): enum("1h", "6h", "24h", "7d", "30d")
  - `stepSeconds` (query, optional): integer
  - `from` (query, optional): string
  - `to` (query, optional): string
  - `labels` (query, optional): string
- Request body: none
- Responses:
  - `200` `application/json` — OK: object { aggregation: const "avg"; coverage: enum("full", "partial", "none"); deploymentId: string; environment: string; from: string; generatedAt: string; metric: string; points: array<{ at: string; avg: number; max: number; min: number; samples: integer; sum: number }>; retentionFrom: string | null; sampleCount: integer; serviceId: string; source: enum("raw", "rollup", "none"); stepSeconds: integer; to: string }
  - `400` `application/json` — Invalid argument (400 INVALID_ARGUMENT).: `RuntimeErrorBody`
  - `401` `application/json` — Missing, malformed or rejected bearer token (401 UNAUTHENTICATED).: `RuntimeErrorBody`
  - `403` `application/json` — Token lacks a required scope (403 PERMISSION_DENIED).: `RuntimeErrorBody`
  - `404` `application/json` — Resource not found (404 NOT_FOUND).: `RuntimeErrorBody`
  - `408` `application/json` — Request aborted (408 ABORTED).: `RuntimeErrorBody`
  - `409` `application/json` — Conflicting state or Idempotency-Key reuse with a different body (409 CONFLICT).: `RuntimeErrorBody`
  - `412` `application/json` — Precondition or advertised runtime feature not supported (412 FAILED_PRECONDITION).: `RuntimeErrorBody`
  - `413` `application/json` — Request body exceeds the body limit (413 RESOURCE_EXHAUSTED).: `RuntimeErrorBody`
  - `426` `application/json` — Missing, non-numeric or unsupported X-Deployer-Runtime-Version (426 FAILED_PRECONDITION).: `RuntimeVersionMismatchError`
  - `429` `application/json` — Rate limited or quota exceeded; `retryAfterMs` may be present (429 RESOURCE_EXHAUSTED).: `RuntimeErrorBody`
  - `500` `application/json` — Internal server error (500 INTERNAL).: `RuntimeErrorBody`
  - `503` `application/json` — Runtime temporarily unavailable (503 UNAVAILABLE).: `RuntimeErrorBody`
  - `504` `application/json` — Request deadline exceeded (504 DEADLINE_EXCEEDED).: `RuntimeErrorBody`

### `GET /api/v1/processes`

- Operation ID: `processes.list`
- Summary: List runtimeProcessLists
- Description: Retrieve a list of runtimeProcessLists
- Auth: Bearer workload token
- Version header: `x-deployer-runtime-version: 1` required
- Parameters:
  - `X-Deployer-Runtime-Version` (header, required): string
  - `X-Request-Id` (header, optional): string
  - `X-Deployer-Timeout-Ms` (header, optional): string
- Request body: none
- Responses:
  - `200` `application/json` — OK: object { deploymentId: string; environment: string; generatedAt: string; processes: array<{ command: array<string>; containerId: unknown; createdAt: string; deploymentId: string; diskBytes: integer; environment: string; exitCode: integer | null; expiresAt: string | null; id: string; image: string; imageDigest: string; lastError: unknown; logConfig: { driver: const "json-file"; maxFile: integer; maxSize: string }; memoryBytes: integer; name: string; nanoCpus: integer; nodeId: string; ownershipLabels: object; pidsLimit: integer; restartCount: integer; serviceId: string; status: enum("starting", "running", "stopped", "failed"); stoppedAt: string | null; updatedAt: string; workloadId: string }>; quota: { createRateLimitPerMinute: integer; execEnabled: boolean; execRequiresApproval: boolean; killSwitch: boolean; maxChildren: integer }; serviceId: string }
  - `400` `application/json` — Invalid argument (400 INVALID_ARGUMENT).: `RuntimeErrorBody`
  - `401` `application/json` — Missing, malformed or rejected bearer token (401 UNAUTHENTICATED).: `RuntimeErrorBody`
  - `403` `application/json` — Token lacks a required scope (403 PERMISSION_DENIED).: `RuntimeErrorBody`
  - `404` `application/json` — Resource not found (404 NOT_FOUND).: `RuntimeErrorBody`
  - `408` `application/json` — Request aborted (408 ABORTED).: `RuntimeErrorBody`
  - `409` `application/json` — Conflicting state or Idempotency-Key reuse with a different body (409 CONFLICT).: `RuntimeErrorBody`
  - `412` `application/json` — Precondition or advertised runtime feature not supported (412 FAILED_PRECONDITION).: `RuntimeErrorBody`
  - `413` `application/json` — Request body exceeds the body limit (413 RESOURCE_EXHAUSTED).: `RuntimeErrorBody`
  - `426` `application/json` — Missing, non-numeric or unsupported X-Deployer-Runtime-Version (426 FAILED_PRECONDITION).: `RuntimeVersionMismatchError`
  - `429` `application/json` — Rate limited or quota exceeded; `retryAfterMs` may be present (429 RESOURCE_EXHAUSTED).: `RuntimeErrorBody`
  - `500` `application/json` — Internal server error (500 INTERNAL).: `RuntimeErrorBody`
  - `503` `application/json` — Runtime temporarily unavailable (503 UNAVAILABLE).: `RuntimeErrorBody`
  - `504` `application/json` — Request deadline exceeded (504 DEADLINE_EXCEEDED).: `RuntimeErrorBody`

### `POST /api/v1/processes`

- Operation ID: `processes.create`
- Auth: Bearer workload token
- Version header: `x-deployer-runtime-version: 1` required
- Parameters:
  - `X-Deployer-Runtime-Version` (header, required): string
  - `X-Request-Id` (header, optional): string
  - `X-Deployer-Timeout-Ms` (header, optional): string
- Request body: required
  - `application/json`: object { command: array<string>; env?: object; image: string; name?: string; ttlSeconds?: integer }
- Responses:
  - `200` `application/json` — OK: object { command: array<string>; containerId: unknown; createdAt: string; deploymentId: string; diskBytes: integer; environment: string; exitCode: integer | null; expiresAt: string | null; id: string; image: string; imageDigest: string; lastError: unknown; logConfig: { driver: const "json-file"; maxFile: integer; maxSize: string }; memoryBytes: integer; name: string; nanoCpus: integer; nodeId: string; ownershipLabels: object; pidsLimit: integer; restartCount: integer; serviceId: string; status: enum("starting", "running", "stopped", "failed"); stoppedAt: string | null; updatedAt: string; workloadId: string }
  - `400` `application/json` — Invalid argument (400 INVALID_ARGUMENT).: `RuntimeErrorBody`
  - `401` `application/json` — Missing, malformed or rejected bearer token (401 UNAUTHENTICATED).: `RuntimeErrorBody`
  - `403` `application/json` — Token lacks a required scope (403 PERMISSION_DENIED).: `RuntimeErrorBody`
  - `404` `application/json` — Resource not found (404 NOT_FOUND).: `RuntimeErrorBody`
  - `408` `application/json` — Request aborted (408 ABORTED).: `RuntimeErrorBody`
  - `409` `application/json` — Conflicting state or Idempotency-Key reuse with a different body (409 CONFLICT).: `RuntimeErrorBody`
  - `412` `application/json` — Precondition or advertised runtime feature not supported (412 FAILED_PRECONDITION).: `RuntimeErrorBody`
  - `413` `application/json` — Request body exceeds the body limit (413 RESOURCE_EXHAUSTED).: `RuntimeErrorBody`
  - `426` `application/json` — Missing, non-numeric or unsupported X-Deployer-Runtime-Version (426 FAILED_PRECONDITION).: `RuntimeVersionMismatchError`
  - `429` `application/json` — Rate limited or quota exceeded; `retryAfterMs` may be present (429 RESOURCE_EXHAUSTED).: `RuntimeErrorBody`
  - `500` `application/json` — Internal server error (500 INTERNAL).: `RuntimeErrorBody`
  - `503` `application/json` — Runtime temporarily unavailable (503 UNAVAILABLE).: `RuntimeErrorBody`
  - `504` `application/json` — Request deadline exceeded (504 DEADLINE_EXCEEDED).: `RuntimeErrorBody`

### `POST /api/v1/processes/exec`

- Operation ID: `processes.exec`
- Auth: Bearer workload token
- Version header: `x-deployer-runtime-version: 1` required
- Parameters:
  - `X-Deployer-Runtime-Version` (header, required): string
  - `X-Request-Id` (header, optional): string
  - `X-Deployer-Timeout-Ms` (header, optional): string
- Request body: required
  - `application/json`: object { command: array<string>; maxOutputBytes?: integer; processId: string; timeoutMs?: integer }
- Responses:
  - `200` `application/json` — OK: object { auditId: unknown; commandDigest: string; durationMs: integer; execId: string; executedAt: string; exitCode: integer; output: string; outputTruncated: boolean; processId: string; timedOut: boolean }
  - `400` `application/json` — Invalid argument (400 INVALID_ARGUMENT).: `RuntimeErrorBody`
  - `401` `application/json` — Missing, malformed or rejected bearer token (401 UNAUTHENTICATED).: `RuntimeErrorBody`
  - `403` `application/json` — Token lacks a required scope (403 PERMISSION_DENIED).: `RuntimeErrorBody`
  - `404` `application/json` — Resource not found (404 NOT_FOUND).: `RuntimeErrorBody`
  - `408` `application/json` — Request aborted (408 ABORTED).: `RuntimeErrorBody`
  - `409` `application/json` — Conflicting state or Idempotency-Key reuse with a different body (409 CONFLICT).: `RuntimeErrorBody`
  - `412` `application/json` — Precondition or advertised runtime feature not supported (412 FAILED_PRECONDITION).: `RuntimeErrorBody`
  - `413` `application/json` — Request body exceeds the body limit (413 RESOURCE_EXHAUSTED).: `RuntimeErrorBody`
  - `426` `application/json` — Missing, non-numeric or unsupported X-Deployer-Runtime-Version (426 FAILED_PRECONDITION).: `RuntimeVersionMismatchError`
  - `429` `application/json` — Rate limited or quota exceeded; `retryAfterMs` may be present (429 RESOURCE_EXHAUSTED).: `RuntimeErrorBody`
  - `500` `application/json` — Internal server error (500 INTERNAL).: `RuntimeErrorBody`
  - `503` `application/json` — Runtime temporarily unavailable (503 UNAVAILABLE).: `RuntimeErrorBody`
  - `504` `application/json` — Request deadline exceeded (504 DEADLINE_EXCEEDED).: `RuntimeErrorBody`

### `POST /api/v1/processes/tasks`

- Operation ID: `processes.tasks.run`
- Auth: Bearer workload token
- Version header: `x-deployer-runtime-version: 1` required
- Parameters:
  - `X-Deployer-Runtime-Version` (header, required): string
  - `X-Request-Id` (header, optional): string
  - `X-Deployer-Timeout-Ms` (header, optional): string
- Request body: required
  - `application/json`: object { command: array<string>; maxOutputBytes?: integer; timeoutMs?: integer; ttlSeconds?: integer }
- Responses:
  - `200` `application/json` — OK: object { commandDigest: string; createdAt: string; deploymentId: string; environment: string; error: unknown; exitCode: integer | null; expiresAt: string | null; finishedAt: string | null; image: string; imageDigest: string; maxOutputBytes: integer; output: string; outputTruncated: boolean; serviceId: string; startedAt: string | null; status: enum("pending", "running", "succeeded", "failed", "timed_out", "cancelled"); taskId: string; timedOut: boolean; timeoutMs: integer; ttlSeconds: integer }
  - `400` `application/json` — Invalid argument (400 INVALID_ARGUMENT).: `RuntimeErrorBody`
  - `401` `application/json` — Missing, malformed or rejected bearer token (401 UNAUTHENTICATED).: `RuntimeErrorBody`
  - `403` `application/json` — Token lacks a required scope (403 PERMISSION_DENIED).: `RuntimeErrorBody`
  - `404` `application/json` — Resource not found (404 NOT_FOUND).: `RuntimeErrorBody`
  - `408` `application/json` — Request aborted (408 ABORTED).: `RuntimeErrorBody`
  - `409` `application/json` — Conflicting state or Idempotency-Key reuse with a different body (409 CONFLICT).: `RuntimeErrorBody`
  - `412` `application/json` — Precondition or advertised runtime feature not supported (412 FAILED_PRECONDITION).: `RuntimeErrorBody`
  - `413` `application/json` — Request body exceeds the body limit (413 RESOURCE_EXHAUSTED).: `RuntimeErrorBody`
  - `426` `application/json` — Missing, non-numeric or unsupported X-Deployer-Runtime-Version (426 FAILED_PRECONDITION).: `RuntimeVersionMismatchError`
  - `429` `application/json` — Rate limited or quota exceeded; `retryAfterMs` may be present (429 RESOURCE_EXHAUSTED).: `RuntimeErrorBody`
  - `500` `application/json` — Internal server error (500 INTERNAL).: `RuntimeErrorBody`
  - `503` `application/json` — Runtime temporarily unavailable (503 UNAVAILABLE).: `RuntimeErrorBody`
  - `504` `application/json` — Request deadline exceeded (504 DEADLINE_EXCEEDED).: `RuntimeErrorBody`

### `GET /api/v1/processes/tasks/{taskId}`

- Operation ID: `processes.tasks.get`
- Summary: List runtimeProcessTasks
- Description: Retrieve a list of runtimeProcessTasks
- Auth: Bearer workload token
- Version header: `x-deployer-runtime-version: 1` required
- Parameters:
  - `X-Deployer-Runtime-Version` (header, required): string
  - `X-Request-Id` (header, optional): string
  - `X-Deployer-Timeout-Ms` (header, optional): string
  - `taskId` (path, required): string
- Request body: none
- Responses:
  - `200` `application/json` — OK: object { commandDigest: string; createdAt: string; deploymentId: string; environment: string; error: unknown; exitCode: integer | null; expiresAt: string | null; finishedAt: string | null; image: string; imageDigest: string; maxOutputBytes: integer; output: string; outputTruncated: boolean; serviceId: string; startedAt: string | null; status: enum("pending", "running", "succeeded", "failed", "timed_out", "cancelled"); taskId: string; timedOut: boolean; timeoutMs: integer; ttlSeconds: integer }
  - `400` `application/json` — Invalid argument (400 INVALID_ARGUMENT).: `RuntimeErrorBody`
  - `401` `application/json` — Missing, malformed or rejected bearer token (401 UNAUTHENTICATED).: `RuntimeErrorBody`
  - `403` `application/json` — Token lacks a required scope (403 PERMISSION_DENIED).: `RuntimeErrorBody`
  - `404` `application/json` — Resource not found (404 NOT_FOUND).: `RuntimeErrorBody`
  - `408` `application/json` — Request aborted (408 ABORTED).: `RuntimeErrorBody`
  - `409` `application/json` — Conflicting state or Idempotency-Key reuse with a different body (409 CONFLICT).: `RuntimeErrorBody`
  - `412` `application/json` — Precondition or advertised runtime feature not supported (412 FAILED_PRECONDITION).: `RuntimeErrorBody`
  - `413` `application/json` — Request body exceeds the body limit (413 RESOURCE_EXHAUSTED).: `RuntimeErrorBody`
  - `426` `application/json` — Missing, non-numeric or unsupported X-Deployer-Runtime-Version (426 FAILED_PRECONDITION).: `RuntimeVersionMismatchError`
  - `429` `application/json` — Rate limited or quota exceeded; `retryAfterMs` may be present (429 RESOURCE_EXHAUSTED).: `RuntimeErrorBody`
  - `500` `application/json` — Internal server error (500 INTERNAL).: `RuntimeErrorBody`
  - `503` `application/json` — Runtime temporarily unavailable (503 UNAVAILABLE).: `RuntimeErrorBody`
  - `504` `application/json` — Request deadline exceeded (504 DEADLINE_EXCEEDED).: `RuntimeErrorBody`

### `GET /api/v1/processes/{processId}`

- Operation ID: `processes.get`
- Summary: List runtimeProcesss
- Description: Retrieve a list of runtimeProcesss
- Auth: Bearer workload token
- Version header: `x-deployer-runtime-version: 1` required
- Parameters:
  - `X-Deployer-Runtime-Version` (header, required): string
  - `X-Request-Id` (header, optional): string
  - `X-Deployer-Timeout-Ms` (header, optional): string
  - `processId` (path, required): string
- Request body: none
- Responses:
  - `200` `application/json` — OK: object { command: array<string>; containerId: unknown; createdAt: string; deploymentId: string; diskBytes: integer; environment: string; exitCode: integer | null; expiresAt: string | null; id: string; image: string; imageDigest: string; lastError: unknown; logConfig: { driver: const "json-file"; maxFile: integer; maxSize: string }; memoryBytes: integer; name: string; nanoCpus: integer; nodeId: string; ownershipLabels: object; pidsLimit: integer; restartCount: integer; serviceId: string; status: enum("starting", "running", "stopped", "failed"); stoppedAt: string | null; updatedAt: string; workloadId: string }
  - `400` `application/json` — Invalid argument (400 INVALID_ARGUMENT).: `RuntimeErrorBody`
  - `401` `application/json` — Missing, malformed or rejected bearer token (401 UNAUTHENTICATED).: `RuntimeErrorBody`
  - `403` `application/json` — Token lacks a required scope (403 PERMISSION_DENIED).: `RuntimeErrorBody`
  - `404` `application/json` — Resource not found (404 NOT_FOUND).: `RuntimeErrorBody`
  - `408` `application/json` — Request aborted (408 ABORTED).: `RuntimeErrorBody`
  - `409` `application/json` — Conflicting state or Idempotency-Key reuse with a different body (409 CONFLICT).: `RuntimeErrorBody`
  - `412` `application/json` — Precondition or advertised runtime feature not supported (412 FAILED_PRECONDITION).: `RuntimeErrorBody`
  - `413` `application/json` — Request body exceeds the body limit (413 RESOURCE_EXHAUSTED).: `RuntimeErrorBody`
  - `426` `application/json` — Missing, non-numeric or unsupported X-Deployer-Runtime-Version (426 FAILED_PRECONDITION).: `RuntimeVersionMismatchError`
  - `429` `application/json` — Rate limited or quota exceeded; `retryAfterMs` may be present (429 RESOURCE_EXHAUSTED).: `RuntimeErrorBody`
  - `500` `application/json` — Internal server error (500 INTERNAL).: `RuntimeErrorBody`
  - `503` `application/json` — Runtime temporarily unavailable (503 UNAVAILABLE).: `RuntimeErrorBody`
  - `504` `application/json` — Request deadline exceeded (504 DEADLINE_EXCEEDED).: `RuntimeErrorBody`

### `GET /api/v1/processes/{processId}/logs`

- Operation ID: `processes.logs`
- Summary: List runtimeProcessLogLines
- Description: Retrieve a list of runtimeProcessLogLines
- Auth: Bearer workload token
- Version header: `x-deployer-runtime-version: 1` required
- Parameters:
  - `X-Deployer-Runtime-Version` (header, required): string
  - `X-Request-Id` (header, optional): string
  - `X-Deployer-Timeout-Ms` (header, optional): string
  - `processId` (path, required): string
  - `after` (query, optional): string
  - `tail` (query, optional): integer
  - `limit` (query, optional): integer
  - `?` (?, optional): unknown
- Request body: none
- Responses:
  - `200` `text/event-stream` — Event stream of child process log lines: `RuntimeProcessLogsStream`
  - `400` `application/json` — Invalid argument (400 INVALID_ARGUMENT).: `RuntimeErrorBody`
  - `401` `application/json` — Missing, malformed or rejected bearer token (401 UNAUTHENTICATED).: `RuntimeErrorBody`
  - `403` `application/json` — Token lacks a required scope (403 PERMISSION_DENIED).: `RuntimeErrorBody`
  - `404` `application/json` — Resource not found (404 NOT_FOUND).: `RuntimeErrorBody`
  - `408` `application/json` — Request aborted (408 ABORTED).: `RuntimeErrorBody`
  - `409` `application/json` — Conflicting state or Idempotency-Key reuse with a different body (409 CONFLICT).: `RuntimeErrorBody`
  - `412` `application/json` — Precondition or advertised runtime feature not supported (412 FAILED_PRECONDITION).: `RuntimeErrorBody`
  - `413` `application/json` — Request body exceeds the body limit (413 RESOURCE_EXHAUSTED).: `RuntimeErrorBody`
  - `426` `application/json` — Missing, non-numeric or unsupported X-Deployer-Runtime-Version (426 FAILED_PRECONDITION).: `RuntimeVersionMismatchError`
  - `429` `application/json` — Rate limited or quota exceeded; `retryAfterMs` may be present (429 RESOURCE_EXHAUSTED).: `RuntimeErrorBody`
  - `500` `application/json` — Internal server error (500 INTERNAL).: `RuntimeErrorBody`
  - `503` `application/json` — Runtime temporarily unavailable (503 UNAVAILABLE).: `RuntimeErrorBody`
  - `504` `application/json` — Request deadline exceeded (504 DEADLINE_EXCEEDED).: `RuntimeErrorBody`

### `POST /api/v1/processes/{processId}/restart`

- Operation ID: `processes.restart`
- Auth: Bearer workload token
- Version header: `x-deployer-runtime-version: 1` required
- Parameters:
  - `X-Deployer-Runtime-Version` (header, required): string
  - `X-Request-Id` (header, optional): string
  - `X-Deployer-Timeout-Ms` (header, optional): string
  - `processId` (path, required): string
- Request body: none
- Responses:
  - `200` `application/json` — OK: object { command: array<string>; containerId: unknown; createdAt: string; deploymentId: string; diskBytes: integer; environment: string; exitCode: integer | null; expiresAt: string | null; id: string; image: string; imageDigest: string; lastError: unknown; logConfig: { driver: const "json-file"; maxFile: integer; maxSize: string }; memoryBytes: integer; name: string; nanoCpus: integer; nodeId: string; ownershipLabels: object; pidsLimit: integer; restartCount: integer; serviceId: string; status: enum("starting", "running", "stopped", "failed"); stoppedAt: string | null; updatedAt: string; workloadId: string }
  - `400` `application/json` — Invalid argument (400 INVALID_ARGUMENT).: `RuntimeErrorBody`
  - `401` `application/json` — Missing, malformed or rejected bearer token (401 UNAUTHENTICATED).: `RuntimeErrorBody`
  - `403` `application/json` — Token lacks a required scope (403 PERMISSION_DENIED).: `RuntimeErrorBody`
  - `404` `application/json` — Resource not found (404 NOT_FOUND).: `RuntimeErrorBody`
  - `408` `application/json` — Request aborted (408 ABORTED).: `RuntimeErrorBody`
  - `409` `application/json` — Conflicting state or Idempotency-Key reuse with a different body (409 CONFLICT).: `RuntimeErrorBody`
  - `412` `application/json` — Precondition or advertised runtime feature not supported (412 FAILED_PRECONDITION).: `RuntimeErrorBody`
  - `413` `application/json` — Request body exceeds the body limit (413 RESOURCE_EXHAUSTED).: `RuntimeErrorBody`
  - `426` `application/json` — Missing, non-numeric or unsupported X-Deployer-Runtime-Version (426 FAILED_PRECONDITION).: `RuntimeVersionMismatchError`
  - `429` `application/json` — Rate limited or quota exceeded; `retryAfterMs` may be present (429 RESOURCE_EXHAUSTED).: `RuntimeErrorBody`
  - `500` `application/json` — Internal server error (500 INTERNAL).: `RuntimeErrorBody`
  - `503` `application/json` — Runtime temporarily unavailable (503 UNAVAILABLE).: `RuntimeErrorBody`
  - `504` `application/json` — Request deadline exceeded (504 DEADLINE_EXCEEDED).: `RuntimeErrorBody`

### `POST /api/v1/processes/{processId}/stop`

- Operation ID: `processes.stop`
- Auth: Bearer workload token
- Version header: `x-deployer-runtime-version: 1` required
- Parameters:
  - `X-Deployer-Runtime-Version` (header, required): string
  - `X-Request-Id` (header, optional): string
  - `X-Deployer-Timeout-Ms` (header, optional): string
  - `processId` (path, required): string
- Request body: none
- Responses:
  - `200` `application/json` — OK: object { command: array<string>; containerId: unknown; createdAt: string; deploymentId: string; diskBytes: integer; environment: string; exitCode: integer | null; expiresAt: string | null; id: string; image: string; imageDigest: string; lastError: unknown; logConfig: { driver: const "json-file"; maxFile: integer; maxSize: string }; memoryBytes: integer; name: string; nanoCpus: integer; nodeId: string; ownershipLabels: object; pidsLimit: integer; restartCount: integer; serviceId: string; status: enum("starting", "running", "stopped", "failed"); stoppedAt: string | null; updatedAt: string; workloadId: string }
  - `400` `application/json` — Invalid argument (400 INVALID_ARGUMENT).: `RuntimeErrorBody`
  - `401` `application/json` — Missing, malformed or rejected bearer token (401 UNAUTHENTICATED).: `RuntimeErrorBody`
  - `403` `application/json` — Token lacks a required scope (403 PERMISSION_DENIED).: `RuntimeErrorBody`
  - `404` `application/json` — Resource not found (404 NOT_FOUND).: `RuntimeErrorBody`
  - `408` `application/json` — Request aborted (408 ABORTED).: `RuntimeErrorBody`
  - `409` `application/json` — Conflicting state or Idempotency-Key reuse with a different body (409 CONFLICT).: `RuntimeErrorBody`
  - `412` `application/json` — Precondition or advertised runtime feature not supported (412 FAILED_PRECONDITION).: `RuntimeErrorBody`
  - `413` `application/json` — Request body exceeds the body limit (413 RESOURCE_EXHAUSTED).: `RuntimeErrorBody`
  - `426` `application/json` — Missing, non-numeric or unsupported X-Deployer-Runtime-Version (426 FAILED_PRECONDITION).: `RuntimeVersionMismatchError`
  - `429` `application/json` — Rate limited or quota exceeded; `retryAfterMs` may be present (429 RESOURCE_EXHAUSTED).: `RuntimeErrorBody`
  - `500` `application/json` — Internal server error (500 INTERNAL).: `RuntimeErrorBody`
  - `503` `application/json` — Runtime temporarily unavailable (503 UNAVAILABLE).: `RuntimeErrorBody`
  - `504` `application/json` — Request deadline exceeded (504 DEADLINE_EXCEEDED).: `RuntimeErrorBody`

### `GET /api/v1/schedules`

- Operation ID: `schedules.list`
- Summary: List runtimeScheduleLists
- Description: Retrieve a list of runtimeScheduleLists
- Auth: Bearer workload token
- Version header: `x-deployer-runtime-version: 1` required
- Parameters:
  - `X-Deployer-Runtime-Version` (header, required): string
  - `X-Request-Id` (header, optional): string
  - `X-Deployer-Timeout-Ms` (header, optional): string
- Request body: none
- Responses:
  - `200` `application/json` — OK: object { deploymentId: string; environment: string; generatedAt: string; schedules: array<{ command: array<string>; createdAt: string; deploymentId: string; description: unknown; enabled: boolean; environment: string; expression: string; id: string; kind: enum("cron", "interval"); lastRunAt: string | null; name: string; nextRunAt: string | null; overlap: enum("skip", "allow", "replace"); pausedAt: string | null; placement: enum("docker", "kubernetes", "nomad"); rowVersion: integer; runCount: integer; serviceId: string; timezone: unknown; updatedAt: string; workloadId: string }>; serviceId: string }
  - `400` `application/json` — Invalid argument (400 INVALID_ARGUMENT).: `RuntimeErrorBody`
  - `401` `application/json` — Missing, malformed or rejected bearer token (401 UNAUTHENTICATED).: `RuntimeErrorBody`
  - `403` `application/json` — Token lacks a required scope (403 PERMISSION_DENIED).: `RuntimeErrorBody`
  - `404` `application/json` — Resource not found (404 NOT_FOUND).: `RuntimeErrorBody`
  - `408` `application/json` — Request aborted (408 ABORTED).: `RuntimeErrorBody`
  - `409` `application/json` — Conflicting state or Idempotency-Key reuse with a different body (409 CONFLICT).: `RuntimeErrorBody`
  - `412` `application/json` — Precondition or advertised runtime feature not supported (412 FAILED_PRECONDITION).: `RuntimeErrorBody`
  - `413` `application/json` — Request body exceeds the body limit (413 RESOURCE_EXHAUSTED).: `RuntimeErrorBody`
  - `426` `application/json` — Missing, non-numeric or unsupported X-Deployer-Runtime-Version (426 FAILED_PRECONDITION).: `RuntimeVersionMismatchError`
  - `429` `application/json` — Rate limited or quota exceeded; `retryAfterMs` may be present (429 RESOURCE_EXHAUSTED).: `RuntimeErrorBody`
  - `500` `application/json` — Internal server error (500 INTERNAL).: `RuntimeErrorBody`
  - `503` `application/json` — Runtime temporarily unavailable (503 UNAVAILABLE).: `RuntimeErrorBody`
  - `504` `application/json` — Request deadline exceeded (504 DEADLINE_EXCEEDED).: `RuntimeErrorBody`

### `POST /api/v1/schedules`

- Operation ID: `schedules.create`
- Auth: Bearer workload token
- Version header: `x-deployer-runtime-version: 1` required
- Parameters:
  - `X-Deployer-Runtime-Version` (header, required): string
  - `X-Request-Id` (header, optional): string
  - `X-Deployer-Timeout-Ms` (header, optional): string
- Request body: required
  - `application/json`: object { command?: array<string>; description?: string; expression: string; kind: enum("cron", "interval"); name: string; overlap?: enum("skip", "allow", "replace"); placement?: enum("docker", "kubernetes", "nomad"); timezone?: string }
- Responses:
  - `200` `application/json` — OK: object { command: array<string>; createdAt: string; deploymentId: string; description: unknown; enabled: boolean; environment: string; expression: string; id: string; kind: enum("cron", "interval"); lastRunAt: string | null; name: string; nextRunAt: string | null; overlap: enum("skip", "allow", "replace"); pausedAt: string | null; placement: enum("docker", "kubernetes", "nomad"); rowVersion: integer; runCount: integer; serviceId: string; timezone: unknown; updatedAt: string; workloadId: string }
  - `400` `application/json` — Invalid argument (400 INVALID_ARGUMENT).: `RuntimeErrorBody`
  - `401` `application/json` — Missing, malformed or rejected bearer token (401 UNAUTHENTICATED).: `RuntimeErrorBody`
  - `403` `application/json` — Token lacks a required scope (403 PERMISSION_DENIED).: `RuntimeErrorBody`
  - `404` `application/json` — Resource not found (404 NOT_FOUND).: `RuntimeErrorBody`
  - `408` `application/json` — Request aborted (408 ABORTED).: `RuntimeErrorBody`
  - `409` `application/json` — Conflicting state or Idempotency-Key reuse with a different body (409 CONFLICT).: `RuntimeErrorBody`
  - `412` `application/json` — Precondition or advertised runtime feature not supported (412 FAILED_PRECONDITION).: `RuntimeErrorBody`
  - `413` `application/json` — Request body exceeds the body limit (413 RESOURCE_EXHAUSTED).: `RuntimeErrorBody`
  - `426` `application/json` — Missing, non-numeric or unsupported X-Deployer-Runtime-Version (426 FAILED_PRECONDITION).: `RuntimeVersionMismatchError`
  - `429` `application/json` — Rate limited or quota exceeded; `retryAfterMs` may be present (429 RESOURCE_EXHAUSTED).: `RuntimeErrorBody`
  - `500` `application/json` — Internal server error (500 INTERNAL).: `RuntimeErrorBody`
  - `503` `application/json` — Runtime temporarily unavailable (503 UNAVAILABLE).: `RuntimeErrorBody`
  - `504` `application/json` — Request deadline exceeded (504 DEADLINE_EXCEEDED).: `RuntimeErrorBody`

### `GET /api/v1/schedules/{scheduleId}`

- Operation ID: `schedules.get`
- Summary: List runtimeSchedules
- Description: Retrieve a list of runtimeSchedules
- Auth: Bearer workload token
- Version header: `x-deployer-runtime-version: 1` required
- Parameters:
  - `X-Deployer-Runtime-Version` (header, required): string
  - `X-Request-Id` (header, optional): string
  - `X-Deployer-Timeout-Ms` (header, optional): string
  - `scheduleId` (path, required): string
- Request body: none
- Responses:
  - `200` `application/json` — OK: object { command: array<string>; createdAt: string; deploymentId: string; description: unknown; enabled: boolean; environment: string; expression: string; id: string; kind: enum("cron", "interval"); lastRunAt: string | null; name: string; nextRunAt: string | null; overlap: enum("skip", "allow", "replace"); pausedAt: string | null; placement: enum("docker", "kubernetes", "nomad"); rowVersion: integer; runCount: integer; serviceId: string; timezone: unknown; updatedAt: string; workloadId: string }
  - `400` `application/json` — Invalid argument (400 INVALID_ARGUMENT).: `RuntimeErrorBody`
  - `401` `application/json` — Missing, malformed or rejected bearer token (401 UNAUTHENTICATED).: `RuntimeErrorBody`
  - `403` `application/json` — Token lacks a required scope (403 PERMISSION_DENIED).: `RuntimeErrorBody`
  - `404` `application/json` — Resource not found (404 NOT_FOUND).: `RuntimeErrorBody`
  - `408` `application/json` — Request aborted (408 ABORTED).: `RuntimeErrorBody`
  - `409` `application/json` — Conflicting state or Idempotency-Key reuse with a different body (409 CONFLICT).: `RuntimeErrorBody`
  - `412` `application/json` — Precondition or advertised runtime feature not supported (412 FAILED_PRECONDITION).: `RuntimeErrorBody`
  - `413` `application/json` — Request body exceeds the body limit (413 RESOURCE_EXHAUSTED).: `RuntimeErrorBody`
  - `426` `application/json` — Missing, non-numeric or unsupported X-Deployer-Runtime-Version (426 FAILED_PRECONDITION).: `RuntimeVersionMismatchError`
  - `429` `application/json` — Rate limited or quota exceeded; `retryAfterMs` may be present (429 RESOURCE_EXHAUSTED).: `RuntimeErrorBody`
  - `500` `application/json` — Internal server error (500 INTERNAL).: `RuntimeErrorBody`
  - `503` `application/json` — Runtime temporarily unavailable (503 UNAVAILABLE).: `RuntimeErrorBody`
  - `504` `application/json` — Request deadline exceeded (504 DEADLINE_EXCEEDED).: `RuntimeErrorBody`

### `DELETE /api/v1/schedules/{scheduleId}`

- Operation ID: `schedules.delete`
- Auth: Bearer workload token
- Version header: `x-deployer-runtime-version: 1` required
- Parameters:
  - `X-Deployer-Runtime-Version` (header, required): string
  - `X-Request-Id` (header, optional): string
  - `X-Deployer-Timeout-Ms` (header, optional): string
  - `scheduleId` (path, required): string
- Request body: none
- Responses:
  - `200` `application/json` — OK: object { command: array<string>; createdAt: string; deploymentId: string; description: unknown; enabled: boolean; environment: string; expression: string; id: string; kind: enum("cron", "interval"); lastRunAt: string | null; name: string; nextRunAt: string | null; overlap: enum("skip", "allow", "replace"); pausedAt: string | null; placement: enum("docker", "kubernetes", "nomad"); rowVersion: integer; runCount: integer; serviceId: string; timezone: unknown; updatedAt: string; workloadId: string }
  - `400` `application/json` — Invalid argument (400 INVALID_ARGUMENT).: `RuntimeErrorBody`
  - `401` `application/json` — Missing, malformed or rejected bearer token (401 UNAUTHENTICATED).: `RuntimeErrorBody`
  - `403` `application/json` — Token lacks a required scope (403 PERMISSION_DENIED).: `RuntimeErrorBody`
  - `404` `application/json` — Resource not found (404 NOT_FOUND).: `RuntimeErrorBody`
  - `408` `application/json` — Request aborted (408 ABORTED).: `RuntimeErrorBody`
  - `409` `application/json` — Conflicting state or Idempotency-Key reuse with a different body (409 CONFLICT).: `RuntimeErrorBody`
  - `412` `application/json` — Precondition or advertised runtime feature not supported (412 FAILED_PRECONDITION).: `RuntimeErrorBody`
  - `413` `application/json` — Request body exceeds the body limit (413 RESOURCE_EXHAUSTED).: `RuntimeErrorBody`
  - `426` `application/json` — Missing, non-numeric or unsupported X-Deployer-Runtime-Version (426 FAILED_PRECONDITION).: `RuntimeVersionMismatchError`
  - `429` `application/json` — Rate limited or quota exceeded; `retryAfterMs` may be present (429 RESOURCE_EXHAUSTED).: `RuntimeErrorBody`
  - `500` `application/json` — Internal server error (500 INTERNAL).: `RuntimeErrorBody`
  - `503` `application/json` — Runtime temporarily unavailable (503 UNAVAILABLE).: `RuntimeErrorBody`
  - `504` `application/json` — Request deadline exceeded (504 DEADLINE_EXCEEDED).: `RuntimeErrorBody`

### `POST /api/v1/schedules/{scheduleId}/pause`

- Operation ID: `schedules.pause`
- Auth: Bearer workload token
- Version header: `x-deployer-runtime-version: 1` required
- Parameters:
  - `X-Deployer-Runtime-Version` (header, required): string
  - `X-Request-Id` (header, optional): string
  - `X-Deployer-Timeout-Ms` (header, optional): string
  - `scheduleId` (path, required): string
- Request body: optional
  - `application/json`: object { rowVersion?: integer }
- Responses:
  - `200` `application/json` — OK: object { command: array<string>; createdAt: string; deploymentId: string; description: unknown; enabled: boolean; environment: string; expression: string; id: string; kind: enum("cron", "interval"); lastRunAt: string | null; name: string; nextRunAt: string | null; overlap: enum("skip", "allow", "replace"); pausedAt: string | null; placement: enum("docker", "kubernetes", "nomad"); rowVersion: integer; runCount: integer; serviceId: string; timezone: unknown; updatedAt: string; workloadId: string }
  - `400` `application/json` — Invalid argument (400 INVALID_ARGUMENT).: `RuntimeErrorBody`
  - `401` `application/json` — Missing, malformed or rejected bearer token (401 UNAUTHENTICATED).: `RuntimeErrorBody`
  - `403` `application/json` — Token lacks a required scope (403 PERMISSION_DENIED).: `RuntimeErrorBody`
  - `404` `application/json` — Resource not found (404 NOT_FOUND).: `RuntimeErrorBody`
  - `408` `application/json` — Request aborted (408 ABORTED).: `RuntimeErrorBody`
  - `409` `application/json` — Conflicting state or Idempotency-Key reuse with a different body (409 CONFLICT).: `RuntimeErrorBody`
  - `412` `application/json` — Precondition or advertised runtime feature not supported (412 FAILED_PRECONDITION).: `RuntimeErrorBody`
  - `413` `application/json` — Request body exceeds the body limit (413 RESOURCE_EXHAUSTED).: `RuntimeErrorBody`
  - `426` `application/json` — Missing, non-numeric or unsupported X-Deployer-Runtime-Version (426 FAILED_PRECONDITION).: `RuntimeVersionMismatchError`
  - `429` `application/json` — Rate limited or quota exceeded; `retryAfterMs` may be present (429 RESOURCE_EXHAUSTED).: `RuntimeErrorBody`
  - `500` `application/json` — Internal server error (500 INTERNAL).: `RuntimeErrorBody`
  - `503` `application/json` — Runtime temporarily unavailable (503 UNAVAILABLE).: `RuntimeErrorBody`
  - `504` `application/json` — Request deadline exceeded (504 DEADLINE_EXCEEDED).: `RuntimeErrorBody`

### `POST /api/v1/schedules/{scheduleId}/resume`

- Operation ID: `schedules.resume`
- Auth: Bearer workload token
- Version header: `x-deployer-runtime-version: 1` required
- Parameters:
  - `X-Deployer-Runtime-Version` (header, required): string
  - `X-Request-Id` (header, optional): string
  - `X-Deployer-Timeout-Ms` (header, optional): string
  - `scheduleId` (path, required): string
- Request body: optional
  - `application/json`: object { rowVersion?: integer }
- Responses:
  - `200` `application/json` — OK: object { command: array<string>; createdAt: string; deploymentId: string; description: unknown; enabled: boolean; environment: string; expression: string; id: string; kind: enum("cron", "interval"); lastRunAt: string | null; name: string; nextRunAt: string | null; overlap: enum("skip", "allow", "replace"); pausedAt: string | null; placement: enum("docker", "kubernetes", "nomad"); rowVersion: integer; runCount: integer; serviceId: string; timezone: unknown; updatedAt: string; workloadId: string }
  - `400` `application/json` — Invalid argument (400 INVALID_ARGUMENT).: `RuntimeErrorBody`
  - `401` `application/json` — Missing, malformed or rejected bearer token (401 UNAUTHENTICATED).: `RuntimeErrorBody`
  - `403` `application/json` — Token lacks a required scope (403 PERMISSION_DENIED).: `RuntimeErrorBody`
  - `404` `application/json` — Resource not found (404 NOT_FOUND).: `RuntimeErrorBody`
  - `408` `application/json` — Request aborted (408 ABORTED).: `RuntimeErrorBody`
  - `409` `application/json` — Conflicting state or Idempotency-Key reuse with a different body (409 CONFLICT).: `RuntimeErrorBody`
  - `412` `application/json` — Precondition or advertised runtime feature not supported (412 FAILED_PRECONDITION).: `RuntimeErrorBody`
  - `413` `application/json` — Request body exceeds the body limit (413 RESOURCE_EXHAUSTED).: `RuntimeErrorBody`
  - `426` `application/json` — Missing, non-numeric or unsupported X-Deployer-Runtime-Version (426 FAILED_PRECONDITION).: `RuntimeVersionMismatchError`
  - `429` `application/json` — Rate limited or quota exceeded; `retryAfterMs` may be present (429 RESOURCE_EXHAUSTED).: `RuntimeErrorBody`
  - `500` `application/json` — Internal server error (500 INTERNAL).: `RuntimeErrorBody`
  - `503` `application/json` — Runtime temporarily unavailable (503 UNAVAILABLE).: `RuntimeErrorBody`
  - `504` `application/json` — Request deadline exceeded (504 DEADLINE_EXCEEDED).: `RuntimeErrorBody`

### `POST /api/v1/schedules/{scheduleId}/run-now`

- Operation ID: `schedules.runNow`
- Auth: Bearer workload token
- Version header: `x-deployer-runtime-version: 1` required
- Parameters:
  - `X-Deployer-Runtime-Version` (header, required): string
  - `X-Request-Id` (header, optional): string
  - `X-Deployer-Timeout-Ms` (header, optional): string
  - `scheduleId` (path, required): string
- Request body: optional
  - `application/json`: object { rowVersion?: integer }
- Responses:
  - `200` `application/json` — OK: object { actorId: unknown; actorType: enum("workload", "scheduler"); createdAt: string; deploymentId: string; environment: string; error: unknown; finishedAt: string | null; id: string; jobId: string | null; scheduleId: string; scheduledFor: string | null; serviceId: string; startedAt: string | null; status: enum("enqueued", "succeeded", "failed", "skipped"); trigger: enum("manual", "schedule"); updatedAt: string }
  - `400` `application/json` — Invalid argument (400 INVALID_ARGUMENT).: `RuntimeErrorBody`
  - `401` `application/json` — Missing, malformed or rejected bearer token (401 UNAUTHENTICATED).: `RuntimeErrorBody`
  - `403` `application/json` — Token lacks a required scope (403 PERMISSION_DENIED).: `RuntimeErrorBody`
  - `404` `application/json` — Resource not found (404 NOT_FOUND).: `RuntimeErrorBody`
  - `408` `application/json` — Request aborted (408 ABORTED).: `RuntimeErrorBody`
  - `409` `application/json` — Conflicting state or Idempotency-Key reuse with a different body (409 CONFLICT).: `RuntimeErrorBody`
  - `412` `application/json` — Precondition or advertised runtime feature not supported (412 FAILED_PRECONDITION).: `RuntimeErrorBody`
  - `413` `application/json` — Request body exceeds the body limit (413 RESOURCE_EXHAUSTED).: `RuntimeErrorBody`
  - `426` `application/json` — Missing, non-numeric or unsupported X-Deployer-Runtime-Version (426 FAILED_PRECONDITION).: `RuntimeVersionMismatchError`
  - `429` `application/json` — Rate limited or quota exceeded; `retryAfterMs` may be present (429 RESOURCE_EXHAUSTED).: `RuntimeErrorBody`
  - `500` `application/json` — Internal server error (500 INTERNAL).: `RuntimeErrorBody`
  - `503` `application/json` — Runtime temporarily unavailable (503 UNAVAILABLE).: `RuntimeErrorBody`
  - `504` `application/json` — Request deadline exceeded (504 DEADLINE_EXCEEDED).: `RuntimeErrorBody`

### `GET /api/v1/schedules/{scheduleId}/runs`

- Operation ID: `schedules.runs`
- Summary: List runtimeScheduleRunsLists
- Description: Retrieve a list of runtimeScheduleRunsLists
- Auth: Bearer workload token
- Version header: `x-deployer-runtime-version: 1` required
- Parameters:
  - `X-Deployer-Runtime-Version` (header, required): string
  - `X-Request-Id` (header, optional): string
  - `X-Deployer-Timeout-Ms` (header, optional): string
  - `scheduleId` (path, required): string
  - `limit` (query, optional): integer
  - `cursor` (query, optional): string
- Request body: none
- Responses:
  - `200` `application/json` — OK: object { generatedAt: string; nextCursor: unknown; runs: array<{ actorId: unknown; actorType: enum("workload", "scheduler"); createdAt: string; deploymentId: string; environment: string; error: unknown; finishedAt: string | null; id: string; jobId: string | null; scheduleId: string; scheduledFor: string | null; serviceId: string; startedAt: string | null; status: enum("enqueued", "succeeded", "failed", "skipped"); trigger: enum("manual", "schedule"); updatedAt: string }>; scheduleId: string; truncated: boolean }
  - `400` `application/json` — Invalid argument (400 INVALID_ARGUMENT).: `RuntimeErrorBody`
  - `401` `application/json` — Missing, malformed or rejected bearer token (401 UNAUTHENTICATED).: `RuntimeErrorBody`
  - `403` `application/json` — Token lacks a required scope (403 PERMISSION_DENIED).: `RuntimeErrorBody`
  - `404` `application/json` — Resource not found (404 NOT_FOUND).: `RuntimeErrorBody`
  - `408` `application/json` — Request aborted (408 ABORTED).: `RuntimeErrorBody`
  - `409` `application/json` — Conflicting state or Idempotency-Key reuse with a different body (409 CONFLICT).: `RuntimeErrorBody`
  - `412` `application/json` — Precondition or advertised runtime feature not supported (412 FAILED_PRECONDITION).: `RuntimeErrorBody`
  - `413` `application/json` — Request body exceeds the body limit (413 RESOURCE_EXHAUSTED).: `RuntimeErrorBody`
  - `426` `application/json` — Missing, non-numeric or unsupported X-Deployer-Runtime-Version (426 FAILED_PRECONDITION).: `RuntimeVersionMismatchError`
  - `429` `application/json` — Rate limited or quota exceeded; `retryAfterMs` may be present (429 RESOURCE_EXHAUSTED).: `RuntimeErrorBody`
  - `500` `application/json` — Internal server error (500 INTERNAL).: `RuntimeErrorBody`
  - `503` `application/json` — Runtime temporarily unavailable (503 UNAVAILABLE).: `RuntimeErrorBody`
  - `504` `application/json` — Request deadline exceeded (504 DEADLINE_EXCEEDED).: `RuntimeErrorBody`

### `GET /api/v1/schedules/{scheduleId}/runs/{runId}`

- Operation ID: `schedules.getRun`
- Summary: List runtimeScheduleRuns
- Description: Retrieve a list of runtimeScheduleRuns
- Auth: Bearer workload token
- Version header: `x-deployer-runtime-version: 1` required
- Parameters:
  - `X-Deployer-Runtime-Version` (header, required): string
  - `X-Request-Id` (header, optional): string
  - `X-Deployer-Timeout-Ms` (header, optional): string
  - `scheduleId` (path, required): string
  - `runId` (path, required): string
- Request body: none
- Responses:
  - `200` `application/json` — OK: object { actorId: unknown; actorType: enum("workload", "scheduler"); createdAt: string; deploymentId: string; environment: string; error: unknown; finishedAt: string | null; id: string; jobId: string | null; scheduleId: string; scheduledFor: string | null; serviceId: string; startedAt: string | null; status: enum("enqueued", "succeeded", "failed", "skipped"); trigger: enum("manual", "schedule"); updatedAt: string }
  - `400` `application/json` — Invalid argument (400 INVALID_ARGUMENT).: `RuntimeErrorBody`
  - `401` `application/json` — Missing, malformed or rejected bearer token (401 UNAUTHENTICATED).: `RuntimeErrorBody`
  - `403` `application/json` — Token lacks a required scope (403 PERMISSION_DENIED).: `RuntimeErrorBody`
  - `404` `application/json` — Resource not found (404 NOT_FOUND).: `RuntimeErrorBody`
  - `408` `application/json` — Request aborted (408 ABORTED).: `RuntimeErrorBody`
  - `409` `application/json` — Conflicting state or Idempotency-Key reuse with a different body (409 CONFLICT).: `RuntimeErrorBody`
  - `412` `application/json` — Precondition or advertised runtime feature not supported (412 FAILED_PRECONDITION).: `RuntimeErrorBody`
  - `413` `application/json` — Request body exceeds the body limit (413 RESOURCE_EXHAUSTED).: `RuntimeErrorBody`
  - `426` `application/json` — Missing, non-numeric or unsupported X-Deployer-Runtime-Version (426 FAILED_PRECONDITION).: `RuntimeVersionMismatchError`
  - `429` `application/json` — Rate limited or quota exceeded; `retryAfterMs` may be present (429 RESOURCE_EXHAUSTED).: `RuntimeErrorBody`
  - `500` `application/json` — Internal server error (500 INTERNAL).: `RuntimeErrorBody`
  - `503` `application/json` — Runtime temporarily unavailable (503 UNAVAILABLE).: `RuntimeErrorBody`
  - `504` `application/json` — Request deadline exceeded (504 DEADLINE_EXCEEDED).: `RuntimeErrorBody`

### `POST /api/v1/schedules/{scheduleId}/update`

- Operation ID: `schedules.update`
- Auth: Bearer workload token
- Version header: `x-deployer-runtime-version: 1` required
- Parameters:
  - `X-Deployer-Runtime-Version` (header, required): string
  - `X-Request-Id` (header, optional): string
  - `X-Deployer-Timeout-Ms` (header, optional): string
  - `scheduleId` (path, required): string
- Request body: optional
  - `application/json`: object { command?: array<string>; description?: string | null; expression?: string; kind?: enum("cron", "interval"); name?: string; overlap?: enum("skip", "allow", "replace"); placement?: enum("docker", "kubernetes", "nomad"); rowVersion?: integer; timezone?: string | null }
- Responses:
  - `200` `application/json` — OK: object { command: array<string>; createdAt: string; deploymentId: string; description: unknown; enabled: boolean; environment: string; expression: string; id: string; kind: enum("cron", "interval"); lastRunAt: string | null; name: string; nextRunAt: string | null; overlap: enum("skip", "allow", "replace"); pausedAt: string | null; placement: enum("docker", "kubernetes", "nomad"); rowVersion: integer; runCount: integer; serviceId: string; timezone: unknown; updatedAt: string; workloadId: string }
  - `400` `application/json` — Invalid argument (400 INVALID_ARGUMENT).: `RuntimeErrorBody`
  - `401` `application/json` — Missing, malformed or rejected bearer token (401 UNAUTHENTICATED).: `RuntimeErrorBody`
  - `403` `application/json` — Token lacks a required scope (403 PERMISSION_DENIED).: `RuntimeErrorBody`
  - `404` `application/json` — Resource not found (404 NOT_FOUND).: `RuntimeErrorBody`
  - `408` `application/json` — Request aborted (408 ABORTED).: `RuntimeErrorBody`
  - `409` `application/json` — Conflicting state or Idempotency-Key reuse with a different body (409 CONFLICT).: `RuntimeErrorBody`
  - `412` `application/json` — Precondition or advertised runtime feature not supported (412 FAILED_PRECONDITION).: `RuntimeErrorBody`
  - `413` `application/json` — Request body exceeds the body limit (413 RESOURCE_EXHAUSTED).: `RuntimeErrorBody`
  - `426` `application/json` — Missing, non-numeric or unsupported X-Deployer-Runtime-Version (426 FAILED_PRECONDITION).: `RuntimeVersionMismatchError`
  - `429` `application/json` — Rate limited or quota exceeded; `retryAfterMs` may be present (429 RESOURCE_EXHAUSTED).: `RuntimeErrorBody`
  - `500` `application/json` — Internal server error (500 INTERNAL).: `RuntimeErrorBody`
  - `503` `application/json` — Runtime temporarily unavailable (503 UNAVAILABLE).: `RuntimeErrorBody`
  - `504` `application/json` — Request deadline exceeded (504 DEADLINE_EXCEEDED).: `RuntimeErrorBody`

### `GET /api/v1/secrets`

- Operation ID: `secrets.list`
- Summary: List runtimeSecretsLists
- Description: Retrieve a list of runtimeSecretsLists
- Auth: Bearer workload token
- Version header: `x-deployer-runtime-version: 1` required
- Parameters:
  - `X-Deployer-Runtime-Version` (header, required): string
  - `X-Request-Id` (header, optional): string
  - `X-Deployer-Timeout-Ms` (header, optional): string
  - `includeValues` (query, optional): boolean
- Request body: none
- Responses:
  - `200` `application/json` — OK: object { deploymentId: string; environment: string; generatedAt: string; secrets: array<{ isSecret: boolean; key: string; kind: enum("environment_variable", "secret_reference", "external_provider", "platform_secret"); name: unknown; readable: boolean; ref: string; refusal: { code: string; dependency: unknown; manualPath: unknown; reason: string } | null; rotatable: boolean; rotatedAt: string | null; scope: enum("service", "environment", "project_secret"); secretVersion: integer | null; updatedAt: string }>; serviceId: string }
  - `400` `application/json` — Invalid argument (400 INVALID_ARGUMENT).: `RuntimeErrorBody`
  - `401` `application/json` — Missing, malformed or rejected bearer token (401 UNAUTHENTICATED).: `RuntimeErrorBody`
  - `403` `application/json` — Token lacks a required scope (403 PERMISSION_DENIED).: `RuntimeErrorBody`
  - `404` `application/json` — Resource not found (404 NOT_FOUND).: `RuntimeErrorBody`
  - `408` `application/json` — Request aborted (408 ABORTED).: `RuntimeErrorBody`
  - `409` `application/json` — Conflicting state or Idempotency-Key reuse with a different body (409 CONFLICT).: `RuntimeErrorBody`
  - `412` `application/json` — Precondition or advertised runtime feature not supported (412 FAILED_PRECONDITION).: `RuntimeErrorBody`
  - `413` `application/json` — Request body exceeds the body limit (413 RESOURCE_EXHAUSTED).: `RuntimeErrorBody`
  - `426` `application/json` — Missing, non-numeric or unsupported X-Deployer-Runtime-Version (426 FAILED_PRECONDITION).: `RuntimeVersionMismatchError`
  - `429` `application/json` — Rate limited or quota exceeded; `retryAfterMs` may be present (429 RESOURCE_EXHAUSTED).: `RuntimeErrorBody`
  - `500` `application/json` — Internal server error (500 INTERNAL).: `RuntimeErrorBody`
  - `503` `application/json` — Runtime temporarily unavailable (503 UNAVAILABLE).: `RuntimeErrorBody`
  - `504` `application/json` — Request deadline exceeded (504 DEADLINE_EXCEEDED).: `RuntimeErrorBody`

### `POST /api/v1/secrets/read`

- Operation ID: `secrets.read`
- Auth: Bearer workload token
- Version header: `x-deployer-runtime-version: 1` required
- Parameters:
  - `X-Deployer-Runtime-Version` (header, required): string
  - `X-Request-Id` (header, optional): string
  - `X-Deployer-Timeout-Ms` (header, optional): string
- Request body: required
  - `application/json`: object { ref?: string; refs?: array<string> }
- Responses:
  - `200` `application/json` — OK: object { kind: enum("environment_variable", "secret_reference", "external_provider", "platform_secret"); lease: { action: enum("read", "rotate"); expiresAt: string; id: string; issuedAt: string; revokedAt: string | null; status: enum("active", "used", "expired", "revoked", "failed"); usedAt: string | null }; ref: string; revealedAt: string; value: string }
  - `400` `application/json` — Invalid argument (400 INVALID_ARGUMENT).: `RuntimeErrorBody`
  - `401` `application/json` — Missing, malformed or rejected bearer token (401 UNAUTHENTICATED).: `RuntimeErrorBody`
  - `403` `application/json` — Token lacks a required scope (403 PERMISSION_DENIED).: `RuntimeErrorBody`
  - `404` `application/json` — Resource not found (404 NOT_FOUND).: `RuntimeErrorBody`
  - `408` `application/json` — Request aborted (408 ABORTED).: `RuntimeErrorBody`
  - `409` `application/json` — Conflicting state or Idempotency-Key reuse with a different body (409 CONFLICT).: `RuntimeErrorBody`
  - `412` `application/json` — Precondition or advertised runtime feature not supported (412 FAILED_PRECONDITION).: `RuntimeErrorBody`
  - `413` `application/json` — Request body exceeds the body limit (413 RESOURCE_EXHAUSTED).: `RuntimeErrorBody`
  - `426` `application/json` — Missing, non-numeric or unsupported X-Deployer-Runtime-Version (426 FAILED_PRECONDITION).: `RuntimeVersionMismatchError`
  - `429` `application/json` — Rate limited or quota exceeded; `retryAfterMs` may be present (429 RESOURCE_EXHAUSTED).: `RuntimeErrorBody`
  - `500` `application/json` — Internal server error (500 INTERNAL).: `RuntimeErrorBody`
  - `503` `application/json` — Runtime temporarily unavailable (503 UNAVAILABLE).: `RuntimeErrorBody`
  - `504` `application/json` — Request deadline exceeded (504 DEADLINE_EXCEEDED).: `RuntimeErrorBody`

### `POST /api/v1/secrets/rotate`

- Operation ID: `secrets.rotate`
- Auth: Bearer workload token
- Version header: `x-deployer-runtime-version: 1` required
- Parameters:
  - `X-Deployer-Runtime-Version` (header, required): string
  - `X-Request-Id` (header, optional): string
  - `X-Deployer-Timeout-Ms` (header, optional): string
- Request body: required
  - `application/json`: object { ref: string }
- Responses:
  - `200` `application/json` — OK: object { kind: enum("environment_variable", "secret_reference", "external_provider", "platform_secret"); lease: { action: enum("read", "rotate"); expiresAt: string; id: string; issuedAt: string; revokedAt: string | null; status: enum("active", "used", "expired", "revoked", "failed"); usedAt: string | null }; ref: string; revokedLeaseIds: array<string>; rotated: const true; rotatedAt: string; secretVersion: integer }
  - `400` `application/json` — Invalid argument (400 INVALID_ARGUMENT).: `RuntimeErrorBody`
  - `401` `application/json` — Missing, malformed or rejected bearer token (401 UNAUTHENTICATED).: `RuntimeErrorBody`
  - `403` `application/json` — Token lacks a required scope (403 PERMISSION_DENIED).: `RuntimeErrorBody`
  - `404` `application/json` — Resource not found (404 NOT_FOUND).: `RuntimeErrorBody`
  - `408` `application/json` — Request aborted (408 ABORTED).: `RuntimeErrorBody`
  - `409` `application/json` — Conflicting state or Idempotency-Key reuse with a different body (409 CONFLICT).: `RuntimeErrorBody`
  - `412` `application/json` — Precondition or advertised runtime feature not supported (412 FAILED_PRECONDITION).: `RuntimeErrorBody`
  - `413` `application/json` — Request body exceeds the body limit (413 RESOURCE_EXHAUSTED).: `RuntimeErrorBody`
  - `426` `application/json` — Missing, non-numeric or unsupported X-Deployer-Runtime-Version (426 FAILED_PRECONDITION).: `RuntimeVersionMismatchError`
  - `429` `application/json` — Rate limited or quota exceeded; `retryAfterMs` may be present (429 RESOURCE_EXHAUSTED).: `RuntimeErrorBody`
  - `500` `application/json` — Internal server error (500 INTERNAL).: `RuntimeErrorBody`
  - `503` `application/json` — Runtime temporarily unavailable (503 UNAVAILABLE).: `RuntimeErrorBody`
  - `504` `application/json` — Request deadline exceeded (504 DEADLINE_EXCEEDED).: `RuntimeErrorBody`

### `POST /api/v1/storage/credentials/redeem`

- Operation ID: `storage.credentialRedeem`
- Auth: Bearer workload token
- Version header: `x-deployer-runtime-version: 1` required
- Parameters:
  - `X-Deployer-Runtime-Version` (header, required): string
  - `X-Request-Id` (header, optional): string
  - `X-Deployer-Timeout-Ms` (header, optional): string
- Request body: required
  - `application/json`: object { ref: string; ttlSeconds?: integer }
- Responses:
  - `200` `application/json` — OK: object { bucketId: string; bucketName: string; credentials: { accessKeyId: string; secretAccessKey: string; sessionToken: string }; endpoint: string; expiresAt: string; forcePathStyle: boolean; issuedAt: string; leaseId: string; prefix: unknown; ref: string; region: string; revokedPriorLeaseIds: array<string>; status: enum("active", "expired", "revoked") }
  - `400` `application/json` — Invalid argument (400 INVALID_ARGUMENT).: `RuntimeErrorBody`
  - `401` `application/json` — Missing, malformed or rejected bearer token (401 UNAUTHENTICATED).: `RuntimeErrorBody`
  - `403` `application/json` — Token lacks a required scope (403 PERMISSION_DENIED).: `RuntimeErrorBody`
  - `404` `application/json` — Resource not found (404 NOT_FOUND).: `RuntimeErrorBody`
  - `408` `application/json` — Request aborted (408 ABORTED).: `RuntimeErrorBody`
  - `409` `application/json` — Conflicting state or Idempotency-Key reuse with a different body (409 CONFLICT).: `RuntimeErrorBody`
  - `412` `application/json` — Precondition or advertised runtime feature not supported (412 FAILED_PRECONDITION).: `RuntimeErrorBody`
  - `413` `application/json` — Request body exceeds the body limit (413 RESOURCE_EXHAUSTED).: `RuntimeErrorBody`
  - `426` `application/json` — Missing, non-numeric or unsupported X-Deployer-Runtime-Version (426 FAILED_PRECONDITION).: `RuntimeVersionMismatchError`
  - `429` `application/json` — Rate limited or quota exceeded; `retryAfterMs` may be present (429 RESOURCE_EXHAUSTED).: `RuntimeErrorBody`
  - `500` `application/json` — Internal server error (500 INTERNAL).: `RuntimeErrorBody`
  - `503` `application/json` — Runtime temporarily unavailable (503 UNAVAILABLE).: `RuntimeErrorBody`
  - `504` `application/json` — Request deadline exceeded (504 DEADLINE_EXCEEDED).: `RuntimeErrorBody`

### `POST /api/v1/storage/presign/get`

- Operation ID: `storage.presignGet`
- Auth: Bearer workload token
- Version header: `x-deployer-runtime-version: 1` required
- Parameters:
  - `X-Deployer-Runtime-Version` (header, required): string
  - `X-Request-Id` (header, optional): string
  - `X-Deployer-Timeout-Ms` (header, optional): string
- Request body: required
  - `application/json`: object { contentType?: string; expiresSeconds?: integer; key: string }
- Responses:
  - `200` `application/json` — OK: object { expiresAt: string; key: string; method: enum("GET", "PUT"); ttlSeconds: integer; url: string }
  - `400` `application/json` — Invalid argument (400 INVALID_ARGUMENT).: `RuntimeErrorBody`
  - `401` `application/json` — Missing, malformed or rejected bearer token (401 UNAUTHENTICATED).: `RuntimeErrorBody`
  - `403` `application/json` — Token lacks a required scope (403 PERMISSION_DENIED).: `RuntimeErrorBody`
  - `404` `application/json` — Resource not found (404 NOT_FOUND).: `RuntimeErrorBody`
  - `408` `application/json` — Request aborted (408 ABORTED).: `RuntimeErrorBody`
  - `409` `application/json` — Conflicting state or Idempotency-Key reuse with a different body (409 CONFLICT).: `RuntimeErrorBody`
  - `412` `application/json` — Precondition or advertised runtime feature not supported (412 FAILED_PRECONDITION).: `RuntimeErrorBody`
  - `413` `application/json` — Request body exceeds the body limit (413 RESOURCE_EXHAUSTED).: `RuntimeErrorBody`
  - `426` `application/json` — Missing, non-numeric or unsupported X-Deployer-Runtime-Version (426 FAILED_PRECONDITION).: `RuntimeVersionMismatchError`
  - `429` `application/json` — Rate limited or quota exceeded; `retryAfterMs` may be present (429 RESOURCE_EXHAUSTED).: `RuntimeErrorBody`
  - `500` `application/json` — Internal server error (500 INTERNAL).: `RuntimeErrorBody`
  - `503` `application/json` — Runtime temporarily unavailable (503 UNAVAILABLE).: `RuntimeErrorBody`
  - `504` `application/json` — Request deadline exceeded (504 DEADLINE_EXCEEDED).: `RuntimeErrorBody`

### `POST /api/v1/storage/presign/put`

- Operation ID: `storage.presignPut`
- Auth: Bearer workload token
- Version header: `x-deployer-runtime-version: 1` required
- Parameters:
  - `X-Deployer-Runtime-Version` (header, required): string
  - `X-Request-Id` (header, optional): string
  - `X-Deployer-Timeout-Ms` (header, optional): string
- Request body: required
  - `application/json`: object { contentType?: string; expiresSeconds?: integer; key: string }
- Responses:
  - `200` `application/json` — OK: object { expiresAt: string; key: string; method: enum("GET", "PUT"); ttlSeconds: integer; url: string }
  - `400` `application/json` — Invalid argument (400 INVALID_ARGUMENT).: `RuntimeErrorBody`
  - `401` `application/json` — Missing, malformed or rejected bearer token (401 UNAUTHENTICATED).: `RuntimeErrorBody`
  - `403` `application/json` — Token lacks a required scope (403 PERMISSION_DENIED).: `RuntimeErrorBody`
  - `404` `application/json` — Resource not found (404 NOT_FOUND).: `RuntimeErrorBody`
  - `408` `application/json` — Request aborted (408 ABORTED).: `RuntimeErrorBody`
  - `409` `application/json` — Conflicting state or Idempotency-Key reuse with a different body (409 CONFLICT).: `RuntimeErrorBody`
  - `412` `application/json` — Precondition or advertised runtime feature not supported (412 FAILED_PRECONDITION).: `RuntimeErrorBody`
  - `413` `application/json` — Request body exceeds the body limit (413 RESOURCE_EXHAUSTED).: `RuntimeErrorBody`
  - `426` `application/json` — Missing, non-numeric or unsupported X-Deployer-Runtime-Version (426 FAILED_PRECONDITION).: `RuntimeVersionMismatchError`
  - `429` `application/json` — Rate limited or quota exceeded; `retryAfterMs` may be present (429 RESOURCE_EXHAUSTED).: `RuntimeErrorBody`
  - `500` `application/json` — Internal server error (500 INTERNAL).: `RuntimeErrorBody`
  - `503` `application/json` — Runtime temporarily unavailable (503 UNAVAILABLE).: `RuntimeErrorBody`
  - `504` `application/json` — Request deadline exceeded (504 DEADLINE_EXCEEDED).: `RuntimeErrorBody`

### `GET /api/v1/storage/volumes`

- Operation ID: `storage.volumes`
- Summary: List runtimeStorageVolumess
- Description: Retrieve a list of runtimeStorageVolumess
- Auth: Bearer workload token
- Version header: `x-deployer-runtime-version: 1` required
- Parameters:
  - `X-Deployer-Runtime-Version` (header, required): string
  - `X-Request-Id` (header, optional): string
  - `X-Deployer-Timeout-Ms` (header, optional): string
- Request body: none
- Responses:
  - `200` `application/json` — OK: object { deploymentId: string; environment: string; generatedAt: string; objectStore: { bucketId: string; bucketName: string; endpoint: string; forcePathStyle: boolean; prefix: unknown; region: string } | null; serviceId: string; storageType: enum("volume", "local", "nfs", "s3") | null; volumes: array<{ freeSpace: { bytes: integer | null; reason: unknown; status: enum("known", "unknown") }; mountPath: string; name: string; readOnly: boolean; storageType: enum("volume", "local", "nfs") }> }
  - `400` `application/json` — Invalid argument (400 INVALID_ARGUMENT).: `RuntimeErrorBody`
  - `401` `application/json` — Missing, malformed or rejected bearer token (401 UNAUTHENTICATED).: `RuntimeErrorBody`
  - `403` `application/json` — Token lacks a required scope (403 PERMISSION_DENIED).: `RuntimeErrorBody`
  - `404` `application/json` — Resource not found (404 NOT_FOUND).: `RuntimeErrorBody`
  - `408` `application/json` — Request aborted (408 ABORTED).: `RuntimeErrorBody`
  - `409` `application/json` — Conflicting state or Idempotency-Key reuse with a different body (409 CONFLICT).: `RuntimeErrorBody`
  - `412` `application/json` — Precondition or advertised runtime feature not supported (412 FAILED_PRECONDITION).: `RuntimeErrorBody`
  - `413` `application/json` — Request body exceeds the body limit (413 RESOURCE_EXHAUSTED).: `RuntimeErrorBody`
  - `426` `application/json` — Missing, non-numeric or unsupported X-Deployer-Runtime-Version (426 FAILED_PRECONDITION).: `RuntimeVersionMismatchError`
  - `429` `application/json` — Rate limited or quota exceeded; `retryAfterMs` may be present (429 RESOURCE_EXHAUSTED).: `RuntimeErrorBody`
  - `500` `application/json` — Internal server error (500 INTERNAL).: `RuntimeErrorBody`
  - `503` `application/json` — Runtime temporarily unavailable (503 UNAVAILABLE).: `RuntimeErrorBody`
  - `504` `application/json` — Request deadline exceeded (504 DEADLINE_EXCEEDED).: `RuntimeErrorBody`

### `GET /api/v1/usage`

- Operation ID: `usage.get`
- Summary: List runtimeUsages
- Description: Retrieve a list of runtimeUsages
- Auth: Bearer workload token
- Version header: `x-deployer-runtime-version: 1` required
- Parameters:
  - `X-Deployer-Runtime-Version` (header, required): string
  - `X-Request-Id` (header, optional): string
  - `X-Deployer-Timeout-Ms` (header, optional): string
  - `range` (query, optional): enum("1h", "24h", "7d", "30d")
- Request body: none
- Responses:
  - `200` `application/json` — OK: object { bucketSeconds: const 60; generatedAt: string; quota: { maxConcurrency: integer; maxStreams: integer; mutationMax: integer; mutationWindowMs: integer; remaining: { mutations: integer | null; requests: integer | null }; requestMax: integer; requestWindowMs: integer; source: const "runtime_defaults"; used: { mutations: integer | null; requests: integer | null } }; range: enum("1h", "24h", "7d", "30d"); sampleCount: integer; series: array<{ bucketStart: string; bytesIn: integer; bytesOut: integer; mutations: integer; rateLimitRefusals: integer; requests: integer; sampleCount: integer; streamOpens: integer }>; totals: { bytesIn: integer; bytesOut: integer; mutations: integer; rateLimitRefusals: integer; requests: integer; sampleCount: integer; streamOpens: integer } | null }
  - `400` `application/json` — Invalid argument (400 INVALID_ARGUMENT).: `RuntimeErrorBody`
  - `401` `application/json` — Missing, malformed or rejected bearer token (401 UNAUTHENTICATED).: `RuntimeErrorBody`
  - `403` `application/json` — Token lacks a required scope (403 PERMISSION_DENIED).: `RuntimeErrorBody`
  - `404` `application/json` — Resource not found (404 NOT_FOUND).: `RuntimeErrorBody`
  - `408` `application/json` — Request aborted (408 ABORTED).: `RuntimeErrorBody`
  - `409` `application/json` — Conflicting state or Idempotency-Key reuse with a different body (409 CONFLICT).: `RuntimeErrorBody`
  - `412` `application/json` — Precondition or advertised runtime feature not supported (412 FAILED_PRECONDITION).: `RuntimeErrorBody`
  - `413` `application/json` — Request body exceeds the body limit (413 RESOURCE_EXHAUSTED).: `RuntimeErrorBody`
  - `426` `application/json` — Missing, non-numeric or unsupported X-Deployer-Runtime-Version (426 FAILED_PRECONDITION).: `RuntimeVersionMismatchError`
  - `429` `application/json` — Rate limited or quota exceeded; `retryAfterMs` may be present (429 RESOURCE_EXHAUSTED).: `RuntimeErrorBody`
  - `500` `application/json` — Internal server error (500 INTERNAL).: `RuntimeErrorBody`
  - `503` `application/json` — Runtime temporarily unavailable (503 UNAVAILABLE).: `RuntimeErrorBody`
  - `504` `application/json` — Request deadline exceeded (504 DEADLINE_EXCEEDED).: `RuntimeErrorBody`

## Schemas

### `RuntimeAccessLogQuery`

- Shape: object { cursor?: string; hostname?: string; limit?: integer; window?: enum("1h", "6h", "24h", "7d") }

### `RuntimeAccessLogResponse`

- Shape: object { events: array<{ bytes: integer | null; durationMs: integer | null; hostname: string; id: string; method: string; occurredAt: string; path: string; status: integer; statusClass: enum("1xx", "2xx", "3xx", "4xx", "5xx") }>; from: string; generatedAt: string; hostnames: array<{ hostname: string; requests: integer }>; latency: { avgMs: number | null; buckets: array<{ count: integer; label: string }>; count: integer; maxMs: number | null; p50Ms: number | null; p95Ms: number | null }; nextCursor: unknown; paths: array<{ path: string; requests: integer }>; sampleCount: integer; serviceId: string; statusClasses: { 1xx: integer; 2xx: integer; 3xx: integer; 4xx: integer; 5xx: integer }; to: string; totalRequests: integer; truncated: boolean; window: enum("1h", "6h", "24h", "7d") }

### `RuntimeConfigSnapshot`

- Shape: object { env: object; etag: string; redactedKeys: array<string>; revision: string; settings: object; updatedAt: string }

### `RuntimeConfigWatchEvent`

- Shape: object { changedKeys: array<string>; env: object; etag: string; redactedKeys: array<string>; revision: string; settings: object; updatedAt: string }

### `RuntimeConfigWatchQuery`

- Shape: object { after?: string }

### `RuntimeConfigWatchStream`

- Shape: string
- Description: Server-sent event stream. Message frames are `event: message`, `id: <opaque durable cursor>`, `data: <runtimeConfigWatchEvent JSON>`; heartbeat comments use `:`, terminal frames use `event: close` or `event: error`.

### `RuntimeDatabaseBranch`

- Shape: object { connection: { credentialRef: string; database: string; engine: enum("postgres", "mysql", "mariadb", "mongodb", "redis"); host: string; port: integer; username: string } | null; createdAt: string; createdBy: unknown; databaseName: string; engine: enum("postgres", "mysql", "mariadb", "mongodb", "redis"); expiresAt: string | null; id: string; lastError: unknown; metadata: object | null; mode: enum("live", "backup", "pitr"); name: string; sourceDatabaseId: string; status: enum("creating", "restoring", "ready", "failed", "expiring", "expired", "deleting", "deleted"); updatedAt: string; usable: boolean }

### `RuntimeDatabaseBranchCreateInput`

- Shape: object { backupExecutionId?: string; cloneOfBranchId?: string; mode?: enum("live", "backup", "pitr"); name: string; pitrTargetAt?: string; sourceDatabaseId?: string; ttlSeconds?: integer }

### `RuntimeDatabaseBranchDelete`

- Shape: object { branchId: string; deleted: const true; message: string }

### `RuntimeDatabaseBranchesList`

- Shape: object { branches: array<{ connection: { credentialRef: string; database: string; engine: enum("postgres", "mysql", "mariadb", "mongodb", "redis"); host: string; port: integer; username: string } | null; createdAt: string; createdBy: unknown; databaseName: string; engine: enum("postgres", "mysql", "mariadb", "mongodb", "redis"); expiresAt: string | null; id: string; lastError: unknown; metadata: object | null; mode: enum("live", "backup", "pitr"); name: string; sourceDatabaseId: string; status: enum("creating", "restoring", "ready", "failed", "expiring", "expired", "deleting", "deleted"); updatedAt: string; usable: boolean }>; deploymentId: string; generatedAt: string; serviceId: string; sourceDatabaseId: string }

### `RuntimeDatabaseConnectionHelper`

- Shape: object { credentialRef: string; databaseId: string; engine: enum("postgres", "mysql", "mariadb", "mongodb", "redis"); generatedAt: string; helper: { commands: array<{ command: string; id: string; label: string }>; database: string; engine: enum("postgres", "mysql", "mariadb", "mongodb", "redis"); envSnippet: string; host: string; note: string; port: integer; publicPort: integer | null; urlTemplate: string; username: string }; name: string; source: const "managed_database_binding" }

### `RuntimeDatabaseRotate`

- Shape: object { databaseId: string; engine: enum("postgres", "mysql", "mariadb", "mongodb", "redis"); operationId: unknown; operationStatus: string; rotated: const true; rotatedAt: string }

### `RuntimeDatabaseRotateInput`

- Shape: object { databaseId?: string }

### `RuntimeDatabasesList`

- Shape: object { databases: array<{ credentialRef: string; databaseId: string; databaseName: string; engine: enum("postgres", "mysql", "mariadb", "mongodb", "redis"); host: string; name: string; port: integer; projectId: string; publicPort: integer | null; serviceId: string; status: enum("provisioning", "running", "stopped", "failed", "removing"); username: string }>; deploymentId: string; environment: string; generatedAt: string; serviceId: string }

### `RuntimeDeployment`

- Shape: object { deploymentId: string; environment: string; environmentId: string; image: unknown; node: string; organizationId: string; projectId: string; release: unknown; replicas: integer | null; serviceId: string; startedAt: string | null }

### `RuntimeErrorBody`

- Shape: object { actualVersion?: unknown; code: enum("INVALID_ARGUMENT", "UNAUTHENTICATED", "PERMISSION_DENIED", "NOT_FOUND", "CONFLICT", "FAILED_PRECONDITION", "RESOURCE_EXHAUSTED", "UNAVAILABLE", "DEADLINE_EXCEEDED", "INTERNAL", "ABORTED"); data?: unknown; details?: object; maxVersion?: integer; message: string; minVersion?: integer; reason?: string; requestId?: string; retryAfterMs?: integer; retryable?: boolean }

### `RuntimeErrorPayload`

- Shape: object { code: enum("INVALID_ARGUMENT", "UNAUTHENTICATED", "PERMISSION_DENIED", "NOT_FOUND", "CONFLICT", "FAILED_PRECONDITION", "RESOURCE_EXHAUSTED", "UNAVAILABLE", "DEADLINE_EXCEEDED", "INTERNAL", "ABORTED"); details?: object; message: string; orpcCode?: string; reason?: string; requestId?: string; retryable?: boolean; statusCode: integer }

### `RuntimeEventLifecycleStream`

- Shape: string
- Description: Server-sent event stream. Message frames are `event: message`, `id: <opaque durable cursor>`, `data: <runtimeLifecycleEvent JSON>`; heartbeat comments use `:`, terminal frames use `event: close` or `event: error`.

### `RuntimeEventPublish`

- Shape: object { accepted: const true; category: enum("lifecycle", "custom"); eventId: string; publishedAt: string; replayed: boolean; type: string }

### `RuntimeEventPublishInput`

- Shape: object { category?: enum("lifecycle", "custom"); eventId: string; occurredAt?: string; payload?: object; type: string }

### `RuntimeFlagEvaluateInput`

- Shape: object { fallback: boolean | string | number | array<unknown> | object; key: string; subjectId?: string }

### `RuntimeFlagEvaluation`

- Shape: object { flagId: unknown; key: string; kind: enum("boolean", "string", "number", "json"); reason: enum("matched", "rollout_excluded", "unknown", "disabled", "kind_mismatch"); scopeKind: enum("platform", "project", "environment", "service") | null; source: enum("flag", "fallback"); value: boolean | string | number | array<unknown> | object }

### `RuntimeFlagSnapshot`

- Shape: object { etag: string; flags: array<{ description: string; enabled: boolean; environmentId: unknown; id: string; key: string; kind: enum("boolean", "string", "number", "json"); name: string; priority: integer; projectId: unknown; rolloutPercentage: integer; rowVersion: integer; scopeKind: enum("platform", "project", "environment", "service"); scopeRef: string; serviceId: unknown; updatedAt: string; value: boolean | string | number | array<unknown> | object }>; generatedAt: string; subjectId: unknown; version: string }

### `RuntimeFlagWatchEvent`

- Shape: object { changedKeys: array<string>; etag: string; flags: array<{ description: string; enabled: boolean; environmentId: unknown; id: string; key: string; kind: enum("boolean", "string", "number", "json"); name: string; priority: integer; projectId: unknown; rolloutPercentage: integer; rowVersion: integer; scopeKind: enum("platform", "project", "environment", "service"); scopeRef: string; serviceId: unknown; updatedAt: string; value: boolean | string | number | array<unknown> | object }>; generatedAt: string; subjectId: unknown; version: string }

### `RuntimeFlagWatchQuery`

- Shape: object { after?: string }

### `RuntimeFlagWatchStream`

- Shape: string
- Description: Server-sent event stream. Message frames are `event: message`, `id: <opaque durable cursor>`, `data: <runtimeFlagWatchEvent JSON>`; heartbeat comments use `:`, terminal frames use `event: close` or `event: error`.

### `RuntimeHealthHistoryPage`

- Shape: object { deploymentId: string; environment: string; generatedAt: string; latestProbe: { checkedAt: string | null; source: enum("probe", "none"); status: enum("healthy", "unhealthy", "unknown", "starting") }; latestReport: { components: array<{ dependencies?: array<{ details?: object; name: string; status: enum("healthy", "unhealthy", "unknown") }>; details?: object; liveness: enum("alive", "dead", "unknown"); name: string; readiness: enum("ready", "degraded", "not_ready", "unknown") }>; dependencies: array<{ details?: object; name: string; status: enum("healthy", "unhealthy", "unknown") }>; deploymentId: string; details: object | null; environment: string; environmentId: unknown; id: string; liveness: enum("alive", "dead", "unknown"); previousReadiness: enum("ready", "degraded", "not_ready", "unknown") | null; readiness: enum("ready", "degraded", "not_ready", "unknown"); receivedAt: string; reportedAt: string; runner: string; serviceId: string; transition: enum("first", "changed", "unchanged") } | null; nextCursor: unknown; reports: array<{ components: array<{ dependencies?: array<{ details?: object; name: string; status: enum("healthy", "unhealthy", "unknown") }>; details?: object; liveness: enum("alive", "dead", "unknown"); name: string; readiness: enum("ready", "degraded", "not_ready", "unknown") }>; dependencies: array<{ details?: object; name: string; status: enum("healthy", "unhealthy", "unknown") }>; deploymentId: string; details: object | null; environment: string; environmentId: unknown; id: string; liveness: enum("alive", "dead", "unknown"); previousReadiness: enum("ready", "degraded", "not_ready", "unknown") | null; readiness: enum("ready", "degraded", "not_ready", "unknown"); receivedAt: string; reportedAt: string; runner: string; serviceId: string; transition: enum("first", "changed", "unchanged") }>; serviceId: string; source: enum("report", "probe", "none"); state: enum("ready", "degraded", "not_ready", "unknown"); truncated: boolean }

### `RuntimeHealthHistoryQuery`

- Shape: object { cursor?: string; limit?: integer }

### `RuntimeHealthReport`

- Shape: object { components: array<{ dependencies?: array<{ details?: object; name: string; status: enum("healthy", "unhealthy", "unknown") }>; details?: object; liveness: enum("alive", "dead", "unknown"); name: string; readiness: enum("ready", "degraded", "not_ready", "unknown") }>; dependencies: array<{ details?: object; name: string; status: enum("healthy", "unhealthy", "unknown") }>; deploymentId: string; details: object | null; environment: string; environmentId: unknown; id: string; liveness: enum("alive", "dead", "unknown"); previousReadiness: enum("ready", "degraded", "not_ready", "unknown") | null; readiness: enum("ready", "degraded", "not_ready", "unknown"); receivedAt: string; reportedAt: string; runner: string; serviceId: string; transition: enum("first", "changed", "unchanged") }

### `RuntimeHealthReportInput`

- Shape: object { components: array<{ dependencies?: array<{ details?: object; name: string; status: enum("healthy", "unhealthy", "unknown") }>; details?: object; liveness: enum("alive", "dead", "unknown"); name: string; readiness: enum("ready", "degraded", "not_ready", "unknown") }>; details?: object; reportedAt?: string; runner: string }

### `RuntimeInfo`

- Shape: object { features: array<enum("identity", "discovery", "config", "flags", "logs", "metrics", "health", "processes", "jobs", "schedules", "events", "storage", "usage", "database", "secrets", "auth", "access_log")>; maxProtocolVersion: const 1; minProtocolVersion: const 1; protocolVersion: const 1 }

### `RuntimeJob`

- Shape: object { attempts: integer; cancelledAt: string | null; completedAt: string | null; createdAt: string; deploymentId: string; environment: string; error: unknown; expiresAt: string; id: string; leaseExpiresAt: string | null; leaseOwner: unknown; maxAttempts: integer; name: string; payload: object; result: unknown | null; runAt: string; serviceId: string; status: enum("queued", "leased", "completed", "failed", "cancelled"); timeoutMs: integer; ttlSeconds: integer; updatedAt: string; workloadId: string }

### `RuntimeJobAwaitInput`

- Shape: object { timeoutMs?: integer }

### `RuntimeJobEnqueueInput`

- Shape: object { maxAttempts?: integer; name: string; payload?: object; timeoutMs?: integer; ttlSeconds?: integer }

### `RuntimeJobsList`

- Shape: object { deploymentId: string; environment: string; generatedAt: string; jobs: array<{ attempts: integer; cancelledAt: string | null; completedAt: string | null; createdAt: string; deploymentId: string; environment: string; error: unknown; expiresAt: string; id: string; leaseExpiresAt: string | null; leaseOwner: unknown; maxAttempts: integer; name: string; payload: object; result: unknown | null; runAt: string; serviceId: string; status: enum("queued", "leased", "completed", "failed", "cancelled"); timeoutMs: integer; ttlSeconds: integer; updatedAt: string; workloadId: string }>; nextCursor: unknown; serviceId: string; truncated: boolean }

### `RuntimeJobsListQuery`

- Shape: object { cursor?: string; limit?: integer; status?: enum("queued", "leased", "completed", "failed", "cancelled") }

### `RuntimeLifecycleEvent`

- Shape: object { category: enum("lifecycle", "child", "job", "schedule", "custom"); deploymentId: string; environment: string; eventId: string; payload: object; publishedAt: string; sequence: string; serviceId: string; source: enum("publish", "process", "job", "schedule", "system"); type: string }

### `RuntimeLifecycleStreamQuery`

- Shape: object { after?: string; category?: enum("lifecycle", "child", "job", "schedule", "custom"); tail?: integer }

### `RuntimeLogEmitInput`

- Shape: object { lines: array<{ at?: string; fields?: object; level: enum("debug", "info", "warn", "error"); message: string; spanId?: string; stream?: enum("stdout", "stderr"); traceId?: string }>; traceparent?: string }

### `RuntimeLogEmitResult`

- Shape: object { accepted: integer; duplicates: integer; firstId: unknown; lastId: unknown; receivedAt: string }

### `RuntimeLogHistoryLine`

- Shape: object { at: string; containerId: string; containerName: string; deploymentId: unknown; environment: unknown; fields: object; id: string; level: enum("debug", "info", "warn", "error"); message: string; receivedAt: string; serviceId: unknown; source: string; spanId: unknown; stream: enum("stdout", "stderr"); traceId: unknown; traceparent: unknown }

### `RuntimeLogHistoryPage`

- Shape: object { generatedAt: string; lines: array<{ at: string; containerId: string; containerName: string; deploymentId: unknown; environment: unknown; fields: object; id: string; level: enum("debug", "info", "warn", "error"); message: string; receivedAt: string; serviceId: unknown; source: string; spanId: unknown; stream: enum("stdout", "stderr"); traceId: unknown; traceparent: unknown }>; nextCursor: unknown; retentionFrom: string; truncated: boolean }

### `RuntimeLogHistoryQuery`

- Shape: object { cursor?: string; fields?: string; level?: enum("debug", "info", "warn", "error"); limit?: integer; since?: string; stream?: enum("stdout", "stderr"); text?: string; until?: string }

### `RuntimeLogHistoryStream`

- Shape: string
- Description: Server-sent event stream. Message frames are `event: message`, `id: <opaque cursor>`, `data: <runtimeLogHistoryLine JSON>`; heartbeat comments use `:`, terminal frames use `event: close` or `event: error`.

### `RuntimeLogHistoryStreamQuery`

- Shape: object { after?: string; fields?: string; level?: enum("debug", "info", "warn", "error"); stream?: enum("stdout", "stderr"); tail?: integer; text?: string }

### `RuntimeLogLine`

- Shape: object { at: string; containerId: string; containerName: string; id: string; level: enum("info", "warn", "error"); stream: enum("stdout", "stderr"); text: string }

### `RuntimeLogStream`

- Shape: string
- Description: Server-sent event stream. Message frames are `event: message`, `id: <opaque durable cursor>`, `data: <runtimeLogLine JSON>`; heartbeat comments use `:`, terminal frames use `event: close` or `event: error`.

### `RuntimeLogStreamQuery`

- Shape: object { after?: string; follow?: boolean; level?: enum("info", "warn", "error"); stream?: enum("stdout", "stderr"); tail?: integer }

### `RuntimeLogsPage`

- Shape: object { lines: array<{ at: string; containerId: string; containerName: string; id: string; level: enum("info", "warn", "error"); stream: enum("stdout", "stderr"); text: string }>; truncated: boolean }

### `RuntimeMetricsCatalog`

- Shape: object { deploymentId: string; environment: string; generatedAt: string; metrics: array<{ kind: enum("gauge", "counter"); name: string; newestAt: string | null; oldestAt: string | null; seriesCount: integer }>; serviceId: string }

### `RuntimeMetricsScrape`

- Shape: object { configured: const true; deploymentId: string; descriptor: { enabled: boolean; intervalSeconds: number; labels: object; path: string; port: integer; scheme: enum("http", "https") }; environment: string; generatedAt: string; serviceId: string; source: enum("service", "project", "none") }

### `RuntimeMetricsSeries`

- Shape: object { aggregation: const "avg"; coverage: enum("full", "partial", "none"); deploymentId: string; environment: string; from: string; generatedAt: string; metric: string; points: array<{ at: string; avg: number; max: number; min: number; samples: integer; sum: number }>; retentionFrom: string | null; sampleCount: integer; serviceId: string; source: enum("raw", "rollup", "none"); stepSeconds: integer; to: string }

### `RuntimeMetricsSeriesQuery`

- Shape: object { from?: string; labels?: string; metric: string; range?: enum("1h", "6h", "24h", "7d", "30d"); stepSeconds?: integer; to?: string }

### `RuntimePaginationPage`

- Shape: object { items: array<unknown>; nextCursor: unknown }

### `RuntimePeerAssertionMintInput`

- Shape: object { audience: string; scopes: array<string>; targetServiceId: string; ttlSeconds?: integer }

### `RuntimePeerAssertionMintOutput`

- Shape: object { assertion: string; audience: string; expiresAt: string; keyGeneration: integer; keyId: string; sourceServiceId: string; targetServiceId: string; tokenType: const "Bearer" }

### `RuntimePeerAssertionVerifyInput`

- Shape: object { assertion: string; audience: string }

### `RuntimePeerAssertionVerifyOutput`

- Shape: object { audience: string; deploymentId: string; environment: string; environmentId: string; expiresAt: string; issuedAt: string; jti: string; keyGeneration: integer; keyId: string; organizationId: string; projectId: string; requestId: string; scopes: array<string>; sourceServiceId: string; targetServiceId: string; traceparent: unknown; verified: const true; workloadId: string }

### `RuntimeProcess`

- Shape: object { command: array<string>; containerId: unknown; createdAt: string; deploymentId: string; diskBytes: integer; environment: string; exitCode: integer | null; expiresAt: string | null; id: string; image: string; imageDigest: string; lastError: unknown; logConfig: { driver: const "json-file"; maxFile: integer; maxSize: string }; memoryBytes: integer; name: string; nanoCpus: integer; nodeId: string; ownershipLabels: object; pidsLimit: integer; restartCount: integer; serviceId: string; status: enum("starting", "running", "stopped", "failed"); stoppedAt: string | null; updatedAt: string; workloadId: string }

### `RuntimeProcessCreateInput`

- Shape: object { command: array<string>; env?: object; image: string; name?: string; ttlSeconds?: integer }

### `RuntimeProcessExec`

- Shape: object { auditId: unknown; commandDigest: string; durationMs: integer; execId: string; executedAt: string; exitCode: integer; output: string; outputTruncated: boolean; processId: string; timedOut: boolean }

### `RuntimeProcessExecInput`

- Shape: object { command: array<string>; maxOutputBytes?: integer; processId: string; timeoutMs?: integer }

### `RuntimeProcessList`

- Shape: object { deploymentId: string; environment: string; generatedAt: string; processes: array<{ command: array<string>; containerId: unknown; createdAt: string; deploymentId: string; diskBytes: integer; environment: string; exitCode: integer | null; expiresAt: string | null; id: string; image: string; imageDigest: string; lastError: unknown; logConfig: { driver: const "json-file"; maxFile: integer; maxSize: string }; memoryBytes: integer; name: string; nanoCpus: integer; nodeId: string; ownershipLabels: object; pidsLimit: integer; restartCount: integer; serviceId: string; status: enum("starting", "running", "stopped", "failed"); stoppedAt: string | null; updatedAt: string; workloadId: string }>; quota: { createRateLimitPerMinute: integer; execEnabled: boolean; execRequiresApproval: boolean; killSwitch: boolean; maxChildren: integer }; serviceId: string }

### `RuntimeProcessLog`

- Shape: object { at: string; id: string; level: enum("debug", "info", "warn", "error"); message: string; processId: string; stream: enum("stdout", "stderr") }

### `RuntimeProcessLogLine`

- Shape: object { at: string; id: string; level: enum("debug", "info", "warn", "error"); message: string; processId: string; stream: enum("stdout", "stderr") }

### `RuntimeProcessLogsQuery`

- Shape: object { after?: string; limit?: integer; tail?: integer }

### `RuntimeProcessLogsStream`

- Shape: string
- Description: Server-sent event stream. Message frames are `event: message`, `id: <opaque durable cursor>`, `data: <runtimeProcessLogLine JSON>`; heartbeat comments use `:`, terminal frames use `event: close` or `event: error`.

### `RuntimeProcessTask`

- Shape: object { commandDigest: string; createdAt: string; deploymentId: string; environment: string; error: unknown; exitCode: integer | null; expiresAt: string | null; finishedAt: string | null; image: string; imageDigest: string; maxOutputBytes: integer; output: string; outputTruncated: boolean; serviceId: string; startedAt: string | null; status: enum("pending", "running", "succeeded", "failed", "timed_out", "cancelled"); taskId: string; timedOut: boolean; timeoutMs: integer; ttlSeconds: integer }

### `RuntimeProcessTaskInput`

- Shape: object { command: array<string>; maxOutputBytes?: integer; timeoutMs?: integer; ttlSeconds?: integer }

### `RuntimeSchedule`

- Shape: object { command: array<string>; createdAt: string; deploymentId: string; description: unknown; enabled: boolean; environment: string; expression: string; id: string; kind: enum("cron", "interval"); lastRunAt: string | null; name: string; nextRunAt: string | null; overlap: enum("skip", "allow", "replace"); pausedAt: string | null; placement: enum("docker", "kubernetes", "nomad"); rowVersion: integer; runCount: integer; serviceId: string; timezone: unknown; updatedAt: string; workloadId: string }

### `RuntimeScheduleActionInput`

- Shape: object { rowVersion?: integer }

### `RuntimeScheduleCreateInput`

- Shape: object { command?: array<string>; description?: string; expression: string; kind: enum("cron", "interval"); name: string; overlap?: enum("skip", "allow", "replace"); placement?: enum("docker", "kubernetes", "nomad"); timezone?: string }

### `RuntimeScheduleList`

- Shape: object { deploymentId: string; environment: string; generatedAt: string; schedules: array<{ command: array<string>; createdAt: string; deploymentId: string; description: unknown; enabled: boolean; environment: string; expression: string; id: string; kind: enum("cron", "interval"); lastRunAt: string | null; name: string; nextRunAt: string | null; overlap: enum("skip", "allow", "replace"); pausedAt: string | null; placement: enum("docker", "kubernetes", "nomad"); rowVersion: integer; runCount: integer; serviceId: string; timezone: unknown; updatedAt: string; workloadId: string }>; serviceId: string }

### `RuntimeScheduleRun`

- Shape: object { actorId: unknown; actorType: enum("workload", "scheduler"); createdAt: string; deploymentId: string; environment: string; error: unknown; finishedAt: string | null; id: string; jobId: string | null; scheduleId: string; scheduledFor: string | null; serviceId: string; startedAt: string | null; status: enum("enqueued", "succeeded", "failed", "skipped"); trigger: enum("manual", "schedule"); updatedAt: string }

### `RuntimeScheduleRunsList`

- Shape: object { generatedAt: string; nextCursor: unknown; runs: array<{ actorId: unknown; actorType: enum("workload", "scheduler"); createdAt: string; deploymentId: string; environment: string; error: unknown; finishedAt: string | null; id: string; jobId: string | null; scheduleId: string; scheduledFor: string | null; serviceId: string; startedAt: string | null; status: enum("enqueued", "succeeded", "failed", "skipped"); trigger: enum("manual", "schedule"); updatedAt: string }>; scheduleId: string; truncated: boolean }

### `RuntimeScheduleRunsListQuery`

- Shape: object { cursor?: string; limit?: integer }

### `RuntimeScheduleUpdateInput`

- Shape: object { command?: array<string>; description?: string | null; expression?: string; kind?: enum("cron", "interval"); name?: string; overlap?: enum("skip", "allow", "replace"); placement?: enum("docker", "kubernetes", "nomad"); rowVersion?: integer; timezone?: string | null }

### `RuntimeSecretMetadata`

- Shape: object { isSecret: boolean; key: string; kind: enum("environment_variable", "secret_reference", "external_provider", "platform_secret"); name: unknown; readable: boolean; ref: string; refusal: { code: string; dependency: unknown; manualPath: unknown; reason: string } | null; rotatable: boolean; rotatedAt: string | null; scope: enum("service", "environment", "project_secret"); secretVersion: integer | null; updatedAt: string }

### `RuntimeSecretRead`

- Shape: object { kind: enum("environment_variable", "secret_reference", "external_provider", "platform_secret"); lease: { action: enum("read", "rotate"); expiresAt: string; id: string; issuedAt: string; revokedAt: string | null; status: enum("active", "used", "expired", "revoked", "failed"); usedAt: string | null }; ref: string; revealedAt: string; value: string }

### `RuntimeSecretReadInput`

- Shape: object { ref?: string; refs?: array<string> }

### `RuntimeSecretRotate`

- Shape: object { kind: enum("environment_variable", "secret_reference", "external_provider", "platform_secret"); lease: { action: enum("read", "rotate"); expiresAt: string; id: string; issuedAt: string; revokedAt: string | null; status: enum("active", "used", "expired", "revoked", "failed"); usedAt: string | null }; ref: string; revokedLeaseIds: array<string>; rotated: const true; rotatedAt: string; secretVersion: integer }

### `RuntimeSecretRotateInput`

- Shape: object { ref: string }

### `RuntimeSecretsList`

- Shape: object { deploymentId: string; environment: string; generatedAt: string; secrets: array<{ isSecret: boolean; key: string; kind: enum("environment_variable", "secret_reference", "external_provider", "platform_secret"); name: unknown; readable: boolean; ref: string; refusal: { code: string; dependency: unknown; manualPath: unknown; reason: string } | null; rotatable: boolean; rotatedAt: string | null; scope: enum("service", "environment", "project_secret"); secretVersion: integer | null; updatedAt: string }>; serviceId: string }

### `RuntimeService`

- Shape: object { deploymentId: unknown; endpoint: string; healthy: boolean; name: string; replicas: integer }

### `RuntimeStorageCredentialRedeem`

- Shape: object { bucketId: string; bucketName: string; credentials: { accessKeyId: string; secretAccessKey: string; sessionToken: string }; endpoint: string; expiresAt: string; forcePathStyle: boolean; issuedAt: string; leaseId: string; prefix: unknown; ref: string; region: string; revokedPriorLeaseIds: array<string>; status: enum("active", "expired", "revoked") }

### `RuntimeStorageCredentialRedeemInput`

- Shape: object { ref: string; ttlSeconds?: integer }

### `RuntimeStoragePresign`

- Shape: object { expiresAt: string; key: string; method: enum("GET", "PUT"); ttlSeconds: integer; url: string }

### `RuntimeStoragePresignInput`

- Shape: object { contentType?: string; expiresSeconds?: integer; key: string }

### `RuntimeStorageVolumes`

- Shape: object { deploymentId: string; environment: string; generatedAt: string; objectStore: { bucketId: string; bucketName: string; endpoint: string; forcePathStyle: boolean; prefix: unknown; region: string } | null; serviceId: string; storageType: enum("volume", "local", "nfs", "s3") | null; volumes: array<{ freeSpace: { bytes: integer | null; reason: unknown; status: enum("known", "unknown") }; mountPath: string; name: string; readOnly: boolean; storageType: enum("volume", "local", "nfs") }> }

### `RuntimeUsage`

- Shape: object { bucketSeconds: const 60; generatedAt: string; quota: { maxConcurrency: integer; maxStreams: integer; mutationMax: integer; mutationWindowMs: integer; remaining: { mutations: integer | null; requests: integer | null }; requestMax: integer; requestWindowMs: integer; source: const "runtime_defaults"; used: { mutations: integer | null; requests: integer | null } }; range: enum("1h", "24h", "7d", "30d"); sampleCount: integer; series: array<{ bucketStart: string; bytesIn: integer; bytesOut: integer; mutations: integer; rateLimitRefusals: integer; requests: integer; sampleCount: integer; streamOpens: integer }>; totals: { bytesIn: integer; bytesOut: integer; mutations: integer; rateLimitRefusals: integer; requests: integer; sampleCount: integer; streamOpens: integer } | null }

### `RuntimeUsageQuery`

- Shape: object { range?: enum("1h", "24h", "7d", "30d") }

### `RuntimeUsageRead`

- Shape: object { bucketSeconds: const 60; generatedAt: string; range: enum("1h", "24h", "7d", "30d"); sampleCount: integer; series: array<{ bucketStart: string; bytesIn: integer; bytesOut: integer; mutations: integer; rateLimitRefusals: integer; requests: integer; sampleCount: integer; streamOpens: integer }>; totals: { bytesIn: integer; bytesOut: integer; mutations: integer; rateLimitRefusals: integer; requests: integer; sampleCount: integer; streamOpens: integer } | null }

### `RuntimeUsageRecordInput`

- Shape: object { samples: array<{ bucketStart: string; bytesIn: integer; bytesOut: integer; mutations: integer; procedure?: string; rateLimitRefusals: integer; requests: integer; sampleKey: string; streamOpens: integer }> }

### `RuntimeUsageRecordResult`

- Shape: object { recorded: integer }

### `RuntimeVersionMismatchError`

- Shape: object { actualVersion?: unknown; code: const "FAILED_PRECONDITION"; data?: unknown; details?: object; maxVersion: integer; message: string; minVersion: integer; reason?: string; requestId: string; retryAfterMs?: integer; retryable?: boolean }

### `RuntimeWhoami`

- Shape: object { deploymentId: string; environment: string; environmentId?: string; node: string; organizationId?: string; projectId: string; protocolVersion: const 1; scopes: array<string>; serviceId: string; workloadId: string }
