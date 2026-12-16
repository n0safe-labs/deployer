import z from 'zod/v4'

import { standard, standardDomainErrorContracts } from '@deployer/orpc-utils'

/**
 * G05 multi-node workload credential lifecycle wire shapes.
 *
 * Additive companion to `workload-credentials.ts` (which stays untouched for
 * the existing sync endpoint). Projections still carry only the token hash
 * and claims metadata — never plaintext.
 */
export const workloadCredentialTargetNodeSchema = z.string().min(1).max(200)

export const workloadCredentialLifecycleProjectionSchema = z.object({
    credentialId: z.string().min(1),
    tokenHash: z.string().regex(/^[0-9a-f]{64}$/),
    organizationId: z.string().min(1),
    projectId: z.string().min(1),
    workloadId: z.string().min(1),
    serviceId: z.string().min(1),
    deploymentId: z.string().min(1),
    environment: z.string(),
    environmentId: z.uuid().nullable(),
    nodeId: z.string().min(1),
    targetNodeIds: z.array(workloadCredentialTargetNodeSchema).min(1),
    scopes: z.array(z.string().min(1)),
    status: z.enum(['active', 'retiring', 'revoked']),
    generation: z.number().int().positive(),
    issuedAt: z.number().int().nonnegative(),
    expiresAt: z.number().int().nonnegative(),
    rotatedFrom: z.string().min(1).nullable(),
    overlapExpiresAt: z.number().int().nonnegative().nullable(),
    revokedAt: z.number().int().nonnegative().nullable(),
    renewedAt: z.number().int().nonnegative().nullable(),
    rotationReason: z.string().nullable(),
    revokedBy: z.string().nullable(),
    revokeReason: z.string().nullable(),
    auditRequestId: z.string().nullable(),
})

export type WorkloadCredentialLifecycleProjectionInput = z.infer<
    typeof workloadCredentialLifecycleProjectionSchema
>

export const workloadCredentialLifecycleEventSchema = z.object({
    id: z.string().min(1),
    credentialId: z.string().min(1),
    organizationId: z.string().min(1),
    nodeId: z.string().min(1).nullable(),
    eventType: z.enum([
        'issued',
        'rotated',
        'renewed',
        'revoked',
        'synced',
        'sync_failed',
    ]),
    actor: z.string().nullable(),
    reason: z.string().nullable(),
    generation: z.number().int().positive(),
    metadata: z.record(z.string(), z.unknown()).nullable(),
    auditRequestId: z.string().nullable(),
    occurredAt: z.iso.datetime(),
})

export const workloadCredentialLifecycleSnapshotInputSchema = z.object({
    nodeId: z.string().min(1),
    syncedAt: z.number().int().nonnegative(),
    credentials: z
        .array(workloadCredentialLifecycleProjectionSchema)
        .max(5_000),
})

export type WorkloadCredentialLifecycleSnapshotInput = z.infer<
    typeof workloadCredentialLifecycleSnapshotInputSchema
>

export const workloadCredentialLifecycleSnapshotOutputSchema = z.object({
    nodeId: z.string().min(1),
    syncedAt: z.number().int().nonnegative(),
    synced: z.number().int().nonnegative(),
})

const ops = standard.zod(
    workloadCredentialLifecycleSnapshotOutputSchema,
    'workloadCredentialLifecycleSnapshot'
)

/**
 * Local admin-door multi-node snapshot endpoint. Registered by the primary
 * integration snippet in `runtime.module.ts`; guarded by `requireNodeDoor`.
 */
export const workloadCredentialLifecycleSyncContract = ops
    .create()
    .path('/credentials/lifecycle')
    .input((b) => b.body(workloadCredentialLifecycleSnapshotInputSchema))
    .output(workloadCredentialLifecycleSnapshotOutputSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()
