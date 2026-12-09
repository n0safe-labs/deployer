import { oc } from '@orpc/contract'
import { openapi } from '@orpc/openapi'
import z from 'zod/v4'

import { standard, standardDomainErrorContracts } from '@deployer/orpc-utils'

import {
    runtimeLogLevelSchema,
    runtimeLogLineSchema,
    runtimeLogStreamSchema,
} from './observability'

/**
 * The cross-service log explorer.
 *
 * ── WHY A SEPARATE READ FROM `observability.logs` ───────────────────────────
 * `observability.logs` answers "the history of ONE service" and takes a service id
 * the BFF has already authorized through the project read. The explorer answers a
 * different question ("what did these services write in this window") and is
 * bounded by the service ids the BFF resolved as visible to the caller. The store
 * is the same table; the predicate and the fan-in are what differ.
 *
 * ── WHY THE CALLER NAMES THE SERVICES ───────────────────────────────────────
 * The runtime cannot see the project tier's membership rows, so it must not
 * decide who may read a service. The BFF resolves the caller's visible services
 * first and sends their ids; the runtime returns only lines of those services.
 * `projectId` is an optional narrowing predicate, not the authorization.
 */
export const logsExplorerQuerySchema = z.object({
    /** Services to include. The BFF sends the ids the caller may see; empty is refused. */
    serviceIds: z.array(z.uuid()).min(1).max(200),
    /** Narrowing only: the labels the collector copied onto the line. */
    projectId: z.uuid().optional(),
    /** One deployment's replicas across every selected service. */
    deploymentId: z.uuid().optional(),
    environment: z.string().trim().min(1).max(100).optional(),
    levels: z.array(runtimeLogLevelSchema).min(1).max(3).optional(),
    streams: z.array(runtimeLogStreamSchema).min(1).max(2).optional(),
    /** Literal, case-insensitive substring of the message. */
    search: z.string().trim().min(1).max(512).optional(),
    since: z.coerce.date().optional(),
    until: z.coerce.date().optional(),
    /** Older-than cursor for paging backwards; the newest page leaves it absent. */
    before: z.coerce.date().optional(),
    limit: z.coerce.number().int().min(1).max(1_000).default(300),
})
export type LogsExplorerQuery = z.output<typeof logsExplorerQuerySchema>

export const logsExplorerPageSchema = z.object({
    /** Newest last, the same projection the per-service history uses. */
    lines: z.array(runtimeLogLineSchema),
    /** The oldest timestamp when older lines may exist; null when the page is the end. */
    nextCursor: z.string().nullable(),
    truncated: z.boolean(),
    /** When the store's retention window currently starts. */
    retentionFrom: z.string(),
    generatedAt: z.string(),
})
export type LogsExplorerPage = z.output<typeof logsExplorerPageSchema>

const logsExplorerOps = standard.zod(logsExplorerPageSchema, 'logsExplorer')

export const logsExplorerContract = logsExplorerOps
    .list()
    .path('/logs/explore')
    .summary('Read persisted logs across services')
    .input((b) => b.query(logsExplorerQuerySchema))
    .output(logsExplorerPageSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

export const logsContract = oc
    .meta(openapi({ tags: ['Observability'] }))
    .router({ explore: logsExplorerContract })

export type LogsContract = typeof logsContract
