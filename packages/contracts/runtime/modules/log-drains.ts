import { oc } from '@orpc/contract'
import { openapi } from '@orpc/openapi'
import z from 'zod/v4'

import { standard, standardDomainErrorContracts } from '@deployer/orpc-utils'

/**
 * Outbound log drains.
 *
 * A drain copies deployment log lines AND service/container log lines to one
 * operator-chosen HTTP endpoint. The runtime persists the drain, batches the lines
 * and records every delivery attempt; the local `deployment_logs` and `runtime_logs`
 * rows remain the record and keep working when every destination is down.
 *
 * `headers` and `token` are write-only: the API accepts them on create/update and
 * reports only header NAMES and `tokenConfigured`. They are encrypted at rest.
 */

export const logDrainKindSchema = z.enum(['webhook', 'loki', 'otlp'])
export type LogDrainKind = z.output<typeof logDrainKindSchema>

export const logDrainLevelSchema = z.enum(['debug', 'info', 'warn', 'error'])
export type LogDrainLevel = z.output<typeof logDrainLevelSchema>

/**
 * Header names are RFC 7230 tokens. Hop-by-hop and framing headers are refused:
 * the transport owns them, and a stored `Host`/`Content-Length` would let a drain
 * corrupt its own request.
 */
export const LOG_DRAIN_HEADER_NAME_PATTERN = /^[A-Za-z0-9!#$%&'*+.^_`|~-]+$/
export const LOG_DRAIN_RESERVED_HEADERS = [
    'host',
    'connection',
    'content-length',
    'transfer-encoding',
    'upgrade',
    'keep-alive',
    'proxy-authenticate',
    'proxy-authorization',
    'te',
    'trailer',
] as const

export const logDrainHeadersSchema = z
    .record(
        z
            .string()
            .min(1)
            .max(120)
            .regex(
                LOG_DRAIN_HEADER_NAME_PATTERN,
                'Header names may contain letters, digits and RFC token punctuation only'
            ),
        z
            .string()
            .max(4096)
            .refine((value) => !/[\r\n]/.test(value), {
                message: 'Header values may not contain line breaks',
            })
    )
    .refine(
        (headers) =>
            !Object.keys(headers).some((name) =>
                (LOG_DRAIN_RESERVED_HEADERS as readonly string[]).includes(
                    name.toLowerCase()
                )
            ),
        { message: 'Host, framing and proxy headers are set by the transport' }
    )
    .refine((headers) => Object.keys(headers).length <= 32, {
        message: 'At most 32 custom headers are allowed',
    })
export type LogDrainHeaders = z.output<typeof logDrainHeadersSchema>

export const logDrainFilterSchema = z.object({
    projectId: z.uuid().nullable().default(null),
    serviceId: z.uuid().nullable().default(null),
    /** Environment NAME, e.g. `production`; matching is case-insensitive. */
    environment: z.string().trim().min(1).max(120).nullable().default(null),
    minLevel: logDrainLevelSchema.default('info'),
    /** Case-insensitive substring of the line. Literal text, not a regular expression. */
    textPattern: z.string().trim().min(1).max(200).nullable().default(null),
})
export type LogDrainFilter = z.output<typeof logDrainFilterSchema>

/**
 * An update carries only the fields the caller changed, so it must NOT apply the
 * create-time defaults (an omitted `minLevel` must not reset a stored `warn` to
 * `info`).
 */
export const logDrainFilterPatchSchema = z.object({
    projectId: z.uuid().nullable().optional(),
    serviceId: z.uuid().nullable().optional(),
    environment: z.string().trim().min(1).max(120).nullable().optional(),
    minLevel: logDrainLevelSchema.optional(),
    textPattern: z.string().trim().min(1).max(200).nullable().optional(),
})
export type LogDrainFilterPatch = z.output<typeof logDrainFilterPatchSchema>

export const logDrainDeliveryStatusSchema = z.enum([
    'retrying',
    'delivered',
    'failed',
    'dead-letter',
])
export type LogDrainDeliveryStatus = z.output<
    typeof logDrainDeliveryStatusSchema
>

export const logDrainDeliverySchema = z.object({
    id: z.uuid(),
    drainId: z.uuid(),
    status: logDrainDeliveryStatusSchema,
    /** Lines in the batch. */
    batchSize: z.number().int().nonnegative(),
    attempts: z.number().int().nonnegative(),
    /** The last HTTP status the target answered with, or null when it never answered. */
    statusCode: z.number().int().nullable(),
    /** Bounded, redacted sentence. Never a request header, token or target URL. */
    error: z.string().nullable(),
    firstAttemptAt: z.string(),
    lastAttemptAt: z.string(),
    deliveredAt: z.string().nullable(),
    createdAt: z.string(),
})
export type LogDrainDelivery = z.output<typeof logDrainDeliverySchema>

export const logDrainSchema = z.object({
    id: z.uuid(),
    name: z.string(),
    kind: logDrainKindSchema,
    /** http(s) only, no embedded credentials. */
    url: z.string(),
    enabled: z.boolean(),
    /** Header names only. Values are write-only and encrypted at rest. */
    headerNames: z.array(z.string()),
    tokenConfigured: z.boolean(),
    filters: logDrainFilterSchema,
    batchSize: z.number().int().positive(),
    flushIntervalMs: z.number().int().positive(),
    createdAt: z.string(),
    updatedAt: z.string(),
    lastDelivery: logDrainDeliverySchema.nullable(),
})
export type LogDrain = z.output<typeof logDrainSchema>

export const logDrainQueueStatsSchema = z.object({
    /** Lines waiting in the bounded in-process queue. */
    depth: z.number().int().nonnegative(),
    capacity: z.number().int().positive(),
    /** Lines dropped because the queue was full since process start. */
    dropped: z.number().int().nonnegative(),
})
export type LogDrainQueueStats = z.output<typeof logDrainQueueStatsSchema>

export const logDrainListSchema = z.object({
    drains: z.array(logDrainSchema),
    queue: logDrainQueueStatsSchema,
    generatedAt: z.string(),
})
export type LogDrainList = z.output<typeof logDrainListSchema>

export const logDrainStatusRowSchema = z.object({
    id: z.uuid(),
    name: z.string(),
    enabled: z.boolean(),
    lastDelivery: logDrainDeliverySchema.nullable(),
})
export type LogDrainStatusRow = z.output<typeof logDrainStatusRowSchema>

export const logDrainStatusSchema = z.object({
    drains: z.array(logDrainStatusRowSchema),
    queue: logDrainQueueStatsSchema,
    generatedAt: z.string(),
})
export type LogDrainStatus = z.output<typeof logDrainStatusSchema>

export const logDrainCreateBodySchema = z.object({
    name: z.string().trim().min(1).max(120),
    kind: logDrainKindSchema,
    url: z.string().trim().min(1).max(2048),
    enabled: z.boolean().default(true),
    headers: logDrainHeadersSchema.optional(),
    /** Stored sealed; sent as `Authorization: Bearer <token>`. Null clears it on update. */
    token: z.string().trim().min(1).max(4096).nullable().optional(),
    filters: logDrainFilterSchema.partial().optional(),
    batchSize: z.number().int().min(1).max(1000).default(100),
    flushIntervalMs: z.number().int().min(1000).max(300_000).default(5000),
})
export type LogDrainCreateBody = z.output<typeof logDrainCreateBodySchema>

export const logDrainUpdateBodySchema = z.object({
    name: z.string().trim().min(1).max(120).optional(),
    kind: logDrainKindSchema.optional(),
    url: z.string().trim().min(1).max(2048).optional(),
    enabled: z.boolean().optional(),
    headers: logDrainHeadersSchema.nullable().optional(),
    /** Omit to keep the stored token; null to clear it. */
    token: z.string().trim().min(1).max(4096).nullable().optional(),
    filters: logDrainFilterPatchSchema.nullable().optional(),
    batchSize: z.number().int().min(1).max(1000).optional(),
    flushIntervalMs: z.number().int().min(1000).max(300_000).optional(),
})
export type LogDrainUpdateBody = z.output<typeof logDrainUpdateBodySchema>

export const logDrainTestResultSchema = z.object({
    delivered: z.boolean(),
    statusCode: z.number().int().nullable(),
    error: z.string().nullable(),
    at: z.string(),
})
export type LogDrainTestResult = z.output<typeof logDrainTestResultSchema>

/**
 * The honest answer to a manual flush. It reports what this pass scheduled and
 * the remaining queue snapshot; the receiver outcomes live in the delivery
 * ledger, so a flush never claims a delivery succeeded.
 */
export const logDrainFlushResultSchema = z.object({
    /** Batches scheduled by this flush pass. */
    batches: z.number().int().nonnegative(),
    queue: logDrainQueueStatsSchema,
    at: z.string(),
})
export type LogDrainFlushResult = z.output<typeof logDrainFlushResultSchema>

export const logDrainDeleteResultSchema = z.object({ deleted: z.literal(true) })

export const logDrainDeliveryQuerySchema = z.object({
    drainId: z.uuid().optional(),
    status: logDrainDeliveryStatusSchema.optional(),
    limit: z.coerce.number().int().min(1).max(200).default(50),
    /**
     * Opaque keyset cursor: the `nextCursor` of the previous page.
     *
     * The ledger is not a fixed window. A cursor lets an old drain page back
     * through its whole history instead of the screen saying "no recent
     * delivery" because only the newest 500 rows were ever read.
     */
    cursor: z.string().trim().min(1).max(200).optional(),
})

export const logDrainDeliveriesSchema = z.object({
    deliveries: z.array(logDrainDeliverySchema),
    /** The cursor for the next (older) page, or null when this is the last page. */
    nextCursor: z.string().nullable(),
    generatedAt: z.string(),
})
export type LogDrainDeliveries = z.output<typeof logDrainDeliveriesSchema>

const listOps = standard.zod(logDrainListSchema, 'logDrainList')
const statusOps = standard.zod(logDrainStatusSchema, 'logDrainStatus')
const createOps = standard.zod(logDrainSchema, 'logDrainCreate')
const updateOps = standard.zod(logDrainSchema, 'logDrainUpdate')
const deleteOps = standard.zod(logDrainDeleteResultSchema, 'logDrainDelete')
const testOps = standard.zod(logDrainTestResultSchema, 'logDrainTest')
const flushOps = standard.zod(logDrainFlushResultSchema, 'logDrainFlush')
const deliveriesOps = standard.zod(
    logDrainDeliveriesSchema,
    'logDrainDeliveries'
)

export const logDrainListContract = listOps
    .read()
    .path('/log-drains')
    .input(z.object({}))
    .output(logDrainListSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

export const logDrainStatusContract = statusOps
    .read()
    .path('/log-drains/status')
    .input(z.object({}))
    .output(logDrainStatusSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

export const logDrainCreateContract = createOps
    .create()
    .path('/log-drains')
    .input((b) => b.body(logDrainCreateBodySchema))
    .output(logDrainSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

export const logDrainUpdateContract = updateOps
    .patch()
    .path('/log-drains/{id}')
    .input((b) =>
        b.params(z.object({ id: z.uuid() })).body(logDrainUpdateBodySchema)
    )
    .output(logDrainSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

export const logDrainDeleteContract = deleteOps
    .delete()
    .path('/log-drains/{id}')
    .input((b) => b.params(z.object({ id: z.uuid() })))
    .output(logDrainDeleteResultSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

/** Send one synthetic line through the REAL destination adapter. */
export const logDrainTestContract = testOps
    .create()
    .path('/log-drains/{id}/test')
    .input((b) =>
        b.params(z.object({ id: z.uuid() })).body(z.object({}).optional())
    )
    .output(logDrainTestResultSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

/** Schedule queued lines now; outcomes are recorded in the delivery ledger. */
export const logDrainFlushContract = flushOps
    .create()
    .path('/log-drains/flush')
    .input((b) => b.body(z.object({}).optional()))
    .output(logDrainFlushResultSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

export const logDrainDeliveriesContract = deliveriesOps
    .list()
    .path('/log-drains/deliveries')
    .input((b) => b.query(logDrainDeliveryQuerySchema))
    .output(logDrainDeliveriesSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

export const logDrainContract = oc
    .meta(openapi({ tags: ['Log drains'] }))
    .router({
        list: logDrainListContract,
        status: logDrainStatusContract,
        create: logDrainCreateContract,
        update: logDrainUpdateContract,
        delete: logDrainDeleteContract,
        test: logDrainTestContract,
        flush: logDrainFlushContract,
        deliveries: logDrainDeliveriesContract,
    })

export type LogDrainContract = typeof logDrainContract
