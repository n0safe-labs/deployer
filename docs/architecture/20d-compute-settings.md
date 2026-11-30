# 20d — Compute settings: volumes, ports, placement, autoscaling

**Status:** design, implementation-ready. Grounded in the code as of 2026-11-29.
Follows [20](./20-service-settings-model.md) (registry, compile), [20a](./20a-settings-inventory.md)
(what exists today) and [20c](./20c-restrictive-settings.md) (the structured-editor entries
C7, C8, C10, C12). This document does not repeat their vocabulary; it resolves the four
entries into shippable work.

**Problem.** These four areas are where a stored value is most likely to be a lie:

| Area | Stored today | Read by | Reaches the engine |
|---|---|---|---|
| volumes | `builderConfig.volumeMounts` (strings), `builderConfig.volumes` (typed), browser `VolumeConfig[]` | resolver records `volumeMounts` into `effectiveConfig.volumes`; svc-project teardown reads the typed list; nothing else | **no** — the only mount is the `metadata.storage` binding |
| ports | `services.port`, `builderConfig.ports`, `services.portMappings` | resolver puts all three in the plan; swarm `endpointPorts` is derived from the **health probe** port only; docker publishes nothing | container ports only, by accident of the probe |
| placement | browser `Constraint[]`, group `placement.regions` | swarm `resolvePlacement` reads executor label `deployer.placement`; `RESERVED_LABEL_PREFIXES` refuses `deployer.*`, and nothing writes the label | **no** — always the default policy |
| autoscaling | browser `{enabled,min,max,targetCpu,scaleDownDelayMin}` | nowhere; only a browser simulator | **no** — no scaler exists |

**"Real" is a testable property.** A key is real when changing it changes the bytes the runner
sends: compile the saved service twice (`resolveDeploymentRequest`), diff the runner input. A key
whose only effect is `effectiveConfig` is a label on a lie. Every entry below ends with the
assertion that proves it.

---

## 0. Constraints that shape all four

These are properties of the pipeline, not opinions, and each one has already produced a bug.

1. **The write target and the deploy input are still different.** A settings patch lands in
   `service_settings` (`apps/api/tier/project/src/modules/service/repositories/service-settings.repository.ts#apply`);
   the deploy path reads the legacy columns through
   `resolveDeploymentRequest` (`apps/api/tier/runtime/src/modules/deployment/services/deployment-request-resolution.ts`).
   The only bridge is `applySettingsToSavedService`
   (`.../services/settings-to-service-config.ts`), and it is used **for the impact preview**, not
   by the deploy path. Every key below therefore needs a bridge branch *and* a resolver branch, or
   it saves and does nothing (the current state of every key in this document).
2. **The only channel into a runner is `RuntimeRunnerOptions`.** `RuntimeExecutionInput` carries
   `storageBinding` and `executorOptions`, and the workflow already forwards
   `runtimeRunnerOptions` verbatim (`deployment-execution-workflow.service.ts`, the
   `runtimeExecutionInput` literal). `executionLevelOptionsShape`
   (`packages/contracts/entities/src/entities/deployment/runtime-runner-options.schema.ts`) is
   spread into every union member, so one field there reaches all runners without a migration.
   Do **not** add a second option object.
3. **Defaults are applied without visibility.** `layersOf`
   (`apps/api/tier/project/src/modules/service/services/service-settings.service.ts`) copies every
   `spec.default` into the `default` layer before conditions are evaluated. A hidden child's
   default is therefore present in the resolved map. Consequence for this document: a child key
   that must be *absent* when its parent is off (autoscale) may still ship a default, but no
   consumer may treat "default present" as "enabled".
4. **A field the mapper drops is worse than a refused write.** Swarm's
   `toUpdateConfig` (`packages/docker/src/engine/swarm/swarm-spec.mapper.ts`) maps four fields;
   `swarmUpdateConfigSchema` has no `monitorMs`/`maxFailureRatio`. Any field added to a wire schema
   in this document needs a mapper assertion, or the setting is still a lie one layer lower.
5. **The registry validates shape, not semantics.** `validateSettings`
   (`packages/capabilities/src/validate.ts`) checks control types, options, a single `uniqueBy`
   column and spec-level checks. Cross-row rules, conditional cell requirements and path nesting
   do not exist yet; §5 lists the additions these areas need, and nothing more.

---

## 1. Volumes

### 1.1 Today, exactly

| Representation | Where | What reads it |
|---|---|---|
| `builderConfig.volumeMounts: string[]` | `runner-config.schema.ts` (`manual`/swarm fields) | `resolveEffectiveConfig` records the strings into `effectiveConfig.volumes`; **no runner mounts them** |
| `builderConfig.volumes: ServiceVolume[]` | `packages/contracts/entities/src/entities/configuration/service-volume.schema.ts` | svc-project preview teardown (`resolveSavedServiceVolumes`), not the plan; parity table says `pending` |
| `VolumeConfig[] = {mountPath,sizeGiB,node}` | `apps/dashboard/src/domains/service-config/model.ts` | the Runtime tab panel only; never saved |
| `services.metadata.storage` → `DeploymentStorageBinding` | `deployment.service.ts#resolveServiceStorageConfig` → `storage-policy-resolver-registry.service.ts` | docker `materializeStorageBinding` → `HostConfig.Binds`/`Mounts`; swarm `buildStorageMounts` → one service-keyed volume |

The engine-facing wire type already exists and is good:
`swarmMountSchema` (`packages/contracts/entities/src/entities/swarm/service.spec.schema.ts`):
`type: 'bind'|'volume'|'tmpfs'`, `source` (host path, volume name, empty for tmpfs), `target`,
`readOnly`, optional `tmpfs {sizeBytes,mode}`. `toDockerServiceSpec` maps it to
`ContainerSpec.Mounts`. Nothing in the settings registry produces it today.

### 1.2 The setting

One rows key. `kind` is the discriminant the row editor shows first, so one control covers all
three mount types without a union:

```ts
{
  key: 'runtime.volumes',
  section: 'runtime',
  label: 'Volumes',
  hint: 'Disks attached to every replica. Removing one leaves its data behind and unreachable.',
  order: 26,
  control: {
    kind: 'rows',
    ordered: true,
    uniqueBy: 'target',                 // composite uniqueness not needed: targets are unique outright (§5.4)
    columns: [
      { key: 'kind', label: 'Type', required: true, default: 'volume',
        control: { kind: 'select', options: [
          { value: 'volume', label: 'Named volume' },
          { value: 'bind',   label: 'Host path' },
          { value: 'tmpfs',  label: 'Memory (tmpfs)' },
        ] } },
      { key: 'name', label: 'Volume name', control: { kind: 'text', mono: true } },
      { key: 'source', label: 'Host path', control: { kind: 'text', mono: true, placeholder: '/srv/data' } },
      { key: 'target', label: 'Mount path', required: true,
        control: { kind: 'text', mono: true, placeholder: '/data' } },
      { key: 'readOnly', label: 'Read only', control: { kind: 'boolean' } },
      { key: 'propagation', label: 'Propagation', control: { kind: 'select', options: [
        { value: 'rprivate', label: 'rprivate (default)' },
        { value: 'private',  label: 'private' },
        { value: 'rshared',  label: 'rshared' },
        { value: 'shared',   label: 'shared' },
        { value: 'rslave',   label: 'rslave' },
        { value: 'slave',    label: 'slave' },
      ] } },
    ],
    checks: [ /* §1.5, evaluated once per row */ ],
  },
  mode: 'override',
  scope: 'environment',        // a staging mount may differ from production
  supports: { runner: ['swarm', 'docker'] },
  checks: [
    { code: 'volume-count', message: 'At most 32 mounts per service.',
      path: 'runtime.volumes', when: { op: 'count', key: 'runtime.volumes', cmp: 'gt', value: 32 } },
  ],
  binding: { consumer: 'plan', target: 'mounts' },
}
```

`name` and `source` are two columns on purpose: `name` is the volume identity (stable across
redeploys and visible in `docker volume ls`), `source` is a host path. The compiler collapses them
to the wire `source`:

```
name    = kind === 'volume' ? name : ''
source  = kind === 'bind'   ? source : ''
target  = target
readOnly= readOnly === true
tmpfs   = kind === 'tmpfs' ? {} : undefined      // engine defaults: 64 MiB, mode 1777
propagation = kind === 'bind' ? propagation : undefined
```

### 1.3 How it reaches the engine

```
runtime.volumes (rows)
  → applySettingsToSavedService:            builderConfig.mounts = rows
  → resolveDeploymentRequest:
      resolveEffectiveConfig:               effectiveConfig.mounts = wire rows
      resolveRuntimeRunnerOptions:          runtimeRunnerOptions.mounts = wire rows
  → deployment-execution-workflow:          runtimeExecutionInput.runtimeRunnerOptions (unchanged)
  → swarm  buildServiceMounts()             SwarmServiceSpecInput.mounts
        → toDockerServiceSpec()             ContainerSpec.Mounts
  → docker materializeConfiguredMounts()    HostConfig.Mounts
```

* **Resolver.** `resolveEffectiveConfig` replaces the `volumeMounts` line
  (`volumes: stringArrayField(builderConfig, 'volumeMounts')`) with
  `mounts: parseMountRows(builderConfig['mounts'])`; `resolveRuntimeRunnerOptions` adds
  `mounts` when non-empty. `effectiveConfig.mounts` is what the manifest records, so the impact
  preview and the deploy hash see the same bytes.
* **Wire.** Add `mounts: z.array(swarmMountSchema).optional()` and
  `placement` (§3) to `executionLevelOptionsShape`. `swarmMountSchema` gains
  `propagation` (bind only) so both runners read one type.
* **Swarm.** New `buildServiceMounts(input)` in `swarm-runner.helpers.ts`, called where
  `buildStorageMounts(input)` is called now (`swarm-runtime-runner.service.ts`, the `mounts:`
  property of `specInput`). It returns `[...configured, ...storage]` after the conflict rule of
  §1.4. The mapper needs one branch: `BindOptions: {Propagation}` when a bind row sets it.
* **Docker.** New `materializeConfiguredMounts(mounts)` beside `materializeStorageBinding` in
  `docker-runner.helpers.ts`. Configured rows go to `HostConfig.Mounts`, not `Binds`, because the
  string form cannot carry `BindOptions.Propagation`. The storage binding keeps its existing
  `Binds` path. `hostConfig` merges `Mounts: [...configured.mounts, ...storage.mounts]`.

### 1.4 Coexistence with `metadata.storage`

`metadata.storage` stays a **platform-managed** single binding, not a row:

* It is resolved by a provider chain (`storage-policy-resolver-registry.service.ts`) and its
  backend (`local|volume|nfs`) is a platform decision, not a service setting (20 §20.6.2 keeps
  "storage volumes backend choice" bespoke).
* On swarm it is always the service-keyed volume `deployer-storage-<serviceId>`
  (`buildStorageMounts`), which is what makes data survive a redeploy.
* Rule: **two mounts at one target is a deploy-time refusal, not a last-wins merge.** Both runners
  know both lists, so `buildServiceMounts` (swarm) and the docker `hostConfig` builder throw
  `RuntimeInvalid` naming the target when a configured row and the storage binding collide. The
  resolver cannot perform this check because the binding is resolved in `deployment.service.ts`,
  after `resolveDeploymentRequest`.
* Migration never converts the binding into a row (§1.7): a converted binding would lose the
  provider chain and the stable service key.

### 1.5 Rules

Spec-level and row-level, each enforced at the write boundary and re-checked by the compiler
because a legacy row can bypass the writer.

| # | Rule | Where | Issue code |
|---|---|---|---|
| V1 | `target` is required, absolute (`^/`), not `/` itself | row check | `check` (`path: runtime.volumes[i].target`) |
| V2 | `target` is not under `/proc` or `/sys`; not under `/dev` unless `kind=tmpfs` | row check | `check` |
| V3 | `target` is not `/run/secrets` (it would shadow swarm secret mounts) | row check | `check` |
| V4 | no two targets overlap at a `/` boundary (`/data` vs `/data/db`) | row check, `nested-path` (§5.3) | `check` on the later row |
| V5 | `target` unique across rows | `uniqueBy: 'target'` | `duplicate` |
| V6 | `name` is required when `kind=volume`, matches `^[a-zA-Z0-9][a-zA-Z0-9_.-]{0,63}$` | row check | `check` |
| V7 | `source` is required when `kind=bind`, absolute (`^/`) | row check | `check` |
| V8 | `propagation` only with `kind=bind` | row check | `check` |
| V9 | at most 32 rows | spec check (`count`) | `check` |
| V10 | configured row vs storage binding: same target → deploy refusal | both runners | `RuntimeInvalid` |

V2/V3 exist because Docker accepts these mounts and then the container loses its `/proc`, its
secrets, or the health probe's body file. A write-time refusal is the only place the operator can
still see the reason.

V4 is the rule Docker does not have: both mounts are created, the inner one shadows the outer, and
the service appears to write to a directory nobody reads.

### 1.6 Impact

`WorkloadArtifacts.mounts` already exists; the diff keys mounts by `type:target`
(`packages/capabilities/src/artifacts.ts`, `mountKey`). That key is wrong for two cases this
document introduces: a **source change** at the same target, and a **readOnly/propagation**
change, both invisible today. Split identity from content:

```
identity = `${type}:${target}`
content  = `${source}:${readOnly ? 'ro' : 'rw'}:${propagation ?? ''}`
```

* identity removed → `destructive` + `confirmation`, explanation names the target and says the
  data is no longer reachable (**already implemented** for `mounts`; keep the wording);
* identity added → `rollout`, or `recreate` on docker (the existing `recreate` flag);
* same identity, different content → `rollout` (no data-loss claim);
* renaming `target` = remove + add → `destructive`, which is correct and already the behaviour.

Also fix the two preview builders. `settings-impact.ts#artifactsOf` (runtime tier) derives mounts
from the legacy `effectiveConfig.volumes` strings, where `source` and `target` are the same string,
so identity and content are both meaningless; `service-settings.service.ts#artifactsOf` (project
tier) claims `mounts: []`. Until both read `effectiveConfig.mounts`, a mount change previews as
`noop` while the deploy replaces the container — the exact "lying preview" 20c §0 warns about.

Severity summary: `destructive` (removal/rename), `rollout` (add/content, swarm),
`recreate` (any mount change on docker).

### 1.7 Migration

| Legacy | Row mapping |
|---|---|
| `builderConfig.volumeMounts[i] = "[src:]tgt[:ro]"` | split on `:`; `src` starting `/` → `kind=bind, source=src`; a bare name → `kind=volume, name=src`; no src → a **generated** name `deployer-<serviceId12>-<targetSlug>`; `ro` → `readOnly: true`; `target` = last path segment before `ro` |
| `builderConfig.volumes: ServiceVolume[]` | `type` → `kind`; `name` → `name`; a host path in `source` → `kind=bind, source`; `readOnly` copied; `shareWithPreviews` is dropped with a warning (previews share the stable volume through `previewVolumeName`, not through this flag) |
| `metadata.storage` | **not migrated**; it stays the single binding (§1.4) |
| browser `VolumeConfig[]` | not migrated; delete the panel (never persisted) |

A source-less legacy mount never actually existed on the engine (the runner never mounted
`volumeMounts`), so generating a name for it cannot orphan data. Record that in the migration
report instead of a warning that implies loss.

Typed `builderConfig.volumes` also feeds preview teardown; that call site
(`resolveSavedServiceVolumes` in `apps/api/tier/project/src/modules/service/services/service.service.ts`)
must switch to `runtime.volumes` in the same change, or deleting a service stops finding the
volumes it used to remove.

### 1.8 Tests

Unit:

* `packages/capabilities/src/validate.spec.ts`: V6 no name on a volume row → one issue on
  `runtime.volumes[0].name`; V7 bind without source → one issue; V2 `/proc` → one issue, tmpfs at
  `/dev/shm` → none; V4 `/data` + `/data/db` → one issue on row 2, `/data` + `/database` → none;
  V8 propagation on a volume row → one issue; V9 33 rows → one issue.
* `packages/contracts/entities/src/__tests__/settings-registry.spec.ts`: `validateRegistry()`
  returns `[]`; every `$row.*`/`$rows[*].*` reference inside a row check names a declared column
  (the new registry check from §5.3), and the spec's `uniqueBy` names a column.
* `deployment-request-resolution.spec.ts`: `builderConfig.mounts` with one bind row →
  `runtimeRunnerOptions.mounts` and `effectiveConfig.mounts` carry the same row; no mounts →
  neither key appears.
* `swarm-runtime-runner.service.spec.ts`: two configured mounts + a storage binding →
  `ContainerSpec.Mounts` has three entries and the storage one is last; a configured row whose
  target equals the binding's `mountPath` → the execute effect fails with the target in the
  message.
* `docker-runtime-runner.service.spec.ts`: a bind row with `propagation: 'rshared'` →
  `HostConfig.Mounts[0].BindOptions.Propagation === 'rshared'`; a tmpfs row → `TmpfsOptions`
  present and `HostConfig.Binds` still holds only the storage path.
* `packages/capabilities/src/artifacts.spec.ts`: removing a mount → `destructive` +
  `confirmation`; changing only `source` at the same target → `rollout`, never `destructive`;
  docker runner → `recreate` for an added mount.
* `settings-to-service-config.spec.ts`: a `runtime.volumes` patch lands in
  `builderConfig.mounts`; `unset` clears it rather than leaving `[]` when it was absent.

Browser (`qa/cases/settings.mjs`, registered in `qa/cases.mjs`):

```js
{
  id: 'SETTINGS-VOLUMES-01',
  area: 'update',
  title: 'Add a named volume and see the mount in the impact report',
  preconditions: 'The service uses the swarm runner; settings are editable.',
  steps: [
    ['goto', '/services/{{serviceId}}/settings'],
    ['click', 'Add row'],
    ['fill', 'Volume name', 'appdata'],
    ['fill', 'Mount path', '/data'],
    ['click', 'Preview impact'],
    ['assertText', 'container.mount'],
    ['assertText', 'New mounts: /data'],
    ['click', 'Save'],
  ],
  assert: [['apiGet', '/api/services/{{serviceId}}/settings', 200]],
}
```

The row inputs currently share one `aria-label` per column, so `fill` always hits row 1. Before a
multi-row scenario, make the editor label rows (`"Mount path 2"`), as `runtime-view.tsx` already
does for its mock panel.

---

## 2. Ports

### 2.1 Today, exactly

* `services.port` is the primary container port. `resolveEffectiveConfig` computes
  `port = service.port ?? builderConfig.ports[0] ?? null`.
* `builderConfig.ports: number[]` is only a fallback source for that same value.
* `services.portMappings: ServicePortMapping[] = {name?, containerPort, hostPort?, protocol}` is
  copied into `effectiveConfig.portMappings` **and** `runtimeRunnerOptions.portMappings`.
* **No runner publishes it.** Docker builds no `PortBindings`/`ExposedPorts`. Swarm sets
  `endpointPorts` from `workloadHealthcheck.endpointPort`, i.e. from the *health probe's* port
  (`swarm-runtime-runner.service.ts`, the `endpointPorts:` property). A service with no health
  check gets no endpoint port at all; a service whose probe port differs from its app port
  publishes the probe's port.
* The ingress target is the same value by a third route: `resolveServiceHealthCheck` falls back to
  `effectiveConfig.port`, and the workflow passes `healthCheck.port` to
  `domainRoutingService.syncServiceRoutes`.

So changing the primary port already moves the route, but nothing publishes the container port on
either runner — the route works only because Traefik on the overlay reaches the task IP, and on
docker it does not.

### 2.2 The setting

Two keys: the primary (one number, the routing identity) and the entries (rows, the publications).

```ts
{
  key: 'runtime.ports.primary',
  section: 'runtime',
  label: 'Primary port',
  hint: 'The port the app listens on. The route and the health probe target it.',
  order: 24,
  control: { kind: 'number', min: 1, max: 65535 },
  mode: 'override',
  scope: 'service',
  binding: { consumer: 'plan', target: 'port' },
},
{
  key: 'runtime.ports.entries',
  section: 'runtime',
  label: 'Ports',
  hint: 'Ports the container exposes. A host port publishes it: on docker it binds the node, on swarm it is the published port.',
  order: 25,
  control: {
    kind: 'rows',
    ordered: true,
    uniqueBy: 'containerPort',
    columns: [
      { key: 'containerPort', label: 'Container port', required: true,
        control: { kind: 'number', min: 1, max: 65535 } },
      { key: 'hostPort', label: 'Host port', control: { kind: 'number', min: 1, max: 65535 } },
      { key: 'protocol', label: 'Protocol', default: 'tcp',
        control: { kind: 'select', options: [
          { value: 'tcp', label: 'TCP' }, { value: 'udp', label: 'UDP' }] } },
      { key: 'mode', label: 'Publish mode',
        control: { kind: 'select', options: [
          { value: 'ingress', label: 'Ingress (every node)' },
          { value: 'host',    label: 'Host (the task node only)' }] } },
      { key: 'name', label: 'Name', control: { kind: 'text' } },
    ],
    checks: [ /* §2.5 */ ],
  },
  mode: 'override',
  scope: 'service',
  supports: { runner: ['swarm', 'docker'] },
  binding: { consumer: 'plan', target: 'portMappings' },
}
```

`mode` requires one wire change: `servicePortMappingSchema`
(`packages/contracts/entities/src/entities/service/process.schema.ts`) gains
`publishMode: z.enum(['ingress','host']).optional()`. It is `.strict()`, so an optional field is a
backwards-compatible addition; the swarm mapper already accepts `publishMode` on
`swarmEndpointPortSchema`.

20f §4 classifies `services.portMappings` as "no key" because publishing was an aggregate
concern. This document overrides that for the container side: the resolver already reads the column
into `runtimeRunnerOptions.portMappings`, the runners ignore it, and 20f's own issue #16 says
`route`/`destructive` are unreachable without a port key. Exposure (which client may reach the
port, how far up the tree) stays the `service_ports` aggregate.

### 2.3 How it reaches the engine

* **Resolver.** `resolveEffectiveConfig` keeps `port`/`ports` but computes the fallback from the
  rows: `port = service.port ?? entries[0].containerPort ?? null`, and `ports` becomes
  `entries.map(e => e.containerPort)` for the manifest. `runtimeRunnerOptions.portMappings` comes
  from the same column the bridge writes, so one source.
* **Docker.** New `materializePortPublications(mappings)` in `docker-runner.helpers.ts`, returning
  `{ ExposedPorts, PortBindings }`:
  `ExposedPorts = { '3000/tcp': {} }`; `PortBindings = { '3000/tcp': [{ HostPort: '8080' }] }` only
  when `hostPort` is set. Passed at container create (`ExposedPorts` top-level,
  `PortBindings` inside `HostConfig`). `mode` is ignored on docker: a host port binds the node the
  container runs on, which is exactly `host` semantics.
* **Swarm.** New `buildEndpointPorts(input)` in `swarm-runner.helpers.ts`, replacing the
  healthcheck-only expression and reading `runtimeRunnerOptions.portMappings`:
  non-empty → one endpoint port per row (`targetPort`, `publishedPort = hostPort`,
  `protocol`, `publishMode = mode`); otherwise fall back to the healthcheck's `endpointPort`.
  The route still targets the primary through `syncServiceRoutes`, unchanged.
* **Route.** `syncServiceRoutes` already receives `healthCheck.port`; no new call site. The fallback
  chain in `resolveServiceHealthCheck` keeps `probePort ?? effectiveConfig.port`.

### 2.4 Conflicts with the primary port

* `primary` is the **routing identity**: it is what the health probe defaults to and what Traefik
  forwards to. `entries[].containerPort` is an exposure list. A container port that is not in
  `entries` is legal (Docker's `EXPOSE` is advisory); so membership is **not** required, and no
  `member` op is needed.
* `primary` absent → `entries[0].containerPort` becomes the primary. That makes the first row
  order-sensitive: the registry marks the control `ordered: true`, and the preview must emit a
  `route` item when the **effective** primary changes, not only when the key does.
* `primary` may equal an entry's `containerPort` (common): then the entry adds the publication of
  the routed port. No special case.
* A protocol-aware duplicate (`3000/tcp` twice, or two `8080/tcp` host ports) is not expressible
  with one `uniqueBy`; the compiler calls the existing `serviceTopologyIssues(...)` on the
  compiled `portMappings` and throws `RuntimeInvalid` with its message. The registry's
  `uniqueBy: 'containerPort'` covers the form; the function covers the boundary.

### 2.5 Rules

| # | Rule | Where | Issue / failure |
|---|---|---|---|
| P1 | `containerPort` required, 1..65535 | control + `required` | `range` / `check` |
| P2 | `hostPort`, when set, 1..65535 | control | `range` |
| P3 | `containerPort` unique | `uniqueBy` | `duplicate` |
| P4 | `mode=host` requires `hostPort` | row check | `check` |
| P5 | `primary`, when set, is 1..65535 | control | `range` |
| P6 | protocol-aware container/host duplicates | compiler (`serviceTopologyIssues`) | `RuntimeInvalid` |
| P7 | at most 32 rows | spec check (`count`) | `check` |

P4 exists because swarm rejects `PublishMode: host` without a `PublishedPort`, and docker would
silently ignore it — one refusal instead of two different engine errors.

### 2.6 Impact

`WorkloadArtifacts.ports` already compares `{container, published}` and emits
`container.ports`/`rollout` (or `recreate` on docker). Two additions:

1. **Route severity for the primary.** Add `routeTargetPort?: number | null` to
   `WorkloadArtifacts` and emit
   `{severity:'route', artifact:'ingress.target_port', explanation:'The routed port changes from X to Y; the ingress backend is updated without replacing tasks.'}`
   when it differs. `settings-impact.ts` and `service-settings.service.ts` fill it from
   `effectiveConfig.port` (effective primary) — never from the key alone, because the fallback
   moves it.
2. **Removed publication.** Keep `rollout` for the port list, and append the notice
   "the host port closes" (a `notices` entry, not a second severity). A closed host port is not a
   health target change, so it must not be `route`.

Severity summary: `route` + `rollout` for the effective primary, `rollout`/`recreate` for the
entry list.

### 2.7 Migration

| Legacy | Key |
|---|---|
| `services.port` | `runtime.ports.primary` |
| `builderConfig.ports[]` | `runtime.ports.entries[].containerPort` (protocol `tcp`, no host port) |
| `services.portMappings` | `runtime.ports.entries[]` unchanged (`name`, `hostPort`, `protocol`; `publishMode` when stored) |
| `service_ports` / `service_bindings` | **not migrated** — exposure is another aggregate (20 §20.6.2) |
| `healthCheckPort` | stays a health key; do not fold it into the primary (a probe may target a metrics port) |

Keep the columns until the publication exists on both runners, otherwise the write is inert.

### 2.8 Tests

Unit:

* `deployment-request-resolution.spec.ts`: `port: 3000` + one entry `{containerPort: 3000,
  hostPort: 8080, protocol: 'tcp'}` → `effectiveConfig.port === 3000`,
  `runtimeRunnerOptions.portMappings[0].hostPort === 8080`; no `port` and one entry `4000` →
  `effectiveConfig.port === 4000`.
* `docker-runtime-runner.service.spec.ts`: a mapping with `hostPort` →
  `HostConfig.PortBindings['3000/tcp']` = `[{HostPort:'8080'}]` and `ExposedPorts['3000/tcp']`
  present; a mapping without `hostPort` → `ExposedPorts` only, no `PortBindings` entry.
* `swarm-runtime-runner.service.spec.ts`: two entries → `EndpointSpec.Ports` has two entries with
  `TargetPort`/`PublishedPort`; no entries and a probe on 3000 → one entry, exactly today's
  behaviour; no entries and no probe → `Ports` absent.
* `deployment-execution-workflow.service.spec.ts`: `syncServiceRoutes` is called with
  `port === effectiveConfig.port` when the probe port is unset (regression of the fallback).
* `packages/capabilities/src/artifacts.spec.ts`: changing `routeTargetPort` → a `route` item with
  `artifact: 'ingress.target_port'`, and no `container.ports` change when the list is identical.

Browser:

```js
{
  id: 'SETTINGS-PORTS-01',
  area: 'update',
  title: 'Change the primary port and see the route consequence before saving',
  preconditions: 'The service has a domain mapping; settings are editable.',
  steps: [
    ['goto', '/services/{{serviceId}}/settings'],
    ['fill', 'Primary port', '8080'],
    ['click', 'Preview impact'],
    ['assertText', 'ingress.target_port'],
    ['assertText', 'The routed port changes'],
    ['click', 'Save'],
  ],
  assert: [['apiGet', '/api/services/{{serviceId}}/settings', 200], ['assertText', '8080']],
}
```

---

## 3. Placement

### 3.1 Today, exactly

`resolvePlacement` (`swarm-runner.helpers.ts`) reads `executorOptions.labels['deployer.placement']`
and calls `toSwarmPlacement` (`packages/swarm/src/placement/node-placement.ts`) for one of four
presets: `default`, `dedicated`, `exclude-ingress`, `prefer-region`. Two facts make that path dead:

* `sanitizeExecutorLabels` runs `assertExecutorLabelAllowed`, and
  `RESERVED_LABEL_PREFIXES = ['deployer.','traefik.']` refuses every `deployer.*` key;
* no producer writes it: `resolveExecutorOptions` builds `{startupCommand, environmentVariables,
  secretRefs}` and nothing else.

So every deployment runs the default policy. The rows-shaped placement UI is browser-only
(`model.ts#Constraint`, runtime-view panel), and group `placement.regions` is dashboard-only.

### 3.2 The setting

```ts
{
  key: 'runtime.placement.policy',
  section: 'runtime',
  label: 'Placement',
  hint: 'Keep the service on shared nodes, off ingress nodes, or spread across regions.',
  order: 66,
  control: { kind: 'select', options: [
    { value: 'default', label: 'Shared nodes (default)' },
    { value: 'exclude-ingress', label: 'Never on ingress nodes' },
    { value: 'prefer-region', label: 'Spread across regions' },
    { value: 'dedicated', label: 'This project only' },
  ] },
  default: 'default',
  mode: 'override',
  scope: 'service',
  supports: { runner: ['swarm'] },
  binding: { consumer: 'plan', target: 'placement.policy' },
},
{
  key: 'runtime.placement.constraints',
  section: 'runtime',
  label: 'Placement constraints',
  hint: 'Hard rules: a task only runs on a node that matches every row.',
  order: 67,
  control: {
    kind: 'rows',
    ordered: true,
    columns: [
      { key: 'key', label: 'Node attribute', required: true,
        control: { kind: 'text', mono: true, placeholder: 'node.labels.deployer.region' } },
      { key: 'operator', label: 'Is', default: '==',
        control: { kind: 'select', options: [
          { value: '==', label: 'equal to' }, { value: '!=', label: 'not equal to' }] } },
      { key: 'value', label: 'Value', required: true,
        control: { kind: 'text', mono: true, placeholder: 'eu-west' } },
    ],
    checks: [ /* §3.5 */ ],
  },
  mode: 'override',
  scope: 'service',
  supports: { runner: ['swarm'] },
  checks: [
    { code: 'placement-constraint-count', message: 'At most 8 constraints.',
      path: 'runtime.placement.constraints',
      when: { op: 'count', key: 'runtime.placement.constraints', cmp: 'gt', value: 8 } },
  ],
  binding: { consumer: 'plan', target: 'placement.constraints' },
},
{
  key: 'runtime.placement.preferences',
  section: 'runtime',
  label: 'Spread tasks across',
  hint: 'Soft rule: the scheduler prefers nodes with fewer replicas of this service.',
  order: 68,
  control: {
    kind: 'rows',
    ordered: true,
    uniqueBy: 'spreadBy',
    columns: [
      { key: 'spreadBy', label: 'Node attribute', required: true,
        control: { kind: 'text', mono: true, placeholder: 'node.labels.deployer.region' } },
    ],
  },
  mode: 'override',
  scope: 'service',
  supports: { runner: ['swarm'] },
  checks: [
    { code: 'placement-preference-count', message: 'At most 3 spread preferences.',
      path: 'runtime.placement.preferences',
      when: { op: 'count', key: 'runtime.placement.preferences', cmp: 'gt', value: 3 } },
  ],
  binding: { consumer: 'plan', target: 'placement.preferences' },
}
```

`policy` keeps the four presets `toSwarmPlacement` already implements. `constraints` and
`preferences` are additive rows: presets stay the coarse switch, rows are the precise one. There is
no free-form expression anywhere — the compiler concatenates `key`, `operator`, `value`.

### 3.3 Mapping

| Setting | Swarm |
|---|---|
| `policy` | `toSwarmPlacement({policy, tenantId: projectId})` → base constraints/preferences |
| `constraints[i]` | `"${key} ${operator} ${value}"` appended verbatim |
| `preferences[i]` | `{spreadDescriptor: spreadBy}` appended |
| platform | `NON_CONTROL_CONSTRAINT` (`node.labels.deployer.node.role != control`) is always first, never removable |

Wire shape (one channel, both runners ignore it unless they are swarm):

```ts
placement?: {
  policy?: 'default' | 'dedicated' | 'exclude-ingress' | 'prefer-region'
  constraints: readonly string[]      // ≤ 8
  preferences: readonly { spreadDescriptor: string }[]  // ≤ 3
}
```

`resolvePlacement` reads `input.runtimeRunnerOptions?.placement` instead of the label. The label
read is deleted in the same change: it is unreachable, and keeping it invites a future producer to
bypass the reserved-prefix guard.

### 3.4 Allowed keys and safety

| Key family | Allowed | Why |
|---|---|---|
| `node.labels.<name>` | yes, `<name>` matches `^[a-zA-Z0-9][a-zA-Z0-9_.-]{0,127}$` | operator-defined labels; `deployer.region`, `deployer.ingress`, `deployer.node.role` live here |
| `node.role` | yes (`==`/`!=` `manager`/`worker`) | engine built-in |
| `node.id` | yes | pinning a task to one engine; allowed but warned (below) |
| `node.hostname` | yes | same, readable form |
| `node.platform.os`, `node.platform.arch` | yes | `linux`/`arm64` mixed clusters |
| `engine.labels.<name>` | yes, same name regex | engine feature labels (e.g. `engine.labels.operatingsystem`) |
| anything else, or a string containing whitespace, `"`, `,`, `=` | **no** | it would concatenate into a second constraint |

Safety rules, in addition to the row-check shape rules of L1/L3:

* **S1** `value` matches `^[A-Za-z0-9_.:/-]{1,128}$` — no whitespace, quotes, commas, equals.
  This is what makes string concatenation injection-free; a `matches` row check is enough.
* **S2** `node.labels.deployer.node.role == control` is refused: the base constraint already says
  `!= control`, so the pair can never schedule. The form explains it instead of saving a service
  that never starts.
* **S3** `node.id == <id>` with `runtime.replicas > 1` produces a `notices` entry ("only one task
  can run on that node"), not a refusal: a stateful single replica is a legitimate use.
* **S4** a `dedicated` policy combined with an explicit `node.labels.deployer.tenant.*` row is
  refused as a duplicate; the policy already derives the tenant from the project.
* **S5** a constraint that names `deployer.placement` (the old label) is refused: it is not a node
  label, and the old label channel is gone.
* **S6** `preferences` are soft: spreading across a label no node carries is a no-op, not an
  error. Do not validate the label's existence — the node set is not a setting fact.

### 3.5 Rules

| # | Rule | Where |
|---|---|---|
| L1 | `key` matches the allowed families and the name pattern | row check (`matches`) |
| L2 | `operator` is `==` or `!=` | select |
| L3 | `value` matches S1 | row check (`matches`) |
| L4 | ≤ 8 constraints, ≤ 3 preferences | spec checks (`count`) |
| L5 | S2/S4/S5 conflicts refused | spec checks / compiler |
| L6 | `spreadBy` matches the allowed families | row check |

### 3.6 Impact

`container.placement` already exists and already produces `rollout` (docker: `recreate`) when
`placement` changes (`artifacts.ts`). Two things must change for it to ever fire:

* `settings-impact.ts#artifactsOf` and `service-settings.service.ts#artifactsOf` hardcode
  `placement: null`; fill both from the resolved options / rows.
* the projection must include the platform base constraint, so "policy default → explicit
  default" is `noop` while `default → exclude-ingress` is a real change. Derive it with the same
  `toSwarmPlacement` call the runner uses, not by comparing raw rows.

Severity: `rollout` on swarm, `recreate` on docker.

### 3.7 Migration

| Legacy | Key |
|---|---|
| browser `Constraint[]` | never stored — nothing to migrate; delete the panel |
| `group_settings['placement.regions']` | the first value becomes `runtime.placement.policy='prefer-region'` plus one preference row on `node.labels.deployer.region`; the remaining values are dropped with a notice (the plan can spread on one descriptor) |
| executor label `deployer.placement` | never written — read path deleted, no data to migrate |

### 3.8 Tests

Unit:

* `packages/swarm/src/placement/node-placement.spec.ts`: `toSwarmPlacement` cases unchanged; the
  `parsePlacementPolicyLabel` cases are deleted with the label read.
* `deployment-request-resolution.spec.ts`: a `builderConfig.placement` value →
  `runtimeRunnerOptions.placement` identical; no placement → key absent.
* `swarm-runtime-runner.service.spec.ts`: policy `exclude-ingress` + one constraint row →
  `Placement.Constraints` is `[non-control, 'node.labels.deployer.ingress != true', 'node.role == worker']`
  in that order (platform base, then policy preset, then rows); preferences →
  `Placement.Preferences` with the spread descriptor.
* `packages/capabilities/src/validate.spec.ts`: `node.id == abc` with replicas 3 → no issue but a
  notice from the impact projection; `node.labels.deployer.node.role == control` → issue;
  `key` containing `"` or a space → issue; 9 constraints → issue.
* `packages/capabilities/src/artifacts.spec.ts`: `default` on both sides → `noop`; a new
  constraint → one `container.placement` item.

Browser:

```js
{
  id: 'SETTINGS-PLACEMENT-01',
  area: 'update',
  title: 'Pin tasks to worker nodes and preview the placement rollout',
  preconditions: 'The service uses the swarm runner.',
  steps: [
    ['goto', '/services/{{serviceId}}/settings'],
    ['click', 'Add row'],
    ['fill', 'Node attribute', 'node.role'],
    ['choose', 'Is', 'equal to'],
    ['fill', 'Value', 'worker'],
    ['click', 'Preview impact'],
    ['assertText', 'container.placement'],
    ['assertText', 'Tasks may move to other nodes'],
  ],
}
```

---

## 4. Autoscaling

### 4.1 Decision

**Ship the keys with `binding.consumer: 'none'`; do not ship them settable.** A toggle that saves
a policy no loop reads is the same lie as the current browser panel. `validateSettings` refuses a
`none` value, the form renders it with the reason (it already has that branch), and the write path
leaves the row out of `service_settings`. Flip the binding in the change that lands the loop, not
before.

This is the one place in this document where "real" is not achieved in this slice, and the reason
is measurable: the platform has **no per-replica CPU/memory signal that spans nodes**.

### 4.2 Shape (declared, refused)

```ts
runtime.autoscale.enabled                  boolean  default false        order 70
runtime.autoscale.min                      number   0..100 default 1    order 71  scope environment
runtime.autoscale.max                      number   1..100 default 10   order 72  scope environment
runtime.autoscale.targetCpuPercent         number   10..95 default 70   order 73  scope environment
runtime.autoscale.targetMemoryPercent      number   10..95 (no default) order 74  scope environment
runtime.autoscale.scaleUpCooldownSeconds   quantity seconds default 60 order 75
runtime.autoscale.scaleDownCooldownSeconds quantity seconds default 300 order 76
```

All seven carry:

```ts
binding: {
  consumer: 'none',
  reason: 'No autoscaler samples per-replica CPU/memory across nodes; the only actuator is DeploymentScaleService.scale (20d §4.3).',
}
```

Conditions and checks, ready for the flip:

* children (`min`, `max`, `targetCpuPercent`, `targetMemoryPercent`, cooldowns):
  `appliesWhen: { op: 'truthy', key: 'runtime.autoscale.enabled' }`;
* `min`: `enabled` × `compare['runtime.autoscale.min','runtime.autoscale.max']='gt'` → refuse;
* `max`: `compare['runtime.autoscale.max','runtime.replicas']='lt'` → refuse (the policy cannot sit
  below the desired count) — only once `runtime.replicas` is the desired count in the same layer;
* `enabled`: `disabledWhen: { op: 'primitive', values:
  ['database','cache','queue','object-storage','search'] }` — a stateful primitive is never
  scaled; `supports: { runner: ['swarm'] }` (only swarm converges a count);
* all: `!!enabled && !set(key)` → one `check` issue per missing key. `validateSettings` evaluates
  spec checks on absent keys today, and `unset`/`truthy` exist, so no `requires-all` op is needed.

Add `disabledReason?: string` to `SettingSpec` so S2/`primitive` refusals can name the rule; today
`availabilityOf` hardcodes "This value is fixed by the rule above" for every `disabledWhen`.

### 4.3 What a real autoscaler needs

| Piece | Exists? | Where |
|---|---|---|
| an actuator | **yes** | `DeploymentScaleService.scale` (`deployment-scale.service.ts`): resolves the swarm service from the last successful deployment's `swarmIdentity`, enforces the environment replica range, calls `docker.swarmServices.scale` |
| a decision loop | no | the pattern to copy is `deployment-retention.service.ts`: a `Schedule.spaced` fiber with a shutdown handle, registered as a provider |
| per-replica CPU/memory | **partly** | `DockerContainerMetricsStreamService` (`apps/api/tier/runtime/src/modules/docker/domains/containers/events/`) emits `{cpu, memory}` percent per container every 400 ms via `systeminformation` — **only for containers on the host running the API** |
| cross-node aggregation | no | `cluster_node_metrics` (fleet) is node-level, not per service |
| request rate (RPS) | no | no Traefik metrics/access-log consumer exists; do not add a `targetRps` key |
| cooldown / hysteresis state | no | needs a small store; the swarm service's current replica count is the state of record |
| bounds | yes | `RuntimeConfigurationAccessorService` resolves the environment replica range (`{min,max}`), the same source `scale` enforces |
| a system-capable scale path | no | `scale` requires `requesterId` + `requesterPlatformRole` and asserts write access; a loop has no user |

The honest conclusion: the loop is feasible, but only after (a) a per-task metric source and (b) a
system actor for `scale` exist. Neither is a settings change.

### 4.4 Minimum viable implementation

When that work is scheduled, the smallest version that makes the setting true:

1. `DeploymentAutoscaleService` (new file, same folder as `deployment-scale.service.ts`) with
   `static live` and a `schedule()` registration copied from `DeploymentRetentionService`.
2. Every `AUTOSCALE_INTERVAL_MS` (30 s), for each saved service with
   `runtime.autoscale.enabled` and `runner = swarm`:
   * read the resolved settings for the service (`service_settings` → same resolver the settings
     page uses) to get `min|max|targetCpu|targetMemory|cooldowns`;
   * read the desired count from the swarm service (`inspect`) and the per-task CPU from the
     metric source;
   * `desired = clamp(ceil(current × observed / target), min, max)`;
   * skip if the last scale in that direction was inside the cooldown, or if `desired == current`;
   * call a new `scaleAsSystem(serviceId, replicas)` on `DeploymentScaleService` that reuses the
     same bounds enforcement and skips only the access assertion.
3. Metric source for the MVP: sum the task containers' CPU over the tasks that report (on a
   single-node swarm this is all of them; on multi-node it is a lower bound). Gate the loop behind
   a capability fact (`CapabilityFacts` gains `perTaskMetrics: boolean`) and refuse to enable
   autoscaling when it is false, rather than computing from a partial sample.
4. Flip `runtime.autoscale.*` bindings from `consumer: 'none'` to
   `{ consumer: 'controller', target: 'autoscale' }` in the same change, and add `'controller'` to
   `SettingBinding['consumer']` (the loop reads the saved settings, not the deploy plan, so `plan`
   would be a lie).
5. Persist nothing in the MVP. Cooldowns are in-memory; a restart re-samples. Document that
   ceiling in a `ponytail:` comment on the loop and upgrade to a `deployment_autoscale_state` row
   when cooldown accuracy matters.

### 4.5 Impact and tests

Impact: `noop` until the loop can act. A min/max-only change never replaces tasks, so a `scale`
item must come from the loop's action, not from the diff — the diff cannot see a future scaling
decision. When the loop lands, the settings preview says "autoscaling policy changes; the scaler
acts within ≤30 s" as a `notices` line, severity `noop`.

Tests now (keys only):

* `packages/capabilities/src/validate.spec.ts`: every autoscale key with a value →
  `not-settable` naming the reason; `enabled: false` → no issues; `min=5,max=2` → the
  `compare` check (assert the planned rule even while the key is refused, so the flip is a
  one-line change).
* `packages/contracts/entities/src/__tests__/settings-registry.spec.ts`: `validateRegistry()`
  returns `[]`; each `none` binding has a reason (already enforced).
* `settings-to-service-config.spec.ts`: a patch naming an autoscale key is refused upstream by
  validation, so the bridge must ignore it (assert the builder config is unchanged).

Browser:

```js
{
  id: 'SETTINGS-AUTOSCALE-01',
  area: 'update',
  title: 'Autoscaling is shown as not configurable, with the reason',
  preconditions: 'The service uses the swarm runner.',
  steps: [
    ['goto', '/services/{{serviceId}}/settings'],
    ['assertText', 'Autoscaling'],
    ['assertText', 'No autoscaler samples per-replica CPU/memory across nodes'],
  ],
}
```

When the loop lands, this case becomes the scale scenario: set `min 2`, `max 6`, `target 70`,
`apiGet` the settings view, and assert the persisted rows — plus a unit test on the decision
function (`decideReplicas(current, observed, target, bounds, cooldown) → number`) where the
arithmetic lives.

---

## 5. Registry support these four need

Three additions and one bookkeeping rule, each used by at least one row above. All in
`packages/capabilities`; `entities/settings/specs.ts` only consumes the resulting
`SettingSpec`.

### 5.1 `RowColumn.required`

```ts
export type RowColumn = {
  readonly key: string
  readonly label: string
  readonly control: SettingControl
  readonly required?: boolean       // NEW
  readonly default?: Json           // NEW: a new row starts with it
}
```

`validate.controlIssue` emits `{code:'check', path:`${path}[i].${col.key}`}` when a required cell
is absent. `validateRegistry` refuses `required` on a boolean control (always present) and checks a
column `default` against its options, the same way it checks a spec's — a registry error, not a
form quirk.

### 5.2 `RowsControl.checks`

```ts
export type RowCheck = {
  readonly code: string
  readonly message: string
  readonly when: Condition         // `$row` / `$rows[*]` bound
  readonly path: string            // must start with `$rows[$index].`
}
// on RowsControl:
readonly checks?: readonly RowCheck[]
```

Evaluated once per row, with the failing row's cells bound to `$row.<column>`; `path` is resolved
with the failing index. Hidden rows specs produce no row issues (reuse the `availabilityOf`
branch). For the symmetric `nested-path` relation only the row with the higher index reports, so
one overlap yields one issue (20c §5.3's "second duplicate" convention).

### 5.3 `nested-path` (the only new op)

```ts
| { readonly op: 'nested-path'
    readonly keys: readonly [string, string] }   // [cell, list projection]
```

True when the first operand (a `$row.target`) and **any** element of the second
(`$rows[*].target`) overlap at a `/` boundary and are not equal. `/data` vs `/data/db` → true;
`/data` vs `/database` → false; trailing slashes normalised; non-strings are false. This resolves
20c §5.3's ambiguity (it said "whole list projected", the evaluator needs a scalar on one side).

No `member` op is added: §2.4 shows primary ∈ entries is not a real invariant.

### 5.4 `uniqueBy` composite (deferred)

`uniqueBy: string | readonly string[]` is **not** needed after §2.4/§1.5: mounts are unique by
target and ports by container port, and the protocol-aware rule is already a function
(`serviceTopologyIssues`). Add it only when a real composite appears; the compiler check is
stronger because it can express `${protocol}/${port}`.

### 5.5 DSL bookkeeping

* `conditionKeys` must skip `$`-prefixed keys, and `validateRegistry` must verify they name a
  declared column of the enclosing rows control (`$row.x`, `$rows[*].x`) — otherwise the declared-key
  check would reject every row check.
* `availableWhen`/variant availability stays out of scope (20c §5.2): no row in this document
  needs a per-variant availability rule; autoscale's `primitive` refusal is a `disabledWhen`.

---

## 6. Implementation order

Each step is shippable alone and leaves the registry honest (every key settable has a consumer).

| # | Change | Makes real | Why this position |
|---|---|---|---|
| 0 | §5.1–5.3 (row `required`, row `checks`, `nested-path`, registry checks) | nothing yet | every row key below validates with it; doing it after means writing the rules twice |
| 1 | **Ports** (`ports.primary`, `ports.entries`, `publishMode` on the wire, docker publications, swarm endpoint ports, route severity) | route target + published ports | smallest diff, fixes an existing bug (endpoint ports come from the probe), and the route severity is the impact engine's first `route` from a service setting |
| 2 | **Volumes** (`runtime.volumes`, wire `mounts`, both runners, storage coexistence, mount identity in artifacts) | disks | needs the row checks; must land with the teardown switch-over |
| 3 | **Placement** (`policy`, `constraints`, `preferences`, wire `placement`, delete the dead label read) | scheduling | swarm-only, one function, after volumes so the impact projection is already being touched |
| 4 | **Autoscale keys** as `consumer:'none'`; delete the browser panels and mock seeds | honestly visible, refused | one small change; it removes the last fake editor |
| 5 | **Autoscaler MVP** (§4.4) | scaling | separate project: metric source + system scale + loop |

Dashboard cleanup ships with 4: `runtime-view.tsx`'s autoscale/placement/volume panels and
`service-config/mock.ts`'s seeds are browser-only and must not survive next to the settings page.

---

## 7. Exact files

**Registry and DSL**

| File | Change |
|---|---|
| `packages/capabilities/src/spec.ts` | `RowColumn.required`/`default`, `RowsControl.checks`, `RowCheck`, `SettingSpec.disabledReason`, `'controller'` in `SettingBinding.consumer` |
| `packages/capabilities/src/condition.ts` | `nested-path` op + schema + `conditionKeys` skipping `$` refs |
| `packages/capabilities/src/evaluate.ts` | `nested-path` evaluation with `$row`/`$rows[*]` binding |
| `packages/capabilities/src/validate.ts` | required cells, row checks with `$index`, index in `path` |
| `packages/capabilities/src/artifacts.ts` | mount identity/content split, `routeTargetPort`, `ingress.target_port` item, mount-removal confirmation retained |
| `packages/capabilities/src/validate.spec.ts`, `evaluate.spec.ts`, `artifacts.spec.ts` | the unit cases in §1.8/§2.8/§3.8/§4.5 |
| `packages/contracts/entities/src/entities/settings/specs.ts` | the keys of §1.2, §2.2, §3.2, §4.2 |
| `packages/contracts/entities/src/entities/settings/registry.ts` | `$`-reference checks (must name a row column); `required`-on-boolean refusal. `uniqueBy` stays a single column (§5.4) |
| `packages/contracts/entities/src/__tests__/settings-registry.spec.ts` | `validateRegistry()` green for the new keys; every `$row` names a column |

**Wire types**

| File | Change |
|---|---|
| `packages/contracts/entities/src/entities/swarm/service.spec.schema.ts` | `propagation` on `swarmMountSchema` (bind only) |
| `packages/contracts/entities/src/entities/deployment/runtime-runner-options.schema.ts` | `mounts`, `placement` in `executionLevelOptionsShape` |
| `packages/contracts/entities/src/entities/service/process.schema.ts` | `publishMode` on `servicePortMappingSchema` |
| `packages/docker/src/engine/swarm/swarm-spec.mapper.ts` (+ `.spec.ts`) | `BindOptions.Propagation`; assert every `mounts`/`endpointPorts` field survives |
| `packages/swarm/src/placement/node-placement.ts` (+ `.spec.ts`) | keep `toSwarmPlacement`; delete `parsePlacementPolicyLabel` (no caller once §3.3 deletes the label read) |

**Runtime**

| File | Change |
|---|---|
| `apps/api/tier/runtime/src/modules/deployment/services/settings-to-service-config.ts` | bridge branches: `ports.primary→port`, `ports.entries→portMappings`, `volumes→builderConfig.mounts`, `placement→builderConfig.placement` |
| `.../deployment-request-resolution.ts` | `parseMountRows`, effective primary from entries, `mounts`/`placement` in `resolveRuntimeRunnerOptions`, `mounts` in `effectiveConfig` |
| `.../deployment-execution-workflow.service.ts` | no new plumbing: `runtimeRunnerOptions` is already forwarded; add the storage/mount conflict log if the failure is not already surfaced |
| `.../settings-impact.ts` | fill `mounts`, `ports`, `placement`, `routeTargetPort` from the resolved plan |
| `apps/api/tier/runtime/src/modules/runners/swarm/swarm-runner.helpers.ts` | `buildServiceMounts`, `buildEndpointPorts`, `resolvePlacement` reads `runtimeRunnerOptions.placement` |
| `.../runners/swarm/swarm-runtime-runner.service.ts` | use the three helpers; drop the label-based placement read |
| `apps/api/tier/runtime/src/modules/runners/docker/docker-runner.helpers.ts` | `materializeConfiguredMounts`, `materializePortPublications` |
| `.../runners/docker/docker-runtime-runner.service.ts` | merge `Mounts`, add `ExposedPorts`/`PortBindings` |
| specs: `swarm-runtime-runner.service.spec.ts`, `docker-runtime-runner.service.spec.ts`, `deployment-request-resolution.spec.ts`, `deployment-execution-workflow.service.spec.ts`, `settings-impact.spec.ts`, `settings-to-service-config.spec.ts` | the cases above |

**Project tier**

| File | Change |
|---|---|
| `apps/api/tier/project/src/modules/service/services/service-settings.service.ts` | `artifactsOf` fills mounts/ports/placement; `layersOf` unchanged |
| `apps/api/tier/project/src/modules/service/services/service.service.ts` | `resolveSavedServiceVolumes` reads `runtime.volumes` (teardown) |
| `apps/api/tier/project/src/modules/service/repositories/service-settings.repository.ts` | unchanged until the compiler moves into the deploy path; the bridge is the writer today |

**Dashboard (cleanup, step 4)**

| File | Change |
|---|---|
| `apps/dashboard/src/app/(app)/services/[serviceId]/runtime/_components/runtime-view.tsx` | delete the autoscale, placement and volume panels (mock-only) |
| `apps/dashboard/src/domains/service-config/mock.ts` | delete the autoscale/volume/constraint seeds |
| `apps/dashboard/src/domains/service-settings/components/structured-editors.tsx` | per-row `aria-label` (`"Mount path 2"`) so a browser case can address row N |

**Autoscaler (step 5)**

| File | Change |
|---|---|
| `apps/api/tier/runtime/src/modules/deployment/services/deployment-autoscale.service.ts` | new: decision function + `Schedule.spaced` loop + cooldown, modelled on `deployment-retention.service.ts` |
| `apps/api/tier/runtime/src/modules/deployment/services/deployment-scale.service.ts` | `scaleAsSystem` (same bounds, no requester assertion) |
| `apps/api/tier/runtime/src/modules/deployment/deployment.module.ts` | provide the loop next to `DeploymentRetentionService` |
| `packages/contracts/entities/src/entities/settings/specs.ts` | flip `consumer: 'none'` → `'controller'` |

---

## 8. Non-goals and known limits

* **No new mount backend.** `nfs` and `s3` are not row kinds: nfs is the storage binding's
  `storageType` (a provider decision), s3 has no branch in any runner.
* **No compose mounts.** A compose service's `volumes:` block is the file's; the realizer reads it
  and flags bind mounts as errors (`swarm-compose-realizer.service.ts`). `runtime.volumes` is
  refused on `docker_compose` by `supports`.
* **No `service_ports`/`service_bindings` folding.** Exposure (who may reach the port, up the tree)
  is another aggregate (20 §20.6.2). `runtime.ports.entries` is the container-side list only.
* **No free-form constraints.** `key`/`operator`/`value` are concatenated; S1 is what keeps that
  safe. A future "raw expression" would be a new op with tests on both sides, not a text field.
* **Autoscaling stays `consumer: 'none'` until a per-task metric source and a system scale path
  exist.** The keys are declared so the shape cannot be reinvented, and refused so the UI cannot
  pretend.
* **`supports` is only as good as the facts port.** 20a's "Facts gap" stands: the runner in
  `CapabilityFacts` falls back to `swarm` when the group blueprint declares none. Until the last
  deployment's runner is consulted, `supports: { runner: ['swarm'] }` (placement, autoscale) and
  `['swarm','docker']` (volumes, ports) can disable a field on the wrong runner. The write path is
  still safe (the compiler refuses what the runner cannot do); the form's reason may be wrong.
* **A `scope: 'service'` key can still be written into an environment overlay.** 20f issue #3:
  `patch()` does not check `scope`, and `resolve.ts` skips the overlay value with `wrong-scope`.
  Ports and placement are service-scoped here, so the writer must refuse them on
  `services.patchEnvironmentSettings` before the read model can hide a saved edit.
* **`monitorSeconds`/`maxFailureRatio` (update block) do not reach the engine**:
  `toUpdateConfig` maps four fields and `swarmUpdateConfigSchema` has four. Verify before claiming
  any update-shape preview is honest; the same mapper-assertion rule applies to this document's
  new fields.

## 9. Service metrics scrape (landed)

Per-service Prometheus/VM scrape configuration, resolved by the runtime itself. Unlike §4, the
consumer exists: `GET /observability/scrape?serviceId=…` reads the saved settings through
`DeploymentRepository.getRuntimeConfigurationSeed`, resolves them with the pure
`scrapeDescriptor` (`packages/capabilities/src/scrape.ts`), and returns the descriptor or the
refusal reason. A scrape job discovers services elsewhere; this is the per-service half it
cannot guess.

| Key | Control | Default | Rule |
|---|---|---|---|
| `observability.metrics.enabled` | boolean | `false` | Enabling requires `port` (spec check `metrics-port-required`). |
| `observability.metrics.path` | text | `/metrics` | Must start with `/`. |
| `observability.metrics.port` | number 1..65535 | — | Must be one of the service's declared ports (`runtime.port` or `runtime.ports.entries`) when it declares any. |
| `observability.metrics.intervalSeconds` | quantity seconds | 15 | Greater than zero. |
| `observability.metrics.scheme` | select http/https | `http` | Closed options. |

All five are `scope: 'service'`, `mode: 'override'`, `consumer: 'plan'`, target `metrics`.
`scrapeDescriptor` never throws: disabled yields `enabled: false` with `port: 0`; enabled with
no port, a relative path, an unknown scheme, a non-positive interval or a non-TCP port yields
`{ ok: false, reason }`, which the endpoint returns as-is. Access is the project-read role set
(`owner`, `maintainer`, `deployer`, `member`) asserted before settings are read.

## See also

* [20 — Service settings model](./20-service-settings-model.md): registry, resolve, compile.
* [20a — Settings inventory](./20a-settings-inventory.md): the storage map and the `Risk` codes.
* [20c — Restrictive settings](./20c-restrictive-settings.md): C7, C8, C10, C12 and the DSL gaps.
* [21b — Impact algorithm](./21b-impact-algorithm.md): how a `route`/`destructive` item is derived.
* [07 — Swarm runtime](./07-swarm-runtime.md): placement, endpoint ports and update config.
