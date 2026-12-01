# Deployment execution: strategies, processes and static sites

This page documents the execution side of a release — how the saved service is
turned into running containers. The plan side (environment resolution, builtin
variables, manifests) is in `20-service-settings-model.md` and
`21-settings-diff-engine.md`.

## Runner selection

A saved service stores a **builder** and a **runner**. The resolver maps the
stored ids through `SERVICE_RUNNER_EXECUTIONS` (`contracts-entities`): `manual`
lets the artifact builder auto-detect a Dockerfile, `compose` realizes a pod or a
compose stack, and `static` builds a publish directory and serves it through
nginx. A stored id with no executor is refused at plan time with the registry's
reason instead of silently becoming a docker container.

The compose runner has two execution paths:

| Engine | Path | Why |
| --- | --- | --- |
| Swarm active | `SwarmComposeRealizer` | services, configs and secrets are native |
| No swarm (Docker Desktop/Kiri, a plain engine) | `executeLocalCompose` | bridge network + plain containers, aliases, health waits and rollback |

`DEPLOYER_COMPOSE_MODE=local|swarm` overrides detection for tests. The local
realizer refuses a secret/config reference by name rather than starting a
container without its mount.

## Deployment strategies

The strategy is saved in `builderConfig` as `strategy` + `strategyOptions`, with
an optional `environmentStrategies` map. The resolver applies the target
environment's override and seals the result into `runtimeRunnerOptions
.deploymentStrategy`; the runner never re-reads the service.

| Mode | Sequence |
| --- | --- |
| `rolling` (default) | Start the new version first; retire the old one after the readiness gate. |
| `recreate` | Remove the old version first (downtime, fastest convergence). |
| `blue-green` | Start beside the old version, verify, keep both live for `drainSeconds`, then retire the old one. |
| `canary` | Start beside the old version, verify, hold both for `canaryPauseSeconds`, then retire the old one. |

Knobs:

- `progressDeadlineSeconds` (default 900) bounds the whole replacement. Exceeding
  it fails the release and removes everything the attempt created.
- `drainSeconds` / `canaryPauseSeconds` are the observation window. The route
  targets the new container; the old one keeps draining until it is removed.
- `maxUnavailable` / `maxSurge` are carried for scheduler-backed runners. A
  single-container runner reads `maxUnavailable > 0 && maxSurge === 0` as a
  stop-first rolling update.

The compose/pod path follows `strategy` at the stack level: the local realizer
creates the new containers first and replaces the previous set only after every
container passes its own health check. `recreate` removes the previous stack
first. A per-stack observation window is not applied to sidecars.

## Multi-process services (PROJ-048)

A service may declare `processes` (a Procfile-style list). Exactly one process is
`web`; it owns the route, published ports and the readiness gate. Every process
gets its own container, command override and replica count:

- one process → the historic single container name is kept;
- several processes → `<container>-<process>` (or `-<process>-<n>` when that
  process has replicas), all from the same image and on the same network;
- `deployer.process_name` / `deployer.process_role` labels identify each
  container, and the service/environment labels still select the previous set
  for replacement;
- a worker that exits immediately fails the release instead of being reported as
  started;
- the total container count is capped at 20 per release.

The BFF accepts the list on create and update (`processes`) and exposes it on the
service view. The project service validates unique names and exactly one `web`
process, so a legacy row cannot widen the plan.

## Static sites

`builderId: 'static'` builds `buildCommand` inside `buildImage` (default
`node:22-alpine`), copies `outputDir` (default `dist`) into an nginx image and
serves it with an SPA fallback (`indexFile`, default `index.html`) and immutable
cache headers for `/assets/`. The static runner reuses the docker runner over
that image, so ports, health checks, strategies and lanes work unchanged.

The saved fields live in `builderConfig`: `buildCommand`, `outputDir`,
`indexFile`, `buildImage`. A static service defaults to port `80` when the create
call does not name a port.

## Local compose and pods on an engine without swarm

The local realizer in `runners/compose/local-compose-realizer.ts`:

- creates the stack in dependency order (`depends_on`), removes a previous
  container holding the same planned name, pulls images, starts each container
  and waits for its saved Docker healthcheck;
- joins the platform network (`DEPLOYER_RUNTIME_NETWORK`, else the prefix
  overlay) and aliases each service by its compose name and container name;
- replaces the previous deployment's containers only after the whole new stack is
  healthy, and removes everything it created when any step fails;
- refuses secret/config references and build-only services with a named failure.

Pod config files are still materialized inside the platform runtime container;
they are not yet bind-mounted from a host path in local mode. Sidecars and the
primary container are fully supported.

## Service-scoped environment variables

`environment_variables` carries a nullable `service_id` (`0073`):

- `service_id = NULL` is the environment layer, which every service in that
  environment receives (the project Environment tab edits only these rows);
- `service_id = <service>` is a service override: it shadows an environment-wide
  key for THAT service, in THAT environment, and is invisible to siblings.

Precedence is unchanged in shape — project defaults → environment → groups →
service → preview — with the service override counted in the `environment`
layer for its own service, above the environment-wide row of the same key. The
service Variables tab always writes a scoped row; editing or deleting an
environment-wide row through it is refused (`ProjectVariableScopeError`) rather
than silently changing every sibling. The resolver (`resolveForService`) loads
only rows where `service_id IS NULL OR service_id = <the workload's service>`,
so a scoped row cannot reach another service's release manifest.
