# 20c — Restrictive settings: the 25 selectors that should be structured editors

**Status:** design, grounded in the code as of 2026-11-29. Builds on
[20](./20-service-settings-model.md) (registry, DSL, compile),
[20a](./20a-settings-inventory.md) (what exists today) and
[20b](./20b-settings-ux.md) (the form).

**Problem.** The registry seed
(`packages/contracts/entities/src/entities/settings/specs.ts`, 15 keys) exposes
the *coarse* half of each decision and hides the part the runtime actually needs:
`runtime.restartPolicy` is three values while the engine takes a condition, a
retry cap and a delay; `runtime.health.enabled` is a boolean while the probe is a
union of an HTTP request and a shell command plus a gate that retries on its own
clock; `runtime.volumes` and `runtime.ports` are lists the registry cannot
express at all. An operator therefore reads a form that is narrower than the
plan, and every missing sub-field is silently decided by a hardcoded runner
constant.

**Scope.** For each setting: what the registry says today, what the runtime
*accepts* (file + symbol), the complete proposed shape, the cross-field rules,
which runners/builders honour it, how the current column migrates, and the
impact severity the change must produce. Then the three DSL gaps this exposes,
the migration table, and the acceptance scenarios for the first five.

**Out of scope, by pointer.** Domain mappings, `service_ports`/`service_bindings`
exposure, variables/secrets, middleware and preview topology stay aggregates
(20a §5 and §20.6.2). This document only covers values a *service* row can carry.

---

## 0. Vocabulary and the entry template

| Term | Meaning here |
|---|---|
| **Group** | A dot-prefix shared by several keys (`runtime.restart.*`). No new schema field: `section` + `order` + the prefix already render as one block, the way `runtime.health.*` renders today. |
| **Acceptor** | The function that reads the value on the deploy path. A key without one is `consumer: 'none'` and is refused on write (`packages/capabilities/src/validate/validate.ts:198-208`). |
| **Severity** | One of `noop \| scale \| rollout \| recreate \| route \| release \| approval \| destructive` (`packages/capabilities/src/impact.ts:8-16`). Derived from the artifact diff, never tabulated (`artifacts.ts:76-207`). |
| **Blocked** | Not a severity. A key the write path refuses, listed in `ImpactReport.blocked` (`impact.ts:31-42`). |

Every entry below carries the same seven facts (labels shorten for the small ones).
Line numbers are the ones read while writing this document; symbols stay correct if
the lines move.

Three facts about the current pipeline constrain every entry, so they are stated
once:
1. **The write target and the deploy input are different things.** A settings
   patch lands in `service_settings` (key/value per service and env-kind) through
   `apps/api/tier/project/src/modules/service/repositories/service-settings.repository.ts#apply`.
   The deploy path never reads that table: `resolveDeploymentRequest` builds the
   plan from the legacy `services.*` columns
   (`apps/api/tier/runtime/src/modules/deployment/services/deployment-request-resolution/deployment-request-resolution.ts`).
   The bridge exists only for the impact preview
   (`apps/api/tier/runtime/src/modules/deployment/services/settings-to-service-config/settings-to-service-config.ts`).
   **Consequence:** a structured editor is not "done" when the form saves. It is
   done when `applySettingsToSavedService` (or the resolver, after the compiler
   moves into the runtime) carries every new field into the structure the runner
   reads. An entry that saves but does not compile changes
   `hashDeployableConfig` (`deployment-request-resolution.ts:876`) and produces a
   `rollout` item for a workload that did not change — a lying preview.
2. **Defaults are applied without visibility.** `layersOf` copies every
   `spec.default` into the `default` layer before any condition is evaluated
   (`service-settings.service.ts:150-157`). A variant's default therefore leaks
   into the resolved map while its variant is inactive. §5.2 fixes this; until
   then a variant child must not declare a `default`.
3. **`defaultFrom` reads a key with a lower `order` only.** `registry.ts:52-60`
   refuses the reverse. So a group that takes its default from another group must
   be ordered after it: `runtime.ports` before `runtime.health`, `runtime.stop`
   before `runtime.update`. Getting this backwards is a registry error, not a
   silent fallback.

---

## 1. P0 — settings that are wrong or lossy today

### C1. `runtime.restart` — restart policy · P0

**Today.** `runtime.restartPolicy` is a select `none | on-failure | any`
(`specs.ts:134-163`, default `on-failure`) and `runtime.restartMaxAttempts` is a
number, shown only when the condition is `on-failure` (`specs.ts:164-178`). A
`restart-attempts` check refuses attempts on any other condition. `delaySeconds`
exists in the stored shape and has no control at all.

**Runtime accepts.** Resolved at `deployment-request-resolution.ts:656` and
mapped to `runtimeRunnerOptions` at `:472-478`
(`restartPolicy`, `restartMaxAttempts`, `restartDelaySeconds`), validated by
`runtime-runner-options.schema.ts:45-47`.
- Docker: `docker-runtime-runner.service.ts:440-451` — `none` → `no`,
  `on-failure` → `on-failure` with `MaximumRetryCount = maxAttempts ?? 0`,
  **anything else → `unless-stopped`**. A delay is ignored.
- Swarm: `swarm-runtime-runner.service.ts:769-777` — `condition` defaults to
  `any`, `maxAttempts` passed through, `delaySeconds` converted to `delayMs`.
  `any` means *always*, which survives a daemon restart unlike docker's
  `unless-stopped`.

**Shape.**

```ts
// runtime.restart
condition:        'none' | 'on-failure' | 'any'   // default 'on-failure'
maxAttempts:      number   int 1..1000            // NO default: absent = the runner's cap-free behaviour
delaySeconds:     number   0..3600, step 1        // default 0; swarm only
backoffExponent:  number   1..4, step 1           // default 1; reserved, see note
windowSeconds:    number   0..86400               // default 0 = no window; reserved, see note
```

**Rules.**
- `maxAttempts` — `appliesWhen: { op: 'eq', key: 'runtime.restart.condition', value: 'on-failure' }`; keep the existing `restart-attempts` check for the write path.
- `maxAttempts` must **not** get a default. Docker maps absent to
  `MaximumRetryCount: 0`, which the engine reads as *unbounded*
  (`docker-runtime-runner.service.ts:443-448`), and swarm omits `maxAttempts`
  entirely (`:769-777`). A default of 5 would start capping crash loops that
  never were capped — a behaviour change disguised as a form default.
- `delaySeconds` — `supports: { runner: ['swarm'] }`. Docker cannot express it; the row stays visible with the reason "Only on runner swarm" (`spec.ts:145-176`, `20b §3`).
- `condition = 'any'` must produce a **notice** in the impact report, because docker's translation is `unless-stopped` and swarm's is `always`: the same saved value has two lifetimes.
- `backoffExponent` and `windowSeconds` have **no acceptor** (docker `RestartPolicy` has neither; swarm's `RestartPolicy` has only `delayMs`). Do not ship them as editable — ship them as `consumer: 'none'` rows or leave them out. Listed here so the shape is not re-invented later.

**Supports.** docker, swarm. Not expressible on `docker_compose` (`compose` /
`orchestrator` runners): the compose realizer maps compose-file fields
(`swarm-compose-realizer.service.ts:375,578-619`), not runner options.

**Migration.** `services.restart_policy` (jsonb
`{condition, maxAttempts, delaySeconds}`, `packages/schema/src/global/project/deployment.ts:240-242`)
→ three keys, one-to-one; `condition` maps unchanged (`none`/`on-failure`/`any`
is already the stored vocabulary). The dashboard vocabulary
`always | on-failure | never` (`apps/dashboard/src/domains/service-config/model.ts:47`)
maps `always→any`, `never→none`. Delete nothing until the compiler writes the
column back.

**Impact.** `primary: rollout` (a task template change), `recreate` on the docker
runner (`artifacts.ts:85`). Changing only `condition` from `on-failure` to `any`
with the same retry cap still re-creates tasks — say so.

---

### C2. `runtime.update` — update/rollout strategy · P0

**Today.** Browser-only. `RuntimeConfig.update` is
`{strategy: 'rolling' | 'recreate', maxSurge, maxUnavailable,
rollbackOnFailedHealth}` (`model.ts:86-91`), rendered at
`apps/dashboard/src/app/(app)/services/[serviceId]/runtime/_components/runtime-view.tsx:396-455`,
saved by nothing (`specs.ts` has no such key). The registry has no key for the
stored `builderConfig.strategy` either; it is `pending` in the parity table
(`service-config-parity.ts:173-176`).

**Runtime accepts.** Swarm hardcodes the whole update policy
(`swarm-runtime-runner.service.ts:743-747`):

```ts
updateConfig: { parallelism: 1, delayMs: 0, order: 'start-first', failureAction: 'rollback' }
```

The strategy *name* reaches the state machine only
(`deployment.service.ts:5930-5951` → `effective.deployment.strategy`, produced by
`apps/api/shared/src/core/modules/configuration/services/runtime-configuration-accessor/runtime-configuration-accessor.service.ts:145-149`).
Docker has no update config: it stops the old container and creates a new one
(`artifacts.ts:85`).

**Shape.** One select plus per-variant children (this entry is the worked example
for gap §5.2):

```ts
// runtime.update.strategy — select
'rolling' | 'recreate'                                    // default 'rolling'
// variant 'rolling'
parallelism:       number int 1..100                      // default 1  → updateConfig.parallelism
delaySeconds:      number 0..3600                         // default 0  → delayMs
order:             'start-first' | 'stop-first'            // default 'start-first'
failureAction:     'pause' | 'continue' | 'rollback'       // default 'rollback'
monitorSeconds:    number 0..3600                          // default 0  → monitor
maxFailureRatio:   number 0..1, step 0.05                  // default 0  → maxFailureRatio
// variant 'recreate'
stopTimeoutSeconds: number 0..600                          // defaultFrom runtime.stop.gracePeriodSeconds
```

**Rules.**
- `rolling` children — `appliesWhen: { op: 'eq', key: 'runtime.update.strategy', value: 'rolling' }`.
- `maxSurge + maxUnavailable` has no docker/swarm equivalent: `parallelism` *is*
  surge. The browser rule (`model.ts:237-244`) must be re-expressed as
  `parallelism >= 1`, not ported.
- `failureAction = 'rollback'` **requires** a successful target:
  `requires-key: { op: 'requires-key', key: 'release.retention.maxSuccessfulDeployments', when: { op: 'eq', key: 'runtime.update.failureAction', value: 'rollback' } }`
  and a check that the value is ≥ 1 — rolling back needs a release to roll back
  to (`deployment.service.ts:3033-3052`).
- `blue_green` / `canary` are **not offered**. No runner realises two live
  services or a traffic split; `configurationStrategySchema` accepts
  `blue_green` (`apps/api/shared/src/core/modules/configuration/schemas/runtime-configuration.schema.ts:29-33`)
  and the environment rules accept `blue-green`
  (`20a` §6 `deploy.strategy.environment`) — three spellings, one of which no
  executor reads. Offer two options and name the reason in the hint until an
  executor exists.

**Supports.** `rolling` children: swarm only. `recreate`: every runner (it is what
docker and compose already do). `supports: { runner: ['swarm'] }` on the rolling
children, none on the strategy itself.

**Migration.** `builderConfig.strategy`
(`rolling | recreate | blue-green | canary`, default `rolling`) → the select;
`environments.rules.deploymentStrategy` and `projects.settings.deploymentStrategy`
become **lower layers** of the same key, not copies (they already flow through
`configuration-resolver.service.ts:713`). The value mapping is
`blue-green→blue_green` on the way in and back out; that rename belongs in one
`migrate.ts` branch, not in the runner.

**Impact.** `primary: rollout`; `recreate` on docker. Changing only `parallelism`
or `delayMs` is a `rollout` with the sentence "tasks are replaced more slowly",
never `noop` (the sealed manifest differs).

---

### C3. `runtime.rollback` — automatic rollback · P0

**Today.** Nothing. The browser toggle `update.rollbackOnFailedHealth`
(`model.ts:90`) is never saved. `environments.deploymentConfig.rollbackEnabled`
is dead (`20a` §6). Manual rollback exists and is manifest-driven
(`deployment.service.ts:3002-3160`).

**Runtime accepts.** Two mechanisms, neither configurable:
- Swarm's `failureAction: 'rollback'` during an **update** only
  (`swarm-runtime-runner.service.ts:747`) — a fresh create gets no automatic
  rollback.
- The readiness gate fails the deployment and stops
  (`deployment-execution-workflow.service.ts:1983-2010`); it never calls the
  rollback path.

**Shape.**

```ts
// runtime.rollback
onFailedHealth:    boolean              // default true   → new call site (see below)
onDeployTimeout:   boolean              // default false  → same call site, timeout branch
maxAttempts:       number int 1..5      // default 1
requireRetainedImage: boolean           // default true → refuses when the target image was pruned
```

**Rules.**
- `onFailedHealth` / `onDeployTimeout` — a check that fails when either is on and
  `release.retention.maxImages = 0`: the rollback target's image would already be
  pruned, which `deployment.service.ts:3042-3052` refuses at trigger time. Catch
  it at Save instead.
- `maxAttempts > 1` requires `onFailedHealth` (`variant`-level, see §5.1): a
  retry loop with no trigger is meaningless.
- `requireRetainedImage = false` is refused: rolling back to a pruned image is
  the exact lie DEPLOY-074 removed.

**Supports.** Every runner for the *platform* rollback (it re-queues a manifest);
`onFailedHealth` additionally requires a health probe (`runtime.health.kind !=
'none'`). Builders: all.

**Acceptor to add.** One branch in the workflow after the gate reports failure
(`deployment-execution-workflow.service.ts:1818-1850`), calling the existing
`rollbackDeployment(from, lastSuccessful)` (`deployment.service.ts:3002`), and one
`deployments.rollback_attempt` counter. Until that lands the key is
`consumer: 'none'` and the write is refused — do **not** ship a toggle that
nothing reads, which is the current state of `rollbackOnFailedHealth`.

**Migration.** `environments.deploymentConfig.rollbackEnabled` (dead) → this
group. Nothing else.

**Impact.** `primary: rollout` (a new deployment row is created), plus
`approval` when the environment is production
(`artifacts.ts:210-220`).

---

### C4. `runtime.health.probe` — probe kind and HTTP request · P0

**Today.** `runtime.health.enabled` (boolean, `specs.ts:204-214`) binds to
`healthcheck.enabled` — **no reader**. `runtime.health.path` is a text
(`:193-203`). `method`, `scheme`, `host`, `port`, `expectedStatus`,
`expectedText`, `command` have columns, defaults and no control (`20a` §4).

**Runtime accepts.** `resolveDeploymentRequest` copies all eleven probe fields
into `effectiveConfig.healthCheck` (`deployment-request-resolution.ts:564-578`);
the workflow turns them back into a `ServiceHealthCheckConfig` with defaults
`path /health`, interval 30, timeout 10, retries 3, start period 0, host
`127.0.0.1` (`deployment-execution-workflow.service.ts:81-87,2040-2101`).
`resolveWorkloadHealthcheck` (`runners/base/service-healthcheck/service-healthcheck.ts:56-110`) then:
- returns `null` — **no probe at all** — when `port === null` **and** `command` is
  empty;
- `command` non-empty ⇒ `['CMD-SHELL', command]`, HTTP fields ignored;
- `method !== 'GET' || expectedStatus !== null || expectedText !== null` ⇒ a
  `curl` probe (needs `curl` in the image);
- otherwise `wget --spider`.
`expectedStatus` is a **single** code; the UI accepts `200-299` and the server
drops it (`20a` §4 `health.expectedStatus`).

**Shape.**

```ts
// runtime.health.kind — the discriminant (replaces runtime.health.enabled)
'none' | 'http' | 'command'                        // default 'http'
// variant 'http'
path:            string  startsWith '/'   // default '/health'
port:            number  int 1..65535     // defaultFrom runtime.ports.primary (so runtime.ports is ordered first)
method:          'GET' | 'HEAD' | 'POST'  // default 'GET'
scheme:          'http' | 'https'         // default 'http'
host:            string                   // default '127.0.0.1'
expectedStatus:  number  int 100..599 nullable  // default null = any 2xx
expectedText:    string  nullable                // default null
// variant 'command'
command:         string  max 4096, no control chars  // default ''
```

**Rules.**
- Every `http` child — `appliesWhen: { op: 'eq', key: 'runtime.health.kind', value: 'http' }`; `command` — `... value: 'command'`.
- `port` is required for an `http` probe: the probe silently disappears when
  `port` is null and no command is set (`service-healthcheck.ts:62-65`). Rule:
  `{ op: 'requires-all', keys: ['runtime.health.port'], when: { op: 'eq', key: 'runtime.health.kind', value: 'http' } }`
  (§5.1) — or `defaultFrom: runtime.ports.primary` so it is never null.
- `expectedStatus = null` means any 2xx; a **range** must be a second field
  (`expectedStatusRange: { from, to }`) or it stays a single code. Do not encode a
  range in a string: the probe builds `[ "$code" = '…' ]`
  (`service-healthcheck.ts:48-56`).
- `method != 'GET'` or `expectedText` set ⇒ the hint must say the image needs
  `curl` and `grep`; a distroless image needs `kind = 'command'`.
- `kind = 'none'` must compile to `path: null, port: null, command: null`;
  `healthCheckPathOf` then reports no endpoint path
  (`service-healthcheck.ts:105-122`).

**Supports.** docker, swarm (`docker-runtime-runner.service.ts:345-360`,
`swarm-runtime-runner.service.ts:523-548`). The compose realizer renders the
compose file's own `healthcheck`; a `command` probe is the only portable form.

**Migration.** `services.health_check_*` (12 columns,
`deployment.ts:211-229`):
`enabled` has no column — derive `kind` from `health_check_command` (non-empty ⇒
`command`) else `path !== null` (⇒ `http`) else `none`;
`health_check_path → runtime.health.path`; `method/scheme/host/port/
expected_status/expected_text/command` one-to-one.
`healthCheckPort` stays nullable and falls back to the service port
(`deployment-execution-workflow.service.ts:2058-2061`).

**Impact.** `primary: rollout` (`container.healthcheck`,
`artifacts.ts:135-155`). Removing a probe entirely (`kind: none`) is not
`destructive` — the workload does not lose data — but it must carry a
`confirmation` notice: the gate degrades to "process is running".

---

### C5. `runtime.health.timing` — probe cadence · P0

**Today.** `intervalSeconds` (default 30) and `timeoutSeconds` (default **5**)
with a `compare` check that the timeout is shorter than the interval
(`specs.ts:215-252`). `retries` and `startPeriodSeconds` are columns with
controls only in the legacy alerts panel (`apps/dashboard/src/domains/alerts/hooks.ts:243-262`, retired).

**Runtime accepts.** `intervalSeconds`, `timeoutSeconds`, `retries`,
`startPeriodSeconds` with defaults 30 / **10** / 3 / 0
(`deployment-execution-workflow.service.ts:81-87`), turned into
`Interval/Timeout/Retries/StartPeriod` in nanoseconds by docker
(`docker-runtime-runner.service.ts:350-360`) and milliseconds by swarm
(`swarm-runtime-runner.service.ts:530-540`).

**Shape.**

```ts
// runtime.health (timing)
intervalSeconds:     number int 1..3600    // default 30
timeoutSeconds:      number int 1..300     // default 10  (align with the executor, not the seed's 5)
retries:             number int 1..100     // default 3
startPeriodSeconds:  number int 0..3600    // default 0
```

**Rules.**
- `compare(timeoutSeconds, intervalSeconds, cmp: 'gte')` — already implemented (`specs.ts:235-251`).
- `retries` also sets the **gate** retry budget through
  `healthCheckMaxRetries` (`deployment-request-resolution.ts:482-484` →
  `deployment-execution-workflow.service.ts:1988-2005`). After C6 lands, this key
  stops feeding the gate; until then the row's hint must say "also the gate's
  retry budget".
- `startPeriodSeconds` must be ≥ `intervalSeconds` when it is non-zero: docker
  applies `StartPeriod` before the first probe, and `20a` notes the UI lets
  `timeout > interval` today.

**Supports.** docker, swarm; compose only via a `command` probe.

**Migration.** four columns, one-to-one. **Seed fix:** `specs.ts:232` declares
`default: 5` while the DB column, the workflow constant and the current UI all say
10 — pick 10 and delete the discrepancy in the same change.

**Impact.** `primary: rollout` (`container.healthcheck`). A timing-only change
must **not** be `noop`: the probe the gate polls changes.

---

### C6. `runtime.health.gate` — readiness gate retry budget · P0

**Today.** Nothing. The gate reuses the probe's `retries` and hardcodes a 2 s
interval and a 10-attempt ceiling (`deployment-execution-workflow.service.ts:1983-2010`).

**Runtime accepts.**
`healthCheckMaxRetries` and `healthCheckRetryIntervalMs` from
`runtimeRunnerOptions` (`runtime-runner-options.schema.ts:39-40`), read at
`deployment-execution-workflow.service.ts:1986-2005`. The wait also accounts for
`startPeriod + interval × (retries + 1) + timeout` (`:2010-2025`) — which is why a
long probe cadence silently stretches every deploy.

**Shape.**

```ts
// runtime.health.gate
maxRetries:          number int 1..100   // default 10   → healthCheckMaxRetries
retryIntervalSeconds: number int 1..60   // default 2    → healthCheckRetryIntervalMs
```

**Rules.**
- `maxRetries` — `disabledWhen: { op: 'eq', key: 'runtime.health.kind', value: 'none' }` (there is no gate without a probe).
- A check that `maxRetries × retryIntervalSeconds` does not exceed the deploy
  timeout — needs §5.1 (`requires-all` plus `compare` on a product, which does
  not exist; express it as two literal ceilings instead: ≤ 600 s total).
- Setting these two keys is what lets C5's `retries` go back to meaning *probe*
  retries only. Ship them together or not at all.

**Supports.** All runners that install a probe (docker, swarm). The gate itself
is runner-independent (`deployment-execution-workflow.service.ts`).

**Migration.** None — new keys, no column. Compile branch must write
`runtimeRunnerOptions.healthCheckMaxRetries/healthCheckRetryIntervalMs`; today
only `healthCheckRetries` reaches it (`deployment-request-resolution.ts:482`).

**Impact.** `primary: rollout` (nothing about the workload changes, but the
deployment's convergence window does). Mark it `rollout` with the sentence "the
readiness gate waits longer"; `noop` would hide a real change in timing.

---

### C7. `runtime.volumes` — mounts · P0

**Today.** Three incompatible representations, none of which the runner reads:
`builderConfig.volumeMounts: string[]` (`[srv:]path[:ro]`, recorded into
`effectiveConfig.volumes` at `deployment-request-resolution.ts:581`),
`builderConfig.volumes: ServiceVolume[]` (typed, read only by the project tier's
teardown), and a browser `VolumeConfig[] = {mountPath, sizeGiB, node}`
(`model.ts:66-72`) that is never saved.

**Runtime accepts.** **No mount list.** What actually mounts is one storage
binding resolved from `services.metadata.storage`
(`deployment.service.ts:1609-1621` → `storage-policy-resolver-registry.service.ts:21-56`),
materialised by docker (`materializeStorageBinding`,
`docker-runtime-runner.service.ts:428-467`) or by swarm as a service-keyed volume
(`swarm-runner.helpers.ts#buildStorageMounts`). `builderConfig.volumes` is `pending`
in the parity table (`service-config-parity.ts:184-190`) and shared with the
teardown path for preview volume names
(`packages/contracts/entities/src/entities/configuration/service-volume.schema.ts`).

**Shape.** A rows control, one row per mount:

```ts
// runtime.volumes[] — ordered, uniqueBy mountPath
mountPath:         string  startsWith '/'                 // required
type:              'volume' | 'bind' | 'nfs' | 's3'       // default 'volume'
name:              string                                 // volume name; required when type='volume'
source:            string                                 // host path / export / s3 uri; required when type != 'volume'
readOnly:          boolean                                // default false
shareWithPreviews: boolean                                // default false
```

**Rules.**
- `name` — required when `type = 'volume'`; `source` — required when
  `type ∈ {bind, nfs, s3}` (§5.1 conditional group; §5.3 for the bind host-path
  uniqueness).
- `mountPath` unique across rows and **not nested** inside another row's path:
  docker mounts both, the inner one shadows the outer (§5.3).
- `type` is not equally supported, and rows cannot read facts: `nfs` builds a
  docker volume with driver options (`docker-runner.helpers.ts:149-177`), `s3`
  has no branch at all, and swarm ignores the type and mounts a service-keyed
  volume instead (`swarm-runner.helpers.ts#buildStorageMounts`). With no
  row-level `supports` (a rows control cannot carry one), the honest encoder is:
  `s3` is a statically `disabled` option with the reason "no runner mounts an S3
  prefix"; `bind`/`nfs` carry `supports: { runner: ['docker'] }` on the *type*
  spec once §5.2's variant availability is available, and until then the row's
  hint says "on swarm this becomes a platform volume, not the host path".
- Changing `mountPath` on an existing row is `destructive` (data stays on the old
  path, `artifacts.ts:157-173`).
- `shareWithPreviews` at `type = 'bind'` must be refused: a preview would write
  into the stable host path (`service-volume.schema.ts`, `previewVolumeName`).

**Supports.** docker (`volume`, `bind`, `nfs`) and swarm (via the storage
binding, typed volumes only). The compose realizer reads the compose file's
`volumes:` block (`swarm-compose-realizer.service.ts:375`); a row cannot express
a compose top-level volume.

**Migration.** `builderConfig.volumeMounts` strings are parsed into rows
(`[source:]target[:ro]` — the parser exists as the legacy branch of
`ServiceVolumeInput`); `builderConfig.volumes` rows pass through unchanged;
`metadata.storage` becomes the default of the first row **only** when the list is
empty. The teardown path must switch to `runtime.volumes` in the same change or
deletion stops finding what it used to remove.

**Acceptor to add.** Replace `stringArrayField(builderConfig,'volumeMounts')` at
`deployment-request-resolution.ts:581` with a resolver that produces the storage
binding list, and let `buildStorageMounts`/`materializeStorageBinding` take it.
Until then: `consumer: 'none'`.

**Impact.** added mount → `rollout`/`recreate`; removed mount → `destructive` +
`confirmation` (already implemented for `mounts` in `artifacts.ts:165-173`).

---

### C8. `runtime.ports` — container ports and publications · P0

**Today.** Four homes: `services.port` (primary, `[DB]` 141),
`builderConfig.ports: number[]` (recorded as `effectiveConfig.ports`),
`services.portMappings: ServicePortMapping[]` (`{name?, containerPort, hostPort?,
protocol}`, `process.schema.ts:50-58`), plus the `service_ports` exposure
aggregate, which is a different concept and stays out of the registry.

**Runtime accepts.** `port = service.port ?? ports[0] ?? null`
(`deployment-request-resolution.ts:538`), `ports` and `portMappings` into
`effectiveConfig` (`:561-563`), `portMappings` into `runtimeRunnerOptions`
(`:486-488`). **No runner publishes them:** the only occurrence of
`portMappings` outside the resolver/repository is the parity table
(`service-config-parity.ts:87`); docker builds no `PortBindings`, swarm sets
`endpointPorts` from the health probe only
(`swarm-runtime-runner.service.ts:752-762`).

**Shape.**

```ts
// runtime.ports
primary:  number int 1..65535            // no default: absent = entries[0].containerPort at resolve time
entries:  ServicePortMapping[]           // rows: containerPort, hostPort?, protocol('tcp'|'udp'), name?
```

**Rules.**
- `primary` must be one of `entries[].containerPort` when `entries` is non-empty
  (§5.3 `member`).
- `entries[].containerPort` unique per `(protocol)`; `hostPort` unique across the
  service — composite uniqueness, §5.3.
- `hostPort` has to become a `HostConfig.PortBindings` entry on docker —
  **nothing builds one today** (`docker-runtime-runner.service.ts:436-467` has no
  bindings) — and on swarm it is meaningless: the ingress routes via the overlay
  VIP. The row's hint must say which one applies; the swarm case is a `supports`
  refusal, not a silent no-op.
- `primary` changing is `route`: the ingress target port follows
  (`route` severity, `artifacts.ts:182-196`).

**Supports.** `primary`: all runners. `entries`: docker (publication), compose
(compose `ports:`), swarm (container port only, no host binding).

**Migration.** `services.port → runtime.ports.primary`;
`builderConfig.ports[] → entries[].containerPort` (protocol tcp, no hostPort);
`services.portMappings → entries[]` unchanged. Keep the columns until the
publisher exists, otherwise the write is inert (§0.1).

**Impact.** `primary` change → `route`; new publication → `rollout`; a removed
publication → `route` + notice "the host port closes".

---

## 2. P1 — high value, consumer exists but is shallow

### C9. `runtime.replicas` — count and bounds · P1

**Today.** `runtime.replicas` number 0..100, default 1, `supports: { runner: ['swarm','docker'] }` (`specs.ts:81-93`). Five homes for one concept (`20a` §9b).

**Runtime accepts.** `deployment-request-resolution.ts:636-641` →
`runtimeRunnerOptions.replicas` (`:461`), clamped by the accessor
`toReplicas` (`runtime-configuration-accessor.service.ts:318-337`) against bounds
read from `projects.settings.environments.<env>.replicas`, **not** from
`environments.rules.replicas` (`:290-307`). Only swarm converges >1
(`swarm-runtime-runner.service.ts:718`); the docker runner never reads
`replicas`. `DeploymentScaleService.scale` enforces the same bounds at scale
time (`deployment-scale.service.ts:130-145`).

**Shape.**

```ts
// runtime.replicas
desired:  number int 0..100     // default 1   — service scope
min:      number int 0..100     // default 1   — environment scope (bounds are per env)
max:      number int 0..100     // default 10  — environment scope
```

**Rules.**
- `compare(desired, max, 'gt')` and `compare(desired, min, 'lt')` → refuse.
- `compare(min, max, 'gt')` → refuse.
- `max = 0` requires `desired = 0` (a service scaled to zero is legal, a range of zero is not).
- `desired > 1` on a non-swarm runner: `supports` cannot be per-value; the row's
  disabled reason comes from `availabilityOf` (`spec.ts:185-207`) using
  `supports.runner`, and the form keeps the value visible with the reason "Only
  on runner swarm" (`20b §3`).

**Supports.** swarm (all three); docker/compose (`desired` only, ignored).

**Migration.** `services.replicas → desired`;
`projects.settings.environments.<env>.replicas {min,max}` stays the **project
layer** (not migrated); `service_environments.overrides.replicas` and
`environments.rules.replicas` become notices: both are displayed and neither is
enforced (`20a` §6).

**Impact.** `primary: scale` — and only when nothing else changed
(`artifacts.ts:122-133`).

---

### C10. `runtime.autoscale` — scaling rule · P1

**Today.** Browser-only `{enabled, min, max, targetCpu, scaleDownDelayMin}`
(`model.ts:49-57`), rendered at `runtime-view.tsx:199-243`, never saved; only a
simulator reads it (`model.ts:468-501`).

**Runtime accepts.** **Nothing.** The only actuator is the manual
`DeploymentScaleService.scale` (`deployment-scale.service.ts:71-150`), which is
bounded by the environment replica rules.

**Shape.**

```ts
// runtime.autoscale
enabled:             boolean           // default false
min:                 number int 0..100 // defaultFrom runtime.replicas.min
max:                 number int 0..100 // defaultFrom runtime.replicas.max
targetCpuPercent:    number int 10..95 // default 70
metric:              'cpu' | 'memory'  // default 'cpu'  (reserved: memory has no sampler)
scaleDownDelaySeconds: number int 0..3600 // default 300
```

**Rules.**
- children — `appliesWhen: { op: 'truthy', key: 'runtime.autoscale.enabled' }`.
- `compare(min, max, 'gt')` → refuse; `compare(max, runtime.replicas.max, 'gt')`
  → refuse (the scaler may not exceed the environment ceiling the manual scale
  path enforces, `deployment-scale.service.ts:140-145`).
- `requires-all: ['runtime.autoscale.min','runtime.autoscale.max','runtime.autoscale.targetCpuPercent']` when enabled — §5.1, this is the canonical example.
- `primitive ∈ {database, cache, queue, object-storage, search}` → refused: a
  stateful primitive is never scaled (`PRIMITIVES[].defaultReplicas`,
  `apps/dashboard/src/domains/topology/core/types.ts:73-84`, browser-only today).
- `metric = 'memory'` — no sampler exists; keep it out of the options until one does.

**Supports.** swarm only (it is the only runner that converges a count).

**Acceptor to add.** A scaler that reads this group and calls `scale`; the
`node_label`/CPU history already exists (`docs/architecture/17-console-contracts.md`,
node metric history). Until then: `consumer: 'none'`, blocked with
`no-consumer`, **not** a toggle.

**Migration.** None (nothing was stored). Clear the retired browser overlay's autoscale seed so the
form does not imply persistence.

**Impact.** when it lands: `scale`, never `rollout`. A min/max change alone is
`noop` until the scaler acts.

---

### C11. `runtime.resources` — limits and reservations · P1

**Today.** `runtime.cpuCores` (quantity, cores, env scope) and
`runtime.memoryMiB` (quantity, MiB, env scope) (`specs.ts:94-121`).
Reservations, storage and the limit/reservation rule are not in the registry;
the browser validates them (`model.ts#validateLimits`, 174-195).

**Runtime accepts.** `resourceLimits.cpu/memory` parsed by
`parseCpuCount`/`parseMemoryBytes` into `cpuShares`/`memoryLimitBytes`
(`deployment-request-resolution.ts:170-194,620-633`), reservations into
`cpuReservationShares`/`memoryReservationBytes` (`:628-633`), all into
`runtimeRunnerOptions` (`:462-471`); docker applies `NanoCpus`/`Memory`
(`docker-runtime-runner.service.ts:453-464`), swarm `resourcesLimits`/
`resourcesReservations` (`swarm-runtime-runner.service.ts:690-700`). `storage` is
refused on write (`20a` §3).

**Shape.**

```ts
// runtime.resources
cpuCores:               number > 0, step 0.1     // cores; unset = no limit
memoryMiB:              number int >= 32         // MiB;   unset = no limit
reservationCpuCores:    number > 0, step 0.1     // defaultFrom cpuCores
reservationMemoryMiB:   number int >= 32         // defaultFrom memoryMiB
storageGiB:             number int >= 1          // consumer: none (refused)
```

**Rules.**
- `compare(reservationCpuCores, cpuCores, 'gt')` → refuse; same for memory.
  Today this is browser-only, so the API accepts a reservation larger than the
  limit and the engine caps it silently.
- `storageGiB` — `consumer: 'none'` with the reason from `20a` §3 (no runner
  enforces a quota). It stays a refused row, not a hidden one.

**Supports.** docker, swarm. `cpuCores` is a string in the column
(`0.5`), a number in the key: the compiler formats
(`settings-to-service-config.ts:62-75` already does).

**Migration.** `resource_limits.{cpu,memory,reservations.*}` one-to-one; keep the
string columns until the compiler is on the deploy path.

**Impact.** `rollout` (`container.resources`, `artifacts.ts:135-155`). A
reservation-only change is still `rollout` on swarm: the scheduler replans.

---

### C12. `runtime.placement` — where tasks land · P1

**Today.** Browser-only `Constraint[] = {key, op: 'equals'|'not-equals', value}`
(`model.ts:59-64`), placement panel at `runtime-view.tsx:461-465`; never saved.
Group `placement.regions` is dashboard-only (`20a` §6).

**Runtime accepts.** A **label**, not a structure:
`input.executorOptions.labels['deployer.placement']`
(`swarm-runner.helpers.ts:136-147`) parsed by
`parsePlacementPolicyLabel` into one of four policies
(`packages/swarm/src/placement/node-placement.ts:83-93`) and expanded by
`toSwarmPlacement` (`:44-77`): `default`, `dedicated` (needs a tenant id),
`exclude-ingress`, `prefer-region` (spread over `node.labels.deployer.region`).
The non-control constraint is always added (`:13-14`).

**Shape.**

```ts
// runtime.placement
policy:   'default' | 'dedicated' | 'exclude-ingress' | 'prefer-region'  // default 'default'
region:   string  nullable   // only for prefer-region → label value
tenantLabel: 'auto' | string // only for dedicated; 'auto' = projectId
```

**Rules.**
- `region` — `appliesWhen: { op: 'eq', key: 'runtime.placement.policy', value: 'prefer-region' }`, required there (§5.1).
- `tenantLabel` — `appliesWhen: { op: 'eq', key: 'runtime.placement.policy', value: 'dedicated' }`.
- Free-form constraints (`node.hostname == x`) cannot be expressed as one
  label; a rows editor that appends `constraints` needs a **second** label
  (`deployer.placement.constraints`) because `executorOptions.labels` is a flat
  string map. Do not invent a nested blob.
- A `dedicated` policy with no tenant id silently degrades to `default`
  (`node-placement.ts:49-52`) — the form must refuse that combination instead.

**Supports.** swarm only (`supports: { runner: ['swarm'] }`). Docker has no
scheduler; `prefer-region` on it is meaningless.

**Migration.** Group `placement.regions[]` → `runtime.placement.region` takes the
first entry; the rest are dropped with a notice, because `toSwarmPlacement`
spreads on one descriptor (`node-placement.ts:66-72`). The group key stays as
the lower layer until the dashboard stops reading it.

**Acceptor to add.** The label path is the acceptor; a structured key needs a
compiler branch that writes `deployer.placement` (and
`deployer.placement.constraints` when it exists) into
`executorOptions.labels`. Until then `consumer: 'none'`.

**Impact.** `rollout` (`container.placement`, `artifacts.ts:151-153`); tasks may
move between nodes, which is not downtime on swarm but is on docker.

---

### C13. `runtime.processes` — multi-process rows · P1

**Today.** Not in the registry at all. `services.processes` is
`ServiceProcess[] = {name, role: 'web'|'worker', command?, replicas, resourceLimits?}`
(`process.schema.ts:18-41`), `null` = one implicit process; no control anywhere.

**Runtime accepts.** `parseProcesses` re-validates and passes them into
`runtimeRunnerOptions.processes` (`deployment-request-resolution.ts:160-168,485`)
and `effectiveConfig.processes` (`:562`). Exactly one `web` is required
(`process.schema.ts#serviceTopologyIssues`, write time).

**Shape.**

```ts
// runtime.processes[] — ordered
name:      string  /^[a-z][a-z0-9_-]*$/           // unique
role:      'web' | 'worker'                       // default 'worker'
command:   string  nullable                       // default null = image command
replicas:  number int 1..100                      // default 1
cpuCores:  number nullable                        // default null
memoryMiB: number nullable                        // default null
```

**Rules.**
- exactly one `role = 'web'`, and it must be first (ordering drives routing).
- `role = 'web'` `replicas > 1` requires the swarm runner (same rule as C9).
- `name` unique (rows `uniqueBy`).
- A process `command` and `runtime.command` may both be set: the process wins
  (`process.schema.ts:27-28`). The form must show that as a cross-reference, not
  a conflict.

**Supports.** all runners receive the list; only swarm/docker act on per-process
replicas. The compose realizer treats sub-services as real service rows
(`builderConfig.subServices` is a second, unsynced copy — `20a` §2).

**Migration.** `services.processes` (jsonb) → rows. `builderConfig.subServices`
is **not** the same concept (real child services): keep it out.

**Impact.** `rollout`; a new worker with `replicas > 0` on swarm is `scale` +
`rollout` (two items, `artifacts.ts:18`).

---

### C14. `runtime.stop` — shutdown window · P1

**Today.** `runtime.stopGracePeriodSeconds` quantity, seconds, env scope
(`specs.ts:179-192`) → `builderConfig.gracefulShutdownSeconds`
(`settings-to-service-config.ts:122-130`).

**Runtime accepts.** `stopGraceSeconds` (`deployment-request-resolution.ts:479-481`);
swarm only: `stopGracePeriodSeconds: deployment.stopGraceSeconds ?? 30`
(`swarm-runtime-runner.service.ts:787`). Docker ignores it — there is no
`StopTimeout` in the host config (`docker-runtime-runner.service.ts:436-467`).

**Shape.**

```ts
// runtime.stop
gracePeriodSeconds: number int 0..600    // default 30
signal:             'SIGTERM' | 'SIGINT' // default 'SIGTERM'  (consumer: none)
```

**Rules.**
- There is no cross-field rule with the probe: a shutdown window and a probe
  cadence are unrelated. The only real bound is the integer range in the spec
  (0..600). Do not invent a `grace < timeout × retries` rule — it would refuse
  valid configurations.
- `signal` has no acceptor: docker's `HostConfig.StopSignal` is never set. Refuse
  it (`consumer: 'none'`) or add the one line to the docker runner — the swarm
  spec has no per-signal field at all, so the two runners would diverge.

**Supports.** swarm (only). Add `supports: { runner: ['swarm'] }` to the existing
spec: today the row is offered everywhere and does nothing on docker.

**Migration.** `builderConfig.gracefulShutdownSeconds` one-to-one. The parity
table still says `pending` for it (`service-config-parity.ts:195-198`) while the
swarm runner reads it — fix the table, not the runner.

**Impact.** `rollout` (`container.spec.StopGracePeriod`).

---

### C15. `deploy.window` — when a deploy may run · P1

**Today.** Nothing. `environments.trigger.schedule` exists for preview
environments only (`20a` §7); the deployment queue has no notion of a window.

**Runtime accepts.** Two mechanisms that together are enough:
- `deployment-trigger.policy.ts#evaluateDeploymentTriggerPolicy` refuses with a code
  (`DeploymentTriggerRefusal`), and is the single place `isActive`,
  `autoDeployEnabled`, `webhookEnabled`, `autoSyncEnabled`, the tracked branch
  and watch paths are read (`:11-19`).
- The queue defers: `availableAt` is honoured by the claim query
  (`deployment-queue.repository.ts:213`) and is settable at enqueue
  (`:290`); `enqueueApprovalAware` already uses it as a hold
  (`deployment.service.ts:938-963`).

**Shape.**

```ts
// deploy.window  (scope: environment)
mode:      'off' | 'queue' | 'refuse'      // default 'off'
days:      ('mon'|'tue'|'wed'|'thu'|'fri'|'sat'|'sun')[]  // default all
startHour: number int 0..23               // default 9
endHour:   number int 0..24               // default 17
timezone:  string  IANA                    // default 'UTC'
```

**Rules.**
- all children — `appliesWhen: { op: 'ne', key: 'deploy.window.mode', value: 'off' }`.
- `compare(startHour, endHour, 'gte')` → refuse. A window that crosses midnight
  is a second row, not a wrapped pair: `endHour = 24` is the only way to say
  "until midnight".
- `days` empty → refuse (a window no day is open is a permanent freeze; say it
  with `mode = 'refuse'` if that is the intent).
- `mode = 'queue'` + `timezone` mismatch: the value is stored with the IANA name
  and resolved at trigger time, never as an offset.

**Supports.** All runners — it gates the deployment, not the workload.

**Acceptor to add.** One fact on `DeploymentTriggerPolicyInput` (`:36-60`) and
one branch in `enqueueApprovalAware`: compute the next opening instant and enqueue
with `availableAt`. `mode = 'refuse'` reuses the existing refusal shape with a new
`DeploymentRefusalCode`. Until then: `consumer: 'none'`.

**Migration.** None. This is the only entry in this document with no legacy
column at all, which is why it needs the trigger policy fact rather than a
compiler branch.

**Impact.** `release` for a deferred deploy (nothing about the workload changes;
the release is late), `approval` when the environment also gates production.

---

### C16. `deploy.retry` — retry of a failed deployment · P1

**Today.** Hardcoded in a table (`deployment-queue-policy.ts:140-171`):
`deploy-default` = 5 attempts, exponential jitter, 1 s → 60 s, multiplier 2,
jitter 0.2, retryable `NETWORK|TIMEOUT|RATE_LIMIT`. The per-service/org surface
is said to exist (`deployment.service` serves the policy) but there is no
setting.

**Runtime accepts.** `retryDelayMs(policy, attempt, random)`
(`deployment-queue-policy.ts:120-137`) and the queue's `attempts < maxAttempts`
check (`deployment-queue.repository.ts:413-424`).

**Shape.**

```ts
// deploy.retry
maxAttempts:        number int 1..10        // default 5
strategy:           'fixed' | 'linear' | 'exponential_jitter'  // default 'exponential_jitter'
initialDelaySeconds: number int 1..300      // default 1
maxDelaySeconds:    number int 1..3600      // default 60
multiplier:         number 1..10, step 0.5  // default 2 (used when strategy != fixed)
jitterRatio:        number 0..1, step 0.1   // default 0.2
```

**Rules.**
- `compare(initialDelaySeconds, maxDelaySeconds, 'gt')` → refuse.
- `strategy = 'fixed'` hides `multiplier`; `jitterRatio = 0` hides nothing (it is
  legal: a fleet retrying together is the alternative).
- `maxAttempts = 1` means "no retry" and must say so in the label, not in a hint.

**Supports.** All runners. It is a queue concern, not a workload concern.

**Migration.** None; the table row becomes the **default layer** for these keys
(`resolve.ts` `default` layer), so an unset service keeps today's behaviour
exactly.

**Impact.** `noop` — no workload artifact changes. The report must still show it
(the plan's retry behaviour differs), with the note "retries only apply after a
failed deploy".

---

## 3. P2 — valuable, smaller acceptors or lower risk

### C17. `deploy.approval` — who must approve · P2

**Today.** Only `projects.settings.requireApprovalForProduction`
(`deployment-approval.policy.ts#requiresProductionApproval`, 20-31, checked at
`deployment.service.ts:1676-1685`). `environments.metadata.requireApproval` is
displayed and never read (`20a` §6).

**Runtime accepts.** `requiresProductionApproval` at the project level plus the
`approvalItem` severity rule (`artifacts.ts:210-220`).

**Shape.** `enabled: boolean` (default false), `minApprovers: number int 1..5`
(default 1), `mode: 'any' | 'all'` (default 'any'), `expiresInHours: number
int 1..168` (default 24).

**Rules.** `minApprovers > 1` requires `mode = 'all'`; `enabled = false` hides the
rest. `enabled` at service scope is a **narrowing** of the project key: it may
add approval, never remove it (enforced layer, `resolve.ts:220-245`).

**Supports.** All. **Migration.** project key stays the lower layer;
`environments.metadata.requireApproval` becomes a notice, not a key.

**Impact.** `approval` (`artifacts.ts:210`), and `release` when the deploy is
held.

---

### C18. `runtime.network` — docker network mode · P2

**Today.** `builderConfig.networkMode` is `bridge | host | overlay`, default
`bridge`, no registry key (`20a` §3/§5), while group `network.*` uses the same
word for a *security boundary*.

**Runtime accepts.** `deployment-request-resolution.ts:451-454` (an allow-list,
silently drops anything else) → `runtimeRunnerOptions.networkMode` → docker
`HostConfig.NetworkMode` and the compose realizer.

**Shape.** `mode: 'bridge' | 'host' | 'overlay'` (default `bridge`), `aliases:
string[]` (default `[]`, **consumer none**).

**Rules.** `overlay` — `supports: { runner: ['swarm'] }` (compose on a swarm is
the exception). `host` + a published port is refused (the port is already
host-bound). `aliases` has no acceptor: each swarm network attachment sets the
service name as its own alias, at `swarm-runtime-runner.service.ts:585,610,651`
(comment at `:738-741`).

**Supports.** docker, swarm, compose. **Migration.** `builderConfig.networkMode`
one-to-one; `services.network.*` is DNS/TLS and stays out.

**Impact.** `recreate` — the container is re-created on another network
(`docs/architecture/21-settings-diff-engine.md` §"TaskTemplate.Networks").

---

### C19. `runtime.secretRefs` — secrets mounted from the store · P2

**Today.** `builderConfig.secretRefs: string[]` (`[RC]` 91) → `effectiveConfig`
(`deployment-request-resolution.ts:582`); swarm resolves them
(`swarm-runtime-runner.service.ts#resolveSecretRefs`) but the names resolve to
nothing today (`20a` §3).

**Shape.** rows: `name: string` (env key), `target: string` (default
`/run/secrets/<name>`), `mode: '0400' | '0440'` (default `0400`).

**Rules.** `name` must exist in the service's secret keys (§5.3 `member`),
otherwise the mount silently fails; `target` must be absolute and unique.

**Supports.** swarm only. **Migration.** string array → rows (`target` derived
from `name`).

**Impact.** removing a row is `destructive` (a removed secret drops a credential
the workload may need to start —
`docs/architecture/21-settings-diff-engine.md:250`).

---

### C20. `release.commands` — pre/post deploy · P2

**Today.** `builderConfig.preDeployCommand/postDeployCommand/lifecycleCommandTimeoutSeconds`
→ `resolveLifecycleCommands` (`deployment-request-resolution.ts:502-525`);
validated for control characters and length in the runner schema
(`runner-config.schema.ts` 54-69 per `20a` §6).

**Shape.** `pre: string`, `post: string`, `timeoutSeconds: number int 1..3600`
(default 600), `runOn: 'success' | 'always'` (default `success`, **consumer
none**).

**Rules.** `timeoutSeconds` is required when either command is set (§5.1); the
schema documents 600 but does not default it (`20a` §6).

**Supports.** every executable runner. **Migration.** three fields, one-to-one;
`runOn` refused.

**Impact.** `rollout`; a failing pre-deploy command fails the release, so the
report should also carry a notice naming the command.

---

### C21. `release.retention` — what to keep · P2

**Today.** `services.deployment_retention` jsonb, four live keys plus one dead
(`cleanupSchedule`), read by `deployment-retention.policy.ts:52-59` and
`image-garbage-collection.policy.ts:55-60`.

**Shape.** `maxSuccessfulDeployments int 1..100` (5),
`maxImages int 1..100` (5), `keepArtifacts boolean` (true),
`autoCleanup boolean` (true), `cleanupSchedule string` (**consumer none**).

**Rules.** `maxImages = 0` refuses every `runtime.rollback` configuration (C3) and
carries the notice "no rollback targets are kept". `cleanupSchedule` is dead: the
sweep is time-driven, so the row is refused with that reason.

**Supports.** all. **Migration.** the jsonb object one-to-one.

**Impact.** `noop` for the workload, but a shrinking `maxImages` is a **notice**
("rollback targets become unavailable sooner").

---

### C22. `runtime.command` — start command · P2

**Today.** `runtime.startCommand` text (`specs.ts:123-132`); `builderConfig.args`
is recorded (`effectiveConfig.args`) and executed by nobody — swarm runs
`['sh','-lc', startupCommand]` (`swarm-runtime-runner.service.ts:723-724`).

**Shape.** `mode: 'image' | 'shell' | 'argv'` (default `image`), `shell: string`
(shown for `shell`), `argv: string[]` (shown for `argv`, **consumer none**).

**Rules.** `shell` and `argv` are mutually exclusive by variant; `mode = 'image'`
compiles to "no `startCommand`". `argv` is refused until a runner passes it as
`command`/`args` — today's `sh -lc` makes an argv list meaningless.

**Supports.** docker, swarm, compose (shell only). **Migration.**
`builderConfig.startCommand → shell`; `builderConfig.args` → `argv` **only after**
the runner reads it (until then the key keeps `consumer: 'none'`, as 20a §2
requires).

**Impact.** `rollout` (`container.command`).

---

### C23. `build.args` — build arguments · P2

**Today.** One control, `rows` with `name`/`value` (`specs.ts:59-78`), binding
`consumer: 'none'` because `builderConfig.args` is the *container* argv, not the
build args. The value that reaches a build is `builderConfig.buildArgs`, a
`Record<string,string>` (`runner-config.schema.ts:108`), sent as a `BuildArg[]`
whose `secret` flag is dropped on save (`hooks.ts:145-176`; `20a` §2
`build.buildArgs`, risk D).

**Runtime accepts.** `resolveBuildInputs` (`deployment-request-resolution.ts:689-721`):
`buildArgs` become literal `ARG` values, `buildSecrets` are refused when the
value is missing from this environment, and `build`-scoped env keys join the
list.

**Shape.** rows: `name: string` (`^[A-Za-z_][A-Za-z0-9_]*$`, unique),
`value: string` (nullable), `secret: boolean` (default false).
`secret = true` moves the row to `buildSecrets` and requires the value to come
from the environment, not from the row.

**Rules.**
- `name` unique and matching the regex; the server currently accepts any record
  key while the browser validates (`model.ts#validateBuild`, 294-304) — one rule,
  both sides.
- `secret = true` with a literal `value` → refuse (a secret is a reference, never
  a value).
- A `build`-only environment key and this list may name the same `name`: the
  environment wins (`deployment-request-resolution.ts:702-721`), so the form must
  show the cross-reference, not a duplicate error.

**Supports.** `dockerfile`, `docker_compose`, `railpack`, `buildpacks`. Not
`static` (no build).

**Migration.** `builderConfig.buildArgs` (record) → rows (`secret: false`);
`builderConfig.buildSecrets` (string[]) → rows with `secret: true` and no value.
Key rename: the registry's `build.args` must mean build args — the container argv
is `runtime.command.argv` (C22), which is the collision 20a §10 flags.

**Impact.** `release` — a new image is built; no workload artifact changes until
the image is deployed.

---

### C24. `build.resources` — build CPU, memory, timeout · P2

**Today.** Browser-only `buildCpu`, `buildMemoryMiB`, `timeoutMinutes`
(`model.ts:42-44`); `buildPlan()` recomputes a plan the server never sees, and
`useSaveBuildConfig` never sends them (`hooks.ts:145-176`).

**Shape.** `cpuCores number > 0` (2), `memoryMiB int >= 256` (4096),
`timeoutSeconds int 60..7200` (1200).

**Rules.** both are ceilings on the build container, so
`compare`-style limits do not apply; the timeout must be shorter than the queue's
job timeout or the retry policy never fires.

**Supports.** all builders. **Acceptor to add:** the artifact builder currently
takes no resource options (`deployment-artifact-builder.service.ts`), so the key
is `consumer: 'none'` until a build request carries them.

**Impact.** `release` (a rebuild), not `rollout` — the workload is unchanged.

---

### C25. `deploy.link` — the per-environment overrides · P2

**Today.** `service_environments.overrides = {disabled, replicas, strategy,
providerRefOverride, runnerRefOverride, dependencyLinkPolicy}`
(`20a` §6). Only `disabled`, `replicas` and `strategy` reach anything, and
`replicas`/`strategy` land in `effectiveConfig` only, never in
`runtimeRunnerOptions` (`deployment-trigger.policy.ts#overridePatch`,
`deployment.service.ts:1446-1453`).

**Shape.** `disabled: boolean` (default false), `replicas.desired: number`
(defaultFrom `runtime.replicas.desired`), `strategy: select`, plus
`providerRefOverride`/`runnerRefOverride` shown as **refused** rows with the
reason "no resolver names a profile yet" (`deployment-trigger.policy.ts:104-120`).

**Rules.** `disabled = true` hides the rest (a disabled link has nothing to
override). `replicas.desired` must stay inside `runtime.replicas.min/max` for that
environment — the same clamp `toReplicas` applies
(`runtime-configuration-accessor.service.ts:318-337`).

**Supports.** all. **Migration.** three `overrides` fields → keys; three dead
fields become refused rows, which is the point of exposing them.

**Impact.** `scale` for replicas, `rollout` for strategy, `noop` for any of the
three refused fields (they cannot be saved).

---

## 4. Priority summary

| # | Key | Group | Acceptor today | Blocked today | Severity |
|---|---|---|---|---|---|
| C1 | `runtime.restart` | 3 keys | resolver + docker + swarm | no | rollout / recreate |
| C2 | `runtime.update` | select + 6 | swarm `updateConfig` (hardcoded) | no | rollout |
| C3 | `runtime.rollback` | 4 keys | none (new call site) | **yes** | rollout + approval |
| C4 | `runtime.health.probe` | select + 8 | workflow + `resolveWorkloadHealthcheck` | no | rollout |
| C5 | `runtime.health.timing` | 4 keys | workflow + both runners | no | rollout |
| C6 | `runtime.health.gate` | 2 keys | workflow gate | no | rollout |
| C7 | `runtime.volumes` | rows | **none** (only one storage binding) | **yes** | rollout / destructive |
| C8 | `runtime.ports` | 2 keys | plan only, no publisher | **yes** (publication) | route / rollout |
| C9 | `runtime.replicas` | 3 keys | resolver + accessor + swarm | no | scale |
| C10 | `runtime.autoscale` | 6 keys | **none** | **yes** | scale |
| C11 | `runtime.resources` | 5 keys | resolver + both runners | storage only | rollout |
| C12 | `runtime.placement` | 3 keys | label, no compiler branch | **yes** | rollout |
| C13 | `runtime.processes` | rows | resolver + runners | no control | rollout |
| C14 | `runtime.stop` | 2 keys | swarm only | signal | rollout |
| C15 | `deploy.window` | 5 keys | queue `availableAt` + policy | **yes** | release |
| C16 | `deploy.retry` | 6 keys | queue policy engine | no | noop |
| C17 | `deploy.approval` | 4 keys | approval policy | partial | approval |
| C18 | `runtime.network` | 2 keys | resolver + docker | aliases | recreate |
| C19 | `runtime.secretRefs` | rows | swarm resolver | names resolve to nothing | destructive |
| C20 | `release.commands` | 4 keys | `resolveLifecycleCommands` | `runOn` | rollout |
| C21 | `release.retention` | 5 keys | retention + image GC | schedule | noop |
| C22 | `runtime.command` | 3 keys | `startupCommand` | argv | rollout |
| C23 | `build.args` | rows | `resolveBuildInputs` | `secret` flag | release |
| C24 | `build.resources` | 3 keys | **none** | all | release |
| C25 | `deploy.link` | 5 keys | `overridePatch` (2 of 5) | 3 fields | scale / rollout |

---

## 5. The three DSL gaps

All three are additions to `packages/capabilities` and the registry contract. Each
must be evaluated by the **same** function on both sides (`spec.ts`,
`validate.ts`, `resolve.ts`), because the form and the writer already share them.

### 5.1 Conditional required groups

**Gap.** `requires-key` (`condition.ts:69-75`) requires exactly one key and has
**no** implementation consequence: `evaluate` reports "satisfied"
(`evaluate.ts:158-164`) while `SettingIssue.code` has no `required` member
(`validate.ts:16-29`) and `validateSettings` only ever emits `check`. So the
current seed's `restart-attempts` check (`specs.ts:150-162`) reports a *value*
problem ("A retry limit needs On failure") attached to `runtime.restartPolicy`,
not a missing field attached to the field that is missing. A group ("all of
`min`, `max`, `target` when enabled") cannot be expressed at all.

**Semantics.**

```ts
| {
    readonly op: 'requires-all'
    readonly keys: readonly string[]     // ≥ 1, all declared
    readonly when: Condition
    readonly scope?: ConditionScope
  }
```

- **Visibility.** Always `true`, exactly like `requires-key`
  (`condition.ts:69`). A required group must never hide a field.
- **Validation.** When `when` holds, every key in `keys` that is `ABSENT` yields
  one issue: `{ key, path: key, code: 'required', message }` where `message` is
  the enclosing `Check.message`. When `when` does not hold: no issue.
- **`requires-key` gains the same consequence.** A one-member group is the
  existing op; `requires-key` must emit the identical `required` issue, or the
  two spellings mean different things. Keep `requires-key` as the shorthand and
  implement both on one code path.
- **Hidden members are exempt.** A key whose `availabilityOf` is
  `{ visible: false }` is skipped, reusing the existing branch
  (`validate.ts:180-183`). Otherwise "required on swarm" would fire on docker.
- **Union with `unset`.** An explicit `null` is `set` (`evaluate.ts:25-26`,
  `json.ts` `ABSENT` vs `null`): a group member must be present, not merely
  non-null. Keep that distinction; do not normalise `null` to absent.
- **Deduplication.** Two checks requiring the same key produce **one** issue per
  `(key, path, code)`; the first check in registry order wins the message.
- **Registry checks** (`registry.ts#validateRegistry`): every key declared; no key
  appears twice; a spec may not require its own key (a tautology), and `when` may
  not reference a key that requires the declaring key (a cycle).
- **No evaluation order is implied.** Validation reads proposed values
  (`validate.ts:159-164`), so a required group may reference keys with a higher
  `order`. Only `defaultFrom` keeps the lower-order rule (`registry.ts:52-60`).

**Tests** (`packages/capabilities/src/validate/validate.spec.ts`,
`packages/capabilities/src/evaluate/evaluate.spec.ts`):

1. enabled autoscale with `min` absent → exactly one `required` on
   `runtime.autoscale.min`, plus `max` and `target` when all three are absent;
   `enabled = false` → zero issues.
2. a hidden member is exempt: `kind = 'none'` with no `port` → no `required`,
   even though the http group requires `port`.
3. `when` false → no issue and no `check` failure.
4. `null` is present → no issue; `ABSENT` is not.
5. duplicate requirement → one issue.
6. registry refuses `requires-all` naming an undeclared key, and refuses a
   self-reference.
7. round-trip: `conditionSchema.safeParse` accepts the op and
   `conditionKeys` returns `[...keys, ...keys(when)]` (extend
   `condition.ts:173-194`).

**Consumers that need it immediately.** C4 (`http` requires `port`), C6, C10,
C12, C15, C20.

---

### 5.2 Per-variant child fields

**Gap.** `SettingControl` has a `union` kind with a discriminant and variants
`{ value, label }` and **no children** (`spec.ts:90-97`); `controlIssue` validates
only that the discriminant is one of the variants (`validate.ts:144-152`); the
form refuses to render it ("Variant editor not in this slice",
`settings-form.tsx:168-173`). Meanwhile `20 §20.3.4` and `20b §20b.4.11` specify
the opposite encoding: the variant key is an ordinary `select`, and the cases are
ordinary sibling specs whose `appliesWhen` names the value. The two disagreed
because the control was implemented as an island.

**Semantics.** Keep the doc-20 encoding as the **only** stored shape, and treat
`union` as registry-time sugar that expands to it:

```ts
type SettingControl = … | {
  readonly kind: 'union'
  readonly discriminant: string            // the sibling select's key suffix
  readonly variants: readonly {
      readonly value: string
      readonly label: string
      /** Facts-gated availability, not a static flag. */
      readonly availableWhen?: Condition
      readonly reason?: string             // shown when unavailable
      readonly fields?: readonly VariantField[]
  }[]
}
type VariantField = {
  readonly key: string                     // suffix; full key = `<parent>.<key>`
  readonly label: string
  readonly control: SettingControl
  readonly default?: Json
  readonly checks?: readonly SettingCheck[]
  readonly supports?: SettingSupports
}
```

- **Expansion.** `expandVariantFields(specs)` produces, for each field, an
  ordinary `SettingSpec` with `key = \`${parent.key}.${field.key}\`` and
  `appliesWhen = { all: [parent.appliesWhen?, { op: 'eq', key:
  \`${parent.key}.${discriminant}\`, value: variant.value }] }`. The discriminant
  itself is a normal `select` spec with the variant values as options.
- **One key, one meaning.** A field declared by two variants must have an
  identical `control` and `default`; otherwise `validateRegistry` refuses it
  ("declare it once, outside the union"). This is what keeps
  `resolveSettings`' one-value-per-key model (`resolve.ts:158-333`) true.
- **Value shape.** Children are **flat sibling keys**, never an object under the
  parent. `runtime.health.port` is a key; there is no `runtime.health.probe.port`.
- **Unknown/inactive child.** A child that is set while its variant is not active
  yields `{ key: parentKey, code: 'variant_mismatch', path: childKey }` and the
  child is **not** written. This is the code `20b §20b.5.2` already promises.
- **Defaults.** A child's `default` applies only when its variant is active.
  That requires fixing the default layer: `layersOf` must skip a spec whose
  `appliesWhen` is false given the resolved values
  (`service-settings.service.ts:150-157`), and `resolveSettings` must evaluate
  visibility before applying the `default` layer. Until that fix, no variant
  child declares a `default`.
- **Availability.** `availableWhen` is evaluated with the **facts** (not the
  values) and produces a disabled option carrying `reason`. This is what lets
  `runtime.update.strategy` offer `rolling`/`recreate` and explain why
  `blue-green` is absent (C2), and what stops `metric = 'memory'` (C10) without a
  second code path.
- **Form.** `formRows` already renders by key, so expansion needs no change; the
  `settings-form.tsx:168-173` alert is deleted and the union becomes a
  `SegmentedControl` plus the expanded rows.

**Tests** (`packages/contracts/entities/src/entities/settings/settings-registry.spec.ts`,
`packages/capabilities/src/{spec,validate}.spec.ts`,
`apps/dashboard/src/domains/service-settings/model.spec.ts`):

1. expanding `runtime.update` yields `runtime.update.parallelism` with an
   `appliesWhen: { op: 'eq', key: 'runtime.update.strategy', value: 'rolling' }`
   — assert the condition, not a snapshot.
2. `strategy = 'recreate'` with `parallelism` set → `variant_mismatch` on the
   discriminant, and the write refuses.
3. a duplicate child with a different control → `validateRegistry` problem.
4. a hidden child's `default` is absent from `resolveSettings` output (needs the
   default-layer fix; assert `ABSENT`, not `undefined`).
5. `availableWhen` false → `availabilityOf` returns `enabled: false` with
   `reason`, and the option is rendered disabled.
6. `formRows` still shows a variant child when the server omits it
   (regression of `model.spec.ts` "shows a registry key the read model
   omitted").

**Consumers that need it immediately.** C2, C4, C22 (all three are select+children),
C10/C15 for `availableWhen`.

---

### 5.3 List-row cross-references

**Gap.** Rows validate cell types and a single `uniqueBy` column
(`validate.ts:108-143`); `registry.ts:68-75` checks that `uniqueBy` names a
column. There is no way to say "this cell must be one of the container ports",
"this mount must not nest inside another mount", or "this name must exist in the
service's environment". The dashboard does exactly one of these and only in the
browser (`model.ts:249-252`, duplicate mount paths).

**Semantics.** Rows gain row-scoped checks and two reference ops. No nested
conditions, no expressions, no new evaluator.

```ts
type RowsControl = {
  readonly kind: 'rows'
  readonly columns: readonly RowColumn[]
  readonly ordered?: boolean
  /** Composite key: every listed column must be unique across the list. */
  readonly uniqueBy?: string | readonly string[]
  /** Evaluated once per row, with `$row` bound. */
  readonly checks?: readonly RowCheck[]
}
type RowCheck = {
  readonly code: string
  readonly message: string
  /** Fails when this holds. `$index` in `path` is the failing row. */
  readonly when: Condition
  readonly path: string        // e.g. `$rows[$index].mountPath`
}
```

**Reference namespace inside a `RowCheck` (and only there).**

| Expression | Resolves to |
|---|---|
| `$row.<column>` | the failing row's cell (scalar) |
| `$rows[*].<column>` | the whole list projected to that column (array) |
| `$key:<registry key>` | the resolved value of another setting |

Two new ops, and no more:

```ts
| { readonly op: 'member'; readonly key: string; readonly of: string }
| { readonly op: 'nested-path'; readonly keys: readonly [string, string] }
```

- `member` — true when the value of `key` is deep-equal to **some** element of
  the array at `of`. If `of` resolves to `ABSENT`, `null`, or a non-array, the op
  is **false** and produces no issue (an unset list cannot validate a
  reference). This is what makes `portMappings[].containerPort ∈
  runtime.ports.entries[*].containerPort` and `secretRefs[].name ∈
  $key:environment keys` expressible.
- `nested-path` — true when both strings are non-empty, differ, and one is a
  prefix of the other at a `/` boundary (`/data` vs `/data/db` → true; `/data` vs
  `/database` → false). Trailing slashes are normalised. Non-strings are false.

**Rules.**
- A `RowCheck` sees the **proposed** list during validation and the **resolved**
  list during read (`validate.ts:159-164`), the same asymmetry checks already
  have.
- `$key:` may only name a declared key; `$row.<x>` must name a declared column;
  `$rows[*].<x>` likewise. All three are registry errors otherwise.
- `path` must start with `$rows[$index].` — anything else is a registry error, so
  an issue can never attach to a key that does not exist.
- The failing row is the **later** one for `uniqueBy` (existing behaviour) and
  the **current** row for a `RowCheck`: two rows each get an issue when the
  relation is symmetric, which is correct for `nested-path` (either side may be
  renamed to fix it).
- `availableWhen`/`appliesWhen` do not run per row: a hidden rows spec produces
  no row issues at all (`validate.ts:180-183`).

**Tests** (`packages/capabilities/src/validate/validate.spec.ts`,
`packages/contracts/entities/src/entities/settings/settings-registry.spec.ts`):

1. mounts `/data` and `/data/db` → one `nested-path` issue on
   `runtime.volumes[1].mountPath`; `/data` and `/database` → none.
2. `type = 'bind'` without `source` → `required` on `runtime.volumes[0].source`
   (uses §5.1 inside the row).
3. `hostPort: 8080` on two rows with the same protocol → one `duplicate` on the
   second row's `hostPort`; different protocols → none (composite `uniqueBy`
   `['hostPort','protocol']`).
4. `containerPort = 9999` with `runtime.ports.entries = [{containerPort: 3000}]`
   → `member` failure naming both numbers.
5. `of` resolving to `ABSENT` → no issue, no throw.
6. `$key:` naming an undeclared key, `$row.unknown`, and a `path` not starting
   with `$rows[$index].` → three `validateRegistry` problems.
7. `build.args` composite name uniqueness still passes with the existing single
   `uniqueBy` (regression).

**Consumers that need it immediately.** C7 (`nested-path`, `requires-all`, host
path uniqueness), C8 (`member`, composite `uniqueBy`), C13 (unique `name`),
C19 (`member` against env keys).

---

## 6. Migration

### 6.1 Mechanics

1. **Order.** Add the new keys to `specs.ts` with `binding.consumer: 'none'` until
   their compiler branch exists; then flip the binding in the same change that
   makes the runner read the value. `validateRegistry` refuses a `none` key
   without a reason (`registry.ts:29-31`), which keeps that honest.
2. **Compile.** Extend `applySettingsToSavedService`
   (`settings-to-service-config.ts:19-147`) with one branch per new key, and keep
   its existing discipline: pure, total, never throws on an unknown key or a wrong
   type (the write path is the validator).
3. **Deploy-path bridge.** Until `resolveDeploymentRequest` reads the resolved
   settings, `service-settings.repository.apply` must also write the legacy
   columns. Without that, `service_settings` is write-only and every new editor is
   cosmetic — the current state of every key in this document.
4. **Backfill.** One `migrate.ts` per storage shape, replaying the mapping below
   through `applySettingsToSavedService` so the backfill is exercised by the same
   code the form uses.
5. **Drop.** A legacy column is deleted only after (3) has shipped for one release
   and `service-config-parity.ts` no longer names it.

### 6.2 Legacy column → new key(s)

| Legacy storage | New key(s) |
|---|---|
| `services.restart_policy.condition` | `runtime.restart.condition` |
| `services.restart_policy.maxAttempts` | `runtime.restart.maxAttempts` |
| `services.restart_policy.delaySeconds` | `runtime.restart.delaySeconds` |
| `services.replicas` | `runtime.replicas.desired` |
| `projects.settings.environments.<env>.replicas.{min,max}` | lower layer for `runtime.replicas.min/.max` (not migrated) |
| `environments.rules.replicas` | notice only — displayed, never enforced |
| `service_environments.overrides.replicas` | notice only — `effectiveConfig` only today |
| `services.resource_limits.cpu` | `runtime.resources.cpuCores` |
| `services.resource_limits.memory` | `runtime.resources.memoryMiB` |
| `services.resource_limits.reservations.cpu` | `runtime.resources.reservationCpuCores` |
| `services.resource_limits.reservations.memory` | `runtime.resources.reservationMemoryMiB` |
| `services.resource_limits.storage` | `runtime.resources.storageGiB` (refused) |
| `services.health_check_path` | `runtime.health.path` |
| `services.health_check_command` | `runtime.health.command`, and `kind='command'` when non-empty |
| `services.health_check_method` | `runtime.health.method` |
| `services.health_check_scheme` | `runtime.health.scheme` |
| `services.health_check_host` | `runtime.health.host` |
| `services.health_check_port` | `runtime.health.port` |
| `services.health_check_interval` | `runtime.health.intervalSeconds` |
| `services.health_check_timeout` | `runtime.health.timeoutSeconds` |
| `services.health_check_retries` | `runtime.health.retries` |
| `services.health_check_start_period` | `runtime.health.startPeriodSeconds` |
| `services.health_check_expected_status` | `runtime.health.expectedStatus` (+ `expectedStatusRange` if a range was stored) |
| `services.health_check_expected_text` | `runtime.health.expectedText` |
| *(no column)* | `runtime.health.kind` — derived: command ⇒ `command`, path ⇒ `http`, neither ⇒ `none` |
| *(no column)* | `runtime.health.gate.maxRetries` / `retryIntervalSeconds` — default 10 / 2 |
| `builderConfig.gracefulShutdownSeconds` | `runtime.stop.gracePeriodSeconds` |
| `builderConfig.networkMode` | `runtime.network.mode` |
| `builderConfig.startCommand` | `runtime.command.shell` (`mode='shell'`) |
| `builderConfig.args` | `runtime.command.argv` (refused until a runner reads it) |
| `builderConfig.volumes` | `runtime.volumes[]` |
| `builderConfig.volumeMounts` | `runtime.volumes[]` (parse `[src:]tgt[:ro]`) |
| `services.metadata.storage` | `runtime.volumes[0]` default when the list is empty |
| `services.port` | `runtime.ports.primary` |
| `builderConfig.ports` | `runtime.ports.entries[].containerPort` |
| `services.portMappings` | `runtime.ports.entries[]` |
| `services.processes` | `runtime.processes[]` |
| `builderConfig.secretRefs` | `runtime.secretRefs[]` |
| `builderConfig.strategy` | `runtime.update.strategy` |
| `environments.rules.deploymentStrategy` | lower layer for `runtime.update.strategy` (`blue-green` ⇄ `blue_green`) |
| `projects.settings.deploymentStrategy` | lower layer for `runtime.update.strategy` |
| `group_settings['releases.rollout']` | lower layer for `runtime.update.strategy` |
| `group_settings['runner.restart']` | lower layer for `runtime.restart.condition` (`always→any`, `never→none`) |
| `group_settings['placement.regions']` | lower layer for `runtime.placement.region` |
| `environments.deploymentConfig.deploymentStrategy` | lower layer (dead duplicate — drop after the notice window) |
| `environments.deploymentConfig.healthCheckEnabled` | `runtime.health.kind` (`false → none`) |
| `environments.deploymentConfig.rollbackEnabled` | `runtime.rollback.onFailedHealth` |
| `environments.deploymentConfig.maxInstances` | `runtime.replicas.max` (environment scope) |
| `environments.deploymentConfig.deployTimeoutMinutes` | no key — notice (nothing reads a per-environment deploy timeout) |
| `environments.metadata.requireApproval` | notice; the real gate is `projects.settings.requireApprovalForProduction` / `deploy.approval` |
| `services.deployment_retention.*` | `release.retention.*` |
| `builderConfig.{preDeployCommand,postDeployCommand,lifecycleCommandTimeoutSeconds}` | `release.commands.{pre,post,timeoutSeconds}` |
| `service_environments.overrides.disabled` | `deploy.link.disabled` |
| `service_environments.overrides.providerRefOverride/runnerRefOverride/dependencyLinkPolicy` | refused rows (no resolver) |
| `service_environments.overrides.strategy` | `deploy.link.strategy` |
| `services.health_check_*` on sub-services | unchanged — inherited through `mergeServiceConfig` (`20a` §4) |

Two rows in that table have **no** legacy column (`runtime.health.kind` and the
gate timings). Their backfill is a derivation, so the `migrate.ts` branch must be
idempotent: run it twice, get the same values.

---

## 7. Acceptance scenarios

Harness note, stated once: the dashboard's vitest project is Node-only
(`apps/dashboard/vitest.config.mts:22-33`: `environment: 'node'`,
`include: ['src/**/*.spec.ts']`). The "browser" scenarios below are literal
operator steps with the assertions a DOM harness would make; they run as a manual
script today and become a Playwright spec when the dashboard grows one. The unit
scenarios run in the existing suites.

### A1 — C1 restart policy

**Unit** (`apps/api/tier/runtime/src/modules/deployment/services/deployment-request-resolution/deployment-request-resolution.spec.ts`):
`restartPolicy = {condition: 'on-failure', maxAttempts: 3}` →
`runtimeRunnerOptions.restartPolicy === 'on-failure'`,
`restartMaxAttempts === 3`.
**Unit** (docker runner spec): `'none'` → `{Name: 'no', MaximumRetryCount: 0}`;
`'on-failure'` with no cap → `MaximumRetryCount: 0`; `'any'` →
`{Name: 'unless-stopped'}` — the one assertion that pins the
docker/swarm divergence.
**Unit** (`validate.spec.ts`): `condition: 'any'` with `maxAttempts: 3` →
`restart-attempts` failure on `runtime.restart.condition`.
**Browser:** Settings → Runtime, restart policy shows three options; choosing
"On failure" reveals "Retry limit" and "Delay"; choosing "Never" hides both and
announces "2 settings were hidden because Restart policy is Never"; the impact
panel says "rollout" with "The restart policy changes".

### A2 — C2 update strategy

**Unit** (`settings-registry.spec.ts`): expanding `runtime.update` yields
`runtime.update.parallelism` with
`appliesWhen: {op: 'eq', key: 'runtime.update.strategy', value: 'rolling'}`.
**Unit** (`validate.spec.ts`): `strategy: 'recreate'` + `parallelism: 2` →
`variant_mismatch` on the discriminant; `strategy: 'rolling'`, `parallelism: 0`
→ check failure "At least one task must be replaced at a time".
**Unit** (swarm runner spec): a rollout emits
`updateConfig.parallelism/delayMs/order/failureAction` from the keys, not the
constants at `swarm-runtime-runner.service.ts:743-747`.
**Browser:** the strategy control is a segmented control with two options;
"Recreate" hides the six rolling fields; the impact panel says "recreate" on the
docker runner and "rollout" on swarm, and the sentence names the parallelism.

### A3 — C3 rollback

**Unit** (`validate.spec.ts`): `onFailedHealth: true` with
`release.retention.maxImages: 0` → check failure naming rollback.
**Unit** (`deployment-execution-workflow.service.spec.ts`): a failing gate with
`onFailedHealth: true` queues exactly one rollback to the last successful
deployment; with `false` it fails as today.
**Unit** (`artifacts.ts` spec): the rollback change reports `rollout`, plus
`approval` in production.
**Browser:** the rollback group is **absent** until C3's acceptor ships; with it,
the toggle reads "Deploy the last successful release if the health gate fails",
and the impact panel's Blocked list names the reason when
`release.retention.maxImages = 0`.

### A4 — C4 health probe

**Unit** (`validate.spec.ts`): `kind: 'http'` with no `port` and no
`defaultFrom` → `required` on `runtime.health.port`; `kind: 'command'` with an
empty command → `required` on `runtime.health.command`; `kind: 'none'` → no
issues.
**Unit** (`service-healthcheck.spec.ts`): `kind: 'none'` produces `null` (no
probe) with `path`, `port` and `command` all null;
`kind: 'command'` produces `['CMD-SHELL', command]` and ignores `path`;
`expectedStatus: 404` produces the `curl` form; `expectedStatus: null` produces
the `2??` case branch.
**Unit** (`deployment-request-resolution.spec.ts`): all eleven probe fields reach
`effectiveConfig.healthCheck` (the existing mapping must keep working after the
key rename).
**Browser:** three-way segmented control "No probe / HTTP / Command"; HTTP shows
path, port, method, scheme, host, expected status, expected text; Command shows
one textarea and hides the other seven; switching announces how many were hidden
and keeps the edits dormant (`20b §20b.4.11`); the impact panel says "rollout".
**Browser (accessibility):** the probe-kind control is reachable, the hidden
fields are removed from the tab order, and focus moves to the control when the
focused field disappears (`20b §20b.4.11` step 5).

### A5 — C5 health timing

**Unit** (existing `settings-registry.spec.ts` case): the `compare` check still
reads `[timeoutSeconds, intervalSeconds]` with `cmp: 'gte'`.
**Unit** (`validate.spec.ts`): `interval: 5`, `timeout: 5` → failure;
`interval: 30`, `timeout: 10` → no failure.
**Unit** (workflow spec): defaults are 30/10/3/0 when the manifest omits each
field, and the gate's wait is
`startPeriod + interval × (retries + 1) + timeout` (assert the computed budget,
not the internals).
**Browser:** changing the interval to 5 while the timeout is 10 shows the pair
note "The timeout must be shorter than the interval (5 s)" under the timeout
field, both fields `aria-describedby` each other, and Save is disabled; the
page-level summary counts it once.

---

## 8. What this document does not decide

- **Where the compiler runs at deploy time.** Today the resolver reads columns
  (`deployment-request-resolution.ts:23-29`); the settings table is not read. The
  entries above assume the compile moves into the runtime (doc 20 §20.7.1) and
  the columns become derived. If it does not, every entry needs a second writer
  in `service-settings.repository.apply`.
- **The facts source.** `factsOf` falls back to `swarm` when the group blueprint
  has no runner, and `blueprint.runnerKind` is free text
  (`packages/schema/src/global/project/group.ts:212`). Every `supports`
  claim above inherits that limitation (20a "Facts gap", 2026-11-29).
- **Blue-green and canary.** Two strategy names are stored in three vocabularies
  and executed by no runner. C2 deliberately offers two options; adding the
  others is a runner project, not a settings one.
- **Severity vocabulary drift.** `impact.ts:8-16` has `release` and `approval`
  where `21-settings-diff-engine.md:342` lists `info`/`dns`; this document uses
  the implemented union. Reconcile before wiring the writers.
