import '@orpc/effect/extensions/effect'

import { Context, Effect } from 'effect'
import { describe, expect, it, vi } from 'vitest'

import { effectContext } from '@deployer/nest-effect/testing'
import { callProcedure } from '@deployer/orpc-utils/testing'

import {
    RuntimeGateway,
    RuntimeGatewayError,
    type RuntimeGatewayShape,
} from '../services/runtime-gateway.service'
import { RuntimeController } from './runtime.controller'

import type { WorkloadPrincipal } from '@deployer/effect-unix'
import type {
    RuntimeAppJob,
    RuntimeConfigSnapshot,
    RuntimeFlagsEvaluations,
    RuntimeJobRun,
    RuntimeJobSchedule,
} from '@deployer/runtime-app-contracts'

const CONFIG: RuntimeConfigSnapshot = {
    deploymentId: 'dep-1',
    serviceId: 'svc-1',
    projectId: 'proj-1',
    environment: 'production',
    environmentId: 'env-1',
    environmentName: 'Production',
    environmentKind: 'production',
    variables: [],
    generatedAt: '2026-01-01T00:00:00.000Z',
}

const FLAGS: RuntimeFlagsEvaluations = {
    evaluations: [],
    generatedAt: '2026-01-01T00:00:00.000Z',
}

const JOB: RuntimeJobSchedule = {
    id: 'job-1',
    serviceId: 'svc-1',
    name: 'nightly',
    enabled: true,
    kind: 'cron',
    expression: '0 3 * * *',
    timezone: 'UTC',
    overlap: 'skip',
    command: null,
    steps: null,
    retries: 0,
    pausedAt: null,
    pausedBy: null,
    missedRunPolicy: 'skip',
    retryBackoffSeconds: 30,
    timeoutSeconds: 600,
    ttlSeconds: 3600,
    rowVersion: 1,
    refusal: null,
    nextRunAt: null,
    createdAt: '2026-01-01T00:00:00.000Z',
    updatedAt: '2026-01-01T00:00:00.000Z',
}

const RUN: RuntimeJobRun = {
    id: 'run-1',
    scheduleId: 'job-1',
    status: 'success',
    trigger: 'clock',
    actor: null,
    scheduledFor: null,
    attempt: 1,
    hasLogs: false,
    startedAt: null,
    finishedAt: null,
    exitCode: 0,
    containerId: null,
    error: null,
    createdAt: '2026-01-01T00:00:00.000Z',
}

const APP_JOB: RuntimeAppJob = {
    id: 'job-1',
    serviceId: 'svc-1',
    deploymentId: 'dep-1',
    status: 'queued',
    command: 'bun run backup',
    result: null,
    error: null,
    attempt: 1,
    maxAttempts: 1,
    timeoutSeconds: 60,
    ttlSeconds: 120,
    createdAt: '2026-01-01T00:00:00.000Z',
    startedAt: null,
    finishedAt: null,
    expiresAt: '2026-01-01T00:02:00.000Z',
}

const ALL_SCOPES = [
    'config.read',
    'flags.read',
    'jobs.read',
    'jobs.run',
] as const

function harness(
    options: {
        readonly scopes?: readonly string[]
        readonly failure?: RuntimeGatewayError
    } = {}
) {
    const result = <A>(value: A): Effect.Effect<A, RuntimeGatewayError> =>
        options.failure === undefined
            ? Effect.succeed(value)
            : Effect.fail(options.failure)
    const config = vi.fn((_token: string) => result(CONFIG))
    const flags = vi.fn(
        (
            _token: string,
            _input: { readonly keys?: string; readonly subjectId?: string }
        ) => result(FLAGS)
    )
    const jobs = vi.fn((_token: string) => result({ jobs: [JOB] }))
    const jobRuns = vi.fn(
        (
            _token: string,
            _input: { readonly id: string; readonly limit: number }
        ) => result({ runs: [RUN] })
    )
    const jobEnqueue = vi.fn(
        (
            _token: string,
            _input: {
                readonly command: string
                readonly payload?: Record<string, unknown>
                readonly idempotencyKey?: string
                readonly timeoutSeconds?: number
            }
        ) => result(APP_JOB)
    )
    const jobGet = vi.fn((_token: string, _id: string) => result(APP_JOB))
    const gateway: RuntimeGatewayShape = {
        config,
        flags,
        jobs,
        jobRuns,
        jobEnqueue,
        jobGet,
    }
    const controller = new RuntimeController()
    const principal: WorkloadPrincipal = {
        workloadId: 'svc-1:dep-1',
        serviceId: 'svc-1',
        deploymentId: 'dep-1',
        projectId: 'proj-1',
        environment: 'production',
        node: 'node-a',
        scopes: [...(options.scopes ?? ALL_SCOPES)],
        expiresAt: 4_102_444_800_000,
    }
    const context = (authorization?: string | readonly string[]) => ({
        workload: principal,
        request: {
            headers:
                authorization === undefined
                    ? {}
                    : {
                          authorization:
                              typeof authorization === 'string'
                                  ? authorization
                                  : [...authorization],
                      },
        },
        requestId: 'req-1',
        ...effectContext(
            Context.empty().pipe(Context.add(RuntimeGateway, gateway as never))
        ),
    })

    return {
        controller,
        gateway,
        config,
        flags,
        jobs,
        jobRuns,
        jobEnqueue,
        jobGet,
        context,
    }
}

describe('RuntimeController gateway procedures', () => {
    it('refuses every gateway procedure without its scope before calling it', async () => {
        const cases = [
            ['config', {}, 'config.read'],
            ['flags', { query: {} }, 'flags.read'],
            ['jobs', {}, 'jobs.read'],
            [
                'jobRuns',
                { params: { id: 'job-1' }, query: { limit: 50 } },
                'jobs.read',
            ],
            ['jobsEnqueue', { command: 'echo hi', payload: {} }, 'jobs.run'],
            ['jobsGet', { params: { id: 'job-1' } }, 'jobs.run'],
        ] as const
        for (const [method, input, scope] of cases) {
            const h = harness({
                scopes: ALL_SCOPES.filter((s) => s !== scope),
            })
            let procedure: unknown
            if (method === 'config') procedure = h.controller.config()
            else if (method === 'flags') procedure = h.controller.flags()
            else if (method === 'jobs') procedure = h.controller.jobs()
            else if (method === 'jobRuns') procedure = h.controller.jobRuns()
            else if (method === 'jobsEnqueue')
                procedure = h.controller.jobsEnqueue()
            else procedure = h.controller.jobsGet()

            await expect(
                callProcedure(
                    procedure,
                    input,
                    h.context(`Bearer token-${scope}`)
                )
            ).rejects.toMatchObject({ code: 'FORBIDDEN' })
            expect(h.gateway.config).not.toHaveBeenCalled()
            expect(h.gateway.flags).not.toHaveBeenCalled()
            expect(h.gateway.jobs).not.toHaveBeenCalled()
            expect(h.gateway.jobRuns).not.toHaveBeenCalled()
            expect(h.gateway.jobEnqueue).not.toHaveBeenCalled()
            expect(h.gateway.jobGet).not.toHaveBeenCalled()
        }
    })

    it.each([
        ['missing', undefined],
        ['basic scheme', 'Basic abc'],
        ['empty bearer', 'Bearer   '],
    ] as const)(
        'refuses a %s credential with UNAUTHORIZED before calling the gateway',
        async (_name, authorization) => {
            const h = harness()

            await expect(
                callProcedure(
                    h.controller.config(),
                    {},
                    h.context(authorization)
                )
            ).rejects.toMatchObject({ code: 'UNAUTHORIZED' })
            expect(h.config).not.toHaveBeenCalled()
        }
    )

    it('forwards the stripped bearer token, including a single header array', async () => {
        const h = harness()

        await expect(
            callProcedure(
                h.controller.config(),
                {},
                h.context([`Bearer raw-token`])
            )
        ).resolves.toEqual(CONFIG)
        expect(h.config).toHaveBeenCalledWith('raw-token')
    })

    it('forwards flags query values and normalises a missing query', async () => {
        const h = harness()

        await callProcedure(
            h.controller.flags(),
            { query: { keys: 'new-ui', subjectId: 'user-1' } },
            h.context('Bearer raw-token')
        )
        await callProcedure(
            h.controller.flags(),
            {},
            h.context('Bearer raw-token')
        )

        expect(h.flags).toHaveBeenNthCalledWith(1, 'raw-token', {
            keys: 'new-ui',
            subjectId: 'user-1',
        })
        expect(h.flags).toHaveBeenNthCalledWith(2, 'raw-token', {})
    })

    it('forwards jobs and job runs with the 50 default limit', async () => {
        const h = harness()

        await expect(
            callProcedure(
                h.controller.jobs(),
                {},
                h.context('Bearer raw-token')
            )
        ).resolves.toEqual({ jobs: [JOB] })
        await expect(
            callProcedure(
                h.controller.jobRuns(),
                { params: { id: 'job-1' }, query: { limit: 10 } },
                h.context('Bearer raw-token')
            )
        ).resolves.toEqual({ runs: [RUN] })
        await expect(
            callProcedure(
                h.controller.jobRuns(),
                { params: { id: 'job-1' } },
                h.context('Bearer raw-token')
            )
        ).resolves.toEqual({ runs: [RUN] })

        expect(h.jobs).toHaveBeenCalledWith('raw-token')
        expect(h.jobRuns).toHaveBeenNthCalledWith(1, 'raw-token', {
            id: 'job-1',
            limit: 10,
        })
        expect(h.jobRuns).toHaveBeenNthCalledWith(2, 'raw-token', {
            id: 'job-1',
            limit: 50,
        })
    })

    it('forwards job enqueue and get with the stripped bearer token', async () => {
        const h = harness()
        const input = {
            command: 'bun run backup',
            payload: { key: 'value' },
            idempotencyKey: 'nightly-1',
            timeoutSeconds: 30,
        }

        await expect(
            callProcedure(
                h.controller.jobsEnqueue(),
                input,
                h.context('Bearer raw-token')
            )
        ).resolves.toEqual(APP_JOB)
        await expect(
            callProcedure(
                h.controller.jobsGet(),
                { params: { id: 'job-1' } },
                h.context('Bearer raw-token')
            )
        ).resolves.toEqual(APP_JOB)

        expect(h.jobEnqueue).toHaveBeenCalledWith('raw-token', input)
        expect(h.jobGet).toHaveBeenCalledWith('raw-token', 'job-1')
    })

    it('refuses job enqueue and get without a bearer token', async () => {
        const h = harness()

        await expect(
            callProcedure(
                h.controller.jobsEnqueue(),
                { command: 'echo hi', payload: {} },
                h.context()
            )
        ).rejects.toMatchObject({ code: 'UNAUTHORIZED' })
        await expect(
            callProcedure(
                h.controller.jobsGet(),
                { params: { id: 'job-1' } },
                h.context()
            )
        ).rejects.toMatchObject({ code: 'UNAUTHORIZED' })
        expect(h.jobEnqueue).not.toHaveBeenCalled()
        expect(h.jobGet).not.toHaveBeenCalled()
    })

    it.each([
        ['unavailable', 'BAD_GATEWAY', 502],
        ['forbidden', 'FORBIDDEN', 403],
        ['unauthorized', 'UNAUTHORIZED', 401],
    ] as const)('maps gateway %s to %s', async (kind, code, statusCode) => {
        const h = harness({ failure: new RuntimeGatewayError(kind) })

        await expect(
            callProcedure(
                h.controller.config(),
                {},
                h.context('Bearer raw-token')
            )
        ).rejects.toMatchObject({
            code,
            data: { statusCode, code, orpcCode: code },
        })
    })
})
