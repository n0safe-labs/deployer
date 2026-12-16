# Runtime SDK examples

Small, runnable examples for `@deployer/runtime-sdk` and the local Runtime API
v1. They talk to the node agent **only** over the Unix socket mounted into a
deployed workload (`DEPLOYER_RUNTIME_SOCKET`) with the workload token
(`DEPLOYER_RUNTIME_TOKEN` or the mounted token file).

The `.ts` files import the SDK source with a repo-relative path so they run
from this checkout without installing or building anything. In your own app,
replace that import with the package specifier after `bun add
@deployer/runtime-sdk` (or `npm install @deployer/runtime-sdk`).

| Example                                     | What it shows                                                                                                                                                         |
| ------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| [`quickstart`](quickstart/index.ts)         | `RuntimeClient`, `isAvailable`, `whoami`, config, flags and a log stream.                                                                                             |
| [`express`](express/server.ts)              | An Express app exposing local health plus runtime info/whoami. Requires `express` in your app.                                                                        |
| [`bun`](bun/index.ts)                       | A `Bun.serve` HTTP endpoint that returns the local workload identity and config revision.                                                                             |
| [`peer-discovery`](peer-discovery/index.ts) | `discovery.resolve`/`waitFor` plus `peer.assertion`/`peer.verify` (`POST /api/v1/auth/peer-assertion`, `/api/v1/auth/peer/verify`; scopes `auth.peer`/`auth.verify`). |
| [`access-log`](access-log/index.ts)         | `accessLog.query` (`GET /api/v1/access-log`; feature `access_log`, scope `access_log.read`) with filters and canonical error handling.                                |

## Run on a deployed workload

```bash
# The agent injects these into every deployed workload:
export DEPLOYER_RUNTIME_SOCKET=/run/deployer-runtime/runtime.sock
export DEPLOYER_RUNTIME_TOKEN=...        # or the mounted token file

bun --bun examples/runtime-sdk/quickstart/index.ts
bun --bun examples/runtime-sdk/bun/index.ts
bun --bun examples/runtime-sdk/peer-discovery/index.ts
bun --bun examples/runtime-sdk/access-log/index.ts
```

`express/server.ts` needs your app's `express` dependency; from a repo with
Express installed:

```bash
bun add express
bun --bun examples/runtime-sdk/express/server.ts
```

## Offline check

`quickstart/fake-agent.check.ts` starts the SDK's in-process fake agent on a
temporary Unix socket and asserts the quickstart calls work without a deployed
platform:

```bash
bun --bun examples/runtime-sdk/quickstart/fake-agent.check.ts
```

## Missing platform

Every example treats a missing socket/token as a typed failure, never a silent
no-op: the SDK reports `PlatformAbsentError`, and the examples exit non-zero or
return a 503 with the typed error. The normative protocol is
[`docs/protocol/runtime-v1.md`](../../docs/protocol/runtime-v1.md).

## Peer assertions

`peer-discovery` uses the typed `RuntimeClient.peer.assertion` and
`RuntimeClient.peer.verify` wrappers over `POST /api/v1/auth/peer-assertion`
(mint, as the caller service, scope `auth.peer`) and `POST /api/v1/auth/peer/verify`
(verify an assertion addressed to this service, scope `auth.verify`). The
assertion is short-lived (default 60 s, max 120 s) and audience-bound (`peer`
by default, scopes `peer.read` by default); the example never prints the raw
assertion. If the target node agent predates that feature, the example prints a
typed `UNAVAILABLE` reason instead of pretending the call succeeded.

`access-log` uses `RuntimeClient.accessLog.query` over `GET /api/v1/access-log`
(scope `access_log.read`) and prints the own-service aggregates plus a redacted
event sample. An unconfigured access-log source (`412 FAILED_PRECONDITION`,
`reason: "access_log_source_unconfigured"`, dependency `traefik-access-log`)
exits with the typed unavailable status.

The TypeScript SDK's fake agent (`@deployer/runtime-sdk/testing`) and the
reference node-agent fake agent both serve the G05 peer-auth and access-log
fixtures, and the SDK vector test runs all 185 checked-in vectors against it.
See `docs/protocol/runtime-v1.md` §4.16–4.17 for the normative contract.
