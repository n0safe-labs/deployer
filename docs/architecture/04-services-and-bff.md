# 04 — Services & BFF

> **Status:** canonical
> **Answers:** how `apps/api` is divided, what the BFF owns (and must not), and how
> the parts communicate with full type safety.

## 4.1 The layout

```text
apps/api/
  shared/                     @deployer/shared
    src/
      core/                   platform machinery (db, supervisors, swarm, mesh,
                              traefik, edge, lifecycle, events, git, auth)
      config/                 env, drizzle migrations, schema codecs
      auth.ts                 the Better Auth factory
      server/                 the shared Nest+oRPC bootstrap every app imports
  tier/
    bff/                      @deployer/bff          ← the ONLY public edge
    identity/                 @deployer/svc-identity     ← users, permissions, push
    project/                  @deployer/svc-project      ← projects, services, domains
    runtime/                  @deployer/svc-runtime      ← deployments, docker, runners
    fleet/                    @deployer/svc-fleet        ← nodes, cluster, providers
    health/                   @deployer/svc-health
    jobs/                     @deployer/svc-jobs         ← durable queue + schedules (internal only)
    agent/                    @deployer/svc-agent        ← internal Agent API (capabilities + workflows)
    node-agent/               @deployer/svc-node-agent
    orchestrator/             @deployer/svc-orchestrator
apps/workers/
    execution/                @deployer/worker-execution   ← standalone purpose worker (queue: execution)
    delivery/                 @deployer/worker-delivery    ← standalone purpose worker (queue: delivery)
    maintenance/              @deployer/worker-maintenance ← standalone purpose worker (queue: maintenance)
    reconciliation/           @deployer/worker-reconciliation ← standalone purpose worker (queue: reconciliation)
```

> **Worker services:** background/queued work runs in the four purpose worker
> apps under `apps/workers/<purpose>` (`execution`, `delivery`, `maintenance`,
> `reconciliation`) alongside the API services. Each owns the queue of the same
> name; the queue itself is `svc-jobs` (port `3107`), and `agent` remains port
> `3114`. No existing tier image is run in a worker role. See
> [Worker services](./worker-services.md).

> **Agent API:** the internal Agent API (`apps/api/tier/agent`) is a separate
> application boundary from the BFF. It exposes an allowlisted capability gateway
> and curated workflows for external LLM agents through `apps/mcp` (or a future
> Agent Runtime), calls domain services through typed internal contracts, and is
> never a public HTTP surface. It is not an LLM runtime. See
> [30a — Agent API](./30a-agent-api.md).

> **Placement authority:** [19 — File structure convention](./19-file-structure.md).

> **There is no `configurator` service.** The configurator UI + relay are
> **remote infrastructure** (or served by the CLI on localhost — see
> [03](./03-configurator-protocol.md) §3.1 and [12](./12-architecture-review.md)
> §12.2). Making it a platform service would be impossible on a fresh node: the
> node has no swarm and no platform yet, so nothing could host it.

Everything shared **inside** the API lives under `apps/api/`. Nothing here is
promoted to `packages/*`.

## 4.2 Why the BFF is not a proxy

A pass-through BFF is worse than no BFF: it adds a network hop and a deployment
unit while owning nothing. The BFF exists to own **the mismatch between what
services model and what the front needs**:

| The BFF owns                                                                                                                                                                                                        | The services must not                 |
| ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------- |
| **Screen-shaped reads.** A dashboard asks for "the state of the platform"; the BFF fans out to `svc-fleet` (nodes), `svc-runtime` (running deployments) and `svc-identity` (who may see it) and returns one object. | Model a "dashboard".                  |
| **Authorisation against the front's model.** Roles/permissions resolved once, at the edge, with the session in hand.                                                                                                | Parse cookies or know about sessions. |
| **Session + identity.** The only process that touches the session store.                                                                                                                                            | Know what a session is.               |
| **Contract composition.** The public router is assembled here from the service contracts.                                                                                                                           | Expose a public router.               |
| **Shaping.** Renaming, flattening, joining, defaulting, redacting for the front.                                                                                                                                    | Know about a screen's shape.          |
| **Cross-service reads.** When one screen needs two services, the join happens here.                                                                                                                                 | Call each other for a screen.         |

The BFF is **not** the autonomous-agent backend: agent capability discovery,
orchestration, execution policies and confirmation plans belong to the Agent API
(`apps/api/tier/agent`). The dashboard never calls the Agent API or MCP server,
and the Agent API never calls the BFF.

### Worked example — a screen that must not be a proxy

The dashboard's home screen — the Board — needs the runs that are rolling out
(`svc-runtime`) and the items waiting on a person (the inbox's attention queue).
It returns one object.

```ts
// apps/api/tier/bff/src/modules/board/services/board.service.ts
class BoardServiceImpl {
    compose(userId: string) {
        return Effect.gen(function* () {
            const reads = yield* ScreenReadService
            const attention = yield* AttentionService
            const sections: Section[] = []

            // Fan out; each source authorises the actor for its OWN slice.
            const [page, queue] = yield* Effect.all(
                [
                    optional(
                        sections,
                        'releases',
                        reads.listDeployments({ limit: WINDOW, offset: 0 })
                    ),
                    optional(
                        sections,
                        'needsYou',
                        attention.list(userId, 'open')
                    ),
                ] as const,
                { concurrency: 'unbounded' }
            )

            const runs = page?.data ?? []
            const rollingOut = runs.filter((run) => IN_FLIGHT.has(run.status))
            const finished = runs.filter((run) => !IN_FLIGHT.has(run.status))

            // The BFF owns the SHAPE the front needs. No service knows this exists.
            return {
                rollingOut: rollingOut.map(toRelease),
                recent: finished.slice(0, RECENT_LIMIT).map(toRelease),
                needsYou: queue?.items.map(toNeedsYou) ?? [],
                notChecked: sections.flatMap((section) =>
                    section.ok ? [] : [section.name]
                ),
            }
        })
    }
}
```

Two sources, one screen-shaped answer, authorisation in one place. That is what
the BFF is for. Forwarding the runtime's deployment page and the inbox's rows
separately would give the front two service-shaped payloads and put the join in
the browser — the failure mode this design exists to prevent.

## 4.3 Service boundaries

Each service owns **entities and their tables**, not "a slice of URLs".

| Service        | Owns (entities)                                               | Owns (tables)                                     |
| -------------- | ------------------------------------------------------------- | ------------------------------------------------- |
| `svc-identity` | User, session, permission, PlatformRole, Push subscription, User preferences | `auth_*`, `permissions`, `push_*`, `user_preferences` |
| `svc-project`  | Project, Service, Domain, Environment                         | `projects`, `services`, `domains`, `environments` |
| `svc-runtime`  | Deployment, Container, Image, Volume, Network, Runner         | `deployments`, `docker_*`, `runners`              |
| `svc-fleet`    | Node, Cluster, Provider, ProviderSchema, Reachability         | `cluster_nodes`, `providers`, `reachability_*`    |
| **(the BFF)**  | none (database-free)                                          | none                                              |

> **Standard target (2026-12-21):** the BFF opens no database, owns no tables and loads no
> DB-backed modules; new BFF code composes service contracts. The five database-owning
> services (`identity`, `project`, `runtime`, `fleet`, `health`) each have their own
> `<svc>_db` (`identity_db`, `project_db`, `runtime_db`, `fleet_db`, `health_db`),
> platform tables live only in `platform_db`, and the global ops database
> holds only the durable job queue and orchestrator control ops. There is no shared mode
> or shared application database. See [database-per-service](./database-per-service.md)
> and [Standardization](./standardization.md) §2.

**Rule:** a table has exactly one owning service. Another service that needs it
calls the owner. No shared table writes across services — ever.

### The node-local `node_config` store

The local SQLite `node_config` row is not in a service database: it is the shared
bootstrap/setup store read by every process on the node. Auth data is not an
exception: `auth_*` tables live only in `identity_db`.

### Split databases, service-owned tables

Each of the five database-owning services owns its own database (`identity_db`,
`project_db`, `runtime_db`, `fleet_db`, `health_db`); platform tables live only in
`platform_db`, and the global ops database holds only the durable job queue and
orchestrator control ops. The BFF owns no database or tables and reaches data through
contracts. There is no shared mode, no shared application database and no `postgres_fdw`:

- foreign keys are allowed **within** an owner's tables;
- a cross-service reference is an **ID plus a validation/internal-contract call**, never
  a FK;
- no cross-service `JOIN`; the BFF composes screens through service contracts
  ([04.2](#42-why-the-bff-is-not-a-proxy)).

## 4.4 Contracts are the seam

Contracts stay in `packages/contracts/<service>/modules/<domain>/` (unchanged). They are
the only thing every app and the web client share.

```text
packages/contracts/<service>/modules/
  user/        →  svc-identity implements
  project/     →  svc-project implements
  deployment/  →  svc-runtime implements
  docker/      →  svc-runtime implements
  cluster/     →  svc-fleet implements
  nodes/       →  svc-fleet implements
  ...
```

A service implements **its own** contract with `@Implement`, exactly as a module
controller does today. The BFF owns the public router assembled from those same
contracts, so **public URLs do not change** and `apps/dashboard` keeps working.

## 4.5 How the BFF calls a service

One standard for the BFF and every API tier: `@deployer/service-client` (`ServiceClientRegistry`,
`BaseClient`, `bindEffect`, `bindEffectWithHeaders`) wired by
`ServiceClientModule.forRoot(options?)` and yielded through the `ServiceClients` Effect tag from
`@deployer/shared/server`. The BFF passes its caller-claim options; tiers use the default
`apiServiceUrl`/mesh transport. Never construct `createORPCClient`, `OpenAPILink`, `RPCLink` or
`createMeshClient` in app source, and never add a per-module registry or `*.clients.port` copy.
See [Standardization](./standardization.md) §1 and `bun run check:service-client-imports`.

Typed oRPC client per service, over the internal network. Never a blind byte
proxy: the client is generated from the service's contract, so a schema change is
a compile error at the caller.

```ts
// BFF root wiring — options supply serviceOrigin, ALS claim headers, observable plugin and mesh link
ServiceClientModule.forRoot(bffServiceClientOptions)

// Procedure/Effect service — one cached client per (service, contract)
const clients = yield* ServiceClients
return yield* clients.bindEffect('project', projectContract).list(...)

// Per-call identity — fresh client, base headers merged with the short-lived claim
yield* clients.systemActorEffectFor('identity', identityInternalContract, token)
```

Service origins come from `apiServiceUrl` / `serviceOrigin`, which resolve through
**internal service-name DNS** (see [06](./06-networking-and-dns.md)) — no loopback
hostname, no hardcoded URL.

## 4.6 Authentication across the boundary

- The **BFF** and the Agent API HTTP edge resolve their callers' sessions
  (cookie, API key, or explicit session token) and derive an `Actor`. When
  `ACTOR_CLAIM_SECRET` is configured, each fan-out leg carries a fresh
  audience-bound signed `x-actor-claim`.
- The shared auth middleware verifies `x-actor-claim` with `verifyClaim` when
  `ACTOR_CLAIM_SECRET` is set. The audience is the service name without one
  leading `svc-` (`svc-project` → `project`), derived from `SERVICE_NAME`,
  `OTEL_SERVICE_NAME` or `DB_SERVICE`. Invalid, expired, wrong-audience,
  tampered, replayed or non-actor claims fail closed — no raw-credential or
  request-context fallback. Replay protection is in-process per replica.
- An unset or blank `ACTOR_CLAIM_SECRET` keeps the legacy credential path.
  While both paths exist, raw credentials (cookie, authorization, API key,
  explicit session token) still travel beside claims as transitional
  compatibility. Production refuses a dev placeholder or an
  `ACTOR_CLAIM_SECRET` shorter than 32 characters.
- A service authorises the actor against **its own** rules (it owns the data).
  Service-to-service calls made _by the BFF_ carry the same actor; calls made by
  a service carry a service token plus the actor it was given.

No service holds a session store, and no service trusts the network for identity.

The authenticated session's organization (`session.activeOrganizationId`) or
API-key row (`apikey.organizationId`) is authoritative and propagates through
local and remote session resolution, identity introspection, session tokens,
actor claims, tenant ALS and outbound `x-organization-id`. A conflicting explicit
`x-organization-id` header on an authenticated session is refused `403 Forbidden`;
a conflicting cookie is ignored. Legacy sessions with no organization keep the
prior header/cookie/default behavior.

`Authz` capability resolution is no longer memoized process-wide: credential
ceiling/MFA changes and grant revocation take effect on the next check.

The Agent API authenticates its own callers independently of the BFF (API keys,
explicit session tokens, or sessions resolved through the shared auth stack),
preserves the caller's identity, API-key ceiling, organization and scope, and
mints audience-bound actor claims for each domain-service leg. Its controller
uses the authoritative organization for plans and audit records. It never relies
on BFF request state or a shared administrator credential. See
[30a — Agent API](./30a-agent-api.md) §30a.4.

## 4.7 What happens to the monolith

`apps/api/src/**` is emptied by the split. Every file is either:

- **moved** into `shared/` (platform machinery — done: 868 imports rewired,
  type-check green), or
- **recreated** as an entity-first service/bff module (the user's explicit
  requirement: _recreate_, do not relocate), or
- **deleted** (`apps/setup`, the orchestrator, the `*.deployer.localhost` naming).

There is no transitional dual-mount. A module is either served by the BFF from a
service, or it does not exist.
