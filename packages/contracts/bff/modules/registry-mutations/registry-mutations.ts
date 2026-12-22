import { oc } from '@orpc/contract'
import { openapi } from '@orpc/openapi'
import z from 'zod/v4'

import {
    copyBodySchema,
    deleteManifestBodySchema,
    deleteTagBodySchema,
    getManifestQuerySchema,
    listManifestsQuerySchema,
    listOperationsQuerySchema,
    listPoliciesQuerySchema,
    listTagsQuerySchema,
    registryMutationManifestDocumentSchema,
    registryMutationManifestsSchema,
    registryMutationOperationSchema,
    registryMutationTagPolicyCreateSchema,
    registryMutationTagPolicySchema,
    registryMutationTagPolicyUpdateSchema,
    registryMutationTagsSchema,
    retagBodySchema,
} from '@deployer/fleet-contracts/modules/registry-mutations/index'
import { standard, standardDomainErrorContracts } from '@deployer/orpc-utils'

export * from '@deployer/fleet-contracts/modules/registry-mutations/index'

/**
 * External registry tag/manifest mutations at the BFF edge (H09 feature 5).
 *
 * Every body and output is fleet's own schema: the BFF adds only the
 * `/settings/registries/mutations` route prefix and forwards the caller's
 * credentials through `ServiceClientRegistry.effectFor('fleet', …)`. Fleet owns
 * access, operator role ceiling, idempotency, protected-tag policies, digest
 * verification, the persisted operation ledger and redaction. Refusals/failures
 * arrive unchanged; a failed/refused operation is never reshaped into success.
 *
 * No procedure accepts or returns a password, token or Authorization header.
 */

const operationOps = standard.zod(
    registryMutationOperationSchema,
    'bffRegistryMutationOperation'
)
const operationListOps = standard.zod(
    z.object({
        operations: z.array(registryMutationOperationSchema),
        limit: z.number().int().min(1).max(100),
    }),
    'bffRegistryMutationOperationList'
)
const tagsOps = standard.zod(
    registryMutationTagsSchema,
    'bffRegistryMutationTags'
)
const manifestsOps = standard.zod(
    registryMutationManifestsSchema,
    'bffRegistryMutationManifests'
)
const manifestDocOps = standard.zod(
    registryMutationManifestDocumentSchema,
    'bffRegistryMutationManifestDocument'
)
const policyOps = standard.zod(
    registryMutationTagPolicySchema,
    'bffRegistryMutationTagPolicy'
)
const policyListOps = standard.zod(
    z.object({ policies: z.array(registryMutationTagPolicySchema) }),
    'bffRegistryMutationTagPolicyList'
)
const policyDeleteOps = standard.zod(
    z.object({ success: z.boolean() }),
    'bffRegistryMutationTagPolicyDelete'
)

export const bffRegistryMutationListTagsContract = tagsOps
    .list()
    .path('/tags')
    .input((b) => b.query(listTagsQuerySchema))
    .output(registryMutationTagsSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

export const bffRegistryMutationListManifestsContract = manifestsOps
    .list()
    .path('/manifests')
    .input((b) => b.query(listManifestsQuerySchema))
    .output(registryMutationManifestsSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

export const bffRegistryMutationGetManifestContract = manifestDocOps
    .list()
    .path('/manifest')
    .input((b) => b.query(getManifestQuerySchema))
    .output(registryMutationManifestDocumentSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

export const bffRegistryMutationDeleteTagContract = operationOps
    .create()
    .path('/delete-tag')
    .input((b) => b.body(deleteTagBodySchema))
    .output(registryMutationOperationSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

export const bffRegistryMutationDeleteManifestContract = operationOps
    .create()
    .path('/delete-manifest')
    .input((b) => b.body(deleteManifestBodySchema))
    .output(registryMutationOperationSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

export const bffRegistryMutationRetagContract = operationOps
    .create()
    .path('/retag')
    .input((b) => b.body(retagBodySchema))
    .output(registryMutationOperationSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

export const bffRegistryMutationCopyContract = operationOps
    .create()
    .path('/copy')
    .input((b) => b.body(copyBodySchema))
    .output(registryMutationOperationSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

export const bffRegistryMutationListOperationsContract = operationListOps
    .list()
    .path('/operations')
    .input((b) => b.query(listOperationsQuerySchema))
    .output(
        z.object({
            operations: z.array(registryMutationOperationSchema),
            limit: z.number().int().min(1).max(100),
        })
    )
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

export const bffRegistryMutationGetOperationContract = operationOps
    .read()
    .input((b) => b.params((p) => p`/operations/${p('id', z.string())}`))
    .output(registryMutationOperationSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

export const bffRegistryMutationListPoliciesContract = policyListOps
    .list()
    .path('/policies')
    .input((b) => b.query(listPoliciesQuerySchema))
    .output(z.object({ policies: z.array(registryMutationTagPolicySchema) }))
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

export const bffRegistryMutationCreatePolicyContract = policyOps
    .create()
    .path('/policies')
    .input((b) => b.body(registryMutationTagPolicyCreateSchema))
    .output(registryMutationTagPolicySchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

export const bffRegistryMutationUpdatePolicyContract = policyOps
    .update()
    .input((b) =>
        b
            .params((p) => p`/policies/${p('id', z.string())}`)
            .body(registryMutationTagPolicyUpdateSchema)
    )
    .output(registryMutationTagPolicySchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

export const bffRegistryMutationDeletePolicyContract = policyDeleteOps
    .delete()
    .input((b) => b.params((p) => p`/policies/${p('id', z.string())}`))
    .output(z.object({ success: z.boolean() }))
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

export const bffRegistryMutationsContract = oc
    .meta(
        openapi({
            tags: ['Registry mutations'],
            prefix: '/settings/registries/mutations',
        })
    )
    .router({
        listTags: bffRegistryMutationListTagsContract,
        listManifests: bffRegistryMutationListManifestsContract,
        getManifest: bffRegistryMutationGetManifestContract,
        deleteTag: bffRegistryMutationDeleteTagContract,
        deleteManifest: bffRegistryMutationDeleteManifestContract,
        retag: bffRegistryMutationRetagContract,
        copy: bffRegistryMutationCopyContract,
        listOperations: bffRegistryMutationListOperationsContract,
        getOperation: bffRegistryMutationGetOperationContract,
        listPolicies: bffRegistryMutationListPoliciesContract,
        createPolicy: bffRegistryMutationCreatePolicyContract,
        updatePolicy: bffRegistryMutationUpdatePolicyContract,
        deletePolicy: bffRegistryMutationDeletePolicyContract,
    })

export type BffRegistryMutationsContract = typeof bffRegistryMutationsContract
