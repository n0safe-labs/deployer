import { Effect } from 'effect'
import { describe, expect, it, vi } from 'vitest'

import { NodeState } from '../../node/services/node-state/node-state.service'

import {
    RuntimeDomainGateway,
    type RuntimeDomainCall,
    type RuntimeDomainWatchChunk,
    type RuntimeDomainGatewayShape,
    type RuntimeEventPublish,
    type RuntimeJob,
    type RuntimeJobsList,
    type RuntimeLifecycleEvent,
    type RuntimeProcess,
    type RuntimeProcessExec,
    type RuntimeProcessList,
    type RuntimeProcessLogLine,
    type RuntimeProcessTask,
    type RuntimeSchedule,
    type RuntimeScheduleList,
    type RuntimeScheduleRun,
    type RuntimeScheduleRunsList,
} from './runtime-domain-gateway.service'
import {
    RuntimeEventsInvalidArgumentError,
    RuntimeEventsService,
} from './runtime-events.service'
import {
    RuntimeJobsInvalidArgumentError,
    RuntimeJobsService,
} from './runtime-jobs.service'
import {
    RuntimeProcessesInvalidArgumentError,
    RuntimeProcessesService,
} from './runtime-processes.service'
import {
    RuntimeSchedulesInvalidArgumentError,
    RuntimeSchedulesService,
} from './runtime-schedules.service'

const PROCESS_ID = '00000000-0000-4000-8000-000000000401'
const TASK_ID = '00000000-0000-4000-8000-000000000402'
const JOB_ID = '00000000-0000-4000-8000-000000000403'
const SCHEDULE_ID = '00000000-0000-4000-8000-000000000404'
const RUN_ID = '00000000-0000-4000-8000-000000000405'
const IMAGE = `ghcr.io/deployer/tool@sha256:${'a'.repeat(64)}`

const CALL: RuntimeDomainCall = {
    workload: {
        workloadId: 'api:production',
        serviceId: 'api',
        deploymentId: 'dep-1',
        projectId: 'proj-1',
        environment: 'production',
        organizationId: '00000000-0000-4000-8000-000000000001',
        environmentId: '00000000-0000-4000-8000-000000000002',
        node: 'node-a',
        scopes: ['processes.read', 'processes.write', 'processes.exec'],
        expiresAt: 4_102_444_800_000,
    },
    requestId: 'req-1',
    traceparent: null,
}

const PROCESS = { id: PROCESS_ID } as unknown as RuntimeProcess
const PROCESS_LIST = { processes: [PROCESS] } as unknown as RuntimeProcessList
const PROCESS_EXEC = { execId: 'exec-1' } as unknown as RuntimeProcessExec
const PROCESS_TASK = { taskId: TASK_ID } as unknown as RuntimeProcessTask
const JOB = { id: JOB_ID } as unknown as RuntimeJob
const JOBS_LIST = { jobs: [JOB] } as unknown as RuntimeJobsList
const SCHEDULE = { id: SCHEDULE_ID } as unknown as RuntimeSchedule
const SCHEDULE_LIST = {
    schedules: [SCHEDULE],
} as unknown as RuntimeScheduleList
const SCHEDULE_RUN = { id: RUN_ID } as unknown as RuntimeScheduleRun
const SCHEDULE_RUNS = {
    runs: [SCHEDULE_RUN],
} as unknown as RuntimeScheduleRunsList

const PROCESS_LOG_LINE: RuntimeProcessLogLine = {
    id: 'line-1',
    processId: PROCESS_ID,
    at: '2026-01-01T00:00:00.000Z',
    stream: 'stdout',
    level: 'info',
    message: 'hello',
}

const EVENT_PUBLISH = {
    eventId: 'evt-1',
    accepted: true,
    replayed: false,
} as unknown as RuntimeEventPublish

const LIFECYCLE_EVENT: RuntimeLifecycleEvent = {
    eventId: 'evt-1',
    sequence: '42',
    type: 'app.lifecycle.started',
    category: 'lifecycle',
    source: 'publish',
    serviceId: 'api',
    deploymentId: 'dep-1',
    environment: 'production',
    payload: {},
    publishedAt: '2026-01-01T00:00:00.000Z',
}

type GatewayOverrides = Partial<
    Record<keyof RuntimeDomainGatewayShape, unknown>
>

function gatewayWith(overrides: GatewayOverrides): RuntimeDomainGatewayShape {
    return overrides as unknown as RuntimeDomainGatewayShape
}

const run = <A, E>(
    effect: Effect.Effect<A, E, RuntimeDomainGateway | NodeState>,
    gateway: RuntimeDomainGatewayShape
): Promise<A> =>
    Effect.runPromise(
        effect.pipe(
            Effect.provideService(RuntimeDomainGateway, gateway as never),
            Effect.provideService(NodeState, {} as never)
        )
    )

const runFailure = <A, E>(
    effect: Effect.Effect<A, E, RuntimeDomainGateway | NodeState>,
    gateway: RuntimeDomainGatewayShape
): Promise<E> =>
    Effect.runPromise(
        Effect.flip(effect).pipe(
            Effect.provideService(RuntimeDomainGateway, gateway as never),
            Effect.provideService(NodeState, {} as never)
        )
    )

async function* chunksOf<T>(
    values: readonly T[],
    onClose?: () => void
): AsyncGenerator<RuntimeDomainWatchChunk<T>, void, undefined> {
    await Promise.resolve()
    try {
        for (const value of values) {
            yield {
                cursor: 'cursor',
                event: value,
            }
        }
    } finally {
        onClose?.()
    }
}

describe('RuntimeProcessesService', () => {
    const service = new RuntimeProcessesService.live()

    it('delegates list/get and validates process ids', async () => {
        const listProcesses = vi.fn(() => Effect.succeed(PROCESS_LIST))
        const getProcess = vi.fn(() => Effect.succeed(PROCESS))
        const gateway = gatewayWith({ listProcesses, getProcess })

        await expect(run(service.list(CALL), gateway)).resolves.toBe(
            PROCESS_LIST
        )
        await expect(run(service.get(CALL, PROCESS_ID), gateway)).resolves.toBe(
            PROCESS
        )
        expect(getProcess).toHaveBeenCalledWith(CALL, PROCESS_ID)

        const invalid = await runFailure(service.get(CALL, 'nope'), gateway)
        expect(invalid).toBeInstanceOf(RuntimeProcessesInvalidArgumentError)
        expect((invalid as RuntimeProcessesInvalidArgumentError).reason).toBe(
            'invalid_process_id'
        )
        expect(getProcess).toHaveBeenCalledTimes(1)
    })

    it('validates create input and forwards schema defaults', async () => {
        const createProcess = vi.fn(() => Effect.succeed(PROCESS))
        const gateway = gatewayWith({ createProcess })

        const invalid = await runFailure(
            service.create(CALL, {
                image: 'ghcr.io/deployer/tool:latest',
                command: ['true'],
            }),
            gateway
        )
        expect(invalid).toBeInstanceOf(RuntimeProcessesInvalidArgumentError)
        expect((invalid as RuntimeProcessesInvalidArgumentError).reason).toBe(
            'invalid_process_input'
        )
        expect(createProcess).not.toHaveBeenCalled()

        await expect(
            run(
                service.create(CALL, {
                    image: IMAGE,
                    command: ['true'],
                }),
                gateway
            )
        ).resolves.toBe(PROCESS)
        expect(createProcess).toHaveBeenCalledWith(CALL, {
            image: IMAGE,
            command: ['true'],
            ttlSeconds: 3600,
        })
    })

    it('delegates stop/restart and validates exec/task inputs', async () => {
        const stopProcess = vi.fn(() => Effect.succeed(PROCESS))
        const restartProcess = vi.fn(() => Effect.succeed(PROCESS))
        const execProcess = vi.fn(() => Effect.succeed(PROCESS_EXEC))
        const runProcessTask = vi.fn(() => Effect.succeed(PROCESS_TASK))
        const getProcessTask = vi.fn(() => Effect.succeed(PROCESS_TASK))
        const gateway = gatewayWith({
            stopProcess,
            restartProcess,
            execProcess,
            runProcessTask,
            getProcessTask,
        })

        await run(service.stop(CALL, PROCESS_ID), gateway)
        await run(service.restart(CALL, PROCESS_ID), gateway)
        expect(stopProcess).toHaveBeenCalledWith(CALL, PROCESS_ID)
        expect(restartProcess).toHaveBeenCalledWith(CALL, PROCESS_ID)

        await expect(
            run(
                service.exec(CALL, {
                    processId: PROCESS_ID,
                    command: ['id'],
                }),
                gateway
            )
        ).resolves.toBe(PROCESS_EXEC)
        expect(execProcess).toHaveBeenCalledWith(CALL, {
            processId: PROCESS_ID,
            command: ['id'],
            timeoutMs: 10000,
            maxOutputBytes: 65536,
        })
        const invalidExec = await runFailure(
            service.exec(CALL, {
                processId: PROCESS_ID,
                command: ['id'],
                timeoutMs: 50,
            }),
            gateway
        )
        expect(invalidExec).toBeInstanceOf(RuntimeProcessesInvalidArgumentError)
        expect(
            (invalidExec as RuntimeProcessesInvalidArgumentError).reason
        ).toBe('invalid_exec_input')

        await expect(
            run(service.taskRun(CALL, { command: ['id'] }), gateway)
        ).resolves.toBe(PROCESS_TASK)
        expect(runProcessTask).toHaveBeenCalledWith(CALL, {
            command: ['id'],
            timeoutMs: 10000,
            ttlSeconds: 600,
            maxOutputBytes: 65536,
        })
        const invalidTask = await runFailure(
            service.taskRun(CALL, { command: [] }),
            gateway
        )
        expect(
            (invalidTask as RuntimeProcessesInvalidArgumentError).reason
        ).toBe('invalid_task_input')

        await expect(
            run(service.taskGet(CALL, TASK_ID), gateway)
        ).resolves.toBe(PROCESS_TASK)
        const invalidTaskId = await runFailure(
            service.taskGet(CALL, 'nope'),
            gateway
        )
        expect(
            (invalidTaskId as RuntimeProcessesInvalidArgumentError).reason
        ).toBe('invalid_task_id')
    })

    it('validates logs query, relays events and closes the gateway iterator', async () => {
        let closed = false
        const watchProcessLogs = vi.fn(() =>
            Effect.succeed(
                chunksOf([PROCESS_LOG_LINE], () => {
                    closed = true
                })
            )
        )
        const gateway = gatewayWith({ watchProcessLogs })

        const invalid = await runFailure(
            service.logs(CALL, PROCESS_ID, { tail: 501 }),
            gateway
        )
        expect(invalid).toBeInstanceOf(RuntimeProcessesInvalidArgumentError)
        expect((invalid as RuntimeProcessesInvalidArgumentError).reason).toBe(
            'invalid_query'
        )
        expect(watchProcessLogs).not.toHaveBeenCalled()

        const lines = await run(
            service.logs(CALL, PROCESS_ID, { after: 'line-0', tail: 5 }),
            gateway
        )
        expect(watchProcessLogs).toHaveBeenCalledWith(CALL, PROCESS_ID, {
            after: 'line-0',
            tail: 5,
            limit: 100,
        })
        const received: RuntimeProcessLogLine[] = []
        for await (const line of lines) {
            received.push(line)
            break
        }
        expect(received).toEqual([PROCESS_LOG_LINE])
        expect(closed).toBe(true)
    })
})

describe('RuntimeJobsService', () => {
    const service = new RuntimeJobsService.live()

    it('validates and delegates list/get/create/await/cancel', async () => {
        const listJobs = vi.fn(() => Effect.succeed(JOBS_LIST))
        const getJob = vi.fn(() => Effect.succeed(JOB))
        const createJob = vi.fn(() => Effect.succeed(JOB))
        const awaitJob = vi.fn(() => Effect.succeed(JOB))
        const cancelJob = vi.fn(() => Effect.succeed(JOB))
        const gateway = gatewayWith({
            listJobs,
            getJob,
            createJob,
            awaitJob,
            cancelJob,
        })

        await expect(run(service.list(CALL, {}), gateway)).resolves.toBe(
            JOBS_LIST
        )
        expect(listJobs).toHaveBeenCalledWith(CALL, { limit: 50 })
        const invalidQuery = await runFailure(
            service.list(CALL, { limit: 0 }),
            gateway
        )
        expect(invalidQuery).toBeInstanceOf(RuntimeJobsInvalidArgumentError)
        expect((invalidQuery as RuntimeJobsInvalidArgumentError).reason).toBe(
            'invalid_query'
        )

        await expect(run(service.get(CALL, JOB_ID), gateway)).resolves.toBe(JOB)
        const invalidId = await runFailure(service.get(CALL, 'bad'), gateway)
        expect((invalidId as RuntimeJobsInvalidArgumentError).reason).toBe(
            'invalid_job_id'
        )

        const invalidCreate = await runFailure(
            service.create(CALL, { name: 'bad name' }),
            gateway
        )
        expect((invalidCreate as RuntimeJobsInvalidArgumentError).reason).toBe(
            'invalid_create_input'
        )
        await expect(
            run(service.create(CALL, { name: 'job-1' }), gateway)
        ).resolves.toBe(JOB)
        expect(createJob).toHaveBeenCalledWith(CALL, {
            name: 'job-1',
            payload: {},
            maxAttempts: 3,
            timeoutMs: 30000,
            ttlSeconds: 3600,
        })

        await expect(
            run(service.awaitJob(CALL, JOB_ID, {}), gateway)
        ).resolves.toBe(JOB)
        expect(awaitJob).toHaveBeenCalledWith(CALL, JOB_ID, {
            timeoutMs: 5000,
        })
        const invalidAwait = await runFailure(
            service.awaitJob(CALL, JOB_ID, { timeoutMs: 50 }),
            gateway
        )
        expect((invalidAwait as RuntimeJobsInvalidArgumentError).reason).toBe(
            'invalid_await_input'
        )
        const invalidAwaitId = await runFailure(
            service.awaitJob(CALL, 'bad', {}),
            gateway
        )
        expect((invalidAwaitId as RuntimeJobsInvalidArgumentError).reason).toBe(
            'invalid_job_id'
        )

        await expect(run(service.cancel(CALL, JOB_ID), gateway)).resolves.toBe(
            JOB
        )
        expect(cancelJob).toHaveBeenCalledWith(CALL, JOB_ID)
    })
})

describe('RuntimeSchedulesService', () => {
    const service = new RuntimeSchedulesService.live()

    it('validates and delegates schedule CRUD and actions', async () => {
        const listSchedules = vi.fn(() => Effect.succeed(SCHEDULE_LIST))
        const getSchedule = vi.fn(() => Effect.succeed(SCHEDULE))
        const createSchedule = vi.fn(() => Effect.succeed(SCHEDULE))
        const updateSchedule = vi.fn(() => Effect.succeed(SCHEDULE))
        const deleteSchedule = vi.fn(() => Effect.succeed(SCHEDULE))
        const pauseSchedule = vi.fn(() => Effect.succeed(SCHEDULE))
        const resumeSchedule = vi.fn(() => Effect.succeed(SCHEDULE))
        const runNowSchedule = vi.fn(() => Effect.succeed(SCHEDULE_RUN))
        const listScheduleRuns = vi.fn(() => Effect.succeed(SCHEDULE_RUNS))
        const getScheduleRun = vi.fn(() => Effect.succeed(SCHEDULE_RUN))
        const gateway = gatewayWith({
            listSchedules,
            getSchedule,
            createSchedule,
            updateSchedule,
            deleteSchedule,
            pauseSchedule,
            resumeSchedule,
            runNowSchedule,
            listScheduleRuns,
            getScheduleRun,
        })

        await expect(run(service.list(CALL), gateway)).resolves.toBe(
            SCHEDULE_LIST
        )
        await expect(
            run(service.get(CALL, SCHEDULE_ID), gateway)
        ).resolves.toBe(SCHEDULE)
        const invalidId = await runFailure(service.get(CALL, 'bad'), gateway)
        expect((invalidId as RuntimeSchedulesInvalidArgumentError).reason).toBe(
            'invalid_schedule_id'
        )

        const invalidCreate = await runFailure(
            service.create(CALL, {
                name: 'nightly',
                kind: 'cron',
                expression: '0 0 * * *',
                placement: 'unknown',
            }),
            gateway
        )
        expect(
            (invalidCreate as RuntimeSchedulesInvalidArgumentError).reason
        ).toBe('invalid_create_input')
        await expect(
            run(
                service.create(CALL, {
                    name: 'nightly',
                    kind: 'cron',
                    expression: '0 0 * * *',
                }),
                gateway
            )
        ).resolves.toBe(SCHEDULE)
        expect(createSchedule).toHaveBeenCalledWith(CALL, {
            name: 'nightly',
            kind: 'cron',
            expression: '0 0 * * *',
            overlap: 'skip',
            command: [],
            placement: 'docker',
        })

        const invalidUpdate = await runFailure(
            service.update(CALL, SCHEDULE_ID, { extra: true }),
            gateway
        )
        expect(
            (invalidUpdate as RuntimeSchedulesInvalidArgumentError).reason
        ).toBe('invalid_update_input')
        await expect(
            run(
                service.update(CALL, SCHEDULE_ID, {
                    expression: '0 1 * * *',
                    rowVersion: 2,
                }),
                gateway
            )
        ).resolves.toBe(SCHEDULE)
        expect(updateSchedule).toHaveBeenCalledWith(CALL, SCHEDULE_ID, {
            expression: '0 1 * * *',
            rowVersion: 2,
        })

        await expect(
            run(service.delete(CALL, SCHEDULE_ID), gateway)
        ).resolves.toBe(SCHEDULE)
        expect(deleteSchedule).toHaveBeenCalledWith(CALL, SCHEDULE_ID)

        const invalidAction = await runFailure(
            service.pause(CALL, SCHEDULE_ID, { rowVersion: 0 }),
            gateway
        )
        expect(
            (invalidAction as RuntimeSchedulesInvalidArgumentError).reason
        ).toBe('invalid_action_input')
        await expect(
            run(service.pause(CALL, SCHEDULE_ID, {}), gateway)
        ).resolves.toBe(SCHEDULE)
        expect(pauseSchedule).toHaveBeenCalledWith(CALL, SCHEDULE_ID, {})
        await expect(
            run(service.resume(CALL, SCHEDULE_ID, { rowVersion: 3 }), gateway)
        ).resolves.toBe(SCHEDULE)
        expect(resumeSchedule).toHaveBeenCalledWith(CALL, SCHEDULE_ID, {
            rowVersion: 3,
        })
        await expect(
            run(service.runNow(CALL, SCHEDULE_ID, {}), gateway)
        ).resolves.toBe(SCHEDULE_RUN)
        expect(runNowSchedule).toHaveBeenCalledWith(CALL, SCHEDULE_ID, {})

        const invalidQuery = await runFailure(
            service.runs(CALL, SCHEDULE_ID, { limit: 999 }),
            gateway
        )
        expect(
            (invalidQuery as RuntimeSchedulesInvalidArgumentError).reason
        ).toBe('invalid_query')
        await expect(
            run(service.runs(CALL, SCHEDULE_ID, {}), gateway)
        ).resolves.toBe(SCHEDULE_RUNS)
        expect(listScheduleRuns).toHaveBeenCalledWith(CALL, SCHEDULE_ID, {
            limit: 50,
        })

        await expect(
            run(service.getRun(CALL, SCHEDULE_ID, RUN_ID), gateway)
        ).resolves.toBe(SCHEDULE_RUN)
        expect(getScheduleRun).toHaveBeenCalledWith(CALL, SCHEDULE_ID, RUN_ID)
        const invalidRun = await runFailure(
            service.getRun(CALL, SCHEDULE_ID, 'bad'),
            gateway
        )
        expect(
            (invalidRun as RuntimeSchedulesInvalidArgumentError).reason
        ).toBe('invalid_run_params')
    })
})

describe('RuntimeEventsService', () => {
    const service = new RuntimeEventsService.live()

    it('validates and delegates publish', async () => {
        const publishEvent = vi.fn(() => Effect.succeed(EVENT_PUBLISH))
        const gateway = gatewayWith({ publishEvent })

        const invalid = await runFailure(
            service.publish(CALL, { eventId: 'evt-1', type: 'not-dotted' }),
            gateway
        )
        expect(invalid).toBeInstanceOf(RuntimeEventsInvalidArgumentError)
        expect((invalid as RuntimeEventsInvalidArgumentError).reason).toBe(
            'invalid_publish_input'
        )
        expect(publishEvent).not.toHaveBeenCalled()

        await expect(
            run(
                service.publish(CALL, {
                    eventId: 'evt-1',
                    type: 'app.deploy.started',
                }),
                gateway
            )
        ).resolves.toBe(EVENT_PUBLISH)
        expect(publishEvent).toHaveBeenCalledWith(CALL, {
            eventId: 'evt-1',
            type: 'app.deploy.started',
            category: 'custom',
            payload: {},
        })
    })

    it('validates lifecycle query, relays events and closes the iterator', async () => {
        let closed = false
        const watchLifecycleEvents = vi.fn(() =>
            Effect.succeed(
                chunksOf([LIFECYCLE_EVENT], () => {
                    closed = true
                })
            )
        )
        const gateway = gatewayWith({ watchLifecycleEvents })

        const invalid = await runFailure(
            service.lifecycle(CALL, { tail: 999 }),
            gateway
        )
        expect(invalid).toBeInstanceOf(RuntimeEventsInvalidArgumentError)
        expect((invalid as RuntimeEventsInvalidArgumentError).reason).toBe(
            'invalid_query'
        )
        expect(watchLifecycleEvents).not.toHaveBeenCalled()

        const events = await run(
            service.lifecycle(CALL, {
                after: 'evt_0',
                tail: 10,
                category: 'lifecycle',
            }),
            gateway
        )
        expect(watchLifecycleEvents).toHaveBeenCalledWith(CALL, {
            after: 'evt_0',
            tail: 10,
            category: 'lifecycle',
        })
        const received: RuntimeLifecycleEvent[] = []
        for await (const event of events) {
            received.push(event)
            break
        }
        expect(received).toEqual([LIFECYCLE_EVENT])
        expect(closed).toBe(true)
    })
})
