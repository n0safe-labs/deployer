import { Effect } from 'effect'
import { describe, expect, it, vi } from 'vitest'

import type {
    PlatformBackupRunRow,
    PlatformBackupScheduleRow,
} from '@deployer/schema/global/platform/platform-backup'
import { PlatformSecret } from '@deployer/shared/core/modules/auth/orpc/secrets'
import { ServiceClients } from '@deployer/shared/server'

import { BackupRunRepository } from '../../repositories/backup-run.repository'
import { BackupScheduleRepository } from '../../repositories/backup-schedule.repository'

import { BackupScheduleInvalidError } from './backup-schedule.errors'
import { BackupScheduleService } from './backup-schedule.service'

const NOW = new Date('2026-01-01T02:00:00.000Z')
const ACTOR_ID = 'user-1'
const BACKUP_ID = '33333333-3333-4333-8333-333333333333'
const RUN_ID = '55555555-5555-4555-8555-555555555555'
const SHA = 'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa'

const scheduleRow = (
    overrides: Partial<PlatformBackupScheduleRow> = {}
): PlatformBackupScheduleRow => ({
    id: 'default',
    enabled: true,
    intervalSeconds: 3_600,
    retentionKeep: 7,
    drillAfter: true,
    leaseOwner: null,
    leaseUntil: null,
    lastAttemptAt: new Date('2026-01-01T00:00:00.000Z'),
    lastSuccessAt: new Date('2026-01-01T00:00:10.000Z'),
    lastBackupId: BACKUP_ID,
    lastError: null,
    updatedBy: ACTOR_ID,
    createdAt: new Date('2025-12-01T00:00:00.000Z'),
    updatedAt: new Date('2026-01-01T00:00:10.000Z'),
    ...overrides,
})

const runRow = (
    overrides: Partial<PlatformBackupRunRow> = {}
): PlatformBackupRunRow => ({
    id: RUN_ID,
    scheduleId: 'default',
    trigger: 'scheduled',
    status: 'completed',
    backupId: BACKUP_ID,
    sizeBytes: 2_048,
    sha256: SHA,
    drillStatus: 'passed',
    drillMessage: 'passed',
    pruned: 2,
    error: null,
    startedAt: new Date('2026-01-01T00:00:00.000Z'),
    finishedAt: new Date('2026-01-01T00:00:20.000Z'),
    ...overrides,
})

type Harness = {
    readonly row?: PlatformBackupScheduleRow | null
    readonly ensured?: PlatformBackupScheduleRow
    readonly runs?: readonly PlatformBackupRunRow[]
}

// eslint-disable-next-line @typescript-eslint/require-await -- the harness returns sync handles; await keeps every call site uniform
async function harness(input: Harness = {}) {
    const read = vi.fn(() =>
        Effect.succeed(input.row === undefined ? scheduleRow() : input.row)
    )
    const ensure = vi.fn(() => Effect.succeed(input.ensured ?? scheduleRow()))
    const update = vi.fn((_input: unknown) =>
        Effect.succeed(
            scheduleRow({ intervalSeconds: 21_600, retentionKeep: 3 })
        )
    )
    const startRun = vi.fn(() => Effect.succeed(runRow({ status: 'running' })))
    const finishRun = vi.fn((_input: unknown) => Effect.succeed(runRow()))
    const listRuns = vi.fn(() => Effect.succeed(input.runs ?? []))

    const schedules = {
        read,
        ensure,
        update,
        claimLease: () => Effect.succeed(false),
        releaseLease: () => Effect.void,
        markAttempt: () => Effect.void,
        markSuccess: () => Effect.void,
        markError: () => Effect.void,
    }
    const runs = {
        startRun,
        finishRun,
        recordDrill: () => Effect.void,
        recordPruned: () => Effect.void,
        listRuns,
    }

    const service = new BackupScheduleService.live({
        now: () => NOW,
        env: { OBSERVABILITY_BACKGROUND_API_KEY: 'background-key' },
    })
    function provide<A, E, R>(
        effect: Effect.Effect<A, E, R>
    ): Effect.Effect<A, E> {
        return effect.pipe(
            Effect.provideService(BackupScheduleRepository, schedules as never),
            Effect.provideService(BackupRunRepository, runs as never),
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
        ensure,
        update,
        startRun,
        finishRun,
        listRuns,
    }
}

describe('BackupScheduleService', () => {
    it('derives the next run from the stored attempt and reports the credential flag', async () => {
        const { service, provide, read, ensure } = await harness()

        const schedule = await Effect.runPromise(provide(service.get()))

        expect(read).toHaveBeenCalledTimes(1)
        expect(ensure).not.toHaveBeenCalled()
        expect(schedule.enabled).toBe(true)
        expect(schedule.nextRunAt).toBe('2026-01-01T01:00:00.000Z')
        expect(schedule.lastAttemptAt).toBe('2026-01-01T00:00:00.000Z')
        expect(schedule.lastSuccessAt).toBe('2026-01-01T00:00:10.000Z')
        expect(schedule.lastBackupId).toBe(BACKUP_ID)
        expect(schedule.backgroundCredentialConfigured).toBe(true)
        expect(schedule.updatedAt).toBe('2026-01-01T00:00:10.000Z')
    })

    it('creates the disabled singleton when the row is missing', async () => {
        const { service, provide, ensure } = await harness({
            row: null,
            ensured: scheduleRow({ enabled: false, lastAttemptAt: null }),
        })

        const schedule = await Effect.runPromise(provide(service.get()))

        expect(ensure).toHaveBeenCalledTimes(1)
        expect(schedule.enabled).toBe(false)
        expect(schedule.nextRunAt).toBeNull()
    })

    it('reports a disabled schedule without a next run', async () => {
        const { service, provide } = await harness({
            row: scheduleRow({ enabled: false }),
        })

        const schedule = await Effect.runPromise(provide(service.get()))

        expect(schedule.enabled).toBe(false)
        expect(schedule.nextRunAt).toBeNull()
    })

    it('reports the missing background credential honestly', async () => {
        const service = new BackupScheduleService.live({
            now: () => NOW,
            env: {},
        })
        const schedule = await Effect.runPromise(
            service.get().pipe(
                Effect.provideService(BackupScheduleRepository, {
                    read: () => Effect.succeed(scheduleRow()),
                } as never),
                Effect.provideService(ServiceClients, {} as never),
                Effect.provideService(PlatformSecret, {
                    get: () => Effect.succeed('platform-secret'),
                    accepted: () => Effect.succeed([]),
                } as never)
            )
        )

        expect(schedule.backgroundCredentialConfigured).toBe(false)
    })

    it('writes the whole schedule with the authenticated actor, never a body field', async () => {
        const { service, provide, update } = await harness()

        const schedule = await Effect.runPromise(
            provide(
                service.update(
                    {
                        enabled: true,
                        intervalSeconds: 21_600,
                        retentionKeep: 3,
                        drillAfter: false,
                    },
                    ACTOR_ID
                )
            )
        )

        expect(update).toHaveBeenCalledWith({
            enabled: true,
            intervalSeconds: 21_600,
            retentionKeep: 3,
            drillAfter: false,
            updatedBy: ACTOR_ID,
        })
        expect(schedule.intervalSeconds).toBe(21_600)
    })

    it('refuses an out-of-range schedule before writing it', async () => {
        const { service, provide, update } = await harness()

        const error = await Effect.runPromise(
            Effect.flip(
                provide(
                    service.update(
                        {
                            enabled: true,
                            intervalSeconds: 60,
                            retentionKeep: 3,
                            drillAfter: true,
                        },
                        ACTOR_ID
                    )
                )
            )
        )

        expect(update).not.toHaveBeenCalled()
        expect(error).toBeInstanceOf(BackupScheduleInvalidError)
        expect(String(error)).toContain('interval')
    })

    it('maps the attempt ledger rows newest-first as the repository returned them', async () => {
        const { service, provide, listRuns } = await harness({
            runs: [
                runRow(),
                runRow({
                    id: '66666666-6666-4666-8666-666666666666',
                    trigger: 'manual',
                    status: 'failed',
                    backupId: null,
                    sizeBytes: null,
                    sha256: null,
                    drillStatus: 'not-requested',
                    drillMessage: null,
                    pruned: 0,
                    error: 'refused',
                    finishedAt: null,
                }),
            ],
        })

        const ledger = await Effect.runPromise(provide(service.listRuns(20)))

        expect(listRuns).toHaveBeenCalledWith(20)
        expect(ledger.runs).toHaveLength(2)
        expect(ledger.runs[0]).toMatchObject({
            id: RUN_ID,
            trigger: 'scheduled',
            status: 'completed',
            drillStatus: 'passed',
            pruned: 2,
        })
        expect(ledger.runs[1]).toMatchObject({
            trigger: 'manual',
            status: 'failed',
            error: 'refused',
            finishedAt: null,
        })
    })

    it('opens and closes a manual attempt in the same ledger', async () => {
        const { service, provide, startRun, finishRun } = await harness()

        const run = await Effect.runPromise(
            provide(service.recordManualStart())
        )
        await Effect.runPromise(
            provide(
                service.recordManualCompletion(run.id, {
                    backupId: BACKUP_ID,
                    sizeBytes: 2_048,
                    sha256: SHA,
                })
            )
        )
        await Effect.runPromise(
            provide(service.recordManualFailure(run.id, 'The dump failed.'))
        )

        expect(startRun).toHaveBeenCalledWith({
            trigger: 'manual',
            startedAt: NOW,
        })
        expect(finishRun).toHaveBeenNthCalledWith(
            1,
            expect.objectContaining({
                id: RUN_ID,
                status: 'completed',
                backupId: BACKUP_ID,
                sizeBytes: 2_048,
                sha256: SHA,
                drillStatus: 'not-requested',
                pruned: 0,
                error: null,
            })
        )
        expect(finishRun).toHaveBeenNthCalledWith(
            2,
            expect.objectContaining({
                id: RUN_ID,
                status: 'failed',
                backupId: null,
                error: 'The dump failed.',
            })
        )
    })
})
