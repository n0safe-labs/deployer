import { oc } from '@orpc/contract'
import { openapi } from '@orpc/openapi'
import z from 'zod/v4'

import { standard, standardDomainErrorContracts } from '@deployer/orpc-utils'

import {
    backupCopyCountsSchema,
    backupCopySourceSchema,
    backupDestinationStatusSchema,
    backupDrillResultSchema,
    backupEncryptionStateSchema,
    backupEncryptionStatusSchema,
    backupRemoteStateSchema,
} from '@deployer/runtime-contracts'

export {
    backupCopyCountsSchema,
    backupCopySourceSchema,
    backupDestinationStatusSchema,
    backupDrillResultSchema,
    backupEncryptionStateSchema,
    backupEncryptionStatusSchema,
    backupRemoteStateSchema,
    backupRemoteStatusSchema,
} from '@deployer/runtime-contracts'
export type {
    BackupCopyCounts,
    BackupCopySource,
    BackupDestinationStatus,
    BackupDrillResult,
    BackupEncryptionState,
    BackupEncryptionStatus,
    BackupRemoteState,
    BackupRemoteStatus,
} from '@deployer/runtime-contracts'

/**
 * Platform self-backup — the `/backups` console screen.
 *
 * The runtime owns the dump, the backup volume, retention and the restore; this
 * surface is the screen-shaped view of it. Every procedure is a platform
 * administrator/operator operation (the BFF controller and the runtime both
 * check the role), and a restore requires `confirm: true`.
 */

export const backupsStatusSchema = z.enum(['creating', 'completed', 'failed'])
export type BackupsStatus = z.output<typeof backupsStatusSchema>

export const backupsItemSchema = z.object({
    id: z.uuid(),
    createdAt: z.string(),
    sizeBytes: z.number().int().nonnegative(),
    database: z.string(),
    format: z.literal('custom'),
    status: backupsStatusSchema,
    error: z.string().nullable(),
    sha256: z.string().nullable(),
    /** Encryption-at-rest marker; `unencrypted` is a valid legacy state. */
    encryption: backupEncryptionStateSchema,
    /** The most recent manual restore drill, or null before the first one. */
    lastDrill: backupDrillResultSchema.nullable(),
    /** `remote` means the local archive is gone and the row came from S3. */
    source: z.enum(['local', 'remote']).default('local'),
    /** Which destination a remote-only row came from; null for local rows. */
    sourceDestination: z
        .enum(['primary', 'secondary'])
        .nullable()
        .default(null),
    /** The off-host copy; `not-configured` is a valid local-only state. */
    remote: backupRemoteStateSchema,
    /** The replica copy; `not-configured` is a valid single-destination state. */
    secondary: backupRemoteStateSchema,
})
export type BackupsItem = z.output<typeof backupsItemSchema>

export const backupsListSchema = z.object({
    backups: z.array(backupsItemSchema),
    /** Newest completed backup, or null before the first one succeeds. */
    lastBackup: backupsItemSchema.nullable(),
    /** Sum of the archives currently listed. */
    totalSizeBytes: z.number().int().nonnegative(),
    /** How many completed backups automatic retention keeps (default 7). */
    retentionKeep: z.number().int().positive(),
    /** Configured/healthy state of the env-first S3-compatible destination. */
    destination: backupDestinationStatusSchema,
    /** Configured/healthy state of the optional replica destination. */
    secondaryDestination: backupDestinationStatusSchema,
    /** Counts of local-only, primary-only, secondary-only and dual copies. */
    copyCounts: backupCopyCountsSchema,
    /** Whether NEW archives are encrypted; existing rows keep their own state. */
    encryption: backupEncryptionStatusSchema,
})
export type BackupsList = z.output<typeof backupsListSchema>

export const backupsDownloadSchema = z.object({
    backupId: z.uuid(),
    filename: z.string(),
    contentType: z.literal('application/octet-stream'),
    content: z.string(),
    sizeBytes: z.number().int().nonnegative(),
    /** Where the bytes were read from (local, primary or secondary S3). */
    source: backupCopySourceSchema,
})
export type BackupsDownload = z.output<typeof backupsDownloadSchema>

export const backupsRestoreBodySchema = z.object({
    /** Restoring overwrites the platform database; `false`/absent is a refusal. */
    confirm: z.boolean().default(false),
})
export type BackupsRestoreBody = z.input<typeof backupsRestoreBodySchema>

export const backupsRestoreResultSchema = z.object({
    backupId: z.uuid(),
    database: z.string(),
    restoredAt: z.string(),
    /** Where the archive was read from (local, primary or secondary S3). */
    source: backupCopySourceSchema,
    message: z.string(),
})
export type BackupsRestoreResult = z.output<typeof backupsRestoreResultSchema>

export const backupsDeleteResultSchema = z.object({
    success: z.boolean(),
    message: z.string(),
})

export const backupsCopyResultSchema = z.object({
    backup: backupsItemSchema,
    message: z.string(),
})

export const backupsDrillResultSchema = z.object({
    backup: backupsItemSchema,
    drill: backupDrillResultSchema,
    message: z.string(),
})
export type BackupsDrillResult = z.output<typeof backupsDrillResultSchema>

/** The cadence bounds the schedule row enforces (a 5 minute floor, a 31 day roof). */
export const BACKUP_SCHEDULE_INTERVAL_MIN_SECONDS = 300
export const BACKUP_SCHEDULE_INTERVAL_MAX_SECONDS = 2_678_400
/** Retention bounds; the newest completed archive is never pruned. */
export const BACKUP_SCHEDULE_RETENTION_MIN = 1
export const BACKUP_SCHEDULE_RETENTION_MAX = 100

/**
 * The control plane's own backup schedule, stored in the platform database.
 *
 * ── THE LEDGER IS THE HONEST PART ───────────────────────────────────────────
 * `lastSuccessAt`/`lastBackupId` are observations written by an attempt that
 * really produced an archive; a failed tick writes `lastError` and leaves
 * `lastSuccessAt` alone. The screen must never derive "last success" from the
 * runtime's archive list, because that list also contains manual backups and
 * backups made before this schedule existed.
 *
 * ── THE BACKGROUND CREDENTIAL IS NAMED, NOT IMPLIED ─────────────────────────
 * The scheduler runs outside a request, so the service client has no caller
 * session to relay. `backgroundCredentialConfigured` reports whether the BFF
 * has `OBSERVABILITY_BACKGROUND_API_KEY`; when it is false the tick is refused
 * by the runtime and the refusal is recorded, never hidden.
 */
export const backupsScheduleSchema = z.object({
    enabled: z.boolean(),
    intervalSeconds: z
        .number()
        .int()
        .min(BACKUP_SCHEDULE_INTERVAL_MIN_SECONDS)
        .max(BACKUP_SCHEDULE_INTERVAL_MAX_SECONDS),
    retentionKeep: z
        .number()
        .int()
        .min(BACKUP_SCHEDULE_RETENTION_MIN)
        .max(BACKUP_SCHEDULE_RETENTION_MAX),
    /** Run a scratch-database restore drill after every scheduled backup. */
    drillAfter: z.boolean(),
    /** When the BFF will attempt the next run; null when disabled. */
    nextRunAt: z.string().nullable(),
    /** The last tick that started, whatever its outcome. */
    lastAttemptAt: z.string().nullable(),
    /** The last tick that produced an archive. */
    lastSuccessAt: z.string().nullable(),
    /** The runtime backup id of the last successful scheduled run. */
    lastBackupId: z.uuid().nullable(),
    /** The last failure, or the last retention warning; cleared by a success. */
    lastError: z.string().nullable(),
    /** Whether the BFF can call the runtime from a background fiber at all. */
    backgroundCredentialConfigured: z.boolean(),
    updatedAt: z.string(),
})
export type BackupsSchedule = z.output<typeof backupsScheduleSchema>

/**
 * A full replacement of the stored schedule; every value is explicit.
 *
 * A schedule write is not destructive on its own — the scheduler is the actor
 * that later deletes pruned archives — so no `confirm` is required. The panel
 * still sends the complete state, because a partial body would make "keep what
 * I did not mention" depend on the previous row.
 */
export const backupsScheduleUpdateSchema = z.object({
    enabled: z.boolean(),
    intervalSeconds: z
        .number()
        .int()
        .min(BACKUP_SCHEDULE_INTERVAL_MIN_SECONDS)
        .max(BACKUP_SCHEDULE_INTERVAL_MAX_SECONDS),
    retentionKeep: z
        .number()
        .int()
        .min(BACKUP_SCHEDULE_RETENTION_MIN)
        .max(BACKUP_SCHEDULE_RETENTION_MAX),
    drillAfter: z.boolean(),
})
export type BackupsScheduleUpdate = z.output<typeof backupsScheduleUpdateSchema>

/**
 * One control-plane attempt.
 *
 * The runtime archive list answers "which archives exist". This row answers
 * "what did the control plane try, when, and what happened" — a refused tick
 * has no archive and still has a row.
 */
export const backupsRunSchema = z.object({
    id: z.uuid(),
    trigger: z.enum(['scheduled', 'manual']),
    status: z.enum(['running', 'completed', 'failed']),
    /** The archive this attempt produced, once it exists. */
    backupId: z.uuid().nullable(),
    sizeBytes: z.number().int().nonnegative().nullable(),
    sha256: z.string().nullable(),
    drillStatus: z.enum(['not-requested', 'passed', 'failed']),
    drillMessage: z.string().nullable(),
    /** Completed archives this attempt pruned; 0 when retention deleted nothing. */
    pruned: z.number().int().nonnegative(),
    /** A safe sentence; never a credential or an archive body. */
    error: z.string().nullable(),
    startedAt: z.string(),
    finishedAt: z.string().nullable(),
})
export type BackupsRun = z.output<typeof backupsRunSchema>

export const backupsRunsSchema = z.object({
    runs: z.array(backupsRunSchema),
})
export type BackupsRuns = z.output<typeof backupsRunsSchema>

/** Newest first; one screen's worth of ledger rows, not an export. */
export const backupsRunsQuerySchema = z.object({
    limit: z.coerce.number().int().min(1).max(50).default(20),
})
export type BackupsRunsQuery = z.output<typeof backupsRunsQuerySchema>

const backupId = z.uuid()
const listOps = standard.zod(backupsListSchema, 'backupsList')
const createOps = standard.zod(backupsItemSchema, 'backupsCreate')
const downloadOps = standard.zod(backupsDownloadSchema, 'backupsDownload')
const restoreOps = standard.zod(backupsRestoreResultSchema, 'backupsRestore')
const deleteOps = standard.zod(backupsDeleteResultSchema, 'backupsDelete')
const copyOps = standard.zod(backupsCopyResultSchema, 'backupsCopy')
const drillOps = standard.zod(backupsDrillResultSchema, 'backupsDrill')
const scheduleOps = standard.zod(backupsScheduleSchema, 'backupsSchedule')
const scheduleUpdateOps = standard.zod(
    backupsScheduleSchema,
    'backupsScheduleUpdate'
)
const runsOps = standard.zod(backupsRunsSchema, 'backupsRuns')

export const backupsListContract = listOps
    .read()
    .path('/')
    .input(z.object({}))
    .output(backupsListSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

export const backupsCreateContract = createOps
    .create()
    .path('/')
    .input((b) => b.body(z.object({})))
    .output(backupsItemSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

export const backupsDownloadContract = downloadOps
    .read({ idFieldName: 'backupId', idSchema: backupId })
    .input((b) => b.params((p) => p`/${p('backupId', backupId)}/download`))
    .output(backupsDownloadSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

export const backupsRestoreContract = restoreOps
    .create()
    .input((b) =>
        b
            .params((p) => p`/${p('backupId', backupId)}/restore`)
            .body(backupsRestoreBodySchema)
    )
    .output(backupsRestoreResultSchema)
    .errors((e) => [
        // 400 missing confirmation; 404 unknown backup; 409 a corrupt archive
        // or a failed pg_restore.
        ...standardDomainErrorContracts(e),
    ])
    .build()

export const backupsCopyContract = copyOps
    .create()
    .input((b) =>
        b.params((p) => p`/${p('backupId', backupId)}/copy`).body(z.object({}))
    )
    .output(backupsCopyResultSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

/** Non-destructive: restores into a scratch database and drops it again. */
export const backupsDrillContract = drillOps
    .create()
    .input((b) =>
        b.params((p) => p`/${p('backupId', backupId)}/drill`).body(z.object({}))
    )
    .output(backupsDrillResultSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

export const backupsDeleteContract = deleteOps
    .delete({ idFieldName: 'backupId', idSchema: backupId })
    .input((b) => b.params((p) => p`/${p('backupId', backupId)}`))
    .output(backupsDeleteResultSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

/** The stored schedule plus the scheduler's last observations. */
export const backupsScheduleContract = scheduleOps
    .read()
    .path('/schedule')
    .input(z.object({}))
    .output(backupsScheduleSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

/**
 * Replace the schedule. The BFF scheduler is the actor, so this is a plain
 * write: the row is read by every replica on the next tick and no restart is
 * needed. `updatedBy` is the caller's session, never a body field.
 */
export const backupsScheduleUpdateContract = scheduleUpdateOps
    .create()
    .path('/schedule')
    .input((b) => b.body(backupsScheduleUpdateSchema))
    .output(backupsScheduleSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

/** The control plane's attempt ledger, newest first. */
export const backupsRunsContract = runsOps
    .list()
    .path('/runs')
    .input((b) => b.query(backupsRunsQuerySchema))
    .output(backupsRunsSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

export const backupsContract = oc
    .meta(openapi({ tags: ['Platform backups'], prefix: '/backups' }))
    .router({
        list: backupsListContract,
        create: backupsCreateContract,
        download: backupsDownloadContract,
        restore: backupsRestoreContract,
        delete: backupsDeleteContract,
        copy: backupsCopyContract,
        drill: backupsDrillContract,
        schedule: backupsScheduleContract,
        updateSchedule: backupsScheduleUpdateContract,
        runs: backupsRunsContract,
    })

export type BackupsContract = typeof backupsContract
