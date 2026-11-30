# 21a — Impact test vectors

> **Status:** golden test data for [21](./21-settings-diff-engine.md), normative once
> the engine exists.
> **Answers:** for one concrete settings change, exactly which `ImpactItem`s the
> engine must emit, which artifacts must be untouched, whether the save is ready, and
> what the runtime must show after the change is applied.
> **Builds on:** [20](./20-service-settings-model.md), [21](./21-settings-diff-engine.md),
> [07](./07-swarm-runtime.md), [18](./18-ingress-lanes-and-domains.md).

## 21a.1 How a vector is consumed

Each vector is one JSON fixture under
`packages/settings-diff/src/fixtures/impact/`, named
`<number>-<slug>.json`, with this shape:

```ts
type ImpactFixture = {
  engineVersion: string
  now: string
  current: ResolvedDeploymentSettings
  patch: ServiceSettingsPatch
  facts: CapabilityFacts
  expected: SettingsImpactReport
}
```

The test is always:

```ts
expect(planSettingsChange(fixture)).toEqual(fixture.expected)
```

The prose below fixes the input and the expected facts. The fixture file stores the
same input plus the 64-hex constants; it is the only place a hash literal lives.
Hashes written as `H1`, `H2`, … in this document are names for those fixture
constants, never values a caller may compute differently.

**Patch keys are canonical keys.** The `set`/`unset` objects use the
`ServiceSettingsV1` paths from 20.4.1 (`runtime.replicas`, `health.timeoutSeconds`,
`network.volumes`, …). The `effectiveConfig` paths in each resolved delta are the
legacy projection the current resolver produces. A golden test asserts both: the
setting path in `changes[]` and the spec leaf in `artifacts[]`.

**Overrides are merge patches.** Where a vector says "current is `BASE-SWARM` with
the override below", the override is an RFC 7386 JSON Merge Patch: objects merge,
arrays and scalars replace. A vector that replaces an array states the whole array.

**Builder gaps this document exposes.** These vectors are requirements, not a
description of today's runner bodies. Three fields are already stored but are not
yet consumed by the current spec builder; the vector names the spec leaf the
extracted builder must emit, and the parity spec fails until it does:

- `network.portMappings` is in `RuntimeRunnerOptions`, but
  `buildSwarmSpecInput` currently derives `endpointPorts` only from the health
  probe's `endpointPort`. Vector 5 requires the extra mapping to reach
  `EndpointSpec.Ports`.
- `network.volumes` is resolved into `effectiveConfig.volumes`, but the swarm
  runner mounts the storage binding. Vector 6 requires the resolved mount set to
  reach `ContainerSpec.Mounts`.
- Placement rows are not in `effectiveConfig`; the adapter maps them to the
  executor label `deployer.placement`, which `toSwarmPlacement` turns into
  `Placement.Constraints`. Vector 9 asserts the resulting constraints, so the
  adapter, not a duplicated table, remains the source.

The conformance assertion at the end of each vector is the post-apply check from
21.8.3. It is written against the real builders (`toDockerServiceSpec`,
`buildLaneTraefikConfig`, `resolveWorkloadHealthcheck`) and the real Docker CLI.
Where a route assertion says `deployer traefik dynamic --json`, it is the parity
harness printing the exact object `TraefikIngressConfigService.buildDynamicConfig()`
returns; the ingress polls that object. It is not a second route builder.

## 21a.2 Test-facing projections

The wire schema in 21.6 stays the only output contract. The tests compare a flat
projection so a failure names one item instead of a nested report subtree.

```ts
// packages/settings-diff/src/testing/impact-item.ts
type ImpactItem = {
  id: string                      // '<artifact-kind>.<artifact-id>' or the setting path
  severity: ImpactSeverity
  path: string | null             // setting path that caused it; null for a derived item
  artifact: ArtifactKind | 'setting' | 'kept'
  action: 'added' | 'removed' | 'changed'
        | 'created' | 'updated' | 'deleted' | 'unchanged'
  appliesAt: 'immediate' | 'next-release'
  explanation: string
  destructive: boolean
  confirmation: { reasonCode: string; message: string } | null
  because: string[]
}
```

`projectImpactItems(report)` maps `report.changes` (artifact `'setting'`),
`report.artifacts`, and `report.confirmations` (attached to the item with the same
`reasonCode`) into this list. It asserts first that every confirmation belongs to
exactly one destructive item, then sorts by `id` using the engine's codepoint
comparator. The `ImpactItem[]` tables below are grouped for reading; the fixture
stores the sorted array and the helper sorts both sides before comparing.

```ts
type CapabilityFacts = {
  environment: { id: string; name: string; kind: 'stable' | 'preview' | 'ephemeral' }
  project: {
    id: string
    requireApprovalForProduction: boolean
    deploymentStrategy: 'rolling' | 'blue_green' | 'canary'
    healthCheckTimeout: number
    enableRollback: boolean
    preview: { autoCleanupDays: number; maxPreviewEnvironments: number; allowForkPrPreviews: boolean }
  }
  domains: {
    zone: string
    primary: { mappingId: string; host: string; basePath: string | null; isPrimary: true }
    mappings: { mappingId: string; host: string; basePath: string | null; isPrimary: boolean }[]
  }
  lanes: {
    local: { enabled: true; domain: string }
    private: { enabled: boolean; domain: string; exposeOnLan: boolean }
    public: { enabled: boolean; domain: string | null; acme: boolean } | null
  }
  dns: {
    zone: string
    records: { name: string; type: 'A' | 'AAAA' | 'CNAME'; content: string; ttl: number; proxied: boolean }[]
  }
  environmentValues: Record<string, { hash: string; secret: boolean; scope: 'build' | 'runtime' | 'both' }>
  deploymentRules: { id: string; event: string; branchPattern: string | null; action: string }[]
  preview: { subdomainTemplate: string }
  cluster: {
    nodes: number
    placementLabels: Record<string, string[]>
    free: { cpuMillicores: number; memoryMb: number }
  }
  clamp: {
    replicas: { min: number; max: number }
    resources: { cpuMillicores: number; memoryMb: number } | null
  }
  executors: {
    runner: { status: 'executable' | 'unavailable'; reason?: string }
    provider: { status: 'executable' | 'unavailable'; reason?: string }
  }
  middlewares?: Record<string, unknown>
}
```

**Verdict rule.** `verdict: 'blocked'` when `blocked.length > 0`. Otherwise
`'noop'` when every `changes[]` severity and every `artifacts[].severity` is
`noop` or `info`; otherwise `'changes'`. A rules/preview change is therefore
`noop` for the running workload and still has one `info` item.

**`readyToSave`.** `blocked.length === 0`, exactly as 21.6. Destructive
confirmations do not change it; `canSubmit` is `readyToSave && confirmations all
acknowledged`.

---

## 21a.3 Shared fixtures

`NOW = "2026-11-28T10:00:00.000Z"`, `engineVersion = "settings-diff/1.0.0"`.

Fixed ids:

```text
project      a1000000-0000-4000-8000-000000000001
service      a1000000-0000-4000-8000-000000000002
staging      a1000000-0000-4000-8000-000000000003
production   a1000000-0000-4000-8000-000000000004
primary map  a1000000-0000-4000-8000-000000000005
```

### 21a.3.1 `BASE-SWARM` — the resolved settings every vector starts from

The service is `shop-web` in project `shop`: a Dockerfile-built web app, two
replicas, one public host, two legacy volume mounts, no extra ports. `runner:
"swarm"` is the platform-resolved execution on a swarm cluster; `builderId` is the
stored runner id, not the execution (DEPLOY-002).

```json
{
  "source": {
    "sourceType": "github",
    "repositoryUrl": "https://github.com/acme/shop",
    "branch": "main"
  },
  "builder": "dockerfile",
  "runner": "swarm",
  "runtimeRunnerOptions": {
    "runner": "swarm",
    "startupCommand": "bun run start",
    "networkMode": "overlay",
    "replicas": 2,
    "cpuShares": 0.5,
    "memoryLimitBytes": 536870912,
    "restartPolicy": "any",
    "stopGraceSeconds": 30,
    "healthCheckMaxRetries": 3
  },
  "lifecycleCommands": null,
  "effectiveConfig": {
    "providerId": "github",
    "builderId": "manual",
    "source": {
      "sourceType": "github",
      "repositoryUrl": "https://github.com/acme/shop",
      "branch": "main"
    },
    "dockerfilePath": "Dockerfile",
    "watchPaths": ["apps/shop/**"],
    "builder": "dockerfile",
    "runner": "swarm",
    "port": 8080,
    "ports": [8080],
    "processes": [],
    "portMappings": [],
    "healthCheck": {
      "path": "/health",
      "intervalSeconds": 30,
      "timeoutSeconds": 10,
      "retries": 3,
      "method": null,
      "scheme": null,
      "host": null,
      "port": null,
      "startPeriodSeconds": null,
      "expectedStatus": null,
      "expectedText": null,
      "command": null
    },
    "startCommand": "bun run start",
    "args": [],
    "volumes": ["shop-data:/data", "shop-cache:/cache"],
    "secretRefs": ["env:DATABASE_URL", "env:STRIPE_KEY"],
    "networkMode": "overlay",
    "lifecycleCommands": null,
    "replicas": 2,
    "restartPolicy": null,
    "resources": { "cpu": "0.5", "memory": "512m", "reservations": null }
  }
}
```

`BASE-SWARM` hashes. These are computed by the real
`hashReleasePlan` / `hashDeployableConfig` over the JSON above and the environment
in 21a.3.3:

```text
planHash        13ad3f3ebce367d409a8871f8c64378057222b91af1046071c052c620ebd3df5
environmentHash 38f76d0ae5c2a2b2e993a4a8be5352c2dedfc7c41f2d1c72af18a240696bc462
```

### 21a.3.2 Route derivation

The service name and route name are both `shop-web`. The primary mapping is
`shop.apps.example.com` under zone `apps.example.com`; `publicAcme` is true, so the
public router is on `public-tls` with the ACME resolver.

`buildLaneTraefikConfig` produces exactly:

```json
{
  "http": {
    "routers": {
      "shop-web-local": {
        "rule": "Host(`shop.deployer.localhost`)",
        "service": "shop-web",
        "entryPoints": ["web"]
      },
      "shop-web-public": {
        "rule": "Host(`shop.apps.example.com`)",
        "service": "shop-web",
        "entryPoints": ["public-tls"],
        "tls": { "certResolver": "letsencrypt" }
      }
    },
    "services": {
      "shop-web": {
        "loadBalancer": { "servers": [{ "url": "http://shop-web:8080" }] }
      }
    }
  }
}
```

The private lane is disabled in the base facts. The `local` lane is always
enabled; a public route therefore always owns a `shop-web-local` router too.

### 21a.3.3 `FACTS-STAGING`

```json
{
  "environment": {
    "id": "a1000000-0000-4000-8000-000000000003",
    "name": "staging",
    "kind": "stable"
  },
  "project": {
    "id": "a1000000-0000-4000-8000-000000000001",
    "requireApprovalForProduction": true,
    "deploymentStrategy": "rolling",
    "healthCheckTimeout": 300,
    "enableRollback": true,
    "preview": {
      "autoCleanupDays": 30,
      "maxPreviewEnvironments": 10,
      "allowForkPrPreviews": false
    }
  },
  "domains": {
    "zone": "apps.example.com",
    "primary": {
      "mappingId": "a1000000-0000-4000-8000-000000000005",
      "host": "shop.apps.example.com",
      "basePath": null,
      "isPrimary": true
    },
    "mappings": [
      {
        "mappingId": "a1000000-0000-4000-8000-000000000005",
        "host": "shop.apps.example.com",
        "basePath": null,
        "isPrimary": true
      }
    ]
  },
  "lanes": {
    "local": { "enabled": true, "domain": "deployer.localhost" },
    "private": { "enabled": false, "domain": "deployer.internal", "exposeOnLan": false },
    "public": { "enabled": true, "domain": "apps.example.com", "acme": true }
  },
  "dns": {
    "zone": "apps.example.com",
    "records": [
      {
        "name": "shop.apps.example.com",
        "type": "CNAME",
        "content": "edge-abc.tunnel.example.net",
        "ttl": 300,
        "proxied": true
      }
    ]
  },
  "environmentValues": {
    "NODE_ENV":           { "hash": "e919a75364398a449f860aeadddc57fa0502145a4e63959ddb33c417a48dc0da", "secret": false, "scope": "runtime" },
    "APP_BASE_URL":       { "hash": "1be7347ba157441665024a9bd399e6940ed8af1e3c84f616a80774f7741243be", "secret": false, "scope": "runtime" },
    "REDIS_URL":          { "hash": "dde34a7eea7c58703174b84474af6dca230db091ba7d1970c9c4b76fea2fe91c", "secret": false, "scope": "runtime" },
    "LOG_LEVEL":          { "hash": "06271baf49532c879aa3c58b48671884bcc858f09197412d682750496c33e1e1", "secret": false, "scope": "runtime" },
    "DATABASE_URL":       { "hash": "191d4fe40216fb7f99eaee533b4fe27cbf44743b2c8e3e2f1fb53a28ccf037dc", "secret": true,  "scope": "runtime" },
    "STRIPE_KEY":         { "hash": "ad36502d2a8eb6dcdd150aab116cc0d42e1062970495bd4db49d76318c85fa13", "secret": true,  "scope": "runtime" }
  },
  "deploymentRules": [
    {
      "id": "a1000000-0000-4000-8000-000000000010",
      "event": "pull_request",
      "branchPattern": "release/*",
      "action": "preview"
    }
  ],
  "preview": { "subdomainTemplate": "{branch}-{service}" },
  "cluster": {
    "nodes": 3,
    "placementLabels": {
      "deployer.node.role": ["control", "worker", "worker"],
      "deployer.ingress": ["true", "false", "false"]
    },
    "free": { "cpuMillicores": 1500, "memoryMb": 1024 }
  },
  "clamp": {
    "replicas": { "min": 1, "max": 6 },
    "resources": { "cpuMillicores": 2000, "memoryMb": 2048 }
  },
  "executors": {
    "runner": { "status": "executable" },
    "provider": { "status": "executable" }
  }
}
```

`FACTS-PRODUCTION` is the same object with
`environment = { id: production, name: "production", kind: "stable" }` and
`environmentValues.NODE_ENV.hash = sha256("production") =
ab8e18ef4ebebeddc0b3152ce9c9006e14fc05242e3fc9ce32246ea6a9543074`.
That is the only environment-value difference unless a vector says otherwise.

The middleware map is empty unless a vector supplies one.

### 21a.3.4 Report envelope

Every expected report carries these fields in addition to the per-vector block:

```json
{
  "engineVersion": "settings-diff/1.0.0",
  "impactHash": "H<n>",
  "serviceId": "a1000000-0000-4000-8000-000000000002",
  "projectId": "a1000000-0000-4000-8000-000000000001",
  "environment": { "id": "<facts.environment.id>", "name": "<facts.environment.name>", "kind": "stable" },
  "origin": "preview",
  "generatedAt": "2026-11-28T10:00:00.000Z",
  "predicted": {
    "planHash": "<fixture constant>",
    "effectiveConfigHash": "<fixture constant>",
    "environmentHash": "<fixture constant>",
    "runnerSpecDigest": "<fixture constant>",
    "routesDigest": "<fixture constant>"
  },
  "context": {
    "facets": {
      "environment": "<sha256 of the key → hash map>",
      "lanes": "<sha256 of the enabled lanes>",
      "zone": "<sha256 of the primary mapping's zone>",
      "dns": "<sha256 of the DNS ledger for the host>",
      "cluster": "<sha256 of nodes, labels and free capacity>",
      "clamp": "<sha256 of the replicas/resources bounds>",
      "approvalPolicy": "<sha256 of requireApprovalForProduction and environment kind>",
      "previewPolicy": "<sha256 of the preview template and project bounds>"
    }
  }
}
```

`generatedAt` is the injected `now`, never a clock read. `impactHash` is the
`sha256` of the canonical report with `impactHash` omitted, including
`engineVersion` and `context.facets`. The per-vector `hashes` line compares a
predicted digest to `BASE`; `≠` means the fixture constant differs, not that the
format differs.

---

## 21a.4 Vector 1 — replicas 2 → 3

**Purpose:** a scale must add one task and replace none. No `container-spec`
artifact is allowed to appear.

Current: `BASE-SWARM`.

```json
{ "set": { "runtime.replicas": 3 } }
```

Resolved delta:

```json
{
  "runtimeRunnerOptions.replicas": 3,
  "effectiveConfig.replicas": 3
}
```

Facts: `FACTS-STAGING`.

Report:

```text
verdict         changes
readyToSave     true
summary         { changedSettings: 1, bySeverity: { scale: 1 } }
release         { required: true, rebuilds: false, because: "Mode.Replicated.Replicas changes only when a release applies it" }
approval        { required: false }
blocked         []
confirmations   []
notices         []
hashes          planHash ≠ BASE, environmentHash ≠ BASE, runnerSpecDigest ≠ BASE, routesDigest = BASE
```

`ImpactItem[]`:

| id | severity | path | artifact | action | flags | explanation |
|---|---|---|---|---|---|---|
| `runtime.replicas` | `scale` | `runtime.replicas` | `setting` | `changed` | — | `Replicas 2 → 3. Swarm adds one task; no container is replaced.` |
| `replicas.shop-web` | `scale` | `runtime.replicas` | `replicas` | `updated` | — | `Mode.Replicated.Replicas 2 → 3.` |

The canonical spec map has exactly one changed leaf:
`Mode.Replicated.Replicas`. Therefore there is **no** `container-spec` item and
`severity: scale` is the only severity above `noop`.

Kept: image, resources (0.5 core / 512 MiB), mounts (`/data`, `/cache`), env keys
(6), health probe, both routers, the route service URL, the DNS CNAME.

Conformance:

```bash
docker service inspect shop-web --format '{{.Spec.Mode.Replicated.Replicas}}'
# 3
docker service inspect shop-web --format '{{.Spec.TaskTemplate.ContainerSpec.Image}}'
# unchanged from before apply
docker service ps shop-web --format '{{.ID}}' | sort
# every task id that existed before apply is still present
docker service inspect shop-web --format '{{.Spec.UpdateConfig.Order}}'
# start-first
```

---

## 21a.5 Vector 2 — image tag change

**Purpose:** the same field is a rolling replacement on swarm and a
stop-then-create on the docker runner. The vector is evaluated twice with the same
settings and two runner facts.

Current is `BASE-SWARM` with the registry-source override below; all other fields
are `BASE-SWARM`:

```json
{
  "source": {
    "sourceType": "custom",
    "customData": { "containerImage": "ghcr.io/acme/shop-web:v1.8.2" }
  },
  "builder": "external",
  "effectiveConfig": {
    "providerId": "container-registry",
    "builderId": "manual",
    "source": {
      "sourceType": "custom",
      "customData": { "containerImage": "ghcr.io/acme/shop-web:v1.8.2" }
    },
    "builder": "external"
  }
}
```

The `dockerfilePath`, `watchPaths` and build args are absent because this service
does not build. `port`, `healthCheck`, resources, mounts and env stay as
`BASE-SWARM`.

Patch:

```json
{ "set": { "source.image": "ghcr.io/acme/shop-web:v1.9.0" } }
```

Resolved delta:

```json
{
  "source.customData.containerImage": "ghcr.io/acme/shop-web:v1.9.0",
  "effectiveConfig.source.customData.containerImage": "ghcr.io/acme/shop-web:v1.9.0"
}
```

Facts: `FACTS-STAGING`; for the docker row,
`executors.runner = { "status": "executable" }` and
`runtimeRunnerOptions.runner = "docker"`. The docker row's **current** settings are
already on the docker runner (both sides have `runner`, `effectiveConfig.runner`
and `runtimeRunnerOptions.runner` set to `docker`); only the image tag differs.

Report, swarm row:

```text
verdict         changes
readyToSave     true
summary         { changedSettings: 1, bySeverity: { rollout: 1 } }
release         { required: true, rebuilds: false, because: "a prebuilt image is pulled, not rebuilt" }
approval        { required: false }
blocked         []
confirmations   []
notices         []
hashes          planHash ≠ BASE, environmentHash ≠ BASE, runnerSpecDigest ≠ BASE, routesDigest = BASE
```

Report, docker row: identical except
`summary.bySeverity = { recreate: 1 }`, all three item severities are `recreate`,
and `release.because = "the docker runner stops the old container before creating the new one"`.

`ImpactItem[]`, swarm:

| id | severity | path | artifact | action | flags | explanation |
|---|---|---|---|---|---|---|
| `container-spec.shop-web` | `rollout` | `source.image` | `container-spec` | `updated` | — | `Image v1.8.2 → v1.9.0. Swarm replaces tasks one at a time, starting the new task before stopping the old.` |
| `manifest.shop-web` | `rollout` | `source.image` | `manifest` | `updated` | — | `The sealed release manifest records the new image reference.` |
| `source.image` | `rollout` | `source.image` | `setting` | `changed` | — | `Image tag v1.8.2 → v1.9.0.` |

`ImpactItem[]`, docker: the same ids; `container-spec.shop-web` is `recreate` and
its explanation is `The docker runner stops the current container, then creates
and starts a new one; requests are refused while it is down.` The `manifest` item is
`recreate`.

Kept: replicas (2), resources, mounts, env keys, health probe, routers, route
service URL, DNS CNAME. `release.rebuilds` is `false` even though the image
changed, because the provider is `container-registry`.

Conformance, swarm:

```bash
docker service inspect shop-web --format '{{.Spec.TaskTemplate.ContainerSpec.Image}}'
# ghcr.io/acme/shop-web:v1.9.0
docker service inspect shop-web --format '{{.Spec.UpdateConfig.Order}}'
# start-first
docker service ps shop-web --format '{{.CurrentState}}'
# no task is in "Failed" or "Rejected"; the old task remains Running until the new one is Running
```

Conformance, docker:

```bash
CONTAINER=$(docker ps --filter 'label=deployer.service_id=a1000000-0000-4000-8000-000000000002' -q)
docker inspect "$CONTAINER" --format '{{.Config.Image}}'
# ghcr.io/acme/shop-web:v1.9.0
docker ps --filter 'label=deployer.service_id=a1000000-0000-4000-8000-000000000002' --format '{{.ID}} {{.Names}}'
# exactly one container, and it is the one created by this apply
docker ps -a --filter 'label=deployer.service_id=a1000000-0000-4000-8000-000000000002' --format '{{.Status}}'
# no stopped predecessor remains
```

---

## 21a.6 Vector 3 — CPU/memory reserve + limit change

**Purpose:** a resources change rolls the tasks and carries a reschedule risk the
operator must see. The scheduler counts reservations, not limits.

Current: `BASE-SWARM` (`resources: { cpu: "0.5", memory: "512m", reservations: null }`).

Patch:

```json
{
  "set": {
    "runtime.resources.cpuCores": 1,
    "runtime.resources.memoryMiB": 1024,
    "runtime.resources.cpuReservationCores": 0.25,
    "runtime.resources.memoryReservationMiB": 512
  }
}
```

Resolved delta:

```json
{
  "runtimeRunnerOptions.cpuShares": 1,
  "runtimeRunnerOptions.memoryLimitBytes": 1073741824,
  "runtimeRunnerOptions.cpuReservationShares": 0.25,
  "runtimeRunnerOptions.memoryReservationBytes": 536870912,
  "effectiveConfig.resources": {
    "cpu": "1",
    "memory": "1g",
    "reservations": { "cpu": "0.25", "memory": "512m" }
  }
}
```

Facts: `FACTS-STAGING` with

```json
{ "cluster": { "free": { "cpuMillicores": 1500, "memoryMb": 1024 } } }
```

Report:

```text
verdict         changes
readyToSave     true
summary         { changedSettings: 4, bySeverity: { rollout: 4 } }
release         { required: true, rebuilds: false, because: "the task template changes" }
approval        { required: false }
blocked         []
confirmations   []
notices         ["The new reservation needs 1 GiB; only 1 GiB is free on the cluster. The start-first rollout may wait for capacity."]
hashes          planHash ≠ BASE, environmentHash ≠ BASE, runnerSpecDigest ≠ BASE, routesDigest = BASE
```

`ImpactItem[]`:

| id | severity | path | artifact | action | flags | explanation |
|---|---|---|---|---|---|---|
| `container-spec.shop-web` | `rollout` | `runtime.resources.*` | `container-spec` | `updated` | — | `Resources.Limits and Resources.Reservations change; every task is replaced.` |
| `resources.shop-web` | `rollout` | `runtime.resources.*` | `resources` | `updated` | — | `Limits 0.5 core / 512 MiB → 1 core / 1 GiB; reservations 0.25 core / 512 MiB added.` |
| `runtime.resources.cpuCores` | `rollout` | `runtime.resources.cpuCores` | `setting` | `changed` | — | `CPU limit 0.5 → 1 core.` |
| `runtime.resources.cpuReservationCores` | `rollout` | `runtime.resources.cpuReservationCores` | `setting` | `added` | — | `CPU reservation 0.25 core added.` |
| `runtime.resources.memoryMiB` | `rollout` | `runtime.resources.memoryMiB` | `setting` | `changed` | — | `Memory limit 512 MiB → 1 GiB.` |
| `runtime.resources.memoryReservationMiB` | `rollout` | `runtime.resources.memoryReservationMiB` | `setting` | `added` | — | `Memory reservation 512 MiB added.` |

`bySeverity.rollout = 4` because the summary counts `changes[]`, not the two
derived artifacts.

Kept: image, replicas (2), mounts, env keys, health probe, routers, route service
URL, DNS.

Conformance:

```bash
docker service inspect shop-web --format '{{.Spec.TaskTemplate.Resources.Limits.NanoCPUs}}'
# 1000000000
docker service inspect shop-web --format '{{.Spec.TaskTemplate.Resources.Limits.MemoryBytes}}'
# 1073741824
docker service inspect shop-web --format '{{.Spec.TaskTemplate.Resources.Reservations.NanoCPUs}}'
# 250000000
docker service inspect shop-web --format '{{.Spec.TaskTemplate.Resources.Reservations.MemoryBytes}}'
# 536870912
docker service inspect shop-web --format '{{.Spec.UpdateConfig.Order}}'
# start-first
docker service ps shop-web --format '{{.CurrentState}}'
# all tasks Running; none Pending for longer than the gate
```

---

## 21a.7 Vector 4 — health path/interval/timeout change with a probe-window conflict

**Purpose:** a health change rolls the workload, and a timeout at or above the
interval is a write refusal, not a prediction. The artifacts are still computed so
the operator can see what would change after fixing the number.

Current: `BASE-SWARM`
(`healthCheck: { path: "/health", intervalSeconds: 30, timeoutSeconds: 10, retries: 3 }`).

Patch:

```json
{
  "set": {
    "health.path": "/healthz",
    "health.intervalSeconds": 10,
    "health.timeoutSeconds": 12
  }
}
```

Resolved delta:

```json
{
  "effectiveConfig.healthCheck.path": "/healthz",
  "effectiveConfig.healthCheck.intervalSeconds": 10,
  "effectiveConfig.healthCheck.timeoutSeconds": 12,
  "runtimeRunnerOptions.healthCheckMaxRetries": 3
}
```

Facts: `FACTS-STAGING`.

Report:

```text
verdict         blocked
readyToSave     false
summary         { changedSettings: 3, bySeverity: { rollout: 3 } }
release         { required: true, rebuilds: false, because: "the health probe is part of the task template" }
approval        { required: false }
blocked         [{ code: "check_failed", path: "health.timeoutSeconds", source: "validation",
                   message: "the health check timeout must be shorter than its interval (12 s >= 10 s)" }]
confirmations   []
notices         ["The predicted artifacts below are not applied while the save is blocked."]
hashes          planHash ≠ BASE, environmentHash ≠ BASE, runnerSpecDigest ≠ BASE, routesDigest = BASE
```

`ImpactItem[]`:

| id | severity | path | artifact | action | flags | explanation |
|---|---|---|---|---|---|---|
| `container-spec.shop-web` | `rollout` | `health.*` | `container-spec` | `updated` | — | `HealthCheck.Test, Interval and Timeout change; every task is replaced.` |
| `health-probe.shop-web` | `rollout` | `health.*` | `health-probe` | `updated` | — | `Probe /health → /healthz every 10 s with a 12 s timeout.` |
| `health.intervalSeconds` | `rollout` | `health.intervalSeconds` | `setting` | `changed` | — | `Health interval 30 s → 10 s.` |
| `health.path` | `rollout` | `health.path` | `setting` | `changed` | — | `Health path /health → /healthz.` |
| `health.timeoutSeconds` | `rollout` | `health.timeoutSeconds` | `setting` | `changed` | — | `Health timeout 10 s → 12 s; this is longer than the new 10 s interval.` |

The probe URL is still `http://127.0.0.1:8080/healthz` because
`healthCheckPort` is null and the service port is 8080. A route change is not
emitted: the route targets the service, not the health path.

Kept: image, replicas (2), resources, mounts, env keys, routers, route service
URL, DNS.

Conformance (the blocked save must apply nothing, then the fixed save must apply):

```bash
docker service inspect shop-web --format '{{.Spec.TaskTemplate.ContainerSpec.HealthCheck.Test}}'
# before the fix: unchanged, still the /health wget probe
docker service inspect shop-web --format '{{.UpdateStatus.State}}'
# completed
```

After changing only the timeout to `9`:

```bash
docker service inspect shop-web --format '{{json .Spec.TaskTemplate.ContainerSpec.HealthCheck}}'
# {"Test":["CMD-SHELL","wget --no-verbose --tries=1 --spider \"http://127.0.0.1:8080/healthz\" || exit 1"],
#  "Interval":10000000000,"Timeout":9000000000,"Retries":3}
```

---

## 21a.8 Vector 5 — adding a port (primary 8080 → 9090, 8080 kept published)

**Purpose:** adding the new app port moves the probe, the `deployer.service_port`
label, the swarm endpoint ports and the Traefik service URL together, while the
DNS record and the router rule stay unchanged.

Current: `BASE-SWARM` (`port: 8080`, `portMappings: []`).

Patch:

```json
{
  "set": {
    "runtime.port": 9090,
    "network.portMappings": [
      { "containerPort": 8080, "hostPort": 8080, "protocol": "tcp" }
    ]
  }
}
```

Resolved delta:

```json
{
  "effectiveConfig.port": 9090,
  "effectiveConfig.portMappings": [
    { "containerPort": 8080, "hostPort": 8080, "protocol": "tcp" }
  ]
}
```

Facts: `FACTS-STAGING`.

Report:

```text
verdict         changes
readyToSave     true
summary         { changedSettings: 2, bySeverity: { rollout: 2, route: 1 } }
release         { required: true, rebuilds: false, because: "the route target and the task endpoint change" }
approval        { required: false }
blocked         []
confirmations   []
notices         ["The router rule is unchanged; only the Traefik service URL moves to port 9090."]
hashes          planHash ≠ BASE, environmentHash ≠ BASE, runnerSpecDigest ≠ BASE, routesDigest ≠ BASE
```

`ImpactItem[]`:

| id | severity | path | artifact | action | flags | explanation |
|---|---|---|---|---|---|---|
| `container-spec.shop-web` | `rollout` | `runtime.port` | `container-spec` | `updated` | — | `Spec.Labels["deployer.service_port"] and EndpointSpec.Ports change; every task is replaced.` |
| `dns.shop.apps.example.com` | `noop` | — | `dns` | `unchanged` | — | `The host and its CNAME do not change.` |
| `health-probe.shop-web` | `rollout` | `runtime.port` | `health-probe` | `updated` | — | `Probe http://127.0.0.1:8080/health → http://127.0.0.1:9090/health.` |
| `port.8080` | `rollout` | `network.portMappings` | `port` | `changed` | — | `8080 was the primary port; it is now an extra published port.` |
| `port.9090` | `rollout` | `runtime.port` | `port` | `created` | — | `9090 becomes the primary app port, probe target and route target.` |
| `route.shop-web-public` | `route` | `runtime.port` | `route` | `updated` | — | `Route shop.apps.example.com backend http://shop-web:8080 → http://shop-web:9090; the Host rule is unchanged.` |
| `runtime.port` | `rollout` | `runtime.port` | `setting` | `changed` | — | `Primary port 8080 → 9090.` |
| `network.portMappings` | `rollout` | `network.portMappings` | `setting` | `added` | — | `Published port 8080/tcp added so the old port stays reachable during the migration.` |

`bySeverity` counts the two setting changes: one `rollout` for `runtime.port`, one
`rollout` for `network.portMappings`; the route change is an artifact, not a
setting.

Kept: image, replicas (2), resources, mounts, env keys, TLS (public-tls,
letsencrypt), the DNS CNAME, both router names and rules.

Conformance:

```bash
docker service inspect shop-web --format '{{json .Spec.EndpointSpec.Ports}}' | jq -S 'sort_by(.TargetPort)'
# [{"Protocol":"tcp","TargetPort":8080,"PublishedPort":8080},
#  {"Protocol":"tcp","TargetPort":9090}]
docker service inspect shop-web --format '{{index .Spec.Labels "deployer.service_port"}}'
# 9090
docker service inspect shop-web --format '{{json .Spec.TaskTemplate.ContainerSpec.HealthCheck.Test}}'
# contains http://127.0.0.1:9090/health
```

Served ingress:

```bash
deployer traefik dynamic --json | jq -r '.http.services["shop-web"].loadBalancer.servers[0].url'
# http://shop-web:9090
deployer traefik dynamic --json | jq -r '.http.routers["shop-web-public"].rule'
# Host(`shop.apps.example.com`)   (unchanged)
deployer traefik dynamic --json | jq -r '.http.routers["shop-web-public"].entryPoints[0]'
# public-tls
```

---

## 21a.9 Vector 6 — removing a mounted volume target

**Purpose:** removing a mount is `destructive`, not a rollout. The volume is not
deleted; its data is merely no longer attached. The operator must acknowledge
before submit.

Current: `BASE-SWARM` in `FACTS-PRODUCTION`
(`volumes: ["shop-data:/data", "shop-cache:/cache"]`).

Patch:

```json
{ "set": { "network.volumes": ["shop-cache:/cache"] } }
```

Resolved delta:

```json
{
  "effectiveConfig.volumes": ["shop-cache:/cache"]
}
```

Facts: `FACTS-PRODUCTION`.

Report:

```text
verdict         changes
readyToSave     true
canSubmit       false until the confirmation is acknowledged
summary         { changedSettings: 1, bySeverity: { destructive: 1 } }
release         { required: true, rebuilds: false, because: "the mount set is part of the task template" }
approval        { required: true, decidableBy: ["owner", "maintainer"], requesterCanDecide: false,
                  because: "production requires approval and the requester triggered this release" }
blocked         []
confirmations   [{ reasonCode: "volume_mount_removed",
                   message: "Detaching /data does not move or delete its files. Confirm the new path is acceptable." }]
notices         ["The volume shop-data is left in place; the next deployment will not attach it."]
hashes          planHash ≠ BASE, environmentHash ≠ BASE, runnerSpecDigest ≠ BASE, routesDigest = BASE
```

`ImpactItem[]`:

| id | severity | path | artifact | action | flags | explanation |
|---|---|---|---|---|---|---|
| `container-spec.shop-web` | `destructive` | `network.volumes` | `container-spec` | `updated` | destructive | `Mounts loses Target /data; the other mounts are unchanged.` |
| `mount./data` | `destructive` | `network.volumes` | `mount` | `deleted` | destructive, confirmation `volume_mount_removed` | `Mount /data is detached. The files at /data are NOT moved.` |
| `network.volumes` | `destructive` | `network.volumes` | `setting` | `changed` | destructive | `Volume mount shop-data:/data removed from the set.` |

`readyToSave` stays true because nothing is blocked. The save button is disabled by
the confirmation acknowledgement, not by `readyToSave`.

Kept: image, replicas (2), resources, env keys, health probe, `/cache`, both
routers, route service URL, DNS. The `shop-data` volume itself is outside the
container spec and is explicitly reported as untouched.

Conformance:

```bash
OLD_SOURCE=$(docker service inspect shop-web --format '{{json .Spec.TaskTemplate.ContainerSpec.Mounts}}' \
  | jq -r '.[] | select(.Target=="/data") | .Source')
docker service inspect shop-web --format '{{json .Spec.TaskTemplate.ContainerSpec.Mounts}}' | jq -r '.[].Target'
# /cache
# (no /data)
docker volume inspect "$OLD_SOURCE" > /dev/null
# the detached volume still exists; its contents are not deleted by this change
docker service inspect shop-web --format '{{.Spec.TaskTemplate.ContainerSpec.Mounts}}' | grep -c '/data'
# 0
```

Ordering: the apply must not remove the Docker volume. A conformance run that finds
`shop-data` missing is a failed vector, even though the route still serves.

---

## 21a.10 Vector 7 — env var add/remove and secret rotation

**Purpose:** env changes roll the workload, secrets are masked, and a rotation is
reported as a change without a value. The build/runtime split is not touched here
(all keys are `runtime`).

Current: `BASE-SWARM` with `FACTS-STAGING.environmentValues` as in 21a.3.3.

Patch:

```json
{
  "set": {
    "environmentVariables.FEATURE_CHECKOUT": "enabled",
    "environmentVariables.STRIPE_KEY": "sk_live_FIXTURE_v2"
  },
  "unset": ["environmentVariables.LOG_LEVEL"]
}
```

`STRIPE_KEY` is already a member of the saved `secretEnvironmentVariables` key
list, so the report masks it even though the patch supplies a new value. The
adapter hashes the value immediately; the literal exists only in the request and
the fixture input. `to` in the report is `***`.

Resolved delta:

```json
{
  "environmentVariables.FEATURE_CHECKOUT": "fb9cf75606b4070dd6a9705810906bba28d0e2ea74ff301b999a91dbb68c7d98",
  "environmentVariables.LOG_LEVEL": null,
  "environmentVariables.STRIPE_KEY": "08eb0734ce854c82537d7f287482776b0288e27c81a97ecf2cc9ec1f499a3f48",
  "environmentHash": "≠ BASE"
}
```

`effectiveConfig` is unchanged; only `environmentHash` and the manifest's
`environmentVariables` map move. `planHash` is unchanged.

Report:

```text
verdict         changes
readyToSave     true
summary         { changedSettings: 3, bySeverity: { rollout: 3 } }
release         { required: true, rebuilds: false, because: "new tasks must start with the new environment" }
approval        { required: false }
blocked         []
confirmations   []
notices         ["A rotated secret reaches only new tasks; the running tasks keep the old value until they are replaced."]
hashes          planHash = BASE, environmentHash ≠ BASE, runnerSpecDigest ≠ BASE, routesDigest = BASE
```

`ImpactItem[]`:

| id | severity | path | artifact | action | flags | explanation |
|---|---|---|---|---|---|---|
| `container-spec.shop-web` | `rollout` | `environmentVariables.*` | `container-spec` | `updated` | — | `Env removes LOG_LEVEL and adds FEATURE_CHECKOUT; every task is replaced.` |
| `env.FEATURE_CHECKOUT` | `rollout` | `environmentVariables.FEATURE_CHECKOUT` | `env` | `added` | — | `FEATURE_CHECKOUT added for the runtime.` |
| `env.LOG_LEVEL` | `rollout` | `environmentVariables.LOG_LEVEL` | `env` | `removed` | — | `LOG_LEVEL removed from the runtime environment.` |
| `env.STRIPE_KEY` | `rollout` | `environmentVariables.STRIPE_KEY` | `env` | `changed` | — | `STRIPE_KEY rotated (*** → ***). The new value is not shown.` |
| `environmentVariables.FEATURE_CHECKOUT` | `rollout` | `environmentVariables.FEATURE_CHECKOUT` | `setting` | `added` | — | `Variable FEATURE_CHECKOUT added.` |
| `environmentVariables.LOG_LEVEL` | `rollout` | `environmentVariables.LOG_LEVEL` | `setting` | `removed` | — | `Variable LOG_LEVEL removed.` |
| `environmentVariables.STRIPE_KEY` | `rollout` | `environmentVariables.STRIPE_KEY` | `setting` | `changed` | — | `Secret STRIPE_KEY rotated (*** → ***).` |
| `manifest.shop-web` | `rollout` | `environmentVariables.*` | `manifest` | `updated` | — | `The sealed manifest records the new key set and the new secret hash.` |

No item carries a plaintext value. `from`/`to` are `***` for the secret and absent
for the removed key.

Kept: image, replicas (2), resources, mounts, health probe, routers, route service
URL, DNS, `NODE_ENV`, `APP_BASE_URL`, `REDIS_URL`, `DATABASE_URL`.

Conformance:

```bash
docker service inspect shop-web --format '{{json .Spec.TaskTemplate.ContainerSpec.Env}}'
# contains "FEATURE_CHECKOUT=enabled"
# does not contain "LOG_LEVEL="
docker service inspect shop-web --format '{{json .Spec.TaskTemplate.ContainerSpec.Secrets}}'
# includes DATABASE_URL and STRIPE_KEY by name; no value is present in inspect
docker secret inspect STRIPE_KEY --format '{{.ID}}'
# different id from the pre-apply secret; the value itself is not readable back
docker service ps shop-web --format '{{.CurrentState}}'
# every task Running; new tasks carry the new secret id
```

The report serialization must not contain `sk_live_FIXTURE_v1` or
`sk_live_FIXTURE_v2`; see 21a.18.

---

## 21a.11 Vector 8 — start command change

**Purpose:** the same setting is an `Args` change on swarm and a `Cmd` change on
docker. Swarm rolls; docker recreates.

Current: `BASE-SWARM` (`startCommand: "bun run start"`).

Patch:

```json
{ "set": { "runtime.startCommand": "bun run start:prod" } }
```

Resolved delta:

```json
{
  "runtimeRunnerOptions.startupCommand": "bun run start:prod",
  "effectiveConfig.startCommand": "bun run start:prod"
}
```

Facts: `FACTS-STAGING`; for the docker row, `runtimeRunnerOptions.runner =
"docker"`. The docker row's current settings already use the docker runner on both
sides; only `startCommand` differs.

Report, swarm:

```text
verdict         changes
readyToSave     true
summary         { changedSettings: 1, bySeverity: { rollout: 1 } }
release         { required: true, rebuilds: false }
approval        { required: false }
blocked         []
confirmations   []
notices         []
hashes          planHash ≠ BASE, environmentHash ≠ BASE, runnerSpecDigest ≠ BASE, routesDigest = BASE
```

Report, docker: identical with `recreate` in place of `rollout`.

`ImpactItem[]`, both runners:

| id | severity | path | artifact | action | flags | explanation |
|---|---|---|---|---|---|---|
| `container-spec.shop-web` | `rollout` / `recreate` | `runtime.startCommand` | `container-spec` | `updated` | — | swarm: `Args changes to ["sh","-lc","bun run start:prod"]; tasks roll.` docker: `Cmd changes; the container is stopped and recreated.` |
| `runtime.startCommand` | `rollout` / `recreate` | `runtime.startCommand` | `setting` | `changed` | — | `Start command bun run start → bun run start:prod.` |

Kept: image, replicas (2), resources, mounts, env keys, health probe, routers,
route service URL, DNS.

Conformance, swarm:

```bash
docker service inspect shop-web --format '{{json .Spec.TaskTemplate.ContainerSpec.Args}}'
# ["sh","-lc","bun run start:prod"]
```

Conformance, docker:

```bash
CONTAINER=$(docker ps --filter 'label=deployer.service_id=a1000000-0000-4000-8000-000000000002' -q)
docker inspect "$CONTAINER" --format '{{json .Config.Cmd}}'
# ["sh","-lc","bun run start:prod"]
docker ps --filter 'label=deployer.service_id=a1000000-0000-4000-8000-000000000002' --format '{{.Names}}'
# exactly one running container
```

---

## 21a.12 Vector 9 — placement constraint change

**Purpose:** a placement change reschedules tasks and can reduce the eligible node
set. It is a rollout with a disruption note, not a silent spec edit.

Current: `BASE-SWARM`; the resolved placement is the default
`["node.labels.deployer.node.role != control"]`.

Patch:

```json
{
  "set": {
    "placement.constraints": [
      { "key": "node.labels.deployer.node.role", "op": "!=", "value": "control" },
      { "key": "node.labels.deployer.ingress", "op": "!=", "value": "true" }
    ]
  }
}
```

Resolved delta:

```json
{
  "TaskTemplate.Placement.Constraints": [
    "node.labels.deployer.node.role != control",
    "node.labels.deployer.ingress != true"
  ]
}
```

`effectiveConfig` does not carry placement in the current resolver; the adapter
maps the rows to the executor label `deployer.placement=exclude-ingress`, which
`toSwarmPlacement` turns into the two constraints above. That is why `planHash`
and `environmentHash` do not move while `runnerSpecDigest` does.

Facts: `FACTS-STAGING`
(`placementLabels` in 21a.3.3: one ingress node, one control node, one plain
worker).

Report:

```text
verdict         changes
readyToSave     true
summary         { changedSettings: 1, bySeverity: { rollout: 1 } }
release         { required: true, rebuilds: false, because: "Placement is part of the task template" }
approval        { required: false }
blocked         []
confirmations   []
notices         ["Tasks may move to different nodes and the eligible node set is now one node. Expect a temporary capacity squeeze during the start-first rollout."]
hashes          planHash = BASE, environmentHash = BASE, runnerSpecDigest ≠ BASE, routesDigest = BASE
```

`ImpactItem[]`:

| id | severity | path | artifact | action | flags | explanation |
|---|---|---|---|---|---|---|
| `container-spec.shop-web` | `rollout` | `placement.constraints` | `container-spec` | `updated` | — | `TaskTemplate.Placement.Constraints gains the ingress exclusion; tasks are replaced and rescheduled.` |
| `placement.shop-web` | `rollout` | `placement.constraints` | `placement` | `updated` | — | `Eligible nodes: 2 → 1 (the non-ingress worker).` |
| `placement.constraints` | `rollout` | `placement.constraints` | `setting` | `added` | — | `Constraint node.labels.deployer.ingress != true added.` |

Kept: image, replicas (2), resources, mounts, env keys, health probe, routers,
route service URL, DNS.

Conformance:

```bash
docker service inspect shop-web --format '{{json .Spec.TaskTemplate.Placement.Constraints}}' | jq -S 'sort'
# ["node.labels.deployer.ingress != true","node.labels.deployer.node.role != control"]
docker service ps shop-web --format '{{.Node}}' | sort -u
# only the non-ingress worker
docker node ls --format '{{.Hostname}} {{.Status}}' | wc -l
# 3 (cluster unchanged)
docker service inspect shop-web --format '{{.UpdateStatus.State}}'
# completed
```

If the proposed constraint matches no node, the same vector becomes `blocked` with
`code: "placement_no_match"`, `readyToSave: false`, and no `container-spec`
artifact. The golden fixture for that variant is
`09-placement-no-match.json`.

---

## 21a.13 Vector 10 — deploy rule change only

**Purpose:** a rule gates future events. It does not touch the running workload;
the report is `noop` with one `info` item and a release-policy notice.

Current: `BASE-SWARM`; `FACTS-STAGING.deploymentRules` is the one row
`pull_request` / `release/*` / `preview`.

Patch:

```json
{ "set": { "rules.a1000000-0000-4000-8000-000000000010.action": "deploy" } }
```

Resolved delta: none in `effectiveConfig` or `runtimeRunnerOptions`.

Facts: `FACTS-STAGING` with the same rule row and `action: "deploy"`.

Report:

```text
verdict         noop
readyToSave     true
summary         { changedSettings: 1, bySeverity: { info: 1 } }
release         { required: false, rebuilds: false, because: "no workload artifact changes" }
approval        { required: false }
blocked         []
confirmations   []
notices         ["Future pull requests to release/* will deploy instead of creating a preview."]
hashes          planHash = BASE, environmentHash = BASE, runnerSpecDigest = BASE, routesDigest = BASE
```

`ImpactItem[]`:

| id | severity | path | artifact | action | flags | explanation |
|---|---|---|---|---|---|---|
| `rules.a1000000-0000-4000-8000-000000000010.action` | `info` | `rules.a1000000-0000-4000-8000-000000000010.action` | `setting` | `changed` | — | `Rule action preview → deploy for pull requests to release/*. The running service is unchanged.` |

Kept: every workload artifact (image, replicas, resources, mounts, env, health,
routes, DNS). The `verdict: noop` is the proof that the rule did not leak into the
spec.

Conformance:

```bash
docker service inspect shop-web --format '{{.Version.Index}}'
# unchanged by the save
curl -fsS http://svc-project:3002/projects/a1000000-0000-4000-8000-000000000001/deployment-rules \
  | jq -r '.[] | select(.id=="a1000000-0000-4000-8000-000000000010") | .action'
# deploy
```

The next `pull_request` webhook for `release/2.1` must create a deployment, not a
preview. No deployment row is created by the save itself.

---

## 21a.14 Vector 11 — preview policy change (branch pattern)

**Purpose:** adding a preview branch pattern changes future preview hostnames and
nothing that is running. The report is `noop`, with a `preview-host` artifact for
the naming that would be used.

Current: `BASE-SWARM`; `providerConfig.previewBranches = ["main"]`,
`preview.subdomainTemplate = "{branch}-{service}"`.

Patch:

```json
{ "set": { "source.previewBranches": ["main", "release/*"] } }
```

Resolved delta: none in `effectiveConfig`; the preview policy in facts changes.

Facts: `FACTS-STAGING` with

```json
{ "preview": { "subdomainTemplate": "{branch}-{service}" } }
```

and the project preview policy unchanged (`autoCleanupDays: 30`,
`maxPreviewEnvironments: 10`, `allowForkPrPreviews: false`).

Report:

```text
verdict         noop
readyToSave     true
summary         { changedSettings: 1, bySeverity: { info: 1 } }
release         { required: false, rebuilds: false, because: "previews are future instances, not the running service" }
approval        { required: false }
blocked         []
confirmations   []
notices         ["A preview of release/2.1 will be served at release-2-1-shop-web.apps.example.com. No live route changes."]
hashes          planHash = BASE, environmentHash = BASE, runnerSpecDigest = BASE, routesDigest = BASE
```

`ImpactItem[]`:

| id | severity | path | artifact | action | flags | explanation |
|---|---|---|---|---|---|---|
| `preview-host.release-2-1-shop-web.apps.example.com` | `info` | `source.previewBranches` | `preview-host` | `created` | — | `The next preview of branch release/2.1 will use host release-2-1-shop-web.apps.example.com.` |
| `source.previewBranches` | `info` | `source.previewBranches` | `setting` | `changed` | — | `Preview branches add release/*; main stays a preview branch.` |

The `preview-host` id is derived exactly as `preview-naming.service.ts` derives
it: branch `release/2.1` → slug `release-2-1`, template `{branch}-{service}` →
`release-2-1-shop-web`, placed under the primary mapping's zone
`apps.example.com`. A different branch (`release/3.0`) produces a different id, so
the artifact is deterministic per branch.

Kept: every live route and every workload artifact. The preview host is not
inserted into `http.routers` by this change.

Conformance:

```bash
curl -fsS http://svc-project:3002/services/a1000000-0000-4000-8000-000000000002 \
  | jq -r '.providerConfig.previewBranches | sort | join(",")'
# main,release/*
deployer traefik dynamic --json \
  | jq -r '.http.routers | keys[]' | grep 'release-2-1' || true
# no output
```

The next preview environment for `release/2.1` must have
`preview_environments.fullDomain = "release-2-1-shop-web.apps.example.com"`.

---

## 21a.15 Vector 12 — route/middleware chain change

**Purpose:** a middleware chain edit is an immediate `route` delta. The router and
the service are diffed separately so an unchanged backend cannot hide a changed
middleware list.

Current: `BASE-SWARM` plus this route:

```json
{
  "name": "shop-web",
  "labels": ["shop"],
  "visibility": "public",
  "service": "shop-web",
  "middlewares": ["strip-shop-prefix", "auth-basic"]
}
```

Facts middleware map, current:

```json
{
  "strip-shop-prefix": { "stripPrefix": { "prefixes": ["/shop"] } },
  "auth-basic": { "basicAuth": { "users": ["admin:$apr1$fixture"] } }
}
```

Facts middleware map, proposed:

```json
{
  "strip-shop-prefix": { "stripPrefix": { "prefixes": ["/shop"] } },
  "compress": {}
}
```

Patch:

```json
{ "set": { "domains.middlewares": ["strip-shop-prefix", "compress"] } }
```

Resolved delta: the two `buildLaneTraefikConfig` outputs differ only in
`http.routers.*.middlewares` and `http.middlewares`.

Report:

```text
verdict         changes
readyToSave     true
summary         { changedSettings: 1, bySeverity: { route: 1 } }
release         { required: false, rebuilds: false, because: "Save re-syncs routes; no workload is replaced" }
approval        { required: false }
blocked         []
confirmations   []
notices         ["The public route no longer requires basic authentication."]
hashes          planHash = BASE, environmentHash = BASE, runnerSpecDigest = BASE, routesDigest ≠ BASE
```

`ImpactItem[]`:

| id | severity | path | artifact | action | flags | explanation |
|---|---|---|---|---|---|---|
| `domains.middlewares` | `route` | `domains.middlewares` | `setting` | `changed` | — | `Route middlewares auth-basic → compress; strip-shop-prefix stays first.` |
| `route.shop-web-local.router` | `route` | `domains.middlewares` | `route` | `updated` | — | `Router shop-web-local middlewares ["strip-shop-prefix","auth-basic"] → ["strip-shop-prefix","compress"].` |
| `route.shop-web-public.router` | `route` | `domains.middlewares` | `route` | `updated` | — | `Router shop-web-public middlewares ["strip-shop-prefix","auth-basic"] → ["strip-shop-prefix","compress"].` |
| `route.shop-web.middleware.auth-basic` | `route` | `domains.middlewares` | `route` | `deleted` | — | `Middleware auth-basic is no longer referenced and is removed from the served map.` |
| `route.shop-web.middleware.compress` | `route` | `domains.middlewares` | `route` | `created` | — | `Middleware compress is added to both routers.` |
| `route.shop-web.service` | `noop` | — | `route` | `unchanged` | — | `Traefik service shop-web still points at http://shop-web:8080.` |

The router `rule`, `entryPoints` and `tls` are unchanged. The item is `route`
(not `destructive`) because the engine's only destructive route case is a removed
domain mapping that currently publishes a host.

Kept: image, replicas, resources, mounts, env, health, TLS, DNS, both router rules,
the service URL.

Conformance:

```bash
deployer traefik dynamic --json \
  | jq -c '.http.routers["shop-web-public"].middlewares'
# ["strip-shop-prefix","compress"]
deployer traefik dynamic --json \
  | jq -r '.http.middlewares | keys[]' | sort
# compress
# strip-shop-prefix
deployer traefik dynamic --json \
  | jq -r '.http.routers["shop-web-public"].rule'
# Host(`shop.apps.example.com`)
deployer traefik dynamic --json \
  | jq -r '.http.services["shop-web"].loadBalancer.servers[0].url'
# http://shop-web:8080
```

The public host must answer `200` without an `Authorization` header after the
save; before it answered `401`.

---

## 21a.16 Vector 13 — switch runner swarm → docker

**Purpose:** changing the engine that realises the workload is a `recreate` plus a
release, and it silently loses every capability the single-container runner does
not implement. The report must name the losses.

Current: `BASE-SWARM`.

Patch:

```json
{ "set": { "runtime.runner": "docker" } }
```

Resolved delta:

```json
{
  "runner": "docker",
  "runtimeRunnerOptions.runner": "docker",
  "effectiveConfig.runner": "docker"
}
```

Facts: `FACTS-STAGING`; `executors.runner` is `{ "status": "executable" }` for
`docker`.

Report:

```text
verdict         changes
readyToSave     true
summary         { changedSettings: 1, bySeverity: { recreate: 1 } }
release         { required: true, rebuilds: false, because: "a different runner realises the workload" }
approval        { required: false }
blocked         []
confirmations   []
notices         [
  "The docker runner runs one container: replicas 2 is not honoured.",
  "Placement constraints are not applied.",
  "CPU/memory reservations are not applied; only limits are.",
  "Rolling update with start-first and rollback is replaced by stop-then-create.",
  "Swarm secrets and configs are not mounted."
]
hashes          planHash ≠ BASE, environmentHash ≠ BASE, runnerSpecDigest ≠ BASE, routesDigest = BASE
```

`ImpactItem[]`:

| id | severity | path | artifact | action | flags | explanation |
|---|---|---|---|---|---|---|
| `container-spec.shop-web` | `recreate` | `runtime.runner` | `container-spec` | `updated` | — | `The workload is realised as one container. Replicas, placement, reservations and rolling update no longer apply.` |
| `manifest.shop-web` | `recreate` | `runtime.runner` | `manifest` | `updated` | — | `The sealed manifest records runner docker.` |
| `replicas.shop-web` | `noop` | `runtime.replicas` | `replicas` | `unchanged` | — | `Replicas stays 2, but the docker runner ignores it and runs one container.` |
| `runtime.runner` | `recreate` | `runtime.runner` | `setting` | `changed` | — | `Runner swarm → docker. The old swarm service is superseded, not updated.` |

Kept: image, env, health probe, mounts (as binds), route service URL, DNS. The
route still targets `http://shop-web:8080`; only the thing behind it changes.

Conformance:

```bash
docker service inspect shop-web
# Error: no such service: shop-web (the old swarm service is removed by the supersede step)
CONTAINER=$(docker ps --filter 'label=deployer.service_id=a1000000-0000-4000-8000-000000000002' -q)
echo "$CONTAINER" | wc -l
# 1 (exactly one container)
docker inspect "$CONTAINER" --format '{{.HostConfig.NanoCpus}} {{.HostConfig.Memory}}'
# 500000000 536870912 (limits only; no reservation field exists)
docker inspect "$CONTAINER" --format '{{json .Config.Env}}'
# the same env keys as before
deployer traefik dynamic --json \
  | jq -r '.http.services["shop-web"].loadBalancer.servers[0].url'
# http://shop-web:8080 (unchanged)
```

A leftover `docker service ls | grep shop-web` is a conformance failure: two
runners owning one service is exactly what the recreate severity promises not to
happen.

---

## 21a.17 Vector 14 — environment overlay value in one environment only

**Purpose:** the same service has two instances. Changing the production overlay
must not touch staging, and the report is scoped by `environment.id`.

Current: production instance of `BASE-SWARM`, overlay unset → resolved
`runtime.replicas: 2`; staging instance resolves `2` from the service base.

Patch, applied to the production environment overlay only:

```json
{
  "scope": "environment:a1000000-0000-4000-8000-000000000004",
  "set": { "runtime.replicas": 3 }
}
```

`scope` is the fixture's environment selector, not a `ServiceSettingsPatch` field.
The patch body is `{ "set": { "runtime.replicas": 3 } }` and is applied to
`service_environments.overrides.settings` for production only.

Resolved delta, production:

```json
{
  "runtimeRunnerOptions.replicas": 3,
  "effectiveConfig.replicas": 3
}
```

Resolved delta, staging: `{}` (the patch is not in staging's overlay; applying the
same patch with `environment: staging` is a `noop` fixture).

Facts: `FACTS-PRODUCTION`.

Report, production:

```text
verdict         changes
readyToSave     true
summary         { changedSettings: 1, bySeverity: { scale: 1 } }
release         { required: true, rebuilds: false, because: "the production instance scales on its next release" }
approval        { required: true, decidableBy: ["owner", "maintainer"], requesterCanDecide: false }
blocked         []
confirmations   []
notices         ["This value applies to production only; staging keeps replicas 2."]
hashes          planHash ≠ BASE, environmentHash ≠ BASE (NODE_ENV=production), runnerSpecDigest ≠ BASE, routesDigest = BASE
```

`ImpactItem[]`, production: identical shape to vector 1.

| id | severity | path | artifact | action | flags | explanation |
|---|---|---|---|---|---|---|
| `replicas.shop-web` | `scale` | `runtime.replicas` | `replicas` | `updated` | — | `Production Mode.Replicated.Replicas 2 → 3.` |
| `runtime.replicas` | `scale` | `runtime.replicas` | `setting` | `changed` | — | `Replicas 2 → 3 in the production overlay.` |

Staging fixture (`14-overlay-staging-noop.json`): `verdict: noop`,
`changes: []`, `readyToSave: true`, `impactHash = stageImpactHash`. Its
`context.facets.environment` differs from production's, which is why the two
reports cannot be confused even though the patch text is identical.

Kept: image, resources, mounts, env keys, health probe, routers, route service
URL, DNS.

Conformance:

```bash
docker service inspect shop-web-production --format '{{.Spec.Mode.Replicated.Replicas}}'
# 3
docker service inspect shop-web-staging --format '{{.Spec.Mode.Replicated.Replicas}}'
# 2
curl -fsS http://svc-project:3002/services/a1000000-0000-4000-8000-000000000002/environments \
  | jq -r '.[] | select(.environmentId=="a1000000-0000-4000-8000-000000000004") | .overrides.settings["runtime.replicas"]'
# 3
curl -fsS http://svc-project:3002/services/a1000000-0000-4000-8000-000000000002/environments \
  | jq -r '.[] | select(.environmentId=="a1000000-0000-4000-8000-000000000003") | .overrides.settings["runtime.replicas"] // "unset"'
# unset
```

---

## 21a.18 Hash and canonicalisation cases

These are ordinary specs over the same fixtures. Each case names the invariant, the
two inputs, and the exact assertion. None of them may depend on process locale or
object insertion order.

### 21a.18.1 Key ordering

Input A and input B are the same fixture with every object's keys inserted in a
different order (`patch`, `current`, `facts`). The engine reads values by key and
never iterates an input object to emit a list.

```ts
const a = planSettingsChange(fixture)
const b = planSettingsChange(reorderKeysDeep(fixture))
expect(JSON.stringify(a)).toBe(JSON.stringify(b))
expect(a.impactHash).toBe(b.impactHash)
```

`reorderKeysDeep` reverses insertion order at every depth, including
`effectiveConfig.healthCheck`, `runtimeRunnerOptions`, `environmentValues` and the
patch object.

### 21a.18.2 Array ordering

Identity-keyed lists are sets. Reordering them must not change the report:

```ts
const base = planSettingsChange(withPorts([9090, 8443]))
const reversed = planSettingsChange(withPorts([8443, 9090]))
expect(reversed).toEqual(base)

const baseConstraints = planSettingsChange(withConstraints([A, B]))
const reversedConstraints = planSettingsChange(withConstraints([B, A]))
expect(reversedConstraints).toEqual(baseConstraints)

const basePreview = planSettingsChange(withPreviewBranches(['main', 'release/*']))
const reversedPreview = planSettingsChange(withPreviewBranches(['release/*', 'main']))
expect(reversedPreview).toEqual(basePreview)
```

The identity keys are the ones in 21.5: `containerPort + protocol` for
`portMappings`, `key + op` for constraints, the glob for `previewBranches`, the
key for `buildArgs`, `name + type` for `dnsRecords`. The adapter writes each
identity-keyed array in identity order before building the snapshot, so
`predicted.environmentHash` is stable under a reorder as well; the sealed array is
the canonical order, not the form's order.

A changed identity is two facts, never a rename:

```ts
const renamed = planSettingsChange(renameEnv('LOG_LEVEL', 'LOG_VERBOSITY'))
expect(renamed.changes.map((c) => [c.path, c.action])).toEqual([
  ['environmentVariables.LOG_LEVEL', 'removed'],
  ['environmentVariables.LOG_VERBOSITY', 'added'],
])
expect(renamed.changes).toHaveLength(2) // no "changed" item, no guessed rename
```

### 21a.18.3 Secret masking

The fixture input contains `sk_live_FIXTURE_v1`, `sk_live_FIXTURE_v2` and a build
secret value `npm_FIXTURE_TOKEN`. The serialized report must contain none of them:

```ts
const report = planSettingsChange(secretFixture)
const json = JSON.stringify(report)
expect(json).not.toContain('sk_live_FIXTURE')
expect(json).not.toContain('npm_FIXTURE_TOKEN')

const stripe = report.changes.find((c) => c.path === 'environmentVariables.STRIPE_KEY')
expect(stripe?.from).toBe('***')
expect(stripe?.to).toBe('***')

const buildSecret = report.artifacts.find((a) => a.id === 'build-secret.NPM_TOKEN')
expect(buildSecret?.detail).not.toContain('npm_FIXTURE_TOKEN')
```

The env hashes in the fixture are real and fixed:

```text
sha256("sk_live_FIXTURE_v1") = ad36502d2a8eb6dcdd150aab116cc0d42e1062970495bd4db49d76318c85fa13
sha256("sk_live_FIXTURE_v2") = 08eb0734ce854c82537d7f287482776b0288e27c81a97ecf2cc9ec1f499a3f48
sha256("enabled")            = fb9cf75606b4070dd6a9705810906bba28d0e2ea74ff301b999a91dbb68c7d98
sha256("info")               = 06271baf49532c879aa3c58b48671884bcc858f09197412d682750496c33e1e1
sha256("production")         = ab8e18ef4ebebeddc0b3152ce9c9006e14fc05242e3fc9ce32246ea6a9543074
```

A report never carries `ref` values that embed a value; `env:KEY` is allowed, the
plaintext is not.

### 21a.18.4 Numeric tolerance

Numbers are compared after the conversion the runners perform.

```ts
expect(planSettingsChange(cpu('0.5')).impactHash)
  .toBe(planSettingsChange(cpu('0.50')).impactHash)

expect(specFor(cpu('0.5')).TaskTemplate.Resources.Limits.NanoCPUs).toBe(500000000)
expect(specFor(cpu('0.50')).TaskTemplate.Resources.Limits.NanoCPUs).toBe(500000000)

expect(memory('512m') /* 536870912 */)
  .toEqual(memory('0.5g'))

expect(memory('1g')).toEqual(memory('1024m'))

expect(specFor(cpu('0.3333333333')).TaskTemplate.Resources.Limits.NanoCPUs)
  .toBe(specFor(cpu('0.3333333334')).TaskTemplate.Resources.Limits.NanoCPUs) // both 333333333
```

The same rule applies to durations in integer milliseconds
(`intervalSeconds × 1000`) and to integer replicas/retries. A fractional replica
count is not a tolerance case; it is `blocked` with `source: "validation"`:

```ts
expect(planSettingsChange(replicas(2.5)).blocked[0]?.path).toBe('runtime.replicas')
```

Tolerance is not permission to ignore a real change: `0.5` vs `0.51` produces
`NanoCPUs 500000000` vs `510000000` and therefore a `rollout`.

### 21a.18.5 Unchanged-but-normalised values

These inputs differ in text but resolve to the same spec. The plan comparison is
`noop`, `changes` carries no workload item, and `impactHash` equals the base. The
sealed-config hash is a different question: `predicted.environmentHash` is
`hashDeployableConfig` over the effective config, so it moves when the stored text
moves even though the artifact does not. That is the redeploy badge, not a
workload change; the report adds an `info` `manifest` item with
`reasonCode: "manifest_hash_moved"` and keeps `verdict: noop`.

| Input A | Input B | Normalisation | `environmentHash` |
|---|---|---|---|
| `health.path: "health"` | `health.path: "/health"` | `resolveWorkloadHealthcheck` adds the leading slash | `≠` (stored text differs) |
| `health.timeoutSeconds: null` | `health.timeoutSeconds: 10` | `DEFAULT_HEALTH_CHECK.timeout` equals unset (21.5) | `≠` (stored text differs) |
| `health.intervalSeconds: null` | `health.intervalSeconds: 30` | default equals unset | `≠` |
| `health.retries: null` | `health.retries: 3` | default equals unset | `≠` |
| `startCommand: "bun run start  "` | `startCommand: "bun run start"` | `stringField` trims before the effective config is built | `=` |
| `source.commitSha: "a…"` | `source.commitSha: "b…"` | `normalizeDeployableConfig` drops per-run refs | `=` |
| `domainMappings[0].host: "SHOP.Apps.Example.COM."` | `"shop.apps.example.com"` | `normalizeHost` lowercases and strips the trailing dot | `=` (domains are not in `effectiveConfig`) |
| `volumes: ["a:/data", "b:/cache"]` | `volumes: ["b:/cache", "a:/data"]` | mount list is an identity-keyed set; the sealed array is written in `mountPath` order | `=` |

The `=` rows are the interesting ones: a per-run commit is **not** a config
change (the redeploy badge must not appear after every push), a host's casing is
not a route change, and a reordered volume list is not a mount change because the
adapter writes identity-keyed arrays in identity order before sealing.

```ts
expect(planSettingsChange(commitA)).toEqual(planSettingsChange(commitB))
expect(planSettingsChange(healthPath('health')).changes).toEqual([])
expect(planSettingsChange(healthTimeout(null)).changes).toEqual([])
```

A `≠` row still has `readyToSave: true` and `verdict: noop`; it only tells the
operator the running config is textually different from the saved one. A value that
only *looks* normalised but is not is rejected rather than guessed:
`health.path: ""` fails validation; `memory: "512 mb"` parses (whitespace is
allowed by `parseMemoryBytes`), `memory: "512 megabytes"` does not and is
`blocked`.

### 21a.18.6 Stale-hash 409

The stale case is a time-varying fact, not a settings difference. It is the one
case where the same input legitimately produces two hashes.

T0, preview:

```json
{
  "environment": "production",
  "patch": { "set": { "environmentVariables.STRIPE_KEY": "sk_live_FIXTURE_v2" } },
  "expectedImpactHash": null
}
```

The preview report returns `impactHash = Hp`. Its `context.facets.environment` is
the hash of the environment fact (the key → hash map), so it currently covers
`DATABASE_URL = 191d…` and `STRIPE_KEY = ad36…`.

T1, before save, the environment's `DATABASE_URL` rotates to a new value; the
patch is unchanged. Recomputing returns `Hp' ≠ Hp` because the `environment` facet
moved. The setting text is identical; only a fact changed.

T2, save with the old hash:

```http
POST /deployments/settings-impact/a1000000-0000-4000-8000-000000000002
Content-Type: application/json

{
  "environment": "production",
  "patch": { "set": { "environmentVariables.STRIPE_KEY": "sk_live_FIXTURE_v2" } },
  "expectedImpactHash": "Hp"
}
```

Response:

```http
HTTP/1.1 409 Conflict

{
  "code": "ImpactStale",
  "data": {
    "currentImpactHash": "Hp'",
    "report": { "...": "the fresh report, including env.DATABASE_URL changed and a rollout" }
  }
}
```

Assertions:

```ts
expect(response.status).toBe(409)
expect(response.body.code).toBe('ImpactStale')
expect(response.body.data.currentImpactHash).toBe(fresh.impactHash)
expect(response.body.data.report.changes.some((c) => c.path === 'environmentVariables.DATABASE_URL')).toBe(true)

// nothing was written
expect(await serviceRow('a1000000-0000-4000-8000-000000000002')).toEqual(before)
expect(await deploymentsFor(serviceId)).toHaveLength(0)
expect(await dockerServiceVersion('shop-web-production')).toBe(beforeVersion)
```

The BFF save path has the same assertion one layer up: it recomputes, refuses with
`409 ImpactStale`, and does not call `svc-project`. The re-render uses
`data.report`; the next save sends `Hp'` and succeeds.

The same 409 is produced when only `engineVersion` changes (an older dashboard
previews under `settings-diff/1.0.0`, the API runs `1.0.1`): `engineVersion` is
inside `impactHash`, so a stale preview cannot be applied across a deploy of the
engine itself.

---

## 21a.19 Fixture index

| File | Vector | Runner | Expected top severity |
|---|---|---|---|
| `01-replicas-scale.json` | 1 | swarm | `scale` |
| `02-image-tag-swarm.json` | 2 | swarm | `rollout` |
| `02-image-tag-docker.json` | 2 | docker | `recreate` |
| `03-resources.json` | 3 | swarm | `rollout` |
| `04-health-conflict.json` | 4 | swarm | `rollout` + `blocked` |
| `05-port-primary.json` | 5 | swarm | `rollout` + `route` |
| `06-volume-remove.json` | 6 | swarm | `destructive` |
| `07-env-secret-rotate.json` | 7 | swarm | `rollout` |
| `08-start-command-swarm.json` | 8 | swarm | `rollout` |
| `08-start-command-docker.json` | 8 | docker | `recreate` |
| `09-placement-exclude-ingress.json` | 9 | swarm | `rollout` |
| `09-placement-no-match.json` | 9 variant | swarm | `blocked` |
| `10-rule-action.json` | 10 | swarm | `info` / verdict `noop` |
| `11-preview-branches.json` | 11 | swarm | `info` / verdict `noop` |
| `12-route-middleware.json` | 12 | swarm | `route` |
| `13-runner-switch.json` | 13 | docker | `recreate` |
| `14-overlay-production.json` | 14 | swarm | `scale` |
| `14-overlay-staging-noop.json` | 14 | swarm | `noop` |

Each file is replayed by `settings-impact.golden.spec.ts` and, for the
`runnerSpecDigest` / `routesDigest` / `environmentHash` fields, by
`settings-impact.parity.spec.ts` with the runner mocked at the `DockerEngine`
boundary. A `partial` or `truncated` parity result is a failure, not a skip.
