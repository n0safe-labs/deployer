import z from 'zod/v4'

import {
    RUNTIME_WATCH_HISTORY_LIMIT_DEFAULT,
    RUNTIME_WATCH_HISTORY_LIMIT_MAX,
    RUNTIME_WATCH_IF_MODIFIED_SINCE_MAX_LENGTH,
    RUNTIME_WATCH_IF_NONE_MATCH_MAX_LENGTH,
    RUNTIME_WATCH_POLL_WAIT_DEFAULT_MS,
    RUNTIME_WATCH_POLL_WAIT_MAX_MS,
} from './conditional'

/** One consistent view of the deployment's runtime configuration. */
export const runtimeConfigSnapshotSchema = z.object({
    revision: z.string(),
    etag: z.string(),
    updatedAt: z.iso.datetime(),
    env: z.record(z.string(), z.string()),
    settings: z.record(z.string(), z.unknown()),
    redactedKeys: z.array(z.string()),
})

export type RuntimeConfigSnapshot = z.infer<typeof runtimeConfigSnapshotSchema>

export const runtimeConfigWatchQuerySchema = z.object({
    after: z.string().min(1).max(512).optional(),
})

export type RuntimeConfigWatchQuery = z.infer<
    typeof runtimeConfigWatchQuerySchema
>

/** One config change event pushed on `config.watch`. */
export const runtimeConfigWatchEventSchema = z.object({
    revision: z.string(),
    etag: z.string(),
    updatedAt: z.iso.datetime(),
    changedKeys: z.array(z.string()),
    env: z.record(z.string(), z.string()),
    settings: z.record(z.string(), z.unknown()),
    redactedKeys: z.array(z.string()),
})

export type RuntimeConfigWatchEvent = z.infer<
    typeof runtimeConfigWatchEventSchema
>

/** Persisted config watch event with durable sequence/cursor metadata. */
export const runtimeConfigWatchHistoryEventSchema =
    runtimeConfigWatchEventSchema.extend({
        sequence: z.number().int().positive(),
        cursor: z.string().min(1).max(512),
        lastModified: z.iso.datetime(),
    })

export type RuntimeConfigWatchHistoryEvent = z.infer<
    typeof runtimeConfigWatchHistoryEventSchema
>

export const runtimeConfigHistoryQuerySchema = z.object({
    after: z.string().min(1).max(512).optional(),
    limit: z.coerce
        .number()
        .int()
        .min(1)
        .max(RUNTIME_WATCH_HISTORY_LIMIT_MAX)
        .default(RUNTIME_WATCH_HISTORY_LIMIT_DEFAULT),
})

export type RuntimeConfigHistoryQuery = z.input<
    typeof runtimeConfigHistoryQuerySchema
>

export const runtimeConfigHistoryPageSchema = z.object({
    events: z.array(runtimeConfigWatchHistoryEventSchema),
    nextCursor: z.string().nullable(),
    hasMore: z.boolean(),
    retentionFrom: z.iso.datetime(),
    generatedAt: z.iso.datetime(),
})

export type RuntimeConfigHistoryPage = z.infer<
    typeof runtimeConfigHistoryPageSchema
>

export const runtimeConfigWatchPollQuerySchema = z.object({
    after: z.string().min(1).max(512).optional(),
    waitMs: z.coerce
        .number()
        .int()
        .min(0)
        .max(RUNTIME_WATCH_POLL_WAIT_MAX_MS)
        .default(RUNTIME_WATCH_POLL_WAIT_DEFAULT_MS),
    ifNoneMatch: z
        .string()
        .max(RUNTIME_WATCH_IF_NONE_MATCH_MAX_LENGTH)
        .optional(),
    ifModifiedSince: z
        .string()
        .max(RUNTIME_WATCH_IF_MODIFIED_SINCE_MAX_LENGTH)
        .optional(),
})

export type RuntimeConfigWatchPollQuery = z.infer<
    typeof runtimeConfigWatchPollQuerySchema
>

export const runtimeConfigWatchPollResponseSchema = z.object({
    httpStatus: z.union([z.literal(200), z.literal(304)]),
    notModified: z.boolean(),
    timedOut: z.boolean(),
    cursor: z.string().min(1).max(512),
    revision: z.string(),
    etag: z.string(),
    lastModified: z.iso.datetime(),
    event: runtimeConfigWatchHistoryEventSchema.optional(),
    snapshot: runtimeConfigSnapshotSchema.optional(),
    changedKeys: z.array(z.string()).optional(),
})

export type RuntimeConfigWatchPollResponse = z.infer<
    typeof runtimeConfigWatchPollResponseSchema
>
