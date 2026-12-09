# Deployment execution: strategies, processes and static sites

This page documents the execution side of a release — how the saved service is
turned into running containers. The plan side (environment resolution, builtin
variables, manifests) is in `20-service-settings-model.md` and
`21-settings-diff-engine.md`.

## Runner selection

A saved service stores a **builder** and a **runner**. The resolver maps the
stored ids through `SERVICE_RUNNER_EXECUTIONS` (`contracts-entities`): `manual`
lets the artifact builder auto-detect a Dockerfile, `compose` realizes a pod or a
compose stack, `static` builds a publish directory and serves it through nginx,
and `kubernetes`/`nomad` submit the built image to their clusters as a Deployment

- Service or a Nomad job. A stored id with no executor is refused at plan time
  with the registry's reason instead of silently becoming a docker container.

`kubernetes` and `nomad` are never chosen by default: `null`/`undefined`/`docker`
keep resolving to swarm (on a swarm) or docker. A service must explicitly save
`builderId: 'kubernetes'` or `'nomad'`; the platform will not silently move a
workload to another cluster. The builder still produces an image (Dockerfile or
toolchain detection) — these runners only replace the execution step.

The compose runner has two execution paths:

| Engine                                         | Path                   | Why                                                                   |
| ---------------------------------------------- | ---------------------- | --------------------------------------------------------------------- |
| Swarm active                                   | `SwarmComposeRealizer` | services, configs and secrets are native                              |
| No swarm (Docker Desktop/Kiri, a plain engine) | `executeLocalCompose`  | bridge network + plain containers, aliases, health waits and rollback |

`DEPLOYER_COMPOSE_MODE=local|swarm` overrides detection for tests. The local
realizer refuses a secret/config reference by name rather than starting a
container without its mount.

## Deployment strategies

The strategy is saved in `builderConfig` as `strategy` + `strategyOptions`, with
an optional `environmentStrategies` map. The resolver applies the target
environment's override and seals the result into `runtimeRunnerOptions
.deploymentStrategy`; the runner never re-reads the service.

| Mode                | Sequence                                                                                           |
| ------------------- | -------------------------------------------------------------------------------------------------- |
| `rolling` (default) | Start the new version first; retire the old one after the readiness gate.                          |
| `recreate`          | Remove the old version first (downtime, fastest convergence).                                      |
| `blue-green`        | Start beside the old version, verify, keep both live for `drainSeconds`, then retire the old one.  |
| `canary`            | Start beside the old version, verify, hold both for `canaryPauseSeconds`, then retire the old one. |

Knobs:

- `progressDeadlineSeconds` (default 900) bounds the whole replacement. Exceeding
  it fails the release and removes everything the attempt created.
- `drainSeconds` / `canaryPauseSeconds` are the observation window. A rolling
  release routes to the new container immediately; a weighted canary/blue-green
  publishes BOTH healthy containers for the window, split by `canaryWeight`
  (new-version percent; default 10 for canary, 100 for blue-green). The runner
  writes the live split to `metadata.canary` on the deploying row and the route
  source renders a Traefik weighted service; the key is cleared before the old
  container is removed. A multi-replica or alias-routed service falls back to
  the instant cutover because it has no single old/new backend to weight.
- `maxUnavailable` / `maxSurge` are carried for scheduler-backed runners. A
  single-container runner reads `maxUnavailable > 0 && maxSurge === 0` as a
  stop-first rolling update.

The compose/pod path follows `strategy` at the stack level too: the local
realizer creates the new containers first and replaces the previous set only
after every container passes its own health check. `recreate` removes the
previous stack first; blue-green/canary hold both stacks for the configured
observation window before retiring the old one.

The service Runtime tab exposes the strategy (mode, deadline, drain and canary
windows, new-version weight, max unavailable/surge) and a per-environment
override for production, staging, preview and development. The overview/save procedures read and write
`builderConfig` through the same service row, so the screen and the deploy plan
cannot drift.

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
- a process may carry its own `environmentVariables` (a duplicate key wins for
  that process only) and its own Docker `healthCheck` (workers included); a
  worker with a healthcheck is held to it before the release continues;
- per-process `resourceLimits` (`memory`/`cpu`) override the service limits for
  that container;
- the total container count is capped at 20 per release.

### Replicas on the plain-Docker runner

A service with NEITHER a process list NOR a swarm gets the same treatment from
its `replicas` count: the runner creates that many identical containers. Every
web container joins the service-id network alias, and the deployment records the
alias as its route target, so Docker DNS and the ingress reach the whole set
instead of the first container. `replicas: 0` is refused by this runner (pause
the service instead); a swarm runner keeps its native scale-to-zero.

The BFF accepts the list on create and update (`processes`) and exposes it on the
service view. The project service validates unique names and exactly one `web`
process, so a legacy row cannot widen the plan.

## Static sites

`builderId: 'static'` builds `buildCommand` inside `buildImage` (default
`node:22-alpine`), copies `outputDir` (default `dist`) into an nginx image and
serves it. The static runner reuses the docker runner over that image, so ports,
health checks, strategies and lanes work unchanged.

The saved fields live in `builderConfig`: `buildCommand`, `outputDir`,
`indexFile`, `errorPage`, `buildImage`, and these hosting controls:

- `spaFallback` — default `true`. When on, an unknown path renders `indexFile`
  (default `index.html`), so client-side routes survive a reload. When off, an
  unknown path is a 404; `errorPage` is served if configured. `indexFile` is
  still the directory index either way, so `/` and `/docs/` work.
- `trailingSlash` — `always | never | ignore`, default `ignore`. `always`
  redirects an extensionless path without a slash to its slash form (`/docs` →
  `/docs/`). `never` strips it (`/docs/` → `/docs`) and serves the directory
  index at the slashless URL, so nginx's own slash redirect cannot loop it.
  `ignore` adds no rewrite: files and SPA routes keep whatever form was
  requested, while a real directory requested without a slash gets nginx's
  usual redirect to its slash form. With `cleanUrls` on, the directory index is
  resolved directly (the internal slash trim must not loop back to a redirect).
  Paths whose last segment contains a dot are left alone, so a file such as
  `/app.js` is never rewritten.
- `cleanUrls` — default `false`. When on, an extensionless path tries
  `<path>.html` before the directory and SPA fallback (`/about` serves
  `/about.html`), and `/about/` is trimmed internally to the same file. It does
  not redirect `.html` requests, so an explicitly linked file keeps working,
  and the SPA fallback still wins for a path with no matching file.
- `cacheControl` — optional `{ default?, assets? }`. `default` is the
  `Cache-Control` for HTML and every file outside `/assets/` (absent sends no
  cache header). `assets` overrides `/assets/`, which defaults to
  `public, max-age=31536000, immutable`. A `Cache-Control` entry in `headers`
  is treated as the default value, so an older saved config keeps its meaning.
- `headers` — a name → value map emitted as `add_header … always` on every
  response (for example `X-Frame-Options: DENY`). The generated `/assets/`
  location repeats the saved headers, because nginx replaces the inherited set
  once a location declares its own header.
- `redirects` — exact-path redirects (`{ from, to, status }`, status 301/302/307/308)
  emitted before the SPA fallback. Values containing nginx delimiters are refused
  rather than injected into the generated config.
- `errorPage` — a file in the publish directory served for a 404
  (`error_page 404 /404.html`).

The generated server sets `absolute_redirect off`, so nginx and the
trailing-slash redirects return a relative `Location` and the ingress keeps
ownership of TLS and the public port. The create-service form exposes the same
controls on its static builder card. Older stored configs remain valid: every
new field is optional and the generator applies the defaults above.

Saved service build args are declared as `ARG`/`ENV` in the generated Dockerfile
and passed to the image build, so a build command like `vite build` can bake a
public `VITE_*` value. They are public by definition; a secret belongs in the
BuildKit secret path, not a build arg.

A static service defaults to port `80` when the create call does not name a port.
Verified live: a deploy with `X-Static-Test: yes` and `/old → /new (301)` returned
the header, the redirect, and 200 on `/new`.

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

Pod config files are written inside the platform runtime container and copied
into each CREATED container with `docker cp` before it starts. That avoids a
host path the daemon cannot see. A sidecar image without the target's parent
directory (a redis image receiving an nginx conf, for instance) is skipped with
a warning: the file's consumer gets it, the unrelated sidecar does not fail the
pod.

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

### Secret references in environment values

An environment value is a reference only when the WHOLE string parses as
`secret://<provider>/<key>[#<label>]`; every other string is a literal. The `#`
label is provider-defined, so the same grammar serves a GCP version, a Vault
field, and an AWS JSON field:

| Provider | Reference                                     | Meaning                                                                                                   |
| -------- | --------------------------------------------- | --------------------------------------------------------------------------------------------------------- |
| `env`    | `secret://env/API_TOKEN`                      | `process.env.API_TOKEN`; a `#label` is ignored                                                            |
| `file`   | `secret://file/prod/db`                       | `<DEPLOYER_SECRET_FILE_ROOT>/prod/db` (default `/run/secrets`); a trailing newline is stripped            |
| `gcp`    | `secret://gcp/<secret>[#<version>]`           | GCP Secret Manager; the version defaults to `latest`                                                      |
| `vault`  | `secret://vault/<path>[#<field>[@<version>]]` | Vault KV v2 `data.data.<field>`; field defaults to `value`, version to the latest                         |
| `aws`    | `secret://aws/<secretId>[#<field>]`           | AWS Secrets Manager `SecretString`; no field returns the raw string, a field selects a top-level JSON key |

Resolution happens in `resolveSecretEnvironment` when the runtime assembles the
workload environment: the stored row and the release snapshot keep the
reference, and only the resolved value reaches the container. An unresolvable
reference fails the deployment naming the env key, provider, secret key/field
and HTTP status; a missing secret is never replaced by `''`, and no secret
value or credential is included in the message.

The optional backends are registered by `defaultSecretProviders` only when
their configuration is present, so an unrelated host credential cannot make a
reference resolvable by accident:

- **Vault** (`packages/capabilities/src/vault-secret-provider.ts`): requires
  both `VAULT_ADDR` and `VAULT_TOKEN`. Reads
  `GET <VAULT_ADDR>/v1/<mount>/data/<path>[?version=N]` with
  `X-Vault-Token`; `DEPLOYER_VAULT_MOUNT` selects the KV v2 mount (default
  `secret`). The reference's `#<field>@<version>` form pins a KV version; a
  404 is a missing secret, every other non-2xx is an error.
- **AWS Secrets Manager** (`packages/capabilities/src/aws-secret-provider.ts`):
  requires `AWS_REGION`, `AWS_ACCESS_KEY_ID` and `AWS_SECRET_ACCESS_KEY`
  (`AWS_SESSION_TOKEN` is optional). Calls `GetSecretValue` with a SigV4
  request signed by WebCrypto, so no AWS SDK is added. `ResourceNotFoundException`
  is a missing secret; every other error, invalid JSON, a missing field and a
  binary secret are reported truthfully. Secret ids are names, not ARNs: the
  reference key has no `:`.

## Compose-file deployments (git source)

A git service can be created with `builder: 'compose'` and `composeFile` (a path
inside the checkout; `composeProfiles` activates the matching profiles). The BFF
maps it to `builderId: 'compose'` and a compose runner config, defaulting the
service port to 80 when none is given.

The configured file is honored end to end:

- the artifact builder runs `docker compose build` against that exact file (not
  only Docker's candidate names);
- the compose runner parses the same file, pulls every image it names when the
  host does not have it, and realizes the stack as plain containers when the
  engine has no swarm;
- every container joins the platform network with its compose service name and
  container name as **create-time aliases**, so `web` can reach `api` by service
  name;
- `strategy` applies at the stack level, and the primary service (the first in
  the file) owns the lane;
- activated profiles are passed to `docker compose build --profile` and select
  the services the runner realizes; a profile that matches no service is a named
  failure rather than an empty stack.

Verified: `N0SAFE/deployer-demo-compose` (nginx `web` + `hashicorp/http-echo`
`api`) deploys successfully, `web` resolves `http://api:5678`, and the lane
answers 200.

## Console access to any deployment

Every successful deployment also publishes an internal host
`d-<deployment-id>.<console lane>` (private/local lanes only). The release row
returns it as `accessUrl`, and the release page links to it. It works for a
service with no domain, no public route, or a stopped environment; the normal
service lane is unchanged.

## Scale to zero and wake-on-request

Previews can be put to sleep and started on demand, Railway-style:

- `PATCH /services/{serviceId}/runtime/preview/sleep` stops and removes the
  latest successful deployment's containers and writes
  `metadata.previewSleep` on the deployment row. The image and sealed manifest
  are untouched.
- `POST /services/{serviceId}/runtime/preview/wake` replays that deployment with
  the no-build rollback path; the new release owns the route.
- A sleeping preview/deployment-access lane points at the console BFF instead of
  the removed container. The BFF serves a starting page in the console's own
  visual language — the drawn Deployer wordmark, concrete/paper/ink/teal tokens,
  Barlow Condensed + Public Sans, the same sweep progress rule and a light/dark
  pair — then asks the runtime's public gateway for the deployment state and a
  short-lived HMAC wake token. The page wakes it once and reloads when the route
  moves to the new container. It is `no-store` and `noindex`.
- The public gateway (`GET /preview/state?host=`, `POST /preview/wake`) resolves
  a preview by full domain (public host) or by preview id/subdomain (local lane)
  and refuses a wake without a token issued for a sleeping deployment. It also
  resolves a stable service lane (`<serviceId>-<environment>.<lane>`) to the
  newest successful deployment of that service/environment, so a sleeping
  production/staging release returns `sleeping` with the same wake token; while
  its wake replay is queued/building/deploying it answers `starting`, and once
  the replay succeeds the lane moves to the new container.
- Waking keeps the sleep mark until the replay succeeds: the preview lane keeps
  the starting page while the new release is queued/building/deploying. On
  success the gateway moves the preview row to the replay, clears the old mark,
  refreshes the ingress and reports `awake`; a failed replay leaves the preview
  asleep so the page can offer another wake.
- The ingress route source points every sleeping deployment's service lane at
  the wake page, not at the container name that sleep removed. A newer
  successful deployment claims the lane and returns it to the container target.
- Auto-sleep is a per-environment policy, not only a global timer. The service
  saves `builderConfig.autoSleep` (`enabled`, optional `idleSeconds`, optional
  `schedule`, `applyTo: 'previews' | 'all'`) and
  `builderConfig.environmentAutoSleep.<env>`; the target environment's object
  wins field by field, and a `schedule` in the override is itself merged key by
  key (a named `timezone`/`start`/`end`/`days` wins, the rest is inherited).
  `applyTo` defaults to `previews`; `all` opts production/staging into the same
  sweep. The resolved policy is sealed into
  `releaseManifest.plan.runtimeRunnerOptions.autoSleep`, so a rollback or a
  preview wake replays the policy that deployment was created with.
- `schedule` is a local SLEEP window:
  `{ timezone: IANA, start: 'HH:MM', end: 'HH:MM', days?: number[] }`. `days`
  are ISO-8601 weekdays (1 = Monday … 7 = Sunday; absent = every day).
  `start < end` is a same-day window; `start > end` spans midnight and `days`
  names the day the window STARTS (Monday 22:00–06:00 covers Monday night and
  Tuesday morning); `start === end` is the whole day. An unknown zone or a
  malformed clock value is dropped during resolution, so a legacy or
  hand-edited row keeps the regular idle timeout instead of stopping every
  deployment.
- The idle sweeper runs in the runtime every `PREVIEW_SWEEP_INTERVAL_SECONDS`
  (default 60). It sweeps active previews as before. When the newest successful
  NON-preview deployment of a service/environment carries
  `autoSleep.applyTo: 'all'` and `enabled: true`, the same pass also sleeps that
  stable release. A stable deployment's idle clock is
  `metadata.autoSleepAccess.at`, written by the gateway on every service-lane
  visit; it falls back to the deployment's creation time, never `updatedAt`
  (status writes reset that). Inside the sleep window the workload is slept on
  the next sweep regardless of the clock — the window is the operator asking
  for it to be down. Outside the window (or with no readable schedule) a
  workload last accessed more than its policy's `idleSeconds` (falling back to
  `PREVIEW_IDLE_TIMEOUT_SECONDS`, default 900; creation time when it was never
  visited) is slept. `enabled: false` wins over both and keeps the workload
  warm. The gateway updates `lastAccessedAt` on every preview visit. The
  sweeper reads candidates with one `DISTINCT ON (service, environment)` query,
  not one deployments scan per service.
- The service Runtime tab has **Sleep now** / **Wake now**, an auto-sleep
  policy editor with an optional scheduled window (timezone, start/end, ISO
  weekdays), a **Previews only / All environments** scope and per-environment
  overrides (including the scope), and explains that waking replays the sealed
  release without a build. The dev compose passes both knobs through as
  `PREVIEW_IDLE_TIMEOUT_SECONDS` / `PREVIEW_SWEEP_INTERVAL_SECONDS`.

## Kubernetes and Nomad runners

Both runners turn the prepared image into a workload on another scheduler and
publish a **URL route target** instead of a Docker container name. They are
explicit choices (`builderId: 'kubernetes' | 'nomad'`); the platform default
remains swarm/docker.

### Kubernetes

The runner builds a `apps/v1` Deployment and a `v1` Service from the execution
input (image, startup command as `/bin/sh -c`, env, service port, replicas,
requests/limits, managed labels, readiness/liveness probes, service account),
then applies both with server-side apply (`fieldManager=deployer`, `force=true`).
It polls the Deployment until `observedGeneration >= generation`,
`updatedReplicas` and `availableReplicas` reach the desired count, respecting
`progressDeadlineSeconds`. Only after that does it list the previous release's
objects by the managed labels (`deployer.managed`, `deployer.service_id`,
`deployer.runtime_runner`, `deployer.environment`) and delete the ones whose name
is not the current Deployment/Service.

The probes come from the saved service health check: a plain `GET` becomes an
`httpGet` probe; a command, non-GET method, expected status or expected body
becomes an `exec` probe using the same shell expression as the Docker workload
healthcheck. The probe port is the dedicated probe port, else the service port.

Configuration:

| Variable                    | Meaning                                                                                  |
| --------------------------- | ---------------------------------------------------------------------------------------- |
| `KUBERNETES_API_URL`        | Explicit API server URL (`https://...`). Wins over in-cluster discovery.                 |
| `KUBERNETES_TOKEN`          | Bearer token for the explicit API URL.                                                   |
| `KUBERNETES_CA_FILE`        | Optional CA bundle for an explicit HTTPS API URL.                                        |
| `KUBERNETES_SERVICE_HOST`   | Injected by Kubernetes; with the port, used when no explicit URL is set.                 |
| `KUBERNETES_SERVICE_PORT`   | Injected by Kubernetes; defaults to `443`.                                               |
| `KUBERNETES_NAMESPACE`      | Default namespace; the runner config (`namespace`) wins, then the mounted SA namespace.  |
| `KUBERNETES_ROUTE_BASE_URL` | A reachable ingress/LB URL. Absent returns `http://<svc>.<ns>.svc.cluster.local:<port>`. |

In-cluster credentials are the mounted
`/var/run/secrets/kubernetes.io/serviceaccount/{token,ca.crt,namespace}` files.
With neither an explicit URL/token nor the in-cluster host, the runner fails with
a `RuntimeInvalid` naming both options.

Runner config (`builderConfig`): `namespace`, `deploymentName`,
`serviceAccountName`, plus the shared `replicas`/`strategy` fields.

### Nomad

The runner builds one service job (`Type: "service"`, one task, Docker driver)
with a bridge network and a dynamic `http` port, a `nomad` service stanza (no
Consul required), a native HTTP check or a script check, `RestartPolicy`,
resources and managed labels as job/group meta and service tags. It submits via
`POST /v1/jobs`, polls the job's deployment until `successful`/`healthy` (or
counts running allocations when Nomad exposes no deployment), and returns the
allocated node address + mapped host port as the route URL.

Configuration:

| Variable               | Meaning                                                                           |
| ---------------------- | --------------------------------------------------------------------------------- |
| `NOMAD_ADDR`           | Nomad HTTP API, e.g. `http://nomad.service.consul:4646`. Required.                |
| `NOMAD_TOKEN`          | Sent as `X-Nomad-Token`; optional only when ACLs are disabled.                    |
| `NOMAD_NAMESPACE`      | Namespace default; the runner config (`nomadNamespace`) wins.                     |
| `NOMAD_DATACENTER`     | Datacenter default; the runner config (`datacenter`) wins, then `dc1`.            |
| `NOMAD_ROUTE_BASE_URL` | A reachable ingress URL. Absent uses `http://<node address>:<dynamic host port>`. |

Runner config (`builderConfig`): `jobName`, `datacenter`, `nomadNamespace`, plus
the shared `replicas`/`strategy` fields. `jobName` must stay stable between
releases: Nomad replaces the job in place, and a renamed job is a new job (the
old one is not removed).

### Routing model and the reachability limitation

The runner returns `result.routeTarget: { kind: 'url', url }`. The execution
workflow persists it as `metadata.routeTarget` on the deployment row.
`PlatformRoutesSource` prefers that URL over the container target for the service
lane, deployment-access lane, verified custom domains and previews; an invalid or
credentialed URL is ignored. `TraefikIngressConfigService` renders it as the
load-balancer server (no `http://<name>:<port>` rewriting), and the lane config
emits exactly one server per route.

**This is the integration boundary:** the platform's Docker Traefik cannot
resolve Kubernetes `*.svc.cluster.local` names or a Nomad bridge allocation IP.
The default URLs are correct from inside their cluster only. To make a workload
reachable through the platform ingress, set `KUBERNETES_ROUTE_BASE_URL` or
`NOMAD_ROUTE_BASE_URL` to an ingress/LB address the platform containers can dial
(and that routes to the workload). The platform does not create that ingress, and
it does not verify the URL beyond the workload's rollout health. The override is
platform-wide: point it at one ingress that can route every workload, or leave it
unset when the platform shares the scheduler's network.

Other current limits: neither runner implements storage bindings or
user-declared mounts (the deploy is refused instead of silently losing data);
sidecars/config files are refused by the single-container pod guard; image pull
credentials are not generated (the workload must be pullable by the cluster or
scheduler); Kubernetes `expectedStatus`/`expectedText`/method probes run as `exec`
probes and therefore need `sh` + the probe tools in the image; Nomad has no hard
"never restart" policy, so `restartPolicy: 'none'` maps to one bounded restart.
Both runners use their scheduler's native rolling update; the platform's
recreate/blue-green/canary windows are not orchestrated by them yet —
`progressDeadlineSeconds` bounds the rollout. Kubernetes always restarts pods
(Deployment semantics), so the saved restart policy is not mapped there; Nomad
maps it to `RestartPolicy`. Preview teardown/sleep, the orphan sweep and the
autoscaler still speak Docker; they do not scale a Kubernetes Deployment or stop
a Nomad job, so those lifecycle actions are not available for these runners yet.

## Horizontal autoscaling

Autoscaling is a service-level policy stored in `builderConfig.autoscaling`
(`enabled`, `minReplicas`, `maxReplicas`, `targetCpuPercent?`,
`targetMemoryPercent?`, `cooldownSeconds`). It is resolved once and sealed into
`releaseManifest.plan.runtimeRunnerOptions.autoscaling`, so a replayed release
carries the same bounds. The Runtime tab exposes the policy; the autoscaler
reads the CURRENT saved policy and applies it to the newest successful release
on its next pass (the runner identity comes from that release's sealed plan).

The runtime autoscaler runs every `AUTOSCALER_INTERVAL_SECONDS` (default 30).
One pass reads every service/environment whose saved config enables autoscaling,
resolves the newest successful release, and samples that release's RUNNING swarm
tasks through Docker stats. CPU is normalized by `online_cpus` so a target means
a percentage of one core; memory excludes the page cache and is measured against
the task limit. The pure decision:

- reports **unsupported** for plain Docker, static, compose, any non-swarm
  runner, a deployment without a swarm identity, or an engine that is not an
  active swarm — it never silently does nothing;
- **holds** when autoscaling is disabled, the policy is impossible, the
  cooldown (`metadata.autoscaling.lastScaleAt`) has not elapsed, no running task
  produced metrics, or a configured target has no sample;
- **scales up** when any configured target is reached, and **scales down** only
  when every configured target is at or below half of its threshold
  (hysteresis), always clamped into `[minReplicas, maxReplicas]`;
- writes through the same `docker.swarmServices.scale` path as manual scaling,
  then records `metadata.autoscaling` (`lastScaleAt`, desired count, direction,
  reason) for the next cooldown check.

Autoscaling remains swarm-only: the Kubernetes and Nomad runners are real, but
they do not read this policy, and a non-swarm runner still reports it
**unsupported** rather than pretending to scale. Cluster autoscaling belongs to
the cluster (HPA / Nomad scaling) or to a later runner implementation.

## Release guard: freeze calendar and maintenance windows

Every new attempt — a trigger, a rollback, a promotion, a retry, and the
dry-run that previews one — passes the same release guard before a row or job
is written. Two independent holds feed it:

- the release calendar (`releases.freezeWindows`, a JSON setting validated by
  `evaluateFreezePolicy`), and
- the operator's maintenance windows (`maintenance_windows`, the same rows the
  alerts module uses), evaluated by `evaluateMaintenanceDeployment` for the
  attempt's project and service. A node-scoped window is not matched at trigger
  time: the attempt names no node until the scheduler places it.

`mergeReleaseGuards` is the only merge rule: **block beats queue**, and among
equal actions the **latest close wins**, so a release cannot land inside the
second hold. A `block` refuses with `DeploymentRefused` (`freeze_window`,
`maintenance_window`, or `deployment_policy_invalid`); a `queue` parks the row
and the queue job until the merged `until` and records
`metadata.releaseGuard` (`decision`, `source`, `until`, `reason`, `label`).
Break glass is the explicit deployment capability and applies to the freeze
calendar only — a maintenance window is work that makes a deploy unsafe and has
no bypass. A maintenance store that is configured but unreadable fails the
attempt rather than silently allowing it.

The dry-run returns the same merged answer in `verdicts.freeze`
(`decision`, `source`, `window`, `reason`, `until`), so the release sheet can
show "held by a maintenance window" instead of only naming a freeze.

## Image security scan gate (FEAT-067)

A service can block a release when the image it built has vulnerabilities at or
above a chosen severity. The policy is service-level and is stored in
`builderConfig.securityScan`:

```ts
{
    enabled: boolean
    severityThreshold:
        | 'critical'
        | 'high'
        | 'medium'
        | 'low'
        | 'negligible'
        | 'unknown'
    failOnScannerError: boolean
}
```

The fields are optional in the stored schema and the resolver supplies the
defaults: `enabled: false`, `severityThreshold: 'high'`,
`failOnScannerError: true`. A partial or hand-edited row keeps an explicit
`enabled: true`; only a malformed threshold falls back to `high`. Existing rows
therefore stay valid and deployable.

The resolver seals the policy into
`releaseManifest.plan.securityScan`, so a retry or rollback replays the policy
that release was created with. The execution workflow reads only that sealed
policy — never the current saved service — and evaluates it after the build has
produced the image and **before** the runtime runner starts a container.

The gate behaves as follows:

| Condition                                                     | Verdict    | Release                                    |
| ------------------------------------------------------------- | ---------- | ------------------------------------------ |
| policy disabled                                               | `disabled` | no scan, no block                          |
| scan completed, no finding at/above the threshold             | `passed`   | continues                                  |
| any finding at/above the threshold                            | `blocked`  | fails before the runner starts             |
| a vulnerability scanner failed, `failOnScannerError: true`    | `blocked`  | fails, naming the scanner                  |
| a vulnerability scanner failed, `failOnScannerError: false`   | `warning`  | continues; the release records the warning |
| the scanner could not be invoked, `failOnScannerError: true`  | `blocked`  | fails before the runner starts             |
| the scanner could not be invoked, `failOnScannerError: false` | `warning`  | continues; the release records the warning |

Scanner failures are explicit, not an empty pass. A summary that omits Trivy or
Grype is treated as incomplete; Dive is a layer-efficiency scanner and its own
failure does not make the CVE answer incomplete. A finding at the threshold
blocks even when another scanner also failed, because the findings already seen
are enough.

The workflow scans the image reference/digest the build recorded. The Docker
facade resolves it to the engine's image identity and first reuses a persisted
scan for that image or its tags; only a missing scan runs Trivy, Grype and Dive.
No scan is invented and no scan result is faked when the scanner is unavailable.

A blocked release records `metadata.securityScan` with `status: 'blocked'`,
the threshold, severity counts, total findings, scanner names and
`failOnScannerError`; the runtime log and the release error carry the
actionable counts/threshold/scanner sentence. `passed`, `warning` and `disabled`
record the same shape with their own status. The record stores counts,
severities and scanner names only — never a vulnerability description, package
name or secret value.

A replay is re-checked, not inherited. A rollback, a self-replay and a
promotion all run the **sealed** policy against the image they are about to run
(the scanner reuses a persisted scan for that image identity, so an unchanged
image is cheap), record `metadata.securityScan` on the replay row, and block
before the runner starts when the policy says so. The automatic restore of the
previously healthy release is the one exception: keeping the service up
outranks a scan, so it records an explicit `disabled` verdict with a
`skipReason` instead of pretending the image was gated.

An absent sealed policy is not the same answer as `enabled: false`. The verdict
records `skipReason` for both — "this release did not seal a policy" versus "the
sealed policy has the scan off" — so the release page never reads a release that
predates the gate as one the operator chose not to scan. The same reason is on
the dry-run's `verdicts.scan` (`reason` plus the target environment's `lastScan`),
because a dry-run has not built or scanned anything and must not claim a pass.

A manual fleet image pull is storage on a node, not a release: no sealed policy
and no scanner exist on that path, so the BFF's pull answer carries
`securityScan: { status: 'skipped', reason }` rather than implying the image was
gated. Deploying the image through a release scans it.

The release page shows the recorded verdict (blocked/warning/passed/disabled)
with counts, threshold, scanner names and, for a skipped scan, why; it does not
dump the CVE list. The service Runtime tab edits the policy through the same
`overview`/`save` procedures that read and write the service row.

## Image auto-update (FEAT-069)

A service whose source is a **prebuilt container image** (`providerId:
'container-registry'` or its `'artifact-bundle'` alias, or `manual` with a saved
`providerConfig.image`) can update itself when the image tag it deploys moves to
a new digest. The policy is service-level and stored in
`builderConfig.autoUpdate`:

```ts
{
    enabled: boolean // false by default
    intervalSeconds: number // 300…86400, default 3600
}
```

A stored interval below 300 seconds is clamped by the runtime and refused by the
screen's validation; the service is disabled by default, so adding the field
never changes an existing deployment. Saving the policy on a repository-backed
service is harmless: the runtime records `unsupported` and never deploys a
different source.

### What one check does

The runtime loop (`DeploymentImageAutoUpdate`) runs one sweep per minute
(`IMAGE_AUTO_UPDATE_SWEEP_INTERVAL_SECONDS`, default 60). For each service whose
saved policy is enabled and whose next check is due:

1. It resolves `providerConfig.image` against its registry using the **same
   registry credentials** the engine pulls with (`RegistryCredentials`). A
   digest-pinned reference answers itself without a network call; a mutable tag
   is resolved through the Docker Registry HTTP API v2
   (`Docker-Content-Digest`, or the sha256 of the manifest body when the
   registry omits the header). Nothing is pulled.
2. It compares that digest with the digest of the newest successful
   **non-preview** deployment, preferring `deployments.image_digest`, then
   `releaseManifest.artifact.digest`, then a digest-pinned `containerImage`.
3. When they match, it records `unchanged`. When they differ, it queues a new
   deployment for the same environment through the normal trigger path
   (`external` builder, no build) and records `updated` with the queued release
   id. The configured tag is the only image it ever passes; the update never
   swaps the tag/repository.

The queued release is an ordinary deployment: it resolves the saved service,
runs the sealed plan and **passes through the image security scan gate**. A
rollback/replay is deliberately not used, because a replay skips the build phase
and therefore the scan.

### Status

The outcome is written to `services.metadata.autoUpdate` and mirrored onto the
deployment it checked or queued:

```ts
{
    lastCheckedAt: string | null
    lastDigest: string | null // the digest the tag resolved to at that check
    lastAction: 'updated' | 'unchanged' | 'failed' | 'unsupported' | null
    reason: string | null
}
```

The internal state also keeps a failure count, the next due time and the
pending auto-update release id; those keys are not part of the screen contract.
The status is a fact, not a green light: a registry that cannot return a digest
records `failed` with the registry's reason, and a non-image source or a
service with no successful release records `unsupported`. Neither is ever
presented as `unchanged`.

### Failure, backoff and safety

- A failed registry read or a refused trigger records `failed` and backs off:
  the next attempt is the normal interval, then doubles per consecutive failure,
  capped at six hours. Success resets the count.
- The sweep never queues a second release while any deployment for the service
  is still `pending`, `queued`, `building` or `deploying`.
- The saved image is re-read immediately before queueing. If the operator saved
  a different tag while the check ran, the update is refused and recorded
  `failed`; the runtime never silently deploys an image it did not compare.
- When the release queued by auto-update later fails or is cancelled, the next
  pass records `failed` and backs off before trying again, so a broken image
  cannot tight-loop.
- Previews are not auto-updated; the comparison uses the newest successful
  stable release.
- Only a prebuilt image source is eligible. A repository service, a missing
  deployment or an unusable registry credential is reported explicitly, not
  silently skipped.

### API and screen

The runtime serves `deployment.checkImageAutoUpdate` (`POST
/deployments/{serviceId}/image-auto-update/check`); it checks write access and
runs the same single-service check immediately, ignoring the schedule but not
the policy or the safety rules. The BFF exposes it as
`serviceRuntime.checkImageUpdate`, and `serviceRuntime.overview`/`save` carry
`imageAutoUpdate` (`policy`, `status`, `supported`, `sourceImage`). The service
Runtime tab shows the enable switch, the interval, the configured image, the
last check, the result and the reason, with **Check now**; the panel is shown
disabled with an explanation for a repository-backed service.

## Registry browser (FEAT-042)

The console can browse the repositories, tags and manifests of a saved registry
credential. It is **read-only**: there is no push, delete, retag, visibility or
scan action in this surface. A chosen tag only prefills an image reference in
the service create flow.

### API and screen

Fleet serves the browser beside the credential manager, with the same access
gate as the existing registry read surface (`registry:read` on the platform
scope plus the operator platform roles):

- `providers.registry.repositories` — a catalog page, or an explicit
  unsupported answer;
- `providers.registry.tags` — one bounded tag page for a repository;
- `providers.registry.manifest` — one tag's digest, media type and size.

The BFF exposes them as `registries.repositories`, `registries.tags` and
`registries.manifest`, adding the screen's `kind` (derived from the host, the
same taxonomy the credentials table uses). The dashboard opens the browser from
**Settings → Registries** (row action or the registry sheet) and from the
image source step of the create-service flow. The registry browser's **Use this
image** action prefills that flow; from Settings it opens the create sheet with
the image already selected.

### Supported registries and auth

The browser speaks the Docker Registry HTTP API v2 directly; it never pulls an
image and never asks the engine to. The stored credential shapes already used
for pulls work unchanged:

| Registry                       | Auth the stored credential uses                     |
| ------------------------------ | --------------------------------------------------- |
| Docker Hub (`docker.io`)       | username + password/token, token endpoint           |
| GHCR (`ghcr.io`)               | username + PAT, bearer token                        |
| GitLab (`registry.gitlab.com`) | username + PAT/deploy token, basic or bearer        |
| Quay (`quay.io`)               | username + token, bearer                            |
| ECR / GAR / ACR                | the registry username + token saved as a credential |
| Any v2 registry                | basic, or a bearer challenge the registry names     |

A request is sent with `Basic` when a credential is stored. A `401` naming a
`Bearer` realm is answered by requesting a token from that realm with the same
credential; one token is reused per scope for the life of the request. With no
stored credential the same flow runs anonymously, which is how a public image
is read. Docker Hub's `library/` prefix is applied to a single-segment
repository name. Passwords and tokens never appear in a response, an error
message or a log line: fleet resolves the credential and returns only the
registry's public facts.

### Catalog limitations

`GET /v2/_catalog` is optional in the Registry v2 API. Docker Hub and GHCR do
not expose it, and another registry may hide it from a credential. The browser
therefore treats an unsupported catalog as an answer, not an empty list:

- `supported: false` with the registry's reason (`401`, `403` or `404`) is shown
  as **This registry has no catalog**, never as "no images";
- the repository field stays available, and tags/manifests work for a
  `namespace/repository` typed by hand;
- a `401` is checked against `/v2/` first when basic auth was used, so a refused
  password is reported as an authentication failure rather than a hidden
  catalog.

A supported catalog is bounded: at most 100 names per registry request, local
search scans at most 2,000 names and reports `truncated: true` plus a cursor
when it stops. Tag pages are bounded at 50 by the contract (25 in the sheet's
requests) and ordered lexically ascending. That is the only stable order for
the API's `last` cursor; no registry exposes a portable tag creation timestamp,
so the screen never invents an "updated" time and says **Not reported** when
the registry sends no `Last-Modified`.

Digest, media type and size come from the manifest response headers, with the
body read once and hashed when the registry omits `Docker-Content-Digest`. If
a tag's manifest cannot be read, the tag remains in the list with
`resolved: false` and no digest is invented. Failures are mapped honestly:
`404` means the repository or tag does not exist, `401`/`403` means the stored
credential was refused, and a `5xx` or unreachable registry is a dependency
failure, not an empty registry.

## Failure diagnosis (FEAT-097)

`releases.diagnose` (`GET /releases/run/:id/diagnosis`) explains a **failed**
release from evidence the runtime already recorded. It is deterministic: no
model, no network call and no clock-dependent rule decides a cause. The BFF
reads the release row, its phases, its `metadata` (`healthGate`,
`autoRollback`, `containerLifecycle`, `securityScan`, `healthProbe`) and the
newest **200** log lines, then runs the pure rules in
`apps/api/tier/bff/src/modules/releases/release-diagnosis.ts`.

The procedure is read-only and uses the same delegated runtime read as
`releases.get` and `releases.logs`; it never starts a retry, rollback or
mutation. The release page offers a **Diagnose failure** button only when the
release status is `failed`, and renders the findings as advice. A release that
did not fail (or a cancelled one) gets an honest empty answer, not a guessed
cause.

The rules are a closed set; each one reports only when at least one recorded
error/log/metadata snippet matches it:

| Code                      | Evidence it needs                                                  | Severity |
| ------------------------- | ------------------------------------------------------------------ | -------- |
| `scanner_blocked`         | `metadata.securityScan.status === 'blocked'` or a blocked scan log | blocker  |
| `pre_deploy_failed`       | pre-deploy/migration log or error (non-zero exit, timeout)         | blocker  |
| `auto_rollback_failed`    | `metadata.autoRollback.status === 'failed'`                        | blocker  |
| `env_missing`             | missing env var / secret reference in the error or log             | blocker  |
| `image_pull_failed`       | pull denied, unknown manifest, registry auth failure               | blocker  |
| `build_failed`            | Dockerfile/build-command failure in a build step                   | blocker  |
| `permission_denied`       | `permission denied` / `EACCES` / `EPERM`                           | blocker  |
| `disk_full`               | `ENOSPC` / `no space left on device`                               | blocker  |
| `oom_killed`              | OOM kill, exit 137 or `OutOfMemoryError`                           | blocker  |
| `health_check_failed`     | failed readiness gate, non-2xx health answer or probe timeout      | blocker  |
| `port_mismatch`           | connection refused or an address/port already in use               | warning  |
| `route_failed`            | Traefik/ingress 502/504, bad gateway or no available server        | warning  |
| `auto_rollback_completed` | `metadata.autoRollback.status === 'completed'`                     | info     |

Ordering is by severity (blocker, warning, info), then by rule specificity.
At most 6 findings are returned, each with at most 3 evidence snippets. A
connection refusal is a warning rather than a claimed root cause because the
refused dependency may not be the release itself; the evidence still says what
was refused. When nothing matches, `findings` is empty and `note` says so
(including whether only the newest log window was inspected) — the absence of a
match is never presented as a cause.

Evidence is sanitized in the BFF **before** it leaves the procedure: URL
credentials, bearer/basic tokens, token-shaped strings, cookies, request
bodies, secret-key assignments and every `ALL_CAPS` environment assignment lose
their values. The key may remain (`DATABASE_URL=<redacted>`) because it names
what is missing; the value never does. Snippets are whitespace-collapsed and
truncated to 280 characters, and each finding carries the source
(`error`/`log`/`metadata`/`health`), phase/step and timestamp it came from.
A log row's structured `errorMessage`/`error`/`reason` is folded into its
bounded evidence line (the generic queue-exhausted line would otherwise hide
the real builder error); the rest of the metadata object is not copied. Image
layers and vulnerability descriptions are never copied into evidence.

## Buildpack toolchains

The runtime image ships static `nixpacks` 1.41.0, `railpack` 0.44.0 and the CNB
`pack` 0.40.11 CLI, plus the Docker CLI, compose and buildx plugins. The builder
registry reports all six registered builders available; a language project with
no Dockerfile detects `nixpacks`, and a manual service may pin
`builder: nixpacks|railpack|buildpack|dockerfile` in its runner config. Verified:
a plain Node repository with only `package.json` and `index.js` builds and serves
through nixpacks; `pack version` was verified inside the runtime base image.

## Containerized local storage

A local storage binding with a RELATIVE `rootPath` (the default
`./storage/local`) becomes a named Docker volume
`deployer-storage-<service>-<environment>`, because a relative path lives inside
the runtime process and a containerized engine cannot bind it. An explicit
absolute path stays a host bind.

## Volume backup and restore

The service Runtime tab lists the named Docker volumes the runtime attributes to
one service and can create, download, restore and delete compressed backups.
Attribution is deliberately narrow:

- the swarm runner's stable volume `deployer-storage-<serviceId>`;
- the containerized local provider's `deployer-storage-<serviceId12>-<environment>`;
- any volume explicitly labelled `deployer.service_id=<serviceId>`.

A volume name that matches none of these is not listed, and a name that is not
in the list is refused at backup time. This includes a `volume` storage binding
that names an arbitrary Docker volume without the label: its name is not proof
of ownership, so the panel honestly shows no volumes rather than backing up
someone else's data. An explicit label for a DIFFERENT service wins over a
coincidentally matching name. The list also reports whether a running container
currently mounts the volume (`null` when the engine could not list containers,
never a guessed `false`).

### Local backup storage

Backups live in the platform Docker volume `deployer-volume-backups`, mounted
only by one-shot `alpine` containers. Plaintext is never written there: the tar
is produced in a generated scratch volume, read by the runtime, encrypted (when
a key is configured) and materialised back as ciphertext.

| Operation         | Source mount                               | Destination mount                        | Command                     |
| ----------------- | ------------------------------------------ | ---------------------------------------- | --------------------------- |
| create            | service volume at `/source`, read-only     | scratch volume at `/backups`, read-write | `tar czf`                   |
| encrypt + store   | scratch volume at `/backups`, read-only    | backup volume at `/backups`, read-write  | fixed `base64 -d` script    |
| restore           | plaintext scratch at `/backups`, read-only | service volume at `/target`, read-write  | `tar xzf`                   |
| download          | backup volume at `/backups`, read-only     | —                                        | `base64` (then decrypt)     |
| delete / metadata | backup volume at `/backups`                | —                                        | `rm`, `cat`, `find`, `stat` |

The `encrypt + store` step runs in the runtime: AES-256-GCM over the bytes read
from the scratch volume, then the ciphertext is streamed into a short-lived
writer container over `exec` stdin (a fixed `base64 -d` redirect). Streaming
avoids the kernel's argv/environment size limit that a multi-megabyte archive
would otherwise exceed; the archive is still held in runtime memory for the
encryption/decryption pass, so size the runtime process above the largest backup
you expect. The writer and scratch volumes are removed in `ensuring` blocks, so
a failed create does not leave plaintext behind. Nothing is written into the
source volume, and the source volume is mounted read-only for a backup. A
per-backup JSON sidecar records id, volume, service, environment, size,
creation time, status, encryption state and drill history; `listBackups` reads
those sidecars, so a corrupt sidecar is skipped instead of breaking the whole
list.

The backup operates on the engine the runtime process talks to. A volume pinned
to a different swarm node is not visible there; the runtime then reports it as
not owned instead of backing up a same-named volume from the wrong node.

Backing up a volume while a container is writing to it is crash-consistent at
best (the tar reads live files). Stop the workload first when the application
needs a transactional snapshot; the runtime does not pause containers for a
backup.

User input never becomes shell text. A volume name and a backup id are validated
against Docker/UUID grammars, and the container commands receive them as argv
(the one exception is a constant redirect script that writes the JSON sidecar;
the values it expands are generated here, never copied from a client). Backup
ids are generated UUIDs — the API never accepts a path.

### Confirmation, restore and download

Restoring writes the archive's files over the volume (`tar xzf`), so it replaces
files present in both and leaves files created after the backup that are not in
the archive. The runtime requires `confirm: true` for that overwrite. It also
lists the running containers that mount the volume; the refusal without the flag
names them, and the explicit confirmation is what allows the overwrite while
they run. Operators should still stop the workload first so nothing writes
during the extraction. A restore also refuses when the sidecar's volume name is
no longer attributed to the service, so a name reused by another service is
never overwritten.

Downloads travel through the JSON procedures as base64, and are refused above
64 MiB rather than buffering an unbounded file. An encrypted archive is decrypted
in the runtime before the reply; a missing or wrong key is a refusal, never a
ciphertext download presented as a backup. When the local archive is gone, the
runtime fetches the object from the configured off-host destination instead
(see "Off-host backup destination" below); it never invents an archive.

### Restore drills

A manual drill restores one archive into a generated scratch volume
(`deployer-volume-restore-drill-<token>`) through the same decrypt-and-extract
path, verifies the gzip/tar stream and counts the extracted files, then removes
the scratch archive and target volumes. The service volume is never mounted, so
the drill cannot write live data. The result (status, start/finish, duration,
scratch name, file count and a safe message) is appended to the backup's
sidecar `drills` array (last 20) and its `lastDrill` field. Drills are manual;
an interval scheduler is the documented follow-up, not part of this change.

### Retention

After every successful backup the runtime keeps the newest
`VOLUME_BACKUP_KEEP` completed backups of THAT SERVICE VOLUME (default 7,
minimum 1, maximum 100) and prunes the rest. Retention is per volume, not per
service: backing up volume A never decides volume B's history. The newest
completed backup is never pruned, even if the configured count is lower, and
the archive just created is always the newest. `creating` (in-flight) and
`failed` rows are ignored: retention neither counts nor deletes them.

| Variable             | Default | Purpose                                               |
| -------------------- | ------- | ----------------------------------------------------- |
| `VOLUME_BACKUP_KEEP` | `7`     | Completed backups retained per service volume (1–100) |

Pruning removes the local archive and sidecar and, best effort, the archive and
sidecar at every configured destination. A prune failure is logged and recorded
in the last-prune result; it never fails the backup that triggered it and never
deletes the archive just created. The result (keep count, completed rows
considered, pruned ids/count, ids skipped for cross-copy safety and a safe
error) is stored in a small local `retention-<serviceId>.json` sidecar and
returned by the backups procedure as `retentionKeep` and `lastPrune`; the
Runtime tab's Persistent volumes panel shows it.

Cross-copy safety matches platform database retention: if a completed row's
local archive is already gone but a primary and/or secondary copy still exists,
that id is removed from the prune plan. The remote copy is the only remaining
copy, and automatic retention must not silently make it disappear; only an
explicit operator delete does. Remote-only rows discovered in S3 are never part
of the automatic pass for the same reason.

Manual deletion is unchanged: it removes the local archive and sidecar and the
archive and sidecar at each configured destination; the delete succeeds locally
even if a remote delete fails, and the failure is logged. A restore from a
destination materialises the verified archive in the local backup volume first.

### API surface

The runtime serves `serviceVolumeContract` (list volumes, list backups, create,
download, restore, delete, copy to destination, restore drill); each procedure
checks project read or write access against the stored service. The BFF exposes
the screen-shaped procedures `serviceRuntime.volumes`, `backups`, `createBackup`,
`downloadBackup`, `restoreBackup`, `deleteBackup`, `copyBackup` and
`drillBackup`, forwarding the caller's credentials exactly like the existing
sleep/scale paths.

## Platform database backup and restore

The platform can back up its OWN global Postgres — not a tenant's managed
database. The Backup page (`/backups`) lists, creates, downloads, restores and
deletes snapshots of the database the runtime itself connects to. The runtime
resolves the target with the same precedence as `GlobalDatabaseModule`:

1. `MANAGED_GLOBAL_DB_URL` when the deployment owns the database, else the
   `MANAGED_GLOBAL_DB_HOST` / `PORT` / `USER` / `PASSWORD` / `NAME` parts;
2. otherwise the node config's persisted `database_url`.

If neither source names a database, the operation refuses with that gap. It
never falls back to `localhost` or to an unrelated service's URL. The database
password is passed to the one-shot container as `PGPASSWORD` in its environment;
it is never part of the command line, container name, labels, sidecar or error
message.

### Storage and format

Snapshots live in the dedicated Docker volume `deployer-db-backups`, mounted at
`/backups` in a one-shot `postgres:16-alpine` container. The archive is
`pg_dump --format=custom --compress=9`; the download filename ends in `.dump`.
Nothing is written into the database's own data volume.

The dump itself is produced in a generated scratch volume
(`deployer-db-backup-scratch-<token>`), never in the backup volume. The runtime
reads those bytes, encrypts them with AES-256-GCM when
`BACKUP_ENCRYPTION_KEY`/`BACKUP_ENCRYPTION_KDF_SECRET` is configured, and writes
only the ciphertext to `deployer-db-backups`. The scratch volume is removed in an
`ensuring` block. The recorded `sha256` is the SHA-256 of the bytes at rest —
ciphertext when encrypted, the dump itself for a legacy unencrypted backup.

Each archive has one JSON sidecar, `<id>.json`:

| Field        | Meaning                                                                                                                       |
| ------------ | ----------------------------------------------------------------------------------------------------------------------------- |
| `id`         | Generated UUID; the only id the API accepts                                                                                   |
| `createdAt`  | ISO instant the dump started                                                                                                  |
| `sizeBytes`  | Size of the archive at rest (ciphertext when encrypted)                                                                       |
| `database`   | Database name (never the host or credentials)                                                                                 |
| `format`     | Always `custom`                                                                                                               |
| `status`     | `creating`, `completed` or `failed`                                                                                           |
| `error`      | A bounded, password-redacted sentence, or null                                                                                |
| `sha256`     | SHA-256 of the archive at rest, lowercase hex                                                                                 |
| `encryption` | `status` (`encrypted`/`unencrypted`), algorithm, version, key/KDF version and the nonce/tag/plaintext checksum when encrypted |
| `lastDrill`  | The most recent restore-drill result, or null                                                                                 |
| `drills`     | Bounded drill history (newest first, 20 entries)                                                                              |
| `source`     | `local` (read from the volume) or `remote` (only S3 has it)                                                                   |
| `remote`     | Off-host state: `status`, destination, object key, uploadedAt, size, ETag, safe error                                         |

The one-shot container joins `PLATFORM_DB_BACKUP_NETWORK` (default
`deployer-platform`, compose; use `deployer-platform-overlay` where a standalone
container may attach to the attachable swarm overlay) so the configured host
resolves exactly as it does for the platform pool. A database reachable only on
the host's loopback is not reachable from a container; give the runtime a
container-reachable host (or a network that carries it) before relying on the
scheduled path. With no encryption key configured, archives stay plaintext and
are honestly marked `encryption.status: "unencrypted"`; a configured-but-invalid
key is a named refusal that stops the backup before it writes a plaintext
archive. A failed dump writes a `failed` sidecar with the safe error and removes
any partial archive, so the history explains a failure instead of hiding it.

Downloads travel through the JSON procedure as base64 and are refused above
64 MiB. When the local archive is gone but an off-host copy exists, download
and restore fall back to the object; a restore re-checks the archive's
SHA-256 before `pg_restore` starts.

### Restore

A restore is destructive. It runs:

```text
pg_restore --clean --if-exists --single-transaction --no-owner --no-privileges \
  --host <host> --port <port> --username <user> --dbname <database> /backups/<id>.dump
```

`--clean --if-exists` drops the objects present in the archive before recreating
them; `--single-transaction` rolls the whole restore back if any statement
fails instead of leaving a half-overwritten platform. The procedure requires
`confirm: true` in the body and refuses before resolving a connection or
starting a container without it. The refusal names the database that would be
overwritten and says the platform may be unusable until the restore finishes.
Before starting `pg_restore`, the runtime recomputes the archive's SHA-256 and
refuses a mismatch, a missing archive, or a completed sidecar with no recorded
checksum. For a remote-only backup it first fetches the object, verifies its
size and SHA-256 against the sidecar (and the upload metadata), writes it to the
local backup volume, and only then decrypts/restores. An encrypted archive is
decrypted in the runtime and staged into a generated scratch volume; the
`pg_restore` container mounts that scratch read-only, so plaintext never touches
the backup volume. A sidecar that says `encrypted` with no usable key (absent,
wrong, or a different KDF/key version) is refused before any restore container
starts. The scheduler never calls restore; there is no automatic overwrite.

### Restore drills

`POST /backups/:backupId/drill` restores the archive into a generated scratch
database `deployer_restore_drill_<token>` on the same Postgres server. Admin
commands (`createdb`, `dropdb`) use the `postgres` maintenance database and the
restore/verify commands name only the scratch database, so the live platform
database is never opened. The drill runs `pg_restore --exit-on-error`, reads a
public-schema table count, and always attempts `dropdb --force --if-exists` plus
scratch-volume removal. Success and failure both append a result to the sidecar
(`lastDrill` and `drills`) so the console can show the last outcome. A drill is
manual and non-destructive; it never requires `confirm`. An optional interval
scheduler is a documented follow-up, not part of this change.

### Retention and schedule

After every successful dump the runtime keeps the newest
`PLATFORM_DB_BACKUP_KEEP` completed backups (default 7, minimum 1). The newest
completed backup is never pruned, even if the configured count is lower. Failed
sidecars are removed by retention; an in-flight `creating` sidecar is left
alone. When a destination is configured, retention also deletes the archive and
sidecar of every pruned id from each configured destination. A local archive is
never pruned while its remote copy is the only remaining copy: such a row and
its remote copy are kept for an explicit operator decision. A primary-only
install keeps the original remote-only retention pass; with a secondary (or a
partial secondary) present, remote-only rows are left alone rather than pruned.
A retention failure is logged and never turns a successful backup into a
failure.

`PLATFORM_DB_BACKUP_INTERVAL_SECONDS` (default 0, disabled) runs the same dump on
an interval. A failed tick is logged and the next interval still runs; the
platform never blocks on a backup. Manual create/list/delete and the optional
interval are sufficient for now; a cron expression (for example a nightly
02:00 dump) is the documented follow-up when operators ask for calendar-aligned
runs rather than a fixed interval. With `PLATFORM_DB_BACKUP_DRILL_AFTER=true`,
each completed scheduled backup is also restored into a generated scratch
database, sanity-checked and dropped; a failed drill is logged and never
deletes the backup or touches the live database.

### Environment

| Variable                               | Default             | Purpose                                                             |
| -------------------------------------- | ------------------- | ------------------------------------------------------------------- |
| `PLATFORM_DB_BACKUP_NETWORK`           | `deployer-platform` | Docker network for the one-shot container                           |
| `PLATFORM_DB_BACKUP_KEEP`              | `7`                 | Completed backups retained (minimum 1)                              |
| `PLATFORM_DB_BACKUP_INTERVAL_SECONDS`  | `0`                 | Automatic cadence; `0` disables it                                  |
| `PLATFORM_DB_BACKUP_DRILL_AFTER`       | false               | Drill each completed scheduled backup into a scratch database       |
| `BACKUP_ENCRYPTION_KEY`                | unset               | 32-byte key as 64 hex chars or base64; enables AES-256-GCM          |
| `BACKUP_ENCRYPTION_KDF_SECRET`         | unset               | Passphrase (≥32 chars) derived with HKDF-SHA256 into the same key   |
| `BACKUP_ENCRYPTION_KEYS`               | unset               | Versioned keyring: `v1:<key>,v2:<key>` (comma or newline separated) |
| `BACKUP_ENCRYPTION_ACTIVE_KEY_VERSION` | highest in the ring | Version new archives use; must exist in `BACKUP_ENCRYPTION_KEYS`    |

Use **either** the single-key form (`BACKUP_ENCRYPTION_KEY` or
`BACKUP_ENCRYPTION_KDF_SECRET`) **or** the keyring (`BACKUP_ENCRYPTION_KEYS`,
optionally with an explicit active version). Mixing them is a named
misconfiguration. Neither form set means "local backups, unencrypted" (every
sidecar says so). Some value that is present but invalid, a duplicate version,
an unknown active version, or both single-key sources set is a named
misconfiguration: new backups refuse and existing encrypted backups cannot be
read until it is fixed.

The KDF secret may be an existing platform secret (for example the value of
`AUTH_SECRET`) copied into `BACKUP_ENCRYPTION_KDF_SECRET`; keep that value
stable for as long as its archives must be readable. The key is never stored in
a sidecar, a container environment, an argv or an error sentence.

**Rotation without re-encryption:** add the new key as a higher version and
leave the old version in the ring. New archives use the active (highest by
default) version; every older archive still decrypts because its sidecar's
`keyVersion` selects the matching key. Once no archive with the old version
remains, remove the old entry. The runtime does not re-encrypt old local or
S3 archives in place yet; if an old version must be retired while its archives
still exist, decrypt/download and restore them first. The status surface shows
the active version and every version the runtime can read.

The database credentials are NOT separate variables: they are the same
`MANAGED_GLOBAL_DB_*` block (or node `database_url`) the platform already uses.
If the platform has no safe way to identify that connection, a backup is
refused rather than run against a guessed target.

### Access and API surface

Creating, listing, downloading, restoring and deleting are platform
administrator/operator operations (`superAdmin`, `admin` or `operator`). The BFF
requires a session and the existing platform-role gate; the runtime re-checks
the role before every operation. A broader capability such as `audit:read` is
not sufficient: these are destructive platform operations.

The runtime serves `platformDbBackupContract` at `/backups`; the BFF exposes the
screen-shaped `backups.list/create/download/restore/delete/copy/drill`
procedures and the `/backups` console page. `drill` is the manual,
non-destructive restore check described above. The scheduler calls the same dump
path without a caller role.

## Off-host backup destination (S3-compatible)

The archive volumes live on the node that holds the platform database / service
volumes, so they are not off-host by themselves. Both backup families can copy
completed archives to a **primary** S3-compatible destination and, optionally, an
independent **secondary** replica. Each destination is configured entirely from
the environment; no credential is stored in the database, a sidecar or an API
response.

### Configuration

| Variable                      | Required | Purpose                                                        |
| ----------------------------- | -------- | -------------------------------------------------------------- |
| `BACKUP_S3_ENDPOINT`          | yes      | `https://…` or `http://…`; MinIO/R2/B2 are first-class         |
| `BACKUP_S3_REGION`            | yes      | SigV4 region (e.g. `us-east-1`)                                |
| `BACKUP_S3_BUCKET`            | yes      | Bucket name                                                    |
| `BACKUP_S3_ACCESS_KEY_ID`     | yes      | Static access key                                              |
| `BACKUP_S3_SECRET_ACCESS_KEY` | yes      | Static secret key                                              |
| `BACKUP_S3_SESSION_TOKEN`     | no       | Temporary credential token                                     |
| `BACKUP_S3_PREFIX`            | no       | Key prefix (default `deployer-backups`); no leading slash      |
| `BACKUP_S3_FORCE_PATH_STYLE`  | no       | `true` for MinIO and most non-AWS stores; default virtual-host |

The secondary block is the same shape with a `SECONDARY` infix:

| Variable                                | Required | Purpose                                     |
| --------------------------------------- | -------- | ------------------------------------------- |
| `BACKUP_S3_SECONDARY_ENDPOINT`          | yes*     | Replica endpoint                            |
| `BACKUP_S3_SECONDARY_REGION`            | yes*     | Replica SigV4 region                        |
| `BACKUP_S3_SECONDARY_BUCKET`            | yes*     | Replica bucket                              |
| `BACKUP_S3_SECONDARY_ACCESS_KEY_ID`     | yes*     | Replica access key                          |
| `BACKUP_S3_SECONDARY_SECRET_ACCESS_KEY` | yes*     | Replica secret key                          |
| `BACKUP_S3_SECONDARY_SESSION_TOKEN`     | no       | Replica temporary credential token          |
| `BACKUP_S3_SECONDARY_PREFIX`            | no       | Replica prefix (default `deployer-backups`) |
| `BACKUP_S3_SECONDARY_FORCE_PATH_STYLE`  | no       | Replica path-style addressing               |

\* Required once any secondary variable is set.

None of the `BACKUP_S3_*` variables set means "local only". If SOME primary
variables are set but a required one is missing or invalid, the API reports an
explicit primary misconfiguration naming the missing variable(s), and local
backups continue. The secondary is resolved independently: **empty secondary is
not configured**, and a partial/invalid secondary is a named misconfiguration
that never disables the primary. The runtime never half-uploads and never logs a
credential. If a secondary points at the same bucket as the primary, give the
two blocks distinct prefixes.

### Object layout and verification

```text
<prefix>/platform-db/<backupId>.dump
<prefix>/platform-db/<backupId>.json
<prefix>/volumes/<serviceId>/<backupId>.tar.gz
<prefix>/volumes/<serviceId>/<backupId>.json
```

The same relative object layout is written under each configured destination's
own prefix. The client implements PUT/GET/HEAD/DELETE and ListObjectsV2 with
SigV4 (`@deployer/capabilities`); it does not use an AWS SDK. Every archive is
uploaded with an `x-amz-meta-sha256` value. After each PUT the runtime performs a
HEAD against that destination and compares the byte count AND the checksum:

- both match → that copy's status is `ok` (verified);
- the destination accepted the object but cannot prove either value →
  `unverified`;
- the request failed → `failed` with a bounded, safe reason.

`unverified` is deliberately not `ok`. Uploads are best-effort and the two
destinations are independent: a completed archive is uploaded to each configured
destination, and a failure of either copy never deletes the local archive, never
rolls back the other copy, and never fails the backup. The sidecar records both
copy states (`remote` for the primary, `secondary` for the replica) with the
object key, ETag, size, upload time and a safe error. A destination copy is
considered present when its state is `ok` or `unverified`.

The dashboard's "Copy missing copy" action fills only the absent/failed copy; an
archive already present at a destination is not uploaded again. With no secondary
configured this is the original primary-only copy action.

### Restore from the destination

When the local sidecar exists but the archive is gone, download and restore use
the remote object. The fallback order is **local, then primary, then secondary**.
Every remote object is verified (size and recorded SHA-256) before it is used; a
corrupt copy is skipped only when another copy verifies, and a restore with no
verified copy is refused. A verified secondary archive is materialised into the
local backup volume through a one-shot container, decrypted when the sidecar says
`encrypted`, then goes through the normal local checksum check before
`pg_restore`/`tar xzf`. Listing keeps local sidecars authoritative and merges
remote-only sidecars from both destinations, labelling the source
(`sourceDestination: primary|secondary`). Download/restore results report which
copy supplied the bytes (`source: local|primary|secondary`).

### Retention and copy safety

Retention keeps the newest `keep` completed local backups as before, and with a
secondary configured it reports cross-copy counts (local-only, primary-only,
secondary-only, both destinations) in the list payload. Automatic retention
never prunes an id whose local archive is already gone while a remote copy is the
only remaining copy: that remote copy is preserved and can still be restored or
explicitly deleted. Remote-only pruning continues to work unchanged for a
primary-only install; once a secondary (or a partial secondary) exists,
remote-only rows are left for explicit operator action rather than being pruned
by the local retention pass.

### Encryption at rest

Archives are encrypted with AES-256-GCM in the runtime BEFORE they are written
to the local backup volume or uploaded. The format is version 1; the sidecar
stores the algorithm, format version, key version (and KDF version when the key
was derived), a fresh 12-byte nonce, the 16-byte authentication tag and the
plaintext size/SHA-256. The key itself is never in the sidecar. The S3 object is
the exact ciphertext stored locally, so `x-amz-meta-sha256` continues to verify
the bytes the destination holds. Server-side encryption (`SSE-S3`, `SSE-KMS` or
the provider's equivalent) is still worth enabling as a second layer, but it is
no longer the only at-rest control.

Three states are honest and distinct:

- **unencrypted** — no key was configured when the archive was created. It stays
  listable/restorable/downloadable, and its sidecar says so.
- **encrypted** — the sidecar has the nonce/tag/version. Download and restore
  decrypt in the runtime (or a bounded scratch volume for `pg_restore`) and never
  write plaintext into the backup volume.
- **misconfigured** — key variables are present but invalid, or both key sources
  are set. New backups refuse before dumping; encrypted archives refuse to
  restore/download with a safe error naming the variable, never with a guessed
  plaintext.

Wrong or missing keys fail the GCM authentication and are reported as a refusal.
Do not treat an unverified upload as a disaster-recovery copy; download it
through the console (or restore/drill it once) and keep another copy outside the
node when the data matters.

## Data-safety policies around the release phase

Two optional service settings extend DEPLOY-054; both are resolved into
`lifecycleCommands` at trigger time and therefore sealed with the plan:

- `preDeploySnapshot` takes one managed-database backup of the service's own
  database (the `managed_databases.service_id` row) before the pre-deploy
  command runs. A service with no managed database, or a backup that fails, aborts
  the attempt before routes are synced; the previous version keeps serving.
- `requirePreDeployMigration` refuses an attempt that configures no pre-deploy
  command. It is decided before the snapshot and before routing, so an
  unmigrated release cannot reach traffic.

The deployment metadata records `preDeploySnapshot` (database id, execution id,
checksum and the `databases.backupDrill` restore pointer) and, before routing, a
`rollbackPlan` whose `restoreStrategy` is
`restore-pre-deploy-snapshot-then-redeploy` when a migration ran, otherwise
`redeploy-previous-image`. A failed snapshot is recorded too — the pointer says
what the attempt produced, while the abort reason names why it failed.

The runtime drills managed-database artifacts on demand
(`databases.backupDrill`) and on a six-hourly sweep that re-drills each
database's newest artifact once a day. The drill verifies the recorded SHA-256,
decrypts, restores into a generated scratch database on the same task, probes
table/row counts and drops the scratch database. Results are stored on the
execution row and surfaced by the `/databases` backups tab.
