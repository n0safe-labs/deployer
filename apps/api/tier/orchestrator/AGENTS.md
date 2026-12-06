# AGENTS.md — svc-orchestrator

Follow the root `AGENTS.md` and `apps/api/AGENTS.md` first. This file adds the
orchestrator's own invariants.

## Role

The orchestrator is the boot authority: it decides whether this node is being
configured and serves the setup wizard, cluster handover, one-shot install job
and upgrades. Auth is never imported and the database is touched only by the
boot pipeline, which returns before its first query when the node is not
`setup_done` — the local SQLite `node_config` row is available from the first
millisecond. See `docs/architecture/14-orchestrator.md`.

## Setup side effects

- `SetupSessionService.start()` is the **only** entry point that releases setup
  work (bootstrap ingress, wizard routes, handover subscription, gate decision).
  Do not move onboarding into `onModuleInit` or a module constructor; a boot on a
  configured node or a CI box must stay inert.
- A configured node takes the restart path: arm the handover subscription, retarget
  `setup.<host>` to the BFF's done page, and do not reopen the wizard.
- Phase transitions go through `SetupPhase`; `/orchestrator/gate?service=<name>`
  is the poll-free gate every tier app waits on. A phase that never becomes ready
  leaves the whole tier waiting — `setup_state` is not the same fact as readiness.
- `POST /setup/trigger` opens the gate. The payload carries the admin password
  and join token, so it is held in memory only and redacted from logs/errors.

## Install job

`ORCHESTRATOR_RUNS_INSTALL=1` runs the identity app's `provision` script in a
one-shot container. Inputs travel in the container environment, never argv, and
the container is removed in a finalizer. A changed image or command must keep
`install-job.config.ts`/`install-job.service.ts` and their specs in sync.

## Build and checks

The app runs from source (`bun --bun src/main.ts`); `build` is the type-check gate.
Use `bun check --no-script` and `bun lint`, never raw `tsc`/`eslint`.

```bash
bun test
bun check --no-script
bun lint
```
