# AGENTS.md — apps/relay

Follow the root `AGENTS.md` first. This file adds the hosted setup relay's rules.

## Role

`@deployer/relay` is a **standalone** oRPC HTTP + WebSocket service that routes
opaque setup envelopes between a browser and a CLI tunnel. It is deployed apart
from the platform and imports no platform app; its only platform dependency is
the contract package it serves (`@deployer/setup-contracts`) plus
`@deployer/nest-effect`.

Treat that independence as the design: adding an import from an `apps/api`
module couples the relay's release and its auth/database surface to the platform.

## Envelope handling

- Envelopes are opaque. The relay validates the session/security envelope and
  routes it; it does not decrypt, interpret or persist the payload.
- Never log an envelope body, a join token, a setup claim or a tunnel secret.
- Sessions are Redis-backed; a browser or tunnel reconnect must resolve the same
  session instead of minting a second one.
- WebSocket and HTTP answer the same contract. A new procedure needs both the
  contract entry and an implementation here.

## Build and checks

The app runs from source (`bun --bun src/main.ts`); `build` is the type-check gate.

```bash
bun test
bun check --no-script
bun lint
```
