# Runtime API — raw protocol example

This example uses **no SDK**. It calls the Deployer Runtime API over the Unix
socket with Node's built-in `http` module, which is the same contract the
TypeScript SDK consumes through oRPC's `OpenAPILink`.

## Run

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

## What it proves

- The runtime API is usable from any language or shell.
- The SDK is an ergonomic layer, not a requirement.
- The socket path and token are the only configuration.
- A missing socket or token fails loudly; there is no silent no-op.

## Endpoints used

| Method | Path | Purpose |
| --- | --- | --- |
| `GET` | `/api/v1/meta` | Protocol version and feature handshake |
| `GET` | `/api/v1/meta/whoami` | The calling workload's identity and scopes |

The full surface will grow (discovery, logs, config, jobs, processes), but these
two calls are the handshake every client should make first.
