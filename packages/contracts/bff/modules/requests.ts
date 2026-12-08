import { oc } from '@orpc/contract'
import z from 'zod/v4'

import { standard, standardDomainErrorContracts } from '@deployer/orpc-utils'
import {
    requestsAppliedFiltersSchema,
    requestsEventSchema,
    requestsQuerySchema as runtimeRequestsQuerySchema,
    requestsRangeSchema,
    requestsSourceSchema,
    requestsSummarySchema,
} from '@deployer/runtime-contracts/modules/requests'

/**
 * Requests — the console's view of the ingress access log.
 *
 * The runtime owns the log reader, the bounded store and the aggregation. This
 * contract is the screen shape: it names whether the source is usable, keeps a
 * failed or unconfigured read distinct from an empty one, and carries the same
 * bounded filters the runtime applies.
 *
 * ── WHY `source.configured` IS ON THE SCREEN ───────────────────────────────
 * A Traefik deployment without `--accesslog` has no requests to show. Rendering
 * zero requests would be a lie, so the screen receives the prerequisite sentence
 * and renders "not configured" instead of a chart of zeroes.
 */

export const requestsScreenStatusSchema = z.enum([
    'live',
    'empty',
    'not-configured',
    'unavailable',
])
export type RequestsScreenStatus = z.output<typeof requestsScreenStatusSchema>

export const requestsScreenSchema = z.object({
    status: requestsScreenStatusSchema,
    range: requestsRangeSchema,
    applied: requestsAppliedFiltersSchema,
    events: z.array(requestsEventSchema),
    /** Null only when the runtime could not be read at all. */
    summary: requestsSummarySchema.nullable(),
    /** Null only when the runtime could not be read at all. */
    source: requestsSourceSchema.nullable(),
    /** True when the aggregate sample was full; the figures are the newest window. */
    truncated: z.boolean(),
    notChecked: z.array(z.literal('runtime')),
    denied: z.array(z.literal('runtime')),
    generatedAt: z.string(),
})
export type RequestsScreen = z.output<typeof requestsScreenSchema>

export const requestsQuerySchema = runtimeRequestsQuerySchema
export type RequestsQuery = z.output<typeof requestsQuerySchema>
export type RequestsQueryInput = z.input<typeof requestsQuerySchema>

const requestsOps = standard.zod(requestsScreenSchema, 'requests')

export const bffRequestsGetContract = requestsOps
    .list()
    .path('/requests')
    .input((builder) => builder.query(requestsQuerySchema))
    .output(requestsScreenSchema)
    .errors((error) => [...standardDomainErrorContracts(error)])
    .build()

export const bffRequestsContract = oc.router({
    get: bffRequestsGetContract,
})

export {
    requestsEventSchema,
    requestsSourceSchema,
    requestsSummarySchema,
    requestsRangeSchema,
}
export type {
    RequestsAppliedFilters,
    RequestsCount,
    RequestsEvent,
    RequestsMethod,
    RequestsRange,
    RequestsSource,
    RequestsStatusClass,
    RequestsSummary,
} from '@deployer/runtime-contracts/modules/requests'
