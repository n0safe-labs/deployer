import z from 'zod/v4'

import { managedDatabaseStatusSchema } from '@deployer/contracts-entities'

/**
 * The managed-database lifecycle ledger (C08): resize, engine upgrade, backup,
 * restore, credential rotation and delete.
 *
 * Every action records an operation row BEFORE its side effect and closes it
 * after the provider answered. The row is what a screen reads back: the kind,
 * the actor, the attempt, a machine-readable `errorCode`, a safe sentence and
 * the result. It never carries a credential, a command output or a token.
 *
 * Refusal codes are coarse on purpose: a screen turns one into a sentence, and
 * a caller that needs the exact reason reads the typed error the procedure
 * failed with. `database_name` is a snapshot so a deleted database stays
 * readable in the history.
 */
export const databaseOperationKindSchema = z.enum([
    'create',
    'resize',
    'upgrade_engine',
    'backup',
    'restore',
    'rotate_credentials',
    'delete',
    'drill',
    'import',
])
export type DatabaseOperationKind = z.output<typeof databaseOperationKindSchema>

export const databaseOperationStatusSchema = z.enum([
    'pending',
    'running',
    'succeeded',
    'failed',
    'refused',
])
export type DatabaseOperationStatus = z.output<
    typeof databaseOperationStatusSchema
>

export const databaseOperationErrorCodeSchema = z.enum([
    'provider_unavailable',
    'engine_unsupported',
    'engine_upgrade_requires_restore',
    'dependent_branches',
    'confirmation_required',
    'confirmation_invalid',
    'confirmation_expired',
    'resize_out_of_bounds',
    'backup_missing',
    'backup_not_restorable',
    'backup_failed',
    'restore_unsupported',
    'database_not_ready',
    'credential_rotation_failed',
    'operation_in_progress',
    'backup_destination_not_configured',
    'operation_interrupted',
    'import_failed',
])
export type DatabaseOperationErrorCode = z.output<
    typeof databaseOperationErrorCodeSchema
>

export const databaseOperationSchema = z.object({
    id: z.uuid(),
    /** Null once the database the operation describes was deleted. */
    databaseId: z.uuid().nullable(),
    /** A snapshot; readable after the database row is gone. */
    databaseName: z.string().min(1),
    kind: databaseOperationKindSchema,
    status: databaseOperationStatusSchema,
    /** Who asked; null for a system actor (provisioning). */
    actor: z.string().nullable(),
    attempt: z.number().int().nonnegative(),
    params: z.record(z.string(), z.unknown()).nullable(),
    result: z.record(z.string(), z.unknown()).nullable(),
    errorCode: databaseOperationErrorCodeSchema.nullable(),
    /** A safe sentence; never a password or command output. */
    error: z.string().nullable(),
    /** Durable claim/reaper state: pending|running|succeeded|failed|refused|interrupted. */
    state: z.string().optional(),
    leaseOwner: z.string().nullable().optional(),
    leaseExpiresAt: z.date().nullable().optional(),
    heartbeatAt: z.date().nullable().optional(),
    interruptedAt: z.date().nullable().optional(),
    startedAt: z.date().nullable(),
    finishedAt: z.date().nullable(),
    createdAt: z.date(),
})
export type DatabaseOperation = z.output<typeof databaseOperationSchema>

export const databaseOperationListSchema = z.object({
    data: z.array(databaseOperationSchema),
})
export type DatabaseOperationList = z.output<typeof databaseOperationListSchema>

export const databaseResizeInputSchema = z.object({
    /** 100 millicores (0.1 CPU) .. 8 CPUs. */
    cpuMillicores: z.number().int().min(100).max(8_000),
    /** 128 MiB .. 64 GiB. */
    memoryMb: z.number().int().min(128).max(65_536),
})
export type DatabaseResizeInput = z.input<typeof databaseResizeInputSchema>

export const databaseUpgradeEngineInputSchema = z.object({
    /** The full image reference of the SAME engine and major version. */
    image: z.string().min(3).max(200),
})
export type DatabaseUpgradeEngineInput = z.input<
    typeof databaseUpgradeEngineInputSchema
>

export const databaseRestoreInputSchema = z.object({
    executionId: z.uuid(),
    /** A restore overwrites the live schema; the caller must say so. */
    confirm: z.literal(true),
})
export type DatabaseRestoreInput = z.input<typeof databaseRestoreInputSchema>

export const databaseDeleteInputSchema = z.object({
    /** The one-shot token from `deletePlan`; stored only as its SHA-256. */
    confirmationToken: z.string().min(1).max(200),
    /** `true` (default) keeps the data volume: a delete is not data destruction. */
    keepVolume: z.boolean().default(true),
})
export type DatabaseDeleteInput = z.input<typeof databaseDeleteInputSchema>

export const databaseDeleteResultSchema = z.object({
    success: z.literal(true),
    message: z.string(),
    /** The ledger row written by the plan and closed by this delete. */
    operationId: z.uuid(),
    warnings: z.array(z.string()),
})
export type DatabaseDeleteResult = z.output<typeof databaseDeleteResultSchema>

export const databaseDeleteDependentsSchema = z.object({
    branches: z.number().int().nonnegative(),
    backupSchedules: z.number().int().nonnegative(),
    runningBackups: z.number().int().nonnegative(),
    pitrEnabled: z.boolean(),
    haEnabled: z.boolean(),
})
export type DatabaseDeleteDependents = z.output<
    typeof databaseDeleteDependentsSchema
>

export const databaseDeletePlanSchema = z.object({
    databaseId: z.uuid(),
    databaseName: z.string().min(1),
    /** Returned ONCE; the row keeps only its SHA-256 and its expiry. */
    confirmationToken: z.string().min(1),
    expiresAt: z.string(),
    volumeName: z.string().min(1),
    dependents: databaseDeleteDependentsSchema,
    warnings: z.array(z.string()),
})
export type DatabaseDeletePlan = z.output<typeof databaseDeletePlanSchema>

export const databaseHealthStatusSchema = z.enum([
    'ready',
    'starting',
    'unreachable',
    'stopped',
    'failed',
])
export type DatabaseHealthStatus = z.output<typeof databaseHealthStatusSchema>

export const databaseHealthSchema = z.object({
    databaseId: z.uuid(),
    /** `ready` only after the engine probe answered, never from the row alone. */
    status: databaseHealthStatusSchema,
    /** What the database row last recorded; a hint, not a probe. */
    recordedStatus: managedDatabaseStatusSchema,
    replicas: z.object({
        desired: z.number().int().nonnegative(),
        running: z.number().int().nonnegative(),
    }),
    probe: z
        .object({
            ok: z.boolean(),
            detail: z.string(),
            latencyMs: z.number().int().nonnegative(),
        })
        .nullable(),
    connections: z
        .object({
            active: z.number().int().nonnegative(),
            max: z.number().int().nonnegative(),
            source: z.literal('engine'),
        })
        .nullable(),
    checkedAt: z.string(),
})
export type DatabaseHealth = z.output<typeof databaseHealthSchema>
