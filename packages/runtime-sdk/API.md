# `@deployer/runtime-sdk` API reference

> Generated from `protocol/openapi.json` by `packages/runtime-sdk/scripts/generate-api-reference.ts`.
> Do not edit by hand: run `bun run docs:api` in `packages/runtime-sdk`.

OpenAPI document: **Deployer Runtime API** (version `1.0.0`).

## Protocol v1 transport contract

- Prefix: `/api`; the OpenAPI paths below already include it.
- Authentication: every procedure requires `Authorization: Bearer <workload token>`; `meta.info` authenticates too and is the only pre-negotiation call.
- Request header: `x-deployer-runtime-version: 1` on every request (missing/unsupported -> HTTP 426 `FAILED_PRECONDITION` with `x-deployer-runtime-version-min`/`-max`).
- Optional headers: `x-deployer-timeout-ms` (per-call deadline), `Idempotency-Key` (mutations), `Last-Event-ID` (SSE resume; `after` query wins).
- Response headers: `x-deployer-runtime-version`, `x-request-id`.
- Error envelope: `{ code, message, requestId?, reason?, retryable?, retryAfterMs?, minVersion?, maxVersion?, actualVersion?, details?, data? }`; tokens are redacted recursively.
- Feature gating: `meta.info` advertises `{ protocolVersion, minProtocolVersion, maxProtocolVersion, features }`; `meta.*` -> `identity`, `discovery.*` -> `discovery`, `logs.*` -> `logs`. An unsupported feature is a 412 `FAILED_PRECONDITION` with `details.feature` (or a client-side `RuntimeProtocolError` with reason `feature-unsupported`).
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
  - `200` `application/json` — OK: object { features: array<enum("identity", "discovery", "config", "flags", "logs", "metrics", "health", "processes", "jobs", "schedules", "events", "storage")>; maxProtocolVersion: const 1; minProtocolVersion: const 1; protocolVersion: const 1 }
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
  - `200` `application/json` — OK: object { deploymentId: string; environment: string; node: string; projectId: string; protocolVersion: const 1; scopes: array<string>; serviceId: string; workloadId: string }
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

### `RuntimeErrorBody`

- Shape: object { actualVersion?: unknown; code: enum("INVALID_ARGUMENT", "UNAUTHENTICATED", "PERMISSION_DENIED", "NOT_FOUND", "CONFLICT", "FAILED_PRECONDITION", "RESOURCE_EXHAUSTED", "UNAVAILABLE", "DEADLINE_EXCEEDED", "INTERNAL", "ABORTED"); data?: unknown; details?: object; maxVersion?: integer; message: string; minVersion?: integer; reason?: string; requestId?: string; retryAfterMs?: integer; retryable?: boolean }

### `RuntimeErrorPayload`

- Shape: object { code: enum("INVALID_ARGUMENT", "UNAUTHENTICATED", "PERMISSION_DENIED", "NOT_FOUND", "CONFLICT", "FAILED_PRECONDITION", "RESOURCE_EXHAUSTED", "UNAVAILABLE", "DEADLINE_EXCEEDED", "INTERNAL", "ABORTED"); details?: object; message: string; orpcCode?: string; requestId?: string; retryable?: boolean; statusCode: integer }

### `RuntimeInfo`

- Shape: object { features: array<enum("identity", "discovery", "config", "flags", "logs", "metrics", "health", "processes", "jobs", "schedules", "events", "storage")>; maxProtocolVersion: const 1; minProtocolVersion: const 1; protocolVersion: const 1 }

### `RuntimeLogLine`

- Shape: object { at: string; containerId: string; containerName: string; id: string; level: enum("info", "warn", "error"); stream: enum("stdout", "stderr"); text: string }

### `RuntimeLogStream`

- Shape: string
- Description: Server-sent event stream. Message frames are `event: message`, `id: <opaque durable cursor>`, `data: <runtimeLogLine JSON>`; heartbeat comments use `:`, terminal frames use `event: close` or `event: error`.

### `RuntimeLogStreamQuery`

- Shape: object { after?: string; follow?: boolean; level?: enum("info", "warn", "error"); stream?: enum("stdout", "stderr"); tail?: integer }

### `RuntimeLogsPage`

- Shape: object { lines: array<{ at: string; containerId: string; containerName: string; id: string; level: enum("info", "warn", "error"); stream: enum("stdout", "stderr"); text: string }>; truncated: boolean }

### `RuntimePaginationPage`

- Shape: object { items: array<unknown>; nextCursor: unknown }

### `RuntimeService`

- Shape: object { deploymentId: unknown; endpoint: string; healthy: boolean; name: string; replicas: integer }

### `RuntimeVersionMismatchError`

- Shape: object { actualVersion?: unknown; code: const "FAILED_PRECONDITION"; data?: unknown; details?: object; maxVersion: integer; message: string; minVersion: integer; reason?: string; requestId: string; retryAfterMs?: integer; retryable?: boolean }

### `RuntimeWhoami`

- Shape: object { deploymentId: string; environment: string; node: string; projectId: string; protocolVersion: const 1; scopes: array<string>; serviceId: string; workloadId: string }
