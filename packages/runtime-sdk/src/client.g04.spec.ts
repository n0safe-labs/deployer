import { afterEach, describe, expect, it } from 'vitest'

import { RuntimeClient } from './client'
import { RuntimeHttpError, RuntimeProtocolError } from './errors'
import { FakeRuntimeAgent } from './testing/fake-agent'
import { unixSocketFetch } from './transport/unix-fetch'

const TOKEN = 'tok_app_full'
const PROCESS_ID = '00000000-0000-4000-8000-0000000000f1'
const TASK_ID = '00000000-0000-4000-8000-0000000000f2'
const JOB_ID = '00000000-0000-4000-8000-0000000000f3'
const QUEUED_JOB_ID = '00000000-0000-4000-8000-0000000000f7'
const SCHEDULE_ID = '00000000-0000-4000-8000-0000000000f4'
const SCHEDULE_RUN_ID = '00000000-0000-4000-8000-0000000000f5'
const DELETABLE_SCHEDULE_ID = '00000000-0000-4000-8000-0000000000f8'
const IMAGE = `ghcr.io/deployer/sample@sha256:${'a'.repeat(64)}`

const agents: FakeRuntimeAgent[] = []
const clients: RuntimeClient[] = []

afterEach(async () => {
    await Promise.all(clients.map((client) => client.close()))
    clients.length = 0
    await Promise.all(agents.map((agent) => agent.close()))
    agents.length = 0
})

async function startAgent(
    options: Parameters<typeof FakeRuntimeAgent.start>[0] = {}
): Promise<FakeRuntimeAgent> {
    const agent = await FakeRuntimeAgent.start(options)
    agents.push(agent)
    return agent
}

function makeClient(
    agent: FakeRuntimeAgent,
    options: Partial<ConstructorParameters<typeof RuntimeClient>[0]> = {}
): RuntimeClient {
    const client = new RuntimeClient({
        socketPath: agent.socketPath,
        token: TOKEN,
        ...options,
    })
    clients.push(client)
    return client
}

async function collect<T>(iterable: AsyncIterable<T>): Promise<T[]> {
    const result: T[] = []
    for await (const item of iterable) result.push(item)
    return result
}

function makeClientWithTestCase(
    agent: FakeRuntimeAgent,
    testCase: string
): { readonly client: RuntimeClient; readonly close: () => void } {
    const transport = unixSocketFetch({ socketPath: agent.socketPath })
    const client = new RuntimeClient({
        socketPath: agent.socketPath,
        token: TOKEN,
        fetch: (url, init) => {
            const headers = new Headers(init.headers)
            headers.set('x-deployer-test-case', testCase)
            return transport(url, { ...init, headers })
        },
    })
    clients.push(client)
    return {
        client,
        close: () => {
            transport.close()
        },
    }
}

function reasonOf(error: unknown): unknown {
    return typeof error === 'object' && error !== null
        ? (error as { readonly body?: { readonly reason?: unknown } }).body
              ?.reason
        : undefined
}

describe('G04 runtime SDK surface', () => {
    it('manages processes, exec, tasks and resumes process log streams', async () => {
        const agent = await startAgent()
        const client = makeClient(agent)

        const listed = await client.processes.list()
        expect(listed).toMatchObject({
            serviceId: 'svc_conformance',
            deploymentId: 'dep_conformance',
            environment: 'test',
            quota: {
                maxChildren: 8,
                createRateLimitPerMinute: 10,
                killSwitch: false,
                execEnabled: true,
                execRequiresApproval: false,
            },
        })
        expect(listed.processes.map((process) => process.id)).toEqual([
            PROCESS_ID,
        ])

        const fetched = await client.processes.get(PROCESS_ID)
        expect(fetched).toMatchObject({
            id: PROCESS_ID,
            name: 'web',
            status: 'running',
            imageDigest: `sha256:${'a'.repeat(64)}`,
        })

        const createInput = {
            name: 'child-a',
            image: IMAGE,
            command: ['node', 'worker.js'],
            ttlSeconds: 600,
        }
        const created = await client.processes.create(createInput, {
            idempotencyKey: 'idem-proc-create',
        })
        expect(created).toMatchObject({
            name: 'child-a',
            image: IMAGE,
            command: ['node', 'worker.js'],
            status: 'running',
            ownershipLabels: {
                'deployer.managed-by': 'runtime',
            },
        })
        const createRequest = agent.requests
            .filter(
                (request) =>
                    request.method === 'POST' &&
                    request.url === '/api/v1/processes'
            )
            .at(-1)
        expect(createRequest?.headers['idempotency-key']).toBe(
            'idem-proc-create'
        )
        const replayed = await client.processes.create(createInput, {
            idempotencyKey: 'idem-proc-create',
        })
        expect(replayed.id).toBe(created.id)
        const conflict = await client.processes
            .create(
                { ...createInput, name: 'child-b' },
                { idempotencyKey: 'idem-proc-create' }
            )
            .catch((reason: unknown) => reason)
        expect(conflict).toBeInstanceOf(RuntimeHttpError)
        if (conflict instanceof RuntimeHttpError) {
            expect(conflict.status).toBe(409)
            expect(conflict.code).toBe('CONFLICT')
            expect(reasonOf(conflict)).toBe('idempotency_conflict')
        }

        const stopped = await client.processes.stop(created.id)
        expect(stopped).toMatchObject({
            id: created.id,
            status: 'stopped',
            exitCode: 0,
            stoppedAt: '2026-01-02T00:00:00.000Z',
        })
        const restarted = await client.processes.restart(created.id)
        expect(restarted).toMatchObject({
            id: created.id,
            status: 'running',
            exitCode: null,
            stoppedAt: null,
        })

        const exec = await client.processes.exec(
            { processId: PROCESS_ID, command: ['node', '-v'] },
            { idempotencyKey: 'idem-proc-exec' }
        )
        expect(exec).toMatchObject({
            processId: PROCESS_ID,
            exitCode: 0,
            output: 'conformance exec output\n',
            outputTruncated: false,
            timedOut: false,
            auditId: 'audit_exec_conformance',
        })
        const execRequest = agent.requests
            .filter((request) => request.url === '/api/v1/processes/exec')
            .at(-1)
        expect(execRequest?.headers['idempotency-key']).toBe('idem-proc-exec')

        const task = await client.processes.tasks.run(
            { command: ['echo', 'hello'], ttlSeconds: 60 },
            { idempotencyKey: 'idem-task-run' }
        )
        expect(task).toMatchObject({
            serviceId: 'svc_conformance',
            status: 'succeeded',
            exitCode: 0,
            output: 'conformance task output\n',
            timeoutMs: 10000,
            ttlSeconds: 60,
            maxOutputBytes: 65536,
        })
        await expect(
            client.processes.tasks.get(task.taskId)
        ).resolves.toMatchObject({ taskId: task.taskId, status: 'succeeded' })
        await expect(
            client.processes.tasks.get(TASK_ID)
        ).resolves.toMatchObject({ taskId: TASK_ID, status: 'succeeded' })

        const lines = await collect(client.processes.logs(PROCESS_ID))
        expect(lines.map((line) => line.id)).toEqual([
            'plog_1',
            'plog_2',
            'plog_3',
            'plog_4',
        ])
        const resumed = await collect(
            client.processes.logs(PROCESS_ID, { after: 'plog_2' })
        )
        expect(resumed.map((line) => line.id)).toEqual(['plog_3', 'plog_4'])
        expect(resumed[0]).toMatchObject({
            processId: PROCESS_ID,
            level: 'warn',
            stream: 'stderr',
        })
        const logsRequest = agent.requests
            .filter((request) =>
                request.url.startsWith(`/api/v1/processes/${PROCESS_ID}/logs`)
            )
            .at(-1)
        expect(logsRequest?.url).toContain('after=plog_2')

        const tailed = await collect(
            client.processes.logs(PROCESS_ID, { tail: 2, limit: 1 })
        )
        expect(tailed.map((line) => line.id)).toEqual(['plog_3'])
        const headerResumed = await collect(
            client.processes.logs(PROCESS_ID, undefined, {
                lastEventId: 'plog_2',
            })
        )
        expect(headerResumed.map((line) => line.id)).toEqual([
            'plog_3',
            'plog_4',
        ])
    }, 30_000)

    it('enqueues, reads, awaits and cancels jobs', async () => {
        const agent = await startAgent()
        const client = makeClient(agent)

        const listed = await client.jobs.list()
        expect(listed).toMatchObject({
            serviceId: 'svc_conformance',
            truncated: false,
        })
        expect(listed.jobs.map((job) => job.id)).toEqual(
            expect.arrayContaining([JOB_ID, QUEUED_JOB_ID])
        )
        const queuedOnly = await client.jobs.list({ status: 'queued' })
        expect(queuedOnly.jobs.map((job) => job.id)).toEqual([QUEUED_JOB_ID])

        const fetched = await client.jobs.get(JOB_ID)
        expect(fetched).toMatchObject({
            id: JOB_ID,
            name: 'conformance-job',
            status: 'completed',
            result: { ok: true },
        })

        const created = await client.jobs.create(
            {
                name: 'send-email',
                payload: { to: 'a@b.test' },
                maxAttempts: 2,
                ttlSeconds: 300,
            },
            { idempotencyKey: 'idem-job-create' }
        )
        expect(created).toMatchObject({
            name: 'send-email',
            status: 'queued',
            payload: { to: 'a@b.test' },
            attempts: 0,
            maxAttempts: 2,
            timeoutMs: 30000,
            ttlSeconds: 300,
        })
        const createRequest = agent.requests
            .filter((request) => request.url === '/api/v1/jobs')
            .at(-1)
        expect(createRequest?.headers['idempotency-key']).toBe(
            'idem-job-create'
        )

        const awaited = await client.jobs.await(JOB_ID, { timeoutMs: 100 })
        expect(awaited).toMatchObject({
            id: JOB_ID,
            status: 'completed',
            result: { ok: true },
        })
        await expect(client.jobs.await(JOB_ID)).resolves.toMatchObject({
            id: JOB_ID,
            status: 'completed',
        })

        const cancelled = await client.jobs.cancel(created.id, {
            idempotencyKey: 'idem-job-cancel',
        })
        expect(cancelled).toMatchObject({
            id: created.id,
            status: 'cancelled',
            cancelledAt: '2026-01-02T00:00:00.000Z',
        })
        const cancelRequest = agent.requests
            .filter(
                (request) =>
                    request.method === 'DELETE' &&
                    request.url === `/api/v1/jobs/${created.id}`
            )
            .at(-1)
        expect(cancelRequest?.headers['idempotency-key']).toBe(
            'idem-job-cancel'
        )

        const notCancellable = await client.jobs
            .cancel(JOB_ID)
            .catch((reason: unknown) => reason)
        expect(notCancellable).toBeInstanceOf(RuntimeHttpError)
        if (notCancellable instanceof RuntimeHttpError) {
            expect(notCancellable.status).toBe(409)
            expect(notCancellable.code).toBe('CONFLICT')
            expect(reasonOf(notCancellable)).toBe('job_not_cancellable')
        }
    })

    it('manages schedules, actions, runs and deletes', async () => {
        const agent = await startAgent()
        const client = makeClient(agent)

        const listed = await client.schedules.list()
        expect(listed.schedules.map((schedule) => schedule.id)).toEqual([
            SCHEDULE_ID,
            DELETABLE_SCHEDULE_ID,
        ])
        const fetched = await client.schedules.get(SCHEDULE_ID)
        expect(fetched).toMatchObject({
            id: SCHEDULE_ID,
            name: 'conformance-nightly',
            kind: 'cron',
            expression: '0 2 * * *',
            rowVersion: 1,
            runCount: 1,
        })

        const created = await client.schedules.create(
            {
                name: 'vector-every-5m',
                kind: 'interval',
                expression: '300',
                timezone: 'UTC',
                description: 'vector schedule',
                overlap: 'replace',
                command: ['node', 'job.js'],
                placement: 'docker',
            },
            { idempotencyKey: 'idem-schedule-create' }
        )
        expect(created).toMatchObject({
            name: 'vector-every-5m',
            kind: 'interval',
            expression: '300',
            overlap: 'replace',
            enabled: true,
            rowVersion: 1,
            runCount: 0,
        })
        const createRequest = agent.requests
            .filter((request) => request.url === '/api/v1/schedules')
            .at(-1)
        expect(createRequest?.headers['idempotency-key']).toBe(
            'idem-schedule-create'
        )

        const updated = await client.schedules.update(SCHEDULE_ID, {
            description: 'updated conformance schedule',
        })
        expect(updated).toMatchObject({
            id: SCHEDULE_ID,
            description: 'updated conformance schedule',
            rowVersion: 2,
        })
        const paused = await client.schedules.pause(SCHEDULE_ID)
        expect(paused).toMatchObject({
            enabled: false,
            pausedAt: '2026-01-02T00:00:00.000Z',
        })
        const resumed = await client.schedules.resume(SCHEDULE_ID, {
            rowVersion: paused.rowVersion,
        })
        expect(resumed).toMatchObject({ enabled: true, pausedAt: null })

        const run = await client.schedules.runNow(SCHEDULE_ID)
        expect(run).toMatchObject({
            scheduleId: SCHEDULE_ID,
            trigger: 'manual',
            actorType: 'workload',
            actorId: 'wl_conformance',
            status: 'enqueued',
        })

        const runs = await client.schedules.runs(SCHEDULE_ID, { limit: 10 })
        expect(runs.truncated).toBe(false)
        expect(runs.runs.map((entry) => entry.id)).toEqual(
            expect.arrayContaining([SCHEDULE_RUN_ID, run.id])
        )
        await expect(
            client.schedules.getRun(SCHEDULE_ID, SCHEDULE_RUN_ID)
        ).resolves.toMatchObject({
            id: SCHEDULE_RUN_ID,
            status: 'succeeded',
            actorType: 'scheduler',
        })

        await expect(
            client.schedules.delete(DELETABLE_SCHEDULE_ID, {
                idempotencyKey: 'idem-schedule-delete',
            })
        ).resolves.toMatchObject({
            id: DELETABLE_SCHEDULE_ID,
            name: 'conformance-deletable',
        })
        const deleteRequest = agent.requests
            .filter(
                (request) =>
                    request.method === 'DELETE' &&
                    request.url === `/api/v1/schedules/${DELETABLE_SCHEDULE_ID}`
            )
            .at(-1)
        expect(deleteRequest?.headers['idempotency-key']).toBe(
            'idem-schedule-delete'
        )
    })

    it('publishes events idempotently and streams lifecycle events with resume and filters', async () => {
        const agent = await startAgent()
        const client = makeClient(agent)

        const published = await client.events.publish(
            {
                eventId: 'evt_vector_publish_1',
                type: 'app.deploy.completed',
                category: 'lifecycle',
                payload: { release: '2026.12.15' },
                occurredAt: '2026-01-02T00:00:00.000Z',
            },
            { idempotencyKey: 'idem-event-publish' }
        )
        expect(published).toEqual({
            eventId: 'evt_vector_publish_1',
            type: 'app.deploy.completed',
            category: 'lifecycle',
            accepted: true,
            replayed: false,
            publishedAt: '2026-01-02T00:00:00.000Z',
        })
        const publishRequest = agent.requests
            .filter((request) => request.url === '/api/v1/events')
            .at(-1)
        expect(publishRequest?.headers['idempotency-key']).toBe(
            'idem-event-publish'
        )
        const replayed = await client.events.publish({
            eventId: 'evt_vector_publish_1',
            type: 'app.deploy.completed',
            category: 'lifecycle',
            payload: { release: '2026.12.15' },
            occurredAt: '2026-01-02T00:00:00.000Z',
        })
        expect(replayed).toMatchObject({
            eventId: 'evt_vector_publish_1',
            accepted: true,
            replayed: true,
        })

        const cursors: string[] = []
        const lifecycle = await collect(
            client.events.lifecycle(undefined, {
                onEventId: (id) => cursors.push(id),
            })
        )
        expect(lifecycle.map((event) => event.eventId)).toEqual([
            'evt_seed_1',
            'evt_seed_2',
            'evt_vector_publish_1',
        ])
        expect(cursors[0]).toMatch(/^evt_/u)
        const resumed = await collect(
            client.events.lifecycle({ after: cursors[0] })
        )
        expect(resumed.map((event) => event.eventId)).toEqual([
            'evt_seed_2',
            'evt_vector_publish_1',
        ])
        const jobEvents = await collect(
            client.events.lifecycle({ category: 'job' })
        )
        expect(jobEvents.map((event) => event.eventId)).toEqual(['evt_seed_2'])
        const lifecycleRequest = agent.requests
            .filter((request) =>
                request.url.startsWith('/api/v1/events/lifecycle')
            )
            .at(-1)
        expect(lifecycleRequest?.url).toContain('category=job')

        const conflict = await client.events
            .publish({
                eventId: 'evt_seed_1',
                type: 'app.deploy.changed',
                category: 'lifecycle',
                payload: { phase: 'changed' },
            })
            .catch((reason: unknown) => reason)
        expect(conflict).toBeInstanceOf(RuntimeHttpError)
        if (conflict instanceof RuntimeHttpError) {
            expect(conflict.status).toBe(409)
            expect(conflict.code).toBe('CONFLICT')
            expect(reasonOf(conflict)).toBe('event_conflict')
        }
    })

    it('maps typed 400/404/409/412/413/429/503 errors', async () => {
        const agent = await startAgent()
        const client = makeClient(agent)

        for (const [call, status, code, reason] of [
            [
                () =>
                    client.processes.get(
                        '00000000-0000-4000-8000-0000000000ff'
                    ),
                404,
                'NOT_FOUND',
                'process_not_found',
            ],
            [
                () => client.jobs.get('00000000-0000-4000-8000-0000000000ff'),
                404,
                'NOT_FOUND',
                'job_not_found',
            ],
            [
                () =>
                    client.schedules.get(
                        '00000000-0000-4000-8000-0000000000ff'
                    ),
                404,
                'NOT_FOUND',
                'schedule_not_found',
            ],
            [
                () =>
                    client.processes.create({
                        name: 'bad-image',
                        image: 'ghcr.io/deployer/sample:latest',
                        command: ['node', 'worker.js'],
                    }),
                400,
                'INVALID_ARGUMENT',
                'invalid_process_input',
            ],
            [
                () =>
                    client.schedules.create({
                        name: 'k8s-schedule',
                        kind: 'cron',
                        expression: '0 1 * * *',
                        placement: 'kubernetes',
                    }),
                412,
                'FAILED_PRECONDITION',
                'placement_unsupported',
            ],
            [
                () =>
                    client.schedules.update(SCHEDULE_ID, {
                        description: 'conflict',
                        rowVersion: 999,
                    }),
                409,
                'CONFLICT',
                'row_version_conflict',
            ],
            [
                () =>
                    client.events.publish({
                        eventId: 'evt_too_large',
                        type: 'app.deploy.completed',
                        payload: { blob: 'x'.repeat(17_000) },
                    }),
                413,
                'RESOURCE_EXHAUSTED',
                'payload_too_large',
            ],
            [
                () =>
                    client.jobs.create({
                        name: 'too-big-job',
                        payload: { blob: 'x'.repeat(70_000) },
                    }),
                413,
                'RESOURCE_EXHAUSTED',
                'payload_too_large',
            ],
        ] as const) {
            const error = await (call as () => Promise<unknown>)().catch(
                (reason: unknown) => reason
            )
            expect(error).toBeInstanceOf(RuntimeHttpError)
            if (error instanceof RuntimeHttpError) {
                expect(error.status).toBe(status)
                expect(error.code).toBe(code)
                expect(reasonOf(error)).toBe(reason)
            }
        }

        const missingLogs = await collect(
            client.processes.logs('00000000-0000-4000-8000-0000000000ff')
        ).catch((reason: unknown) => reason)
        expect(missingLogs).toBeInstanceOf(RuntimeHttpError)
        if (missingLogs instanceof RuntimeHttpError) {
            expect(missingLogs.status).toBe(404)
            expect(missingLogs.code).toBe('NOT_FOUND')
            expect(reasonOf(missingLogs)).toBe('process_not_found')
        }

        const cosign = makeClientWithTestCase(agent, 'cosign-unavailable')
        try {
            const error = await cosign.client.processes
                .create({
                    name: 'vector-child',
                    image: IMAGE,
                    command: ['node', 'worker.js'],
                    ttlSeconds: 600,
                })
                .catch((reason: unknown) => reason)
            expect(error).toBeInstanceOf(RuntimeHttpError)
            if (error instanceof RuntimeHttpError) {
                expect(error.status).toBe(412)
                expect(error.code).toBe('FAILED_PRECONDITION')
                expect(reasonOf(error)).toBe('cosign_enforce_unavailable')
            }
        } finally {
            cosign.close()
        }

        const approval = makeClientWithTestCase(agent, 'approval')
        try {
            const error = await approval.client.processes
                .exec({ processId: PROCESS_ID, command: ['id'] })
                .catch((reason: unknown) => reason)
            expect(error).toBeInstanceOf(RuntimeHttpError)
            if (error instanceof RuntimeHttpError) {
                expect(error.status).toBe(412)
                expect(error.code).toBe('FAILED_PRECONDITION')
                expect(reasonOf(error)).toBe('exec_approval_required')
            }
        } finally {
            approval.close()
        }

        const quota = makeClientWithTestCase(agent, 'quota')
        try {
            const error = await quota.client.processes
                .create({
                    name: 'vector-child',
                    image: IMAGE,
                    command: ['node', 'worker.js'],
                })
                .catch((reason: unknown) => reason)
            expect(error).toBeInstanceOf(RuntimeHttpError)
            if (error instanceof RuntimeHttpError) {
                expect(error.status).toBe(429)
                expect(error.code).toBe('RESOURCE_EXHAUSTED')
                expect(error.retryable).toBe(true)
                expect(error.retryAfterMs).toBe(1000)
                expect(reasonOf(error)).toBe('quota_exceeded')
            }
        } finally {
            quota.close()
        }

        const engine = makeClientWithTestCase(agent, 'engine')
        try {
            const error = await engine.client.jobs
                .create({ name: 'worker' })
                .catch((reason: unknown) => reason)
            expect(error).toBeInstanceOf(RuntimeHttpError)
            if (error instanceof RuntimeHttpError) {
                expect(error.status).toBe(503)
                expect(error.code).toBe('UNAVAILABLE')
                expect(error.retryable).toBe(true)
                expect(reasonOf(error)).toBe('engine_unavailable')
            }
        } finally {
            engine.close()
        }
    })

    it('serves process policy get/update, start and signal with idempotency and typed refusals', async () => {
        const agent = await startAgent()
        const client = makeClient(agent)

        const policy = await client.processes.policy.get()
        expect(policy).toMatchObject({
            maxChildren: 8,
            createRateLimitPerMinute: 10,
            killSwitch: false,
            execEnabled: true,
            execRequiresApproval: false,
            runAsUid: 1000,
            runAsGid: 1000,
            privileged: false,
            capabilitiesDrop: ['ALL'],
            capabilitiesAdd: [],
            readonlyRootfs: true,
            noNewPrivileges: true,
            seccompProfile: 'RuntimeDefault',
            revision: 1,
        })
        expect(
            agent.requests.some(
                (request) =>
                    request.method === 'GET' &&
                    request.url === '/api/v1/processes/policy'
            )
        ).toBe(true)

        const updated = await client.processes.policy.update(
            { maxChildren: 6 },
            { idempotencyKey: 'idem-policy-update' }
        )
        expect(updated).toMatchObject({ maxChildren: 6, revision: 2 })
        const replayed = await client.processes.policy.update(
            { maxChildren: 6 },
            { idempotencyKey: 'idem-policy-update' }
        )
        expect(replayed.revision).toBe(2)
        const conflict = await client.processes.policy
            .update(
                { maxChildren: 5 },
                { idempotencyKey: 'idem-policy-update' }
            )
            .catch((reason: unknown) => reason)
        expect(conflict).toBeInstanceOf(RuntimeHttpError)
        if (conflict instanceof RuntimeHttpError) {
            expect(conflict.status).toBe(409)
            expect(reasonOf(conflict)).toBe('idempotency_conflict')
        }
        const weakening = await client.processes.policy
            .update({ privileged: true })
            .catch((reason: unknown) => reason)
        expect(weakening).toBeInstanceOf(RuntimeHttpError)
        if (weakening instanceof RuntimeHttpError) {
            expect(weakening.status).toBe(412)
            expect(weakening.code).toBe('FAILED_PRECONDITION')
            expect(reasonOf(weakening)).toBe(
                'hardening_policy_weakening_forbidden'
            )
        }
        const dropRequired = await client.processes.policy
            .update({ capabilitiesDrop: ['NET_RAW'] })
            .catch((reason: unknown) => reason)
        expect(dropRequired).toBeInstanceOf(RuntimeHttpError)
        if (dropRequired instanceof RuntimeHttpError) {
            expect(dropRequired.status).toBe(412)
            expect(reasonOf(dropRequired)).toBe('capabilities_drop_required')
        }
        const revisionConflict = await client.processes.policy
            .update({ maxChildren: 4, revision: 1 })
            .catch((reason: unknown) => reason)
        expect(revisionConflict).toBeInstanceOf(RuntimeHttpError)
        if (revisionConflict instanceof RuntimeHttpError) {
            expect(revisionConflict.status).toBe(409)
            expect(reasonOf(revisionConflict)).toBe('row_version_conflict')
        }

        await expect(client.processes.get(PROCESS_ID)).resolves.toMatchObject({
            id: PROCESS_ID,
        })

        const stopped = await client.processes.stop(PROCESS_ID)
        expect(stopped.status).toBe('stopped')
        const started = await client.processes.start(PROCESS_ID, {
            idempotencyKey: 'idem-process-start',
        })
        expect(started).toMatchObject({
            id: PROCESS_ID,
            status: 'running',
            stoppedAt: null,
        })
        const replayStarted = await client.processes.start(PROCESS_ID, {
            idempotencyKey: 'idem-process-start',
        })
        expect(replayStarted.id).toBe(PROCESS_ID)

        const signaled = await client.processes.signal(PROCESS_ID, 'SIGTERM', {
            idempotencyKey: 'idem-process-signal',
        })
        expect(signaled).toMatchObject({
            id: PROCESS_ID,
            status: 'running',
        })
        const signalConflict = await client.processes
            .signal(
                PROCESS_ID,
                { signal: 'SIGKILL' },
                { idempotencyKey: 'idem-process-signal' }
            )
            .catch((reason: unknown) => reason)
        expect(signalConflict).toBeInstanceOf(RuntimeHttpError)
        if (signalConflict instanceof RuntimeHttpError) {
            expect(signalConflict.status).toBe(409)
            expect(reasonOf(signalConflict)).toBe('idempotency_conflict')
        }

        const unsupported = makeClientWithTestCase(agent, 'signal-unsupported')
        try {
            const refused = await unsupported.client.processes
                .signal(PROCESS_ID, 'SIGHUP')
                .catch((reason: unknown) => reason)
            expect(refused).toBeInstanceOf(RuntimeHttpError)
            if (refused instanceof RuntimeHttpError) {
                expect(refused.status).toBe(412)
                expect(reasonOf(refused)).toBe('signal_unsupported')
            }
        } finally {
            unsupported.close()
        }

        await client.processes.stop(PROCESS_ID)
        const notRunning = await client.processes
            .signal(PROCESS_ID, 'SIGTERM')
            .catch((reason: unknown) => reason)
        expect(notRunning).toBeInstanceOf(RuntimeHttpError)
        if (notRunning instanceof RuntimeHttpError) {
            expect(notRunning.status).toBe(412)
            expect(reasonOf(notRunning)).toBe('process_not_running')
        }
    })

    it('enforces scopes, feature refusals and local feature gating', async () => {
        const agent = await startAgent()
        const limited = makeClient(agent, { token: 'test-token' })
        for (const call of [
            () => limited.processes.list(),
            () => limited.jobs.list(),
            () => limited.schedules.list(),
            () =>
                limited.events.publish({
                    eventId: 'evt_denied',
                    type: 'app.denied.event',
                }),
        ]) {
            const error = await call().catch((reason: unknown) => reason)
            expect(error).toBeInstanceOf(RuntimeHttpError)
            if (error instanceof RuntimeHttpError) {
                expect(error.status).toBe(403)
                expect(error.code).toBe('PERMISSION_DENIED')
            }
        }
        const streamError = await collect(
            limited.processes.logs(PROCESS_ID)
        ).catch((reason: unknown) => reason)
        expect(streamError).toBeInstanceOf(RuntimeHttpError)
        if (streamError instanceof RuntimeHttpError) {
            expect(streamError.status).toBe(403)
            expect(streamError.code).toBe('PERMISSION_DENIED')
        }

        const rejected = await startAgent({
            rejectFeatures: ['processes', 'jobs', 'schedules', 'events'],
        })
        const rejectedClient = makeClient(rejected)
        for (const call of [
            () => rejectedClient.processes.list(),
            () => rejectedClient.jobs.list(),
            () => rejectedClient.schedules.list(),
            () =>
                rejectedClient.events.publish({
                    eventId: 'evt_rejected',
                    type: 'app.rejected.event',
                }),
        ]) {
            const error = await call().catch((reason: unknown) => reason)
            expect(error).toBeInstanceOf(RuntimeProtocolError)
            if (error instanceof RuntimeProtocolError) {
                expect(error.reason).toBe('feature-unsupported')
            }
        }

        const gated = await startAgent({ features: ['identity'] })
        const gatedClient = makeClient(gated)
        for (const call of [
            () => gatedClient.processes.list(),
            () => gatedClient.jobs.list(),
            () => gatedClient.schedules.list(),
            () =>
                gatedClient.events.publish({
                    eventId: 'evt_gated',
                    type: 'app.gated.event',
                }),
        ]) {
            const error = await call().catch((reason: unknown) => reason)
            expect(error).toBeInstanceOf(RuntimeProtocolError)
            if (error instanceof RuntimeProtocolError) {
                expect(error.reason).toBe('feature-unsupported')
                expect(error.supportedFeatures).toEqual(['identity'])
            }
        }
        const streamGated = await collect(
            gatedClient.processes.logs(PROCESS_ID)
        ).catch((reason: unknown) => reason)
        expect(streamGated).toBeInstanceOf(RuntimeProtocolError)
        expect(
            gated.requests.every((request) => request.url === '/api/v1/meta')
        ).toBe(true)
    })
})
