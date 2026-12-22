/**
 * External registry tag/manifest mutation contracts (H09 feature 5).
 *
 * Mutating procedures always persist an operation record before any upstream call
 * and return that record. A refused/failed/partial outcome is a truthful result
 * (`status`, `refusalCode`, `dependency`, `detail`, `retryAfterSeconds`), never a
 * fake success. The ledger is readable through `listOperations`/`getOperation`.
 *
 * Idempotency: the unique key is `(organizationId, registryId, action, idempotencyKey)`.
 * Replaying the same key with the same requestHash returns the stored record without
 * calling the registry again; replaying it with a different payload is a conflict.
 * A failed/refused record is retried with a **new** idempotency key; a succeeded record
 * is never re-executed upstream.
 *
 * Digest semantics: OCI Distribution v2 deletes manifests by digest, so deleting a
 * tag resolves tag -> verified digest first. Deletion refuses if other tags share
 * the digest or if OCI referrers exist unless the caller explicitly acknowledges
 * them; referrers themselves are never deleted by this feature.
 *
 * No credential is accepted in any input and none is returned in any output.
 */
import { standard, standardDomainErrorContracts } from '@deployer/orpc-utils'

import z from 'zod/v4'

export const registryMutationActions = [
    'delete_tag',
    'delete_manifest',
    'retag',
    'copy',
] as const

export const registryMutationActionSchema = z.enum(registryMutationActions)
export type RegistryMutationAction = z.infer<
    typeof registryMutationActionSchema
>

export const registryMutationStatuses = [
    'pending',
    'succeeded',
    'failed',
    'refused',
    'partial',
] as const

export const registryMutationStatusSchema = z.enum(registryMutationStatuses)
export type RegistryMutationStatus = z.infer<
    typeof registryMutationStatusSchema
>

export const registryMutationTagSchema = z.object({
    name: z.string().min(1),
    digest: z.string().nullable(),
    mediaType: z.string().nullable(),
    schemaMediaType: z.string().nullable(),
    sizeBytes: z.number().int().nonnegative().nullable(),
    updatedAt: z.string().nullable(),
    resolved: z.boolean(),
})
export type RegistryMutationTag = z.infer<typeof registryMutationTagSchema>

export const registryMutationTagsSchema = z.object({
    registryId: z.string().min(1),
    host: z.string().min(1),
    repository: z.string().min(1),
    tags: z.array(registryMutationTagSchema),
    nextCursor: z.string().nullable(),
})
export type RegistryMutationTags = z.infer<typeof registryMutationTagsSchema>

export const registryMutationManifestSummarySchema = z.object({
    digest: z.string().min(1),
    mediaType: z.string().nullable(),
    schemaMediaType: z.string().nullable(),
    sizeBytes: z.number().int().nonnegative().nullable(),
    updatedAt: z.string().nullable(),
    tags: z.array(z.string()),
})
export type RegistryMutationManifestSummary = z.infer<
    typeof registryMutationManifestSummarySchema
>

export const registryMutationManifestsSchema = z.object({
    registryId: z.string().min(1),
    host: z.string().min(1),
    repository: z.string().min(1),
    manifests: z.array(registryMutationManifestSummarySchema),
    nextCursor: z.string().nullable(),
})
export type RegistryMutationManifests = z.infer<
    typeof registryMutationManifestsSchema
>

export const registryMutationManifestDocumentSchema = z.object({
    registryId: z.string().min(1),
    host: z.string().min(1),
    repository: z.string().min(1),
    reference: z.string().min(1),
    digest: z.string().min(1),
    /** Exact Content-Type header used for a byte-preserving copy. */
    contentType: z.string().min(1),
    mediaType: z.string().nullable(),
    schemaMediaType: z.string().nullable(),
    sizeBytes: z.number().int().nonnegative(),
    updatedAt: z.string().nullable(),
    /** Raw manifest bytes, base64, bounded by the client's maximum documented size. */
    rawBase64: z.string(),
    document: z.record(z.string(), z.unknown()),
})
export type RegistryMutationManifestDocument = z.infer<
    typeof registryMutationManifestDocumentSchema
>

export const registryMutationOperationSchema = z.object({
    id: z.string().min(1),
    organizationId: z.string().min(1),
    registryId: z.string().min(1),
    host: z.string().min(1),
    repository: z.string().min(1),
    sourceReference: z.string().nullable(),
    tag: z.string().nullable(),
    digest: z.string().nullable(),
    resolvedDigest: z.string().nullable(),
    mediaType: z.string().nullable(),
    schemaMediaType: z.string().nullable(),
    action: registryMutationActionSchema,
    targetHost: z.string().nullable(),
    targetRegistryId: z.string().nullable(),
    targetRepository: z.string().nullable(),
    targetTag: z.string().nullable(),
    targetReference: z.string().nullable(),
    status: registryMutationStatusSchema,
    idempotencyKey: z.string().min(1),
    requestHash: z.string().min(1),
    actorId: z.string().min(1),
    dependency: z.string().nullable(),
    refusalCode: z.string().nullable(),
    detail: z.string().nullable(),
    error: z.string().nullable(),
    retryAfterSeconds: z.number().int().nonnegative().nullable(),
    referrersChecked: z.boolean(),
    hasReferrers: z.boolean(),
    immutable: z.boolean(),
    protected: z.boolean(),
    startedAt: z.string(),
    finishedAt: z.string().nullable(),
    createdAt: z.string(),
})
export type RegistryMutationOperation = z.infer<
    typeof registryMutationOperationSchema
>

export const registryMutationTagPolicySchema = z.object({
    id: z.string().min(1),
    organizationId: z.string().min(1),
    registryId: z.string().min(1),
    repositoryPattern: z.string().min(1).max(1000),
    protectedTags: z.array(z.string().min(1).max(256)).min(1).max(200),
    preventDelete: z.boolean(),
    preventOverwrite: z.boolean(),
    enabled: z.boolean(),
    createdBy: z.string().min(1),
    updatedBy: z.string().min(1),
    createdAt: z.string(),
    updatedAt: z.string(),
})
export type RegistryMutationTagPolicy = z.infer<
    typeof registryMutationTagPolicySchema
>

export const registryMutationTagPolicyCreateSchema = z.object({
    registryId: z.string().min(1),
    repositoryPattern: z.string().min(1).max(1000),
    protectedTags: z.array(z.string().min(1).max(256)).min(1).max(200),
    preventDelete: z.boolean().optional(),
    preventOverwrite: z.boolean().optional(),
    enabled: z.boolean().optional(),
})
export type RegistryMutationTagPolicyCreate = z.infer<
    typeof registryMutationTagPolicyCreateSchema
>

export const registryMutationTagPolicyUpdateSchema = z.object({
    repositoryPattern: z.string().min(1).max(1000).optional(),
    protectedTags: z
        .array(z.string().min(1).max(256))
        .min(1)
        .max(200)
        .optional(),
    preventDelete: z.boolean().optional(),
    preventOverwrite: z.boolean().optional(),
    enabled: z.boolean().optional(),
})
export type RegistryMutationTagPolicyUpdate = z.infer<
    typeof registryMutationTagPolicyUpdateSchema
>

const idempotencyKeySchema = z.string().min(1).max(200)

export const listTagsQuerySchema = z.object({
    id: z.string().min(1),
    repository: z.string().min(1).max(1000),
    cursor: z.string().min(1).max(1000).optional(),
    limit: z.coerce.number().int().min(1).max(50).optional(),
})

export const listManifestsQuerySchema = z.object({
    id: z.string().min(1),
    repository: z.string().min(1).max(1000),
    cursor: z.string().min(1).max(1000).optional(),
    limit: z.coerce.number().int().min(1).max(100).optional(),
})

export const getManifestQuerySchema = z.object({
    id: z.string().min(1),
    repository: z.string().min(1).max(1000),
    reference: z.string().min(1).max(500),
})

export const deleteTagBodySchema = z.object({
    registryId: z.string().min(1),
    repository: z.string().min(1).max(1000),
    tag: z.string().min(1).max(256),
    expectedDigest: z.string().min(1).max(200).optional(),
    /** Explicit acknowledgement that DELETE by digest removes shared tags too. */
    acknowledgeSharedTags: z.boolean().optional(),
    /** Explicit acknowledgement that OCI referrers point at the deleted manifest. */
    acknowledgeReferrers: z.boolean().optional(),
    idempotencyKey: idempotencyKeySchema,
})
export type RegistryMutationDeleteTagInput = z.infer<typeof deleteTagBodySchema>

export const deleteManifestBodySchema = z.object({
    registryId: z.string().min(1),
    repository: z.string().min(1).max(1000),
    digest: z.string().min(1).max(200),
    acknowledgeSharedTags: z.boolean().optional(),
    acknowledgeReferrers: z.boolean().optional(),
    idempotencyKey: idempotencyKeySchema,
})
export type RegistryMutationDeleteManifestInput = z.infer<
    typeof deleteManifestBodySchema
>

export const retagBodySchema = z.object({
    registryId: z.string().min(1),
    repository: z.string().min(1).max(1000),
    sourceReference: z.string().min(1).max(500),
    targetTag: z.string().min(1).max(256),
    idempotencyKey: idempotencyKeySchema,
})
export type RegistryMutationRetagInput = z.infer<typeof retagBodySchema>

export const copyBodySchema = z.object({
    sourceRegistryId: z.string().min(1),
    sourceRepository: z.string().min(1).max(1000),
    sourceReference: z.string().min(1).max(500),
    targetRegistryId: z.string().min(1),
    targetRepository: z.string().min(1).max(1000),
    targetTag: z.string().min(1).max(256),
    idempotencyKey: idempotencyKeySchema,
})
export type RegistryMutationCopyInput = z.infer<typeof copyBodySchema>

export const listOperationsQuerySchema = z.object({
    registryId: z.string().min(1).optional(),
    repository: z.string().min(1).max(1000).optional(),
    status: registryMutationStatusSchema.optional(),
    action: registryMutationActionSchema.optional(),
    limit: z.coerce.number().int().min(1).max(100).optional(),
})

export const operationParamsSchema = z.object({ id: z.string().min(1) })

export const listPoliciesQuerySchema = z.object({
    registryId: z.string().min(1).optional(),
})

export const policyParamsSchema = z.object({ id: z.string().min(1) })

const mutationsOps = standard.zod(
    registryMutationOperationSchema,
    'registryMutationOperation'
)
const tagsOps = standard.zod(registryMutationTagsSchema, 'registryMutationTags')
const manifestsOps = standard.zod(
    registryMutationManifestsSchema,
    'registryMutationManifests'
)
const manifestDocOps = standard.zod(
    registryMutationManifestDocumentSchema,
    'registryMutationManifestDocument'
)
const policyOps = standard.zod(
    registryMutationTagPolicySchema,
    'registryMutationTagPolicy'
)

export const registryMutationsListTagsContract = tagsOps
    .list()
    .path('/registry-mutations/tags')
    .input((b) => b.query(listTagsQuerySchema))
    .output(registryMutationTagsSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

export const registryMutationsListManifestsContract = manifestsOps
    .list()
    .path('/registry-mutations/manifests')
    .input((b) => b.query(listManifestsQuerySchema))
    .output(registryMutationManifestsSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

export const registryMutationsGetManifestContract = manifestDocOps
    .list()
    .path('/registry-mutations/manifest')
    .input((b) => b.query(getManifestQuerySchema))
    .output(registryMutationManifestDocumentSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

export const registryMutationsDeleteTagContract = mutationsOps
    .create()
    .path('/registry-mutations/delete-tag')
    .input((b) => b.body(deleteTagBodySchema))
    .output(registryMutationOperationSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

export const registryMutationsDeleteManifestContract = mutationsOps
    .create()
    .path('/registry-mutations/delete-manifest')
    .input((b) => b.body(deleteManifestBodySchema))
    .output(registryMutationOperationSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

export const registryMutationsRetagContract = mutationsOps
    .create()
    .path('/registry-mutations/retag')
    .input((b) => b.body(retagBodySchema))
    .output(registryMutationOperationSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

export const registryMutationsCopyContract = mutationsOps
    .create()
    .path('/registry-mutations/copy')
    .input((b) => b.body(copyBodySchema))
    .output(registryMutationOperationSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

export const registryMutationsListOperationsContract = mutationsOps
    .list()
    .path('/registry-mutations/operations')
    .input((b) => b.query(listOperationsQuerySchema))
    .output(
        z.object({
            operations: z.array(registryMutationOperationSchema),
            limit: z.number().int().min(1).max(100),
        })
    )
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

export const registryMutationsGetOperationContract = mutationsOps
    .read()
    .input((b) =>
        b.params(
            (p) => p`/registry-mutations/operations/${p('id', z.string())}`
        )
    )
    .output(registryMutationOperationSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

export const registryMutationsListPoliciesContract = policyOps
    .list()
    .path('/registry-mutations/policies')
    .input((b) => b.query(listPoliciesQuerySchema))
    .output(z.object({ policies: z.array(registryMutationTagPolicySchema) }))
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

export const registryMutationsCreatePolicyContract = policyOps
    .create()
    .path('/registry-mutations/policies')
    .input((b) => b.body(registryMutationTagPolicyCreateSchema))
    .output(registryMutationTagPolicySchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

export const registryMutationsUpdatePolicyContract = policyOps
    .update()
    .input((b) =>
        b
            .params(
                (p) => p`/registry-mutations/policies/${p('id', z.string())}`
            )
            .body(registryMutationTagPolicyUpdateSchema)
    )
    .output(registryMutationTagPolicySchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

export const registryMutationsDeletePolicyContract = policyOps
    .delete()
    .input((b) =>
        b.params((p) => p`/registry-mutations/policies/${p('id', z.string())}`)
    )
    .output(z.object({ success: z.boolean() }))
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

export const registryMutationsContract = {
    listTags: registryMutationsListTagsContract,
    listManifests: registryMutationsListManifestsContract,
    getManifest: registryMutationsGetManifestContract,
    deleteTag: registryMutationsDeleteTagContract,
    deleteManifest: registryMutationsDeleteManifestContract,
    retag: registryMutationsRetagContract,
    copy: registryMutationsCopyContract,
    listOperations: registryMutationsListOperationsContract,
    getOperation: registryMutationsGetOperationContract,
    listPolicies: registryMutationsListPoliciesContract,
    createPolicy: registryMutationsCreatePolicyContract,
    updatePolicy: registryMutationsUpdatePolicyContract,
    deletePolicy: registryMutationsDeletePolicyContract,
} as const

export type RegistryMutationsContract = typeof registryMutationsContract
