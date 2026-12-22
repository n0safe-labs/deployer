import z from 'zod/v4'

/**
 * I06 F1 — cluster setup spec revisions, signed one-time join codes and join
 * preview.
 *
 * These procedures are platform-scoped: there is no tenant organization on the
 * rows and no input carries an actor or tenant. Mutations are gated by the
 * operator role in the fleet controller; reads need the cluster read
 * capability. A signed join code has the exact v1 token format:
 *
 * `v1.<base64url(JSON.stringify(payload))>.<base64url(ed25519 signature)>`
 *
 * where the signature covers the UTF-8 bytes of `v1.<payloadB64Url>` and the
 * payload carries the Ed25519 public JWK for preview verification. A join code
 * can be previewed (never consumed) or redeemed once; the server persists only
 * its SHA-256 token hash, never the raw code.
 */

export const CLUSTER_SETUP_MANUAL_PATH =
    'docs/feature-wave/I06-integration.md#setup-v2-signed-join-codes'
export const CLUSTER_SETUP_DEFAULT_JOIN_CODE_TTL_MS = 900_000
export const CLUSTER_SETUP_MAX_JOIN_CODE_TTL_MS = 3_600_000

export const clusterDatabaseModeSchema = z.enum([
    'managed',
    'external',
    'unknown',
])
export type ClusterDatabaseMode = z.output<typeof clusterDatabaseModeSchema>

export const clusterJoinRoleCapSchema = z.enum(['worker', 'manager'])
export type ClusterJoinRoleCap = z.output<typeof clusterJoinRoleCapSchema>

export const clusterJoinCapabilityStatusSchema = z.enum([
    'issued',
    'used',
    'revoked',
    'expired',
])
export type ClusterJoinCapabilityStatus = z.output<
    typeof clusterJoinCapabilityStatusSchema
>

export const clusterRolePolicySchema = z.object({
    allowManagerJoins: z.boolean(),
})
export type ClusterRolePolicy = z.output<typeof clusterRolePolicySchema>

export const clusterSpecSchema = z.object({
    clusterId: z.string().min(1),
    name: z.string().min(1),
    founderAddrs: z.array(z.string()).min(1),
    databaseMode: clusterDatabaseModeSchema,
    dashboardEnabled: z.boolean(),
    rolePolicy: clusterRolePolicySchema,
})
export type ClusterSpec = z.output<typeof clusterSpecSchema>

export const clusterSpecRevisionSchema = z.object({
    clusterId: z.string().min(1),
    revision: z.number().int().positive(),
    spec: clusterSpecSchema,
    specHash: z.string().min(1),
    signedAt: z.string().min(1),
    signature: z.string().min(1),
})
export type ClusterSpecRevision = z.output<typeof clusterSpecRevisionSchema>

export const signedJoinCodePayloadSchema = z.strictObject({
    v: z.literal(1),
    kind: z.literal('deployer.join'),
    clusterId: z.string().min(1),
    clusterName: z.string().min(1),
    specRevision: z.number().int().positive(),
    founderAddrs: z.array(z.string()).min(1),
    roleCap: clusterJoinRoleCapSchema,
    jti: z.string().min(1),
    issuedAt: z.string().min(1),
    expiresAt: z.string().min(1),
    databaseMode: clusterDatabaseModeSchema,
    dashboardEnabled: z.boolean(),
    publicKeyJwk: z.record(z.string(), z.unknown()),
})
export type SignedJoinCodePayload = z.output<typeof signedJoinCodePayloadSchema>

export const joinCodePreviewSchema = z.object({
    valid: z.boolean(),
    reasonCode: z.string().nullable(),
    preview: z
        .object({
            clusterId: z.string().min(1),
            clusterName: z.string().min(1),
            specRevision: z.number().int().positive(),
            founderAddrs: z.array(z.string()),
            roleCap: clusterJoinRoleCapSchema,
            expiresAt: z.string().min(1),
            databaseMode: clusterDatabaseModeSchema,
            dashboardEnabled: z.boolean(),
        })
        .nullable(),
})
export type JoinCodePreview = z.output<typeof joinCodePreviewSchema>

export const getSpecQuerySchema = z.object({
    clusterId: z.string().trim().min(1).optional(),
})
export type GetSpecQuery = z.output<typeof getSpecQuerySchema>

export const reviseSpecInputSchema = z
    .object({
        clusterId: z.string().trim().min(1).optional(),
        expectedRevision: z.number().int().positive().optional(),
        name: z.string().trim().min(1),
        founderAddrs: z.array(z.string().trim().min(1)).min(1),
        databaseMode: clusterDatabaseModeSchema,
        dashboardEnabled: z.boolean(),
        rolePolicy: clusterRolePolicySchema,
    })
    .strict()
export type ReviseSpecInput = z.output<typeof reviseSpecInputSchema>

export const listRevisionsQuerySchema = z.object({
    clusterId: z.string().trim().min(1).optional(),
    limit: z.coerce.number().int().min(1).max(200).optional(),
})
export type ListRevisionsQuery = z.output<typeof listRevisionsQuerySchema>

export const issueJoinCodeInputSchema = z
    .object({
        roleCap: clusterJoinRoleCapSchema,
        ttlMs: z
            .number()
            .int()
            .positive()
            .max(CLUSTER_SETUP_MAX_JOIN_CODE_TTL_MS)
            .optional(),
        clusterId: z.string().trim().min(1).optional(),
    })
    .strict()
export type IssueJoinCodeInput = z.output<typeof issueJoinCodeInputSchema>

export const issuedJoinCodeSchema = z.object({
    code: z.string().min(1),
    jti: z.string().min(1),
    clusterId: z.string().min(1),
    specRevision: z.number().int().positive(),
    roleCap: clusterJoinRoleCapSchema,
    expiresAt: z.string().min(1),
})
export type IssuedJoinCode = z.output<typeof issuedJoinCodeSchema>

export const previewJoinCodeInputSchema = z
    .object({
        code: z.string().min(1),
    })
    .strict()
export type PreviewJoinCodeInput = z.output<typeof previewJoinCodeInputSchema>

export const redeemJoinCodeInputSchema = z
    .object({
        code: z.string().min(1),
        nodeId: z.string().trim().min(1),
    })
    .strict()
export type RedeemJoinCodeInput = z.output<typeof redeemJoinCodeInputSchema>

export const redeemJoinCodeResultSchema = z.object({
    clusterId: z.string().min(1),
    specRevision: z.number().int().positive(),
    roleCap: clusterJoinRoleCapSchema,
    spec: clusterSpecSchema,
})
export type RedeemJoinCodeResult = z.output<typeof redeemJoinCodeResultSchema>

export const revokeJoinCodeInputSchema = z
    .object({
        jti: z.string().min(1),
    })
    .strict()
export type RevokeJoinCodeInput = z.output<typeof revokeJoinCodeInputSchema>

export const joinCodeCapabilitySummarySchema = z.object({
    jti: z.string().min(1),
    clusterId: z.string().min(1),
    specRevision: z.number().int().positive(),
    roleCap: clusterJoinRoleCapSchema,
    status: clusterJoinCapabilityStatusSchema,
    expiresAt: z.string().min(1),
    usedAt: z.string().nullable(),
    usedByNodeId: z.string().nullable(),
    issuedBy: z.string().min(1),
    createdAt: z.string().min(1),
})
export type JoinCodeCapabilitySummary = z.output<
    typeof joinCodeCapabilitySummarySchema
>

export const CLUSTER_SETUP_REFUSED_CODE = 'CLUSTER_SETUP_REFUSED'
export const CLUSTER_SETUP_REFUSED_STATUS = 424

export const clusterSetupRefusedPayloadSchema = z.object({
    code: z.string().min(1),
    dependency: z.string().min(1),
    reason: z.string().min(1),
    manualPath: z.string().min(1),
})
export type ClusterSetupRefusedPayload = z.infer<
    typeof clusterSetupRefusedPayloadSchema
>

export const CLUSTER_SETUP_CONFLICT_CODE = 'CLUSTER_SETUP_CONFLICT'
export const CLUSTER_SETUP_CONFLICT_STATUS = 409

export const clusterSetupConflictPayloadSchema = z.object({
    code: z.string().min(1),
    reason: z.string().min(1),
    currentRevision: z.number().int().positive().nullable().optional(),
})
export type ClusterSetupConflictPayload = z.infer<
    typeof clusterSetupConflictPayloadSchema
>
