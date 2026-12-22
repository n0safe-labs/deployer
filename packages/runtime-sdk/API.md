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
  - `source` (query, optional): enum("all", "traefik", "docker", "kubernetes", "nomad")
  - `cursor` (query, optional): string
  - `limit` (query, optional): integer
- Request body: none
- Responses:
  - `200` `application/json` — OK: object { events: array<{ bytes: integer | null; durationMs: integer | null; hostname: string; id: string; method: string; occurredAt: string; path: string; status: integer; statusClass: enum("1xx", "2xx", "3xx", "4xx", "5xx") }>; from: string; generatedAt: string; hostnames: array<{ hostname: string; requests: integer }>; latency: { avgMs: number | null; buckets: array<{ count: integer; label: string }>; count: integer; maxMs: number | null; p50Ms: number | null; p95Ms: number | null }; nextCursor: string | null; paths: array<{ path: string; requests: integer }>; sampleCount: integer; serviceId: string; sources?: array<{ available: boolean; dependency?: string; eventCount?: integer; manualPath?: string; reason?: string; source: enum("traefik", "docker", "kubernetes", "nomad"); status: enum("available", "unavailable", "refused", "not_checked") }>; statusClasses: { 1xx: integer; 2xx: integer; 3xx: integer; 4xx: integer; 5xx: integer }; to: string; totalRequests: integer; truncated: boolean; window: enum("1h", "6h", "24h", "7d") }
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

### `GET /api/v1/access-log/sources`

- Operation ID: `accessLog.sources`
- Summary: List runtimeAccessLogSourcess
- Description: Retrieve a list of runtimeAccessLogSourcess
- Auth: Bearer workload token
- Version header: `x-deployer-runtime-version: 1` required
- Parameters:
  - `X-Deployer-Runtime-Version` (header, required): string
  - `X-Request-Id` (header, optional): string
  - `X-Deployer-Timeout-Ms` (header, optional): string
- Request body: none
- Responses:
  - `200` `application/json` — OK: object { generatedAt: string; sources: array<{ available: boolean; dependency?: string; eventCount?: integer; manualPath?: string; reason?: string; source: enum("traefik", "docker", "kubernetes", "nomad"); status: enum("available", "unavailable", "refused", "not_checked") }> }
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
  - `200` `application/json` — OK: object { audience: string; deploymentId: string; environment: string; environmentId: string; expiresAt: string; issuedAt: string; jti: string; keyGeneration: integer; keyId: string; organizationId: string; projectId: string; requestId: string; scopes: array<string>; sourceServiceId: string; targetServiceId: string; traceparent: string | null; verified: const true; workloadId: string }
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

### `GET /api/v1/cdn/purges`

- Operation ID: `cdn.purges.list`
- Summary: List runtimeCdnPurgeLists
- Description: Retrieve a list of runtimeCdnPurgeLists
- Auth: Bearer workload token
- Version header: `x-deployer-runtime-version: 1` required
- Parameters:
  - `X-Deployer-Runtime-Version` (header, required): string
  - `X-Request-Id` (header, optional): string
  - `X-Deployer-Timeout-Ms` (header, optional): string
  - `status` (query, optional): enum("pending", "succeeded", "partial", "failed", "refused")
  - `limit` (query, optional): integer
  - `cursor` (query, optional): string
- Request body: none
- Responses:
  - `200` `application/json` — OK: object { generatedAt: string; nextCursor: string | null; purges: array<{ completedAt: string | null; configIds: array<string>; createdAt: string; hostResults: array<{ configId: string | null; detail: object; host: string; provider: string | null; reasonCode: string | null; status: enum("purged", "failed", "refused") }>; hosts: array<string>; id: string; idempotencyKey: string | null; kind: enum("all", "urls", "tags", "prefix"); refusal: { code: string; dependency: string; manualPath: string; message: string } | null; requestFingerprint: string; status: enum("pending", "succeeded", "partial", "failed", "refused"); targets: { prefixes?: array<string>; tags?: array<string>; urls?: array<string> }; updatedAt: string }> }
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

### `POST /api/v1/cdn/purges`

- Operation ID: `cdn.purges.create`
- Auth: Bearer workload token
- Version header: `x-deployer-runtime-version: 1` required
- Parameters:
  - `X-Deployer-Runtime-Version` (header, required): string
  - `X-Request-Id` (header, optional): string
  - `X-Deployer-Timeout-Ms` (header, optional): string
- Request body: required
  - `application/json`: object { dryRun?: boolean; kind: enum("all", "urls", "tags", "prefix"); prefixes?: array<string>; tags?: array<string>; urls?: array<string> }
- Responses:
  - `200` `application/json` — OK: object { dryRun: boolean; plan: { configs: array<{ configId: string; host: string; provider: string }>; hosts: array<string>; providerConfigured: boolean; refusal: { code: string; dependency: string; manualPath: string; message: string } | null }; request: { completedAt: string | null; configIds: array<string>; createdAt: string; hostResults: array<{ configId: string | null; detail: object; host: string; provider: string | null; reasonCode: string | null; status: enum("purged", "failed", "refused") }>; hosts: array<string>; id: string; idempotencyKey: string | null; kind: enum("all", "urls", "tags", "prefix"); refusal: { code: string; dependency: string; manualPath: string; message: string } | null; requestFingerprint: string; status: enum("pending", "succeeded", "partial", "failed", "refused"); targets: { prefixes?: array<string>; tags?: array<string>; urls?: array<string> }; updatedAt: string } | null }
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

### `GET /api/v1/cdn/purges/{purgeId}`

- Operation ID: `cdn.purges.get`
- Summary: List runtimeCdnPurgeRequests
- Description: Retrieve a list of runtimeCdnPurgeRequests
- Auth: Bearer workload token
- Version header: `x-deployer-runtime-version: 1` required
- Parameters:
  - `X-Deployer-Runtime-Version` (header, required): string
  - `X-Request-Id` (header, optional): string
  - `X-Deployer-Timeout-Ms` (header, optional): string
  - `purgeId` (path, required): string
- Request body: none
- Responses:
  - `200` `application/json` — OK: object { completedAt: string | null; configIds: array<string>; createdAt: string; hostResults: array<{ configId: string | null; detail: object; host: string; provider: string | null; reasonCode: string | null; status: enum("purged", "failed", "refused") }>; hosts: array<string>; id: string; idempotencyKey: string | null; kind: enum("all", "urls", "tags", "prefix"); refusal: { code: string; dependency: string; manualPath: string; message: string } | null; requestFingerprint: string; status: enum("pending", "succeeded", "partial", "failed", "refused"); targets: { prefixes?: array<string>; tags?: array<string>; urls?: array<string> }; updatedAt: string }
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

### `GET /api/v1/config/history`

- Operation ID: `config.history`
- Summary: List runtimeConfigHistoryPages
- Description: Retrieve a list of runtimeConfigHistoryPages
- Auth: Bearer workload token
- Version header: `x-deployer-runtime-version: 1` required
- Parameters:
  - `X-Deployer-Runtime-Version` (header, required): string
  - `X-Request-Id` (header, optional): string
  - `X-Deployer-Timeout-Ms` (header, optional): string
  - `after` (query, optional): string
  - `limit` (query, optional): integer
- Request body: none
- Responses:
  - `200` `application/json` — OK: object { events: array<{ changedKeys: array<string>; cursor: string; env: object; etag: string; lastModified: string; redactedKeys: array<string>; revision: string; sequence: integer; settings: object; updatedAt: string }>; generatedAt: string; hasMore: boolean; nextCursor: string | null; retentionFrom: string }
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

### `GET /api/v1/config/watch/poll`

- Operation ID: `config.watchPoll`
- Summary: List runtimeConfigWatchPollResponses
- Description: Retrieve a list of runtimeConfigWatchPollResponses
- Auth: Bearer workload token
- Version header: `x-deployer-runtime-version: 1` required
- Parameters:
  - `X-Deployer-Runtime-Version` (header, required): string
  - `X-Request-Id` (header, optional): string
  - `X-Deployer-Timeout-Ms` (header, optional): string
  - `after` (query, optional): string
  - `waitMs` (query, optional): integer
  - `ifNoneMatch` (query, optional): string
  - `ifModifiedSince` (query, optional): string
  - `?` (?, optional): unknown
  - `?` (?, optional): unknown
- Request body: none
- Responses:
  - `200` `application/json` — OK: object { changedKeys?: array<string>; cursor: string; etag: string; event?: { changedKeys: array<string>; cursor: string; env: object; etag: string; lastModified: string; redactedKeys: array<string>; revision: string; sequence: integer; settings: object; updatedAt: string }; httpStatus: const 200 | const 304; lastModified: string; notModified: boolean; revision: string; snapshot?: { env: object; etag: string; redactedKeys: array<string>; revision: string; settings: object; updatedAt: string }; timedOut: boolean }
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
  - `200` `application/json` — OK: object { branches: array<{ connection: { credentialRef: string; database: string; engine: enum("postgres", "mysql", "mariadb", "mongodb", "redis"); host: string; port: integer; username: string } | null; createdAt: string; createdBy: string | null; databaseName: string; engine: enum("postgres", "mysql", "mariadb", "mongodb", "redis"); expiresAt: string | null; id: string; lastError: string | null; metadata: object | null; mode: enum("live", "backup", "pitr"); name: string; sourceDatabaseId: string; status: enum("creating", "restoring", "ready", "failed", "expiring", "expired", "deleting", "deleted"); updatedAt: string; usable: boolean }>; deploymentId: string; generatedAt: string; serviceId: string; sourceDatabaseId: string }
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
  - `200` `application/json` — OK: object { connection: { credentialRef: string; database: string; engine: enum("postgres", "mysql", "mariadb", "mongodb", "redis"); host: string; port: integer; username: string } | null; createdAt: string; createdBy: string | null; databaseName: string; engine: enum("postgres", "mysql", "mariadb", "mongodb", "redis"); expiresAt: string | null; id: string; lastError: string | null; metadata: object | null; mode: enum("live", "backup", "pitr"); name: string; sourceDatabaseId: string; status: enum("creating", "restoring", "ready", "failed", "expiring", "expired", "deleting", "deleted"); updatedAt: string; usable: boolean }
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

### `GET /api/v1/databases/connection-delivery`

- Operation ID: `databases.connectionDelivery`
- Summary: List runtimeDatabaseConnectionDeliverys
- Description: Retrieve a list of runtimeDatabaseConnectionDeliverys
- Auth: Bearer workload token
- Version header: `x-deployer-runtime-version: 1` required
- Parameters:
  - `X-Deployer-Runtime-Version` (header, required): string
  - `X-Request-Id` (header, optional): string
  - `X-Deployer-Timeout-Ms` (header, optional): string
  - `databaseId` (query, optional): string
- Request body: none
- Responses:
  - `200` `application/json` — OK: object { credentialRef: string; databaseId: string; engine: enum("postgres", "mysql", "mariadb", "mongodb", "redis"); env: object; files: array<{ id: enum("env", "dsn"); mode: const "0400"; path: string; previousPath: string }>; generatedAt: string; leaseRequired: const true; mount: { readOnly: const true; source: string; target: string }; source: const "managed_database_binding" }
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

### `GET /api/v1/databases/credentials`

- Operation ID: `databases.credentials.list`
- Summary: List runtimeDatabasesCredentialsLists
- Description: Retrieve a list of runtimeDatabasesCredentialsLists
- Auth: Bearer workload token
- Version header: `x-deployer-runtime-version: 1` required
- Parameters:
  - `X-Deployer-Runtime-Version` (header, required): string
  - `X-Request-Id` (header, optional): string
  - `X-Deployer-Timeout-Ms` (header, optional): string
  - `limit` (query, optional): integer
  - `cursor` (query, optional): string
  - `status` (query, optional): enum("active", "overlap", "used", "expired", "revoked", "failed")
- Request body: none
- Responses:
  - `200` `application/json` — OK: object { generatedAt: string; leases: array<{ databaseId: string; databaseName: string; engine: enum("postgres", "mysql", "mariadb", "mongodb", "redis"); expiresAt: string; generation: integer; id: string; issuedAt: string; overlapExpiresAt: string | null; redeemedAt: string | null; revokedAt: string | null; role: string | null; secretRef: string; status: enum("active", "overlap", "used", "expired", "revoked", "failed"); username: string }>; nextCursor: string | null }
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

### `POST /api/v1/databases/credentials/lease`

- Operation ID: `databases.credentials.lease`
- Auth: Bearer workload token
- Version header: `x-deployer-runtime-version: 1` required
- Parameters:
  - `X-Deployer-Runtime-Version` (header, required): string
  - `X-Request-Id` (header, optional): string
  - `X-Deployer-Timeout-Ms` (header, optional): string
- Request body: required
  - `application/json`: object { databaseId?: string; overlapSeconds?: integer; role?: string; ttlSeconds?: integer }
- Responses:
  - `200` `application/json` — OK: object { databaseId: string; databaseName: string; engine: enum("postgres", "mysql", "mariadb", "mongodb", "redis"); expiresAt: string; generation: integer; id: string; issuedAt: string; overlapExpiresAt: string | null; redeemedAt: string | null; revokedAt: string | null; role: string | null; secretRef: string; status: enum("active", "overlap", "used", "expired", "revoked", "failed"); username: string }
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

### `POST /api/v1/databases/credentials/redeem`

- Operation ID: `databases.credentials.redeem`
- Auth: Bearer workload token
- Version header: `x-deployer-runtime-version: 1` required
- Parameters:
  - `X-Deployer-Runtime-Version` (header, required): string
  - `X-Request-Id` (header, optional): string
  - `X-Deployer-Timeout-Ms` (header, optional): string
- Request body: required
  - `application/json`: object { leaseId: string }
- Responses:
  - `200` `application/json` — OK: object { databaseId: string; databaseName: string; engine: enum("postgres", "mysql", "mariadb", "mongodb", "redis"); expiresAt: string; generation: integer; host: string; leaseId: string; password: string; port: integer; status: enum("active", "overlap"); url: string; username: string }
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

### `POST /api/v1/databases/credentials/revoke`

- Operation ID: `databases.credentials.revoke`
- Auth: Bearer workload token
- Version header: `x-deployer-runtime-version: 1` required
- Parameters:
  - `X-Deployer-Runtime-Version` (header, required): string
  - `X-Request-Id` (header, optional): string
  - `X-Deployer-Timeout-Ms` (header, optional): string
- Request body: required
  - `application/json`: object { leaseId: string; reason?: string }
- Responses:
  - `200` `application/json` — OK: object { leaseId: string; revoked: const true; revokedAt: string }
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
  - `200` `application/json` — OK: object { databaseId: string; engine: enum("postgres", "mysql", "mariadb", "mongodb", "redis"); operationId: string | null; operationStatus: string; rotated: const true; rotatedAt: string }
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
  - `200` `application/json` — OK: object { services: array<{ deploymentId: string | null; endpoint: string; healthy: boolean; name: string; replicas: integer }> }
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
  - `200` `application/json` — OK: object { deploymentId: string | null; endpoint: string; healthy: boolean; name: string; replicas: integer }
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
  - `200` `application/json` — OK: object { deploymentId: string | null; endpoint: string; healthy: boolean; name: string; replicas: integer }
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
  - `200` `application/json` — OK: object { etag: string; flags: array<{ description: string; enabled: boolean; environmentId: string | null; id: string; key: string; kind: enum("boolean", "string", "number", "json"); name: string; priority: integer; projectId: string | null; rolloutPercentage: integer; rowVersion: integer; scopeKind: enum("platform", "project", "environment", "service"); scopeRef: string; serviceId: string | null; updatedAt: string; value: boolean | string | number | array<unknown> | object }>; generatedAt: string; subjectId: string | null; version: string }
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
  - `200` `application/json` — OK: object { flagId: string | null; key: string; kind: enum("boolean", "string", "number", "json"); reason: enum("matched", "rollout_excluded", "unknown", "disabled", "kind_mismatch"); scopeKind: enum("platform", "project", "environment", "service") | null; source: enum("flag", "fallback"); value: boolean | string | number | array<unknown> | object }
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

### `POST /api/v1/flags/evaluate-batch`

- Operation ID: `flags.evaluateBatch`
- Auth: Bearer workload token
- Version header: `x-deployer-runtime-version: 1` required
- Parameters:
  - `X-Deployer-Runtime-Version` (header, required): string
  - `X-Request-Id` (header, optional): string
  - `X-Deployer-Timeout-Ms` (header, optional): string
- Request body: required
  - `application/json`: object { items: array<{ fallback: boolean | string | number | array<unknown> | object; key: string; subjectId?: string }>; subjectId?: string }
- Responses:
  - `200` `application/json` — OK: object { etag: string; generatedAt: string; results: array<{ evaluation: { flagId: string | null; key: string; kind: enum("boolean", "string", "number", "json"); reason: enum("matched", "rollout_excluded", "unknown", "disabled", "kind_mismatch"); scopeKind: enum("platform", "project", "environment", "service") | null; source: enum("flag", "fallback"); value: boolean | string | number | array<unknown> | object }; index: integer; key: string; ok: const true } | { error: { code: enum("INVALID_ARGUMENT", "FAILED_PRECONDITION"); message: string; reason: enum("invalid_flag_key", "invalid_subject", "kind_mismatch", "evaluation_failed") }; index: integer; key: string; ok: const false }>; subjectId: string | null; version: string }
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

### `GET /api/v1/flags/history`

- Operation ID: `flags.history`
- Summary: List runtimeFlagHistoryPages
- Description: Retrieve a list of runtimeFlagHistoryPages
- Auth: Bearer workload token
- Version header: `x-deployer-runtime-version: 1` required
- Parameters:
  - `X-Deployer-Runtime-Version` (header, required): string
  - `X-Request-Id` (header, optional): string
  - `X-Deployer-Timeout-Ms` (header, optional): string
  - `after` (query, optional): string
  - `limit` (query, optional): integer
  - `subjectId` (query, optional): string
- Request body: none
- Responses:
  - `200` `application/json` — OK: object { events: array<{ changedKeys: array<string>; cursor: string; etag: string; flags: array<{ description: string; enabled: boolean; environmentId: string | null; id: string; key: string; kind: enum("boolean", "string", "number", "json"); name: string; priority: integer; projectId: string | null; rolloutPercentage: integer; rowVersion: integer; scopeKind: enum("platform", "project", "environment", "service"); scopeRef: string; serviceId: string | null; updatedAt: string; value: boolean | string | number | array<unknown> | object }>; generatedAt: string; lastModified: string; sequence: integer; subjectId: string | null; version: string }>; generatedAt: string; hasMore: boolean; nextCursor: string | null; retentionFrom: string }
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

### `GET /api/v1/flags/watch/poll`

- Operation ID: `flags.watchPoll`
- Summary: List runtimeFlagWatchPollResponses
- Description: Retrieve a list of runtimeFlagWatchPollResponses
- Auth: Bearer workload token
- Version header: `x-deployer-runtime-version: 1` required
- Parameters:
  - `X-Deployer-Runtime-Version` (header, required): string
  - `X-Request-Id` (header, optional): string
  - `X-Deployer-Timeout-Ms` (header, optional): string
  - `after` (query, optional): string
  - `waitMs` (query, optional): integer
  - `subjectId` (query, optional): string
  - `ifNoneMatch` (query, optional): string
  - `ifModifiedSince` (query, optional): string
  - `?` (?, optional): unknown
  - `?` (?, optional): unknown
- Request body: none
- Responses:
  - `200` `application/json` — OK: object { changedKeys?: array<string>; cursor: string; etag: string; event?: { changedKeys: array<string>; cursor: string; etag: string; flags: array<{ description: string; enabled: boolean; environmentId: string | null; id: string; key: string; kind: enum("boolean", "string", "number", "json"); name: string; priority: integer; projectId: string | null; rolloutPercentage: integer; rowVersion: integer; scopeKind: enum("platform", "project", "environment", "service"); scopeRef: string; serviceId: string | null; updatedAt: string; value: boolean | string | number | array<unknown> | object }>; generatedAt: string; lastModified: string; sequence: integer; subjectId: string | null; version: string }; httpStatus: const 200 | const 304; lastModified: string; notModified: boolean; snapshot?: { etag: string; flags: array<{ description: string; enabled: boolean; environmentId: string | null; id: string; key: string; kind: enum("boolean", "string", "number", "json"); name: string; priority: integer; projectId: string | null; rolloutPercentage: integer; rowVersion: integer; scopeKind: enum("platform", "project", "environment", "service"); scopeRef: string; serviceId: string | null; updatedAt: string; value: boolean | string | number | array<unknown> | object }>; generatedAt: string; subjectId: string | null; version: string }; timedOut: boolean; version: string }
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

### `POST /api/v1/gateway/revoke`

- Operation ID: `gateway.revoke`
- Auth: Bearer workload token
- Version header: `x-deployer-runtime-version: 1` required
- Parameters:
  - `X-Deployer-Runtime-Version` (header, required): string
  - `X-Request-Id` (header, optional): string
  - `X-Deployer-Timeout-Ms` (header, optional): string
- Request body: required
  - `application/json`: object { all?: boolean; jti?: string; sessionId?: string }
- Responses:
  - `200` `application/json` — OK: object { revoked: integer; revokedAt: string; sessionIds: array<string> }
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

### `GET /api/v1/gateway/session`

- Operation ID: `gateway.session`
- Summary: List runtimeGatewaySessions
- Description: Retrieve a list of runtimeGatewaySessions
- Auth: Bearer workload token
- Version header: `x-deployer-runtime-version: 1` required
- Parameters:
  - `X-Deployer-Runtime-Version` (header, required): string
  - `X-Request-Id` (header, optional): string
  - `X-Deployer-Timeout-Ms` (header, optional): string
- Request body: none
- Responses:
  - `200` `application/json` — OK: object { appInstanceId: string | null; appInstanceLabel: string | null; audience: string; deploymentId: string | null; expiresAt: string; issuedAt: string; jti: string; nodeId: string; organizationId: string | null; principalKind: enum("workload", "app_instance"); revokedAt: string | null; scopes: array<enum("identity", "discovery", "config.read", "flags.read", "logs.read", "logs.write", "metrics.read", "metrics.write", "usage.read", "health.read", "health.report", "storage.read", "storage.write", "database.read", "database.write", "secrets.metadata", "secrets.read", "secrets.write", "secrets.rotate", "processes.read", "processes.write", "processes.exec", "jobs.read", "jobs.write", "schedules.read", "schedules.manage", "events.read", "events.publish", "auth.peer", "auth.verify", "access_log.read", "gateway.exchange", "gateway.read", "gateway.revoke", "network.read", "network.manage", "webhooks.read", "webhooks.manage", "cdn.read", "cdn.write", "sidecars.read", "sidecars.manage")>; serviceId: string | null; sessionId: string; workloadId: string | null }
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

### `POST /api/v1/gateway/token`

- Operation ID: `gateway.tokenExchange`
- Auth: Bearer workload token
- Version header: `x-deployer-runtime-version: 1` required
- Parameters:
  - `X-Deployer-Runtime-Version` (header, required): string
  - `X-Request-Id` (header, optional): string
  - `X-Deployer-Timeout-Ms` (header, optional): string
- Request body: required
  - `application/json`: object { audience?: string; nonce?: string; scopes?: array<enum("identity", "discovery", "config.read", "flags.read", "logs.read", "logs.write", "metrics.read", "metrics.write", "usage.read", "health.read", "health.report", "storage.read", "storage.write", "database.read", "database.write", "secrets.metadata", "secrets.read", "secrets.write", "secrets.rotate", "processes.read", "processes.write", "processes.exec", "jobs.read", "jobs.write", "schedules.read", "schedules.manage", "events.read", "events.publish", "auth.peer", "auth.verify", "access_log.read", "gateway.exchange", "gateway.read", "gateway.revoke", "network.read", "network.manage", "webhooks.read", "webhooks.manage", "cdn.read", "cdn.write", "sidecars.read", "sidecars.manage")>; ttlSeconds?: integer }
- Responses:
  - `200` `application/json` — OK: object { appInstanceId: string | null; appInstanceLabel: string | null; audience: string; deploymentId: string | null; expiresAt: string; issuedAt: string; jti: string; nodeId: string; organizationId: string | null; principalKind: enum("workload", "app_instance"); scopes: array<enum("identity", "discovery", "config.read", "flags.read", "logs.read", "logs.write", "metrics.read", "metrics.write", "usage.read", "health.read", "health.report", "storage.read", "storage.write", "database.read", "database.write", "secrets.metadata", "secrets.read", "secrets.write", "secrets.rotate", "processes.read", "processes.write", "processes.exec", "jobs.read", "jobs.write", "schedules.read", "schedules.manage", "events.read", "events.publish", "auth.peer", "auth.verify", "access_log.read", "gateway.exchange", "gateway.read", "gateway.revoke", "network.read", "network.manage", "webhooks.read", "webhooks.manage", "cdn.read", "cdn.write", "sidecars.read", "sidecars.manage")>; serviceId: string | null; sessionId: string; token: string; tokenType: const "Bearer"; workloadId: string | null }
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
  - `200` `application/json` — OK: object { deploymentId: string; environment: string; generatedAt: string; latestProbe: { checkedAt: string | null; source: enum("probe", "none"); status: enum("healthy", "unhealthy", "unknown", "starting") }; latestReport: { components: array<{ dependencies?: array<{ details?: object; name: string; status: enum("healthy", "unhealthy", "unknown") }>; details?: object; liveness: enum("alive", "dead", "unknown"); name: string; readiness: enum("ready", "degraded", "not_ready", "unknown") }>; dependencies: array<{ details?: object; name: string; status: enum("healthy", "unhealthy", "unknown") }>; deploymentId: string; details: object | null; environment: string; environmentId: string | null; id: string; liveness: enum("alive", "dead", "unknown"); previousReadiness: enum("ready", "degraded", "not_ready", "unknown") | null; readiness: enum("ready", "degraded", "not_ready", "unknown"); receivedAt: string; reportedAt: string; runner: string; serviceId: string; transition: enum("first", "changed", "unchanged") } | null; nextCursor: string | null; reports: array<{ components: array<{ dependencies?: array<{ details?: object; name: string; status: enum("healthy", "unhealthy", "unknown") }>; details?: object; liveness: enum("alive", "dead", "unknown"); name: string; readiness: enum("ready", "degraded", "not_ready", "unknown") }>; dependencies: array<{ details?: object; name: string; status: enum("healthy", "unhealthy", "unknown") }>; deploymentId: string; details: object | null; environment: string; environmentId: string | null; id: string; liveness: enum("alive", "dead", "unknown"); previousReadiness: enum("ready", "degraded", "not_ready", "unknown") | null; readiness: enum("ready", "degraded", "not_ready", "unknown"); receivedAt: string; reportedAt: string; runner: string; serviceId: string; transition: enum("first", "changed", "unchanged") }>; serviceId: string; source: enum("report", "probe", "none"); state: enum("ready", "degraded", "not_ready", "unknown"); truncated: boolean }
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
  - `200` `application/json` — OK: object { components: array<{ dependencies?: array<{ details?: object; name: string; status: enum("healthy", "unhealthy", "unknown") }>; details?: object; liveness: enum("alive", "dead", "unknown"); name: string; readiness: enum("ready", "degraded", "not_ready", "unknown") }>; dependencies: array<{ details?: object; name: string; status: enum("healthy", "unhealthy", "unknown") }>; deploymentId: string; details: object | null; environment: string; environmentId: string | null; id: string; liveness: enum("alive", "dead", "unknown"); previousReadiness: enum("ready", "degraded", "not_ready", "unknown") | null; readiness: enum("ready", "degraded", "not_ready", "unknown"); receivedAt: string; reportedAt: string; runner: string; serviceId: string; transition: enum("first", "changed", "unchanged") }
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
  - `200` `application/json` — OK: object { deploymentId: string; environment: string; generatedAt: string; jobs: array<{ attempts: integer; cancelledAt: string | null; completedAt: string | null; createdAt: string; deploymentId: string; environment: string; error: string | null; expiresAt: string; id: string; leaseExpiresAt: string | null; leaseOwner: string | null; maxAttempts: integer; name: string; payload: object; result: unknown | null; runAt: string; serviceId: string; status: enum("queued", "leased", "completed", "failed", "cancelled"); timeoutMs: integer; ttlSeconds: integer; updatedAt: string; workloadId: string }>; nextCursor: string | null; serviceId: string; truncated: boolean }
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
  - `200` `application/json` — OK: object { attempts: integer; cancelledAt: string | null; completedAt: string | null; createdAt: string; deploymentId: string; environment: string; error: string | null; expiresAt: string; id: string; leaseExpiresAt: string | null; leaseOwner: string | null; maxAttempts: integer; name: string; payload: object; result: unknown | null; runAt: string; serviceId: string; status: enum("queued", "leased", "completed", "failed", "cancelled"); timeoutMs: integer; ttlSeconds: integer; updatedAt: string; workloadId: string }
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
  - `200` `application/json` — OK: object { attempts: integer; cancelledAt: string | null; completedAt: string | null; createdAt: string; deploymentId: string; environment: string; error: string | null; expiresAt: string; id: string; leaseExpiresAt: string | null; leaseOwner: string | null; maxAttempts: integer; name: string; payload: object; result: unknown | null; runAt: string; serviceId: string; status: enum("queued", "leased", "completed", "failed", "cancelled"); timeoutMs: integer; ttlSeconds: integer; updatedAt: string; workloadId: string }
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
  - `200` `application/json` — OK: object { attempts: integer; cancelledAt: string | null; completedAt: string | null; createdAt: string; deploymentId: string; environment: string; error: string | null; expiresAt: string; id: string; leaseExpiresAt: string | null; leaseOwner: string | null; maxAttempts: integer; name: string; payload: object; result: unknown | null; runAt: string; serviceId: string; status: enum("queued", "leased", "completed", "failed", "cancelled"); timeoutMs: integer; ttlSeconds: integer; updatedAt: string; workloadId: string }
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
  - `200` `application/json` — OK: object { attempts: integer; cancelledAt: string | null; completedAt: string | null; createdAt: string; deploymentId: string; environment: string; error: string | null; expiresAt: string; id: string; leaseExpiresAt: string | null; leaseOwner: string | null; maxAttempts: integer; name: string; payload: object; result: unknown | null; runAt: string; serviceId: string; status: enum("queued", "leased", "completed", "failed", "cancelled"); timeoutMs: integer; ttlSeconds: integer; updatedAt: string; workloadId: string }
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
  - `200` `application/json` — OK: object { accepted: integer; duplicates: integer; firstId: string | null; lastId: string | null; receivedAt: string }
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
  - `200` `application/json` — OK: object { generatedAt: string; lines: array<{ at: string; containerId: string; containerName: string; deploymentId: string | null; environment: string | null; fields: object; id: string; level: enum("debug", "info", "warn", "error"); message: string; receivedAt: string; serviceId: string | null; source: string; spanId: string | null; stream: enum("stdout", "stderr"); traceId: string | null; traceparent: string | null }>; nextCursor: string | null; retentionFrom: string; truncated: boolean }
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

### `GET /api/v1/logs/tail`

- Operation ID: `logs.tail`
- Summary: List runtimeLogTailEvents
- Description: Retrieve a list of runtimeLogTailEvents
- Auth: Bearer workload token
- Version header: `x-deployer-runtime-version: 1` required
- Parameters:
  - `X-Deployer-Runtime-Version` (header, required): string
  - `X-Request-Id` (header, optional): string
  - `X-Deployer-Timeout-Ms` (header, optional): string
  - `mode` (query, optional): enum("text", "structured", "json", "fields")
  - `level` (query, optional): enum("trace", "debug", "info", "warn", "error", "fatal")
  - `stream` (query, optional): enum("stdout", "stderr")
  - `text` (query, optional): string
  - `fields` (query, optional): string
  - `after` (query, optional): string
  - `since` (query, optional): string
  - `until` (query, optional): string
  - `tail` (query, optional): integer
  - `follow` (query, optional): boolean
  - `maxBuffer` (query, optional): integer
  - `?` (?, optional): unknown
- Request body: none
- Responses:
  - `200` `text/event-stream` — Event stream of runtime log tail events: `RuntimeLogTailStream`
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
  - `200` `application/json` — OK: object { features: array<enum("identity", "discovery", "config", "flags", "logs", "metrics", "health", "processes", "jobs", "schedules", "events", "storage", "usage", "database", "secrets", "auth", "access_log", "gateway", "network", "webhooks", "cdn", "sidecars")>; maxProtocolVersion: const 1; minProtocolVersion: const 1; protocolVersion: const 1 }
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
  - `200` `application/json` — OK: object { deploymentId: string; environment: string; environmentId: string; image: string | null; node: string; organizationId: string; projectId: string; release: string | null; replicas: integer | null; serviceId: string; startedAt: string | null }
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
  - `200` `application/json` — OK: object { aud?: const "deployer-runtime"; deploymentId: string; effectivePolicy?: { allowedFeatures: array<string>; allowedScopes: array<string>; deniedProcedures: array<string>; revision?: integer; scopeKind?: string; scopeRef?: string | null }; environment: string; environmentId?: string; exp?: integer; features?: array<enum("identity", "discovery", "config", "flags", "logs", "metrics", "health", "processes", "jobs", "schedules", "events", "storage", "usage", "database", "secrets", "auth", "access_log", "gateway", "network", "webhooks", "cdn", "sidecars")>; gen?: integer; jti?: string; node: string; nodes?: array<string>; organizationId?: string; projectId: string; protocolVersion: const 1; quota?: { fetchedAt?: string; leaseRetryAfterMs?: integer; maxConcurrency: integer; maxStreams: integer; mutationMax: integer; mutationWindowMs: integer; policyId?: string | null; requestMax: integer; requestWindowMs: integer; revision?: integer | null; scopeKind?: enum("organization", "project", "environment", "service", "workload") | null; scopeRef?: string | null; source: enum("runtime_defaults", "runtime_policy") }; scopes: array<string>; serviceId: string; workloadId: string }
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

### `GET /api/v1/metrics/collectors`

- Operation ID: `metrics.collectors.list`
- Summary: List runtimeMetricsCollectorss
- Description: Retrieve a list of runtimeMetricsCollectorss
- Auth: Bearer workload token
- Version header: `x-deployer-runtime-version: 1` required
- Parameters:
  - `X-Deployer-Runtime-Version` (header, required): string
  - `X-Request-Id` (header, optional): string
  - `X-Deployer-Timeout-Ms` (header, optional): string
- Request body: none
- Responses:
  - `200` `application/json` — OK: object { collectors: array<{ availability: enum("available", "unavailable", "refused", "not_checked"); dependency?: string | null; enabled: boolean; id: enum("metric-history", "kubernetes-logs", "kubernetes-metrics", "nomad-logs", "nomad-metrics"); kind: enum("history", "logs", "metrics"); lastRun?: { counts?: { failed?: integer; logs?: integer; pruned?: integer; rollups?: integer; samples?: integer; skipped?: integer }; dependency?: string | null; error?: string | null; finishedAt?: string | null; refusalReason?: string | null; startedAt: string; status: enum("succeeded", "partial", "failed", "skipped", "refused") } | null; manualPath?: string | null; provider: enum("runtime", "kubernetes", "nomad"); refusalReason?: string | null; state?: { checkpoint?: object | null; cursor?: object | null; lastError?: string | null; lastSuccessAt?: string | null; leaseExpiresAt?: string | null; leaseOwner?: string | null } }>; generatedAt: string }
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

### `POST /api/v1/metrics/collectors/{collectorId}/run`

- Operation ID: `metrics.collectors.run`
- Auth: Bearer workload token
- Version header: `x-deployer-runtime-version: 1` required
- Parameters:
  - `X-Deployer-Runtime-Version` (header, required): string
  - `X-Request-Id` (header, optional): string
  - `X-Deployer-Timeout-Ms` (header, optional): string
  - `collectorId` (path, required): enum("metric-history", "kubernetes-logs", "kubernetes-metrics", "nomad-logs", "nomad-metrics")
- Request body: optional
  - `application/json`: object { at?: string }
- Responses:
  - `200` `application/json` — OK: object { collector: { availability: enum("available", "unavailable", "refused", "not_checked"); dependency?: string | null; enabled: boolean; id: enum("metric-history", "kubernetes-logs", "kubernetes-metrics", "nomad-logs", "nomad-metrics"); kind: enum("history", "logs", "metrics"); lastRun?: { counts?: { failed?: integer; logs?: integer; pruned?: integer; rollups?: integer; samples?: integer; skipped?: integer }; dependency?: string | null; error?: string | null; finishedAt?: string | null; refusalReason?: string | null; startedAt: string; status: enum("succeeded", "partial", "failed", "skipped", "refused") } | null; manualPath?: string | null; provider: enum("runtime", "kubernetes", "nomad"); refusalReason?: string | null; state?: { checkpoint?: object | null; cursor?: object | null; lastError?: string | null; lastSuccessAt?: string | null; leaseExpiresAt?: string | null; leaseOwner?: string | null } }; run: { counts?: { failed?: integer; logs?: integer; pruned?: integer; rollups?: integer; samples?: integer; skipped?: integer }; dependency?: string | null; error?: string | null; finishedAt?: string | null; id: string | null; refusalReason?: string | null; startedAt: string; status: enum("succeeded", "partial", "failed", "skipped", "refused") } }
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

### `POST /api/v1/metrics/emit`

- Operation ID: `metrics.emit`
- Auth: Bearer workload token
- Version header: `x-deployer-runtime-version: 1` required
- Parameters:
  - `X-Deployer-Runtime-Version` (header, required): string
  - `X-Request-Id` (header, optional): string
  - `X-Deployer-Timeout-Ms` (header, optional): string
- Request body: required
  - `application/json`: object { idempotencyKey?: string; points: array<{ at?: string; kind: enum("gauge", "counter"); labels?: object; name: string; value: number }> }
- Responses:
  - `200` `application/json` — OK: object { accepted: integer; duplicates: integer; firstAt?: string; lastAt?: string; receivedAt: string; rejected?: integer; sampleIds?: array<string> }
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

### `GET /api/v1/metrics/scrape-config`

- Operation ID: `metrics.scrapeConfig.get`
- Summary: Get runtimeMetricScrapeConfig by id
- Description: Retrieve a specific runtimeMetricScrapeConfig by their id
- Auth: Bearer workload token
- Version header: `x-deployer-runtime-version: 1` required
- Parameters:
  - `X-Deployer-Runtime-Version` (header, required): string
  - `X-Request-Id` (header, optional): string
  - `X-Deployer-Timeout-Ms` (header, optional): string
- Request body: none
- Responses:
  - `200` `application/json` — OK: object { applied: boolean; authSecretConfigured: boolean; authSecretRefMasked: string | null; configured: boolean; enabled: boolean; intervalSeconds: integer; labels: object; path: string; port: integer; provider: { available: boolean; dependency?: string; manualPath?: string; reason?: string; status: enum("available", "unavailable", "refused", "not_checked") }; scheme: enum("http", "https"); source: enum("runtime-app", "none"); timeoutMs: integer; updatedAt: string | null; version: integer }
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

### `POST /api/v1/metrics/scrape-config`

- Operation ID: `metrics.scrapeConfig.set`
- Auth: Bearer workload token
- Version header: `x-deployer-runtime-version: 1` required
- Parameters:
  - `X-Deployer-Runtime-Version` (header, required): string
  - `X-Request-Id` (header, optional): string
  - `X-Deployer-Timeout-Ms` (header, optional): string
- Request body: required
  - `application/json`: object { authSecretRef?: string | null; enabled: boolean; expectedVersion?: integer; intervalSeconds: integer; labels?: object; path: string; port: integer; scheme: enum("http", "https"); timeoutMs: integer }
- Responses:
  - `200` `application/json` — OK: object { applied: boolean; authSecretConfigured: boolean; authSecretRefMasked: string | null; configured: boolean; enabled: boolean; intervalSeconds: integer; labels: object; path: string; port: integer; provider: { available: boolean; dependency?: string; manualPath?: string; reason?: string; status: enum("available", "unavailable", "refused", "not_checked") }; scheme: enum("http", "https"); source: enum("runtime-app", "none"); timeoutMs: integer; updatedAt: string | null; version: integer }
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

### `DELETE /api/v1/metrics/scrape-config`

- Operation ID: `metrics.scrapeConfig.delete`
- Auth: Bearer workload token
- Version header: `x-deployer-runtime-version: 1` required
- Parameters:
  - `X-Deployer-Runtime-Version` (header, required): string
  - `X-Request-Id` (header, optional): string
  - `X-Deployer-Timeout-Ms` (header, optional): string
- Request body: required
  - `application/json`: object
- Responses:
  - `200` `application/json` — OK: object { deleted: boolean }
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

### `GET /api/v1/metrics/stream`

- Operation ID: `metrics.stream`
- Summary: List runtimeMetricsStreamEvents
- Description: Retrieve a list of runtimeMetricsStreamEvents
- Auth: Bearer workload token
- Version header: `x-deployer-runtime-version: 1` required
- Parameters:
  - `X-Deployer-Runtime-Version` (header, required): string
  - `X-Request-Id` (header, optional): string
  - `X-Deployer-Timeout-Ms` (header, optional): string
  - `metric` (query, optional): string
  - `labels` (query, optional): string
  - `after` (query, optional): string
  - `tail` (query, optional): integer
  - `follow` (query, optional): boolean
  - `mode` (query, optional): enum("raw", "histogram")
  - `bucketSeconds` (query, optional): integer
  - `since` (query, optional): string
  - `until` (query, optional): string
  - `?` (?, optional): unknown
- Request body: none
- Responses:
  - `200` `text/event-stream` — Event stream of runtime metric stream events: `RuntimeMetricsStream`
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

### `POST /api/v1/network/hostnames`

- Operation ID: `network.hostnames.add`
- Auth: Bearer workload token
- Version header: `x-deployer-runtime-version: 1` required
- Parameters:
  - `X-Deployer-Runtime-Version` (header, required): string
  - `X-Request-Id` (header, optional): string
  - `X-Deployer-Timeout-Ms` (header, optional): string
- Request body: required
  - `application/json`: object { host: string; pathPrefix?: string; scheme?: enum("https", "http") }
- Responses:
  - `200` `application/json` — OK: object { instructions: string; recordName: string; recordValue: string; request: { createdAt: string; host: string; id: string; pathPrefix: string; routing: { provider: string | null; ref: string | null; refusal: { code: string; dependency: string; manualPath: string; message: string } | null; status: enum("unrouted", "routing_refused", "routed", "removed") }; scheme: enum("https", "http"); status: enum("pending_verification", "verified", "verified_unrouted", "failed", "refused", "removed"); updatedAt: string; verification: { lastCheckedAt: string | null; method: const "txt_record"; recordName: string; recordValue: string | null; verifiedAt: string | null } }; routingDependency: string; routingManualPath: string }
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

### `DELETE /api/v1/network/hostnames/{requestId}`

- Operation ID: `network.hostnames.remove`
- Auth: Bearer workload token
- Version header: `x-deployer-runtime-version: 1` required
- Parameters:
  - `X-Deployer-Runtime-Version` (header, required): string
  - `X-Request-Id` (header, optional): string
  - `X-Deployer-Timeout-Ms` (header, optional): string
  - `requestId` (path, required): string
- Request body: none
- Responses:
  - `200` `application/json` — OK: object { removed: const true }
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

### `POST /api/v1/network/hostnames/{requestId}/verify`

- Operation ID: `network.hostnames.verify`
- Auth: Bearer workload token
- Version header: `x-deployer-runtime-version: 1` required
- Parameters:
  - `X-Deployer-Runtime-Version` (header, required): string
  - `X-Request-Id` (header, optional): string
  - `X-Deployer-Timeout-Ms` (header, optional): string
  - `requestId` (path, required): string
- Request body: none
- Responses:
  - `200` `application/json` — OK: object { request: { createdAt: string; host: string; id: string; pathPrefix: string; routing: { provider: string | null; ref: string | null; refusal: { code: string; dependency: string; manualPath: string; message: string } | null; status: enum("unrouted", "routing_refused", "routed", "removed") }; scheme: enum("https", "http"); status: enum("pending_verification", "verified", "verified_unrouted", "failed", "refused", "removed"); updatedAt: string; verification: { lastCheckedAt: string | null; method: const "txt_record"; recordName: string; recordValue: string | null; verifiedAt: string | null } }; verification: { checkedAt: string; ok: boolean; reason: string | null; recordName: string; recordValue: string | null } }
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

### `GET /api/v1/network/ports`

- Operation ID: `network.ports.list`
- Summary: List runtimeAppPortsLists
- Description: Retrieve a list of runtimeAppPortsLists
- Auth: Bearer workload token
- Version header: `x-deployer-runtime-version: 1` required
- Parameters:
  - `X-Deployer-Runtime-Version` (header, required): string
  - `X-Request-Id` (header, optional): string
  - `X-Deployer-Timeout-Ms` (header, optional): string
- Request body: none
- Responses:
  - `200` `application/json` — OK: object { deploymentId: string; environment: string; generatedAt: string; publications: array<{ createdAt: string; expiresAt: string | null; id: string; ingress: { provider: string | null; routeId: string | null; routeName: string | null }; leaseId: string; processId: string | null; protocol: enum("tcp", "udp"); publicHost: string; publicPort: integer; publicUrl: string | null; refusal: { code: string; dependency: string; manualPath: string; message: string } | null; releasedAt: string | null; sidecarId: string | null; status: enum("allocated", "exposed", "refused", "released", "expired"); targetPort: integer; updatedAt: string }>; quota: { active: integer; maxActive: integer }; serviceId: string }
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

### `POST /api/v1/network/ports`

- Operation ID: `network.ports.allocate`
- Auth: Bearer workload token
- Version header: `x-deployer-runtime-version: 1` required
- Parameters:
  - `X-Deployer-Runtime-Version` (header, required): string
  - `X-Request-Id` (header, optional): string
  - `X-Deployer-Timeout-Ms` (header, optional): string
- Request body: required
  - `application/json`: object { processId?: string; protocol?: enum("tcp", "udp"); publicHost?: string; sidecarId?: string; targetPort: integer; ttlSeconds?: integer }
- Responses:
  - `200` `application/json` — OK: object { createdAt: string; expiresAt: string | null; id: string; ingress: { provider: string | null; routeId: string | null; routeName: string | null }; leaseId: string; processId: string | null; protocol: enum("tcp", "udp"); publicHost: string; publicPort: integer; publicUrl: string | null; refusal: { code: string; dependency: string; manualPath: string; message: string } | null; releasedAt: string | null; sidecarId: string | null; status: enum("allocated", "exposed", "refused", "released", "expired"); targetPort: integer; updatedAt: string }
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

### `POST /api/v1/network/ports/{publicationId}/expose`

- Operation ID: `network.ports.expose`
- Auth: Bearer workload token
- Version header: `x-deployer-runtime-version: 1` required
- Parameters:
  - `X-Deployer-Runtime-Version` (header, required): string
  - `X-Request-Id` (header, optional): string
  - `X-Deployer-Timeout-Ms` (header, optional): string
  - `publicationId` (path, required): string
- Request body: optional
  - `application/json`: object { publicHost?: string }
- Responses:
  - `200` `application/json` — OK: object { createdAt: string; expiresAt: string | null; id: string; ingress: { provider: string | null; routeId: string | null; routeName: string | null }; leaseId: string; processId: string | null; protocol: enum("tcp", "udp"); publicHost: string; publicPort: integer; publicUrl: string | null; refusal: { code: string; dependency: string; manualPath: string; message: string } | null; releasedAt: string | null; sidecarId: string | null; status: enum("allocated", "exposed", "refused", "released", "expired"); targetPort: integer; updatedAt: string }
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

### `POST /api/v1/network/ports/{publicationId}/release`

- Operation ID: `network.ports.release`
- Auth: Bearer workload token
- Version header: `x-deployer-runtime-version: 1` required
- Parameters:
  - `X-Deployer-Runtime-Version` (header, required): string
  - `X-Request-Id` (header, optional): string
  - `X-Deployer-Timeout-Ms` (header, optional): string
  - `publicationId` (path, required): string
- Request body: none
- Responses:
  - `200` `application/json` — OK: object { createdAt: string; expiresAt: string | null; id: string; ingress: { provider: string | null; routeId: string | null; routeName: string | null }; leaseId: string; processId: string | null; protocol: enum("tcp", "udp"); publicHost: string; publicPort: integer; publicUrl: string | null; refusal: { code: string; dependency: string; manualPath: string; message: string } | null; releasedAt: string | null; sidecarId: string | null; status: enum("allocated", "exposed", "refused", "released", "expired"); targetPort: integer; updatedAt: string }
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

### `GET /api/v1/network/urls`

- Operation ID: `network.urls.list`
- Summary: List runtimeAppUrlss
- Description: Retrieve a list of runtimeAppUrlss
- Auth: Bearer workload token
- Version header: `x-deployer-runtime-version: 1` required
- Parameters:
  - `X-Deployer-Runtime-Version` (header, required): string
  - `X-Request-Id` (header, optional): string
  - `X-Deployer-Timeout-Ms` (header, optional): string
- Request body: none
- Responses:
  - `200` `application/json` — OK: object { deploymentId: string; environment: string; generatedAt: string; organizationId: string; serviceId: string; sources: array<{ dependency: string | null; manualPath: string | null; reason: string | null; source: enum("ingress", "domains", "tls", "bindings"); status: enum("available", "empty", "unavailable") }>; urls: array<{ host: string; id: string; lane: string | null; ownership: { hostnameRequestId: string | null; mappingId: string | null; projectDomainId: string | null; routeId: string | null }; path: string; scheme: enum("https", "http"); source: enum("ingress_route", "service_domain_mapping", "external_url"); status: enum("active", "pending", "disabled", "unknown"); targetPort: integer | null; tls: { enabled: boolean; issuer: string | null; lastCheckedAt: string | null; notAfter: string | null; notBefore: string | null; provider: string | null; reason: string | null; sans: array<string>; source: enum("assignment", "domain_probe", "route", "none", "unknown"); status: enum("valid", "expiring", "expired", "missing", "pending", "unknown") }; url: string; verification: { checkedAt: string | null; method: string | null; reason: string | null; status: enum("verified", "pending", "unverified", "unknown"); verifiedAt: string | null }; visibility: enum("public", "private", "unknown") }> }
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
  - `200` `application/json` — OK: object { deploymentId: string; environment: string; generatedAt: string; processes: array<{ command: array<string>; containerId: string | null; createdAt: string; deploymentId: string; diskBytes: integer; environment: string; exitCode: integer | null; expiresAt: string | null; health?: { checkedAt: string | null; reason: string | null; source: enum("engine", "none"); status: enum("healthy", "unhealthy", "unknown") }; id: string; image: string; imageDigest: string; lastError: string | null; logConfig: { driver: const "json-file"; maxFile: integer; maxSize: string }; memoryBytes: integer; name: string; nanoCpus: integer; nodeId: string; ownershipLabels: object; pidsLimit: integer; restartCount: integer; serviceId: string; status: enum("starting", "running", "stopped", "failed"); stoppedAt: string | null; updatedAt: string; workloadId: string }>; quota: { createRateLimitPerMinute: integer; execEnabled: boolean; execRequiresApproval: boolean; killSwitch: boolean; maxChildren: integer }; serviceId: string }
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
  - `200` `application/json` — OK: object { command: array<string>; containerId: string | null; createdAt: string; deploymentId: string; diskBytes: integer; environment: string; exitCode: integer | null; expiresAt: string | null; health?: { checkedAt: string | null; reason: string | null; source: enum("engine", "none"); status: enum("healthy", "unhealthy", "unknown") }; id: string; image: string; imageDigest: string; lastError: string | null; logConfig: { driver: const "json-file"; maxFile: integer; maxSize: string }; memoryBytes: integer; name: string; nanoCpus: integer; nodeId: string; ownershipLabels: object; pidsLimit: integer; restartCount: integer; serviceId: string; status: enum("starting", "running", "stopped", "failed"); stoppedAt: string | null; updatedAt: string; workloadId: string }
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
  - `200` `application/json` — OK: object { auditId: string | null; commandDigest: string; durationMs: integer; execId: string; executedAt: string; exitCode: integer; output: string; outputTruncated: boolean; processId: string; timedOut: boolean }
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

### `GET /api/v1/processes/policy`

- Operation ID: `processes.policy.get`
- Summary: List runtimeProcessPolicys
- Description: Retrieve a list of runtimeProcessPolicys
- Auth: Bearer workload token
- Version header: `x-deployer-runtime-version: 1` required
- Parameters:
  - `X-Deployer-Runtime-Version` (header, required): string
  - `X-Request-Id` (header, optional): string
  - `X-Deployer-Timeout-Ms` (header, optional): string
- Request body: none
- Responses:
  - `200` `application/json` — OK: object { capabilitiesAdd: array<string>; capabilitiesDrop: array<string>; createRateLimitPerMinute: integer; execEnabled: boolean; execRequiresApproval: boolean; killSwitch: boolean; maxChildren: integer; maxCpuNano: integer; maxMemoryBytes: integer; noNewPrivileges: boolean; privileged: boolean; readonlyRootfs: boolean; revision: integer; runAsGid: integer; runAsUid: integer; seccompProfile: enum("RuntimeDefault"); taskCommandAllowlist: array<string> | null }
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

### `POST /api/v1/processes/policy`

- Operation ID: `processes.policy.update`
- Auth: Bearer workload token
- Version header: `x-deployer-runtime-version: 1` required
- Parameters:
  - `X-Deployer-Runtime-Version` (header, required): string
  - `X-Request-Id` (header, optional): string
  - `X-Deployer-Timeout-Ms` (header, optional): string
- Request body: required
  - `application/json`: object { capabilitiesAdd?: array<string>; capabilitiesDrop?: array<string>; createRateLimitPerMinute?: integer; execEnabled?: boolean; execRequiresApproval?: boolean; killSwitch?: boolean; maxChildren?: integer; maxCpuNano?: integer; maxMemoryBytes?: integer; noNewPrivileges?: boolean; privileged?: boolean; readonlyRootfs?: boolean; revision?: integer; runAsGid?: integer; runAsUid?: integer; seccompProfile?: string; taskCommandAllowlist?: array<string> | null }
- Responses:
  - `200` `application/json` — OK: object { capabilitiesAdd: array<string>; capabilitiesDrop: array<string>; createRateLimitPerMinute: integer; execEnabled: boolean; execRequiresApproval: boolean; killSwitch: boolean; maxChildren: integer; maxCpuNano: integer; maxMemoryBytes: integer; noNewPrivileges: boolean; privileged: boolean; readonlyRootfs: boolean; revision: integer; runAsGid: integer; runAsUid: integer; seccompProfile: enum("RuntimeDefault"); taskCommandAllowlist: array<string> | null }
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
  - `200` `application/json` — OK: object { commandDigest: string; createdAt: string; deploymentId: string; environment: string; error: string | null; exitCode: integer | null; expiresAt: string | null; finishedAt: string | null; image: string; imageDigest: string; maxOutputBytes: integer; output: string; outputTruncated: boolean; serviceId: string; startedAt: string | null; status: enum("pending", "running", "succeeded", "failed", "timed_out", "cancelled"); taskId: string; timedOut: boolean; timeoutMs: integer; ttlSeconds: integer }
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
  - `200` `application/json` — OK: object { commandDigest: string; createdAt: string; deploymentId: string; environment: string; error: string | null; exitCode: integer | null; expiresAt: string | null; finishedAt: string | null; image: string; imageDigest: string; maxOutputBytes: integer; output: string; outputTruncated: boolean; serviceId: string; startedAt: string | null; status: enum("pending", "running", "succeeded", "failed", "timed_out", "cancelled"); taskId: string; timedOut: boolean; timeoutMs: integer; ttlSeconds: integer }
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
  - `200` `application/json` — OK: object { command: array<string>; containerId: string | null; createdAt: string; deploymentId: string; diskBytes: integer; environment: string; exitCode: integer | null; expiresAt: string | null; health?: { checkedAt: string | null; reason: string | null; source: enum("engine", "none"); status: enum("healthy", "unhealthy", "unknown") }; id: string; image: string; imageDigest: string; lastError: string | null; logConfig: { driver: const "json-file"; maxFile: integer; maxSize: string }; memoryBytes: integer; name: string; nanoCpus: integer; nodeId: string; ownershipLabels: object; pidsLimit: integer; restartCount: integer; serviceId: string; status: enum("starting", "running", "stopped", "failed"); stoppedAt: string | null; updatedAt: string; workloadId: string }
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
  - `200` `application/json` — OK: object { command: array<string>; containerId: string | null; createdAt: string; deploymentId: string; diskBytes: integer; environment: string; exitCode: integer | null; expiresAt: string | null; health?: { checkedAt: string | null; reason: string | null; source: enum("engine", "none"); status: enum("healthy", "unhealthy", "unknown") }; id: string; image: string; imageDigest: string; lastError: string | null; logConfig: { driver: const "json-file"; maxFile: integer; maxSize: string }; memoryBytes: integer; name: string; nanoCpus: integer; nodeId: string; ownershipLabels: object; pidsLimit: integer; restartCount: integer; serviceId: string; status: enum("starting", "running", "stopped", "failed"); stoppedAt: string | null; updatedAt: string; workloadId: string }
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

### `POST /api/v1/processes/{processId}/signal`

- Operation ID: `processes.signal`
- Auth: Bearer workload token
- Version header: `x-deployer-runtime-version: 1` required
- Parameters:
  - `X-Deployer-Runtime-Version` (header, required): string
  - `X-Request-Id` (header, optional): string
  - `X-Deployer-Timeout-Ms` (header, optional): string
  - `processId` (path, required): string
- Request body: required
  - `application/json`: object { signal: enum("SIGTERM", "SIGKILL", "SIGHUP", "SIGINT", "SIGUSR1", "SIGUSR2", "SIGSTOP", "SIGCONT") }
- Responses:
  - `200` `application/json` — OK: object { command: array<string>; containerId: string | null; createdAt: string; deploymentId: string; diskBytes: integer; environment: string; exitCode: integer | null; expiresAt: string | null; health?: { checkedAt: string | null; reason: string | null; source: enum("engine", "none"); status: enum("healthy", "unhealthy", "unknown") }; id: string; image: string; imageDigest: string; lastError: string | null; logConfig: { driver: const "json-file"; maxFile: integer; maxSize: string }; memoryBytes: integer; name: string; nanoCpus: integer; nodeId: string; ownershipLabels: object; pidsLimit: integer; restartCount: integer; serviceId: string; status: enum("starting", "running", "stopped", "failed"); stoppedAt: string | null; updatedAt: string; workloadId: string }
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

### `POST /api/v1/processes/{processId}/start`

- Operation ID: `processes.start`
- Auth: Bearer workload token
- Version header: `x-deployer-runtime-version: 1` required
- Parameters:
  - `X-Deployer-Runtime-Version` (header, required): string
  - `X-Request-Id` (header, optional): string
  - `X-Deployer-Timeout-Ms` (header, optional): string
  - `processId` (path, required): string
- Request body: none
- Responses:
  - `200` `application/json` — OK: object { command: array<string>; containerId: string | null; createdAt: string; deploymentId: string; diskBytes: integer; environment: string; exitCode: integer | null; expiresAt: string | null; health?: { checkedAt: string | null; reason: string | null; source: enum("engine", "none"); status: enum("healthy", "unhealthy", "unknown") }; id: string; image: string; imageDigest: string; lastError: string | null; logConfig: { driver: const "json-file"; maxFile: integer; maxSize: string }; memoryBytes: integer; name: string; nanoCpus: integer; nodeId: string; ownershipLabels: object; pidsLimit: integer; restartCount: integer; serviceId: string; status: enum("starting", "running", "stopped", "failed"); stoppedAt: string | null; updatedAt: string; workloadId: string }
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
  - `200` `application/json` — OK: object { command: array<string>; containerId: string | null; createdAt: string; deploymentId: string; diskBytes: integer; environment: string; exitCode: integer | null; expiresAt: string | null; health?: { checkedAt: string | null; reason: string | null; source: enum("engine", "none"); status: enum("healthy", "unhealthy", "unknown") }; id: string; image: string; imageDigest: string; lastError: string | null; logConfig: { driver: const "json-file"; maxFile: integer; maxSize: string }; memoryBytes: integer; name: string; nanoCpus: integer; nodeId: string; ownershipLabels: object; pidsLimit: integer; restartCount: integer; serviceId: string; status: enum("starting", "running", "stopped", "failed"); stoppedAt: string | null; updatedAt: string; workloadId: string }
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
  - `200` `application/json` — OK: object { deploymentId: string; environment: string; generatedAt: string; schedules: array<{ command: array<string>; createdAt: string; deploymentId: string; description: string | null; enabled: boolean; environment: string; expression: string; id: string; kind: enum("cron", "interval"); lastRunAt: string | null; name: string; nextRunAt: string | null; overlap: enum("skip", "allow", "replace"); pausedAt: string | null; placement: enum("docker", "kubernetes", "nomad"); rowVersion: integer; runCount: integer; serviceId: string; timezone: string | null; updatedAt: string; workloadId: string }>; serviceId: string }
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
  - `200` `application/json` — OK: object { command: array<string>; createdAt: string; deploymentId: string; description: string | null; enabled: boolean; environment: string; expression: string; id: string; kind: enum("cron", "interval"); lastRunAt: string | null; name: string; nextRunAt: string | null; overlap: enum("skip", "allow", "replace"); pausedAt: string | null; placement: enum("docker", "kubernetes", "nomad"); rowVersion: integer; runCount: integer; serviceId: string; timezone: string | null; updatedAt: string; workloadId: string }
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
  - `200` `application/json` — OK: object { command: array<string>; createdAt: string; deploymentId: string; description: string | null; enabled: boolean; environment: string; expression: string; id: string; kind: enum("cron", "interval"); lastRunAt: string | null; name: string; nextRunAt: string | null; overlap: enum("skip", "allow", "replace"); pausedAt: string | null; placement: enum("docker", "kubernetes", "nomad"); rowVersion: integer; runCount: integer; serviceId: string; timezone: string | null; updatedAt: string; workloadId: string }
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
  - `200` `application/json` — OK: object { command: array<string>; createdAt: string; deploymentId: string; description: string | null; enabled: boolean; environment: string; expression: string; id: string; kind: enum("cron", "interval"); lastRunAt: string | null; name: string; nextRunAt: string | null; overlap: enum("skip", "allow", "replace"); pausedAt: string | null; placement: enum("docker", "kubernetes", "nomad"); rowVersion: integer; runCount: integer; serviceId: string; timezone: string | null; updatedAt: string; workloadId: string }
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
  - `200` `application/json` — OK: object { command: array<string>; createdAt: string; deploymentId: string; description: string | null; enabled: boolean; environment: string; expression: string; id: string; kind: enum("cron", "interval"); lastRunAt: string | null; name: string; nextRunAt: string | null; overlap: enum("skip", "allow", "replace"); pausedAt: string | null; placement: enum("docker", "kubernetes", "nomad"); rowVersion: integer; runCount: integer; serviceId: string; timezone: string | null; updatedAt: string; workloadId: string }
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
  - `200` `application/json` — OK: object { command: array<string>; createdAt: string; deploymentId: string; description: string | null; enabled: boolean; environment: string; expression: string; id: string; kind: enum("cron", "interval"); lastRunAt: string | null; name: string; nextRunAt: string | null; overlap: enum("skip", "allow", "replace"); pausedAt: string | null; placement: enum("docker", "kubernetes", "nomad"); rowVersion: integer; runCount: integer; serviceId: string; timezone: string | null; updatedAt: string; workloadId: string }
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
  - `200` `application/json` — OK: object { actorId: string | null; actorType: enum("workload", "scheduler"); createdAt: string; deploymentId: string; environment: string; error: string | null; finishedAt: string | null; id: string; jobId: string | null; scheduleId: string; scheduledFor: string | null; serviceId: string; startedAt: string | null; status: enum("enqueued", "succeeded", "failed", "skipped"); trigger: enum("manual", "schedule"); updatedAt: string }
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
  - `200` `application/json` — OK: object { generatedAt: string; nextCursor: string | null; runs: array<{ actorId: string | null; actorType: enum("workload", "scheduler"); createdAt: string; deploymentId: string; environment: string; error: string | null; finishedAt: string | null; id: string; jobId: string | null; scheduleId: string; scheduledFor: string | null; serviceId: string; startedAt: string | null; status: enum("enqueued", "succeeded", "failed", "skipped"); trigger: enum("manual", "schedule"); updatedAt: string }>; scheduleId: string; truncated: boolean }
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
  - `200` `application/json` — OK: object { actorId: string | null; actorType: enum("workload", "scheduler"); createdAt: string; deploymentId: string; environment: string; error: string | null; finishedAt: string | null; id: string; jobId: string | null; scheduleId: string; scheduledFor: string | null; serviceId: string; startedAt: string | null; status: enum("enqueued", "succeeded", "failed", "skipped"); trigger: enum("manual", "schedule"); updatedAt: string }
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
  - `200` `application/json` — OK: object { command: array<string>; createdAt: string; deploymentId: string; description: string | null; enabled: boolean; environment: string; expression: string; id: string; kind: enum("cron", "interval"); lastRunAt: string | null; name: string; nextRunAt: string | null; overlap: enum("skip", "allow", "replace"); pausedAt: string | null; placement: enum("docker", "kubernetes", "nomad"); rowVersion: integer; runCount: integer; serviceId: string; timezone: string | null; updatedAt: string; workloadId: string }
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

### `GET /api/v1/secret-bindings`

- Operation ID: `secretBindings.list`
- Summary: List runtimeSecretBindingsLists
- Description: Retrieve a list of runtimeSecretBindingsLists
- Auth: Bearer workload token
- Version header: `x-deployer-runtime-version: 1` required
- Parameters:
  - `X-Deployer-Runtime-Version` (header, required): string
  - `X-Request-Id` (header, optional): string
  - `X-Deployer-Timeout-Ms` (header, optional): string
  - `limit` (query, optional): integer
  - `cursor` (query, optional): string
  - `status` (query, optional): enum("active", "revoked", "expired")
- Request body: none
- Responses:
  - `200` `application/json` — OK: object { bindings: array<{ createdAt: string; createdBy: string | null; deploymentId: string | null; environment: string | null; environmentId: string | null; expiresAt: string | null; grantId: string | null; id: string; organizationId: string; pinnedVersion: integer | null; platformSecretId: string; platformSecretKey: string; projectId: string | null; revision: integer; rotatedAt: string | null; serviceId: string; status: enum("active", "revoked", "expired"); updatedAt: string; versionMode: enum("pinned", "latest"); workloadId: string | null }>; generatedAt: string; nextCursor: string | null }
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

### `POST /api/v1/secret-bindings/resolve`

- Operation ID: `secretBindings.resolve`
- Auth: Bearer workload token
- Version header: `x-deployer-runtime-version: 1` required
- Parameters:
  - `X-Deployer-Runtime-Version` (header, required): string
  - `X-Request-Id` (header, optional): string
  - `X-Deployer-Timeout-Ms` (header, optional): string
- Request body: required
  - `application/json`: object { bindingId?: string; ref?: string; stepUpProof: string }
- Responses:
  - `200` `application/json` — OK: object { bindingId: string; lease: { action: enum("read", "rotate"); expiresAt: string; id: string; issuedAt: string; revokedAt: string | null; status: enum("active", "used", "expired", "revoked", "failed"); usedAt: string | null }; platformSecretId: string; platformSecretKey: string; ref: string; resolvedAt: string; secretKind: enum("string", "secret", "file"); value: string; version: integer; versionId: string }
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
  - `200` `application/json` — OK: object { deploymentId: string; environment: string; generatedAt: string; secrets: array<{ isSecret: boolean; key: string; kind: enum("environment_variable", "secret_reference", "external_provider", "platform_secret", "app_owned"); name: string | null; readable: boolean; ref: string; refusal: { code: string; dependency: string | null; manualPath: string | null; reason: string } | null; rotatable: boolean; rotatedAt: string | null; scope: enum("service", "environment", "project_secret"); secretVersion: integer | null; updatedAt: string }>; serviceId: string }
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

### `POST /api/v1/secrets/bind`

- Operation ID: `secrets.bind`
- Auth: Bearer workload token
- Version header: `x-deployer-runtime-version: 1` required
- Parameters:
  - `X-Deployer-Runtime-Version` (header, required): string
  - `X-Request-Id` (header, optional): string
  - `X-Deployer-Timeout-Ms` (header, optional): string
- Request body: required
  - `application/json`: object { bindingName?: string; expiresSeconds?: integer; name: string; stepUpProof?: string }
- Responses:
  - `200` `application/json` — OK: object { binding: { bindingId: string; bindingName: string; expiresAt: string | null; lease: { action: enum("read", "rotate"); expiresAt: string; id: string; issuedAt: string; revokedAt: string | null; status: enum("active", "used", "expired", "revoked", "failed"); usedAt: string | null }; name: string; ref: string; secretVersion: integer; status: enum("active", "revoked", "expired") } }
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
  - `200` `application/json` — OK: object { kind: enum("environment_variable", "secret_reference", "external_provider", "platform_secret", "app_owned"); lease: { action: enum("read", "rotate"); expiresAt: string; id: string; issuedAt: string; revokedAt: string | null; status: enum("active", "used", "expired", "revoked", "failed"); usedAt: string | null }; ref: string; revealedAt: string; value: string }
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

### `POST /api/v1/secrets/revoke`

- Operation ID: `secrets.revoke`
- Auth: Bearer workload token
- Version header: `x-deployer-runtime-version: 1` required
- Parameters:
  - `X-Deployer-Runtime-Version` (header, required): string
  - `X-Request-Id` (header, optional): string
  - `X-Deployer-Timeout-Ms` (header, optional): string
- Request body: required
  - `application/json`: object { bindingId?: string; name: string; reason?: string }
- Responses:
  - `200` `application/json` — OK: object { ref: string; revoked: const true; revokedBindingIds: array<string>; revokedLeaseIds: array<string> }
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
  - `200` `application/json` — OK: object { kind: enum("environment_variable", "secret_reference", "external_provider", "platform_secret", "app_owned"); lease: { action: enum("read", "rotate"); expiresAt: string; id: string; issuedAt: string; revokedAt: string | null; status: enum("active", "used", "expired", "revoked", "failed"); usedAt: string | null }; ref: string; revokedLeaseIds: array<string>; rotated: const true; rotatedAt: string; secretVersion: integer }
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

### `POST /api/v1/secrets/step-up`

- Operation ID: `stepUp.issue`
- Auth: Bearer workload token
- Version header: `x-deployer-runtime-version: 1` required
- Parameters:
  - `X-Deployer-Runtime-Version` (header, required): string
  - `X-Request-Id` (header, optional): string
  - `X-Deployer-Timeout-Ms` (header, optional): string
- Request body: required
  - `application/json`: object { action: enum("secret.resolve", "secret.bind", "secret.reveal", "secret.write"); resourceRef: string }
- Responses:
  - `200` `application/json` — OK: object { action: enum("secret.resolve", "secret.bind", "secret.reveal", "secret.write"); expiresAt: string; issuedAt: string; nonce: string; proof: string; proofId: string; resourceRef: string }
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

### `POST /api/v1/secrets/write`

- Operation ID: `secrets.write`
- Auth: Bearer workload token
- Version header: `x-deployer-runtime-version: 1` required
- Parameters:
  - `X-Deployer-Runtime-Version` (header, required): string
  - `X-Request-Id` (header, optional): string
  - `X-Deployer-Timeout-Ms` (header, optional): string
- Request body: required
  - `application/json`: object { expectedVersion?: integer; name: string; stepUpProof?: string; value: string }
- Responses:
  - `200` `application/json` — OK: object { createdAt: string; name: string; ref: string; rotatedAt: string | null; sizeBytes: integer; status: const "active"; version: integer }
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

### `GET /api/v1/sidecars`

- Operation ID: `sidecars.list`
- Summary: List runtimeSidecarsLists
- Description: Retrieve a list of runtimeSidecarsLists
- Auth: Bearer workload token
- Version header: `x-deployer-runtime-version: 1` required
- Parameters:
  - `X-Deployer-Runtime-Version` (header, required): string
  - `X-Request-Id` (header, optional): string
  - `X-Deployer-Timeout-Ms` (header, optional): string
- Request body: none
- Responses:
  - `200` `application/json` — OK: object { deploymentId: string; environment: string; generatedAt: string; quota: { active: integer; maxSidecars: integer }; serviceId: string; sidecars: array<{ command: array<string>; containerId: string | null; createdAt: string; deploymentId: string; diskBytes: integer; environment: string; exitCode: integer | null; expiresAt: string | null; health?: { reason: string | null; source: enum("engine", "none"); status: enum("healthy", "unhealthy", "unknown") } | null; id: string; image: string; imageDigest: string; lastError: string | null; memoryBytes: integer; name: string; nanoCpus: integer; nodeId: string; ownershipLabels: object; parentProcessId: string | null; pidsLimit: integer; removedAt: string | null; restartCount: integer; serviceId: string; spec: { env?: object; envRefs?: array<{ name: string; secretRef: string }>; hardening?: { capabilitiesAdd?: array<string>; capabilitiesDrop?: array<string>; noNewPrivileges?: boolean; privileged?: boolean; readonlyRootfs?: boolean; runAsGid?: integer; runAsUid?: integer; seccompProfile?: string }; ports?: array<{ port: integer; protocol: enum("tcp", "udp") }>; readiness?: { failureThreshold?: integer; httpGet?: { path: string; port: integer }; initialDelaySeconds?: integer; tcpSocket?: { port: integer }; timeoutSeconds?: integer }; resources?: { diskBytes?: integer; memoryBytes?: integer; nanoCpus?: integer; pidsLimit?: integer }; restartPolicy: enum("no", "on_failure", "always"); ttlSeconds: integer; volumes?: array<{ mountPath: string; name: string; sizeBytes?: integer }> }; status: enum("starting", "running", "stopped", "failed", "removed"); stoppedAt: string | null; updatedAt: string; workloadId: string }> }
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

### `POST /api/v1/sidecars`

- Operation ID: `sidecars.create`
- Auth: Bearer workload token
- Version header: `x-deployer-runtime-version: 1` required
- Parameters:
  - `X-Deployer-Runtime-Version` (header, required): string
  - `X-Request-Id` (header, optional): string
  - `X-Deployer-Timeout-Ms` (header, optional): string
- Request body: required
  - `application/json`: object { command: array<string>; env?: object; envRefProofs?: object; envRefs?: array<{ name: string; secretRef: string }>; hardening?: { capabilitiesAdd?: array<string>; capabilitiesDrop?: array<string>; noNewPrivileges?: boolean; privileged?: boolean; readonlyRootfs?: boolean; runAsGid?: integer; runAsUid?: integer; seccompProfile?: string }; image: string; name?: string; parentProcessId?: string; ports?: array<{ port: integer; protocol: enum("tcp", "udp") }>; readiness?: { failureThreshold?: integer; httpGet?: { path: string; port: integer }; initialDelaySeconds?: integer; tcpSocket?: { port: integer }; timeoutSeconds?: integer }; resources?: { diskBytes?: integer; memoryBytes?: integer; nanoCpus?: integer; pidsLimit?: integer }; restartPolicy?: enum("no", "on_failure", "always"); ttlSeconds?: integer; volumes?: array<{ mountPath: string; name: string; sizeBytes?: integer }> }
- Responses:
  - `200` `application/json` — OK: object { command: array<string>; containerId: string | null; createdAt: string; deploymentId: string; diskBytes: integer; environment: string; exitCode: integer | null; expiresAt: string | null; health?: { reason: string | null; source: enum("engine", "none"); status: enum("healthy", "unhealthy", "unknown") } | null; id: string; image: string; imageDigest: string; lastError: string | null; memoryBytes: integer; name: string; nanoCpus: integer; nodeId: string; ownershipLabels: object; parentProcessId: string | null; pidsLimit: integer; removedAt: string | null; restartCount: integer; serviceId: string; spec: { env?: object; envRefs?: array<{ name: string; secretRef: string }>; hardening?: { capabilitiesAdd?: array<string>; capabilitiesDrop?: array<string>; noNewPrivileges?: boolean; privileged?: boolean; readonlyRootfs?: boolean; runAsGid?: integer; runAsUid?: integer; seccompProfile?: string }; ports?: array<{ port: integer; protocol: enum("tcp", "udp") }>; readiness?: { failureThreshold?: integer; httpGet?: { path: string; port: integer }; initialDelaySeconds?: integer; tcpSocket?: { port: integer }; timeoutSeconds?: integer }; resources?: { diskBytes?: integer; memoryBytes?: integer; nanoCpus?: integer; pidsLimit?: integer }; restartPolicy: enum("no", "on_failure", "always"); ttlSeconds: integer; volumes?: array<{ mountPath: string; name: string; sizeBytes?: integer }> }; status: enum("starting", "running", "stopped", "failed", "removed"); stoppedAt: string | null; updatedAt: string; workloadId: string }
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

### `GET /api/v1/sidecars/{sidecarId}`

- Operation ID: `sidecars.get`
- Summary: List runtimeSidecars
- Description: Retrieve a list of runtimeSidecars
- Auth: Bearer workload token
- Version header: `x-deployer-runtime-version: 1` required
- Parameters:
  - `X-Deployer-Runtime-Version` (header, required): string
  - `X-Request-Id` (header, optional): string
  - `X-Deployer-Timeout-Ms` (header, optional): string
  - `sidecarId` (path, required): string
- Request body: none
- Responses:
  - `200` `application/json` — OK: object { command: array<string>; containerId: string | null; createdAt: string; deploymentId: string; diskBytes: integer; environment: string; exitCode: integer | null; expiresAt: string | null; health?: { reason: string | null; source: enum("engine", "none"); status: enum("healthy", "unhealthy", "unknown") } | null; id: string; image: string; imageDigest: string; lastError: string | null; memoryBytes: integer; name: string; nanoCpus: integer; nodeId: string; ownershipLabels: object; parentProcessId: string | null; pidsLimit: integer; removedAt: string | null; restartCount: integer; serviceId: string; spec: { env?: object; envRefs?: array<{ name: string; secretRef: string }>; hardening?: { capabilitiesAdd?: array<string>; capabilitiesDrop?: array<string>; noNewPrivileges?: boolean; privileged?: boolean; readonlyRootfs?: boolean; runAsGid?: integer; runAsUid?: integer; seccompProfile?: string }; ports?: array<{ port: integer; protocol: enum("tcp", "udp") }>; readiness?: { failureThreshold?: integer; httpGet?: { path: string; port: integer }; initialDelaySeconds?: integer; tcpSocket?: { port: integer }; timeoutSeconds?: integer }; resources?: { diskBytes?: integer; memoryBytes?: integer; nanoCpus?: integer; pidsLimit?: integer }; restartPolicy: enum("no", "on_failure", "always"); ttlSeconds: integer; volumes?: array<{ mountPath: string; name: string; sizeBytes?: integer }> }; status: enum("starting", "running", "stopped", "failed", "removed"); stoppedAt: string | null; updatedAt: string; workloadId: string }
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

### `DELETE /api/v1/sidecars/{sidecarId}`

- Operation ID: `sidecars.remove`
- Auth: Bearer workload token
- Version header: `x-deployer-runtime-version: 1` required
- Parameters:
  - `X-Deployer-Runtime-Version` (header, required): string
  - `X-Request-Id` (header, optional): string
  - `X-Deployer-Timeout-Ms` (header, optional): string
  - `sidecarId` (path, required): string
- Request body: none
- Responses:
  - `200` `application/json` — OK: object { removed: const true }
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

### `GET /api/v1/sidecars/{sidecarId}/logs`

- Operation ID: `sidecars.logs`
- Summary: List runtimeSidecarLogss
- Description: Retrieve a list of runtimeSidecarLogss
- Auth: Bearer workload token
- Version header: `x-deployer-runtime-version: 1` required
- Parameters:
  - `X-Deployer-Runtime-Version` (header, required): string
  - `X-Request-Id` (header, optional): string
  - `X-Deployer-Timeout-Ms` (header, optional): string
  - `sidecarId` (path, required): string
  - `after` (query, optional): string
  - `tail` (query, optional): integer
  - `limit` (query, optional): integer
- Request body: none
- Responses:
  - `200` `application/json` — OK: object { generatedAt: string; lines: array<{ at: string; id: string; level: enum("debug", "info", "warn", "error"); message: string; sidecarId: string; stream: enum("stdout", "stderr") }>; sidecarId: string }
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

### `POST /api/v1/sidecars/{sidecarId}/start`

- Operation ID: `sidecars.start`
- Auth: Bearer workload token
- Version header: `x-deployer-runtime-version: 1` required
- Parameters:
  - `X-Deployer-Runtime-Version` (header, required): string
  - `X-Request-Id` (header, optional): string
  - `X-Deployer-Timeout-Ms` (header, optional): string
  - `sidecarId` (path, required): string
- Request body: optional
  - `application/json`: object { envRefProofs?: object }
- Responses:
  - `200` `application/json` — OK: object { command: array<string>; containerId: string | null; createdAt: string; deploymentId: string; diskBytes: integer; environment: string; exitCode: integer | null; expiresAt: string | null; health?: { reason: string | null; source: enum("engine", "none"); status: enum("healthy", "unhealthy", "unknown") } | null; id: string; image: string; imageDigest: string; lastError: string | null; memoryBytes: integer; name: string; nanoCpus: integer; nodeId: string; ownershipLabels: object; parentProcessId: string | null; pidsLimit: integer; removedAt: string | null; restartCount: integer; serviceId: string; spec: { env?: object; envRefs?: array<{ name: string; secretRef: string }>; hardening?: { capabilitiesAdd?: array<string>; capabilitiesDrop?: array<string>; noNewPrivileges?: boolean; privileged?: boolean; readonlyRootfs?: boolean; runAsGid?: integer; runAsUid?: integer; seccompProfile?: string }; ports?: array<{ port: integer; protocol: enum("tcp", "udp") }>; readiness?: { failureThreshold?: integer; httpGet?: { path: string; port: integer }; initialDelaySeconds?: integer; tcpSocket?: { port: integer }; timeoutSeconds?: integer }; resources?: { diskBytes?: integer; memoryBytes?: integer; nanoCpus?: integer; pidsLimit?: integer }; restartPolicy: enum("no", "on_failure", "always"); ttlSeconds: integer; volumes?: array<{ mountPath: string; name: string; sizeBytes?: integer }> }; status: enum("starting", "running", "stopped", "failed", "removed"); stoppedAt: string | null; updatedAt: string; workloadId: string }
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

### `POST /api/v1/sidecars/{sidecarId}/stop`

- Operation ID: `sidecars.stop`
- Auth: Bearer workload token
- Version header: `x-deployer-runtime-version: 1` required
- Parameters:
  - `X-Deployer-Runtime-Version` (header, required): string
  - `X-Request-Id` (header, optional): string
  - `X-Deployer-Timeout-Ms` (header, optional): string
  - `sidecarId` (path, required): string
- Request body: none
- Responses:
  - `200` `application/json` — OK: object { command: array<string>; containerId: string | null; createdAt: string; deploymentId: string; diskBytes: integer; environment: string; exitCode: integer | null; expiresAt: string | null; health?: { reason: string | null; source: enum("engine", "none"); status: enum("healthy", "unhealthy", "unknown") } | null; id: string; image: string; imageDigest: string; lastError: string | null; memoryBytes: integer; name: string; nanoCpus: integer; nodeId: string; ownershipLabels: object; parentProcessId: string | null; pidsLimit: integer; removedAt: string | null; restartCount: integer; serviceId: string; spec: { env?: object; envRefs?: array<{ name: string; secretRef: string }>; hardening?: { capabilitiesAdd?: array<string>; capabilitiesDrop?: array<string>; noNewPrivileges?: boolean; privileged?: boolean; readonlyRootfs?: boolean; runAsGid?: integer; runAsUid?: integer; seccompProfile?: string }; ports?: array<{ port: integer; protocol: enum("tcp", "udp") }>; readiness?: { failureThreshold?: integer; httpGet?: { path: string; port: integer }; initialDelaySeconds?: integer; tcpSocket?: { port: integer }; timeoutSeconds?: integer }; resources?: { diskBytes?: integer; memoryBytes?: integer; nanoCpus?: integer; pidsLimit?: integer }; restartPolicy: enum("no", "on_failure", "always"); ttlSeconds: integer; volumes?: array<{ mountPath: string; name: string; sizeBytes?: integer }> }; status: enum("starting", "running", "stopped", "failed", "removed"); stoppedAt: string | null; updatedAt: string; workloadId: string }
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
  - `200` `application/json` — OK: object { bucketId: string; bucketName: string; credentials: { accessKeyId: string; secretAccessKey: string; sessionToken: string }; endpoint: string; expiresAt: string; forcePathStyle: boolean; issuedAt: string; leaseId: string; prefix: string | null; ref: string; region: string; revokedPriorLeaseIds: array<string>; status: enum("active", "expired", "revoked") }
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

### `GET /api/v1/storage/free-space`

- Operation ID: `storage.freeSpace`
- Summary: List runtimeStorageFreeSpaces
- Description: Retrieve a list of runtimeStorageFreeSpaces
- Auth: Bearer workload token
- Version header: `x-deployer-runtime-version: 1` required
- Parameters:
  - `X-Deployer-Runtime-Version` (header, required): string
  - `X-Request-Id` (header, optional): string
  - `X-Deployer-Timeout-Ms` (header, optional): string
  - `volumeName` (query, optional): string
  - `staleAfterMs` (query, optional): integer
  - `warnFreeBytes` (query, optional): integer
  - `warnFreePercent` (query, optional): number
- Request body: none
- Responses:
  - `200` `application/json` — OK: object { deploymentId: string; environment: string; generatedAt: string; serviceId: string; volumes: array<{ collectedAt: string | null; dependency: string | null; freeBytes: integer | null; inodesFree: integer | null; inodesTotal: integer | null; manualPath: string | null; mountPath: string; provider: enum("local", "volume", "nfs", "s3", "unknown"); reason: string | null; staleAfterMs: integer; status: enum("ok", "stale", "unknown"); totalBytes: integer | null; usedBytes: integer | null; volumeName: string; warnings: array<{ code: enum("free_space_low", "free_space_critical", "inodes_low"); message: string; thresholdBytes: integer | null; thresholdPercent: number | null }> }> }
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

### `GET /api/v1/storage/volume-backups`

- Operation ID: `storage.volumeBackups.list`
- Summary: List runtimeVolumeBackupsLists
- Description: Retrieve a list of runtimeVolumeBackupsLists
- Auth: Bearer workload token
- Version header: `x-deployer-runtime-version: 1` required
- Parameters:
  - `X-Deployer-Runtime-Version` (header, required): string
  - `X-Request-Id` (header, optional): string
  - `X-Deployer-Timeout-Ms` (header, optional): string
  - `limit` (query, optional): integer
  - `cursor` (query, optional): string
  - `volumeName` (query, optional): string
- Request body: none
- Responses:
  - `200` `application/json` — OK: object { backups: array<{ checksum: string | null; compression: enum("none", "gzip", "zstd"); createdAt: string; createdBy: string | null; credentialRef: string | null; deletedAt: string | null; destination: enum("local", "s3"); error: string | null; id: string; manifest: object; provider: enum("local", "docker", "kubernetes", "nomad", "s3"); sizeBytes: integer; status: enum("pending", "running", "ready", "failed"); storageLocation: string; updatedAt: string; volumeName: string }>; generatedAt: string; nextCursor: string | null }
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

### `POST /api/v1/storage/volume-backups`

- Operation ID: `storage.volumeBackups.create`
- Auth: Bearer workload token
- Version header: `x-deployer-runtime-version: 1` required
- Parameters:
  - `X-Deployer-Runtime-Version` (header, required): string
  - `X-Request-Id` (header, optional): string
  - `X-Deployer-Timeout-Ms` (header, optional): string
- Request body: required
  - `application/json`: object { compression?: enum("none", "gzip", "zstd"); destination?: enum("local", "s3"); provider?: enum("local", "docker", "kubernetes", "nomad", "s3"); volumeName: string }
- Responses:
  - `200` `application/json` — OK: object { backup: { checksum: string | null; compression: enum("none", "gzip", "zstd"); createdAt: string; createdBy: string | null; credentialRef: string | null; deletedAt: string | null; destination: enum("local", "s3"); error: string | null; id: string; manifest: object; provider: enum("local", "docker", "kubernetes", "nomad", "s3"); sizeBytes: integer; status: enum("pending", "running", "ready", "failed"); storageLocation: string; updatedAt: string; volumeName: string }; run: { backupId: string | null; error: string | null; finishedAt: string | null; id: string; kind: enum("backup", "restore", "delete", "drill"); startedAt: string; status: enum("pending", "running", "succeeded", "failed", "refused") } }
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

### `GET /api/v1/storage/volume-backups/{backupId}`

- Operation ID: `storage.volumeBackups.get`
- Summary: List runtimeVolumeBackups
- Description: Retrieve a list of runtimeVolumeBackups
- Auth: Bearer workload token
- Version header: `x-deployer-runtime-version: 1` required
- Parameters:
  - `X-Deployer-Runtime-Version` (header, required): string
  - `X-Request-Id` (header, optional): string
  - `X-Deployer-Timeout-Ms` (header, optional): string
  - `backupId` (path, required): string
- Request body: none
- Responses:
  - `200` `application/json` — OK: object { checksum: string | null; compression: enum("none", "gzip", "zstd"); createdAt: string; createdBy: string | null; credentialRef: string | null; deletedAt: string | null; destination: enum("local", "s3"); error: string | null; id: string; manifest: object; provider: enum("local", "docker", "kubernetes", "nomad", "s3"); sizeBytes: integer; status: enum("pending", "running", "ready", "failed"); storageLocation: string; updatedAt: string; volumeName: string }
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

### `DELETE /api/v1/storage/volume-backups/{backupId}`

- Operation ID: `storage.volumeBackups.delete`
- Auth: Bearer workload token
- Version header: `x-deployer-runtime-version: 1` required
- Parameters:
  - `X-Deployer-Runtime-Version` (header, required): string
  - `X-Request-Id` (header, optional): string
  - `X-Deployer-Timeout-Ms` (header, optional): string
  - `backupId` (path, required): string
- Request body: none
- Responses:
  - `200` `application/json` — OK: object { backupId: string; deleted: const true }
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

### `POST /api/v1/storage/volume-backups/{backupId}/drill`

- Operation ID: `storage.volumeBackups.drill`
- Auth: Bearer workload token
- Version header: `x-deployer-runtime-version: 1` required
- Parameters:
  - `X-Deployer-Runtime-Version` (header, required): string
  - `X-Request-Id` (header, optional): string
  - `X-Deployer-Timeout-Ms` (header, optional): string
  - `backupId` (path, required): string
- Request body: none
- Responses:
  - `200` `application/json` — OK: object { backupId: string; checksumVerified: boolean; manifestValid: boolean; message: string; restoredFileCount: integer | null; run: { backupId: string | null; error: string | null; finishedAt: string | null; id: string; kind: enum("backup", "restore", "delete", "drill"); startedAt: string; status: enum("pending", "running", "succeeded", "failed", "refused") }; status: enum("succeeded", "failed") }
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

### `POST /api/v1/storage/volume-backups/{backupId}/restore`

- Operation ID: `storage.volumeBackups.restore`
- Auth: Bearer workload token
- Version header: `x-deployer-runtime-version: 1` required
- Parameters:
  - `X-Deployer-Runtime-Version` (header, required): string
  - `X-Request-Id` (header, optional): string
  - `X-Deployer-Timeout-Ms` (header, optional): string
  - `backupId` (path, required): string
- Request body: required
  - `application/json`: object { confirm: const true; targetVolumeName?: string }
- Responses:
  - `200` `application/json` — OK: object { backupId: string; message: string; restoredAt: string; run: { backupId: string | null; error: string | null; finishedAt: string | null; id: string; kind: enum("backup", "restore", "delete", "drill"); startedAt: string; status: enum("pending", "running", "succeeded", "failed", "refused") }; source?: string; volumeName: string }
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
  - `200` `application/json` — OK: object { deploymentId: string; environment: string; generatedAt: string; objectStore: { bucketId: string; bucketName: string; endpoint: string; forcePathStyle: boolean; prefix: string | null; region: string } | null; serviceId: string; storageType: enum("volume", "local", "nfs", "s3") | null; volumes: array<{ freeSpace: { bytes: integer | null; reason: string | null; status: enum("known", "unknown") }; mountPath: string; name: string; readOnly: boolean; storageType: enum("volume", "local", "nfs") }> }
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
  - `200` `application/json` — OK: object { bucketSeconds: const 60; generatedAt: string; quota: { fetchedAt?: string; leaseRetryAfterMs?: integer; maxConcurrency: integer; maxStreams: integer; mutationMax: integer; mutationWindowMs: integer; policyId?: string | null; remaining: { mutations: integer | null; requests: integer | null }; requestMax: integer; requestWindowMs: integer; revision?: integer | null; scopeKind?: enum("organization", "project", "environment", "service", "workload") | null; scopeRef?: string | null; source: enum("runtime_defaults", "runtime_policy"); used: { mutations: integer | null; requests: integer | null } }; range: enum("1h", "24h", "7d", "30d"); sampleCount: integer; series: array<{ bucketStart: string; bytesIn: integer; bytesOut: integer; mutations: integer; rateLimitRefusals: integer; requests: integer; sampleCount: integer; streamOpens: integer }>; totals: { bytesIn: integer; bytesOut: integer; mutations: integer; rateLimitRefusals: integer; requests: integer; sampleCount: integer; streamOpens: integer } | null }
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

### `GET /api/v1/volume-snapshots`

- Operation ID: `volumeSnapshots.list`
- Summary: List runtimeVolumeSnapshotsLists
- Description: Retrieve a list of runtimeVolumeSnapshotsLists
- Auth: Bearer workload token
- Version header: `x-deployer-runtime-version: 1` required
- Parameters:
  - `X-Deployer-Runtime-Version` (header, required): string
  - `X-Request-Id` (header, optional): string
  - `X-Deployer-Timeout-Ms` (header, optional): string
  - `limit` (query, optional): integer
  - `cursor` (query, optional): string
  - `volumeName` (query, optional): string
  - `provider` (query, optional): enum("kubernetes", "nomad")
  - `status` (query, optional): enum("pending", "running", "ready", "failed", "refused")
- Request body: none
- Responses:
  - `200` `application/json` — OK: object { generatedAt: string; nextCursor: string | null; operations: array<{ artifactRef: string | null; checksum: string | null; createdAt: string; deploymentId: string; environment: string; error: string | null; externalName: string | null; externalNamespace: string | null; externalUid: string | null; finishedAt: string | null; id: string; kind: enum("backup", "restore", "delete", "status"); provider: enum("kubernetes", "nomad"); refusal: { code: string; dependency: string | null; manualPath: string | null; message: string } | null; restoreTargetVolume: string | null; serviceId: string; sizeBytes: integer; snapshotClass: string | null; startedAt: string; status: enum("pending", "running", "ready", "failed", "refused"); updatedAt: string; volumeName: string }> }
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

### `POST /api/v1/volume-snapshots`

- Operation ID: `volumeSnapshots.backup`
- Auth: Bearer workload token
- Version header: `x-deployer-runtime-version: 1` required
- Parameters:
  - `X-Deployer-Runtime-Version` (header, required): string
  - `X-Request-Id` (header, optional): string
  - `X-Deployer-Timeout-Ms` (header, optional): string
- Request body: required
  - `application/json`: object { provider: enum("kubernetes", "nomad"); snapshotClass?: string; volumeName: string }
- Responses:
  - `200` `application/json` — OK: object { operation: { artifactRef: string | null; checksum: string | null; createdAt: string; deploymentId: string; environment: string; error: string | null; externalName: string | null; externalNamespace: string | null; externalUid: string | null; finishedAt: string | null; id: string; kind: enum("backup", "restore", "delete", "status"); provider: enum("kubernetes", "nomad"); refusal: { code: string; dependency: string | null; manualPath: string | null; message: string } | null; restoreTargetVolume: string | null; serviceId: string; sizeBytes: integer; snapshotClass: string | null; startedAt: string; status: enum("pending", "running", "ready", "failed", "refused"); updatedAt: string; volumeName: string } }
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

### `DELETE /api/v1/volume-snapshots/{operationId}`

- Operation ID: `volumeSnapshots.delete`
- Auth: Bearer workload token
- Version header: `x-deployer-runtime-version: 1` required
- Parameters:
  - `X-Deployer-Runtime-Version` (header, required): string
  - `X-Request-Id` (header, optional): string
  - `X-Deployer-Timeout-Ms` (header, optional): string
  - `operationId` (path, required): string
- Request body: none
- Responses:
  - `200` `application/json` — OK: object { deleted: const true; operation: { artifactRef: string | null; checksum: string | null; createdAt: string; deploymentId: string; environment: string; error: string | null; externalName: string | null; externalNamespace: string | null; externalUid: string | null; finishedAt: string | null; id: string; kind: enum("backup", "restore", "delete", "status"); provider: enum("kubernetes", "nomad"); refusal: { code: string; dependency: string | null; manualPath: string | null; message: string } | null; restoreTargetVolume: string | null; serviceId: string; sizeBytes: integer; snapshotClass: string | null; startedAt: string; status: enum("pending", "running", "ready", "failed", "refused"); updatedAt: string; volumeName: string } }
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

### `POST /api/v1/volume-snapshots/{operationId}/restore`

- Operation ID: `volumeSnapshots.restore`
- Auth: Bearer workload token
- Version header: `x-deployer-runtime-version: 1` required
- Parameters:
  - `X-Deployer-Runtime-Version` (header, required): string
  - `X-Request-Id` (header, optional): string
  - `X-Deployer-Timeout-Ms` (header, optional): string
  - `operationId` (path, required): string
- Request body: required
  - `application/json`: object { confirm: const true; targetVolumeName?: string }
- Responses:
  - `200` `application/json` — OK: object { operation: { artifactRef: string | null; checksum: string | null; createdAt: string; deploymentId: string; environment: string; error: string | null; externalName: string | null; externalNamespace: string | null; externalUid: string | null; finishedAt: string | null; id: string; kind: enum("backup", "restore", "delete", "status"); provider: enum("kubernetes", "nomad"); refusal: { code: string; dependency: string | null; manualPath: string | null; message: string } | null; restoreTargetVolume: string | null; serviceId: string; sizeBytes: integer; snapshotClass: string | null; startedAt: string; status: enum("pending", "running", "ready", "failed", "refused"); updatedAt: string; volumeName: string } }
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

### `GET /api/v1/webhooks/inbound`

- Operation ID: `webhooks.inbound.list`
- Summary: List runtimeWebhookEndpointsLists
- Description: Retrieve a list of runtimeWebhookEndpointsLists
- Auth: Bearer workload token
- Version header: `x-deployer-runtime-version: 1` required
- Parameters:
  - `X-Deployer-Runtime-Version` (header, required): string
  - `X-Request-Id` (header, optional): string
  - `X-Deployer-Timeout-Ms` (header, optional): string
- Request body: none
- Responses:
  - `200` `application/json` — OK: object { deploymentId: string; endpoints: array<{ createdAt: string; enabled: boolean; eventFilters: array<string>; forwardTimeoutMs: integer; id: string; maxBodyBytes: integer; name: string; publicBaseUrlConfigured: boolean; publicPath: string | null; rateLimitPerMinute: integer; signingSecretRotatedAt: string | null; updatedAt: string }>; environment: string; generatedAt: string; serviceId: string }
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

### `POST /api/v1/webhooks/inbound`

- Operation ID: `webhooks.inbound.create`
- Auth: Bearer workload token
- Version header: `x-deployer-runtime-version: 1` required
- Parameters:
  - `X-Deployer-Runtime-Version` (header, required): string
  - `X-Request-Id` (header, optional): string
  - `X-Deployer-Timeout-Ms` (header, optional): string
- Request body: required
  - `application/json`: object { enabled?: boolean; eventFilters?: array<string>; forwardTimeoutMs?: integer; maxBodyBytes?: integer; name: string; rateLimitPerMinute?: integer }
- Responses:
  - `200` `application/json` — OK: object { endpoint: { createdAt: string; enabled: boolean; eventFilters: array<string>; forwardTimeoutMs: integer; id: string; maxBodyBytes: integer; name: string; publicBaseUrlConfigured: boolean; publicPath: string | null; rateLimitPerMinute: integer; signingSecretRotatedAt: string | null; updatedAt: string }; publicPath: string; publicToken: string; signatureHeader: string; signingSecret: string; webhookSecretHeader: string }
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

### `GET /api/v1/webhooks/inbound/deliveries`

- Operation ID: `webhooks.inbound.deliveries`
- Summary: List runtimeWebhookInboundDeliveriess
- Description: Retrieve a list of runtimeWebhookInboundDeliveriess
- Auth: Bearer workload token
- Version header: `x-deployer-runtime-version: 1` required
- Parameters:
  - `X-Deployer-Runtime-Version` (header, required): string
  - `X-Request-Id` (header, optional): string
  - `X-Deployer-Timeout-Ms` (header, optional): string
  - `endpointId` (query, optional): string
  - `status` (query, optional): enum("received", "forwarded", "failed", "refused", "rejected", "rate_limited", "ignored")
  - `limit` (query, optional): integer
  - `cursor` (query, optional): string
- Request body: none
- Responses:
  - `200` `application/json` — OK: object { deliveries: array<{ attempts: integer; bodySha256: string; bodySizeBytes: integer; completedAt: string | null; durationMs: integer | null; endpointId: string; eventType: string | null; forwardStatusCode: integer | null; httpStatus: integer | null; id: string; idempotencyKey: string | null; lastError: string | null; receivedAt: string; refusal: { code: string; dependency: string; manualPath: string; message: string } | null; signatureVerified: boolean; status: enum("received", "forwarded", "failed", "refused", "rejected", "rate_limited", "ignored") }>; generatedAt: string; nextCursor: string | null }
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

### `DELETE /api/v1/webhooks/inbound/{endpointId}`

- Operation ID: `webhooks.inbound.delete`
- Auth: Bearer workload token
- Version header: `x-deployer-runtime-version: 1` required
- Parameters:
  - `X-Deployer-Runtime-Version` (header, required): string
  - `X-Request-Id` (header, optional): string
  - `X-Deployer-Timeout-Ms` (header, optional): string
  - `endpointId` (path, required): string
- Request body: none
- Responses:
  - `200` `application/json` — OK: object { deleted: const true }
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

### `POST /api/v1/webhooks/inbound/{endpointId}/rotate-secret`

- Operation ID: `webhooks.inbound.rotateSecret`
- Auth: Bearer workload token
- Version header: `x-deployer-runtime-version: 1` required
- Parameters:
  - `X-Deployer-Runtime-Version` (header, required): string
  - `X-Request-Id` (header, optional): string
  - `X-Deployer-Timeout-Ms` (header, optional): string
  - `endpointId` (path, required): string
- Request body: optional
  - `application/json`: object { rotateToken?: boolean }
- Responses:
  - `200` `application/json` — OK: object { endpoint: { createdAt: string; enabled: boolean; eventFilters: array<string>; forwardTimeoutMs: integer; id: string; maxBodyBytes: integer; name: string; publicBaseUrlConfigured: boolean; publicPath: string | null; rateLimitPerMinute: integer; signingSecretRotatedAt: string | null; updatedAt: string }; publicPath: string | null; publicToken: string | null; signingSecret: string }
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

### `GET /api/v1/webhooks/outbound`

- Operation ID: `webhooks.outbound.list`
- Summary: List runtimeWebhookSubscriptionsLists
- Description: Retrieve a list of runtimeWebhookSubscriptionsLists
- Auth: Bearer workload token
- Version header: `x-deployer-runtime-version: 1` required
- Parameters:
  - `X-Deployer-Runtime-Version` (header, required): string
  - `X-Request-Id` (header, optional): string
  - `X-Deployer-Timeout-Ms` (header, optional): string
- Request body: none
- Responses:
  - `200` `application/json` — OK: object { deploymentId: string; environment: string; generatedAt: string; serviceId: string; subscriptions: array<{ backoffBaseMs: integer; backoffMaxMs: integer; createdAt: string; enabled: boolean; eventFilters: array<string>; id: string; maxAttempts: integer; name: string; secretRotatedAt: string | null; timeoutMs: integer; updatedAt: string; url: string }> }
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

### `POST /api/v1/webhooks/outbound`

- Operation ID: `webhooks.outbound.create`
- Auth: Bearer workload token
- Version header: `x-deployer-runtime-version: 1` required
- Parameters:
  - `X-Deployer-Runtime-Version` (header, required): string
  - `X-Request-Id` (header, optional): string
  - `X-Deployer-Timeout-Ms` (header, optional): string
- Request body: required
  - `application/json`: object { backoffBaseMs?: integer; backoffMaxMs?: integer; enabled?: boolean; eventFilters?: array<string>; maxAttempts?: integer; name: string; secret?: string; timeoutMs?: integer; url: string }
- Responses:
  - `200` `application/json` — OK: object { signatureHeader: string; signingSecret: string; subscription: { backoffBaseMs: integer; backoffMaxMs: integer; createdAt: string; enabled: boolean; eventFilters: array<string>; id: string; maxAttempts: integer; name: string; secretRotatedAt: string | null; timeoutMs: integer; updatedAt: string; url: string } }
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

### `GET /api/v1/webhooks/outbound/deliveries`

- Operation ID: `webhooks.outbound.deliveries`
- Summary: List runtimeWebhookOutboundDeliveriess
- Description: Retrieve a list of runtimeWebhookOutboundDeliveriess
- Auth: Bearer workload token
- Version header: `x-deployer-runtime-version: 1` required
- Parameters:
  - `X-Deployer-Runtime-Version` (header, required): string
  - `X-Request-Id` (header, optional): string
  - `X-Deployer-Timeout-Ms` (header, optional): string
  - `subscriptionId` (query, optional): string
  - `status` (query, optional): enum("pending", "delivering", "retrying", "delivered", "failed", "dead_letter", "refused")
  - `limit` (query, optional): integer
  - `cursor` (query, optional): string
- Request body: none
- Responses:
  - `200` `application/json` — OK: object { deliveries: array<{ attempts: integer; completedAt: string | null; createdAt: string; deliveredAt: string | null; eventId: string; eventType: string; id: string; lastError: string | null; lastStatusCode: integer | null; maxAttempts: integer; nextAttemptAt: string | null; payload: object; refusal: { code: string; dependency: string; manualPath: string; message: string } | null; status: enum("pending", "delivering", "retrying", "delivered", "failed", "dead_letter", "refused"); subscriptionId: string; updatedAt: string }>; generatedAt: string; nextCursor: string | null }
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

### `DELETE /api/v1/webhooks/outbound/{subscriptionId}`

- Operation ID: `webhooks.outbound.delete`
- Auth: Bearer workload token
- Version header: `x-deployer-runtime-version: 1` required
- Parameters:
  - `X-Deployer-Runtime-Version` (header, required): string
  - `X-Request-Id` (header, optional): string
  - `X-Deployer-Timeout-Ms` (header, optional): string
  - `subscriptionId` (path, required): string
- Request body: none
- Responses:
  - `200` `application/json` — OK: object { deleted: const true }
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

- Shape: object { cursor?: string; hostname?: string; limit?: integer; source?: enum("all", "traefik", "docker", "kubernetes", "nomad"); window?: enum("1h", "6h", "24h", "7d") }

### `RuntimeAccessLogResponse`

- Shape: object { events: array<{ bytes: integer | null; durationMs: integer | null; hostname: string; id: string; method: string; occurredAt: string; path: string; status: integer; statusClass: enum("1xx", "2xx", "3xx", "4xx", "5xx") }>; from: string; generatedAt: string; hostnames: array<{ hostname: string; requests: integer }>; latency: { avgMs: number | null; buckets: array<{ count: integer; label: string }>; count: integer; maxMs: number | null; p50Ms: number | null; p95Ms: number | null }; nextCursor: string | null; paths: array<{ path: string; requests: integer }>; sampleCount: integer; serviceId: string; sources?: array<{ available: boolean; dependency?: string; eventCount?: integer; manualPath?: string; reason?: string; source: enum("traefik", "docker", "kubernetes", "nomad"); status: enum("available", "unavailable", "refused", "not_checked") }>; statusClasses: { 1xx: integer; 2xx: integer; 3xx: integer; 4xx: integer; 5xx: integer }; to: string; totalRequests: integer; truncated: boolean; window: enum("1h", "6h", "24h", "7d") }

### `RuntimeAccessLogSourceInfo`

- Shape: object { available: boolean; dependency?: string; eventCount?: integer; manualPath?: string; reason?: string; source: enum("traefik", "docker", "kubernetes", "nomad"); status: enum("available", "unavailable", "refused", "not_checked") }

### `RuntimeAccessLogSources`

- Shape: object { generatedAt: string; sources: array<{ available: boolean; dependency?: string; eventCount?: integer; manualPath?: string; reason?: string; source: enum("traefik", "docker", "kubernetes", "nomad"); status: enum("available", "unavailable", "refused", "not_checked") }> }

### `RuntimeAppHostnameAdd`

- Shape: object { instructions: string; recordName: string; recordValue: string; request: { createdAt: string; host: string; id: string; pathPrefix: string; routing: { provider: string | null; ref: string | null; refusal: { code: string; dependency: string; manualPath: string; message: string } | null; status: enum("unrouted", "routing_refused", "routed", "removed") }; scheme: enum("https", "http"); status: enum("pending_verification", "verified", "verified_unrouted", "failed", "refused", "removed"); updatedAt: string; verification: { lastCheckedAt: string | null; method: const "txt_record"; recordName: string; recordValue: string | null; verifiedAt: string | null } }; routingDependency: string; routingManualPath: string }

### `RuntimeAppHostnameAddInput`

- Shape: object { host: string; pathPrefix?: string; scheme?: enum("https", "http") }

### `RuntimeAppHostnameRemove`

- Shape: object { removed: const true }

### `RuntimeAppHostnameVerify`

- Shape: object { request: { createdAt: string; host: string; id: string; pathPrefix: string; routing: { provider: string | null; ref: string | null; refusal: { code: string; dependency: string; manualPath: string; message: string } | null; status: enum("unrouted", "routing_refused", "routed", "removed") }; scheme: enum("https", "http"); status: enum("pending_verification", "verified", "verified_unrouted", "failed", "refused", "removed"); updatedAt: string; verification: { lastCheckedAt: string | null; method: const "txt_record"; recordName: string; recordValue: string | null; verifiedAt: string | null } }; verification: { checkedAt: string; ok: boolean; reason: string | null; recordName: string; recordValue: string | null } }

### `RuntimeAppPortAllocateInput`

- Shape: object { processId?: string; protocol?: enum("tcp", "udp"); publicHost?: string; sidecarId?: string; targetPort: integer; ttlSeconds?: integer }

### `RuntimeAppPortExposeInput`

- Shape: object { publicHost?: string }

### `RuntimeAppPortPublication`

- Shape: object { createdAt: string; expiresAt: string | null; id: string; ingress: { provider: string | null; routeId: string | null; routeName: string | null }; leaseId: string; processId: string | null; protocol: enum("tcp", "udp"); publicHost: string; publicPort: integer; publicUrl: string | null; refusal: { code: string; dependency: string; manualPath: string; message: string } | null; releasedAt: string | null; sidecarId: string | null; status: enum("allocated", "exposed", "refused", "released", "expired"); targetPort: integer; updatedAt: string }

### `RuntimeAppPortsList`

- Shape: object { deploymentId: string; environment: string; generatedAt: string; publications: array<{ createdAt: string; expiresAt: string | null; id: string; ingress: { provider: string | null; routeId: string | null; routeName: string | null }; leaseId: string; processId: string | null; protocol: enum("tcp", "udp"); publicHost: string; publicPort: integer; publicUrl: string | null; refusal: { code: string; dependency: string; manualPath: string; message: string } | null; releasedAt: string | null; sidecarId: string | null; status: enum("allocated", "exposed", "refused", "released", "expired"); targetPort: integer; updatedAt: string }>; quota: { active: integer; maxActive: integer }; serviceId: string }

### `RuntimeAppUrls`

- Shape: object { deploymentId: string; environment: string; generatedAt: string; organizationId: string; serviceId: string; sources: array<{ dependency: string | null; manualPath: string | null; reason: string | null; source: enum("ingress", "domains", "tls", "bindings"); status: enum("available", "empty", "unavailable") }>; urls: array<{ host: string; id: string; lane: string | null; ownership: { hostnameRequestId: string | null; mappingId: string | null; projectDomainId: string | null; routeId: string | null }; path: string; scheme: enum("https", "http"); source: enum("ingress_route", "service_domain_mapping", "external_url"); status: enum("active", "pending", "disabled", "unknown"); targetPort: integer | null; tls: { enabled: boolean; issuer: string | null; lastCheckedAt: string | null; notAfter: string | null; notBefore: string | null; provider: string | null; reason: string | null; sans: array<string>; source: enum("assignment", "domain_probe", "route", "none", "unknown"); status: enum("valid", "expiring", "expired", "missing", "pending", "unknown") }; url: string; verification: { checkedAt: string | null; method: string | null; reason: string | null; status: enum("verified", "pending", "unverified", "unknown"); verifiedAt: string | null }; visibility: enum("public", "private", "unknown") }> }

### `RuntimeCdnPurgeCreate`

- Shape: object { dryRun: boolean; plan: { configs: array<{ configId: string; host: string; provider: string }>; hosts: array<string>; providerConfigured: boolean; refusal: { code: string; dependency: string; manualPath: string; message: string } | null }; request: { completedAt: string | null; configIds: array<string>; createdAt: string; hostResults: array<{ configId: string | null; detail: object; host: string; provider: string | null; reasonCode: string | null; status: enum("purged", "failed", "refused") }>; hosts: array<string>; id: string; idempotencyKey: string | null; kind: enum("all", "urls", "tags", "prefix"); refusal: { code: string; dependency: string; manualPath: string; message: string } | null; requestFingerprint: string; status: enum("pending", "succeeded", "partial", "failed", "refused"); targets: { prefixes?: array<string>; tags?: array<string>; urls?: array<string> }; updatedAt: string } | null }

### `RuntimeCdnPurgeCreateInput`

- Shape: object { dryRun?: boolean; kind: enum("all", "urls", "tags", "prefix"); prefixes?: array<string>; tags?: array<string>; urls?: array<string> }

### `RuntimeCdnPurgeList`

- Shape: object { generatedAt: string; nextCursor: string | null; purges: array<{ completedAt: string | null; configIds: array<string>; createdAt: string; hostResults: array<{ configId: string | null; detail: object; host: string; provider: string | null; reasonCode: string | null; status: enum("purged", "failed", "refused") }>; hosts: array<string>; id: string; idempotencyKey: string | null; kind: enum("all", "urls", "tags", "prefix"); refusal: { code: string; dependency: string; manualPath: string; message: string } | null; requestFingerprint: string; status: enum("pending", "succeeded", "partial", "failed", "refused"); targets: { prefixes?: array<string>; tags?: array<string>; urls?: array<string> }; updatedAt: string }> }

### `RuntimeCdnPurgeListQuery`

- Shape: object { cursor?: string; limit?: integer; status?: enum("pending", "succeeded", "partial", "failed", "refused") }

### `RuntimeCdnPurgeRequest`

- Shape: object { completedAt: string | null; configIds: array<string>; createdAt: string; hostResults: array<{ configId: string | null; detail: object; host: string; provider: string | null; reasonCode: string | null; status: enum("purged", "failed", "refused") }>; hosts: array<string>; id: string; idempotencyKey: string | null; kind: enum("all", "urls", "tags", "prefix"); refusal: { code: string; dependency: string; manualPath: string; message: string } | null; requestFingerprint: string; status: enum("pending", "succeeded", "partial", "failed", "refused"); targets: { prefixes?: array<string>; tags?: array<string>; urls?: array<string> }; updatedAt: string }

### `RuntimeConfigHistoryPage`

- Shape: object { events: array<{ changedKeys: array<string>; cursor: string; env: object; etag: string; lastModified: string; redactedKeys: array<string>; revision: string; sequence: integer; settings: object; updatedAt: string }>; generatedAt: string; hasMore: boolean; nextCursor: string | null; retentionFrom: string }

### `RuntimeConfigHistoryQuery`

- Shape: object { after?: string; limit?: integer }

### `RuntimeConfigSnapshot`

- Shape: object { env: object; etag: string; redactedKeys: array<string>; revision: string; settings: object; updatedAt: string }

### `RuntimeConfigWatchEvent`

- Shape: object { changedKeys: array<string>; env: object; etag: string; redactedKeys: array<string>; revision: string; settings: object; updatedAt: string }

### `RuntimeConfigWatchHistoryEvent`

- Shape: object { changedKeys: array<string>; cursor: string; env: object; etag: string; lastModified: string; redactedKeys: array<string>; revision: string; sequence: integer; settings: object; updatedAt: string }

### `RuntimeConfigWatchPollQuery`

- Shape: object { after?: string; ifModifiedSince?: string; ifNoneMatch?: string; waitMs?: integer }

### `RuntimeConfigWatchPollResponse`

- Shape: object { changedKeys?: array<string>; cursor: string; etag: string; event?: { changedKeys: array<string>; cursor: string; env: object; etag: string; lastModified: string; redactedKeys: array<string>; revision: string; sequence: integer; settings: object; updatedAt: string }; httpStatus: const 200 | const 304; lastModified: string; notModified: boolean; revision: string; snapshot?: { env: object; etag: string; redactedKeys: array<string>; revision: string; settings: object; updatedAt: string }; timedOut: boolean }

### `RuntimeConfigWatchQuery`

- Shape: object { after?: string }

### `RuntimeConfigWatchStream`

- Shape: string
- Description: Server-sent event stream. Message frames are `event: message`, `id: <opaque durable cursor>`, `data: <runtimeConfigWatchEvent JSON>`; heartbeat comments use `:`, terminal frames use `event: close` or `event: error`.

### `RuntimeDatabaseBranch`

- Shape: object { connection: { credentialRef: string; database: string; engine: enum("postgres", "mysql", "mariadb", "mongodb", "redis"); host: string; port: integer; username: string } | null; createdAt: string; createdBy: string | null; databaseName: string; engine: enum("postgres", "mysql", "mariadb", "mongodb", "redis"); expiresAt: string | null; id: string; lastError: string | null; metadata: object | null; mode: enum("live", "backup", "pitr"); name: string; sourceDatabaseId: string; status: enum("creating", "restoring", "ready", "failed", "expiring", "expired", "deleting", "deleted"); updatedAt: string; usable: boolean }

### `RuntimeDatabaseBranchCreateInput`

- Shape: object { backupExecutionId?: string; cloneOfBranchId?: string; mode?: enum("live", "backup", "pitr"); name: string; pitrTargetAt?: string; sourceDatabaseId?: string; ttlSeconds?: integer }

### `RuntimeDatabaseBranchDelete`

- Shape: object { branchId: string; deleted: const true; message: string }

### `RuntimeDatabaseBranchesList`

- Shape: object { branches: array<{ connection: { credentialRef: string; database: string; engine: enum("postgres", "mysql", "mariadb", "mongodb", "redis"); host: string; port: integer; username: string } | null; createdAt: string; createdBy: string | null; databaseName: string; engine: enum("postgres", "mysql", "mariadb", "mongodb", "redis"); expiresAt: string | null; id: string; lastError: string | null; metadata: object | null; mode: enum("live", "backup", "pitr"); name: string; sourceDatabaseId: string; status: enum("creating", "restoring", "ready", "failed", "expiring", "expired", "deleting", "deleted"); updatedAt: string; usable: boolean }>; deploymentId: string; generatedAt: string; serviceId: string; sourceDatabaseId: string }

### `RuntimeDatabaseConnectionDelivery`

- Shape: object { credentialRef: string; databaseId: string; engine: enum("postgres", "mysql", "mariadb", "mongodb", "redis"); env: object; files: array<{ id: enum("env", "dsn"); mode: const "0400"; path: string; previousPath: string }>; generatedAt: string; leaseRequired: const true; mount: { readOnly: const true; source: string; target: string }; source: const "managed_database_binding" }

### `RuntimeDatabaseConnectionDeliveryQuery`

- Shape: object { databaseId?: string }

### `RuntimeDatabaseConnectionHelper`

- Shape: object { credentialRef: string; databaseId: string; engine: enum("postgres", "mysql", "mariadb", "mongodb", "redis"); generatedAt: string; helper: { commands: array<{ command: string; id: string; label: string }>; database: string; engine: enum("postgres", "mysql", "mariadb", "mongodb", "redis"); envSnippet: string; host: string; note: string; port: integer; publicPort: integer | null; urlTemplate: string; username: string }; name: string; source: const "managed_database_binding" }

### `RuntimeDatabaseCredentialLease`

- Shape: object { databaseId: string; databaseName: string; engine: enum("postgres", "mysql", "mariadb", "mongodb", "redis"); expiresAt: string; generation: integer; id: string; issuedAt: string; overlapExpiresAt: string | null; redeemedAt: string | null; revokedAt: string | null; role: string | null; secretRef: string; status: enum("active", "overlap", "used", "expired", "revoked", "failed"); username: string }

### `RuntimeDatabaseCredentialLeaseInput`

- Shape: object { databaseId?: string; overlapSeconds?: integer; role?: string; ttlSeconds?: integer }

### `RuntimeDatabaseCredentialRedeem`

- Shape: object { databaseId: string; databaseName: string; engine: enum("postgres", "mysql", "mariadb", "mongodb", "redis"); expiresAt: string; generation: integer; host: string; leaseId: string; password: string; port: integer; status: enum("active", "overlap"); url: string; username: string }

### `RuntimeDatabaseCredentialRedeemInput`

- Shape: object { leaseId: string }

### `RuntimeDatabaseCredentialRevoke`

- Shape: object { leaseId: string; revoked: const true; revokedAt: string }

### `RuntimeDatabaseCredentialRevokeInput`

- Shape: object { leaseId: string; reason?: string }

### `RuntimeDatabaseCredentialsList`

- Shape: object { generatedAt: string; leases: array<{ databaseId: string; databaseName: string; engine: enum("postgres", "mysql", "mariadb", "mongodb", "redis"); expiresAt: string; generation: integer; id: string; issuedAt: string; overlapExpiresAt: string | null; redeemedAt: string | null; revokedAt: string | null; role: string | null; secretRef: string; status: enum("active", "overlap", "used", "expired", "revoked", "failed"); username: string }>; nextCursor: string | null }

### `RuntimeDatabaseCredentialsListQuery`

- Shape: object { cursor?: string; limit?: integer; status?: enum("active", "overlap", "used", "expired", "revoked", "failed") }

### `RuntimeDatabaseRotate`

- Shape: object { databaseId: string; engine: enum("postgres", "mysql", "mariadb", "mongodb", "redis"); operationId: string | null; operationStatus: string; rotated: const true; rotatedAt: string }

### `RuntimeDatabaseRotateInput`

- Shape: object { databaseId?: string }

### `RuntimeDatabasesList`

- Shape: object { databases: array<{ credentialRef: string; databaseId: string; databaseName: string; engine: enum("postgres", "mysql", "mariadb", "mongodb", "redis"); host: string; name: string; port: integer; projectId: string; publicPort: integer | null; serviceId: string; status: enum("provisioning", "running", "stopped", "failed", "removing"); username: string }>; deploymentId: string; environment: string; generatedAt: string; serviceId: string }

### `RuntimeDeployment`

- Shape: object { deploymentId: string; environment: string; environmentId: string; image: string | null; node: string; organizationId: string; projectId: string; release: string | null; replicas: integer | null; serviceId: string; startedAt: string | null }

### `RuntimeErrorBody`

- Shape: object { actualVersion?: string | number; code: enum("INVALID_ARGUMENT", "UNAUTHENTICATED", "PERMISSION_DENIED", "NOT_FOUND", "CONFLICT", "FAILED_PRECONDITION", "RESOURCE_EXHAUSTED", "UNAVAILABLE", "DEADLINE_EXCEEDED", "INTERNAL", "ABORTED"); data?: unknown; details?: object; maxVersion?: integer; message: string; minVersion?: integer; reason?: string; requestId?: string; retryAfterMs?: integer; retryable?: boolean }

### `RuntimeErrorPayload`

- Shape: object { code: enum("INVALID_ARGUMENT", "UNAUTHENTICATED", "PERMISSION_DENIED", "NOT_FOUND", "CONFLICT", "FAILED_PRECONDITION", "RESOURCE_EXHAUSTED", "UNAVAILABLE", "DEADLINE_EXCEEDED", "INTERNAL", "ABORTED"); details?: object; message: string; orpcCode?: string; reason?: string; requestId?: string; retryable?: boolean; statusCode: integer }

### `RuntimeEventLifecycleStream`

- Shape: string
- Description: Server-sent event stream. Message frames are `event: message`, `id: <opaque durable cursor>`, `data: <runtimeLifecycleEvent JSON>`; heartbeat comments use `:`, terminal frames use `event: close` or `event: error`.

### `RuntimeEventPublish`

- Shape: object { accepted: const true; category: enum("lifecycle", "custom"); eventId: string; publishedAt: string; replayed: boolean; type: string }

### `RuntimeEventPublishInput`

- Shape: object { category?: enum("lifecycle", "custom"); eventId: string; occurredAt?: string; payload?: object; type: string }

### `RuntimeFlagBatchItemError`

- Shape: object { code: enum("INVALID_ARGUMENT", "FAILED_PRECONDITION"); message: string; reason: enum("invalid_flag_key", "invalid_subject", "kind_mismatch", "evaluation_failed") }

### `RuntimeFlagEvaluateBatchInput`

- Shape: object { items: array<{ fallback: boolean | string | number | array<unknown> | object; key: string; subjectId?: string }>; subjectId?: string }

### `RuntimeFlagEvaluateBatchOutput`

- Shape: object { etag: string; generatedAt: string; results: array<{ evaluation: { flagId: string | null; key: string; kind: enum("boolean", "string", "number", "json"); reason: enum("matched", "rollout_excluded", "unknown", "disabled", "kind_mismatch"); scopeKind: enum("platform", "project", "environment", "service") | null; source: enum("flag", "fallback"); value: boolean | string | number | array<unknown> | object }; index: integer; key: string; ok: const true } | { error: { code: enum("INVALID_ARGUMENT", "FAILED_PRECONDITION"); message: string; reason: enum("invalid_flag_key", "invalid_subject", "kind_mismatch", "evaluation_failed") }; index: integer; key: string; ok: const false }>; subjectId: string | null; version: string }

### `RuntimeFlagEvaluateBatchResult`

- Shape: { evaluation: { flagId: string | null; key: string; kind: enum("boolean", "string", "number", "json"); reason: enum("matched", "rollout_excluded", "unknown", "disabled", "kind_mismatch"); scopeKind: enum("platform", "project", "environment", "service") | null; source: enum("flag", "fallback"); value: boolean | string | number | array<unknown> | object }; index: integer; key: string; ok: const true } | { error: { code: enum("INVALID_ARGUMENT", "FAILED_PRECONDITION"); message: string; reason: enum("invalid_flag_key", "invalid_subject", "kind_mismatch", "evaluation_failed") }; index: integer; key: string; ok: const false }

### `RuntimeFlagEvaluateInput`

- Shape: object { fallback: boolean | string | number | array<unknown> | object; key: string; subjectId?: string }

### `RuntimeFlagEvaluation`

- Shape: object { flagId: string | null; key: string; kind: enum("boolean", "string", "number", "json"); reason: enum("matched", "rollout_excluded", "unknown", "disabled", "kind_mismatch"); scopeKind: enum("platform", "project", "environment", "service") | null; source: enum("flag", "fallback"); value: boolean | string | number | array<unknown> | object }

### `RuntimeFlagHistoryPage`

- Shape: object { events: array<{ changedKeys: array<string>; cursor: string; etag: string; flags: array<{ description: string; enabled: boolean; environmentId: string | null; id: string; key: string; kind: enum("boolean", "string", "number", "json"); name: string; priority: integer; projectId: string | null; rolloutPercentage: integer; rowVersion: integer; scopeKind: enum("platform", "project", "environment", "service"); scopeRef: string; serviceId: string | null; updatedAt: string; value: boolean | string | number | array<unknown> | object }>; generatedAt: string; lastModified: string; sequence: integer; subjectId: string | null; version: string }>; generatedAt: string; hasMore: boolean; nextCursor: string | null; retentionFrom: string }

### `RuntimeFlagHistoryQuery`

- Shape: object { after?: string; limit?: integer; subjectId?: string }

### `RuntimeFlagSnapshot`

- Shape: object { etag: string; flags: array<{ description: string; enabled: boolean; environmentId: string | null; id: string; key: string; kind: enum("boolean", "string", "number", "json"); name: string; priority: integer; projectId: string | null; rolloutPercentage: integer; rowVersion: integer; scopeKind: enum("platform", "project", "environment", "service"); scopeRef: string; serviceId: string | null; updatedAt: string; value: boolean | string | number | array<unknown> | object }>; generatedAt: string; subjectId: string | null; version: string }

### `RuntimeFlagWatchEvent`

- Shape: object { changedKeys: array<string>; etag: string; flags: array<{ description: string; enabled: boolean; environmentId: string | null; id: string; key: string; kind: enum("boolean", "string", "number", "json"); name: string; priority: integer; projectId: string | null; rolloutPercentage: integer; rowVersion: integer; scopeKind: enum("platform", "project", "environment", "service"); scopeRef: string; serviceId: string | null; updatedAt: string; value: boolean | string | number | array<unknown> | object }>; generatedAt: string; subjectId: string | null; version: string }

### `RuntimeFlagWatchHistoryEvent`

- Shape: object { changedKeys: array<string>; cursor: string; etag: string; flags: array<{ description: string; enabled: boolean; environmentId: string | null; id: string; key: string; kind: enum("boolean", "string", "number", "json"); name: string; priority: integer; projectId: string | null; rolloutPercentage: integer; rowVersion: integer; scopeKind: enum("platform", "project", "environment", "service"); scopeRef: string; serviceId: string | null; updatedAt: string; value: boolean | string | number | array<unknown> | object }>; generatedAt: string; lastModified: string; sequence: integer; subjectId: string | null; version: string }

### `RuntimeFlagWatchPollQuery`

- Shape: object { after?: string; ifModifiedSince?: string; ifNoneMatch?: string; subjectId?: string; waitMs?: integer }

### `RuntimeFlagWatchPollResponse`

- Shape: object { changedKeys?: array<string>; cursor: string; etag: string; event?: { changedKeys: array<string>; cursor: string; etag: string; flags: array<{ description: string; enabled: boolean; environmentId: string | null; id: string; key: string; kind: enum("boolean", "string", "number", "json"); name: string; priority: integer; projectId: string | null; rolloutPercentage: integer; rowVersion: integer; scopeKind: enum("platform", "project", "environment", "service"); scopeRef: string; serviceId: string | null; updatedAt: string; value: boolean | string | number | array<unknown> | object }>; generatedAt: string; lastModified: string; sequence: integer; subjectId: string | null; version: string }; httpStatus: const 200 | const 304; lastModified: string; notModified: boolean; snapshot?: { etag: string; flags: array<{ description: string; enabled: boolean; environmentId: string | null; id: string; key: string; kind: enum("boolean", "string", "number", "json"); name: string; priority: integer; projectId: string | null; rolloutPercentage: integer; rowVersion: integer; scopeKind: enum("platform", "project", "environment", "service"); scopeRef: string; serviceId: string | null; updatedAt: string; value: boolean | string | number | array<unknown> | object }>; generatedAt: string; subjectId: string | null; version: string }; timedOut: boolean; version: string }

### `RuntimeFlagWatchQuery`

- Shape: object { after?: string }

### `RuntimeFlagWatchStream`

- Shape: string
- Description: Server-sent event stream. Message frames are `event: message`, `id: <opaque durable cursor>`, `data: <runtimeFlagWatchEvent JSON>`; heartbeat comments use `:`, terminal frames use `event: close` or `event: error`.

### `RuntimeGatewayRevoke`

- Shape: object { revoked: integer; revokedAt: string; sessionIds: array<string> }

### `RuntimeGatewayRevokeInput`

- Shape: object { all?: boolean; jti?: string; sessionId?: string }

### `RuntimeGatewaySession`

- Shape: object { appInstanceId: string | null; appInstanceLabel: string | null; audience: string; deploymentId: string | null; expiresAt: string; issuedAt: string; jti: string; nodeId: string; organizationId: string | null; principalKind: enum("workload", "app_instance"); revokedAt: string | null; scopes: array<enum("identity", "discovery", "config.read", "flags.read", "logs.read", "logs.write", "metrics.read", "metrics.write", "usage.read", "health.read", "health.report", "storage.read", "storage.write", "database.read", "database.write", "secrets.metadata", "secrets.read", "secrets.write", "secrets.rotate", "processes.read", "processes.write", "processes.exec", "jobs.read", "jobs.write", "schedules.read", "schedules.manage", "events.read", "events.publish", "auth.peer", "auth.verify", "access_log.read", "gateway.exchange", "gateway.read", "gateway.revoke", "network.read", "network.manage", "webhooks.read", "webhooks.manage", "cdn.read", "cdn.write", "sidecars.read", "sidecars.manage")>; serviceId: string | null; sessionId: string; workloadId: string | null }

### `RuntimeGatewayTokenExchange`

- Shape: object { appInstanceId: string | null; appInstanceLabel: string | null; audience: string; deploymentId: string | null; expiresAt: string; issuedAt: string; jti: string; nodeId: string; organizationId: string | null; principalKind: enum("workload", "app_instance"); scopes: array<enum("identity", "discovery", "config.read", "flags.read", "logs.read", "logs.write", "metrics.read", "metrics.write", "usage.read", "health.read", "health.report", "storage.read", "storage.write", "database.read", "database.write", "secrets.metadata", "secrets.read", "secrets.write", "secrets.rotate", "processes.read", "processes.write", "processes.exec", "jobs.read", "jobs.write", "schedules.read", "schedules.manage", "events.read", "events.publish", "auth.peer", "auth.verify", "access_log.read", "gateway.exchange", "gateway.read", "gateway.revoke", "network.read", "network.manage", "webhooks.read", "webhooks.manage", "cdn.read", "cdn.write", "sidecars.read", "sidecars.manage")>; serviceId: string | null; sessionId: string; token: string; tokenType: const "Bearer"; workloadId: string | null }

### `RuntimeGatewayTokenExchangeInput`

- Shape: object { audience?: string; nonce?: string; scopes?: array<enum("identity", "discovery", "config.read", "flags.read", "logs.read", "logs.write", "metrics.read", "metrics.write", "usage.read", "health.read", "health.report", "storage.read", "storage.write", "database.read", "database.write", "secrets.metadata", "secrets.read", "secrets.write", "secrets.rotate", "processes.read", "processes.write", "processes.exec", "jobs.read", "jobs.write", "schedules.read", "schedules.manage", "events.read", "events.publish", "auth.peer", "auth.verify", "access_log.read", "gateway.exchange", "gateway.read", "gateway.revoke", "network.read", "network.manage", "webhooks.read", "webhooks.manage", "cdn.read", "cdn.write", "sidecars.read", "sidecars.manage")>; ttlSeconds?: integer }

### `RuntimeHealthHistoryPage`

- Shape: object { deploymentId: string; environment: string; generatedAt: string; latestProbe: { checkedAt: string | null; source: enum("probe", "none"); status: enum("healthy", "unhealthy", "unknown", "starting") }; latestReport: { components: array<{ dependencies?: array<{ details?: object; name: string; status: enum("healthy", "unhealthy", "unknown") }>; details?: object; liveness: enum("alive", "dead", "unknown"); name: string; readiness: enum("ready", "degraded", "not_ready", "unknown") }>; dependencies: array<{ details?: object; name: string; status: enum("healthy", "unhealthy", "unknown") }>; deploymentId: string; details: object | null; environment: string; environmentId: string | null; id: string; liveness: enum("alive", "dead", "unknown"); previousReadiness: enum("ready", "degraded", "not_ready", "unknown") | null; readiness: enum("ready", "degraded", "not_ready", "unknown"); receivedAt: string; reportedAt: string; runner: string; serviceId: string; transition: enum("first", "changed", "unchanged") } | null; nextCursor: string | null; reports: array<{ components: array<{ dependencies?: array<{ details?: object; name: string; status: enum("healthy", "unhealthy", "unknown") }>; details?: object; liveness: enum("alive", "dead", "unknown"); name: string; readiness: enum("ready", "degraded", "not_ready", "unknown") }>; dependencies: array<{ details?: object; name: string; status: enum("healthy", "unhealthy", "unknown") }>; deploymentId: string; details: object | null; environment: string; environmentId: string | null; id: string; liveness: enum("alive", "dead", "unknown"); previousReadiness: enum("ready", "degraded", "not_ready", "unknown") | null; readiness: enum("ready", "degraded", "not_ready", "unknown"); receivedAt: string; reportedAt: string; runner: string; serviceId: string; transition: enum("first", "changed", "unchanged") }>; serviceId: string; source: enum("report", "probe", "none"); state: enum("ready", "degraded", "not_ready", "unknown"); truncated: boolean }

### `RuntimeHealthHistoryQuery`

- Shape: object { cursor?: string; limit?: integer }

### `RuntimeHealthReport`

- Shape: object { components: array<{ dependencies?: array<{ details?: object; name: string; status: enum("healthy", "unhealthy", "unknown") }>; details?: object; liveness: enum("alive", "dead", "unknown"); name: string; readiness: enum("ready", "degraded", "not_ready", "unknown") }>; dependencies: array<{ details?: object; name: string; status: enum("healthy", "unhealthy", "unknown") }>; deploymentId: string; details: object | null; environment: string; environmentId: string | null; id: string; liveness: enum("alive", "dead", "unknown"); previousReadiness: enum("ready", "degraded", "not_ready", "unknown") | null; readiness: enum("ready", "degraded", "not_ready", "unknown"); receivedAt: string; reportedAt: string; runner: string; serviceId: string; transition: enum("first", "changed", "unchanged") }

### `RuntimeHealthReportInput`

- Shape: object { components: array<{ dependencies?: array<{ details?: object; name: string; status: enum("healthy", "unhealthy", "unknown") }>; details?: object; liveness: enum("alive", "dead", "unknown"); name: string; readiness: enum("ready", "degraded", "not_ready", "unknown") }>; details?: object; reportedAt?: string; runner: string }

### `RuntimeInfo`

- Shape: object { features: array<enum("identity", "discovery", "config", "flags", "logs", "metrics", "health", "processes", "jobs", "schedules", "events", "storage", "usage", "database", "secrets", "auth", "access_log", "gateway", "network", "webhooks", "cdn", "sidecars")>; maxProtocolVersion: const 1; minProtocolVersion: const 1; protocolVersion: const 1 }

### `RuntimeJob`

- Shape: object { attempts: integer; cancelledAt: string | null; completedAt: string | null; createdAt: string; deploymentId: string; environment: string; error: string | null; expiresAt: string; id: string; leaseExpiresAt: string | null; leaseOwner: string | null; maxAttempts: integer; name: string; payload: object; result: unknown | null; runAt: string; serviceId: string; status: enum("queued", "leased", "completed", "failed", "cancelled"); timeoutMs: integer; ttlSeconds: integer; updatedAt: string; workloadId: string }

### `RuntimeJobAwaitInput`

- Shape: object { timeoutMs?: integer }

### `RuntimeJobEnqueueInput`

- Shape: object { maxAttempts?: integer; name: string; payload?: object; timeoutMs?: integer; ttlSeconds?: integer }

### `RuntimeJobsList`

- Shape: object { deploymentId: string; environment: string; generatedAt: string; jobs: array<{ attempts: integer; cancelledAt: string | null; completedAt: string | null; createdAt: string; deploymentId: string; environment: string; error: string | null; expiresAt: string; id: string; leaseExpiresAt: string | null; leaseOwner: string | null; maxAttempts: integer; name: string; payload: object; result: unknown | null; runAt: string; serviceId: string; status: enum("queued", "leased", "completed", "failed", "cancelled"); timeoutMs: integer; ttlSeconds: integer; updatedAt: string; workloadId: string }>; nextCursor: string | null; serviceId: string; truncated: boolean }

### `RuntimeJobsListQuery`

- Shape: object { cursor?: string; limit?: integer; status?: enum("queued", "leased", "completed", "failed", "cancelled") }

### `RuntimeLifecycleEvent`

- Shape: object { category: enum("lifecycle", "child", "job", "schedule", "custom"); deploymentId: string; environment: string; eventId: string; payload: object; publishedAt: string; sequence: string; serviceId: string; source: enum("publish", "process", "job", "schedule", "system"); type: string }

### `RuntimeLifecycleStreamQuery`

- Shape: object { after?: string; category?: enum("lifecycle", "child", "job", "schedule", "custom"); tail?: integer }

### `RuntimeLogEmitInput`

- Shape: object { lines: array<{ at?: string; fields?: object; level: enum("debug", "info", "warn", "error"); message: string; spanId?: string; stream?: enum("stdout", "stderr"); traceId?: string }>; traceparent?: string }

### `RuntimeLogEmitResult`

- Shape: object { accepted: integer; duplicates: integer; firstId: string | null; lastId: string | null; receivedAt: string }

### `RuntimeLogHistoryLine`

- Shape: object { at: string; containerId: string; containerName: string; deploymentId: string | null; environment: string | null; fields: object; id: string; level: enum("debug", "info", "warn", "error"); message: string; receivedAt: string; serviceId: string | null; source: string; spanId: string | null; stream: enum("stdout", "stderr"); traceId: string | null; traceparent: string | null }

### `RuntimeLogHistoryPage`

- Shape: object { generatedAt: string; lines: array<{ at: string; containerId: string; containerName: string; deploymentId: string | null; environment: string | null; fields: object; id: string; level: enum("debug", "info", "warn", "error"); message: string; receivedAt: string; serviceId: string | null; source: string; spanId: string | null; stream: enum("stdout", "stderr"); traceId: string | null; traceparent: string | null }>; nextCursor: string | null; retentionFrom: string; truncated: boolean }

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

### `RuntimeLogTailEvent`

- Shape: { line: { at: string; containerId: string; containerName: string; cursor: string; fields?: object; format: enum("text", "structured", "json", "fields"); id: string; level: enum("trace", "debug", "info", "warn", "error", "fatal"); message?: string; source: enum("docker", "kubernetes", "nomad", "process", "local-file"); stream: enum("stdout", "stderr"); text?: string; truncated?: boolean }; type: const "line" } | { code: enum("log_source_unavailable", "log_stream_failed", "cursor_expired", "cursor_invalid", "backpressure"); details?: object; message: string; reason?: string; retryable: boolean; type: const "error" } | { at: string; cursor: string | null; reason: enum("completed", "until_reached", "source_closed", "cancelled", "backpressure"); type: const "end" }

### `RuntimeLogTailLine`

- Shape: object { at: string; containerId: string; containerName: string; cursor: string; fields?: object; format: enum("text", "structured", "json", "fields"); id: string; level: enum("trace", "debug", "info", "warn", "error", "fatal"); message?: string; source: enum("docker", "kubernetes", "nomad", "process", "local-file"); stream: enum("stdout", "stderr"); text?: string; truncated?: boolean }

### `RuntimeLogTailQuery`

- Shape: object { after?: string; fields?: string; follow?: boolean; level?: enum("trace", "debug", "info", "warn", "error", "fatal"); maxBuffer?: integer; mode?: enum("text", "structured", "json", "fields"); since?: string; stream?: enum("stdout", "stderr"); tail?: integer; text?: string; until?: string }

### `RuntimeLogTailStream`

- Shape: string
- Description: Server-sent event stream. Message frames are `event: message`, `id: <opaque tail cursor>`, `data: <runtimeLogTailEvent JSON>` where `type` is `line`, `error` or `end`; heartbeat comments use `:`, terminal frames use `event: close` or `event: error`.

### `RuntimeLogsPage`

- Shape: object { lines: array<{ at: string; containerId: string; containerName: string; id: string; level: enum("info", "warn", "error"); stream: enum("stdout", "stderr"); text: string }>; truncated: boolean }

### `RuntimeMetricCollector`

- Shape: object { availability: enum("available", "unavailable", "refused", "not_checked"); dependency?: string | null; enabled: boolean; id: enum("metric-history", "kubernetes-logs", "kubernetes-metrics", "nomad-logs", "nomad-metrics"); kind: enum("history", "logs", "metrics"); lastRun?: { counts?: { failed?: integer; logs?: integer; pruned?: integer; rollups?: integer; samples?: integer; skipped?: integer }; dependency?: string | null; error?: string | null; finishedAt?: string | null; refusalReason?: string | null; startedAt: string; status: enum("succeeded", "partial", "failed", "skipped", "refused") } | null; manualPath?: string | null; provider: enum("runtime", "kubernetes", "nomad"); refusalReason?: string | null; state?: { checkpoint?: object | null; cursor?: object | null; lastError?: string | null; lastSuccessAt?: string | null; leaseExpiresAt?: string | null; leaseOwner?: string | null } }

### `RuntimeMetricCollectorParams`

- Shape: object { collectorId: enum("metric-history", "kubernetes-logs", "kubernetes-metrics", "nomad-logs", "nomad-metrics") }

### `RuntimeMetricCollectorRunInput`

- Shape: object { at?: string }

### `RuntimeMetricCollectorRunResult`

- Shape: object { collector: { availability: enum("available", "unavailable", "refused", "not_checked"); dependency?: string | null; enabled: boolean; id: enum("metric-history", "kubernetes-logs", "kubernetes-metrics", "nomad-logs", "nomad-metrics"); kind: enum("history", "logs", "metrics"); lastRun?: { counts?: { failed?: integer; logs?: integer; pruned?: integer; rollups?: integer; samples?: integer; skipped?: integer }; dependency?: string | null; error?: string | null; finishedAt?: string | null; refusalReason?: string | null; startedAt: string; status: enum("succeeded", "partial", "failed", "skipped", "refused") } | null; manualPath?: string | null; provider: enum("runtime", "kubernetes", "nomad"); refusalReason?: string | null; state?: { checkpoint?: object | null; cursor?: object | null; lastError?: string | null; lastSuccessAt?: string | null; leaseExpiresAt?: string | null; leaseOwner?: string | null } }; run: { counts?: { failed?: integer; logs?: integer; pruned?: integer; rollups?: integer; samples?: integer; skipped?: integer }; dependency?: string | null; error?: string | null; finishedAt?: string | null; id: string | null; refusalReason?: string | null; startedAt: string; status: enum("succeeded", "partial", "failed", "skipped", "refused") } }

### `RuntimeMetricCollectors`

- Shape: object { collectors: array<{ availability: enum("available", "unavailable", "refused", "not_checked"); dependency?: string | null; enabled: boolean; id: enum("metric-history", "kubernetes-logs", "kubernetes-metrics", "nomad-logs", "nomad-metrics"); kind: enum("history", "logs", "metrics"); lastRun?: { counts?: { failed?: integer; logs?: integer; pruned?: integer; rollups?: integer; samples?: integer; skipped?: integer }; dependency?: string | null; error?: string | null; finishedAt?: string | null; refusalReason?: string | null; startedAt: string; status: enum("succeeded", "partial", "failed", "skipped", "refused") } | null; manualPath?: string | null; provider: enum("runtime", "kubernetes", "nomad"); refusalReason?: string | null; state?: { checkpoint?: object | null; cursor?: object | null; lastError?: string | null; lastSuccessAt?: string | null; leaseExpiresAt?: string | null; leaseOwner?: string | null } }>; generatedAt: string }

### `RuntimeMetricEmitInput`

- Shape: object { idempotencyKey?: string; points: array<{ at?: string; kind: enum("gauge", "counter"); labels?: object; name: string; value: number }> }

### `RuntimeMetricEmitResult`

- Shape: object { accepted: integer; duplicates: integer; firstAt?: string; lastAt?: string; receivedAt: string; rejected?: integer; sampleIds?: array<string> }

### `RuntimeMetricScrapeConfig`

- Shape: object { applied: boolean; authSecretConfigured: boolean; authSecretRefMasked: string | null; configured: boolean; enabled: boolean; intervalSeconds: integer; labels: object; path: string; port: integer; provider: { available: boolean; dependency?: string; manualPath?: string; reason?: string; status: enum("available", "unavailable", "refused", "not_checked") }; scheme: enum("http", "https"); source: enum("runtime-app", "none"); timeoutMs: integer; updatedAt: string | null; version: integer }

### `RuntimeMetricScrapeConfigDeleteResult`

- Shape: object { deleted: boolean }

### `RuntimeMetricScrapeConfigSetInput`

- Shape: object { authSecretRef?: string | null; enabled: boolean; expectedVersion?: integer; intervalSeconds: integer; labels?: object; path: string; port: integer; scheme: enum("http", "https"); timeoutMs: integer }

### `RuntimeMetricStreamEvent`

- Shape: { cursor: string; histogram?: { avg: number; bucketStart: string; count: integer; max: number; min: number; sum: number }; sample: { at: string; cursor: string; id?: string; kind: enum("gauge", "counter"); labels: object; metric: string; value: number }; type: const "sample" } | { code: enum("metrics_stream_failed", "cursor_invalid", "backpressure"); details?: object; message: string; reason?: string; retryable: boolean; type: const "error" } | { at: string; cursor: string; reason: string; type: const "end" }

### `RuntimeMetricStreamQuery`

- Shape: object { after?: string; bucketSeconds?: integer; follow?: boolean; labels?: string; metric?: string; mode?: enum("raw", "histogram"); since?: string; tail?: integer; until?: string }

### `RuntimeMetricsCatalog`

- Shape: object { deploymentId: string; environment: string; generatedAt: string; metrics: array<{ kind: enum("gauge", "counter"); name: string; newestAt: string | null; oldestAt: string | null; seriesCount: integer }>; serviceId: string }

### `RuntimeMetricsScrape`

- Shape: object { configured: const true; deploymentId: string; descriptor: { enabled: boolean; intervalSeconds: number; labels: object; path: string; port: integer; scheme: enum("http", "https") }; environment: string; generatedAt: string; serviceId: string; source: enum("service", "project", "none") }

### `RuntimeMetricsSeries`

- Shape: object { aggregation: const "avg"; coverage: enum("full", "partial", "none"); deploymentId: string; environment: string; from: string; generatedAt: string; metric: string; points: array<{ at: string; avg: number; max: number; min: number; samples: integer; sum: number }>; retentionFrom: string | null; sampleCount: integer; serviceId: string; source: enum("raw", "rollup", "none"); stepSeconds: integer; to: string }

### `RuntimeMetricsSeriesQuery`

- Shape: object { from?: string; labels?: string; metric: string; range?: enum("1h", "6h", "24h", "7d", "30d"); stepSeconds?: integer; to?: string }

### `RuntimeMetricsStream`

- Shape: string
- Description: Server-sent event stream. Message frames are `event: message`, `id: <opaque msm_ cursor>`, `data: <runtimeMetricStreamEvent JSON>` where `type` is `sample`, `error` or `end`; heartbeat comments use `:`, terminal frames use `event: close` or `event: error`.

### `RuntimePaginationPage`

- Shape: object { items: array<unknown>; nextCursor: string | null }

### `RuntimePeerAssertionMintInput`

- Shape: object { audience: string; scopes: array<string>; targetServiceId: string; ttlSeconds?: integer }

### `RuntimePeerAssertionMintOutput`

- Shape: object { assertion: string; audience: string; expiresAt: string; keyGeneration: integer; keyId: string; sourceServiceId: string; targetServiceId: string; tokenType: const "Bearer" }

### `RuntimePeerAssertionVerifyInput`

- Shape: object { assertion: string; audience: string }

### `RuntimePeerAssertionVerifyOutput`

- Shape: object { audience: string; deploymentId: string; environment: string; environmentId: string; expiresAt: string; issuedAt: string; jti: string; keyGeneration: integer; keyId: string; organizationId: string; projectId: string; requestId: string; scopes: array<string>; sourceServiceId: string; targetServiceId: string; traceparent: string | null; verified: const true; workloadId: string }

### `RuntimePlatformSecretBinding`

- Shape: object { createdAt: string; createdBy: string | null; deploymentId: string | null; environment: string | null; environmentId: string | null; expiresAt: string | null; grantId: string | null; id: string; organizationId: string; pinnedVersion: integer | null; platformSecretId: string; platformSecretKey: string; projectId: string | null; revision: integer; rotatedAt: string | null; serviceId: string; status: enum("active", "revoked", "expired"); updatedAt: string; versionMode: enum("pinned", "latest"); workloadId: string | null }

### `RuntimePlatformSecretBindingsList`

- Shape: object { bindings: array<{ createdAt: string; createdBy: string | null; deploymentId: string | null; environment: string | null; environmentId: string | null; expiresAt: string | null; grantId: string | null; id: string; organizationId: string; pinnedVersion: integer | null; platformSecretId: string; platformSecretKey: string; projectId: string | null; revision: integer; rotatedAt: string | null; serviceId: string; status: enum("active", "revoked", "expired"); updatedAt: string; versionMode: enum("pinned", "latest"); workloadId: string | null }>; generatedAt: string; nextCursor: string | null }

### `RuntimePlatformSecretBindingsListQuery`

- Shape: object { cursor?: string; limit?: integer; status?: enum("active", "revoked", "expired") }

### `RuntimeProcess`

- Shape: object { command: array<string>; containerId: string | null; createdAt: string; deploymentId: string; diskBytes: integer; environment: string; exitCode: integer | null; expiresAt: string | null; health?: { checkedAt: string | null; reason: string | null; source: enum("engine", "none"); status: enum("healthy", "unhealthy", "unknown") }; id: string; image: string; imageDigest: string; lastError: string | null; logConfig: { driver: const "json-file"; maxFile: integer; maxSize: string }; memoryBytes: integer; name: string; nanoCpus: integer; nodeId: string; ownershipLabels: object; pidsLimit: integer; restartCount: integer; serviceId: string; status: enum("starting", "running", "stopped", "failed"); stoppedAt: string | null; updatedAt: string; workloadId: string }

### `RuntimeProcessCreateInput`

- Shape: object { command: array<string>; env?: object; image: string; name?: string; ttlSeconds?: integer }

### `RuntimeProcessExec`

- Shape: object { auditId: string | null; commandDigest: string; durationMs: integer; execId: string; executedAt: string; exitCode: integer; output: string; outputTruncated: boolean; processId: string; timedOut: boolean }

### `RuntimeProcessExecInput`

- Shape: object { command: array<string>; maxOutputBytes?: integer; processId: string; timeoutMs?: integer }

### `RuntimeProcessHealth`

- Shape: object { checkedAt: string | null; reason: string | null; source: enum("engine", "none"); status: enum("healthy", "unhealthy", "unknown") }

### `RuntimeProcessList`

- Shape: object { deploymentId: string; environment: string; generatedAt: string; processes: array<{ command: array<string>; containerId: string | null; createdAt: string; deploymentId: string; diskBytes: integer; environment: string; exitCode: integer | null; expiresAt: string | null; health?: { checkedAt: string | null; reason: string | null; source: enum("engine", "none"); status: enum("healthy", "unhealthy", "unknown") }; id: string; image: string; imageDigest: string; lastError: string | null; logConfig: { driver: const "json-file"; maxFile: integer; maxSize: string }; memoryBytes: integer; name: string; nanoCpus: integer; nodeId: string; ownershipLabels: object; pidsLimit: integer; restartCount: integer; serviceId: string; status: enum("starting", "running", "stopped", "failed"); stoppedAt: string | null; updatedAt: string; workloadId: string }>; quota: { createRateLimitPerMinute: integer; execEnabled: boolean; execRequiresApproval: boolean; killSwitch: boolean; maxChildren: integer }; serviceId: string }

### `RuntimeProcessLog`

- Shape: object { at: string; id: string; level: enum("debug", "info", "warn", "error"); message: string; processId: string; stream: enum("stdout", "stderr") }

### `RuntimeProcessLogLine`

- Shape: object { at: string; id: string; level: enum("debug", "info", "warn", "error"); message: string; processId: string; stream: enum("stdout", "stderr") }

### `RuntimeProcessLogsQuery`

- Shape: object { after?: string; limit?: integer; tail?: integer }

### `RuntimeProcessLogsStream`

- Shape: string
- Description: Server-sent event stream. Message frames are `event: message`, `id: <opaque durable cursor>`, `data: <runtimeProcessLogLine JSON>`; heartbeat comments use `:`, terminal frames use `event: close` or `event: error`.

### `RuntimeProcessPolicy`

- Shape: object { capabilitiesAdd: array<string>; capabilitiesDrop: array<string>; createRateLimitPerMinute: integer; execEnabled: boolean; execRequiresApproval: boolean; killSwitch: boolean; maxChildren: integer; maxCpuNano: integer; maxMemoryBytes: integer; noNewPrivileges: boolean; privileged: boolean; readonlyRootfs: boolean; revision: integer; runAsGid: integer; runAsUid: integer; seccompProfile: enum("RuntimeDefault"); taskCommandAllowlist: array<string> | null }

### `RuntimeProcessPolicyUpdateInput`

- Shape: object { capabilitiesAdd?: array<string>; capabilitiesDrop?: array<string>; createRateLimitPerMinute?: integer; execEnabled?: boolean; execRequiresApproval?: boolean; killSwitch?: boolean; maxChildren?: integer; maxCpuNano?: integer; maxMemoryBytes?: integer; noNewPrivileges?: boolean; privileged?: boolean; readonlyRootfs?: boolean; revision?: integer; runAsGid?: integer; runAsUid?: integer; seccompProfile?: string; taskCommandAllowlist?: array<string> | null }

### `RuntimeProcessSignal`

- Shape: object { signal: enum("SIGTERM", "SIGKILL", "SIGHUP", "SIGINT", "SIGUSR1", "SIGUSR2", "SIGSTOP", "SIGCONT") }

### `RuntimeProcessTask`

- Shape: object { commandDigest: string; createdAt: string; deploymentId: string; environment: string; error: string | null; exitCode: integer | null; expiresAt: string | null; finishedAt: string | null; image: string; imageDigest: string; maxOutputBytes: integer; output: string; outputTruncated: boolean; serviceId: string; startedAt: string | null; status: enum("pending", "running", "succeeded", "failed", "timed_out", "cancelled"); taskId: string; timedOut: boolean; timeoutMs: integer; ttlSeconds: integer }

### `RuntimeProcessTaskInput`

- Shape: object { command: array<string>; maxOutputBytes?: integer; timeoutMs?: integer; ttlSeconds?: integer }

### `RuntimeSchedule`

- Shape: object { command: array<string>; createdAt: string; deploymentId: string; description: string | null; enabled: boolean; environment: string; expression: string; id: string; kind: enum("cron", "interval"); lastRunAt: string | null; name: string; nextRunAt: string | null; overlap: enum("skip", "allow", "replace"); pausedAt: string | null; placement: enum("docker", "kubernetes", "nomad"); rowVersion: integer; runCount: integer; serviceId: string; timezone: string | null; updatedAt: string; workloadId: string }

### `RuntimeScheduleActionInput`

- Shape: object { rowVersion?: integer }

### `RuntimeScheduleCreateInput`

- Shape: object { command?: array<string>; description?: string; expression: string; kind: enum("cron", "interval"); name: string; overlap?: enum("skip", "allow", "replace"); placement?: enum("docker", "kubernetes", "nomad"); timezone?: string }

### `RuntimeScheduleList`

- Shape: object { deploymentId: string; environment: string; generatedAt: string; schedules: array<{ command: array<string>; createdAt: string; deploymentId: string; description: string | null; enabled: boolean; environment: string; expression: string; id: string; kind: enum("cron", "interval"); lastRunAt: string | null; name: string; nextRunAt: string | null; overlap: enum("skip", "allow", "replace"); pausedAt: string | null; placement: enum("docker", "kubernetes", "nomad"); rowVersion: integer; runCount: integer; serviceId: string; timezone: string | null; updatedAt: string; workloadId: string }>; serviceId: string }

### `RuntimeScheduleRun`

- Shape: object { actorId: string | null; actorType: enum("workload", "scheduler"); createdAt: string; deploymentId: string; environment: string; error: string | null; finishedAt: string | null; id: string; jobId: string | null; scheduleId: string; scheduledFor: string | null; serviceId: string; startedAt: string | null; status: enum("enqueued", "succeeded", "failed", "skipped"); trigger: enum("manual", "schedule"); updatedAt: string }

### `RuntimeScheduleRunsList`

- Shape: object { generatedAt: string; nextCursor: string | null; runs: array<{ actorId: string | null; actorType: enum("workload", "scheduler"); createdAt: string; deploymentId: string; environment: string; error: string | null; finishedAt: string | null; id: string; jobId: string | null; scheduleId: string; scheduledFor: string | null; serviceId: string; startedAt: string | null; status: enum("enqueued", "succeeded", "failed", "skipped"); trigger: enum("manual", "schedule"); updatedAt: string }>; scheduleId: string; truncated: boolean }

### `RuntimeScheduleRunsListQuery`

- Shape: object { cursor?: string; limit?: integer }

### `RuntimeScheduleUpdateInput`

- Shape: object { command?: array<string>; description?: string | null; expression?: string; kind?: enum("cron", "interval"); name?: string; overlap?: enum("skip", "allow", "replace"); placement?: enum("docker", "kubernetes", "nomad"); rowVersion?: integer; timezone?: string | null }

### `RuntimeSecretBind`

- Shape: object { binding: { bindingId: string; bindingName: string; expiresAt: string | null; lease: { action: enum("read", "rotate"); expiresAt: string; id: string; issuedAt: string; revokedAt: string | null; status: enum("active", "used", "expired", "revoked", "failed"); usedAt: string | null }; name: string; ref: string; secretVersion: integer; status: enum("active", "revoked", "expired") } }

### `RuntimeSecretBindInput`

- Shape: object { bindingName?: string; expiresSeconds?: integer; name: string; stepUpProof?: string }

### `RuntimeSecretBinding`

- Shape: object { bindingId: string; bindingName: string; expiresAt: string | null; lease: { action: enum("read", "rotate"); expiresAt: string; id: string; issuedAt: string; revokedAt: string | null; status: enum("active", "used", "expired", "revoked", "failed"); usedAt: string | null }; name: string; ref: string; secretVersion: integer; status: enum("active", "revoked", "expired") }

### `RuntimeSecretBindingResolve`

- Shape: object { bindingId: string; lease: { action: enum("read", "rotate"); expiresAt: string; id: string; issuedAt: string; revokedAt: string | null; status: enum("active", "used", "expired", "revoked", "failed"); usedAt: string | null }; platformSecretId: string; platformSecretKey: string; ref: string; resolvedAt: string; secretKind: enum("string", "secret", "file"); value: string; version: integer; versionId: string }

### `RuntimeSecretBindingResolveInput`

- Shape: object { bindingId?: string; ref?: string; stepUpProof: string }

### `RuntimeSecretMetadata`

- Shape: object { isSecret: boolean; key: string; kind: enum("environment_variable", "secret_reference", "external_provider", "platform_secret", "app_owned"); name: string | null; readable: boolean; ref: string; refusal: { code: string; dependency: string | null; manualPath: string | null; reason: string } | null; rotatable: boolean; rotatedAt: string | null; scope: enum("service", "environment", "project_secret"); secretVersion: integer | null; updatedAt: string }

### `RuntimeSecretRead`

- Shape: object { kind: enum("environment_variable", "secret_reference", "external_provider", "platform_secret", "app_owned"); lease: { action: enum("read", "rotate"); expiresAt: string; id: string; issuedAt: string; revokedAt: string | null; status: enum("active", "used", "expired", "revoked", "failed"); usedAt: string | null }; ref: string; revealedAt: string; value: string }

### `RuntimeSecretReadInput`

- Shape: object { ref?: string; refs?: array<string> }

### `RuntimeSecretRevoke`

- Shape: object { ref: string; revoked: const true; revokedBindingIds: array<string>; revokedLeaseIds: array<string> }

### `RuntimeSecretRevokeInput`

- Shape: object { bindingId?: string; name: string; reason?: string }

### `RuntimeSecretRotate`

- Shape: object { kind: enum("environment_variable", "secret_reference", "external_provider", "platform_secret", "app_owned"); lease: { action: enum("read", "rotate"); expiresAt: string; id: string; issuedAt: string; revokedAt: string | null; status: enum("active", "used", "expired", "revoked", "failed"); usedAt: string | null }; ref: string; revokedLeaseIds: array<string>; rotated: const true; rotatedAt: string; secretVersion: integer }

### `RuntimeSecretRotateInput`

- Shape: object { ref: string }

### `RuntimeSecretWrite`

- Shape: object { createdAt: string; name: string; ref: string; rotatedAt: string | null; sizeBytes: integer; status: const "active"; version: integer }

### `RuntimeSecretWriteInput`

- Shape: object { expectedVersion?: integer; name: string; stepUpProof?: string; value: string }

### `RuntimeSecretsList`

- Shape: object { deploymentId: string; environment: string; generatedAt: string; secrets: array<{ isSecret: boolean; key: string; kind: enum("environment_variable", "secret_reference", "external_provider", "platform_secret", "app_owned"); name: string | null; readable: boolean; ref: string; refusal: { code: string; dependency: string | null; manualPath: string | null; reason: string } | null; rotatable: boolean; rotatedAt: string | null; scope: enum("service", "environment", "project_secret"); secretVersion: integer | null; updatedAt: string }>; serviceId: string }

### `RuntimeService`

- Shape: object { deploymentId: string | null; endpoint: string; healthy: boolean; name: string; replicas: integer }

### `RuntimeSidecar`

- Shape: object { command: array<string>; containerId: string | null; createdAt: string; deploymentId: string; diskBytes: integer; environment: string; exitCode: integer | null; expiresAt: string | null; health?: { reason: string | null; source: enum("engine", "none"); status: enum("healthy", "unhealthy", "unknown") } | null; id: string; image: string; imageDigest: string; lastError: string | null; memoryBytes: integer; name: string; nanoCpus: integer; nodeId: string; ownershipLabels: object; parentProcessId: string | null; pidsLimit: integer; removedAt: string | null; restartCount: integer; serviceId: string; spec: { env?: object; envRefs?: array<{ name: string; secretRef: string }>; hardening?: { capabilitiesAdd?: array<string>; capabilitiesDrop?: array<string>; noNewPrivileges?: boolean; privileged?: boolean; readonlyRootfs?: boolean; runAsGid?: integer; runAsUid?: integer; seccompProfile?: string }; ports?: array<{ port: integer; protocol: enum("tcp", "udp") }>; readiness?: { failureThreshold?: integer; httpGet?: { path: string; port: integer }; initialDelaySeconds?: integer; tcpSocket?: { port: integer }; timeoutSeconds?: integer }; resources?: { diskBytes?: integer; memoryBytes?: integer; nanoCpus?: integer; pidsLimit?: integer }; restartPolicy: enum("no", "on_failure", "always"); ttlSeconds: integer; volumes?: array<{ mountPath: string; name: string; sizeBytes?: integer }> }; status: enum("starting", "running", "stopped", "failed", "removed"); stoppedAt: string | null; updatedAt: string; workloadId: string }

### `RuntimeSidecarCreateInput`

- Shape: object { command: array<string>; env?: object; envRefProofs?: object; envRefs?: array<{ name: string; secretRef: string }>; hardening?: { capabilitiesAdd?: array<string>; capabilitiesDrop?: array<string>; noNewPrivileges?: boolean; privileged?: boolean; readonlyRootfs?: boolean; runAsGid?: integer; runAsUid?: integer; seccompProfile?: string }; image: string; name?: string; parentProcessId?: string; ports?: array<{ port: integer; protocol: enum("tcp", "udp") }>; readiness?: { failureThreshold?: integer; httpGet?: { path: string; port: integer }; initialDelaySeconds?: integer; tcpSocket?: { port: integer }; timeoutSeconds?: integer }; resources?: { diskBytes?: integer; memoryBytes?: integer; nanoCpus?: integer; pidsLimit?: integer }; restartPolicy?: enum("no", "on_failure", "always"); ttlSeconds?: integer; volumes?: array<{ mountPath: string; name: string; sizeBytes?: integer }> }

### `RuntimeSidecarLogs`

- Shape: object { generatedAt: string; lines: array<{ at: string; id: string; level: enum("debug", "info", "warn", "error"); message: string; sidecarId: string; stream: enum("stdout", "stderr") }>; sidecarId: string }

### `RuntimeSidecarLogsQuery`

- Shape: object { after?: string; limit?: integer; tail?: integer }

### `RuntimeSidecarRemove`

- Shape: object { removed: const true }

### `RuntimeSidecarsList`

- Shape: object { deploymentId: string; environment: string; generatedAt: string; quota: { active: integer; maxSidecars: integer }; serviceId: string; sidecars: array<{ command: array<string>; containerId: string | null; createdAt: string; deploymentId: string; diskBytes: integer; environment: string; exitCode: integer | null; expiresAt: string | null; health?: { reason: string | null; source: enum("engine", "none"); status: enum("healthy", "unhealthy", "unknown") } | null; id: string; image: string; imageDigest: string; lastError: string | null; memoryBytes: integer; name: string; nanoCpus: integer; nodeId: string; ownershipLabels: object; parentProcessId: string | null; pidsLimit: integer; removedAt: string | null; restartCount: integer; serviceId: string; spec: { env?: object; envRefs?: array<{ name: string; secretRef: string }>; hardening?: { capabilitiesAdd?: array<string>; capabilitiesDrop?: array<string>; noNewPrivileges?: boolean; privileged?: boolean; readonlyRootfs?: boolean; runAsGid?: integer; runAsUid?: integer; seccompProfile?: string }; ports?: array<{ port: integer; protocol: enum("tcp", "udp") }>; readiness?: { failureThreshold?: integer; httpGet?: { path: string; port: integer }; initialDelaySeconds?: integer; tcpSocket?: { port: integer }; timeoutSeconds?: integer }; resources?: { diskBytes?: integer; memoryBytes?: integer; nanoCpus?: integer; pidsLimit?: integer }; restartPolicy: enum("no", "on_failure", "always"); ttlSeconds: integer; volumes?: array<{ mountPath: string; name: string; sizeBytes?: integer }> }; status: enum("starting", "running", "stopped", "failed", "removed"); stoppedAt: string | null; updatedAt: string; workloadId: string }> }

### `RuntimeStepUpIssueInput`

- Shape: object { action: enum("secret.resolve", "secret.bind", "secret.reveal", "secret.write"); resourceRef: string }

### `RuntimeStepUpProof`

- Shape: object { action: enum("secret.resolve", "secret.bind", "secret.reveal", "secret.write"); expiresAt: string; issuedAt: string; nonce: string; proof: string; proofId: string; resourceRef: string }

### `RuntimeStorageCredentialRedeem`

- Shape: object { bucketId: string; bucketName: string; credentials: { accessKeyId: string; secretAccessKey: string; sessionToken: string }; endpoint: string; expiresAt: string; forcePathStyle: boolean; issuedAt: string; leaseId: string; prefix: string | null; ref: string; region: string; revokedPriorLeaseIds: array<string>; status: enum("active", "expired", "revoked") }

### `RuntimeStorageCredentialRedeemInput`

- Shape: object { ref: string; ttlSeconds?: integer }

### `RuntimeStorageFreeSpaceQuery`

- Shape: object { staleAfterMs?: integer; volumeName?: string; warnFreeBytes?: integer; warnFreePercent?: number }

### `RuntimeStoragePresign`

- Shape: object { expiresAt: string; key: string; method: enum("GET", "PUT"); ttlSeconds: integer; url: string }

### `RuntimeStoragePresignInput`

- Shape: object { contentType?: string; expiresSeconds?: integer; key: string }

### `RuntimeStorageVolumeStat`

- Shape: object { collectedAt: string | null; dependency: string | null; freeBytes: integer | null; inodesFree: integer | null; inodesTotal: integer | null; manualPath: string | null; mountPath: string; provider: enum("local", "volume", "nfs", "s3", "unknown"); reason: string | null; staleAfterMs: integer; status: enum("ok", "stale", "unknown"); totalBytes: integer | null; usedBytes: integer | null; volumeName: string; warnings: array<{ code: enum("free_space_low", "free_space_critical", "inodes_low"); message: string; thresholdBytes: integer | null; thresholdPercent: number | null }> }

### `RuntimeStorageVolumeStats`

- Shape: object { deploymentId: string; environment: string; generatedAt: string; serviceId: string; volumes: array<{ collectedAt: string | null; dependency: string | null; freeBytes: integer | null; inodesFree: integer | null; inodesTotal: integer | null; manualPath: string | null; mountPath: string; provider: enum("local", "volume", "nfs", "s3", "unknown"); reason: string | null; staleAfterMs: integer; status: enum("ok", "stale", "unknown"); totalBytes: integer | null; usedBytes: integer | null; volumeName: string; warnings: array<{ code: enum("free_space_low", "free_space_critical", "inodes_low"); message: string; thresholdBytes: integer | null; thresholdPercent: number | null }> }> }

### `RuntimeStorageVolumes`

- Shape: object { deploymentId: string; environment: string; generatedAt: string; objectStore: { bucketId: string; bucketName: string; endpoint: string; forcePathStyle: boolean; prefix: string | null; region: string } | null; serviceId: string; storageType: enum("volume", "local", "nfs", "s3") | null; volumes: array<{ freeSpace: { bytes: integer | null; reason: string | null; status: enum("known", "unknown") }; mountPath: string; name: string; readOnly: boolean; storageType: enum("volume", "local", "nfs") }> }

### `RuntimeUsage`

- Shape: object { bucketSeconds: const 60; generatedAt: string; quota: { fetchedAt?: string; leaseRetryAfterMs?: integer; maxConcurrency: integer; maxStreams: integer; mutationMax: integer; mutationWindowMs: integer; policyId?: string | null; remaining: { mutations: integer | null; requests: integer | null }; requestMax: integer; requestWindowMs: integer; revision?: integer | null; scopeKind?: enum("organization", "project", "environment", "service", "workload") | null; scopeRef?: string | null; source: enum("runtime_defaults", "runtime_policy"); used: { mutations: integer | null; requests: integer | null } }; range: enum("1h", "24h", "7d", "30d"); sampleCount: integer; series: array<{ bucketStart: string; bytesIn: integer; bytesOut: integer; mutations: integer; rateLimitRefusals: integer; requests: integer; sampleCount: integer; streamOpens: integer }>; totals: { bytesIn: integer; bytesOut: integer; mutations: integer; rateLimitRefusals: integer; requests: integer; sampleCount: integer; streamOpens: integer } | null }

### `RuntimeUsageQuery`

- Shape: object { range?: enum("1h", "24h", "7d", "30d") }

### `RuntimeUsageRead`

- Shape: object { bucketSeconds: const 60; generatedAt: string; range: enum("1h", "24h", "7d", "30d"); sampleCount: integer; series: array<{ bucketStart: string; bytesIn: integer; bytesOut: integer; mutations: integer; rateLimitRefusals: integer; requests: integer; sampleCount: integer; streamOpens: integer }>; totals: { bytesIn: integer; bytesOut: integer; mutations: integer; rateLimitRefusals: integer; requests: integer; sampleCount: integer; streamOpens: integer } | null }

### `RuntimeUsageRecordInput`

- Shape: object { samples: array<{ bucketStart: string; bytesIn: integer; bytesOut: integer; mutations: integer; procedure?: string; rateLimitRefusals: integer; requests: integer; sampleKey: string; streamOpens: integer }> }

### `RuntimeUsageRecordResult`

- Shape: object { recorded: integer }

### `RuntimeVersionMismatchError`

- Shape: object { actualVersion?: string | number; code: const "FAILED_PRECONDITION"; data?: unknown; details?: object; maxVersion: integer; message: string; minVersion: integer; reason?: string; requestId: string; retryAfterMs?: integer; retryable?: boolean }

### `RuntimeVolumeBackup`

- Shape: object { checksum: string | null; compression: enum("none", "gzip", "zstd"); createdAt: string; createdBy: string | null; credentialRef: string | null; deletedAt: string | null; destination: enum("local", "s3"); error: string | null; id: string; manifest: object; provider: enum("local", "docker", "kubernetes", "nomad", "s3"); sizeBytes: integer; status: enum("pending", "running", "ready", "failed"); storageLocation: string; updatedAt: string; volumeName: string }

### `RuntimeVolumeBackupCreate`

- Shape: object { backup: { checksum: string | null; compression: enum("none", "gzip", "zstd"); createdAt: string; createdBy: string | null; credentialRef: string | null; deletedAt: string | null; destination: enum("local", "s3"); error: string | null; id: string; manifest: object; provider: enum("local", "docker", "kubernetes", "nomad", "s3"); sizeBytes: integer; status: enum("pending", "running", "ready", "failed"); storageLocation: string; updatedAt: string; volumeName: string }; run: { backupId: string | null; error: string | null; finishedAt: string | null; id: string; kind: enum("backup", "restore", "delete", "drill"); startedAt: string; status: enum("pending", "running", "succeeded", "failed", "refused") } }

### `RuntimeVolumeBackupCreateInput`

- Shape: object { compression?: enum("none", "gzip", "zstd"); destination?: enum("local", "s3"); provider?: enum("local", "docker", "kubernetes", "nomad", "s3"); volumeName: string }

### `RuntimeVolumeBackupDelete`

- Shape: object { backupId: string; deleted: const true }

### `RuntimeVolumeBackupDrill`

- Shape: object { backupId: string; checksumVerified: boolean; manifestValid: boolean; message: string; restoredFileCount: integer | null; run: { backupId: string | null; error: string | null; finishedAt: string | null; id: string; kind: enum("backup", "restore", "delete", "drill"); startedAt: string; status: enum("pending", "running", "succeeded", "failed", "refused") }; status: enum("succeeded", "failed") }

### `RuntimeVolumeBackupList`

- Shape: object { backups: array<{ checksum: string | null; compression: enum("none", "gzip", "zstd"); createdAt: string; createdBy: string | null; credentialRef: string | null; deletedAt: string | null; destination: enum("local", "s3"); error: string | null; id: string; manifest: object; provider: enum("local", "docker", "kubernetes", "nomad", "s3"); sizeBytes: integer; status: enum("pending", "running", "ready", "failed"); storageLocation: string; updatedAt: string; volumeName: string }>; generatedAt: string; nextCursor: string | null }

### `RuntimeVolumeBackupListQuery`

- Shape: object { cursor?: string; limit?: integer; volumeName?: string }

### `RuntimeVolumeBackupRestore`

- Shape: object { backupId: string; message: string; restoredAt: string; run: { backupId: string | null; error: string | null; finishedAt: string | null; id: string; kind: enum("backup", "restore", "delete", "drill"); startedAt: string; status: enum("pending", "running", "succeeded", "failed", "refused") }; source?: string; volumeName: string }

### `RuntimeVolumeBackupRestoreInput`

- Shape: object { confirm: const true; targetVolumeName?: string }

### `RuntimeVolumeBackupRun`

- Shape: object { backupId: string | null; error: string | null; finishedAt: string | null; id: string; kind: enum("backup", "restore", "delete", "drill"); startedAt: string; status: enum("pending", "running", "succeeded", "failed", "refused") }

### `RuntimeVolumeSnapshotBackupInput`

- Shape: object { provider: enum("kubernetes", "nomad"); snapshotClass?: string; volumeName: string }

### `RuntimeVolumeSnapshotDelete`

- Shape: object { deleted: const true; operation: { artifactRef: string | null; checksum: string | null; createdAt: string; deploymentId: string; environment: string; error: string | null; externalName: string | null; externalNamespace: string | null; externalUid: string | null; finishedAt: string | null; id: string; kind: enum("backup", "restore", "delete", "status"); provider: enum("kubernetes", "nomad"); refusal: { code: string; dependency: string | null; manualPath: string | null; message: string } | null; restoreTargetVolume: string | null; serviceId: string; sizeBytes: integer; snapshotClass: string | null; startedAt: string; status: enum("pending", "running", "ready", "failed", "refused"); updatedAt: string; volumeName: string } }

### `RuntimeVolumeSnapshotOperation`

- Shape: object { artifactRef: string | null; checksum: string | null; createdAt: string; deploymentId: string; environment: string; error: string | null; externalName: string | null; externalNamespace: string | null; externalUid: string | null; finishedAt: string | null; id: string; kind: enum("backup", "restore", "delete", "status"); provider: enum("kubernetes", "nomad"); refusal: { code: string; dependency: string | null; manualPath: string | null; message: string } | null; restoreTargetVolume: string | null; serviceId: string; sizeBytes: integer; snapshotClass: string | null; startedAt: string; status: enum("pending", "running", "ready", "failed", "refused"); updatedAt: string; volumeName: string }

### `RuntimeVolumeSnapshotOperationEnvelope`

- Shape: object { operation: { artifactRef: string | null; checksum: string | null; createdAt: string; deploymentId: string; environment: string; error: string | null; externalName: string | null; externalNamespace: string | null; externalUid: string | null; finishedAt: string | null; id: string; kind: enum("backup", "restore", "delete", "status"); provider: enum("kubernetes", "nomad"); refusal: { code: string; dependency: string | null; manualPath: string | null; message: string } | null; restoreTargetVolume: string | null; serviceId: string; sizeBytes: integer; snapshotClass: string | null; startedAt: string; status: enum("pending", "running", "ready", "failed", "refused"); updatedAt: string; volumeName: string } }

### `RuntimeVolumeSnapshotRestoreInput`

- Shape: object { confirm: const true; targetVolumeName?: string }

### `RuntimeVolumeSnapshotsList`

- Shape: object { generatedAt: string; nextCursor: string | null; operations: array<{ artifactRef: string | null; checksum: string | null; createdAt: string; deploymentId: string; environment: string; error: string | null; externalName: string | null; externalNamespace: string | null; externalUid: string | null; finishedAt: string | null; id: string; kind: enum("backup", "restore", "delete", "status"); provider: enum("kubernetes", "nomad"); refusal: { code: string; dependency: string | null; manualPath: string | null; message: string } | null; restoreTargetVolume: string | null; serviceId: string; sizeBytes: integer; snapshotClass: string | null; startedAt: string; status: enum("pending", "running", "ready", "failed", "refused"); updatedAt: string; volumeName: string }> }

### `RuntimeVolumeSnapshotsListQuery`

- Shape: object { cursor?: string; limit?: integer; provider?: enum("kubernetes", "nomad"); status?: enum("pending", "running", "ready", "failed", "refused"); volumeName?: string }

### `RuntimeWebhookEndpointCreate`

- Shape: object { endpoint: { createdAt: string; enabled: boolean; eventFilters: array<string>; forwardTimeoutMs: integer; id: string; maxBodyBytes: integer; name: string; publicBaseUrlConfigured: boolean; publicPath: string | null; rateLimitPerMinute: integer; signingSecretRotatedAt: string | null; updatedAt: string }; publicPath: string; publicToken: string; signatureHeader: string; signingSecret: string; webhookSecretHeader: string }

### `RuntimeWebhookEndpointCreateInput`

- Shape: object { enabled?: boolean; eventFilters?: array<string>; forwardTimeoutMs?: integer; maxBodyBytes?: integer; name: string; rateLimitPerMinute?: integer }

### `RuntimeWebhookEndpointDelete`

- Shape: object { deleted: const true }

### `RuntimeWebhookEndpointRotateSecret`

- Shape: object { endpoint: { createdAt: string; enabled: boolean; eventFilters: array<string>; forwardTimeoutMs: integer; id: string; maxBodyBytes: integer; name: string; publicBaseUrlConfigured: boolean; publicPath: string | null; rateLimitPerMinute: integer; signingSecretRotatedAt: string | null; updatedAt: string }; publicPath: string | null; publicToken: string | null; signingSecret: string }

### `RuntimeWebhookEndpointRotateSecretInput`

- Shape: object { rotateToken?: boolean }

### `RuntimeWebhookEndpointsList`

- Shape: object { deploymentId: string; endpoints: array<{ createdAt: string; enabled: boolean; eventFilters: array<string>; forwardTimeoutMs: integer; id: string; maxBodyBytes: integer; name: string; publicBaseUrlConfigured: boolean; publicPath: string | null; rateLimitPerMinute: integer; signingSecretRotatedAt: string | null; updatedAt: string }>; environment: string; generatedAt: string; serviceId: string }

### `RuntimeWebhookInboundDeliveries`

- Shape: object { deliveries: array<{ attempts: integer; bodySha256: string; bodySizeBytes: integer; completedAt: string | null; durationMs: integer | null; endpointId: string; eventType: string | null; forwardStatusCode: integer | null; httpStatus: integer | null; id: string; idempotencyKey: string | null; lastError: string | null; receivedAt: string; refusal: { code: string; dependency: string; manualPath: string; message: string } | null; signatureVerified: boolean; status: enum("received", "forwarded", "failed", "refused", "rejected", "rate_limited", "ignored") }>; generatedAt: string; nextCursor: string | null }

### `RuntimeWebhookInboundDeliveriesQuery`

- Shape: object { cursor?: string; endpointId?: string; limit?: integer; status?: enum("received", "forwarded", "failed", "refused", "rejected", "rate_limited", "ignored") }

### `RuntimeWebhookOutboundDeliveries`

- Shape: object { deliveries: array<{ attempts: integer; completedAt: string | null; createdAt: string; deliveredAt: string | null; eventId: string; eventType: string; id: string; lastError: string | null; lastStatusCode: integer | null; maxAttempts: integer; nextAttemptAt: string | null; payload: object; refusal: { code: string; dependency: string; manualPath: string; message: string } | null; status: enum("pending", "delivering", "retrying", "delivered", "failed", "dead_letter", "refused"); subscriptionId: string; updatedAt: string }>; generatedAt: string; nextCursor: string | null }

### `RuntimeWebhookOutboundDeliveriesQuery`

- Shape: object { cursor?: string; limit?: integer; status?: enum("pending", "delivering", "retrying", "delivered", "failed", "dead_letter", "refused"); subscriptionId?: string }

### `RuntimeWebhookSubscriptionCreate`

- Shape: object { signatureHeader: string; signingSecret: string; subscription: { backoffBaseMs: integer; backoffMaxMs: integer; createdAt: string; enabled: boolean; eventFilters: array<string>; id: string; maxAttempts: integer; name: string; secretRotatedAt: string | null; timeoutMs: integer; updatedAt: string; url: string } }

### `RuntimeWebhookSubscriptionCreateInput`

- Shape: object { backoffBaseMs?: integer; backoffMaxMs?: integer; enabled?: boolean; eventFilters?: array<string>; maxAttempts?: integer; name: string; secret?: string; timeoutMs?: integer; url: string }

### `RuntimeWebhookSubscriptionDelete`

- Shape: object { deleted: const true }

### `RuntimeWebhookSubscriptionsList`

- Shape: object { deploymentId: string; environment: string; generatedAt: string; serviceId: string; subscriptions: array<{ backoffBaseMs: integer; backoffMaxMs: integer; createdAt: string; enabled: boolean; eventFilters: array<string>; id: string; maxAttempts: integer; name: string; secretRotatedAt: string | null; timeoutMs: integer; updatedAt: string; url: string }> }

### `RuntimeWhoami`

- Shape: object { aud?: const "deployer-runtime"; deploymentId: string; effectivePolicy?: { allowedFeatures: array<string>; allowedScopes: array<string>; deniedProcedures: array<string>; revision?: integer; scopeKind?: string; scopeRef?: string | null }; environment: string; environmentId?: string; exp?: integer; features?: array<enum("identity", "discovery", "config", "flags", "logs", "metrics", "health", "processes", "jobs", "schedules", "events", "storage", "usage", "database", "secrets", "auth", "access_log", "gateway", "network", "webhooks", "cdn", "sidecars")>; gen?: integer; jti?: string; node: string; nodes?: array<string>; organizationId?: string; projectId: string; protocolVersion: const 1; quota?: { fetchedAt?: string; leaseRetryAfterMs?: integer; maxConcurrency: integer; maxStreams: integer; mutationMax: integer; mutationWindowMs: integer; policyId?: string | null; requestMax: integer; requestWindowMs: integer; revision?: integer | null; scopeKind?: enum("organization", "project", "environment", "service", "workload") | null; scopeRef?: string | null; source: enum("runtime_defaults", "runtime_policy") }; scopes: array<string>; serviceId: string; workloadId: string }
