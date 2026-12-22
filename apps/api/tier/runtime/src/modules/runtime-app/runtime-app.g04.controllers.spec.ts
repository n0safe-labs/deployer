import '@orpc/effect/extensions/effect'

import { Context, Effect } from 'effect'
import { describe, expect, it } from 'vitest'

import { effectContext } from '@deployer/nest-effect/testing'
import { callProcedure } from '@deployer/orpc-utils/testing'
import {
    WORKLOAD_ASSERTION_HEADER,
    signWorkloadAssertion,
    type WorkloadAssertionInput,
} from '@deployer/runtime-app-contracts'
import { PlatformSecret } from '@deployer/shared/core/modules/auth/orpc/secrets'

import { RuntimeAppEventsController } from './runtime-app.events.controller'
import { RuntimeAppEventsService } from './runtime-app.events.service'
import { RuntimeAppG04Config } from './runtime-app.g04.config'
import { ProcessEnginePort } from './runtime-app.g04.engine'
import { RuntimeAppG04Repository } from './runtime-app.g04.repository'
import {
    DEFAULT_G04_CONFIG,
    type RuntimeAppG04ConfigShape,
} from './runtime-app.g04.rules'
import {
    G04_TEST_IMAGE,
    makeFakeCosignEnforcePort,
    makeFakeEgressDefaultDenyPort,
    makeFakeEngine,
    makeFakeProcessApprovalPort,
    makeMemoryG04Repository,
    testClaims,
    type FakeEngine,
    type MemoryG04Repository,
} from './runtime-app.g04.test-helpers'
import { RuntimeAppJobsController } from './runtime-app.jobs.controller'
import { RuntimeAppJobsService } from './runtime-app.jobs.service'
import { RuntimeAppProcessApprovalPort } from './runtime-app.process-approval.port'
import { RuntimeAppCosignEnforcePort } from './runtime-app.process-cosign.port'
import { RuntimeAppEgressDefaultDenyPort } from './runtime-app.process-egress.port'
import { RuntimeAppProcessesController } from './runtime-app.processes.controller'
import { RuntimeAppProcessesService } from './runtime-app.processes.service'
import { RuntimeAppSchedulesController } from './runtime-app.schedules.controller'
import { RuntimeAppSchedulesService } from './runtime-app.schedules.service'

const SECRET = 'test-platform-secret'
const NOW = new Date('2026-01-05T00:00:00.000Z')
const NOW_SECONDS = Math.floor(Date.now() / 1000)
const baseInput: WorkloadAssertionInput = (() => {
    const claims = testClaims()
    return {
        aud: claims.aud,
        sub: claims.sub,
        serviceId: claims.serviceId,
        deploymentId: claims.deploymentId,
        node: claims.node,
        projectId: claims.projectId,
        organizationId: claims.organizationId,
        environment: claims.environment,
        environmentId: claims.environmentId,
        scopes: claims.scopes,
        jti: claims.jti,
        requestId: claims.requestId,
        traceparent: claims.traceparent,
    }
})()

function token(overrides: Partial<WorkloadAssertionInput> = {}): string {
    return signWorkloadAssertion(
        SECRET,
        { ...baseInput, ...overrides },
        NOW_SECONDS
    )
}

function makeContext(
    options: {
        scopes?: readonly string[]
        config?: Partial<RuntimeAppG04ConfigShape>
        repo?: MemoryG04Repository
        engine?: FakeEngine
        cosign?: ReturnType<typeof makeFakeCosignEnforcePort>['shape']
        egress?: ReturnType<typeof makeFakeEgressDefaultDenyPort>['shape']
        approval?: ReturnType<typeof makeFakeProcessApprovalPort>['shape']
    } = {}
) {
    const repo = options.repo ?? makeMemoryG04Repository()
    const engine = options.engine ?? makeFakeEngine()
    const cosign = options.cosign ?? makeFakeCosignEnforcePort().shape
    const egress = options.egress ?? makeFakeEgressDefaultDenyPort().shape
    const approval = options.approval ?? makeFakeProcessApprovalPort().shape
    const config: RuntimeAppG04ConfigShape = {
        ...DEFAULT_G04_CONFIG,
        cosignEnforceAvailable: true,
        egressDefaultDenyAvailable: true,
        now: () => NOW,
        ...options.config,
    }
    const headers = new Headers()
    headers.set(
        WORKLOAD_ASSERTION_HEADER,
        token(
            options.scopes === undefined
                ? {}
                : { scopes: options.scopes as WorkloadAssertionInput['scopes'] }
        )
    )
    const context = {
        request: new Request('http://svc-runtime.test/app/v1/runtime', {
            headers,
        }),
        ...effectContext(
            Context.empty().pipe(
                Context.add(PlatformSecret, {
                    get: () => Effect.succeed(SECRET),
                    accepted: () => Effect.succeed([SECRET]),
                }),
                Context.add(RuntimeAppG04Repository, repo),
                Context.add(ProcessEnginePort, engine),
                Context.add(RuntimeAppG04Config, config),
                Context.add(RuntimeAppCosignEnforcePort, cosign),
                Context.add(RuntimeAppEgressDefaultDenyPort, egress),
                Context.add(RuntimeAppProcessApprovalPort, approval),
                Context.add(
                    RuntimeAppProcessesService,
                    new RuntimeAppProcessesService.live({ now: () => NOW })
                ),
                Context.add(
                    RuntimeAppJobsService,
                    new RuntimeAppJobsService.live({ now: () => NOW })
                ),
                Context.add(
                    RuntimeAppSchedulesService,
                    new RuntimeAppSchedulesService.live({ now: () => NOW })
                ),
                Context.add(
                    RuntimeAppEventsService,
                    new RuntimeAppEventsService.live({ now: () => NOW })
                )
            )
        ),
    }
    return { context, repo, engine }
}

const processesController = new RuntimeAppProcessesController()
const jobsController = new RuntimeAppJobsController()
const schedulesController = new RuntimeAppSchedulesController()
const eventsController = new RuntimeAppEventsController()

describe('G04 controllers', () => {
    it('serves process create/list/get/logs/exec/task through delegated scopes', async () => {
        const { context, repo } = makeContext()
        const created = await callProcedure<{ id: string; status: string }>(
            processesController.processesCreate(),
            {
                name: 'worker',
                image: G04_TEST_IMAGE,
                command: ['node', 'worker.js'],
            },
            context
        )
        expect(created.status).toBe('running')

        const listed = await callProcedure<{ processes: unknown[] }>(
            processesController.processesList(),
            {},
            context
        )
        expect(listed.processes).toHaveLength(1)

        const got = await callProcedure<{ id: string }>(
            processesController.processesGet(),
            { params: { processId: created.id } },
            context
        )
        expect(got.id).toBe(created.id)

        const stopped = await callProcedure<{ status: string }>(
            processesController.processesStop(),
            { params: { processId: created.id } },
            context
        )
        expect(stopped.status).toBe('stopped')

        const restarted = await callProcedure<{
            status: string
            restartCount: number
        }>(
            processesController.processesRestart(),
            { params: { processId: created.id } },
            context
        )
        expect(restarted.status).toBe('running')
        expect(restarted.restartCount).toBe(1)

        const exec = await callProcedure<{
            exitCode: number
            commandDigest: string
        }>(
            processesController.processesExec(),
            { processId: created.id, command: ['id'], timeoutMs: 500 },
            context
        )
        expect(exec.exitCode).toBe(0)
        expect(exec.commandDigest).toMatch(/^[0-9a-f]{64}$/)

        const task = await callProcedure<{ status: string }>(
            processesController.processesTaskRun(),
            { command: ['node', 'task.js'] },
            context
        )
        expect(task.status).toBe('succeeded')
        expect(repo.state.audits.length).toBeGreaterThan(0)

        const missing = await callProcedure(
            processesController.processesGet(),
            { params: { processId: '77777777-7777-4777-8777-777777777777' } },
            context
        ).catch((error: unknown) => error)
        expect(missing).toMatchObject({
            code: 'NOT_FOUND',
            data: { statusCode: 404, reason: 'process_not_found' },
        })
    })

    it('enforces scope checks and maps typed precondition/quota errors', async () => {
        const { context } = makeContext({ scopes: ['processes.read'] })
        const denied = await callProcedure(
            processesController.processesCreate(),
            {
                name: 'worker',
                image: G04_TEST_IMAGE,
                command: ['node', 'worker.js'],
            },
            context
        ).catch((error: unknown) => error)
        expect(denied).toMatchObject({
            code: 'PERMISSION_DENIED',
            data: { statusCode: 403, details: { reason: 'scope_missing' } },
        })

        const noCosign = makeContext({
            config: { cosignEnforceAvailable: true },
            cosign: makeFakeCosignEnforcePort({
                available: false,
                reason: 'cosign is not installed on this node',
            }).shape,
        })
        const refused = await callProcedure(
            processesController.processesCreate(),
            {
                name: 'worker',
                image: G04_TEST_IMAGE,
                command: ['node', 'worker.js'],
            },
            noCosign.context
        ).catch((error: unknown) => error)
        expect(refused).toMatchObject({
            code: 'FAILED_PRECONDITION',
            data: {
                statusCode: 412,
                reason: 'cosign_enforce_unavailable',
                details: { dependency: 'cosign-enforce' },
            },
        })

        const envFalseCapabilityTrue = makeContext({
            config: {
                cosignEnforceAvailable: false,
                egressDefaultDenyAvailable: false,
            },
        })
        const allowed = await callProcedure<{ status: string }>(
            processesController.processesCreate(),
            {
                name: 'worker',
                image: G04_TEST_IMAGE,
                command: ['node', 'worker.js'],
            },
            envFalseCapabilityTrue.context
        )
        expect(allowed.status).toBe('running')
    })

    it('serves jobs enqueue/list/await/cancel and maps typed errors', async () => {
        const { context } = makeContext()
        const created = await callProcedure<{ id: string; status: string }>(
            jobsController.jobsCreate(),
            { name: 'report', payload: { ok: true } },
            context
        )
        expect(created.status).toBe('queued')
        const listed = await callProcedure<{ jobs: unknown[] }>(
            jobsController.jobsList(),
            { query: { limit: 10 } },
            context
        )
        expect(listed.jobs).toHaveLength(1)
        const got = await callProcedure<{ id: string }>(
            jobsController.jobsGet(),
            { params: { jobId: created.id } },
            context
        )
        expect(got.id).toBe(created.id)
        const cancelled = await callProcedure<{ status: string }>(
            jobsController.jobsCancel(),
            { params: { jobId: created.id } },
            context
        )
        expect(cancelled.status).toBe('cancelled')
        const awaited = await callProcedure<{ status: string }>(
            jobsController.jobsAwait(),
            { params: { jobId: created.id }, timeoutMs: 100 },
            context
        )
        expect(awaited.status).toBe('cancelled')

        const big = await callProcedure(
            jobsController.jobsCreate(),
            { name: 'big', payload: { big: 'x'.repeat(70 * 1024) } },
            context
        ).catch((error: unknown) => error)
        expect(big).toMatchObject({
            data: {
                statusCode: 413,
                reason: 'payload_too_large',
            },
        })
    })

    it('serves schedules CRUD/run-now/runs and typed placement refusal', async () => {
        const { context } = makeContext()
        const created = await callProcedure<{
            id: string
            rowVersion: number
        }>(
            schedulesController.schedulesCreate(),
            {
                name: 'nightly',
                kind: 'cron',
                expression: '0 3 * * *',
                command: ['node', 'job.js'],
            },
            context
        )
        expect(created.rowVersion).toBe(1)
        const listed = await callProcedure<{ schedules: unknown[] }>(
            schedulesController.schedulesList(),
            {},
            context
        )
        expect(listed.schedules).toHaveLength(1)
        const updated = await callProcedure<{ rowVersion: number }>(
            schedulesController.schedulesUpdate(),
            {
                params: { scheduleId: created.id },
                overlap: 'allow',
                rowVersion: 1,
            },
            context
        )
        expect(updated.rowVersion).toBe(2)
        const paused = await callProcedure<{ enabled: boolean }>(
            schedulesController.schedulesPause(),
            { params: { scheduleId: created.id }, rowVersion: 2 },
            context
        )
        expect(paused.enabled).toBe(false)
        const resumed = await callProcedure<{ enabled: boolean }>(
            schedulesController.schedulesResume(),
            { params: { scheduleId: created.id }, rowVersion: 3 },
            context
        )
        expect(resumed.enabled).toBe(true)
        const run = await callProcedure<{
            id: string
            jobId: string
            trigger: string
            actorType: string
        }>(
            schedulesController.schedulesRunNow(),
            { params: { scheduleId: created.id } },
            context
        )
        expect(run.trigger).toBe('manual')
        expect(run.actorType).toBe('workload')
        expect(run.jobId).toBeTruthy()
        const runs = await callProcedure<{ runs: unknown[] }>(
            schedulesController.schedulesRuns(),
            { params: { scheduleId: created.id }, query: { limit: 10 } },
            context
        )
        expect(runs.runs).toHaveLength(1)
        const gotRun = await callProcedure<{ id: string }>(
            schedulesController.schedulesRunGet(),
            {
                params: { scheduleId: created.id, runId: run.id },
            },
            context
        )
        expect(gotRun.id).toBe(run.id)

        const k8s = await callProcedure<{ id: string }>(
            schedulesController.schedulesCreate(),
            {
                name: 'k8s',
                kind: 'interval',
                expression: '60s',
                command: ['node', 'job.js'],
                placement: 'kubernetes',
            },
            context
        )
        const refused = await callProcedure(
            schedulesController.schedulesRunNow(),
            { params: { scheduleId: k8s.id } },
            context
        ).catch((error: unknown) => error)
        expect(refused).toMatchObject({
            code: 'FAILED_PRECONDITION',
            data: {
                statusCode: 412,
                reason: 'placement_unsupported',
                details: { dependency: 'kubernetes schedule executor' },
            },
        })
        const deleted = await callProcedure<{ id: string }>(
            schedulesController.schedulesDelete(),
            { params: { scheduleId: created.id } },
            context
        )
        expect(deleted.id).toBe(created.id)
    })

    it('serves event publish and lifecycle stream through scopes', async () => {
        const { context } = makeContext()
        const published = await callProcedure<{
            accepted: boolean
            replayed: boolean
        }>(
            eventsController.eventsPublish(),
            {
                eventId: 'evt-ctrl-1',
                type: 'app.custom.ctrl',
                category: 'custom',
                payload: { ok: true },
            },
            context
        )
        expect(published).toMatchObject({ accepted: true, replayed: false })
        const replay = await callProcedure<{ replayed: boolean }>(
            eventsController.eventsPublish(),
            {
                eventId: 'evt-ctrl-1',
                type: 'app.custom.ctrl',
                category: 'custom',
                payload: { ok: true },
            },
            context
        )
        expect(replay.replayed).toBe(true)

        const stream = await callProcedure<AsyncIterableIterator<unknown>>(
            eventsController.eventsLifecycle(),
            { query: { tail: 10 } },
            context
        )
        const first = await stream.next()
        expect(first.done).toBe(false)
        await stream.return?.()

        const denied = await callProcedure(
            eventsController.eventsPublish(),
            {
                eventId: 'evt-ctrl-2',
                type: 'app.custom.ctrl',
                category: 'custom',
                payload: {},
            },
            makeContext({ scopes: ['events.read'] }).context
        ).catch((error: unknown) => error)
        expect(denied).toMatchObject({
            code: 'PERMISSION_DENIED',
            data: { statusCode: 403, details: { reason: 'scope_missing' } },
        })
    })
})
