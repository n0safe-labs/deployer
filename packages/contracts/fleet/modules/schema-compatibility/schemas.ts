import z from 'zod/v4'

/**
 * I06 Feature 3 — migration compatibility, N-1 version skew, schema-version
 * writers and consensus, and join/readiness/upgrade refusals.
 *
 * A missing cluster migration state or an unparseable schema/migration version
 * is never reported as healthy: the API returns a typed refusal or an explicit
 * `available: false` matrix/status result.
 */

export const SCHEMA_COMPATIBILITY_MANUAL_PATH =
    'docs/feature-wave/I06-integration.md#migration-compatibility'

export const SCHEMA_BEHIND = 'SCHEMA_BEHIND' as const
export const SCHEMA_AHEAD = 'SCHEMA_AHEAD' as const
export const SCHEMA_INCOMPATIBLE = 'SCHEMA_INCOMPATIBLE' as const
export const SCHEMA_STATE_UNKNOWN = 'SCHEMA_STATE_UNKNOWN' as const

export const schemaCompatibilityRefusalCodeSchema = z.enum([
    SCHEMA_BEHIND,
    SCHEMA_AHEAD,
    SCHEMA_INCOMPATIBLE,
    SCHEMA_STATE_UNKNOWN,
])
export type SchemaCompatibilityRefusalCode = z.output<
    typeof schemaCompatibilityRefusalCodeSchema
>

export const schemaCompatibilityReportInputSchema = z
    .object({
        nodeId: z.string().trim().min(1).max(200),
        schemaVersion: z.string().trim().min(1).max(200),
        appliedMigrations: z.array(z.string().trim().min(1).max(300)).max(2000),
        appVersion: z.string().trim().min(1).max(100),
    })
    .strict()
export type SchemaCompatibilityReportInput = z.output<
    typeof schemaCompatibilityReportInputSchema
>

export const schemaCompatibilityNodeVersionSchema = z.object({
    nodeId: z.string().min(1),
    schemaVersion: z.string().min(1),
    appliedMigrations: z.array(z.string()),
    appVersion: z.string().min(1),
    lastVerification: z.string(),
    createdAt: z.string(),
    updatedAt: z.string(),
})
export type SchemaCompatibilityNodeVersion = z.output<
    typeof schemaCompatibilityNodeVersionSchema
>

export const schemaCompatibilityConsensusInputSchema = z
    .object({
        activeNodeIds: z.array(z.string().trim().min(1).max(200)).min(1),
        requiredAppVersion: z.string().trim().min(1).max(100).optional(),
    })
    .strict()
export type SchemaCompatibilityConsensusInput = z.output<
    typeof schemaCompatibilityConsensusInputSchema
>

export const schemaCompatibilityConsensusStateSchema = z.object({
    clusterSchemaVersion: z.string().min(1),
    requiredAppVersion: z.string().min(1),
    consensusNodeIds: z.array(z.string()),
    recordVersion: z.number().int().positive(),
    lastConsensusAt: z.string(),
    updatedAt: z.string(),
})
export type SchemaCompatibilityConsensusState = z.output<
    typeof schemaCompatibilityConsensusStateSchema
>

export const schemaCompatibilityJoinInputSchema = z
    .object({
        nodeId: z.string().trim().min(1).max(200),
        localSchemaVersion: z.string().trim().min(1).max(200),
        appVersion: z.string().trim().min(1).max(100),
        allowNMinusOne: z.boolean().optional(),
        previousSchemaVersion: z
            .string()
            .trim()
            .min(1)
            .max(200)
            .nullable()
            .optional(),
    })
    .strict()
export type SchemaCompatibilityJoinInput = z.output<
    typeof schemaCompatibilityJoinInputSchema
>

export const schemaCompatibilityVerdictSchema = z.object({
    compatible: z.literal(true),
})
export type SchemaCompatibilityVerdict = z.output<
    typeof schemaCompatibilityVerdictSchema
>

export const schemaCompatibilityReadinessInputSchema = z
    .object({
        nodeId: z.string().trim().min(1).max(200),
        allowNMinusOne: z.boolean().optional(),
        previousSchemaVersion: z
            .string()
            .trim()
            .min(1)
            .max(200)
            .nullable()
            .optional(),
    })
    .strict()
export type SchemaCompatibilityReadinessInput = z.output<
    typeof schemaCompatibilityReadinessInputSchema
>

export const schemaCompatibilityReadinessResultSchema = z.object({
    ready: z.literal(true),
    schemaVersion: z.string().min(1),
    clusterSchemaVersion: z.string().min(1),
})
export type SchemaCompatibilityReadinessResult = z.output<
    typeof schemaCompatibilityReadinessResultSchema
>

export const schemaCompatibilityUpgradeInputSchema = z
    .object({
        currentVersion: z.string().trim().min(1).max(100),
        targetVersion: z.string().trim().min(1).max(100),
        currentSchemaVersion: z.string().trim().min(1).max(200),
        targetSchemaVersion: z.string().trim().min(1).max(200),
        appVersion: z.string().trim().min(1).max(100).optional(),
        requiredAppVersion: z.string().trim().min(1).max(100).optional(),
    })
    .strict()
export type SchemaCompatibilityUpgradeInput = z.output<
    typeof schemaCompatibilityUpgradeInputSchema
>

export const schemaCompatibilityMatrixQuerySchema = z.object({
    previousSchemaVersion: z.string().trim().min(1).max(200).optional(),
    allowNMinusOne: z.boolean().optional(),
})
export type SchemaCompatibilityMatrixQuery = z.output<
    typeof schemaCompatibilityMatrixQuerySchema
>

export const schemaCompatibilityMatrixRowStatusSchema = z.enum([
    'compatible',
    'SCHEMA_BEHIND',
    'SCHEMA_AHEAD',
    'unknown',
])
export type SchemaCompatibilityMatrixRowStatus = z.output<
    typeof schemaCompatibilityMatrixRowStatusSchema
>

export const schemaCompatibilityMatrixRowSchema = z.object({
    nodeId: z.string().min(1),
    schemaVersion: z.string().min(1),
    appVersion: z.string().min(1),
    status: schemaCompatibilityMatrixRowStatusSchema,
    code: schemaCompatibilityRefusalCodeSchema.optional(),
    reason: z.string().optional(),
})
export type SchemaCompatibilityMatrixRow = z.output<
    typeof schemaCompatibilityMatrixRowSchema
>

export const schemaCompatibilityUnavailableSchema = z.object({
    available: z.literal(false),
    reason: z.string().min(1),
    dependency: z.string().min(1),
    manualPath: z.string().min(1),
})
export type SchemaCompatibilityUnavailable = z.output<
    typeof schemaCompatibilityUnavailableSchema
>

export const schemaCompatibilityMatrixAvailableSchema = z.object({
    available: z.literal(true),
    clusterSchemaVersion: z.string().min(1),
    requiredAppVersion: z.string().min(1),
    nMinusOne: z.object({
        allowed: z.boolean(),
        previousSchemaVersion: z.string().nullable(),
    }),
    rows: z.array(schemaCompatibilityMatrixRowSchema),
})
export type SchemaCompatibilityMatrixAvailable = z.output<
    typeof schemaCompatibilityMatrixAvailableSchema
>

export const schemaCompatibilityMatrixResultSchema = z.discriminatedUnion(
    'available',
    [
        schemaCompatibilityMatrixAvailableSchema,
        schemaCompatibilityUnavailableSchema,
    ]
)
export type SchemaCompatibilityMatrixResult = z.output<
    typeof schemaCompatibilityMatrixResultSchema
>

export const schemaCompatibilityStatusResultSchema = z.discriminatedUnion(
    'available',
    [
        schemaCompatibilityMatrixAvailableSchema.extend({
            consensusNodeIds: z.array(z.string()),
            recordVersion: z.number().int().positive(),
            lastConsensusAt: z.string(),
        }),
        schemaCompatibilityUnavailableSchema,
    ]
)
export type SchemaCompatibilityStatusResult = z.output<
    typeof schemaCompatibilityStatusResultSchema
>

export const SCHEMA_COMPATIBILITY_REFUSED_CODE =
    'SCHEMA_COMPATIBILITY_REFUSED' as const
export const SCHEMA_COMPATIBILITY_REFUSED_STATUS = 409 as const

export const schemaCompatibilityRefusedPayloadSchema = z.object({
    code: schemaCompatibilityRefusalCodeSchema,
    reason: z.string().min(1),
    dependency: z.string().min(1).optional(),
    manualPath: z.string().min(1).optional(),
})
export type SchemaCompatibilityRefusedPayload = z.output<
    typeof schemaCompatibilityRefusedPayloadSchema
>
