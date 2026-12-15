import z from 'zod/v4'

import { standard, standardDomainErrorContracts } from '@deployer/orpc-utils'

/** One workload credential projection entry: hash + claims metadata, never the token plaintext. */
export const workloadCredentialProjectionSchema = z.object({
    credentialId: z.string().min(1),
    tokenHash: z.string().regex(/^[0-9a-f]{64}$/),
    organizationId: z.string().min(1),
    projectId: z.string().min(1),
    workloadId: z.string().min(1),
    serviceId: z.string().min(1),
    deploymentId: z.string().min(1),
    environment: z.string(),
    nodeId: z.string().min(1),
    scopes: z.array(z.string().min(1)),
    status: z.enum(['active', 'retiring', 'revoked']),
    generation: z.number().int().positive(),
    issuedAt: z.number().int().nonnegative(),
    expiresAt: z.number().int().nonnegative(),
    rotatedFrom: z.string().min(1).nullable(),
    overlapExpiresAt: z.number().int().nonnegative().nullable(),
    revokedAt: z.number().int().nonnegative().nullable(),
})

export type WorkloadCredentialProjectionInput = z.infer<
    typeof workloadCredentialProjectionSchema
>

export const workloadCredentialSyncInputSchema = z.object({
    nodeId: z.string().min(1),
    syncedAt: z.number().int().nonnegative(),
    credentials: z.array(workloadCredentialProjectionSchema).max(5_000),
})

export type WorkloadCredentialSyncInput = z.infer<
    typeof workloadCredentialSyncInputSchema
>

export const workloadCredentialSyncOutputSchema = z.object({
    nodeId: z.string().min(1),
    syncedAt: z.number().int().nonnegative(),
    synced: z.number().int().nonnegative(),
})

export type WorkloadCredentialSyncOutput = z.infer<
    typeof workloadCredentialSyncOutputSchema
>

const ops = standard.zod(
    workloadCredentialSyncOutputSchema,
    'workloadCredentialSync'
)

/**
 * Push a node's full workload credential projection snapshot into its local
 * agent. Local admin door only: never added to SERVICE_DOOR_PROCEDURES, and
 * guarded by `requireNodeDoor` so the network/peer doors refuse it.
 */
export const workloadCredentialSyncContract = ops
    .create()
    .path('/credentials')
    .input((b) => b.body(workloadCredentialSyncInputSchema))
    .output(workloadCredentialSyncOutputSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()
