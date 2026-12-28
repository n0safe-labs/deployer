# deployer-runtime

Typed Python client for the **Deployer Runtime API**.

- Package: `deployer-runtime` (import `deployer_runtime`)
- SDK version: `0.1.0`
- Runtime protocol: `runtime.v1` (protocol major `1`)
- Python: `>=3.10`
- Dependencies: none (standard library only)
- Transport: HTTP/1.1 over a Unix domain socket, no TCP, no TLS, no proxies

The Runtime API is the local API a deployed workload uses to talk to its node
agent: identity (`whoami`), service discovery, resolved config, evaluated
feature flags, job schedules and runs, durable one-shot app job enqueue and
polling (`jobs.enqueue` / `jobs.get`), its own logs (page and SSE follow), and
its own resource metrics snapshot. Every procedure except durable app job
enqueue is read-only. It is not the Deployer control-plane/BFF API.

## Install

From this directory:

```bash
python -m pip install .
```

No runtime dependencies are installed. The package uses only the Python
standard library (`http.client`, `socket`, `codecs`, `urllib`, etc.).

## Quick start

`RuntimeClient()` reads the platform-injected environment at construction and
does not dial or throw when the platform is absent:

```python
from deployer_runtime import (
    FlagsQuery,
    JobRunsQuery,
    PlatformAbsentError,
    RuntimeClient,
    RuntimeError,
)

with RuntimeClient() as client:
    if not client.is_available():
        raise SystemExit("not running on a Deployer runtime")

    me = client.whoami()
    print(me.service_id, me.environment, me.scopes)

    info = client.info()
    print(info.protocol_version, info.features)

    worker = client.discovery.resolve("worker")
    print(worker.endpoint, worker.healthy)

    services = client.discovery.list()
    print([service.name for service in services.services])

    page = client.logs.query()
    for line in page.lines:
        print(line.at, line.level, line.text)
    print("truncated:", page.truncated)

    snapshot = client.metrics.snapshot()
    print(snapshot.at, [c.container_name for c in snapshot.containers])

    config = client.config.get()
    print(config.deployment_id, [v.key for v in config.variables])

    flags = client.flags.evaluate(FlagsQuery(keys=("new-ui",), subject_id=me.service_id))
    print([(f.key, f.value, f.reason) for f in flags.evaluations])

    jobs = client.jobs.list()
    print([(job.id, job.name, job.next_run_at) for job in jobs.jobs])
    if jobs.jobs:
        runs = client.jobs.list_runs(jobs.jobs[0].id, JobRunsQuery(limit=10))
        print([(run.id, run.status) for run in runs.runs])

    queued = client.jobs.enqueue(
        "bun run backup",
        {"dryRun": False},
        idempotency_key="backup-2026-12-16",
        timeout_seconds=120,
    )
    print(queued.id, queued.status)
    current = client.jobs.get(queued.id)
    print(current.status, current.result, current.error)
```

Explicit options use snake_case field names:

```python
from deployer_runtime import RuntimeClient, RuntimeClientOptions

client = RuntimeClient(
    RuntimeClientOptions(
        socket_path="/run/deployer-runtime/runtime.sock",
        token="the workload token",
        timeout_ms=30_000,
    )
)
try:
    print(client.whoami())
finally:
    client.close()
```

`RuntimeClient` is a synchronous context manager. `close()` is idempotent,
aborts in-flight calls and active streams, and makes later calls fail with
`RuntimeAbortError`. `is_available()` is only a cheap predicate (it checks the
configured declaration, protocol, socket file, and credential without dialing);
the typed result/error from a call is authoritative.

## Streaming logs

`logs.stream()` returns a lazy `LogStream` iterator. The socket opens on the
first `next()`. Use it as a context manager or call `close()` in `finally` so
an early exit always closes the socket and the server observes the disconnect:

```python
from datetime import datetime, timezone
from deployer_runtime import LogsStreamQuery, RuntimeClient

client = RuntimeClient()
try:
    with client.logs.stream(
        LogsStreamQuery(tail=100, since=datetime.now(timezone.utc))
    ) as stream:
        for line in stream:
            print(line.at, line.stream, line.text)
            if line.level == "error":
                break
finally:
    client.close()
```

In Python, `break` from a `for` loop does not invoke an iterator's `close()`
method. `LogStream` closes its socket in `__del__` for temporaries, but code
that needs a deterministic early close should use the `with` form (as above) or
call `stream.close()` in a `finally` block. `LogStream` also supports `__iter__`,
`__next__`, `__exit__`, and `close()`.

## Public API

Exported from `deployer_runtime`:

| Name | Kind | Purpose |
| --- | --- | --- |
| `DEFAULT_SOCKET_PATH` | constant | `/run/deployer-runtime/runtime.sock` |
| `DEFAULT_TOKEN_FILE` | constant | `/run/deployer-runtime/token` |
| `DEFAULT_TIMEOUT_MS` | constant | `30000` |
| `RUNTIME_PROTOCOL_VERSION` | constant | `1` |
| `SDK_VERSION` | constant | `"0.1.0"` |
| `RuntimeClientOptions` | dataclass | `socket_path`, `token`, `token_file`, `timeout_ms` |
| `RuntimeClient` | class | `info()`, `whoami()`, `is_available()`, `close()`, context manager; `discovery`, `config`, `flags`, `jobs`, `logs`, `metrics` namespaces |
| `LogStream` | iterator | lazy SSE log stream; `iter`, `next`, `close`, context manager |
| `LogsQuery` / `LogsStreamQuery` | dataclasses | optional query inputs (`limit`/`tail`, `since`) |
| `FlagsQuery` | dataclass | optional `keys` (comma-separated string or list/tuple of strings) and `subject_id` |
| `JobRunsQuery` | dataclass | optional `limit` (`1..200`, default `50`) |
| `RuntimeAppJob` | dataclass | durable app job fields returned by `jobs.enqueue` / `jobs.get` |
| `RuntimeInfo` | dataclass | `protocol_version`, `min_protocol_version`, `max_protocol_version`, `features` |
| `RuntimeWhoami` | dataclass | identity fields, `scopes`, `protocol_version` |
| `RuntimeService` | dataclass | `name`, `endpoint`, `healthy`, `replicas`, `deployment_id` |
| `DiscoveryServices` | dataclass | `services: list[RuntimeService]` |
| `RuntimeLogLine` | dataclass | `id`, `container_id`, `container_name`, `at`, `stream`, `level`, `text` |
| `RuntimeLogsPage` | dataclass | `lines`, `truncated` |
| `RuntimeContainerMetrics` | dataclass | `container_id`, `container_name`, `cpu_usage`, `memory_usage`, `memory_limit`, `at` |
| `RuntimeMetricsSnapshot` | dataclass | `containers`, `at` |
| `RuntimeConfigVariable` | dataclass | `key`, `source`, `scope`, `secret`, `value` (nullable) |
| `RuntimeConfigSnapshot` | dataclass | `deployment_id`, `service_id`, `project_id`, `environment`, `environment_id`, `environment_name`, `environment_kind`, `variables`, `generated_at` |
| `RuntimeFlagEvaluation` | dataclass | `key`, `value`, `kind`, `source`, `reason`, `flag_id`, `scope_kind` |
| `RuntimeFlagsEvaluations` | dataclass | `evaluations`, `generated_at` |
| `RuntimeJobStep` | dataclass | `name`, `image`, `command`, `timeout_seconds` |
| `RuntimeJobSchedule` | dataclass | schedule definition and derived state fields (snake_case wire names) |
| `RuntimeJobRun` | dataclass | recorded run fields (snake_case wire names) |
| `RuntimeJobs` / `RuntimeJobRuns` | dataclasses | `jobs: list[RuntimeJobSchedule]` / `runs: list[RuntimeJobRun]` |
| `RuntimeError` | base exception | `kind`, `message`, `status`, `code`, `details`, `orpc_code`, `request_id`, `retryable`, `body`; `str(err) == err.message` |
| `RuntimeHttpError` | exception | HTTP refusal, malformed 2xx (`code="MALFORMED_RESPONSE"`), or SSE error event (status `200` sentinel) |
| `RuntimeNetworkError` | exception | socket/path/connection failure; `errno`, `socket_path` |
| `RuntimeTimeoutError` | exception | no response headers before deadline; `timeout_ms` |
| `RuntimeAbortError` | exception | client/stream was closed or request aborted |
| `RuntimeProtocolError` | exception | protocol mismatch; `expected_version`, `actual_version` |
| `PlatformAbsentError` | exception | missing injected socket/token; `env_var` |
| `is_runtime_error` | function | returns `True` for SDK `RuntimeError` instances |
| `Since` | type alias | `datetime | str | int | float` accepted by `since` |

Client members:

- `client.socket_path` — resolved socket path.
- `client.timeout_ms` — resolved response-headers deadline (milliseconds; `0` disables it).
- `client.info()` — `GET /api/v1/meta` → `RuntimeInfo`.
- `client.whoami()` — `GET /api/v1/meta/whoami` → `RuntimeWhoami`.
- `client.discovery.resolve(name)` — `GET /api/v1/discovery/services/{urlquote(name, safe="")}` → `RuntimeService`. Names are not validated client-side; the server's `400 BAD_REQUEST` arrives as `RuntimeHttpError`.
- `client.discovery.list()` — `GET /api/v1/discovery/services` → `DiscoveryServices`.
- `client.config.get()` — `GET /api/v1/config` → `RuntimeConfigSnapshot`. Secret values are `None`; each variable carries `source` and `scope`.
- `client.flags.evaluate(query=None)` — `GET /api/v1/flags` with optional `keys`/`subjectId` → `RuntimeFlagsEvaluations`. `value` is a bool, str, number, object, or list; each evaluation carries `kind`, `source`, `reason`, and nullable `flag_id`/`scope_kind`.
- `client.jobs.list()` — `GET /api/v1/jobs` → `RuntimeJobs` (schedule definitions; schedule writes stay on the session-authenticated control plane).
- `client.jobs.list_runs(schedule_id, query=None)` — `GET /api/v1/jobs/{quote(schedule_id, safe="")}/runs?limit=` → `RuntimeJobRuns`. `limit` defaults to `50` (sent on the wire) and must be `1..200`.
- `client.jobs.enqueue(command, payload=None, idempotency_key=None, timeout_seconds=None)` — `POST /api/v1/jobs` → `RuntimeAppJob`. Persists a durable queued job for the token's service; a repeated `idempotency_key` returns the existing row without re-running. Returns the persisted row, not the final result.
- `client.jobs.get(job_id)` — `GET /api/v1/jobs/{quote(job_id, safe="")}` → `RuntimeAppJob`. Poll until `status` is terminal (`succeeded`, `failed`, `cancelled`, `expired`). A job of another service returns 404 `NOT_FOUND`. Both require the `jobs.run` scope.
- `client.logs.query(query=None)` — `GET /api/v1/logs` with optional `limit`/`since` → `RuntimeLogsPage`.
- `client.logs.stream(query=None)` — `GET /api/v1/logs/stream` with optional `tail`/`since` → lazy `LogStream`.
- `client.metrics.snapshot()` — `GET /api/v1/metrics` → `RuntimeMetricsSnapshot`.

### Query validation

Validation happens before any I/O and raises `ValueError` for invalid inputs:

- `LogsQuery.limit`: integer (booleans rejected) `1..2000`.
- `LogsStreamQuery.tail`: integer (booleans rejected) `0..2000`.
- `FlagsQuery.keys`: string or list/tuple of strings, joined with commas and
  sent as `keys`; at most 1000 characters.
- `FlagsQuery.subject_id`: non-empty string of at most 256 characters, sent as
  `subjectId`.
- `JobRunsQuery.limit`: integer (booleans rejected) `1..200`; omitted defaults
  to `50`, which is still sent as `limit=50`.
- `jobs.enqueue`: `command` is a non-empty string of at most 1024 characters
  (trimmed on the wire); `payload` is a JSON object serializable to at most
  16384 bytes (omitted/`None` sends `{}`); `idempotency_key` is a non-empty
  string of at most 200 characters (omitted sends no key); `timeout_seconds` is
  an integer (booleans rejected) `1..3600` (omitted leaves the server default
  `60`; TTL is timeout + 60 seconds grace). The service caps active jobs at 100
  per service (`409 CONFLICT`).
- `since`: naive or timezone-aware `datetime` (naive is UTC), ISO-8601 string
  (trailing `Z` accepted), or finite epoch seconds as `int`/`float` (booleans,
  NaN and infinities rejected). Wire value is normalized to UTC ISO-8601 with
  milliseconds and `Z`, e.g. `2026-01-01T00:00:00.000Z`.
- `None` fields are omitted from the query string; encoding uses
  `urllib.parse.urlencode`.

## Environment and option resolution

Explicit options win over the environment. Blank/whitespace-only values count
as unset. An explicit blank `socket_path` or `token_file` raises `ValueError`;
an explicit blank `token` is treated as unset (it falls through to the
environment and then the token file). Invalid `timeout_ms` (negative,
non-finite, boolean, non-number) raises `ValueError`. `timeout_ms=0` disables
the header deadline.

| Setting | Precedence (highest first) | Default / notes |
| --- | --- | --- |
| Socket | `options.socket_path` → `DEPLOYER_RUNTIME_SOCKET` → default | `/run/deployer-runtime/runtime.sock`. The default alone is **not** a platform declaration; only an option or non-blank env value makes the socket "configured". |
| Token | `options.token` → `DEPLOYER_RUNTIME_TOKEN` → token file read **per request** | Explicit option/env token is trimmed. The token file is read on every call, `is_available()`, and retry so rotation is picked up. |
| Token file | `options.token_file` → default | `/run/deployer-runtime/token`. Missing, unreadable, or empty file means "no token", never an error. The SDK never mints tokens. |
| Protocol | `DEPLOYER_RUNTIME_PROTOCOL` only | Absent/blank means `1`; parsed as an integer prefix like `Number.parseInt(value, 10)`. Any declared value not resolving to `1` (or unparsable) fails with `RuntimeProtocolError` before I/O. |
| Header timeout | `options.timeout_ms` only | `30000` ms. Bounds connect + response headers only; `0` disables. |
| `DEPLOYER_PLATFORM`, `DEPLOYER_SERVICE_ID`, `DEPLOYER_PROJECT_ID`, `DEPLOYER_ENVIRONMENT` | not read by this SDK | `whoami()` is authoritative for identity. |

Before any I/O on every call, the client checks, in order:

1. client closed → `RuntimeAbortError` (`kind="aborted"`, `retryable=False`);
2. socket not declared → `PlatformAbsentError(env_var="DEPLOYER_RUNTIME_SOCKET")`;
3. protocol mismatch → `RuntimeProtocolError`;
4. no token resolvable → `PlatformAbsentError(env_var="DEPLOYER_RUNTIME_TOKEN")`.

`is_available()` returns `False` if closed, socket not declared, protocol
invalid, socket path is not an existing Unix socket (`stat.S_ISSOCK`), or no
token resolves now. It never dials.

## Errors and retryability

All failures derive from `RuntimeError` and carry `kind` one of `"http"`,
`"network"`, `"timeout"`, `"aborted"`, `"protocol"`, or `"platform-absent"`.
No raw upstream exception is retained as a cause.

- `RuntimeHttpError` normalizes transport envelopes
  (`{code, message, requestId}`), OpenAPI/oRPC envelopes
  (`{defined, code, message, data:{statusCode, code, message, orpcCode, ...}}`),
  and the 413 hybrid shape. `code` prefers the top-level code then `data.code`;
  `message` prefers the top-level message then `data.message`; `details` is the
  redacted `data` dictionary; `orpc_code` is `data.orpcCode`; `request_id` is
  body `requestId` or the `x-request-id` response header. Non-JSON or empty error
  bodies still produce `RuntimeHttpError` with `code=None` and a message
  including the HTTP status and a redacted snippet.
- A 2xx response with invalid JSON, missing required fields, or wrong field
  types raises `RuntimeHttpError` with `status` set to the HTTP status,
  `code="MALFORMED_RESPONSE"`, and `retryable=False`.
- On every 2xx response, including SSE, the server's
  `x-deployer-runtime-version` header must be present and equal `"1"`; otherwise
  `RuntimeProtocolError` is raised before the body is handed to the caller. On
  non-2xx responses, a missing version header does not mask the HTTP error.
- `retryable` defaults: `True` for network errors, HTTP `429`, and HTTP `>=500`
  except `501`; `False` for other HTTP statuses (including 4xx), timeouts,
  aborts, protocol errors, platform-absent errors, and malformed responses.
  The SDK never retries automatically. Treat `retryable` as advice and inspect
  `code`: in particular, do **not** retry `WORKLOAD_TOKEN_SECRET_UNAVAILABLE`
  merely because its HTTP status is `500`.
- Redaction: the exact token, `Bearer`/`Basic` credentials, and
  `Authorization`/`x-api-key` header-style values are replaced with
  `[REDACTED]` in messages, `details`, and parsed `body` values (recursively)
  before errors are exposed.

## Transport, SSE, limits, and limitations

- The transport is a minimal `http.client.HTTPConnection` subclass over
  `AF_UNIX`, one connection per request, HTTP/1.1, `Host: deployer`,
  `Authorization: Bearer <token>`, `X-Deployer-Runtime-Version: 1`,
  `Accept: application/json` (or `text/event-stream`), and
  `Connection: close`. Only `jobs.enqueue` sends a request body (`POST` with
  `Content-Type: application/json` and `Content-Length`); all other calls are
  bodyless `GET`s. It follows no redirects, uses no proxies, and stores no
  cookies.
- Socket paths are validated before filesystem/network I/O: non-empty, absolute,
  no NUL byte, not ending `/`, and at most 100 UTF-8 bytes. Invalid paths raise
  `RuntimeNetworkError` with `EINVAL`/`ENAMETOOLONG` and a message naming the
  path. Missing sockets raise `ENOENT` (`No Unix socket exists at "<path>" (ENOENT).`),
  non-socket entries raise `ENOTSOCK`, and connection errors use dedicated
  messages for `ECONNREFUSED`, `EACCES`, and `EPIPE`.
- `timeout_ms` bounds connect and reading response headers only. Immediately
  after headers arrive, the socket timeout is cleared so a long-lived SSE body
  (or slow unary body) is never cut by `timeout_ms`. A timeout before headers
  raises `RuntimeTimeoutError` (`retryable=False`) and closes the connection.
  Once a stream is open, use `stream.close()`, context-manager exit, `break`
  with deterministic close, or `client.close()` to stop it.
- SSE is parsed incrementally with an incremental UTF-8 decoder and a line/frame
  buffer over `HTTPResponse.read1(4096)`, so chunk boundaries may split UTF-8
  characters, CRLF/LF newlines, lines, or frames. Comments (`:` lines) are
  ignored; `event:`, multi-line `data:` (joined with `\n`, one leading space
  stripped), `id:`/`retry:` (ignored), and blank-line dispatch are supported.
- Default event `message` parses one `RuntimeLogLine` and yields it.
  `event: close` ends iteration cleanly and closes the connection. `event: error`
  parses its JSON data as an oRPC/transport error payload and raises
  `RuntimeHttpError` with `status=200` as a sentinel (no HTTP status exists after
  headers), `retryable=False`, and redacted fields. Unexpected EOF/drop before
  `event: close` raises `RuntimeNetworkError`; malformed frame JSON/types/UTF-8
  raise `RuntimeHttpError(code="MALFORMED_RESPONSE")`.
- A 2xx `logs.stream` response whose `Content-Type` does not start with
  `text/event-stream` raises `RuntimeHttpError(code="MALFORMED_RESPONSE")`.
- There is no response body size cap in the SDK; streaming bodies are read
  incrementally. Only `jobs.enqueue` sends a small JSON request body; the
  protocol's 16 MiB (`16_777_216` bytes) transport body limit is a server-side
  backstop and other calls send no body.
- There is no automatic retry or SSE reconnect/resume. `runtime.v1` has no
  `Last-Event-ID`/cursor support, no log-level filter, no pagination, and no
  server-side deadline; resuming means opening a new stream with `since` and
  deduplicating lines by `id`.
- `logs.stream` and `logs.query` are bound to the deployment in the token; this
  SDK exposes no deployment/container selector.

## Protocol v1 compatibility

- `RUNTIME_PROTOCOL_VERSION` is `1`; `SDK_VERSION` is `0.1.0`. SDK semver is
  independent of the protocol major.
- Every request sends `X-Deployer-Runtime-Version: 1`, and every 2xx response
  must carry `x-deployer-runtime-version: 1`.
- `DEPLOYER_RUNTIME_PROTOCOL` mismatches fail locally with
  `RuntimeProtocolError` before I/O. This SDK does not perform automatic
  `meta.info` negotiation; callers can call `info()` to read the reported range
  and features. The current server ignores the request version header and has
  no 426 response.
- Structured values are parsed into frozen dataclasses with snake_case fields;
  enum-like strings (`stream`, `level`) preserve their wire values.

## Tests

Tests use only `unittest` and a fake Unix-domain-socket HTTP/1.1 server in
threads; no real agent or external network is used.

```bash
cd sdks/python
python -m unittest discover -s tests -v
```
