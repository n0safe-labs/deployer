import { randomBytes, randomUUID } from 'node:crypto'

import { Context, Effect, Result } from 'effect'

import type { SwarmServiceSpecInput } from '@deployer/contracts-entities'
import {
    DockerEngine,
    type CreateContainerOptions,
    type DockerEngineShape,
} from '@deployer/docker'
import type {
    DatabasePitrBaseBackup,
    DatabasePitrRestorePlan,
    DatabasePitrRestoreResult,
    DatabasePitrWalSegment,
    DatabasePitrWalStatusResponse,
} from '@deployer/runtime-contracts'

import {
    RuntimeConflict,
    RuntimeInvalid,
    RuntimeNotFound,
} from '../../../../core/runtime.errors'
import {
    DATABASE_DATA_PATHS,
    MANAGED_DATABASE_OVERLAY,
    buildManagedDatabaseSpec,
    managedDatabaseTargetServiceName,
} from '../../managed-database/managed-database.rules'
import {
    PITR_EXTRACT_SCRIPT,
    PITR_WAL_ARCHIVE_PATH,
    assertPitrArchiveDestination,
    assertPitrArchiveVolume,
    assertPitrEngine,
    assertPitrServiceLayout,
    assertPitrStorageKey,
    buildPitrStatus,
    parsePitrArchiveListing,
    parsePitrArchiverState,
    parsePitrBaseBackupManifest,
    parsePitrSha256,
    parsePitrSizeBytes,
    pitrArchiveVolumeName,
    pitrBaseBackupStorageKey,
    pitrScratchVolumeName,
    planPitrRetention,
    planPitrRestore,
    readServiceMounts,
    safePitrError,
    safePitrFailureSentence,
    walSegmentName,
    type PitrArchiverState,
    type PitrConfigRecord,
} from '../../pitr/pitr.rules'
import { PitrStore } from '../../repositories/pitr.repository'

import { ManagedDatabaseService } from '../managed-database/managed-database.service'

import type {
    PitrConfigPatch,
    PitrDatabaseRecord,
} from '../../repositories/pitr.repository'

export type PitrServiceShape = PitrServiceImpl

type OneShotResult = {
    readonly exitCode: number
    readonly output: string
}

type RecoveryVerification = {
    readonly systemIdentifier: string | null
    readonly timeline: number
    readonly inRecovery: boolean
    readonly canary: boolean
}

type PreparedRestore = {
    readonly scratchVolume: string
    readonly recoveryContainerId: string
    readonly verification: RecoveryVerification
    readonly verifiedAt: Date
}

type BaseBackupMetadata = {
    readonly timeline: number
    readonly startLsn: string
    readonly stopLsn: string
    readonly checksum: string
    readonly sizeBytes: number
    readonly firstWalSegment: string | null
    readonly lastWalSegment: string | null
}

function reasonOf(cause: unknown): string {
    if (
        cause !== null &&
        typeof cause === 'object' &&
        'reason' in cause &&
        typeof (cause as { reason?: unknown }).reason === 'string'
    ) {
        return (cause as { reason: string }).reason
    }
    return cause instanceof Error ? cause.message : String(cause)
}

function activePublicPort(
    row: Pick<PitrDatabaseRecord, 'publicPort' | 'publicPortExpiresAt'>,
    now: Date
): number | null {
    if (row.publicPort === null) return null
    if (row.publicPortExpiresAt === null) return row.publicPort
    return row.publicPortExpiresAt.getTime() > now.getTime()
        ? row.publicPort
        : null
}

function sourceCause(cause: unknown): string {
    return safePitrError(reasonOf(cause), '')
}

/**
 * PITR for a platform-managed Postgres database (design 44, phases 1–2).
 *
 * The service owns one operation at a time per database: a base backup and a
 * restore must not run together, and two restores must not race the cutover.
 * That guard is process-local on purpose — the volume and the Swarm service
 * are the durable state; a second runtime instance would race it, and phase 4
 * (a leader lease) is where cross-node coordination belongs.
 *
 * ── THE SAFETY PROPERTY ────────────────────────────────────────────────────
 * A restore NEVER touches the live service before the scratch recovery has
 * passed `pg_isready`, the system identifier, the timeline, `pg_is_in_recovery`
 * and a canary query. A failed verification removes the scratch resources and
 * leaves the live service exactly as it was.
 */
export class PitrServiceImpl {
    private readonly active = new Set<string>()

    private now(): Date {
        return this.options.now?.() ?? new Date()
    }

    constructor(
        private readonly options: {
            readonly now?: () => Date
        } = {}
    ) {}

    status(databaseId: string) {
        return Effect.gen({ self: this }, function* () {
            const database = yield* this.loadDatabase(databaseId)
            const config = yield* this.readConfig(databaseId)
            const docker = yield* DockerEngine
            const loaded = yield* this.loadSegments(
                docker,
                database,
                config
            ).pipe(
                Effect.catchCause((cause) =>
                    Effect.logWarning(
                        `PITR archive scan for database ${databaseId} failed: ${sourceCause(cause)}`
                    ).pipe(
                        Effect.as({
                            config,
                            segments: [] as DatabasePitrWalSegment[],
                        })
                    )
                )
            )
            const refreshed = yield* this.refreshArchiveState(
                docker,
                database,
                loaded.config,
                loaded.segments
            ).pipe(Effect.catch(() => Effect.succeed(loaded.config)))
            const bases = yield* this.listBases(databaseId)
            const segments =
                loaded.segments.length === 0 && refreshed !== null
                    ? yield* this.storeSegments(databaseId)
                    : loaded.segments
            return buildPitrStatus({
                databaseId,
                engine: database.engine,
                config: refreshed,
                bases,
                segments,
            })
        })
    }

    enable(
        databaseId: string,
        input: {
            readonly archiveDestination: string
            readonly baseIntervalSeconds: number
            readonly baseRetentionDays: number
            readonly walRetentionDays: number
        }
    ) {
        return this.exclusive(
            databaseId,
            'enable PITR',
            Effect.gen({ self: this }, function* () {
                const database = yield* this.loadDatabase(databaseId)
                yield* Effect.try({
                    try: () => {
                        assertPitrEngine(database.engine)
                    },
                    catch: (cause) =>
                        new RuntimeInvalid({ reason: reasonOf(cause) }),
                })
                yield* Effect.try({
                    try: () => {
                        assertPitrArchiveDestination(input.archiveDestination)
                    },
                    catch: (cause) =>
                        new RuntimeInvalid({ reason: reasonOf(cause) }),
                })
                const existing = yield* this.readConfig(databaseId)
                const archiveVolume =
                    existing?.archiveVolume ??
                    pitrArchiveVolumeName(database.id)
                yield* Effect.try({
                    try: () => {
                        assertPitrArchiveVolume(
                            database.volumeName,
                            archiveVolume
                        )
                    },
                    catch: (cause) =>
                        new RuntimeInvalid({ reason: reasonOf(cause) }),
                })
                const docker = yield* DockerEngine
                const layout = yield* this.inspectLayout(docker, database)
                yield* Effect.try({
                    try: () => {
                        assertPitrServiceLayout({
                            mounts: layout,
                            dataVolume: database.volumeName,
                            archiveVolume,
                            dataPath: DATABASE_DATA_PATHS.postgres,
                        })
                    },
                    catch: (cause) =>
                        new RuntimeInvalid({ reason: reasonOf(cause) }),
                })

                const applied = yield* Effect.gen({ self: this }, function* () {
                    yield* docker.volumes.ensure(archiveVolume)
                    yield* this.ensureArchiveOwnership(
                        docker,
                        database,
                        archiveVolume
                    )
                    const spec = this.buildSpec(database, {
                        dataVolume: database.volumeName,
                        archiveVolume,
                    })
                    yield* docker.swarmServices.reconcile(spec)
                }).pipe(Effect.result)

                if (Result.isFailure(applied)) {
                    const reason = sourceCause(applied.failure)
                    const failed = yield* this.saveConfig(databaseId, {
                        enabled: false,
                        status: 'failed',
                        archiveVolume,
                        archiveDestination: input.archiveDestination,
                        baseIntervalSeconds: input.baseIntervalSeconds,
                        baseRetentionDays: input.baseRetentionDays,
                        walRetentionDays: input.walRetentionDays,
                    }).pipe(Effect.catch(() => Effect.succeed(null)))
                    if (failed !== null) {
                        yield* this.updateConfig(databaseId, {
                            lastArchiveFailure: reason,
                        }).pipe(Effect.ignore)
                    }
                    return yield* Effect.fail(
                        new RuntimeConflict({
                            reason: `PITR could not be enabled: ${reason}`,
                        })
                    )
                }

                yield* this.saveConfig(databaseId, {
                    enabled: true,
                    status: 'active',
                    archiveVolume,
                    archiveDestination: input.archiveDestination,
                    baseIntervalSeconds: input.baseIntervalSeconds,
                    baseRetentionDays: input.baseRetentionDays,
                    walRetentionDays: input.walRetentionDays,
                })
                yield* this.updateConfig(databaseId, {
                    lastArchiveFailure: null,
                }).pipe(Effect.ignore)
                return yield* this.status(databaseId)
            })
        )
    }

    disable(databaseId: string) {
        return this.exclusive(
            databaseId,
            'disable PITR',
            Effect.gen({ self: this }, function* () {
                const database = yield* this.loadDatabase(databaseId)
                const config = yield* this.readConfig(databaseId)
                if (config === null) {
                    return yield* this.status(databaseId)
                }
                if (database.engine === 'postgres') {
                    const docker = yield* DockerEngine
                    const applied = yield* Effect.gen(
                        { self: this },
                        function* () {
                            const spec = this.buildSpec(database, {
                                dataVolume: database.volumeName,
                            })
                            yield* docker.swarmServices.reconcile(spec)
                        }
                    ).pipe(Effect.result)
                    if (Result.isFailure(applied)) {
                        yield* this.updateConfig(databaseId, {
                            status: 'failed',
                            lastArchiveFailure: sourceCause(applied.failure),
                        }).pipe(Effect.ignore)
                        return yield* Effect.fail(
                            new RuntimeConflict({
                                reason: `PITR could not be disabled: ${sourceCause(applied.failure)}`,
                            })
                        )
                    }
                }
                yield* this.updateConfig(databaseId, {
                    enabled: false,
                    status: 'disabled',
                })
                // The archive volume and its rows are deliberately KEPT: disabling
                // archiving is not a data-destruction primitive, and those points
                // are still recoverable.
                return yield* this.status(databaseId)
            })
        )
    }

    walStatus(databaseId: string) {
        return Effect.gen({ self: this }, function* () {
            const database = yield* this.loadDatabase(databaseId)
            const config = yield* this.readConfig(databaseId)
            const docker = yield* DockerEngine
            const loaded = yield* this.loadSegments(
                docker,
                database,
                config
            ).pipe(
                Effect.catch(() =>
                    Effect.succeed({
                        config,
                        segments: [] as DatabasePitrWalSegment[],
                    })
                )
            )
            const segments =
                loaded.segments.length === 0
                    ? yield* this.storeSegments(databaseId)
                    : loaded.segments
            const bases = yield* this.listBases(databaseId)
            const refreshed = yield* this.refreshArchiveState(
                docker,
                database,
                loaded.config,
                segments
            ).pipe(Effect.catch(() => Effect.succeed(loaded.config)))
            return this.walStatusOf(
                databaseId,
                database.engine,
                bases,
                segments,
                refreshed
            )
        })
    }

    startBaseBackup(databaseId: string) {
        return this.exclusive(
            databaseId,
            'start a base backup',
            Effect.gen({ self: this }, function* () {
                const database = yield* this.loadDatabase(databaseId)
                yield* Effect.try({
                    try: () => {
                        assertPitrEngine(database.engine)
                    },
                    catch: (cause) =>
                        new RuntimeInvalid({ reason: reasonOf(cause) }),
                })
                const config = yield* this.readConfig(databaseId)
                if (!config?.enabled) {
                    return yield* Effect.fail(
                        new RuntimeInvalid({
                            reason: 'PITR is not enabled for this database; enable it before taking a base backup',
                        })
                    )
                }
                const docker = yield* DockerEngine
                const startedAt = this.now()
                const baseBackupId = randomUUID()
                const storageKey = pitrBaseBackupStorageKey(baseBackupId)
                const store = yield* PitrStore
                yield* store.startBaseBackup({
                    id: baseBackupId,
                    databaseId,
                    storageKey,
                    archiveVolume: config.archiveVolume,
                    startedAt,
                })

                const backup = yield* this.runBaseBackup(
                    docker,
                    database,
                    config,
                    storageKey
                )
                const stoppedAt = this.now()
                if (!backup.ok) {
                    yield* this.removeArchivePath(
                        docker,
                        database.image,
                        config.archiveVolume,
                        storageKey
                    ).pipe(Effect.ignore)
                    const failed = yield* store.finishBaseBackup(baseBackupId, {
                        status: 'failed',
                        timeline: null,
                        systemIdentifier: null,
                        postgresVersion: null,
                        startLsn: null,
                        stopLsn: null,
                        stoppedAt,
                        checksum: null,
                        sizeBytes: 0,
                        firstWalSegment: null,
                        lastWalSegment: null,
                        error: backup.error,
                    })
                    return failed
                }

                const live = yield* this.liveDatabaseInfo(
                    docker,
                    database
                ).pipe(Effect.catch(() => Effect.succeed(null)))
                const completed = yield* store.finishBaseBackup(baseBackupId, {
                    status: 'completed',
                    timeline: backup.backup.timeline,
                    systemIdentifier: live?.systemIdentifier ?? null,
                    postgresVersion: live?.postgresVersion ?? null,
                    startLsn: backup.backup.startLsn,
                    stopLsn: backup.backup.stopLsn,
                    stoppedAt,
                    checksum: backup.backup.checksum,
                    sizeBytes: backup.backup.sizeBytes,
                    firstWalSegment: backup.backup.firstWalSegment,
                    lastWalSegment: backup.backup.lastWalSegment,
                    error: null,
                })

                yield* this.syncArchive(docker, database, config).pipe(
                    Effect.catchCause((cause) =>
                        Effect.logWarning(
                            `The WAL archive could not be scanned after base backup ${baseBackupId}: ${sourceCause(cause)}`
                        )
                    )
                )
                yield* this.prune(
                    docker,
                    database,
                    config,
                    baseBackupId,
                    stoppedAt
                ).pipe(
                    Effect.catchCause((cause) =>
                        Effect.logWarning(
                            `PITR retention after base backup ${baseBackupId} failed: ${sourceCause(cause)}`
                        )
                    )
                )
                return completed
            })
        )
    }

    planRestore(databaseId: string, input: { readonly targetTime: Date }) {
        return Effect.gen({ self: this }, function* () {
            const database = yield* this.loadDatabase(databaseId)
            yield* Effect.try({
                try: () => {
                    assertPitrEngine(database.engine)
                },
                catch: (cause) =>
                    new RuntimeInvalid({ reason: reasonOf(cause) }),
            })
            const config = yield* this.readConfig(databaseId)
            const docker = yield* DockerEngine
            yield* this.syncArchive(docker, database, config).pipe(
                Effect.catch(() => Effect.void)
            )
            const bases = yield* this.listBases(databaseId)
            const segments = yield* this.storeSegments(databaseId)
            const planned = planPitrRestore({
                databaseId,
                targetTime: input.targetTime,
                bases,
                segments,
            })
            if (!planned.ok) {
                return yield* Effect.fail(
                    new RuntimeInvalid({ reason: planned.reason })
                )
            }
            return planned.plan
        })
    }

    executeRestore(
        databaseId: string,
        input: { readonly targetTime: Date; readonly confirm: boolean }
    ) {
        return this.exclusive(
            databaseId,
            'restore to a point in time',
            Effect.gen({ self: this }, function* () {
                if (!input.confirm) {
                    return yield* Effect.fail(
                        new RuntimeInvalid({
                            reason: 'A point-in-time restore replaces the live database; pass confirm: true to proceed',
                        })
                    )
                }
                const database = yield* this.loadDatabase(databaseId)
                yield* Effect.try({
                    try: () => {
                        assertPitrEngine(database.engine)
                    },
                    catch: (cause) =>
                        new RuntimeInvalid({ reason: reasonOf(cause) }),
                })
                const config = yield* this.readConfig(databaseId)
                const docker = yield* DockerEngine
                yield* this.syncArchive(docker, database, config).pipe(
                    Effect.catch(() => Effect.void)
                )
                const bases = yield* this.listBases(databaseId)
                const segments = yield* this.storeSegments(databaseId)
                const planned = planPitrRestore({
                    databaseId,
                    targetTime: input.targetTime,
                    bases,
                    segments,
                })
                if (!planned.ok) {
                    return yield* Effect.fail(
                        new RuntimeInvalid({ reason: planned.reason })
                    )
                }
                const plan = planned.plan
                const baseBackup = bases.find(
                    (base) => base.id === plan.baseBackupId
                )
                if (baseBackup === undefined) {
                    return yield* Effect.fail(
                        new RuntimeInvalid({
                            reason: 'The planned base backup no longer exists',
                        })
                    )
                }
                const store = yield* PitrStore
                const restorePointId = yield* store.recordRestorePoint({
                    databaseId,
                    targetTime: input.targetTime,
                    baseBackupId: baseBackup.id,
                    plan: planAsRecord(plan),
                })

                const prepared = yield* this.prepareRestore(
                    docker,
                    database,
                    baseBackup,
                    plan
                ).pipe(Effect.result)
                if (Result.isFailure(prepared)) {
                    const reason = sourceCause(prepared.failure)
                    yield* store.finishRestorePoint(restorePointId, {
                        status: 'failed',
                        verification: null,
                        error: reason,
                    })
                    return yield* Effect.fail(
                        new RuntimeConflict({
                            reason: `The restore could not be verified; the live database was not touched: ${reason}`,
                        })
                    )
                }
                const restore = prepared.success

                // The recovery container must be stopped before its scratch volume
                // becomes the live data volume. Everything below this line is the
                // only part of a restore that can touch the live service.
                yield* docker.containers
                    .remove(restore.recoveryContainerId)
                    .pipe(
                        Effect.mapError(
                            (cause) =>
                                new RuntimeConflict({
                                    reason: `The recovery container could not be stopped: ${sourceCause(cause)}`,
                                })
                        )
                    )

                const cutover = yield* this.cutOver(
                    docker,
                    database,
                    config,
                    restore.scratchVolume
                ).pipe(Effect.result)
                if (Result.isFailure(cutover)) {
                    yield* store.finishRestorePoint(restorePointId, {
                        status: 'failed',
                        verification: verificationRecord(restore.verification),
                        error: sourceCause(cutover.failure),
                    })
                    return yield* Effect.fail(
                        new RuntimeConflict({
                            reason: `The restore was verified but the cutover failed: ${sourceCause(cutover.failure)}`,
                        })
                    )
                }

                const restoredAt = this.now()
                yield* this.updateConfig(databaseId, {
                    status: 'active',
                    lastRestoreAt: restoredAt,
                }).pipe(Effect.ignore)
                yield* store.finishRestorePoint(restorePointId, {
                    status: 'completed',
                    verification: verificationRecord(restore.verification),
                    error: null,
                    recoveredVolume: restore.scratchVolume,
                    previousVolume: database.volumeName,
                    timeline: restore.verification.timeline,
                    systemIdentifier: restore.verification.systemIdentifier,
                })
                const result: DatabasePitrRestoreResult = {
                    databaseId,
                    targetTime: input.targetTime,
                    plan,
                    recoveredVolume: restore.scratchVolume,
                    previousVolume: database.volumeName,
                    timeline: restore.verification.timeline,
                    systemIdentifier: restore.verification.systemIdentifier,
                    verifiedAt: restore.verifiedAt,
                    restoredAt,
                    message: `Restored to ${input.targetTime.toISOString()} on timeline ${String(restore.verification.timeline)}; the previous volume '${database.volumeName}' was kept`,
                }
                return result
            })
        )
    }

    /** Persisted restore history, newest first; never carries a credential. */
    restoreHistory(databaseId: string, limit = 25) {
        return Effect.gen({ self: this }, function* () {
            const database = yield* this.loadDatabase(databaseId)
            const store = yield* PitrStore
            return {
                databaseId,
                engine: database.engine,
                restores: yield* store.listRestorePoints(databaseId, limit),
            }
        })
    }

    /**
     * Roll back to the previous volume kept by a completed restore point.
     *
     * Requires `confirm: true`; Postgres only (typed `engine_unsupported`
     * otherwise); the selected restore point must belong to this database,
     * be completed, and still have a previous volume present in Docker. The
     * service is reconciled back onto that volume, the database volume pointer
     * updated, and the restore point marked `rolled_back` with audit fields.
     */
    rollback(
        databaseId: string,
        input: {
            readonly restorePointId?: string
            readonly confirm: boolean
            readonly actor: string | null
        }
    ) {
        return this.exclusive(
            databaseId,
            'roll back a point-in-time restore',
            Effect.gen({ self: this }, function* () {
                if (!input.confirm) {
                    return yield* Effect.fail(
                        new RuntimeInvalid({
                            reason: 'confirmation_required: a point-in-time rollback replaces the live volume; pass confirm: true to proceed',
                        })
                    )
                }
                const database = yield* this.loadDatabase(databaseId)
                if (database.engine !== 'postgres') {
                    return yield* Effect.fail(
                        new RuntimeInvalid({
                            reason: `engine_unsupported: point-in-time rollback is only available for Postgres databases, not '${database.engine}'`,
                        })
                    )
                }
                const store = yield* PitrStore
                const point =
                    input.restorePointId === undefined
                        ? yield* store.latestRollbackableRestorePoint(
                              databaseId
                          )
                        : yield* store.findRestorePoint(input.restorePointId)
                if (point === null) {
                    return yield* Effect.fail(
                        new RuntimeNotFound({
                            reason:
                                input.restorePointId === undefined
                                    ? `restore_point_unavailable: database "${database.name}" has no completed restore point with a kept previous volume to roll back to`
                                    : `restore_point_unavailable: restore point "${input.restorePointId}" was not found`,
                        })
                    )
                }
                if (point.databaseId !== database.id) {
                    return yield* Effect.fail(
                        new RuntimeNotFound({
                            reason: `restore_point_unavailable: restore point "${point.id}" does not belong to database "${database.name}"`,
                        })
                    )
                }
                if (point.status !== 'completed') {
                    return yield* Effect.fail(
                        new RuntimeConflict({
                            reason: `restore_point_unavailable: restore point "${point.id}" is ${point.status}; only a completed restore point can be rolled back`,
                        })
                    )
                }
                const previousVolume = point.previousVolume
                if (previousVolume === null || previousVolume.length === 0) {
                    return yield* Effect.fail(
                        new RuntimeConflict({
                            reason: `restore_point_unavailable: restore point "${point.id}" recorded no previous volume`,
                        })
                    )
                }
                const docker = yield* DockerEngine
                const volumeExists = yield* docker.volumes
                    .inspect(previousVolume)
                    .pipe(
                        Effect.as(true),
                        Effect.catchTag('DockerNotFound', () =>
                            Effect.succeed(false)
                        ),
                        Effect.catch(() => Effect.succeed(false))
                    )
                if (!volumeExists) {
                    return yield* Effect.fail(
                        new RuntimeConflict({
                            reason: `restore_point_unavailable: previous volume "${previousVolume}" no longer exists; the rollback cannot restore it`,
                        })
                    )
                }
                const config = yield* this.readConfig(databaseId)
                const leftVolume = database.volumeName
                const serviceName = managedDatabaseTargetServiceName(database)
                const applied = yield* Effect.gen({ self: this }, function* () {
                    yield* docker.swarmServices
                        .scale(serviceName, 0)
                        .pipe(Effect.ignore)
                    yield* this.waitForNoRunningTasks(docker, serviceName)
                    const next = this.buildSpec(database, {
                        dataVolume: previousVolume,
                        ...(config === null
                            ? {}
                            : { archiveVolume: config.archiveVolume }),
                    })
                    yield* docker.swarmServices.reconcile(next)
                    yield* store.updateDatabaseVolumeName(
                        database.id,
                        previousVolume
                    )
                }).pipe(Effect.result)
                if (Result.isFailure(applied)) {
                    return yield* Effect.fail(
                        new RuntimeConflict({
                            reason: `The point-in-time rollback failed before cutover: ${sourceCause(applied.failure)}`,
                        })
                    )
                }
                const rolledBackAt = this.now()
                yield* store.markRestorePointRolledBack({
                    id: point.id,
                    rolledBackAt,
                    rollbackRequestedBy: input.actor,
                    error: null,
                })
                return {
                    databaseId,
                    restorePointId: point.id,
                    restoredVolume: previousVolume,
                    leftVolume,
                    rolledBackAt,
                    message: `Rolled back to volume '${previousVolume}' kept by restore point ${point.id}; volume '${leftVolume}' was left in place`,
                }
            })
        )
    }

    // ── Loading ─────────────────────────────────────────────────────────────

    private loadDatabase(databaseId: string) {
        return Effect.gen(function* () {
            const store = yield* PitrStore
            const database = yield* store.findDatabase(databaseId)
            if (database === null) {
                return yield* Effect.fail(
                    new RuntimeNotFound({
                        reason: `Managed database "${databaseId}" was not found`,
                    })
                )
            }
            return database
        })
    }

    private readConfig(databaseId: string) {
        return Effect.gen(function* () {
            const store = yield* PitrStore
            return yield* store.findConfig(databaseId)
        })
    }

    private listBases(databaseId: string) {
        return Effect.gen(function* () {
            const store = yield* PitrStore
            return yield* store.listBaseBackups(databaseId)
        })
    }

    private storeSegments(databaseId: string) {
        return Effect.gen(function* () {
            const store = yield* PitrStore
            return yield* store.listWalSegments(databaseId)
        })
    }

    private saveConfig(
        databaseId: string,
        input: {
            readonly enabled: boolean
            readonly status: PitrConfigRecord['status']
            readonly archiveVolume: string
            readonly archiveDestination: string
            readonly baseIntervalSeconds: number
            readonly baseRetentionDays: number
            readonly walRetentionDays: number
        }
    ) {
        return Effect.gen(function* () {
            const store = yield* PitrStore
            return yield* store.upsertConfig({ databaseId, ...input })
        })
    }

    private updateConfig(databaseId: string, patch: PitrConfigPatch) {
        return Effect.gen(function* () {
            const store = yield* PitrStore
            return yield* store.updateConfig(databaseId, patch)
        })
    }

    /** Inspect the service layout; a service that does not exist yet is fine. */
    private inspectLayout(
        docker: DockerEngineShape,
        database: PitrDatabaseRecord
    ) {
        return Effect.gen(function* () {
            const serviceName = managedDatabaseTargetServiceName(database)
            const inspected = yield* docker.swarmServices
                .inspect(serviceName)
                .pipe(Effect.catch(() => Effect.succeed(null)))
            if (inspected === null) return []
            return readServiceMounts(inspected)
        })
    }

    private buildSpec(
        database: PitrDatabaseRecord,
        input: {
            readonly dataVolume: string
            readonly archiveVolume?: string
        }
    ): SwarmServiceSpecInput {
        const publicPort = activePublicPort(database, this.now())
        const pitr =
            input.archiveVolume === undefined
                ? undefined
                : { archiveVolume: input.archiveVolume }
        return buildManagedDatabaseSpec({
            engine: database.engine,
            serviceName: managedDatabaseTargetServiceName(database),
            image: database.image,
            port: database.port,
            volumeName: input.dataVolume,
            databaseName: database.databaseName,
            username: database.username,
            password: database.password,
            publicPort,
            labels: { 'deployer.database_id': database.id },
            ...(pitr === undefined ? {} : { pitr }),
        })
    }

    // ── WAL archive scanning ────────────────────────────────────────────────

    private loadSegments(
        docker: DockerEngineShape,
        database: PitrDatabaseRecord,
        config: PitrConfigRecord | null
    ) {
        return Effect.gen({ self: this }, function* () {
            if (config === null) {
                return {
                    config,
                    segments: yield* this.storeSegments(database.id),
                }
            }
            const refreshed = yield* this.syncArchive(docker, database, config)
            return {
                config: refreshed.config,
                segments: refreshed.segments,
            }
        })
    }

    private syncArchive(
        docker: DockerEngineShape,
        database: PitrDatabaseRecord,
        config: PitrConfigRecord | null
    ) {
        return Effect.gen({ self: this }, function* () {
            if (config === null) {
                return {
                    config,
                    segments: yield* this.storeSegments(database.id),
                }
            }
            const listed = yield* this.listArchiveFiles(
                docker,
                database,
                config.archiveVolume
            )
            if (listed !== null) {
                const store = yield* PitrStore
                yield* store.upsertWalSegments(database.id, listed)
                yield* store.markWalSegmentsMissing(
                    database.id,
                    new Set(
                        listed.map(
                            (segment) =>
                                `${String(segment.timeline)}:${segment.segment}`
                        )
                    )
                )
            }
            const segments = yield* this.storeSegments(database.id)
            const lastArchivedAt = segments
                .filter(
                    (segment) =>
                        segment.status === 'archived' &&
                        segment.archivedAt !== null
                )
                .flatMap((segment) =>
                    segment.archivedAt === null ? [] : [segment.archivedAt]
                )
                .sort((left, right) => right.getTime() - left.getTime())[0]
            let refreshed = config
            if (
                lastArchivedAt !== undefined &&
                lastArchivedAt.getTime() !== config.lastArchiveAt?.getTime()
            ) {
                refreshed = yield* this.updateConfig(database.id, {
                    lastArchiveAt: lastArchivedAt,
                    ...(config.enabled ? { status: 'active' as const } : {}),
                }).pipe(Effect.catch(() => Effect.succeed(config)))
            }
            return { config: refreshed, segments }
        })
    }

    private listArchiveFiles(
        docker: DockerEngineShape,
        database: PitrDatabaseRecord,
        archiveVolume: string
    ) {
        return Effect.gen({ self: this }, function* () {
            const result = yield* this.runOneShot(docker, {
                Image: database.image,
                Cmd: [
                    'sh',
                    '-c',
                    'cd /wal-archive 2>/dev/null || exit 0; for f in *; do [ -f "$f" ] && stat -c "%n|%s|%Y" "$f"; done',
                ],
                Labels: { 'deployer.command': 'pitr-wal-scan' },
                HostConfig: {
                    AutoRemove: false,
                    NetworkMode: 'none',
                    Mounts: [
                        {
                            Type: 'volume',
                            Source: archiveVolume,
                            Target: PITR_WAL_ARCHIVE_PATH,
                            ReadOnly: true,
                        },
                    ],
                },
                Tty: false,
            })
            if (result.exitCode !== 0) return null
            return parsePitrArchiveListing(result.output)
        }).pipe(
            Effect.catchCause((cause) =>
                Effect.logWarning(
                    `The PITR archive volume could not be listed: ${sourceCause(cause)}`
                ).pipe(Effect.as(null))
            )
        )
    }

    /** Read `pg_stat_archiver` from the live task, when it is running. */
    private readArchiverState(
        docker: DockerEngineShape,
        database: PitrDatabaseRecord
    ) {
        return Effect.gen({ self: this }, function* () {
            const running = yield* (yield* ManagedDatabaseService)
                .findRunningContainer(database.id)
                .pipe(Effect.catch(() => Effect.succeed(null)))
            if (running === null) return null
            const result = yield* docker.exec.capture(running.containerId, [
                'sh',
                '-c',
                'PGPASSWORD="$POSTGRES_PASSWORD" psql -U "$POSTGRES_USER" -d "$POSTGRES_DB" -tA -F "|" -c "$1"',
                'pitr-archiver',
                [
                    'SELECT',
                    "coalesce(last_archived_wal, ''),",
                    "coalesce(to_char(last_archived_time AT TIME ZONE 'UTC', 'YYYY-MM-DD\"T\"HH24:MI:SS.MS\"Z\"'), ''),",
                    'failed_count,',
                    "coalesce(last_failed_wal, ''),",
                    "coalesce(to_char(last_failed_time AT TIME ZONE 'UTC', 'YYYY-MM-DD\"T\"HH24:MI:SS.MS\"Z\"'), '')",
                    'FROM pg_stat_archiver',
                ].join(' '),
            ])
            if (result.exitCode !== 0) return null
            return parsePitrArchiverState(result.output)
        }).pipe(Effect.catch(() => Effect.succeed(null)))
    }

    private refreshArchiveState(
        docker: DockerEngineShape,
        database: PitrDatabaseRecord,
        config: PitrConfigRecord | null,
        segments: readonly DatabasePitrWalSegment[]
    ) {
        return Effect.gen({ self: this }, function* () {
            if (config === null) return null
            const state = yield* this.readArchiverState(docker, database)
            let refreshed = config
            const lastArchivedAt =
                segments
                    .filter(
                        (segment) =>
                            segment.status === 'archived' &&
                            segment.archivedAt !== null
                    )
                    .flatMap((segment) =>
                        segment.archivedAt === null ? [] : [segment.archivedAt]
                    )
                    .sort(
                        (left, right) => right.getTime() - left.getTime()
                    )[0] ?? config.lastArchiveAt
            const failure =
                state === null ? null : safePitrFailureSentence(state)
            const failing =
                state !== null &&
                state.lastFailedAt !== null &&
                (state.lastArchivedAt === null ||
                    state.lastFailedAt.getTime() >
                        state.lastArchivedAt.getTime())
            const status =
                config.enabled && failing
                    ? ('degraded' as const)
                    : config.enabled
                      ? ('active' as const)
                      : ('disabled' as const)
            const changed =
                (lastArchivedAt?.getTime() ?? null) !==
                    (config.lastArchiveAt?.getTime() ?? null) ||
                (failure ?? null) !== config.lastArchiveFailure ||
                status !== config.status
            if (changed) {
                refreshed = yield* this.updateConfig(database.id, {
                    lastArchiveAt: lastArchivedAt,
                    lastArchiveFailure: failure,
                    status,
                }).pipe(Effect.catch(() => Effect.succeed(config)))
            }
            return refreshed
        })
    }

    private walStatusOf(
        databaseId: string,
        engine: PitrDatabaseRecord['engine'],
        bases: readonly DatabasePitrBaseBackup[],
        segments: readonly DatabasePitrWalSegment[],
        config: PitrConfigRecord | null
    ): DatabasePitrWalStatusResponse {
        const status = buildPitrStatus({
            databaseId,
            engine,
            config,
            bases,
            segments,
        })
        return {
            databaseId,
            segments: [...segments].sort((left, right) =>
                left.timeline === right.timeline
                    ? left.segment.localeCompare(right.segment)
                    : left.timeline - right.timeline
            ),
            summary: status.wal,
            recoverableFrom: status.recoverableFrom,
            recoverableTo: status.recoverableTo,
        }
    }

    // ── Base backup ─────────────────────────────────────────────────────────

    private runBaseBackup(
        docker: DockerEngineShape,
        database: PitrDatabaseRecord,
        config: PitrConfigRecord,
        storageKey: string
    ): Effect.Effect<
        | { readonly ok: true; readonly backup: BaseBackupMetadata }
        | { readonly ok: false; readonly error: string }
    > {
        return Effect.gen({ self: this }, function* () {
            const serviceName = managedDatabaseTargetServiceName(database)
            const destination = `${PITR_WAL_ARCHIVE_PATH}/${storageKey}`
            const result = yield* this.runOneShot(docker, {
                Image: database.image,
                Cmd: [
                    'sh',
                    '-c',
                    'mkdir -p "$1" && exec pg_basebackup -Ft -z -Xstream -w -D "$1" -h "$2" -p "$3" -U "$4"',
                    'pg_basebackup',
                    destination,
                    serviceName,
                    String(database.port),
                    database.username,
                ],
                Env: [
                    `PGPASSWORD=${database.password}`,
                    'PGCONNECT_TIMEOUT=15',
                    'PGAPPNAME=deployer-pitr-basebackup',
                ],
                Labels: {
                    'deployer.command': 'pitr-base-backup',
                    'deployer.database_id': database.id,
                },
                HostConfig: {
                    AutoRemove: false,
                    NetworkMode: MANAGED_DATABASE_OVERLAY,
                    Mounts: [
                        {
                            Type: 'volume',
                            Source: config.archiveVolume,
                            Target: PITR_WAL_ARCHIVE_PATH,
                            ReadOnly: false,
                        },
                    ],
                },
                Tty: false,
            }).pipe(Effect.result)
            if (Result.isFailure(result)) {
                return {
                    ok: false,
                    error: safePitrError(
                        reasonOf(result.failure),
                        database.password
                    ),
                }
            }
            if (result.success.exitCode !== 0) {
                return {
                    ok: false,
                    error: safePitrError(
                        result.success.output,
                        database.password
                    ),
                }
            }
            const backup = yield* this.readBaseBackupMetadata(
                docker,
                database,
                config.archiveVolume,
                storageKey
            )
            if (backup === null) {
                return {
                    ok: false,
                    error: 'the base backup manifest, checksum or size could not be read',
                }
            }
            return { ok: true, backup }
        })
    }

    private readBaseBackupMetadata(
        docker: DockerEngineShape,
        database: PitrDatabaseRecord,
        archiveVolume: string,
        storageKey: string
    ): Effect.Effect<BaseBackupMetadata | null> {
        return Effect.gen({ self: this }, function* () {
            const manifest = yield* this.readManifest(
                docker,
                database,
                archiveVolume,
                storageKey
            )
            if (manifest === null) return null
            const checksumReading = yield* this.runOneShot(docker, {
                Image: database.image,
                Cmd: [
                    'sha256sum',
                    `${PITR_WAL_ARCHIVE_PATH}/${storageKey}/base.tar.gz`,
                ],
                Labels: { 'deployer.command': 'pitr-base-checksum' },
                HostConfig: {
                    AutoRemove: false,
                    NetworkMode: 'none',
                    Mounts: [
                        {
                            Type: 'volume',
                            Source: archiveVolume,
                            Target: PITR_WAL_ARCHIVE_PATH,
                            ReadOnly: true,
                        },
                    ],
                },
                Tty: false,
            }).pipe(Effect.catch(() => Effect.succeed(null)))
            if (checksumReading?.exitCode !== 0) {
                return null
            }
            const checksum = parsePitrSha256(checksumReading.output)
            if (checksum === null) return null
            const sized = yield* this.runOneShot(docker, {
                Image: database.image,
                Cmd: [
                    'stat',
                    '-c',
                    '%s',
                    `${PITR_WAL_ARCHIVE_PATH}/${storageKey}/base.tar.gz`,
                ],
                Labels: { 'deployer.command': 'pitr-base-size' },
                HostConfig: {
                    AutoRemove: false,
                    NetworkMode: 'none',
                    Mounts: [
                        {
                            Type: 'volume',
                            Source: archiveVolume,
                            Target: PITR_WAL_ARCHIVE_PATH,
                            ReadOnly: true,
                        },
                    ],
                },
                Tty: false,
            }).pipe(Effect.catch(() => Effect.succeed(null)))
            if (sized?.exitCode !== 0) return null
            const sizeBytes = parsePitrSizeBytes(sized.output)
            if (sizeBytes === null) return null
            const firstWalSegment =
                walSegmentName(manifest.timeline, manifest.startLsn) ?? null
            const lastWalSegment =
                walSegmentName(manifest.timeline, manifest.stopLsn) ?? null
            return {
                timeline: manifest.timeline,
                startLsn: manifest.startLsn,
                stopLsn: manifest.stopLsn,
                checksum,
                sizeBytes,
                firstWalSegment,
                lastWalSegment,
            }
        })
    }

    private readManifest(
        docker: DockerEngineShape,
        database: PitrDatabaseRecord,
        archiveVolume: string,
        storageKey: string
    ): Effect.Effect<ReturnType<typeof parsePitrBaseBackupManifest>> {
        return Effect.gen({ self: this }, function* () {
            const result = yield* this.runOneShot(docker, {
                Image: database.image,
                Cmd: [
                    'cat',
                    `${PITR_WAL_ARCHIVE_PATH}/${storageKey}/backup_manifest`,
                ],
                Labels: { 'deployer.command': 'pitr-base-manifest' },
                HostConfig: {
                    AutoRemove: false,
                    NetworkMode: 'none',
                    Mounts: [
                        {
                            Type: 'volume',
                            Source: archiveVolume,
                            Target: PITR_WAL_ARCHIVE_PATH,
                            ReadOnly: true,
                        },
                    ],
                },
                Tty: false,
            }).pipe(Effect.catch(() => Effect.succeed(null)))
            if (result?.exitCode !== 0) return null
            return parsePitrBaseBackupManifest(result.output)
        })
    }

    // ── Retention ───────────────────────────────────────────────────────────

    private prune(
        docker: DockerEngineShape,
        database: PitrDatabaseRecord,
        config: PitrConfigRecord,
        currentBaseBackupId: string,
        now: Date
    ) {
        return Effect.gen({ self: this }, function* () {
            const store = yield* PitrStore
            const bases = yield* store.listBaseBackups(database.id)
            const segments = yield* store.listWalSegments(database.id)
            const plan = planPitrRetention({
                bases,
                segments,
                baseRetentionDays: config.baseRetentionDays,
                walRetentionDays: config.walRetentionDays,
                now,
            })
            const deleteIds = plan.deleteBaseBackupIds.filter(
                (id) => id !== currentBaseBackupId
            )
            for (const id of deleteIds) {
                const base = bases.find((candidate) => candidate.id === id)
                if (base === undefined) continue
                yield* this.removeArchivePath(
                    docker,
                    database.image,
                    config.archiveVolume,
                    base.storageKey
                ).pipe(Effect.ignore)
            }
            if (deleteIds.length > 0) {
                yield* store.markBaseBackupsPruned(deleteIds, now)
            }
            if (plan.deleteWalSegments.length > 0) {
                yield* this.removeArchiveSegments(
                    docker,
                    database,
                    config.archiveVolume,
                    plan.deleteWalSegments
                ).pipe(Effect.ignore)
                yield* store.markWalSegmentsPruned(
                    database.id,
                    plan.deleteWalSegments,
                    now
                )
            }
            yield* this.updateConfig(database.id, {
                lastBaseBackupAt: now,
                oldestRecoverableAt: plan.oldestRecoverableAt,
            }).pipe(Effect.ignore)
        })
    }

    // ── Restore ─────────────────────────────────────────────────────────────

    private prepareRestore(
        docker: DockerEngineShape,
        database: PitrDatabaseRecord,
        baseBackup: DatabasePitrBaseBackup,
        plan: DatabasePitrRestorePlan
    ) {
        return Effect.gen({ self: this }, function* () {
            yield* Effect.try({
                try: () => {
                    assertPitrStorageKey(baseBackup.storageKey)
                },
                catch: (cause) =>
                    new RuntimeConflict({
                        reason: `The base backup path is not safe: ${reasonOf(cause)}`,
                    }),
            })
            const token = randomBytes(8).toString('hex')
            const scratchVolume = pitrScratchVolumeName(token)
            const created = yield* Effect.gen({ self: this }, function* () {
                yield* docker.volumes.ensure(scratchVolume)
                const extracted = yield* this.runOneShot(docker, {
                    Image: database.image,
                    Env: ['PGDATA=/var/lib/postgresql/data'],
                    Cmd: [
                        'sh',
                        '-c',
                        PITR_EXTRACT_SCRIPT,
                        'pitr-restore',
                        baseBackup.storageKey,
                        plan.recoveryTargetTime,
                        baseBackup.checksum ?? '',
                    ],
                    Labels: {
                        'deployer.command': 'pitr-restore-extract',
                        'deployer.database_id': database.id,
                    },
                    HostConfig: {
                        AutoRemove: false,
                        NetworkMode: 'none',
                        Mounts: [
                            {
                                Type: 'volume',
                                Source: baseBackup.archiveVolume,
                                Target: PITR_WAL_ARCHIVE_PATH,
                                ReadOnly: true,
                            },
                            {
                                Type: 'volume',
                                Source: scratchVolume,
                                Target: DATABASE_DATA_PATHS.postgres,
                                ReadOnly: false,
                            },
                        ],
                    },
                    Tty: false,
                })
                if (extracted.exitCode !== 0) {
                    return yield* Effect.fail(
                        new RuntimeConflict({
                            reason: `The base backup could not be unpacked: ${safePitrError(extracted.output, database.password)}`,
                        })
                    )
                }
                const recovery = yield* docker.containers.create({
                    Image: database.image,
                    Env: [
                        'PGDATA=/var/lib/postgresql/data',
                        `PGPASSWORD=${database.password}`,
                    ],
                    Cmd: ['postgres'],
                    Labels: {
                        'deployer.command': 'pitr-recovery',
                        'deployer.database_id': database.id,
                    },
                    Healthcheck: {
                        Test: [
                            'CMD-SHELL',
                            `pg_isready -U ${database.username} -d ${database.databaseName}`,
                        ],
                        Interval: 1_000_000_000,
                        Timeout: 5_000_000_000,
                        Retries: 300,
                        StartPeriod: 2_000_000_000,
                    },
                    HostConfig: {
                        AutoRemove: false,
                        NetworkMode: 'none',
                        Mounts: [
                            {
                                Type: 'volume',
                                Source: baseBackup.archiveVolume,
                                Target: PITR_WAL_ARCHIVE_PATH,
                                ReadOnly: true,
                            },
                            {
                                Type: 'volume',
                                Source: scratchVolume,
                                Target: DATABASE_DATA_PATHS.postgres,
                                ReadOnly: false,
                            },
                        ],
                    },
                    Tty: false,
                })
                yield* docker.containers.start(recovery.id)
                return recovery.id
            }).pipe(Effect.result)

            if (Result.isFailure(created)) {
                yield* docker.volumes.remove(scratchVolume).pipe(Effect.ignore)
                return yield* Effect.fail(
                    new Error(sourceCause(created.failure))
                )
            }
            const recoveryContainerId = created.success
            const verified = yield* this.verifyRecovery(
                docker,
                database,
                baseBackup,
                recoveryContainerId,
                plan
            ).pipe(Effect.result)
            if (Result.isFailure(verified)) {
                yield* docker.containers
                    .remove(recoveryContainerId)
                    .pipe(Effect.ignore)
                yield* docker.volumes.remove(scratchVolume).pipe(Effect.ignore)
                return yield* Effect.fail(
                    new Error(sourceCause(verified.failure))
                )
            }
            return {
                scratchVolume,
                recoveryContainerId,
                verification: verified.success,
                verifiedAt: this.now(),
            } satisfies PreparedRestore
        })
    }

    private verifyRecovery(
        docker: DockerEngineShape,
        database: PitrDatabaseRecord,
        baseBackup: DatabasePitrBaseBackup,
        containerId: string,
        plan: DatabasePitrRestorePlan
    ) {
        return Effect.gen({ self: this }, function* () {
            const ready = yield* docker.containers.waitForHealth(containerId, {
                maxRetries: 300,
                retryIntervalMs: 2000,
            })
            if (!ready) {
                return yield* Effect.fail(
                    new RuntimeConflict({
                        reason: 'The recovered database never became ready (pg_isready timed out)',
                    })
                )
            }
            const systemIdentifier = yield* this.queryRecovery(
                docker,
                containerId,
                database,
                'SELECT system_identifier FROM pg_control_system()'
            )
            if (systemIdentifier === null) {
                return yield* Effect.fail(
                    new RuntimeConflict({
                        reason: 'The recovered database did not answer the system-identifier query',
                    })
                )
            }
            const timelineOutput = yield* this.queryRecovery(
                docker,
                containerId,
                database,
                'SELECT timeline_id FROM pg_control_checkpoint()'
            )
            const timeline =
                timelineOutput === null ? null : Number(timelineOutput)
            if (
                timeline === null ||
                !Number.isInteger(timeline) ||
                timeline !== plan.newTimeline
            ) {
                return yield* Effect.fail(
                    new RuntimeConflict({
                        reason: `The recovered timeline ${String(timeline)} is not the planned timeline ${String(plan.newTimeline)}`,
                    })
                )
            }
            const recoveryOutput = yield* this.queryRecovery(
                docker,
                containerId,
                database,
                'SELECT pg_is_in_recovery()'
            )
            if (recoveryOutput === null || recoveryOutput !== 'f') {
                return yield* Effect.fail(
                    new RuntimeConflict({
                        reason: 'The recovered database is still in recovery and was not promoted',
                    })
                )
            }
            const canary = yield* this.queryRecovery(
                docker,
                containerId,
                database,
                'SELECT 1'
            )
            if (canary !== '1') {
                return yield* Effect.fail(
                    new RuntimeConflict({
                        reason: 'The recovered database did not answer the canary query',
                    })
                )
            }
            if (
                baseBackup.systemIdentifier !== null &&
                baseBackup.systemIdentifier !== systemIdentifier
            ) {
                return yield* Effect.fail(
                    new RuntimeConflict({
                        reason: `The recovered system identifier ${systemIdentifier} does not match the base backup's ${baseBackup.systemIdentifier}`,
                    })
                )
            }
            return {
                systemIdentifier,
                timeline,
                inRecovery: false,
                canary: true,
            } satisfies RecoveryVerification
        })
    }

    private queryRecovery(
        docker: DockerEngineShape,
        containerId: string,
        database: PitrDatabaseRecord,
        sql: string
    ) {
        return Effect.gen(function* () {
            const result = yield* docker.exec.capture(containerId, [
                'sh',
                '-c',
                'psql -U "$1" -d "$2" -tA -c "$3"',
                'pitr-verify',
                database.username,
                database.databaseName,
                sql,
            ])
            if (result.exitCode !== 0) return null
            const value = result.output.trim()
            return value === '' ? null : value
        })
    }

    private cutOver(
        docker: DockerEngineShape,
        database: PitrDatabaseRecord,
        config: PitrConfigRecord | null,
        scratchVolume: string
    ) {
        return Effect.gen({ self: this }, function* () {
            const serviceName = managedDatabaseTargetServiceName(database)
            const store = yield* PitrStore
            const oldVolume = database.volumeName
            yield* docker.swarmServices.scale(serviceName, 0)
            yield* this.waitForNoRunningTasks(docker, serviceName)

            const next = this.buildSpec(database, {
                dataVolume: scratchVolume,
                ...(config === null
                    ? {}
                    : { archiveVolume: config.archiveVolume }),
            })
            const applied = yield* Effect.gen(function* () {
                yield* docker.swarmServices.reconcile(next)
                yield* store.updateDatabaseVolumeName(
                    database.id,
                    scratchVolume
                )
            }).pipe(Effect.result)

            if (Result.isFailure(applied)) {
                const reason = sourceCause(applied.failure)
                yield* this.rollbackCutover(
                    docker,
                    database,
                    oldVolume,
                    config
                ).pipe(Effect.ignore)
                return yield* Effect.fail(new Error(reason))
            }

            const started = yield* this.waitForRunningTask(
                docker,
                serviceName
            ).pipe(Effect.result)
            if (Result.isFailure(started)) {
                yield* this.rollbackCutover(
                    docker,
                    database,
                    oldVolume,
                    config
                ).pipe(Effect.ignore)
                return yield* Effect.fail(
                    new Error(sourceCause(started.failure))
                )
            }
            const healthy = yield* docker.containers.waitForHealth(
                started.success,
                { maxRetries: 300, retryIntervalMs: 2000 }
            )
            if (!healthy) {
                yield* this.rollbackCutover(
                    docker,
                    database,
                    oldVolume,
                    config
                ).pipe(Effect.ignore)
                return yield* Effect.fail(
                    new Error('The cut-over database did not become healthy')
                )
            }
            return undefined
        })
    }

    private rollbackCutover(
        docker: DockerEngineShape,
        database: PitrDatabaseRecord,
        oldVolume: string,
        config: PitrConfigRecord | null
    ) {
        return Effect.gen({ self: this }, function* () {
            const store = yield* PitrStore
            const previous = this.buildSpec(database, {
                dataVolume: oldVolume,
                ...(config === null
                    ? {}
                    : { archiveVolume: config.archiveVolume }),
            })
            yield* docker.swarmServices.reconcile(previous)
            yield* store.updateDatabaseVolumeName(database.id, oldVolume)
        })
    }

    private waitForNoRunningTasks(
        docker: DockerEngineShape,
        serviceName: string
    ) {
        return Effect.gen(function* () {
            for (let attempt = 0; attempt < 120; attempt += 1) {
                const tasks = yield* docker.swarmServices
                    .listTasks(serviceName)
                    .pipe(Effect.catch(() => Effect.succeed([])))
                const running = tasks.some((task) => {
                    const state = (
                        task as {
                            readonly Status?: { readonly State?: string }
                        }
                    ).Status?.State
                    return state === 'running' || state === 'starting'
                })
                if (!running) return undefined
                yield* Effect.sleep('1 second')
            }
            return yield* Effect.fail(
                new RuntimeConflict({
                    reason: `The database service '${serviceName}' did not stop before the cutover`,
                })
            )
        })
    }

    private waitForRunningTask(docker: DockerEngineShape, serviceName: string) {
        return Effect.gen(function* () {
            for (let attempt = 0; attempt < 300; attempt += 1) {
                const tasks = yield* docker.swarmServices
                    .listTasks(serviceName)
                    .pipe(Effect.catch(() => Effect.succeed([])))
                const containerId = tasks
                    .map(
                        (task) =>
                            (
                                task as {
                                    readonly Status?: {
                                        readonly State?: string
                                        readonly ContainerStatus?: {
                                            readonly ContainerID?: string
                                        }
                                    }
                                }
                            ).Status
                    )
                    .find(
                        (status) =>
                            status?.State === 'running' &&
                            status.ContainerStatus?.ContainerID !== undefined
                    )?.ContainerStatus?.ContainerID
                if (containerId !== undefined) return containerId
                yield* Effect.sleep('1 second')
            }
            return yield* Effect.fail(
                new RuntimeConflict({
                    reason: `The restored database service '${serviceName}' did not start`,
                })
            )
        })
    }

    // ── Docker helpers ──────────────────────────────────────────────────────

    /**
     * A named volume arrives root-owned. Postgres archives as the `postgres`
     * user, so enabling PITR must hand it the archive volume before the service
     * restarts with `archive_mode=on`; otherwise every archive attempt fails.
     */
    private ensureArchiveOwnership(
        docker: DockerEngineShape,
        database: PitrDatabaseRecord,
        archiveVolume: string
    ) {
        return Effect.gen({ self: this }, function* () {
            const result = yield* this.runOneShot(docker, {
                Image: database.image,
                Cmd: ['sh', '-c', 'chown -R postgres:postgres /wal-archive'],
                Labels: { 'deployer.command': 'pitr-archive-ownership' },
                HostConfig: {
                    AutoRemove: false,
                    NetworkMode: 'none',
                    Mounts: [
                        {
                            Type: 'volume',
                            Source: archiveVolume,
                            Target: PITR_WAL_ARCHIVE_PATH,
                            ReadOnly: false,
                        },
                    ],
                },
                Tty: false,
            })
            if (result.exitCode !== 0) {
                return yield* Effect.fail(
                    new RuntimeConflict({
                        reason: `The PITR archive volume could not be made writable: ${safePitrError(result.output, database.password)}`,
                    })
                )
            }
        })
    }

    private liveDatabaseInfo(
        docker: DockerEngineShape,
        database: PitrDatabaseRecord
    ) {
        return Effect.gen(function* () {
            const running = yield* (yield* ManagedDatabaseService)
                .findRunningContainer(database.id)
                .pipe(Effect.catch(() => Effect.succeed(null)))
            if (running === null) return null
            const result = yield* docker.exec.capture(running.containerId, [
                'sh',
                '-c',
                'PGPASSWORD="$POSTGRES_PASSWORD" psql -U "$POSTGRES_USER" -d "$POSTGRES_DB" -tA -F "|" -c "$1"',
                'pitr-info',
                "SELECT system_identifier::text || '|' || current_setting('server_version') FROM pg_control_system()",
            ])
            if (result.exitCode !== 0) return null
            const line = result.output
                .split('\n')
                .map((value) => value.trim())
                .filter((value) => value !== '')
                .at(-1)
            if (line === undefined) return null
            const [systemIdentifier, postgresVersion] = line.split('|')
            if (
                systemIdentifier === undefined ||
                systemIdentifier === '' ||
                postgresVersion === undefined
            ) {
                return null
            }
            return { systemIdentifier, postgresVersion }
        }).pipe(Effect.catch(() => Effect.succeed(null)))
    }

    private removeArchivePath(
        docker: DockerEngineShape,
        image: string,
        archiveVolume: string,
        storageKey: string
    ) {
        return Effect.gen({ self: this }, function* () {
            const safe = yield* Effect.try({
                try: () => {
                    assertPitrStorageKey(storageKey)
                    return true
                },
                catch: () => false,
            })
            if (!safe) return
            const result = yield* this.runOneShot(docker, {
                Image: image,
                Cmd: [
                    'sh',
                    '-c',
                    'rm -rf "/wal-archive/$1"',
                    'pitr-delete',
                    storageKey,
                ],
                Labels: { 'deployer.command': 'pitr-delete-base' },
                HostConfig: {
                    AutoRemove: false,
                    NetworkMode: 'none',
                    Mounts: [
                        {
                            Type: 'volume',
                            Source: archiveVolume,
                            Target: PITR_WAL_ARCHIVE_PATH,
                            ReadOnly: false,
                        },
                    ],
                },
                Tty: false,
            })
            if (result.exitCode !== 0) {
                yield* Effect.logWarning(
                    `A pruned base backup path could not be removed: ${result.output}`
                )
            }
        })
    }

    private removeArchiveSegments(
        docker: DockerEngineShape,
        database: PitrDatabaseRecord,
        archiveVolume: string,
        segments: readonly {
            readonly timeline: number
            readonly segment: string
        }[]
    ) {
        return Effect.gen({ self: this }, function* () {
            if (segments.length === 0) return
            if (
                segments.some(
                    (segment) => !/^[0-9A-F]{24}$/.test(segment.segment)
                )
            ) {
                yield* Effect.logWarning(
                    'Refusing to prune a WAL segment whose name is not a PostgreSQL WAL file'
                )
                return
            }
            const result = yield* this.runOneShot(docker, {
                Image: database.image,
                Cmd: [
                    'sh',
                    '-c',
                    'for f in "$@"; do rm -f "/wal-archive/$f"; done',
                    'pitr-prune-wal',
                    ...segments.map((segment) => segment.segment),
                ],
                Labels: { 'deployer.command': 'pitr-prune-wal' },
                HostConfig: {
                    AutoRemove: false,
                    NetworkMode: 'none',
                    Mounts: [
                        {
                            Type: 'volume',
                            Source: archiveVolume,
                            Target: PITR_WAL_ARCHIVE_PATH,
                            ReadOnly: false,
                        },
                    ],
                },
                Tty: false,
            })
            if (result.exitCode !== 0) {
                yield* Effect.logWarning(
                    `Pruned WAL segments could not be removed: ${result.output}`
                )
            }
        })
    }

    private runOneShot(
        docker: DockerEngineShape,
        options: CreateContainerOptions
    ) {
        return Effect.gen(function* () {
            const created = yield* docker.containers.create(options)
            return yield* Effect.gen(function* () {
                yield* docker.containers.start(created.id)
                const exitCode = yield* docker.containers.wait(created.id)
                const output = yield* docker.logs
                    .read(created.id, { stdout: true, stderr: true })
                    .pipe(Effect.catch(() => Effect.succeed('')))
                return { exitCode, output } satisfies OneShotResult
            }).pipe(
                Effect.ensuring(
                    docker.containers.remove(created.id).pipe(Effect.ignore)
                )
            )
        })
    }

    private exclusive<A, E, R>(
        databaseId: string,
        operation: string,
        effect: Effect.Effect<A, E, R>
    ): Effect.Effect<A, E | RuntimeConflict, R> {
        if (this.active.has(databaseId)) {
            return Effect.fail(
                new RuntimeConflict({
                    reason: `A PITR operation is already running for this database: ${operation}`,
                })
            )
        }
        this.active.add(databaseId)
        return effect.pipe(
            Effect.ensuring(
                Effect.sync(() => {
                    this.active.delete(databaseId)
                })
            )
        )
    }
}

function planAsRecord(plan: DatabasePitrRestorePlan): Record<string, unknown> {
    return { ...plan, targetTime: plan.targetTime.toISOString() }
}

function verificationRecord(
    verification: RecoveryVerification
): Record<string, unknown> {
    return {
        systemIdentifier: verification.systemIdentifier,
        timeline: verification.timeline,
        inRecovery: verification.inRecovery,
        canary: verification.canary,
    }
}

export class PitrService extends Context.Service<
    PitrService,
    PitrServiceShape
>()('runtime/PitrService') {
    /** The implementation class; the module provides it with `useClass`. */
    static readonly live = PitrServiceImpl
}

export type { PitrArchiverState }
