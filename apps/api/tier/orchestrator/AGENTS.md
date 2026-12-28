# AGENTS.md — svc-orchestrator

Follow the root `AGENTS.md` and `apps/api/AGENTS.md` first. This file adds the
orchestrator's own invariants.

## Role

The orchestrator is the boot authority: it decides whether this node is being
configured and serves the setup wizard, cluster handover, in-process
provisioning and upgrades. Auth is never imported and the database is touched only by the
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

Local provisioning always runs in-process via
`InstallJobService.runLocalProvisioning` + `ServiceDatabaseProvisioner`: the
global ops baseline, all split service databases, mandatory `platform_db`, and
the first administrator seeded into `identity_db`. There is no feature flag, no
one-shot container, no identity image or `provision` script, and no per-job
image/network/volume environment configuration. The old config and output-parser
files are deleted; the owned files are `install-job.service.ts`,
`install-job.payload.ts`, `install-job.timeline.ts` and `install-job.redact.ts`
(plus their specs). Inputs (admin credentials, join token, database URL) stay in
memory only, never travel on argv, and are redacted from logs/errors. A changed
provisioning flow must keep those files and their specs in sync.

## Build and checks

The app runs from source (`bun --bun src/main.ts`); `build` is the type-check gate.
Use `bun check --no-script` and `bun lint`, never raw `tsc`/`eslint`.

```bash
bun test
bun check --no-script
bun lint
```
