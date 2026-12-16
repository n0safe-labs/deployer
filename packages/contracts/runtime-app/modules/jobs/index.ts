import { oc } from '@orpc/contract'
import z from 'zod/v4'

import {
    RouteBuilder,
    standard,
    ZodPluginTransformer,
} from '@deployer/orpc-utils'

import { runtimeErrorContracts } from '../meta/protocol'

export const RUNTIME_JOB_NAME_MAX_LENGTH = 128
export const RUNTIME_JOB_PAYLOAD_MAX_BYTES = 64 * 1024
export const RUNTIME_JOB_MAX_ATTEMPTS_DEFAULT = 3
export const RUNTIME_JOB_MAX_ATTEMPTS_MAX = 10
export const RUNTIME_JOB_TTL_MIN_SECONDS = 30
export const RUNTIME_JOB_TTL_MAX_SECONDS = 7 * 24 * 3600
export const RUNTIME_JOB_TTL_DEFAULT_SECONDS = 3600
export const RUNTIME_JOB_TIMEOUT_MIN_MS = 100
export const RUNTIME_JOB_TIMEOUT_MAX_MS = 300000
export const RUNTIME_JOB_TIMEOUT_DEFAULT_MS = 30000
export const RUNTIME_JOB_AWAIT_TIMEOUT_MIN_MS = 100
export const RUNTIME_JOB_AWAIT_TIMEOUT_MAX_MS = 30000
export const RUNTIME_JOB_AWAIT_TIMEOUT_DEFAULT_MS = 5000

export const runtimeJobStatusSchema = z.enum([
    'queued',
    'leased',
    'completed',
    'failed',
    'cancelled',
])

export const runtimeJobSchema = z.object({
    id: z.uuid(),
    serviceId: z.string(),
    deploymentId: z.string(),
    environment: z.string(),
    workloadId: z.string(),
    name: z.string(),
    status: runtimeJobStatusSchema,
    payload: z.record(z.string(), z.unknown()),
    attempts: z.number().int().nonnegative(),
    maxAttempts: z.number().int().positive(),
    timeoutMs: z.number().int().positive(),
    ttlSeconds: z.number().int().positive(),
    runAt: z.iso.datetime(),
    expiresAt: z.iso.datetime(),
    leaseOwner: z.string().nullable(),
    leaseExpiresAt: z.iso.datetime().nullable(),
    result: z.unknown().nullable(),
    error: z.string().nullable(),
    completedAt: z.iso.datetime().nullable(),
    cancelledAt: z.iso.datetime().nullable(),
    createdAt: z.iso.datetime(),
    updatedAt: z.iso.datetime(),
})

export type RuntimeJob = z.infer<typeof runtimeJobSchema>

export const runtimeJobEnqueueInputSchema = z
    .object({
        name: z
            .string()
            .trim()
            .min(1)
            .max(RUNTIME_JOB_NAME_MAX_LENGTH)
            .regex(/^[A-Za-z0-9][A-Za-z0-9._-]*$/),
        payload: z.record(z.string(), z.unknown()).default({}),
        maxAttempts: z
            .number()
            .int()
            .min(1)
            .max(RUNTIME_JOB_MAX_ATTEMPTS_MAX)
            .default(RUNTIME_JOB_MAX_ATTEMPTS_DEFAULT),
        timeoutMs: z
            .number()
            .int()
            .min(RUNTIME_JOB_TIMEOUT_MIN_MS)
            .max(RUNTIME_JOB_TIMEOUT_MAX_MS)
            .default(RUNTIME_JOB_TIMEOUT_DEFAULT_MS),
        ttlSeconds: z
            .number()
            .int()
            .min(RUNTIME_JOB_TTL_MIN_SECONDS)
            .max(RUNTIME_JOB_TTL_MAX_SECONDS)
            .default(RUNTIME_JOB_TTL_DEFAULT_SECONDS),
    })
    .strict()

export type RuntimeJobEnqueueInput = z.input<
    typeof runtimeJobEnqueueInputSchema
>

export const runtimeJobsListQuerySchema = z.object({
    status: runtimeJobStatusSchema.optional(),
    limit: z.coerce.number().int().min(1).max(100).default(50),
    cursor: z.string().min(1).max(256).optional(),
})

export const runtimeJobsListSchema = z.object({
    serviceId: z.string(),
    deploymentId: z.string(),
    environment: z.string(),
    jobs: z.array(runtimeJobSchema),
    nextCursor: z.string().nullable(),
    truncated: z.boolean(),
    generatedAt: z.iso.datetime(),
})

export type RuntimeJobsList = z.infer<typeof runtimeJobsListSchema>

export const runtimeJobAwaitInputSchema = z
    .object({
        timeoutMs: z
            .number()
            .int()
            .min(RUNTIME_JOB_AWAIT_TIMEOUT_MIN_MS)
            .max(RUNTIME_JOB_AWAIT_TIMEOUT_MAX_MS)
            .default(RUNTIME_JOB_AWAIT_TIMEOUT_DEFAULT_MS),
    })
    .strict()

export type RuntimeJobAwaitInput = z.input<typeof runtimeJobAwaitInputSchema>

export const runtimeJobIdParamsSchema = z.object({
    jobId: z.uuid(),
})

export const runtimeJobsListContract = standard
    .zod(runtimeJobsListSchema, 'runtimeJobsList')
    .list()
    .path('/v1/jobs')
    .input((b) => b.query(runtimeJobsListQuerySchema))
    .output(runtimeJobsListSchema)
    .errors((e) => [...runtimeErrorContracts(e)])
    .build()

export const runtimeJobGetContract = standard
    .zod(runtimeJobSchema, 'runtimeJob')
    .list()
    .path('/v1/jobs/{jobId}')
    .input((b) => b.params(runtimeJobIdParamsSchema))
    .output(runtimeJobSchema)
    .errors((e) => [...runtimeErrorContracts(e)])
    .build()

export const runtimeJobCreateContract = new RouteBuilder({
    method: 'POST',
    path: '/v1/jobs',
})
    .input((b) => b.body(runtimeJobEnqueueInputSchema))
    .output(runtimeJobSchema)
    .errors((e) => [...runtimeErrorContracts(e)])
    .build()

export const runtimeJobAwaitContract = new RouteBuilder({
    method: 'POST',
    path: '/v1/jobs/{jobId}/await',
    use: new ZodPluginTransformer(),
})
    .input((b) =>
        b.params(runtimeJobIdParamsSchema).body(runtimeJobAwaitInputSchema)
    )
    .output(runtimeJobSchema)
    .errors((e) => [...runtimeErrorContracts(e)])
    .build()

export const runtimeJobCancelContract = new RouteBuilder({
    method: 'DELETE',
    path: '/v1/jobs/{jobId}',
    use: new ZodPluginTransformer(),
})
    .input((b) => b.params(runtimeJobIdParamsSchema))
    .output(runtimeJobSchema)
    .errors((e) => [...runtimeErrorContracts(e)])
    .build()

export const runtimeJobsContract = oc.router({
    list: runtimeJobsListContract,
    get: runtimeJobGetContract,
    create: runtimeJobCreateContract,
    await: runtimeJobAwaitContract,
    cancel: runtimeJobCancelContract,
})

export type RuntimeJobsContract = typeof runtimeJobsContract
