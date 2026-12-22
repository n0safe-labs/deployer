import z from 'zod/v4'

import {
    RUNTIME_FLAG_EVALUATE_BATCH_KEY_MAX_LENGTH,
    RUNTIME_FLAG_EVALUATE_BATCH_MAX_ITEMS,
    RUNTIME_WATCH_HISTORY_LIMIT_DEFAULT,
    RUNTIME_WATCH_HISTORY_LIMIT_MAX,
    RUNTIME_WATCH_IF_MODIFIED_SINCE_MAX_LENGTH,
    RUNTIME_WATCH_IF_NONE_MATCH_MAX_LENGTH,
    RUNTIME_WATCH_POLL_WAIT_DEFAULT_MS,
    RUNTIME_WATCH_POLL_WAIT_MAX_MS,
} from '../config/conditional'

/** Flag vocabulary mirrors the platform BFF without importing its package. */
export const runtimeFlagKindSchema = z.enum([
    'boolean',
    'string',
    'number',
    'json',
])

export type RuntimeFlagKind = z.infer<typeof runtimeFlagKindSchema>

export const runtimeFlagValueSchema = z.union([
    z.boolean(),
    z.string(),
    z.number(),
    z.array(z.unknown()),
    z.record(z.string(), z.unknown()),
])

export type RuntimeFlagValue = z.infer<typeof runtimeFlagValueSchema>

export const runtimeFlagScopeKindSchema = z.enum([
    'platform',
    'project',
    'environment',
    'service',
])

export type RuntimeFlagScopeKind = z.infer<typeof runtimeFlagScopeKindSchema>

export const runtimeFlagKeySchema = z
    .string()
    .regex(
        /^[a-z0-9][a-z0-9._-]{0,119}$/,
        'Use lowercase letters, digits, dots, dashes or underscores (1–120 characters, starting with a letter or digit).'
    )

export type RuntimeFlagKey = z.infer<typeof runtimeFlagKeySchema>

export const runtimeFlagSnapshotEntrySchema = z.object({
    id: z.string(),
    key: runtimeFlagKeySchema,
    name: z.string(),
    description: z.string(),
    kind: runtimeFlagKindSchema,
    value: runtimeFlagValueSchema,
    enabled: z.boolean(),
    scopeKind: runtimeFlagScopeKindSchema,
    scopeRef: z.string(),
    projectId: z.string().nullable(),
    environmentId: z.string().nullable(),
    serviceId: z.string().nullable(),
    priority: z.number().int(),
    rolloutPercentage: z.number().int().min(0).max(100),
    rowVersion: z.number().int().positive(),
    updatedAt: z.iso.datetime(),
})

export type RuntimeFlagSnapshotEntry = z.infer<
    typeof runtimeFlagSnapshotEntrySchema
>

export const runtimeFlagSnapshotSchema = z.object({
    version: z.string(),
    etag: z.string(),
    generatedAt: z.iso.datetime(),
    subjectId: z.string().nullable(),
    flags: z.array(runtimeFlagSnapshotEntrySchema),
})

export type RuntimeFlagSnapshot = z.infer<typeof runtimeFlagSnapshotSchema>

export const runtimeFlagEvaluationSourceSchema = z.enum(['flag', 'fallback'])

export const runtimeFlagEvaluationReasonSchema = z.enum([
    'matched',
    'rollout_excluded',
    'unknown',
    'disabled',
    'kind_mismatch',
])

export const runtimeFlagEvaluationSchema = z.object({
    key: z.string(),
    value: runtimeFlagValueSchema,
    kind: runtimeFlagKindSchema,
    source: runtimeFlagEvaluationSourceSchema,
    reason: runtimeFlagEvaluationReasonSchema,
    flagId: z.string().nullable(),
    scopeKind: runtimeFlagScopeKindSchema.nullable(),
})

export type RuntimeFlagEvaluation = z.infer<typeof runtimeFlagEvaluationSchema>

export const runtimeFlagEvaluateInputSchema = z.object({
    key: runtimeFlagKeySchema,
    fallback: runtimeFlagValueSchema,
    subjectId: z.string().trim().min(1).max(200).optional(),
})

export type RuntimeFlagEvaluateInput = z.infer<
    typeof runtimeFlagEvaluateInputSchema
>

export const runtimeFlagEvaluateBatchItemSchema = z.object({
    key: z.string().min(1).max(RUNTIME_FLAG_EVALUATE_BATCH_KEY_MAX_LENGTH),
    fallback: runtimeFlagValueSchema,
    subjectId: z.string().trim().min(1).max(200).optional(),
})

export type RuntimeFlagEvaluateBatchItem = z.infer<
    typeof runtimeFlagEvaluateBatchItemSchema
>

export const runtimeFlagEvaluateBatchInputSchema = z.object({
    items: z
        .array(runtimeFlagEvaluateBatchItemSchema)
        .min(1)
        .max(RUNTIME_FLAG_EVALUATE_BATCH_MAX_ITEMS),
    subjectId: z.string().trim().min(1).max(200).optional(),
})

export type RuntimeFlagEvaluateBatchInput = z.infer<
    typeof runtimeFlagEvaluateBatchInputSchema
>

export const runtimeFlagBatchItemErrorCodeSchema = z.enum([
    'INVALID_ARGUMENT',
    'FAILED_PRECONDITION',
])

export const runtimeFlagBatchItemErrorReasonSchema = z.enum([
    'invalid_flag_key',
    'invalid_subject',
    'kind_mismatch',
    'evaluation_failed',
])

export const runtimeFlagBatchItemErrorSchema = z.object({
    code: runtimeFlagBatchItemErrorCodeSchema,
    reason: runtimeFlagBatchItemErrorReasonSchema,
    message: z.string(),
})

export type RuntimeFlagBatchItemError = z.infer<
    typeof runtimeFlagBatchItemErrorSchema
>

export const runtimeFlagEvaluateBatchResultSchema = z.union([
    z.object({
        index: z.number().int().nonnegative(),
        key: z.string(),
        ok: z.literal(true),
        evaluation: runtimeFlagEvaluationSchema,
    }),
    z.object({
        index: z.number().int().nonnegative(),
        key: z.string(),
        ok: z.literal(false),
        error: runtimeFlagBatchItemErrorSchema,
    }),
])

export type RuntimeFlagEvaluateBatchResult = z.infer<
    typeof runtimeFlagEvaluateBatchResultSchema
>

export const runtimeFlagEvaluateBatchOutputSchema = z.object({
    etag: z.string(),
    version: z.string(),
    generatedAt: z.iso.datetime(),
    subjectId: z.string().nullable(),
    results: z.array(runtimeFlagEvaluateBatchResultSchema),
})

export type RuntimeFlagEvaluateBatchOutput = z.infer<
    typeof runtimeFlagEvaluateBatchOutputSchema
>

export const runtimeFlagWatchQuerySchema = z.object({
    after: z.string().min(1).max(512).optional(),
})

export type RuntimeFlagWatchQuery = z.infer<typeof runtimeFlagWatchQuerySchema>

export const runtimeFlagWatchEventSchema = z.object({
    version: z.string(),
    etag: z.string(),
    generatedAt: z.iso.datetime(),
    subjectId: z.string().nullable(),
    changedKeys: z.array(z.string()),
    flags: z.array(runtimeFlagSnapshotEntrySchema),
})

export type RuntimeFlagWatchEvent = z.infer<typeof runtimeFlagWatchEventSchema>

export const runtimeFlagWatchHistoryEventSchema =
    runtimeFlagWatchEventSchema.extend({
        sequence: z.number().int().positive(),
        cursor: z.string().min(1).max(512),
        lastModified: z.iso.datetime(),
    })

export type RuntimeFlagWatchHistoryEvent = z.infer<
    typeof runtimeFlagWatchHistoryEventSchema
>

export const runtimeFlagHistoryQuerySchema = z.object({
    after: z.string().min(1).max(512).optional(),
    limit: z.coerce
        .number()
        .int()
        .min(1)
        .max(RUNTIME_WATCH_HISTORY_LIMIT_MAX)
        .default(RUNTIME_WATCH_HISTORY_LIMIT_DEFAULT),
    subjectId: z.string().trim().min(1).max(200).optional(),
})

export type RuntimeFlagHistoryQuery = z.input<
    typeof runtimeFlagHistoryQuerySchema
>

export const runtimeFlagHistoryPageSchema = z.object({
    events: z.array(runtimeFlagWatchHistoryEventSchema),
    nextCursor: z.string().nullable(),
    hasMore: z.boolean(),
    retentionFrom: z.iso.datetime(),
    generatedAt: z.iso.datetime(),
})

export type RuntimeFlagHistoryPage = z.infer<
    typeof runtimeFlagHistoryPageSchema
>

export const runtimeFlagWatchPollQuerySchema = z.object({
    after: z.string().min(1).max(512).optional(),
    waitMs: z.coerce
        .number()
        .int()
        .min(0)
        .max(RUNTIME_WATCH_POLL_WAIT_MAX_MS)
        .default(RUNTIME_WATCH_POLL_WAIT_DEFAULT_MS),
    subjectId: z.string().trim().min(1).max(200).optional(),
    ifNoneMatch: z
        .string()
        .max(RUNTIME_WATCH_IF_NONE_MATCH_MAX_LENGTH)
        .optional(),
    ifModifiedSince: z
        .string()
        .max(RUNTIME_WATCH_IF_MODIFIED_SINCE_MAX_LENGTH)
        .optional(),
})

export type RuntimeFlagWatchPollQuery = z.infer<
    typeof runtimeFlagWatchPollQuerySchema
>

export const runtimeFlagWatchPollResponseSchema = z.object({
    httpStatus: z.union([z.literal(200), z.literal(304)]),
    notModified: z.boolean(),
    timedOut: z.boolean(),
    cursor: z.string().min(1).max(512),
    version: z.string(),
    etag: z.string(),
    lastModified: z.iso.datetime(),
    event: runtimeFlagWatchHistoryEventSchema.optional(),
    snapshot: runtimeFlagSnapshotSchema.optional(),
    changedKeys: z.array(z.string()).optional(),
})

export type RuntimeFlagWatchPollResponse = z.infer<
    typeof runtimeFlagWatchPollResponseSchema
>
