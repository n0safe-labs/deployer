# AGENTS.md — svc-node-agent

Follow the root `AGENTS.md` and `apps/api/AGENTS.md` first. This file adds the
agent's own invariants.

## Role

The node agent is the only mesh owner on a node: WireGuard, the node door, the
peer transport and node metrics. It binds the **peer door** host from
`peerDoor.host` (not `0.0.0.0` by default) and advertises that same address.
See `docs/architecture/node-agent-service.md` and
`docs/architecture/node-agent-transport-module.md`.

## Readiness

The agent owns its readiness: `observability/observability.module.ts` binds
`SERVICE_READINESS`. It does **not** import `PreflightModule`, and
`bootstrapApiServer` is called with `DEPENDENCIES.none`, so do not add a
preflight dependency expecting it to run. A failing readiness answer here is a
real "this node cannot join" signal.

## Network and secrets

- `network/wireguard/wireguard.errors.ts`, `network/wireguard-paths.port.ts`
  and `network/host-commands.port.ts` are separate on purpose. Keep one class
  per file and do not re-merge the driver with its ports.
- The plaintext peer-door mode is a documented production gap; it is for a LAN
  or a trusted dev box only. Do not disable the TLS/identity checks to make a
  local connection work.
- Never log a WireGuard private key, a join token or the node-door credential.
  Commands that need secrets go through the host-command port, not a shell string
  built in a request.

## Build and checks

The app runs from source (`bun --bun src/main.ts`); `build` is the type-check gate.

```bash
bun test
bun check --no-script
bun lint
```
