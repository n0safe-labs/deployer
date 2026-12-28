import z from 'zod/v4'

/** Job queue wire schemas: ISO date strings, records for opaque payloads. */

export const jobQueueStatusSchema = z.enum([
    'queued',
    'running',
    'succeeded',
    'failed',
    'cancelled',
    'dead_lettered',
])

export const jobQueueDeadLetterReasonSchema = z.enum([
    'max_attempts_exceeded',
    'non_retryable',
    'expired',
    'manual',
    'poison_payload',
])

export const jobQueueScheduleKindSchema = z.enum(['interval', 'cron'])

export const jobQueuePayloadSchema = z.record(z.string(), z.unknown())

export const jobQueueJobSchema = z.object({
    id: z.string(),
    queue: z.string(),
    kind: z.string(),
    status: jobQueueStatusSchema,
    idempotencyKey: z.string(),
    payload: jobQueuePayloadSchema,
    priority: z.number().int(),
    attempts: z.number().int(),
    maxAttempts: z.number().int(),
    availableAt: z.string(),
    workerId: z.string().nullable(),
    lockToken: z.string().nullable(),
    leaseExpiresAt: z.string().nullable(),
    lastHeartbeatAt: z.string().nullable(),
    startedAt: z.string().nullable(),
    completedAt: z.string().nullable(),
    lastError: z.string().nullable(),
    result: jobQueuePayloadSchema.nullable(),
    scheduleId: z.string().nullable(),
    scheduledFor: z.string().nullable(),
    metadata: jobQueuePayloadSchema.nullable(),
    createdAt: z.string(),
    updatedAt: z.string(),
})

export const jobQueueDeadLetterSchema = z.object({
    id: z.string(),
    jobId: z.string(),
    queue: z.string(),
    kind: z.string(),
    payload: jobQueuePayloadSchema,
    reason: jobQueueDeadLetterReasonSchema,
    attempts: z.number().int(),
    maxAttempts: z.number().int(),
    lastError: z.string().nullable(),
    movedAt: z.string(),
    replayCount: z.number().int(),
    lastReplayAt: z.string().nullable(),
    metadata: jobQueuePayloadSchema.nullable(),
})

export const jobQueueScheduleSchema = z.object({
    id: z.string(),
    queue: z.string(),
    name: z.string(),
    kind: z.string(),
    payload: jobQueuePayloadSchema,
    scheduleKind: jobQueueScheduleKindSchema,
    expression: z.string(),
    timezone: z.string(),
    enabled: z.boolean(),
    nextRunAt: z.string(),
    lastRunAt: z.string().nullable(),
    createdAt: z.string(),
    updatedAt: z.string(),
})

export const jobQueueScheduleSpecSchema = z.object({
    kind: jobQueueScheduleKindSchema,
    expression: z.string().min(1),
    timezone: z.string().min(1).optional(),
})

export const jobQueueScheduleInputSchema = z.object({
    queue: z.string().min(1),
    name: z.string().min(1),
    kind: z.string().min(1),
    payload: jobQueuePayloadSchema.optional(),
    schedule: jobQueueScheduleSpecSchema,
    enabled: z.boolean().optional(),
})

export const jobQueueEnqueueInputSchema = z.object({
    queue: z.string().min(1),
    kind: z.string().min(1),
    payload: jobQueuePayloadSchema.optional(),
    idempotencyKey: z.string().min(1).optional(),
    priority: z.number().int().optional(),
    maxAttempts: z.number().int().min(1).max(20).optional(),
    availableAt: z.string().optional(),
    metadata: jobQueuePayloadSchema.optional(),
})

export const jobQueueEnqueueOutputSchema = z.object({
    job: jobQueueJobSchema,
    deduplicated: z.boolean(),
})

export const jobQueueClaimInputSchema = z.object({
    queue: z.string().min(1),
    workerId: z.string().min(1),
    limit: z.number().int().min(1).max(100),
    leaseDurationSec: z.number().int().min(5).max(3600).optional(),
    kinds: z.array(z.string()).optional(),
})

export const jobQueueClaimOutputSchema = z.object({
    jobs: z.array(jobQueueJobSchema),
})

export const jobQueueHeartbeatInputSchema = z.object({
    jobId: z.uuid(),
    workerId: z.string().min(1),
    lockToken: z.string().min(1),
    extendLeaseSec: z.number().int().min(5).max(3600).optional(),
})

export const jobQueueHeartbeatOutputSchema = z.object({
    job: jobQueueJobSchema.nullable(),
})

export const jobQueueCompleteInputSchema = z.object({
    jobId: z.uuid(),
    workerId: z.string().min(1),
    lockToken: z.string().min(1),
    result: jobQueuePayloadSchema.optional(),
})

export const jobQueueCompleteOutputSchema = z.object({
    job: jobQueueJobSchema.nullable(),
})

export const jobQueueFailInputSchema = z.object({
    jobId: z.uuid(),
    workerId: z.string().min(1),
    lockToken: z.string().min(1),
    error: z.string().min(1),
    retryable: z.boolean().optional(),
    retryDelayMs: z.number().int().min(0).optional(),
})

export const jobQueueFailOutcomeSchema = z.object({
    job: jobQueueJobSchema,
    deadLetter: jobQueueDeadLetterSchema.nullable(),
})

export const jobQueueFailOutputSchema = z.object({
    outcome: jobQueueFailOutcomeSchema.nullable(),
})

export const jobQueueCancelInputSchema = z.object({
    jobId: z.uuid(),
    reason: z.string().optional(),
})

export const jobQueueCancelOutputSchema = z.object({
    job: jobQueueJobSchema.nullable(),
})

export const jobQueueGetInputSchema = z.object({
    jobId: z.uuid(),
})

export const jobQueueGetOutputSchema = z.object({
    job: jobQueueJobSchema.nullable(),
})

export const jobQueueListInputSchema = z.object({
    queue: z.string().optional(),
    kind: z.string().optional(),
    status: jobQueueStatusSchema.optional(),
    limit: z.number().int().min(1).max(500).default(100),
    offset: z.number().int().min(0).default(0),
})

export const jobQueueListOutputSchema = z.object({
    items: z.array(jobQueueJobSchema),
    total: z.number().int().min(0),
})

export const jobQueueReapInputSchema = z.object({
    queue: z.string().optional(),
})

export const jobQueueReapOutputSchema = z.object({
    released: z.number().int().min(0),
})

export const jobQueueDeadLetterListInputSchema = z.object({
    queue: z.string().optional(),
    kind: z.string().optional(),
    limit: z.number().int().min(1).max(500).default(100),
    offset: z.number().int().min(0).default(0),
})

export const jobQueueDeadLetterListOutputSchema = z.object({
    items: z.array(jobQueueDeadLetterSchema),
    total: z.number().int().min(0),
})

export const jobQueueDeadLetterReplayInputSchema = z.object({
    id: z.uuid(),
})

export const jobQueueDeadLetterReplayOutputSchema = z
    .object({
        job: jobQueueJobSchema,
        deadLetter: jobQueueDeadLetterSchema,
    })
    .nullable()

export const jobQueueScheduleUpsertOutputSchema = z.object({
    schedule: jobQueueScheduleSchema,
})

export const jobQueueScheduleListInputSchema = z.object({
    queue: z.string().optional(),
})

export const jobQueueScheduleListOutputSchema = z.object({
    items: z.array(jobQueueScheduleSchema),
})

export const jobQueueScheduleDeleteInputSchema = z.object({
    queue: z.string().min(1),
    name: z.string().min(1),
})

export const jobQueueScheduleDeleteOutputSchema = z.object({
    deleted: z.boolean(),
})

export type JobQueueStatus = z.infer<typeof jobQueueStatusSchema>
export type JobQueueDeadLetterReason = z.infer<
    typeof jobQueueDeadLetterReasonSchema
>
export type JobQueueScheduleKind = z.infer<typeof jobQueueScheduleKindSchema>
export type JobQueuePayload = z.infer<typeof jobQueuePayloadSchema>

export type JobQueueJob = z.infer<typeof jobQueueJobSchema>
export type JobQueueDeadLetter = z.infer<typeof jobQueueDeadLetterSchema>
export type JobQueueSchedule = z.infer<typeof jobQueueScheduleSchema>
export type JobQueueScheduleSpec = z.infer<typeof jobQueueScheduleSpecSchema>
export type JobQueueScheduleInput = z.infer<typeof jobQueueScheduleInputSchema>

export type JobQueueEnqueueInput = z.infer<typeof jobQueueEnqueueInputSchema>
export type JobQueueEnqueueOutput = z.infer<typeof jobQueueEnqueueOutputSchema>
export type JobQueueClaimInput = z.infer<typeof jobQueueClaimInputSchema>
export type JobQueueClaimOutput = z.infer<typeof jobQueueClaimOutputSchema>
export type JobQueueHeartbeatInput = z.infer<
    typeof jobQueueHeartbeatInputSchema
>
export type JobQueueHeartbeatOutput = z.infer<
    typeof jobQueueHeartbeatOutputSchema
>
export type JobQueueCompleteInput = z.infer<typeof jobQueueCompleteInputSchema>
export type JobQueueCompleteOutput = z.infer<
    typeof jobQueueCompleteOutputSchema
>
export type JobQueueFailInput = z.infer<typeof jobQueueFailInputSchema>
export type JobQueueFailOutcome = z.infer<typeof jobQueueFailOutcomeSchema>
export type JobQueueFailOutput = z.infer<typeof jobQueueFailOutputSchema>
export type JobQueueCancelInput = z.infer<typeof jobQueueCancelInputSchema>
export type JobQueueCancelOutput = z.infer<typeof jobQueueCancelOutputSchema>
export type JobQueueGetInput = z.infer<typeof jobQueueGetInputSchema>
export type JobQueueGetOutput = z.infer<typeof jobQueueGetOutputSchema>
export type JobQueueListInput = z.infer<typeof jobQueueListInputSchema>
export type JobQueueListOutput = z.infer<typeof jobQueueListOutputSchema>
export type JobQueueReapInput = z.infer<typeof jobQueueReapInputSchema>
export type JobQueueReapOutput = z.infer<typeof jobQueueReapOutputSchema>
export type JobQueueDeadLetterListInput = z.infer<
    typeof jobQueueDeadLetterListInputSchema
>
export type JobQueueDeadLetterListOutput = z.infer<
    typeof jobQueueDeadLetterListOutputSchema
>
export type JobQueueDeadLetterReplayInput = z.infer<
    typeof jobQueueDeadLetterReplayInputSchema
>
export type JobQueueDeadLetterReplayOutput = z.infer<
    typeof jobQueueDeadLetterReplayOutputSchema
>
export type JobQueueScheduleUpsertOutput = z.infer<
    typeof jobQueueScheduleUpsertOutputSchema
>
export type JobQueueScheduleListInput = z.infer<
    typeof jobQueueScheduleListInputSchema
>
export type JobQueueScheduleListOutput = z.infer<
    typeof jobQueueScheduleListOutputSchema
>
export type JobQueueScheduleDeleteInput = z.infer<
    typeof jobQueueScheduleDeleteInputSchema
>
export type JobQueueScheduleDeleteOutput = z.infer<
    typeof jobQueueScheduleDeleteOutputSchema
>
