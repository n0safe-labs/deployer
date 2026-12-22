import { randomUUID } from 'node:crypto'

import { and, asc, desc, eq, inArray, ne, sql } from 'drizzle-orm'

import { Context, Effect } from 'effect'

import {
    platformBaseBackups,
    platformPitrConfig,
    platformPitrEvents,
    platformRestorePoints,
    platformWalSegments,
} from '@deployer/schema/global/runtime/platform-pitr'
import type {
    PlatformPitrBaseBackup,
    PlatformPitrConfig,
    PlatformPitrEvent,
    PlatformPitrRefusalCode,
    PlatformPitrRestorePoint,
    PlatformPitrWalSegment,
} from '@deployer/runtime-contracts/modules/platform-db-pitr'

import { RuntimeDb } from '../../../../core/database/runtime-db'
import {
    RuntimeConflict,
    RuntimeNotFound,
} from '../../../../core/runtime.errors'

type ConfigRow = typeof platformPitrConfig.$inferSelect
type BaseBackupRow = typeof platformBaseBackups.$inferSelect
type WalSegmentRow = typeof platformWalSegments.$inferSelect
type RestorePointRow = typeof platformRestorePoints.$inferSelect
type EventRow = typeof platformPitrEvents.$inferSelect

const REFUSAL_CODES: readonly PlatformPitrRefusalCode[] = [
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
]

function refusalCode(value: string | null): PlatformPitrRefusalCode | null {
    if (value === null) return null
    return REFUSAL_CODES.includes(value as PlatformPitrRefusalCode)
        ? (value as PlatformPitrRefusalCode)
        : null
}

function wrap<A, E, R>(
    label: string,
    effect: Effect.Effect<A, E, R>
): Effect.Effect<A, RuntimeConflict, R> {
    return effect.pipe(
        Effect.catch((cause) =>
            Effect.fail(
                new RuntimeConflict({
                    reason: `${label}: ${cause instanceof Error ? cause.message : String(cause)}`,
                })
            )
        )
    )
}

export function toPlatformPitrConfig(row: ConfigRow): PlatformPitrConfig {
    return {
        id: row.id,
        configKey: 'default',
        enabled: row.enabled,
        status: row.status,
        archiveVolume: row.archiveVolume,
        archiveDestination: row.archiveDestination,
        baseIntervalSeconds: row.baseIntervalSeconds,
        baseRetentionDays: row.baseRetentionDays,
        walRetentionDays: row.walRetentionDays,
        lastArchiveAt: row.lastArchiveAt ?? null,
        lastArchiveFailure: row.lastArchiveFailure ?? null,
        lastBaseBackupAt: row.lastBaseBackupAt ?? null,
        lastRestoreAt: row.lastRestoreAt ?? null,
        oldestRecoverableAt: row.oldestRecoverableAt ?? null,
        createdAt: row.createdAt,
        updatedAt: row.updatedAt,
    }
}

export function toPlatformBaseBackup(
    row: BaseBackupRow
): PlatformPitrBaseBackup {
    return {
        id: row.id,
        status: row.status,
        timeline: row.timeline ?? null,
        systemIdentifier: row.systemIdentifier ?? null,
        postgresVersion: row.postgresVersion ?? null,
        startLsn: row.startLsn ?? null,
        stopLsn: row.stopLsn ?? null,
        startedAt: row.startedAt,
        stoppedAt: row.stoppedAt ?? null,
        storageKey: row.storageKey,
        archiveVolume: row.archiveVolume,
        checksum: row.checksum ?? null,
        sizeBytes: row.sizeBytes,
        firstWalSegment: row.firstWalSegment ?? null,
        lastWalSegment: row.lastWalSegment ?? null,
        error: row.error ?? null,
        prunedAt: row.prunedAt ?? null,
        createdAt: row.createdAt,
    }
}

export function toPlatformWalSegment(
    row: WalSegmentRow
): PlatformPitrWalSegment {
    return {
        id: row.id,
        timeline: row.timeline,
        segment: row.segment,
        startLsn: row.startLsn,
        endLsn: row.endLsn,
        status: row.status,
        sizeBytes: row.sizeBytes,
        archivedAt: row.archivedAt ?? null,
        prunedAt: row.prunedAt ?? null,
        createdAt: row.createdAt,
    }
}

export function toPlatformRestorePoint(
    row: RestorePointRow
): PlatformPitrRestorePoint {
    return {
        id: row.id,
        status: row.status,
        targetTime: row.targetTime,
        baseBackupId: row.baseBackupId ?? null,
        plan: row.plan ?? null,
        verification: row.verification ?? null,
        cutover: row.cutover ?? null,
        refusalCode: refusalCode(row.refusalCode),
        refusalDependency: row.refusalDependency ?? null,
        refusalManualPath: row.refusalManualPath ?? null,
        refusalReason: row.refusalReason ?? null,
        recoveredVolume: row.recoveredVolume ?? null,
        previousVolume: row.previousVolume ?? null,
        timeline: row.timeline ?? null,
        systemIdentifier: row.systemIdentifier ?? null,
        actor: row.actor ?? null,
        confirmedBy: row.confirmedBy ?? null,
        requestedAt: row.requestedAt,
        verifiedAt: row.verifiedAt ?? null,
        completedAt: row.completedAt ?? null,
        finishedAt: row.finishedAt ?? null,
        rolledBackAt: row.rolledBackAt ?? null,
        error: row.error ?? null,
        createdAt: row.createdAt,
        updatedAt: row.updatedAt,
    }
}

export function toPlatformPitrEvent(row: EventRow): PlatformPitrEvent {
    return {
        id: row.id,
        kind: row.kind,
        outcome: row.outcome,
        actor: row.actor ?? null,
        restorePointId: row.restorePointId ?? null,
        message: row.message,
        createdAt: row.createdAt,
    }
}

export type PlatformPitrConfigInput = {
    readonly enabled: boolean
    readonly status: PlatformPitrConfig['status']
    readonly archiveVolume: string
    readonly archiveDestination: string
    readonly baseIntervalSeconds: number
    readonly baseRetentionDays: number
    readonly walRetentionDays: number
}

export type PlatformPitrWalSegmentInput = {
    readonly timeline: number
    readonly segment: string
    readonly startLsn: string
    readonly endLsn: string
    readonly sizeBytes: number
    readonly archivedAt: Date | null
}

export type PlatformPitrCreateRestorePointInput = {
    readonly status: PlatformPitrRestorePoint['status']
    readonly targetTime: Date
    readonly baseBackupId: string | null
    readonly plan: Record<string, unknown> | null
    readonly refusalCode?: PlatformPitrRefusalCode | null
    readonly refusalDependency?: string | null
    readonly refusalManualPath?: string | null
    readonly refusalReason?: string | null
    readonly actor: string | null
    readonly error?: string | null
    readonly requestedAt?: Date
    readonly finishedAt?: Date | null
}

export type PlatformPitrRestorePointPatch = {
    readonly status?: PlatformPitrRestorePoint['status']
    readonly baseBackupId?: string | null
    readonly plan?: Record<string, unknown> | null
    readonly verification?: Record<string, unknown> | null
    readonly cutover?: Record<string, unknown> | null
    readonly refusalCode?: PlatformPitrRefusalCode | null
    readonly refusalDependency?: string | null
    readonly refusalManualPath?: string | null
    readonly refusalReason?: string | null
    readonly recoveredVolume?: string | null
    readonly previousVolume?: string | null
    readonly timeline?: number | null
    readonly systemIdentifier?: string | null
    readonly confirmedBy?: string | null
    readonly verifiedAt?: Date | null
    readonly completedAt?: Date | null
    readonly finishedAt?: Date | null
    readonly rolledBackAt?: Date | null
    readonly error?: string | null
}

export type PlatformPitrEventInput = {
    readonly kind: PlatformPitrEvent['kind']
    readonly outcome: PlatformPitrEvent['outcome']
    readonly actor: string | null
    readonly restorePointId: string | null
    readonly message: string
}

export type PlatformPitrStoreShape = {
    readonly findConfig: () => Effect.Effect<
        PlatformPitrConfig | null,
        RuntimeConflict
    >
    readonly upsertConfig: (
        input: PlatformPitrConfigInput
    ) => Effect.Effect<PlatformPitrConfig, RuntimeConflict>
    readonly listBaseBackups: () => Effect.Effect<
        PlatformPitrBaseBackup[],
        RuntimeConflict
    >
    readonly findBaseBackup: (
        id: string
    ) => Effect.Effect<PlatformPitrBaseBackup | null, RuntimeConflict>
    readonly upsertBaseBackup: (
        input: PlatformPitrBaseBackup
    ) => Effect.Effect<PlatformPitrBaseBackup, RuntimeConflict>
    readonly listWalSegments: () => Effect.Effect<
        PlatformPitrWalSegment[],
        RuntimeConflict
    >
    readonly upsertWalSegments: (
        segments: readonly PlatformPitrWalSegmentInput[]
    ) => Effect.Effect<PlatformPitrWalSegment[], RuntimeConflict>
    readonly markWalSegmentsMissing: (
        present: ReadonlySet<string>
    ) => Effect.Effect<number, RuntimeConflict>
    readonly createRestorePoint: (
        input: PlatformPitrCreateRestorePointInput
    ) => Effect.Effect<PlatformPitrRestorePoint, RuntimeConflict>
    readonly updateRestorePoint: (
        id: string,
        patch: PlatformPitrRestorePointPatch
    ) => Effect.Effect<PlatformPitrRestorePoint, RuntimeConflict>
    readonly findRestorePoint: (
        id: string
    ) => Effect.Effect<PlatformPitrRestorePoint | null, RuntimeConflict>
    readonly listRestorePoints: (
        limit: number
    ) => Effect.Effect<PlatformPitrRestorePoint[], RuntimeConflict>
    readonly appendEvent: (
        input: PlatformPitrEventInput
    ) => Effect.Effect<PlatformPitrEvent, RuntimeConflict>
    readonly listEvents: (
        limit: number
    ) => Effect.Effect<PlatformPitrEvent[], RuntimeConflict>
}

export class PlatformPitrStore extends Context.Service<
    PlatformPitrStore,
    PlatformPitrStoreShape
>()('runtime/PlatformPitrStore') {
    static readonly live = class PlatformPitrStoreImpl implements PlatformPitrStoreShape {
        findConfig(): Effect.Effect<
            PlatformPitrConfig | null,
            RuntimeConflict
        > {
            return wrap(
                'Failed to read the platform PITR configuration',
                Effect.gen(function* () {
                    const database = yield* RuntimeDb
                    return yield* database.use(async (db) => {
                        const [row] = await db
                            .select()
                            .from(platformPitrConfig)
                            .where(eq(platformPitrConfig.configKey, 'default'))
                            .limit(1)
                        return row === undefined
                            ? null
                            : toPlatformPitrConfig(row)
                    })
                })
            )
        }

        upsertConfig(
            input: PlatformPitrConfigInput
        ): Effect.Effect<PlatformPitrConfig, RuntimeConflict> {
            return wrap(
                'Failed to save the platform PITR configuration',
                Effect.gen(function* () {
                    const database = yield* RuntimeDb
                    const now = new Date()
                    const row = yield* database.use(async (db) => {
                        const [saved] = await db
                            .insert(platformPitrConfig)
                            .values({
                                id: randomUUID(),
                                configKey: 'default',
                                enabled: input.enabled,
                                status: input.status,
                                archiveVolume: input.archiveVolume,
                                archiveDestination: input.archiveDestination,
                                baseIntervalSeconds: input.baseIntervalSeconds,
                                baseRetentionDays: input.baseRetentionDays,
                                walRetentionDays: input.walRetentionDays,
                                createdAt: now,
                                updatedAt: now,
                            })
                            .onConflictDoUpdate({
                                target: platformPitrConfig.configKey,
                                set: {
                                    enabled: input.enabled,
                                    status: input.status,
                                    archiveVolume: input.archiveVolume,
                                    archiveDestination:
                                        input.archiveDestination,
                                    baseIntervalSeconds:
                                        input.baseIntervalSeconds,
                                    baseRetentionDays: input.baseRetentionDays,
                                    walRetentionDays: input.walRetentionDays,
                                    updatedAt: now,
                                },
                            })
                            .returning()
                        return saved ?? null
                    })
                    if (row === null) {
                        return yield* Effect.fail(
                            new RuntimeConflict({
                                reason: 'The platform PITR configuration was not saved',
                            })
                        )
                    }
                    return toPlatformPitrConfig(row)
                })
            )
        }

        listBaseBackups(): Effect.Effect<
            PlatformPitrBaseBackup[],
            RuntimeConflict
        > {
            return wrap(
                'Failed to list platform PITR base backups',
                Effect.gen(function* () {
                    const database = yield* RuntimeDb
                    return yield* database.use(async (db) => {
                        const rows = await db
                            .select()
                            .from(platformBaseBackups)
                            .orderBy(desc(platformBaseBackups.startedAt))
                        return rows.map(toPlatformBaseBackup)
                    })
                })
            )
        }

        findBaseBackup(
            id: string
        ): Effect.Effect<PlatformPitrBaseBackup | null, RuntimeConflict> {
            return wrap(
                'Failed to read the platform PITR base backup',
                Effect.gen(function* () {
                    const database = yield* RuntimeDb
                    return yield* database.use(async (db) => {
                        const [row] = await db
                            .select()
                            .from(platformBaseBackups)
                            .where(eq(platformBaseBackups.id, id))
                            .limit(1)
                        return row === undefined
                            ? null
                            : toPlatformBaseBackup(row)
                    })
                })
            )
        }

        upsertBaseBackup(
            input: PlatformPitrBaseBackup
        ): Effect.Effect<PlatformPitrBaseBackup, RuntimeConflict> {
            return wrap(
                'Failed to record the platform PITR base backup',
                Effect.gen(function* () {
                    const database = yield* RuntimeDb
                    const row = yield* database.use(async (db) => {
                        const [saved] = await db
                            .insert(platformBaseBackups)
                            .values({
                                id: input.id,
                                status: input.status,
                                timeline: input.timeline,
                                systemIdentifier: input.systemIdentifier,
                                postgresVersion: input.postgresVersion,
                                startLsn: input.startLsn,
                                stopLsn: input.stopLsn,
                                startedAt: input.startedAt,
                                stoppedAt: input.stoppedAt,
                                storageKey: input.storageKey,
                                archiveVolume: input.archiveVolume,
                                checksum: input.checksum,
                                sizeBytes: input.sizeBytes,
                                firstWalSegment: input.firstWalSegment,
                                lastWalSegment: input.lastWalSegment,
                                error: input.error,
                                prunedAt: input.prunedAt,
                                createdAt: input.createdAt,
                            })
                            .onConflictDoUpdate({
                                target: platformBaseBackups.storageKey,
                                set: {
                                    status: input.status,
                                    timeline: input.timeline,
                                    systemIdentifier: input.systemIdentifier,
                                    postgresVersion: input.postgresVersion,
                                    startLsn: input.startLsn,
                                    stopLsn: input.stopLsn,
                                    startedAt: input.startedAt,
                                    stoppedAt: input.stoppedAt,
                                    archiveVolume: input.archiveVolume,
                                    checksum: input.checksum,
                                    sizeBytes: input.sizeBytes,
                                    firstWalSegment: input.firstWalSegment,
                                    lastWalSegment: input.lastWalSegment,
                                    error: input.error,
                                    prunedAt: input.prunedAt,
                                },
                            })
                            .returning()
                        return saved ?? null
                    })
                    if (row === null) {
                        return yield* Effect.fail(
                            new RuntimeConflict({
                                reason: 'The platform PITR base backup was not recorded',
                            })
                        )
                    }
                    return toPlatformBaseBackup(row)
                })
            )
        }

        listWalSegments(): Effect.Effect<
            PlatformPitrWalSegment[],
            RuntimeConflict
        > {
            return wrap(
                'Failed to list platform PITR WAL segments',
                Effect.gen(function* () {
                    const database = yield* RuntimeDb
                    return yield* database.use(async (db) => {
                        const rows = await db
                            .select()
                            .from(platformWalSegments)
                            .orderBy(
                                asc(platformWalSegments.timeline),
                                asc(platformWalSegments.segment)
                            )
                        return rows.map(toPlatformWalSegment)
                    })
                })
            )
        }

        upsertWalSegments(
            segments: readonly PlatformPitrWalSegmentInput[]
        ): Effect.Effect<PlatformPitrWalSegment[], RuntimeConflict> {
            return wrap(
                'Failed to record platform PITR WAL segments',
                Effect.gen(function* () {
                    if (segments.length === 0) return []
                    const database = yield* RuntimeDb
                    return yield* database.use(async (db) => {
                        const now = new Date()
                        const rows = await db
                            .insert(platformWalSegments)
                            .values(
                                segments.map((segment) => ({
                                    id: randomUUID(),
                                    timeline: segment.timeline,
                                    segment: segment.segment,
                                    startLsn: segment.startLsn,
                                    endLsn: segment.endLsn,
                                    status: 'archived' as const,
                                    sizeBytes: segment.sizeBytes,
                                    archivedAt: segment.archivedAt,
                                    createdAt: now,
                                }))
                            )
                            .onConflictDoUpdate({
                                target: [
                                    platformWalSegments.timeline,
                                    platformWalSegments.segment,
                                ],
                                set: {
                                    status: 'archived',
                                    startLsn: sql`excluded.start_lsn`,
                                    endLsn: sql`excluded.end_lsn`,
                                    sizeBytes: sql`excluded.size_bytes`,
                                    archivedAt: sql`excluded.archived_at`,
                                    prunedAt: null,
                                },
                            })
                            .returning()
                        return rows.map(toPlatformWalSegment)
                    })
                })
            )
        }

        markWalSegmentsMissing(
            present: ReadonlySet<string>
        ): Effect.Effect<number, RuntimeConflict> {
            return wrap(
                'Failed to mark missing platform PITR WAL segments',
                Effect.gen(function* () {
                    const database = yield* RuntimeDb
                    return yield* database.use(async (db) => {
                        const rows = await db
                            .select({
                                id: platformWalSegments.id,
                                timeline: platformWalSegments.timeline,
                                segment: platformWalSegments.segment,
                            })
                            .from(platformWalSegments)
                            .where(
                                and(
                                    ne(platformWalSegments.status, 'pruned'),
                                    ne(platformWalSegments.status, 'missing')
                                )
                            )
                        const missing = rows
                            .filter(
                                (row) =>
                                    !present.has(
                                        `${String(row.timeline)}:${row.segment}`
                                    )
                            )
                            .map((row) => row.id)
                        if (missing.length === 0) return 0
                        const updated = await db
                            .update(platformWalSegments)
                            .set({ status: 'missing' })
                            .where(inArray(platformWalSegments.id, missing))
                            .returning({ id: platformWalSegments.id })
                        return updated.length
                    })
                })
            )
        }

        createRestorePoint(
            input: PlatformPitrCreateRestorePointInput
        ): Effect.Effect<PlatformPitrRestorePoint, RuntimeConflict> {
            return wrap(
                'Failed to record the platform PITR restore point',
                Effect.gen(function* () {
                    const database = yield* RuntimeDb
                    const now = input.requestedAt ?? new Date()
                    const row = yield* database.use(async (db) => {
                        const [created] = await db
                            .insert(platformRestorePoints)
                            .values({
                                id: randomUUID(),
                                status: input.status,
                                targetTime: input.targetTime,
                                baseBackupId: input.baseBackupId,
                                plan: input.plan,
                                refusalCode: input.refusalCode ?? null,
                                refusalDependency:
                                    input.refusalDependency ?? null,
                                refusalManualPath:
                                    input.refusalManualPath ?? null,
                                refusalReason: input.refusalReason ?? null,
                                actor: input.actor,
                                error: input.error ?? null,
                                requestedAt: now,
                                finishedAt: input.finishedAt ?? null,
                                createdAt: now,
                                updatedAt: now,
                            })
                            .returning()
                        return created ?? null
                    })
                    if (row === null) {
                        return yield* Effect.fail(
                            new RuntimeConflict({
                                reason: 'The platform PITR restore point was not recorded',
                            })
                        )
                    }
                    return toPlatformRestorePoint(row)
                })
            )
        }

        updateRestorePoint(
            id: string,
            patch: PlatformPitrRestorePointPatch
        ): Effect.Effect<PlatformPitrRestorePoint, RuntimeConflict> {
            return wrap(
                'Failed to update the platform PITR restore point',
                Effect.gen(function* () {
                    const database = yield* RuntimeDb
                    const row = yield* database.use(async (db) => {
                        const [updated] = await db
                            .update(platformRestorePoints)
                            .set({
                                updatedAt: new Date(),
                                ...(patch.status === undefined
                                    ? {}
                                    : { status: patch.status }),
                                ...(patch.baseBackupId === undefined
                                    ? {}
                                    : { baseBackupId: patch.baseBackupId }),
                                ...(patch.plan === undefined
                                    ? {}
                                    : { plan: patch.plan }),
                                ...(patch.verification === undefined
                                    ? {}
                                    : { verification: patch.verification }),
                                ...(patch.cutover === undefined
                                    ? {}
                                    : { cutover: patch.cutover }),
                                ...(patch.refusalCode === undefined
                                    ? {}
                                    : { refusalCode: patch.refusalCode }),
                                ...(patch.refusalDependency === undefined
                                    ? {}
                                    : {
                                          refusalDependency:
                                              patch.refusalDependency,
                                      }),
                                ...(patch.refusalManualPath === undefined
                                    ? {}
                                    : {
                                          refusalManualPath:
                                              patch.refusalManualPath,
                                      }),
                                ...(patch.refusalReason === undefined
                                    ? {}
                                    : { refusalReason: patch.refusalReason }),
                                ...(patch.recoveredVolume === undefined
                                    ? {}
                                    : {
                                          recoveredVolume:
                                              patch.recoveredVolume,
                                      }),
                                ...(patch.previousVolume === undefined
                                    ? {}
                                    : {
                                          previousVolume: patch.previousVolume,
                                      }),
                                ...(patch.timeline === undefined
                                    ? {}
                                    : { timeline: patch.timeline }),
                                ...(patch.systemIdentifier === undefined
                                    ? {}
                                    : {
                                          systemIdentifier:
                                              patch.systemIdentifier,
                                      }),
                                ...(patch.confirmedBy === undefined
                                    ? {}
                                    : { confirmedBy: patch.confirmedBy }),
                                ...(patch.verifiedAt === undefined
                                    ? {}
                                    : { verifiedAt: patch.verifiedAt }),
                                ...(patch.completedAt === undefined
                                    ? {}
                                    : { completedAt: patch.completedAt }),
                                ...(patch.finishedAt === undefined
                                    ? {}
                                    : { finishedAt: patch.finishedAt }),
                                ...(patch.rolledBackAt === undefined
                                    ? {}
                                    : { rolledBackAt: patch.rolledBackAt }),
                                ...(patch.error === undefined
                                    ? {}
                                    : { error: patch.error }),
                            })
                            .where(eq(platformRestorePoints.id, id))
                            .returning()
                        return updated ?? null
                    })
                    if (row === null) {
                        return yield* Effect.fail(
                            new RuntimeNotFound({
                                reason: `Platform PITR restore point "${id}" was not found`,
                            })
                        )
                    }
                    return toPlatformRestorePoint(row)
                })
            )
        }

        findRestorePoint(
            id: string
        ): Effect.Effect<PlatformPitrRestorePoint | null, RuntimeConflict> {
            return wrap(
                'Failed to read the platform PITR restore point',
                Effect.gen(function* () {
                    const database = yield* RuntimeDb
                    return yield* database.use(async (db) => {
                        const [row] = await db
                            .select()
                            .from(platformRestorePoints)
                            .where(eq(platformRestorePoints.id, id))
                            .limit(1)
                        return row === undefined
                            ? null
                            : toPlatformRestorePoint(row)
                    })
                })
            )
        }

        listRestorePoints(
            limit: number
        ): Effect.Effect<PlatformPitrRestorePoint[], RuntimeConflict> {
            return wrap(
                'Failed to list platform PITR restore history',
                Effect.gen(function* () {
                    const database = yield* RuntimeDb
                    return yield* database.use(async (db) => {
                        const rows = await db
                            .select()
                            .from(platformRestorePoints)
                            .orderBy(
                                desc(platformRestorePoints.requestedAt),
                                desc(platformRestorePoints.createdAt)
                            )
                            .limit(Math.max(1, Math.min(100, limit)))
                        return rows.map(toPlatformRestorePoint)
                    })
                })
            )
        }

        appendEvent(
            input: PlatformPitrEventInput
        ): Effect.Effect<PlatformPitrEvent, RuntimeConflict> {
            return wrap(
                'Failed to record the platform PITR audit event',
                Effect.gen(function* () {
                    const database = yield* RuntimeDb
                    const row = yield* database.use(async (db) => {
                        const [created] = await db
                            .insert(platformPitrEvents)
                            .values({
                                id: randomUUID(),
                                kind: input.kind,
                                outcome: input.outcome,
                                actor: input.actor,
                                restorePointId: input.restorePointId,
                                message: input.message.slice(0, 1024),
                            })
                            .returning()
                        return created ?? null
                    })
                    if (row === null) {
                        return yield* Effect.fail(
                            new RuntimeConflict({
                                reason: 'The platform PITR audit event was not recorded',
                            })
                        )
                    }
                    return toPlatformPitrEvent(row)
                })
            )
        }

        listEvents(
            limit: number
        ): Effect.Effect<PlatformPitrEvent[], RuntimeConflict> {
            return wrap(
                'Failed to list platform PITR audit events',
                Effect.gen(function* () {
                    const database = yield* RuntimeDb
                    return yield* database.use(async (db) => {
                        const rows = await db
                            .select()
                            .from(platformPitrEvents)
                            .orderBy(desc(platformPitrEvents.createdAt))
                            .limit(Math.max(1, Math.min(100, limit)))
                        return rows.map(toPlatformPitrEvent)
                    })
                })
            )
        }
    }
}
