import z from 'zod/v4'

import { databaseBackupExecutionSchema } from '@deployer/contracts-entities'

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
    /** A safe sentence: the success summary or the redacted failure. */
    message: z.string(),
})
export type DatabaseBackupDrillResult = z.output<
    typeof databaseBackupDrillResultSchema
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
