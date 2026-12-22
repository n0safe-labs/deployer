import { Effect } from 'effect'
import { describe, expect, it, vi } from 'vitest'

import type { PlatformRole } from '@deployer/auth'

import {
    RuntimeInvalid,
    RuntimeNotFound,
} from '../../../../core/runtime.errors'
import { provideTo } from '../../../runners/testing'
import { ServiceVolumeAccessPort } from '../../ports/deployment.ports'

import {
    VolumeBackupScheduleService,
    scheduleNextRunAt,
} from './volume-backup-schedule.service'
import { ServiceVolumeBackupScheduleStore } from './volume-backup-schedule.store'
import { VolumeBackupService } from './volume-backup.service'

const SERVICE_ID = '11111111-1111-4111-8111-111111111111'
const SCHEDULE_ID = '22222222-2222-4222-8222-222222222222'
const VOLUME = `deployer-storage-${SERVICE_ID.slice(0, 12)}-production`
const BACKUP_ID = '33333333-3333-4333-8333-333333333333'
const NOW = new Date('2026-12-15T03:00:00.000Z')

type Schedule = {
    id: string
    serviceId: string
    volumeName: string
    cron: string
    enabled: boolean
    retention: number
    lastRunAt: Date | null
    nextRunAt: Date | null
    lastStatus: 'running' | 'succeeded' | 'failed' | null
    lastError: string | null
    createdBy: string
    updatedBy: string
    createdAt: Date
    updatedAt: Date
}

type Run = {
    id: string
    scheduleId: string | null
    serviceId: string
    volumeName: string
    trigger: 'scheduled' | 'manual'
    status: 'running' | 'succeeded' | 'failed'
    backupId: string | null
    sizeBytes: number
    error: string | null
    startedAt: Date
    finishedAt: Date | null
}

function schedule(overrides: Partial<Schedule> = {}): Schedule {
    return {
        id: SCHEDULE_ID,
        serviceId: SERVICE_ID,
        volumeName: VOLUME,
        cron: '0 3 * * *',
        enabled: true,
        retention: 7,
        lastRunAt: null,
        nextRunAt: new Date('2026-12-16T03:00:00.000Z'),
        lastStatus: null,
        lastError: null,
        createdBy: 'user-1',
        updatedBy: 'user-1',
        createdAt: NOW,
        updatedAt: NOW,
        ...overrides,
    }
}

function makeHarness(
    input: {
        readonly initial?: readonly Schedule[]
        readonly volumes?: readonly { readonly name: string }[]
        readonly backupError?: unknown
    } = {}
) {
    const schedules = new Map<string, Schedule>()
    for (const entry of input.initial ?? [])
        schedules.set(entry.id, { ...entry })
    const runs: Run[] = []
    let seq = 0
    const store = {
        list: vi.fn((query: { serviceId?: string; limit: number }) =>
            Effect.succeed(
                [...schedules.values()]
                    .filter((row) =>
                        query.serviceId === undefined
                            ? true
                            : row.serviceId === query.serviceId
                    )
                    .slice(0, query.limit)
            )
        ),
        findById: vi.fn((id: string) =>
            Effect.succeed(schedules.get(id) ?? null)
        ),
        findByServiceVolume: vi.fn((serviceId: string, volumeName: string) =>
            Effect.succeed(
                [...schedules.values()].find(
                    (row) =>
                        row.serviceId === serviceId &&
                        row.volumeName === volumeName
                ) ?? null
            )
        ),
        create: vi.fn((created: Record<string, unknown>) => {
            seq += 1
            const row: Schedule = schedule({
                id:
                    seq === 1
                        ? SCHEDULE_ID
                        : `44444444-4444-4444-8444-${String(seq).padStart(12, '0')}`,
                serviceId: created.serviceId as string,
                volumeName: created.volumeName as string,
                cron: created.cron as string,
                enabled: created.enabled as boolean,
                retention: created.retention as number,
                nextRunAt: created.nextRunAt as Date | null,
                createdBy: created.actor as string,
                updatedBy: created.actor as string,
            })
            schedules.set(row.id, row)
            return Effect.succeed(row)
        }),
        update: vi.fn((id: string, patch: Record<string, unknown>) => {
            const current = schedules.get(id)
            if (current === undefined) return Effect.succeed(null)
            const updated: Schedule = {
                ...current,
                ...(patch.cron === undefined
                    ? {}
                    : { cron: patch.cron as string }),
                ...(patch.enabled === undefined
                    ? {}
                    : { enabled: patch.enabled as boolean }),
                ...(patch.retention === undefined
                    ? {}
                    : { retention: patch.retention as number }),
                ...(patch.nextRunAt === undefined
                    ? {}
                    : { nextRunAt: patch.nextRunAt as Date | null }),
                updatedBy: patch.actor as string,
                updatedAt: NOW,
            }
            schedules.set(id, updated)
            return Effect.succeed(updated)
        }),
        delete: vi.fn((id: string) => {
            const existed = schedules.delete(id)
            return Effect.succeed(existed)
        }),
        due: vi.fn((now: Date) =>
            Effect.succeed(
                [...schedules.values()].filter(
                    (row) =>
                        row.enabled &&
                        row.nextRunAt !== null &&
                        row.nextRunAt.getTime() <= now.getTime()
                )
            )
        ),
        claimDue: vi.fn((id: string, now: Date, nextRunAt: Date | null) => {
            const current = schedules.get(id)
            if (
                current === undefined ||
                !current.enabled ||
                current.nextRunAt === null ||
                current.nextRunAt.getTime() > now.getTime()
            ) {
                return Effect.succeed(false)
            }
            schedules.set(id, {
                ...current,
                lastRunAt: now,
                nextRunAt,
                updatedAt: now,
            })
            return Effect.succeed(true)
        }),
        markRunResult: vi.fn((id: string, patch: Record<string, unknown>) => {
            const current = schedules.get(id)
            if (current === undefined) {
                return Effect.fail(
                    new RuntimeNotFound({ reason: 'missing schedule' })
                )
            }
            const updated: Schedule = {
                ...current,
                lastStatus: patch.status as Schedule['lastStatus'],
                lastError: patch.error as string | null,
                ...(patch.lastRunAt === undefined
                    ? {}
                    : { lastRunAt: patch.lastRunAt as Date }),
                ...(patch.nextRunAt === undefined
                    ? {}
                    : { nextRunAt: patch.nextRunAt as Date | null }),
                updatedAt: NOW,
            }
            schedules.set(id, updated)
            return Effect.succeed(updated)
        }),
        startRun: vi.fn((created: Record<string, unknown>) => {
            seq += 1
            const row: Run = {
                id: `55555555-5555-4555-8555-${String(seq).padStart(12, '0')}`,
                scheduleId: (created.scheduleId as string | null) ?? null,
                serviceId: created.serviceId as string,
                volumeName: created.volumeName as string,
                trigger: created.trigger as Run['trigger'],
                status: 'running',
                backupId: null,
                sizeBytes: 0,
                error: null,
                startedAt: NOW,
                finishedAt: null,
            }
            runs.push(row)
            return Effect.succeed(row)
        }),
        finishRun: vi.fn((id: string, result: Record<string, unknown>) => {
            const current = runs.find((run) => run.id === id)
            if (current === undefined) {
                return Effect.fail(
                    new RuntimeNotFound({ reason: 'missing run' })
                )
            }
            current.status = result.status as Run['status']
            current.backupId = (result.backupId as string | null) ?? null
            current.sizeBytes = (result.sizeBytes as number | undefined) ?? 0
            current.error = (result.error as string | null) ?? null
            current.finishedAt = NOW
            return Effect.succeed(current)
        }),
        listRuns: vi.fn((scheduleId: string, limit: number) =>
            Effect.succeed(
                runs
                    .filter((run) => run.scheduleId === scheduleId)
                    .slice(0, limit)
            )
        ),
    }
    const access = {
        assertReadAccess: vi.fn(() => Effect.void),
        assertServiceWriteAccess: vi.fn(() => Effect.void),
    }
    const volumesService = {
        listVolumes: vi.fn(() =>
            Effect.succeed({
                serviceId: SERVICE_ID,
                volumes: input.volumes ?? [{ name: VOLUME }],
            })
        ),
        createBackup: vi.fn(() =>
            input.backupError === undefined
                ? Effect.succeed({
                      id: BACKUP_ID,
                      volumeName: VOLUME,
                      serviceId: SERVICE_ID,
                      environment: 'production',
                      sizeBytes: 512,
                      createdAt: NOW.toISOString(),
                      status: 'completed',
                  })
                : Effect.fail(input.backupError)
        ),
    }
    const service = provideTo(VolumeBackupScheduleService.live, (effect) =>
        effect.pipe(
            Effect.provideService(
                ServiceVolumeBackupScheduleStore,
                store as never
            ),
            Effect.provideService(ServiceVolumeAccessPort, access as never),
            Effect.provideService(VolumeBackupService, volumesService as never)
        )
    )
    return { service, store, access, volumesService, schedules, runs }
}

const requester = {
    requesterId: 'user-1',
    requesterPlatformRole: null as PlatformRole | null,
}

describe('service-volume backup schedules', () => {
    it('creates a persisted schedule with computed nextRunAt and access checks', async () => {
        const h = makeHarness()
        const created = await Effect.runPromise(
            h.service.create({
                serviceId: SERVICE_ID,
                volumeName: VOLUME,
                cron: '0 3 * * *',
                enabled: true,
                retention: 7,
                actor: 'user-1',
                requesterPlatformRole: null,
            })
        )
        expect(created).toMatchObject({
            serviceId: SERVICE_ID,
            volumeName: VOLUME,
            cron: '0 3 * * *',
            retention: 7,
            createdBy: 'user-1',
            updatedBy: 'user-1',
        })
        expect(created.nextRunAt).toBeInstanceOf(Date)
        expect(h.access.assertServiceWriteAccess).toHaveBeenCalledWith(
            SERVICE_ID,
            'user-1',
            null
        )
        expect(h.volumesService.listVolumes).toHaveBeenCalled()
    })

    it('refuses an invalid cron with a typed validation error', async () => {
        const h = makeHarness()
        const error = await Effect.runPromise(
            Effect.flip(
                h.service.create({
                    serviceId: SERVICE_ID,
                    volumeName: VOLUME,
                    cron: 'not a cron',
                    enabled: true,
                    retention: 7,
                    actor: 'user-1',
                    requesterPlatformRole: null,
                })
            )
        )
        expect(error).toBeInstanceOf(RuntimeInvalid)
        expect(h.store.create).not.toHaveBeenCalled()
        expect(
            await Effect.runPromise(
                Effect.flip(scheduleNextRunAt('nope', true, NOW))
            )
        ).toBeInstanceOf(RuntimeInvalid)
    })

    it('refuses a missing volume with a typed not_found naming volumes', async () => {
        const h = makeHarness({ volumes: [{ name: 'other-volume' }] })
        const error = await Effect.runPromise(
            Effect.flip(
                h.service.create({
                    serviceId: SERVICE_ID,
                    volumeName: VOLUME,
                    cron: '0 3 * * *',
                    enabled: true,
                    retention: 7,
                    actor: 'user-1',
                    requesterPlatformRole: null,
                })
            )
        )
        expect(error).toBeInstanceOf(RuntimeNotFound)
        expect((error as RuntimeNotFound).reason).toContain(VOLUME)
        expect(h.store.create).not.toHaveBeenCalled()
    })

    it('refuses duplicate schedule for the same service volume', async () => {
        const h = makeHarness({ initial: [schedule()] })
        const error = await Effect.runPromise(
            Effect.flip(
                h.service.create({
                    serviceId: SERVICE_ID,
                    volumeName: VOLUME,
                    cron: '0 3 * * *',
                    enabled: true,
                    retention: 7,
                    actor: 'user-1',
                    requesterPlatformRole: null,
                })
            )
        )
        expect(String(error)).toContain('already exists')
    })

    it('updates cron, enabled and retention with updatedBy and recomputes nextRunAt', async () => {
        const h = makeHarness({ initial: [schedule()] })
        const updated = await Effect.runPromise(
            h.service.update({
                id: SCHEDULE_ID,
                patch: { cron: '*/15 * * * *', enabled: false, retention: 3 },
                actor: 'user-2',
                requesterPlatformRole: null,
            })
        )
        expect(updated).toMatchObject({
            cron: '*/15 * * * *',
            enabled: false,
            retention: 3,
            updatedBy: 'user-2',
            nextRunAt: null,
        })
        expect(h.store.update).toHaveBeenCalledWith(
            SCHEDULE_ID,
            expect.objectContaining({
                cron: '*/15 * * * *',
                enabled: false,
                retention: 3,
                actor: 'user-2',
            })
        )
    })

    it('refuses an empty update with typed validation', async () => {
        const h = makeHarness({ initial: [schedule()] })
        const error = await Effect.runPromise(
            Effect.flip(
                h.service.update({
                    id: SCHEDULE_ID,
                    patch: {},
                    actor: 'user-1',
                    requesterPlatformRole: null,
                })
            )
        )
        expect(error).toBeInstanceOf(RuntimeInvalid)
        expect(h.store.update).not.toHaveBeenCalled()
    })

    it('executes a manual run through VolumeBackup and records the succeeded ledger row', async () => {
        const h = makeHarness({ initial: [schedule()] })
        const result = await Effect.runPromise(
            h.service.runNow({ scheduleId: SCHEDULE_ID, ...requester })
        )
        expect(h.volumesService.createBackup).toHaveBeenCalledWith(
            expect.objectContaining({
                serviceId: SERVICE_ID,
                volumeName: VOLUME,
                requesterId: 'user-1',
            })
        )
        expect(result.run).toMatchObject({
            status: 'succeeded',
            trigger: 'manual',
            backupId: BACKUP_ID,
            sizeBytes: 512,
        })
        expect(result.schedule.lastStatus).toBe('succeeded')
    })

    it('records a failed run and rethrows the typed refusal when the volume backup fails', async () => {
        const failure = new RuntimeInvalid({
            reason: 'S3 destination not configured',
        })
        const h = makeHarness({
            initial: [schedule()],
            backupError: failure,
        })
        const error = await Effect.runPromise(
            Effect.flip(
                h.service.runNow({ scheduleId: SCHEDULE_ID, ...requester })
            )
        )
        expect(error).toBe(failure)
        expect(h.runs[0]).toMatchObject({
            status: 'failed',
            error: 'S3 destination not configured',
        })
        expect(h.schedules.get(SCHEDULE_ID)).toMatchObject({
            lastStatus: 'failed',
            lastError: 'S3 destination not configured',
        })
    })

    it('records a failed run when the scheduled volume is missing', async () => {
        const h = makeHarness({
            initial: [schedule()],
            volumes: [{ name: 'another-volume' }],
        })
        const error = await Effect.runPromise(
            Effect.flip(
                h.service.runNow({ scheduleId: SCHEDULE_ID, ...requester })
            )
        )
        expect(error).toBeInstanceOf(RuntimeNotFound)
        expect(h.volumesService.createBackup).not.toHaveBeenCalled()
        expect(h.runs[0]).toMatchObject({ status: 'failed' })
        expect(h.schedules.get(SCHEDULE_ID)?.lastStatus).toBe('failed')
    })

    it('runs due schedules once: the atomic claim prevents a duplicate tick', async () => {
        const due = schedule({
            nextRunAt: new Date('2026-12-14T03:00:00.000Z'),
        })
        const h = makeHarness({ initial: [due] })
        const first = await Effect.runPromise(h.service.runDueSchedules(NOW))
        const second = await Effect.runPromise(h.service.runDueSchedules(NOW))
        expect(first).toBe(1)
        expect(second).toBe(0)
        expect(h.volumesService.createBackup).toHaveBeenCalledTimes(1)
        expect(h.runs).toHaveLength(1)
        expect(h.schedules.get(SCHEDULE_ID)?.nextRunAt).toBeInstanceOf(Date)
    })

    it('lists schedules with service scope checks and refuses tenant-wide list for non-operators', async () => {
        const h = makeHarness({ initial: [schedule()] })
        const scoped = await Effect.runPromise(
            h.service.list({
                serviceId: SERVICE_ID,
                limit: 10,
                ...requester,
            })
        )
        expect(scoped.data).toHaveLength(1)
        expect(h.access.assertReadAccess).toHaveBeenCalledWith(
            { serviceId: SERVICE_ID },
            'user-1',
            null
        )
        const error = await Effect.runPromise(
            Effect.flip(h.service.list({ limit: 10, ...requester }))
        )
        expect(String(error)).toContain('not tenant-wide')
    })

    it('deletes a schedule and returns typed not_found for an unknown id', async () => {
        const h = makeHarness({ initial: [schedule()] })
        const result = await Effect.runPromise(
            h.service.delete({
                id: SCHEDULE_ID,
                actor: 'user-1',
                requesterPlatformRole: null,
            })
        )
        expect(result).toMatchObject({ success: true, id: SCHEDULE_ID })
        expect(h.schedules.size).toBe(0)
        const missing = await Effect.runPromise(
            Effect.flip(
                h.service.delete({
                    id: SCHEDULE_ID,
                    actor: 'user-1',
                    requesterPlatformRole: null,
                })
            )
        )
        expect(missing).toBeInstanceOf(RuntimeNotFound)
    })
})
