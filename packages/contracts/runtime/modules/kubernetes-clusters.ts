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
export type KubernetesClusterView = z.infer<typeof kubernetesClusterViewSchema>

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
export type KubernetesClusterCreateInput = z.infer<
    typeof kubernetesClusterCreateInputSchema
>

/** Every field optional; an omitted token keeps the stored one. */
export const kubernetesClusterUpdateInputSchema =
    kubernetesClusterCreateInputSchema.partial()
export type KubernetesClusterUpdateInput = z.infer<
    typeof kubernetesClusterUpdateInputSchema
>

const ops = standard.zod(kubernetesClusterViewSchema, 'kubernetesCluster')

export const kubernetesClusterListContract = ops
    .read()
    .path('/')
    .summary('List Kubernetes clusters (never a credential)')
    .input(z.object({}))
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
