import z from 'zod/v4'

import { standard, standardDomainErrorContracts } from '@deployer/orpc-utils'

/** One ordered step of a multi-step job schedule. */
export const runtimeJobStepSchema = z.object({
    name: z.string(),
    image: z.string().nullable(),
    command: z.string().nullable(),
    timeoutSeconds: z.number().int().nullable(),
})
export type RuntimeJobStep = z.output<typeof runtimeJobStepSchema>

/** One job schedule visible to the calling workload. */
export const runtimeJobScheduleSchema = z.object({
    id: z.string(),
    serviceId: z.string(),
    name: z.string(),
    enabled: z.boolean(),
    kind: z.enum(['cron', 'interval']),
    expression: z.string(),
    timezone: z.string(),
    overlap: z.enum(['skip', 'allow', 'replace']),
    command: z.string().nullable(),
    steps: z.array(runtimeJobStepSchema).nullable(),
    retries: z.number().int(),
    pausedAt: z.string().nullable(),
    pausedBy: z.string().nullable(),
    missedRunPolicy: z.enum(['skip', 'run_once']),
    retryBackoffSeconds: z.number().int(),
    timeoutSeconds: z.number().int(),
    ttlSeconds: z.number().int(),
    rowVersion: z.number().int(),
    refusal: z.string().nullable(),
    nextRunAt: z.string().nullable(),
    createdAt: z.string(),
    updatedAt: z.string(),
})
export type RuntimeJobSchedule = z.output<typeof runtimeJobScheduleSchema>

/** One execution of a job schedule. */
export const runtimeJobRunSchema = z.object({
    id: z.string(),
    scheduleId: z.string(),
    status: z.enum(['queued', 'running', 'success', 'failed', 'skipped']),
    trigger: z.enum(['clock', 'manual', 'webhook']),
    actor: z.string().nullable(),
    scheduledFor: z.string().nullable(),
    attempt: z.number().int().min(1),
    hasLogs: z.boolean(),
    startedAt: z.string().nullable(),
    finishedAt: z.string().nullable(),
    exitCode: z.number().int().nullable(),
    containerId: z.string().nullable(),
    error: z.string().nullable(),
    createdAt: z.string(),
})
export type RuntimeJobRun = z.output<typeof runtimeJobRunSchema>

export const runtimeJobRunsQuerySchema = z.object({
    limit: z.coerce.number().int().min(1).max(200).default(50),
})
export type RuntimeJobRunsQuery = z.output<typeof runtimeJobRunsQuerySchema>

export const runtimeJobsListContract = standard
    .zod(runtimeJobScheduleSchema, 'runtimeJobSchedule')
    .list()
    .path('/v1/jobs')
    .input(z.object({}))
    .output(z.object({ jobs: z.array(runtimeJobScheduleSchema) }))
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

export const runtimeJobsListRunsContract = standard
    .zod(runtimeJobRunSchema, 'runtimeJobRun')
    .read()
    .path('/v1/jobs/{id}/runs')
    .input((b) =>
        b
            .params(z.object({ id: z.string().min(1) }))
            .query(runtimeJobRunsQuerySchema)
    )
    .output(z.object({ runs: z.array(runtimeJobRunSchema) }))
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

/** Durable status of one enqueued app job. */
export const runtimeJobStatusSchema = z.enum([
    'queued',
    'running',
    'succeeded',
    'failed',
    'cancelled',
    'expired',
])
export type RuntimeJobStatus = z.output<typeof runtimeJobStatusSchema>

/** One durable one-shot app job. Result and error are bounded and never carry env values. */
export const runtimeAppJobSchema = z.object({
    id: z.string(),
    serviceId: z.string(),
    deploymentId: z.string().nullable(),
    status: runtimeJobStatusSchema,
    command: z.string(),
    result: z.json().nullable(),
    error: z.string().nullable(),
    attempt: z.number().int().min(1),
    maxAttempts: z.number().int().min(1),
    timeoutSeconds: z.number().int(),
    ttlSeconds: z.number().int(),
    createdAt: z.string(),
    startedAt: z.string().nullable(),
    finishedAt: z.string().nullable(),
    expiresAt: z.string(),
})
export type RuntimeAppJob = z.output<typeof runtimeAppJobSchema>

/** Enqueue body: bounded command and JSON object; serialized payload is capped at 16 KiB by the service. */
export const runtimeJobEnqueueBodySchema = z
    .object({
        command: z.string().trim().min(1).max(1024),
        payload: z.record(z.string(), z.json()).default({}),
        idempotencyKey: z.string().trim().min(1).max(200).optional(),
        timeoutSeconds: z.number().int().min(1).max(3600).optional(),
    })
    .strict()
export type RuntimeJobEnqueueBody = z.output<typeof runtimeJobEnqueueBodySchema>

/**
 * Enqueue a durable one-shot job for the workload's own service. The row is
 * persisted `queued` and the surviving response is that row (or the existing
 * `idempotencyKey` match); execution and polling happen through `jobs.get`.
 */
export const runtimeJobsEnqueueContract = standard
    .zod(runtimeAppJobSchema, 'runtimeAppJob')
    .create()
    .path('/v1/jobs')
    .input((b) => b.body(runtimeJobEnqueueBodySchema))
    .output(runtimeAppJobSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

/** Read one enqueued app job of the workload's own service. */
export const runtimeJobsGetContract = standard
    .zod(runtimeAppJobSchema, 'runtimeAppJob')
    .read()
    .path('/v1/jobs/{id}')
    .input((b) => b.params(z.object({ id: z.string().min(1) })))
    .output(runtimeAppJobSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()
