import z from 'zod/v4'

import { managedDatabaseEngineSchema } from '@deployer/contracts-entities'

/**
 * Point-in-time recovery for a platform-managed POSTGRES database (design 44,
 * phases 1–2).
 *
 * Everything a caller sees here is metadata: a volume name, an archive
 * destination LABEL, LSNs, segment names and safe failure sentences. The
 * database password is never part of a PITR DTO and the archive destination is
 * a label, not a credential — it is stored in plain text on purpose so an
 * operator can tell where the WAL copy lives without a secret reveal.
 */

/** PITR is disabled, active, degraded by an archive failure, or failed to converge. */
export const databasePitrStatusSchema = z.enum([
    'disabled',
    'active',
    'degraded',
    'failed',
])
export type DatabasePitrStatus = z.output<typeof databasePitrStatusSchema>

export const databasePitrBaseBackupStatusSchema = z.enum([
    'running',
    'completed',
    'failed',
    'pruned',
])
export type DatabasePitrBaseBackupStatus = z.output<
    typeof databasePitrBaseBackupStatusSchema
>

export const databasePitrWalSegmentStatusSchema = z.enum([
    'archived',
    'missing',
    'pruned',
])
export type DatabasePitrWalSegmentStatus = z.output<
    typeof databasePitrWalSegmentStatusSchema
>

export const databasePitrRestorePointStatusSchema = z.enum([
    'planned',
    'running',
    'completed',
    'failed',
    'rolled_back',
])
export type DatabasePitrRestorePointStatus = z.output<
    typeof databasePitrRestorePointStatusSchema
>

export const databasePitrConfigSchema = z.object({
    databaseId: z.uuid(),
    enabled: z.boolean(),
    status: databasePitrStatusSchema,
    /** The named volume mounted at `/wal-archive`; never the data volume. */
    archiveVolume: z.string().min(1),
    /** A label for the copy destination (`local-volume` today). Never a secret. */
    archiveDestination: z.string().min(1),
    /** How often a base backup is due when the scheduler is enabled. */
    baseIntervalSeconds: z.number().int().positive(),
    baseRetentionDays: z.number().int().positive(),
    /** The minimum WAL window; required segments are always kept longer. */
    walRetentionDays: z.number().int().positive(),
    lastArchiveAt: z.date().nullable(),
    /** A safe sentence naming the last failed archive, or null. */
    lastArchiveFailure: z.string().nullable(),
    lastBaseBackupAt: z.date().nullable(),
    lastRestoreAt: z.date().nullable(),
    oldestRecoverableAt: z.date().nullable(),
    /** Recoverable from here after the latest archive scan. */
    recoverableFrom: z.date().nullable(),
    /** The newest archived WAL; recovery after this point is refused. */
    recoverableTo: z.date().nullable(),
    /** `lastBaseBackupAt + baseIntervalSeconds`, or null before the first base. */
    nextBaseBackupAt: z.date().nullable(),
    createdAt: z.date(),
    updatedAt: z.date(),
})
export type DatabasePitrConfig = z.output<typeof databasePitrConfigSchema>

export const databasePitrBaseBackupSchema = z.object({
    id: z.uuid(),
    databaseId: z.uuid(),
    status: databasePitrBaseBackupStatusSchema,
    /** The timeline the base was taken on; null before the backup completes. */
    timeline: z.number().int().nonnegative().nullable(),
    systemIdentifier: z.string().nullable(),
    postgresVersion: z.string().nullable(),
    startLsn: z.string().nullable(),
    stopLsn: z.string().nullable(),
    startedAt: z.date(),
    stoppedAt: z.date().nullable(),
    /** Path relative to the archive root (`base/<uuid>`). */
    storageKey: z.string().min(1),
    archiveVolume: z.string().min(1),
    /** SHA-256 (hex) of `base.tar.gz`. */
    checksum: z.string().nullable(),
    sizeBytes: z.number().int().nonnegative(),
    firstWalSegment: z.string().nullable(),
    lastWalSegment: z.string().nullable(),
    /** A safe sentence; the password never appears here. */
    error: z.string().nullable(),
    prunedAt: z.date().nullable(),
})
export type DatabasePitrBaseBackup = z.output<
    typeof databasePitrBaseBackupSchema
>

export const databasePitrWalSegmentSchema = z.object({
    databaseId: z.uuid(),
    timeline: z.number().int().nonnegative(),
    /** A PostgreSQL WAL file name (24 uppercase hex characters). */
    segment: z.string().regex(/^[0-9A-F]{24}$/),
    startLsn: z.string(),
    endLsn: z.string(),
    status: databasePitrWalSegmentStatusSchema,
    sizeBytes: z.number().int().nonnegative(),
    archivedAt: z.date().nullable(),
    prunedAt: z.date().nullable(),
})
export type DatabasePitrWalSegment = z.output<
    typeof databasePitrWalSegmentSchema
>

export const databasePitrWalSummarySchema = z.object({
    archived: z.number().int().nonnegative(),
    missing: z.number().int().nonnegative(),
    pruned: z.number().int().nonnegative(),
    totalBytes: z.number().int().nonnegative(),
    firstSegment: z.string().nullable(),
    lastSegment: z.string().nullable(),
    lastArchivedAt: z.date().nullable(),
})
export type DatabasePitrWalSummary = z.output<
    typeof databasePitrWalSummarySchema
>

export const databasePitrArchiveSchema = z.object({
    volume: z.string().min(1),
    path: z.literal('/wal-archive'),
    /** The exact archive_command the database was started with. */
    command: z.string().min(1),
})

/** `GET /databases/:id/pitr`. */
export const databasePitrStatusResponseSchema = z.object({
    databaseId: z.uuid(),
    engine: managedDatabaseEngineSchema,
    /** Null before the first enable; enabling is what creates the row. */
    config: databasePitrConfigSchema.nullable(),
    enabled: z.boolean(),
    recoverableFrom: z.date().nullable(),
    recoverableTo: z.date().nullable(),
    baseBackups: z.array(databasePitrBaseBackupSchema),
    wal: databasePitrWalSummarySchema,
    archive: databasePitrArchiveSchema.nullable(),
    lastArchiveFailure: z.string().nullable(),
})
export type DatabasePitrStatusResponse = z.output<
    typeof databasePitrStatusResponseSchema
>

export const databasePitrEnableInputSchema = z
    .object({
        /** A label for the archive copy; never a credential. */
        archiveDestination: z.string().min(1).max(200).default('local-volume'),
        baseIntervalSeconds: z
            .number()
            .int()
            .min(300)
            .max(30 * 24 * 60 * 60)
            .default(24 * 60 * 60),
        baseRetentionDays: z.number().int().min(1).max(365).default(7),
        walRetentionDays: z.number().int().min(1).max(365).default(7),
    })
    .default({
        archiveDestination: 'local-volume',
        baseIntervalSeconds: 24 * 60 * 60,
        baseRetentionDays: 7,
        walRetentionDays: 7,
    })
export type DatabasePitrEnableInput = z.input<
    typeof databasePitrEnableInputSchema
>

export const databasePitrRestoreTargetSchema = z.object({
    /**
     * Resolved against the archive's recorded times, not the caller's clock.
     * A target before the oldest base or after the newest archived WAL is
     * refused.
     */
    targetTime: z.coerce.date(),
})
export type DatabasePitrRestoreTarget = z.input<
    typeof databasePitrRestoreTargetSchema
>

export const databasePitrRestorePlanSchema = z.object({
    databaseId: z.uuid(),
    targetTime: z.date(),
    baseBackupId: z.uuid(),
    baseTimeline: z.number().int().nonnegative(),
    baseStartLsn: z.string().nullable(),
    baseStopLsn: z.string(),
    firstWalSegment: z.string(),
    lastWalSegment: z.string(),
    walSegmentCount: z.number().int().nonnegative(),
    walBytes: z.number().int().nonnegative(),
    /** The exact `recovery_target_time` value written into the auto conf. */
    recoveryTargetTime: z.string(),
    /** The timeline the promoted cluster will start after recovery. */
    newTimeline: z.number().int().nonnegative(),
    restoreCommand: z.string(),
    /** The target's distance from the last archived WAL, for an operator to read. */
    archiveLagSeconds: z.number().int().nonnegative(),
})
export type DatabasePitrRestorePlan = z.output<
    typeof databasePitrRestorePlanSchema
>

export const databasePitrRestoreInputSchema = z.object({
    targetTime: z.coerce.date(),
    /** A real restore is destructive; false/absent is a refusal. */
    confirm: z.boolean().default(false),
})
export type DatabasePitrRestoreInput = z.input<
    typeof databasePitrRestoreInputSchema
>

export const databasePitrRestoreResultSchema = z.object({
    databaseId: z.uuid(),
    targetTime: z.date(),
    plan: databasePitrRestorePlanSchema,
    /** The volume the recovered files were verified on before cutover. */
    recoveredVolume: z.string().min(1),
    /** The old data volume; kept for rollback, never deleted by a restore. */
    previousVolume: z.string().min(1),
    timeline: z.number().int().nonnegative(),
    systemIdentifier: z.string().nullable(),
    verifiedAt: z.date(),
    restoredAt: z.date(),
    message: z.string(),
})
export type DatabasePitrRestoreResult = z.output<
    typeof databasePitrRestoreResultSchema
>

/** Persisted record of one PITR restore attempt, completion and rollback state. */
export const databasePitrRestorePointSchema = z.object({
    id: z.uuid(),
    databaseId: z.uuid(),
    status: databasePitrRestorePointStatusSchema,
    targetTime: z.date(),
    baseBackupId: z.uuid().nullable(),
    plan: z.record(z.string(), z.unknown()).nullable(),
    verification: z.record(z.string(), z.unknown()).nullable(),
    error: z.string().nullable(),
    recoveredVolume: z.string().nullable(),
    previousVolume: z.string().nullable(),
    timeline: z.number().int().nonnegative().nullable(),
    systemIdentifier: z.string().nullable(),
    rolledBackAt: z.date().nullable(),
    rollbackOfRestorePointId: z.uuid().nullable(),
    rollbackRequestedBy: z.string().nullable(),
    requestedAt: z.date(),
    finishedAt: z.date().nullable(),
    createdAt: z.date(),
})
export type DatabasePitrRestorePoint = z.output<
    typeof databasePitrRestorePointSchema
>

export const databasePitrRestoreHistoryResponseSchema = z.object({
    databaseId: z.uuid(),
    engine: managedDatabaseEngineSchema,
    restores: z.array(databasePitrRestorePointSchema),
})
export type DatabasePitrRestoreHistoryResponse = z.output<
    typeof databasePitrRestoreHistoryResponseSchema
>

export const databasePitrRollbackInputSchema = z.object({
    /** A rollback overwrites the live volume with the kept previous volume. */
    confirm: z.boolean().default(false),
    /** Omitted = the newest completed restore point with a kept previous volume. */
    restorePointId: z.uuid().optional(),
})
export type DatabasePitrRollbackInput = z.input<
    typeof databasePitrRollbackInputSchema
>

export const databasePitrRollbackResultSchema = z.object({
    databaseId: z.uuid(),
    restorePointId: z.uuid(),
    /** The kept previous volume that is now live again. */
    restoredVolume: z.string().min(1),
    /** The volume that was live immediately before this rollback. */
    leftVolume: z.string().min(1),
    rolledBackAt: z.date(),
    message: z.string(),
})
export type DatabasePitrRollbackResult = z.output<
    typeof databasePitrRollbackResultSchema
>

export const databasePitrWalStatusResponseSchema = z.object({
    databaseId: z.uuid(),
    segments: z.array(databasePitrWalSegmentSchema),
    summary: databasePitrWalSummarySchema,
    /** The oldest retained base; the first instant this archive can recover. */
    recoverableFrom: z.date().nullable(),
    recoverableTo: z.date().nullable(),
})
export type DatabasePitrWalStatusResponse = z.output<
    typeof databasePitrWalStatusResponseSchema
>

export const databasePitrBaseBackupResponseSchema = databasePitrBaseBackupSchema
export type DatabasePitrBaseBackupResponse = z.output<
    typeof databasePitrBaseBackupResponseSchema
>
