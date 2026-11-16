# 14 — The boot orchestrator

> **Status:** canonical — implemented at `apps/api/tier/orchestrator`, port `3100`.
> **Answers:** who decides what a boot means, who owns the phase, and who may
> answer before the database exists.

The orchestrator is the node's **boot authority**: it decides what a boot means,
owns the startup phase, and gates every other app before it may serve. It is not a
scheduler bolted onto the BFF; the BFF is released only after its services.

## 14.1 A standard tier service

It is a tier app with the same taxonomy as the five domain services:

| Piece | What it is |
|---|---|
| `apps/api/tier/orchestrator` | host process, `@deployer/svc-orchestrator` |
| `@deployer/orchestrator-contracts` + `@deployer/orchestrator` | oRPC contract (`status`, `gate`, `boot`, `handover`, `advance`) and the pure library (`decideBoot`, `gateFor`, probes) |
| port `3100` | `API_SERVICES.orchestrator.defaultPort` in `@deployer/env` — the only source |

The root module is the standard list: `EnvModule`, `AppLifecycleModule`,
`NodeStateModule`, `PreflightModule.forRoot({ dependencies: DEPENDENCIES.none })`,
`ServiceHealthModule`, `EffectHostModule`, `createOrpcModule(...)`,
`EffectRuntimeModule`, and the domain module. `main.ts` boots it through
`bootstrapApiServer({ rootModule, port, name, dependencies: [] })`. Controllers
bind the contract with `@Implement` and return
`procedure(contract.<op>).effect(...)`, like every other tier service.

## 14.2 Why it imports neither Postgres nor auth

The orchestrator **releases** Postgres, so its own boot must not require it:

| Module | Concrete failure |
|---|---|
| `AuthModule` | its factory builds Better Auth from the node's platform secret and throws `Cannot start Better Auth: this node has no platform secret (its node_config is not set up yet)` before the gate can answer |
| `DatabaseModule` / `BootstrapModule` | `BootstrapOrchestratorService.onApplicationBootstrap` converges the global Postgres supervisor, probes the database, applies migrations and upserts the default admin — on a node not yet configured |

`NodeStateModule` is the one state module it does import: `node_config` is the
node's local SQLite, readable from the first millisecond, so the boot decision
needs nothing it is supposed to release. `DEPENDENCIES.none` follows from the
same rule: preflight must not wait for a database that has not been released.
Its compose healthcheck is therefore **liveness** (`/health`), not readiness —
readiness of the orchestrator is the gate for everyone else.

## 14.3 Ownership

It owns setup-vs-tier, the phase and the gate. Swarm provisioning of
infrastructure and services is its **target** (today: the supervisors); compose
owns container creation in compose mode. The BFF owns the HTTP edge, auth and
composition.

## 14.4 Phases

```text
inactive → collecting → clustering → launching → ready → running
                                  ↘ failed / recovering
```

- `inactive` / `failed` / `recovering` — nothing new is released.
- `collecting` — the setup wizard is allowed; the tier is not.
- `clustering` — setup is founding/joining the swarm.
- `launching` — Postgres, Redis, Traefik.
- `ready` — health, identity, project, fleet, runtime.
- `running` — BFF, then web. Setup is withdrawn here.

`advance()` enforces forward-only transitions (`NEXT`): an out-of-order advance
is ignored rather than rewinding the node. `failed` is reachable from any phase.

## 14.5 Setup state and the boot decision

The durable record is `node_config.setupState`, read through
`NodeConfigRepository` on every decision (`boot`, `status`, `gate`, `reconcile`).
The JSON file (`ORCHESTRATOR_STATE_FILE`, default `.orchestrator-state.json`,
mode `0600`) only caches the **phase** and the last observed setup state.

A read that returns `null` — no row yet, or the local database failed — means "no
answer", so the last known value is kept. A corrupt or missing file loads as
`inactive` / `not_started`, and the next reconcile re-reads `node_config`: a
`setup_done` node goes straight to the tier, never back to `collecting` — losing
the cache must not reopen the wizard.

`decideBoot(setupState, mode)`:

| `setupState` | mode | action | phase |
|---|---|---|---|
| `not_started` / `setup_in_progress` | either | release `setup` | `collecting` |
| `setup_done` | `compose` | release the tier | `ready` |
| `setup_done` | `swarm` | release the tier | `launching` |

The decision never depends on which container happens to be running. A restart of
a configured node must not show the wizard; a first boot must not start the BFF.
`handover()` records `setupState` (default `setup_done`) and lands on the **same**
decision: compose `ready`, swarm `launching`.

## 14.6 The phase runner

Starting after the port binds, `PhaseRunner` runs every 2 seconds:

1. `reconcile()` — re-read `node_config` and take the boot decision if awaiting
   the tier; this is how a wizard finishing after boot leaves `collecting`.
2. if the phase is not `ready`, stop — only `ready` reacts to health.
3. probe the five services in parallel (`health`, `identity`, `project`, `fleet`,
   `runtime`) at `/health/ready`, 2 s timeout each; a throw is `false`.
4. all healthy → `advance('running')` and stop the timer.

The loop is the only writer of `ready → running`, so a flapping service cannot
rewind the phase.

## 14.7 Gate

Every gated app asks before binding its port:

```text
GET /orchestrator/gate?service=<name>
→ { allowed, phase, code?, reason? }
```

| Resource | Released from |
|---|---|
| `setup` | `collecting` through `launching` |
| postgres, redis, traefik | `launching` |
| health, identity, project, fleet, runtime | `ready` |
| bff, web | `running` |

`inactive` denies everything (`unconfigured`); `failed` and `recovering` deny
everything by design. `setup` is withdrawn from `ready` **on**, with code
`already-configured` — a configured node that restarts the setup container must
exit cleanly, not serve a wizard. `GateTimeoutError.alreadyConfigured` exposes
that distinction to the caller. The domain `GateDecision` carries a
machine-readable `code` (`unconfigured`, `failed`, `recovering`,
`unknown-resource`, `not-yet`, `already-configured`).

## 14.8 Modes and wiring

- **swarm** — the orchestrator creates/updates/removes services (target; today the
  supervisors still enact them, §14.9).
- **compose** — compose creates the containers; the orchestrator only owns the
  phase and gate. It starts first, with `ORCHESTRATOR_MODE=compose`.

`ORCHESTRATOR_MODE` wins over `DEPLOYER_MODE`; the default is `swarm`. Tier apps
read `ORCHESTRATOR_URL` at boot: set (compose:
`http://svc-orchestrator:3100`) means `waitForGate` polls until released; unset is
a no-op, so dev and CI need no orchestrator.

## 14.9 Remaining

- **Swarm provisioning** is moving from the API tier's supervisors into the
  orchestrator; until then swarm mode gates order and creates nothing.
- **The wizard** is moving out of `apps/setup` to a hosted UI + CLI tunnel
  ([15](./15-configurator.md)).
- **The gate `code`** is not on the wire yet: `orchestratorGateOutputSchema`
  validates only `{ allowed, phase, reason }`.
