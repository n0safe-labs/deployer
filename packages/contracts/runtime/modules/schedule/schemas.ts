import z from 'zod/v4'

/**
 * The wire shape of a scheduled one-shot workload and its runs.
 *
 * `kind` decides what `expression` means: a five-field cron expression, or a duration
 * (`30s`, `15m`, `6h`, `1d`). The schedule itself is configuration, not a live resource —
 * `nextRunAt` is computed when it is read, so a client never has to re-implement cron.
 */

export const serviceScheduleKindSchema = z.enum(['cron', 'interval'])
export type ServiceScheduleKind = z.infer<typeof serviceScheduleKindSchema>

export const serviceScheduleOverlapSchema = z.enum(['skip', 'allow', 'replace'])
export type ServiceScheduleOverlap = z.infer<
    typeof serviceScheduleOverlapSchema
>

export const serviceScheduleRunStatusSchema = z.enum([
    'queued',
    'running',
    'success',
    'failed',
    'skipped',
])
export type ServiceScheduleRunStatus = z.infer<
    typeof serviceScheduleRunStatusSchema
>

export const serviceScheduleRunTriggerSchema = z.enum([
    'clock',
    'manual',
    'webhook',
])
export type ServiceScheduleRunTrigger = z.infer<
    typeof serviceScheduleRunTriggerSchema
>

/** What a due occurrence does when the clock missed its grace window. */
export const serviceScheduleMissedRunPolicySchema = z.enum(['skip', 'run_once'])
export type ServiceScheduleMissedRunPolicy = z.infer<
    typeof serviceScheduleMissedRunPolicySchema
>

export const serviceScheduleRunAttemptStatusSchema = z.enum([
    'running',
    'success',
    'failed',
    'timeout',
    'skipped',
])
export type ServiceScheduleRunAttemptStatus = z.infer<
    typeof serviceScheduleRunAttemptStatusSchema
>

export const serviceScheduleRunLogStreamSchema = z.enum([
    'stdout',
    'stderr',
    'system',
])
export type ServiceScheduleRunLogStream = z.infer<
    typeof serviceScheduleRunLogStreamSchema
>

export const serviceScheduleStepStatusSchema = z.enum([
    'success',
    'failed',
    'skipped',
])
export type ServiceScheduleStepStatus = z.infer<
    typeof serviceScheduleStepStatusSchema
>

/** One ordered step of a multi-step schedule. */
export const serviceScheduleStepSchema = z
    .object({
        name: z
            .string()
            .min(1)
            .max(64)
            .regex(
                /^[a-zA-Z0-9][a-zA-Z0-9_-]*$/,
                'letters, digits, - and _, starting with a letter or digit'
            ),
        /** Omitted runs the service's deployed image. */
        image: z
            .string()
            .trim()
            .min(1)
            .max(500)
            .regex(
                /^(?:[a-z0-9]+(?:[._-][a-z0-9]+)*(?::\d+)?\/)?[a-z0-9]+(?:[._-][a-z0-9]+)*(?:\/[a-z0-9]+(?:[._-][a-z0-9]+)*)*(?::[A-Za-z0-9_][A-Za-z0-9_.-]{0,127})?(?:@sha256:[a-f0-9]{64})?$/i,
                'not a valid container image reference'
            )
            .nullable()
            .optional(),
        /** Omitted runs the image's own entrypoint. */
        command: z.string().max(1024).nullable().optional(),
        env: z
            .record(
                z
                    .string()
                    .min(1)
                    .max(128)
                    .regex(
                        /^[A-Za-z_][A-Za-z0-9_]*$/,
                        'not a valid environment variable name'
                    ),
                z.string().max(8192)
            )
            .nullable()
            .optional(),
        timeoutSeconds: z
            .number()
            .int()
            .min(1)
            .max(86_400)
            .nullable()
            .optional(),
    })
    .strict()
export type ServiceScheduleStep = z.infer<typeof serviceScheduleStepSchema>

export const serviceSchedulePlacementProviderSchema = z.enum([
    'docker',
    'kubernetes',
    'nomad',
])
export type ServiceSchedulePlacementProvider = z.infer<
    typeof serviceSchedulePlacementProviderSchema
>

const placementNameSchema = z
    .string()
    .trim()
    .min(1)
    .max(128)
    .regex(
        /^[a-zA-Z0-9][a-zA-Z0-9._-]*$/,
        'letters, digits, ., _ and -, starting with a letter or digit'
    )

/**
 * Where a schedule's one-shot steps execute. Docker keeps the existing local
 * container / one-shot Swarm path; Kubernetes and Nomad carry placement targets
 * validated by the runtime's plan (missing required fields produce a typed
 * refusal on the run instead of a fake success).
 */
export const serviceSchedulePlacementSchema = z.discriminatedUnion('provider', [
    z.object({ provider: z.literal('docker') }).strict(),
    z
        .object({
            provider: z.literal('kubernetes'),
            clusterId: placementNameSchema.optional(),
            namespace: placementNameSchema.optional(),
            jobName: placementNameSchema.optional(),
        })
        .strict(),
    z
        .object({
            provider: z.literal('nomad'),
            clusterId: placementNameSchema.optional(),
            namespace: placementNameSchema.optional(),
            datacenter: placementNameSchema.optional(),
            jobName: placementNameSchema.optional(),
        })
        .strict(),
])
export type ServiceSchedulePlacement = z.infer<
    typeof serviceSchedulePlacementSchema
>

export const MAX_SERVICE_SCHEDULE_STEPS = 16

export const serviceScheduleStepsSchema = z
    .array(serviceScheduleStepSchema)
    .min(1)
    .max(MAX_SERVICE_SCHEDULE_STEPS)
    .superRefine((steps, ctx) => {
        const seen = new Set<string>()
        for (const [index, step] of steps.entries()) {
            if (seen.has(step.name)) {
                ctx.addIssue({
                    code: 'custom',
                    path: [index, 'name'],
                    message: `step name '${step.name}' is used more than once`,
                })
            }
            seen.add(step.name)
        }
    })

export const serviceScheduleSchema = z.object({
    id: z.uuid(),
    serviceId: z.uuid(),
    name: z.string(),
    enabled: z.boolean(),
    kind: serviceScheduleKindSchema,
    expression: z.string(),
    timezone: z.string(),
    overlap: serviceScheduleOverlapSchema,
    /** Null when the schedule is defined by `steps` instead of one command. */
    command: z.string().nullable(),
    /** Ordered steps; null/empty means the single `command` is the whole schedule. */
    steps: z.array(serviceScheduleStepSchema).nullable(),
    /** Where the one-shot runs; Docker/Swarm when absent. */
    placement: serviceSchedulePlacementSchema.optional(),
    retries: z.number().int().min(0),
    /** A paused schedule never fires; a manual run is refused until it resumes. */
    pausedAt: z.string().nullable(),
    /** Who paused it (and why, when a reason was given); null while running. */
    pausedBy: z.string().nullable(),
    missedRunPolicy: serviceScheduleMissedRunPolicySchema,
    /** Delay before a retry, doubled per attempt and capped by the executor. */
    retryBackoffSeconds: z.number().int().min(0),
    timeoutSeconds: z.number().int().positive(),
    ttlSeconds: z.number().int().positive(),
    rowVersion: z.number().int().min(0),
    /** Why this schedule cannot run on this node right now; null when it can. */
    refusal: z.string().nullable(),
    /** The next occurrence, computed server-side; null when the expression cannot be read. */
    nextRunAt: z.string().nullable(),
    createdAt: z.string(),
    updatedAt: z.string(),
})
export type ServiceSchedule = z.infer<typeof serviceScheduleSchema>

export const serviceScheduleStepResultSchema = z.object({
    name: z.string(),
    status: serviceScheduleStepStatusSchema,
    exitCode: z.number().int().nullable(),
    containerId: z.string().nullable(),
    error: z.string().nullable(),
    attempts: z.number().int().min(0),
    startedAt: z.string(),
    finishedAt: z.string(),
    durationMs: z.number().int().min(0),
})
export type ServiceScheduleStepResult = z.infer<
    typeof serviceScheduleStepResultSchema
>

export const serviceScheduleRunSchema = z.object({
    id: z.uuid(),
    scheduleId: z.uuid(),
    status: serviceScheduleRunStatusSchema,
    trigger: serviceScheduleRunTriggerSchema,
    /** The account that asked for a manual run; null for a clock/webhook run. */
    actor: z.string().nullable(),
    /** The occurrence this run consumed; null for a manual/peer run. */
    scheduledFor: z.string().nullable(),
    /** The execution attempt number, 1-based. */
    attempt: z.number().int().min(1),
    /** True when the run ledger holds at least one captured output line. */
    hasLogs: z.boolean(),
    startedAt: z.string().nullable(),
    finishedAt: z.string().nullable(),
    exitCode: z.number().int().nullable(),
    containerId: z.string().nullable(),
    error: z.string().nullable(),
    /** Per-step outcomes in execution order; null for single-command runs. */
    stepResults: z.array(serviceScheduleStepResultSchema).nullable(),
    createdAt: z.string(),
})
export type ServiceScheduleRun = z.infer<typeof serviceScheduleRunSchema>

export const serviceScheduleRunAttemptSchema = z.object({
    id: z.uuid(),
    runId: z.uuid(),
    stepName: z.string(),
    attempt: z.number().int().min(1),
    status: serviceScheduleRunAttemptStatusSchema,
    exitCode: z.number().int().nullable(),
    containerId: z.string().nullable(),
    error: z.string().nullable(),
    startedAt: z.string().nullable(),
    finishedAt: z.string().nullable(),
    createdAt: z.string(),
})
export type ServiceScheduleRunAttempt = z.infer<
    typeof serviceScheduleRunAttemptSchema
>

/** One run plus the attempt ledger a detail panel reads. */
export const serviceScheduleRunDetailSchema = z.object({
    run: serviceScheduleRunSchema,
    attempts: z.array(serviceScheduleRunAttemptSchema),
})
export type ServiceScheduleRunDetail = z.infer<
    typeof serviceScheduleRunDetailSchema
>

export const serviceScheduleRunLogSchema = z.object({
    sequence: z.number().int().min(0),
    stepName: z.string(),
    attempt: z.number().int().min(1),
    stream: serviceScheduleRunLogStreamSchema,
    chunk: z.string(),
    truncated: z.boolean(),
    createdAt: z.string(),
})
export type ServiceScheduleRunLog = z.infer<typeof serviceScheduleRunLogSchema>

export const serviceScheduleRunLogsSchema = z.object({
    data: z.array(serviceScheduleRunLogSchema),
    /** The last sequence in `data`; null when no line was returned. */
    nextSequence: z.number().int().min(0).nullable(),
    /** More lines exist after `nextSequence`. */
    truncated: z.boolean(),
})
export type ServiceScheduleRunLogs = z.infer<
    typeof serviceScheduleRunLogsSchema
>

/** Ask the one parser whether a cron/interval expression is valid, and preview it. */
export const serviceScheduleValidateInputSchema = z.object({
    kind: serviceScheduleKindSchema,
    expression: z.string().min(1).max(200),
    timezone: z.string().min(1).max(64).optional(),
})
export type ServiceScheduleValidateInput = z.infer<
    typeof serviceScheduleValidateInputSchema
>

export const serviceScheduleValidationSchema = z.object({
    valid: z.boolean(),
    /** The parser's refusal sentence when invalid; null otherwise. */
    reason: z.string().nullable(),
    /** The next occurrences, at most five, computed by the same parser. */
    nextRuns: z.array(z.string()).max(5),
})
export type ServiceScheduleValidation = z.infer<
    typeof serviceScheduleValidationSchema
>

export const serviceScheduleCreateBodySchema = z
    .object({
        serviceId: z.uuid(),
        name: z
            .string()
            .min(1)
            .max(64)
            .regex(
                /^[a-z0-9][a-z0-9_-]*$/,
                'lowercase letters, digits, - and _, starting with a letter or digit'
            ),
        enabled: z.boolean().default(true),
        kind: serviceScheduleKindSchema,
        expression: z.string().min(1).max(128),
        timezone: z.string().min(1).max(64).default('UTC'),
        overlap: serviceScheduleOverlapSchema.default('skip'),
        /** The command run inside a one-shot container of the service's image. */
        command: z.string().min(1).max(1024).optional(),
        /** Ordered steps; replaces `command` when present. */
        steps: serviceScheduleStepsSchema.optional(),
        /** Where the one-shot runs; defaults to Docker/Swarm. */
        placement: serviceSchedulePlacementSchema.optional(),
        retries: z.number().int().min(0).max(10).default(0),
        /** What a clock-missed occurrence does; `catch_up` is deliberately absent. */
        missedRunPolicy:
            serviceScheduleMissedRunPolicySchema.default('run_once'),
        /** Delay before a retry, doubled per attempt and capped at 300s. */
        retryBackoffSeconds: z.number().int().min(0).max(3600).default(0),
        timeoutSeconds: z.number().int().min(1).max(86_400).default(600),
        /** The whole run's lifetime, all attempts included. */
        ttlSeconds: z.number().int().min(1).max(604_800).default(3600),
    })
    .superRefine((body, ctx) => {
        if ((body.command === undefined) === (body.steps === undefined)) {
            ctx.addIssue({
                code: 'custom',
                path: ['command'],
                message:
                    'provide exactly one of `command` (single step) or `steps` (multi-step)',
            })
        }
    })
export type ServiceScheduleCreateBody = z.infer<
    typeof serviceScheduleCreateBodySchema
>

export const serviceScheduleUpdateBodySchema = z
    .object({
        name: z
            .string()
            .min(1)
            .max(64)
            .regex(/^[a-z0-9][a-z0-9_-]*$/)
            .optional(),
        enabled: z.boolean().optional(),
        kind: serviceScheduleKindSchema.optional(),
        expression: z.string().min(1).max(128).optional(),
        timezone: z.string().min(1).max(64).optional(),
        overlap: serviceScheduleOverlapSchema.optional(),
        /** Replaces `steps`; a single-command schedule again. */
        command: z.string().min(1).max(1024).optional(),
        /** Replaces `command`; ordered steps. */
        steps: serviceScheduleStepsSchema.optional(),
        /** Replaces the stored placement; Docker/Swarm when omitted. */
        placement: serviceSchedulePlacementSchema.optional(),
        retries: z.number().int().min(0).max(10).optional(),
        missedRunPolicy: serviceScheduleMissedRunPolicySchema.optional(),
        retryBackoffSeconds: z.number().int().min(0).max(3600).optional(),
        timeoutSeconds: z.number().int().min(1).max(86_400).optional(),
        ttlSeconds: z.number().int().min(1).max(604_800).optional(),
        /** Optimistic concurrency: an edit made against a stale read is refused. */
        expectedRowVersion: z.number().int().min(0),
    })
    .strict()
    .superRefine((body, ctx) => {
        if (body.command !== undefined && body.steps !== undefined) {
            ctx.addIssue({
                code: 'custom',
                path: ['steps'],
                message: 'provide `command` or `steps`, not both',
            })
        }
    })
export type ServiceScheduleUpdateBody = z.infer<
    typeof serviceScheduleUpdateBodySchema
>
