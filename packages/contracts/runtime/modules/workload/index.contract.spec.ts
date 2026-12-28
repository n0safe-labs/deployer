import { describe, expect, it } from 'vitest'

import {
    runtimeWorkloadAppJobSchema,
    runtimeWorkloadContract,
    runtimeWorkloadFlagEvaluationSchema,
    runtimeWorkloadFlagsContract,
    runtimeWorkloadFlagsQuerySchema,
    runtimeWorkloadJobEnqueueBodySchema,
    runtimeWorkloadJobEnqueueContract,
    runtimeWorkloadJobGetContract,
    runtimeWorkloadJobRunSchema,
    runtimeWorkloadJobRunsContract,
    runtimeWorkloadJobScheduleSchema,
    runtimeWorkloadJobsContract,
} from './index'

/**
 * The workload surface is the runtime service's own read mirror of the node
 * runtime app. Path typos would surface as 404s, so the routes are pinned.
 */
type OpenApiMeta = {
    readonly prefix?: string
    readonly path?: string
    readonly method?: string
}

function routes(node: unknown, prefix = ''): string[] {
    if (node === null || typeof node !== 'object') return []
    const meta = (
        node as { '~orpc'?: { meta?: { '~openapi'?: OpenApiMeta } } }
    )['~orpc']?.meta?.['~openapi']
    const effectivePrefix = meta?.prefix ?? prefix
    if (meta?.method !== undefined) {
        const path = `${effectivePrefix}${meta.path ?? ''}`
            .replace(/\{[^}]+\}/g, '{}')
            .replace(/\/$/, '')
        return [`${meta.method} ${path}`]
    }
    return Object.entries(node as Record<string, unknown>).flatMap(
        ([key, child]) =>
            key === '~orpc' ? [] : routes(child, effectivePrefix)
    )
}

const STANDARD_ERROR_CODES = [
    'NOT_FOUND',
    'BAD_REQUEST',
    'CONFLICT',
    'UNAUTHORIZED',
    'FORBIDDEN',
    'FAILED_DEPENDENCY',
    'BAD_GATEWAY',
]

const keys = routes(runtimeWorkloadContract).sort()

function inputStandardSchema(contract: unknown): {
    validate: (input: unknown) => Promise<{
        issues?: unknown
        value?: {
            query?: { limit?: unknown }
            params?: { id?: unknown }
            command?: unknown
        }
    }>
} {
    const descriptor = (
        contract as {
            '~orpc': {
                inputSchemas: readonly {
                    '~standard': {
                        validate: (input: unknown) => Promise<{
                            issues?: unknown
                            value?: {
                                query?: { limit?: unknown }
                                params?: { id?: unknown }
                                command?: unknown
                            }
                        }>
                    }
                }[]
            }
        }
    )['~orpc']
    const schema = descriptor.inputSchemas[0]
    if (schema === undefined) {
        throw new Error('the contract declares no input schema')
    }
    return schema['~standard']
}

function errorCodes(contract: unknown): string[] {
    const errorMap = (
        contract as { '~orpc'?: { errorMap?: Record<string, unknown> } }
    )['~orpc']?.errorMap
    expect(errorMap).toBeDefined()
    return Object.keys(errorMap ?? {})
}

describe('runtime workload contract mapping', () => {
    it('pins the workload flags, jobs and job-runs GET routes', () => {
        expect(keys).toEqual([
            'GET /workload/flags',
            'GET /workload/jobs',
            'GET /workload/jobs/{}',
            'GET /workload/jobs/{}/runs',
            'POST /workload/jobs',
        ])
    })
})

describe('runtime workload contract validation', () => {
    it('validates flags query keys and subjectId bounds', async () => {
        const schema = inputStandardSchema(runtimeWorkloadFlagsContract)

        expect(
            (await schema.validate({ query: { keys: 'a,b', subjectId: 'u' } }))
                .issues
        ).toBeUndefined()
        expect((await schema.validate({ query: {} })).issues).toBeUndefined()
        expect(
            (await schema.validate({ query: { keys: 'x'.repeat(1_001) } }))
                .issues
        ).toBeDefined()
        expect(
            (await schema.validate({ query: { subjectId: '' } })).issues
        ).toBeDefined()
        expect(
            (
                await schema.validate({
                    query: { subjectId: 'x'.repeat(257) },
                })
            ).issues
        ).toBeDefined()
        expect(
            runtimeWorkloadFlagsQuerySchema.safeParse({ keys: 'a,b' }).success
        ).toBe(true)
    })

    it('accepts the empty object for the jobs list', async () => {
        const schema = inputStandardSchema(runtimeWorkloadJobsContract)
        expect((await schema.validate({})).issues).toBeUndefined()
    })

    it('coerces and defaults the job runs limit and rejects out-of-range values', async () => {
        const schema = inputStandardSchema(runtimeWorkloadJobRunsContract)

        const defaulted = await schema.validate({
            params: { id: 'job-1' },
            query: {},
        })
        expect(defaulted.issues).toBeUndefined()
        expect(defaulted.value?.query?.limit).toBe(50)

        const coerced = await schema.validate({
            params: { id: 'job-1' },
            query: { limit: '10' },
        })
        expect(coerced.issues).toBeUndefined()
        expect(coerced.value?.query?.limit).toBe(10)

        expect(
            (
                await schema.validate({
                    params: { id: 'job-1' },
                    query: { limit: 0 },
                })
            ).issues
        ).toBeDefined()
        expect(
            (
                await schema.validate({
                    params: { id: 'job-1' },
                    query: { limit: 201 },
                })
            ).issues
        ).toBeDefined()
        expect(
            (
                await schema.validate({
                    params: { id: '' },
                    query: {},
                })
            ).issues
        ).toBeDefined()
    })

    it('validates workload app job enqueue body and get params', async () => {
        const enqueue = inputStandardSchema(runtimeWorkloadJobEnqueueContract)
        const valid = await enqueue.validate({
            command: 'bun run backup',
            payload: { dryRun: false },
            idempotencyKey: 'backup-1',
            timeoutSeconds: 60,
        })
        expect(valid.issues).toBeUndefined()
        expect(valid.value?.command).toBe('bun run backup')
        for (const invalid of [
            {},
            { command: '  ' },
            { command: 'x'.repeat(1025) },
            { command: 'echo hi', timeoutSeconds: 0 },
            { command: 'echo hi', timeoutSeconds: 3601 },
            { command: 'echo hi', idempotencyKey: 'x'.repeat(201) },
            { command: 'echo hi', unknown: true },
        ]) {
            expect(
                (await enqueue.validate(invalid)).issues,
                JSON.stringify(invalid)
            ).toBeDefined()
        }
        expect(
            runtimeWorkloadJobEnqueueBodySchema.safeParse({
                command: 'echo hi',
            }).success
        ).toBe(true)

        const get = inputStandardSchema(runtimeWorkloadJobGetContract)
        expect(
            (await get.validate({ params: { id: 'job-1' } })).issues
        ).toBeUndefined()
        expect(
            (await get.validate({ params: { id: '' } })).issues
        ).toBeDefined()

        expect(
            runtimeWorkloadAppJobSchema.safeParse({
                id: 'job-1',
                serviceId: 'svc-1',
                deploymentId: 'dep-1',
                status: 'queued',
                command: 'echo hi',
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
            }).success
        ).toBe(true)
        expect(
            runtimeWorkloadAppJobSchema.safeParse({ id: 'job-1' }).success
        ).toBe(false)
    })

    it('keeps the flag evaluation and job wire shapes', () => {
        expect(
            runtimeWorkloadFlagEvaluationSchema.safeParse({
                key: 'new-ui',
                value: true,
                kind: 'boolean',
                source: 'flag',
                reason: 'matched',
                flagId: null,
                scopeKind: null,
            }).success
        ).toBe(true)
        expect(
            runtimeWorkloadJobScheduleSchema.safeParse({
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
            }).success
        ).toBe(true)
        expect(
            runtimeWorkloadJobRunSchema.safeParse({
                id: 'run-1',
                scheduleId: 'job-1',
                status: 'queued',
                trigger: 'manual',
                actor: 'user-1',
                scheduledFor: null,
                attempt: 1,
                hasLogs: false,
                startedAt: null,
                finishedAt: null,
                exitCode: null,
                containerId: null,
                error: null,
                createdAt: '2026-01-01T00:00:00.000Z',
            }).success
        ).toBe(true)
    })

    it('declares the standard domain error codes on every procedure', () => {
        for (const contract of [
            runtimeWorkloadFlagsContract,
            runtimeWorkloadJobsContract,
            runtimeWorkloadJobRunsContract,
            runtimeWorkloadJobEnqueueContract,
            runtimeWorkloadJobGetContract,
        ]) {
            expect(errorCodes(contract)).toEqual(
                expect.arrayContaining([...STANDARD_ERROR_CODES])
            )
        }
    })
})
