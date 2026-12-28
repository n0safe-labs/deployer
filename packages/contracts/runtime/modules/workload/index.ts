import { oc } from '@orpc/contract'
import z from 'zod/v4'

import { standard, standardDomainErrorContracts } from '@deployer/orpc-utils'

/**
 * Workload-facing read contracts served by the runtime service.
 *
 * These mirror the node runtime app's config/flags/jobs wire shapes locally;
 * the runtime contract package must not import the runtime-app contract
 * package.
 */

export const runtimeWorkloadFeatureFlagValueSchema = z.union([
    z.boolean(),
    z.string(),
    z.number(),
    z.record(z.string(), z.unknown()),
    z.array(z.unknown()),
])
export type RuntimeWorkloadFeatureFlagValue = z.output<
    typeof runtimeWorkloadFeatureFlagValueSchema
>

export const runtimeWorkloadFlagEvaluationSchema = z.object({
    key: z.string(),
    value: runtimeWorkloadFeatureFlagValueSchema,
    kind: z.enum(['boolean', 'string', 'number', 'json']),
    source: z.enum(['flag', 'fallback']),
    reason: z.enum([
        'matched',
        'rollout_excluded',
        'unknown',
        'disabled',
        'kind_mismatch',
    ]),
    flagId: z.string().nullable(),
    scopeKind: z
        .enum(['platform', 'project', 'environment', 'service'])
        .nullable(),
})
export type RuntimeWorkloadFlagEvaluation = z.output<
    typeof runtimeWorkloadFlagEvaluationSchema
>

export const runtimeWorkloadFlagsQuerySchema = z.object({
    keys: z.string().max(1000).optional(),
    subjectId: z.string().min(1).max(256).optional(),
})
export type RuntimeWorkloadFlagsQuery = z.output<
    typeof runtimeWorkloadFlagsQuerySchema
>

export const runtimeWorkloadFlagsEvaluationsSchema = z.object({
    evaluations: z.array(runtimeWorkloadFlagEvaluationSchema),
    generatedAt: z.string(),
})
export type RuntimeWorkloadFlagsEvaluations = z.output<
    typeof runtimeWorkloadFlagsEvaluationsSchema
>

export const runtimeWorkloadJobStepSchema = z.object({
    name: z.string(),
    image: z.string().nullable(),
    command: z.string().nullable(),
    timeoutSeconds: z.number().int().nullable(),
})
export type RuntimeWorkloadJobStep = z.output<
    typeof runtimeWorkloadJobStepSchema
>

export const runtimeWorkloadJobScheduleSchema = z.object({
    id: z.string(),
    serviceId: z.string(),
    name: z.string(),
    enabled: z.boolean(),
    kind: z.enum(['cron', 'interval']),
    expression: z.string(),
    timezone: z.string(),
    overlap: z.enum(['skip', 'allow', 'replace']),
    command: z.string().nullable(),
    steps: z.array(runtimeWorkloadJobStepSchema).nullable(),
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
export type RuntimeWorkloadJobSchedule = z.output<
    typeof runtimeWorkloadJobScheduleSchema
>

export const runtimeWorkloadJobRunSchema = z.object({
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
export type RuntimeWorkloadJobRun = z.output<typeof runtimeWorkloadJobRunSchema>

export const runtimeWorkloadJobRunsQuerySchema = z.object({
    limit: z.coerce.number().int().min(1).max(200).default(50),
})
export type RuntimeWorkloadJobRunsQuery = z.output<
    typeof runtimeWorkloadJobRunsQuerySchema
>

export const runtimeWorkloadFlagsContract = standard
    .zod(
        runtimeWorkloadFlagsEvaluationsSchema,
        'runtimeWorkloadFlagsEvaluations'
    )
    .list()
    .path('/workload/flags')
    .input((b) => b.query(runtimeWorkloadFlagsQuerySchema))
    .output(runtimeWorkloadFlagsEvaluationsSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

export const runtimeWorkloadJobsContract = standard
    .zod(runtimeWorkloadJobScheduleSchema, 'runtimeWorkloadJobSchedule')
    .list()
    .path('/workload/jobs')
    .input(z.object({}))
    .output(z.object({ jobs: z.array(runtimeWorkloadJobScheduleSchema) }))
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

export const runtimeWorkloadJobRunsContract = standard
    .zod(runtimeWorkloadJobRunSchema, 'runtimeWorkloadJobRun')
    .read()
    .path('/workload/jobs/{id}/runs')
    .input((b) =>
        b
            .params(z.object({ id: z.string().min(1) }))
            .query(runtimeWorkloadJobRunsQuerySchema)
    )
    .output(z.object({ runs: z.array(runtimeWorkloadJobRunSchema) }))
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

export const runtimeWorkloadAppJobStatusSchema = z.enum([
    'queued',
    'running',
    'succeeded',
    'failed',
    'cancelled',
    'expired',
])
export type RuntimeWorkloadAppJobStatus = z.output<
    typeof runtimeWorkloadAppJobStatusSchema
>

export const runtimeWorkloadAppJobSchema = z.object({
    id: z.string(),
    serviceId: z.string(),
    deploymentId: z.string().nullable(),
    status: runtimeWorkloadAppJobStatusSchema,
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
export type RuntimeWorkloadAppJob = z.output<typeof runtimeWorkloadAppJobSchema>

export const runtimeWorkloadJobEnqueueBodySchema = z
    .object({
        command: z.string().trim().min(1).max(1024),
        payload: z.record(z.string(), z.json()).default({}),
        idempotencyKey: z.string().trim().min(1).max(200).optional(),
        timeoutSeconds: z.number().int().min(1).max(3600).optional(),
    })
    .strict()
export type RuntimeWorkloadJobEnqueueBody = z.output<
    typeof runtimeWorkloadJobEnqueueBodySchema
>

/** POST /workload/jobs — durable one-shot app job enqueue (scope jobs.run). */
export const runtimeWorkloadJobEnqueueContract = standard
    .zod(runtimeWorkloadAppJobSchema, 'runtimeWorkloadAppJob')
    .create()
    .path('/workload/jobs')
    .input((b) => b.body(runtimeWorkloadJobEnqueueBodySchema))
    .output(runtimeWorkloadAppJobSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

/** GET /workload/jobs/{id} — one app job of the token's service (scope jobs.run). */
export const runtimeWorkloadJobGetContract = standard
    .zod(runtimeWorkloadAppJobSchema, 'runtimeWorkloadAppJob')
    .read()
    .path('/workload/jobs/{id}')
    .input((b) => b.params(z.object({ id: z.string().min(1) })))
    .output(runtimeWorkloadAppJobSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

export const runtimeWorkloadContract = oc.router({
    flags: runtimeWorkloadFlagsContract,
    jobs: runtimeWorkloadJobsContract,
    jobRuns: runtimeWorkloadJobRunsContract,
    jobEnqueue: runtimeWorkloadJobEnqueueContract,
    jobGet: runtimeWorkloadJobGetContract,
})

export type RuntimeWorkloadContract = typeof runtimeWorkloadContract
