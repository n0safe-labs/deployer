import { eventIterator, oc } from '@orpc/contract'
import z from 'zod/v4'

import { RouteBuilder, standard } from '@deployer/orpc-utils'

import {
    runtimeErrorContracts,
    runtimePayloadTooLargeError,
} from '../meta/protocol'

export const RUNTIME_EVENT_ID_MAX_LENGTH = 128
export const RUNTIME_EVENT_TYPE_MAX_LENGTH = 160
export const RUNTIME_EVENT_PAYLOAD_MAX_BYTES = 16 * 1024
export const RUNTIME_EVENT_LIFECYCLE_TAIL_DEFAULT = 100
export const RUNTIME_EVENT_LIFECYCLE_TAIL_MAX = 500
export const RUNTIME_EVENT_CURSOR_PREFIX = 'evt_'

export const runtimeEventCategorySchema = z.enum([
    'lifecycle',
    'child',
    'job',
    'schedule',
    'custom',
])

export const runtimeEventSourceSchema = z.enum([
    'publish',
    'process',
    'job',
    'schedule',
    'system',
])

export const runtimeEventIdSchema = z
    .string()
    .trim()
    .min(1)
    .max(RUNTIME_EVENT_ID_MAX_LENGTH)
    .regex(/^[A-Za-z0-9][A-Za-z0-9._:-]*$/)

export const runtimeEventTypeSchema = z
    .string()
    .trim()
    .min(1)
    .max(RUNTIME_EVENT_TYPE_MAX_LENGTH)
    .regex(/^app\.[a-z0-9][a-z0-9_-]*(?:\.[a-z0-9][a-z0-9_-]*){1,5}$/)

const runtimeEventPublishCategorySchema = z.enum(['lifecycle', 'custom'])

export const runtimeEventPublishInputSchema = z
    .object({
        eventId: runtimeEventIdSchema,
        type: runtimeEventTypeSchema,
        category: runtimeEventPublishCategorySchema.default('custom'),
        payload: z.record(z.string(), z.unknown()).default({}),
        occurredAt: z.iso.datetime().optional(),
    })
    .strict()

export type RuntimeEventPublishInput = z.input<
    typeof runtimeEventPublishInputSchema
>

export const runtimeEventPublishSchema = z.object({
    eventId: runtimeEventIdSchema,
    type: runtimeEventTypeSchema,
    category: runtimeEventPublishCategorySchema,
    accepted: z.literal(true),
    replayed: z.boolean(),
    publishedAt: z.iso.datetime(),
})

export type RuntimeEventPublish = z.infer<typeof runtimeEventPublishSchema>

export const runtimeLifecycleEventSchema = z.object({
    eventId: runtimeEventIdSchema,
    sequence: z.string(),
    type: z.string(),
    category: runtimeEventCategorySchema,
    source: runtimeEventSourceSchema,
    serviceId: z.string(),
    deploymentId: z.string(),
    environment: z.string(),
    payload: z.record(z.string(), z.unknown()),
    publishedAt: z.iso.datetime(),
})

export type RuntimeLifecycleEvent = z.infer<typeof runtimeLifecycleEventSchema>

export const runtimeLifecycleStreamQuerySchema = z.object({
    after: z.string().min(1).max(512).optional(),
    tail: z.coerce
        .number()
        .int()
        .min(0)
        .max(RUNTIME_EVENT_LIFECYCLE_TAIL_MAX)
        .default(RUNTIME_EVENT_LIFECYCLE_TAIL_DEFAULT),
    category: runtimeEventCategorySchema.optional(),
})

export type RuntimeLifecycleStreamQuery = z.infer<
    typeof runtimeLifecycleStreamQuerySchema
>

/**
 * Opaque lifecycle-event cursor: `evt_<base64url([publishedAtIso, sequence])>`.
 */
export type RuntimeEventCursor = {
    readonly sequence: string
    readonly publishedAtMs: number
}

export function encodeRuntimeEventCursor(input: {
    readonly sequence: string | number
    readonly publishedAt: string | Date
}): string {
    const date =
        input.publishedAt instanceof Date
            ? input.publishedAt
            : new Date(input.publishedAt)
    const sequence = String(input.sequence)
    if (
        !Number.isFinite(date.getTime()) ||
        sequence === '' ||
        (typeof input.sequence === 'number' && !Number.isFinite(input.sequence))
    ) {
        throw new TypeError('Invalid runtime event cursor input')
    }
    const publishedAt = date.toISOString()
    return `${RUNTIME_EVENT_CURSOR_PREFIX}${Buffer.from(
        JSON.stringify([publishedAt, sequence]),
        'utf8'
    ).toString('base64url')}`
}

/** Parse an opaque lifecycle-event cursor; null means malformed. */
export function decodeRuntimeEventCursor(
    raw: string
): RuntimeEventCursor | null {
    if (
        typeof raw !== 'string' ||
        !raw.startsWith(RUNTIME_EVENT_CURSOR_PREFIX) ||
        raw.length > 512
    ) {
        return null
    }
    const encoded = raw.slice(RUNTIME_EVENT_CURSOR_PREFIX.length)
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
    const publishedAtMs = Date.parse(parsed[0])
    if (Number.isNaN(publishedAtMs)) return null
    return { sequence: parsed[1], publishedAtMs }
}

/** Order cursors by publish instant, then sequence, so paging is total. */
export function compareRuntimeEventCursors(
    left: Pick<RuntimeEventCursor, 'publishedAtMs' | 'sequence'>,
    right: Pick<RuntimeEventCursor, 'publishedAtMs' | 'sequence'>
): number {
    if (left.publishedAtMs !== right.publishedAtMs) {
        return left.publishedAtMs - right.publishedAtMs
    }
    if (/^\d+$/.test(left.sequence) && /^\d+$/.test(right.sequence)) {
        const leftValue = BigInt(left.sequence)
        const rightValue = BigInt(right.sequence)
        if (leftValue < rightValue) return -1
        if (leftValue > rightValue) return 1
        return 0
    }
    return left.sequence.localeCompare(right.sequence)
}

export const runtimeEventsPublishContract = new RouteBuilder({
    method: 'POST',
    path: '/v1/events',
})
    .input((b) => b.body(runtimeEventPublishInputSchema))
    .output(runtimeEventPublishSchema)
    .errors((e) => [
        ...runtimeErrorContracts(e),
        runtimePayloadTooLargeError(e),
    ])
    .build()

export const runtimeEventsLifecycleContract = standard
    .zod(runtimeLifecycleEventSchema, 'runtimeLifecycleEvent')
    .list()
    .path('/v1/events/lifecycle')
    .input((b) => b.query(runtimeLifecycleStreamQuerySchema))
    .output(eventIterator(runtimeLifecycleEventSchema))
    .errors((e) => [...runtimeErrorContracts(e)])
    .build()

export const runtimeEventsContract = oc.router({
    publish: runtimeEventsPublishContract,
    lifecycle: runtimeEventsLifecycleContract,
})

export type RuntimeEventsContract = typeof runtimeEventsContract
