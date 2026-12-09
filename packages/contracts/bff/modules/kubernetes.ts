import { oc } from '@orpc/contract'
import { openapi } from '@orpc/openapi'
import z from 'zod/v4'

import { standard, standardDomainErrorContracts } from '@deployer/orpc-utils'
import {
    kubernetesClusterCreateInputSchema,
    kubernetesClusterUpdateInputSchema,
    kubernetesClusterViewSchema,
} from '@deployer/runtime-contracts'

const ops = standard.zod(kubernetesClusterViewSchema, 'kubernetesClusterScreen')

export type KubernetesClusterCreateBody = z.infer<
    typeof kubernetesClusterCreateInputSchema
>
export type KubernetesClusterUpdateBody = z.infer<
    typeof kubernetesClusterUpdateInputSchema
>

/**
 * Kubernetes — Settings → Kubernetes.
 *
 * The runtime owns the cluster registry, the sealed credentials and the live
 * probe. These procedures are the screen's surface: the list never carries a
 * secret, and the probe records `ready`/`unreachable` rather than raising.
 */
export const kubernetesContract = oc
    .meta(openapi({ tags: ['Kubernetes'], prefix: '/kubernetes' }))
    .router({
        list: ops
            .read()
            .path('/clusters')
            .summary('Clusters the runtime can deploy to')
            .input(z.object({}))
            .output(z.array(kubernetesClusterViewSchema))
            .errors((e) => [...standardDomainErrorContracts(e)])
            .build(),
        create: ops
            .create()
            .path('/clusters')
            .summary('Register a cluster')
            .input((b) => b.body(kubernetesClusterCreateInputSchema))
            .output(kubernetesClusterViewSchema)
            .errors((e) => [...standardDomainErrorContracts(e)])
            .build(),
        update: ops
            .update({ idFieldName: 'clusterId' })
            .summary('Update a cluster; omit the token to keep the stored one')
            .input((b) =>
                b
                    .params((p) => p`/clusters/${p('clusterId', z.uuid())}`)
                    .body(kubernetesClusterUpdateInputSchema)
            )
            .output(kubernetesClusterViewSchema)
            .errors((e) => [...standardDomainErrorContracts(e)])
            .build(),
        remove: ops
            .delete({ idFieldName: 'clusterId' })
            .summary('Remove a cluster; applied workloads stay in it')
            .input((b) =>
                b.params((p) => p`/clusters/${p('clusterId', z.uuid())}`)
            )
            .output(z.object({ success: z.boolean() }))
            .errors((e) => [...standardDomainErrorContracts(e)])
            .build(),
        probe: ops
            .read({ idFieldName: 'clusterId' })
            .summary('GET /version and record ready/unreachable')
            .input((b) =>
                b.params((p) => p`/clusters/${p('clusterId', z.uuid())}/probe`)
            )
            .output(kubernetesClusterViewSchema)
            .errors((e) => [...standardDomainErrorContracts(e)])
            .build(),
    })

export type KubernetesContract = typeof kubernetesContract
