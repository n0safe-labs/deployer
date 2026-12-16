import { oc } from '@orpc/contract'
import z from 'zod/v4'

import { standard, standardDomainErrorContracts } from '@deployer/orpc-utils'

/**
 * Operator workload credential lifecycle API.
 *
 * Responses never contain token plaintext; `tokenHashPrefix` is a clipped
 * 12-hex fingerprint for correlation only. Every mutation is tenant-scoped to
 * the caller's organization and requires a platform administrator role in the
 * controller.
 */
export const runtimeAppWorkloadCredentialStatusSchema = z.enum([
    'active',
    'retiring',
    'revoked',
])
export type RuntimeAppWorkloadCredentialStatus = z.output<
    typeof runtimeAppWorkloadCredentialStatusSchema
>

export const runtimeAppWorkloadCredentialSchema = z.object({
    credentialId: z.string().min(1),
    organizationId: z.string().min(1),
    projectId: z.string().min(1),
    workloadId: z.string().min(1),
    serviceId: z.string().min(1),
    deploymentId: z.string().min(1),
    environment: z.string(),
    nodeId: z.string().min(1),
    targetNodeIds: z.array(z.string().min(1)).min(1),
    scopes: z.array(z.string().min(1)),
    status: runtimeAppWorkloadCredentialStatusSchema,
    generation: z.number().int().positive(),
    tokenHashPrefix: z.string().regex(/^[0-9a-f]{12}$/),
    issuedAt: z.iso.datetime(),
    expiresAt: z.iso.datetime(),
    rotatedFrom: z.string().min(1).nullable(),
    overlapExpiresAt: z.iso.datetime().nullable(),
    revokedAt: z.iso.datetime().nullable(),
    renewedAt: z.iso.datetime().nullable(),
    rotationReason: z.string().nullable(),
    revokedBy: z.string().nullable(),
    revokeReason: z.string().nullable(),
    auditRequestId: z.string().nullable(),
})
export type RuntimeAppWorkloadCredential = z.output<
    typeof runtimeAppWorkloadCredentialSchema
>

export const runtimeAppWorkloadCredentialEventTypeSchema = z.enum([
    'issued',
    'rotated',
    'renewed',
    'revoked',
    'synced',
    'sync_failed',
])

export const runtimeAppWorkloadCredentialEventSchema = z.object({
    id: z.string().min(1),
    credentialId: z.string().min(1),
    organizationId: z.string().min(1),
    nodeId: z.string().min(1).nullable(),
    eventType: runtimeAppWorkloadCredentialEventTypeSchema,
    actor: z.string().nullable(),
    reason: z.string().nullable(),
    generation: z.number().int().positive(),
    metadata: z.record(z.string(), z.unknown()).nullable(),
    auditRequestId: z.string().nullable(),
    occurredAt: z.iso.datetime(),
})
export type RuntimeAppWorkloadCredentialEvent = z.output<
    typeof runtimeAppWorkloadCredentialEventSchema
>

export const runtimeAppWorkloadCredentialNodeSyncSchema = z.object({
    id: z.string().min(1),
    credentialId: z.string().min(1),
    organizationId: z.string().min(1),
    nodeId: z.string().min(1),
    targetNodeId: z.string().min(1),
    status: z.enum(['synced', 'failed', 'pending']),
    generation: z.number().int().positive(),
    syncedAt: z.iso.datetime().nullable(),
    error: z.string().nullable(),
    attempt: z.number().int().positive(),
    createdAt: z.iso.datetime(),
    updatedAt: z.iso.datetime(),
})
export type RuntimeAppWorkloadCredentialNodeSync = z.output<
    typeof runtimeAppWorkloadCredentialNodeSyncSchema
>

export const runtimeAppWorkloadCredentialListQuerySchema = z.object({
    projectId: z.string().min(1).optional(),
    deploymentId: z.string().min(1).optional(),
    serviceId: z.string().min(1).optional(),
    workloadId: z.string().min(1).optional(),
    status: runtimeAppWorkloadCredentialStatusSchema.optional(),
    limit: z.coerce.number().int().min(1).max(200).default(100),
})
export type RuntimeAppWorkloadCredentialListQuery = z.output<
    typeof runtimeAppWorkloadCredentialListQuerySchema
>

export const runtimeAppWorkloadCredentialListSchema = z.object({
    credentials: z.array(runtimeAppWorkloadCredentialSchema),
})
export type RuntimeAppWorkloadCredentialList = z.output<
    typeof runtimeAppWorkloadCredentialListSchema
>

export const runtimeAppWorkloadCredentialInspectSchema = z.object({
    credential: runtimeAppWorkloadCredentialSchema,
    events: z.array(runtimeAppWorkloadCredentialEventSchema),
    nodeSyncs: z.array(runtimeAppWorkloadCredentialNodeSyncSchema),
})
export type RuntimeAppWorkloadCredentialInspect = z.output<
    typeof runtimeAppWorkloadCredentialInspectSchema
>

export const runtimeAppWorkloadCredentialRotateInputSchema = z.object({
    reason: z.string().trim().min(1).max(500).optional(),
    overlapSeconds: z
        .number()
        .int()
        .min(0)
        .max(72 * 60 * 60)
        .optional(),
    targetNodeIds: z.array(z.string().min(1)).min(1).max(64).optional(),
    requestId: z.string().min(1).max(200).optional(),
})
export type RuntimeAppWorkloadCredentialRotateInput = z.output<
    typeof runtimeAppWorkloadCredentialRotateInputSchema
>

export const runtimeAppWorkloadCredentialRevokeInputSchema = z.object({
    reason: z.string().trim().min(1).max(500),
    requestId: z.string().min(1).max(200).optional(),
})
export type RuntimeAppWorkloadCredentialRevokeInput = z.output<
    typeof runtimeAppWorkloadCredentialRevokeInputSchema
>

export const runtimeAppWorkloadCredentialMutationResultSchema = z.object({
    credential: runtimeAppWorkloadCredentialSchema,
    nodeSyncs: z.array(runtimeAppWorkloadCredentialNodeSyncSchema),
})
export type RuntimeAppWorkloadCredentialMutationResult = z.output<
    typeof runtimeAppWorkloadCredentialMutationResultSchema
>

const listOps = standard.zod(
    runtimeAppWorkloadCredentialListSchema,
    'runtimeAppWorkloadCredentialList'
)
const inspectOps = standard.zod(
    runtimeAppWorkloadCredentialInspectSchema,
    'runtimeAppWorkloadCredentialInspect'
)
const rotateOps = standard.zod(
    runtimeAppWorkloadCredentialMutationResultSchema,
    'runtimeAppWorkloadCredentialRotate'
)
const revokeOps = standard.zod(
    runtimeAppWorkloadCredentialMutationResultSchema,
    'runtimeAppWorkloadCredentialRevoke'
)

export const runtimeAppWorkloadCredentialsListContract = listOps
    .list()
    .path('/runtime-app/workload-credentials')
    .input((b) => b.query(runtimeAppWorkloadCredentialListQuerySchema))
    .output(runtimeAppWorkloadCredentialListSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

export const runtimeAppWorkloadCredentialsInspectContract = inspectOps
    .read({ idFieldName: 'credentialId' })
    .path('/runtime-app/workload-credentials/{credentialId}')
    .input((b) =>
        b.params(z.object({ credentialId: z.string().min(1).max(200) }))
    )
    .output(runtimeAppWorkloadCredentialInspectSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

export const runtimeAppWorkloadCredentialsRotateContract = rotateOps
    .create()
    .path('/runtime-app/workload-credentials/{credentialId}/rotate')
    .input((b) =>
        b
            .params(z.object({ credentialId: z.string().min(1).max(200) }))
            .body(runtimeAppWorkloadCredentialRotateInputSchema)
    )
    .output(runtimeAppWorkloadCredentialMutationResultSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

export const runtimeAppWorkloadCredentialsRevokeContract = revokeOps
    .create()
    .path('/runtime-app/workload-credentials/{credentialId}/revoke')
    .input((b) =>
        b
            .params(z.object({ credentialId: z.string().min(1).max(200) }))
            .body(runtimeAppWorkloadCredentialRevokeInputSchema)
    )
    .output(runtimeAppWorkloadCredentialMutationResultSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

export const runtimeAppWorkloadCredentialsContract = oc.router({
    list: runtimeAppWorkloadCredentialsListContract,
    inspect: runtimeAppWorkloadCredentialsInspectContract,
    rotate: runtimeAppWorkloadCredentialsRotateContract,
    revoke: runtimeAppWorkloadCredentialsRevokeContract,
})

export type RuntimeAppWorkloadCredentialsContract =
    typeof runtimeAppWorkloadCredentialsContract
