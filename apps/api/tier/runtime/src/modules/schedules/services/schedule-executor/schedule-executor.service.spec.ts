import { Effect } from 'effect'
import { describe, expect, it, vi } from 'vitest'

import type { DockerodeTaskSummary } from '@deployer/contracts-entities'
import { DockerEngine } from '@deployer/docker'

import { RegistryCredentials } from '../../../runners/registry-credentials.service'
import { ServiceScheduleRepository } from '../../repositories/service-schedule.repository'

import {
    ScheduleExecutor,
    scheduleRetryDelayMs,
} from './schedule-executor.service'

import type {
    ScheduleContainerPlan,
    ScheduleStepPlan,
} from './schedule-executor.plan'
import type { ScheduleSwarmServiceSpec } from './schedule-executor.swarm-spec'

function fakeDocker(options: {
    readonly wait:
        Effect.Effect<number> | ((id: string) => Effect.Effect<number>)
}) {
    const containers = {
        create: vi.fn((_options: Record<string, unknown>) =>
            Effect.succeed({ id: 'job-1' })
        ),
        start: vi.fn((_id: string) => Effect.void),
        wait: vi.fn((id: string) =>
            typeof options.wait === 'function' ? options.wait(id) : options.wait
        ),
        kill: vi.fn((_id: string) => Effect.void),
        remove: vi.fn((_id: string) => Effect.void),
    }
    const logs = {
        read: vi.fn((_id: string) => Effect.succeed('boom\n')),
    }
    return { containers, logs, engine: { containers, logs } }
}

const step = (overrides: Partial<ScheduleStepPlan> = {}): ScheduleStepPlan => ({
    name: 'run',
    image: 'ghcr.io/acme/api:abc123',
    command: 'bun run backup',
    env: ['DATABASE_URL=postgres://db'],
    timeoutMs: 60_000,
    ...overrides,
})

const plan = (
    overrides: Partial<ScheduleContainerPlan> = {}
): ScheduleContainerPlan => ({
    containerName: 'deployer-schedule-22222222-444444444444',
    steps: [step()],
    labels: {
        'deployer.managed': 'true',
        'deployer.schedule_id': 'schedule-1',
        'deployer.schedule_run_id': 'run-1',
    },
    networkMode: 'deployer-platform-overlay',
    ports: [],
    mounts: [],
    ttlMs: 600_000,
    attempts: 1,
    retryBackoffSeconds: 0,
    swarm: false,
    ...overrides,
})

function fakeRepository() {
    return {
        startAttempt: vi.fn((input: { stepName: string; attempt: number }) =>
            Effect.succeed({
                id: `attempt-${input.stepName}-${String(input.attempt)}`,
            })
        ),
        finishAttempt: vi.fn(() => Effect.succeed(null)),
        appendRunLogs: vi.fn((_runId: string, _entries: readonly unknown[]) =>
            Effect.succeed(0)
        ),
    }
}

function run(
    docker: { readonly engine: unknown },
    input: ScheduleContainerPlan,
    repository: ReturnType<typeof fakeRepository> = fakeRepository()
): Promise<unknown> {
    return Effect.runPromise(
        new ScheduleExecutor.live().execute(input).pipe(
            Effect.provideService(DockerEngine, docker.engine as never),
            Effect.provideService(RegistryCredentials, {
                authForImage: () => Effect.succeed(null),
            } as never),
            Effect.provideService(
                ServiceScheduleRepository,
                repository as never
            )
        ) as Effect.Effect<never>
    )
}

/**
 * A fake Swarm engine: it answers `create`/`listTasks`/`remove`/`logs` the way
 * the executor uses them, so the create → poll → remove protocol is proven
 * without a daemon.
 */
function fakeSwarm(options: {
    readonly tasks:
        | readonly DockerodeTaskSummary[]
        | ((poll: number) => readonly DockerodeTaskSummary[])
    readonly create?: (
        spec: ScheduleSwarmServiceSpec
    ) => Effect.Effect<{ ID?: string }, unknown>
}) {
    const created: ScheduleSwarmServiceSpec[] = []
    const order: string[] = []
    let polls = 0
    const swarmServices = {
        create: vi.fn((spec: ScheduleSwarmServiceSpec) => {
            created.push(spec)
            const effect = options.create
                ? options.create(spec)
                : Effect.succeed({ ID: 'svc-1' })
            return effect.pipe(
                Effect.tap(() => Effect.sync(() => order.push('create')))
            )
        }),
        listTasks: vi.fn((_id: string) =>
            Effect.sync(() => {
                order.push('listTasks')
                return typeof options.tasks === 'function'
                    ? options.tasks(polls++)
                    : options.tasks
            })
        ),
        remove: vi.fn((_id: string) =>
            Effect.sync(() => {
                order.push('remove')
            })
        ),
        logs: vi.fn((_id: string) =>
            Effect.sync(() => {
                order.push('logs')
                return 'boom\n'
            })
        ),
    }
    return { created, order, swarmServices, engine: { swarmServices } }
}

function swarmTask(state: string, exitCode?: number): DockerodeTaskSummary {
    return {
        ID: `task-${state}`,
        ServiceID: 'svc-1',
        Status: {
            State: state,
            ...(state === 'failed' ? { Err: 'task: non-zero exit' } : {}),
            ContainerStatus: {
                ContainerID: 'ctr-1',
                ...(exitCode === undefined ? {} : { ExitCode: exitCode }),
            },
        },
    } as unknown as DockerodeTaskSummary
}

describe('retry backoff', () => {
    it('doubles the base delay per failed attempt and caps at five minutes', () => {
        expect(scheduleRetryDelayMs(0, 1)).toBe(0)
        expect(scheduleRetryDelayMs(5, 1)).toBe(5_000)
        expect(scheduleRetryDelayMs(5, 2)).toBe(10_000)
        expect(scheduleRetryDelayMs(5, 3)).toBe(20_000)
        expect(scheduleRetryDelayMs(3600, 10)).toBe(300_000)
    })
})

describe('ScheduleExecutor', () => {
    it('records one system line when the engine exposes no logs', async () => {
        const docker = fakeDocker({ wait: Effect.succeed(0) })
        docker.logs.read.mockReturnValue(
            Effect.fail(new Error('logs not ready')) as never
        )
        const repository = fakeRepository()

        await run(docker, plan(), repository)

        expect(repository.appendRunLogs).toHaveBeenCalledWith('run-1', [
            expect.objectContaining({
                stepName: 'run',
                attempt: 1,
                stream: 'system',
                chunk: expect.stringContaining('logs not ready'),
            }),
        ])
    })

    it('runs the job once, without a restart policy, and removes the container', async () => {
        const docker = fakeDocker({ wait: Effect.succeed(0) })

        const result = await run(docker, plan())

        expect(docker.containers.create).toHaveBeenCalledWith(
            expect.objectContaining({
                Image: 'ghcr.io/acme/api:abc123',
                Cmd: ['/bin/sh', '-lc', 'bun run backup'],
                Env: ['DATABASE_URL=postgres://db'],
                HostConfig: {
                    NetworkMode: 'deployer-platform-overlay',
                    RestartPolicy: { Name: 'no', MaximumRetryCount: 0 },
                },
            })
        )
        expect(docker.containers.remove).toHaveBeenCalledWith('job-1')
        expect(result).toMatchObject({
            exitCode: 0,
            containerId: 'job-1',
            error: null,
            timedOut: false,
            attempts: 1,
            steps: [
                {
                    name: 'run',
                    status: 'success',
                    exitCode: 0,
                    containerId: 'job-1',
                    error: null,
                    attempts: 1,
                },
            ],
        })
    })

    it('runs steps sequentially in fresh containers and stops on the first failure', async () => {
        let waits = 0
        const docker = fakeDocker({
            wait: () => Effect.succeed(waits++ === 0 ? 0 : 7),
        })

        const result = (await run(
            docker,
            plan({
                steps: [
                    step({ name: 'fetch', command: 'bun run fetch' }),
                    step({ name: 'transform', command: 'bun run transform' }),
                    step({ name: 'publish', command: 'bun run publish' }),
                    step({ name: 'notify', command: 'bun run notify' }),
                ],
            })
        )) as {
            exitCode: number
            steps: readonly Record<string, unknown>[]
        }

        expect(docker.containers.create).toHaveBeenCalledTimes(2)
        const names = docker.containers.create.mock.calls.map(
            (call) => (call[0] as { name?: string }).name
        )
        expect(names).toEqual([
            'deployer-schedule-22222222-444444444444-s1-1',
            'deployer-schedule-22222222-444444444444-s2-1',
        ])
        expect(result.exitCode).toBe(7)
        expect(result.steps).toMatchObject([
            { name: 'fetch', status: 'success', exitCode: 0 },
            {
                name: 'transform',
                status: 'failed',
                exitCode: 7,
                error: expect.stringContaining('exited with code 7'),
            },
            {
                name: 'publish',
                status: 'skipped',
                exitCode: null,
                error: 'a previous step failed',
            },
            {
                name: 'notify',
                status: 'skipped',
                exitCode: null,
                error: 'a previous step failed',
            },
        ])
    })

    it('does not start a later step when the first one fails', async () => {
        const docker = fakeDocker({ wait: Effect.succeed(1) })

        const result = (await run(
            docker,
            plan({ steps: [step({ name: 'first' }), step({ name: 'second' })] })
        )) as { steps: readonly Record<string, unknown>[] }

        expect(docker.containers.create).toHaveBeenCalledTimes(1)
        expect(result.steps[1]).toMatchObject({
            name: 'second',
            status: 'skipped',
        })
    })

    it('publishes a host port only when the plan declares one', async () => {
        const docker = fakeDocker({ wait: Effect.succeed(0) })

        await run(
            docker,
            plan({
                ports: [
                    { containerPort: 8080, hostPort: 18080, protocol: 'tcp' },
                ],
            })
        )

        const createInput = docker.containers.create.mock.calls[0]?.[0]
        expect(createInput?.HostConfig).toMatchObject({
            PortBindings: { '8080/tcp': [{ HostPort: '18080' }] },
        })
        expect(createInput?.ExposedPorts).toEqual({ '8080/tcp': {} })
    })

    it('retries a failing step up to its attempt budget and reports the last exit', async () => {
        const docker = fakeDocker({ wait: Effect.succeed(3) })

        const result = await run(docker, plan({ attempts: 3 }))

        expect(docker.containers.create).toHaveBeenCalledTimes(3)
        expect(result).toMatchObject({
            exitCode: 3,
            attempts: 3,
            error: expect.stringContaining('exited with code 3'),
        })
    })

    it('writes one ledger row per retry attempt', async () => {
        let waits = 0
        const docker = fakeDocker({
            wait: () => Effect.succeed(waits++ === 0 ? 3 : 0),
        })
        const repository = fakeRepository()

        await run(docker, plan({ attempts: 2 }), repository)

        expect(repository.startAttempt).toHaveBeenCalledTimes(2)
        expect(repository.startAttempt).toHaveBeenNthCalledWith(
            1,
            expect.objectContaining({ runId: 'run-1', attempt: 1 })
        )
        expect(repository.startAttempt).toHaveBeenNthCalledWith(
            2,
            expect.objectContaining({ runId: 'run-1', attempt: 2 })
        )
        expect(repository.finishAttempt).toHaveBeenCalledTimes(2)
        expect(repository.finishAttempt).toHaveBeenNthCalledWith(
            1,
            'attempt-run-1',
            expect.objectContaining({ status: 'failed', exitCode: 3 })
        )
        expect(repository.finishAttempt).toHaveBeenNthCalledWith(
            2,
            'attempt-run-2',
            expect.objectContaining({ status: 'success', exitCode: 0 })
        )
    })

    it('bounds a captured chunk instead of storing the whole line', async () => {
        const docker = fakeDocker({ wait: Effect.succeed(0) })
        docker.logs.read.mockReturnValue(
            Effect.succeed(`${'x'.repeat(20_000)}\n`)
        )
        const repository = fakeRepository()

        await run(docker, plan(), repository)

        const entries = repository.appendRunLogs.mock.calls[0]?.[1] as {
            chunk: string
            truncated: boolean
        }[]
        expect(entries).toHaveLength(1)
        expect(entries[0]?.chunk).toHaveLength(8192)
        expect(entries[0]?.truncated).toBe(true)
    })

    it('kills a step that outlives its timeout and still removes it', async () => {
        const docker = fakeDocker({ wait: Effect.never })

        const result = await run(
            docker,
            plan({ steps: [step({ timeoutMs: 20 })] })
        )

        expect(docker.containers.kill).toHaveBeenCalledWith('job-1')
        expect(docker.containers.remove).toHaveBeenCalledWith('job-1')
        expect(result).toMatchObject({
            exitCode: -1,
            timedOut: true,
            attempts: 1,
            error: expect.stringContaining('timeout'),
            steps: [{ status: 'failed', exitCode: -1 }],
        })
    })

    it('settles a run whose container could not be created instead of crashing', async () => {
        const docker = fakeDocker({ wait: Effect.succeed(0) })
        docker.containers.create.mockReturnValue(
            Effect.fail(new Error('no such image')) as never
        )

        const result = await run(docker, plan())

        expect(result).toMatchObject({
            exitCode: -1,
            containerId: null,
            error: 'no such image',
            steps: [{ status: 'failed', error: 'no such image' }],
        })
    })
})

describe('ScheduleExecutor on Swarm', () => {
    it('creates one one-shot service, waits for its task, then removes it', async () => {
        const docker = fakeSwarm({ tasks: [swarmTask('complete', 0)] })

        const result = await run(
            docker,
            plan({
                swarm: true,
                labels: {
                    'deployer.schedule_id': 'schedule-1',
                    'deployer.schedule_run_id': 'run-1',
                    'deployer.service_id': 'service-1',
                    'deployer.environment': 'production',
                },
            })
        )

        expect(docker.swarmServices.create).toHaveBeenCalledTimes(1)
        const spec = docker.created[0]
        const containerSpec = (
            spec?.TaskTemplate as
                { ContainerSpec?: Record<string, unknown> } | undefined
        )?.ContainerSpec
        expect(spec?.Name).toBe('deployer-schedule-22222222-444444444444-s1-1')
        expect(containerSpec).toMatchObject({
            Image: 'ghcr.io/acme/api:abc123',
            Args: ['/bin/sh', '-lc', 'bun run backup'],
            Env: ['DATABASE_URL=postgres://db'],
        })
        expect(containerSpec?.Labels).toMatchObject({
            'deployer.schedule_id': 'schedule-1',
            'deployer.schedule_run_id': 'run-1',
            'deployer.service_id': 'service-1',
        })
        // A job that exits is done: the engine must not restart it.
        expect(spec?.TaskTemplate?.RestartPolicy).toMatchObject({
            Condition: 'none',
        })
        expect(spec?.Mode).toEqual({ Replicated: { Replicas: 1 } })
        expect(spec?.EndpointSpec?.Ports).toBeUndefined()

        expect(docker.swarmServices.remove).toHaveBeenCalledWith(
            'deployer-schedule-22222222-444444444444-s1-1'
        )
        // create → poll → read logs → remove: output is captured before removal.
        expect(docker.order).toEqual(['create', 'listTasks', 'logs', 'remove'])

        expect(result).toMatchObject({
            exitCode: 0,
            containerId: 'ctr-1',
            error: null,
            timedOut: false,
            steps: [{ name: 'run', status: 'success', exitCode: 0 }],
        })
    })

    it("records the task's own exit code as the step result", async () => {
        const docker = fakeSwarm({ tasks: [swarmTask('complete', 7)] })

        const result = await run(docker, plan({ swarm: true }))

        expect(result).toMatchObject({
            exitCode: 7,
            error: expect.stringContaining('exited with code 7'),
            steps: [{ status: 'failed', exitCode: 7 }],
        })
        expect(docker.swarmServices.remove).toHaveBeenCalledWith(
            'deployer-schedule-22222222-444444444444-s1-1'
        )
    })

    it('removes the service when the step outlives its timeout', async () => {
        const docker = fakeSwarm({ tasks: [swarmTask('running')] })

        const result = await run(
            docker,
            plan({ swarm: true, steps: [step({ timeoutMs: 20 })] })
        )

        expect(docker.swarmServices.remove).toHaveBeenCalledWith(
            'deployer-schedule-22222222-444444444444-s1-1'
        )
        expect(result).toMatchObject({
            exitCode: -1,
            timedOut: true,
            error: expect.stringContaining('timeout'),
            steps: [{ status: 'failed', exitCode: -1 }],
        })
    })

    it('runs steps sequentially on distinct services and stops on the first failure', async () => {
        let polls = 0
        const docker = fakeSwarm({
            tasks: () =>
                polls++ === 0
                    ? [swarmTask('complete', 0)]
                    : [swarmTask('complete', 3)],
        })

        const result = (await run(
            docker,
            plan({
                swarm: true,
                steps: [
                    step({ name: 'fetch', command: 'bun run fetch' }),
                    step({ name: 'transform', command: 'bun run transform' }),
                    step({ name: 'publish', command: 'bun run publish' }),
                ],
            })
        )) as { steps: readonly Record<string, unknown>[] }

        expect(docker.created.map((spec) => spec.Name)).toEqual([
            'deployer-schedule-22222222-444444444444-s1-1',
            'deployer-schedule-22222222-444444444444-s2-1',
        ])
        expect(docker.swarmServices.remove).toHaveBeenCalledTimes(2)
        expect(result.steps).toMatchObject([
            { name: 'fetch', status: 'success' },
            { name: 'transform', status: 'failed', exitCode: 3 },
            { name: 'publish', status: 'skipped', exitCode: null },
        ])
    })

    it('states partial logs with one system line when the task output is gone', async () => {
        const docker = fakeSwarm({ tasks: [swarmTask('complete', 7)] })
        docker.swarmServices.logs.mockImplementation(((_id: string) =>
            Effect.sync(() => {
                docker.order.push('logs')
                return ''
            }).pipe(
                Effect.andThen(Effect.fail(new Error('service removed')))
            )) as never)
        const repository = fakeRepository()

        const result = (await run(
            docker,
            plan({ swarm: true }),
            repository
        )) as { exitCode: number; logExcerpt: string | null }

        // The service was read before removal and the read failed honestly:
        // one system line, no invented output, and the excerpt carries it.
        expect(docker.order).toEqual(['create', 'listTasks', 'logs', 'remove'])
        expect(repository.appendRunLogs).toHaveBeenCalledWith('run-1', [
            expect.objectContaining({
                stream: 'system',
                chunk: expect.stringContaining('service removed'),
            }),
        ])
        expect(result.exitCode).toBe(7)
        expect(result.logExcerpt).toContain('not retrievable')
    })

    it('removes the service by name when create fails, so nothing leaks', async () => {
        const docker = fakeSwarm({
            tasks: [swarmTask('complete', 0)],
            create: () => Effect.fail(new Error('no such image')),
        })

        const result = await run(docker, plan({ swarm: true }))

        expect(docker.swarmServices.remove).toHaveBeenCalledWith(
            'deployer-schedule-22222222-444444444444-s1-1'
        )
        expect(result).toMatchObject({
            exitCode: -1,
            containerId: null,
            error: 'no such image',
            steps: [{ status: 'failed', error: 'no such image' }],
        })
    })

    it('refuses Kubernetes placement with a typed persisted failure naming the missing executor', async () => {
        const result = await Effect.runPromise(
            new ScheduleExecutor.live()
                .execute({
                    provider: 'kubernetes',
                    scheduleId: 'schedule-1',
                    serviceId: 'service-1',
                    runId: 'run-1',
                    clusterId: 'cluster-a',
                    namespace: 'jobs',
                    jobs: [
                        {
                            name: 'nightly-backup',
                            namespace: 'jobs',
                            spec: { kind: 'Job' },
                        },
                    ],
                    labels: { 'deployer.schedule_run_id': 'run-1' },
                    timeoutMs: 60_000,
                    ttlMs: 600_000,
                })
                .pipe() as Effect.Effect<never>
        )

        expect(result).toMatchObject({
            exitCode: -1,
            containerId: null,
            error: expect.stringContaining('kubernetes schedule executor'),
            timedOut: false,
            attempts: 0,
            steps: [
                {
                    name: 'nightly-backup',
                    status: 'failed',
                    exitCode: null,
                    attempts: 0,
                    error: expect.stringContaining(
                        'kubernetes schedule executor'
                    ),
                },
            ],
        })
    })

    it('refuses Nomad placement with a typed persisted failure naming the missing executor', async () => {
        const result = await Effect.runPromise(
            new ScheduleExecutor.live()
                .execute({
                    provider: 'nomad',
                    scheduleId: 'schedule-1',
                    serviceId: 'service-1',
                    runId: 'run-1',
                    clusterId: null,
                    namespace: null,
                    datacenter: 'dc1',
                    jobs: [
                        {
                            name: 'nightly-backup',
                            namespace: null,
                            datacenter: 'dc1',
                            spec: { Type: 'batch' },
                        },
                    ],
                    labels: { 'deployer.schedule_run_id': 'run-1' },
                    timeoutMs: 60_000,
                    ttlMs: 600_000,
                })
                .pipe() as Effect.Effect<never>
        )

        expect(result).toMatchObject({
            exitCode: -1,
            containerId: null,
            error: expect.stringContaining('nomad schedule executor'),
            timedOut: false,
            attempts: 0,
            steps: [
                {
                    name: 'nightly-backup',
                    status: 'failed',
                    error: expect.stringContaining('nomad schedule executor'),
                },
            ],
        })
    })
})
