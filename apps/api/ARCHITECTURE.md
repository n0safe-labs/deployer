# apps/api — Services & BFF

> **Status:** normative. Every app under `apps/api/` follows this document.
> A change that contradicts it is a bug, not a style choice.
>
> **Companion docs:** `docs/architecture/04-services-and-bff.md` (the model),
> `docs/architecture/05-service-anatomy.md` (this file's detail),
> `docs/architecture/06-networking-and-dns.md` (how apps reach each other).
> **Placement rules:** [`docs/architecture/19-file-structure.md`](../../docs/architecture/19-file-structure.md)
> (where a file goes, scope folders, thresholds, pins, the move workflow).

`apps/api` is not one application. It is a **small monorepo of NestJS servers**
plus the shared foundation they all build on:

```
apps/api/
  shared/          shared foundation (internal package; consumed by every app)
  tier/
    bff/           Backend For Frontend — the ONLY public HTTP surface
    health/        health registry + status aggregation
    identity/      users, permissions, push
    project/       projects, services, domains, environments
    runtime/       deployments, containers, images, runners
    fleet/         nodes, cluster, providers, reachability
    agent/         internal Agent API: allowlisted capabilities + agent workflows
    node-agent/    the on-node agent
    orchestrator/  boot authority: setup wizard, handover, install job
```

> **Agent API boundary.** `apps/api/tier/agent` is an internal service, not a
> public edge and not an LLM runtime. It exposes the capability gateway
> (`capabilities.search/describe/invoke`) and curated workflows to `apps/mcp` and
> future Agent Runtimes, authenticates its own callers, and orchestrates domain
> services through typed internal clients. The BFF remains browser/screen-shaped
> and never becomes the autonomous-agent backend. See
> `docs/architecture/30a-agent-api.md`.

> **Node supervision is not an app.** Restart and reschedule belong to the
> **swarm**; boot and setup belong to the **orchestrator**
> (`apps/api/tier/orchestrator`), driven by the CLI (`deployer start`). A process
> whose only job is to report whether the platform is up has a failure mode
> indistinguishable from the failure it reports; operational status is aggregated
> by the BFF instead. See `docs/architecture/07-swarm-runtime.md` §7.6.

## The two roles

| Role | Owns | Never does |
|---|---|---|
| **Service** | its domain's entities, business rules, persistence | know about the browser, sessions, or HTTP shape |
| **BFF** | the public surface, sessions, per-screen view models | own entities or business rules |

### The rule that decides every placement question

- **A service owns entities.** If a change alters what a row means, what invariant
  must hold, or what may be written, it belongs in a service.
- **The BFF owns screens.** If a change alters what a screen needs, how it is
  aggregated, or how a payload should look for the UI, it belongs in the BFF.
- **The BFF is not a proxy.** It never forwards a request one-to-one. It calls the
  services it needs (often several) and composes the answer the screen wants. A
  BFF endpoint that is a single pass-through call is a design smell: either the
  payload belongs to the UI (fix it here) or the rule belongs to a service (move
  it there).

## Mandatory structure — every app

Every app (BFF, each service) is the SAME shape. This is not optional; a new app
is this directory tree or it is wrong.

```
<app>/
  package.json            scripts: `main`, and `dev`/`start`/`prod` → `src/main.ts`
  tsconfig.json
  eslint.config.ts
  vitest.config.mts
  src/
    main.ts               composition root: build app, listen, shutdown hooks
    app.module.ts         the root module — imports only (BFF: `bff.module.ts`)
    modules/              one folder per module (see below)
```

There is no `nest-cli.json`: each workspace is wired by `package.json` and
`infra/docker/builder/api/Dockerfile.api.prod`. Env configuration is the shared
`EnvModule` from `@deployer/shared/config/env/env.module`, not a per-app file.

### Per-module structure (services)

Feature-first, never layer-first. `tier/<svc>/src/modules/<module>/` is the whole
module scope; its root keeps the module file and the module's own files, everything
else is grouped by role:

```
src/modules/<module>/
  <module>.module.ts      wires providers, exports what other modules may use
  <module>.errors.ts      domain errors (extend AppError)
  controllers/
    <entity>.controller.ts   oRPC handlers via @Implement — thin, delegates
  services/
    <entity>.service.ts      business rules, orchestration, transactions
  repositories/
    <entity>.repository.ts   Drizzle only — no business rules
  rules/                  module policy
  ports/                  Pick<…> + Context.Service tags for Nest-owned collaborators
```

**Never `module/module/`.** A folder repeating the module name is a defect, not a
sub-scope: its files belong one level up, in the module dir.

Layering is one-directional and enforced by review:

```
controller → service → repository
```

- A **repository** never calls a service. It executes queries.
- A **service** never touches Drizzle. It orchestrates repositories and policy.
- A **controller** never contains a rule. It binds a contract and delegates.
- **`domain/` (where present) imports nothing from the app** — it is the module's
  pure vocabulary.

### Per-screen structure (BFF)

The BFF groups by **screen** under `src/modules/<screen>/` — the same module shape
as a service, because the screen is the unit that changes together:

```
src/modules/<screen>/
  <screen>.module.ts        wires the screen's providers
  controllers/
    <screen>.controller.ts  the endpoints the screen calls
  services/                 optional: composes service calls into view models
```

A screen with no composition need has no `services/` folder (`mesh` is a controller
plus its module).

A screen service **has no repository** — it owns no table. It calls services
through typed clients and composes. If it needs three services, it makes three
calls.

## Shared foundation (`shared/`)

Everything used by more than one app lives in `apps/api/shared` and is reached
through its subpath exports (`@deployer/shared/core/*`, `config/*`, `server`,
`auth`, `e2e-harness/*`) or a tier app's `@/core/*`, `@/config/*`, `@/auth`
tsconfig alias into `shared/src`. Nothing else is shared:

```
shared/src/
  core/          platform machinery: modules/ (auth, database, events,
                 lifecycle, …), authz, middlewares, observability, orpc,
                 readiness, admin-bootstrap, utils
  config/        env schema, drizzle config + migrations, schema codecs
  server/        the shared Nest+oRPC host: bootstrap, ORPC config, health
  e2e-harness/   the shared end-to-end harness
  auth.ts        the Better Auth factory
```

`shared/src/core/<scope>/` is the one home for a concept two tiers need; a per-tier
copy is a defect.

Ownership rule: the BFF and every service import `shared`. `shared` imports
**nothing** from an app. It is a leaf.

> **Import specifier rule.** Shared code is reached through the
> `@deployer/shared/*` subpath exports (`core/*`, `config/*`, `server`, `auth`,
> `e2e-harness/*`), or in tier apps through the `@/core/...`, `@/config/...`,
> `@/auth` tsconfig aliases into `shared/src`. It is NEVER reached through the
> `@deployer/shared` package name from inside `shared` itself — doing so loads a
> module twice (two class objects), which Nest reports as an unresolvable
> provider.

## Transport between apps

Contract-first oRPC, everywhere. The contract package is the only shared artifact,
and it is the transport:

| Edge | Mechanism |
|---|---|
| browser → BFF | oRPC over HTTP (`@Implement` controllers, the public contract) |
| BFF → service | oRPC **client** (`RPCLink`) typed by the service's contract |
| service → service | only via the BFF's composition, or an explicit typed client with a service token |

- A service exposes its contract; it does not know who calls it.
- The BFF holds the session; it forwards an explicit **actor** claim. Services
  read the actor, never the browser cookie.
- **Internal addressing is by service name** (`http://svc-fleet:3104`), resolved
  by the cluster's service-name DNS. Never a loopback hostname
  (`docs/architecture/06-networking-and-dns.md`).

## The contract IS the service boundary

`packages/contracts/<service>/modules/<domain>/` already isolates one contract per
domain. The rule:

- the contract package name and the service name are the same word;
- the service implements exactly its contract, with `implement(...)`;
- the BFF composes the same contracts, so **public URLs never change** when a
  domain moves between services.

Entity-first contracts: derive from the canonical entity schema in
`@deployer/contracts-entities` and reduce per use-case (`entity.omit({...})`), rather
than re-declaring ad-hoc payloads. List endpoints use the shared list config
builders (`standard.zod(...)`, filter/sort/pagination configs), not bespoke query
schemas.

## Boot & supervision

- **the CLI `deployer start`** brings the platform up (configurator flow on a
  fresh node, direct boot otherwise) — `docs/architecture/02-cli-onboarding.md`;
- **the swarm** keeps it up (restart policy, rescheduling between nodes) —
  `docs/architecture/07-swarm-runtime.md`;
- **the BFF** aggregates health for humans (`deployer status`); it never restarts
  anything.

## Non-negotiables (restated here because they bite)

- **Type-check must pass** in every app. No `as any`, no `@ts-ignore`.
- **One build standard.** Every tier and `shared` carries a `pkg-build.config.ts`; `bun --bun pkg-build` emits a real ESM bundle (`dist/esm/main.mjs`) with decorator metadata. Dev and prod run TS source (`bun --bun src/main.ts`); production images compile from the app directory with `bun compile --no-script --trim` (never a `pkg-build` JS bundle as the production artifact), and declarations stay off (`types: false`) because Nest private members and BFF aliases into `shared/src` fail isolated declaration emit — `bun check --no-script` is the type gate. See [Standardization](../../docs/architecture/standardization.md) §3.
- **No compatibility layers.** When code moves, the old location is deleted in
  the same change set.
- **No cross-domain imports** inside a service: `runtime/` may not import
  `fleet/` internals. Promote shared logic to `shared/core`.
- **One definition per concept.** An entity has one schema; a route has one
  contract; a value has one constant.
