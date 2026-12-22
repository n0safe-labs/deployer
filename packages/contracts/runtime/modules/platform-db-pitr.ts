import { oc } from '@orpc/contract'
import { openapi } from '@orpc/openapi'
import z from 'zod/v4'

import {
    standard,
    standardDomainErrorContracts,
    type ErrorDefinitionBuilder,
} from '@deployer/orpc-utils'

/**
 * Platform/global Postgres PITR restore planner, scratch verification and
 * confirmed cutover (I05-4, docs/architecture/44-postgres-pitr-ha.md).
 *
 * Standalone router: it is not part of `databaseContract` (which is keyed by a
 * managed database id) and not part of `platformDbBackupContract` (logical
 * dumps). Everything here is platform-operator surface for the ONE database the
 * platform runs on. No DTO carries a password; base backups and WAL segments
 * are metadata, git-style storage keys and safe failure sentences.
 */

export const platformPitrConfigStatusSchema = z.enum([
    'disabled',
    'active',
    'degraded',
    'failed',
])
export type PlatformPitrConfigStatus = z.output<
    typeof platformPitrConfigStatusSchema
>

export const platformPitrBaseBackupStatusSchema = z.enum([
    'running',
    'completed',
    'failed',
    'pruned',
])
export type PlatformPitrBaseBackupStatus = z.output<
    typeof platformPitrBaseBackupStatusSchema
>

export const platformPitrWalSegmentStatusSchema = z.enum([
    'archived',
    'missing',
    'pruned',
])
export type PlatformPitrWalSegmentStatus = z.output<
    typeof platformPitrWalSegmentStatusSchema
>

export const platformPitrRestorePointStatusSchema = z.enum([
    'planned',
    'verified',
    'completed',
    'failed',
    'rolled_back',
])
export type PlatformPitrRestorePointStatus = z.output<
    typeof platformPitrRestorePointStatusSchema
>

export const platformPitrEventKindSchema = z.enum([
    'configure',
    'archive_sync',
    'retention',
    'plan',
    'verify',
    'cutover',
])
export type PlatformPitrEventKind = z.output<typeof platformPitrEventKindSchema>

export const platformPitrEventOutcomeSchema = z.enum([
    'succeeded',
    'refused',
    'failed',
])
export type PlatformPitrEventOutcome = z.output<
    typeof platformPitrEventOutcomeSchema
>

export const platformPitrRefusalCodeSchema = z.enum([
    'archive_volume_missing',
    'base_backup_unavailable',
    'wal_archive_unavailable',
    'target_invalid',
    'target_out_of_window',
    'verification_failed',
    'probe_failed',
    'cutover_unconfirmed',
    'cutover_not_verified',
    'cutover_failed',
    'cutover_target_unavailable',
    'restore_point_not_found',
    'restore_point_conflict',
    'config_unavailable',
    'config_invalid',
])
export type PlatformPitrRefusalCode = z.output<
    typeof platformPitrRefusalCodeSchema
>

export const platformPitrDependencyCodeSchema = z.enum([
    'archive_volume_missing',
    'base_backup_unavailable',
    'wal_archive_unavailable',
])
export type PlatformPitrDependencyCode = z.output<
    typeof platformPitrDependencyCodeSchema
>

export const platformPitrConfigSchema = z.object({
    id: z.uuid(),
    configKey: z.literal('default'),
    enabled: z.boolean(),
    status: platformPitrConfigStatusSchema,
    /** The named volume mounted at /wal-archive; never the live data volume. */
    archiveVolume: z.string().min(1),
    /** A label for the copy target; never a credential URI. */
    archiveDestination: z.string().min(1),
    baseIntervalSeconds: z.number().int().positive(),
    baseRetentionDays: z.number().int().positive(),
    walRetentionDays: z.number().int().positive(),
    lastArchiveAt: z.date().nullable(),
    lastArchiveFailure: z.string().nullable(),
    lastBaseBackupAt: z.date().nullable(),
    lastRestoreAt: z.date().nullable(),
    oldestRecoverableAt: z.date().nullable(),
    createdAt: z.date(),
    updatedAt: z.date(),
})
export type PlatformPitrConfig = z.output<typeof platformPitrConfigSchema>

export const platformPitrBaseBackupSchema = z.object({
    id: z.uuid(),
    status: platformPitrBaseBackupStatusSchema,
    timeline: z.number().int().nonnegative().nullable(),
    systemIdentifier: z.string().nullable(),
    postgresVersion: z.string().nullable(),
    startLsn: z.string().nullable(),
    stopLsn: z.string().nullable(),
    startedAt: z.date(),
    stoppedAt: z.date().nullable(),
    /** Path relative to the archive root: `base/<uuid>`. */
    storageKey: z.string().min(1),
    archiveVolume: z.string().min(1),
    checksum: z.string().nullable(),
    sizeBytes: z.number().int().nonnegative(),
    firstWalSegment: z.string().nullable(),
    lastWalSegment: z.string().nullable(),
    error: z.string().nullable(),
    prunedAt: z.date().nullable(),
    createdAt: z.date(),
})
export type PlatformPitrBaseBackup = z.output<
    typeof platformPitrBaseBackupSchema
>

export const platformPitrWalSegmentSchema = z.object({
    id: z.uuid(),
    timeline: z.number().int().nonnegative(),
    segment: z.string().regex(/^[0-9A-F]{24}$/),
    startLsn: z.string(),
    endLsn: z.string(),
    status: platformPitrWalSegmentStatusSchema,
    sizeBytes: z.number().int().nonnegative(),
    archivedAt: z.date().nullable(),
    prunedAt: z.date().nullable(),
    createdAt: z.date(),
})
export type PlatformPitrWalSegment = z.output<
    typeof platformPitrWalSegmentSchema
>

export const platformPitrWalSummarySchema = z.object({
    archived: z.number().int().nonnegative(),
    missing: z.number().int().nonnegative(),
    pruned: z.number().int().nonnegative(),
    totalBytes: z.number().int().nonnegative(),
    firstSegment: z.string().nullable(),
    lastSegment: z.string().nullable(),
    lastArchivedAt: z.date().nullable(),
})
export type PlatformPitrWalSummary = z.output<
    typeof platformPitrWalSummarySchema
>

export const platformPitrRestorePlanSchema = z.object({
    targetTime: z.date(),
    baseBackupId: z.uuid(),
    baseTimeline: z.number().int().nonnegative(),
    baseStartLsn: z.string().nullable(),
    baseStopLsn: z.string(),
    firstWalSegment: z.string(),
    lastWalSegment: z.string(),
    /** Every WAL segment required between the base stop LSN and the target. */
    walSegments: z.array(z.string()),
    walSegmentCount: z.number().int().nonnegative(),
    walBytes: z.number().int().nonnegative(),
    /** The exact `recovery_target_time` written into postgresql.auto.conf. */
    recoveryTargetTime: z.string(),
    /** The timeline the promoted recovery cluster will start. */
    newTimeline: z.number().int().nonnegative(),
    restoreCommand: z.string(),
    archiveLagSeconds: z.number().int().nonnegative(),
})
export type PlatformPitrRestorePlan = z.output<
    typeof platformPitrRestorePlanSchema
>

export const platformPitrRestorePointSchema = z.object({
    id: z.uuid(),
    status: platformPitrRestorePointStatusSchema,
    targetTime: z.date(),
    baseBackupId: z.uuid().nullable(),
    plan: z.record(z.string(), z.unknown()).nullable(),
    verification: z.record(z.string(), z.unknown()).nullable(),
    cutover: z.record(z.string(), z.unknown()).nullable(),
    refusalCode: platformPitrRefusalCodeSchema.nullable(),
    refusalDependency: z.string().nullable(),
    refusalManualPath: z.string().nullable(),
    refusalReason: z.string().nullable(),
    recoveredVolume: z.string().nullable(),
    previousVolume: z.string().nullable(),
    timeline: z.number().int().nonnegative().nullable(),
    systemIdentifier: z.string().nullable(),
    actor: z.string().nullable(),
    confirmedBy: z.string().nullable(),
    requestedAt: z.date(),
    verifiedAt: z.date().nullable(),
    completedAt: z.date().nullable(),
    finishedAt: z.date().nullable(),
    rolledBackAt: z.date().nullable(),
    error: z.string().nullable(),
    createdAt: z.date(),
    updatedAt: z.date(),
})
export type PlatformPitrRestorePoint = z.output<
    typeof platformPitrRestorePointSchema
>

export const platformPitrEventSchema = z.object({
    id: z.uuid(),
    kind: platformPitrEventKindSchema,
    outcome: platformPitrEventOutcomeSchema,
    actor: z.string().nullable(),
    restorePointId: z.uuid().nullable(),
    message: z.string(),
    createdAt: z.date(),
})
export type PlatformPitrEvent = z.output<typeof platformPitrEventSchema>

export const platformPitrStatusResponseSchema = z.object({
    configured: z.boolean(),
    config: platformPitrConfigSchema.nullable(),
    /** The oldest completed base; null when no point is recoverable. */
    recoverableFrom: z.date().nullable(),
    /** The newest archived WAL time; null when no WAL is recorded. */
    recoverableTo: z.date().nullable(),
    baseBackups: z.array(platformPitrBaseBackupSchema),
    wal: platformPitrWalSummarySchema,
    lastArchiveFailure: z.string().nullable(),
})
export type PlatformPitrStatusResponse = z.output<
    typeof platformPitrStatusResponseSchema
>

export const platformPitrBaseBackupsResponseSchema = z.object({
    baseBackups: z.array(platformPitrBaseBackupSchema),
})
export type PlatformPitrBaseBackupsResponse = z.output<
    typeof platformPitrBaseBackupsResponseSchema
>

export const platformPitrWalResponseSchema = z.object({
    segments: z.array(platformPitrWalSegmentSchema),
    summary: platformPitrWalSummarySchema,
    recoverableFrom: z.date().nullable(),
    recoverableTo: z.date().nullable(),
})
export type PlatformPitrWalResponse = z.output<
    typeof platformPitrWalResponseSchema
>

export const platformPitrConfigureInputSchema = z
    .object({
        enabled: z.boolean().default(true),
        archiveVolume: z
            .string()
            .min(1)
            .max(128)
            .default('deployer-platform-pitr-wal'),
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
        enabled: true,
        archiveVolume: 'deployer-platform-pitr-wal',
        archiveDestination: 'local-volume',
        baseIntervalSeconds: 24 * 60 * 60,
        baseRetentionDays: 7,
        walRetentionDays: 7,
    })
export type PlatformPitrConfigureInput = z.input<
    typeof platformPitrConfigureInputSchema
>

export const platformPitrWalRefSchema = z.object({
    timeline: z.number().int().nonnegative(),
    segment: z.string().regex(/^[0-9A-F]{24}$/),
})
export type PlatformPitrWalRef = z.output<typeof platformPitrWalRefSchema>

export const platformPitrRetentionPlanResponseSchema = z.object({
    policy: z.object({
        baseIntervalSeconds: z.number().int().positive(),
        baseRetentionDays: z.number().int().positive(),
        walRetentionDays: z.number().int().positive(),
    }),
    keep: z.object({
        baseBackupIds: z.array(z.uuid()),
        walSegments: z.array(platformPitrWalRefSchema),
    }),
    prune: z.object({
        baseBackupIds: z.array(z.uuid()),
        walSegments: z.array(platformPitrWalRefSchema),
    }),
    oldestRecoverableAt: z.date().nullable(),
    computedAt: z.date(),
})
export type PlatformPitrRetentionPlanResponse = z.output<
    typeof platformPitrRetentionPlanResponseSchema
>

export const platformPitrRestoreTargetSchema = z.object({
    /**
     * Resolved against the archive's recorded base/WAL times, never against
     * the caller's clock.
     */
    targetTime: z.coerce.date(),
})
export type PlatformPitrRestoreTarget = z.input<
    typeof platformPitrRestoreTargetSchema
>

export const platformPitrRestorePlanResponseSchema = z.object({
    restorePointId: z.uuid(),
    dryRun: z.literal(true),
    plan: platformPitrRestorePlanSchema,
    baseBackup: platformPitrBaseBackupSchema,
    message: z.string(),
})
export type PlatformPitrRestorePlanResponse = z.output<
    typeof platformPitrRestorePlanResponseSchema
>

export const platformPitrVerifyRestoreResponseSchema = z.object({
    restorePoint: platformPitrRestorePointSchema,
    verification: z.object({
        systemIdentifier: z.string(),
        timeline: z.number().int().nonnegative(),
        inRecovery: z.boolean(),
        canary: z.boolean(),
        scratchVolume: z.string().min(1),
        verifiedAt: z.date(),
    }),
    message: z.string(),
})
export type PlatformPitrVerifyRestoreResponse = z.output<
    typeof platformPitrVerifyRestoreResponseSchema
>

export const platformPitrCutoverInputSchema = z.object({
    /** A cutover replaces the live platform data volume; false/absent is a refusal. */
    confirm: z.boolean().default(false),
})
export type PlatformPitrCutoverInput = z.input<
    typeof platformPitrCutoverInputSchema
>

export const platformPitrCutoverResponseSchema = z.object({
    restorePoint: platformPitrRestorePointSchema,
    cutover: z.object({
        previousVolume: z.string().min(1),
        recoveredVolume: z.string().min(1),
        targetContainerId: z.string().nullable(),
        cutoverAt: z.date(),
    }),
    message: z.string(),
})
export type PlatformPitrCutoverResponse = z.output<
    typeof platformPitrCutoverResponseSchema
>

export const platformPitrHistoryResponseSchema = z.object({
    restorePoints: z.array(platformPitrRestorePointSchema),
})
export type PlatformPitrHistoryResponse = z.output<
    typeof platformPitrHistoryResponseSchema
>

export const platformPitrEventsResponseSchema = z.object({
    events: z.array(platformPitrEventSchema),
})
export type PlatformPitrEventsResponse = z.output<
    typeof platformPitrEventsResponseSchema
>

export const platformPitrRefusedPayloadSchema = z.object({
    statusCode: z.number(),
    code: platformPitrRefusalCodeSchema,
    message: z.string(),
    orpcCode: z.literal('PLATFORM_PITR_REFUSED'),
    reason: z.string(),
    dependency: z.string().nullable(),
    manualPath: z.string().nullable(),
})
export type PlatformPitrRefusedPayload = z.output<
    typeof platformPitrRefusedPayloadSchema
>

export const platformPitrDependencyMissingPayloadSchema = z.object({
    statusCode: z.number(),
    code: platformPitrDependencyCodeSchema,
    message: z.string(),
    orpcCode: z.literal('PLATFORM_PITR_DEPENDENCY_MISSING'),
    reason: z.string(),
    dependency: z.string(),
    manualPath: z.string(),
})
export type PlatformPitrDependencyMissingPayload = z.output<
    typeof platformPitrDependencyMissingPayloadSchema
>

export const PLATFORM_PITR_REFUSED_CODE = 'PLATFORM_PITR_REFUSED'
export const PLATFORM_PITR_DEPENDENCY_MISSING_CODE =
    'PLATFORM_PITR_DEPENDENCY_MISSING'

export function platformPitrRefusedError(
    e: (code?: string) => ErrorDefinitionBuilder
) {
    return e(PLATFORM_PITR_REFUSED_CODE)
        .message('Platform PITR request was refused')
        .status(409)
        .data(platformPitrRefusedPayloadSchema)
}

export function platformPitrDependencyMissingError(
    e: (code?: string) => ErrorDefinitionBuilder
) {
    return e(PLATFORM_PITR_DEPENDENCY_MISSING_CODE)
        .message('Platform PITR dependency is unavailable')
        .status(424)
        .data(platformPitrDependencyMissingPayloadSchema)
}

export function platformPitrErrorContracts(
    e: (code?: string) => ErrorDefinitionBuilder
) {
    return [
        ...standardDomainErrorContracts(e),
        platformPitrRefusedError(e),
        platformPitrDependencyMissingError(e),
    ]
}

const statusOps = standard.zod(
    platformPitrStatusResponseSchema,
    'platformPitrStatus'
)
const configureOps = standard.zod(
    platformPitrConfigSchema,
    'platformPitrConfigure'
)
const baseBackupsOps = standard.zod(
    platformPitrBaseBackupsResponseSchema,
    'platformPitrBaseBackups'
)
const walOps = standard.zod(platformPitrWalResponseSchema, 'platformPitrWal')
const retentionOps = standard.zod(
    platformPitrRetentionPlanResponseSchema,
    'platformPitrRetentionPlan'
)
const restorePlanOps = standard.zod(
    platformPitrRestorePlanResponseSchema,
    'platformPitrRestorePlan'
)
const verifyOps = standard.zod(
    platformPitrVerifyRestoreResponseSchema,
    'platformPitrVerifyRestore'
)
const cutoverOps = standard.zod(
    platformPitrCutoverResponseSchema,
    'platformPitrCutover'
)
const historyOps = standard.zod(
    platformPitrHistoryResponseSchema,
    'platformPitrHistory'
)
const eventsOps = standard.zod(
    platformPitrEventsResponseSchema,
    'platformPitrEvents'
)

const restorePointId = z.uuid()
const listLimit = z
    .object({
        limit: z.number().int().min(1).max(100).default(25),
    })
    .default({ limit: 25 })

/** GET /platform-db/pitr — config, recoverable window, bases and WAL summary. */
export const platformPitrStatusContract = statusOps
    .read()
    .path('/')
    .input(z.object({}))
    .output(platformPitrStatusResponseSchema)
    .errors(platformPitrErrorContracts)
    .build()

/** POST /platform-db/pitr/config — persist the singleton policy row. */
export const platformPitrConfigureContract = configureOps
    .create()
    .path('/config')
    .input((b) => b.body(platformPitrConfigureInputSchema))
    .output(platformPitrConfigSchema)
    .errors(platformPitrErrorContracts)
    .build()

/** GET /platform-db/pitr/base-backups */
export const platformPitrBaseBackupsContract = baseBackupsOps
    .list()
    .path('/base-backups')
    .input(z.object({}))
    .output(platformPitrBaseBackupsResponseSchema)
    .errors(platformPitrErrorContracts)
    .build()

/** GET /platform-db/pitr/wal */
export const platformPitrWalContract = walOps
    .read()
    .path('/wal')
    .input(z.object({}))
    .output(platformPitrWalResponseSchema)
    .errors(platformPitrErrorContracts)
    .build()

/** GET /platform-db/pitr/retention-plan — keep/prune candidates, no deletion. */
export const platformPitrRetentionPlanContract = retentionOps
    .read()
    .path('/retention-plan')
    .input(z.object({}))
    .output(platformPitrRetentionPlanResponseSchema)
    .errors(platformPitrErrorContracts)
    .build()

/** POST /platform-db/pitr/restore/plan — dry-run restore-to-time plan. */
export const platformPitrRestorePlanContract = restorePlanOps
    .create()
    .path('/restore/plan')
    .input((b) => b.body(platformPitrRestoreTargetSchema))
    .output(platformPitrRestorePlanResponseSchema)
    .errors(platformPitrErrorContracts)
    .build()

/** POST /platform-db/pitr/restore-points/:restorePointId/verify — scratch recovery. */
export const platformPitrVerifyRestoreContract = verifyOps
    .create()
    .input((b) =>
        b
            .params(
                (p) =>
                    p`/restore-points/${p('restorePointId', restorePointId)}/verify`
            )
            .body(z.object({}))
    )
    .output(platformPitrVerifyRestoreResponseSchema)
    .errors(platformPitrErrorContracts)
    .build()

/** POST /platform-db/pitr/restore-points/:restorePointId/cutover — confirmed cutover. */
export const platformPitrCutoverContract = cutoverOps
    .create()
    .input((b) =>
        b
            .params(
                (p) =>
                    p`/restore-points/${p('restorePointId', restorePointId)}/cutover`
            )
            .body(platformPitrCutoverInputSchema)
    )
    .output(platformPitrCutoverResponseSchema)
    .errors(platformPitrErrorContracts)
    .build()

/** GET /platform-db/pitr/restore-points — persisted restore history, newest first. */
export const platformPitrHistoryContract = historyOps
    .read()
    .path('/restore-points')
    .input((b) => b.query(listLimit))
    .output(platformPitrHistoryResponseSchema)
    .errors(platformPitrErrorContracts)
    .build()

/** GET /platform-db/pitr/events — audit ledger, newest first. */
export const platformPitrEventsContract = eventsOps
    .read()
    .path('/events')
    .input((b) => b.query(listLimit))
    .output(platformPitrEventsResponseSchema)
    .errors(platformPitrErrorContracts)
    .build()

export const platformPitrContract = oc
    .meta(
        openapi({
            tags: ['Platform PITR'],
            prefix: '/platform-db/pitr',
        })
    )
    .router({
        status: platformPitrStatusContract,
        configure: platformPitrConfigureContract,
        baseBackups: platformPitrBaseBackupsContract,
        wal: platformPitrWalContract,
        retentionPlan: platformPitrRetentionPlanContract,
        restorePlan: platformPitrRestorePlanContract,
        verifyRestore: platformPitrVerifyRestoreContract,
        cutover: platformPitrCutoverContract,
        history: platformPitrHistoryContract,
        events: platformPitrEventsContract,
    })

export type PlatformPitrContract = typeof platformPitrContract
