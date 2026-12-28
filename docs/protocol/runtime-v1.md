# Deployer Runtime API protocol, v1

## 1. Status, scope and versioning

This document is the normative wire specification for **runtime.v1**, the
app-facing Runtime API served by the local node agent over a Unix domain socket.
It describes what the repository implements today, including the boundaries
where the implementation is narrower than the earlier design notes.

The keywords MUST, MUST NOT, SHOULD, SHOULD NOT and MAY are used in their
RFC 2119 sense. Where this document says "currently" or "gap", the statement is
descriptive of the shipped implementation, not a requirement to preserve the
gap.

### Scope

The Runtime API lets a deployed workload:

- read its own identity and protocol range (`meta.info`, `meta.whoami`);
- resolve and list services visible in the node's mesh directory
  (`discovery.resolve`, `discovery.list`);
- read its own non-secret configuration snapshot (`config.get`);
- evaluate feature flags for its own project, service and environment
  (`flags.evaluate`);
- read its own service's job schedule definitions and recent runs
  (`jobs.list`, `jobs.listRuns`), and durably enqueue and poll its own one-shot
  app jobs (`jobs.enqueue`, `jobs.get`);
- read and follow logs for its own deployment on this node (`logs.query`,
  `logs.stream`);
- read a resource metrics snapshot for its own deployment on this node
  (`metrics.snapshot`).

It is **not** the Deployer control-plane/BFF API. `@deployer/sdk` drives
Deployer's BFF for operators (projects, releases, deployments); the Runtime API
is the reverse direction, from a deployed app to its local node agent. The
Runtime API is almost entirely read-only in v1, with one workload-scoped
mutation: `jobs.enqueue` persists a durable one-shot app job for the token's
service. It carries no operator credentials; all schedule configuration writes
remain on the session-authenticated control plane. The config, flags and jobs
procedures:

- `config.get` returns the resolved configuration snapshot bound to the
  workload token. Secret variables carry metadata only (`secret: true`) and
  `value: null`; plaintext secret values never cross the runtime wire.
- `flags.evaluate` is read-only workload evaluation backed by the runtime
  service using the existing feature-flag schema and evaluator. The runtime owns
  `feature_flags`/`feature_flag_events`, flag storage, writes and audit; the BFF
  screen API delegates to the runtime contract and this workload socket still
  cannot create, edit or delete flags.
- `jobs.list` and `jobs.listRuns` expose schedule definitions and recent runs
  for the token's service. `jobs.enqueue` and `jobs.get` are the SDK-26 durable
  app job queue: enqueue persists a bounded one-shot job (idempotent per
  service/idempotency key), and get polls its status/result. Job schedule
  create/edit/pause/run/trigger writes are still absent here and stay on the
  session-authenticated schedule routes.

The implementation lives in:

| Component                   | Path                                                                                                                                                                                                           |
| --------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| App-facing contracts        | `packages/contracts/runtime-app/` (`runtimeMetaContract`, `runtimeDiscoveryContract`, `runtimeConfigContract`, `runtimeFlagsContract`, `runtimeJobsContract`, `runtimeLogsContract`, `runtimeMetricsContract`) |
| Unix transport              | `packages/effect/unix/src/unix-transport.service.ts` and `packages/effect/unix/src/lifecycle/*`                                                                                                                |
| Node-agent binding          | `apps/api/tier/node-agent/src/transport/runtime-transport.module.ts`                                                                                                                                           |
| Workload token minting      | `apps/api/tier/runtime/src/modules/deployment/services/workload-token/workload-token.ts` (`mintWorkloadToken`)                                                                                                 |
| Workload token verification | `apps/api/tier/node-agent/src/modules/runtime/services/workload-token-verifier.service.ts` (`WorkloadTokenVerifier`)                                                                                           |
| Runtime procedures          | `apps/api/tier/node-agent/src/modules/runtime/controllers/runtime.controller.ts` and `runtime.service.ts`                                                                                                      |
| Owner gateway               | `apps/api/tier/node-agent/src/modules/runtime/services/runtime-gateway.service.ts` (`RuntimeGateway`)                                                                                                          |
| TypeScript client           | `packages/runtime-sdk/` (`@deployer/runtime-sdk`)                                                                                                                                                              |

The node-agent runtime door is **disabled by default**. It serves only when
`NODE_AGENT_RUNTIME_ENABLED` is exactly `true` or `1`; otherwise
`DisabledRuntimeTransport` binds nothing and its lifecycle methods are no-ops.
Enabling the door is a deployment decision.

### Versioning policy

- `runtimeProtocolVersion` is `1`. All protocol version fields in the contract
  are literal `1` (`runtimeProtocolVersionSchema` in
  `packages/contracts/runtime-app/modules/meta/protocol.ts`).
- `runtime.v1` is frozen at 1.0 for additive changes only. Adding an optional
  response field or a new procedure inside the existing version is allowed
  when it does not change existing wire bytes in a breaking way. Removing or
  renaming a field, changing an existing field's type or meaning, or changing
  an existing status code requires a new major protocol version.
- A protocol major bump MUST use a new `runtime-v2` directory/artifact set and a
  new spec; it MUST NOT be an in-place edit of runtime.v1.
- The protocol major is independent of the SDK package semver. Each language
  SDK has its own semver and states which runtime protocol major it speaks
  (for example, `@deployer/runtime-sdk` speaks runtime protocol 1). A protocol
  major bump can ship in an SDK minor release.
- Feature names in `meta.info.features` come from a closed vocabulary:
  `identity`, `discovery`, `config`, `flags`, `logs`, `metrics`, `health`,
  `processes`, `jobs`, `schedules`, `events`, `storage`. The node agent
  currently advertises `identity`, `discovery`, `config`, `flags`, `logs`,
  `metrics`, `jobs` in that order. Clients MUST NOT infer a procedure exists
  merely from a future feature name; they should rely on the procedure
  reference in this document and the OpenAPI artifact.
- Deprecations are announced in this spec and the SDK README; the old path or
  field remains available for at least one minor protocol version (target six
  months) before removal in a new major.

### Generated artifacts and sources

The protocol artifacts are generated from the same contract source as the
running router. The checked-in canonical artifacts are:

- `../../protocol/openapi/runtime-v1.json` — canonical OpenAPI **3.1.0**
  document, deterministically sorted JSON. Its paths are the contract paths
  (`/v1/meta`, `/v1/logs`, ...) **without** the `/api` mount prefix.
- `../../protocol/schema/` — generated JSON Schema files.
- `../../protocol/vectors/` and `../../protocol/vectors/README.md` — conformance
  vectors and their format notes.
- Generator and checks: `scripts/runtime-protocol.ts`,
  `scripts/runtime-conformance.ts`; root commands `bun run protocol:generate`,
  `bun run check:protocol` / `bun run protocol:check`, and
  `bun run protocol:conformance -- --vectors protocol/vectors --socket <path> --token <token>`.

The live server serves its own generated OpenAPI document at `/openapi.json`.
The installed OpenAPI generator currently defaults to OpenAPI **3.2.0** in the
live server, while the checked-in canonical artifact is **3.1.0**. Use the
checked-in `protocol/openapi/runtime-v1.json` for code generation and versioned
tooling; `/openapi.json` is the agent's runtime document. Both are generated
from the same router, and paths in both omit the `/api` mount prefix.

## 2. Transport and Unix-socket lifecycle

### Socket location and ownership

- The default socket path is `/run/deployer-runtime/runtime.sock`.
- The node agent overrides it with `NODE_AGENT_RUNTIME_SOCKET`
  (`resolveRuntimeSocketPath` in `apps/api/tier/node-agent/src/config/node-agent.env.ts`).
- The runtime socket has its **own volume and directory**
  (`/run/deployer-runtime`), never beside `agent.sock` in
  `/run/deployer-node`. The platform injects the resulting path into the
  workload as `DEPLOYER_RUNTIME_SOCKET`.
- The workload environment also carries `DEPLOYER_RUNTIME_TOKEN`,
  `DEPLOYER_PLATFORM=deployer`, `DEPLOYER_RUNTIME_PROTOCOL=1`,
  `DEPLOYER_SERVICE_ID`, `DEPLOYER_PROJECT_ID`, and `DEPLOYER_ENVIRONMENT`.
  Platform-injected `DEPLOYER_*` values overwrite spoofed values supplied by a
  workload definition.

### Path validation

Before any filesystem work, the transport validates the socket path
(`assertSocketPath` in `packages/effect/unix/src/lifecycle/socket-path.ts`):

- The path MUST be non-empty and absolute.
- It MUST NOT contain a NUL byte.
- It MUST NOT end with `/`; it names a socket file, not a directory.
- The UTF-8 byte length MUST be at most 100 bytes. This is the portable budget
  for `sun_path` (Linux `108`, macOS `104`, including the terminator).
- On `win32`, the transport refuses to start: Windows named pipes are not
  implemented or advertised.

### Bind and ready-file lifecycle

On bind, the transport performs these steps in order:

1. Create the parent directory if missing with mode `0755`
   (`ensureSocketDirectory`; an existing directory's mode is not changed).
2. Probe and clear a stale socket (`clearStaleSocket` / `probeSocket`):
    - `ENOENT` means absent; continue.
    - An existing entry that is not a Unix socket is refused, never removed.
    - A probe connects to the path with a **1000 ms** timeout. `ECONNREFUSED`
      proves the socket is stale and it is unlinked. A successful connection
      marks it **live** and bind fails without unlinking it. A timeout or any
      other error fails bind; a live socket MUST NOT be stolen.
3. Listen on the path.
4. Apply ownership and mode: `chown` to the configured owner, then `chmod` to
   mode **0660**. Default owner is uid:gid `0:0` via `NODE_AGENT_SOCKET_UID` and
   `NODE_AGENT_SOCKET_GID` (`resolveSocketOwnership`). A chown failure is
   fatal; the transport does not serve a socket it cannot vouch for.
5. Write the ready marker `${socketPath}.ready` after permissions and
   listening state are established. It is JSON with exactly:

    ```json
    {
        "pid": 1234,
        "startedAt": "2026-01-01T00:00:00.000Z",
        "socket": "/run/deployer-runtime/runtime.sock"
    }
    ```

    Mode is `0644`; the file carries no secret. It is the last lifecycle step
    before the transport reports `listening`.

6. Set state to `listening`.

A bind failure cleans up any server/socket files this attempt created and
fails the node agent's boot. The state machine is
`idle -> binding -> listening -> draining -> closed`. The disabled stand-in
reports `closed` and binds nothing.

### Drain and close

`close()` is idempotent and never fails; failures are logged and swallowed.
When listening, it:

1. Stops accepting new connections (`server.close`) and closes idle keep-alive
   connections.
2. Waits for in-flight requests to reach zero, bounded by the drain timeout.
   The runtime door uses the transport default **10,000 ms**. The node-agent
   environment has `NODE_AGENT_DRAIN_TIMEOUT_MS` and
   `resolveDrainTimeoutMs`, but that setting is **not currently wired** into the
   runtime transport (the binding supplies no `drainTimeoutMs` override).
3. On timeout, logs a warning with the in-flight count and calls
   `closeAllConnections()`.
4. Removes `${socketPath}.ready` and the socket (only if this process bound
   them), then sets state to `closed`.

There is currently **no 503 drain response**. Requests already in flight may
finish during the drain window; after it expires their connections are
destroyed. Requests sent after close starts fail with ordinary socket errors
(`ECONNREFUSED` until the socket file is removed, then `ENOENT`).

## 3. HTTP layer, routes and headers

The socket runs a `node:http` server speaking HTTP/1.1 over the Unix domain
socket. One oRPC `OpenAPIHandler` is mounted at the `/api` prefix. Contract
paths already start with `/v1`, so the effective procedure paths are under
`/api/v1/...`; neither the transport nor the contract adds a duplicate segment.
Prefix matching is on a segment boundary: `/api` and `/api/...` match; `/api2`
does not.

### Request pipeline order

Every request goes through these stages in order
(`UnixTransportImpl.handleEffect` in
`packages/effect/unix/src/unix-transport.service.ts`):

1. Resolve the request id and set `x-request-id` and
   `x-deployer-runtime-version: 1` response headers.
2. Parse the pathname.
3. If pathname is `/health`, answer 200 JSON auth-free (any HTTP method).
4. If pathname is `/openapi.json`, answer 200 JSON auth-free (any HTTP method).
5. If pathname is not under `/api`, return transport 404 `NOT_FOUND` before
   parsing auth or reading a body.
6. Check the declared `Content-Length` against the 16 MiB body limit. If it
   exceeds the limit, return transport 413 `RESOURCE_EXHAUSTED` before auth and
   set `connection: close`.
7. Parse `Authorization: Bearer ...`. Missing or malformed returns transport
   401 `UNAUTHENTICATED` `Missing or malformed bearer token`.
8. Verify the workload token. Any verification failure returns the auth error
   (401 or 500) before the handler or context builder.
9. Build the per-request context (`workload`, `request.headers`, `requestId`,
   app-wide Effect/Nest context). Failure returns transport
   `INTERNAL_SERVER_ERROR` 500.
10. Invoke the `OpenAPIHandler` with prefix `/api`. It routes and validates the
    procedure, enforces scopes inside the handlers, and writes success or
    contract errors.
11. If no procedure matched, return transport 404 `NOT_FOUND`.

Consequences that clients must rely on:

- An unknown path under `/api` without a token returns **401**, not 404:
  authentication happens before procedure matching.
- An unknown path under `/api` with a valid token returns transport 404
  `NOT_FOUND` `{code,message,requestId}` (not the contract error body).
- Wrong HTTP methods are not rejected with 405. The handler does not match them
  and the transport returns transport 404 `NOT_FOUND`. `/health` and
  `/openapi.json` answer 200 for any method.
- Body-limit precheck runs before auth; a request declaring an oversized body is
  413 even without a token.

### `/health`

Auth-free, any method, status 200, `content-type: application/json;
charset=utf-8`. Shape (`healthSnapshot` in
`packages/effect/unix/src/http/health-response.ts`):

```json
{
    "status": "ok",
    "state": "listening",
    "pid": 1234,
    "startedAt": "2026-01-01T00:00:00.000Z",
    "inFlight": 1
}
```

`status` is always `"ok"`; `state` is the transport lifecycle state
(`idle`, `binding`, `listening`, `draining`, `closed`); `pid` is the node-agent
process id; `startedAt` is the bind time ISO string (or construction time if
the transport was never bound); `inFlight` is the request count including the
health request itself. `/health` is liveness only: it reads no database, token
or secret.

### `/openapi.json`

Auth-free, any method, status 200, `content-type: application/json;
charset=utf-8`. The body is the pre-serialized OpenAPI document generated from
the contract router at transport construction (skipped when the door is
disabled). It is served verbatim. It is **not** the checked-in 3.1.0 canonical
artifact described in Section 1; the installed generator currently emits
OpenAPI 3.2.0 in the live server.

### Request headers

| Header                       | Requirement                                                     | Behavior                                                                                                                                                                                    |
| ---------------------------- | --------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `Authorization`              | Required for `/api/*`; not used by `/health` or `/openapi.json` | Must match the bearer grammar in Section 5.                                                                                                                                                 |
| `X-Deployer-Runtime-Version` | Clients MUST send `1`                                           | Currently **not read or enforced** by the server (Section 4). The SDK sends `x-deployer-runtime-version: 1`.                                                                                |
| `X-Request-Id`               | Optional                                                        | If present and matching `^[A-Za-z0-9._:-]{1,200}$` after trimming, it is echoed as `x-request-id`; otherwise the server generates a UUID. An invalid value is replaced, not rejected.       |
| `Content-Type`               | Not needed on current GET procedures                            | There are no request bodies in the current procedure set. Malformed request bodies are rejected by the handler with a 400 validation error if a body is supplied where one is not accepted. |
| `Accept`                     | Optional                                                        | SSE clients conventionally send `Accept: text/event-stream`; the current endpoints do not branch on it.                                                                                     |
| `Last-Event-ID`              | Not handled                                                     | Passed through by oRPC to procedure options, but the runtime ignores it; no resume semantics exist (Section 9).                                                                             |

### Response headers and content types

Every response—health, OpenAPI, unary procedure, SSE, and transport or auth
error—carries:

- `x-request-id: <id>`
- `x-deployer-runtime-version: 1`

Transport-generated JSON (`/health`, `/openapi.json`, transport error bodies)
uses `content-type: application/json; charset=utf-8`. Contract error bodies
written by `OpenAPIHandler` use `content-type: application/json` (without
charset). Unary procedure successes are JSON. `logs.stream` success uses
`content-type: text/event-stream`. No `WWW-Authenticate` header is sent on 401.
The transport does not add CORS headers, cookies, redirects, or proxies.

## 4. Version negotiation

`meta.info` returns the runtime's preferred and accepted protocol range:

```json
{
    "protocolVersion": 1,
    "minProtocolVersion": 1,
    "maxProtocolVersion": 1,
    "features": [
        "identity",
        "discovery",
        "config",
        "flags",
        "logs",
        "metrics",
        "jobs"
    ]
}
```

Every version field is the literal `1` in the v1 schema. The runtime response
header `x-deployer-runtime-version` is always `1`. The SDK sends request header
`x-deployer-runtime-version: 1`.

### Current enforcement gap

The server **currently does not read or enforce** the incoming
`x-deployer-runtime-version` header:

- There is no 426 Upgrade Required response.
- There is no `FAILED_PRECONDITION` error.
- A request with a missing or wrong version header is processed exactly like a
  version-1 request if its token is valid.
- The SDK does not inspect the response version header and does not call
  `meta.info` to negotiate. Its only version check is the local environment
  variable described below.

### Client requirements and guidance

Until server-side enforcement exists, clients MUST fail loudly on the client
side rather than silently proceeding on an incompatible major:

1. Clients MUST send `X-Deployer-Runtime-Version: 1` on every `/api/*` request.
2. Clients MUST treat their local declared protocol major as `1` unless
   configured otherwise. `@deployer/runtime-sdk` reads
   `DEPLOYER_RUNTIME_PROTOCOL` (default `1`). If the declared major is not `1`,
   it fails before any I/O with `RuntimeProtocolError`
   (`kind: 'protocol'`, `retryable: false`, `expectedVersion`, `actualVersion`).
3. Clients SHOULD call `GET /api/v1/meta` and read `minProtocolVersion` and
   `maxProtocolVersion`. If the client's major is outside
   `[minProtocolVersion, maxProtocolVersion]`, or if `protocolVersion` is not
   the expected major, the client MUST fail loudly and MUST NOT issue further
   procedure calls. A client that discovers the mismatch after headers arrived
   should surface a protocol error, not retry blindly.
4. A redeploy can change `meta.whoami` (deployment identity) without changing
   the protocol. `meta.info` is per runtime build; `meta.whoami` is per
   deployment and MUST be re-read after a redeploy rather than cached as
   durable identity.
5. Clients MUST NOT treat an absent server version header as a successful
   negotiation; the server currently always sends `1`.

### Planned, not implemented

The following are roadmap items and are **not** current behavior:

- Server-side 426 Upgrade Required or `FAILED_PRECONDITION` on missing or
  incompatible `X-Deployer-Runtime-Version`.
- Negotiation error data carrying both the server range and the client's
  version.
- SDK response-header validation and automatic `meta.info` negotiation.

`FAILED_PRECONDITION` is also not among the contract's declared standard error
codes today (Section 8); do not write clients that depend on receiving it from
the current server.

## 5. Workload authentication and authorization

### Injected environment and credential sources

The platform injects these variables into the deployed workload:

| Variable                    | Value / purpose                                                            |
| --------------------------- | -------------------------------------------------------------------------- |
| `DEPLOYER_PLATFORM`         | `deployer`; presence sentinel read by the SDK and kept but not branched on |
| `DEPLOYER_RUNTIME_SOCKET`   | Socket path, normally `/run/deployer-runtime/runtime.sock`                 |
| `DEPLOYER_RUNTIME_TOKEN`    | Workload bearer token minted for this deployment                           |
| `DEPLOYER_RUNTIME_PROTOCOL` | `1`                                                                        |
| `DEPLOYER_SERVICE_ID`       | Service id hint; `whoami` is authoritative                                 |
| `DEPLOYER_PROJECT_ID`       | Project id hint; `whoami` is authoritative                                 |
| `DEPLOYER_ENVIRONMENT`      | Environment hint; `whoami` is authoritative                                |

`DEPLOYER_RUNTIME_SOCKET` and the token are the contract. The SDK resolves
explicit constructor options over environment variables, and blank/whitespace
values count as unset. Its token precedence is explicit `token` option, then
`DEPLOYER_RUNTIME_TOKEN`, then the token file read per request (default
`/run/deployer-runtime/token`). The token file is an SDK fallback only: the
platform **does not mint or mount the token file yet**; environment injection is
the current MVP and token-file issuance is planned for v1.1. A raw client that
chooses to read `/run/deployer-runtime/token` must tolerate a missing,
unreadable or empty file and re-read it if rotation is expected.

### Token format

`mintWorkloadToken` in
`apps/api/tier/runtime/src/modules/deployment/services/workload-token/workload-token.ts`
produces a compact JWT-like token:

```text
base64url(header).base64url(payload).base64url(signature)
```

Header JSON MUST be exactly:

```json
{ "alg": "HS256", "typ": "DEPLOYER-WORKLOAD" }
```

Payload JSON keys, in minted order:

```json
{
    "aud": "deployer-runtime",
    "sub": "<serviceId>",
    "deployment": "<deploymentId>",
    "project": "<projectId or null>",
    "environment": "<environment>",
    "scopes": [
        "identity",
        "discovery",
        "logs.read",
        "metrics.read",
        "config.read",
        "flags.read",
        "jobs.read",
        "jobs.run"
    ],
    "iat": 1767225600,
    "exp": 1767830400
}
```

- `aud` MUST be the exact string `deployer-runtime`.
- `sub` is the service id string; `deployment` is the deployment id string;
  `environment` is a string; `project` is a string or `null` at mint time.
- `scopes` is an array of strings. The current minter emits the fixed order
  `identity`, `discovery`, `logs.read`, `metrics.read`, `config.read`,
  `flags.read`, `jobs.read`, `jobs.run`.
- `iat` and `exp` are numeric epoch seconds. Minted TTL is `604800` seconds
  (7 days), so `exp - iat = 604800`.
- The signature is HMAC-SHA256 over the raw `base64url(header).base64url(payload)`
  signing input, using the node platform secret's raw UTF-8 bytes as the key,
  encoded base64url.

`WorkloadTokenVerifier` verifies tokens on the node agent. It reads the
accepted platform-secret ring from node state: the current `platformSecret`
first, then each non-empty previous generation in `platformSecretPrevious[]`
(the verifier expects entries with a non-empty string `value`). If the current
secret is absent or empty, there is no accepted ring; previous generations
alone are never accepted. Signature comparison is timing-safe. A rotation keeps
live tokens valid while their signing generation remains in the ring; a
retired or unknown secret produces the same generic 401 as any other invalid
token.

### Verification rules and current limitations

The verifier requires:

1. An `Authorization` header matching `/^Bearer +(\S+)$/i` after trimming
   (`readBearerToken`). The scheme is case-insensitive; one or more spaces are
   required; the token itself MUST be one run of non-space characters; trailing
   junk means malformed. There is no other auth scheme.
2. Exactly three non-empty dot-separated parts. Header and payload must decode
   as JSON objects; any base64url or JSON parse error is a generic 401.
3. Header `alg === "HS256"` and `typ === "DEPLOYER-WORKLOAD"` exactly.
4. Payload: `aud === "deployer-runtime"`; `sub`, `deployment`, `environment`
   are strings; `iat` and `exp` are finite numbers; `scopes` is an array of
   strings; `project` is a string, `null`, or `undefined` (absent/null maps to
   the principal field `projectId: ""`). Any missing or malformed claim fails
   parsing.
5. Signature matches an accepted secret in the ring.
6. `exp * 1000 > now` (milliseconds). An expired token and a token exactly at
   its expiry second are rejected.

The verifier does **not** currently check `iat`, `nbf`, or `iss`; does not
check that the deployment still exists; and has no revocation list beyond
secret-ring rotation and expiry. An old token remains cryptographically valid
until its `exp` (or until its signing secret is retired) even if a redeploy has
minted a new token with a new deployment id. A valid token binds the caller to
its `sub`/`deployment` claims: logs and metrics always read the deployment named
by the token, config and flags resolve project/service/environment from the
token, and jobs are bounded to the token's service; never a request parameter.
`jobs.enqueue` binds the row and its idempotency key to the token's service, and
`jobs.get` returns only a row of that service.

The derived principal is:

- `workloadId` is `${sub}:${deployment}`
- `serviceId = sub`
- `deploymentId = deployment`
- `projectId = project` (or `""`)
- `environment = environment`
- `node = NodeIdentity.nodeId` (read at verification time)
- `scopes = [...token.scopes]` (copied)
- `expiresAt = exp * 1000` (carried internally; the verifier, not the
  transport, enforces expiry)

### Failure responses

All three auth failures use the transport envelope
`{"code","message","requestId"}` (not the contract error envelope) and carry
`x-request-id` and `x-deployer-runtime-version: 1`. Content type is
`application/json; charset=utf-8`. No `WWW-Authenticate` header is sent.

**Missing or malformed Authorization** (no header, wrong scheme, empty token,
trailing junk): HTTP 401:

```json
{
    "code": "UNAUTHENTICATED",
    "message": "Missing or malformed bearer token",
    "requestId": "4f4f0f0e-6a8c-4d5b-9a7e-2a5c0f3b9d10"
}
```

**Invalid token** (bad format, bad base64/JSON, wrong header, wrong audience,
missing/malformed claim, bad signature, retired secret, expired token, tampered
token): HTTP 401 with the same generic body for every cause:

```json
{
    "code": "UNAUTHENTICATED",
    "message": "A valid workload token is required.",
    "requestId": "4f4f0f0e-6a8c-4d5b-9a7e-2a5c0f3b9d10"
}
```

No expired/tampered/audience detail is disclosed.

**No usable platform secret** (node state read fails, or current platform
secret missing/empty): HTTP 500:

```json
{
    "code": "WORKLOAD_TOKEN_SECRET_UNAVAILABLE",
    "message": "The workload runtime door cannot verify tokens: this node has no platform secret.",
    "requestId": "4f4f0f0e-6a8c-4d5b-9a7e-2a5c0f3b9d10"
}
```

This is the agent's configuration fault, not a caller credential problem; it is
not retryable until the node has a platform secret.

### Scopes

The token's `scopes` list is checked inside the procedure handlers, after
authentication and before any Docker, directory or owner-gateway work:

| Procedure           | Required scope beyond a valid token |
| ------------------- | ----------------------------------- |
| `meta.info`         | None                                |
| `meta.whoami`       | None                                |
| `discovery.resolve` | `discovery`                         |
| `discovery.list`    | `discovery`                         |
| `config.get`        | `config.read`                       |
| `flags.evaluate`    | `flags.read`                        |
| `jobs.list`         | `jobs.read`                         |
| `jobs.listRuns`     | `jobs.read`                         |
| `jobs.enqueue`      | `jobs.run`                          |
| `jobs.get`          | `jobs.run`                          |
| `logs.query`        | `logs.read`                         |
| `logs.stream`       | `logs.read`                         |
| `metrics.snapshot`  | `metrics.read`                      |

The minted token's `identity` scope is not currently checked as a separate gate;
`meta.info` and `meta.whoami` require only a valid token. Wrong scope returns
the contract `FORBIDDEN` error (HTTP 403, OpenAPI error body, content type
`application/json`) with message
`Workload token lacks required scope: <scope>` where `<scope>` is `discovery`,
`config.read`, `flags.read`, `jobs.read`, `jobs.run`, `logs.read`, or
`metrics.read`:

```json
{
    "defined": true,
    "code": "FORBIDDEN",
    "message": "Workload token lacks required scope: logs.read",
    "data": {
        "statusCode": 403,
        "code": "FORBIDDEN",
        "message": "Workload token lacks required scope: logs.read",
        "orpcCode": "FORBIDDEN"
    }
}
```

`meta.whoami` is the only endpoint exposing the token's scopes. It returns a
copy of the array and never returns the token or any secret. A scope omission is
a token-minting/redeployment issue: callers cannot add scopes to their own
token.

### Security caveats in the current slice

- No revocation list exists beyond secret-ring rotation and expiry. Redeploy
  mints a new token bound to the new deployment id; old tokens are not
  individually revoked unless the signing secret is retired or `exp` passes.
- No `iat`/`nbf`/`iss` validation is performed.
- No server-side redaction plugin is installed. `BAD_GATEWAY` (502) contract
  messages for logs/metrics include the raw Docker engine error message
  (`Could not read logs for deployment '<id>': <error.message>` and similar);
  the config/flags/jobs owner gateway instead maps failures to fixed safe
  messages and does not echo owner error detail, tokens or headers, and a
  procedure-specific internal error could still include detail not intended as
  a public contract. The TypeScript SDK recursively redacts the
  token, `Bearer`/`Basic` spellings and `authorization`/`x-api-key` values from
  error messages and decoded bodies before exposing them to callers, and drops
  upstream error `cause`; other clients must implement their own redaction.
- The only mutating procedure in v1 is `jobs.enqueue` (scoped by the explicit
  `jobs.run` workload scope). It accepts an optional per-service
  `idempotencyKey`; replay of a duplicate key returns the existing row and
  never re-runs it. There are no other workload writes (config/flags/schedule
  writes remain absent), so idempotency is not a generic header or other
  procedure feature.

## 6. Procedure reference

All current procedures are mounted under `/api` and require a valid workload
token. Every procedure except `jobs.enqueue` is a bodyless `GET`;
`jobs.enqueue` is a `POST` carrying a JSON body. Zero-input procedures send no
parameters (the OpenAPI codec treats their input as `{}`). Paths below include
the `/api` mount as sent on the wire.

| Procedure           | HTTP request                            | Scope              | Input                            | Success response                     |
| ------------------- | --------------------------------------- | ------------------ | -------------------------------- | ------------------------------------ |
| `meta.info`         | `GET /api/v1/meta`                      | none (valid token) | none (`{}`)                      | `runtimeInfoSchema`                  |
| `meta.whoami`       | `GET /api/v1/meta/whoami`               | none (valid token) | none (`{}`)                      | `runtimeWhoamiSchema`                |
| `discovery.resolve` | `GET /api/v1/discovery/services/{name}` | `discovery`        | path `name`: lowercase DNS label | `runtimeServiceSchema`               |
| `discovery.list`    | `GET /api/v1/discovery/services`        | `discovery`        | none (`{}`)                      | `{services: runtimeServiceSchema[]}` |
| `logs.query`        | `GET /api/v1/logs`                      | `logs.read`        | query: `limit?`, `since?`        | `runtimeLogsPageSchema`              |
| `logs.stream`       | `GET /api/v1/logs/stream`               | `logs.read`        | query: `tail?`, `since?`         | SSE stream of `runtimeLogLineSchema` |
| `metrics.snapshot`  | `GET /api/v1/metrics`                   | `metrics.read`     | none (`{}`)                      | `runtimeMetricsSnapshotSchema`       |
| `config.get`        | `GET /api/v1/config`                    | `config.read`      | none (`{}`)                      | `runtimeConfigSnapshotSchema`        |
| `flags.evaluate`    | `GET /api/v1/flags`                     | `flags.read`       | query: `keys?`, `subjectId?`     | `runtimeFlagsEvaluationsSchema`      |
| `jobs.list`         | `GET /api/v1/jobs`                      | `jobs.read`        | none (`{}`)                      | `{jobs: runtimeJobScheduleSchema[]}` |
| `jobs.listRuns`     | `GET /api/v1/jobs/{id}/runs`            | `jobs.read`        | path `id`, query `limit?`        | `{runs: runtimeJobRunSchema[]}`      |
| `jobs.enqueue`      | `POST /api/v1/jobs`                     | `jobs.run`         | JSON body `runtimeJobEnqueueBodySchema` | `runtimeAppJobSchema` (queued/existing) |
| `jobs.get`          | `GET /api/v1/jobs/{id}`                 | `jobs.run`         | path `id`                        | `runtimeAppJobSchema`                |

Reachable errors are described in Section 8. Every procedure also requires the
transport bearer header and can return the auth 401/500 responses before
reaching its handler.

### 6.1 `meta.info`

Returns the runtime's protocol range and advertised feature names. No scope
beyond a valid token.

Response schema `runtimeInfoSchema`:

```json
{
    "protocolVersion": 1,
    "minProtocolVersion": 1,
    "maxProtocolVersion": 1,
    "features": [
        "identity",
        "discovery",
        "config",
        "flags",
        "logs",
        "metrics",
        "jobs"
    ]
}
```

`features` is an array of enum values from the closed list in Section 1. The
node agent currently always advertises the seven values shown, in that fixed
order. This is a zero-input authenticated request: the token is still required.

### 6.2 `meta.whoami`

Returns the identity derived from the presented workload token. No scope beyond
a valid token. This is the only procedure exposing `scopes`.

Response schema `runtimeWhoamiSchema`:

```json
{
    "workloadId": "svc_01:dep_01",
    "serviceId": "svc_01",
    "deploymentId": "dep_01",
    "projectId": "proj_01",
    "environment": "production",
    "node": "node_01",
    "scopes": [
        "identity",
        "discovery",
        "logs.read",
        "metrics.read",
        "config.read",
        "flags.read",
        "jobs.read"
    ],
    "protocolVersion": 1
}
```

If the token's `project` is `null` or absent, `projectId` is the empty string
`""`. `workloadId` is `${sub}:${deployment}`; `node` is the node identity's
`nodeId`; `scopes` is a copy of the token's scopes array. The response never
contains the token or a secret. Re-read `whoami` after a redeploy; the identity
can change even though the protocol version remains `1`.

### 6.3 `discovery.resolve`

Resolves one service name to one endpoint in the node's mesh directory. Requires
scope `discovery`. The path parameter `name` must match the RFC 1123 lowercase
DNS label regex:

```text
^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$
```

An invalid name fails input validation with 400 `BAD_REQUEST`
(`Input validation failed`, issue details in `data.issues`). A syntactically
valid name not present in the directory returns 404 `NOT_FOUND` with the
contract message `Unknown service: '<name>'`.

Example request:

```http
GET /api/v1/discovery/services/worker HTTP/1.1
Host: deployer
Authorization: Bearer <token>
X-Deployer-Runtime-Version: 1
```

Response schema `runtimeServiceSchema`:

```json
{
    "name": "worker",
    "endpoint": "http://worker:3000",
    "healthy": true,
    "replicas": 2,
    "deploymentId": null
}
```

- `endpoint` is the address of the selected directory replica.
- `healthy` is currently always `true`; the directory snapshot drops expired
  records before resolution.
- `replicas` is a non-negative integer count of live directory replicas for
  the service in the snapshot.
- `deploymentId` is currently always `null` in the implementation: directory
  replica records do not carry a deployment id. The schema allows
  `string | null` for future use.

### 6.4 `discovery.list`

Lists all services visible in the node's mesh directory. Requires scope
`discovery`. No pagination parameters or pagination metadata exist; the
response is one full list.

Response:

```json
{
    "services": [
        {
            "name": "api",
            "endpoint": "http://api:3000",
            "healthy": true,
            "replicas": 1,
            "deploymentId": null
        },
        {
            "name": "worker",
            "endpoint": "http://worker:3000",
            "healthy": true,
            "replicas": 2,
            "deploymentId": null
        }
    ]
}
```

Rows are sorted by `name` ascending. For each service, the endpoint is the
replica with the lowest `load`, breaking ties by `replicaId` ascending. As with
`resolve`, `healthy` is `true` for entries in the snapshot, `replicas` is the
snapshot count, and `deploymentId` is currently `null`. An empty directory
returns `{"services":[]}`.

### 6.5 `logs.query`

Returns one bounded page of merged log lines for the caller's own deployment on
this node. Requires scope `logs.read`.

The deployment is fixed by the workload token (`deploymentId` claim). There is
no `deploymentId`, container, level, or service query parameter: a token cannot
ask this node for another deployment's containers.

Query parameters (`runtimeLogsQuerySchema`):

| Parameter | Type                           | Default | Rules                                                                                                                |
| --------- | ------------------------------ | ------- | -------------------------------------------------------------------------------------------------------------------- |
| `limit`   | integer (coerced)              | `300`   | `1..2000` inclusive; merged tail size across all containers                                                          |
| `since`   | date (coerced from ISO string) | absent  | Docker log window start; converted to whole epoch seconds (`Math.floor(since.getTime()/1000)`) when passed to Docker |

Invalid types, non-integers, out-of-range `limit`, or an unparseable `since`
fail input validation with 400 `BAD_REQUEST` (`Input validation failed`).

Response schema `runtimeLogsPageSchema`:

```json
{
    "lines": [
        {
            "id": "cid123:2026-01-01T00:00:00.000000000Z:0",
            "containerId": "cid123",
            "containerName": "worker.1",
            "at": "2026-01-01T00:00:00.000000000Z",
            "stream": "stdout",
            "level": "info",
            "text": "worker ready"
        }
    ],
    "truncated": false
}
```

Line fields:

| Field           | Type                          | Notes                                                                                                                                       |
| --------------- | ----------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------- |
| `id`            | string                        | Parser format `${containerId}:${atISO}:${index}`; unique across the deployment's containers when combined with container id/timestamp/index |
| `containerId`   | string                        | Docker container id                                                                                                                         |
| `containerName` | string                        | Container name (first name, falling back to id)                                                                                             |
| `at`            | string                        | ISO 8601 timestamp from Docker timestamps mode, or read time when unstamped                                                                 |
| `stream`        | `"stdout" \| "stderr"`        | Closed enum                                                                                                                                 |
| `level`         | `"info" \| "warn" \| "error"` | Closed enum inferred by the parser                                                                                                          |
| `text`          | string                        | Log line text without the timestamp prefix                                                                                                  |

Behavior:

- The agent lists containers on this node labeled
  `deployer.deployment_id=<token deploymentId>`, reads up to `limit` lines from
  each, parses and merges them, sorts ascending by `at`, then `containerId`,
  then `id`, and returns the last `limit` lines.
- `truncated` is `true` when older merged lines were dropped to fit `limit`;
  otherwise `false`.
- If no container on this node matches the token's deployment, the answer is a
  valid empty page: `{"lines":[],"truncated":false}`. This is not a 404.
- A Docker 404 from the engine maps to contract 404 `NOT_FOUND`
  `Deployment '<deploymentId>' was not found on this node`.
- Any other Docker failure maps to contract 502 `BAD_GATEWAY` with message
  `Could not read logs for deployment '<deploymentId>': <error.message>`.
  The raw Docker error message is included; see the redaction caveat in
  Section 5.

### 6.6 `logs.stream`

Follows log lines for the caller's own deployment on this node as Server-Sent
Events. Requires scope `logs.read`. The deployment is fixed by the token, just
as for `logs.query`. There is no deployment, container, level/filter, cursor, or
`after` parameter.

Query parameters (`runtimeLogsStreamQuerySchema`):

| Parameter | Type                           | Default | Rules                                                                                                      |
| --------- | ------------------------------ | ------- | ---------------------------------------------------------------------------------------------------------- |
| `tail`    | integer (coerced)              | `200`   | `0..2000` inclusive; bounded replay before following; `0` replays nothing (like `docker logs --tail 0 -f`) |
| `since`   | date (coerced from ISO string) | absent  | Docker log window start; converted to whole epoch seconds                                                  |

Invalid query values fail input validation with 400 `BAD_REQUEST`. Failures
before the stream starts use the normal unary error envelope:

- Missing `logs.read` scope: 403 `FORBIDDEN` (contract error).
- Docker engine 404 on open: 404 `NOT_FOUND`
  `Deployment '<deploymentId>' was not found on this node`.
- Any other failure opening the stream: 502 `BAD_GATEWAY` with message
  `Could not follow logs for deployment '<deploymentId>': <error.message>`.
  If any container stream fails to open, the agent closes the other opened
  container streams and fails the request before SSE starts.

On success the response is `200`, `content-type: text/event-stream`, with the
common response headers. The stream snapshots the caller's containers once at
open, opens `follow: true` with timestamps on each, and multiplexes lines by
arrival while preserving each container's own order. Zero local containers
produces a valid stream that ends normally with no log lines.

SSE framing, errors, heartbeat, cancellation, and resume semantics are in
Section 9.

### 6.7 `metrics.snapshot`

Returns one resource sample per container of the caller's own deployment that
the engine could read, plus the snapshot time. Requires scope
`metrics.read`. The deployment is fixed by the token; there is no deployment or
container parameter.

Response schema `runtimeMetricsSnapshotSchema`:

```json
{
    "containers": [
        {
            "containerId": "cid123",
            "containerName": "worker.1",
            "cpuUsage": 12.34,
            "memoryUsage": 52428800,
            "memoryLimit": 134217728,
            "at": "2026-01-01T00:00:00.000Z"
        }
    ],
    "at": "2026-01-01T00:00:00.000Z"
}
```

- `cpuUsage` is percent of host CPU used between the engine's two samples,
  rounded to 2 decimal places by the agent; it is `>= 0` (0 when delta cannot be
  computed).
- `memoryUsage` and `memoryLimit` are bytes reported by Docker's cgroup;
  `>= 0`.
- `at` on each sample and on the snapshot is the ISO time the sample/snapshot
  was read. The snapshot `at` is one read time for the whole response.
- `containers` is sorted by `containerName` ascending, then `containerId`
  ascending.
- A container whose stats Docker cannot read or whose sample is malformed is
  omitted rather than failing the whole snapshot. A just-started container with
  no sample yet is omitted.
- No matching container on this node returns `{"containers":[],"at":"<ISO>"}`.
- Docker 404 maps to contract 404 `NOT_FOUND`
  `Deployment '<deploymentId>' was not found on this node`; other Docker
  failures map to contract 502 `BAD_GATEWAY` with message
  `Could not read metrics for deployment '<deploymentId>': <error.message>`.

### 6.8 `config.get`

Returns the resolved, non-secret configuration snapshot for the calling
deployment. Requires scope `config.read`. The token fixes project, service,
environment and deployment; there are no path or query parameters and no
request body.

Response schema `runtimeConfigSnapshotSchema` (generated file
`runtime-config-snapshot.schema.json`):

```json
{
    "deploymentId": "dep_01",
    "serviceId": "svc_01",
    "projectId": "proj_01",
    "environment": "production",
    "environmentId": "env_01",
    "environmentName": "Production",
    "environmentKind": "production",
    "variables": [
        {
            "key": "DATABASE_URL",
            "source": "project",
            "scope": "runtime",
            "secret": false,
            "value": "postgres://db/app"
        },
        {
            "key": "STRIPE_SECRET_KEY",
            "source": "environment",
            "scope": "runtime",
            "secret": true,
            "value": null
        }
    ],
    "generatedAt": "2026-01-01T00:00:00.000Z"
}
```

- `variables` contains only entries whose scope is `runtime` or `both`.
- `source` is one of `project`, `dependency`, `environment`, `group`,
  `service`, `preview`; `scope` is one of `build`, `runtime`, `both`.
- `secret` is metadata only. When `secret` is `true`, `value` is always `null`;
  plaintext secret values never cross the runtime wire. Non-secret values are
  strings.
- `environmentId`, `environmentName` and `environmentKind` come from the
  owner's resolved environment graph; `generatedAt` is the owner's ISO
  timestamp.

The node agent's `RuntimeGateway` calls the project owner's `workloadConfig`
with the caller's bearer credential. Transport authentication (`401
UNAUTHENTICATED`) runs before the handler; the missing `config.read` check
returns `403 FORBIDDEN` with `Workload token lacks required scope:
config.read`. A token without a project claim maps to `403 FORBIDDEN` from the
owner. Owner timeout, unreachable or unknown failure maps to 502 `BAD_GATEWAY`
with the fixed safe message `The runtime dependency is unavailable.`; owner
error detail is not echoed. Owner `UNAUTHORIZED` maps to 401 `UNAUTHORIZED`,
owner `FORBIDDEN` is preserved as 403 `FORBIDDEN`, and the remaining standard
owner errors map to 400 `BAD_REQUEST`, 404 `NOT_FOUND` or 409 `CONFLICT` (see
Section 8 for messages and the `FAILED_DEPENDENCY` caveat).

### 6.9 `flags.evaluate`

Evaluates feature flags visible to the calling workload. Requires scope
`flags.read`. This is a read-only workload evaluation backed by the runtime
service using the existing feature-flag schema and evaluator; the runtime owns
flag storage, writes and audit (`feature_flags`/`feature_flag_events`), while
the BFF screen API delegates to the runtime contract. Project, service and
environment come only from the token; there is no deployment or organization
parameter.

Query parameters (`runtimeFlagsQuerySchema`):

| Parameter   | Type   | Default | Rules                                                                                                                                            |
| ----------- | ------ | ------- | ------------------------------------------------------------------------------------------------------------------------------------------------ |
| `keys`      | string | absent  | Optional comma-separated flag keys, maximum 1000 characters. Trims entries and ignores empty/duplicate keys. Absent evaluates every visible key. |
| `subjectId` | string | absent  | Optional rollout subject override, length 1..256.                                                                                                |

Invalid query lengths (or an empty `subjectId`) fail input validation with 400
`BAD_REQUEST` (`Input validation failed`) before the handler. Unknown requested
keys are evaluated and returned as fallback evaluations with `reason:
"unknown"` rather than a 404.

Response schema `runtimeFlagsEvaluationsSchema` (generated file
`runtime-flags-evaluations.schema.json`):

```json
{
    "evaluations": [
        {
            "key": "new-ui",
            "value": true,
            "kind": "boolean",
            "source": "flag",
            "reason": "matched",
            "flagId": "flag_01",
            "scopeKind": "project"
        }
    ],
    "generatedAt": "2026-01-01T00:00:00.000Z"
}
```

- `value` is a union of boolean, string, number, object or array.
- `kind` is `boolean`, `string`, `number` or `json`.
- `source` is `flag` (a stored flag answered) or `fallback`.
- `reason` is `matched`, `rollout_excluded`, `unknown`, `disabled` or
  `kind_mismatch`.
- `flagId` is the winning flag id or `null`; `scopeKind` is `platform`,
  `project`, `environment`, `service` or `null`.
- With no requested `keys`, keys are the sorted distinct flag keys in the
  token's organization; an organization with no flags returns
  `{"evaluations":[],"generatedAt":"<ISO>"}`.

Errors: 403 `FORBIDDEN` without `flags.read` (`Workload token lacks required
scope: flags.read`); 400 `BAD_REQUEST` for invalid query bounds; owner failures
map as in Section 6.8 (owner timeout/unavailable -> 502 `BAD_GATEWAY`, owner
unauthorized -> 401 `UNAUTHORIZED`, owner forbidden -> 403 `FORBIDDEN`, owner
not found -> 404 `NOT_FOUND`, owner conflict -> 409 `CONFLICT`, owner bad
request -> 400 `BAD_REQUEST`) with fixed gateway messages.

### 6.10 `jobs.list`

Lists schedule definitions owned by the token's service. Requires scope
`jobs.read`. Read-only; no path or query parameters and no request body. There
is no create, edit, pause or run schedule procedure on this socket (durable
one-shot jobs are enqueued through `jobs.enqueue`). Step environment values and
per-step outputs are stripped from the wire shape.

Response wrapper schema `{ jobs: runtimeJobScheduleSchema[] }` (generated file
`runtime-jobs-list.schema.json`; item schema in
`runtime-job-schedule.schema.json`):

```json
{
    "jobs": [
        {
            "id": "job_01",
            "serviceId": "svc_01",
            "name": "nightly",
            "enabled": true,
            "kind": "cron",
            "expression": "0 3 * * *",
            "timezone": "UTC",
            "overlap": "skip",
            "command": "bun run nightly",
            "steps": null,
            "retries": 2,
            "pausedAt": null,
            "pausedBy": null,
            "missedRunPolicy": "skip",
            "retryBackoffSeconds": 30,
            "timeoutSeconds": 600,
            "ttlSeconds": 3600,
            "rowVersion": 1,
            "refusal": null,
            "nextRunAt": "2026-01-02T03:00:00.000Z",
            "createdAt": "2026-01-01T00:00:00.000Z",
            "updatedAt": "2026-01-01T00:00:00.000Z"
        }
    ]
}
```

- `kind` is `cron` or `interval`; `overlap` is `skip`, `allow` or `replace`;
  `missedRunPolicy` is `skip` or `run_once`.
- `command` is `null` when the schedule is defined by `steps`; `steps` is
  `null` for a single-command schedule or an array of
  `{name, image|null, command|null, timeoutSeconds|null}`.
- `pausedAt`/`pausedBy` are `null` while active; `refusal` holds the parser
  refusal sentence or `null`; `nextRunAt` is `null` when not scheduled.
- An empty list returns `{"jobs":[]}`.

Errors: 403 `FORBIDDEN` without `jobs.read` (`Workload token lacks required
scope: jobs.read`); owner failures map as in Section 6.8, including owner
unavailable/timeout -> 502 `BAD_GATEWAY`.

### 6.11 `jobs.listRuns`

Lists recent runs of one schedule owned by the token's service. Requires scope
`jobs.read`. Path parameter `id` is the schedule id (non-empty string); the
token's service bounds lookup, so a schedule belonging to another service is
not found.

Query parameters (`runtimeJobRunsQuerySchema`):

| Parameter | Type              | Default | Rules                                                                   |
| --------- | ----------------- | ------- | ----------------------------------------------------------------------- |
| `limit`   | integer (coerced) | `50`    | `1..200` inclusive; out of range or non-integer fails 400 `BAD_REQUEST` |

Response wrapper schema `{ runs: runtimeJobRunSchema[] }` (generated file
`runtime-job-runs.schema.json`; item schema in `runtime-job-run.schema.json`):

```json
{
    "runs": [
        {
            "id": "run_01",
            "scheduleId": "job_01",
            "status": "success",
            "trigger": "clock",
            "actor": null,
            "scheduledFor": "2026-01-02T03:00:00.000Z",
            "attempt": 1,
            "hasLogs": true,
            "startedAt": "2026-01-02T03:00:01.000Z",
            "finishedAt": "2026-01-02T03:00:05.000Z",
            "exitCode": 0,
            "containerId": "container_01",
            "error": null,
            "createdAt": "2026-01-02T03:00:00.000Z"
        }
    ]
}
```

- `status` is `queued`, `running`, `success`, `failed` or `skipped`;
  `trigger` is `clock`, `manual` or `webhook`; `attempt >= 1`.
- `actor`, `scheduledFor`, `startedAt`, `finishedAt`, `exitCode`,
  `containerId` and `error` are nullable.
- `hasLogs` is `true` when logs exist for the run.
- An existing schedule with no runs returns `{"runs":[]}`. An unknown schedule
  id, or one owned by another service, returns 404 `NOT_FOUND` through the
  owner gateway mapping.

Errors: 403 `FORBIDDEN` without `jobs.read` (`Workload token lacks required
scope: jobs.read`); 400 `BAD_REQUEST` for invalid `id`/`limit`; owner failures
map as in Section 6.8, including owner unavailable/timeout -> 502
`BAD_GATEWAY`.

### 6.12 `jobs.enqueue`

Persists a durable one-shot app job for the token's service and returns the
stored row. Requires scope `jobs.run`. The request is `POST /api/v1/jobs` with
a JSON body (`runtimeJobEnqueueBodySchema`, strict object):

| Field            | Type              | Default | Rules                                                                                       |
| ---------------- | ----------------- | ------- | ------------------------------------------------------------------------------------------- |
| `command`        | string            | —       | Required; trimmed 1..1024 characters; executed as a shell line inside a fresh one-shot container. |
| `payload`        | object            | `{}`    | Optional JSON object; serialized UTF-8 JSON at most 16384 bytes (16 KiB) else 400 `BAD_REQUEST`. |
| `idempotencyKey` | string            | absent  | Optional; trimmed 1..200 characters. Unique per service; a duplicate key returns the existing row. |
| `timeoutSeconds` | integer           | `60`    | Optional; 1..3600 inclusive. One attempt timeout; TTL is `timeoutSeconds + 60` seconds grace. |

The persisted row is `queued` at response time; enqueue does not wait for
execution. Response schema `runtimeAppJobSchema` (HTTP 200):

```json
{
    "id": "8c2f4e1a-2f3b-4a5c-9d6e-7f8a9b0c1d2e",
    "serviceId": "svc_01",
    "deploymentId": "dep_01",
    "status": "queued",
    "command": "bun run backup",
    "result": null,
    "error": null,
    "attempt": 1,
    "maxAttempts": 1,
    "timeoutSeconds": 60,
    "ttlSeconds": 120,
    "createdAt": "2026-01-01T00:00:00.000Z",
    "startedAt": null,
    "finishedAt": null,
    "expiresAt": "2026-01-01T00:02:00.000Z"
}
```

- `serviceId` and `deploymentId` come only from the verified workload token
  (the body cannot name a service). `status` is one of `queued`, `running`,
  `succeeded`, `failed`, `cancelled`, `expired`.
- **Idempotency:** `(serviceId, idempotencyKey)` is unique while the key is
  present (partial unique index). Repeating the same key for the same service
  returns the existing row (200) regardless of its status, without inserting a
  second row or starting a second execution. A key is scoped to one service.
- **Quota:** at most 100 active (`queued` + `running`) jobs per service.
  Enqueue over the cap answers 409 `CONFLICT` (message starts
  `App job quota exceeded`). `maxAttempts` is 1 in this slice; there is no
  automatic retry and no cancel procedure (status `cancelled` is reserved).
- **Execution:** the runtime worker claims a queued row atomically
  (`queued -> running`), resolves the service's latest successful deployment
  environment and saved settings through the same deployment path schedules
  use, and strips `build`-scoped environment keys so the container receives
  only the service's runtime environment. It runs the command in a fresh
  one-shot container (`restart: no`; one-shot Swarm service when the node is an
  active Swarm manager), kills it at `timeoutSeconds`, and records a bounded
  result `{ "exitCode": number|null, "containerId": string|null, "durationMs": number }`.
  Success (`exitCode === 0`) becomes `succeeded`; a non-zero exit or timeout
  becomes `failed` with a fixed safe error sentence (`App job exited with code
  N` / `App job exceeded its timeout (Ns) and was stopped`); a plan refusal
  becomes `failed` with its safe reason. Container env values, captured logs
  and credentials are never stored in `result`/`error` or returned on the wire.
- **TTL and recovery:** `expiresAt = createdAt + (timeoutSeconds + 60)s`. The
  TTL reaper settles any `queued`/`running` row past `expiresAt` as `expired`
  (error `App job TTL expired`). It runs on every enqueue/get and in the
  worker's periodic sweep (every 5 seconds). The worker also sweeps queued
  rows on boot and every 5 seconds (bounded batch of 10 per sweep), so a queued
  job survives process restart and is picked up again; a row left `running` by
  a crashed worker is settled `expired` once its TTL passes.
- **Polling:** enqueue returns before execution finishes. Call `jobs.get` with
  the returned `id` (for example every 250 ms–2 s, bounded by your own
  deadline) until `status` is terminal (`succeeded`, `failed`, `cancelled` or
  `expired`). There is no `waitSeconds` parameter or long-poll in v1.

Errors: 400 `BAD_REQUEST` for missing/oversized/invalid body fields or a
payload over 16 KiB; 403 `FORBIDDEN` without `jobs.run` (`Workload token lacks
required scope: jobs.run`); 409 `CONFLICT` for the active quota; owner failures
map as in Section 6.8 (owner timeout/unreachable/unavailable -> 502
`BAD_GATEWAY`, owner forbidden -> 403 `FORBIDDEN`, etc.). The transport 16 MiB
body limit still applies before the handler (413 `RESOURCE_EXHAUSTED` /
`PAYLOAD_TOO_LARGE`).

### 6.13 `jobs.get`

Reads one durable app job of the token's service. Requires scope `jobs.run`.
Path parameter `id` is the job id (non-empty string); the token's service
bounds the lookup, so an unknown id or a job belonging to another service
answers 404 `NOT_FOUND` through the owner gateway mapping.

Response schema `runtimeAppJobSchema` (same shape as `jobs.enqueue`). A row
returned while the worker runs has `status: "running"`, non-null `startedAt`,
and `result: null`; a terminal row has `finishedAt` set and `result`/`error`
bounded as described in Section 6.12. Each call also runs the TTL reaper for
the service, so a row past `expiresAt` is returned as `expired`.

Errors: 403 `FORBIDDEN` without `jobs.run` (`Workload token lacks required
scope: jobs.run`); 400 `BAD_REQUEST` for an empty/invalid `id`; 404
`NOT_FOUND` for an unknown or other-service job; owner failures map as in
Section 6.8.

## 7. Request and response envelopes

### Unary success

Every procedure except `jobs.enqueue` is parameterless or uses path/query
parameters only; `jobs.enqueue` carries a JSON request body validated by the
contract. A successful unary response is JSON with the exact success schema in
Section 6. The OpenAPI handler sets the JSON content
type; transport-generated JSON endpoints and errors use
`application/json; charset=utf-8` (see Section 3 for the contract-error
content-type difference). Every response includes `x-request-id` and
`x-deployer-runtime-version: 1`.

### Contract error envelope (OpenAPIHandler)

Errors thrown through the oRPC contract or generated by the OpenAPI handler use
the oRPC JSON error shape and `content-type: application/json` (no charset):

```json
{
    "defined": true,
    "code": "FORBIDDEN",
    "message": "Workload token lacks required scope: logs.read",
    "data": {
        "statusCode": 403,
        "code": "FORBIDDEN",
        "message": "Workload token lacks required scope: logs.read",
        "orpcCode": "FORBIDDEN"
    }
}
```

- `defined` is `true` when the error was thrown through a contract-declared
  error definition (`errors.FORBIDDEN(...)`, `errors.NOT_FOUND(...)`, etc.).
- `defined` is `false` for input validation failures, unexpected/undeclared
  errors, and the streamed body-limit backstop (`PAYLOAD_TOO_LARGE`).
- `data` is optional on the wire; when present for standard domain errors it
  follows `standardDomainErrorPayloadSchema`:
  `{statusCode:number, code:string, message:string, orpcCode:string, correlationId?:string}`.
  The runtime currently never sets `correlationId` in procedure errors.
  Validation errors put standard-schema issues under `data.issues` instead of
  the standard domain payload.
- The HTTP status is selected by oRPC's `COMMON_ERROR_STATUS_MAP` from the
  code, **not** from `data.statusCode`. For the reachable codes here the two
  agree; see the `FAILED_DEPENDENCY` caveat in Section 8.

Example `defined: false` validation error (400):

```json
{
    "defined": false,
    "code": "BAD_REQUEST",
    "message": "Input validation failed",
    "data": {
        "issues": []
    }
}
```

The `issues` array contains standard-schema issue objects and is populated only
when validation reports them; it is shown shortened here.

### Transport error envelope

Errors produced by the Unix transport or auth provider before/around the
handler use a different shape and never include `defined` or `data`:

```json
{
    "code": "UNAUTHENTICATED",
    "message": "A valid workload token is required.",
    "requestId": "4f4f0f0e-6a8c-4d5b-9a7e-2a5c0f3b9d10"
}
```

The request id is also returned in the `x-request-id` response header.
`PAYLOAD_TOO_LARGE` from the streamed body-limit backstop is a hybrid: it is
emitted as an OpenAPI-shaped error body (`defined: false`, code
`PAYLOAD_TOO_LARGE`, no data), not as the transport envelope. The TypeScript
SDK normalizes both families into `RuntimeHttpError` while preserving the
decoded body, `code`, and HTTP `status`.

## 8. Error taxonomy

There are two wire families, plus the mid-stream SSE error event described in
Section 9. Do not assume every error has both `requestId` and `data`.

### Transport and authentication errors

| HTTP | Code                                | Message                                                                             | Trigger                                                                                  |
| ---- | ----------------------------------- | ----------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------- |
| 401  | `UNAUTHENTICATED`                   | `Missing or malformed bearer token`                                                 | Missing `Authorization`, wrong scheme, empty token, or trailing junk                     |
| 401  | `UNAUTHENTICATED`                   | `A valid workload token is required.`                                               | Any token parse, header, audience, claim, signature, retired-secret, or expiry failure   |
| 500  | `WORKLOAD_TOKEN_SECRET_UNAVAILABLE` | `The workload runtime door cannot verify tokens: this node has no platform secret.` | Node state unavailable or no non-empty current platform secret                           |
| 500  | `INTERNAL_SERVER_ERROR`             | `Internal server error`                                                             | Unexpected failure in auth, context build, or transport before/around the handler        |
| 404  | `NOT_FOUND`                         | `The requested route does not exist`                                                | Path outside `/api`, unknown path under `/api` after auth, or wrong HTTP method (no 405) |
| 413  | `RESOURCE_EXHAUSTED`                | `The request body must be at most 16777216 bytes`                                   | Precheck: declared `Content-Length` exceeds 16 MiB; also sets `connection: close`        |

All transport errors use `content-type: application/json; charset=utf-8`,
`x-request-id`, and `x-deployer-runtime-version: 1`. There is no
`WWW-Authenticate` header on 401.

### Body-limit streamed backstop

If the request body is chunked/streamed without a declared over-limit
`Content-Length` and exceeds 16 MiB while being read, `BodyLimitPlugin` aborts
the read and the transport's error path emits HTTP 413 with the OpenAPI-shaped
body `{"defined":false,"code":"PAYLOAD_TOO_LARGE","message":"Payload Too Large"}`
and no data. This is the
only current 413 that uses the OpenAPI error shape; the precheck above uses the
transport envelope `RESOURCE_EXHAUSTED`. Current procedures accept no bodies, so
the precheck and backstop are boundary guards rather than normal procedure
errors.

### Contract errors

Every runtime procedure declares the standard error set via
`.errors((e) => [...standardDomainErrorContracts(e)])`:
`NOT_FOUND` 404, `BAD_REQUEST` 400, `CONFLICT` 409, `UNAUTHORIZED` 401,
`FORBIDDEN` 403, `FAILED_DEPENDENCY` 424, `BAD_GATEWAY` 502. Of these, the
following are reachable in the current runtime implementation:

| HTTP | Code                    | `defined` | Current trigger and message                                                                                                                                                                                                                                                                                                                                       |
| ---- | ----------------------- | --------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 400  | `BAD_REQUEST`           | `false`   | Input validation (`Input validation failed`, with standard-schema `data.issues`) on logs/flags/jobs and malformed request bodies plus `jobs.enqueue` payloads over 16 KiB; gateway-mapped owner `BAD_REQUEST` on config/flags/jobs is `defined: true` with message `The runtime request was invalid.`                                                                                                      |
| 401  | `UNAUTHORIZED`          | `true`    | Gateway-mapped owner unauthorized on config/flags/jobs: `The workload is not authorized for this runtime request.`; handler guard when a bearer credential is absent: `A valid workload bearer token is required.` (transport auth failures earlier use `401 UNAUTHENTICATED`, never this contract code).                                                         |
| 403  | `FORBIDDEN`             | `true`    | Missing scope on any scoped procedure (`discovery.resolve`/`discovery.list`, `config.get`, `flags.evaluate`, `jobs.list`/`jobs.listRuns`, `jobs.enqueue`/`jobs.get`, `logs.query`/`logs.stream`, `metrics.snapshot`): `Workload token lacks required scope: <scope>`. Gateway-mapped owner forbidden on config/flags/jobs: `The workload is forbidden from this runtime request.`            |
| 404  | `NOT_FOUND`             | `true`    | Unknown service in discovery: `Unknown service: '<name>'`. Docker engine 404 for logs/stream/metrics: `Deployment '<id>' was not found on this node`. Gateway-mapped owner not found on config/flags/jobs (including another service's app job in `jobs.get`): `The requested runtime resource was not found.`                                                                                                        |
| 409  | `CONFLICT`              | `true`    | Gateway-mapped owner conflict on config/flags/jobs, including `jobs.enqueue` per-service active quota (100): `The runtime request conflicted with the current state.`                                                                                                                                                                                                                                                      |
| 502  | `BAD_GATEWAY`           | `true`    | Docker logs/stream/metrics failure other than 404: `Could not read logs for deployment '<id>': <error.message>`, `Could not follow logs for deployment '<id>': <error.message>`, or `Could not read metrics for deployment '<id>': <error.message>`. Owner gateway timeout/unreachable/unavailable on config/flags/jobs: `The runtime dependency is unavailable.` |
| 500  | `INTERNAL_SERVER_ERROR` | `false`   | Unexpected defect escaping a procedure handler; not a declared contract error definition                                                                                                                                                                                                                                                                          |

Declared but **not currently emitted** by runtime procedures:

- `FAILED_DEPENDENCY` 424. This code is declared in the contract data with
  `statusCode: 424`, but oRPC's `COMMON_ERROR_STATUS_MAP` has no
  `FAILED_DEPENDENCY` key. If it were ever raised through the generic mapping,
  the wire status would fall back to 400 rather than 424 unless explicitly
  mapped. It is declared only today; do not rely on it.

The config/flags/jobs procedures reach the owner services through
`RuntimeGateway` on the node agent. Owner errors keep their standard category
(`UNAUTHORIZED`, `FORBIDDEN`, `NOT_FOUND`, `BAD_REQUEST`, `CONFLICT`) and the
gateway maps timeouts, unreachable transports and unknown failures to
`BAD_GATEWAY` 502 with fixed safe messages; owner error detail is not echoed.

Wire status caveat: for the normal codes above, HTTP status comes from
`COMMON_ERROR_STATUS_MAP` (`FORBIDDEN -> 403`, `NOT_FOUND -> 404`,
`BAD_GATEWAY -> 502`, `BAD_REQUEST -> 400`, etc.), while `data.statusCode` is a
separate field in the payload. The two agree for current reachable errors.

There are **no** contract codes named `PERMISSION_DENIED`, `INVALID_ARGUMENT`,
`FAILED_PRECONDITION`, `RESOURCE_EXHAUSTED`, `DEADLINE_EXCEEDED`, `ABORTED`,
`UNAVAILABLE`, or `INTERNAL` in the current runtime wire. In particular:

- Wrong scope is `FORBIDDEN`, not `PERMISSION_DENIED`.
- Validation is `BAD_REQUEST`, not `INVALID_ARGUMENT`.
- Oversized bodies are transport `RESOURCE_EXHAUSTED` / OpenAPI
  `PAYLOAD_TOO_LARGE`, not a contract `RESOURCE_EXHAUSTED`.
- Version mismatch has no server error yet; planned 426/`FAILED_PRECONDITION`
  is not implemented.

The earlier audit plan's broader error taxonomy (including those planned codes,
`PERMISSION_DENIED`, `Last-Event-ID` resume, and a `retryable` error field) does
not match the current wire and is roadmap material only.

### SSE mid-stream errors

After the `text/event-stream` response has started, an error escaping the
stream generator is written as an SSE `event: error` frame whose `data` is the
serialized oRPC error (OpenAPI error shape, for example
`{"defined":false,"code":"INTERNAL_SERVER_ERROR","message":"Internal server error"}`
or a defined error shape if one is thrown), followed by closing the
connection. There is no HTTP status available after headers are sent. A
per-container log reader failure is swallowed in the multiplexer: that
container stops producing lines and the other containers continue, with no
error frame. An abrupt socket drop or agent shutdown can close the stream
without an `event: close` or `event: error` frame. See Section 9.

### Retryable guidance

Retry policy belongs to the caller. The SDK has **no automatic retries** or
reconnect loop. Its `RuntimeHttpError.retryable`/`RuntimeError.retryable` flag is
advice, not an action. Current guidance:

| Condition                                                                                                                                     | Retry guidance                                                                                                                                                                                                                                                                                                                                                                           |
| --------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Socket `ENOENT` or `EACCES`                                                                                                                   | Not retryable as-is. Fix configuration, mounting, directory mode, socket mode/owner, or coordinate with the platform.                                                                                                                                                                                                                                                                    |
| Socket `ECONNREFUSED`                                                                                                                         | May retry with bounded exponential backoff + jitter while the agent is starting or restarting. If it persists, check `NODE_AGENT_RUNTIME_ENABLED` and the agent process.                                                                                                                                                                                                                 |
| Socket `EPIPE` or connection reset/half-close                                                                                                 | Treat as connection loss; safe replay only when the caller decides a read is idempotent. Do not reuse a closed SDK transport; create a new client after reconnecting.                                                                                                                                                                                                                    |
| 400 `BAD_REQUEST`, 401 `UNAUTHENTICATED`, 403 `FORBIDDEN`, 404 `NOT_FOUND`, 409 `CONFLICT`, 413 (`RESOURCE_EXHAUSTED` or `PAYLOAD_TOO_LARGE`) | Not retryable without changing the request/credential/configuration.                                                                                                                                                                                                                                                                                                                     |
| 500 `WORKLOAD_TOKEN_SECRET_UNAVAILABLE`                                                                                                       | Not retryable until the node has a platform secret configured.                                                                                                                                                                                                                                                                                                                           |
| 500 unexpected `INTERNAL_SERVER_ERROR` or 502 `BAD_GATEWAY`                                                                                   | Reads may be retried with bounded exponential backoff + jitter; `BAD_GATEWAY` can reflect a transient Docker/node condition or an unavailable config/flags/jobs owner gateway. If persistent, report the `x-request-id`. The SDK marks most status >= 500 (except 501) retryable by default; callers should still inspect `code` and avoid retrying `WORKLOAD_TOKEN_SECRET_UNAVAILABLE`. |
| SDK timeout / abort / protocol mismatch / absent platform                                                                                     | Not retryable (`RuntimeTimeoutError`, `RuntimeAbortError`, `RuntimeProtocolError`, `PlatformAbsentError`).                                                                                                                                                                                                                                                                               |

There is no `Retry-After`, `429`, `DEADLINE_EXCEEDED`, server deadline header,
or `retryable` field in error bodies in v1; those are roadmap items, not
current behavior.

## 9. Server-Sent Events for `logs.stream`

`GET /api/v1/logs/stream` returns `200` with
`content-type: text/event-stream` and the common `x-request-id` /
`x-deployer-runtime-version: 1` headers.

### Wire framing

1. On open, the server writes the initial comment frame (shown with its
   trailing blank line; bytes `3a 20 0a 0a`):

    ```text
    : 

    ```

    That is a colon, a space, LF, LF. SSE parsers ignore comment lines.

2. Each log line is emitted as a data frame with no `event` field, so
   standards-based SSE clients see the default event type `message` (the
   frame ends with LF LF, shown as a trailing blank line):

    ```text
    data: {"id":"cid123:2026-01-01T00:00:00.000000000Z:0","containerId":"cid123","containerName":"worker.1","at":"2026-01-01T00:00:00.000000000Z","stream":"stdout","level":"info","text":"worker ready"}

    ```

    The `data:` value is one compact JSON object with the `RuntimeLogLine` shape
    from Section 6.5. The server does not emit `id:` or `retry:` fields and does
    not name a `log` event.

3. While the stream is idle, the server emits an empty keep-alive comment frame
   every **15000 ms**:

    ```text
    : 

    ```

    There is no `event: heartbeat` event. Clients must ignore comment lines and
    may use their arrival to distinguish an idle live stream from a dead
    socket; the planned 45 s client silence timeout is not implemented in the
    current SDK, and the server has no slow-consumer close.

4. Normal completion (for example, zero matching containers, or the generator
   ending) is signaled with an `event: close` SSE event. Treat `event: close`
   as a clean end of the follow; it is not a log line.

5. If an error escapes after the stream has started, the server emits (ending
   with LF LF):

    ```text
    event: error
    data: {"defined":false,"code":"INTERNAL_SERVER_ERROR","message":"Internal server error"}

    ```

    and then closes the stream. The `data` JSON is a serialized oRPC error
    (OpenAPI shape: `defined`, `code`, `message`, optional `data`). The exact
    code/message depends on the error thrown; the example is the generic
    unexpected case. There is no HTTP status after the stream has started.

6. If the client disconnects, the response close aborts the handler signal; the
   generator's `finally` calls `iterator.return()` on every per-container log
   reader. An agent shutdown/drain may close the connection after the 10 s drain
   without a `close` or `error` frame.

### Current limitations and resume strategy

- No `id:` field, no `retry:` field, no cursor/`after` parameter, and no
  `Last-Event-ID` handling. oRPC passes `Last-Event-ID` to procedure options,
  but the runtime ignores it. Clients cannot resume a dropped follow from the
  same connection.
- No level/filter query parameter exists. If a client wants fewer lines it
  filters client-side.
- No bounded stream buffer or slow-consumer disconnect: the multiplexer uses
  an unbounded in-memory queue. A consumer that stops reading can cause the
  agent to buffer lines until the connection closes; plan for that limit.
- Per-container reader errors are swallowed: only that container stops; the
  stream and other containers continue, with no error frame.
- The only resume mechanism is to open a **new** stream with
  `since=<last seen timestamp>` (or slightly before) and deduplicate lines by
  `id` (`${containerId}:${atISO}:${index}`). Docker `since` is floored to whole
  seconds, so duplicates are expected at the boundary; deduplicate. A gap can
  occur if the agent's Docker window no longer contains lines older than the
  reconnect.
- `since` also applies to the initial `tail` replay window.

### Client cancellation

- Raw HTTP: abort/destroy the request or socket; do not expect a final SSE
  frame. The server observes response close, aborts the handler signal, and
  closes per-container Docker readers.
- SDK: `logs.stream(...)` is a lazy `AsyncIterable`; calling `iterator.return()`
  (including `break` out of `for await`) closes the response and server
  readers. `runtime.close()` aborts in-flight streams and destroys owned
  connections. A per-call `signal` cancels that stream. The SDK does not
  reconnect automatically.

## 10. Limits, timeouts and lifecycle

### Protocol and transport limits

| Limit                         | Value                                                 | Notes                                                                                                 |
| ----------------------------- | ----------------------------------------------------- | ----------------------------------------------------------------------------------------------------- |
| Socket path                   | <= 100 UTF-8 bytes, absolute, no NUL, no trailing `/` | Enforced before directory creation/bind; Windows unsupported                                          |
| Socket directory              | `0755` when created                                   | Existing directory mode is not changed                                                                |
| Socket mode                   | `0660`                                                | Applied after bind; ownership failure is fatal                                                        |
| Socket ownership              | default `0:0` via `NODE_AGENT_SOCKET_UID/GID`         | `chown` before `chmod`                                                                                |
| Stale-socket probe timeout    | `1000 ms`                                             | Live socket is never removed                                                                          |
| Ready file                    | `${socketPath}.ready`, mode `0644`                    | JSON `{pid,startedAt,socket}`; removed on close                                                       |
| Request body limit            | `16 MiB` = `16_777_216` bytes                         | Precheck 413 `RESOURCE_EXHAUSTED` sets `connection: close`; streamed backstop 413 `PAYLOAD_TOO_LARGE` |
| `logs.query.limit`            | integer `1..2000`, default `300`                      | Coerced integer; out of range 400                                                                     |
| `logs.stream.tail`            | integer `0..2000`, default `200`                      | Coerced integer; `0` replays nothing                                                                  |
| `since`                       | ISO date string coerced to date                       | Passed to Docker as floor epoch seconds; invalid 400                                                  |
| `flags.evaluate.keys`         | string max `1000` characters, optional                | Comma-separated flag keys; over length fails 400                                                      |
| `flags.evaluate.subjectId`    | string `1..256` characters, optional                  | Rollout subject override; invalid length 400                                                          |
| `jobs.listRuns.limit`         | integer `1..200`, default `50`                        | Coerced integer; out of range 400                                                                     |
| `jobs.enqueue.command`        | string 1..1024, trimmed, required                     | Missing/blank/over length 400                                                                          |
| `jobs.enqueue.payload`        | JSON object, serialized <= `16384` bytes, default `{}`| Over 16 KiB 400; 16 MiB transport limit still applies                                                  |
| `jobs.enqueue.idempotencyKey` | string 1..200, trimmed, optional                      | Unique per service; duplicate returns existing row without re-running                                  |
| `jobs.enqueue.timeoutSeconds` | integer `1..3600`, default `60`                       | TTL is timeout + 60s grace; expired queued/running rows settle `expired`                               |
| `jobs.enqueue` active quota    | `100` queued+running jobs per service                 | Over cap 409 `CONFLICT`                                                                                |
| App job worker sweep          | boot + every `5000 ms`, batch `10`                    | Picks persisted queued rows and reaps TTL-expired rows                                                 |
| Owner gateway call timeout    | `5_000 ms` default via `NODE_AGENT_CALL_TIMEOUT_MS`   | Bounds config/flags/jobs owner calls; timeout maps to 502 `BAD_GATEWAY`                               |
| SSE keep-alive comment        | every `15000 ms`                                      | Initial `: \n\n` on open; no heartbeat event                                                          |
| Drain timeout (runtime door)  | `10_000 ms` fixed                                     | `NODE_AGENT_DRAIN_TIMEOUT_MS` is not wired to this door                                               |
| Server request/header timeout | none                                                  | No server-side deadline; stream can remain open indefinitely while healthy                            |
| Rate limit / quota            | none implemented                                      | No 429 or quota headers                                                                               |
| Idempotency keys              | `jobs.enqueue` body `idempotencyKey` only              | Partial unique index on `(service_id, idempotency_key)`; no generic header or other procedure         |

There is no `X-Deployer-Timeout-Ms` request header, deadline header, request
timeout, or server-side cancellation deadline. There is no 405 response for
wrong methods and no 503 response during drain. There is no cursor pagination,
idempotency, or rate-limit protocol machinery in v1.

### SDK deadline and connection behavior

The TypeScript SDK (`unixSocketFetch` and `RuntimeClient`) documents these
behaviors:

- `timeoutMs` defaults to `30_000`; `0` disables it. It bounds the wait for
  **response headers only**. Once headers arrive, a followed SSE body outlives
  the deadline and is not cut by `timeoutMs`. A caller `AbortSignal` is
  forwarded and cancels the request/body. Negative or non-finite `timeoutMs`
  throws `TypeError` in the constructor; a blank `socketPath`/`tokenFile`
  throws `TypeError`.
- A timeout while waiting for headers maps to `RuntimeTimeoutError` with
  `timeoutMs`; the request is destroyed and not retried. `RuntimeTimeoutError`
  is non-retryable. Once a stream is open, use the stream's `signal`,
  `break`, or `close()` rather than `timeoutMs` to stop it.
- The transport never follows redirects, never reads proxy environment
  variables, and never adds Cookie or credential headers of its own. The client
  adds `Authorization: Bearer <token>` and
  `x-deployer-runtime-version: 1`.
- Socket errors map to `RuntimeNetworkError` with `errno` and `socketPath` and
  dedicated messages:
    - `ENOENT`: `No Unix socket exists at "<socketPath>" (ENOENT).`
    - `ECONNREFUSED`: `The Unix socket at "<socketPath>" refused the connection (ECONNREFUSED).`
    - `EACCES`: `Permission denied connecting to the Unix socket at "<socketPath>" (EACCES).`
    - `EPIPE`: `The Unix socket at "<socketPath>" closed while the request was being written (EPIPE).`
    - Request close before headers: network error wrapping
      `The Unix socket request closed before a response arrived.`
- `RuntimeClient.close()` aborts the client lifetime signal (cancelling
  in-flight calls and streams), destroys in-flight requests/responses, calls
  `agent.destroy()` on the owned keep-alive agent, and is idempotent. After
  close, calls fail with `RuntimeAbortError` and `isAvailable()` is false.
  `[Symbol.asyncDispose]` calls `close()`. `logs.stream` is lazy: it opens the
  socket on first `next()`; breaking or closing calls the iterator's `return()`.
  The SDK installs no signal handlers; callers should close in `finally` after
  their own drain.
- The SDK does not retry or reconnect automatically. `RuntimeError.retryable`
  defaults to `true` for network errors, `429`, and status `>= 500` except
  `501`, and `false` for 4xx, timeout, abort, protocol mismatch, and absent
  platform. Treat the flag as advice; inspect `code` (for example, do not retry
  `WORKLOAD_TOKEN_SECRET_UNAVAILABLE` merely because its status is 500).

### Connection semantics, restart and redeploy

- `ENOENT`: no socket file at the path (door disabled, volume not mounted, or
  socket already removed after shutdown). Fix environment/mount/enablement;
  retrying unchanged is pointless.
- `ECONNREFUSED`: a stale socket file remains or a process is not accepting yet
  (agent starting/restarting/draining). Clear it only via agent bind; clients
  may retry with bounded backoff while the agent starts.
- `EACCES`: directory/socket permissions or owner mismatch. The socket is mode
  `0660` with configured uid:gid; ensure the workload identity/group can reach
  the directory and connect. Fix permissions/config; do not retry blindly.
- `EPIPE` / reset / half-close: the peer closed while writing or before a
  response. Agent shutdown/restart can cause this; the SDK surfaces a network
  error. Do not reuse a closed transport/client; create a new one after
  reconnecting. All current procedures are reads, so a caller may decide to
  retry with backoff, but must handle duplicates for logs/stream via "since +
  id" dedupe.
- Agent restart: socket can be briefly absent (`ENOENT`) or stale
  (`ECONNREFUSED`) until the new agent binds; existing connections drop.
  Existing workload environment/token remains valid while the platform secret
  generation and `exp` remain valid. The agent replaces a stale socket on bind
  and refuses to steal a live one.
- Redeploy: the platform mints a fresh token and injects it with the new
  deployment id into the replacement workload (and overwrites spoofed
  `DEPLOYER_*` values). Use the new injected token/socket; old tokens are not
  revoked by deployment existence alone—they fail once their signing secret is
  retired/rotated out of the ring or `exp` passes (no revocation list currently).
  `meta.whoami` changes; `meta.info` protocol stays `1`.
- Server cancellation: response close aborts the request signal; stream
  generators close Docker readers in `finally`; `close()` calls
  `closeAllConnections()` after the drain window.

## 11. SDK-less examples

All paths below are HTTP/1.1 over the Unix socket. The host in a URL used with
`curl --unix-socket` or `http.request({ socketPath })` is irrelevant to
routing; `http://deployer` is a placeholder. The socket path and token are the
injected values; no SDK import is used.

```bash
SOCK="/run/deployer-runtime/runtime.sock"
TOKEN="$DEPLOYER_RUNTIME_TOKEN"
BASE="http://deployer"

# Liveness (auth-free, any method)
curl --unix-socket "$SOCK" -sS "$BASE/health"

# Generated OpenAPI document (auth-free, any method)
curl --unix-socket "$SOCK" -sS "$BASE/openapi.json"

# meta.info
curl --unix-socket "$SOCK" -sS \
  -H "Authorization: Bearer $TOKEN" \
  -H "X-Deployer-Runtime-Version: 1" \
  "$BASE/api/v1/meta"

# meta.whoami
curl --unix-socket "$SOCK" -sS \
  -H "Authorization: Bearer $TOKEN" \
  -H "X-Deployer-Runtime-Version: 1" \
  "$BASE/api/v1/meta/whoami"

# discovery.resolve and discovery.list
curl --unix-socket "$SOCK" -sS \
  -H "Authorization: Bearer $TOKEN" \
  -H "X-Deployer-Runtime-Version: 1" \
  "$BASE/api/v1/discovery/services/worker"

curl --unix-socket "$SOCK" -sS \
  -H "Authorization: Bearer $TOKEN" \
  -H "X-Deployer-Runtime-Version: 1" \
  "$BASE/api/v1/discovery/services"

# config.get: resolved non-secret snapshot for the token's deployment
curl --unix-socket "$SOCK" -sS \
  -H "Authorization: Bearer $TOKEN" \
  -H "X-Deployer-Runtime-Version: 1" \
  "$BASE/api/v1/config"

# flags.evaluate: optional comma-separated keys and subjectId
curl --unix-socket "$SOCK" -sS \
  -H "Authorization: Bearer $TOKEN" \
  -H "X-Deployer-Runtime-Version: 1" \
  "$BASE/api/v1/flags?keys=new-ui,beta&subjectId=user-1"

# jobs.list and jobs.listRuns: limit 1..200, default 50
curl --unix-socket "$SOCK" -sS \
  -H "Authorization: Bearer $TOKEN" \
  -H "X-Deployer-Runtime-Version: 1" \
  "$BASE/api/v1/jobs"

curl --unix-socket "$SOCK" -sS \
  -H "Authorization: Bearer $TOKEN" \
  -H "X-Deployer-Runtime-Version: 1" \
  "$BASE/api/v1/jobs/job-01/runs?limit=50"

# jobs.enqueue: durable one-shot app job (scope jobs.run), then poll jobs.get
curl --unix-socket "$SOCK" -sS \
  -H "Authorization: Bearer $TOKEN" \
  -H "X-Deployer-Runtime-Version: 1" \
  -H "Content-Type: application/json" \
  -d '{"command":"bun run backup","payload":{"dryRun":false},"idempotencyKey":"backup-1"}' \
  "$BASE/api/v1/jobs"

curl --unix-socket "$SOCK" -sS \
  -H "Authorization: Bearer $TOKEN" \
  -H "X-Deployer-Runtime-Version: 1" \
  "$BASE/api/v1/jobs/job-01"

# logs.query: bounded page; since optional ISO string
curl --unix-socket "$SOCK" -sS \
  -H "Authorization: Bearer $TOKEN" \
  -H "X-Deployer-Runtime-Version: 1" \
  "$BASE/api/v1/logs?limit=100&since=2026-01-01T00:00:00.000Z"

# logs.stream: follow from now; -N disables curl buffering
curl -N --unix-socket "$SOCK" -sS \
  -H "Authorization: Bearer $TOKEN" \
  -H "X-Deployer-Runtime-Version: 1" \
  -H "Accept: text/event-stream" \
  "$BASE/api/v1/logs/stream?tail=0"

# metrics.snapshot
curl --unix-socket "$SOCK" -sS \
  -H "Authorization: Bearer $TOKEN" \
  -H "X-Deployer-Runtime-Version: 1" \
  "$BASE/api/v1/metrics"
```

Do not use `?level=info` on `logs.stream` (or `logs.query`): no level/filter
parameter exists. Use `tail`/`since` only.

### `node:http` unary example

```js
import http from 'node:http'

const socketPath = process.env.DEPLOYER_RUNTIME_SOCKET
const token = process.env.DEPLOYER_RUNTIME_TOKEN

function runtimeRequest(path) {
    return new Promise((resolve, reject) => {
        const req = http.request(
            {
                socketPath,
                path,
                method: 'GET',
                headers: {
                    authorization: `Bearer ${token}`,
                    'x-deployer-runtime-version': '1',
                    accept: 'application/json',
                },
            },
            (res) => {
                let raw = ''
                res.setEncoding('utf8')
                res.on('data', (chunk) => (raw += chunk))
                res.on('end', () => {
                    let body
                    try {
                        body = raw === '' ? undefined : JSON.parse(raw)
                    } catch (error) {
                        reject(error)
                        return
                    }
                    resolve({
                        status: res.statusCode,
                        headers: res.headers,
                        body,
                    })
                })
            }
        )
        req.on('error', reject)
        req.end()
    })
}

const me = await runtimeRequest('/api/v1/meta/whoami')
const info = await runtimeRequest('/api/v1/meta')
const services = await runtimeRequest('/api/v1/discovery/services')
const worker = await runtimeRequest('/api/v1/discovery/services/worker')
const config = await runtimeRequest('/api/v1/config')
const flags = await runtimeRequest('/api/v1/flags?keys=new-ui&subjectId=user-1')
const jobs = await runtimeRequest('/api/v1/jobs')
const runs = await runtimeRequest('/api/v1/jobs/job-01/runs?limit=50')
const logs = await runtimeRequest('/api/v1/logs?limit=100')
const snapshot = await runtimeRequest('/api/v1/metrics')
console.log(
    me,
    info,
    services,
    worker,
    config,
    flags,
    jobs,
    runs,
    logs,
    snapshot
)
```

Non-2xx responses still parse as JSON; inspect `status` and `body.code`/
`body.defined` to distinguish transport errors (`requestId`) from contract
errors (`defined`, `data`).

### `node:http` SSE parser example

```js
import http from 'node:http'

const socketPath = process.env.DEPLOYER_RUNTIME_SOCKET
const token = process.env.DEPLOYER_RUNTIME_TOKEN

const controller = new AbortController()
const req = http.request(
    {
        socketPath,
        path: '/api/v1/logs/stream?tail=0',
        method: 'GET',
        signal: controller.signal,
        headers: {
            authorization: `Bearer ${token}`,
            'x-deployer-runtime-version': '1',
            accept: 'text/event-stream',
        },
    },
    (res) => {
        if (res.statusCode !== 200) {
            let raw = ''
            res.setEncoding('utf8')
            res.on('data', (chunk) => (raw += chunk))
            res.on('end', () => {
                console.error('stream rejected', res.statusCode, raw)
            })
            return
        }

        let buffer = ''
        res.setEncoding('utf8')
        res.on('data', (chunk) => {
            buffer += chunk.replaceAll('\r\n', '\n')
            let boundary
            while ((boundary = buffer.indexOf('\n\n')) !== -1) {
                const frame = buffer.slice(0, boundary)
                buffer = buffer.slice(boundary + 2)
                handleFrame(frame)
            }
        })
        res.on('end', () => {
            // A frame without a trailing blank line at EOF is incomplete.
            if (buffer.trim() !== '') handleFrame(buffer)
        })
    }
)

function handleFrame(frame) {
    let event = 'message'
    const data = []
    for (const line of frame.split('\n')) {
        if (line === '' || line.startsWith(':')) continue
        if (line.startsWith('event:')) {
            event = line.slice('event:'.length).trim()
        } else if (line.startsWith('data:')) {
            data.push(line.slice('data:'.length).replace(/^ /, ''))
        }
        // id: and retry: are not emitted by runtime.v1; ignore them if present.
    }
    if (data.length === 0) return // comment/keep-alive

    const value = JSON.parse(data.join('\n'))
    if (event === 'close') {
        console.log('stream ended normally')
        return
    }
    if (event === 'error') {
        console.error('stream error', value)
        return
    }
    // Default SSE event is `message`: value is one RuntimeLogLine.
    console.log(value.id, value.at, value.level, value.text)
}

req.on('error', (error) => {
    if (error.name !== 'AbortError') console.error(error)
})
req.end()

// To stop: controller.abort() (or req.destroy()).
```

The parser must tolerate chunk boundaries splitting frames, ignore comment
lines (`:` prefix), treat absent `event:` as `message`, handle `event: close` as
normal completion, and handle `event: error` whose data is a serialized oRPC
error. There are no `id:` or `retry:` lines and no `Last-Event-ID` resume.

## 12. Conformance, artifacts and governance

### Offline checks and live conformance

The protocol tooling has two layers:

1. **Offline generation and self-check**
    ```bash
    bun run protocol:generate
    bun run check:protocol      # alias: bun run protocol:check
    ```
    `protocol:generate` regenerates the OpenAPI document and JSON Schema files
    from the contract source. Conformance vectors are hand-authored and checked
    in alongside them. `check:protocol`/`protocol:check` regenerates the
    generated artifacts into a temporary location and diffs against the
    checked-in files, then runs the offline vector self-check. A contract change
    MUST update the generated artifacts and any affected vectors in the same
    change.
2. **Live socket conformance**
    ```bash
    bun run protocol:conformance -- \
      --vectors protocol/vectors \
      --socket /run/deployer-runtime/runtime.sock \
      --token "$DEPLOYER_RUNTIME_TOKEN"
    ```
    This runs the checked-in vectors against an agent listening on a real Unix
    socket. Current vectors cover happy path, error, auth, version and limit
    cases for every current procedure, including `jobs.enqueue` happy /
    idempotent-duplicate / validation / wrong-scope and `jobs.get` happy. The
    config/flags/jobs wrong-scope auth vectors use the legacy token variant
    supplied with `--token-no-new-scopes <token>` (it lacks `jobs.run` too);
    logs wrong-scope uses `--token-no-logs <token>`. Regenerating
    `protocol/openapi` and `protocol/schema` and adding the `jobs.enqueue` /
    `jobs.get` entries to the conformance `PROCEDURES` table is required before
    offline validation accepts the new vectors. Roadmap categories that do not exist yet
    (pagination, idempotency, rate limits, deadline headers, 426/429/503/405,
    connection-level Last-Event-ID resume, heartbeat event, slow-consumer close)
    are not encoded as current behavior; adding them requires implementing and
    specifying them first.

Source scripts are `scripts/runtime-protocol.ts` and
`scripts/runtime-conformance.ts`; the canonical artifacts live under
`protocol/`. In CI, publish and protocol gates should run `check:protocol`
before docs/build/publish steps.

### Change governance

- A protocol change requires a contract change, regenerated checked-in
  artifacts, updated conformance vectors when bytes change, and a matching
  TypeScript SDK update. A protocol change implemented only in one SDK is not
  complete: cross-language conformance is the contract gate.
- Additive-only changes stay in `runtime.v1`. Removing/renaming fields, changing
  status/error codes or semantics requires a new protocol major (`runtime-v2`
  directory/artifact set), not an in-place edit.
- Deprecations are documented here and in the SDK README; old paths/fields stay
  available for at least one minor protocol version (target six months).
- The protocol version is independent of SDK semver; release tags belong to
  packages (see [publishing.md](./publishing.md)).
- Artifacts and docs pointers: canonical OpenAPI
  [`../../protocol/openapi/runtime-v1.json`](../../protocol/openapi/runtime-v1.json),
  JSON Schema [`../../protocol/schema/`](../../protocol/schema/), vectors
  [`../../protocol/vectors/`](../../protocol/vectors/) and
  [`../../protocol/vectors/README.md`](../../protocol/vectors/README.md).
- Publishing, package names, registry plan and the current blockers are in
  [`docs/protocol/publishing.md`](./publishing.md). The docs site pages live in
  `apps/doc/content/docs/runtime/`.
