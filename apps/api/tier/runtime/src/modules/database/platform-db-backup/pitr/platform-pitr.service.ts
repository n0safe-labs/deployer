import { Context, Effect } from 'effect'

import type { DockerEngine } from '@deployer/docker'

import type {
    PlatformPitrBaseBackup,
    PlatformPitrBaseBackupsResponse,
    PlatformPitrConfig,
    PlatformPitrConfigureInput,
    PlatformPitrCutoverResponse,
    PlatformPitrDependencyCode,
    PlatformPitrEvent,
    PlatformPitrEventKind,
    PlatformPitrEventOutcome,
    PlatformPitrEventsResponse,
    PlatformPitrHistoryResponse,
    PlatformPitrRefusalCode,
    PlatformPitrRestorePlanResponse,
    PlatformPitrRetentionPlanResponse,
    PlatformPitrStatusResponse,
    PlatformPitrVerifyRestoreResponse,
    PlatformPitrWalResponse,
    PlatformPitrWalSegment,
} from '@deployer/runtime-contracts/modules/platform-db-pitr'

import {
    RuntimeDatabasePort,
    RuntimeDb,
} from '../../../../core/database/runtime-db'
import {
    parsePitrBaseBackupManifest,
    walSegmentName,
} from '../../pitr/pitr.rules'

import { PlatformPitrCommandPort } from './platform-pitr-command.port'
import { PlatformPitrConfigPort } from './platform-pitr-config.port'
import { platformPitrDependencyMissing } from './platform-pitr-dependency-missing.error'
import { PlatformPitrDockerPort } from './platform-pitr-docker.port'
import { platformPitrRefused } from './platform-pitr-refused.error'
import { PlatformPitrStore } from './platform-pitr.repository'
import type { PlatformDbBackupConfigPort } from '../platform-db-backup.ports'
import {
    PLATFORM_PITR_ARCHIVE_MANUAL_PATH,
    PLATFORM_PITR_BASE_MANUAL_PATH,
    PLATFORM_PITR_CONNECTION_MANUAL_PATH,
    PLATFORM_PITR_CUTOVER_MANUAL_PATH,
    PLATFORM_PITR_WAL_MANUAL_PATH,
    assertPlatformPitrArchiveDestination,
    assertPlatformPitrArchiveVolume,
    buildPlatformPitrStatus,
    platformPitrArchiveBaseCandidates,
    platformPitrArchiveWalSegments,
    platformPitrPlanAsRecord,
    platformPitrPlanFromRecord,
    platformPitrVerificationAsRecord,
    platformPitrVerificationFromRecord,
    planPlatformPitrRestore,
    planPlatformPitrRetention,
    recoverablePlatformWindow,
    platformPitrWalSummary,
} from './platform-pitr.rules'

import type { PlatformDbConnection } from '../platform-db-backup.rules'
import type { PlatformPitrDependencyMissing } from './platform-pitr-dependency-missing.error'
import type { PlatformPitrRefused } from './platform-pitr-refused.error'
import type { PlatformPitrArchiveFile } from './platform-pitr.rules'

export type PlatformPitrAccess = {
    readonly actor: string | null
}

export type PlatformPitrPlanRestoreServiceInput = PlatformPitrAccess & {
    readonly targetTime: Date
}

export type PlatformPitrVerifyRestoreServiceInput = PlatformPitrAccess & {
    readonly restorePointId: string
}

export type PlatformPitrCutoverServiceInput = PlatformPitrAccess & {
    readonly restorePointId: string
    readonly confirm: boolean
}

export type PlatformPitrConfigureServiceInput = PlatformPitrAccess &
    Partial<PlatformPitrConfigureInput> & {
        readonly archiveVolume: string
    }

type PlatformPitrReadRequirements =
    PlatformPitrStore | RuntimeDb | RuntimeDatabasePort

type PlatformPitrConfigRequirements =
    PlatformPitrReadRequirements | PlatformPitrConfigPort

type PlatformPitrDockerRequirements =
    | PlatformPitrConfigRequirements
    | PlatformPitrDockerPort
    | DockerEngine
    | PlatformPitrCommandPort

type PlatformPitrConnectionRequirements =
    PlatformPitrDockerRequirements | PlatformDbBackupConfigPort

export type PlatformPitrServiceShape = {
    readonly status: () => Effect.Effect<
        PlatformPitrStatusResponse,
        unknown,
        PlatformPitrReadRequirements
    >
    readonly configure: (
        input: PlatformPitrConfigureServiceInput
    ) => Effect.Effect<
        PlatformPitrConfig,
        unknown,
        PlatformPitrConfigRequirements
    >
    readonly listBaseBackups: () => Effect.Effect<
        PlatformPitrBaseBackupsResponse,
        unknown,
        PlatformPitrReadRequirements
    >
    readonly listWal: () => Effect.Effect<
        PlatformPitrWalResponse,
        unknown,
        PlatformPitrReadRequirements
    >
    readonly retentionPlan: (
        input?: PlatformPitrAccess
    ) => Effect.Effect<
        PlatformPitrRetentionPlanResponse,
        unknown,
        PlatformPitrConfigRequirements
    >
    readonly planRestore: (
        input: PlatformPitrPlanRestoreServiceInput
    ) => Effect.Effect<
        PlatformPitrRestorePlanResponse,
        unknown,
        PlatformPitrDockerRequirements
    >
    readonly verifyRestore: (
        input: PlatformPitrVerifyRestoreServiceInput
    ) => Effect.Effect<
        PlatformPitrVerifyRestoreResponse,
        unknown,
        PlatformPitrConnectionRequirements
    >
    readonly cutover: (
        input: PlatformPitrCutoverServiceInput
    ) => Effect.Effect<
        PlatformPitrCutoverResponse,
        unknown,
        PlatformPitrConnectionRequirements
    >
    readonly history: (input?: {
        readonly limit?: number
    }) => Effect.Effect<
        PlatformPitrHistoryResponse,
        unknown,
        PlatformPitrReadRequirements
    >
    readonly events: (input?: {
        readonly limit?: number
    }) => Effect.Effect<
        PlatformPitrEventsResponse,
        unknown,
        PlatformPitrReadRequirements
    >
}

type EffectivePlatformPitrConfig = {
    readonly config: PlatformPitrConfig | null
    readonly archiveVolume: string
    readonly archiveDestination: string
    readonly baseIntervalSeconds: number
    readonly baseRetentionDays: number
    readonly walRetentionDays: number
}

const DEPENDENCY_CODES: readonly PlatformPitrDependencyCode[] = [
    'archive_volume_missing',
    'base_backup_unavailable',
    'wal_archive_unavailable',
]

function isDependencyCode(
    code: PlatformPitrRefusalCode
): code is PlatformPitrDependencyCode {
    return (DEPENDENCY_CODES as readonly string[]).includes(code)
}

function refusalReason(cause: unknown): string {
    if (
        cause !== null &&
        typeof cause === 'object' &&
        'reason' in cause &&
        typeof (cause as { readonly reason?: unknown }).reason === 'string'
    ) {
        return (cause as { readonly reason: string }).reason
    }
    return cause instanceof Error ? cause.message : String(cause)
}

function failureForPlanRefusal(input: {
    readonly code: PlatformPitrRefusalCode
    readonly reason: string
    readonly dependency: string | null
    readonly manualPath: string | null
}): PlatformPitrDependencyMissing | PlatformPitrRefused {
    if (isDependencyCode(input.code)) {
        const dependency =
            input.dependency ??
            (input.code === 'base_backup_unavailable'
                ? 'platform_base_backup'
                : input.code === 'archive_volume_missing'
                  ? 'platform_wal_archive'
                  : 'wal_archive')
        const manualPath =
            input.manualPath ??
            (input.code === 'base_backup_unavailable'
                ? PLATFORM_PITR_BASE_MANUAL_PATH
                : input.code === 'archive_volume_missing'
                  ? PLATFORM_PITR_ARCHIVE_MANUAL_PATH
                  : PLATFORM_PITR_WAL_MANUAL_PATH)
        return platformPitrDependencyMissing({
            code: input.code,
            reason: input.reason,
            dependency,
            manualPath,
        })
    }
    return platformPitrRefused({
        code: input.code,
        reason: input.reason,
        dependency: input.dependency,
        manualPath: input.manualPath,
    })
}

/**
 * Platform/global Postgres PITR restore planner, scratch verification and
 * confirmed cutover.
 *
 * ── SAFETY PROPERTIES ──────────────────────────────────────────────────────
 * - A dry-run plan never changes the live database, and persists a planned
 *   restore point plus audit event.
 * - `verifyRestore` recovers the base backup + WAL into a scratch volume and
 *   checks system identifier, timeline, promotion and a canary query through
 *   the command adapter. A failed check removes the scratch resources and
 *   persists the failure; the live database is untouched.
 * - `cutover` requires `confirm: true` and a verified restore point. It goes
 *   through the Docker adapter, which preserves the previous data volume.
 * - Every refusal that names a missing base/WAL/archive dependency is typed
 *   and persisted in the ledger; no operation reports success without the
 *   adapter actually completing.
 */
export class PlatformPitrService extends Context.Service<
    PlatformPitrService,
    PlatformPitrServiceShape
>()('runtime/PlatformPitrService') {
    static readonly live = class PlatformPitrServiceImpl implements PlatformPitrServiceShape {
        constructor(
            private readonly options: {
                readonly now?: () => Date
            } = {}
        ) {}

        private now(): Date {
            return this.options.now?.() ?? new Date()
        }

        private effectiveConfig(): Effect.Effect<
            EffectivePlatformPitrConfig,
            unknown,
            | PlatformPitrStore
            | PlatformPitrConfigPort
            | RuntimeDb
            | RuntimeDatabasePort
        > {
            return Effect.gen(function* () {
                const store = yield* PlatformPitrStore
                const configPort = yield* PlatformPitrConfigPort
                const config = yield* store.findConfig()
                return {
                    config,
                    archiveVolume:
                        config?.archiveVolume ?? configPort.archiveVolume(),
                    archiveDestination:
                        config?.archiveDestination ??
                        configPort.archiveDestination(),
                    baseIntervalSeconds:
                        config?.baseIntervalSeconds ??
                        configPort.baseIntervalSeconds(),
                    baseRetentionDays:
                        config?.baseRetentionDays ??
                        configPort.baseRetentionDays(),
                    walRetentionDays:
                        config?.walRetentionDays ??
                        configPort.walRetentionDays(),
                }
            })
        }

        private connection(): Effect.Effect<
            PlatformDbConnection,
            PlatformPitrRefused,
            PlatformPitrConfigPort | PlatformDbBackupConfigPort
        > {
            return Effect.gen(function* () {
                const configPort = yield* PlatformPitrConfigPort
                return yield* configPort.connection().pipe(
                    Effect.mapError((error) =>
                        platformPitrRefused({
                            code: 'config_unavailable',
                            reason: `The platform database connection is unavailable: ${error.reason}`,
                            dependency: 'platform_db_connection',
                            manualPath: PLATFORM_PITR_CONNECTION_MANUAL_PATH,
                        })
                    )
                )
            })
        }

        private audit(input: {
            readonly kind: PlatformPitrEventKind
            readonly outcome: PlatformPitrEventOutcome
            readonly actor: string | null
            readonly restorePointId: string | null
            readonly message: string
        }): Effect.Effect<
            PlatformPitrEvent,
            unknown,
            PlatformPitrStore | RuntimeDb | RuntimeDatabasePort
        > {
            return Effect.gen(function* () {
                const store = yield* PlatformPitrStore
                return yield* store.appendEvent({
                    kind: input.kind,
                    outcome: input.outcome,
                    actor: input.actor,
                    restorePointId: input.restorePointId,
                    message: input.message.slice(0, 1024),
                })
            })
        }

        private failPlanRefusal(input: {
            readonly targetTime: Date
            readonly code: PlatformPitrRefusalCode
            readonly reason: string
            readonly dependency: string | null
            readonly manualPath: string | null
            readonly actor: string | null
            readonly baseBackupId?: string | null
            readonly plan?: Record<string, unknown> | null
        }): Effect.Effect<
            never,
            unknown,
            PlatformPitrStore | RuntimeDb | RuntimeDatabasePort
        > {
            return Effect.gen({ self: this }, function* () {
                const store = yield* PlatformPitrStore
                const now = this.now()
                const point = yield* store.createRestorePoint({
                    status: 'failed',
                    targetTime: input.targetTime,
                    baseBackupId: input.baseBackupId ?? null,
                    plan: input.plan ?? null,
                    refusalCode: input.code,
                    refusalDependency: input.dependency,
                    refusalManualPath: input.manualPath,
                    refusalReason: input.reason,
                    actor: input.actor,
                    error: input.reason,
                    requestedAt: now,
                    finishedAt: now,
                })
                yield* this.audit({
                    kind: 'plan',
                    outcome: 'refused',
                    actor: input.actor,
                    restorePointId: point.id,
                    message: `${input.code}: ${input.reason}`,
                })
                return yield* Effect.fail(
                    failureForPlanRefusal({
                        code: input.code,
                        reason: input.reason,
                        dependency: input.dependency,
                        manualPath: input.manualPath,
                    })
                )
            })
        }

        private syncArchive(input: {
            readonly files: readonly PlatformPitrArchiveFile[]
            readonly archiveVolume: string
            readonly image: string
            readonly actor: string | null
        }): Effect.Effect<
            {
                readonly bases: PlatformPitrBaseBackup[]
                readonly segments: PlatformPitrWalSegment[]
            },
            unknown,
            | PlatformPitrStore
            | PlatformPitrDockerPort
            | RuntimeDb
            | RuntimeDatabasePort
            | DockerEngine
            | PlatformPitrCommandPort
        > {
            return Effect.gen({ self: this }, function* () {
                const store = yield* PlatformPitrStore
                const docker = yield* PlatformPitrDockerPort
                const listing = platformPitrArchiveWalSegments(input.files)
                if (listing.length > 0) {
                    yield* store.upsertWalSegments(
                        listing.map((segment) => ({
                            timeline: segment.timeline,
                            segment: segment.segment,
                            startLsn: segment.startLsn,
                            endLsn: segment.endLsn,
                            sizeBytes: segment.sizeBytes,
                            archivedAt: segment.archivedAt,
                        }))
                    )
                }
                yield* store.markWalSegmentsMissing(
                    new Set(listing.map((segment) => segment.segment))
                )
                const existing = yield* store.listBaseBackups()
                for (const candidate of platformPitrArchiveBaseCandidates(
                    input.files
                )) {
                    if (!candidate.hasArchive || !candidate.hasManifest)
                        continue
                    const prior = existing.find(
                        (base) => base.storageKey === candidate.storageKey
                    )
                    if (prior?.status === 'completed') continue
                    const manifestOutput = yield* docker.readArchiveFile({
                        archiveVolume: input.archiveVolume,
                        image: input.image,
                        relativePath: `${candidate.storageKey}/backup_manifest`,
                    })
                    if (manifestOutput === null) continue
                    const manifest = parsePitrBaseBackupManifest(manifestOutput)
                    if (manifest === null) continue
                    const archive = input.files.find(
                        (file) =>
                            file.relativePath ===
                            `${candidate.storageKey}/base.tar.gz`
                    )
                    const startedAt = manifest.startTime ?? candidate.stoppedAt
                    const stoppedAt =
                        candidate.stoppedAt.getTime() < startedAt.getTime()
                            ? startedAt
                            : candidate.stoppedAt
                    yield* store.upsertBaseBackup({
                        id: candidate.id,
                        status: 'completed',
                        timeline: manifest.timeline,
                        systemIdentifier: prior?.systemIdentifier ?? null,
                        postgresVersion: prior?.postgresVersion ?? null,
                        startLsn: manifest.startLsn,
                        stopLsn: manifest.stopLsn,
                        startedAt,
                        stoppedAt,
                        storageKey: candidate.storageKey,
                        archiveVolume: input.archiveVolume,
                        checksum: prior?.checksum ?? null,
                        sizeBytes: archive?.sizeBytes ?? 0,
                        firstWalSegment:
                            walSegmentName(
                                manifest.timeline,
                                manifest.startLsn
                            ) ?? null,
                        lastWalSegment:
                            walSegmentName(
                                manifest.timeline,
                                manifest.stopLsn
                            ) ?? null,
                        error: null,
                        prunedAt: null,
                        createdAt: prior?.createdAt ?? startedAt,
                    })
                }
                const bases = yield* store.listBaseBackups()
                const segments = yield* store.listWalSegments()
                yield* this.audit({
                    kind: 'archive_sync',
                    outcome: 'succeeded',
                    actor: input.actor,
                    restorePointId: null,
                    message: `Scanned platform WAL archive '${input.archiveVolume}': ${String(listing.length)} archived segment(s), ${String(bases.filter((base) => base.status === 'completed').length)} completed base backup(s)`,
                })
                return { bases, segments }
            })
        }

        status(): ReturnType<PlatformPitrServiceShape['status']> {
            return Effect.gen(function* () {
                const store = yield* PlatformPitrStore
                const config = yield* store.findConfig()
                const bases = yield* store.listBaseBackups()
                const segments = yield* store.listWalSegments()
                return buildPlatformPitrStatus({ config, bases, segments })
            })
        }

        configure(
            input: PlatformPitrConfigureServiceInput
        ): ReturnType<PlatformPitrServiceShape['configure']> {
            return Effect.gen({ self: this }, function* () {
                const store = yield* PlatformPitrStore
                const configPort = yield* PlatformPitrConfigPort
                const enabled = input.enabled ?? true
                const archiveVolume =
                    input.archiveVolume.trim() || configPort.archiveVolume()
                const archiveDestination = (
                    input.archiveDestination ?? configPort.archiveDestination()
                ).trim()
                const baseIntervalSeconds =
                    input.baseIntervalSeconds ??
                    configPort.baseIntervalSeconds()
                const baseRetentionDays =
                    input.baseRetentionDays ?? configPort.baseRetentionDays()
                const walRetentionDays =
                    input.walRetentionDays ?? configPort.walRetentionDays()
                try {
                    assertPlatformPitrArchiveVolume(archiveVolume)
                    assertPlatformPitrArchiveDestination(archiveDestination)
                    if (
                        !Number.isInteger(baseIntervalSeconds) ||
                        baseIntervalSeconds < 300 ||
                        baseIntervalSeconds > 30 * 24 * 60 * 60
                    ) {
                        throw new Error(
                            'baseIntervalSeconds must be an integer between 300 and 2592000'
                        )
                    }
                    if (
                        !Number.isInteger(baseRetentionDays) ||
                        baseRetentionDays < 1 ||
                        baseRetentionDays > 365
                    ) {
                        throw new Error(
                            'baseRetentionDays must be an integer between 1 and 365'
                        )
                    }
                    if (
                        !Number.isInteger(walRetentionDays) ||
                        walRetentionDays < 1 ||
                        walRetentionDays > 365
                    ) {
                        throw new Error(
                            'walRetentionDays must be an integer between 1 and 365'
                        )
                    }
                } catch (cause) {
                    return yield* Effect.fail(
                        platformPitrRefused({
                            code: 'config_invalid',
                            reason: refusalReason(cause),
                            dependency: null,
                            manualPath: null,
                        })
                    )
                }
                const saved = yield* store.upsertConfig({
                    enabled,
                    status: enabled ? 'active' : 'disabled',
                    archiveVolume,
                    archiveDestination,
                    baseIntervalSeconds,
                    baseRetentionDays,
                    walRetentionDays,
                })
                yield* this.audit({
                    kind: 'configure',
                    outcome: 'succeeded',
                    actor: input.actor,
                    restorePointId: null,
                    message: `Platform PITR policy saved (archiveVolume=${archiveVolume}, baseRetentionDays=${String(baseRetentionDays)}, walRetentionDays=${String(walRetentionDays)})`,
                })
                return saved
            })
        }

        listBaseBackups(): ReturnType<
            PlatformPitrServiceShape['listBaseBackups']
        > {
            return Effect.gen(function* () {
                const store = yield* PlatformPitrStore
                return { baseBackups: yield* store.listBaseBackups() }
            })
        }

        listWal(): ReturnType<PlatformPitrServiceShape['listWal']> {
            return Effect.gen(function* () {
                const store = yield* PlatformPitrStore
                const segments = yield* store.listWalSegments()
                const bases = yield* store.listBaseBackups()
                const window = recoverablePlatformWindow(bases, segments)
                return {
                    segments,
                    summary: platformPitrWalSummary(segments),
                    recoverableFrom: window.from,
                    recoverableTo: window.to,
                }
            })
        }

        retentionPlan(
            input?: PlatformPitrAccess
        ): ReturnType<PlatformPitrServiceShape['retentionPlan']> {
            return Effect.gen({ self: this }, function* () {
                const store = yield* PlatformPitrStore
                const effective = yield* this.effectiveConfig()
                const bases = yield* store.listBaseBackups()
                const segments = yield* store.listWalSegments()
                const now = this.now()
                const plan = planPlatformPitrRetention({
                    bases,
                    segments,
                    baseRetentionDays: effective.baseRetentionDays,
                    walRetentionDays: effective.walRetentionDays,
                    now,
                })
                yield* this.audit({
                    kind: 'retention',
                    outcome: 'succeeded',
                    actor: input?.actor ?? null,
                    restorePointId: null,
                    message: `Platform PITR retention plan: keep ${String(plan.keepBaseBackupIds.length)} base backup(s)/${String(plan.keepWalSegments.length)} WAL segment(s), prune ${String(plan.pruneBaseBackupIds.length)} base backup(s)/${String(plan.pruneWalSegments.length)} WAL segment(s)`,
                })
                return {
                    policy: {
                        baseIntervalSeconds: effective.baseIntervalSeconds,
                        baseRetentionDays: effective.baseRetentionDays,
                        walRetentionDays: effective.walRetentionDays,
                    },
                    keep: {
                        baseBackupIds: plan.keepBaseBackupIds,
                        walSegments: plan.keepWalSegments,
                    },
                    prune: {
                        baseBackupIds: plan.pruneBaseBackupIds,
                        walSegments: plan.pruneWalSegments,
                    },
                    oldestRecoverableAt: plan.oldestRecoverableAt,
                    computedAt: now,
                }
            })
        }

        planRestore(
            input: PlatformPitrPlanRestoreServiceInput
        ): ReturnType<PlatformPitrServiceShape['planRestore']> {
            return Effect.gen({ self: this }, function* () {
                const store = yield* PlatformPitrStore
                const configPort = yield* PlatformPitrConfigPort
                const docker = yield* PlatformPitrDockerPort
                const effective = yield* this.effectiveConfig()
                const targetTime = input.targetTime
                if (Number.isNaN(targetTime.getTime())) {
                    return yield* this.failPlanRefusal({
                        targetTime,
                        code: 'target_invalid',
                        reason: 'The restore target is not a valid timestamp',
                        dependency: null,
                        manualPath: null,
                        actor: input.actor,
                    })
                }
                const image = configPort.image()
                const scanned = yield* docker.scanArchive({
                    archiveVolume: effective.archiveVolume,
                    image,
                })
                if (!scanned.ok) {
                    return yield* this.failPlanRefusal({
                        targetTime,
                        code: scanned.code,
                        reason: scanned.reason,
                        dependency: scanned.dependency,
                        manualPath: scanned.manualPath,
                        actor: input.actor,
                    })
                }
                const synced = yield* this.syncArchive({
                    files: scanned.files,
                    archiveVolume: effective.archiveVolume,
                    image,
                    actor: input.actor,
                })
                const planned = planPlatformPitrRestore({
                    targetTime,
                    bases: synced.bases,
                    segments: synced.segments,
                })
                if (!planned.ok) {
                    return yield* this.failPlanRefusal({
                        targetTime,
                        code: planned.code,
                        reason: planned.reason,
                        dependency: planned.dependency,
                        manualPath: planned.manualPath,
                        actor: input.actor,
                    })
                }

                const baseArchive = scanned.files.find(
                    (file) =>
                        file.relativePath ===
                        `${planned.baseBackup.storageKey}/base.tar.gz`
                )
                const baseManifest = scanned.files.find(
                    (file) =>
                        file.relativePath ===
                        `${planned.baseBackup.storageKey}/backup_manifest`
                )
                if (baseArchive === undefined || baseManifest === undefined) {
                    const reason = `The base backup archive '${planned.baseBackup.storageKey}' is not present in archive volume '${effective.archiveVolume}'`
                    return yield* this.failPlanRefusal({
                        targetTime,
                        code: 'base_backup_unavailable',
                        reason,
                        dependency: 'platform_base_backup',
                        manualPath: PLATFORM_PITR_BASE_MANUAL_PATH,
                        actor: input.actor,
                        baseBackupId: planned.baseBackup.id,
                        plan: platformPitrPlanAsRecord(planned.plan),
                    })
                }
                const presentSegments = new Set(
                    platformPitrArchiveWalSegments(scanned.files).map(
                        (segment) => segment.segment
                    )
                )
                const missingSegments = planned.plan.walSegments.filter(
                    (segment) => !presentSegments.has(segment)
                )
                if (missingSegments.length > 0) {
                    const reason = `Required WAL segment(s) missing from archive volume '${effective.archiveVolume}': ${missingSegments.join(', ')}`
                    return yield* this.failPlanRefusal({
                        targetTime,
                        code: 'wal_archive_unavailable',
                        reason,
                        dependency: 'wal_archive',
                        manualPath: PLATFORM_PITR_WAL_MANUAL_PATH,
                        actor: input.actor,
                        baseBackupId: planned.baseBackup.id,
                        plan: platformPitrPlanAsRecord(planned.plan),
                    })
                }

                const now = this.now()
                const point = yield* store.createRestorePoint({
                    status: 'planned',
                    targetTime,
                    baseBackupId: planned.baseBackup.id,
                    plan: platformPitrPlanAsRecord(planned.plan),
                    actor: input.actor,
                    requestedAt: now,
                })
                yield* this.audit({
                    kind: 'plan',
                    outcome: 'succeeded',
                    actor: input.actor,
                    restorePointId: point.id,
                    message: `Dry-run platform PITR plan to ${targetTime.toISOString()} from base ${planned.baseBackup.id} (${String(planned.plan.walSegmentCount)} WAL segment(s), timeline ${String(planned.plan.newTimeline)})`,
                })
                return {
                    restorePointId: point.id,
                    dryRun: true,
                    plan: planned.plan,
                    baseBackup: planned.baseBackup,
                    message: `Dry-run plan: restore to ${targetTime.toISOString()} from base ${planned.baseBackup.id}, replay ${String(planned.plan.walSegments.length)} WAL segment(s) (${planned.plan.firstWalSegment}..${planned.plan.lastWalSegment}), new timeline ${String(planned.plan.newTimeline)}. No live database was changed.`,
                }
            })
        }

        verifyRestore(
            input: PlatformPitrVerifyRestoreServiceInput
        ): ReturnType<PlatformPitrServiceShape['verifyRestore']> {
            return Effect.gen({ self: this }, function* () {
                const store = yield* PlatformPitrStore
                const configPort = yield* PlatformPitrConfigPort
                const docker = yield* PlatformPitrDockerPort
                const command = yield* PlatformPitrCommandPort
                const point = yield* store.findRestorePoint(
                    input.restorePointId
                )
                if (point === null) {
                    yield* this.audit({
                        kind: 'verify',
                        outcome: 'refused',
                        actor: input.actor,
                        restorePointId: null,
                        message: `restore_point_not_found: platform restore point '${input.restorePointId}' was not found`,
                    })
                    return yield* Effect.fail(
                        platformPitrRefused({
                            code: 'restore_point_not_found',
                            reason: `Platform restore point '${input.restorePointId}' was not found`,
                        })
                    )
                }
                if (point.status === 'verified') {
                    const existing = platformPitrVerificationFromRecord(
                        point.verification
                    )
                    if (existing !== null) {
                        return {
                            restorePoint: point,
                            verification: { ...existing },
                            message: `Platform restore point ${point.id} was already verified in scratch volume '${existing.scratchVolume}'`,
                        }
                    }
                }
                if (point.status !== 'planned' && point.status !== 'failed') {
                    const reason = `Platform restore point '${point.id}' is ${point.status}; only a planned or failed restore point can be verified`
                    yield* this.audit({
                        kind: 'verify',
                        outcome: 'refused',
                        actor: input.actor,
                        restorePointId: point.id,
                        message: `restore_point_conflict: ${reason}`,
                    })
                    return yield* Effect.fail(
                        platformPitrRefused({
                            code: 'restore_point_conflict',
                            reason,
                        })
                    )
                }
                const plan = platformPitrPlanFromRecord(
                    point.plan,
                    point.targetTime
                )
                if (plan === null) {
                    const reason = `Platform restore point '${point.id}' has no valid persisted restore plan`
                    yield* store.updateRestorePoint(point.id, {
                        status: 'failed',
                        refusalCode: 'restore_point_conflict',
                        refusalDependency: null,
                        refusalManualPath: null,
                        refusalReason: reason,
                        error: reason,
                        finishedAt: this.now(),
                    })
                    yield* this.audit({
                        kind: 'verify',
                        outcome: 'refused',
                        actor: input.actor,
                        restorePointId: point.id,
                        message: `restore_point_conflict: ${reason}`,
                    })
                    return yield* Effect.fail(
                        platformPitrRefused({
                            code: 'restore_point_conflict',
                            reason,
                        })
                    )
                }
                const base =
                    point.baseBackupId === null
                        ? null
                        : yield* store.findBaseBackup(point.baseBackupId)
                if (base?.status !== 'completed') {
                    const reason = `Base backup '${point.baseBackupId ?? 'unknown'}' for platform restore point '${point.id}' is unavailable`
                    yield* store.updateRestorePoint(point.id, {
                        status: 'failed',
                        refusalCode: 'base_backup_unavailable',
                        refusalDependency: 'platform_base_backup',
                        refusalManualPath: PLATFORM_PITR_BASE_MANUAL_PATH,
                        refusalReason: reason,
                        error: reason,
                        finishedAt: this.now(),
                    })
                    yield* this.audit({
                        kind: 'verify',
                        outcome: 'refused',
                        actor: input.actor,
                        restorePointId: point.id,
                        message: `base_backup_unavailable: ${reason}`,
                    })
                    return yield* Effect.fail(
                        platformPitrDependencyMissing({
                            code: 'base_backup_unavailable',
                            reason,
                            dependency: 'platform_base_backup',
                            manualPath: PLATFORM_PITR_BASE_MANUAL_PATH,
                        })
                    )
                }
                const effective = yield* this.effectiveConfig()
                const connectionResult = yield* this.connection().pipe(
                    Effect.result
                )
                if (connectionResult._tag === 'Failure') {
                    const error = connectionResult.failure
                    yield* store.updateRestorePoint(point.id, {
                        status: 'failed',
                        refusalCode: 'config_unavailable',
                        refusalDependency: error.dependency,
                        refusalManualPath: error.manualPath,
                        refusalReason: error.reason,
                        error: error.reason,
                        finishedAt: this.now(),
                    })
                    yield* this.audit({
                        kind: 'verify',
                        outcome: 'refused',
                        actor: input.actor,
                        restorePointId: point.id,
                        message: `config_unavailable: ${error.reason}`,
                    })
                    return yield* Effect.fail(error)
                }
                const connection = connectionResult.success
                const prepared = yield* docker.prepareRecoveryScratch({
                    image: configPort.image(),
                    archiveVolume: effective.archiveVolume,
                    storageKey: base.storageKey,
                    checksum: base.checksum,
                    targetTime: point.targetTime,
                    connection,
                })
                if (!prepared.ok) {
                    const now = this.now()
                    yield* docker.cleanupScratch({
                        scratchVolume: null,
                        recoveryContainerId: null,
                    })
                    yield* store.updateRestorePoint(point.id, {
                        status: 'failed',
                        refusalCode: prepared.code,
                        refusalDependency: prepared.dependency,
                        refusalManualPath: prepared.manualPath,
                        refusalReason: prepared.reason,
                        error: prepared.reason,
                        finishedAt: now,
                    })
                    yield* this.audit({
                        kind: 'verify',
                        outcome:
                            prepared.code === 'verification_failed'
                                ? 'failed'
                                : 'refused',
                        actor: input.actor,
                        restorePointId: point.id,
                        message: `${prepared.code}: ${prepared.reason}`,
                    })
                    if (isDependencyCode(prepared.code)) {
                        return yield* Effect.fail(
                            platformPitrDependencyMissing({
                                code: prepared.code,
                                reason: prepared.reason,
                                dependency:
                                    prepared.dependency ??
                                    'platform_base_backup',
                                manualPath:
                                    prepared.manualPath ??
                                    PLATFORM_PITR_BASE_MANUAL_PATH,
                            })
                        )
                    }
                    return yield* Effect.fail(
                        platformPitrRefused({
                            code: prepared.code,
                            reason: prepared.reason,
                            dependency: prepared.dependency,
                            manualPath: prepared.manualPath,
                        })
                    )
                }
                const recoveryContainerId = prepared.recoveryContainerId
                const scratchVolume = prepared.scratchVolume
                const query = (sql: string) =>
                    command.exec(recoveryContainerId, [
                        'sh',
                        '-c',
                        'psql -U "$1" -d "$2" -tA -c "$3"',
                        'platform-pitr-verify',
                        connection.user,
                        connection.database,
                        sql,
                    ])
                const failVerification = (inputFailure: {
                    readonly code: 'verification_failed' | 'probe_failed'
                    readonly reason: string
                }): Effect.Effect<
                    never,
                    unknown,
                    | PlatformPitrStore
                    | PlatformPitrDockerPort
                    | RuntimeDb
                    | RuntimeDatabasePort
                    | DockerEngine
                    | PlatformPitrCommandPort
                > =>
                    Effect.gen({ self: this }, function* () {
                        yield* docker.cleanupScratch({
                            scratchVolume,
                            recoveryContainerId,
                        })
                        const now = this.now()
                        yield* store.updateRestorePoint(point.id, {
                            status: 'failed',
                            refusalCode: inputFailure.code,
                            refusalDependency: null,
                            refusalManualPath:
                                PLATFORM_PITR_CUTOVER_MANUAL_PATH,
                            refusalReason: inputFailure.reason,
                            error: inputFailure.reason,
                            finishedAt: now,
                        })
                        yield* this.audit({
                            kind: 'verify',
                            outcome: 'failed',
                            actor: input.actor,
                            restorePointId: point.id,
                            message: `${inputFailure.code}: ${inputFailure.reason}`,
                        })
                        return yield* Effect.fail(
                            platformPitrRefused({
                                code: inputFailure.code,
                                reason: inputFailure.reason,
                                manualPath: PLATFORM_PITR_CUTOVER_MANUAL_PATH,
                            })
                        )
                    })
                const systemIdResult = yield* query(
                    'SELECT system_identifier FROM pg_control_system()'
                )
                const timelineResult = yield* query(
                    'SELECT timeline_id FROM pg_control_checkpoint()'
                )
                const recoveryResult = yield* query(
                    'SELECT pg_is_in_recovery()'
                )
                const canaryResult = yield* query('SELECT 1')
                if (
                    systemIdResult.exitCode !== 0 ||
                    timelineResult.exitCode !== 0 ||
                    recoveryResult.exitCode !== 0 ||
                    canaryResult.exitCode !== 0
                ) {
                    return yield* failVerification({
                        code: 'probe_failed',
                        reason: 'The recovered platform database did not answer the verification queries',
                    })
                }
                const systemIdentifier = systemIdResult.output.trim()
                if (systemIdentifier === '') {
                    return yield* failVerification({
                        code: 'verification_failed',
                        reason: 'The recovered platform database did not answer the system-identifier query',
                    })
                }
                const timeline = Number(timelineResult.output.trim())
                if (
                    !Number.isInteger(timeline) ||
                    timeline !== plan.newTimeline
                ) {
                    return yield* failVerification({
                        code: 'verification_failed',
                        reason: `The recovered timeline ${timelineResult.output.trim()} is not the planned timeline ${String(plan.newTimeline)}`,
                    })
                }
                if (recoveryResult.output.trim() !== 'f') {
                    return yield* failVerification({
                        code: 'verification_failed',
                        reason: 'The recovered platform database is still in recovery and was not promoted',
                    })
                }
                if (canaryResult.output.trim() !== '1') {
                    return yield* failVerification({
                        code: 'verification_failed',
                        reason: 'The recovered platform database did not answer the canary query',
                    })
                }
                if (
                    base.systemIdentifier !== null &&
                    base.systemIdentifier !== systemIdentifier
                ) {
                    return yield* failVerification({
                        code: 'verification_failed',
                        reason: `The recovered system identifier ${systemIdentifier} does not match the base backup's ${base.systemIdentifier}`,
                    })
                }
                yield* docker.stopRecoveryContainer(recoveryContainerId)
                const verifiedAt = this.now()
                const verification = {
                    systemIdentifier,
                    timeline,
                    inRecovery: false,
                    canary: true,
                    scratchVolume,
                    verifiedAt,
                }
                const updated = yield* store.updateRestorePoint(point.id, {
                    status: 'verified',
                    verification:
                        platformPitrVerificationAsRecord(verification),
                    verifiedAt,
                    refusalCode: null,
                    refusalDependency: null,
                    refusalManualPath: null,
                    refusalReason: null,
                    error: null,
                })
                yield* this.audit({
                    kind: 'verify',
                    outcome: 'succeeded',
                    actor: input.actor,
                    restorePointId: point.id,
                    message: `Verified platform scratch recovery in volume '${scratchVolume}' (system ${systemIdentifier}, timeline ${String(timeline)})`,
                })
                return {
                    restorePoint: updated,
                    verification,
                    message: `Scratch verification passed for restore point ${point.id} in volume '${scratchVolume}'; the live platform database was untouched.`,
                }
            })
        }

        cutover(
            input: PlatformPitrCutoverServiceInput
        ): ReturnType<PlatformPitrServiceShape['cutover']> {
            return Effect.gen({ self: this }, function* () {
                const store = yield* PlatformPitrStore
                const configPort = yield* PlatformPitrConfigPort
                const docker = yield* PlatformPitrDockerPort
                const point = yield* store.findRestorePoint(
                    input.restorePointId
                )
                if (point === null) {
                    yield* this.audit({
                        kind: 'cutover',
                        outcome: 'refused',
                        actor: input.actor,
                        restorePointId: null,
                        message: `restore_point_not_found: platform restore point '${input.restorePointId}' was not found`,
                    })
                    return yield* Effect.fail(
                        platformPitrRefused({
                            code: 'restore_point_not_found',
                            reason: `Platform restore point '${input.restorePointId}' was not found`,
                        })
                    )
                }
                if (!input.confirm) {
                    const reason =
                        'A platform PITR cutover replaces the live platform database data volume; pass confirm: true to proceed'
                    yield* store.updateRestorePoint(point.id, {
                        refusalCode: 'cutover_unconfirmed',
                        refusalDependency: null,
                        refusalManualPath: PLATFORM_PITR_CUTOVER_MANUAL_PATH,
                        refusalReason: reason,
                    })
                    yield* this.audit({
                        kind: 'cutover',
                        outcome: 'refused',
                        actor: input.actor,
                        restorePointId: point.id,
                        message: `cutover_unconfirmed: ${reason}`,
                    })
                    return yield* Effect.fail(
                        platformPitrRefused({
                            code: 'cutover_unconfirmed',
                            reason,
                            manualPath: PLATFORM_PITR_CUTOVER_MANUAL_PATH,
                        })
                    )
                }
                if (point.status !== 'verified') {
                    const code =
                        point.status === 'completed'
                            ? ('restore_point_conflict' as const)
                            : ('cutover_not_verified' as const)
                    const reason = `Platform restore point '${point.id}' is ${point.status}; only a verified restore point can be cut over`
                    yield* store.updateRestorePoint(point.id, {
                        refusalCode: code,
                        refusalDependency: null,
                        refusalManualPath: PLATFORM_PITR_CUTOVER_MANUAL_PATH,
                        refusalReason: reason,
                    })
                    yield* this.audit({
                        kind: 'cutover',
                        outcome: 'refused',
                        actor: input.actor,
                        restorePointId: point.id,
                        message: `${code}: ${reason}`,
                    })
                    return yield* Effect.fail(
                        platformPitrRefused({
                            code,
                            reason,
                            manualPath: PLATFORM_PITR_CUTOVER_MANUAL_PATH,
                        })
                    )
                }
                const verification = platformPitrVerificationFromRecord(
                    point.verification
                )
                if (verification === null) {
                    const reason = `Platform restore point '${point.id}' has no persisted scratch verification result`
                    yield* store.updateRestorePoint(point.id, {
                        refusalCode: 'cutover_not_verified',
                        refusalDependency: null,
                        refusalManualPath: PLATFORM_PITR_CUTOVER_MANUAL_PATH,
                        refusalReason: reason,
                    })
                    yield* this.audit({
                        kind: 'cutover',
                        outcome: 'refused',
                        actor: input.actor,
                        restorePointId: point.id,
                        message: `cutover_not_verified: ${reason}`,
                    })
                    return yield* Effect.fail(
                        platformPitrRefused({
                            code: 'cutover_not_verified',
                            reason,
                            manualPath: PLATFORM_PITR_CUTOVER_MANUAL_PATH,
                        })
                    )
                }
                const connectionResult = yield* this.connection().pipe(
                    Effect.result
                )
                if (connectionResult._tag === 'Failure') {
                    const error = connectionResult.failure
                    yield* store.updateRestorePoint(point.id, {
                        status: 'failed',
                        refusalCode: 'config_unavailable',
                        refusalDependency: error.dependency,
                        refusalManualPath: error.manualPath,
                        refusalReason: error.reason,
                        error: error.reason,
                        finishedAt: this.now(),
                    })
                    yield* this.audit({
                        kind: 'cutover',
                        outcome: 'refused',
                        actor: input.actor,
                        restorePointId: point.id,
                        message: `config_unavailable: ${error.reason}`,
                    })
                    return yield* Effect.fail(error)
                }
                const outcome = yield* docker.cutover({
                    image: configPort.image(),
                    scratchVolume: verification.scratchVolume,
                    connection: connectionResult.success,
                })
                if (!outcome.ok) {
                    const now = this.now()
                    yield* store.updateRestorePoint(point.id, {
                        status: 'failed',
                        cutover: {
                            previousVolume: null,
                            recoveredVolume: verification.scratchVolume,
                            targetContainerId: null,
                            cutoverAt: now.toISOString(),
                            refusalCode: outcome.code,
                            reason: outcome.reason,
                        },
                        refusalCode: outcome.code,
                        refusalDependency: outcome.dependency,
                        refusalManualPath:
                            outcome.manualPath ??
                            PLATFORM_PITR_CUTOVER_MANUAL_PATH,
                        refusalReason: outcome.reason,
                        error: outcome.reason,
                        finishedAt: now,
                    })
                    yield* this.audit({
                        kind: 'cutover',
                        outcome: 'failed',
                        actor: input.actor,
                        restorePointId: point.id,
                        message: `${outcome.code}: ${outcome.reason}`,
                    })
                    return yield* Effect.fail(
                        platformPitrRefused({
                            code: outcome.code,
                            reason: outcome.reason,
                            dependency: outcome.dependency,
                            manualPath:
                                outcome.manualPath ??
                                PLATFORM_PITR_CUTOVER_MANUAL_PATH,
                        })
                    )
                }
                const cutoverAt = this.now()
                const updated = yield* store.updateRestorePoint(point.id, {
                    status: 'completed',
                    cutover: {
                        previousVolume: outcome.previousVolume,
                        recoveredVolume: outcome.recoveredVolume,
                        targetContainerId: outcome.targetContainerId,
                        cutoverAt: cutoverAt.toISOString(),
                    },
                    recoveredVolume: outcome.recoveredVolume,
                    previousVolume: outcome.previousVolume,
                    timeline: verification.timeline,
                    systemIdentifier: verification.systemIdentifier,
                    confirmedBy: input.actor,
                    verification:
                        platformPitrVerificationAsRecord(verification),
                    verifiedAt: point.verifiedAt ?? verification.verifiedAt,
                    completedAt: cutoverAt,
                    finishedAt: cutoverAt,
                    refusalCode: null,
                    refusalDependency: null,
                    refusalManualPath: null,
                    refusalReason: null,
                    error: null,
                })
                yield* this.audit({
                    kind: 'cutover',
                    outcome: 'succeeded',
                    actor: input.actor,
                    restorePointId: point.id,
                    message: `Cut over platform database to restore point ${point.id}; previous volume '${outcome.previousVolume}' preserved`,
                })
                return {
                    restorePoint: updated,
                    cutover: {
                        previousVolume: outcome.previousVolume,
                        recoveredVolume: outcome.recoveredVolume,
                        targetContainerId: outcome.targetContainerId,
                        cutoverAt,
                    },
                    message: `Platform PITR cutover completed at ${cutoverAt.toISOString()}; recovered volume '${outcome.recoveredVolume}', previous volume '${outcome.previousVolume}' preserved for rollback`,
                }
            })
        }

        history(input?: {
            readonly limit?: number
        }): ReturnType<PlatformPitrServiceShape['history']> {
            return Effect.gen(function* () {
                const store = yield* PlatformPitrStore
                return {
                    restorePoints: yield* store.listRestorePoints(
                        input?.limit ?? 25
                    ),
                }
            })
        }

        events(input?: {
            readonly limit?: number
        }): ReturnType<PlatformPitrServiceShape['events']> {
            return Effect.gen(function* () {
                const store = yield* PlatformPitrStore
                return {
                    events: yield* store.listEvents(input?.limit ?? 25),
                }
            })
        }
    }
}
