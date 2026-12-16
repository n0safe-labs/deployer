import z from 'zod/v4'

import {
    deploymentRetryPolicyCatalogResultSchema,
    deploymentRetryPolicyListInputSchema,
    deploymentRetryPolicyResolveInputSchema,
    deploymentRetryPolicyResolveResultSchema,
    deploymentRetryPolicySchema,
    deploymentRetryPolicyUpdateSchema,
} from '@deployer/contracts-entities'
import { standard, standardDomainErrorContracts } from '@deployer/orpc-utils'

const deploymentRetryPolicyCatalogOps = standard.zod(
    deploymentRetryPolicyCatalogResultSchema,
    'deploymentRetryPolicyCatalog'
)
const deploymentRetryPolicyResolveOps = standard.zod(
    deploymentRetryPolicyResolveResultSchema,
    'deploymentRetryPolicyResolve'
)
const deploymentRetryPolicyOps = standard.zod(
    deploymentRetryPolicySchema,
    'deploymentRetryPolicy'
)

export const deploymentListRetryPoliciesContract =
    deploymentRetryPolicyCatalogOps
        .list()
        .path('/retry-policies')
        .input((b) => b.query(deploymentRetryPolicyListInputSchema))
        .output(deploymentRetryPolicyCatalogResultSchema)
        .errors((e) => [...standardDomainErrorContracts(e)])
        .build()

export const deploymentResolveRetryPolicyContract =
    deploymentRetryPolicyResolveOps
        .create()
        .path('/retry-policies/resolve')
        .input((b) => b.body(deploymentRetryPolicyResolveInputSchema))
        .output(deploymentRetryPolicyResolveResultSchema)
        .errors((e) => [...standardDomainErrorContracts(e)])
        .build()

/**
 * Replace one persisted retry policy. The body names the revision it read; a
 * stale write is a typed conflict (409), never a silent overwrite.
 */
export const deploymentUpdateRetryPolicyContract = deploymentRetryPolicyOps
    .update({ idFieldName: 'policyId', idSchema: z.string().min(1) })
    .input((b) =>
        b
            .params(
                (p) => p`/retry-policies/${p('policyId', z.string().min(1))}`
            )
            .body(deploymentRetryPolicyUpdateSchema)
    )
    .output(deploymentRetryPolicySchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()
