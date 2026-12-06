# AGENTS.md — @deployer/orchestrator-contracts

Read `packages/contracts/AGENTS.md` first. This package is the orchestrator's
**internal** service contract.

## Rules

- **Never mount this package as a public router.** The BFF composes only the
  modules it exposes; the orchestrator serves the contract on its private port
  and tier apps reach it through `@deployer/service-client`.
- A new procedure needs three things in one change: the contract entry here, an
  `@Implement` controller method in `apps/api/tier/orchestrator`, and `.errors()`
  declarations. `scripts/check-contract-implementations.ts` fails otherwise.
- Keep the gate/phase contracts narrow: `/orchestrator/gate` and
  `/orchestrator/status` are poll-free readiness facts, not a general control
  plane.
- Entity schemas come from `@deployer/contracts-entities`; do not duplicate a
  shape here.

## Checks

```bash
bun check --no-script
bun lint
bun run build
```
