import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { Effect } from 'effect'
import { afterEach, describe, expect, it, vi } from 'vitest'

import type { ManagedDatabase } from '@deployer/contracts-entities'
import { DockerEngine } from '@deployer/docker'
import {
    notConfiguredRemote,
    type BackupDestinationStatus,
    type BackupRemoteState,
    type DatabaseBackupExecutionDetail,
    type DatabaseBackupScheduleDetail,
} from '@deployer/runtime-contracts'
import { PlatformSecret } from '@deployer/shared/core/modules/auth/orpc/secrets'

import { BackupDestinationNotConfigured } from '../../../core/backup/backup-destination/backup-destination.errors'
import {
    BackupDestination,
    BackupDestinationError,
    type BackupDestinationShape,
} from '../../../core/backup/backup-destination/backup-destination.service'
import {
    RuntimeConflict,
    RuntimeInvalid,
    RuntimeNotFound,
} from '../../../core/runtime.errors'
import { provideTo } from '../../runners/testing'
import { DatabaseBackupDestinationNotConfigured } from '../backup/backup-destination.error'
import { ManagedDatabaseStore } from '../repositories/managed-database.repository'

import { DatabaseBackupService } from './database-backup.service'
import { ManagedDatabaseService } from './managed-database/managed-database.service'

const NOW = new Date('2026-12-14T03:00:00.000Z')
const DATABASE_ID = '11111111-1111-4111-8111-111111111111'
const SCHEDULE_ID = '22222222-2222-4222-8222-222222222222'
const EXECUTION_ID = '33333333-3333-4333-8333-333333333333'

function database(): ManagedDatabase {
    return {
        id: DATABASE_ID,
        projectId: '44444444-4444-4444-8444-444444444444',
        serviceId: '55555555-5555-4555-8555-555555555555',
        name: 'orders',
        engine: 'postgres',
        image: 'postgres:16-alpine',
        port: 5432,
        databaseName: 'app',
        username: 'app',
        volumeName: 'deployer-db-orders',
        status: 'running',
        publicPort: null,
        publicPortExpiresAt: null,
        cpuLimitMillicores: null,
        memoryLimitMb: null,
        metadata: null,
        createdAt: NOW,
        updatedAt: NOW,
    }
}

function schedule(
    overrides: Partial<DatabaseBackupScheduleDetail> = {}
): DatabaseBackupScheduleDetail {
    return {
        id: SCHEDULE_ID,
        databaseId: DATABASE_ID,
        cron: '0 3 * * *',
        enabled: true,
        retentionCount: 7,
        retentionDays: 0,
        maxStorageBytes: 0,
        destination: 'local',
        lastRunAt: null,
        nextRunAt: new Date('2026-12-15T03:00:00.000Z'),
        pausedAt: null,
        pausedBy: null,
        createdBy: 'user-1',
        createdAt: NOW,
        updatedAt: NOW,
        ...overrides,
    }
}

function destinationStatus(
    overrides: Partial<BackupDestinationStatus> = {}
): BackupDestinationStatus {
    return {
        configured: false,
        misconfigured: false,
        healthy: null,
        endpoint: null,
        bucket: null,
        prefix: null,
        reason: null,
        ...overrides,
    }
}

type EventRow = {
    id: string
    scheduleId: string | null
    databaseId: string
    cron: string
    kind: 'created' | 'updated' | 'paused' | 'resumed' | 'deleted'
    actor: string | null
    summary: string
    changes: Record<string, unknown> | null
    createdAt: Date
}

function makeStore(input: {
    readonly schedules?: DatabaseBackupScheduleDetail[]
    readonly artifacts?: DatabaseBackupExecutionDetail[]
    readonly databaseFound?: boolean
}) {
    const schedules = new Map(
        (input.schedules ?? []).map((entry) => [entry.id, { ...entry }])
    )
    const events: EventRow[] = []
    const finished: Record<string, unknown>[] = []
    const started: Record<string, unknown>[] = []
    let sequence = 0
    const store = {
        findById: vi.fn(() =>
            Effect.succeed(input.databaseFound === false ? null : database())
        ),
        createSchedule: vi.fn((created: Record<string, unknown>) => {
            sequence += 1
            const detail = schedule({
                id:
                    sequence === 1
                        ? SCHEDULE_ID
                        : `22222222-2222-4222-8222-${String(sequence).padStart(12, '0')}`,
                databaseId: created.databaseId as string,
                cron: created.cron as string,
                enabled: created.enabled as boolean,
                retentionCount: created.retentionCount as number,
                retentionDays: created.retentionDays as number,
                maxStorageBytes: created.maxStorageBytes as number,
                destination: created.destination as 'local' | 's3',
                nextRunAt: created.nextRunAt as Date | null,
                createdBy: created.createdBy as string,
            })
            schedules.set(detail.id, detail)
            return Effect.succeed(detail)
        }),
        listSchedules: vi.fn(() => Effect.succeed([...schedules.values()])),
        findScheduleById: vi.fn((id: string) =>
            Effect.succeed(schedules.get(id) ?? null)
        ),
        updateSchedule: vi.fn((id: string, patch: Record<string, unknown>) => {
            const current = schedules.get(id)
            if (current === undefined) {
                return Effect.fail(
                    new RuntimeNotFound({
                        reason: `Backup schedule "${id}" was not found`,
                    })
                )
            }
            const updated = { ...current, ...patch, updatedAt: new Date() }
            schedules.set(id, updated)
            return Effect.succeed(updated)
        }),
        deleteSchedule: vi.fn((id: string) => {
            if (!schedules.has(id)) {
                return Effect.fail(
                    new RuntimeNotFound({
                        reason: `Backup schedule "${id}" was not found`,
                    })
                )
            }
            schedules.delete(id)
            return Effect.succeed({ deleted: true as const, id })
        }),
        insertScheduleEvent: vi.fn((event: Record<string, unknown>) => {
            sequence += 1
            const row: EventRow = {
                id: `66666666-6666-4666-8666-${String(sequence).padStart(12, '0')}`,
                scheduleId: (event.scheduleId as string | null) ?? null,
                databaseId: event.databaseId as string,
                cron: event.cron as string,
                kind: event.kind as EventRow['kind'],
                actor: (event.actor as string | null) ?? null,
                summary: event.summary as string,
                changes:
                    (event.changes as Record<string, unknown> | null) ?? null,
                createdAt: new Date(NOW.getTime() + sequence * 1000),
            }
            events.push(row)
            return Effect.succeed(row)
        }),
        listScheduleEvents: vi.fn((databaseId: string, limit: number) =>
            Effect.succeed(
                events
                    .filter((event) => event.databaseId === databaseId)
                    .sort(
                        (left, right) =>
                            right.createdAt.getTime() - left.createdAt.getTime()
                    )
                    .slice(0, limit)
            )
        ),
        startExecution: vi.fn((startedInput: Record<string, unknown>) => {
            sequence += 1
            started.push(startedInput)
            const detail: DatabaseBackupExecutionDetail = {
                id: EXECUTION_ID,
                databaseId: DATABASE_ID,
                scheduleId:
                    (startedInput.scheduleId as string | undefined) ?? null,
                status: 'running',
                startedAt: NOW,
                finishedAt: null,
                sizeBytes: 0,
                storageKey: null,
                checksum: null,
                destination:
                    (startedInput.destination as 'local' | 's3' | undefined) ?? 'local',
                remote: notConfiguredRemote(),
                secondary: notConfiguredRemote(),
                encryption: 'aes-256-gcm',
                error: null,
                prunedCount: 0,
                lastDrill: null,
            }
            return Effect.succeed(detail)
        }),
        finishExecution: vi.fn(
            (
                id: string,
                result: {
                    readonly status: 'succeeded' | 'failed'
                    readonly sizeBytes?: number
                    readonly storageKey?: string | null
                    readonly checksum?: string | null
                    readonly remote?: BackupRemoteState | null
                    readonly secondary?: BackupRemoteState | null
                    readonly error?: string | null
                    readonly prunedCount?: number
                }
            ) => {
                finished.push({ id, ...result })
                return Effect.succeed({
                    id,
                    databaseId: DATABASE_ID,
                    scheduleId: null,
                    status: result.status,
                    startedAt: NOW,
                    finishedAt: NOW,
                    sizeBytes: result.sizeBytes ?? 0,
                    storageKey: result.storageKey ?? null,
                    checksum: result.checksum ?? null,
                    destination: 'local',
                    remote: result.remote ?? notConfiguredRemote(),
                    secondary: result.secondary ?? notConfiguredRemote(),
                    encryption: 'aes-256-gcm',
                    error: result.error ?? null,
                    prunedCount: result.prunedCount ?? 0,
                    lastDrill: null,
                } satisfies DatabaseBackupExecutionDetail)
            }
        ),
        succeededArtifacts: vi.fn(() => Effect.succeed(input.artifacts ?? [])),
        listExecutions: vi.fn(() => Effect.succeed([])),
        deleteExecutions: vi.fn(() => Effect.succeed(0)),
        markScheduleRun: vi.fn(() => Effect.void),
        dueSchedules: vi.fn(() => Effect.succeed([])),
    }
    return { store, schedules, events, finished, started }
}

function makeDestination(input: {
    readonly primary?: BackupDestinationStatus
    readonly secondary?: BackupDestinationStatus
    readonly upload?: BackupDestinationShape['upload']
    readonly delete?: BackupDestinationShape['delete']
    readonly download?: BackupDestinationShape['download']
}) {
    const primary = input.primary ?? destinationStatus()
    const secondary = input.secondary ?? destinationStatus()
    const upload = vi.fn(
        input.upload ??
            (() =>
                Effect.fail(
                    new BackupDestinationError('upload not configured in test')
                ))
    )
    const remove = vi.fn(input.delete ?? (() => Effect.succeed(true)))
    const download = vi.fn(input.download ?? (() => Effect.succeed(null)))
    const shape: BackupDestinationShape = {
        status: vi.fn(() => Effect.succeed(primary)),
        secondaryStatus: vi.fn(() => Effect.succeed(secondary)),
        upload,
        download,
        head: vi.fn(() => Effect.succeed(null)),
        delete: remove,
        list: vi.fn(() => Effect.succeed([])),
    }
    return { shape, upload, remove, download, primary, secondary }
}

function makeService(input: {
    readonly store: ReturnType<typeof makeStore>['store']
    readonly destination?: ReturnType<typeof makeDestination>
}) {
    const docker = {
        exec: {
            run: vi.fn(() =>
                Effect.succeed({
                    exitCode: 0,
                    output: Buffer.from('dump-bytes').toString('base64'),
                })
            ),
        },
    }
    const managedService = {
        findRunningContainer: vi.fn(() =>
            Effect.succeed({ database: database(), containerId: 'db-task' })
        ),
    }
    const service = provideTo(DatabaseBackupService.live, (effect) => {
        let provided = effect.pipe(
            Effect.provideService(ManagedDatabaseStore, input.store as never),
            Effect.provideService(DockerEngine, docker as never),
            Effect.provideService(PlatformSecret, {
                get: () => Effect.succeed('platform-secret-long-enough'),
            } as never),
            Effect.provideService(
                ManagedDatabaseService,
                managedService as never
            )
        )
        if (input.destination !== undefined) {
            provided = provided.pipe(
                Effect.provideService(
                    BackupDestination,
                    input.destination.shape as never
                )
            )
        }
        return provided
    })
    return { service, docker }
}

async function failureOf<A>(
    effect: Effect.Effect<A, unknown>
): Promise<unknown> {
    return Effect.runPromise(Effect.flip(effect))
}

describe('database backup schedule controls', () => {
    const roots: string[] = []
    afterEach(async () => {
        // eslint-disable-next-line turbo/no-undeclared-env-vars -- test overrides runtime backup directory
        delete process.env.DATABASE_BACKUP_DIR
        await Promise.all(
            roots
                .splice(0)
                .map((root) => rm(root, { recursive: true, force: true }))
        )
    })

    it('creates a local schedule without requiring the S3 destination', async () => {
        const { store } = makeStore({})
        const { service } = makeService({ store })

        const created = await Effect.runPromise(
            service.createSchedule({
                databaseId: DATABASE_ID,
                cron: '0 3 * * *',
                createdBy: 'user-1',
            })
        )

        expect(created).toMatchObject({
            databaseId: DATABASE_ID,
            destination: 'local',
            pausedAt: null,
            pausedBy: null,
        })
        expect(store.createSchedule).toHaveBeenCalledWith(
            expect.objectContaining({ destination: 'local', enabled: true })
        )
        const event = store.insertScheduleEvent.mock.calls[0]?.[0]
        expect(event).toMatchObject({
            kind: 'created',
            actor: 'user-1',
        })
    })

    it('refuses an s3 schedule with a typed dependency-missing error when the destination is disabled', async () => {
        const { store } = makeStore({})
        const destination = makeDestination({})
        const { service } = makeService({ store, destination })

        const error = await failureOf(
            service.createSchedule({
                databaseId: DATABASE_ID,
                cron: '0 3 * * *',
                destination: 's3',
                createdBy: 'user-1',
            })
        )

        expect(error).toBeInstanceOf(BackupDestinationNotConfigured)
        expect((error as BackupDestinationNotConfigured).code).toBe(
            'not_configured'
        )
        expect((error as BackupDestinationNotConfigured).reason).toContain(
            'BACKUP_S3_'
        )
        expect(store.createSchedule).not.toHaveBeenCalled()
        expect(store.insertScheduleEvent).not.toHaveBeenCalled()
    })

    it('allows an s3 schedule when the secondary destination is configured', async () => {
        const { store } = makeStore({})
        const destination = makeDestination({
            secondary: destinationStatus({ configured: true }),
        })
        const { service } = makeService({ store, destination })

        const created = await Effect.runPromise(
            service.createSchedule({
                databaseId: DATABASE_ID,
                cron: '0 3 * * *',
                destination: 's3',
                createdBy: 'user-1',
            })
        )

        expect(created.destination).toBe('s3')
    })

    it('updates cron/retention/destination, re-arms nextRunAt, and records only changed fields', async () => {
        const { store } = makeStore({
            schedules: [schedule()],
        })
        const destination = makeDestination({
            primary: destinationStatus({ configured: true }),
        })
        const { service } = makeService({ store, destination })

        const updated = await Effect.runPromise(
            service.updateSchedule(
                SCHEDULE_ID,
                {
                    cron: '30 4 * * *',
                    retentionCount: 14,
                    destination: 's3',
                },
                'user-2'
            )
        )

        expect(updated.cron).toBe('30 4 * * *')
        expect(updated.retentionCount).toBe(14)
        expect(updated.destination).toBe('s3')
        expect(updated.nextRunAt).toBeInstanceOf(Date)
        const event = store.insertScheduleEvent.mock.calls[0]?.[0]
        if (event === undefined) throw new Error('expected schedule event')
        expect(event).toMatchObject({
            kind: 'updated',
            actor: 'user-2',
        })
        expect(event.changes).toEqual({
            cron: { from: '0 3 * * *', to: '30 4 * * *' },
            retentionCount: { from: 7, to: 14 },
            destination: { from: 'local', to: 's3' },
        })
    })

    it('rejects an empty patch, a bad cron, and an unavailable s3 destination', async () => {
        const { store } = makeStore({ schedules: [schedule()] })
        const destination = makeDestination({})
        const { service } = makeService({ store, destination })

        expect(
            await failureOf(service.updateSchedule(SCHEDULE_ID, {}, 'user-2'))
        ).toBeInstanceOf(RuntimeInvalid)
        expect(
            await failureOf(
                service.updateSchedule(SCHEDULE_ID, { cron: 'not cron' }, 'u')
            )
        ).toBeInstanceOf(RuntimeInvalid)
        expect(
            await failureOf(
                service.updateSchedule(
                    SCHEDULE_ID,
                    { destination: 's3' },
                    'user-2'
                )
            )
        ).toBeInstanceOf(BackupDestinationNotConfigured)
        expect(
            await failureOf(
                service.updateSchedule(
                    '99999999-9999-4999-8999-999999999999',
                    { enabled: false },
                    'u'
                )
            )
        ).toBeInstanceOf(RuntimeNotFound)
    })

    it('keeps nextRunAt null when updating a paused or disabled schedule', async () => {
        const { store } = makeStore({
            schedules: [
                schedule({
                    pausedAt: NOW,
                    pausedBy: 'user-1',
                    nextRunAt: null,
                }),
            ],
        })
        const { service } = makeService({ store })

        const pausedUpdated = await Effect.runPromise(
            service.updateSchedule(SCHEDULE_ID, { cron: '0 5 * * *' }, 'u')
        )
        expect(pausedUpdated.nextRunAt).toBeNull()
    })

    it('pauses, rejects double pause, resumes, and rejects resume when not paused', async () => {
        const { store } = makeStore({ schedules: [schedule()] })
        const { service } = makeService({ store })

        const paused = await Effect.runPromise(
            service.pauseSchedule(SCHEDULE_ID, 'user-2', 'maintenance window')
        )
        expect(paused.pausedAt).toBeInstanceOf(Date)
        expect(paused.pausedBy).toBe('user-2')
        expect(paused.nextRunAt).toBeNull()
        const pauseEvent = store.insertScheduleEvent.mock.calls[0]?.[0]
        if (pauseEvent === undefined) throw new Error('expected pause event')
        expect(pauseEvent).toMatchObject({ kind: 'paused', actor: 'user-2' })
        expect(String(pauseEvent.summary)).toContain('maintenance window')

        const doublePause = await failureOf(
            service.pauseSchedule(SCHEDULE_ID, 'user-2')
        )
        expect(doublePause).toBeInstanceOf(RuntimeConflict)
        expect((doublePause as RuntimeConflict).reason).toContain(
            'already paused'
        )

        const resumed = await Effect.runPromise(
            service.resumeSchedule(SCHEDULE_ID, 'user-3')
        )
        expect(resumed.pausedAt).toBeNull()
        expect(resumed.pausedBy).toBeNull()
        expect(resumed.nextRunAt).toBeInstanceOf(Date)
        const resumeEvent = store.insertScheduleEvent.mock
            .calls[1]?.[0]
        expect(resumeEvent).toMatchObject({ kind: 'resumed', actor: 'user-3' })

        const doubleResume = await failureOf(
            service.resumeSchedule(SCHEDULE_ID, 'user-3')
        )
        expect(doubleResume).toBeInstanceOf(RuntimeConflict)
        expect((doubleResume as RuntimeConflict).reason).toContain('not paused')
    })

    it('records delete and returns newest schedule events first', async () => {
        const { store } = makeStore({ schedules: [schedule()] })
        const { service } = makeService({ store })

        await Effect.runPromise(service.pauseSchedule(SCHEDULE_ID, 'u'))
        const deleted = await Effect.runPromise(
            service.deleteSchedule(SCHEDULE_ID, 'user-2')
        )
        expect(deleted).toEqual({ deleted: true, id: SCHEDULE_ID })
        const deleteEvent = store.insertScheduleEvent.mock
            .calls[1]?.[0]
        expect(deleteEvent).toMatchObject({ kind: 'deleted', actor: 'user-2' })
        // The delete event is recorded BEFORE the row disappears.
        expect(
            store.insertScheduleEvent.mock.invocationCallOrder[1]
        ).toBeLessThan(store.deleteSchedule.mock.invocationCallOrder[0]!)

        const events = await Effect.runPromise(
            service.scheduleEvents(DATABASE_ID, 10)
        )
        expect(events.data.map((event) => event.kind)).toEqual([
            'deleted',
            'paused',
        ])
    })

    it('reports combined destination status without failing when unconfigured', async () => {
        const { store } = makeStore({})
        const destination = makeDestination({
            primary: destinationStatus({
                misconfigured: true,
                reason: 'The primary backup destination is partially configured: BACKUP_S3_BUCKET is missing. Local backups continue.',
            }),
        })
        const { service } = makeService({ store, destination })

        const status = await Effect.runPromise(
            service.destinationStatus(DATABASE_ID)
        )
        expect(status).toMatchObject({
            databaseId: DATABASE_ID,
            configured: false,
            misconfigured: true,
        })
        expect(status.reason).toContain('BACKUP_S3_BUCKET')
    })

    it('runs local backups without yielding BackupDestination', async () => {
        const root = await mkdtemp(join(tmpdir(), 'deployer-backup-'))
        roots.push(root)
        // eslint-disable-next-line turbo/no-undeclared-env-vars -- test overrides runtime backup directory
        process.env.DATABASE_BACKUP_DIR = root
        const { store, finished } = makeStore({})
        const { service } = makeService({ store })

        const result = await Effect.runPromise(
            service.runBackup({ databaseId: DATABASE_ID })
        )

        expect(result.status).toBe('succeeded')
        expect(store.startExecution).toHaveBeenCalledWith(
            expect.objectContaining({
                databaseId: DATABASE_ID,
                destination: 'local',
            })
        )
        expect(finished[0]).toMatchObject({
            status: 'succeeded',
            remote: notConfiguredRemote(),
            secondary: notConfiguredRemote(),
        })
        expect(result.destination).toBe('local')
    })

    it('runs s3 backups and records verified/unverified/failed/not-configured copy states honestly', async () => {
        const root = await mkdtemp(join(tmpdir(), 'deployer-backup-'))
        roots.push(root)
        // eslint-disable-next-line turbo/no-undeclared-env-vars -- test overrides runtime backup directory
        process.env.DATABASE_BACKUP_DIR = root
        const cases: readonly {
            readonly name: string
            readonly destination: ReturnType<typeof makeDestination>
            readonly check: (
                state: BackupRemoteState,
                secondary: BackupRemoteState
            ) => void
        }[] = [
            {
                name: 'verified primary',
                destination: makeDestination({
                    primary: destinationStatus({ configured: true }),
                    upload: () =>
                        Effect.succeed({
                            destination: 's3://bucket/prefix',
                            objectKey: 'managed-databases/db/exec.dbk',
                            sizeBytes: 10,
                            etag: 'etag',
                            uploadedAt: NOW.toISOString(),
                            verification: { status: 'ok', reason: null },
                        }),
                }),
                check: (state, secondary) => {
                    expect(state).toMatchObject({
                        status: 'ok',
                        objectKey: 'managed-databases/db/exec.dbk',
                        error: null,
                    })
                    expect(secondary.status).toBe('not-configured')
                },
            },
            {
                name: 'unverified primary',
                destination: makeDestination({
                    primary: destinationStatus({ configured: true }),
                    upload: () =>
                        Effect.succeed({
                            destination: 's3://bucket/prefix',
                            objectKey: 'k',
                            sizeBytes: 10,
                            etag: null,
                            uploadedAt: NOW.toISOString(),
                            verification: {
                                status: 'unverified',
                                reason: 'HEAD did not match',
                            },
                        }),
                }),
                check: (state) => {
                    expect(state.status).toBe('unverified')
                    expect(state.error).toBe('HEAD did not match')
                },
            },
            {
                name: 'failed upload',
                destination: makeDestination({
                    primary: destinationStatus({ configured: true }),
                    upload: () =>
                        Effect.fail(
                            new BackupDestinationError('put failed safely')
                        ),
                }),
                check: (state) => {
                    expect(state.status).toBe('failed')
                    expect(state.error).toBe('put failed safely')
                },
            },
            {
                name: 'disabled destination',
                destination: makeDestination({}),
                check: (state, secondary) => {
                    expect(state.status).toBe('not-configured')
                    expect(state.error).toContain('BACKUP_S3_')
                    expect(state.objectKey).toBeNull()
                    expect(secondary.status).toBe('not-configured')
                },
            },
            {
                name: 'misconfigured destination',
                destination: makeDestination({
                    primary: destinationStatus({
                        misconfigured: true,
                        reason: 'missing BACKUP_S3_BUCKET',
                    }),
                }),
                check: (state) => {
                    expect(state.status).toBe('not-configured')
                    expect(state.error).toBe('missing BACKUP_S3_BUCKET')
                },
            },
        ]

        for (const entry of cases) {
            const store = makeStore({}).store
            const { service } = makeService({
                store,
                destination: entry.destination,
            })
            const result = await Effect.runPromise(
                service.runBackup({
                    databaseId: DATABASE_ID,
                    destination: 's3',
                })
            )
            expect(result.status).toBe('succeeded')
            entry.check(result.remote, result.secondary)
            expect(store.startExecution).toHaveBeenCalledWith(
                expect.objectContaining({ destination: 's3' })
            )
            // The local artifact is always written and recorded.
            expect(result.storageKey).toContain(EXECUTION_ID)
        }

        // Verified upload passes exact key/checksum/content-type/metadata.
        const uploadCall = cases[0]!.destination.upload.mock.calls[0] as
            [Record<string, unknown>, string] | undefined
        expect(uploadCall?.[0]).toMatchObject({
            key: `managed-databases/${DATABASE_ID}/${EXECUTION_ID}.dbk`,
            contentType: 'application/octet-stream',
        })
        expect(uploadCall?.[0]?.sha256).toMatch(/^[a-f0-9]{64}$/)
        expect(
            uploadCall?.[0]?.metadata as Record<string, string>
        ).toMatchObject({
            databaseId: DATABASE_ID,
            executionId: EXECUTION_ID,
        })
        expect(uploadCall?.[1]).toBe('primary')
    })

    it('attempts best-effort remote delete when retention prunes an artifact with an offsite copy', async () => {
        const root = await mkdtemp(join(tmpdir(), 'deployer-backup-'))
        roots.push(root)
        // eslint-disable-next-line turbo/no-undeclared-env-vars -- test overrides runtime backup directory
        process.env.DATABASE_BACKUP_DIR = root
        const oldArtifact: DatabaseBackupExecutionDetail = {
            id: '44444444-4444-4444-8444-444444444444',
            databaseId: DATABASE_ID,
            scheduleId: SCHEDULE_ID,
            status: 'succeeded',
            startedAt: new Date(NOW.getTime() - 86_400_000),
            finishedAt: new Date(NOW.getTime() - 86_400_000),
            sizeBytes: 15,
            storageKey: `${DATABASE_ID}/old.dbk`,
            checksum: 'a'.repeat(64),
            destination: 's3',
            remote: {
                status: 'ok',
                destination: 's3://bucket/prefix',
                objectKey: 'managed-databases/db/old.dbk',
                uploadedAt: NOW.toISOString(),
                sizeBytes: 15,
                etag: 'e',
                error: null,
            },
            secondary: notConfiguredRemote(),
            encryption: 'aes-256-gcm',
            error: null,
            prunedCount: 0,
            lastDrill: null,
        }
        const { store } = makeStore({
            schedules: [
                schedule({
                    retentionCount: 1,
                    destination: 's3',
                }),
            ],
            artifacts: [oldArtifact],
        })
        const destination = makeDestination({
            primary: destinationStatus({ configured: true }),
            upload: () =>
                Effect.succeed({
                    destination: 's3://bucket/prefix',
                    objectKey: 'managed-databases/db/new.dbk',
                    sizeBytes: 15,
                    etag: 'e',
                    uploadedAt: NOW.toISOString(),
                    verification: { status: 'ok', reason: null },
                }),
            delete: () =>
                Effect.fail(new BackupDestinationError('delete refused')),
        })
        const { service } = makeService({ store, destination })

        const result = await Effect.runPromise(
            service.runBackup({
                databaseId: DATABASE_ID,
                scheduleId: SCHEDULE_ID,
            })
        )

        expect(result.status).toBe('succeeded')
        expect(destination.remove).toHaveBeenCalledWith(
            'managed-databases/db/old.dbk',
            'primary'
        )
        expect(store.deleteExecutions).toHaveBeenCalledWith([oldArtifact.id])
    })

    it('refuses a backup with typed backup_destination_not_configured when DATABASE_BACKUP_DIR is unset', async () => {
        // eslint-disable-next-line turbo/no-undeclared-env-vars -- test overrides runtime backup directory
        delete process.env.DATABASE_BACKUP_DIR
        const { store } = makeStore({})
        const { service } = makeService({ store })

        const error = await failureOf(
            service.runBackup({ databaseId: DATABASE_ID })
        )

        expect(error).toBeInstanceOf(DatabaseBackupDestinationNotConfigured)
        expect((error as DatabaseBackupDestinationNotConfigured).code).toBe(
            'backup_destination_not_configured'
        )
        expect(
            (error as DatabaseBackupDestinationNotConfigured).reason
        ).toContain('DATABASE_BACKUP_DIR')
        expect(
            (error as DatabaseBackupDestinationNotConfigured).reason
        ).toMatch(/manual/i)
        expect(store.startExecution).not.toHaveBeenCalled()
    })

    it('reports the local destination status honestly without a writable-layer fallback', async () => {
        // eslint-disable-next-line turbo/no-undeclared-env-vars -- test overrides runtime backup directory
        delete process.env.DATABASE_BACKUP_DIR
        const { store } = makeStore({})
        const { service } = makeService({
            store,
            destination: makeDestination({}),
        })

        const status = await Effect.runPromise(
            service.destinationStatus(DATABASE_ID)
        )

        expect(status.local).toMatchObject({
            configured: false,
            envVar: 'DATABASE_BACKUP_DIR',
            path: null,
        })
        expect(status.local.reason).toContain('DATABASE_BACKUP_DIR')
        expect(status.local.reason).not.toContain('storage/backups')
    })
})
