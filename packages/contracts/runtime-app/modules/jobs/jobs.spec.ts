import { OpenAPIGenerator } from '@orpc/openapi'
import { ZodToJsonSchemaConverter } from '@orpc/zod'
import { describe, expect, it } from 'vitest'

import { runtimeJobsContract } from './index'
import {
    runtimeAppJobSchema,
    runtimeJobEnqueueBodySchema,
    runtimeJobRunSchema,
    runtimeJobScheduleSchema,
    runtimeJobStepSchema,
    runtimeJobsEnqueueContract,
    runtimeJobsGetContract,
    runtimeJobsListContract,
    runtimeJobsListRunsContract,
} from './jobs'

const JOBS_PATH = '/v1/jobs'
const RUNS_PATH = '/v1/jobs/{id}/runs'

const SCHEDULE_FIELDS = [
    'id',
    'serviceId',
    'name',
    'enabled',
    'kind',
    'expression',
    'timezone',
    'overlap',
    'command',
    'steps',
    'retries',
    'pausedAt',
    'pausedBy',
    'missedRunPolicy',
    'retryBackoffSeconds',
    'timeoutSeconds',
    'ttlSeconds',
    'rowVersion',
    'refusal',
    'nextRunAt',
    'createdAt',
    'updatedAt',
]

const RUN_FIELDS = [
    'id',
    'scheduleId',
    'status',
    'trigger',
    'actor',
    'scheduledFor',
    'attempt',
    'hasLogs',
    'startedAt',
    'finishedAt',
    'exitCode',
    'containerId',
    'error',
    'createdAt',
]

const STEP_FIELDS = ['name', 'image', 'command', 'timeoutSeconds']

const APP_JOB_FIELDS = [
    'id',
    'serviceId',
    'deploymentId',
    'status',
    'command',
    'result',
    'error',
    'attempt',
    'maxAttempts',
    'timeoutSeconds',
    'ttlSeconds',
    'createdAt',
    'startedAt',
    'finishedAt',
    'expiresAt',
]

const STANDARD_ERROR_CODES = [
    'NOT_FOUND',
    'BAD_REQUEST',
    'CONFLICT',
    'UNAUTHORIZED',
    'FORBIDDEN',
    'FAILED_DEPENDENCY',
    'BAD_GATEWAY',
]

const SCHEDULE = {
    id: 'job-1',
    serviceId: 'svc-1',
    name: 'nightly',
    enabled: true,
    kind: 'cron',
    expression: '0 3 * * *',
    timezone: 'UTC',
    overlap: 'skip',
    command: 'bun run nightly',
    steps: null,
    retries: 2,
    pausedAt: null,
    pausedBy: null,
    missedRunPolicy: 'skip',
    retryBackoffSeconds: 30,
    timeoutSeconds: 600,
    ttlSeconds: 3600,
    rowVersion: 1,
    refusal: null,
    nextRunAt: '2026-01-02T03:00:00.000Z',
    createdAt: '2026-01-01T00:00:00.000Z',
    updatedAt: '2026-01-01T00:00:00.000Z',
}

const RUN = {
    id: 'run-1',
    scheduleId: 'job-1',
    status: 'success',
    trigger: 'clock',
    actor: null,
    scheduledFor: '2026-01-02T03:00:00.000Z',
    attempt: 1,
    hasLogs: true,
    startedAt: '2026-01-02T03:00:01.000Z',
    finishedAt: '2026-01-02T03:00:05.000Z',
    exitCode: 0,
    containerId: 'container-1',
    error: null,
    createdAt: '2026-01-02T03:00:00.000Z',
}

const APP_JOB = {
    id: 'app-job-1',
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

const document = (await new OpenAPIGenerator({
    converters: [new ZodToJsonSchemaConverter()],
}).generate(runtimeJobsContract, {
    base: { info: { title: 'Deployer runtime', version: '1' } },
})) as unknown as Record<string, any>

function dereference(schema: Record<string, any>): Record<string, any> {
    const ref: unknown = schema.$ref
    if (typeof ref !== 'string') {
        return schema
    }

    const name = ref.split('/').pop() ?? ''
    const target = document.components?.schemas?.[name]
    expect(target).toBeDefined()
    return target
}

function operationFor(
    path: string,
    method: 'get' | 'post' = 'get'
): Record<string, any> {
    const operation = document.paths?.[path]?.[method]
    expect(operation).toBeDefined()
    return operation
}

function operationAt(path: string): Record<string, any> {
    return operationFor(path, 'get')
}

function responseSchema(
    path: string,
    method: 'get' | 'post' = 'get'
): Record<string, any> {
    const content = operationFor(path, method).responses?.['200']?.content
    const schema = content?.['application/json']?.schema
    expect(schema).toBeDefined()
    return dereference(schema)
}

function inputStandardSchema(contract: unknown): {
    validate: (input: unknown) => Promise<{
        issues?: unknown
        value?: Record<string, any>
    }>
} {
    const descriptor = (
        contract as {
            '~orpc': {
                inputSchemas: readonly {
                    '~standard': {
                        validate: (input: unknown) => Promise<{
                            issues?: unknown
                            value?: Record<string, any>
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

describe('runtime jobs contract', () => {
    it('serves the list on /v1/jobs and runs on /v1/jobs/{id}/runs', () => {
        expect(operationAt(JOBS_PATH)).toBeDefined()
        expect(operationAt(RUNS_PATH)).toBeDefined()
    })

    it('documents the jobs response fields as required', () => {
        const schema = responseSchema(JOBS_PATH)

        expect(Object.keys(schema.properties).sort()).toEqual(['jobs'])
        expect((schema.required ?? []).sort()).toEqual(['jobs'])

        const items = dereference(schema.properties.jobs.items)
        expect(Object.keys(items.properties).sort()).toEqual(
            [...SCHEDULE_FIELDS].sort()
        )
        expect((items.required ?? []).sort()).toEqual(
            [...SCHEDULE_FIELDS].sort()
        )
    })

    it('documents the runs response fields as required', () => {
        const schema = responseSchema(RUNS_PATH)

        expect(Object.keys(schema.properties).sort()).toEqual(['runs'])
        expect((schema.required ?? []).sort()).toEqual(['runs'])

        const items = dereference(schema.properties.runs.items)
        expect(Object.keys(items.properties).sort()).toEqual(
            [...RUN_FIELDS].sort()
        )
        expect((items.required ?? []).sort()).toEqual([...RUN_FIELDS].sort())
    })

    it('serves enqueue on POST /v1/jobs and get on GET /v1/jobs/{id}', () => {
        expect(operationFor(JOBS_PATH, 'post')).toBeDefined()
        expect(operationFor('/v1/jobs/{id}', 'get')).toBeDefined()
        const enqueueSchema = responseSchema(JOBS_PATH, 'post')
        expect(Object.keys(enqueueSchema.properties).sort()).toEqual(
            [...APP_JOB_FIELDS].sort()
        )
        expect((enqueueSchema.required ?? []).sort()).toEqual(
            [...APP_JOB_FIELDS].sort()
        )
        const getSchema = responseSchema('/v1/jobs/{id}', 'get')
        expect(Object.keys(getSchema.properties).sort()).toEqual(
            [...APP_JOB_FIELDS].sort()
        )
        const getParams = operationFor('/v1/jobs/{id}', 'get')
            .parameters as Record<string, any>[]
        expect(
            getParams.find((parameter) => parameter.name === 'id')
        ).toMatchObject({ in: 'path', required: true })
    })

    it('validates the enqueue body and get path params', async () => {
        const enqueue = inputStandardSchema(runtimeJobsEnqueueContract)
        expect(
            (
                await enqueue.validate({
                    command: 'bun run backup',
                    payload: { dryRun: false },
                    idempotencyKey: 'backup-1',
                    timeoutSeconds: 60,
                })
            ).issues
        ).toBeUndefined()
        expect(
            (await enqueue.validate({ command: 'echo hi' })).issues
        ).toBeUndefined()
        for (const invalid of [
            {},
            { command: '   ' },
            { command: 'x'.repeat(1025) },
            { command: 'echo hi', payload: [] },
            { command: 'echo hi', timeoutSeconds: 0 },
            { command: 'echo hi', timeoutSeconds: 3601 },
            { command: 'echo hi', idempotencyKey: '' },
            { command: 'echo hi', idempotencyKey: 'x'.repeat(201) },
            { command: 'echo hi', extra: true },
        ]) {
            expect(
                (await enqueue.validate(invalid)).issues,
                JSON.stringify(invalid)
            ).toBeDefined()
        }

        const get = inputStandardSchema(runtimeJobsGetContract)
        expect(
            (await get.validate({ params: { id: 'job-1' } })).issues
        ).toBeUndefined()
        expect(
            (await get.validate({ params: { id: '' } })).issues
        ).toBeDefined()

        expect(
            runtimeJobEnqueueBodySchema.safeParse({ command: 'echo hi' })
                .success
        ).toBe(true)
        expect(runtimeAppJobSchema.safeParse(APP_JOB).success).toBe(true)
        expect(
            runtimeAppJobSchema.safeParse({ ...APP_JOB, status: 'paused' })
                .success
        ).toBe(false)
        expect(
            runtimeAppJobSchema.safeParse({
                ...APP_JOB,
                status: 'failed',
                error: 'boom',
                result: { exitCode: 1 },
            }).success
        ).toBe(true)
    })

    it('documents the id path parameter and bounded limit query parameter', () => {
        const parameters = operationAt(RUNS_PATH).parameters as Record<
            string,
            any
        >[]

        expect(
            parameters.find((parameter) => parameter.name === 'id')
        ).toMatchObject({ in: 'path', required: true })
        expect(
            parameters.find((parameter) => parameter.name === 'limit')
        ).toMatchObject({
            in: 'query',
            schema: {
                type: 'integer',
                minimum: 1,
                maximum: 200,
                default: 50,
            },
        })
    })

    it('accepts the empty object for jobs list', async () => {
        const schema = inputStandardSchema(runtimeJobsListContract)
        expect((await schema.validate({})).issues).toBeUndefined()
    })

    it('coerces and defaults the run limit and rejects out-of-range values', async () => {
        const schema = inputStandardSchema(runtimeJobsListRunsContract)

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

    it('validates job steps, schedules and runs', () => {
        expect(Object.keys(runtimeJobStepSchema.shape).sort()).toEqual(
            [...STEP_FIELDS].sort()
        )
        expect(
            runtimeJobStepSchema.safeParse({
                name: 'migrate',
                image: null,
                command: 'bun run migrate',
                timeoutSeconds: 60,
            }).success
        ).toBe(true)
        expect(
            runtimeJobStepSchema.safeParse({
                name: 'migrate',
                image: null,
                command: null,
                timeoutSeconds: null,
            }).success
        ).toBe(true)

        expect(runtimeJobScheduleSchema.safeParse(SCHEDULE).success).toBe(true)
        expect(
            runtimeJobScheduleSchema.safeParse({ ...SCHEDULE, kind: 'once' })
                .success
        ).toBe(false)
        expect(
            runtimeJobScheduleSchema.safeParse({
                ...SCHEDULE,
                overlap: 'queue',
            }).success
        ).toBe(false)
        expect(
            runtimeJobScheduleSchema.safeParse({
                ...SCHEDULE,
                missedRunPolicy: 'run_all',
            }).success
        ).toBe(false)

        expect(runtimeJobRunSchema.safeParse(RUN).success).toBe(true)
        expect(
            runtimeJobRunSchema.safeParse({ ...RUN, status: 'cancelled' })
                .success
        ).toBe(false)
        expect(
            runtimeJobRunSchema.safeParse({ ...RUN, trigger: 'retry' }).success
        ).toBe(false)
        expect(
            runtimeJobRunSchema.safeParse({ ...RUN, attempt: 0 }).success
        ).toBe(false)
    })

    it('declares the standard domain error codes on every procedure', () => {
        for (const contract of [
            runtimeJobsListContract,
            runtimeJobsListRunsContract,
            runtimeJobsEnqueueContract,
            runtimeJobsGetContract,
        ]) {
            expect(errorCodes(contract)).toEqual(
                expect.arrayContaining([...STANDARD_ERROR_CODES])
            )
        }
    })
})
