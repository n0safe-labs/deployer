# bff — rebuilding the edge on top of the services

Status: **proposed**. Nothing in this plan has been run; every phase ends with the
commands that verify it, and no phase deletes anything the previous one still needs.

## Why

The five microservices (`svc-identity`, `svc-project`, `svc-runtime`, `svc-fleet`,
`svc-health`), the orchestrator, the node agent and the shared libraries are in good
shape. The BFF in front of them is not: it is the public edge, the session authority,
the owner of the platform's boot sequence, the Traefik route source, the setup wizard's
backend and 29 generated delegation controllers — one process doing the work of four.
That is why a dashboard cannot be built on it simply.

The goal: **a small edge that only composes screens and parses browser sessions**, with
every platform duty living in the service that owns it. A new dashboard is then built on
screen-shaped procedures, with no knowledge of the service topology.

## Target

```
 browser ──► traefik ──► dashboard (Next)           pages only, no business logic
                    └──► bff                     sessions + screens (the edge)
                            │  typed clients, caller's credentials forwarded
                            ├──► svc-identity   users, roles, keys, approvals, audit
                            ├──► svc-project    projects, services, domains, config
                            ├──► svc-runtime    deployments, docker, databases
                            ├──► svc-fleet      nodes, mesh membership, reachability
                            └──► svc-health     health probes

 setup app (SSR wizard) ──► svc-orchestrator     phase machine, migrations, supervisors,
                                                  ingress routes, provisioning, handover
 node-agent                                       mesh control socket (WireGuard, DNS, doors)
```

## Who owns what — duty by duty

Facts below come from a survey of the code as it stands (imports across the tier apps).
"Only BFF" means no other tier imports it today.

| Duty today (old BFF) | New owner | How | Note |
|---|---|---|---|
| Browser sessions, sign-in, cookie domain | **bff** | `AuthModule` from shared | Imported by every tier; only the BFF parses a *browser* session. Stays with the edge. |
| Dashboard screens | **bff** | one contract per screen | Replaces `bff-contracts` + generated delegation. |
| Global ops DB baseline on boot | **svc-orchestrator** | `BootstrapModule` (done) | The orchestrator applies the global ops baseline and no longer leaves it to the BFF. Migrations take an advisory lock, so both may run during a transition. |
| Default admin bootstrap | **svc-orchestrator** | with migrations (done) | Same module. |
| Postgres / Redis / Traefik / managed-web supervisors | **svc-orchestrator** | `BootstrapModule` → `SupervisorsPlatformModule` (done) | The orchestrator now imports the supervisors; leader election already exists (`ControlPlaneLeaderService`). |
| Traefik route source (HTTP provider) | **svc-orchestrator** | `TraefikCoreModule` + platform-ingress | Read by fleet/project/runtime helpers; the *served* endpoint moves, helpers stay shared. |
| Mesh/ingress provisioning config | **svc-orchestrator**; mesh runtime on **node-agent** | already partly there (`provisioning`, `setup-ingress`) | Node agent keeps serving the mesh control socket. |
| Setup wizard backend (`/setup/*`) | **setup app** + orchestrator state | wizard calls orchestrator directly | Today the orchestrator proxies *to* the BFF's setup domain; that loop is removed. |
| Login page, "setup done", "manage web app" views | dashboard (login, settings) / setup app | SSR views leave the BFF | `views/` is deleted with the old BFF. |
| OpenAPI document + `/reference` | **bff** | `DocsModule` | Published from the v2 contracts. |
| Attention inbox, incident read model | **bff** | ported as screens | Real BFF-owned read models (they compose services and keep per-user state). |
| Health roll-up | **bff** | one screen composing `svc-health` | |
| 29 generated delegation controllers (427 procedures) | **deleted** | not ported | Screens replace resources; the dashboard never calls a service namespace directly. |

## Principles for the v2 API

1. **Screen-shaped.** A procedure answers what one screen renders, composing services. None
   forwards a service's response.
2. **State is true before it is pretty.** A source that could not be read is *named*
   (`notChecked`) and its block is empty. Never a fake zero.
3. **The server owns semantics.** What "in motion" means, where a "needs you" row leads,
   what a failed read is called — decided once, in the BFF, not per client.
4. **Same conventions as the tier.** `createModuleContext`, `Context.Service` tags with a
   `live` class, `optional(...)` per source, `accessDelegated` / `accessSelf` declared on
   every procedure (the gate is `enforce`).
5. **Same developer experience.** Same libraries, `bun run dev`, Turbo filters, compose with
   file sync, contracts in `packages/contracts/*`.

## Phases

Each phase is independently shippable and reversible. The old BFF keeps running, untouched,
until phase 6.

### Phase 0 — foundations (additive; cannot affect the running platform)
- `@deployer/bff-contracts` (the Board contract moves here, no `/v2` prefix — it is its
  own app).
- `apps/api/tier/bff`: env, database, auth, service clients, health, docs, the Board.
- Compose: `bff` beside `bff`, reached at `api-v2.deployer.localhost`.
- Dependency-builder profile map learns `bff` and `dashboard`.
- Orchestrator gate learns the service name `bff`.
- **Accept:** `GET /health/ready` is 200; the dashboard signs in and renders the Board from bff.

### Phase 1 — the dashboard's screens
Projects → Project → Service, Releases, Fleet, Network, Access, Settings, one at a time.
**Accept per screen:** works against real data in the browser at 1440 and 375 wide; every
failed source shows "Not checked".

### Phase 2 — migrations and bootstrap move to the orchestrator ✅
The orchestrator imports `BootstrapModule` (restart-path global migrations + optional default
admin). Gated by `ORCHESTRATOR_RUNS_PLATFORM` (default on; `false` gives the boot spec a graph
with neither Postgres nor the engine). The BFF no longer imports it.
**Accept:** a cold database comes up migrated with only the orchestrator running them.

### Phase 3 — supervisors move to the orchestrator ✅
The same `BootstrapModule` import brings `SupervisorsPlatformModule`. Leader election is
unchanged (`ControlPlaneLeaderService`). **Accept:** Postgres/Redis/Traefik converge with the
BFF's supervisors removed.

### Phase 4 — ingress routes and mesh config
The Traefik HTTP-provider endpoint is served by the orchestrator; Traefik's provider URL
changes. **Accept:** every hostname still routes; nothing 404s through a restart.

### Phase 5 — setup wizard
The setup app talks to the orchestrator directly; the BFF setup domain and the orchestrator's
upstream proxy are removed. **Accept:** a fresh install completes the wizard end to end.

### Phase 6 — cutover and deletion
`bff` takes `api.deployer.localhost`. Delete `apps/api/tier/bff`, `@deployer/bff-contracts`,
`apps/dashboard`, the generated delegation and the `views/`. **Accept:** the full e2e suite passes on
the new edge alone.

## Risks and how this plan contains them

- **Nothing here can be run by the author.** Every phase therefore ends with explicit check
  commands, and phases 2–5 sit behind flags so a wrong move is switched off, not reverted.
- **Boot order.** The platform's gate is a phase machine in the orchestrator; a new app must be
  a known service name or it will wait forever. Phase 0 adds it first.
- **Stale built packages.** The dev stack reads internal packages from a shared volume that
  does not always pick up changes. After changing a package, rebuild it inside the
  `dependency-builder` and copy its `dist/` into `/app/dep-output/packages/@deployer/<name>/`.
- **Two copies of the same state during the transition** (e.g. the inbox's first-seen map).
  Accepted, documented at the module, gone at phase 6.
