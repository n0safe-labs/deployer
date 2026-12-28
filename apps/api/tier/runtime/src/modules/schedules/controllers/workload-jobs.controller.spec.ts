import '@orpc/effect/extensions/effect'

import { createHmac } from 'node:crypto'

import { Context, Effect } from 'effect'
import { describe, expect, it, vi } from 'vitest'

import { auditController } from '@deployer/nest-effect'
import { effectContext } from '@deployer/nest-effect/testing'
import { callProcedure } from '@deployer/orpc-utils/testing'
import type {
    RuntimeWorkloadAppJob,
    RuntimeWorkloadJobRun,
    RuntimeWorkloadJobSchedule,
} from '@deployer/runtime-contracts'
import {
    PurposeSecrets,
    type PurposeSecretsShape,
} from '@deployer/shared/core/modules/node-state/purpose-secrets'

import {
    ServiceScheduleRepository,
    type ServiceSchedule,
    type ServiceScheduleRun,
} from '../repositories/service-schedule.repository'
import { AppJobsService } from '../services/app-job/app-job.service'
import { ServiceScheduleService } from '../services/service-schedule/service-schedule.service'

import { WorkloadJobsController } from './workload-jobs.controller'

const WORKLOAD_KEY = 'tier-runtime-jobs-test-key'
const NOW = Math.floor(Date.now() / 1000)
const HEADER = { alg: 'HS256', typ: 'DEPLOYER-WORKLOAD' } as const

const encode = (value: unknown): string =>
    Buffer.from(JSON.stringify(value), 'utf8').toString('base64url')

function mint(
    options: {
        readonly scopes?: readonly string[]
        readonly serviceId?: string
        readonly projectId?: string
    } = {}
): string {
    const payload = {
        aud: 'deployer-runtime',
        sub: options.serviceId ?? 'service-1',
        deployment: 'deployment-1',
        project: options.projectId ?? 'project-1',
        environment: 'production',
        scopes: options.scopes ?? ['jobs.read'],
        iat: NOW - 10,
        exp: NOW + 3600,
    }
    const signingInput = `${encode(HEADER)}.${encode(payload)}`
    const signature = createHmac('sha256', Buffer.from(WORKLOAD_KEY, 'utf8'))
        .update(signingInput)
        .digest('base64url')
    return `${signingInput}.${signature}`
}

const APP_JOB: RuntimeWorkloadAppJob = {
    id: 'app-job-1',
    serviceId: 'service-1',
    deploymentId: 'deployment-1',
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

const secrets: PurposeSecretsShape = {
    get: () => Effect.succeed(null),
    accepted: (purpose) =>
        Effect.succeed(purpose === 'workload' ? [WORKLOAD_KEY] : []),
    ring: () => Effect.succeed(null),
}

const scheduleRow = (
    overrides: Partial<ServiceSchedule> = {}
): ServiceSchedule => ({
    id: 'schedule-1',
    serviceId: 'service-1',
    name: 'nightly',
    enabled: true,
    kind: 'cron',
    expression: '0 3 * * *',
    timezone: 'UTC',
    overlap: 'skip',
    command: null,
    steps: [
        {
            name: 'backup',
            image: 'ghcr.io/acme/api:sha',
            command: 'bun run backup',
            env: { SECRET: 'do-not-expose' },
            timeoutSeconds: 45,
        },
    ],
    retries: 2,
    pausedAt: null,
    pausedBy: null,
    missedRunPolicy: 'run_once',
    retryBackoffSeconds: 5,
    timeoutSeconds: 600,
    ttlSeconds: 3600,
    rowVersion: 3,
    createdAt: new Date('2026-01-01T00:00:00.000Z'),
    updatedAt: new Date('2026-01-02T00:00:00.000Z'),
    ...overrides,
})

const runRow = (
    overrides: Partial<ServiceScheduleRun> = {}
): ServiceScheduleRun => ({
    id: 'run-1',
    scheduleId: 'schedule-1',
    status: 'success',
    trigger: 'clock',
    actor: null,
    scheduledFor: new Date('2026-01-02T03:00:00.000Z'),
    attempt: 2,
    startedAt: new Date('2026-01-02T03:00:01.000Z'),
    finishedAt: new Date('2026-01-02T03:00:09.000Z'),
    exitCode: 0,
    containerId: 'container-1',
    error: null,
    stepResults: [
        {
            name: 'backup',
            status: 'success',
            exitCode: 0,
            containerId: 'container-1',
            error: null,
            attempts: 1,
            startedAt: '2026-01-02T03:00:01.000Z',
            finishedAt: '2026-01-02T03:00:09.000Z',
            durationMs: 8000,
        },
    ],
    logExcerpt: 'internal log excerpt',
    hasLogs: true,
    createdAt: new Date('2026-01-02T03:00:00.000Z'),
    ...overrides,
})

function harness(
    options: {
        readonly list?: readonly ServiceSchedule[]
        readonly found?: ServiceSchedule | null
        readonly runs?: readonly ServiceScheduleRun[]
    } = {}
) {
    const repository = {
        list: vi.fn(() => Effect.succeed([...(options.list ?? [])])),
        find: vi.fn(() => Effect.succeed(options.found ?? null)),
        listRuns: vi.fn(() => Effect.succeed([...(options.runs ?? [])])),
    }
    const jobs = {
        enqueueForWorkload: vi.fn(() => Effect.succeed(APP_JOB)),
        getForWorkload: vi.fn(() => Effect.succeed(APP_JOB)),
    }
    const context = (authorization?: string) => ({
        ...(authorization === undefined
            ? {}
            : { request: { headers: { authorization } } }),
        ...effectContext(
            Context.empty().pipe(
                Context.add(PurposeSecrets, secrets),
                Context.add(
                    ServiceScheduleService,
                    new ServiceScheduleService.live()
                ),
                Context.add(ServiceScheduleRepository, repository as never),
                Context.add(AppJobsService, jobs as never)
            )
        ),
    })
    return {
        controller: new WorkloadJobsController(),
        repository,
        jobs,
        context,
    }
}

describe('WorkloadJobsController', () => {
    const audit = auditController(new WorkloadJobsController(), 'workloadJobs')

    it('declares exactly one delegated access reason on each procedure', () => {
        expect(audit.undeclared).toEqual([])
        expect(audit.ambiguous).toEqual([])
        expect([...audit.declared].sort()).toEqual([
            'workloadJobs.jobEnqueue',
            'workloadJobs.jobGet',
            'workloadJobs.jobRuns',
            'workloadJobs.jobs',
        ])
        expect(audit.delegated.map((entry) => entry.path).sort()).toEqual([
            'workloadJobs.jobEnqueue',
            'workloadJobs.jobGet',
            'workloadJobs.jobRuns',
            'workloadJobs.jobs',
        ])
        for (const entry of audit.delegated) {
            expect(entry.reason.trim()).not.toBe('')
        }
    })

    it('refuses a missing token or a token without the jobs.read scope', async () => {
        const h = harness()

        await expect(
            callProcedure(h.controller.jobs(), {}, h.context())
        ).rejects.toMatchObject({ code: 'UNAUTHORIZED' })

        const wrongScope = mint({ scopes: ['identity', 'flags.read'] })
        await expect(
            callProcedure(
                h.controller.jobs(),
                {},
                h.context(`Bearer ${wrongScope}`)
            )
        ).rejects.toMatchObject({ code: 'FORBIDDEN' })

        await expect(
            callProcedure(
                h.controller.jobRuns(),
                { params: { id: 'schedule-1' }, query: {} },
                h.context(`Bearer ${wrongScope}`)
            )
        ).rejects.toMatchObject({ code: 'FORBIDDEN' })

        expect(h.repository.list).not.toHaveBeenCalled()
        expect(h.repository.find).not.toHaveBeenCalled()
    })

    it('refuses enqueue and get without jobs.run even when jobs.read is present', async () => {
        const h = harness()
        const readOnly = mint({ scopes: ['jobs.read'] })

        await expect(
            callProcedure(
                h.controller.jobEnqueue(),
                { command: 'bun run backup', payload: {} },
                h.context(`Bearer ${readOnly}`)
            )
        ).rejects.toMatchObject({ code: 'FORBIDDEN' })
        await expect(
            callProcedure(
                h.controller.jobGet(),
                { params: { id: 'app-job-1' } },
                h.context(`Bearer ${readOnly}`)
            )
        ).rejects.toMatchObject({ code: 'FORBIDDEN' })
        expect(h.jobs.enqueueForWorkload).not.toHaveBeenCalled()
        expect(h.jobs.getForWorkload).not.toHaveBeenCalled()
    })

    it('enqueues and reads app jobs bound to the token service', async () => {
        const h = harness()
        const token = mint({ scopes: ['jobs.read', 'jobs.run'] })
        const body = {
            command: 'bun run backup',
            payload: { dryRun: false },
            idempotencyKey: 'backup-1',
        }

        await expect(
            callProcedure(
                h.controller.jobEnqueue(),
                body,
                h.context(`Bearer ${token}`)
            )
        ).resolves.toEqual(APP_JOB)
        await expect(
            callProcedure(
                h.controller.jobGet(),
                { params: { id: 'app-job-1' } },
                h.context(`Bearer ${token}`)
            )
        ).resolves.toEqual(APP_JOB)

        expect(h.jobs.enqueueForWorkload).toHaveBeenCalledWith({
            serviceId: 'service-1',
            projectId: 'project-1',
            deploymentId: 'deployment-1',
            body: {
                command: 'bun run backup',
                payload: { dryRun: false },
                idempotencyKey: 'backup-1',
            },
        })
        expect(h.jobs.getForWorkload).toHaveBeenCalledWith({
            serviceId: 'service-1',
            id: 'app-job-1',
        })
    })

    it('lists only the token service schedules and strips step env values', async () => {
        const own = scheduleRow()
        const foreign = scheduleRow({
            id: 'schedule-foreign',
            serviceId: 'service-2',
            name: 'foreign',
        })
        const h = harness({ list: [own, foreign] })
        const token = mint({ serviceId: 'service-1' })

        const result = await callProcedure<{
            jobs: RuntimeWorkloadJobSchedule[]
        }>(h.controller.jobs(), {}, h.context(`Bearer ${token}`))

        expect(h.repository.list).toHaveBeenCalledWith('service-1')
        expect(result).toEqual({
            jobs: [
                {
                    id: 'schedule-1',
                    serviceId: 'service-1',
                    name: 'nightly',
                    enabled: true,
                    kind: 'cron',
                    expression: '0 3 * * *',
                    timezone: 'UTC',
                    overlap: 'skip',
                    command: null,
                    steps: [
                        {
                            name: 'backup',
                            image: 'ghcr.io/acme/api:sha',
                            command: 'bun run backup',
                            timeoutSeconds: 45,
                        },
                    ],
                    retries: 2,
                    pausedAt: null,
                    pausedBy: null,
                    missedRunPolicy: 'run_once',
                    retryBackoffSeconds: 5,
                    timeoutSeconds: 600,
                    ttlSeconds: 3600,
                    rowVersion: 3,
                    refusal: null,
                    nextRunAt: expect.any(String),
                    createdAt: '2026-01-01T00:00:00.000Z',
                    updatedAt: '2026-01-02T00:00:00.000Z',
                },
            ],
        })
        expect(JSON.stringify(result)).not.toContain('do-not-expose')
        const step = result.jobs[0]?.steps?.[0]
        expect(step).toBeDefined()
        expect(Object.keys(step ?? {}).sort()).toEqual([
            'command',
            'image',
            'name',
            'timeoutSeconds',
        ])
    })

    it('reads job runs only for the token service and strips internal run fields', async () => {
        const h = harness({
            found: scheduleRow(),
            runs: [runRow()],
        })
        const token = mint({ serviceId: 'service-1' })

        const result = await callProcedure<{
            runs: RuntimeWorkloadJobRun[]
        }>(
            h.controller.jobRuns(),
            { params: { id: 'schedule-1' }, query: { limit: 25 } },
            h.context(`Bearer ${token}`)
        )

        expect(h.repository.find).toHaveBeenCalledWith('schedule-1')
        expect(h.repository.listRuns).toHaveBeenCalledWith('schedule-1', 25)
        expect(result).toEqual({
            runs: [
                {
                    id: 'run-1',
                    scheduleId: 'schedule-1',
                    status: 'success',
                    trigger: 'clock',
                    actor: null,
                    scheduledFor: '2026-01-02T03:00:00.000Z',
                    attempt: 2,
                    hasLogs: true,
                    startedAt: '2026-01-02T03:00:01.000Z',
                    finishedAt: '2026-01-02T03:00:09.000Z',
                    exitCode: 0,
                    containerId: 'container-1',
                    error: null,
                    createdAt: '2026-01-02T03:00:00.000Z',
                },
            ],
        })
        const run = result.runs[0]
        expect(run).toBeDefined()
        expect(Object.keys(run ?? {}).sort()).toEqual([
            'actor',
            'attempt',
            'containerId',
            'createdAt',
            'error',
            'exitCode',
            'finishedAt',
            'hasLogs',
            'id',
            'scheduleId',
            'scheduledFor',
            'startedAt',
            'status',
            'trigger',
        ])
    })

    it('applies the default limit of 50 when the query omits limit', async () => {
        const h = harness({ found: scheduleRow(), runs: [] })
        const token = mint({ serviceId: 'service-1' })

        await callProcedure(
            h.controller.jobRuns(),
            { params: { id: 'schedule-1' }, query: {} },
            h.context(`Bearer ${token}`)
        )

        expect(h.repository.listRuns).toHaveBeenCalledWith('schedule-1', 50)
    })

    it('answers 404 for a schedule owned by another service', async () => {
        const h = harness({
            found: scheduleRow({ serviceId: 'service-2' }),
            runs: [runRow()],
        })
        const token = mint({ serviceId: 'service-1' })

        await expect(
            callProcedure(
                h.controller.jobRuns(),
                { params: { id: 'schedule-1' }, query: {} },
                h.context(`Bearer ${token}`)
            )
        ).rejects.toMatchObject({ code: 'NOT_FOUND' })
        expect(h.repository.listRuns).not.toHaveBeenCalled()
    })
})
