# 14 — The boot orchestrator

> Status: first slice landed 2026-11-16. Compose/Dockerfile wiring and the
> supervisor/runtime absorption are the next phases.

The orchestrator is the node's **boot authority**. It decides what a boot means,
owns the startup phase, and gates every other app before it is allowed to serve.
It is not a scheduler bolted onto the BFF; the BFF is the last resource it
releases.

## Ownership

| Concern | Owner |
|---|---|
| setup vs tier decision | orchestrator |
| phase + `node_config.setupState` projection | orchestrator |
| startup order / readiness gate | orchestrator |
| container creation | swarm: orchestrator · compose: compose |
| stateful infra (Postgres, Redis, Traefik) | target: orchestrator (today: BFF supervisors) |
| Docker + deployments | target: orchestrator (today: `svc-runtime`) |
| HTTP edge, auth, composition | BFF |

## Phases

```
inactive → collecting → clustering → launching → ready → running
                                  ↘ failed / recovering
```

- `collecting` — the setup wizard is allowed; the tier is not.
- `clustering` — setup is founding/joining the swarm.
- `launching` — Postgres, Redis, Traefik.
- `ready` — health, identity, project, fleet, runtime.
- `running` — BFF, then web. Setup is withdrawn here.
- `failed` / `recovering` — nothing new is released.

A phase only moves forward; `failed` is reachable from any phase.

## Boot decision

`decideBoot(node_config.setupState)`:

- `not_started` / `setup_in_progress` → release `setup`, phase `collecting`.
- `setup_done` → release infrastructure, phase `launching`.

The decision never depends on which container happens to be running. A restart of
a configured node must not show the wizard; a first boot must not start the BFF.

## Gate

Every app calls `waitForGate` before binding its port:

```
GET /orchestrator/gate?service=<name>
→ { allowed, phase, reason? }
```

The same answer is used by both modes. `setup` is released from `collecting`
through `ready` and withdrawn in `running`.

## Modes

- **swarm** — the orchestrator creates/updates/removes services.
- **compose** — compose creates the containers; the orchestrator does **not**
  touch the engine. It still owns the phase and the gate, so startup order is
  identical. Compose starts the orchestrator first and waits for its health.

## First slice (this repository state)

- `@deployer/orchestrator` — phases, resources, boot decision, gate, gate client,
  tests.
- `@deployer/svc-orchestrator` — Nest host with `status`, `gate`, `boot`,
  `handover`, `phase`, `health`, `ready`; state persisted to
  `ORCHESTRATOR_STATE_FILE` (mode 0600).
- `svc-health` waits on `ORCHESTRATOR_URL` when set; unset is a no-op so dev and
  CI do not require the orchestrator yet.

Not wired yet: compose service/Dockerfile entry, `setupState` reads from
`node_config` (currently the state file), swarm actuator, supervisor/runtime
absorption, and the gate in the remaining apps.
