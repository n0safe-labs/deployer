import { Effect } from 'effect'
import { describe, expect, it, vi } from 'vitest'

import type { CreateContainerOptions } from '@deployer/docker'
import { DockerEngine } from '@deployer/docker'
import type {
    DatabasePitrBaseBackup,
    DatabasePitrRestorePoint,
    DatabasePitrWalSegment,
} from '@deployer/runtime-contracts'

import {
    RuntimeConflict,
    RuntimeInvalid,
    RuntimeNotFound,
} from '../../../../core/runtime.errors'
import { provideTo } from '../../../runners/testing'
import { PitrStore } from '../../repositories/pitr.repository'
import { ManagedDatabaseService } from '../managed-database/managed-database.service'

import { PitrService } from './pitr.service'

import type { PitrConfigRecord } from '../../pitr/pitr.rules'
import type { PitrDatabaseRecord } from '../../repositories/pitr.repository'

const NOW = new Date('2026-12-07T12:00:00.000Z')
const DATABASE_ID = '99999999-9999-4999-8999-999999999999'
const BASE_ID = '11111111-1111-4111-8111-111111111111'
const PASSWORD = 's3cr3t-p@ss word'
const SHA = 'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa'
const ARCHIVE_VOLUME = 'deployer-pitr-wal-9999999999994999'
const DATA_VOLUME = 'deployer-db-9999999999999999'
const SYSTEM_IDENTIFIER = '7000000000000000001'

const DATABASE: PitrDatabaseRecord = {
    id: DATABASE_ID,
    projectId: '88888888-8888-4888-8888-888888888888',
    serviceId: '77777777-7777-4777-8777-777777777777',
    name: 'postgres',
    engine: 'postgres',
    image: 'postgres:16-alpine',
    port: 5432,
    databaseName: 'app',
    username: 'app',
    volumeName: DATA_VOLUME,
    status: 'running',
    publicPort: null,
    publicPortExpiresAt: null,
    cpuLimitMillicores: null,
    memoryLimitMb: null,
    metadata: null,
    createdAt: NOW,
    updatedAt: NOW,
    password: PASSWORD,
}

function config(overrides: Partial<PitrConfigRecord> = {}): PitrConfigRecord {
    return {
        databaseId: DATABASE_ID,
        enabled: true,
        status: 'active',
        archiveVolume: ARCHIVE_VOLUME,
        archiveDestination: 'local-volume',
        baseIntervalSeconds: 86_400,
        baseRetentionDays: 7,
        walRetentionDays: 7,
        lastArchiveAt: new Date('2026-12-07T11:00:00.000Z'),
        lastArchiveFailure: null,
        lastBaseBackupAt: new Date('2026-12-07T09:00:00.000Z'),
        lastRestoreAt: null,
        oldestRecoverableAt: new Date('2026-12-07T08:00:00.000Z'),
        createdAt: new Date('2026-12-01T00:00:00.000Z'),
        updatedAt: NOW,
        ...overrides,
    }
}

function baseBackup(
    overrides: Partial<DatabasePitrBaseBackup> = {}
): DatabasePitrBaseBackup {
    return {
        id: BASE_ID,
        databaseId: DATABASE_ID,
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
        checksum: SHA,
        sizeBytes: 2048,
        firstWalSegment: '000000010000000000000001',
        lastWalSegment: '000000010000000000000002',
        error: null,
        prunedAt: null,
        ...overrides,
    }
}

function wal(
    overrides: Partial<DatabasePitrWalSegment> = {}
): DatabasePitrWalSegment {
    return {
        databaseId: DATABASE_ID,
        timeline: 1,
        segment: '000000010000000000000002',
        startLsn: '0/2000000',
        endLsn: '0/3000000',
        status: 'archived',
        sizeBytes: 16 * 1024 * 1024,
        archivedAt: new Date('2026-12-07T10:00:00.000Z'),
        prunedAt: null,
        ...overrides,
    }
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

type FakeDockerInput = {
    readonly exitCodes?: readonly number[]
    readonly outputs?: readonly string[]
    readonly mounts?: readonly {
        type: string
        source: string
        target: string
    }[]
    readonly inspectFails?: boolean
    readonly recoveryHealthy?: boolean
    readonly liveTasks?: readonly { Status?: unknown }[]
    readonly stopTasks?: readonly { Status?: unknown }[]
    readonly archiverOutput?: string
}

function fakeDocker(input: FakeDockerInput = {}) {
    const created: CreateContainerOptions[] = []
    const exitCodes = [...(input.exitCodes ?? [])]
    const outputs = [...(input.outputs ?? [])]
    const removed: string[] = []
    const ensured: string[] = []
    const reconciled: unknown[] = []
    let listTasksCalls = 0
    const liveTasks = input.liveTasks ?? []

    const engine = {
        volumes: {
            ensure: vi.fn((name: string) => {
                ensured.push(name)
                return Effect.void
            }),
            remove: vi.fn(() => Effect.void),
            inspect: vi.fn(() => Effect.succeed({ Name: ARCHIVE_VOLUME })),
        },
        containers: {
            create: vi.fn((options: CreateContainerOptions) => {
                created.push(options)
                return Effect.succeed({
                    id: `container-${String(created.length)}`,
                })
            }),
            start: vi.fn(() => Effect.void),
            wait: vi.fn(() => Effect.succeed(exitCodes.shift() ?? 0)),
            remove: vi.fn((id: string) => {
                removed.push(id)
                return Effect.void
            }),
            waitForHealth: vi.fn(() =>
                Effect.succeed(input.recoveryHealthy ?? true)
            ),
        },
        exec: {
            capture: vi.fn((_id: string, cmd: string[]) => {
                const sql = cmd.at(-1) ?? ''
                if (sql.includes('pg_stat_archiver')) {
                    return Effect.succeed({
                        exitCode: 0,
                        output:
                            input.archiverOutput ??
                            '000000010000000000000002|2026-12-07T10:00:00.000Z|0||',
                    })
                }
                if (sql.includes('server_version')) {
                    return Effect.succeed({
                        exitCode: 0,
                        output: `${SYSTEM_IDENTIFIER}|16.4`,
                    })
                }
                if (sql.includes('system_identifier')) {
                    return Effect.succeed({
                        exitCode: 0,
                        output: SYSTEM_IDENTIFIER,
                    })
                }
                if (sql.includes('timeline_id')) {
                    return Effect.succeed({ exitCode: 0, output: '2' })
                }
                if (sql.includes('pg_is_in_recovery')) {
                    return Effect.succeed({ exitCode: 0, output: 'f' })
                }
                if (sql.trim() === 'SELECT 1') {
                    return Effect.succeed({ exitCode: 0, output: '1' })
                }
                return Effect.succeed({ exitCode: 0, output: '' })
            }),
            run: vi.fn(() => Effect.succeed({ exitCode: 0, output: '' })),
        },
        logs: {
            read: vi.fn(() => Effect.succeed(outputs.shift() ?? '')),
        },
        swarmServices: {
            inspect: vi.fn(() =>
                input.inspectFails === true
                    ? Effect.fail(new RuntimeConflict({ reason: 'not found' }))
                    : Effect.succeed({
                          Spec: {
                              TaskTemplate: {
                                  ContainerSpec: {
                                      Mounts: (
                                          input.mounts ?? [
                                              {
                                                  type: 'volume',
                                                  source: DATA_VOLUME,
                                                  target: '/var/lib/postgresql/data',
                                              },
                                          ]
                                      ).map((mount) => ({
                                          Type: mount.type,
                                          Source: mount.source,
                                          Target: mount.target,
                                      })),
                                  },
                              },
                          },
                      })
            ),
            reconcile: vi.fn((spec: unknown) => {
                reconciled.push(spec)
                return Effect.void
            }),
            scale: vi.fn(() => Effect.void),
            listTasks: vi.fn(() => {
                listTasksCalls += 1
                if (listTasksCalls === 1) {
                    return Effect.succeed([...(input.stopTasks ?? [])])
                }
                return Effect.succeed([...liveTasks])
            }),
            remove: vi.fn(() => Effect.void),
        },
    }

    return {
        engine,
        created,
        removed,
        ensured,
        reconciled,
        listTasksCalls: () => listTasksCalls,
    }
}

type FakeStore = ReturnType<typeof fakeStore>

function fakeStore(input: {
    readonly config?: PitrConfigRecord | null
    readonly bases?: readonly DatabasePitrBaseBackup[]
    readonly segments?: readonly DatabasePitrWalSegment[]
}) {
    let currentConfig = input.config === undefined ? config() : input.config
    const bases = [...(input.bases ?? [])]
    const segments = [...(input.segments ?? [])]

    const store = {
        findDatabase: vi.fn(() => Effect.succeed(DATABASE)),
        updateDatabaseVolumeName: vi.fn(() => Effect.succeed(DATABASE)),
        findConfig: vi.fn(() => Effect.succeed(currentConfig)),
        upsertConfig: vi.fn((value: PitrConfigRecord) => {
            currentConfig = { ...config(), ...value }
            return Effect.succeed(currentConfig)
        }),
        updateConfig: vi.fn((_id: string, patch: Partial<PitrConfigRecord>) => {
            if (currentConfig === null) {
                return Effect.fail(new RuntimeConflict({ reason: 'no config' }))
            }
            currentConfig = { ...currentConfig, ...patch, updatedAt: NOW }
            return Effect.succeed(currentConfig)
        }),
        dueConfigs: vi.fn(() => Effect.succeed([])),
        listBaseBackups: vi.fn(() => Effect.succeed([...bases])),
        findBaseBackup: vi.fn(() => Effect.succeed(bases[0] ?? null)),
        startBaseBackup: vi.fn((value: { id: string }) => {
            const row = baseBackup({
                id: value.id,
                status: 'running',
                timeline: null,
                systemIdentifier: null,
                postgresVersion: null,
                startLsn: null,
                stopLsn: null,
                checksum: null,
                sizeBytes: 0,
                firstWalSegment: null,
                lastWalSegment: null,
                stoppedAt: null,
            })
            bases.unshift(row)
            return Effect.succeed(row)
        }),
        finishBaseBackup: vi.fn(
            (id: string, result: Partial<DatabasePitrBaseBackup>) => {
                const row = baseBackup({ id, ...result })
                const index = bases.findIndex((entry) => entry.id === id)
                if (index >= 0) bases[index] = row
                else bases.unshift(row)
                return Effect.succeed(row)
            }
        ),
        markBaseBackupsPruned: vi.fn(() => Effect.succeed(0)),
        listWalSegments: vi.fn(() => Effect.succeed([...segments])),
        upsertWalSegments: vi.fn(
            (_databaseId: string, rows: readonly DatabasePitrWalSegment[]) => {
                for (const row of rows) {
                    const index = segments.findIndex(
                        (entry) =>
                            entry.timeline === row.timeline &&
                            entry.segment === row.segment
                    )
                    if (index >= 0) segments[index] = row
                    else segments.push(row)
                }
                return Effect.succeed([...segments])
            }
        ),
        markWalSegmentsMissing: vi.fn(() => Effect.succeed(0)),
        markWalSegmentsPruned: vi.fn(() => Effect.succeed(0)),
        recordRestorePoint: vi.fn(() => Effect.succeed('restore-point-1')),
        finishRestorePoint: vi.fn(() => Effect.void),
        listRestorePoints: vi.fn(() => Effect.succeed([])),
        findRestorePoint: vi.fn(
            (): Effect.Effect<DatabasePitrRestorePoint | null> =>
                Effect.succeed(null)
        ),
        latestRollbackableRestorePoint: vi.fn(
            (): Effect.Effect<DatabasePitrRestorePoint | null> =>
                Effect.succeed(null)
        ),
        markRestorePointRolledBack: vi.fn((value: Record<string, unknown>) =>
            Effect.succeed({
                id: value.id,
                databaseId: DATABASE_ID,
                status: 'rolled_back',
                targetTime: NOW,
                baseBackupId: null,
                plan: null,
                verification: null,
                error: null,
                recoveredVolume: 'deployer-pitr-restore-new',
                previousVolume: DATA_VOLUME,
                timeline: 2,
                systemIdentifier: SYSTEM_IDENTIFIER,
                rolledBackAt: value.rolledBackAt,
                rollbackOfRestorePointId: null,
                rollbackRequestedBy: value.rollbackRequestedBy,
                requestedAt: NOW,
                finishedAt: NOW,
                createdAt: NOW,
            })
        ),
        findDatabaseVolume: vi.fn(() => Effect.succeed(DATA_VOLUME)),
    }

    return store
}

function makeService(input: {
    readonly docker: ReturnType<typeof fakeDocker>
    readonly store: FakeStore
    readonly running?: boolean
}) {
    const service = provideTo(
        new PitrService.live({ now: () => NOW }),
        (effect) =>
            effect.pipe(
                Effect.provideService(
                    DockerEngine,
                    input.docker.engine as never
                ),
                Effect.provideService(PitrStore, input.store as never),
                Effect.provideService(ManagedDatabaseService, {
                    findRunningContainer: vi.fn(() =>
                        input.running === false
                            ? Effect.fail(
                                  new RuntimeConflict({
                                      reason: 'no running task',
                                  })
                              )
                            : Effect.succeed({
                                  database: DATABASE,
                                  containerId: 'db-container',
                              })
                    ),
                } as never)
            )
    )
    return service
}

describe('PITR enable', () => {
    it('refuses a non-Postgres database before touching Docker', async () => {
        const docker = fakeDocker()
        const store = fakeStore({ config: null })
        store.findDatabase.mockReturnValue(
            Effect.succeed({ ...DATABASE, engine: 'mysql' })
        )
        const service = makeService({ docker, store })
        const error = await Effect.runPromise(
            Effect.flip(
                service.enable(DATABASE_ID, {
                    archiveDestination: 'local-volume',
                    baseIntervalSeconds: 86_400,
                    baseRetentionDays: 7,
                    walRetentionDays: 7,
                })
            )
        )
        expect(error).toBeInstanceOf(RuntimeInvalid)
        expect((error as RuntimeInvalid).reason).toMatch(/only available/i)
        expect(docker.reconciled).toEqual([])
        expect(docker.ensured).toEqual([])
    })

    it('mounts the separate WAL volume and persists the policy', async () => {
        const docker = fakeDocker()
        const store = fakeStore({ config: null })
        const service = makeService({ docker, store, running: false })

        const status = await Effect.runPromise(
            service.enable(DATABASE_ID, {
                archiveDestination: 'local-volume',
                baseIntervalSeconds: 3600,
                baseRetentionDays: 14,
                walRetentionDays: 7,
            })
        )

        expect(docker.ensured).toContain(ARCHIVE_VOLUME)
        expect(docker.reconciled).toHaveLength(1)
        const spec = docker.reconciled[0] as {
            args: string[]
            mounts: { source: string; target: string }[]
            labels: Record<string, string>
        }
        expect(spec.mounts).toContainEqual({
            type: 'volume',
            source: ARCHIVE_VOLUME,
            target: '/wal-archive',
            readOnly: false,
        })
        expect(spec.mounts).toContainEqual({
            type: 'volume',
            source: DATA_VOLUME,
            target: '/var/lib/postgresql/data',
            readOnly: false,
        })
        expect(spec.args).toContain('wal_level=replica')
        expect(spec.args).toContain('archive_mode=on')
        expect(spec.args).toContain('archive_timeout=60')
        expect(spec.args).toContain(
            'archive_command=umask 077; test ! -f /wal-archive/%f && cp %p /wal-archive/%f'
        )
        expect(spec.labels['deployer.pitr_enabled']).toBe('true')
        expect(store.upsertConfig).toHaveBeenCalledWith(
            expect.objectContaining({
                enabled: true,
                status: 'active',
                archiveVolume: ARCHIVE_VOLUME,
                baseIntervalSeconds: 3600,
                baseRetentionDays: 14,
            })
        )
        expect(status.enabled).toBe(true)
        expect(status.config?.archiveVolume).toBe(ARCHIVE_VOLUME)
        expect(JSON.stringify(status)).not.toContain(PASSWORD)
    })

    it('refuses a service whose data path is a bind mount', async () => {
        const docker = fakeDocker({
            mounts: [
                {
                    type: 'bind',
                    source: '/srv/data',
                    target: '/var/lib/postgresql/data',
                },
            ],
        })
        const store = fakeStore({ config: null })
        const service = makeService({ docker, store })
        const error = await Effect.runPromise(
            Effect.flip(
                service.enable(DATABASE_ID, {
                    archiveDestination: 'local-volume',
                    baseIntervalSeconds: 86_400,
                    baseRetentionDays: 7,
                    walRetentionDays: 7,
                })
            )
        )
        expect(error).toBeInstanceOf(RuntimeInvalid)
        expect((error as RuntimeInvalid).reason).toMatch(
            /not the named volume/i
        )
        expect(docker.reconciled).toEqual([])
    })
})

describe('PITR base backup', () => {
    it('runs pg_basebackup on the database network and records the manifest range', async () => {
        const docker = fakeDocker({
            exitCodes: [0, 0, 0, 0, 0, 0],
            outputs: [
                '',
                MANIFEST,
                `${SHA}  /wal-archive/base/x/base.tar.gz`,
                '2048',
                '000000010000000000000001|16777216|1700000000\n000000010000000000000002|16777216|1700000100\n',
                '',
            ],
        })
        const store = fakeStore({})
        const service = makeService({ docker, store })

        const result = await Effect.runPromise(
            service.startBaseBackup(DATABASE_ID)
        )

        expect(result.status).toBe('completed')
        expect(result.timeline).toBe(1)
        expect(result.startLsn).toBe('0/1000000')
        expect(result.stopLsn).toBe('0/2000000')
        expect(result.checksum).toBe(SHA)
        expect(result.sizeBytes).toBe(2048)
        expect(result.systemIdentifier).toBe(SYSTEM_IDENTIFIER)
        expect(result.firstWalSegment).toBe('000000010000000000000001')
        expect(result.lastWalSegment).toBe('000000010000000000000002')

        const backupContainer = docker.created[0]
        const script = backupContainer?.Cmd?.join(' ') ?? ''
        expect(script).toContain('pg_basebackup -Ft -z -Xstream')
        expect(script).not.toContain(PASSWORD)
        expect(backupContainer?.Env).toContain(`PGPASSWORD=${PASSWORD}`)
        expect(backupContainer?.HostConfig?.NetworkMode).toBe(
            'deployer-managed-databases'
        )
        expect(backupContainer?.HostConfig?.Mounts?.[0]).toMatchObject({
            Type: 'volume',
            Source: ARCHIVE_VOLUME,
            Target: '/wal-archive',
            ReadOnly: false,
        })
        expect(backupContainer?.HostConfig?.Mounts?.[0]?.Source).not.toBe(
            DATA_VOLUME
        )
        expect(store.finishBaseBackup).toHaveBeenCalledWith(
            expect.any(String),
            expect.objectContaining({
                status: 'completed',
                timeline: 1,
                checksum: SHA,
            })
        )
    })

    it('records a failed backup with a redacted reason and removes the partial directory', async () => {
        const docker = fakeDocker({
            exitCodes: [1, 0],
            outputs: [
                `pg_basebackup: error: connection to server failed for PGPASSWORD=${PASSWORD} postgresql://app:${PASSWORD}@db/app`,
                '',
            ],
        })
        const store = fakeStore({})
        const service = makeService({ docker, store })

        const result = await Effect.runPromise(
            service.startBaseBackup(DATABASE_ID)
        )

        expect(result.status).toBe('failed')
        expect(result.error).not.toContain(PASSWORD)
        expect(result.error).toContain('[redacted]')
        expect(docker.created[1]?.Cmd?.join(' ')).toContain('rm -rf')
        expect(store.finishBaseBackup).toHaveBeenCalledWith(
            expect.any(String),
            expect.objectContaining({
                status: 'failed',
                error: expect.not.stringContaining(PASSWORD),
            })
        )
    })

    it('refuses a base backup while PITR is disabled', async () => {
        const docker = fakeDocker()
        const store = fakeStore({ config: config({ enabled: false }) })
        const service = makeService({ docker, store })
        const error = await Effect.runPromise(
            Effect.flip(service.startBaseBackup(DATABASE_ID))
        )
        expect(error).toBeInstanceOf(RuntimeInvalid)
        expect((error as RuntimeInvalid).reason).toMatch(/not enabled/i)
        expect(docker.created).toEqual([])
    })
})

describe('PITR restore', () => {
    const bases = [baseBackup()]
    const segments = [
        wal({
            segment: '000000010000000000000002',
            startLsn: '0/2000000',
            endLsn: '0/3000000',
            archivedAt: new Date('2026-12-07T10:00:00.000Z'),
        }),
        wal({
            segment: '000000010000000000000003',
            startLsn: '0/3000000',
            endLsn: '0/4000000',
            archivedAt: new Date('2026-12-07T11:00:00.000Z'),
        }),
    ]

    it('refuses an unconfirmed restore without touching Docker', async () => {
        const docker = fakeDocker()
        const store = fakeStore({ bases, segments })
        const service = makeService({ docker, store })
        const error = await Effect.runPromise(
            Effect.flip(
                service.executeRestore(DATABASE_ID, {
                    targetTime: new Date('2026-12-07T10:30:00.000Z'),
                    confirm: false,
                })
            )
        )
        expect(error).toBeInstanceOf(RuntimeInvalid)
        expect((error as RuntimeInvalid).reason).toMatch(/confirm/i)
        expect(docker.created).toEqual([])
        expect(docker.engine.swarmServices.scale).not.toHaveBeenCalled()
    })

    it('leaves the live service untouched when verification fails', async () => {
        const docker = fakeDocker({
            exitCodes: [0],
            outputs: [''],
            recoveryHealthy: false,
        })
        const store = fakeStore({ bases, segments })
        const service = makeService({ docker, store, running: false })

        const error = await Effect.runPromise(
            Effect.flip(
                service.executeRestore(DATABASE_ID, {
                    targetTime: new Date('2026-12-07T10:30:00.000Z'),
                    confirm: true,
                })
            )
        )

        expect(error).toBeInstanceOf(RuntimeConflict)
        expect(docker.engine.swarmServices.scale).not.toHaveBeenCalled()
        expect(docker.engine.swarmServices.reconcile).not.toHaveBeenCalled()
        expect(store.updateDatabaseVolumeName).not.toHaveBeenCalled()
        expect(store.finishRestorePoint).toHaveBeenCalledWith(
            'restore-point-1',
            expect.objectContaining({ status: 'failed' })
        )
        // The scratch and the recovery container are cleaned up.
        const recovery = docker.created.find(
            (container) => container.Cmd?.[0] === 'postgres'
        )
        expect(recovery).toBeDefined()
        expect(
            docker.removed.some(
                (id) =>
                    id ===
                    `container-${String(docker.created.indexOf(recovery!) + 1)}`
            )
        ).toBe(true)
        expect(docker.engine.volumes.remove).toHaveBeenCalled()
    })

    it('recovers into a scratch volume, verifies, and then swaps the service volume', async () => {
        const docker = fakeDocker({
            exitCodes: [0],
            outputs: [''],
            recoveryHealthy: true,
            liveTasks: [
                {
                    Status: {
                        State: 'running',
                        ContainerStatus: { ContainerID: 'live-container' },
                    },
                },
            ],
        })
        const store = fakeStore({ bases, segments })
        const service = makeService({ docker, store, running: false })

        const result = await Effect.runPromise(
            service.executeRestore(DATABASE_ID, {
                targetTime: new Date('2026-12-07T10:30:00.000Z'),
                confirm: true,
            })
        )

        expect(result.previousVolume).toBe(DATA_VOLUME)
        expect(result.recoveredVolume).toMatch(
            /^deployer-pitr-restore-[a-z0-9]+$/
        )
        expect(result.timeline).toBe(2)
        expect(result.systemIdentifier).toBe(SYSTEM_IDENTIFIER)
        expect(result.plan.baseBackupId).toBe(BASE_ID)
        expect(store.updateDatabaseVolumeName).toHaveBeenCalledWith(
            DATABASE_ID,
            result.recoveredVolume
        )
        const recoveryContainer = docker.created.find(
            (container) => container.Cmd?.[0] === 'postgres'
        )
        expect(recoveryContainer?.Cmd).toEqual(['postgres'])
        expect(recoveryContainer?.Healthcheck?.Test?.join(' ')).toContain(
            'pg_isready'
        )
        expect(recoveryContainer?.HostConfig?.Mounts).toContainEqual({
            Type: 'volume',
            Source: result.recoveredVolume,
            Target: '/var/lib/postgresql/data',
            ReadOnly: false,
        })
        const swapped = docker.reconciled.at(-1) as {
            mounts: { source: string; target: string }[]
            args: string[]
        }
        expect(swapped.mounts).toContainEqual({
            type: 'volume',
            source: result.recoveredVolume,
            target: '/var/lib/postgresql/data',
            readOnly: false,
        })
        expect(swapped.mounts).toContainEqual({
            type: 'volume',
            source: ARCHIVE_VOLUME,
            target: '/wal-archive',
            readOnly: false,
        })
        expect(swapped.args).toContain('archive_mode=on')
        expect(store.finishRestorePoint).toHaveBeenCalledWith(
            'restore-point-1',
            expect.objectContaining({ status: 'completed' })
        )
    })

    it('lists persisted restore history and refuses rollback without confirmation', async () => {
        const docker = fakeDocker()
        const store = fakeStore({})
        const service = makeService({ docker, store })

        const history = await Effect.runPromise(
            service.restoreHistory(DATABASE_ID, 10)
        )
        expect(history).toMatchObject({
            databaseId: DATABASE_ID,
            engine: 'postgres',
        })
        expect(store.listRestorePoints).toHaveBeenCalledWith(DATABASE_ID, 10)

        const error = await Effect.runPromise(
            Effect.flip(
                service.rollback(DATABASE_ID, {
                    confirm: false,
                    actor: 'user-1',
                })
            )
        )
        expect(error).toBeInstanceOf(RuntimeInvalid)
        expect((error as RuntimeInvalid).reason).toContain(
            'confirmation_required'
        )
        expect(docker.reconciled).toEqual([])
    })

    it('refuses rollback for a non-Postgres engine with typed engine_unsupported', async () => {
        const docker = fakeDocker()
        const store = fakeStore({})
        store.findDatabase.mockReturnValue(
            Effect.succeed({ ...DATABASE, engine: 'mysql' })
        )
        const service = makeService({ docker, store })

        const error = await Effect.runPromise(
            Effect.flip(
                service.rollback(DATABASE_ID, {
                    confirm: true,
                    actor: 'user-1',
                })
            )
        )
        expect(error).toBeInstanceOf(RuntimeInvalid)
        expect((error as RuntimeInvalid).reason).toContain('engine_unsupported')
        expect((error as RuntimeInvalid).reason).toContain('mysql')
        expect(docker.reconciled).toEqual([])
    })

    it('refuses rollback when no completed restore point has a previous volume', async () => {
        const docker = fakeDocker()
        const store = fakeStore({})
        const service = makeService({ docker, store })

        const error = await Effect.runPromise(
            Effect.flip(
                service.rollback(DATABASE_ID, {
                    confirm: true,
                    actor: 'user-1',
                })
            )
        )
        expect(error).toBeInstanceOf(RuntimeNotFound)
        expect((error as RuntimeNotFound).reason).toContain(
            'restore_point_unavailable'
        )
        expect(docker.reconciled).toEqual([])
    })

    it('rolls back safely to the previous volume and persists rolled_back evidence', async () => {
        const docker = fakeDocker()
        const store = fakeStore({})
        store.latestRollbackableRestorePoint.mockReturnValue(
            Effect.succeed({
                id: '11111111-1111-4111-8111-111111111111',
                databaseId: DATABASE_ID,
                status: 'completed',
                targetTime: NOW,
                baseBackupId: null,
                plan: null,
                verification: null,
                error: null,
                recoveredVolume: 'deployer-pitr-restore-new',
                previousVolume: 'deployer-db-previous',
                timeline: 2,
                systemIdentifier: SYSTEM_IDENTIFIER,
                rolledBackAt: null,
                rollbackOfRestorePointId: null,
                rollbackRequestedBy: null,
                requestedAt: NOW,
                finishedAt: NOW,
                createdAt: NOW,
            })
        )
        const service = makeService({ docker, store })

        const result = await Effect.runPromise(
            service.rollback(DATABASE_ID, {
                confirm: true,
                actor: 'user-1',
            })
        )

        expect(result).toMatchObject({
            databaseId: DATABASE_ID,
            restorePointId: '11111111-1111-4111-8111-111111111111',
            restoredVolume: 'deployer-db-previous',
            leftVolume: DATA_VOLUME,
        })
        expect(store.updateDatabaseVolumeName).toHaveBeenCalledWith(
            DATABASE_ID,
            'deployer-db-previous'
        )
        expect(docker.reconciled).toHaveLength(1)
        expect(store.markRestorePointRolledBack).toHaveBeenCalledWith(
            expect.objectContaining({
                id: '11111111-1111-4111-8111-111111111111',
                rollbackRequestedBy: 'user-1',
                error: null,
            })
        )
    })

    it('refuses rollback when the restore point belongs to another database', async () => {
        const docker = fakeDocker()
        const store = fakeStore({})
        store.findRestorePoint.mockReturnValue(
            Effect.succeed({
                id: '22222222-2222-4222-8222-222222222222',
                databaseId: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
                status: 'completed',
                targetTime: NOW,
                baseBackupId: null,
                plan: null,
                verification: null,
                error: null,
                recoveredVolume: null,
                previousVolume: 'someone-elses-volume',
                timeline: 2,
                systemIdentifier: null,
                rolledBackAt: null,
                rollbackOfRestorePointId: null,
                rollbackRequestedBy: null,
                requestedAt: NOW,
                finishedAt: NOW,
                createdAt: NOW,
            })
        )
        const service = makeService({ docker, store })

        const error = await Effect.runPromise(
            Effect.flip(
                service.rollback(DATABASE_ID, {
                    restorePointId: '22222222-2222-4222-8222-222222222222',
                    confirm: true,
                    actor: 'user-1',
                })
            )
        )
        expect(error).toBeInstanceOf(RuntimeNotFound)
        expect((error as RuntimeNotFound).reason).toContain('does not belong')
        expect(docker.reconciled).toEqual([])
    })
})
