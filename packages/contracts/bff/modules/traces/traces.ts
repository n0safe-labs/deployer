import { oc } from '@orpc/contract'
import z from 'zod/v4'

import { standard, standardDomainErrorContracts } from '@deployer/orpc-utils'

/**
 * Persisted OTLP trace explorer — the `/traces/*` read surface.
 *
 * Every response carries the store's availability so a broken persisted store
 * is never rendered as "no traces". The search and detail procedures fail
 * typed `FAILED_DEPENDENCY` when the store read itself fails; the status
 * procedure reports `available: false` with the bounded error instead.
 *
 * Every exported symbol is prefixed `traces…` so the BFF barrel can export the
 * module with `export *` without colliding with `platform-metrics` trace types.
 */

export const tracesStoreName = 'persisted_otlp' as const

export const tracesSpanKindSchema = z.enum([
    'internal',
    'server',
    'client',
    'producer',
    'consumer',
    'unknown',
])
export type TracesSpanKind = z.output<typeof tracesSpanKindSchema>

export const tracesSpanStatusSchema = z.enum(['ok', 'error', 'unset'])
export type TracesSpanStatus = z.output<typeof tracesSpanStatusSchema>

export const tracesTimeWindowSchema = z.enum(['15m', '1h', '6h', '24h', '30d'])
export type TracesTimeWindow = z.output<typeof tracesTimeWindowSchema>

export const tracesStoreStatusSchema = z.object({
    store: z.literal(tracesStoreName),
    available: z.boolean(),
    /** Bounded diagnostic when the persisted store could not be reached. */
    error: z.string().nullable(),
    checkedAt: z.iso.datetime(),
})
export type TracesStoreStatus = z.output<typeof tracesStoreStatusSchema>

export const tracesSummarySchema = z.object({
    traceId: z.string().regex(/^[0-9a-f]{32}$/i, 'a 32-hex trace id'),
    rootName: z.string(),
    rootServiceName: z.string(),
    startedAt: z.iso.datetime(),
    durationMs: z.number().nonnegative(),
    spanCount: z.number().int().nonnegative(),
    errorCount: z.number().int().nonnegative(),
})
export type TracesSummary = z.output<typeof tracesSummarySchema>

export const tracesSpanSchema = z.object({
    traceId: z.string().regex(/^[0-9a-f]{32}$/i, 'a 32-hex trace id'),
    spanId: z.string().regex(/^[0-9a-f]{16}$/i, 'a 16-hex span id'),
    parentSpanId: z
        .string()
        .regex(/^[0-9a-f]{16}$/i, 'a 16-hex span id')
        .nullable(),
    name: z.string(),
    serviceName: z.string(),
    kind: tracesSpanKindSchema,
    startedAt: z.iso.datetime(),
    durationMs: z.number().nonnegative(),
    status: tracesSpanStatusSchema,
    /** Span attributes merged over resource attributes, as strings. */
    attributes: z.record(z.string(), z.string()),
})
export type TracesSpan = z.output<typeof tracesSpanSchema>

export const tracesSearchQuerySchema = z
    .object({
        service: z.string().trim().min(1).max(200).nullable().default(null),
        serviceId: z.string().trim().min(1).max(200).nullable().default(null),
        projectId: z.string().trim().min(1).max(200).nullable().default(null),
        status: tracesSpanStatusSchema.nullable().default(null),
        attributeKey: z
            .string()
            .trim()
            .min(1)
            .max(200)
            .nullable()
            .default(null),
        attributeValue: z.string().max(500).nullable().default(null),
        traceId: z
            .string()
            .regex(/^[0-9a-f]{32}$/i, 'a 32-hex trace id')
            .nullable()
            .default(null),
        from: z.iso.datetime().nullable().default(null),
        to: z.iso.datetime().nullable().default(null),
        window: tracesTimeWindowSchema.nullable().default(null),
        limit: z.number().int().min(1).max(200).default(50),
    })
    .superRefine((value, context) => {
        if (value.attributeValue !== null && value.attributeKey === null) {
            context.addIssue({
                code: 'custom',
                path: ['attributeValue'],
                message: 'attributeValue requires attributeKey',
            })
        }
        if (value.from !== null && value.to !== null) {
            const from = Date.parse(value.from)
            const to = Date.parse(value.to)
            if (Number.isFinite(from) && Number.isFinite(to) && from > to) {
                context.addIssue({
                    code: 'custom',
                    path: ['from'],
                    message: 'from must not be after to',
                })
            }
        }
    })
export type TracesSearchQuery = z.output<typeof tracesSearchQuerySchema>

export const tracesSearchResultSchema = z.object({
    status: tracesStoreStatusSchema,
    traces: z.array(tracesSummarySchema),
    /** True when exactly `limit` traces were returned; more may exist. */
    truncated: z.boolean(),
})
export type TracesSearchResult = z.output<typeof tracesSearchResultSchema>

export const tracesDetailSchema = z.object({
    status: tracesStoreStatusSchema,
    traceId: z.string().regex(/^[0-9a-f]{32}$/i, 'a 32-hex trace id'),
    found: z.boolean(),
    startedAt: z.iso.datetime().nullable(),
    durationMs: z.number().nonnegative().nullable(),
    services: z.array(z.string()),
    spans: z.array(tracesSpanSchema),
})
export type TracesDetail = z.output<typeof tracesDetailSchema>

const searchOps = standard.zod(
    tracesSearchResultSchema,
    'bffTracesSearchResult'
)
const statusOps = standard.zod(tracesStoreStatusSchema, 'bffTracesStatus')
const detailOps = standard.zod(tracesDetailSchema, 'bffTraceDetail')

export const tracesSearchContract = searchOps
    .list()
    .path('/traces/search')
    .input(tracesSearchQuerySchema)
    .output(tracesSearchResultSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

/** Static route must be declared before `/traces/{traceId}`. */
export const tracesStatusContract = statusOps
    .read()
    .path('/traces/status')
    .input(z.object({}).optional())
    .output(tracesStoreStatusSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

export const tracesGetContract = detailOps
    .read()
    .path('/traces/{traceId}')
    .input((b) =>
        b.params(
            z.object({
                traceId: z
                    .string()
                    .regex(/^[0-9a-f]{32}$/i, 'a 32-hex trace id'),
            })
        )
    )
    .output(tracesDetailSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

export const tracesContract = oc.router({
    search: tracesSearchContract,
    // Static route before the `{traceId}` parameter route.
    status: tracesStatusContract,
    get: tracesGetContract,
})

export type TracesContract = typeof tracesContract
