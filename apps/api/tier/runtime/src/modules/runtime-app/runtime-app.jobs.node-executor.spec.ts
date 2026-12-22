import { describe, expect, it } from 'vitest'

import {
    G04_TEST_IMAGE_DIGEST,
    makeFakeEngine,
    testClaims,
} from './runtime-app.g04.test-helpers'
import {
    JOB_EXECUTOR_MANUAL_PATH,
    RUNTIME_APP_JOBS_TASK_MAX_OUTPUT_BYTES,
} from './runtime-app.jobs.rules'
import {
    JOBS_TEST_NOW,
    makeWorkerHarness,
} from './runtime-app.jobs.test-helpers'

import type {
    JobNodeAdminExecuteTaskInput,
    JobNodeAdminTransportPortShape,
    JobNodeAdminTransportResponse,
} from './runtime-app.jobs.node-transport'

const claims = testClaims()

function enqueueInput(
    name: string,
    payload: Record<string, unknown>,
    overrides: Record<string, unknown> = {}
) {
    return {
        name,
        payload,
        maxAttempts: 3,
        timeoutMs: 30_000,
        ttlSeconds: 3_600,
        ...overrides,
    }
}

function makeNodeTransport(
    respond: (
        input: JobNodeAdminExecuteTaskInput
    ) => JobNodeAdminTransportResponse | Promise<JobNodeAdminTransportResponse>
) {
    const calls: JobNodeAdminExecuteTaskInput[] = []
    const port: JobNodeAdminTransportPortShape = {
        resolveNodeAdminSocket: () => ({
            ok: true,
            socketPath: '/run/node-admin.sock',
        }),
        executeNodeTask: async (input) => {
            calls.push(input)
            return await respond(input)
        },
    }
    return { port, calls }
}

const SUCCESS_RESULT = {
    taskId: 'remote-task-1',
    exitCode: 0,
    outputTruncated: true,
    timedOut: false,
    durationMs: 7,
}

describe('runtime-app node-targeted job executor', () => {
    it('dispatches a hardened remote task payload and trusts the persisted node', async () => {
        const port = makeNodeTransport(() => ({
            ok: true,
            result: SUCCESS_RESULT,
        }))
        const h = makeWorkerHarness({
            nodeTransport: port.port,
            engine: makeFakeEngine(),
        })
        const job = await h.run(
            h.jobs.enqueue(
                claims,
                enqueueInput('node-remote', {
                    kind: 'task',
                    command: ['echo', 'remote'],
                    env: { FOO: 'bar' },
                    timeoutMs: 5_000,
                    image: 'registry.example/app',
                    imageDigest: G04_TEST_IMAGE_DIGEST,
                    placement: 'node',
                    nodeId: 'node-b',
                    organizationId: 'foreign-org',
                    serviceId: 'foreign-service',
                    workloadId: 'foreign-workload',
                })
            )
        )
        const tick = await h.run(h.worker.tick())
        expect(tick).toMatchObject({
            claimed: 1,
            completed: 1,
            failed: 0,
            retried: 0,
            deadLettered: 0,
        })
        expect(port.calls).toHaveLength(1)
        const call = port.calls[0]!
        expect(call).toMatchObject({
            nodeId: 'node_a',
            jobId: job.id,
            leaseOwner: 'worker-1',
            attempt: 1,
            leaseMs: 30_000,
            idempotencyKey: `runtime-job:${job.id}:1`,
        })
        expect(call.payload).toMatchObject({
            kind: 'task',
            image: `registry.example/app@${G04_TEST_IMAGE_DIGEST}`,
            command: ['echo', 'remote'],
            env: { FOO: 'bar' },
            timeoutMs: 5_000,
            maxOutputBytes: RUNTIME_APP_JOBS_TASK_MAX_OUTPUT_BYTES,
            hardening: {
                runAsUid: 1000,
                runAsGid: 1000,
            },
        })
        const payload = call.payload as {
            readonly networkMode: string
            readonly ownershipLabels: Record<string, string>
            readonly hardening: Record<string, number>
        }
        expect(payload.networkMode).toMatch(/^deployer-svc-/)
        expect(payload.ownershipLabels).toMatchObject({
            'deployer.managed': 'true',
            'deployer.managed_reason': 'runtime_app_child',
            'deployer.child': 'true',
            'deployer.organization_id': claims.organizationId,
            'deployer.service_id': claims.serviceId,
            'deployer.workload_id': claims.sub,
        })
        expect(payload.hardening.pidsLimit).toBeGreaterThan(0)
        expect(payload.hardening.memoryBytes).toBeGreaterThan(0)
        expect(payload.hardening.nanoCpus).toBeGreaterThan(0)

        const saved = h.repo.state.jobs.find((row) => row.id === job.id)!
        expect(saved.status).toBe('completed')
        expect(saved.result).toEqual({
            taskId: 'remote-task-1',
            exitCode: 0,
            outputTruncated: true,
            timedOut: false,
        })
        expect(h.repo.state.tasks).toHaveLength(0)
        expect(h.engine.calls).not.toContain('runTask')
    })

    it('caps the remote timeout to the persisted job timeout', async () => {
        const port = makeNodeTransport(() => ({
            ok: true,
            result: SUCCESS_RESULT,
        }))
        const h = makeWorkerHarness({ nodeTransport: port.port })
        await h.run(
            h.jobs.enqueue(
                claims,
                enqueueInput(
                    'node-timeout-cap',
                    {
                        kind: 'task',
                        command: ['echo', 'remote'],
                        placement: 'node',
                        timeoutMs: 100_000,
                    },
                    { timeoutMs: 30_000 }
                )
            )
        )
        await h.run(h.worker.tick())
        expect(port.calls[0]?.payload).toMatchObject({
            timeoutMs: 30_000,
            image: `registry.example/app@${G04_TEST_IMAGE_DIGEST}`,
        })
    })

    it('maps nonzero exit and timeout to retryable job_failed/job_timed_out failures', async () => {
        let response: JobNodeAdminTransportResponse = {
            ok: true,
            result: { ...SUCCESS_RESULT, exitCode: 1 },
        }
        const port = makeNodeTransport(() => response)
        const h = makeWorkerHarness({ nodeTransport: port.port })
        const job = await h.run(
            h.jobs.enqueue(
                claims,
                enqueueInput('node-exit', {
                    kind: 'task',
                    command: ['false'],
                    placement: 'node',
                })
            )
        )
        const first = await h.run(h.worker.tick())
        expect(first.outcomes[0]).toMatchObject({
            jobId: job.id,
            outcome: 'retried',
            code: 'job_failed',
        })
        const queued = h.repo.state.jobs.find((row) => row.id === job.id)!
        expect(queued.status).toBe('queued')
        expect(queued.error).toContain('job_failed: Job exited with code 1')
        expect(queued.error).toContain('[dependency: job-executor;')

        // Backoff makes the row due on the next clock tick.
        h.setNow(new Date(JOBS_TEST_NOW.getTime() + 2_000))
        response = {
            ok: true,
            result: { ...SUCCESS_RESULT, exitCode: 0, timedOut: true },
        }
        const second = await h.run(h.worker.tick())
        expect(second.outcomes[0]).toMatchObject({
            jobId: job.id,
            outcome: 'retried',
            code: 'job_timed_out',
        })
        expect(port.calls.map((call) => call.attempt)).toEqual([1, 2])
        expect(port.calls[1]?.idempotencyKey).toBe(`runtime-job:${job.id}:2`)
    })

    it('passes through typed node refusals and respects their retryable flag', async () => {
        const retryable = makeNodeTransport(() => ({
            ok: false,
            code: 'node_admin_job_engine_unavailable',
            dependency: 'docker-engine',
            manualPath: 'Operator → Runtime → Docker engine',
            message: 'engine down',
            retryable: true,
        }))
        const h = makeWorkerHarness({ nodeTransport: retryable.port })
        const job = await h.run(
            h.jobs.enqueue(
                claims,
                enqueueInput('node-retryable-refusal', {
                    kind: 'task',
                    command: ['echo', 'x'],
                    placement: 'node',
                })
            )
        )
        const tick = await h.run(h.worker.tick())
        expect(tick.outcomes[0]).toMatchObject({
            jobId: job.id,
            outcome: 'retried',
            code: 'node_admin_job_engine_unavailable',
        })
        const row = h.repo.state.jobs.find((entry) => entry.id === job.id)!
        expect(row.status).toBe('queued')
        expect(row.error).toContain('[dependency: docker-engine;')

        const permanent = makeNodeTransport(() => ({
            ok: false,
            code: 'invalid_job_payload',
            dependency: 'job-executor',
            manualPath: JOB_EXECUTOR_MANUAL_PATH,
            message: 'bad payload',
            retryable: false,
        }))
        const h2 = makeWorkerHarness({ nodeTransport: permanent.port })
        const job2 = await h2.run(
            h2.jobs.enqueue(
                claims,
                enqueueInput('node-permanent-refusal', {
                    kind: 'task',
                    command: ['echo', 'x'],
                    placement: 'node',
                })
            )
        )
        const tick2 = await h2.run(h2.worker.tick())
        expect(tick2.outcomes[0]).toMatchObject({
            jobId: job2.id,
            outcome: 'dead_lettered',
            code: 'invalid_job_payload',
        })
        await expect(
            Promise.resolve(
                h2.repo.state.jobs.find((entry) => entry.id === job2.id)?.result
            )
        ).resolves.toEqual({
            refusal: {
                code: 'invalid_job_payload',
                dependency: 'job-executor',
                manualPath: JOB_EXECUTOR_MANUAL_PATH,
                message: expect.any(String),
            },
        })
    })

    it('dead-letters a node-targeted payload without a valid task body', async () => {
        const port = makeNodeTransport(() => ({
            ok: true,
            result: SUCCESS_RESULT,
        }))
        const h = makeWorkerHarness({ nodeTransport: port.port })
        const job = await h.run(
            h.jobs.enqueue(
                claims,
                enqueueInput('node-invalid-payload', {
                    placement: 'node',
                })
            )
        )
        const tick = await h.run(h.worker.tick())
        expect(tick.outcomes[0]).toMatchObject({
            jobId: job.id,
            outcome: 'dead_lettered',
            code: 'invalid_job_payload',
        })
        expect(port.calls).toEqual([])
        expect(h.engine.calls).not.toContain('runTask')
        expect(
            h.repo.state.jobs.find((entry) => entry.id === job.id)?.result
        ).toMatchObject({
            refusal: {
                code: 'invalid_job_payload',
                dependency: 'job-executor',
                manualPath: JOB_EXECUTOR_MANUAL_PATH,
            },
        })
    })
})
