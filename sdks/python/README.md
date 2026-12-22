# Deployer Runtime API — Python SDK

Standard-library Python 3.9+ client for the Deployer Runtime API **v1** served
by the local node agent over a Unix socket. No third-party dependencies, no
TCP, no control-plane credentials: only the socket path and the workload token.

This is the Python sibling of [`@deployer/runtime-sdk`](../../packages/runtime-sdk/README.md)
and shares the wire contract in `protocol/openapi.json` and the conformance
vectors in `protocol/vectors/`.

## Usage

```python
from deployer_runtime import (
    PlatformAbsentError,
    RuntimeClient,
    RuntimeHttpError,
    RuntimeNetworkError,
)

with RuntimeClient() as runtime:          # DEPLOYER_RUNTIME_SOCKET / token file
    if not runtime.is_available():
        raise SystemExit("not running on a Deployer runtime")
    print(runtime.info())                 # GET /api/v1/meta
    print(runtime.whoami())               # GET /api/v1/meta/whoami
    print(runtime.deployment())           # GET /api/v1/meta/deployment

    # Generic call; path may be /api/v1/... or relative /v1/...
    config = runtime.call("GET", "/api/v1/config")

    # Server-Sent Events (logs.stream, config.watch, flags.watch, ...)
    for event in runtime.stream_sse("/api/v1/logs/stream", query={"follow": "false"}):
        print(event.event, event.id, event.json)
```

Explicit configuration and token rotation:

```python
runtime = RuntimeClient(
    socket_path="/run/deployer-runtime/runtime.sock",
    token_file="/run/deployer-runtime-token/token",
    timeout=30.0,
)
```

Token precedence is explicit `token`, then the token file (`token_file`,
`DEPLOYER_RUNTIME_TOKEN_FILE`, fallback `/run/deployer-runtime-token/token`),
then `DEPLOYER_RUNTIME_TOKEN` only when the token file is unreadable or empty.
Deployer mounts the token directory read-only at `/run/deployer-runtime-token`
and sets `DEPLOYER_RUNTIME_TOKEN_FILE=/run/deployer-runtime-token/token` (with
the previous credential at `/run/deployer-runtime-token/token.previous` for
rotation overlap; the client reads only the current file). The file is re-read
on every request and trimmed, so rotated tokens are picked up without
rebuilding the client. A token is never put in a URL, log line or error
message (error messages redact it).

## Errors

All failures derive from `deployer_runtime.RuntimeError` (alias
`RuntimeAPIError`; it intentionally shadows the Python builtin inside this
package). Fields: `code`, `status`, `reason`, `details`, `message`,
`request_id`, `retryable`, and for transport failures `errno`/`socket_path`.

- `RuntimeHttpError` — non-2xx answer with canonical runtime error code
  (`INVALID_ARGUMENT`, `UNAUTHENTICATED`, `PERMISSION_DENIED`, `NOT_FOUND`,
  `CONFLICT`, `FAILED_PRECONDITION`, `RESOURCE_EXHAUSTED`, `UNAVAILABLE`,
  `DEADLINE_EXCEEDED`, `INTERNAL`, `ABORTED`).
- `RuntimeNetworkError` — missing/refused Unix socket (e.g. `errno="ENOENT"`).
- `RuntimeTimeoutError` — local deadline exceeded.
- `PlatformAbsentError` — not on a Deployer runtime (missing socket/token),
  reported before any I/O; `is_available()` is the synchronous hint.

## Conformance vectors

`deployer_runtime.vectors` reads the checked-in language-neutral vectors and
runs the unary/error/auth/socket subset against any Unix socket:

```python
from deployer_runtime import run_vectors

run = run_vectors("/run/deployer-runtime/runtime.sock", include_fake_agent=False)
print(run.summary.passed, run.summary.failed, run.summary.skipped)
```

Vectors requiring the reference fake-agent fixtures are reported as `skip`
(exit code 2) unless `include_fake_agent=True` is passed when the target
implements those fixtures.

## Tests

```bash
PYTHONPATH=sdks/python python3 -m unittest discover -s sdks/python/tests
```

The tests spin up an in-process Unix-socket fake runtime server; no network or
external services are needed.
