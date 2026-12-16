import { mkdtemp, readFile, readdir, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { Deferred, Effect, Fiber, Option, Stream } from 'effect'
import { TestClock } from 'effect/testing'
import { afterEach, describe, expect, it, vi } from 'vitest'

import type { ManagedDatabase } from '@deployer/contracts-entities'
import type { CreateContainerOptions } from '@deployer/docker'
import { DockerEngine } from '@deployer/docker'

import {
    RuntimeConflict,
    RuntimeInvalid,
} from '../../../../core/runtime.errors'
import { provideTo } from '../../../runners/testing'
import { DatabaseImportStore } from '../../repositories/database-import.repository'
import { ManagedDatabaseStore } from '../../repositories/managed-database.repository'

import {
    DatabaseImportJobs,
    type DatabaseImportJobsShape,
} from '../database-import-jobs.service'
import {
    DATABASE_IMPORT_TIMED_OUT,
    DatabaseImportService,
} from './database-import.service'
import { ManagedDatabaseService } from '../managed-database/managed-database.service'

const NOW = new Date('2026-12-08T12:00:00.000Z')
const DATABASE_ID = '11111111-1111-4111-8111-111111111111'
const EXECUTION_ID = '22222222-2222-4222-8222-222222222222'
const PASSWORD = 's3cr3t-p@ss-word'
const SQL = 'CREATE TABLE orders (id integer);\n'
const SQL_BASE64 = Buffer.from(SQL).toString('base64')

type Credentials = ManagedDatabase & { readonly password: string }

function database(overrides: Partial<Credentials> = {}): Credentials {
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
        password: PASSWORD,
        ...overrides,
    }
}

function mongoArchiveBase64(gzip = false): string {
    return Buffer.concat([
        Buffer.from(gzip ? [0x1f, 0x8b, 0x08, 0x00] : [0x6d, 0xe2, 0x99, 0x81]),
        Buffer.from('archive-body'),
    ]).toString('base64')
}

type FakeDockerOptions = {
    readonly exitCodes?: readonly number[]
    readonly createFails?: boolean
    /** Overrides one exec call, so a spec can hold an import in flight. */
    readonly capture?: (
        id: string,
        cmd: string[],
        input: string | undefined
    ) => Effect.Effect<{ exitCode: number; output: string }>
}

function fakeDocker(options: FakeDockerOptions = {}) {
    const created: CreateContainerOptions[] = []
    const execCalls: {
        id: string
        cmd: readonly string[]
        input: string | undefined
    }[] = []
    const removedContainers: string[] = []
    const removedVolumes: string[] = []
    const ensuredVolumes: string[] = []
    const exitCodes = [...(options.exitCodes ?? [])]

    const engine = {
        volumes: {
            ensure: vi.fn((name: string) => {
                ensuredVolumes.push(name)
                return Effect.void
            }),
            remove: vi.fn((name: string) => {
                removedVolumes.push(name)
                return Effect.void
            }),
        },
        containers: {
            create: vi.fn((spec: CreateContainerOptions) => {
                created.push(spec)
                return options.createFails === true
                    ? Effect.fail(
                          new RuntimeConflict({
                              reason: 'no such network deployer-managed-databases',
                          })
                      )
                    : Effect.succeed({ id: 'import-container-1' })
            }),
            start: vi.fn(() => Effect.void),
            removeIfExists: vi.fn((id: string) => {
                removedContainers.push(id)
                return Effect.void
            }),
        },
        exec: {
            capture: vi.fn(
                (id: string, cmd: string[], input: string | undefined) => {
                    execCalls.push({ id, cmd, input })
                    if (options.capture !== undefined) {
                        return options.capture(id, cmd, input)
                    }
                    const exitCode = exitCodes.shift() ?? 0
                    return Effect.succeed({
                        exitCode,
                        output: exitCode === 0 ? '' : 'unsafe dump line',
                    })
                }
            ),
        },
    }

    return {
        engine,
        created,
        execCalls,
        removedContainers,
        removedVolumes,
        ensuredVolumes,
    }
}

function fakeStore(credentials: Credentials) {
    return {
        findById: vi.fn(() => Effect.succeed(credentials)),
        findCredentials: vi.fn(() => Effect.succeed(credentials)),
    }
}

function ledger(root: string) {
    let tick = 0
    return new DatabaseImportStore.live({
        root,
        generateId: () => EXECUTION_ID,
        now: () => new Date(NOW.getTime() + tick++ * 1000),
    })
}

/** A job registry that runs the import inline, so the existing success/failure specs can await the row. */
function inlineJobs(): DatabaseImportJobsShape {
    return {
        start: <R>(
            _executionId: string,
            effect: Effect.Effect<void, never, R>
        ) => effect.pipe(Effect.asVoid),
        interrupt: () => Effect.void,
        interruptAll: () => Effect.void,
    }
}

/** A job registry that keeps the accepted effect, so a spec can interrupt it deliberately. */
function capturingJobs() {
    const effects = new Map<string, Effect.Effect<void>>()
    const jobs = {
        start: (executionId: string, effect: Effect.Effect<void>) =>
            Effect.sync(() => {
                effects.set(executionId, effect)
            }),
        interrupt: () => Effect.void,
        interruptAll: () => Effect.void,
    } as unknown as DatabaseImportJobsShape
    return { jobs, effects }
}

function makeService(input: {
    readonly docker: ReturnType<typeof fakeDocker>
    readonly credentials?: Credentials
    readonly ledger: ReturnType<typeof ledger>
    readonly running?: boolean
    readonly jobs?: DatabaseImportJobsShape
    readonly timeoutMs?: number
}) {
    const credentials = input.credentials ?? database()
    const store = fakeStore(credentials)
    const service = provideTo(
        new DatabaseImportService.live(
            input.timeoutMs === undefined
                ? {}
                : { jobTimeoutMs: input.timeoutMs }
        ),
        (effect) =>
            effect.pipe(
                Effect.provideService(
                    DockerEngine,
                    input.docker.engine as never
                ),
                Effect.provideService(ManagedDatabaseStore, store as never),
                Effect.provideService(ManagedDatabaseService, {
                    findRunningContainer: vi.fn(() =>
                        input.running === false
                            ? Effect.fail(
                                  new RuntimeConflict({
                                      reason: 'no running task',
                                  })
                              )
                            : Effect.succeed({
                                  database: credentials,
                                  containerId: 'db-task',
                              })
                    ),
                } as never),
                Effect.provideService(DatabaseImportStore, input.ledger),
                Effect.provideService(
                    DatabaseImportJobs,
                    input.jobs ?? inlineJobs()
                )
            )
    )
    return { service, store }
}

function appendInput(overrides: Record<string, unknown> = {}) {
    return {
        databaseId: DATABASE_ID,
        filename: 'orders.sql',
        content: SQL_BASE64,
        replace: false,
        confirm: false,
        ...overrides,
    }
}

describe('the managed-database dump import', () => {
    const roots: string[] = []

    afterEach(async () => {
        await Promise.all(
            roots
                .splice(0)
                .map((root) => rm(root, { recursive: true, force: true }))
        )
    })

    async function root(): Promise<string> {
        const directory = await mkdtemp(join(tmpdir(), 'deployer-import-'))
        roots.push(directory)
        return directory
    }

    it('records a successful Postgres append and removes container and volume', async () => {
        const docker = fakeDocker()
        const store = ledger(await root())
        const { service } = makeService({ docker, ledger: store })

        const result = await Effect.runPromise(
            service.importDump(appendInput())
        )

        expect(result).toMatchObject({
            id: EXECUTION_ID,
            databaseId: DATABASE_ID,
            engine: 'postgres',
            filename: 'orders.sql',
            sizeBytes: Buffer.byteLength(SQL),
            mode: 'append',
            status: 'succeeded',
            error: null,
        })
        expect(result.finishedAt).not.toBeNull()

        expect(docker.created).toHaveLength(1)
        expect(docker.created[0]?.HostConfig?.NetworkMode).toBe(
            'deployer-managed-databases'
        )
        expect(docker.created[0]?.Env).toBeUndefined()
        expect(docker.execCalls.map((call) => call.cmd[0])).toEqual([
            'sh',
            'sh',
            'psql',
        ])
        expect(docker.execCalls[0]?.input).toBe(SQL_BASE64)
        expect(docker.execCalls[2]?.cmd).toContain('--single-transaction')
        expect(docker.execCalls[2]?.cmd).toContain('/import/dump')
        expect(docker.removedContainers).toEqual(['import-container-1'])
        expect(docker.removedVolumes).toEqual([
            'deployer-db-import-2222222222224222',
        ])

        const listed = await Effect.runPromise(store.list(DATABASE_ID, 10))
        expect(listed).toHaveLength(1)
        expect(listed[0]?.status).toBe('succeeded')
    })

    it('writes a ledger file with no password and no dump text', async () => {
        const directory = await root()
        const docker = fakeDocker()
        const store = ledger(directory)
        const { service } = makeService({ docker, ledger: store })

        await Effect.runPromise(service.importDump(appendInput()))

        const files = await readdir(directory)
        expect(files).toEqual([`${EXECUTION_ID}.json`])
        const contents = await readFile(join(directory, files[0] ?? ''), 'utf8')
        expect(contents).not.toContain(PASSWORD)
        expect(contents).not.toContain('CREATE TABLE')
        expect(contents).not.toContain(SQL_BASE64)
        expect(contents).toContain('"status":"succeeded"')
    })

    it('refuses Redis, a stopped database, an unconfirmed replace and a path', async () => {
        const docker = fakeDocker()
        const store = ledger(await root())

        const redis = makeService({
            docker,
            ledger: store,
            credentials: database({ engine: 'redis', port: 6379 }),
        })
        const redisError = await Effect.runPromise(
            Effect.flip(redis.service.importDump(appendInput()))
        )
        expect(redisError).toBeInstanceOf(RuntimeInvalid)
        expect((redisError as RuntimeInvalid).reason).toMatch(/RDB snapshot/)
        // The sealed password is not decrypted for an engine that cannot import.
        expect(redis.store.findCredentials).not.toHaveBeenCalled()

        const stopped = makeService({
            docker,
            ledger: store,
            credentials: database({ status: 'stopped' }),
        }).service
        const stoppedError = await Effect.runPromise(
            Effect.flip(stopped.importDump(appendInput()))
        )
        expect(stoppedError).toBeInstanceOf(RuntimeConflict)
        expect((stoppedError as RuntimeConflict).reason).toMatch(/stopped/)

        const unconfirmed = makeService({ docker, ledger: store })
        const confirmError = await Effect.runPromise(
            Effect.flip(
                unconfirmed.service.importDump(
                    appendInput({ replace: true, confirm: false })
                )
            )
        )
        expect(confirmError).toBeInstanceOf(RuntimeInvalid)
        expect(unconfirmed.store.findCredentials).not.toHaveBeenCalled()

        const pathError = await Effect.runPromise(
            Effect.flip(
                unconfirmed.service.importDump(
                    appendInput({ filename: '../x.sql' })
                )
            )
        )
        expect(pathError).toBeInstanceOf(RuntimeInvalid)

        expect(docker.created).toHaveLength(0)
        expect(await Effect.runPromise(store.list(DATABASE_ID, 10))).toEqual([])
    })

    it('refuses when the swarm task is gone before creating anything', async () => {
        const docker = fakeDocker()
        const store = ledger(await root())
        const { service } = makeService({
            docker,
            ledger: store,
            running: false,
        })

        const error = await Effect.runPromise(
            Effect.flip(service.importDump(appendInput()))
        )
        expect(error).toBeInstanceOf(RuntimeConflict)
        expect((error as RuntimeConflict).reason).toMatch(/running task/)
        expect(docker.created).toHaveLength(0)
        expect(docker.ensuredVolumes).toEqual([])
    })

    it('records a failed import row and still removes the container and volume', async () => {
        const docker = fakeDocker({ exitCodes: [0, 0, 7] })
        const store = ledger(await root())
        const { service } = makeService({ docker, ledger: store })

        const result = await Effect.runPromise(
            service.importDump(appendInput())
        )

        expect(result.status).toBe('failed')
        expect(result.error).toMatch(/code 7/)
        expect(result.error).not.toContain('unsafe dump line')
        expect(result.error).not.toContain(PASSWORD)
        expect(docker.removedContainers).toEqual(['import-container-1'])
        expect(docker.removedVolumes).toHaveLength(1)
        expect(
            await Effect.runPromise(store.list(DATABASE_ID, 10))
        ).toMatchObject([{ status: 'failed' }])
    })

    it('records a failed row and removes the volume when the container cannot be created', async () => {
        const docker = fakeDocker({ createFails: true })
        const store = ledger(await root())
        const { service } = makeService({ docker, ledger: store })

        const result = await Effect.runPromise(
            service.importDump(appendInput())
        )

        expect(result.status).toBe('failed')
        expect(result.error).toMatch(/could not be created/)
        expect(docker.removedContainers).toEqual([])
        expect(docker.removedVolumes).toEqual([
            'deployer-db-import-2222222222224222',
        ])
    })

    it('runs the replace prelude only for a confirmed MySQL replace', async () => {
        const docker = fakeDocker()
        const store = ledger(await root())
        const { service } = makeService({
            docker,
            ledger: store,
            credentials: database({
                engine: 'mysql',
                port: 3306,
                image: 'mysql:8.4',
            }),
        })

        const result = await Effect.runPromise(
            service.importDump(appendInput({ replace: true, confirm: true }))
        )

        expect(result.mode).toBe('replace')
        expect(result.status).toBe('succeeded')
        const commands = docker.execCalls.map((call) => call.cmd.join(' '))
        expect(commands).toContainEqual(
            expect.stringContaining('DROP DATABASE IF EXISTS `app`')
        )
        expect(commands).toContainEqual(
            expect.stringContaining('--defaults-extra-file=/import/root.cnf')
        )
        expect(commands).toContainEqual(
            expect.stringContaining('--defaults-extra-file=/import/client.cnf')
        )
        expect(commands.join('\n')).not.toContain(PASSWORD)
    })

    it('restores a gzip mongodump archive with the Mongo config file', async () => {
        const docker = fakeDocker()
        const store = ledger(await root())
        const { service } = makeService({
            docker,
            ledger: store,
            credentials: database({
                engine: 'mongodb',
                port: 27017,
                image: 'mongo:7',
                databaseName: 'app',
            }),
        })

        const result = await Effect.runPromise(
            service.importDump(
                appendInput({
                    filename: 'orders.archive.gz',
                    content: mongoArchiveBase64(true),
                })
            )
        )

        expect(result.status).toBe('succeeded')
        expect(result.engine).toBe('mongodb')
        const mongoStep = docker.execCalls.at(-1)
        expect(mongoStep?.cmd[0]).toBe('mongorestore')
        expect(mongoStep?.cmd).toContain('--gzip')
        expect(mongoStep?.cmd).not.toContain('--drop')
        expect(mongoStep?.cmd).toContain('--archive=/import/dump')
        expect(mongoStep?.cmd.join(' ')).not.toContain(PASSWORD)

        const configWrite = docker.execCalls.find((call) =>
            call.cmd.join(' ').includes('/import/mongo.yml')
        )
        expect(configWrite?.input).toContain('password:')
    })

    it('returns the accepted running row instead of holding the RPC for the load', async () => {
        const docker = fakeDocker()
        const store = ledger(await root())
        const { jobs, effects } = capturingJobs()
        const { service } = makeService({ docker, ledger: store, jobs })

        const accepted = await Effect.runPromise(
            service.importDump(appendInput())
        )

        expect(accepted.status).toBe('running')
        expect(accepted.finishedAt).toBeNull()
        expect(effects.size).toBe(1)
        expect(
            await Effect.runPromise(store.list(DATABASE_ID, 10))
        ).toMatchObject([{ id: EXECUTION_ID, status: 'running' }])
        // The job has not run yet in this fake, so no Docker work happened.
        expect(docker.created).toHaveLength(0)
    })

    it('returns the first job for a repeated idempotency key instead of starting a second load', async () => {
        const docker = fakeDocker()
        const store = ledger(await root())
        const { jobs, effects } = capturingJobs()
        const { service } = makeService({ docker, ledger: store, jobs })

        const first = await Effect.runPromise(
            service.importDump(
                appendInput({ idempotencyKey: 'retry-key-0001' })
            )
        )
        const second = await Effect.runPromise(
            service.importDump(
                appendInput({
                    idempotencyKey: 'retry-key-0001',
                    filename: 'same-retry.sql',
                })
            )
        )

        expect(second.id).toBe(first.id)
        expect(second.idempotencyKey).toBe('retry-key-0001')
        expect(effects.size).toBe(1)
        expect(
            await Effect.runPromise(store.list(DATABASE_ID, 10))
        ).toHaveLength(1)
    })

    it('writes a terminal failed row and releases the container when the job outlives its budget', async () => {
        const docker = fakeDocker({
            capture: () => Effect.never,
        })
        const store = ledger(await root())
        const { jobs, effects } = capturingJobs()
        const { service } = makeService({
            docker,
            ledger: store,
            jobs,
            timeoutMs: 5,
        })

        const accepted = await Effect.runPromise(
            service.importDump(appendInput())
        )
        const job = effects.get(accepted.id)
        expect(job).toBeDefined()
        await Effect.runPromise(job ?? Effect.void)

        expect(
            await Effect.runPromise(store.list(DATABASE_ID, 10))
        ).toMatchObject([
            {
                id: EXECUTION_ID,
                status: 'failed',
                error: DATABASE_IMPORT_TIMED_OUT,
            },
        ])
        expect(docker.removedContainers).toEqual(['import-container-1'])
        expect(docker.removedVolumes).toEqual([
            'deployer-db-import-2222222222224222',
        ])
    })

    it('marks the ledger failed and removes the container and volume when aborted', async () => {
        const started = Effect.runSync(Deferred.make<undefined>())
        const docker = fakeDocker({
            capture: () =>
                Deferred.succeed(started, undefined).pipe(
                    Effect.andThen(Effect.never)
                ),
        })
        const store = ledger(await root())
        const { jobs, effects } = capturingJobs()
        const { service } = makeService({ docker, ledger: store, jobs })

        const accepted = await Effect.runPromise(
            service.importDump(appendInput())
        )
        const job = effects.get(accepted.id)
        expect(job).toBeDefined()

        await Effect.runPromise(
            Effect.gen(function* () {
                const fiber = yield* Effect.forkChild(job ?? Effect.void)
                yield* Deferred.await(started)
                yield* Fiber.interrupt(fiber)
            })
        )

        expect(
            await Effect.runPromise(store.list(DATABASE_ID, 10))
        ).toMatchObject([
            {
                id: EXECUTION_ID,
                status: 'failed',
                error: expect.stringContaining('stopped before'),
            },
        ])
        expect(docker.removedContainers).toEqual(['import-container-1'])
        expect(docker.removedVolumes).toEqual([
            'deployer-db-import-2222222222224222',
        ])
    })

    it('reaps a running row left by a stopped runtime', async () => {
        const store = ledger(await root())
        await Effect.runPromise(
            store.start({
                databaseId: DATABASE_ID,
                engine: 'postgres',
                filename: 'orders.sql',
                sizeBytes: Buffer.byteLength(SQL),
                mode: 'append',
            })
        )

        await expect(Effect.runPromise(store.reapRunning())).resolves.toBe(1)
        expect(
            await Effect.runPromise(store.list(DATABASE_ID, 10))
        ).toMatchObject([
            {
                id: EXECUTION_ID,
                status: 'failed',
                error: expect.stringContaining('stopped before'),
            },
        ])
    })

    it('emits the running row and completes when the ledger row is terminal', async () => {
        const row = (status: 'running' | 'succeeded') => ({
            id: EXECUTION_ID,
            databaseId: DATABASE_ID,
            engine: 'postgres' as const,
            filename: 'orders.sql',
            sizeBytes: Buffer.byteLength(SQL),
            mode: 'append' as const,
            status,
            startedAt: NOW,
            finishedAt:
                status === 'running' ? null : new Date(NOW.getTime() + 1_000),
            error: null,
        })
        const makeService = (status: 'running' | 'succeeded') => {
            const read = vi.fn(() => Effect.succeed(row(status)))
            return {
                read,
                service: provideTo(new DatabaseImportService.live(), (effect) =>
                    effect.pipe(
                        Effect.provideService(DatabaseImportStore, {
                            read,
                        } as never)
                    )
                ),
            }
        }

        const streamFirst = async (status: 'running' | 'succeeded') => {
            const { service, read } = makeService(status)
            return Effect.runPromise(
                Effect.gen(function* () {
                    const stream = yield* service.streamExecution(
                        DATABASE_ID,
                        EXECUTION_ID
                    )
                    const fiber = yield* Effect.forkChild(
                        Stream.runHead(stream)
                    )
                    yield* TestClock.adjust('1 second')
                    return yield* Fiber.join(fiber)
                }).pipe(Effect.provide(TestClock.layer()))
            ).then((head) => ({ head, read }))
        }

        const running = await streamFirst('running')
        expect(Option.getOrThrow(running.head)).toMatchObject({
            status: 'running',
        })
        expect(running.read).toHaveBeenCalled()

        const terminal = await streamFirst('succeeded')
        expect(Option.getOrThrow(terminal.head)).toMatchObject({
            status: 'succeeded',
        })
        expect(terminal.read).toHaveBeenCalled()
    })
})
