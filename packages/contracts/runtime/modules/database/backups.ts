import z from 'zod/v4'

import {
    databaseBackupExecutionSchema,
    databaseBackupScheduleCreateInputSchema as databaseBackupScheduleCreateInputEntitySchema,
    databaseBackupScheduleSchema,
} from '@deployer/contracts-entities'

import {
    backupDestinationStatusSchema,
    backupRemoteStateSchema,
    notConfiguredRemote,
} from '../backup-destination'

/**
 * Restore drills for a managed database's encrypted backups (FEAT-012).
 *
 * A drill restores the newest artifact into a generated scratch database on the
 * SAME managed database task, verifies the ciphertext checksum, probes the
 * restored schema for tables and rows, and drops the scratch database again. It
 * never opens a scratch database for a Redis artifact (an RDB snapshot has no
 * logical-database restore path) and never touches the live database.
 */
export const databaseBackupDrillStatusSchema = z.enum(['passed', 'failed'])
export type DatabaseBackupDrillStatus = z.output<
    typeof databaseBackupDrillStatusSchema
>

export const databaseBackupDrillResultSchema = z.object({
    status: databaseBackupDrillStatusSchema,
    kind: z.literal('database'),
    startedAt: z.string(),
    finishedAt: z.string(),
    durationMs: z.number().int().nonnegative(),
    /** The generated scratch database name, for the operator's audit. */
    scratchName: z.string().nullable(),
    /** Base tables found in the restored schema. */
    tableCount: z.number().int().nonnegative().nullable(),
    /** Rows counted by the probe; `null` when the engine cannot report it. */
    rowCount: z.number().int().nonnegative().nullable(),
    /** Where the verified artifact was read from, when recorded (F09). */
    artifactSource: z.enum(['local', 'primary', 'secondary']).optional(),
    /** Whether the offsite copy was downloaded and checksum-verified. */
    remoteVerified: z.boolean().nullable().optional(),
    /** A safe sentence: the success summary or the redacted failure. */
    message: z.string(),
})
export type DatabaseBackupDrillResult = z.output<
    typeof databaseBackupDrillResultSchema
>

/** `local` keeps the artifact on the node; `s3` also uploads an offsite copy. */
export const databaseBackupScheduleDestinationSchema = z.enum(['local', 's3'])
export type DatabaseBackupScheduleDestination = z.output<
    typeof databaseBackupScheduleDestinationSchema
>

/**
 * A backup schedule as the runtime serves it: the entity fields plus the
 * offsite destination and the pause state. The entity schema keeps the shared
 * columns; this surface adds the F09 controls without widening that contract.
 */
export const databaseBackupScheduleDetailSchema =
    databaseBackupScheduleSchema.extend({
        destination: databaseBackupScheduleDestinationSchema,
        pausedAt: z.date().nullable(),
        pausedBy: z.string().nullable(),
    })
export type DatabaseBackupScheduleDetail = z.output<
    typeof databaseBackupScheduleDetailSchema
>

export const databaseBackupScheduleCreateInputSchema =
    databaseBackupScheduleCreateInputEntitySchema.extend({
        destination: databaseBackupScheduleDestinationSchema.default('local'),
    })
export type DatabaseBackupScheduleCreateInput = z.input<
    typeof databaseBackupScheduleCreateInputSchema
>

export const databaseBackupScheduleUpdateInputSchema = z.object({
    cron: z.string().min(1).optional(),
    enabled: z.boolean().optional(),
    retentionCount: z.number().int().min(1).max(365).optional(),
    retentionDays: z.number().int().min(0).max(3650).optional(),
    maxStorageBytes: z.number().int().min(0).optional(),
    destination: databaseBackupScheduleDestinationSchema.optional(),
})
export type DatabaseBackupScheduleUpdateInput = z.input<
    typeof databaseBackupScheduleUpdateInputSchema
>

export const databaseBackupSchedulePauseInputSchema = z
    .object({ reason: z.string().trim().max(200).optional() })
    .default({})
export type DatabaseBackupSchedulePauseInput = z.input<
    typeof databaseBackupSchedulePauseInputSchema
>

export const databaseBackupScheduleEventKindSchema = z.enum([
    'created',
    'updated',
    'paused',
    'resumed',
    'deleted',
])
export type DatabaseBackupScheduleEventKind = z.output<
    typeof databaseBackupScheduleEventKindSchema
>

export const databaseBackupScheduleEventSchema = z.object({
    id: z.uuid(),
    scheduleId: z.uuid().nullable(),
    databaseId: z.uuid(),
    cron: z.string(),
    kind: databaseBackupScheduleEventKindSchema,
    actor: z.string().nullable(),
    summary: z.string(),
    changes: z.record(z.string(), z.unknown()).nullable(),
    createdAt: z.date(),
})
export type DatabaseBackupScheduleEvent = z.output<
    typeof databaseBackupScheduleEventSchema
>

export const databaseBackupScheduleEventListSchema = z.object({
    data: z.array(databaseBackupScheduleEventSchema),
})
export type DatabaseBackupScheduleEventList = z.output<
    typeof databaseBackupScheduleEventListSchema
>

/**
 * The execution row plus the most recent drill. The entity schema owns the
 * artifact fields; the drill is a runtime result, not a stored execution state,
 * so it is layered on here instead of widening the shared entity.
 */
export const databaseBackupExecutionDetailSchema =
    databaseBackupExecutionSchema.extend({
        /** The newest restore drill for this artifact, or null before the first. */
        lastDrill: databaseBackupDrillResultSchema.nullable(),
        destination: databaseBackupScheduleDestinationSchema,
        remote: backupRemoteStateSchema.default(notConfiguredRemote()),
        secondary: backupRemoteStateSchema.default(notConfiguredRemote()),
    })
export type DatabaseBackupExecutionDetail = z.output<
    typeof databaseBackupExecutionDetailSchema
>

export const databaseBackupDrillOutcomeSchema = z.object({
    execution: databaseBackupExecutionDetailSchema,
    drill: databaseBackupDrillResultSchema,
    message: z.string(),
})
export type DatabaseBackupDrillOutcome = z.output<
    typeof databaseBackupDrillOutcomeSchema
>

/**
 * `executionId` selects one artifact; omitted drills the newest successful
 * backup of the named database (the scheduler uses the same default).
 */
export const databaseBackupDrillInputSchema = z
    .object({
        executionId: z.uuid().optional(),
    })
    .default({})
export type DatabaseBackupDrillInput = z.input<
    typeof databaseBackupDrillInputSchema
>

/** Body of a manual backup run; omitted fields fall back to the schedule/local. */
export const databaseBackupRunInputSchema = z
    .object({
        scheduleId: z.uuid().optional(),
        destination: databaseBackupScheduleDestinationSchema.optional(),
    })
    .default({})
export type DatabaseBackupRunInput = z.input<
    typeof databaseBackupRunInputSchema
>

/**
 * The local artifact destination. Artifacts are encrypted under the mounted
 * `DATABASE_BACKUP_DIR`; an unset variable is a typed refusal, never a silent
 * writable-layer fallback.
 */
export const databaseBackupLocalDestinationStatusSchema = z.object({
    configured: z.boolean(),
    envVar: z.literal('DATABASE_BACKUP_DIR'),
    /** Resolved mounted path when configured; null when unset. */
    path: z.string().nullable(),
    reason: z.string().nullable(),
    checkedAt: z.date(),
})
export type DatabaseBackupLocalDestinationStatus = z.output<
    typeof databaseBackupLocalDestinationStatusSchema
>

/** The runtime's combined view of the primary and secondary S3 destinations. */
export const databaseBackupDestinationStatusSchema = z.object({
    databaseId: z.uuid(),
    configured: z.boolean(),
    misconfigured: z.boolean(),
    primary: backupDestinationStatusSchema,
    secondary: backupDestinationStatusSchema,
    /** Local durable artifact directory state (DATABASE_BACKUP_DIR). */
    local: databaseBackupLocalDestinationStatusSchema.optional(),
    reason: z.string().nullable(),
})
export type DatabaseBackupDestinationStatus = z.output<
    typeof databaseBackupDestinationStatusSchema
>
