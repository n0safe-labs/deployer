import { oc } from '@orpc/contract'
import { openapi } from '@orpc/openapi'
import z from 'zod/v4'

import { standard, standardDomainErrorContracts } from '@deployer/orpc-utils'
import {
    logsStreamEventSchema as runtimeLogsStreamEventSchema,
    logsStreamQuerySchema as runtimeLogsStreamQuerySchema,
} from '@deployer/runtime-contracts/modules/logs'
import {
    runtimeLogLevelSchema,
    runtimeLogLineSchema,
    runtimeLogStreamSchema,
} from '@deployer/runtime-contracts/modules/observability/index'

/**
 * The cross-service log explorer screen (`/logs`).
 *
 * ── WHAT THE BFF RESOLVES, AND WHY ──────────────────────────────────────────
 * The runtime store can answer "these lines", but it cannot decide who may see a
 * service: the membership rows live in the project tier. The BFF therefore
 * resolves the caller's visible services first, intersects the screen's optional
 * service filter with them, and sends the resulting ids to the runtime. A
 * service the caller cannot see is never named in the answer, so the page cannot
 * use it to enumerate what exists.
 *
 * ── WHY THE FACETS ARE IN THE SAME PAYLOAD ──────────────────────────────────
 * A filter needs options. Returning the services and the recent deployments the
 * filters can name makes the screen one read instead of a chain of list calls,
 * and the deployment facet is already scoped to the same visible services.
 */

/** One stored line, with the service name the BFF resolved for the screen. */
export const logsExplorerLineSchema = runtimeLogLineSchema.extend({
    /** Null when the service row disappeared after the line was written. */
    serviceName: z.string().nullable(),
    /** Resolved from the fleet node inventory when available; null when unknown. */
    nodeName: z.string().nullable(),
})
export type LogsExplorerLine = z.output<typeof logsExplorerLineSchema>

/** A service the caller may read; the filter's options. */
export const logsExplorerServiceSchema = z.object({
    id: z.uuid(),
    name: z.string(),
    projectId: z.uuid(),
})
export type LogsExplorerService = z.output<typeof logsExplorerServiceSchema>

/** A deployment the environment/deployment filter can name. */
export const logsExplorerDeploymentSchema = z.object({
    id: z.uuid(),
    serviceId: z.uuid(),
    environment: z.string(),
    status: z.string(),
    createdAt: z.string(),
})
export type LogsExplorerDeployment = z.output<
    typeof logsExplorerDeploymentSchema
>

export const logsExplorerQuerySchema = z.object({
    /** Narrow to one project; absent means every project the caller can see. */
    projectId: z.uuid().optional(),
    /** Narrow to these services; absent means every visible service. */
    serviceIds: z.array(z.uuid()).max(200).optional(),
    /** Narrow to lines collected on one node; absent means every node. */
    nodeId: z.string().trim().min(1).max(128).optional(),
    /** One deployment's replicas across the selected services. */
    deploymentId: z.uuid().optional(),
    environment: z.string().trim().min(1).max(100).optional(),
    levels: z.array(runtimeLogLevelSchema).min(1).max(3).optional(),
    streams: z.array(runtimeLogStreamSchema).min(1).max(2).optional(),
    /**
     * Structured search (up to 512 characters): bare terms and `"quoted
     * phrases"` match the message case-insensitively, `-term` / `-"phrase"`
     * exclude matches, and `level:`, `stream:`, `environment:`,
     * `deployment:`, `project:` and `container:` filter those columns.
     * Unknown `key:value` and malformed values stay literal terms; an unclosed
     * quote reads the rest of the query as one phrase. See the runtime
     * contract's `parseLogSearchQuery`.
     */
    search: z.string().trim().min(1).max(512).optional(),
    since: z.coerce.date().optional(),
    until: z.coerce.date().optional(),
    /** Older-than cursor for paging backwards; the newest page leaves it absent. */
    before: z.coerce.date().optional(),
    limit: z.coerce.number().int().min(1).max(1_000).default(300),
})
export type LogsExplorerQuery = z.output<typeof logsExplorerQuerySchema>

export const logsExplorerSchema = z.object({
    /** Newest last, like the service history tab. */
    lines: z.array(logsExplorerLineSchema),
    /** The oldest timestamp when older lines may exist; null when the page is the end. */
    nextCursor: z.string().nullable(),
    truncated: z.boolean(),
    /** When the runtime's retention window currently starts. */
    retentionFrom: z.string(),
    /** Services the caller can read; the service filter's options. */
    services: z.array(logsExplorerServiceSchema),
    /** Recent deployments of those services; the deployment filter's options. */
    deployments: z.array(logsExplorerDeploymentSchema),
    /** Runtime sources that did not answer. */
    notChecked: z.array(z.string()),
    /** Sources this caller may not read. */
    denied: z.array(z.string()),
    generatedAt: z.string(),
})
export type LogsExplorer = z.output<typeof logsExplorerSchema>

const logsExplorerOps = standard.zod(logsExplorerSchema, 'logsExplorer')

export const bffLogsExplorerContract = logsExplorerOps
    .list()
    .path('/logs/explore')
    .summary('Read logs across the services a caller can see')
    .input((b) => b.query(logsExplorerQuerySchema))
    .output(logsExplorerSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

/**
 * The live tail's query: the runtime stream filters, with the BFF's visibility
 * resolution input (`projectId` and optional `serviceIds`). The BFF resolves the
 * service ids itself before delegating, exactly as the explorer does.
 */
export const logsStreamQuerySchema = runtimeLogsStreamQuerySchema
    .omit({ serviceIds: true })
    .extend({
        /** Narrow to one project; absent means every project the caller can see. */
        projectId: z.uuid().optional(),
        /** Narrow to these services; absent means every visible service. */
        serviceIds: z.array(z.uuid()).max(200).optional(),
    })
export type LogsStreamQuery = z.output<typeof logsStreamQuerySchema>

export const logsStreamEventSchema = runtimeLogsStreamEventSchema
export type LogsStreamEvent = z.output<typeof logsStreamEventSchema>

const bffLogsStreamOps = standard.zod(logsStreamEventSchema, 'logsStream')

export const bffLogsStreamContract = bffLogsStreamOps
    .list()
    .path('/logs/stream')
    .summary('Follow logs across the services a caller can see')
    .input((b) => b.query(logsStreamQuerySchema))
    .output((b) => b.observable(logsStreamEventSchema))
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

export const bffLogsContract = oc.meta(openapi({ tags: ['Logs'] })).router({
    explore: bffLogsExplorerContract,
    stream: bffLogsStreamContract,
})

export type BffLogsContract = typeof bffLogsContract
