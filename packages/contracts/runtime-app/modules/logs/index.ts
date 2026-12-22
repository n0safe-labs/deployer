import z from 'zod/v4'

import { eventIterator, oc } from '@orpc/contract'

import { RouteBuilder, standard } from '@deployer/orpc-utils'

import {
    runtimeErrorContracts,
    runtimePayloadTooLargeError,
} from '../meta/protocol'

export const runtimeLogStreamSchema = z.enum(['stdout', 'stderr'])
export const runtimeLogLevelSchema = z.enum(['info', 'warn', 'error'])

/**
 * One line of a live container tail.
 *
 * `at` is the engine's RFC 3339 stamp (or the read time when the engine did
 * not stamp the line), kept as a string so the instant crosses the socket
 * exactly as the engine reported it.
 */
export const runtimeLogLineSchema = z.object({
    id: z.string(),
    containerId: z.string(),
    containerName: z.string(),
    at: z.iso.datetime(),
    stream: runtimeLogStreamSchema,
    level: runtimeLogLevelSchema,
    text: z.string(),
})

export const runtimeLogsPageSchema = z.object({
    lines: z.array(runtimeLogLineSchema),
    truncated: z.boolean(),
})

export type RuntimeLogLine = z.infer<typeof runtimeLogLineSchema>
export type RuntimeLogsPage = z.infer<typeof runtimeLogsPageSchema>

export const runtimeLogsQuerySchema = z.object({
    limit: z.coerce.number().int().min(1).max(5_000).default(300),
    since: z.coerce.date().optional(),
})

export type RuntimeLogsQuery = z.infer<typeof runtimeLogsQuerySchema>

export const runtimeLogStreamQuerySchema = z.object({
    level: runtimeLogLevelSchema.optional(),
    stream: runtimeLogStreamSchema.optional(),
    after: z.string().min(1).max(256).optional(),
    tail: z.coerce.number().int().min(0).max(5000).default(200),
    follow: z.coerce.boolean().default(true),
})

export type RuntimeLogStreamQuery = z.infer<typeof runtimeLogStreamQuerySchema>

/**
 * The live tail served on the runtime socket.
 *
 * Deliberately separate from the runtime service's persisted
 * `observability.logs`: that contract reads a store (occurredAt/message rows
 * keyed by service), while this one reads the Docker engine for the caller's
 * own deployment on this node — no store, no deployment parameter. Reusing
 * one shape for both would force a store schema onto a live read.
 */
export const runtimeLogQueryContract = standard
    .zod(runtimeLogsPageSchema, 'runtimeLogs')
    .list()
    .path('/v1/logs')
    .input((b) => b.query(runtimeLogsQuerySchema))
    .output(runtimeLogsPageSchema)
    .errors((e) => [...runtimeErrorContracts(e)])
    .build()

/** The SSE follow stream; `after` resumes after an opaque line cursor. */
export const runtimeLogStreamContract = standard
    .zod(runtimeLogLineSchema, 'runtimeLogStream')
    .list()
    .path('/v1/logs/stream')
    .input((b) => b.query(runtimeLogStreamQuerySchema))
    .output(eventIterator(runtimeLogLineSchema))
    .errors((e) => [...runtimeErrorContracts(e)])
    .build()

export const runtimeEmitLogLevelSchema = z.enum([
    'debug',
    'info',
    'warn',
    'error',
])

export const RUNTIME_LOG_EMIT_MAX_LINES = 1000
export const RUNTIME_LOG_EMIT_MAX_BYTES = 256 * 1024
export const RUNTIME_LOG_MESSAGE_MAX_BYTES = 16 * 1024
export const RUNTIME_LOG_FIELDS_MAX_BYTES = 16 * 1024

/**
 * Opaque persisted-log cursor: `hist_<base64url([occurredAtIso, id])>`.
 *
 * Shared by history pagination and the resumable history SSE so a client can
 * hand a cursor from one to the other without either side re-encoding it.
 */
export const RUNTIME_LOG_HISTORY_CURSOR_PREFIX = 'hist_'

export type RuntimeLogHistoryCursor = {
    readonly at: string
    readonly atMs: number
    readonly id: string
}

export function encodeRuntimeLogHistoryCursor(input: {
    readonly at: string | Date
    readonly id: string
}): string {
    const date = input.at instanceof Date ? input.at : new Date(input.at)
    if (!Number.isFinite(date.getTime()) || input.id === '') {
        throw new TypeError('Invalid runtime log history cursor input')
    }
    const at = date.toISOString()
    return `${RUNTIME_LOG_HISTORY_CURSOR_PREFIX}${Buffer.from(
        JSON.stringify([at, input.id]),
        'utf8'
    ).toString('base64url')}`
}

/** Parse an opaque cursor; null means malformed (a typed 400 at the door). */
export function decodeRuntimeLogHistoryCursor(
    raw: string
): RuntimeLogHistoryCursor | null {
    if (
        typeof raw !== 'string' ||
        !raw.startsWith(RUNTIME_LOG_HISTORY_CURSOR_PREFIX) ||
        raw.length > 512
    ) {
        return null
    }
    const encoded = raw.slice(RUNTIME_LOG_HISTORY_CURSOR_PREFIX.length)
    if (encoded === '' || !/^[A-Za-z0-9_-]+$/.test(encoded)) return null
    let parsed: unknown
    try {
        parsed = JSON.parse(Buffer.from(encoded, 'base64url').toString('utf8'))
    } catch {
        return null
    }
    if (
        !Array.isArray(parsed) ||
        parsed.length !== 2 ||
        typeof parsed[0] !== 'string' ||
        typeof parsed[1] !== 'string' ||
        parsed[1] === ''
    ) {
        return null
    }
    const atMs = Date.parse(parsed[0])
    if (Number.isNaN(atMs)) return null
    return { at: new Date(atMs).toISOString(), atMs, id: parsed[1] }
}

/** Order cursors by occurredAt, then id, so keyset paging is total. */
export function compareRuntimeLogHistoryCursors(
    left: Pick<RuntimeLogHistoryCursor, 'atMs' | 'id'>,
    right: Pick<RuntimeLogHistoryCursor, 'atMs' | 'id'>
): number {
    if (left.atMs !== right.atMs) return left.atMs - right.atMs
    return left.id.localeCompare(right.id)
}

export const runtimeLogEmitLineSchema = z.object({
    level: runtimeEmitLogLevelSchema,
    stream: runtimeLogStreamSchema.default('stdout'),
    message: z.string().min(1).max(32768),
    fields: z.record(z.string(), z.unknown()).optional(),
    traceId: z
        .string()
        .regex(/^[0-9a-f]{32}$/)
        .optional(),
    spanId: z
        .string()
        .regex(/^[0-9a-f]{16}$/)
        .optional(),
    at: z.iso.datetime().optional(),
})

export const runtimeLogEmitInputSchema = z.object({
    lines: z
        .array(runtimeLogEmitLineSchema)
        .min(1)
        .max(RUNTIME_LOG_EMIT_MAX_LINES),
    traceparent: z
        .string()
        .regex(/^00-[0-9a-f]{32}-[0-9a-f]{16}-[0-9a-f]{2}$/)
        .optional(),
})

export const runtimeLogEmitResultSchema = z.object({
    accepted: z.number().int().nonnegative(),
    duplicates: z.number().int().nonnegative(),
    firstId: z.string().nullable(),
    lastId: z.string().nullable(),
    receivedAt: z.iso.datetime(),
})

export const runtimeLogHistoryLineSchema = z.object({
    id: z.string(),
    at: z.iso.datetime(),
    receivedAt: z.iso.datetime(),
    level: runtimeEmitLogLevelSchema,
    stream: runtimeLogStreamSchema,
    message: z.string(),
    fields: z.record(z.string(), z.unknown()),
    traceparent: z.string().nullable(),
    traceId: z.string().nullable(),
    spanId: z.string().nullable(),
    containerId: z.string(),
    containerName: z.string(),
    source: z.string(),
    serviceId: z.string().nullable(),
    deploymentId: z.string().nullable(),
    environment: z.string().nullable(),
})

export const runtimeLogHistoryQuerySchema = z.object({
    cursor: z.string().min(1).max(512).optional(),
    limit: z.coerce.number().int().min(1).max(500).default(100),
    since: z.coerce.date().optional(),
    until: z.coerce.date().optional(),
    level: runtimeEmitLogLevelSchema.optional(),
    stream: runtimeLogStreamSchema.optional(),
    text: z.string().trim().min(1).max(512).optional(),
    fields: z.string().max(2048).optional(),
})

export const runtimeLogHistoryPageSchema = z.object({
    lines: z.array(runtimeLogHistoryLineSchema),
    nextCursor: z.string().nullable(),
    truncated: z.boolean(),
    retentionFrom: z.iso.datetime(),
    generatedAt: z.iso.datetime(),
})

export const runtimeLogHistoryStreamQuerySchema = z.object({
    after: z.string().min(1).max(512).optional(),
    tail: z.coerce.number().int().min(0).max(500).default(100),
    level: runtimeEmitLogLevelSchema.optional(),
    stream: runtimeLogStreamSchema.optional(),
    text: z.string().trim().min(1).max(512).optional(),
    fields: z.string().max(2048).optional(),
})

export const runtimeLogsEmitContract = new RouteBuilder({
    method: 'POST',
    path: '/v1/logs/emit',
})
    .input((b) => b.body(runtimeLogEmitInputSchema))
    .output(runtimeLogEmitResultSchema)
    .errors((e) => [
        ...runtimeErrorContracts(e),
        runtimePayloadTooLargeError(e),
    ])
    .build()

export const runtimeLogsHistoryContract = standard
    .zod(runtimeLogHistoryPageSchema, 'runtimeLogHistoryPage')
    .list()
    .path('/v1/logs/history')
    .input((b) => b.query(runtimeLogHistoryQuerySchema))
    .output(runtimeLogHistoryPageSchema)
    .errors((e) => [...runtimeErrorContracts(e)])
    .build()

export const runtimeLogsHistoryStreamContract = standard
    .zod(runtimeLogHistoryLineSchema, 'runtimeLogHistoryLine')
    .list()
    .path('/v1/logs/history/stream')
    .input((b) => b.query(runtimeLogHistoryStreamQuerySchema))
    .output(eventIterator(runtimeLogHistoryLineSchema))
    .errors((e) => [...runtimeErrorContracts(e)])
    .build()

export const RUNTIME_LOG_TAIL_FEATURE = 'logs' as const
export const RUNTIME_LOG_TAIL_SCOPE = 'logs.read' as const
export const RUNTIME_LOG_TAIL_PATH = '/v1/logs/tail' as const

export const RUNTIME_LOG_TAIL_TEXT_MAX_LENGTH = 512
export const RUNTIME_LOG_TAIL_FIELDS_MAX_LENGTH = 2048
export const RUNTIME_LOG_TAIL_FIELD_SELECTOR_MAX_LENGTH = 128
export const RUNTIME_LOG_TAIL_FIELD_SELECTOR_MAX_COUNT = 32
export const RUNTIME_LOG_TAIL_AFTER_MAX_LENGTH = 512
export const RUNTIME_LOG_TAIL_DEFAULT_TAIL = 200
export const RUNTIME_LOG_TAIL_MAX_TAIL = 5000
export const RUNTIME_LOG_TAIL_DEFAULT_BUFFER = 1000
export const RUNTIME_LOG_TAIL_MAX_BUFFER = 10_000
export const RUNTIME_LOG_TAIL_MAX_LINE_BYTES = 64 * 1024

export const runtimeLogTailModeSchema = z.enum([
    'text',
    'structured',
    'json',
    'fields',
])
export const runtimeLogTailLevelSchema = z.enum([
    'trace',
    'debug',
    'info',
    'warn',
    'error',
    'fatal',
])
export const runtimeLogTailSourceSchema = z.enum([
    'docker',
    'kubernetes',
    'nomad',
    'process',
    'local-file',
])
export const runtimeLogTailErrorCodeSchema = z.enum([
    'log_source_unavailable',
    'log_stream_failed',
    'cursor_expired',
    'cursor_invalid',
    'backpressure',
])
export const runtimeLogTailEndReasonSchema = z.enum([
    'completed',
    'until_reached',
    'source_closed',
    'cancelled',
    'backpressure',
])

export const RUNTIME_LOG_TAIL_FIELD_SELECTOR_PATTERN =
    /^[A-Za-z0-9_$-]+(?:\[\d+\])?(?:\.[A-Za-z0-9_$-]+(?:\[\d+\])?)*$/

export function parseRuntimeLogTailFieldSelectors(
    raw: string
): readonly string[] | null {
    const trimmed = raw.trim()
    if (trimmed === '' || trimmed.length > RUNTIME_LOG_TAIL_FIELDS_MAX_LENGTH) {
        return null
    }
    const selectors = trimmed.split(',').map((part) => part.trim())
    if (
        selectors.length === 0 ||
        selectors.length > RUNTIME_LOG_TAIL_FIELD_SELECTOR_MAX_COUNT
    ) {
        return null
    }
    for (const selector of selectors) {
        if (
            selector.length === 0 ||
            selector.length > RUNTIME_LOG_TAIL_FIELD_SELECTOR_MAX_LENGTH ||
            !RUNTIME_LOG_TAIL_FIELD_SELECTOR_PATTERN.test(selector)
        ) {
            return null
        }
    }
    return selectors
}

const runtimeLogTailBooleanSchema = z.preprocess((value) => {
    if (typeof value !== 'string') return value
    const normalized = value.trim().toLowerCase()
    if (['true', '1', 'yes', 'on'].includes(normalized)) return true
    if (['false', '0', 'no', 'off', ''].includes(normalized)) return false
    return value
}, z.boolean())

export const runtimeLogTailQuerySchema = z.object({
    mode: runtimeLogTailModeSchema.default('structured'),
    level: runtimeLogTailLevelSchema.optional(),
    stream: runtimeLogStreamSchema.optional(),
    text: z
        .string()
        .trim()
        .min(1)
        .max(RUNTIME_LOG_TAIL_TEXT_MAX_LENGTH)
        .optional(),
    fields: z
        .string()
        .trim()
        .min(1)
        .max(RUNTIME_LOG_TAIL_FIELDS_MAX_LENGTH)
        .refine((value) => parseRuntimeLogTailFieldSelectors(value) !== null, {
            message: 'fields must be comma-separated dotted field selectors',
        })
        .optional(),
    after: z.string().min(1).max(RUNTIME_LOG_TAIL_AFTER_MAX_LENGTH).optional(),
    since: z.coerce.date().optional(),
    until: z.coerce.date().optional(),
    tail: z.coerce
        .number()
        .int()
        .min(0)
        .max(RUNTIME_LOG_TAIL_MAX_TAIL)
        .default(RUNTIME_LOG_TAIL_DEFAULT_TAIL),
    follow: runtimeLogTailBooleanSchema.default(true),
    maxBuffer: z.coerce
        .number()
        .int()
        .min(1)
        .max(RUNTIME_LOG_TAIL_MAX_BUFFER)
        .optional(),
})

export type RuntimeLogTailQuery = z.infer<typeof runtimeLogTailQuerySchema>
export type RuntimeLogTailMode = z.infer<typeof runtimeLogTailModeSchema>
export type RuntimeLogTailLevel = z.infer<typeof runtimeLogTailLevelSchema>
export type RuntimeLogTailSource = z.infer<typeof runtimeLogTailSourceSchema>
export type RuntimeLogTailErrorCode = z.infer<
    typeof runtimeLogTailErrorCodeSchema
>
export type RuntimeLogTailEndReason = z.infer<
    typeof runtimeLogTailEndReasonSchema
>

export const runtimeLogTailLineSchema = z.object({
    id: z.string(),
    cursor: z.string().min(1).max(RUNTIME_LOG_TAIL_AFTER_MAX_LENGTH),
    at: z.iso.datetime(),
    containerId: z.string(),
    containerName: z.string(),
    source: runtimeLogTailSourceSchema,
    stream: runtimeLogStreamSchema,
    level: runtimeLogTailLevelSchema,
    format: runtimeLogTailModeSchema,
    text: z.string().optional(),
    message: z.string().optional(),
    fields: z.record(z.string(), z.unknown()).optional(),
    truncated: z.boolean().optional(),
})

export type RuntimeLogTailLine = z.infer<typeof runtimeLogTailLineSchema>

export const runtimeLogTailLineEventSchema = z.object({
    type: z.literal('line'),
    line: runtimeLogTailLineSchema,
})

export const runtimeLogTailErrorEventSchema = z.object({
    type: z.literal('error'),
    code: runtimeLogTailErrorCodeSchema,
    message: z.string(),
    reason: z.string().optional(),
    retryable: z.boolean(),
    details: z.record(z.string(), z.unknown()).optional(),
})

export type RuntimeLogTailErrorEvent = z.infer<
    typeof runtimeLogTailErrorEventSchema
>

export const runtimeLogTailEndEventSchema = z.object({
    type: z.literal('end'),
    cursor: z.string().nullable(),
    reason: runtimeLogTailEndReasonSchema,
    at: z.iso.datetime(),
})

export type RuntimeLogTailEndEvent = z.infer<
    typeof runtimeLogTailEndEventSchema
>

export const runtimeLogTailEventSchema = z.discriminatedUnion('type', [
    runtimeLogTailLineEventSchema,
    runtimeLogTailErrorEventSchema,
    runtimeLogTailEndEventSchema,
])

export type RuntimeLogTailEvent = z.infer<typeof runtimeLogTailEventSchema>

/**
 * Structured live tail with modes, filters, redaction and typed stream events.
 *
 * Served by the node agent for the authenticated workload's own deployment;
 * `after` resumes strictly after an opaque `tail_` cursor.
 */
export const runtimeLogsTailContract = standard
    .zod(runtimeLogTailEventSchema, 'runtimeLogTailEvent')
    .list()
    .path(RUNTIME_LOG_TAIL_PATH)
    .input((b) => b.query(runtimeLogTailQuerySchema))
    .output(eventIterator(runtimeLogTailEventSchema))
    .errors((e) => [...runtimeErrorContracts(e)])
    .build()

// The logs module as one router. Consumers compose this with the other
// modules themselves; the package deliberately has no combined root router.
export const runtimeLogsContract = oc.router({
    query: runtimeLogQueryContract,
    stream: runtimeLogStreamContract,
    emit: runtimeLogsEmitContract,
    history: runtimeLogsHistoryContract,
    historyStream: runtimeLogsHistoryStreamContract,
    tail: runtimeLogsTailContract,
})

export type RuntimeLogsContract = typeof runtimeLogsContract
