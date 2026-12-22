import { randomUUID } from 'node:crypto'

import { Effect } from 'effect'
import { describe, expect, it, vi } from 'vitest'

import type {
    PlatformPitrBaseBackup,
    PlatformPitrConfig,
    PlatformPitrEvent,
    PlatformPitrRestorePoint,
    PlatformPitrWalSegment,
} from '@deployer/runtime-contracts/modules/platform-db-pitr'

import { RuntimeNotFound } from '../../../../core/runtime.errors'
import { provideTo, run } from '../../../runners/testing'

import { PlatformPitrCommandPort } from './platform-pitr-command.port'
import { PlatformPitrConfigPort } from './platform-pitr-config.port'
import { PlatformPitrDependencyMissing } from './platform-pitr-dependency-missing.error'
import { PlatformPitrDockerPort } from './platform-pitr-docker.port'
import { PlatformPitrRefused } from './platform-pitr-refused.error'
import {
    PlatformPitrStore,
    type PlatformPitrStoreShape,
} from './platform-pitr.repository'
import {
    PLATFORM_PITR_ARCHIVE_MANUAL_PATH,
    PLATFORM_PITR_BASE_MANUAL_PATH,
    PLATFORM_PITR_IMAGE,
    PLATFORM_PITR_WAL_MANUAL_PATH,
    type PlatformPitrArchiveFile,
    type PlatformPitrArchiveScanOutcome,
    type PlatformPitrCutoverOutcome,
    type PlatformPitrScratchOutcome,
} from './platform-pitr.rules'
import { PlatformPitrService } from './platform-pitr.service'

import type { PlatformDbConnection } from '../platform-db-backup.rules'


const NOW = new Date('2026-12-07T12:00:00.000Z')
const BASE_ID = '11111111-1111-4111-8111-111111111111'
const OLD_BASE_ID = '22222222-2222-4222-8222-222222222222'
const ARCHIVE_VOLUME = 'deployer-platform-pitr-wal'
const SCRATCH_VOLUME = 'deployer-platform-pitr-restore-abcdef0123456789'
const RECOVERY_CONTAINER = 'recovery-container-1'
const SYSTEM_IDENTIFIER = '7000000000000000001'
const TARGET_TIME = new Date('2026-12-07T10:15:00.000Z')
const CONNECTION: PlatformDbConnection = {
    host: 'global-db',
    port: 5432,
    user: 'deployer',
    database: 'deployer',
    password: 's3cr3t-p@ss word',
    hasPassword: true,
    network: 'deployer-platform',
}

const MANIFEST = JSON.stringify({
    'PostgreSQL-Backup-Manifest-Version': 2,
    'WAL-Ranges': [
        {
            Timeline: 1,
            'Start-LSN': '0/1000000',
            'End-LSN': '0/2000000',
        },
    ],
    'Start-Time': '2026-12-07T08:00:00.000Z',
})

function archiveFiles(
    options: {
        readonly includeBase?: boolean
        readonly segments?: string[]
    } = {}
): PlatformPitrArchiveFile[] {
    const files: PlatformPitrArchiveFile[] = []
    if (options.includeBase !== false) {
        files.push(
            {
                path: `./base/${BASE_ID}/base.tar.gz`,
                relativePath: `base/${BASE_ID}/base.tar.gz`,
                sizeBytes: 4096,
                mtimeSeconds: Date.parse('2026-12-07T09:00:00.000Z') / 1000,
            },
            {
                path: `./base/${BASE_ID}/backup_manifest`,
                relativePath: `base/${BASE_ID}/backup_manifest`,
                sizeBytes: 512,
                mtimeSeconds: Date.parse('2026-12-07T09:00:01.000Z') / 1000,
            }
        )
    }
    for (const segment of options.segments ?? [
        '000000010000000000000002',
        '000000010000000000000003',
    ]) {
        files.push({
            path: `./${segment}`,
            relativePath: segment,
            sizeBytes: 16 * 1024 * 1024,
            mtimeSeconds: segment.endsWith('2')
                ? Date.parse('2026-12-07T10:00:00.000Z') / 1000
                : Date.parse('2026-12-07T10:20:00.000Z') / 1000,
        })
    }
    return files
}

function baseFixture(
    overrides: Partial<PlatformPitrBaseBackup> = {}
): PlatformPitrBaseBackup {
    return {
        id: BASE_ID,
        status: 'completed',
        timeline: 1,
        systemIdentifier: SYSTEM_IDENTIFIER,
        postgresVersion: '16.4',
        startLsn: '0/1000000',
        stopLsn: '0/2000000',
        startedAt: new Date('2026-12-07T08:00:00.000Z'),
        stoppedAt: new Date('2026-12-07T09:00:00.000Z'),
        storageKey: `base/${BASE_ID}`,
        archiveVolume: ARCHIVE_VOLUME,
        checksum:
            'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa',
        sizeBytes: 4096,
        firstWalSegment: '000000010000000000000001',
        lastWalSegment: '000000010000000000000002',
        error: null,
        prunedAt: null,
        createdAt: new Date('2026-12-07T08:00:00.000Z'),
        ...overrides,
    }
}

type MemoryState = {
    config: PlatformPitrConfig | null
    bases: PlatformPitrBaseBackup[]
    segments: PlatformPitrWalSegment[]
    restorePoints: PlatformPitrRestorePoint[]
    events: PlatformPitrEvent[]
}

function memoryStore() {
    const state: MemoryState = {
        config: null,
        bases: [],
        segments: [],
        restorePoints: [],
        events: [],
    }
    const store: PlatformPitrStoreShape = {
        findConfig: () => Effect.succeed(state.config),
        upsertConfig: (input) =>
            Effect.sync(() => {
                const now = new Date()
                state.config = {
                    id: state.config?.id ?? randomUUID(),
                    configKey: 'default',
                    enabled: input.enabled,
                    status: input.status,
                    archiveVolume: input.archiveVolume,
                    archiveDestination: input.archiveDestination,
                    baseIntervalSeconds: input.baseIntervalSeconds,
                    baseRetentionDays: input.baseRetentionDays,
                    walRetentionDays: input.walRetentionDays,
                    lastArchiveAt: state.config?.lastArchiveAt ?? null,
                    lastArchiveFailure:
                        state.config?.lastArchiveFailure ?? null,
                    lastBaseBackupAt: state.config?.lastBaseBackupAt ?? null,
                    lastRestoreAt: state.config?.lastRestoreAt ?? null,
                    oldestRecoverableAt:
                        state.config?.oldestRecoverableAt ?? null,
                    createdAt: state.config?.createdAt ?? now,
                    updatedAt: now,
                }
                return state.config
            }),
        listBaseBackups: () =>
            Effect.succeed(
                [...state.bases].sort(
                    (l, r) => r.startedAt.getTime() - l.startedAt.getTime()
                )
            ),
        findBaseBackup: (id) =>
            Effect.succeed(state.bases.find((base) => base.id === id) ?? null),
        upsertBaseBackup: (input) =>
            Effect.sync(() => {
                const index = state.bases.findIndex(
                    (base) => base.storageKey === input.storageKey
                )
                if (index >= 0) state.bases[index] = input
                else state.bases.push(input)
                return input
            }),
        listWalSegments: () =>
            Effect.succeed(
                [...state.segments].sort((l, r) =>
                    l.segment.localeCompare(r.segment)
                )
            ),
        upsertWalSegments: (segments) =>
            Effect.sync(() => {
                const out: PlatformPitrWalSegment[] = []
                for (const segment of segments) {
                    const existing = state.segments.find(
                        (row) =>
                            row.timeline === segment.timeline &&
                            row.segment === segment.segment
                    )
                    const row: PlatformPitrWalSegment = {
                        id: existing?.id ?? randomUUID(),
                        timeline: segment.timeline,
                        segment: segment.segment,
                        startLsn: segment.startLsn,
                        endLsn: segment.endLsn,
                        status: 'archived',
                        sizeBytes: segment.sizeBytes,
                        archivedAt: segment.archivedAt,
                        prunedAt: null,
                        createdAt: existing?.createdAt ?? new Date(),
                    }
                    if (existing === undefined) state.segments.push(row)
                    else state.segments[state.segments.indexOf(existing)] = row
                    out.push(row)
                }
                return out
            }),
        markWalSegmentsMissing: (present) =>
            Effect.sync(() => {
                let count = 0
                state.segments = state.segments.map((segment) => {
                    if (
                        segment.status !== 'pruned' &&
                        segment.status !== 'missing' &&
                        !present.has(segment.segment)
                    ) {
                        count += 1
                        return { ...segment, status: 'missing' }
                    }
                    return segment
                })
                return count
            }),
        createRestorePoint: (input) =>
            Effect.sync(() => {
                const now = input.requestedAt ?? new Date()
                const point: PlatformPitrRestorePoint = {
                    id: randomUUID(),
                    status: input.status,
                    targetTime: input.targetTime,
                    baseBackupId: input.baseBackupId,
                    plan: input.plan,
                    verification: null,
                    cutover: null,
                    refusalCode: input.refusalCode ?? null,
                    refusalDependency: input.refusalDependency ?? null,
                    refusalManualPath: input.refusalManualPath ?? null,
                    refusalReason: input.refusalReason ?? null,
                    recoveredVolume: null,
                    previousVolume: null,
                    timeline: null,
                    systemIdentifier: null,
                    actor: input.actor,
                    confirmedBy: null,
                    requestedAt: now,
                    verifiedAt: null,
                    completedAt: null,
                    finishedAt: input.finishedAt ?? null,
                    rolledBackAt: null,
                    error: input.error ?? null,
                    createdAt: now,
                    updatedAt: now,
                }
                state.restorePoints.push(point)
                return point
            }),
        updateRestorePoint: (id, patch) =>
            Effect.sync(() => {
                const index = state.restorePoints.findIndex(
                    (point) => point.id === id
                )
                if (index < 0)
                    throw new RuntimeNotFound({
                        reason: `Platform PITR restore point "${id}" was not found`,
                    })
                const current = state.restorePoints[index]
                if (current === undefined) throw new Error('missing point')
                const defined = Object.fromEntries(
                    (
                        Object.entries(patch) as [
                            string,
                            unknown,
                        ][]
                    ).filter(([, value]) => value !== undefined)
                )
                const updated = {
                    ...current,
                    ...defined,
                    updatedAt: new Date(),
                }
                state.restorePoints[index] = updated
                return updated
            }),
        findRestorePoint: (id) =>
            Effect.succeed(
                state.restorePoints.find((point) => point.id === id) ?? null
            ),
        listRestorePoints: (limit) =>
            Effect.succeed([...state.restorePoints].reverse().slice(0, limit)),
        appendEvent: (input) =>
            Effect.sync(() => {
                const event: PlatformPitrEvent = {
                    id: randomUUID(),
                    kind: input.kind,
                    outcome: input.outcome,
                    actor: input.actor,
                    restorePointId: input.restorePointId,
                    message: input.message,
                    createdAt: new Date(),
                }
                state.events.push(event)
                return event
            }),
        listEvents: (limit) =>
            Effect.succeed([...state.events].reverse().slice(0, limit)),
    }
    return { state, store }
}

type FixtureInput = {
    readonly scan?: PlatformPitrArchiveScanOutcome
    readonly files?: PlatformPitrArchiveFile[]
    readonly manifest?: string | null
    readonly prepare?: PlatformPitrScratchOutcome
    readonly cutover?: PlatformPitrCutoverOutcome
    readonly sql?: {
        readonly systemIdentifier?: string
        readonly timeline?: string
        readonly inRecovery?: string
        readonly canary?: string
        readonly exitCode?: number
    }
    readonly seed?: (state: MemoryState) => void
}

function fixture(input: FixtureInput = {}) {
    const memory = memoryStore()
    input.seed?.(memory.state)
    const files = input.files ?? archiveFiles()
    const scanResult = input.scan ?? { ok: true as const, files }
    const prepareResult =
        input.prepare ??
        ({
            ok: true,
            scratchVolume: SCRATCH_VOLUME,
            recoveryContainerId: RECOVERY_CONTAINER,
        } satisfies PlatformPitrScratchOutcome)
    const cutoverResult =
        input.cutover ??
        ({
            ok: true,
            recoveredVolume: SCRATCH_VOLUME,
            previousVolume: 'deployer-platform-pitr-rollback-abcdef0123456789',
            targetContainerId: 'global-db-container',
        } satisfies PlatformPitrCutoverOutcome)

    const docker = {
        scanArchive: vi.fn(() => Effect.succeed(scanResult)),
        readArchiveFile: vi.fn(() =>
            Effect.succeed(
                input.manifest === undefined ? MANIFEST : input.manifest
            )
        ),
        prepareRecoveryScratch: vi.fn(() => Effect.succeed(prepareResult)),
        stopRecoveryContainer: vi.fn(() => Effect.void),
        cleanupScratch: vi.fn(() => Effect.void),
        cutover: vi.fn(() => Effect.succeed(cutoverResult)),
    }
    const command = {
        run: vi.fn(() => Effect.succeed({ exitCode: 0, output: '' })),
        exec: vi.fn((_containerId: string, argv: readonly string[]) => {
            const sql = argv.at(-1) ?? ''
            const exitCode = input.sql?.exitCode ?? 0
            if (sql.includes('system_identifier')) {
                return Effect.succeed({
                    exitCode,
                    output: input.sql?.systemIdentifier ?? SYSTEM_IDENTIFIER,
                })
            }
            if (sql.includes('timeline_id')) {
                return Effect.succeed({
                    exitCode,
                    output: input.sql?.timeline ?? '2',
                })
            }
            if (sql.includes('pg_is_in_recovery')) {
                return Effect.succeed({
                    exitCode,
                    output: input.sql?.inRecovery ?? 'f',
                })
            }
            if (sql.trim() === 'SELECT 1') {
                return Effect.succeed({
                    exitCode,
                    output: input.sql?.canary ?? '1',
                })
            }
            return Effect.succeed({ exitCode: 0, output: '' })
        }),
    }
    const config = {
        connection: vi.fn(() => Effect.succeed(CONNECTION)),
        image: () => PLATFORM_PITR_IMAGE,
        archiveVolume: () => ARCHIVE_VOLUME,
        archiveDestination: () => 'local-volume',
        baseIntervalSeconds: () => 86_400,
        baseRetentionDays: () => 7,
        walRetentionDays: () => 7,
    }
    const service = provideTo(
        new PlatformPitrService.live({ now: () => NOW }),
        (effect) =>
            effect.pipe(
                Effect.provideService(PlatformPitrStore, memory.store),
                Effect.provideService(PlatformPitrConfigPort, config),
                Effect.provideService(PlatformPitrDockerPort, docker),
                Effect.provideService(PlatformPitrCommandPort, command)
            )
    )
    return {
        state: memory.state,
        store: memory.store,
        docker,
        command,
        config,
        service,
    }
}

async function failureOf(
    effect: Effect.Effect<unknown, unknown>
): Promise<unknown> {
    try {
        await run(effect)
    } catch (error) {
        return error
    }
    throw new Error('expected the effect to fail')
}

describe('PlatformPitrService', () => {
    it('plans dry-run, persists ledger/audit, verifies scratch, gates cutover on confirm and completes', async () => {
        const fx = fixture()
        const planned = await run(
            fx.service.planRestore({
                actor: 'operator-1',
                targetTime: TARGET_TIME,
            })
        )
        expect(planned.dryRun).toBe(true)
        expect(planned.plan.walSegments).toEqual([
            '000000010000000000000002',
            '000000010000000000000003',
        ])
        expect(planned.plan.newTimeline).toBe(2)
        expect(fx.state.bases).toHaveLength(1)
        expect(fx.state.segments).toHaveLength(2)
        expect(fx.state.restorePoints).toHaveLength(1)
        const plannedRow = fx.state.restorePoints[0]
        expect(plannedRow?.status).toBe('planned')
        expect(plannedRow?.actor).toBe('operator-1')
        expect(plannedRow?.plan).toMatchObject({
            baseBackupId: BASE_ID,
            targetTime: TARGET_TIME.toISOString(),
        })
        expect(
            fx.state.events.map((event) => `${event.kind}:${event.outcome}`)
        ).toEqual(['archive_sync:succeeded', 'plan:succeeded'])
        expect(fx.docker.scanArchive).toHaveBeenCalledWith({
            archiveVolume: ARCHIVE_VOLUME,
            image: PLATFORM_PITR_IMAGE,
        })
        expect(fx.docker.readArchiveFile).toHaveBeenCalledWith({
            archiveVolume: ARCHIVE_VOLUME,
            image: PLATFORM_PITR_IMAGE,
            relativePath: `base/${BASE_ID}/backup_manifest`,
        })

        const verified = await run(
            fx.service.verifyRestore({
                actor: 'operator-1',
                restorePointId: planned.restorePointId,
            })
        )
        expect(verified.verification).toMatchObject({
            systemIdentifier: SYSTEM_IDENTIFIER,
            timeline: 2,
            inRecovery: false,
            canary: true,
            scratchVolume: SCRATCH_VOLUME,
        })
        expect(verified.restorePoint.status).toBe('verified')
        expect(fx.docker.prepareRecoveryScratch).toHaveBeenCalledWith({
            image: PLATFORM_PITR_IMAGE,
            archiveVolume: ARCHIVE_VOLUME,
            storageKey: `base/${BASE_ID}`,
            checksum: null,
            targetTime: TARGET_TIME,
            connection: CONNECTION,
        })
        expect(fx.command.exec).toHaveBeenCalledTimes(4)
        expect(fx.command.exec.mock.calls[0]?.[0]).toBe(RECOVERY_CONTAINER)
        expect(fx.docker.stopRecoveryContainer).toHaveBeenCalledWith(
            RECOVERY_CONTAINER
        )
        const verifiedRow = fx.state.restorePoints[0]
        expect(verifiedRow?.status).toBe('verified')
        expect(verifiedRow?.verification).toMatchObject({
            scratchVolume: SCRATCH_VOLUME,
            timeline: 2,
        })
        expect(fx.state.events.at(-1)).toMatchObject({
            kind: 'verify',
            outcome: 'succeeded',
            restorePointId: planned.restorePointId,
        })

        const unconfirmed = await failureOf(
            fx.service.cutover({
                actor: 'operator-1',
                restorePointId: planned.restorePointId,
                confirm: false,
            })
        )
        expect(unconfirmed).toBeInstanceOf(PlatformPitrRefused)
        expect((unconfirmed as PlatformPitrRefused).code).toBe(
            'cutover_unconfirmed'
        )
        expect(fx.docker.cutover).not.toHaveBeenCalled()
        const stillVerified = fx.state.restorePoints[0]
        expect(stillVerified?.status).toBe('verified')
        expect(stillVerified?.refusalCode).toBe('cutover_unconfirmed')
        expect(fx.state.events.at(-1)).toMatchObject({
            kind: 'cutover',
            outcome: 'refused',
        })

        const cutover = await run(
            fx.service.cutover({
                actor: 'operator-1',
                restorePointId: planned.restorePointId,
                confirm: true,
            })
        )
        expect(fx.docker.cutover).toHaveBeenCalledWith({
            image: PLATFORM_PITR_IMAGE,
            scratchVolume: SCRATCH_VOLUME,
            connection: CONNECTION,
        })
        expect(cutover.restorePoint.status).toBe('completed')
        expect(cutover.cutover).toMatchObject({
            previousVolume: 'deployer-platform-pitr-rollback-abcdef0123456789',
            recoveredVolume: SCRATCH_VOLUME,
            targetContainerId: 'global-db-container',
        })
        const completed = fx.state.restorePoints[0]
        expect(completed?.status).toBe('completed')
        expect(completed?.confirmedBy).toBe('operator-1')
        expect(completed?.previousVolume).toBe(
            'deployer-platform-pitr-rollback-abcdef0123456789'
        )
        expect(completed?.recoveredVolume).toBe(SCRATCH_VOLUME)
        expect(completed?.timeline).toBe(2)
        expect(completed?.systemIdentifier).toBe(SYSTEM_IDENTIFIER)
        expect(fx.state.events.at(-1)).toMatchObject({
            kind: 'cutover',
            outcome: 'succeeded',
            restorePointId: planned.restorePointId,
        })

        const history = await run(fx.service.history())
        expect(history.restorePoints).toHaveLength(1)
        expect(history.restorePoints[0]?.status).toBe('completed')
        const events = await run(fx.service.events())
        expect(events.events.length).toBeGreaterThanOrEqual(5)
        const status = await run(fx.service.status())
        expect(status.configured).toBe(false)
        expect(status.baseBackups).toHaveLength(1)
        expect(status.wal.archived).toBe(2)
    })

    it('refuses a missing archive volume with a typed dependency refusal and persists the failed ledger row', async () => {
        const fx = fixture({
            scan: {
                ok: false,
                code: 'archive_volume_missing',
                dependency: 'platform_wal_archive',
                manualPath: PLATFORM_PITR_ARCHIVE_MANUAL_PATH,
                reason: "The platform PITR archive volume 'deployer-platform-pitr-wal' does not exist on the Docker engine",
            },
        })
        const error = await failureOf(
            fx.service.planRestore({
                actor: 'operator-1',
                targetTime: TARGET_TIME,
            })
        )
        expect(error).toBeInstanceOf(PlatformPitrDependencyMissing)
        expect(error).toMatchObject({
            code: 'archive_volume_missing',
            dependency: 'platform_wal_archive',
            manualPath: PLATFORM_PITR_ARCHIVE_MANUAL_PATH,
        })
        expect(fx.state.restorePoints).toHaveLength(1)
        expect(fx.state.restorePoints[0]).toMatchObject({
            status: 'failed',
            refusalCode: 'archive_volume_missing',
            refusalDependency: 'platform_wal_archive',
            actor: 'operator-1',
        })
        expect(fx.state.events.at(-1)).toMatchObject({
            kind: 'plan',
            outcome: 'refused',
        })
        expect(fx.command.exec).not.toHaveBeenCalled()
    })

    it('refuses target out of window and missing base/WAL with persisted typed refusals', async () => {
        const noBase = fixture({
            files: archiveFiles({ includeBase: false }),
        })
        const noBaseError = await failureOf(
            noBase.service.planRestore({
                actor: 'operator-1',
                targetTime: TARGET_TIME,
            })
        )
        expect(noBaseError).toBeInstanceOf(PlatformPitrDependencyMissing)
        expect(noBaseError).toMatchObject({
            code: 'base_backup_unavailable',
            dependency: 'platform_base_backup',
            manualPath: PLATFORM_PITR_BASE_MANUAL_PATH,
        })
        expect(noBase.state.restorePoints[0]?.refusalCode).toBe(
            'base_backup_unavailable'
        )

        const before = fixture()
        const beforeError = await failureOf(
            before.service.planRestore({
                actor: 'operator-1',
                targetTime: new Date('2026-12-07T07:00:00.000Z'),
            })
        )
        expect(beforeError).toBeInstanceOf(PlatformPitrRefused)
        expect(beforeError).toMatchObject({ code: 'target_out_of_window' })
        expect(before.state.restorePoints[0]?.status).toBe('failed')

        const missingWal = fixture({
            files: archiveFiles({
                includeBase: true,
                segments: [
                    '000000010000000000000002',
                    '000000010000000000000004',
                ],
            }),
        })
        // The scan sees segment 3 is absent, so the planner refuses the gap.
        const gapError = await failureOf(
            missingWal.service.planRestore({
                actor: 'operator-1',
                targetTime: TARGET_TIME,
            })
        )
        expect(gapError).toBeInstanceOf(PlatformPitrDependencyMissing)
        expect(gapError).toMatchObject({
            code: 'wal_archive_unavailable',
            dependency: 'wal_archive',
            manualPath: PLATFORM_PITR_WAL_MANUAL_PATH,
        })
        expect(missingWal.state.restorePoints[0]?.refusalCode).toBe(
            'wal_archive_unavailable'
        )

        const absentArchive = fixture({
            files: archiveFiles({ includeBase: false }),
            seed: (state) => {
                state.bases.push(baseFixture())
            },
        })
        const absentError = await failureOf(
            absentArchive.service.planRestore({
                actor: 'operator-1',
                targetTime: TARGET_TIME,
            })
        )
        expect(absentError).toBeInstanceOf(PlatformPitrDependencyMissing)
        expect(absentError).toMatchObject({
            code: 'base_backup_unavailable',
            dependency: 'platform_base_backup',
        })
        expect(absentArchive.state.restorePoints[0]?.refusalCode).toBe(
            'base_backup_unavailable'
        )
    })

    it('refuses verification when scratch preparation or probes fail, cleans up scratch and persists failure', async () => {
        const fx = fixture()
        const planned = await run(
            fx.service.planRestore({
                actor: 'operator-1',
                targetTime: TARGET_TIME,
            })
        )
        fx.docker.prepareRecoveryScratch.mockReturnValueOnce(
            Effect.succeed({
                ok: false,
                code: 'base_backup_unavailable',
                dependency: 'platform_base_backup',
                manualPath: PLATFORM_PITR_BASE_MANUAL_PATH,
                reason: 'base archive missing',
            })
        )
        const prepError = await failureOf(
            fx.service.verifyRestore({
                actor: 'operator-1',
                restorePointId: planned.restorePointId,
            })
        )
        expect(prepError).toBeInstanceOf(PlatformPitrDependencyMissing)
        expect(prepError).toMatchObject({
            code: 'base_backup_unavailable',
        })
        expect(fx.docker.cleanupScratch).toHaveBeenCalledWith({
            scratchVolume: null,
            recoveryContainerId: null,
        })
        expect(fx.state.restorePoints[0]).toMatchObject({
            status: 'failed',
            refusalCode: 'base_backup_unavailable',
        })
        expect(fx.command.exec).not.toHaveBeenCalled()

        const mismatch = fixture({
            seed: (state) => {
                state.bases.push(
                    baseFixture({ systemIdentifier: 'different-system-id' })
                )
            },
        })
        // Seed includes a completed base; the plan uses the stored base and WAL synced from the scan.
        const plannedMismatch = await run(
            mismatch.service.planRestore({
                actor: 'operator-1',
                targetTime: TARGET_TIME,
            })
        )
        const probeError = await failureOf(
            mismatch.service.verifyRestore({
                actor: 'operator-1',
                restorePointId: plannedMismatch.restorePointId,
            })
        )
        expect(probeError).toBeInstanceOf(PlatformPitrRefused)
        expect(probeError).toMatchObject({
            code: 'verification_failed',
        })
        expect(mismatch.docker.cleanupScratch).toHaveBeenCalledWith({
            scratchVolume: SCRATCH_VOLUME,
            recoveryContainerId: RECOVERY_CONTAINER,
        })
        expect(mismatch.state.restorePoints[0]).toMatchObject({
            status: 'failed',
            refusalCode: 'verification_failed',
        })
        expect(mismatch.docker.stopRecoveryContainer).not.toHaveBeenCalled()

        const timelineMismatch = fixture({
            sql: { timeline: '3' },
            seed: (state) => {
                state.bases.push(baseFixture())
            },
        })
        const plannedTimeline = await run(
            timelineMismatch.service.planRestore({
                actor: 'operator-1',
                targetTime: TARGET_TIME,
            })
        )
        const timelineError = await failureOf(
            timelineMismatch.service.verifyRestore({
                actor: 'operator-1',
                restorePointId: plannedTimeline.restorePointId,
            })
        )
        expect(timelineError).toBeInstanceOf(PlatformPitrRefused)
        expect(timelineError).toMatchObject({ code: 'verification_failed' })
        expect(timelineMismatch.docker.cleanupScratch).toHaveBeenCalled()
    })

    it('refuses cutover when not verified and persists adapter cutover failure', async () => {
        const fx = fixture()
        const planned = await run(
            fx.service.planRestore({
                actor: 'operator-1',
                targetTime: TARGET_TIME,
            })
        )
        const notVerified = await failureOf(
            fx.service.cutover({
                actor: 'operator-1',
                restorePointId: planned.restorePointId,
                confirm: true,
            })
        )
        expect(notVerified).toBeInstanceOf(PlatformPitrRefused)
        expect(notVerified).toMatchObject({ code: 'cutover_not_verified' })
        expect(fx.docker.cutover).not.toHaveBeenCalled()
        expect(fx.state.restorePoints[0]).toMatchObject({
            status: 'planned',
            refusalCode: 'cutover_not_verified',
        })

        const failing = fixture({
            cutover: {
                ok: false,
                code: 'cutover_failed',
                dependency: 'docker',
                manualPath: 'manual cutover',
                reason: 'container start failed',
            },
        })
        const p2 = await run(
            failing.service.planRestore({
                actor: 'operator-1',
                targetTime: TARGET_TIME,
            })
        )
        await run(
            failing.service.verifyRestore({
                actor: 'operator-1',
                restorePointId: p2.restorePointId,
            })
        )
        const cutError = await failureOf(
            failing.service.cutover({
                actor: 'operator-1',
                restorePointId: p2.restorePointId,
                confirm: true,
            })
        )
        expect(cutError).toBeInstanceOf(PlatformPitrRefused)
        expect(cutError).toMatchObject({
            code: 'cutover_failed',
            reason: 'container start failed',
        })
        expect(failing.docker.cutover).toHaveBeenCalledTimes(1)
        expect(failing.state.restorePoints[0]).toMatchObject({
            status: 'failed',
            refusalCode: 'cutover_failed',
            error: 'container start failed',
        })
        expect(failing.state.events.at(-1)).toMatchObject({
            kind: 'cutover',
            outcome: 'failed',
        })
    })

    it('computes retention plan and persists policy/config audit entries', async () => {
        const fx = fixture({
            seed: (state) => {
                state.config = {
                    id: randomUUID(),
                    configKey: 'default',
                    enabled: true,
                    status: 'active',
                    archiveVolume: ARCHIVE_VOLUME,
                    archiveDestination: 'local-volume',
                    baseIntervalSeconds: 86_400,
                    baseRetentionDays: 7,
                    walRetentionDays: 7,
                    lastArchiveAt: null,
                    lastArchiveFailure: null,
                    lastBaseBackupAt: null,
                    lastRestoreAt: null,
                    oldestRecoverableAt: null,
                    createdAt: NOW,
                    updatedAt: NOW,
                }
                state.bases.push(
                    baseFixture({
                        id: OLD_BASE_ID,
                        storageKey: `base/${OLD_BASE_ID}`,
                        startedAt: new Date('2026-11-01T08:00:00.000Z'),
                        stoppedAt: new Date('2026-11-01T09:00:00.000Z'),
                    }),
                    baseFixture()
                )
                state.segments.push(
                    {
                        id: randomUUID(),
                        timeline: 1,
                        segment: '000000010000000000000001',
                        startLsn: '0/1000000',
                        endLsn: '0/2000000',
                        status: 'archived',
                        sizeBytes: 16 * 1024 * 1024,
                        archivedAt: new Date('2026-11-20T00:00:00.000Z'),
                        prunedAt: null,
                        createdAt: new Date(),
                    },
                    {
                        id: randomUUID(),
                        timeline: 1,
                        segment: '000000010000000000000002',
                        startLsn: '0/2000000',
                        endLsn: '0/3000000',
                        status: 'archived',
                        sizeBytes: 16 * 1024 * 1024,
                        archivedAt: new Date('2026-12-07T10:00:00.000Z'),
                        prunedAt: null,
                        createdAt: new Date(),
                    }
                )
            },
        })
        const plan = await run(
            fx.service.retentionPlan({ actor: 'operator-1' })
        )
        expect(plan.policy).toEqual({
            baseIntervalSeconds: 86_400,
            baseRetentionDays: 7,
            walRetentionDays: 7,
        })
        expect(plan.prune.baseBackupIds).toEqual([OLD_BASE_ID])
        expect(plan.prune.walSegments).toEqual([
            { timeline: 1, segment: '000000010000000000000001' },
        ])
        expect(plan.keep.baseBackupIds).toEqual([BASE_ID])
        expect(plan.keep.walSegments).toEqual([
            { timeline: 1, segment: '000000010000000000000002' },
        ])
        expect(plan.oldestRecoverableAt).toEqual(baseFixture().startedAt)
        expect(fx.state.events.at(-1)).toMatchObject({
            kind: 'retention',
            outcome: 'succeeded',
        })

        const invalid = await failureOf(
            fx.service.configure({
                actor: 'operator-1',
                archiveVolume: '../bad',
            })
        )
        expect(invalid).toBeInstanceOf(PlatformPitrRefused)
        expect(invalid).toMatchObject({ code: 'config_invalid' })
        expect(fx.docker.scanArchive).not.toHaveBeenCalled()

        const saved = await run(
            fx.service.configure({
                actor: 'operator-1',
                archiveVolume: ARCHIVE_VOLUME,
                archiveDestination: 'local-volume',
                baseIntervalSeconds: 3600,
                baseRetentionDays: 14,
                walRetentionDays: 10,
            })
        )
        expect(saved).toMatchObject({
            enabled: true,
            status: 'active',
            archiveVolume: ARCHIVE_VOLUME,
            baseRetentionDays: 14,
            walRetentionDays: 10,
        })
        expect(fx.state.config?.baseRetentionDays).toBe(14)
        expect(fx.state.events.at(-1)).toMatchObject({
            kind: 'configure',
            outcome: 'succeeded',
        })
    })

    it('reports wal/base lists and refuses unknown restore points with audit', async () => {
        const fx = fixture()
        const missing = await failureOf(
            fx.service.verifyRestore({
                actor: 'operator-1',
                restorePointId: '99999999-9999-4999-8999-999999999999',
            })
        )
        expect(missing).toBeInstanceOf(PlatformPitrRefused)
        expect(missing).toMatchObject({ code: 'restore_point_not_found' })
        expect(fx.state.events.at(-1)).toMatchObject({
            kind: 'verify',
            outcome: 'refused',
        })
        expect(await run(fx.service.listBaseBackups())).toEqual({
            baseBackups: [],
        })
        const wal = await run(fx.service.listWal())
        expect(wal.segments).toEqual([])
        expect(wal.recoverableFrom).toBeNull()
        expect(wal.recoverableTo).toBeNull()
    })
})
