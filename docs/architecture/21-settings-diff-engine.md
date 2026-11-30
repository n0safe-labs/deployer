# 21 — Settings diff and impact engine

> **Status:** proposed, normative once implemented.
> **Answers:** what a change to a service's settings will do, before Save — which
> containers are replaced, which routes/TLS/DNS records change, which variables
> appear and disappear, whether a release or an approval is needed, and what stays
> exactly as it is.
> **Builds on:** [05](./05-service-anatomy.md), [06](./06-networking-and-dns.md),
> [07](./07-swarm-runtime.md), [13](./13-readiness-and-preflight.md),
> [18](./18-ingress-lanes-and-domains.md).
>
> **Normative corrections** — `24-extensibility-program.md` §24.7: severity is the final union
> in §24.7.1; `blocked` is a separate list, not a severity; the writer (not the BFF) verifies
> `expectedImpactHash` inside its transaction, so `services.update` and the CLI cannot bypass it;
> `effectiveConfig` keeps its legacy shape and fallbacks until S12, so existing release hashes do
> not move; and the builder gaps found by `21a-impact-test-vectors.md` (`portMappings`, `volumes`,
> placement rows stored but unconsumed) are S3 work — the engine must report them as
> `notConsumed`, never as `noop`.

## 21.1 The gap

Saving a service is a write with consequences the operator cannot see:

| The operator changes | What actually happens today | Where the consequence is decided |
|---|---|---|
| port | container spec, health probe target, Traefik `services.<name>.loadBalancer.servers[].url`, `deployer.service_port` label | `deployment-request-resolution.ts`, `service-healthcheck.ts`, `buildLaneTraefikConfig` |
| replicas | swarm `Mode.Replicated.Replicas` (tasks added/removed, nothing replaced) or nothing at all on a single-container runner | `resolveRuntimeRunnerOptions`, `applyResolvedExecutionRules`, swarm runner |
| health fields | `TaskTemplate.ContainerSpec.HealthCheck.test` and the runner's convergence gate | `resolveWorkloadHealthcheck` |
| an env key | `Env` in the container spec, the build args/secrets split, the sealed manifest hash, and the "Redeploy needed" badge | `resolveBuildInputs`, `hashDeployableConfig` |
| visibility / a domain mapping | Traefik routers per lane, TLS entrypoint, the public host rule | `buildLaneTraefikConfig`, `resyncServiceRoutes` |
| volume mount path | `Mounts`/`Binds`; the old path's data is no longer attached | docker runner, swarm spec |
| the runner id | whether replicas are honoured, whether an update rolls or recreates | `SERVICE_RUNNER_EXECUTIONS`, `runtime-runner-registry.service.ts` |
| deployment rules / preview policy | nothing in the running workload; future trigger and preview behaviour | `deployment-rule.repository.ts`, `preview-environment.policy.ts`, `preview-naming.service.ts` |

Each of these is implemented, correct, and invisible. The dashboard shows the
*running* consequence only after the fact (`deploymentContract.redeployStatus`,
`apps/api/tier/runtime/src/modules/deployment/services/deployment-redeploy-status.service.ts`)
and only as a list of changed config paths. The form itself is a pure mock
(`apps/dashboard/src/domains/service-config/hooks.ts`), and the closest thing to a
plan is a YAML line diff (`lineDiff`, `toManifest` in
`apps/dashboard/src/domains/service-config/model.ts`) plus a summary string
(`summarizeChange`).

Two consumers already exist for a real answer and neither has one:

- `deploymentPlanCompileResultSchema` (`packages/contracts/entities/src/entities/deployment/plan.schema.ts`)
  compiles a fixed `source → build → deploy → health` DAG. It does not read the
  service's settings at all (`compilePlan` builds the same nodes for every
  service), so it cannot answer "what does this field change do".
- `deploymentPlanCompilePreviewContract` (`packages/contracts/runtime/modules/deployment/compiler.ts`)
  is named "preview" and is used by no dashboard screen.

The engine below is the missing derivation. It does not replace the DAG compiler:
that stays the execution order, this becomes the settings→artifact explanation.

## 21.2 What already is the truth (reuse, do not re-describe)

Nothing in this design may re-list a field's meaning. These are the load-bearing
existing primitives, and the engine calls them:

| Primitive | File | Role in the engine |
|---|---|---|
| `resolveDeploymentRequest` | `apps/api/tier/runtime/src/modules/deployment/services/deployment-request-resolution.ts` | the one resolver from a saved service to the plan the deploy uses |
| `resolveRuntimeRunnerOptions`, `applyResolvedExecutionRules` | same file | runner options and the environment/project clamp (replicas, resources) |
| `resolveBuildInputs` | same file | build vs runtime env split, BuildKit secrets |
| `hashEnvironmentVariables`, `hashDeployableConfig`, `diffDeployableConfig`, `normalizeDeployableConfig` | same file | hashing and the existing leaf-path diff vocabulary |
| `SERVICE_CONFIG_PARITY` | `apps/api/tier/runtime/src/modules/deployment/services/service-config-parity.ts` | the declared relationship of every stored key to deployment (`plan` / `deploy-other` / `project` / `refused` / `pending`) |
| `refusedServiceConfigFields` | `apps/api/tier/project/src/modules/service/services/service-config-refusals.ts` | write refusals that must surface as `blocked`, not as a 500 |
| `planServiceConfigWrite` | `apps/api/tier/project/src/modules/service/services/service-config-write.ts` | zod validation of the merged config, with field paths |
| `mergeServiceConfig`, `DEFAULT_HEALTH_CHECK` | `apps/api/tier/project/src/modules/service/services/service-effective-config.ts` | inheritance and the "default equals unset" rule |
| `resolveWorkloadHealthcheck`, `healthCheckPathOf` | `apps/api/tier/runtime/src/modules/runners/base/service-healthcheck.ts` | the probe command, interval, timeout, start period |
| `toDockerServiceSpec` | `packages/docker/src/engine/swarm/swarm-spec.mapper.ts` | the swarm spec the engine diffs |
| `buildLaneTraefikConfig`, `laneHosts`, `LANE_ENTRYPOINTS`, `TRAEFIK_ACME_RESOLVER` | `apps/api/shared/src/core/modules/platform-ingress/services/lane-traefik-config.ts` | routers/services/middlewares per lane |
| `TraefikIngressConfigService.buildDynamicConfig` | `apps/api/shared/src/core/modules/traefik/services/traefik-ingress-config.service.ts` | how a service's routes enter the served config, incl. reserved hosts |
| `requiresProductionApproval`, `canDecideDeploymentApproval` | `apps/api/tier/runtime/src/modules/deployment/services/deployment-approval.policy.ts` | approval gate and who may decide it |
| `evaluateDeploymentTriggerPolicy` | `apps/api/tier/runtime/src/modules/deployment/services/deployment-trigger.policy.ts` | refusals (paused service, disabled environment, branch, watch paths) |
| `SERVICE_RUNNER_EXECUTIONS`, `SERVICE_PROVIDER_EXECUTIONS` | `packages/contracts/entities/src/entities/service/executor-registry.ts` | an id with no executor is `blocked` with the registry's reason |
| `stableStringify` | `apps/api/tier/project/src/modules/manifest/services/manifest-diff.ts` | canonical JSON for hashes |
| `MASKED_ENV_VALUE` | `packages/contracts/project/modules/project/environment-variables/shared.ts` | the wire sentinel for a secret value |
| `diffManifest` | same `manifest-diff.ts` | the plan-diff vocabulary already in the product: `entity` + `action` + `fields`, sorted, hashed, `noop` |

`diffManifest` is the precedent to follow, not to duplicate: it already proves that a
deterministic, sorted, hashed plan with a `noop` flag and per-field `from`/`to` is
what the console renders well. The settings engine uses the same shape and adds
severity, timing, and the derived artifacts.

## 21.3 The pure core

```ts
// packages/settings-diff/src/change.ts
export function planSettingsChange(input: SettingsImpactInput): SettingsImpactReport
```

Input, in words:

- `current`: the resolved settings snapshot **as the deploy reads them** (the output
  of `resolveDeploymentRequest` for the saved row, already clamped by
  `applyResolvedExecutionRules`), not the raw row.
- `proposed`: a sparse patch (`ServiceSettingsPatch`), applied over `current` and
  re-resolved with the same resolver. Sparse on purpose: a preview must never ship
  secret values it does not intend to change.
- `facts`: everything the derivation needs that is not settings — the service's
  domain mappings and project domains, the primary mapping's zone (previews are one
  label under it), the enabled ingress lanes and their domains, whether the public
  edge terminates TLS itself, the DNS zone's record ledger, the environment's
  variable map (values present, hashes computed by the adapter), the project
  deployment settings (`requireApprovalForProduction`, preview policy bounds),
  cluster placement labels, and the environment/project resource clamp.
- `now`: injected ISO instant. The core never reads a clock.
- `engineVersion`: part of the hash, so a preview from an older build cannot be
  applied silently.

No database, no Effect, no `node:crypto` on the root entry point, no `process.env`,
no locale-dependent comparison. The core is a function of its input bytes.

Two static properties the core must keep, both testable in one line each:

1. Same input → byte-identical output (`JSON.stringify` equality). No `Date.now()`,
   no `Math.random()`, no `localeCompare`, no object-key iteration order dependence.
2. `planSettingsChange({ current, proposed: {} })` → `severity: 'noop'`,
   `changes: []`, `readyToSave: true`, and an `impactHash` equal to the one a second
   call produces.

### 21.3.1 Why resolution moves into the package

`deployment-request-resolution.ts` is already pure (it imports
`@deployer/contracts-entities`, `@deployer/runtime-contracts` types, and
`node:crypto` only for the manifest hashers). Leaving it in the runtime app forces
the engine to define a second, structurally identical snapshot type and a mapper
between them — exactly the drift the engine exists to prevent.

So phase 1 moves the module into `@deployer/settings-diff`:

- `src/resolve.ts` — `resolveDeploymentRequest`, `resolveRuntimeRunnerOptions`,
  `applyResolvedExecutionRules`, `resolveBuildInputs`, `parseMemoryBytes`,
  `parseCpuCount`, the `SavedServiceConfig` / `ResolvedDeploymentSettings` types.
  Browser-safe (no node builtins).
- `src/hash.ts` — `sha256`, `canonicalJson`/`stableStringify`,
  `hashEnvironmentVariables`, `hashDeployableConfig`, `diffDeployableConfig`,
  `hashReleasePlan`. Imports `node:crypto`; exported as
  `@deployer/settings-diff/hash`, never from the root.
- `src/errors.ts` — `SettingsImpactError { code, reason, path }`. The runtime maps
  it to `RuntimeInvalid` at its boundary; the package never imports app errors.

Call sites to update in the same change (no shim, no re-export file):
`apps/api/tier/runtime/src/modules/deployment/services/deployment.service.ts:114`,
`:1506`, `:4426`; `deployment-redeploy-status.service.ts`; the three specs that
import it today (`deployment-request-resolution.spec.ts`,
`service-config-parity.spec.ts`, `deployment-redeploy-status.service.spec.ts`); and
`apps/api/tier/runtime/src/e2e/deployment-workflows/support/runtime-deployment-harness.ts`.

### 21.3.2 The artifact layer diffs real specs, not field names

The engine does not carry a table that says "changing `healthCheckTimeout` changes
the health probe". It derives it:

```
current settings ──resolve──▶ current plan ──build spec──▶ current container spec  ─┐
                                                                                    ├─ spec diff ─▶ artifacts
proposed settings ─resolve──▶ proposed plan ─build spec──▶ proposed container spec  ─┘
```

That requires one extraction per runner, both mechanical and both testable by
asserting the extracted builder reproduces today's spec byte for byte:

| Extract | From | To |
|---|---|---|
| `buildSwarmSpecInput(input): SwarmServiceSpecInput` | the inline `specInput` object in `apps/api/tier/runtime/src/modules/runners/swarm/swarm-runtime-runner.service.ts` (≈ line 711) | `apps/api/tier/runtime/src/modules/runners/swarm/swarm-spec-input.ts` |
| `buildContainerCreateInput(input)` | the inline `containers.create` argument in `apps/api/tier/runtime/src/modules/runners/docker/docker-runtime-runner.service.ts` (≈ line 490) | `apps/api/tier/runtime/src/modules/runners/docker/docker-spec-input.ts` |

Both are pure given `RuntimeExecutionInput` minus the image pull and the registry
auth. The swarm one feeds `toDockerServiceSpec` (already pure) and the resulting
`Docker.ServiceSpec` is what the diff compares. A field the spec does not carry
cannot silently pretend to matter; a field it does carry cannot be forgotten.

The extracted builders stay in the runtime app (they build runner inputs and use
its types). The engine receives their output as an opaque `runnerSpec` plus a
digest, so `@deployer/settings-diff` does not depend on the runtime app. The
adapter in the runtime is a thin `ImpactRunnerAdapter` that owns the two calls;
`settings-impact.parity.spec.ts` asserts it is the only place they are called for
preview.

## 21.4 The impact graph

The graph is declared once and is the answer to "which artifacts does this field
touch". Nodes are capabilities and artifacts; edges are derivations. Every edge
below is implemented by a function that exists today.

### 21.4.1 Capabilities (the operator's vocabulary)

| Capability | Setting paths (grouped) |
|---|---|
| `source` | provider, `providerConfig.sourceUrl`, `branch`, `image`, `rootPath`, `buildContext`, `dockerfilePath` |
| `build` | `builderId`, `builderConfig.*`, build args, build secrets, cache, watch paths, build resources/timeout |
| `runtime` | `port`, `portMappings`, `processes`, `startCommand`, `args`, `networkMode`, replicas, restart policy, stop grace |
| `resources` | `resourceLimits.cpu/memory/reservations` |
| `health` | `healthCheckPath/Interval/Timeout/Retries/Method/Scheme/Host/Port/StartPeriod/ExpectedStatus/ExpectedText/Command` |
| `storage` | `volumeMounts`, `secretRefs`, `configRefs` |
| `placement` | `metadata.resources`, constraints/labels consumed by `toSwarmPlacement` |
| `env` | `environmentVariables`, `secretEnvironmentVariables`, `environmentVariableScopes`, `environmentVariablesAudit` |
| `network` | `serviceNetworkConfig.*` (provider/zone/record type/content/proxied/autoProvision/visibility/tls/dnsRecords) |
| `domains` | `service_domain_mappings` (subdomain, basePath), `customDomains` |
| `preview` | service `preview.backendResolution` + `preview.subdomainTemplate`, project preview policy (`PROJECT_PREVIEW_POLICY_*`), `allowForkPrPreviews` |
| `rules` | `github_deployment_rules` rows, project `autoDeployEnabled`, provider `webhookEnabled`/`autoSyncEnabled` |
| `lifecycle` | `preDeployCommand`, `postDeployCommand`, `lifecycleCommandTimeoutSeconds` |

The set is closed by `SERVICE_CONFIG_PARITY`: a stored key with no capability is a
test failure, not a silent omission — the same rule
`service-config-parity.spec.ts` already enforces for the deploy path.

### 21.4.2 Artifacts and their edges

| Artifact | Derived from | Transitive edges |
|---|---|---|
| `container-spec` | runner + all runtime/health/resources/storage settings | digest changes ⇒ task replacement (see 21.4.3) |
| `env.<KEY>` | `environmentVariables` + scopes + secrets | `env` → `container-spec.Env`; `env` → build args/secrets via `resolveBuildInputs`; `env` → `manifest.environmentVariables` hash ⇒ redeploy badge |
| `build-arg.<KEY>` / `build-secret.<KEY>` | scoped env + declared args | `build` artifact changes ⇒ a new image ⇒ every deploy is a release |
| `mount.<path>` | `volumeMounts` | `mount` → `container-spec.Mounts`; a path change orphans the old volume's data ⇒ `destructive` |
| `secret.<name>` / `config.<name>` | `secretRefs` / `configRefs` | missing target ⇒ `blocked` before create (`SWARM_SECRET_NOT_FOUND`, `SWARM_CONFIG_NOT_FOUND`) |
| `port.<n>` | `port`, `portMappings` | `port` → `health-probe.url` (when `healthCheckPort` is null, the probe targets the service's own port) → `route.service.url` → `container-spec.Labels['deployer.service_port']` |
| `health-probe` | health fields | `health-probe` → `container-spec.HealthCheck`; `health-probe` → the convergence gate's `healthCheckUrl`; a retries/interval change changes what "converged" means |
| `resources` | limits/reservations | `resources` → `container-spec.Resources.{Limits,Reservations}` |
| `placement` | constraints + node labels | `placement` → `TaskTemplate.Placement`; a constraint matching no node ⇒ `blocked` (`matchNodes` in `model.ts` is the UI-side equivalent) |
| `replicas` | replicas (clamped) | `replicas` → `Mode.Replicated.Replicas`; a single-container runner cannot honour it (`runtimeRunnerOptionsSchema` says so), so the report says `noop` with a notice |
| `route.<name>-<lane>` | domain mappings + visibility + port + service name | `route` → `http.routers.<name>-<lane>.rule/entryPoints/tls/middlewares`; `route` → `http.services.<name>-svc.loadBalancer.servers[0].url` |
| `dns.<record>` | network config + `dnsRecords` ledger | `dns` is applied by the provider, not by a deploy ⇒ `appliesAt: 'immediate'` |
| `preview-host` | the preview NAME (`preview-naming.service.ts`: `pr-<n>`, branch slug, `_hash`) placed under the primary domain mapping's zone (`resolveHost` in `preview-provisioning.service.ts`) | `preview` → future `preview_environments.fullDomain`; never changes a live route |
| `approval` | `requireApprovalForProduction` + environment kind | `release` parked ⇒ the report says so; nothing is created |
| `manifest` | everything above | `manifest.planHash` / `environmentVariables` ⇒ the redeploy badge (`hashDeployableConfig`) |

Routes are not re-modelled. The engine builds two `LaneConfigInput` objects — one
per side — from the same hand-built `LaneRoute` the ingress uses, and diffs the two
`buildLaneTraefikConfig` outputs, restricted to the routers this service owns
(`<route.name>-<lane>`). That is why a port change shows up as a service-URL change
without a second definition of "route".

### 21.4.3 Severity falls out of the spec diff

The engine parses a `Docker.ServiceSpec` / container create input into a canonical
map of leaf paths (sorted, no `undefined`), then diffs the maps. Severity is a
function of *which* leaf paths changed plus a small declared table:

| Changed spec leaf | Severity | Why |
|---|---|---|
| nothing | `noop` | — |
| `Mode.Replicated.Replicas` only | `scale` | swarm adds/removes tasks, replaces none |
| `TaskTemplate.ContainerSpec.Env`, `HealthCheck`, `Mounts`, `Resources`, `Command`, `Args`, `Image`, `User`, `Capability*`, `Placement`, `UpdateConfig`, `RestartPolicy`, `StopGracePeriod` | `rollout` (swarm) / `recreate` (docker) | swarm: `updateConfig order: 'start-first'`, `failureAction: 'rollback'`; docker: `stopByDeployment` then `create` |
| `TaskTemplate.Networks` / `networkMode` | `recreate` | the container is re-created on a different network; open connections drop |
| a `Mounts.Target` that disappears | `destructive` | the old path's data is detached, not migrated |
| a `Secrets`/`Configs` entry removed | `destructive` | the workload loses a credential or file it may need to start |
| runner kind changed (`SERVICE_RUNNER_EXECUTIONS`) | `recreate` + `release` | a different engine realises the workload; the old one is superseded |
| an executor id with `status: 'unavailable'` | `blocked` | `SERVICE_RUNNER_EXECUTIONS[id].reason` |

Non-spec capabilities carry their own severity: `route` and `dns` (immediate, no
release), `info` (`rules`, `preview` policy — they gate future events, not the
workload), `destructive` for a removed domain mapping that currently publishes a
host, `blocked` for a refusal.

`appliesAt` is orthogonal: `route`/`dns`/`rules`/`preview` apply on Save (a domain
mapping mutation already calls `resyncServiceRoutes`), while everything else applies
at the next release. Save never deploys.

## 21.5 Comparison rules

All of these live in `packages/settings-diff/src/normalize.ts` and are applied to
both sides before any comparison. Each rule exists because a naïve equality gives a
wrong answer that an operator would notice.

**Resolve before comparing.** Inheritance is real: `mergeServiceConfig` merges the
group chain key by key. Comparing raw rows would show "changed port" when a child
merely stopped overriding a parent's identical value. The engine compares
`serviceEffectiveConfig`-resolved settings only.

**Defaults equal unset.** `isDefaultHealthCheckValue` and `DEFAULT_HEALTH_CHECK`
already encode that a creation default is not an explicit setting. The engine
applies the same rule, plus `defaultServiceNetworkConfig()`,
`PROJECT_PREVIEW_POLICY_DEFAULTS` (with `PROJECT_PREVIEW_POLICY_BOUNDS` for
validation) and `resolveRuntimeRunnerOptions`' own defaults (absent
`cpuReservationShares` means "the limit is the reservation"). A change from unset to
the default value is `noop`, and says so.

**Secrets are compared by hash, never by value.** `environmentVariables` enter as
`{ key: sha256 }` (`hashEnvironmentVariables`), exactly as the release manifest and
`redeployStatus` do. The report names keys and actions (`added`/`removed`/`changed`),
never values. `secretEnvironmentVariables` entries are masked with
`MASKED_ENV_VALUE`; a secret `buildArg` renders as `***` (the `buildPlan`
convention). The adapter computes hashes; the core receives only hashes.

**Unordered arrays are sets with an identity key.** Each list has one:

| List | Identity | Comparand |
|---|---|---|
| `buildArgs` | `key` | masked value / secret flag |
| `watchPaths` | the glob | itself |
| `constraints` | `key` + `op` | `value` |
| `volumes` | `mountPath` | size, node pin |
| `portMappings` | `containerPort` + `protocol` | published/host port |
| `processes` | `name` | role, replicas, ports |
| `dnsRecords` | record `name` + type | content, ttl, proxied |
| `environmentVariableScopes` | env key | scope |
| `domainMappings` | subdomain + basePath | — |

An element whose identity changed is a remove plus an add. There is **no fuzzy
rename detection**: a rename is two deterministic facts, and guessing intent is how
a diff starts lying. For `processes` this is the useful case (same name, changed
port ⇒ an in-place field change); for env keys it is the honest case (removing
`DATABASE_URL` and adding `DB_URL` is not the same change as editing one value).

**Maps are keyed by name, diffed key-wise.** Env vars, `buildArgs`, runner
`middlewares`, `http.routers`, `http.services`, container labels, `definition`
tokens of a preview template. Emitted as `added[] / removed[] / changed[]`, each
sorted by codepoint.

**Numbers: canonical units, integer comparison.** Memory is parsed to bytes
(`parseMemoryBytes` accepts `512m`, `1g`) and CPU to cores, then to the integer the
engine receives — `NanoCpus = trunc(cores × 1e9)` as in both runners. Comparing
`0.5` and `0.50` as floats is fine; comparing them *after* truncation is what the
engine actually does, so a value that produces no spec change is reported as
`noop`. Replicas and retries are integers; no epsilon. Durations compare in integer
milliseconds (`intervalSeconds × 1000`, matching `resolveWorkloadHealthcheck`).

**Sorting is codepoint, not locale.** `manifest-diff.ts` sorts with
`localeCompare`, which depends on the process locale and makes the hash
environment-dependent. The engine uses `(a, b) => (a < b ? -1 : a > b ? 1 : 0)` and
sorts every emitted list (changes, artifacts, refusals, kept artifacts) before
hashing. This is a deliberate divergence from the older diff and is called out in
its own test.

**Case and whitespace.** Host names are compared after
`normalizeHost` (`apps/api/shared/src/core/modules/platform-ingress/services/reserved-hosts.ts`);
commands and mount paths are compared trimmed but not case-folded (a path is
case-sensitive on Linux); env keys are case-sensitive (POSIX).

## 21.6 Output contract

One zod schema, owned by the package, used by both the runtime procedure and the
BFF procedure. The dashboard never invents a second shape.

```ts
// packages/settings-diff/src/schema.ts
export const impactSeveritySchema = z.enum([
    'noop', 'info', 'scale', 'route', 'dns', 'rollout', 'recreate', 'destructive', 'blocked',
])

export const settingChangeSchema = z.object({
    path: z.string().min(1),                 // 'runtime.healthCheckTimeout', 'environmentVariables.API_URL'
    label: z.string().min(1),                // 'Health check timeout'
    capability: capabilitySchema,
    action: z.enum(['added', 'removed', 'changed']),
    from: z.unknown(),                       // masked or hashed; null when absent
    to: z.unknown(),
    severity: impactSeveritySchema,
    appliesAt: z.enum(['immediate', 'next-release']),
    reasonCode: z.string().min(1),
    explanation: z.string().min(1),          // stable text, one table in explain.ts
})

export const artifactChangeSchema = z.object({
    kind: z.enum([
        'container-spec', 'env', 'build-arg', 'build-secret', 'mount', 'secret', 'config',
        'port', 'health-probe', 'resources', 'placement', 'replicas', 'route', 'dns',
        'preview-host', 'approval', 'manifest',
    ]),
    id: z.string().min(1),                   // 'route.api-example-com-public', 'env.API_URL'
    label: z.string().min(1),
    action: z.enum(['created', 'updated', 'deleted', 'unchanged']),
    severity: impactSeveritySchema,
    appliesAt: z.enum(['immediate', 'next-release']),
    detail: z.string().min(1),
    because: z.array(z.string()),            // setting paths that reached it
})

export const settingsImpactReportSchema = z.object({
    engineVersion: z.string().min(1),
    impactHash: z.string().length(64),
    serviceId: z.uuid(),
    projectId: z.uuid(),
    environment: z.object({ id: z.uuid().nullable(), name: z.string().min(1), kind: z.string().min(1) }),
    origin: z.enum(['preview', 'save', 'apply', 'conformance']),
    generatedAt: z.string(),

    verdict: z.enum(['noop', 'changes', 'blocked']),
    readyToSave: z.boolean(),                // === (blocked.length === 0)
    summary: z.object({
        changedSettings: z.int().nonnegative(),
        bySeverity: z.partialRecord(impactSeveritySchema, z.int().nonnegative()),
    }),

    changes: z.array(settingChangeSchema),
    artifacts: z.array(artifactChangeSchema),
    /** Explicitly untouched: the "what stays" list the operator asked for. */
    kept: z.array(z.object({ kind: z.string(), id: z.string(), label: z.string() })),

    release: z.object({
        required: z.boolean(),
        because: z.string().min(1),
        /** True when the image itself must be rebuilt, so no in-place path exists. */
        rebuilds: z.boolean(),
    }),
    approval: z.object({
        required: z.boolean(),
        because: z.string().min(1),
        /** Roles that can decide it, from canDecideDeploymentApproval. */
        decidableBy: z.array(z.enum(['owner', 'maintainer'])),
        /** False when the caller triggered it and is not the sole member. */
        requesterCanDecide: z.boolean(),
    }),
    blocked: z.array(z.object({
        code: z.string().min(1),             // DeploymentRefusalCode | write refusal | runner-unavailable
        path: z.string().nullable(),
        message: z.string().min(1),
        source: z.enum(['trigger-policy', 'write-refusal', 'validation', 'executor-registry', 'facts']),
    })),
    /**
     * Changes the operator must acknowledge before Save (a destructive mount or a
     * removed domain). Listed by the server so the sheet cannot forget one.
     */
    confirmations: z.array(z.object({
        reasonCode: z.string().min(1),
        message: z.string().min(1),
    })),

    predicted: z.object({
        planHash: z.string().min(1),         // hashReleasePlan(proposed)
        effectiveConfigHash: z.string().length(64),
        environmentHash: z.string().length(64),   // hashDeployableConfig
        runnerSpecDigest: z.string().length(64),
        routesDigest: z.string().length(64),
    }),
    /** The facts the answer depends on, hashed, so a stale preview can be detected. */
    context: z.object({
        facets: z.record(z.string(), z.string()),  // 'lanes' -> sha256, 'zone' -> sha256, …
    }),
    notices: z.array(z.string()),
})
export type SettingsImpactReport = z.infer<typeof settingsImpactReportSchema>
```

`origin: 'conformance'` is the post-deploy run (21.8.3); it uses the same schema so
the dashboard can render a mismatch with the same component that rendered the
prediction.

### 21.6.1 Where the procedures live

| Layer | Procedure | File |
|---|---|---|
| runtime (authoritative) | `deploymentSettingsImpact` — `POST /deployments/settings-impact/:serviceId` | `packages/contracts/runtime/modules/deployment/settings-impact.ts` |
| BFF (screen) | `services.settingsImpact` — `POST /services/:serviceId/settings-impact` | `packages/contracts/bff/modules/services.ts` |

Runtime input:

```ts
z.object({
    environment: z.string().min(1),        // id | slug | name, as redeployStatus takes it
    patch: serviceSettingsPatchSchema,     // sparse; no values for unchanged secrets
    expectedImpactHash: z.string().length(64).optional(),
})
```

`expectedImpactHash` is present on save: the runtime recomputes and, when the hash
differs, answers `409` with `ImpactStale` carrying the *fresh* report, so the UI
re-renders the truth instead of saving a decision made against a stale screen. On
preview it is absent.

The BFF save body (`projectServiceUpdateInputSchema` in
`packages/contracts/bff/modules/service-schemas.ts`, used by
`serviceUpdateContract`) gains one optional BFF-level field,
`expectedImpactHash`. It is not forwarded to svc-project: the BFF recomputes the
report for the proposed patch before delegating, refuses a mismatch with the same
`409 ImpactStale`, and only then calls the project service. That is legitimate BFF
work — it is the only caller that can see both runtime and project in one request —
and it is why a preview and the save that follows it answer for the same facts.

The BFF adds, and only adds: the form's tab order, the field labels the current
form uses, which fields are dirty, and the caller's own approval eligibility. It
must not recompute a severity, a route, or a hash.

The dashboard consumes it through a TanStack query keyed by
`['service-impact', serviceId, environmentId, patchHash]` and a debounce
(`docs/architecture/16-web-data.md` §16): typing in a field issues one request per
settled patch, not one per keystroke.

## 21.7 What the operator sees

A concrete example, one field: port `8080 → 9090` on a swarm service with a verified
domain and an inherited health check (`healthCheckPort === null`).

```text
Port
  8080 → 9090

Will happen now
  (nothing is deployed by Save)

At the next release — rolling replacement
  Container        spec changes: Env (PORT), HealthCheck test, Labels[deployer.service_port]
  Health probe     http://127.0.0.1:8080/health → :9090/health
  Route            app.example.com  backend :8080 → :9090   (unchanged rule, changed service URL)
  Release          required: the running tasks do not change until a release runs

Stays the same
  Image, replicas (3), resources (1 core / 1 GiB), mounts (2), env keys (14),
  TLS (public-tls, letsencrypt), DNS records (1 CNAME), preview host pattern
```

No `approval` line appears because the service is on staging. On production with
`requireApprovalForProduction: true` the same view ends with:

```text
Gate
  Approval required (production). Decidable by an owner or maintainer;
  you triggered this release, so another person must approve it.
```

A destructive change looks different on purpose:

```text
Volume /data → /data/v2

At the next release — destroys what you cannot see
  Mount            /data is detached. The files at /data are NOT moved.
  Release          required

Blocked
  This is blocked until you confirm the new path is acceptable.
```

### 21.7.1 Blocked states are page state, not a toast

The contract has three separate failure channels and the UI must render all three
in the sheet, above the submit button, persistently:

| Channel | Example | Rendering |
|---|---|---|
| `blocked[]` | runner saved with no executor (`SERVICE_RUNNER_EXECUTIONS.kubernetes.reason`), trigger refused (`deployment-trigger.policy.ts`), `resourceLimits.storage` written (`service-config-refusals.ts`) | an inline error block, one row per entry, `Save` disabled |
| zod issues from `planServiceConfigWrite` | `builderConfig.ports: Expected number, received string` | the existing per-field error, plus the same row in the block |
| `notices[]` | "The saved service cannot deploy today; this change would fix it" | a neutral note, `Save` enabled |
| `confirmations[]` | volume path change, removed domain that publishes a host | one checkbox per entry; Save enables when all are checked |

`readyToSave` is `blocked.length === 0`, and `canSubmit` is `readyToSave` **and**
every `confirmations[].reasonCode` acknowledged in the sheet. Both are computed from
the report, so the button state and the explanation cannot disagree. A failed
preview request is also a visible state: the sheet renders "The impact could not be
computed" with the procedure's message and keeps Save enabled only when the last
successful report had `readyToSave: true` and the patch has not changed since.

Today a save failure is a `useMutationToast` toast
(`apps/dashboard/src/domains/services/hooks.ts`) and nothing else. That is
acceptable for "network is down"; it is not acceptable for "this change would put
your data behind a dangling mount".

## 21.8 One derivation path

### 21.8.1 Save and deploy cannot disagree

Both sides call `planSettingsChange` over settings produced by the same
`resolveDeploymentRequest`:

```
preview:  saved row ─┐
                     ├─ merge(patch) ─resolve─ clamp ─▶ planSettingsChange(origin: 'preview')
          facts ─────┘

deploy:   saved row ─resolve─ clamp ─▶ planSettingsChange(origin: 'apply')
                                     └▶ sealed release manifest (predicted.*)
```

The deploy does not re-derive anything the preview did: the resolver is the same
function, in the same package, pinned by `engineVersion` inside `impactHash`. The
only legitimate differences are time-varying facts, and those are exactly what
`context.facets` hashes: if a lane was enabled or an env value changed between the
preview and the save, the hash moves and the save is refused as stale rather than
silently applying a different change.

### 21.8.2 The release manifest carries the prediction

`ReleaseManifest` (`deployment-request-resolution.ts`, `buildReleaseManifest`) gains
one field:

```ts
impact: {
    engineVersion: string
    impactHash: string
    runnerSpecDigest: string
    routesDigest: string
    environmentHash: string
    severity: ImpactSeverity          // the report's overall severity, not the per-change list
}
```

It is written before enqueue, next to `planHash`. `redeployStatus` and the
conformance check read it; nothing else needs to recompute.

### 21.8.3 Conformance after realization

After the runner converges, the workflow compares the prediction with what exists:

| Predicted | Observed | Source |
|---|---|---|
| `runnerSpecDigest` | digest of `docker service inspect <name>.Spec` (or `container inspect`) | `DockerEngine` |
| `routesDigest` | digest of this service's routers in `TraefikIngressConfigService.buildDynamicConfig` | same builder |
| `environmentHash` | `hashDeployableConfig` over the sealed manifest | pure |
| `severity` | `rollout`/`recreate` ⇒ the deployment's task ids differ from the previous run's | deployment rows |

A mismatch is not silent: it is a `notices` entry on the dashboard with
`origin: 'conformance'`, and a warning-level event on the deployment stream
(`packages/contracts/runtime/modules/deployment/stream.ts`). The design intent is
that it is *always empty*; a non-empty conformance result is a bug report about the
engine, not a normal state.

### 21.8.4 Why `compilePlan` is not extended

`deploymentPlanCompileResultSchema` and `compilePlan` remain the execution DAG:
`source → build → deploy → health`, with preview-only `preview_name`,
`route_provision` and `tls_provision` nodes. It is service-independent by
construction and adding settings to it would make the DAG vary by port number,
which is the wrong axis. The two are joined, not merged: the impact report names the
steps that the DAG will change (`release.rebuilds`, `severity`), and the DAG snapshot
(`deploymentCompiledPlanSnapshotSchema`) continues to record what ran.

## 21.9 Migration

Each phase is independently shippable and independently revertible.

**Phase 0 — extract the spec builders (no behavior change).**
`buildSwarmSpecInput` and `buildContainerCreateInput` move out of the runner
bodies. Golden test: the extracted builder's output equals the pre-refactor spec for
every existing runner spec case
(`swarm-runtime-runner.service.spec.ts`, `docker-runtime-runner.service.spec.ts`).

**Phase 1 — the pure package.**
Create `packages/settings-diff` (`@deployer/settings-diff`, browser-safe root,
`/hash` subpath). Move `deployment-request-resolution.ts` into it, update every
import site (21.3.1), and move its specs. Move `MASKED_ENV_VALUE` to
`@deployer/contracts-common` (the project contract re-exports it, so no consumer
changes) — runtime and the package must not import `@deployer/project-contracts`.
Add `normalize.ts`, `capabilities.ts`, `impact-graph.ts`, `change.ts`, `explain.ts`,
`schema.ts`. At this point the engine answers capability-level changes and the
dashboard's `changedSettings` / `summarizeChange` / `lineDiff` call sites in
`apps/dashboard/src/domains/service-config/model.ts` switch to the package (delete
the local duplicates; keep `toManifest`, `toYaml` where they are).

**Phase 2 — artifacts and the runtime procedure.**
Add the artifact layer (spec diff + `buildLaneTraefikConfig` diff + DNS ledger +
preview pattern). Add `SettingsImpactService` (`Context.Service`, `static live`, per
`docs/architecture/service-implementation-rule.md`) to
`apps/api/tier/runtime/src/modules/deployment/services/`, provided by the deployment
module. It yields read-only ports (`DeploymentRepositoryPort`,
`RuntimeConfigurationAccessorService`) and an `ImpactFactsPort` that the runtime
module provides; it never writes. Expose
`deploymentSettingsImpact`. Persist `impact` on the release manifest.

**Phase 3 — BFF and the sheet.**
Add `services.settingsImpact` and the `ImpactStale` check in the BFF save path.
Render the impact panel in the runtime/settings sheets before the submit button. Wire
`Save` to `readyToSave` and send `expectedImpactHash`. Replace the mock
`useBuildConfig`/`useRuntimeConfig` save bodies with the real mutation once their
`read` side lands (the hooks file already documents that shape).

**Phase 4 — conformance and the badge.**
Run the post-deploy conformance comparison, emit the warning on mismatch, and show
the "this is what we predicted / this is what we ran" detail on the deployment page.
Add the parity spec to CI.

## 21.10 Acceptance tests

All of them are ordinary `vitest` specs colocated with the code they cover; there is
no new framework.

**Golden fixtures** — `packages/settings-diff/src/fixtures/*.json`, one input and
one expected report per representative service:

1. `dockerfile-single` — dockerfile builder, port 3000, no domain, no volume.
2. `swarm-replicated` — swarm runner, 3 replicas, resources with reservations,
   a verified domain on the public lane with TLS, `healthCheckPort: null`.
3. `compose-stack` — `docker_compose` runner, two services, a published port
   mapping, `networkMode: overlay`.
4. `static-site` — static builder, `outputDirectory`, no start command.
5. `registry-image` — `container-registry` provider, image only, no build; asserts
   `release.rebuilds === false`.
6. `preview-enabled` — service `preview` template, project preview policy, one
   dependency, one primary domain mapping; asserts `preview-host` artifacts and that
   no live route changes.

Each fixture is replayed for three patches: an in-place change (health timeout), a
destructive change (volume path), and a blocked change (a legacy row saved with the
`kubernetes` runner).

**Invariants**

- `noop` — `planSettingsChange(current, {})` → `verdict: 'noop'`, `changes: []`,
  `readyToSave: true`, `impactHash` stable across two calls and across a
  `JSON.stringify(JSON.parse(x))` round trip.
- `determinism` — reordering two object keys in the patch produces the identical
  report; `LC_ALL=C` and `LC_ALL=tr_TR.UTF-8` produce the identical report (the
  locale test that `manifest-diff.ts` would fail).
- `no-secret` — every fixture input contains a marker value (`sk-live-…`); the
  serialized report must not contain it, for both `environmentVariables` and
  `builderConfig.buildSecrets`.
- `completeness` — every key of `SERVICE_CONFIG_PARITY` with a `plan` or
  `deploy-other` verdict maps to a capability, and every `refused` key produces a
  `blocked` entry. This is the extension of `service-config-parity.spec.ts`; a new
  stored column fails it.
- `resolve-parity` — the moved resolver reproduces, byte for byte, the golden
  `ResolvedDeploymentSettings` captured from the pre-move runtime for every fixture
  row. This is the guard that the "mechanical move" was mechanical.
- `clamp` — a proposed replica count above the environment maximum yields
  `severity: 'noop'` for replicas and a notice, because `applyResolvedExecutionRules`
  would clamp it back. A preview must not promise a count the apply will refuse.
- `stale` — a save whose `expectedImpactHash` was computed from a different env value
  answers `409 ImpactStale`, and the returned report reflects the new value.

**Conformance** — `settings-impact.parity.spec.ts` in the runtime app: for all six
fixtures, the predicted `runnerSpecDigest`/`routesDigest`/`environmentHash` equal
those computed from the sealed manifest and the built spec, with the runner mocked at
the `DockerEngine` boundary. `partial`/`truncated` results are failures, per the
repo's graph rules.

**One browser scenario** — `qa/` scripted against the dashboard:

1. Open a service with the `swarm-replicated` shape; Settings → Runtime.
2. Change the port 8080 → 9090. The panel appears before Save and lists: container
   spec change, health probe retarget, route service URL change, `Release required`.
3. Confirm the `Stays the same` block names the image, replicas, resources, mounts,
   env key count, TLS entrypoint.
4. Change the port to `0`. The inline error replaces the impact panel and Save is
   disabled — no toast, no request sent.
5. Switch the environment to production (approval on). The gate block appears with
   "another person must approve".
6. Change a volume mount path. The destructive block appears with one
   acknowledgement (from `confirmations[]`); Save enables only when it is checked —
   the sheet never decides on its own which changes are dangerous.

## 21.11 Non-goals

- **No speculative apply.** The engine never writes, never enqueues, never calls a
  provider. `dns` and `route` rows are described, not created.
- **No per-keystroke server call.** The dashboard debounces a settled patch; the
  engine has no streaming mode.
- **No plan for a resource that has no executor.** An unavailable runner or provider
  is `blocked` with the registry's reason, never a fake plan.
- **No rename inference.** A changed identity key is a remove plus an add (21.5).
- **No duplicate field tables.** Severity comes from the spec diff and from the
  derivations above; a hand-written "field → severity" list beyond the leaf-path
  table in 21.4.3 is a bug.
- **No second route builder.** Routes are always the output of
  `buildLaneTraefikConfig`.
