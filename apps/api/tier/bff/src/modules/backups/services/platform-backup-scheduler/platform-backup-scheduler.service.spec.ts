import { Effect } from 'effect'
import { describe, expect, it, vi } from 'vitest'

import type {
    PlatformDbBackup,
    PlatformDbBackups,
} from '@deployer/runtime-contracts'
import type {
    PlatformBackupRunRow,
    PlatformBackupScheduleRow,
} from '@deployer/schema/global/platform/platform-backup'
import { PlatformSecret } from '@deployer/shared/core/modules/auth/orpc/secrets'
import { ServiceClients } from '@deployer/shared/server'

import { BackupsClientsPort } from '../../backups.clients.port'
import { BackupRunRepository } from '../../repositories/backup-run.repository'
import { BackupScheduleRepository } from '../../repositories/backup-schedule.repository'

import {
    PLATFORM_BACKUP_SCHEDULER_TICK_DEFAULT_MS,
    PLATFORM_BACKUP_SCHEDULER_TICK_MIN_MS,
    PlatformBackupScheduler,
    SCHEDULER_CREDENTIAL_REFUSED,
    SCHEDULER_NO_BACKGROUND_CREDENTIAL,
    readPlatformBackupSchedulerTickMs,
} from './platform-backup-scheduler.service'

const NOW = new Date('2026-01-01T02:00:00.000Z')
const BACKUP_ID = '33333333-3333-4333-8333-333333333333'
const RUN_ID = '55555555-5555-4555-8555-555555555555'
const SHA = 'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa'

const scheduleRow = (
    overrides: Partial<PlatformBackupScheduleRow> = {}
): PlatformBackupScheduleRow => ({
    id: 'default',
    enabled: true,
    intervalSeconds: 3_600,
    retentionKeep: 3,
    drillAfter: true,
    leaseOwner: null,
    leaseUntil: null,
    lastAttemptAt: null,
    lastSuccessAt: null,
    lastBackupId: null,
    lastError: null,
    updatedBy: null,
    createdAt: new Date('2025-12-01T00:00:00.000Z'),
    updatedAt: new Date('2025-12-01T00:00:00.000Z'),
    ...overrides,
})

const backup = (
    overrides: Partial<PlatformDbBackup> = {}
): PlatformDbBackup => ({
    id: BACKUP_ID,
    createdAt: '2026-01-01T01:59:00.000Z',
    sizeBytes: 2_048,
    database: 'deployer',
    format: 'custom',
    status: 'completed',
    error: null,
    sha256: SHA,
    encryption: {
        status: 'unencrypted',
        algorithm: null,
        version: null,
        keyVersion: null,
        kdfVersion: null,
    },
    lastDrill: null,
    source: 'local',
    sourceDestination: null,
    remote: {
        status: 'not-configured',
        destination: null,
        objectKey: null,
        uploadedAt: null,
        sizeBytes: null,
        etag: null,
        error: null,
    },
    secondary: {
        status: 'not-configured',
        destination: null,
        objectKey: null,
        uploadedAt: null,
        sizeBytes: null,
        etag: null,
        error: null,
    },
    ...overrides,
})

const runRow = (
    overrides: Partial<PlatformBackupRunRow> = {}
): PlatformBackupRunRow => ({
    id: RUN_ID,
    scheduleId: 'default',
    trigger: 'scheduled',
    status: 'running',
    backupId: null,
    sizeBytes: null,
    sha256: null,
    drillStatus: 'not-requested',
    drillMessage: null,
    pruned: 0,
    error: null,
    startedAt: NOW,
    finishedAt: null,
    ...overrides,
})

const listOf = (backups: readonly PlatformDbBackup[]): PlatformDbBackups => ({
    backups: [...backups],
    retentionKeep: 3,
    destination: {
        configured: false,
        misconfigured: false,
        healthy: null,
        endpoint: null,
        bucket: null,
        prefix: null,
        reason: null,
    },
    secondaryDestination: {
        configured: false,
        misconfigured: false,
        healthy: null,
        endpoint: null,
        bucket: null,
        prefix: null,
        reason: null,
    },
    copyCounts: {
        total: backups.length,
        local: backups.length,
        primary: 0,
        secondary: 0,
        localOnly: backups.length,
        primaryOnly: 0,
        secondaryOnly: 0,
        bothRemote: 0,
        remoteOnly: 0,
    },
    encryption: {
        configured: false,
        misconfigured: false,
        algorithm: null,
        reason: null,
    },
})

type Harness = {
    readonly row?: PlatformBackupScheduleRow | null
    readonly claim?: boolean
    readonly env?: Readonly<Record<string, string | undefined>>
    readonly create?: () => Effect.Effect<PlatformDbBackup, unknown>
    readonly list?: () => Effect.Effect<PlatformDbBackups, unknown>
    readonly del?: (id: string) => Effect.Effect<unknown, unknown>
}

// eslint-disable-next-line @typescript-eslint/require-await -- the harness returns sync handles; await keeps every call site uniform
async function harness(input: Harness = {}) {
    const read = vi.fn(() =>
        Effect.succeed(input.row === undefined ? scheduleRow() : input.row)
    )
    const claimLease = vi.fn(() => Effect.succeed(input.claim ?? true))
    const releaseLease = vi.fn(() => Effect.void)
    const markAttempt = vi.fn(() => Effect.void)
    const markSuccess = vi.fn(() => Effect.void)
    const markError = vi.fn(() => Effect.void)
    const startRun = vi.fn(() => Effect.succeed(runRow()))
    const finishRun = vi.fn(() => Effect.succeed(runRow()))
    const recordDrill = vi.fn(() => Effect.void)
    const recordPruned = vi.fn(() => Effect.void)

    const schedules = {
        read,
        ensure: () => Effect.succeed(scheduleRow()),
        update: () => Effect.succeed(scheduleRow()),
        claimLease,
        releaseLease,
        markAttempt,
        markSuccess,
        markError,
    }
    const runs = {
        startRun,
        finishRun,
        recordDrill,
        recordPruned,
        listRuns: () => Effect.succeed([]),
    }

    const create = vi.fn(input.create ?? (() => Effect.succeed(backup())))
    const drill = vi.fn(() =>
        Effect.succeed({
            backup: backup({
                lastDrill: {
                    status: 'passed' as const,
                    kind: 'database' as const,
                    startedAt: '2026-01-01T01:59:10.000Z',
                    finishedAt: '2026-01-01T01:59:12.000Z',
                    durationMs: 2_000,
                    scratchName: 'deployer_restore_drill_abc',
                    tableCount: 12,
                    fileCount: null,
                    message: 'Drill passed',
                },
            }),
            drill: {
                status: 'passed' as const,
                kind: 'database' as const,
                startedAt: '2026-01-01T01:59:10.000Z',
                finishedAt: '2026-01-01T01:59:12.000Z',
                durationMs: 2_000,
                scratchName: 'deployer_restore_drill_abc',
                tableCount: 12,
                fileCount: null,
                message: 'Drill passed',
            },
            message: 'Drill passed',
        })
    )
    const list = vi.fn(input.list ?? (() => Effect.succeed(listOf([backup()]))))
    const del = vi.fn((id: string) =>
        input.del === undefined
            ? Effect.succeed({ success: true, message: 'Deleted' })
            : input.del(id)
    )
    const runtime = { create, drill, list, delete: del }
    const bindEffect = vi.fn(() => runtime)

    const service = new PlatformBackupScheduler.live({
        now: () => NOW,
        owner: 'spec',
        tickMs: 5_000,
        leaseTtlMs: 60_000,
        env: input.env ?? {
            OBSERVABILITY_BACKGROUND_API_KEY: 'background-key',
        },
    })
    function provide<A, E, R>(
        effect: Effect.Effect<A, E, R>
    ): Effect.Effect<A, E> {
        return effect.pipe(
            Effect.provideService(BackupScheduleRepository, schedules as never),
            Effect.provideService(BackupRunRepository, runs as never),
            Effect.provideService(BackupsClientsPort, {
                bindEffect,
            } as never),
            Effect.provideService(ServiceClients, {} as never),
                Effect.provideService(PlatformSecret, {
                    get: () => Effect.succeed('platform-secret'),
                    accepted: () => Effect.succeed([]),
                } as never)
        ) as Effect.Effect<A, E>
    }

    return {
        service,
        provide,
        read,
        claimLease,
        releaseLease,
        markAttempt,
        markSuccess,
        markError,
        startRun,
        finishRun,
        recordDrill,
        recordPruned,
        create,
        drill,
        list,
        del,
    }
}

describe('PlatformBackupScheduler', () => {
    it('does nothing when the stored schedule is disabled or missing', async () => {
        const disabled = await harness({
            row: scheduleRow({ enabled: false }),
        })
        expect(
            await Effect.runPromise(disabled.provide(disabled.service.tick()))
        ).toBe(false)
        expect(disabled.claimLease).not.toHaveBeenCalled()
        expect(disabled.startRun).not.toHaveBeenCalled()

        const missing = await harness({ row: null })
        expect(
            await Effect.runPromise(missing.provide(missing.service.tick()))
        ).toBe(false)
        expect(missing.claimLease).not.toHaveBeenCalled()
    })

    it('skips an interval that is not due and a lease another replica holds', async () => {
        const notDue = await harness({
            row: scheduleRow({
                lastAttemptAt: new Date('2026-01-01T01:30:00.000Z'),
            }),
        })
        expect(
            await Effect.runPromise(notDue.provide(notDue.service.tick()))
        ).toBe(false)
        expect(notDue.claimLease).not.toHaveBeenCalled()

        const held = await harness({ claim: false })
        expect(await Effect.runPromise(held.provide(held.service.tick()))).toBe(
            false
        )
        expect(held.claimLease).toHaveBeenCalledWith({
            owner: 'spec',
            ttlMs: 60_000,
        })
        expect(held.startRun).not.toHaveBeenCalled()
        expect(held.releaseLease).not.toHaveBeenCalled()
    })

    it('records a refusal when the BFF has no background credential, without inventing an archive', async () => {
        const { provide, ...spy } = await harness({ env: {} })

        expect(await Effect.runPromise(provide(spy.service.tick()))).toBe(true)

        expect(spy.create).not.toHaveBeenCalled()
        expect(spy.startRun).toHaveBeenCalledWith({
            trigger: 'scheduled',
            startedAt: NOW,
        })
        expect(spy.finishRun).toHaveBeenCalledWith(
            expect.objectContaining({
                id: RUN_ID,
                status: 'failed',
                backupId: null,
                sizeBytes: null,
                error: SCHEDULER_NO_BACKGROUND_CREDENTIAL,
            })
        )
        expect(spy.markError).toHaveBeenCalledWith(
            SCHEDULER_NO_BACKGROUND_CREDENTIAL
        )
        expect(spy.releaseLease).toHaveBeenCalledWith('spec')
    })

    it('names a rejected background credential instead of showing a mystery failure', async () => {
        const { provide, ...spy } = await harness({
            create: () => Effect.fail({ code: 'FORBIDDEN', message: 'denied' }),
        })

        expect(await Effect.runPromise(provide(spy.service.tick()))).toBe(true)

        expect(spy.finishRun).toHaveBeenCalledWith(
            expect.objectContaining({
                status: 'failed',
                error: SCHEDULER_CREDENTIAL_REFUSED,
            })
        )
        expect(spy.releaseLease).toHaveBeenCalledWith('spec')
    })

    it('records the archive, drills it, and prunes only completed archives older than the retention window', async () => {
        const oldest = backup({
            id: '11111111-1111-4111-8111-111111111111',
            createdAt: '2026-01-01T00:00:00.000Z',
        })
        const { provide, ...spy } = await harness({
            list: () =>
                Effect.succeed(
                    listOf([
                        backup(),
                        backup({
                            id: '22222222-2222-4222-8222-222222222222',
                            createdAt: '2026-01-01T01:00:00.000Z',
                        }),
                        backup({
                            id: '44444444-4444-4444-8444-444444444444',
                            createdAt: '2026-01-01T01:30:00.000Z',
                        }),
                        oldest,
                    ])
                ),
        })

        expect(await Effect.runPromise(provide(spy.service.tick()))).toBe(true)

        expect(spy.create).toHaveBeenCalledTimes(1)
        expect(spy.finishRun).toHaveBeenCalledWith(
            expect.objectContaining({
                status: 'completed',
                backupId: BACKUP_ID,
                sizeBytes: 2_048,
                sha256: SHA,
            })
        )
        expect(spy.markSuccess).toHaveBeenCalledWith({
            at: NOW,
            backupId: BACKUP_ID,
        })
        expect(spy.drill).toHaveBeenCalledWith({
            params: { backupId: BACKUP_ID },
        })
        expect(spy.recordDrill).toHaveBeenCalledWith({
            id: RUN_ID,
            drillStatus: 'passed',
            drillMessage: 'Drill passed',
        })
        expect(spy.del).toHaveBeenCalledTimes(1)
        expect(spy.del).toHaveBeenCalledWith({
            params: { backupId: oldest.id },
        })
        expect(spy.recordPruned).toHaveBeenCalledWith({
            id: RUN_ID,
            pruned: 1,
        })
        expect(spy.markError).not.toHaveBeenCalled()
        expect(spy.releaseLease).toHaveBeenCalledWith('spec')
    })

    it('treats an already-deleted archive as pruned and keeps a completed backup visible', async () => {
        const { provide, ...spy } = await harness({
            row: scheduleRow({ retentionKeep: 1 }),
            list: () =>
                Effect.succeed(
                    listOf([
                        backup(),
                        backup({
                            id: '11111111-1111-4111-8111-111111111111',
                            createdAt: '2026-01-01T00:00:00.000Z',
                        }),
                    ])
                ),
            del: () => Effect.fail({ code: 'NOT_FOUND', message: 'gone' }),
        })

        expect(await Effect.runPromise(provide(spy.service.tick()))).toBe(true)

        expect(spy.finishRun).toHaveBeenCalledWith(
            expect.objectContaining({ status: 'completed' })
        )
        expect(spy.recordPruned).toHaveBeenCalledWith({
            id: RUN_ID,
            pruned: 1,
        })
        expect(spy.markError).not.toHaveBeenCalled()
    })

    it('records a failed create and continues to the next tick', async () => {
        const { provide, ...spy } = await harness({
            create: () => Effect.fail(new Error('pg_dump failed')),
        })

        expect(await Effect.runPromise(provide(spy.service.tick()))).toBe(true)

        expect(spy.finishRun).toHaveBeenCalledWith(
            expect.objectContaining({
                status: 'failed',
                error: 'pg_dump failed',
            })
        )
        expect(spy.markError).toHaveBeenCalledWith('pg_dump failed')
        expect(spy.recordDrill).not.toHaveBeenCalled()
        expect(spy.releaseLease).toHaveBeenCalledWith('spec')
    })
})

describe('the scheduler tick interval', () => {
    it('defaults to thirty seconds, raises a small value and ignores a typo', () => {
        expect(readPlatformBackupSchedulerTickMs({})).toBe(
            PLATFORM_BACKUP_SCHEDULER_TICK_DEFAULT_MS
        )
        expect(
            readPlatformBackupSchedulerTickMs({
                PLATFORM_BACKUP_SCHEDULER_TICK_MS: '1000',
            })
        ).toBe(PLATFORM_BACKUP_SCHEDULER_TICK_MIN_MS)
        expect(
            readPlatformBackupSchedulerTickMs({
                PLATFORM_BACKUP_SCHEDULER_TICK_MS: 'soon',
            })
        ).toBe(PLATFORM_BACKUP_SCHEDULER_TICK_DEFAULT_MS)
        expect(
            readPlatformBackupSchedulerTickMs({
                PLATFORM_BACKUP_SCHEDULER_TICK_MS: '60000',
            })
        ).toBe(60_000)
    })
})
