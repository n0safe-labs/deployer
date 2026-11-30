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

## 14.2 Why it imports no auth, and touches Postgres only after the decision

The orchestrator **releases** Postgres, so the boot decision itself must not
depend on it:

| Module | Why |
|---|---|
| `AuthModule` | its factory builds Better Auth from the node's platform secret and throws `Cannot start Better Auth: this node has no platform secret (its node_config is not set up yet)` before the gate can answer. Never imported. |
| `BootstrapModule` | now imported (phases 2–3 of `docs/architecture/bff-v2-migration.md`): it owns restart-path global migrations, the optional default admin and the platform supervisors. It is safe because `BootstrapOrchestratorService` returns before any query when `node_config.setupState` is not `setup_done`, and the shared pool is created lazily (no URL, no connection). |

`NodeStateModule` is still the state module the decision reads: `node_config` is
the node's local SQLite, readable from the first millisecond. `DEPENDENCIES.none`
follows from the same rule: preflight must not wait for a database that has not
been released. The boot pipeline is gated by `ORCHESTRATOR_RUNS_PLATFORM`
(default on); `false` yields a graph with neither Postgres nor the engine, which
`src/app.module.spec.ts` proves. The compose healthcheck remains **liveness**
(`/health`), not readiness — readiness of the orchestrator is the gate for
everyone else.

## 14.3 Ownership

It owns setup-vs-tier, the phase, the gate, and — since the tier moved off setup
— Docker and swarm convergence: it ensures the overlay, schedules the services,
and schedules the BFF last.

It also owns the **setup session**: the wizard's state, the form it receives, its
validation, its persistence, the stream the UI renders, the ingress retarget and
the readiness a handover waits for. `apps/setup` is the presentation only.

The BFF owns the HTTP edge, auth and composition. Compose owns container creation
in compose mode, where the gate is a permission to serve rather than a scheduler.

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
- `running` — BFF, then web. Setup is already withdrawn: the gate refuses it
  from `ready` on (`already-configured`), so a restarted setup container exits
  cleanly instead of serving a wizard on a configured node.

`advance()` enforces forward-only transitions (`NEXT`): an out-of-order advance
is ignored rather than rewinding the node. `failed` is reachable from any phase.

## 14.5 Setup state and the boot decision

The durable record is `node_config.setupState`, read through
`NodeConfigRepository` on every decision (`boot`, `status`, `gate`, `reconcile`).
The JSON file (`ORCHESTRATOR_STATE_PATH`, default `.orchestrator-state.json`,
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

### One authority, no second wait

The gate is the **only** start-order input. The compose entrypoint used to wait
for `http://bff:3005/health/ready`, which is a ring once the BFF is released
last:

```text
svc-* waits for bff → bff waits for the gate → the gate needs svc-*  (deadlock)
```

`WAIT_FOR_SETUP_URL` is therefore empty on the tier, and no service depends on
`setup` being healthy: setup is a view, it exits 0 when the gate says
`already-configured`, and a `depends_on` on it waits for a container that has
deliberately stopped.

When setup is withdrawn, `setup.<host>` is **rewritten**, never deleted — the
operator's bookmark must stay answerable — and it lands on the API's done page
through a `replacePath` middleware, because Traefik does not prefix a request
with the loadBalancer server URL's path.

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

- **Compose parity is physical, not aspirational.** `apps/setup` holds no engine
  socket, no `node_config` volume, no ingress config volume and no node-agent
  volumes in any compose profile; the orchestrator holds all of them, and the
  `build-svc-*` waits moved with the tier scheduling. `docker compose config`
  on the three profiles is the assertion.
- **Swarm mode** converges the tier but does not yet reconcile drift on a running
  cluster (a service removed by hand stays removed until the next boot).
