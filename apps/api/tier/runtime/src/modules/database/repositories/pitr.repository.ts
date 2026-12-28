import { randomUUID } from 'node:crypto'

import { and, asc, desc, eq, inArray, ne, or, sql } from 'drizzle-orm'
import { Context, Effect } from 'effect'

import type { ManagedDatabase } from '@deployer/contracts-entities'
import { managedDatabases } from '@deployer/schema/global/runtime/managed-database'
import {
    databaseBaseBackups,
    databasePitrConfig,
    databaseRestorePoints,
    databaseWalSegments,
} from '@deployer/schema/global/runtime/managed-database'
import type {
    DatabasePitrBaseBackup,
    DatabasePitrWalSegment,
} from '@deployer/runtime-contracts'
import {
    DatabasePort,
    storage,
} from '@deployer/shared/core/modules/database/storage'

import { RuntimeConflict, RuntimeNotFound } from '../../../core/runtime.errors'

import { toManagedDatabase } from './managed-database.repository'

import type { PitrConfigRecord } from '../pitr/pitr.rules'

type ConfigRow = typeof databasePitrConfig.$inferSelect
type BaseBackupRow = typeof databaseBaseBackups.$inferSelect
type WalSegmentRow = typeof databaseWalSegments.$inferSelect
type RestorePointRow = typeof databaseRestorePoints.$inferSelect

export type PitrDatabaseRecord = ManagedDatabase & {
    /** The ONE read that decrypts the column; only the runtime uses it. */
    readonly password: string
}

export type PitrStoreShape = PitrStoreImpl

export function toBaseBackup(row: BaseBackupRow): DatabasePitrBaseBackup {
    return {
        id: row.id,
        databaseId: row.databaseId,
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
    }
}

export function toWalSegment(row: WalSegmentRow): DatabasePitrWalSegment {
    return {
        databaseId: row.databaseId,
        timeline: row.timeline,
        segment: row.segment,
        startLsn: row.startLsn,
        endLsn: row.endLsn,
        status: row.status,
        sizeBytes: row.sizeBytes,
        archivedAt: row.archivedAt ?? null,
        prunedAt: row.prunedAt ?? null,
    }
}

export function toPitrConfig(row: ConfigRow): PitrConfigRecord {
    return {
        databaseId: row.databaseId,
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

export type PitrConfigInput = {
    readonly databaseId: string
    readonly enabled: boolean
    readonly status: PitrConfigRecord['status']
    readonly archiveVolume: string
    readonly archiveDestination: string
    readonly baseIntervalSeconds: number
    readonly baseRetentionDays: number
    readonly walRetentionDays: number
}

export type PitrConfigPatch = {
    readonly enabled?: boolean
    readonly status?: PitrConfigRecord['status']
    readonly lastArchiveAt?: Date | null
    readonly lastArchiveFailure?: string | null
    readonly lastBaseBackupAt?: Date | null
    readonly lastRestoreAt?: Date | null
    readonly oldestRecoverableAt?: Date | null
}

export type PitrBaseBackupStart = {
    readonly id: string
    readonly databaseId: string
    readonly storageKey: string
    readonly archiveVolume: string
    readonly startedAt: Date
}

export type PitrBaseBackupFinish = {
    readonly status: 'completed' | 'failed'
    readonly timeline: number | null
    readonly systemIdentifier: string | null
    readonly postgresVersion: string | null
    readonly startLsn: string | null
    readonly stopLsn: string | null
    readonly stoppedAt: Date
    readonly checksum: string | null
    readonly sizeBytes: number
    readonly firstWalSegment: string | null
    readonly lastWalSegment: string | null
    readonly error: string | null
}

export type PitrRestorePointInput = {
    readonly databaseId: string
    readonly targetTime: Date
    readonly baseBackupId: string | null
    readonly plan: Record<string, unknown> | null
}

export class PitrStoreImpl {
    /** The database row WITH the sealed password opened: the runtime only. */
    findDatabase(databaseId: string) {
        return wrap(
            'Failed to read the managed database',
            Effect.gen(function* () {
                const database = yield* DatabasePort
                return yield* storage(database, (db) =>
                    Effect.gen(function* () {
                        const [row] = yield* db
                            .select()
                            .from(managedDatabases)
                            .where(eq(managedDatabases.id, databaseId))
                            .limit(1)
                        if (row === undefined) return null
                        return {
                            ...toManagedDatabase(row),
                            password: row.password,
                        } satisfies PitrDatabaseRecord
                    })
                )
            })
        )
    }

    updateDatabaseVolumeName(databaseId: string, volumeName: string) {
        return wrap(
            'Failed to update the database volume',
            Effect.gen(function* () {
                const database = yield* DatabasePort
                const row = yield* storage(database, (db) =>
                    Effect.gen(function* () {
                        const [updated] = yield* db
                            .update(managedDatabases)
                            .set({ volumeName, updatedAt: new Date() })
                            .where(eq(managedDatabases.id, databaseId))
                            .returning()
                        return updated ?? null
                    })
                )
                if (row === null) {
                    return yield* Effect.fail(
                        new RuntimeNotFound({
                            reason: `Managed database "${databaseId}" was not found`,
                        })
                    )
                }
                // `returning()` includes the password column; the DTO does not.
                return toManagedDatabase(row)
            })
        )
    }

    findConfig(databaseId: string) {
        return wrap(
            'Failed to read the PITR configuration',
            Effect.gen(function* () {
                const database = yield* DatabasePort
                return yield* storage(database, (db) =>
                    Effect.gen(function* () {
                        const [row] = yield* db
                            .select()
                            .from(databasePitrConfig)
                            .where(eq(databasePitrConfig.databaseId, databaseId))
                            .limit(1)
                        return row === undefined ? null : toPitrConfig(row)
                    })
                )
            })
        )
    }

    upsertConfig(input: PitrConfigInput) {
        return wrap(
            'Failed to save the PITR configuration',
            Effect.gen(function* () {
                const database = yield* DatabasePort
                const now = new Date()
                const row = yield* storage(database, (db) =>
                    Effect.gen(function* () {
                        const [saved] = yield* db
                            .insert(databasePitrConfig)
                            .values({
                                id: randomUUID(),
                                databaseId: input.databaseId,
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
                                target: databasePitrConfig.databaseId,
                                set: {
                                    enabled: input.enabled,
                                    status: input.status,
                                    archiveVolume: input.archiveVolume,
                                    archiveDestination: input.archiveDestination,
                                    baseIntervalSeconds: input.baseIntervalSeconds,
                                    baseRetentionDays: input.baseRetentionDays,
                                    walRetentionDays: input.walRetentionDays,
                                    updatedAt: now,
                                },
                            })
                            .returning()
                        return saved ?? null
                    })
                )
                if (row === null) {
                    return yield* Effect.fail(
                        new RuntimeConflict({
                            reason: 'The PITR configuration was not saved',
                        })
                    )
                }
                return toPitrConfig(row)
            })
        )
    }

    updateConfig(databaseId: string, patch: PitrConfigPatch) {
        return wrap(
            'Failed to update the PITR configuration',
            Effect.gen(function* () {
                const database = yield* DatabasePort
                const row = yield* storage(database, (db) =>
                    Effect.gen(function* () {
                        const [updated] = yield* db
                            .update(databasePitrConfig)
                            .set({
                                updatedAt: new Date(),
                                ...(patch.enabled === undefined
                                    ? {}
                                    : { enabled: patch.enabled }),
                                ...(patch.status === undefined
                                    ? {}
                                    : { status: patch.status }),
                                ...(patch.lastArchiveAt === undefined
                                    ? {}
                                    : { lastArchiveAt: patch.lastArchiveAt }),
                                ...(patch.lastArchiveFailure === undefined
                                    ? {}
                                    : {
                                          lastArchiveFailure:
                                              patch.lastArchiveFailure,
                                      }),
                                ...(patch.lastBaseBackupAt === undefined
                                    ? {}
                                    : { lastBaseBackupAt: patch.lastBaseBackupAt }),
                                ...(patch.lastRestoreAt === undefined
                                    ? {}
                                    : { lastRestoreAt: patch.lastRestoreAt }),
                                ...(patch.oldestRecoverableAt === undefined
                                    ? {}
                                    : {
                                          oldestRecoverableAt:
                                              patch.oldestRecoverableAt,
                                      }),
                            })
                            .where(eq(databasePitrConfig.databaseId, databaseId))
                            .returning()
                        return updated ?? null
                    })
                )
                if (row === null) {
                    return yield* Effect.fail(
                        new RuntimeNotFound({
                            reason: `PITR is not configured for database "${databaseId}"`,
                        })
                    )
                }
                return toPitrConfig(row)
            })
        )
    }

    /** Enabled policies whose base interval has elapsed. The scheduler's input. */
    dueConfigs(now: Date) {
        return wrap(
            'Failed to read due PITR policies',
            Effect.gen(function* () {
                const database = yield* DatabasePort
                return yield* storage(database, (db) =>
                    Effect.gen(function* () {
                        const rows = yield* db
                            .select()
                            .from(databasePitrConfig)
                            .where(
                                and(
                                    eq(databasePitrConfig.enabled, true),
                                    sql`coalesce(${databasePitrConfig.lastBaseBackupAt}, ${databasePitrConfig.createdAt}) + (${databasePitrConfig.baseIntervalSeconds} * interval '1 second') <= ${now}`
                                )
                            )
                            .orderBy(
                                asc(databasePitrConfig.lastBaseBackupAt),
                                asc(databasePitrConfig.createdAt)
                            )
                            .limit(50)
                        return rows.map(toPitrConfig)
                    })
                )
            })
        )
    }

    listBaseBackups(databaseId: string) {
        return wrap(
            'Failed to list base backups',
            Effect.gen(function* () {
                const database = yield* DatabasePort
                return yield* storage(database, (db) =>
                    Effect.gen(function* () {
                        const rows = yield* db
                            .select()
                            .from(databaseBaseBackups)
                            .where(eq(databaseBaseBackups.databaseId, databaseId))
                            .orderBy(
                                desc(databaseBaseBackups.startedAt),
                                desc(databaseBaseBackups.createdAt)
                            )
                        return rows.map(toBaseBackup)
                    })
                )
            })
        )
    }

    findBaseBackup(id: string) {
        return wrap(
            'Failed to read the base backup',
            Effect.gen(function* () {
                const database = yield* DatabasePort
                return yield* storage(database, (db) =>
                    Effect.gen(function* () {
                        const [row] = yield* db
                            .select()
                            .from(databaseBaseBackups)
                            .where(eq(databaseBaseBackups.id, id))
                            .limit(1)
                        return row === undefined ? null : toBaseBackup(row)
                    })
                )
            })
        )
    }

    startBaseBackup(input: PitrBaseBackupStart) {
        return wrap(
            'Failed to record the base backup',
            Effect.gen(function* () {
                const database = yield* DatabasePort
                const row = yield* storage(database, (db) =>
                    Effect.gen(function* () {
                        const [created] = yield* db
                            .insert(databaseBaseBackups)
                            .values({
                                id: input.id,
                                databaseId: input.databaseId,
                                status: 'running',
                                startedAt: input.startedAt,
                                storageKey: input.storageKey,
                                archiveVolume: input.archiveVolume,
                                sizeBytes: 0,
                                createdAt: input.startedAt,
                            })
                            .returning()
                        return created ?? null
                    })
                )
                if (row === null) {
                    return yield* Effect.fail(
                        new RuntimeConflict({
                            reason: 'The base backup was not recorded',
                        })
                    )
                }
                return toBaseBackup(row)
            })
        )
    }

    finishBaseBackup(id: string, result: PitrBaseBackupFinish) {
        return wrap(
            'Failed to finish the base backup',
            Effect.gen(function* () {
                const database = yield* DatabasePort
                const row = yield* storage(database, (db) =>
                    Effect.gen(function* () {
                        const [updated] = yield* db
                            .update(databaseBaseBackups)
                            .set({
                                status: result.status,
                                timeline: result.timeline,
                                systemIdentifier: result.systemIdentifier,
                                postgresVersion: result.postgresVersion,
                                startLsn: result.startLsn,
                                stopLsn: result.stopLsn,
                                stoppedAt: result.stoppedAt,
                                checksum: result.checksum,
                                sizeBytes: result.sizeBytes,
                                firstWalSegment: result.firstWalSegment,
                                lastWalSegment: result.lastWalSegment,
                                error: result.error,
                            })
                            .where(eq(databaseBaseBackups.id, id))
                            .returning()
                        return updated ?? null
                    })
                )
                if (row === null) {
                    return yield* Effect.fail(
                        new RuntimeNotFound({
                            reason: `Base backup "${id}" was not found`,
                        })
                    )
                }
                return toBaseBackup(row)
            })
        )
    }

    markBaseBackupsPruned(ids: readonly string[], prunedAt: Date) {
        return wrap(
            'Failed to prune base backups',
            Effect.gen(function* () {
                if (ids.length === 0) return 0
                const database = yield* DatabasePort
                return yield* storage(database, (db) =>
                    Effect.gen(function* () {
                        const rows = yield* db
                            .update(databaseBaseBackups)
                            .set({ status: 'pruned', prunedAt })
                            .where(inArray(databaseBaseBackups.id, [...ids]))
                            .returning({ id: databaseBaseBackups.id })
                        return rows.length
                    })
                )
            })
        )
    }

    listWalSegments(databaseId: string) {
        return wrap(
            'Failed to list WAL segments',
            Effect.gen(function* () {
                const database = yield* DatabasePort
                return yield* storage(database, (db) =>
                    Effect.gen(function* () {
                        const rows = yield* db
                            .select()
                            .from(databaseWalSegments)
                            .where(eq(databaseWalSegments.databaseId, databaseId))
                            .orderBy(
                                asc(databaseWalSegments.timeline),
                                asc(databaseWalSegments.segment)
                            )
                        return rows.map(toWalSegment)
                    })
                )
            })
        )
    }

    upsertWalSegments(
        databaseId: string,
        segments: readonly {
            readonly timeline: number
            readonly segment: string
            readonly startLsn: string
            readonly endLsn: string
            readonly sizeBytes: number
            readonly archivedAt: Date
        }[]
    ) {
        return wrap(
            'Failed to record archived WAL segments',
            Effect.gen(function* () {
                if (segments.length === 0) return []
                const database = yield* DatabasePort
                return yield* storage(database, (db) =>
                    Effect.gen(function* () {
                        const rows = yield* db
                            .insert(databaseWalSegments)
                            .values(
                                segments.map((segment) => ({
                                    id: randomUUID(),
                                    databaseId,
                                    timeline: segment.timeline,
                                    segment: segment.segment,
                                    startLsn: segment.startLsn,
                                    endLsn: segment.endLsn,
                                    status: 'archived' as const,
                                    sizeBytes: segment.sizeBytes,
                                    archivedAt: segment.archivedAt,
                                    createdAt: new Date(),
                                }))
                            )
                            .onConflictDoUpdate({
                                target: [
                                    databaseWalSegments.databaseId,
                                    databaseWalSegments.timeline,
                                    databaseWalSegments.segment,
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
                        return rows.map(toWalSegment)
                    })
                )
            })
        )
    }

    /** Segments recorded but no longer present on the archive volume. */
    markWalSegmentsMissing(databaseId: string, present: ReadonlySet<string>) {
        return wrap(
            'Failed to mark missing WAL segments',
            Effect.gen(function* () {
                const database = yield* DatabasePort
                return yield* storage(database, (db) =>
                    Effect.gen(function* () {
                        const rows = yield* db
                            .select({
                                id: databaseWalSegments.id,
                                timeline: databaseWalSegments.timeline,
                                segment: databaseWalSegments.segment,
                                status: databaseWalSegments.status,
                            })
                            .from(databaseWalSegments)
                            .where(
                                and(
                                    eq(databaseWalSegments.databaseId, databaseId),
                                    ne(databaseWalSegments.status, 'pruned'),
                                    ne(databaseWalSegments.status, 'missing')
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
                        const updated = yield* db
                            .update(databaseWalSegments)
                            .set({ status: 'missing' })
                            .where(inArray(databaseWalSegments.id, missing))
                            .returning({ id: databaseWalSegments.id })
                        return updated.length
                    })
                )
            })
        )
    }

    markWalSegmentsPruned(
        databaseId: string,
        segments: readonly {
            readonly timeline: number
            readonly segment: string
        }[],
        prunedAt: Date
    ) {
        return wrap(
            'Failed to prune WAL segments',
            Effect.gen(function* () {
                if (segments.length === 0) return 0
                const database = yield* DatabasePort
                return yield* storage(database, (db) =>
                    Effect.gen(function* () {
                        const match = segments.map((segment) =>
                            and(
                                eq(databaseWalSegments.timeline, segment.timeline),
                                eq(databaseWalSegments.segment, segment.segment)
                            )
                        )
                        const rows = yield* db
                            .update(databaseWalSegments)
                            .set({ status: 'pruned', prunedAt })
                            .where(
                                and(
                                    eq(databaseWalSegments.databaseId, databaseId),
                                    or(...match)
                                )
                            )
                            .returning({ id: databaseWalSegments.id })
                        return rows.length
                    })
                )
            })
        )
    }

    recordRestorePoint(input: PitrRestorePointInput) {
        return wrap(
            'Failed to record the restore request',
            Effect.gen(function* () {
                const database = yield* DatabasePort
                const row = yield* storage(database, (db) =>
                    Effect.gen(function* () {
                        const [created] = yield* db
                            .insert(databaseRestorePoints)
                            .values({
                                id: randomUUID(),
                                databaseId: input.databaseId,
                                status: 'running',
                                targetTime: input.targetTime,
                                baseBackupId: input.baseBackupId,
                                plan: input.plan,
                                requestedAt: new Date(),
                                createdAt: new Date(),
                            })
                            .returning()
                        return created ?? null
                    })
                )
                if (row === null) {
                    return yield* Effect.fail(
                        new RuntimeConflict({
                            reason: 'The restore request was not recorded',
                        })
                    )
                }
                return row.id
            })
        )
    }

    finishRestorePoint(
        id: string,
        result: {
            readonly status: 'completed' | 'failed'
            readonly verification: Record<string, unknown> | null
            readonly error: string | null
        }
    ) {
        return wrap(
            'Failed to finish the restore request',
            Effect.gen(function* () {
                const database = yield* DatabasePort
                return yield* storage(database, (db) =>
                    Effect.gen(function* () {
                        yield* db
                            .update(databaseRestorePoints)
                            .set({
                                status: result.status,
                                verification: result.verification,
                                error: result.error,
                                finishedAt: new Date(),
                            })
                            .where(eq(databaseRestorePoints.id, id))
                    })
                )
            })
        )
    }
}

export class PitrStore extends Context.Service<PitrStore, PitrStoreShape>()(
    'runtime/PitrStore'
) {
    static readonly live: PitrStoreShape = new PitrStoreImpl()
}

export type PitrRestorePointRecord = RestorePointRow
