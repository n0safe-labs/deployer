# AGENTS.md — @deployer/setup-contracts

Read `packages/contracts/AGENTS.md` first. This package is the contract-only
surface of the setup app, the setup session, the relay/tunnel and the security
envelope.

## Rules

- **No implementation.** Schemas and routers live here; the orchestrator serves
  the setup surface and `apps/relay` serves the relay/tunnel surface. A missing
  implementation is reported by `scripts/check-contract-implementations.ts`, not
  fixed here.
- The session and relay procedures are consumed by the setup app/relay, not by
  the BFF's public router. Do not add them to `packages/contracts/bff`.
- The security envelope is the trust boundary: keep payloads opaque, never add
  a schema field that echoes a secret, and keep the claim/verification fields
  out of logs.
- Every procedure declares `.errors()` (`check:contract-errors`) and the
  entity schemas stay the single source of truth — reuse them rather than
  re-declaring a shape here.

## Checks

```bash
bun check --no-script
bun lint
bun run build
```
