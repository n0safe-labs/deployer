# 21b — Impact algorithm

> **Status:** normative for any implementation of `planSettingsChange`.
> **Answers:** the exact, language-agnostic procedure that turns
> `(current resolved settings, sparse patch, capability facts, now, engineVersion)` into
> a byte-identical `SettingsImpactReport` — canonicalisation, artifact extraction,
> comparison, severity, masking, complexity, pseudocode, and the tests that hold it.
> **Builds on:** [21](./21-settings-diff-engine.md), [21a](./21a-impact-test-vectors.md),
> [24 §24.7](./24-extensibility-program.md#247-review-corrections-normative).
>
> **Read this as an algorithm, not a field catalogue.** Every setting's meaning stays in
> `SERVICE_CONFIG_PARITY` (`apps/api/tier/runtime/src/modules/deployment/services/service-config-parity.ts:61`)
> and in the resolver. This document fixes only the *derivation*: what is hashed, what is
> extracted, what is compared, and which branch wins.

## 21b.0 Five ambiguities this document settles

21, 21a and §24.7 disagree in five places where two implementers would produce different
bytes. 21b is the tie-breaker; a fixture constant that disagrees with 21b is regenerated,
and no report shape in 21.6 changes without a line here.

| # | Ambiguity | Ruling | Section |
|---|---|---|---|
| A1 | 21a §21a.3.4: `impactHash` is "the canonical report with `impactHash` omitted" | Literal inclusion of `generatedAt` (a clock) and `predicted.planHash` (per-run refs) makes every preview stale. The hash covers a **closed input set**, listed. | 21b.1.4 |
| A2 | §24.7.1 `ChangeSeverity` has `release`/`approval`, 21a uses `info`/`dns` | Two enums with one total projection. `release`/`approval` are **gates**, not item severities; `info`/`dns` are item severities; the persisted union is §24.7.1's. | 21b.4.1 |
| A3 | 21 line 17: builder gaps must be `notConsumed`, never `noop` | `notConsumed` is a **report field**; the three gaps the vectors require are real artifacts, not `notConsumed` — the vectors fail until the builder consumes them (§24.7.5). | 21b.2.5, 21b.9.2 |
| A4 | 21a §21a.18.5: normalised settings emit an `info` `manifest` item | The `manifest` artifact is the redeploy badge, so it is **excluded** from `impactHash` and never carries a workload severity. | 21b.1.4, 21b.4.4 |
| A5 | "rename detection thresholds" is unstated | The threshold is **0**: no similarity scoring, ever. A changed identity is remove + add. | 21b.3.2 |

---

## 21b.1 Canonicalisation

Canonicalisation is one function and one hash. Everything else in this document assumes
both sides of every comparison have passed through it.

### 21b.1.1 The canonical value algebra

Seven runtime shapes exist. They normalise into `ABSENT` plus six canonical kinds:

| Runtime value | Canonical form | Rule |
|---|---|---|
| `undefined`, or an object key that is absent | `ABSENT` | `ABSENT` is not a JSON value; it is **deleted** from its parent. `{a: undefined}` and `{}` are the same value. |
| `null` | `null` | `null` is a value: "explicitly unset". It is preserved in canonical JSON and compares unequal to `ABSENT` **until** the setting-level normaliser (`21b.3.5`) maps it to `ABSENT` for its registry default. |
| boolean | `true`/`false` | No coercion. `"true"` ≠ `true`. |
| string | the exact UTF-16 string | No trimming, no case-folding, no NFC/NFKC at this layer. Field-specific normalisation happens in `21b.3.5`. |
| number | see below | `-0` → `0`. `NaN`, `±Infinity` → `SettingsImpactError('non_finite_number')`. |
| array | a JSON array | Order is either semantic (kept) or set (sorted) — `21b.1.3`. |
| object / `Map` | a JSON object | `Map` is serialised by key; a `Set` is serialised as a sorted array of its members. |

**Numbers.** At the trust boundary every *quantity* is converted to an integer before it
can reach the canonicaliser: CPU → `NanoCPUs = trunc(cores × 1e9)`, memory → bytes
(`parseMemoryBytes`, binary `k/m/g` = `1024ⁿ`, `Math.trunc`), durations → integer
milliseconds, replicas/retries → integers. Non-quantity numbers (versions, counts of
nodes, `startPeriodSeconds` used as a literal) use ECMAScript
`Number.prototype.toString()` — the shortest round-trip decimal, specified in ECMA-262,
locale-independent. BigInt is rejected (`unsupported_canonical_value`).

Consequence, and the reason there is no float tolerance anywhere:

```
canonicalCpu(0.5)   === canonicalCpu(0.50)                       // 500000000
canonicalCpu(0.3333333333) === canonicalCpu(0.3333333334)        // 333333333
canonicalBytes('512m') === canonicalBytes('0.5g')                // 536870912
canonicalBytes('1g')   === canonicalBytes('1024m')               // 1073741824
```

### 21b.1.2 `canonicalJson`

This supersedes both `stableStringify`
(`apps/api/tier/project/src/modules/manifest/services/manifest-diff.ts:33`) and the local
`canonicalJson` in `deployment-request-resolution.ts:792`. The two differ today: the first
drops `undefined` object values, the second serialises them as the literal token
`undefined` through string interpolation. The merged function is the first, plus number
and `Set`/`Map` handling, and it lives at `@deployer/settings-diff/hash`.

```ts
const cmp = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0) // UTF-16 code units

function canonicalJson(value: unknown): string {
    if (value === ABSENT || value === undefined) throw new SettingsImpactError('unsupported_canonical_value', 'ABSENT at the root', null)
    if (value === null) return 'null'
    switch (typeof value) {
        case 'boolean': return value ? 'true' : 'false'
        case 'string':  return JSON.stringify(value)          // no HTML escaping
        case 'number':  return canonicalNumber(value)          // rejects NaN/±Infinity, maps -0 → '0'
        case 'bigint':  throw new SettingsImpactError('unsupported_canonical_value', 'bigint', null)
    }
    if (Array.isArray(value)) return `[${value.filter(v => v !== undefined).map(canonicalJson).join(',')}]`
    if (value instanceof Set) return canonicalJson([...value].sort(cmp))
    if (value instanceof Map) value = Object.fromEntries(value)
    const record = value as Record<string, unknown>
    const keys = Object.keys(record).filter(k => record[k] !== undefined).sort(cmp)
    return `{${keys.map(k => `${JSON.stringify(k)}:${canonicalJson(record[k])}`).join(',')}}`
}
```

Rules that follow and are tested:

- **Key order is total and locale-free.** `cmp` is the `<` operator; `Array#sort` on
  strings is the same order. It is identical to codepoint order for every registry path
  (`[a-z][A-Za-z0-9_.\-\[\]]*`) and for env keys (`[A-Z_][A-Z0-9_]*`), which is the whole
  input domain. Non-BMP keys are rejected by the registry validator, so the UTF-16 vs
  codepoint difference can never be observed.
- **No `localeCompare`.** `diffManifest` (`manifest-diff.ts:451`, `:1192`) uses it; that
  is the environment-dependent bug 21.5 calls out. The engine never calls it.
- **Arrays are not reordered here.** Ordering is the caller's job per `21b.1.3`, so the
  canonicaliser cannot silently "fix" `Args` or a middleware chain.
- **Strings are escaped by `JSON.stringify` only.** No `\u`-escaping of `/`, no
  `toWellFormed` rewriting; a lone surrogate is a validation error before it reaches here.

### 21b.1.3 Array ordering

Two classes. An implementation must apply the identity sort **before** building the sealed
snapshot, not only before diffing, because `predicted.environmentHash` is computed over the
sealed snapshot (21a §21a.18.2).

| Array | Class | Order |
|---|---|---|
| `runtime.args`, `spec.Args`, `Command`, `HealthCheck.Test` | semantic | verbatim; `["sh","-lc","x"]` ≠ `["sh","-lc","x "]` |
| `route.middlewares`, `publicMiddlewares` | semantic | verbatim — a chain is a pipeline, order is behaviour |
| `namespaces`, `labels` values on the spec | semantic | verbatim |
| `network.portMappings` | set | `(containerPort, protocol, hostPort ?? -1)` ascending |
| `placement.constraints` | set | `(key, op, value)` ascending |
| `network.volumes` | set | `target` ascending (identity is the target, `21b.3.2`) |
| `build.args` | set | `key` ascending |
| `source.watchPaths`, `source.previewBranches` | set | `cmp` ascending |
| `network.dnsRecords` | set | `(type, name)` ascending |
| `env` (`EnvironmentVariables` → `Env`) | set | key ascending; serialised `KEY=value` |
| `TaskTemplate.ContainerSpec.Mounts` | set | `Target` ascending, then `Source` |
| `EndpointSpec.Ports` | set | `(TargetPort, Protocol)` ascending |
| `Secrets`, `Configs` | set | `File.Name` ascending |
| `TaskTemplate.Networks` | set | `Target` ascending |

Duplicated identities inside one set are a validation error (`duplicate_identity`), not a
silent last-wins: two `portMappings` for `8080/tcp` cannot both be applied.

### 21b.1.4 `impactHash`: the input set

`impactHash = sha256(utf8(canonicalJson(hashInput)))`, 64 lowercase hex.

The input set is **closed**. Adding a field to the report does not add it to the hash
until it is listed here.

```ts
type HashInput = {
    engineVersion: string
    serviceId: string
    projectId: string
    environment: { id: string | null; name: string; kind: string }
    settings: { current: CanonicalSettings; proposed: CanonicalSettings } // post-normalise, post-clamp
    facts: Record<FacetName, string>                                    // context.facets
    verdict: 'noop' | 'changes' | 'blocked'
    changes: SettingChange[]
    artifacts: ArtifactChange[]   // kind === 'manifest' is filtered out
    kept: KeptItem[]
    notConsumed: NotConsumedItem[]
    release: { required: boolean; rebuilds: boolean; because: string }
    approval: { required: boolean; because: string; decidableBy: string[]; requesterCanDecide: boolean }
    blocked: BlockedItem[]
    confirmations: Confirmation[]
    notices: string[]
    truncated: { changes: number; artifacts: number; kept: number; notices: number }
}
```

Excluded, each for a stated reason, and each with a test that flipping it does not move
the hash:

| Excluded | Why |
|---|---|
| `impactHash` itself | self-reference |
| `generatedAt` | injected clock; preview at T0 and save at T1 must agree |
| `origin` | provenance (`preview`/`save`/`apply`/`conformance`), not content; otherwise a save never matches its preview |
| `predicted.*` | pure functions of the included inputs. `planHash` additionally embeds `source`'s per-run refs (`commitSha`, PR), which 21a §21a.18.5 rules out as a config change |
| `summary` | derived from `changes` |
| `readyToSave`, `truncated` booleans | derived from `blocked` / list lengths |
| every `manifest` artifact | the redeploy badge (A4): a stored text that resolves identically must not invalidate a preview |
| secret values and secret hashes per key | `predicted.environmentHash` already folds them; per-key hashes would leak a rotation oracle |

`facts` contributes only the eight facet digests of `context.facets`, never the raw facts:
a staging and a production report differ because `environment`/`approvalPolicy` facets
differ, and the hash says so without carrying cluster node lists.

**Why not hash the whole serialised report.** 21a's phrasing ("with `impactHash` omitted")
would include `generatedAt`. Bitten once, that makes every Save 409 for a reason the
operator cannot fix. The closed set above is the same information minus time, provenance,
and the `predicted.*` digests (only `planHash` would add anything, and what it would add is
the per-run refs).

### 21b.1.5 Process stability

- The digest input is the UTF-8 bytes of `canonicalJson`, no BOM, no trailing newline.
- `node:crypto` `createHash('sha256')` — one implementation; a browser build uses
  `crypto.subtle.digest('SHA-256', ...)` and the parity test compares the two on every
  fixture, because `TextEncoder` and `Buffer.from(s,'utf8')` agree on well-formed
  strings only.
- No salt, no key, no per-tenant namespace: the same bytes hash the same on every host,
  in every process, under `LC_ALL=C` and `LC_ALL=tr_TR.UTF-8`.
- `engineVersion` is inside the hash, so a preview rendered by an older engine is stale
  by construction, not by a timestamp comparison.

---

## 21b.2 Artifact extraction

Extraction is two steps, and the second is data:

```
resolved settings + facts ──▶ Side (resolved plan, runner spec leaves, lane config, ledger) ──▶ ArtifactGraph × 2
                                                                                                │
                                                                                       diff (21b.3)
```

A `Side` is built **twice** (current, proposed) from the same functions. Neither side ever
reads the other; that is what makes the comparison symmetric.

```ts
type Side = {
    settings: ResolvedDeploymentSettings       // resolveDeploymentRequest + applyResolvedExecutionRules
    runnerKind: RuntimeRunnerKind              // executed kind, not the stored builder id
    runnerSpec: RunnerSpecLeaves | null        // from ImpactRunnerAdapter; null when blocked/unavailable
    routes: LaneTraefikConfig                  // buildLaneTraefikConfig for this side
    probes: WorkloadHealthcheck | null          // resolveWorkloadHealthcheck per side
    mounts: MountNode[]                        // parsed from effectiveConfig.volumes + storage binding
    env: EnvNode[]                             // runtime-scoped, keyed
    buildInputs: { args: Map<string,string>; secrets: Set<string>; runtime: Map<string,string> }
    ledger: DnsRecord[]
    previewHosts: string[]
}
```

`RunnerSpecLeaves` is the only opaque part. The runtime adapter owns the two calls that
cannot live in the package (21 §21.3.2):

| Adapter method | Real builder it wraps |
|---|---|
| `buildSwarmSpecInput(input) → toDockerServiceSpec` | the inline `specInput` at `apps/api/tier/runtime/src/modules/runners/swarm/swarm-runtime-runner.service.ts:711`, mapped by `packages/docker/src/engine/swarm/swarm-spec.mapper.ts:30` |
| `buildContainerCreateInput(input)` | the inline `containers.create` argument at `apps/api/tier/runtime/src/modules/runners/docker/docker-runtime-runner.service.ts:502` |

The adapter returns `{ digest, leaves }` where `leaves` is the flattened, sorted leaf map
of the built spec **plus** an owner list per leaf. The owner list is a declared table in
the adapter (`21b.2.2`); it is not inferred, because `toDockerServiceSpec` receives values
and cannot know their origin.

### 21b.2.1 Node schema

```ts
type ArtifactNode = {
    kind: ArtifactKind                     // the 17 kinds of 21.6
    id: string                             // '<kind>.<identity>' for singletons, kind-specific below
    identity: string                       // the sorting / matching key inside a kind
    appliesAt: 'immediate' | 'next-release'
    extractor: ExtractorId                 // closed registry, not a closure
    feeds: SettingPath[]                   // declared outgoing edges; [] for sink nodes
    transitivelyFeeds: ArtifactKind[]      // computed from the table, never written by hand
    value: unknown                         // canonical value for this side
}
```

`extractor` names one of a closed set, so the graph is a literal table any implementer can
transcribe:

| `ExtractorId` | Produces | Source |
|---|---|---|
| `spec-leaves` | leaf map of the runner spec | `runnerSpec.leaves` |
| `scalar` | one canonical scalar | a value path in `Side` |
| `keyed-set` | `Map<identity, value>` | a list + identity function |
| `traefik-routers` | router map restricted to this service | `Side.routes` |
| `traefik-service` | `servers[0].url` for this service | `Side.routes` |
| `traefik-middlewares` | middlewares referenced by owned routers | `Side.routes` |
| `dns-ledger` | record map for this host | `Side.ledger` |
| `preview-hosts` | the hostname set for the configured branches | `Side.previewHosts` |
| `presence` | `{ present: true }` or `ABSENT` | `secretRefs`/`configRefs` |
| `hash-pair` | `{ planHash, environmentHash }` | `hashReleasePlan`, `hashDeployableConfig` |

### 21b.2.2 Node table (the graph, as data)

`feeds` is the declared edge set. `→` lists the transitively reachable artifacts, computed
once from this table at module load (a pure function over the table, not hand-written for
each node).

| Kind | `id` | `extractor` | `appliesAt` | `feeds` | Reaches |
|---|---|---|---|---|---|
| `container-spec` | `container-spec.<service>` | `spec-leaves` | next-release | `[]` (sink; owners are on the leaves) | — (leaf) |
| `env` | `env.<KEY>` | `keyed-set` | next-release | `environmentVariables.<KEY>`, `environmentVariableScopes.<KEY>` | `container-spec` (Env) |
| `build-arg` | `build-arg.<KEY>` | `keyed-set` | next-release | same two env paths, `build.args` | `release.rebuilds` → `container-spec` (Image, next image) |
| `build-secret` | `build-secret.<KEY>` | `presence` | next-release | `build.buildSecrets`, scoped env key | `release.rebuilds` |
| `mount` | `mount.<target>` | `keyed-set` | next-release | `network.volumes`, `builderConfig.volumeMounts` | `container-spec` (Mounts/Binds) |
| `secret` | `secret.<name>` | `presence` | next-release | `network.secretRefs` | `container-spec` (Secrets) |
| `config` | `config.<name>` | `presence` | next-release | `network.configRefs` | `container-spec` (Configs) |
| `port` | `port.<n>` | `keyed-set` | next-release | `runtime.port`, `network.portMappings` | `health-probe`, `container-spec` (EndpointSpec.Ports, Labels), `route` |
| `health-probe` | `health-probe.<service>` | `scalar` | next-release | `health.*`, `runtime.port` (when `health.port` is null) | `container-spec` (HealthCheck), convergence gate |
| `resources` | `resources.<service>` | `scalar` | next-release | `runtime.resources.*`, `metadata.resources` fallback | `container-spec` (Resources) |
| `placement` | `placement.<service>` | `scalar` | next-release | `placement.constraints`, `placement.preferences`, facts `.cluster` | `container-spec` (Placement) |
| `replicas` | `replicas.<service>` | `scalar` | next-release | `runtime.replicas`, facts `.clamp.replicas` | `container-spec` (Mode) |
| `route` | `route.<name>-<lane>`, `route.<service>.service`, `route.<service>.middleware.<name>` | `traefik-routers` / `traefik-service` / `traefik-middlewares` | immediate | `domains.*`, `network.*`, `runtime.port`, service name | — |
| `dns` | `dns.<record>` | `dns-ledger` | immediate | `network.networkConfig.*`, `network.dnsRecords`, facts `.dns` | — |
| `preview-host` | `preview-host.<fqdn>` | `preview-hosts` | next-release (next preview) | `source.previewBranches`, `preview.subdomainTemplate`, facts `.domains.primary`, facts `.preview` | — |
| `approval` | `approval.<environment-id>` | `scalar` | immediate | facts `.project.requireApprovalForProduction`, facts `.environment.kind` | — |
| `manifest` | `manifest.<service>` | `hash-pair` | next-release | every node above | — (badge only; excluded from the hash) |

The **container spec owner table** — the only place a setting path may be attributed to a
spec leaf. Anything not in this table may not appear in a changed leaf set between two
settings resolutions; the platform-owned leaves (`UpdateConfig.*`, `Labels.deployer.managed*`,
`deployer.deployment_id`) are constant across sides and are removed from both leaf maps
before diffing so they can never manufacture a change.

| Spec leaf (prefix match) | Owner setting paths |
|---|---|
| `TaskTemplate.ContainerSpec.Image` | `source.image`, `build.*` |
| `TaskTemplate.ContainerSpec.Env` | `environmentVariables.*`, `environmentVariableScopes.*` |
| `TaskTemplate.ContainerSpec.Secrets` | `network.secretRefs` |
| `TaskTemplate.ContainerSpec.Configs` | `network.configRefs` |
| `TaskTemplate.ContainerSpec.HealthCheck.*` | `health.*`, `runtime.port` |
| `TaskTemplate.ContainerSpec.Mounts[]` / docker `Binds[]` | `network.volumes`, `builderConfig.volumeMounts` |
| `TaskTemplate.ContainerSpec.Labels.deployer.service_port` | `runtime.port` (via probe port) |
| `TaskTemplate.Resources.Limits.*` / `.Reservations.*` | `runtime.resources.*` |
| `TaskTemplate.Placement.*` | `placement.constraints`, `placement.preferences` |
| `TaskTemplate.Networks[].Target`, `.Aliases` | `network.networkMode` |
| `TaskTemplate.RestartPolicy.*` | `runtime.restart.*` |
| `TaskTemplate.StopGracePeriod` | `runtime.gracefulShutdownSeconds` |
| `TaskTemplate.ContainerSpec.Command`, `.Args` | `runtime.startCommand`, `runtime.args` |
| `TaskTemplate.ContainerSpec.User`, `.Groups`, `.ReadOnly`, `.CapabilityDrop`, `.CapabilityAdd` | `runtime.security.*` |
| `Mode.Replicated.Replicas` | `runtime.replicas` |
| `EndpointSpec.Ports[]` | `runtime.port`, `network.portMappings` |
| `EndpointSpec.Mode` | `network.endpointMode` |

### 21b.2.3 Extraction order and identity

Extraction is deterministic and side-local:

1. `settings` ← `applyResolvedExecutionRules(resolveDeploymentRequest(saved), clamp)`. Both
   sides run the same resolver on the same clamp; a patch above the maximum therefore
   collapses to equality (21.10 `clamp`).
2. `runnerKind` ← `SERVICE_RUNNER_EXECUTIONS[runnerId]`
   (`packages/contracts/entities/src/entities/service/executor-registry.ts:51`). `unavailable`
   ⇒ `blocked` with `reason`, `runnerSpec = null`, and every `spec-leaves` node is absent
   from the graph (never a fake plan).
3. `mounts` ← parse `effectiveConfig.volumes` (`"source:target[:ro]"`) plus the storage
   binding; identity is the **target** (docker reports the bind destination, swarm
   `Mounts[].Target`). A `"a:/data"` → `"b:/data"` change keeps the identity and changes
   `source`; that is a rollout, not data loss — the target still exists.
4. `env` ← `resolveBuildInputs` (`deployment-request-resolution.ts:689`) splits one map
   into `buildArgs`, `buildSecrets`, `runtimeEnvironment`. `env.<KEY>` exists iff the key
   is in `runtimeEnvironment`; `build-arg`/`build-secret` iff in the build side.
5. `probes` ← `resolveWorkloadHealthcheck` (`apps/api/tier/runtime/src/modules/runners/base/service-healthcheck.ts:56`)
   with `port = healthCheck.port ?? effectiveConfig.port` — the same fold the execution
   workflow performs at `deployment-execution-workflow.service.ts:2040`
   (`resolveServiceHealthCheck`). `null` in, `null` out: a service with neither a port nor
   a command probe simply has no `health-probe` node on that side.
6. `placement` ← the adapter's executor label `deployer.placement` through
   `resolvePlacement` (`apps/api/tier/runtime/src/modules/runners/swarm/swarm-runner.helpers.ts:141`)
   → `toSwarmPlacement` (`packages/swarm/src/placement/node-placement.ts`). Eligible-node
   count is computed from `facts.cluster.placementLabels` with the same matcher; it is
   part of the artifact value and therefore part of the change.
7. `routes` ← `buildLaneTraefikConfig`
   (`apps/api/shared/src/core/modules/platform-ingress/services/lane-traefik-config.ts:148`)
   with `routes` = this service's `LaneRoute[]`, `domains` = lane domains, `services` =
   `{ [name]: "http://<name>:<port>" }`, `middlewares` = `facts.middlewares`. Owned routers
   are exactly those whose key is `<route.name>-<lane>` for a route name this service
   declares; owned middlewares are those named by an owned router. The engine never builds
   a router itself.
8. `dns` ← `facts.dns.records` filtered to this service's hosts, after `normalizeHost`
   (`apps/api/shared/src/core/modules/platform-ingress/services/reserved-hosts.ts:15`).
9. `previewHosts` ← for each configured preview branch, the name from
   `PreviewNamingService.buildPreviewName`
   (`apps/api/shared/src/core/modules/deployment/services/preview-naming.service.ts`),
   placed under the zone above the primary mapping, exactly as `resolveHost` does
   (`apps/api/tier/fleet/src/modules/providers/code/github/services/preview-provisioning.service.ts:196`).
   `branch_hash` uses `sha256(`${serviceId}:${branchName}:${commitSha ?? ''}`).slice(0,7)` —
   the algorithm already in that file; the engine re-implements only the pure parts and
   the parity test compares against the service.
10. `approval` ← `requiresProductionApproval` / `canDecideDeploymentApproval`
    (`apps/api/tier/runtime/src/modules/deployment/services/deployment-approval.policy.ts:19`).

### 21b.2.4 The graph is data

`impact-graph.ts` exports `ARTIFACT_GRAPH: readonly ArtifactNode[]` built from literal
rows. The transitive closure is computed by a pure `closureOf(kind)` over `feeds`, used
only to fill `because` and the `kept` labels; no branch of the engine may consult
`feeds` to decide a severity. Severity reads the **spec leaf set** and the node kind
(`21b.4`), so adding a field to a table row cannot change a severity by itself.

### 21b.2.5 `notConsumed`

A changed setting whose capability has no consumer is not a change and is not `noop`
noise. It is:

```ts
type NotConsumedItem = { path: string; value: 'changed' | 'added' | 'removed'; reason: string; parity: 'pending' | 'refused' }
```

Populated from `SERVICE_CONFIG_PARITY` verdicts `pending`/`refused` (`traefikConfig`,
`resourceLimits.storage`, `providerConfig.authSecretRef`, `builderConfig.strategy`, …) and
from `refusedServiceConfigFields` (`apps/api/tier/project/src/modules/service/services/service-config-refusals.ts:21`).
A `refused` key that is **new or changed** also produces a `blocked` entry with
`source: 'write-refusal'`; `pending` produces only `notConsumed`. Neither appears in
`changes[]` or `summary`. The three builder gaps the vectors require (`portMappings`,
`volumes`, placement rows) are **not** `notConsumed`: they are real artifacts, and their
golden vectors fail until the builders consume them.

---

## 21b.3 Comparison

### 21b.3.1 Per-node diff

One diff per `(kind, identity)` present on either side:

```ts
type LeafDiff = { path: string; from: Json | ABSENT; to: Json | ABSENT }
type NodeDiff = {
    kind: ArtifactKind
    id: string
    identity: string
    action: 'created' | 'updated' | 'deleted' | 'unchanged'
    leaves: LeafDiff[]          // sorted by path, never empty when action !== 'unchanged'
    because: SettingPath[]      // union of owners of the changed leaves, sorted
}
```

`action` is derived, never stored:

| Condition | `action` |
|---|---|
| node on proposed only | `created` |
| node on current only | `deleted` |
| node on both, `leaves` non-empty | `updated` |
| node on both, `leaves` empty | `unchanged` |

`unchanged` nodes are emitted for every node present on both sides; the report reduces them
to **one `kept` entry per kind** with a count in `label` (`"env keys (14)"`) plus at most
one named example, so `kept` stays bounded without hiding what was preserved.

### 21b.3.2 Identity, and the rename threshold

| List | Identity | Compared fields |
|---|---|---|
| `env`, `build-arg` | key | presence + (masked) value |
| `build-secret` | key | presence only |
| `mount` | target path | source, readOnly, type |
| `secret`, `config` | name | presence, file name, mode |
| `port` | port number | role (`primary`/`published`/`both`), publishedPort, protocol |
| `route` | router key `<name>-<lane>` | rule, service, entryPoints, tls, middlewares, priority |
| `dns` | `(name, type)` | content, ttl, proxied |
| `preview-host` | fqdn | presence |
| `placement.constraints` | `(key, op)` | value |
| `network.portMappings` | `(containerPort, protocol)` | hostPort, published mode |
| `processes` | name | ports, replicas, role |
| `watchPaths` | glob | itself |
| `build.args` | key | value |

**Rename detection: none.** `threshold = 0`. A different identity is a `deleted` node plus a
`created` node, in that order after sorting. A similarity score is not admissible because
it cannot be made symmetric and transitive at the same time (`sim(a,b) = sim(b,a)` holds,
but the clustering it induces does not), and a diff that guesses intent is a diff that
lies (21.11). The one place a "rename-like" outcome is useful — a `Process` whose port
changed — is already expressible as the same identity with a changed field, which is what
`processes` keyed by `name` gives.

### 21b.3.3 Quantities

Every quantity is compared as the integer the runner would send. No epsilon.

| Quantity | Canonical unit | Conversion | Compared |
|---|---|---|---|
| CPU limit / reservation | NanoCPUs (int) | `trunc(cores × 1e9)` | exact |
| Memory limit / reservation | bytes (int) | `parseMemoryBytes` binary, `trunc` | exact |
| Health interval / timeout / start period | ms (int) | `seconds × 1000` | exact |
| Stop grace, restart delay | ms (int) | `seconds × 1000` | exact; `StopGracePeriod` leaf is ns (`× 1e9`) inside the spec map |
| Replicas, retries, max attempts | int | `Math.trunc` after validation | exact |
| Ports | int | 1..65535 | exact |
| `pids` | int | — | exact |
| Node free capacity (facts) | millicores / MiB | already int | exact |

Reporting formats the integer, never the stored string: memory as binary MiB/GiB
(`1 GiB = 1024 MiB`), CPU as cores with up to 3 decimals from NanoCPUs. `0.5` and `0.50`
are the same input; `0.5` and `0.51` are `500000000` vs `510000000` and a real change.

### 21b.3.4 Secrets

Three sentinels, three meanings, never a literal:

| Layer | Marker | When |
|---|---|---|
| env value whose key is in `secretEnvironmentVariables` | `MASKED_ENV_VALUE` (`=== '***'`) | `from`/`to` of a `changes[]` item, `detail` of an `env` artifact |
| build secret / build arg marked secret | `***` | `build-secret.*`, `build-arg.*` |
| secret ref | `env:<KEY>` / `secret:<name>` | `because`, `kept`, `detail` |

Comparison still needs to know *whether* a secret changed. The adapter supplies a
per-key sha256 in `facts.environmentValues` (and in the patch, immediately, before the
core sees the patch). The core compares hashes, renders markers, and never emits the hash
per key in the report — only the aggregate `predicted.environmentHash` and the
`context.facets.environment` digest. `environmentVariables` never enter `changes[].from/to`
as a literal when the key is secret, even if the caller sent the literal (vector 7).

### 21b.3.5 Default equals unset

Applied per side, before comparison, by `normalizeSetting(path, raw, resolvedSide)`:

| Condition | Result |
|---|---|
| `raw === undefined` | `ABSENT` |
| `raw === null` and the registry spec has `default` or `defaultFrom` | `ABSENT` (inherit) |
| `raw === ''` and the spec says empty means unset (start command, args entries, volume strings) | `ABSENT` |
| the value deep-equals the spec's resolved `default`/`defaultFrom` | `ABSENT` for the artifact comparison; the raw value is retained for `environmentHash` |
| `health.path` | prefix `/` |
| `startCommand`, `args[]`, command probe | `trim()` |
| host, domain, `dns.name` | `normalizeHost` |
| memory / cpu strings | quantised integer |
| `volumeMounts` entry | `{ source, target, readOnly }`, keyed by target |

Defaults come from the same constants the resolver uses: `DEFAULT_HEALTH_CHECK`
(`apps/api/tier/project/src/modules/service/services/service-effective-config.ts:25`),
`DEFAULT_HEALTH_CHECK_PATH/INTERVAL/TIMEOUT/RETRIES/START_PERIOD` in
`deployment-execution-workflow.service.ts:81`, `PROJECT_PREVIEW_POLICY_DEFAULTS` and
`_BOUNDS` (`packages/contracts/entities/src/entities/project/settings.schema.ts:90`), and
the runner's own "absent reservation means the limit is the reservation"
(`swarm-runtime-runner.service.ts:684`: `cpuReservationShares ?? cpuShares`).

Consequence: `health.timeoutSeconds: null` → `10` and `health.timeoutSeconds: 10` are the
same artifact. The report has `changes: []`, `verdict: 'noop'`, and — because the stored
text differs — a `manifest` artifact whose `environmentHash` moved. That item is the
redeploy badge and is excluded from `impactHash` (A4), so the preview hash does not move.

---

## 21b.4 Severity

### 21b.4.1 Three enums, one projection

```ts
// per item and per report; the union of 21.6 minus `blocked`
export type ImpactSeverity = 'noop' | 'info' | 'scale' | 'route' | 'dns' | 'rollout' | 'recreate' | 'destructive'

// report-level gates, realised as booleans + because + approval fields
export type GateKind = 'release' | 'approval'

// §24.7.1, persisted on the release manifest and in history
export type ChangeSeverity =
    | 'noop' | 'scale' | 'rollout' | 'recreate' | 'route' | 'release' | 'approval' | 'destructive'

export function toChangeSeverity(reportSeverity: ImpactSeverity, gates: { release: boolean; approval: boolean }): ChangeSeverity
```

Projection, total and ordered (first match wins):

| Input | `ChangeSeverity` |
|---|---|
| `destructive` | `destructive` |
| `recreate` | `recreate` |
| `rollout` | `rollout` |
| `scale` | `scale` |
| `route`, `dns` | `route` |
| `info`, `noop` with `approval.required` | `approval` |
| `info`, `noop` with `release.required` | `release` |
| `info`, `noop` | `noop` |

`blocked` is **not** in any severity (§24.7.1): it is `blocked[]`, and a blocked report
still carries the severity its (unapplied) artifacts would have had — vector 4 is
`rollout` + `blocked`.

### 21b.4.2 Rank (for the aggregate only)

```ts
const RANK: Record<ImpactSeverity, number> =
    { destructive: 8, recreate: 7, rollout: 6, scale: 5, route: 4, dns: 3, info: 2, noop: 1 }
```

`report.severity = max(RANK over artifacts ∪ changes)`. Workload replacement outranks
routing; `scale` outranks `route` because it changes task count, while a route change
re-points traffic at an identical backend. The order is total, so two implementers cannot
disagree about a headline.

### 21b.4.3 Per-artifact decision table

Evaluated per node, **in this order, first match wins**. `S` is the changed leaf set of
the `container-spec` node; `R` is the executed runner kind.

| # | Condition | Severity | `reasonCode` |
|---|---|---|---|
| 1 | a `blocked[]` entry exists for this node's cause | unchanged — `blocked` never rewrites a severity | — |
| 2 | `kind === 'replicas'` and `action === 'updated'` and the runner honours replicas | `scale` | `replicas_changed` |
| 3 | `kind === 'replicas'` and the runner is single-container (non-swarm) | `noop` + notice | `replicas_ignored` |
| 4 | `kind === 'mount'` and `action === 'deleted'` | `destructive` | `volume_mount_removed` |
| 5 | `kind === 'secret' \| 'config'` and `action === 'deleted'` | `destructive` | `credential_mount_removed` |
| 6 | `kind === 'route'` and the deleted mapping was primary and published | `destructive` | `published_host_removed` |
| 7 | `kind === 'container-spec'` and `S === {'Mode.Replicated.Replicas'}` | node not emitted (rule 2 owns it) | — |
| 8 | `kind === 'container-spec'` and any of `TaskTemplate.Networks[*].Target`, `TaskTemplate.Networks[*].Aliases`, `EndpointSpec.Mode`, `ContainerSpec.User`, `.Groups`, `.ReadOnly`, `.CapabilityDrop`, `.CapabilityAdd` ∈ `S` | `recreate` | `network_or_sandbox_changed` |
| 9 | `kind === 'container-spec'` and a `Mounts[].Target`/`Binds[]` destination present on current is absent on proposed | `destructive` | `volume_mount_removed` |
| 10 | `kind === 'container-spec'` and a `Secrets[].File.Name`/`Configs[].File.Name` present on current is absent on proposed | `destructive` | `credential_mount_removed` |
| 11 | runner kind changed (`runtime.runner` resolved kind differs) | `recreate` | `runner_changed` |
| 12 | `kind === 'container-spec'`, `S` non-empty, `R === 'swarm'` | `rollout` | `task_template_changed` |
| 13 | `kind === 'container-spec'`, `S` non-empty, `R !== 'swarm'` | `recreate` | `container_replaced` |
| 14 | `kind ∈ {env, build-arg, build-secret, mount, secret, config, port, health-probe, resources, placement}`, `action !== 'unchanged'`, and the spec leaf it feeds changed | the container-spec severity from 8–13 | inherits `reasonCode` |
| 15 | same kinds, `action !== 'unchanged'`, but no spec leaf changed (the field is stored and not consumed by the builder yet) | `rollout` on swarm / `recreate` otherwise, plus `release.required` | `builder_gap` |
| 16 | `kind === 'route'` (not 6) | `route` | `route_changed` |
| 17 | `kind === 'dns'` | `dns` | `dns_record_changed` |
| 18 | `kind === 'preview-host'` | `info` | `preview_host_predicted` |
| 19 | `kind === 'approval'` | `info` | `approval_gate` |
| 20 | `kind === 'manifest'` | highest severity among workload artifacts; `info` if only `environmentHash` moved | `manifest_updated` / `manifest_hash_moved` |
| 21 | setting-level `changes[]` carries no artifact (rules/policy; capability `rules`, `preview`, `lifecycle` timeout) | `info` | `policy_only` |
| 22 | nothing changed | `noop` | `unchanged` |

Rule 15 is the deliberate "stored but not yet consumed" case the vectors require: the
severity is the one the eventual spec change will have, so a builder gap cannot be
mistaken for a no-op, and the `notices` entry says the builder does not consume it yet.

Rule 7's suppression happens in `toArtifactChange`, not in `diffArtifacts`: the leaf is
real and is diffed, and the projection drops the `container-spec` item, which is why
vector 1 carries a `replicas` item and no `container-spec` item.

Rule 14's inheritance is what makes a port change report `rollout` on `health-probe`,
`port`, `route` and `container-spec` with one cause and four consequences (vector 5).

### 21b.4.4 Recreate triggers (exhaustive)

A runner re-creates, rather than rolls, when any of these is true; the list is closed:

1. the executed runner kind changed;
2. `TaskTemplate.Networks` target/aliases changed, or `networkMode` changed between
   `bridge`/`host`/`overlay`;
3. `EndpointSpec.Mode` changed;
4. sandboxing changed (`User`, `Groups`, `ReadOnly`, `CapabilityDrop`, `CapabilityAdd`);
5. the executed runner is not rolling (`R !== 'swarm'`) and any workload leaf changed;
6. the runner is `docker_compose` and its stack membership changed (a service added to or
   removed from the compose file) — reported as `recreate` plus a stack notice.

Not a recreate trigger: a resource change on swarm (rollout), a mount added (rollout), a
route change (immediate), a replica change (scale), an env value rotation (rollout).

### 21b.4.5 Gates

```ts
release.required =
    artifacts.some(a => a.appliesAt === 'next-release' && a.action !== 'unchanged' && a.severity !== 'info')
    || release.rebuilds

release.rebuilds =
    buildInputsChanged && !producesPrebuiltImage
    // producesPrebuiltImage := settings.source.sourceType === 'custom'
    //                          && typeof settings.source.customData?.containerImage === 'string'
    // the parity test asserts this agrees with the resolver's IMAGE_PROVIDER_IDS
    // (`deployment-request-resolution.ts:106`)

approval.required =
    requiresProductionApproval({ environment: facts.environment.name, requireApprovalForProduction: facts.project.requireApprovalForProduction })
    && release.required

approval.decidableBy = approval.required ? ['owner', 'maintainer'] : []
approval.requesterCanDecide =
    approval.required && canDecideDeploymentApproval({ role: facts.project.requesterRole, soleProjectMember: facts.project.soleMember, isRequester: true })
```

`facts.project.requesterRole` and `facts.project.soleMember` are required additions to
`CapabilityFacts`; 21a's fixtures gain them with `'owner'` / `false`, which reproduces the
expected `requesterCanDecide: false` in vector 6 without changing any other field. A
missing fact is a bug (§24.7.1), not a default.

`release.because` comes from one table in `explain.ts`, selected by the first matching row
of: runner changed, image rebuilt, task template changed, route-only, policy-only. The
strings in 21a are the fixture constants for those rows.

### 21b.4.6 `verdict`

```
blocked.length > 0                                  → 'blocked'
every changes[].severity and artifacts[].severity ∈ {noop, info}
    and notConsumed has no entry with parity 'refused' → 'noop'
otherwise                                            → 'changes'
```

`readyToSave = blocked.length === 0`. `canSubmit = readyToSave && every confirmation
acknowledged`; the engine computes only the first and returns `confirmations` so the sheet
can compute the second identically.

---

## 21b.5 Masking and truncation

### 21b.5.1 Fields that never appear

| Never emitted | Where it exists |
|---|---|
| any value of a key in `secretEnvironmentVariables` | patch, facts hashes only |
| any build secret value (`buildSecrets`, `***` convention) | facts presence only |
| secret/config payloads (`docker secret inspect` data) | name and file name only |
| `providerConfig.authSecretRef` value, registry credentials, `registryAuth` | absent from `ResolvedDeploymentSettings` |
| `source.customData` any field other than `containerImage` | resolver already projects only that field (`stableSource`) |
| raw per-key env hashes | only `predicted.environmentHash` and `context.facets.environment` |
| `generatedAt`-adjacent timing (durations, now) | `generatedAt` only |
| any filesystem path outside the container (`mount.Source` host path) | mount `source` is a volume/bind name; a host path that embeds a home directory is reduced to its basename with a notice |

The masking function is the single `maskSettings` of §24.7.2 D8; the report is a
`maskSettings` output shape, so a new secret field is masked by adding a spec, not by
editing the engine.

### 21b.5.2 Counts and caps

```ts
type Truncation = { changes: number; artifacts: number; kept: number; notices: number } // omitted counts
```

| List | Cap | Ordering before cap | Counts |
|---|---|---|---|
| `changes` | 50 | `id` ascending (`cmp`) | `summary.changedSettings` and `summary.bySeverity` computed **before** truncation |
| `artifacts` | 50 | `id` ascending | not summarised; `truncated.artifacts` is the omitted count |
| `kept` | 50 | `id` ascending | `truncated.kept` |
| `notices` | 20 | insertion order, which is itself deterministic | `truncated.notices` |
| `confirmations` | never truncated | `reasonCode` ascending | one per destructive item |
| `blocked` | never truncated, deduplicated by `(code, path)` | `(sourceRank, code, path ?? '')` | — |
| `notConsumed` | never truncated | `path` ascending | bounded by the registry's `pending`/`refused` key count, so no cap is needed |

`blocked` is not truncated because Save is disabled by it: a cap would let a report say
"ready" while hiding a refusal. Deduplication is what keeps it bounded — a group change
refused for 200 children collapses to the distinct `(code, path)` pairs.

### 21b.5.3 Blocked is a channel, not a severity

`blocked[]` is ordered by `sourceRank`: `validation` < `write-refusal` < `trigger-policy` <
`executor-registry` < `facts`. A blocked setting is removed from `changes[]` and its
artifact conclusion is kept but marked by the shared notice: *"The predicted artifacts
below are not applied while the save is blocked."* No blocked item ever carries severity
`blocked`; a consumer that switches on severity cannot accidentally render Save-enabled.

---

## 21b.6 Determinism and performance

### 21b.6.1 Complexity

Let `K` = registry keys (200), `E` = env keys (≤ 200), `R` = routes (≤ 50), `L` = lanes
(3), `P` = spec leaves (≤ 60 for the swarm mapper, ≤ 25 for container create).

| Step | Bound | Why |
|---|---|---|
| normalise both settings | `O(K)` | one pass per side, `Map` lookups |
| extract spec leaves | `O(1)` in `K` | leaves come from the adapter's already-built spec |
| extract env / build inputs | `O(E)` | one split, one sort |
| extract routes | `O(R · L)` | `buildLaneTraefikConfig`; `L ≤ 3`, so `O(R)` |
| extract dns / preview hosts | `O(R + 3)` | filter by host; ≤ 3 preview probes |
| diff | `O(P + E + R)` | every identity map built once, joined by key |
| emit + sort | `O(n log n)`, `n ≤ 50` after the cap | sorted before truncation |
| hash | `O(size of report)` | one serialisation |

Total per call is linear in the inputs plus a small `n log n`. **No nested scan over
`K`, `E` or `R` is permitted**: identity joins use `Map`, never `Array.find`/`filter` inside
a loop, which would be `O(K²)` at 200 keys — the case the brief asks to bound. The only
nested loop is routes × lanes, bounded by 3.

### 21b.6.2 Memoisation

- `planSettingsChange` is pure and therefore memoise-able by the caller, never inside the
  package. A module-level cache would retain secret-bearing inputs across requests; it is
  forbidden.
- Inside one call, each side is resolved once and reused: `resolveDeploymentRequest` ×2,
  `applyResolvedExecutionRules` ×2, `buildLaneTraefikConfig` ×2,
  `resolveWorkloadHealthcheck` ×2, `hashEnvironmentVariables` ×2,
  `hashDeployableConfig` ×2.
- The transitive `closureOf(kind)` is computed once at module load from `ARTIFACT_GRAPH`
  and frozen; it is data, so caching it is safe.
- Nothing else is cached. A cache keyed on `(current, patch, facts)` must include the facts
  digests, because facts are time-varying (the stale-hash case).

### 21b.6.3 Pure boundaries

| Module | Imports allowed | Forbidden |
|---|---|---|
| `settings-diff/resolve.ts` | `@deployer/contracts-*`, sibling normalise | `node:*`, Effect, DB |
| `settings-diff/normalize.ts`, `capabilities.ts`, `impact-graph.ts`, `change.ts`, `explain.ts`, `schema.ts` | types only | anything with I/O |
| `settings-diff/hash.ts` | `node:crypto` | everything else; exported only via `/hash` |

No `Date` (use `now`), no `Math.random`, no `process.env`, no `fs`, no network, no
`localeCompare`, no `Intl`, no `toLocaleString`. The runtime adapter is the only place that
reads a clock, a repo, or Docker.

---

## 21b.7 Pseudocode

### 21b.7.1 Entry point

```ts
type SettingsImpactInput = {
    current: ResolvedDeploymentSettings        // saved row, already clamped — 21.3's `current`
    settings: ServiceSettingsV1                 // the envelope `current` was resolved from (adapter-supplied)
    patch: ServiceSettingsPatch                 // sparse { set, unset } in envelope keys
    facts: CapabilityFacts
    now: string                                // ISO instant
    engineVersion: string
    serviceId: string
    projectId: string
    origin: 'preview' | 'save' | 'apply' | 'conformance'
}

function planSettingsChange(input: SettingsImpactInput): SettingsImpactReport {
    const currentSide = buildSide(input.current, input.facts)
    // The patch merges into the ENVELOPE, then the same resolver runs on the result.
    // `resolve(envelope) === input.current` is the `resolve-parity` invariant (21.10).
    const proposedEnvelope = applyPatch(input.settings, input.patch)             // RFC 7386 merge
    const proposedSide = buildSide(
        applyResolvedExecutionRules(resolveDeploymentRequest(migrateLegacySettings(proposedEnvelope)), input.facts.clamp),
        input.facts,
    )

    const blocked = collectBlocked(proposedSide, input.facts, input.patch)       // 21b.5.3
    const notConsumed = collectNotConsumed(input.settings, proposedEnvelope)
    const diffs = diffArtifacts(ARTIFACT_GRAPH, currentSide, proposedSide)       // 21b.7.2
    const artifacts = diffs.map(d => toArtifactChange(d, currentSide, proposedSide)) // 21b.4.3
    const changes = diffSettings(currentSide, proposedSide, notConsumed)          // setting paths + because
    const kept = keptArtifacts(ARTIFACT_GRAPH, diffs)
    const severity = maxSeverity([...changes, ...artifacts])          // RANK, 21b.4.2

    const report = {
        engineVersion: input.engineVersion,
        impactHash: '',                                                   // filled last
        serviceId: input.serviceId,
        projectId: input.projectId,
        environment: picked from facts,
        origin: input.origin,
        generatedAt: input.now,
        verdict: deriveVerdict(blocked, changes, artifacts, notConsumed),
        readyToSave: blocked.length === 0,
        summary: { changedSettings: changes.length, bySeverity: countBy(changes, 'severity') },
        changes, artifacts, kept, notConsumed,
        release: deriveRelease(...), approval: deriveApproval(...), blocked,
        confirmations: deriveConfirmations(artifacts),
        predicted: {
            planHash: hashReleasePlan({ source: proposedSide.settings.source, effectiveConfig: proposedSide.settings.effectiveConfig }),
            effectiveConfigHash: hashValue(proposedSide.settings.effectiveConfig),
            environmentHash: hashDeployableConfig(proposedSide.snapshot),
            runnerSpecDigest: proposedSide.runnerSpec?.digest ?? EMPTY_DIGEST,
            routesDigest: hashValue(ownedRoutes(proposedSide.routes, proposedSide.serviceName)),
        },
        context: { facets: facetHashes(input.facts, proposedSide) },
        notices: deriveNotices(severity, artifacts, input.facts, proposedSide),
        truncated: EMPTY_TRUNCATION,
        severity,
    }

    const untruncated = { changes: report.changes, artifacts: report.artifacts, kept: report.kept, notices: report.notices }
    report.changes = cap(report.changes, 50, 'changes')
    report.artifacts = cap(report.artifacts, 50, 'artifacts')
    report.kept = cap(report.kept, 50, 'kept')
    report.notices = cap(report.notices, 20, 'notices')
    report.impactHash = computeImpactHash({ ...report, ...untruncated }, hashSettings(currentSide, proposedSide))
    return report
}
```

Two ordering facts matter: `summary` is computed before the caps, and `impactHash` is
computed over the **untruncated** change/artifact sets, so a cap can never change a hash.

### 21b.7.2 `diffArtifacts`

```ts
function diffArtifacts(graph: readonly ArtifactNode[], a: Side, b: Side): NodeDiff[] {
    const out: NodeDiff[] = []
    for (const kind of KINDS_IN_ORDER) {
        const left = indexByIdentity(extract(kind, a))     // Map<identity, ArtifactNode>
        const right = indexByIdentity(extract(kind, b))
        for (const identity of unionSortedKeys(left, right, cmp)) {
            const l = left.get(identity) ?? ABSENT
            const r = right.get(identity) ?? ABSENT
            const leaves = diffValues(l, r, pathOf(kind))  // flatten scalars/leaves, set-diff keyed maps
            if (leaves.length === 0) { out.push({ kind, identity, action: 'unchanged', leaves: [], because: [] }); continue }
            out.push({
                kind, identity,
                action: l === ABSENT ? 'created' : r === ABSENT ? 'deleted' : 'updated',
                leaves,                                      // sorted by path
                because: ownersOf(kind, leaves).sort(cmp),   // 21b.2.2 owner table
            })
        }
    }
    return out.sort((x, y) => cmp(x.kind, y.kind) || cmp(x.identity, y.identity))
}
```

`diffValues` is: flatten each side to `Map<leafPath, canonicalJson>`, drop platform-owned
leaf prefixes on both sides, then emit `{path, from, to}` for every path where the two
canonical strings differ. Because canonicalisation already quantised numbers, this is exact
equality and needs no tolerance parameter.

### 21b.7.3 `deriveSeverity`

```ts
type SeverityInput = {
    kind: ArtifactKind
    action: 'created' | 'updated' | 'deleted' | 'unchanged'
    specLeaves: string[]                 // changed leaves of the container-spec node, this call
    runnerKind: RuntimeRunnerKind        // executed kind
    runnerChanged: boolean
    mountTargetRemoved: boolean
    credentialRemoved: boolean
    primaryHostRemoved: boolean
    repeatsLeafChanged: boolean          // rule 14
    manifestOnly: boolean                // only environmentHash moved
    workloadSeverity: ImpactSeverity     // max over the workload artifacts, for rule 20
}
type Severity = { severity: ImpactSeverity; reasonCode: string }

function deriveSeverity(i: SeverityInput): Severity {
    const rolls = i.runnerKind === 'swarm' ? 'rollout' : 'recreate'
    if (i.kind === 'replicas') {
        if (i.action === 'unchanged') return { severity: 'noop', reasonCode: 'unchanged' }
        return i.runnerKind === 'swarm'
            ? { severity: 'scale', reasonCode: 'replicas_changed' }
            : { severity: 'noop', reasonCode: 'replicas_ignored' }
    }
    if (i.kind === 'mount' && i.action === 'deleted') return { severity: 'destructive', reasonCode: 'volume_mount_removed' }
    if ((i.kind === 'secret' || i.kind === 'config') && i.action === 'deleted') return { severity: 'destructive', reasonCode: 'credential_mount_removed' }
    if (i.kind === 'route' && i.primaryHostRemoved) return { severity: 'destructive', reasonCode: 'published_host_removed' }
    if (i.kind === 'route') return { severity: 'route', reasonCode: 'route_changed' }
    if (i.kind === 'dns') return { severity: 'dns', reasonCode: 'dns_record_changed' }
    if (i.kind === 'preview-host') return { severity: 'info', reasonCode: 'preview_host_predicted' }
    if (i.kind === 'approval') return { severity: 'info', reasonCode: 'approval_gate' }

    if (i.kind === 'container-spec') {
        if (i.action === 'unchanged') return { severity: 'noop', reasonCode: 'unchanged' }
        if (i.specLeaves.length === 1 && i.specLeaves[0] === 'Mode.Replicated.Replicas')
            return { severity: 'scale', reasonCode: 'replicas_changed' }          // node normally suppressed
        if (i.mountTargetRemoved) return { severity: 'destructive', reasonCode: 'volume_mount_removed' }
        if (i.credentialRemoved) return { severity: 'destructive', reasonCode: 'credential_mount_removed' }
        if (i.runnerChanged) return { severity: 'recreate', reasonCode: 'runner_changed' }
        if (i.specLeaves.some(isRecreateLeaf)) return { severity: 'recreate', reasonCode: 'network_or_sandbox_changed' }
        return i.runnerKind === 'swarm'
            ? { severity: 'rollout', reasonCode: 'task_template_changed' }
            : { severity: 'recreate', reasonCode: 'container_replaced' }
    }

    if (i.kind === 'manifest') {
        if (i.manifestOnly) return { severity: 'info', reasonCode: 'manifest_hash_moved' }
        return { severity: i.workloadSeverity, reasonCode: 'manifest_updated' }
    }
    // env, build-arg, build-secret, secret, config, port, health-probe, resources, placement
    if (i.action === 'unchanged') return { severity: 'noop', reasonCode: 'unchanged' }
    if (i.repeatsLeafChanged) return { severity: rolls, reasonCode: i.runnerKind === 'swarm' ? 'task_template_changed' : 'container_replaced' }
    return { severity: rolls, reasonCode: 'builder_gap' }
}

const RECREATE_LEAF_PREFIXES = [
    'TaskTemplate.Networks', 'EndpointSpec.Mode',
    'TaskTemplate.ContainerSpec.User', 'TaskTemplate.ContainerSpec.Groups',
    'TaskTemplate.ContainerSpec.ReadOnly', 'TaskTemplate.ContainerSpec.CapabilityDrop',
    'TaskTemplate.ContainerSpec.CapabilityAdd',
]
function isRecreateLeaf(leaf: string): boolean {
    return RECREATE_LEAF_PREFIXES.some(p => leaf === p || leaf.startsWith(`${p}[`) || leaf.startsWith(`${p}.`))
}
```

### 21b.7.4 The hash

```ts
function computeImpactHash(report: SettingsImpactReport, settings: HashInput['settings']): string {
    const input: HashInput = {
        engineVersion: report.engineVersion,
        serviceId: report.serviceId,
        projectId: report.projectId,
        environment: report.environment,
        settings,                                                    // canonical, env folded to sha256
        facts: report.context.facets,
        verdict: report.verdict,
        changes: report.changes,                                     // untruncated
        artifacts: report.artifacts.filter(a => a.kind !== 'manifest'),
        kept: report.kept,
        notConsumed: report.notConsumed,
        release: report.release,
        approval: report.approval,
        blocked: report.blocked,
        confirmations: report.confirmations,
        notices: report.notices,
        truncated: report.truncated,
    }
    return sha256(canonicalJson(input))
}
```

`hashSettings` projects both sides to `{ current, proposed }` where every env value is
replaced by its sha256 — the same projection `hashDeployableConfig` uses — so the hash
never contains a secret and still moves when a secret rotates. The untruncated sets are
captured before the caps are applied, so `computeImpactHash` is called with the pre-cap
lists even though it is invoked after the report object is assembled.

### 21b.7.5 Canonical shapes

```ts
type SettingsImpactErrorCode =
    | 'invalid_patch' | 'unknown_key' | 'duplicate_identity' | 'non_finite_number'
    | 'unsupported_canonical_value' | 'leaf_owner_missing' | 'executor_unavailable'
    | 'facts_missing' | 'engine_version_mismatch'

class SettingsImpactError extends Error {
    constructor(
        readonly code: SettingsImpactErrorCode,
        readonly reason: string,
        readonly path: string | null,
    ) { super(`${code}: ${reason}${path ? ` at ${path}` : ''}`) }
}
```

Contract vs operator errors are different channels: `SettingsImpactError` is a programming
or contract violation and maps to `RuntimeInvalid` / HTTP 4xx at the boundary; an operator
mistake (bad number, no matching node) is a `blocked[]` entry in a `200` report. A stale
save is neither: it is `409 ImpactStale` carrying the fresh report.

```ts
type SettingsImpactReport = {
    engineVersion: string
    impactHash: string                        // 64 hex
    severity: ImpactSeverity                  // report aggregate, 21b.4.2
    serviceId: string
    projectId: string
    environment: { id: string | null; name: string; kind: string }
    origin: 'preview' | 'save' | 'apply' | 'conformance'
    generatedAt: string
    verdict: 'noop' | 'changes' | 'blocked'
    readyToSave: boolean
    summary: { changedSettings: number; bySeverity: Partial<Record<ImpactSeverity, number>> }
    changes: SettingChange[]                  // ≤ 50, sorted by path
    artifacts: ArtifactChange[]               // ≤ 50, sorted by id
    kept: KeptItem[]                          // ≤ 50, sorted by id
    notConsumed: NotConsumedItem[]            // never truncated (bounded by pending/refused keys)
    release: { required: boolean; because: string; rebuilds: boolean }
    approval: { required: boolean; because: string; decidableBy: Array<'owner' | 'maintainer'>; requesterCanDecide: boolean }
    blocked: BlockedItem[]                    // never truncated
    confirmations: Confirmation[]             // never truncated
    predicted: { planHash: string; effectiveConfigHash: string; environmentHash: string; runnerSpecDigest: string; routesDigest: string }
    context: { facets: Record<FacetName, string> }
    notices: string[]                         // ≤ 20
    truncated: { changes: number; artifacts: number; kept: number; notices: number }
}

type SettingChange = {
    path: string; label: string; capability: Capability; action: 'added' | 'removed' | 'changed'
    from: unknown; to: unknown                // masked per 21b.3.4; null when absent
    severity: ImpactSeverity; appliesAt: 'immediate' | 'next-release'
    reasonCode: string; explanation: string
}
type ArtifactChange = {
    kind: ArtifactKind; id: string; label: string
    action: 'created' | 'updated' | 'deleted' | 'unchanged'
    severity: ImpactSeverity; appliesAt: 'immediate' | 'next-release'
    detail: string; because: string[]
}
type BlockedItem = { code: string; path: string | null; message: string; source: 'validation' | 'write-refusal' | 'trigger-policy' | 'executor-registry' | 'facts' }
type Confirmation = { reasonCode: string; message: string }
type KeptItem = { kind: string; id: string; label: string }
```

Every difference from 21.6 is one of: `severity` added (21.8.2 needs it),
`notConsumed` and `truncated` added (A3, M1), `impactSeverity` losing `blocked` (§24.7.1),
and the exclusions in `21b.1.4`.

---

## 21b.8 Tests

### 21b.8.1 Properties

Each is one `vitest` case over the six golden fixtures plus a generator.

| Property | Statement | How it fails today |
|---|---|---|
| **idempotence** | `plan(current, {})` twice → equal reports and equal hash; `applyPatch(settings, {}) === settings` | a `Map` iteration leaking insertion order |
| **diff idempotence** | `diffArtifacts(G, A, A)` → every node `unchanged`, `leaves: []` | a leaf map with a platform-owned leaf |
| **symmetry** | `mirror(diff(A,B)) === diff(B,A)`, where `mirror` swaps `from`/`to`, `created`↔`deleted`, `added`↔`removed`, keeps `updated`/`unchanged` | sorting the left side only |
| **directional severity** | `severity(diff(B,A)) === reverseSeverity(severity(diff(A,B)))`, and only mount/secret/config/primary-host removal is directional | a severity derived from "something changed" instead of the direction |
| **permutation** | `reorderKeysDeep` and reversing every identity-keyed array leave the report and hash byte-identical | `Object.keys` iteration, `localeCompare` |
| **locale** | `LC_ALL=C` and `LC_ALL=tr_TR.UTF-8` give identical bytes | `localeCompare` |
| **no-secret** | a marker (`sk_live_FIXTURE_v1`, `npm_FIXTURE_TOKEN`) never appears in `JSON.stringify(report)`; `STRIPE_KEY` renders `***` | a literal in `detail`/`explanation` |
| **hash closure** | mutating `generatedAt`, `origin`, `predicted`, or `summary` by hand leaves `computeImpactHash(report)` unchanged; mutating any included field changes it | hashing the serialised report |
| **cap** | 200 changed keys → `changes.length === 50`, `truncated.changes === 150`, `summary.changedSettings === 200`, hash equal to the uncapped computation | hashing after truncation |
| **projection totality** | for every `ImpactSeverity × gates` there is exactly one `ChangeSeverity` | a missing row |
| **clamp** | replicas above `facts.clamp.replicas.max` → replicas artifact `noop` + notice, not `scale` | comparing pre-clamp |
| **default equals unset** | `health.timeout: null` vs `10` → `changes: []`, `verdict: 'noop'`, `impactHash` equal, `manifest` item `info` with `manifest_hash_moved` | comparing raw text |
| **rename is two facts** | `LOG_LEVEL → LOG_VERBOSITY` → exactly two setting changes, `removed` then `added`, no `changed` | a similarity heuristic |

### 21b.8.2 Differential test against the executed plan

`settings-impact.parity.spec.ts` runs the six fixtures through the real builders and the
real Docker CLI with `DockerEngine` mocked only at the network boundary. It asserts four
things per fixture:

1. **Digest equality.** `report.predicted.runnerSpecDigest` equals
   `sha256(canonicalJson(leaves(toDockerServiceSpec(buildSwarmSpecInput(input)))))` computed
   from the sealed manifest's `settings`, and equals the digest of
   `docker service inspect <name>.Spec` (or `container inspect`) after apply. Same for
   `routesDigest` against `TraefikIngressConfigService.buildDynamicConfig`
   (`apps/api/shared/src/core/modules/traefik/services/traefik-ingress-config.service.ts`)
   restricted to this service's routers, and `environmentHash` against
   `hashDeployableConfig` over the sealed manifest.
2. **Severity against observed churn.** After apply: `scale` ⇒ the pre-apply task-id set is
   a subset of the post-apply set (no task replaced); `rollout` ⇒ at least one new task id
   and no task in `Failed`; `recreate` on docker ⇒ the container id changed and no stopped
   predecessor remains; `noop` ⇒ `.Version.Index` unchanged. `destructive` additionally
   asserts the detached volume still exists (`docker volume inspect`) — never deleted.
3. **Blocked applies nothing.** For `04-health-conflict` and `09-placement-no-match`:
   `blocked.length > 0`, `readyToSave: false`, the service row byte-identical before/after,
   no deployment row created, `.Version.Index` unchanged. Then the fixed patch applies and
   the observed spec matches the second report's prediction.
4. **Plan cross-check.** The steps the report says change (`release.required`,
   `release.rebuilds`, `appliesAt`) match the compiled execution plan's node set
   (`deploymentPlanCompileResultSchema`): a route-only report ⇒ no `deploy` node runs;
   `rebuilds: false` ⇒ no `build` node runs; `rollout` ⇒ the `deploy` node's update path
   runs with `Order: start-first`.

A `partial` or `truncated` parity result is a failure, not a skip (21a §21a.19). The
differential test is the only place the engine and the executor are compared; the golden
tests compare the engine with itself.

### 21b.8.3 What is deliberately not tested

No test asserts a hash literal outside `fixtures/**`. No test asserts a human string
outside `explain.ts`'s table plus the fixtures. Both would make a wording change look like
a regression.

---

## 21b.9 Edge cases

### 21b.9.1 Unknown and extra keys

- Read: a key the registry does not declare moves to `extra`, is preserved, and is listed
  under `hidden` with reason `unknown`. It is **never compiled** (M5) and never appears in
  `changes`, `artifacts` or `impactHash`; a change to it does not move the hash, because it
  cannot change an artifact.
- Write: an unknown key is `blocked { code: 'unknown_key', source: 'validation', path }`
  and `readyToSave: false`. A client may not smuggle data in.
- A structurally known key with an unknown nested key (`runtime.foo`) is the same case at
  the nested path, and the path is the full dotted path.

### 21b.9.2 No-consumer keys

`SERVICE_CONFIG_PARITY` values decide: `plan`/`deploy-other` ⇒ a real artifact or a real
gate; `pending` ⇒ `notConsumed` (with the item's roadmap id in `reason`); `refused` ⇒
`blocked` when new/changed, `notConsumed` when echoed unchanged. A `plan` key with no
capability is a **startup** failure (`leaf_owner_missing`), because §24.7.5 / 21.4.1 make
"The set is closed by `SERVICE_CONFIG_PARITY`" a test, not a comment.

### 21b.9.3 Identical resolution through different paths

Inheritance is real (`mergeServiceConfig`,
`apps/api/tier/project/src/modules/service/services/service-effective-config.ts:75`).
Because both sides are resolved, a child dropping an override that equalled the parent's
value produces `noop` — the child's provenance changed, not its behaviour. **No notice and
no item is emitted for a provenance-only change**: `changes: []`, every artifact
`unchanged`, and the hash equals the other side's. Provenance is displayed by the settings
read model (`provenance` per key, §20.5), which is not part of this report. Two services
whose settings resolve identically hash identically.

### 21b.9.4 Environment overlay equals base

Vectors 14 pair: production scales, staging is `noop`. The patch is the same text; the
`environment` and `approvalPolicy` facets differ, so the hashes differ by facts, not by
patch. Applying a production-only overlay to staging produces `changes: []`,
`verdict: 'noop'`, and `impactHash` equal to a staging call with an empty patch — which is
the correct answer: staging does not change.

### 21b.9.5 Previews

- `preview-host` nodes exist for every branch in `source.previewBranches`, computed by the
  naming service, under the zone above the primary mapping. No primary mapping ⇒ no
  preview host and a notice, never `blocked`: a service without a domain simply has no
  previews.
- Changing the preview template or the branch list is `noop` for the workload and `info`
  for the host; `routesDigest` is unchanged and `http.routers` gains no key.
- A preview host's `appliesAt` is `next-release` and its label says "next preview", so the
  sheet cannot imply a live route changed.

### 21b.9.6 Multi-service groups

The core is one service. A group save is a fold:

```ts
function planGroupSettingsChange(input: GroupImpactInput): GroupImpactReport {
    const children = input.children.map(c => planSettingsChange({
        engineVersion: input.engineVersion, now: input.now, origin: input.origin,
        facts: c.facts, serviceId: c.id, projectId: input.projectId,
        current: c.current, settings: c.settings, patch: c.patch,
    }))
    return {
        severity: maxSeverity(children.map(c => c.severity)),
        children: children.sort((a, b) => cmp(a.serviceId, b.serviceId)),
        blocked: dedupeBy(children.flatMap(c => c.blocked), b => `${b.code}\u0000${b.path ?? ''}`),
        readyToSave: children.every(c => c.readyToSave),
        confirmations: dedupeBy(children.flatMap(c => c.confirmations), c => c.reasonCode),
        impactHash: sha256(canonicalJson(children.map(c => c.impactHash))),   // already sorted
        truncated: sumTruncations(children),
    }
}
```

A child whose settings resolve identically after the group patch contributes `noop` and
nothing else; it is not a row in the group diff. A group patch that is clamped away for one
child is `noop` for that child (21.10 `clamp`), so the group headline cannot promise a
scale the child will refuse.

### 21b.9.7 Degenerate and hostile inputs

| Input | Answer |
|---|---|
| fractional replicas (`2.5`) | `blocked { code: 'replicas_not_integer', path: 'runtime.replicas', source: 'validation' }` |
| `memory: "512 megabytes"` | `blocked { code: 'memory_unparseable', source: 'validation' }`; `"512 mb"` parses (whitespace allowed) |
| `health.path: ""` | `blocked { code: 'health_path_empty', source: 'validation' }` |
| timeout ≥ interval | `blocked { code: 'check_failed', path: 'health.timeoutSeconds', source: 'validation' }` (vector 4) |
| constraint matching no node | `blocked { code: 'placement_no_match', source: 'facts' }`, no `container-spec` artifact |
| unavailable runner/provider | `blocked` with `SERVICE_RUNNER_EXECUTIONS[id].reason`, `runnerSpec: null`, no spec artifacts |
| no healthcheck (`port === null && command === ''`) | no `health-probe` node on either side; `resolveWorkloadHealthcheck` returns `null` |
| `static` builder | no `Cmd`/`Args` leaf; start command changes cannot occur |
| 50 routes with 3 lanes | bounded `O(150)`; owned routers filtered by exact prefix, so a same-named route from another service is never diffed |
| two `portMappings` for `8080/tcp` | `duplicate_identity`, refused before the diff |
| empty patch on an already-blocked service | still `verdict: 'blocked'`, `readyToSave: false`: the block is a property of the target state, not of the diff |
| patch setting a `refused` key to the same value | `notConsumed`, no `blocked` — an echo is tolerated (`refusedServiceConfigFields` semantics) |
| engine built with an older `engineVersion` | `blocked`-free report, but any save carrying the older `expectedImpactHash` gets `409 ImpactStale` |
