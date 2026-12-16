import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'

import { Cause, Effect, Exit } from 'effect'
import { afterEach, describe, expect, it, vi } from 'vitest'

import type { ManagedDatabase } from '@deployer/contracts-entities'
import { DockerEngine, type ExecResult } from '@deployer/docker'
import {
    notConfiguredRemote,
    type BackupDestinationStatus,
    type BackupRemoteState,
    type DatabaseBackupExecutionDetail,
} from '@deployer/runtime-contracts'
import { PlatformSecret } from '@deployer/shared/core/modules/auth/orpc/secrets'

import {
    BackupDestination,
    type BackupDestinationShape,
} from '../../../../core/backup/backup-destination/backup-destination.service'
import { provideTo } from '../../../runners/testing'
import { backupChecksum, sealBackup } from '../../backup/backup.rules'
import { DatabaseOperationStore } from '../../repositories/database-operation.repository'
import { ManagedDatabaseStore } from '../../repositories/managed-database.repository'

import { DatabaseBackupDrillService } from './database-backup-drill.service'
import { ManagedDatabaseService } from '../managed-database/managed-database.service'

const SECRET = 'a-restore-drill-secret-long-enough'
const NOW = new Date('2026-12-08T12:00:00.000Z')
const DATABASE_ID = '11111111-1111-4111-8111-111111111111'
const EXECUTION_ID = '22222222-2222-4222-8222-222222222222'
const PLAINTEXT = Buffer.from('custom-format-dump-bytes')

function database(overrides: Partial<ManagedDatabase> = {}): ManagedDatabase {
    return {
        id: DATABASE_ID,
        projectId: '33333333-3333-4333-8333-333333333333',
        serviceId: '44444444-4444-4444-8444-444444444444',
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
        ...overrides,
    }
}

function execution(
    overrides: Partial<DatabaseBackupExecutionDetail> = {}
): DatabaseBackupExecutionDetail {
    return {
        id: EXECUTION_ID,
        databaseId: DATABASE_ID,
        scheduleId: null,
        status: 'succeeded',
        startedAt: NOW,
        finishedAt: new Date(NOW.getTime() + 1_000),
        sizeBytes: 128,
        storageKey: `${DATABASE_ID}/${EXECUTION_ID}.dbk`,
        checksum: null,
        destination: 'local',
        remote: notConfiguredRemote(),
        secondary: notConfiguredRemote(),
        encryption: 'aes-256-gcm',
        error: null,
        prunedCount: 0,
        lastDrill: null,
        ...overrides,
    }
}

function fakeDocker(probeOutput = '12|340\n') {
    const calls: {
        cmd: readonly string[]
        input: string | undefined
    }[] = []
    const engine = {
        exec: {
            run: vi.fn(
                (
                    _id: string,
                    cmd: string[],
                    input?: string
                ): Effect.Effect<ExecResult> =>
                    Effect.sync(() => {
                        calls.push({ cmd, input })
                        const probe = cmd.some(
                            (part) => part === 'deployer-drill-probe'
                        )
                        return {
                            exitCode: 0,
                            output: probe ? probeOutput : '',
                        }
                    })
            ),
        },
    }
    return { engine, calls }
}

function fakeStore(input: {
    readonly database: ManagedDatabase
    readonly execution: DatabaseBackupExecutionDetail
}) {
    return {
        findById: vi.fn(() => Effect.succeed(input.database)),
        latestSucceededExecution: vi.fn(() => Effect.succeed(input.execution)),
        findExecution: vi.fn(() => Effect.succeed(input.execution)),
        findCredentials: vi.fn(() =>
            Effect.succeed({ ...input.database, password: 'drill-password' })
        ),
        recordDrill: vi.fn((_id: string, drill: unknown) =>
            Effect.succeed({ ...input.execution, lastDrill: drill })
        ),
        drillCandidates: vi.fn(() => Effect.succeed([input.execution])),
    }
}

function remoteState(
    overrides: Partial<BackupRemoteState> = {}
): BackupRemoteState {
    return {
        status: 'ok',
        destination: 's3://bucket/prefix',
        objectKey: 'managed-databases/db/execution.dbk',
        uploadedAt: NOW.toISOString(),
        sizeBytes: 128,
        etag: 'etag',
        error: null,
        ...overrides,
    }
}

function destinationStatus(): BackupDestinationStatus {
    return {
        configured: false,
        misconfigured: false,
        healthy: null,
        endpoint: null,
        bucket: null,
        prefix: null,
        reason: null,
    }
}

function fakeDestination(
    input: {
        readonly download?: BackupDestinationShape['download']
    } = {}
) {
    const download = vi.fn(input.download ?? (() => Effect.succeed(null)))
    const shape: BackupDestinationShape = {
        status: vi.fn(() => Effect.succeed(destinationStatus())),
        secondaryStatus: vi.fn(() => Effect.succeed(destinationStatus())),
        upload: vi.fn(() =>
            Effect.fail(new Error('upload not used in a drill'))
        ) as unknown as BackupDestinationShape['upload'],
        download: download as unknown as BackupDestinationShape['download'],
        head: vi.fn(() => Effect.succeed(null)),
        delete: vi.fn(() => Effect.succeed(true)),
        list: vi.fn(() => Effect.succeed([])),
    }
    return { shape, download }
}

function makeService(input: {
    readonly root: string
    readonly database: ManagedDatabase
    readonly execution: DatabaseBackupExecutionDetail
    readonly docker: ReturnType<typeof fakeDocker>
    readonly destination?: ReturnType<typeof fakeDestination>
    readonly operations?: Record<string, unknown>
}) {
    const store = fakeStore(input)
    const destination = input.destination ?? fakeDestination()
    const service = new DatabaseBackupDrillService.live({
        root: input.root,
        now: () => NOW,
        generateToken: () => 'abc123def4567890',
    })
    const provided = provideTo(service, (effect) => {
        let provided = effect.pipe(
            Effect.provideService(DockerEngine, input.docker.engine as never),
            Effect.provideService(ManagedDatabaseStore, store as never),
            Effect.provideService(ManagedDatabaseService, {
                findRunningContainer: vi.fn(() =>
                    Effect.succeed({
                        database: input.database,
                        containerId: 'db-task',
                    })
                ),
            } as never),
            Effect.provideService(PlatformSecret, {
                get: () => Effect.succeed(SECRET),
                accepted: () => Effect.succeed([SECRET]),
            } as never),
            Effect.provideService(BackupDestination, destination.shape as never)
        )
        if (input.operations !== undefined) {
            provided = provided.pipe(
                Effect.provideService(
                    DatabaseOperationStore,
                    input.operations as never
                )
            )
        }
        return provided
    })
    return { service: provided, store, destination }
}

async function artifactRoot(): Promise<{
    root: string
    sealed: Buffer
}> {
    const root = await mkdtemp(join(tmpdir(), 'deployer-drill-'))
    const sealed = sealBackup(PLAINTEXT, SECRET)
    const target = join(root, DATABASE_ID, `${EXECUTION_ID}.dbk`)
    await mkdir(dirname(target), { recursive: true })
    await writeFile(target, sealed)
    return { root, sealed }
}

describe('the managed-database restore drill', () => {
    const roots: string[] = []

    afterEach(async () => {
        await Promise.all(
            roots
                .splice(0)
                .map((root) => rm(root, { recursive: true, force: true }))
        )
    })

    async function root(): Promise<string> {
        const created = mkdtemp(join(tmpdir(), 'deployer-drill-'))
        const directory = await created
        roots.push(directory)
        return directory
    }

    it('verifies the checksum, restores into a scratch database and probes tables and rows', async () => {
        const { root: artifactDir, sealed } = await artifactRoot()
        roots.push(artifactDir)
        const docker = fakeDocker('7|1234\n')
        const { service, store } = makeService({
            root: artifactDir,
            database: database(),
            execution: execution({ checksum: backupChecksum(sealed) }),
            docker,
        })

        const outcome = await Effect.runPromise(
            service.drillBackup({ databaseId: DATABASE_ID })
        )

        expect(outcome.drill.status).toBe('passed')
        expect(outcome.drill.scratchName).toBe(
            'deployer_drill_abc123def4567890'
        )
        expect(outcome.drill.tableCount).toBe(7)
        expect(outcome.drill.rowCount).toBe(1234)
        expect(outcome.drill.artifactSource).toBe('local')
        expect(outcome.drill.remoteVerified).toBeNull()
        expect(store.recordDrill).toHaveBeenCalledWith(
            EXECUTION_ID,
            expect.objectContaining({ status: 'passed' })
        )
        // Latest is the default when no execution id is supplied.
        expect(store.latestSucceededExecution).toHaveBeenCalledWith(DATABASE_ID)

        const stepMarkers = docker.calls.map((call) => call.cmd[3])
        expect(stepMarkers).toEqual([
            'deployer-drill-create',
            'deployer-drill-restore',
            'deployer-drill-probe',
            'deployer-drill-drop',
        ])
        const restore = docker.calls[1]
        expect(restore?.input).toBe(PLAINTEXT.toString('base64'))
        // The password never appears in an argv; the script reads its env var.
        expect(
            JSON.stringify(docker.calls.map((call) => call.cmd))
        ).not.toContain('drill-password')
    })

    it('records a failed drill and never touches Docker when the checksum does not match', async () => {
        const { root: artifactDir } = await artifactRoot()
        roots.push(artifactDir)
        const docker = fakeDocker()
        const { service, store } = makeService({
            root: artifactDir,
            database: database(),
            execution: execution({ checksum: '0'.repeat(64) }),
            docker,
        })

        const outcome = await Effect.runPromiseExit(
            service.drillBackup({ databaseId: DATABASE_ID })
        )

        expect(Exit.isFailure(outcome)).toBe(true)
        expect(
            Exit.isFailure(outcome) ? String(Cause.squash(outcome.cause)) : ''
        ).toContain('checksum does not match')
        expect(store.recordDrill).toHaveBeenCalledWith(
            EXECUTION_ID,
            expect.objectContaining({
                status: 'failed',
                tableCount: null,
                rowCount: null,
            })
        )
        expect(docker.calls).toHaveLength(0)
    })

    it('refuses to drill a selected execution that belongs to another database', async () => {
        const { root: artifactDir, sealed } = await artifactRoot()
        roots.push(artifactDir)
        const docker = fakeDocker()
        const other = execution({
            databaseId: '99999999-9999-4999-8999-999999999999',
            checksum: backupChecksum(sealed),
        })
        const { service } = makeService({
            root: artifactDir,
            database: database(),
            execution: other,
            docker,
        })

        const result = await Effect.runPromiseExit(
            service.drillBackup({
                databaseId: DATABASE_ID,
                executionId: EXECUTION_ID,
            })
        )

        expect(Exit.isFailure(result)).toBe(true)
        expect(docker.calls).toHaveLength(0)
    })

    it('falls back to a verified offsite copy when the local artifact is missing', async () => {
        const directory = await root()
        const sealed = sealBackup(PLAINTEXT, SECRET)
        const docker = fakeDocker('7|1234\n')
        const destination = fakeDestination({
            download: () => Effect.succeed(sealed),
        })
        const { service } = makeService({
            root: directory,
            database: database(),
            execution: execution({
                checksum: backupChecksum(sealed),
                destination: 's3',
                remote: remoteState(),
            }),
            docker,
            destination,
        })

        const outcome = await Effect.runPromise(
            service.drillBackup({ databaseId: DATABASE_ID })
        )

        expect(outcome.drill.status).toBe('passed')
        expect(outcome.drill.artifactSource).toBe('primary')
        expect(outcome.drill.remoteVerified).toBe(true)
        expect(destination.download).toHaveBeenCalledWith(
            remoteState().objectKey,
            'primary'
        )
        expect(docker.calls[1]?.input).toBe(PLAINTEXT.toString('base64'))
    })

    it('fails the drill when a present remote copy does not match the recorded checksum', async () => {
        const directory = await root()
        const sealed = sealBackup(PLAINTEXT, SECRET)
        const docker = fakeDocker()
        const destination = fakeDestination({
            download: () => Effect.succeed(Buffer.from('tampered')),
        })
        const { service, store } = makeService({
            root: directory,
            database: database(),
            execution: execution({
                checksum: backupChecksum(sealed),
                destination: 's3',
                remote: remoteState(),
            }),
            docker,
            destination,
        })

        const exit = await Effect.runPromiseExit(
            service.drillBackup({ databaseId: DATABASE_ID })
        )

        expect(Exit.isFailure(exit)).toBe(true)
        expect(
            Exit.isFailure(exit) ? String(Cause.squash(exit.cause)) : ''
        ).toContain('does not match the recorded SHA-256')
        expect(store.recordDrill).toHaveBeenCalledWith(
            EXECUTION_ID,
            expect.objectContaining({
                status: 'failed',
                remoteVerified: false,
            })
        )
        expect(docker.calls).toHaveLength(0)
    })

    it('verifies the offsite copy even when the local artifact is present', async () => {
        const { root: artifactDir, sealed } = await artifactRoot()
        roots.push(artifactDir)
        const docker = fakeDocker('2|10\n')
        const destination = fakeDestination({
            download: () => Effect.succeed(sealed),
        })
        const { service } = makeService({
            root: artifactDir,
            database: database(),
            execution: execution({
                checksum: backupChecksum(sealed),
                destination: 's3',
                remote: remoteState(),
            }),
            docker,
            destination,
        })

        const outcome = await Effect.runPromise(
            service.drillBackup({ databaseId: DATABASE_ID })
        )

        expect(outcome.drill.status).toBe('passed')
        expect(outcome.drill.artifactSource).toBe('local')
        expect(outcome.drill.remoteVerified).toBe(true)
        expect(destination.download).toHaveBeenCalled()
    })

    it('refuses a Redis artifact before reading the file', async () => {
        const directory = await root()
        const docker = fakeDocker()
        const { service, store } = makeService({
            root: directory,
            database: database({ engine: 'redis' }),
            execution: execution(),
            docker,
        })

        const result = await Effect.runPromiseExit(
            service.drillBackup({ databaseId: DATABASE_ID })
        )

        expect(Exit.isFailure(result)).toBe(true)
        expect(
            Exit.isFailure(result) ? String(Cause.squash(result.cause)) : ''
        ).toContain('Redis')
        expect(store.recordDrill).not.toHaveBeenCalled()
    })

    it('uses the durable cross-replica drill lease and refuses a duplicate active drill', async () => {
        const { root: artifactDir, sealed } = await artifactRoot()
        roots.push(artifactDir)
        const docker = fakeDocker('7|1234\n')
        const acquireDrillLease = vi.fn(() => Effect.succeed(null))
        const { service } = makeService({
            root: artifactDir,
            database: database(),
            execution: execution({ checksum: backupChecksum(sealed) }),
            docker,
            operations: {
                acquireDrillLease,
                succeed: vi.fn(() => Effect.void),
                fail: vi.fn(() => Effect.void),
            },
        })

        const exit = await Effect.runPromiseExit(
            service.drillBackup({ databaseId: DATABASE_ID })
        )

        expect(acquireDrillLease).toHaveBeenCalledWith(
            expect.objectContaining({
                databaseId: DATABASE_ID,
                owner: expect.stringContaining('drill:'),
            })
        )
        expect(Exit.isFailure(exit)).toBe(true)
        expect(
            Exit.isFailure(exit) ? String(Cause.squash(exit.cause)) : ''
        ).toContain('already running')
        expect(docker.calls).toHaveLength(0)
    })

    it('records the drill operation lease as succeeded/failed when the durable store is present', async () => {
        const { root: artifactDir, sealed } = await artifactRoot()
        roots.push(artifactDir)
        const docker = fakeDocker('7|1234\n')
        const succeed = vi.fn(() => Effect.void)
        const fail = vi.fn(() => Effect.void)
        const { service } = makeService({
            root: artifactDir,
            database: database(),
            execution: execution({ checksum: backupChecksum(sealed) }),
            docker,
            operations: {
                acquireDrillLease: vi.fn(() =>
                    Effect.succeed({ id: 'drill-operation-1' })
                ),
                succeed,
                fail,
            },
        })

        const outcome = await Effect.runPromise(
            service.drillBackup({ databaseId: DATABASE_ID })
        )

        expect(outcome.drill.status).toBe('passed')
        expect(succeed).toHaveBeenCalledWith(
            'drill-operation-1',
            expect.objectContaining({
                executionId: EXECUTION_ID,
                status: 'passed',
            })
        )
        expect(fail).not.toHaveBeenCalled()
    })
})
