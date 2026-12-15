# Runtime API — raw protocol example

This example uses **no SDK** and does not import `@deployer/runtime-sdk` or
`@deployer/runtime-protocol`. It calls the Deployer Runtime API over the Unix
socket with Node's built-in `http` module and `curl --unix-socket` — the same
wire protocol the TypeScript SDK consumes through oRPC's `OpenAPILink`.

## Run on a deployed workload

```bash
# On a deployed application (the agent injects these):
export DEPLOYER_RUNTIME_SOCKET=/run/deployer-runtime/runtime.sock
export DEPLOYER_RUNTIME_TOKEN=...

bun run whoami.ts
```

Or with curl:

```bash
./curl.sh
```

## Run the raw-protocol check (no SDK, real transport)

`raw-protocol.check.ts` starts the real `TestUnixTransport` from
`packages/effect/unix` on a temp socket with the real runtime contracts and a
simple auth stub, then exercises it with raw `node:http` and `curl`:

```bash
bun --bun examples/runtime-raw-protocol/raw-protocol.check.ts
# If curl is not installed and you accept that explicit typed skip:
bun --bun examples/runtime-raw-protocol/raw-protocol.check.ts --allow-missing-curl
```

It asserts:

- `GET /api/v1/meta` succeeds with `X-Deployer-Runtime-Version: 1` and
  `X-Request-Id`;
- `GET /api/v1/meta/whoami` returns the workload identity and scopes;
- a missing or unsupported version header answers `426 FAILED_PRECONDITION`
  with `minVersion`/`maxVersion` body fields and
  `x-deployer-runtime-version-min`/`-max` headers (never 404);
- a missing or wrong bearer token answers `401 UNAUTHENTICATED`;
- `GET /api/v1/logs/stream?follow=false` streams SSE frames over raw
  `node:http`: message frames carry `id` + `data` (runtime log line JSON) and
  the stream ends with `event: close`;
- `curl --unix-socket` returns the same `/api/v1/meta` document.

If the real transport cannot bind its socket the check prints
`UNAVAILABLE(socket-unavailable)` and exits non-zero (never a fake pass). If
curl is absent, strict mode prints `UNAVAILABLE(curl-unavailable)` and exits
non-zero; `--allow-missing-curl` reports `SKIP(curl-unavailable)` after the
`node:http` assertions pass.

## What it proves

- The runtime API is usable from any language or shell.
- The SDK is an ergonomic layer, not a requirement.
- The socket path and token are the only configuration.
- A missing socket or token fails loudly; there is no silent no-op.

## Endpoints used

| Method | Path                  | Purpose                                                            |
| ------ | --------------------- | ------------------------------------------------------------------ |
| `GET`  | `/api/v1/meta`        | Protocol version and feature handshake                             |
| `GET`  | `/api/v1/meta/whoami` | The calling workload's identity and scopes                         |
| `GET`  | `/api/v1/logs/stream` | Server-sent event log stream (`follow=false` in the shell example) |

The normative protocol is in [`docs/protocol/runtime-v1.md`](../../docs/protocol/runtime-v1.md).
