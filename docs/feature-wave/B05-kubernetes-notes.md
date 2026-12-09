# B05 — Kubernetes productization notes

Branch `rewrite-v3`. This file carries the exact snippets that could not be applied
because the file is shared with other workstreams, plus the decisions the runtime now
makes and the honest degraded paths. The code that IS applied is listed at the top so
the integration step can verify it quickly.

## Applied in this change

| Area            | Path                                                                                           |
| --------------- | ---------------------------------------------------------------------------------------------- |
| Table           | `packages/nest/schema/src/global/runtime/kubernetes-cluster.ts`                                |
| Migration       | `packages/nest/schema/migrations/global/20261210112000_0133_kubernetes_clusters/migration.sql` |
| Registry        | `apps/api/tier/runtime/src/modules/runners/kubernetes/registry/*`                              |
| Config merge    | `apps/api/tier/runtime/src/modules/runners/kubernetes/kubernetes-cluster-config.ts`            |
| Manifests       | `apps/api/tier/runtime/src/modules/runners/kubernetes/kubernetes-manifests.ts`                 |
| API client      | `apps/api/tier/runtime/src/modules/runners/kubernetes/kubernetes-api-client.ts`                |
| Runner          | `apps/api/tier/runtime/src/modules/runners/kubernetes/kubernetes-runtime-runner.service.ts`    |
| Module          | `apps/api/tier/runtime/src/modules/runners/runners.module.ts` (providers added)                |
| Dashboard model | `apps/dashboard/src/domains/fleet/kubernetes-model.ts`                                         |
| Dashboard panel | `apps/dashboard/src/domains/infra/components/kubernetes-clusters-panel.tsx`                    |

## 1. Schema barrel + table ownership (shared files)

### `packages/nest/schema/src/global/runtime/index.ts`

```ts
export * from './kubernetes-cluster'
```

### `packages/nest/schema/src/ownership/table-ownership.ts` (runtime section)

```ts
    kubernetes_clusters: 'runtime',
```

The ownership spec (`src/ownership/table-ownership.spec.ts`) fails until both snippets
land: it reads the table list from the schema, so an unclaimed table is reported. The
table has no `organization_id`; it is platform infrastructure, not tenant data.

### Package exports

No `package.json` change is required: the package already exports `"./*"` to
`./dist/{types,esm,cjs}/*`, which covers
`@deployer/nest-schema/global/runtime/kubernetes-cluster`. The runtime test aliases
`@deployer/*` to source, so it resolves without a build; a type-check of a consumer
that uses the published `dist/types` needs `bun --bun pkg-build --types` in
`packages/nest/schema` first (turbo's `build:types` does this).

## 2. Runtime contract module (cluster CRUD + probe)

### `packages/contracts/runtime/modules/kubernetes-clusters.ts`

```ts
import { oc } from '@orpc/contract'
import { openapi } from '@orpc/openapi'
import z from 'zod/v4'

import { standard, standardDomainErrorContracts } from '@deployer/orpc-utils'

export const kubernetesClusterAuthModeSchema = z.enum([
    'token',
    'service-account',
])
export const kubernetesClusterStatusSchema = z.enum([
    'pending',
    'ready',
    'unreachable',
    'disabled',
])

/** Read model: never carries `token` or `caCert`. */
export const kubernetesClusterViewSchema = z.object({
    id: z.uuid(),
    name: z.string(),
    apiUrl: z.string(),
    namespace: z.string(),
    authMode: kubernetesClusterAuthModeSchema,
    hasToken: z.boolean(),
    hasCaCert: z.boolean(),
    routeBaseUrl: z.string().nullable(),
    ingressClass: z.string().nullable(),
    gatewayName: z.string().nullable(),
    gatewayNamespace: z.string().nullable(),
    storageClass: z.string().nullable(),
    defaultCluster: z.boolean(),
    status: kubernetesClusterStatusSchema,
    lastError: z.string().nullable(),
    lastCheckedAt: z.string().nullable(),
    createdAt: z.string(),
    updatedAt: z.string(),
})

export const kubernetesClusterCreateInputSchema = z.object({
    name: z.string().min(1).max(100),
    apiUrl: z.string().min(1),
    namespace: z.string().min(1).optional(),
    authMode: kubernetesClusterAuthModeSchema.optional(),
    /** Required for `token`; omitted for `service-account`. */
    token: z.string().min(1).optional(),
    caCert: z.string().optional(),
    routeBaseUrl: z.string().optional(),
    ingressClass: z.string().optional(),
    gatewayName: z.string().optional(),
    gatewayNamespace: z.string().optional(),
    storageClass: z.string().optional(),
    defaultCluster: z.boolean().optional(),
})

/** Every field optional; an omitted token keeps the stored one. */
export const kubernetesClusterUpdateInputSchema =
    kubernetesClusterCreateInputSchema.partial()

const ops = standard.zod(kubernetesClusterViewSchema, 'kubernetesCluster')

export const kubernetesClusterListContract = ops
    .read()
    .path('/')
    .summary('List Kubernetes clusters (never a credential)')
    .input((b) => b.query(z.object({})))
    .output(z.array(kubernetesClusterViewSchema))
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

export const kubernetesClusterCreateContract = ops
    .create()
    .path('/')
    .summary('Register a Kubernetes cluster')
    .input((b) => b.body(kubernetesClusterCreateInputSchema))
    .output(kubernetesClusterViewSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

const byId = standard.zod(kubernetesClusterViewSchema, 'kubernetesClusterById')

export const kubernetesClusterUpdateContract = byId
    .update({ idFieldName: 'clusterId' })
    .summary('Update a cluster; omit the token to keep the stored one')
    .input((b) =>
        b
            .params((p) => p`/${p('clusterId', z.uuid())}`)
            .body(kubernetesClusterUpdateInputSchema)
    )
    .output(kubernetesClusterViewSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

export const kubernetesClusterRemoveContract = byId
    .delete({ idFieldName: 'clusterId' })
    .summary('Remove a cluster (workloads already applied stay in the cluster)')
    .input((b) => b.params((p) => p`/${p('clusterId', z.uuid())}`))
    .output(z.object({ success: z.boolean() }))
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

export const kubernetesClusterProbeContract = byId
    .read({ idFieldName: 'clusterId' })
    .summary('GET /version and record ready/unreachable')
    .input((b) => b.params((p) => p`/${p('clusterId', z.uuid())}/probe`))
    .output(kubernetesClusterViewSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

export const kubernetesClusterContract = oc
    .meta(
        openapi({
            tags: ['Kubernetes clusters'],
            prefix: '/kubernetes/clusters',
        })
    )
    .router({
        list: kubernetesClusterListContract,
        create: kubernetesClusterCreateContract,
        update: kubernetesClusterUpdateContract,
        remove: kubernetesClusterRemoveContract,
        probe: kubernetesClusterProbeContract,
    })
```

### `packages/contracts/runtime/index.ts`

```ts
export * from './modules/kubernetes-clusters'

// inside the runtimeContract annotation and router (both need the same key):
    kubernetesClusters: typeof kubernetesClusterContract

    kubernetesClusters: kubernetesClusterContract,
```

### `packages/contracts/runtime/pkg-build.config.ts`

```ts
        'modules/kubernetes-clusters.ts',
```

### `apps/api/tier/runtime/src/contract-surface.spec.ts`

```ts
import { kubernetesClusterContract } from '@deployer/runtime-contracts'

const contract = oc.router({
    // …existing namespaces…
    kubernetesClusters: kubernetesClusterContract,
})
```

### Controller + module wiring (same `runners` module)

The registry is already provided and exported. The contract controller belongs beside
the runners module so its Effect context sees `KubernetesClusterRegistry`:

```ts
// apps/api/tier/runtime/src/modules/runners/controllers/kubernetes-clusters.controller.ts
import { Implement, procedure } from '@deployer/nest-effect'

import {
    kubernetesClusterContract,
    kubernetesClusterCreateContract,
    kubernetesClusterListContract,
    kubernetesClusterProbeContract,
    kubernetesClusterRemoveContract,
    kubernetesClusterUpdateContract,
} from '@deployer/runtime-contracts'

import { KubernetesClusterRegistry } from '../kubernetes/registry/kubernetes-cluster-registry.service'

export class KubernetesClustersController {
    @Implement(kubernetesClusterListContract)
    list() {
        return procedure(kubernetesClusterListContract).effect(function* () {
            const registry = yield* KubernetesClusterRegistry
            return yield* registry.list()
        })
    }

    @Implement(kubernetesClusterCreateContract)
    create() {
        return procedure(kubernetesClusterCreateContract).effect(function* ({
            input,
        }) {
            const registry = yield* KubernetesClusterRegistry
            return yield* registry.create(input.body)
        })
    }

    // update / remove / probe follow the same shape:
    //   const registry = yield* KubernetesClusterRegistry
    //   return yield* registry.update(params.clusterId, input.body)
    //   return yield* registry.remove(params.clusterId)
    //   return yield* registry.probe(params.clusterId)
    //
    // `remove` maps the void result to `{ success: true }` because the contract
    // returns that shape.
}
```

Add the controller to `RunnersDomainModule` metadata (`controllers: [KubernetesClustersController]`)
and nothing else: `KubernetesClusterRegistry` is already a provider and export.

## 3. `runners.module.ts` provider (ALREADY APPLIED)

```ts
import { KubernetesClusterRepository } from './kubernetes/registry/kubernetes-cluster.repository'
import { KubernetesClusterRegistry } from './kubernetes/registry/kubernetes-cluster-registry.service'

providers: [
    // …
    { provide: KubernetesClusterRepository, useClass: KubernetesClusterRepository.live },
    { provide: KubernetesClusterRegistry, useClass: KubernetesClusterRegistry.live },
],
exports: [RuntimeRunnerRegistry, RegistryCredentials, KubernetesClusterRegistry],
```

`RuntimeDatabaseModule` (global) already supplies `RuntimeDatabasePort`; the
repository yields `RuntimeDb` per call, exactly like `RegistryCredentials`.

## 4. `kubernetesAdvancedSchema` additions

File: `packages/contracts/entities/src/entities/deployment/runtime-runner-options.schema.ts`.

`clusterId` and `autoscaling` are the two fields the runner reads today. The ingress /
gateway / storage / secret-ref fields are included because the runner applies them and a
strict schema would otherwise strip them:

```ts
const kubernetesAutoscalingSchema = z
    .object({
        minReplicas: z.number().int().min(0).optional(),
        maxReplicas: z.number().int().min(1).optional(),
        targetCpuUtilization: z.number().int().min(1).max(100).optional(),
    })
    .strict()

const kubernetesIngressSchema = z
    .object({
        host: z.string().min(1).optional(),
        className: z.string().min(1).optional(),
        tlsSecretName: z.string().min(1).optional(),
        scheme: z.enum(['http', 'https']).optional(),
    })
    .strict()

const kubernetesGatewaySchema = z
    .object({
        name: z.string().min(1).optional(),
        namespace: z.string().min(1).optional(),
        host: z.string().min(1).optional(),
    })
    .strict()

const kubernetesStorageSchema = z
    .object({
        name: z.string().min(1),
        size: z.string().min(1),
        storageClassName: z.string().min(1).optional(),
        mountPath: z.string().min(1),
    })
    .strict()

const kubernetesAdvancedSchema = z
    .object({
        namespace: z.string().min(1).optional(),
        deploymentName: z.string().min(1).optional(),
        serviceAccountName: z.string().min(1).optional(),
        /** Registry row to use; absent keeps the env BYO path. */
        clusterId: z.uuid().optional(),
        ingress: kubernetesIngressSchema.optional(),
        gateway: kubernetesGatewaySchema.optional(),
        storage: z.array(kubernetesStorageSchema).max(20).optional(),
        storageClass: z.string().min(1).optional(),
        secretRefs: z.array(z.string().min(1)).max(20).optional(),
        autoscaling: kubernetesAutoscalingSchema.optional(),
    })
    .strict()
```

Notes:

- The top-level `autoscaling` (the platform policy) is unchanged. The HPA in
  `kubernetesAdvancedSchema.autoscaling` is cluster-side: Kubernetes owns the replica
  count, so `autoscalingEngineForRunner('kubernetes')` remains `'unsupported'` and the
  platform autoscaler does not double-act.
- The runner reads these through its local extended type
  (`KubernetesDeploymentOptions & { clusterId?; autoscaling?; … }`), so it compiles
  before the contract change lands. Once the schema lands, delete the local extension
  and use the contract type directly.
- The same integration adds the four routing/storage keys to the shared `ApiEnv`
  schema (`packages/config/env/src/index.ts`, Kubernetes block). Until then both env
  reads cast `EnvService` to `KubernetesEnvReader` at the call site (the runtime still
  reads the keys; only the compile-time key union is narrower):

```ts
    KUBERNETES_INGRESS_CLASS: zod.string().trim().min(1).optional(),
    KUBERNETES_STORAGE_CLASS: zod.string().trim().min(1).optional(),
    KUBERNETES_GATEWAY_NAME: zod.string().trim().min(1).optional(),
    KUBERNETES_GATEWAY_NAMESPACE: zod.string().trim().min(1).optional(),
```

## 5. BFF + dashboard composition

The BFF is screen-shaped (`appContract = bffContract`), so the public route is a BFF
module, not a re-export of the runtime namespace:

```ts
// packages/contracts/bff/modules/kubernetes.ts
import { oc } from '@orpc/contract'
import z from 'zod/v4'

import {
    kubernetesClusterCreateInputSchema,
    kubernetesClusterUpdateInputSchema,
    kubernetesClusterViewSchema,
} from '@deployer/runtime-contracts'
import { standard, standardDomainErrorContracts } from '@deployer/orpc-utils'

const ops = standard.zod(kubernetesClusterViewSchema, 'kubernetesClusterScreen')

export const kubernetesClusterScreenContract = oc
    .meta({ tags: ['Kubernetes'] })
    .router({
        list: ops
            .read()
            .path('/')
            .summary('Clusters the runtime can deploy to')
            .input((b) => b.query(z.object({})))
            .output(z.array(kubernetesClusterViewSchema))
            .errors((e) => [...standardDomainErrorContracts(e)])
            .build(),
        create: ops
            .create()
            .path('/')
            .summary('Register a cluster')
            .input((b) => b.body(kubernetesClusterCreateInputSchema))
            .output(kubernetesClusterViewSchema)
            .errors((e) => [...standardDomainErrorContracts(e)])
            .build(),
        // update / remove / probe mirror the runtime contracts
    })
```

Then export it from `packages/contracts/bff/index.ts` (`export * from './modules/kubernetes'`)
and add the namespace to `bffContract`. The dashboard needs no contract change:
`apps/dashboard/src/lib/orpc/app-contract.ts` is `bffContract`.

BFF handler composition: the screen handler calls the runtime client's
`kubernetesClusters.*` procedures; the dashboard panel (`KubernetesClustersPanel`) is
presentational and receives the composed list plus the runner options view.

## 6. Dashboard nav/shell snippet (shared file)

`apps/dashboard/src/lib/nav.ts` — add under `ADMIN` (or `WORK` if the screen is made
operator-facing rather than admin-only). `Boxes` is already imported:

```ts
    {
        href: '/settings/kubernetes',
        label: 'Kubernetes',
        icon: Boxes,
        description: 'Clusters the runtime deploys to, and their default',
    },
```

Route shell:

```tsx
// apps/dashboard/src/app/(app)/settings/kubernetes/page.tsx
'use client'

import { useState } from 'react'

import { PageFrame, PageHeader } from '@deployer/ui/dashboard'

import { KubernetesClustersPanel } from '@/domains/infra/components/kubernetes-clusters-panel'
import {
    clusterDraftFrom,
    validateClusterDraft,
    type KubernetesClusterDraft,
} from '@/domains/fleet/kubernetes-model'

export default function KubernetesSettingsPage() {
    // The route owns the ORPC query/mutations; the panel below is pure.
    const [draft, setDraft] = useState<KubernetesClusterDraft>(
        clusterDraftFrom(null)
    )
    const clusters = [] // replace with the composed screen query
    return (
        <PageFrame>
            <PageHeader
                title="Kubernetes"
                description="Clusters the runtime deploys to."
            />
            <KubernetesClustersPanel
                clusters={clusters}
                draft={draft}
                errors={validateClusterDraft(draft, clusters)}
                onChange={setDraft}
                onCreate={() => {}}
                onUpdate={() => {}}
                onRemove={() => {}}
                onProbe={() => {}}
                onSelect={(id) => {
                    const cluster = clusters.find((entry) => entry.id === id)
                    setDraft(clusterDraftFrom(cluster ?? null))
                }}
            />
        </PageFrame>
    )
}
```

## 7. RBAC requirements (logs + exec)

The runner applies workloads with the existing bearer token. Logs and exec need
different verbs; a Role that only allows apply will fail those calls with a 403, which
the client reports verbatim.

```yaml
apiVersion: rbac.authorization.k8s.io/v1
kind: Role
metadata:
    name: deployer-runtime
    namespace: workloads
rules:
    - apiGroups: ['apps']
      resources: ['deployments']
      verbs: ['get', 'list', 'watch', 'create', 'update', 'patch', 'delete']
    - apiGroups: ['']
      resources: ['services', 'persistentvolumeclaims']
      verbs: ['get', 'list', 'watch', 'create', 'update', 'patch', 'delete']
    - apiGroups: ['']
      resources: ['pods', 'pods/log']
      verbs: ['get', 'list']
    - apiGroups: ['']
      resources: ['pods/exec']
      verbs: ['create']
    - apiGroups: ['networking.k8s.io']
      resources: ['ingresses']
      verbs: ['get', 'list', 'watch', 'create', 'update', 'patch', 'delete']
    - apiGroups: ['gateway.networking.k8s.io']
      resources: ['httproutes']
      verbs: ['get', 'list', 'watch', 'create', 'update', 'patch', 'delete']
    - apiGroups: ['autoscaling']
      resources: ['horizontalpodautoscalers']
      verbs: ['get', 'list', 'watch', 'create', 'update', 'patch', 'delete']
```

`pods/exec` is `create` in Kubernetes RBAC even though the transport is a WebSocket
GET; a Role that grants only `get` on `pods` will open the socket and then be refused.
Never grant PVC `delete` to the runtime identity: the runner never deletes a claim.

## 8. Honest degraded paths

| Situation                                              | What the runner does                                                                                                                                                                                   |
| ------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| No registry row and no `clusterId`                     | Uses the env BYO path (`KUBERNETES_API_URL`/`KUBERNETES_TOKEN`, or the mounted service-account token). Nothing is silently defaulted.                                                                  |
| `clusterId` names a missing/disabled row               | `RuntimeNotFound` / `RuntimeInvalid` naming the cluster.                                                                                                                                               |
| No ingress host and no `KUBERNETES_ROUTE_BASE_URL`     | Publishes the `svc.cluster.local` URL and puts the explicit "not reachable from the platform ingress" sentence in `routeVerification.syncResult.message`.                                              |
| Ingress class configured but no host and no route base | No Ingress is emitted (a host is required) and the route stays cluster-local.                                                                                                                          |
| Gateway configured but no host and no route base       | Typed `RuntimeInvalid`: an HTTPRoute without a hostname would be a silent non-route.                                                                                                                   |
| No storage class                                       | The PVC is emitted without `storageClassName`, so the cluster default decides. If the cluster has no default, the claim stays `Pending` and the rollout times out; the runner does not claim it bound. |
| `bind` mount                                           | Typed refusal naming the source and target; a pod cannot carry a host path.                                                                                                                            |
| `s3` binding without object-store metadata             | Typed refusal from `requireObjectStoreBindingMetadata`; never a local volume fallback.                                                                                                                 |
| service-account auth with no mounted token             | Typed `RuntimeInvalid` naming the mount path.                                                                                                                                                          |
| HPA requested with `maxReplicas <= minReplicas`        | No HPA (a fixed replica count is what was asked for).                                                                                                                                                  |
| HPA with no CPU request on the container               | Kubernetes cannot compute utilization; the HPA does not scale. The deployment still runs; this is a cluster limitation, not a claimed success.                                                         |
| RBAC missing for logs/exec/apply                       | The API's HTTP status and body are surfaced in the `RuntimeInvalid`; a probe records `unreachable` with the bounded message.                                                                           |
| Registry probe of a `disabled` row                     | Probes `/version` for validation but keeps the `disabled` status; `resolve` still refuses deploys.                                                                                                     |
| Unknown cluster `status` in the dashboard              | Shown verbatim with the neutral tone (`clusterStatusView(...).known === false`), never hidden.                                                                                                         |

## 9. Validation commands

```bash
cd apps/api/tier/runtime && bun --bun vitest run src/modules/runners/kubernetes
cd apps/dashboard && bun --bun vitest run src/domains/fleet/kubernetes-model
cd packages/nest/schema && bun --bun vitest run src/__tests__/global-migrations.spec.ts
```

The new schema subpath resolves through the `@deployer/*` source alias in vitest. If a
consumer type-checks against `dist/types` before turbo rebuilds, run
`cd packages/nest/schema && bun --bun pkg-build --types` once.
