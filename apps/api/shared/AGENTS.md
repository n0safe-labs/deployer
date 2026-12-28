# AGENTS.md — apps/api/shared (the platform core)

Follow the root `AGENTS.md` and `apps/api/AGENTS.md` first. This file holds the rules that
belong to the platform core every tier app builds on: supervised platform services, edge providers
and the boot model. They were written for the monolith (formerly `apps/api`) and carried over here when it
was retired; paths and compose files are the tier's.

`shared` is a base, not an app: it must not import the BFF or a service (`bun run check:di-graph`
enforces it). Apps reach it as `@deployer/shared/...`; the BFF also maps `@/core/*`, `@/config/*`
and `@/auth` to it in its tsconfig and vitest config.

## Structure

```
src/
  auth.ts        pinned entry — `@deployer/shared/auth`
  config/        pinned entry — `@deployer/shared/config/*`
  core/<scope>/  one folder per shared concern: `authz/`, `modules/`, `observability/`, `orpc/`
  server/        shared server wiring — bootstrap, oRPC host, health — `@deployer/shared/server`
  e2e-harness/   `@deployer/shared/e2e-harness/*`
```

- No flat files at `src/` root beyond the pinned entries above: a new module goes in the `core/<scope>/` that owns it, not next to `auth.ts`.
- **One service-client stack.** `src/server/service-client/` is the only app-facing client module: `ServiceClientRegistry` extends `@deployer/service-client` with `systemActorEffectFor`, `ServiceClients` is the Effect tag, and `ServiceClientModule.forRoot(options?)` provides both globally. BFF and tiers use the same `bindEffect`/`bindEffectWithHeaders` API; never construct oRPC/mesh clients or local registries in app code. See [standardization](../../../docs/architecture/standardization.md) §1.
- **Shared-once:** a concept already here must not be copied into a tier. The same concept in two tiers is a defect — lift it into `core/<scope>/` and import it.
- A test spec stays beside its subject; split into a pair folder (`<name>/<name>.ts` + `<name>.spec.ts`) once a dir passes ~4 unrelated pairs.
- Placement rules: [`docs/architecture/19-file-structure.md`](../../../docs/architecture/19-file-structure.md).

## Supervised / compose-managed platform services

Platform services (global Postgres, Redis, local SQLite, Traefik, the public edge connector, the
database service primitive, managed web) are either **supervised as SWARM SERVICES** (the default)
or **deployment-managed** (`MANAGED_<SERVICE>_ENABLED=true`: compose or the operator owns the
process and the supervisor only wires networks). The flags and their `MANAGED_<SERVICE>_<KEY>`
reach-config live in the shared `@deployer/env` schema (`packages/config/env/src/index.ts`).

`ManagedServices` (`core/modules/managed-services`, a global `Context.Service`) is the ONE place
that calls `splitManagedEnv`. It exposes `runtimeFor(service)` (`'deployment' | 'platform'`),
`isDeployment(service)`, `configFor(service)` and `isFullyManaged()`. Do not inject the flat flags,
call `splitManagedEnv` in a service, or add a `MANAGED_*` provider token: inject `ManagedServices`.

### Ownership and provider substitution

Provider selection happens at the COMPOSITION ROOT, not inside a service:

- a regular capability has one implementation per runtime, resolved by
  `selectManaged(managed, service, { deployment, platform })` (an exhaustive record lookup, not a
  boolean branch). The Traefik ingress publisher is the reference: the deployment implementation
  writes the shared file volume, the platform implementation is a no-op because Swarm polls HTTP.
- a supervisor has one registration per runtime, resolved by
  `selectManagedSupervisor(managed, service, { deployment, platform })` in the module's `build`
  function. The deployment branch is `deactivatedSupervisor(real)` (valid supervisor, `activate`
  returns null, never registered); the platform branch is the real registration.
- individual `make…Registration` functions MUST NOT read `MANAGED_*` or decide whether to register.
  They build the supervisor and its config; the module chooses. `managed.configFor` may be passed to
  a supervisor that registers in both modes (Redis uses it to resolve its link-only runtime).

**There is no plain-container runtime.** Each supervisor declares a `scope`, and
`resolveSupervisorRuntime` maps it to a swarm mode:

| Scope        | Runtime                                 | Examples                                                                        |
| ------------ | --------------------------------------- | ------------------------------------------------------------------------------- |
| `node-local` | `swarm-global` (one task per node)      | Traefik ingress                                                                 |
| `mesh-wide`  | `swarm-replicated` (one shared service) | global Postgres, Redis, database-service instances, managed web, edge connector |
| n/a          | `managed`                               | `MANAGED_*_ENABLED=true`: link-only wiring, never spawn                         |
| n/a          | `unavailable`                           | engine is not a swarm member: **degrade**, never fall back to a container       |

The `SwarmBootstrap` Effect service (`@deployer/swarm`, provided by `SwarmCoreModule`) converges the engine at boot, so a swarm is normally
available; a supervisor that still finds none reports `unavailable` with an actionable message
instead of spawning a second, container-based copy of its process.

The node's **mesh agent** and its **doors** are not supervised services by default: the agent is a plain
host-network container (it must exist before Swarm, which binds its mesh address), started by setup
or by `NodeAgentBootstrapService`, and it runs the doors itself. In the compose-managed dev stack it is a
compose service instead (`node-agent` in `common/node-agent/docker-compose.config.yml`, included by
`docker-compose.services.dev.yml`): the launchers recognise it by the `com.docker.compose.project` label and
ADOPT it without ever replacing it, so compose owns its image and env. The prod compose stack keeps the
pre-Swarm container shape (setup starts it before founding the swarm). Opt-in
(`NODE_AGENT_SWARM_MODE=true`) it IS supervised — `node-agent/node-agent.supervisor.ts` runs it as a
`node-local` GLOBAL service and the two launchers skip their container, so one node never has two owners of
the socket/interface. See `docs/edge-mesh-architecture.md` and `docs/architecture/node-agent-service.md`.

Swarm service specs need three things beyond the obvious fields; getting them wrong breaks
node-local services:

- **network `aliases`**: consumers resolve platform services by stable alias (`global-db`, `redis`,
  `traefik`, `db-<instance>`), which a prefixed deployment's service name does not match;
- **`publishMode: host`**: a GLOBAL service cannot publish through the routing mesh, and per-node
  bind conflicts must stay visible rather than be load-balanced away;
- **`capabilitiesAdd`**: WireGuard needs `NET_ADMIN`.

The global Postgres spec lives in `@deployer/docker` (`buildPostgresSpec` / `PostgresProvisioner`), ONE builder shared by setup and
the global-db supervisor, so the two cannot drift into two different databases.

### Who hosts the supervisors under swarm

The **orchestrator** is the supervisor host for a swarm-managed node. Its
`BootstrapModule` imports `SupervisorsModule.forRoot({ leader: ControlPlaneLeaderService })`,
`SupervisorsPlatformModule` and `SupervisorsDatabaseModule`, runs the boot pipeline
(global ops baseline, split service/platform DB provisioning, and optional default
identity admin in-process), and converges `SWARM_APP_WIRING` and the
global Postgres supervisor before the database guard waits. The BFF only consumes
platform services; it does not host supervisors.

`SupervisorsDatabaseModule` must stay imported there: without it the global-db,
local-db and database-service supervisors are not registered, and the boot pipeline's
`convergeNow(GLOBAL_DB_SUPERVISOR_ID)` is a no-op.

`fleet` contributes ONE supervisor: `EdgeConnectorHandoffModule`, because the
compose stack mounts the connector handoff volume there. It deactivates itself when
`MANAGED_EDGE_CONNECTOR_HANDOFF_DIR` is unset, so a swarm stack has no fleet-side
supervisor. Everything else — including the managed-web supervisor — lives in the
orchestrator. Fleet's managed-web console keeps the state/tunnel logic and asks the
orchestrator for the supervisor state and converge action through
`ManagedWebSupervisorPort` (an RPC over the orchestrator contract).

### Rules when touching supervisors (`src/core/modules/supervisors/`)

- A supervisor is a `SupervisorSpec` in `@deployer/platform-supervisors` plus a `make…Registration`
  function here (`*.supervisor.ts`) that builds the Effect `Supervisor` and decides whether it
  registers. There is no base class and no Promise face; `SupervisorRegistrar` activates a module's
  registrations and `SupervisorsModule` provides the `SupervisorOrchestrator` tag. Specs drive a
  registration through `supervisor-test-harness.ts`.
- A supervisor NEVER spawns a plain container: its spec declares a `scope` and reconciles a swarm
  service. `swarm-only-supervision.acceptance.spec.ts` guards this.
- A `true` `MANAGED_<SERVICE>_ENABLED` MUST skip the supervisor entirely (no registration, no spawn,
  no convergence): the module selects `deactivatedSupervisor(real)` for the `deployment` runtime.
  Never re-add the check inside `activate`.
- Other code converges or inspects a supervisor through the orchestrator tag
  (`convergeNow(id)`, `getById(id)`), using the exported id constants, never a class reference.
- The global Postgres URL comes from `node_config.databaseUrl`, WRITTEN BY SETUP
  (`SetupGateService`, the wizard's choice) and read here. `databaseProvisioning: "external"` means
  the URL was provided (compose-managed or pasted), so the global DB supervisor never supervises
  it; `"local"` means the platform owns and supervises the database.
- **The API tier is the only reader of `node_config` during onboarding.** Setup is the only writer,
  which is what makes sharing the SQLite volume safe with no lock.
- Compose-managed declarations and the `MANAGED_*_ENABLED` wiring live in the compose files per
  profile: `infra/docker/compose/docker-compose.services.dev.yml` (compose-managed)
  and `infra/docker/compose/docker-compose.prod.yml` (platform-owned).
  Shared networks and volumes are centralised there.
- Full model: `apps/doc/content-archive/docs-v1/deployment/api-centric-deployment-architecture.mdx`
  ("Compose-managed platform services", "WireGuard: private mesh overlay", "Database service
  primitive").

## Effect services in Nest: the tag carries its implementation

There is no `nest-effect` host layer and no Promise face over a package service. A feature package
exports a `Context.Service` tag whose `static readonly live` is the implementation class; the module
provides it with `{ provide: Tag, useClass: Tag.live }` (or `useFactory: (…) => new Tag.live({ … })`
when it owns constructor state), and callers `@Inject(Tag)` the shape and run its Effects
(`runPromiseUnwrapped` / `runSyncUnwrapped` at a Promise edge, `yield*` in Effect code). The class
yields its collaborators inside the operation that needs them. **There is no `make<X>(deps)` service
factory, no `Ports` record and no forwarding shape** — those are the banned patterns in
`docs/architecture/service-implementation-rule.md`.
Examples: `AppLifecycle`, `SystemMetrics`, `NodeConfigRepository`, `LocalDatabase`, `DockerEngine`,
`ScannerPool`, `PostgresProvisioner`, the `Swarm*` services, the `SupervisorOrchestrator`.
Process-lifetime work (closing a handle, a background fiber) lives in a small provider next to the
tag. RxJS stays the streaming/observability surface (`core/modules/events/base`, `SupervisorEventBus`).

## Edge providers (plugins)

The public lane is served by ONE edge provider, chosen by the operator. Providers implement
`EdgeProvider` (`src/core/modules/edge/edge-provider.ts`) and register themselves into
`EdgeProviderRegistry` from their constructor. Core code (the Traefik supervisor,
the edge-connector supervisor, the DNS plane, the domain gate) only ever talks to the registry or
`PublicEdgeService`: never name a provider in core. Built in: `direct` (`core/modules/edge/providers`)
and `cloudflare-tunnel` (`apps/api/tier/fleet/src/modules/providers/edge/cloudflare-tunnel`).
Cluster-wide state goes through `ClusterSettings` (replicated by the mesh), never a
node-local store.

## Operator notification relay

`OperatorWebhookNotifier` (`core/modules/notifications/operator-webhook/operator-webhook.notifier.ts`) is the
platform's own env-configured chat relay, separate from the project channel store: one
`DEPLOYER_NOTIFY_WEBHOOK_URL` (absent = disabled) and an optional
`DEPLOYER_NOTIFY_WEBHOOK_SECRET` that signs `<timestamp>.<json>` with HMAC-SHA256. Delivery is
fire-and-forget with a 5 s timeout and one retry on 5xx; a failure warns with the target host
only. Deployment terminal transitions are emitted from the execution workflow's
`emitTransition`, schedule execution failures from `ServiceScheduleRunner`.

## Notification channels and the event matrix

`core/modules/notifications` owns delivery for every channel. The registry is the
extension point: `builtInChannelAdapters` registers Slack, Discord, the signed
webhook, ntfy, Gotify, Pushover, Mattermost, Teams, Lark, Resend and Apprise;
identity registers `push`; the module registers SMTP `email`. A new transport is
an adapter + a `CHANNEL_SPECS` entry, never a second notification system.

- Credentials live in `notification_channels.secrets`, one sealed JSON object
  (`token`, `userKey`, `apiKey`, `larkSecret`, and Apprise's credential-bearing
  destination `urls`). It is written through `encryptedText` and never returned by
  a read; the read exposes `configured` and `notConfiguredReason` instead.
- `config` is non-secret (`topic`, `priority`, `from`, …) plus `eventRules` and
  `severityThreshold`. The matrix is validated server-side against
  `NOTIFIABLE_EVENT_TYPES`; an explicit rule wins over the stored `eventTypes`
  allow-list, and `channelAcceptsEvent` is the one predicate the repository and
  dispatcher both apply. A muted event or a below-threshold severity never
  reaches an adapter; a switched-off channel never delivers.
- Every HTTP adapter shares `postJson`/`postForm`: SSRF guard, redirect refusal,
  capped response, timeout and a bounded retry. The ledger records `attempts`,
  `status`, `statusCode` and `error`; cross-request retry and dead-lettering
  stay with the event outbox.
- The BFF (`modules/integrations`) forwards the screen's channel CRUD, test and
  ledger reads to identity. Writes are operator-only (`push:stats`); the
  dashboard reads the matrix from the same channel list and saves one rule at a
  time through `integrations.channelUpdate`. There is no polling: the ledger is
  read when the screen opens.

### Email is a materialized destination, not a promise

`service_health_configs.alert_email` and the project settings'
`emailRecipients` are projected by `syncAlertRules` into managed `email`
channels named `project-settings-email` and `service-health-email:<serviceId>`.
They reuse the SMTP adapter, the delivery ledger and the incident/cooldown
memo; nobody has to create a channel by hand for an address list. A managed row
is disabled (never deleted) when the setting switches email off, so a channel
that used to deliver stops on the next matching event.

### Per-person preferences, quiet hours and digests

`notification_preferences` is the person's routing row: event subscriptions,
minimum severity, quiet hours in an IANA zone, and digest cadence. The
dispatcher materializes one managed `email` channel per opted-in user
(`user-email:<userId>`, a reserved namespace excluded from every shared channel
read) so the ledger/cooldown still apply. `preference-rules.ts` is the one pure
planner: it decides immediate / quiet hold / digest with the zone's own DST
rules, and `NotificationDigest` flushes due rows through the same dispatcher.
The BFF module (`modules/notifications`) composes the self-scoped preferences
screen; its control repository reaches identity-owned preferences and maintenance
windows through identity's peer-only notifications contract and does not import
`NotificationsModule` (which would start the outbox consumer a second time).

### Maintenance windows

`maintenance_windows` holds one-off absolute or recurring local-time windows.
`maintenance-rules.ts` answers both questions the row carries: whether alerts
are suppressed, and whether a deployment is allowed, queued or blocked. The
dispatcher records a `suppressed` delivery for each channel instead of sending;
`evaluateMaintenanceDeployment` is the release-side interface, and
`mergeReleaseGuards` merges it with the release-calendar freeze decision (block
beats queue, latest close wins). A window never turns a deploy into an allow
from another source: the strongest hold wins.

### Alert rules and ad-hoc silences

`alert_rules` is the first-class rule layer above the channel matrix: a condition
(a registry event, or a metric/health/SLO/budget/engine signal with an optional
comparator, threshold and `durationSeconds`), a project/service/environment
target, a severity, explicit channel routing, a cooldown and an enabled switch.
`alert-rules.ts` owns the one predicate (`alertRuleMatchesSignal`) and the
duration/severity selection; the dispatcher evaluates event rules before
delivery, and the BFF's platform-alert evaluator evaluates derived signals from
the operational snapshot. A match is attributed to one rule
(`alert_rules.rule_id` on `notification_deliveries`) and a rule may raise the
delivered severity, never lower it.

`alert_rule_states` is what makes `durationSeconds` real: the first evaluation
that sees a condition records `condition_since`, later evaluations only fire
once the condition has held long enough, and the row is deleted when the
condition clears. No background worker is required.

`alert_silences` is the short, explicit exception: bounded `[startsAt, endsAt)`,
scoped to the platform, a project/service, one rule or a label, and always
carrying a reason (written to the platform audit log). The dispatcher evaluates
silences after maintenance and before delivery in both the event path and
`deliverToChannel`; a suppressed delivery records the silence's reason. The
alerts screen reads rules, silences and the last evaluation through
`alerts.rules`; that read is also the platform-alert dispatch trigger, and the
delivery memo (event id bucketed per five minutes) plus the incident cooldown
supply the dedupe.

## Boot model: apps start behind setup, and onboarding belongs to `apps/setup`

| Phase                                                           | Owner                             |
| --------------------------------------------------------------- | --------------------------------- |
| found or join the swarm, WireGuard, the wizard, the handover    | **`apps/setup`**                  |
| split DB provisioning, baseline, migrations, seed, admin        | **the orchestrator** (in-process) |
| every product feature                                            | **the API tier** (BFF + services) |

Rules that follow from this:

- **Never make the API serve onboarding.** No wizard page, no `/setup` UI, no "pre-setup mode". The
  orchestrator owns setup state, initialization, split provisioning, and the setup stream. The BFF
  keeps its `/setup/*` wire surface DB-free for setup's forwarded calls (projection state checks,
  trigger accepted locally, heartbeat-only stream); setup owns the wizard PAGE and the gate.
- **The tier starts BEHIND setup, not before it.** `GET /setup/health` means "the tier may start": an
  input to its existence, never a report about it. In dev, compose enforces the order
  (`depends_on: setup-dev: service_healthy`); in prod, setup schedules the tier when the gate opens.
- **Fail-fast is about READINESS, not process start.** Every app answers liveness immediately
  (`/health`), and `/health/ready` stays 503 until its `PreflightModule` dependencies pass. Boot
  waits for them (60 s by default, `PREFLIGHT_WAIT_MS` overrides, retrying every 2 s) and an app
  whose dependencies never came up exits with code 5 rather than serve a half-working API. That is
  why `GlobalDatabaseModule` creates a placeholder pool rather than throwing.
- **`BootstrapOrchestratorService` is the RESTART path, not the install path.** It runs only when
  `node_config.setupState === "setup_done"`; on a fresh install it logs why and stops, because the
  WIZARD collects the operator's credentials and the orchestrator's local provisioning runs them
  in-process (bootstrap service DBs/platform_db, global ops baseline, identity admin). Running it
  earlier would create an admin from `DEFAULT_ADMIN_*` defaults nobody chose and race that install.
  The restart path it owns: swarm app wiring, DB probe, pending global ops migrations, default
  admin in `identity_db`.
- **Do not reintroduce a sub-app runner.** Independent Nest contexts were the source of the "some DI
  works, some silently injects undefined" class of bug.

## Compiled production binaries

The production tier compiles each app into a single standalone Bun executable with
`bun compile --no-script --trim` in `infra/docker/builder/api/Dockerfile.api.prod` (the wrapper entry is
`infra/docker/builder/api/compile-entry.ts`). Dev runs TypeScript from
source; `bun --bun pkg-build` emits a real ESM bundle/artifact verification in `dist/esm` (`types: false`,
see [standardization](../../../docs/architecture/standardization.md) §3). The runner is either
`FROM scratch` (BFF, health, identity, orchestrator) or a tiny Alpine runner (project/fleet need
git+ssh; runtime needs the Docker/buildpack CLIs). There is no `node_modules`, source tree or Bun
installation in a runner.

- Compile runs inside the app directory so Bun reads that app's tsconfig (`experimentalDecorators`
  / `emitDecoratorMetadata` and `@/` paths). Validate boot of every compiled binary after changing
  decorator metadata, DI imports or the module graph.
- `packages/schema/migrations/{local,global,services}` is embedded with `--asset ./migrations`;
  `packages/schema/src/migrations.ts` resolves it under `/$bunfs/root/migrations`. The shared
  package.json is copied to `/package.json` for `deployer-version.ts`.
- `--healthcheck` is answered by the binary itself (Compose/Dockerfile/Swarm healthchecks use it).
- Keep module specifiers consistent (`@/core/x` and `./x` for the same file can still create two
  module identities in a bundle) and keep variable dynamic imports out of production code — a
  literal specifier is required for the bundler to include the module.
- Dev images still run TypeScript from source.
