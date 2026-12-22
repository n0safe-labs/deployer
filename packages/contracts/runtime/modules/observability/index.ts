import { oc } from '@orpc/contract'
import { openapi } from '@orpc/openapi'
import z from 'zod/v4'

import { standard, standardDomainErrorContracts } from '@deployer/orpc-utils'

import { logSearchContract } from './log-search'
import { serviceMetricHistoryContract } from './metrics-history'
import { sloRollbackRouter } from './slo-rollback'

export * from './slo-rollback'

/**
 * The per-service scrape descriptor a Prometheus/VM job consumes.
 *
 * The runtime owns the settings, so it owns the answer: a scrape job asks for one
 * service and receives the target shape, or the reason the saved configuration is not
 * scrapable. There is no agent protocol here — the job reads this over HTTP.
 */
export const observabilityScrapeDescriptorSchema = z.object({
    enabled: z.boolean(),
    path: z.string(),
    /** `0` when scraping is disabled. */
    port: z.number().int().min(0).max(65_535),
    scheme: z.enum(['http', 'https']),
    intervalSeconds: z.number().positive(),
    labels: z.record(z.string(), z.string()),
})
export type ObservabilityScrapeDescriptor = z.output<
    typeof observabilityScrapeDescriptorSchema
>

export const observabilityScrapeResultSchema = z.discriminatedUnion('ok', [
    z.object({
        ok: z.literal(true),
        descriptor: observabilityScrapeDescriptorSchema,
    }),
    z.object({ ok: z.literal(false), reason: z.string() }),
])
export type ObservabilityScrapeResult = z.output<
    typeof observabilityScrapeResultSchema
>

const ops = standard.zod(observabilityScrapeResultSchema, 'observabilityScrape')

export const observabilityScrapeContract = ops
    .list()
    .path('/observability/scrape')
    .summary('Resolve the scrape descriptor of a service')
    .input((b) => b.query(z.object({ serviceId: z.uuid() })))
    .output(observabilityScrapeResultSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

// ─── Persisted container logs ───────────────────────────────────────────────

export const runtimeLogStreamSchema = z.enum(['stdout', 'stderr'])
export type RuntimeLogStream = z.output<typeof runtimeLogStreamSchema>

export const runtimeLogLevelSchema = z.enum(['info', 'warn', 'error'])
export type RuntimeLogLevel = z.output<typeof runtimeLogLevelSchema>

/** One persisted line, labelled with the service, deployment and environment it came from. */
export const runtimeLogLineSchema = z.object({
    id: z.uuid(),
    containerId: z.string(),
    containerName: z.string(),
    /** The fleet node that collected the line; null when no node identity was bound. */
    nodeId: z.string().nullable(),
    serviceId: z.uuid().nullable(),
    deploymentId: z.uuid().nullable(),
    projectId: z.uuid().nullable(),
    environment: z.string().nullable(),
    occurredAt: z.string(),
    stream: runtimeLogStreamSchema,
    level: runtimeLogLevelSchema,
    message: z.string(),
})
export type RuntimeLogLine = z.output<typeof runtimeLogLineSchema>

export const runtimeLogsQuerySchema = z.object({
    serviceId: z.uuid(),
    /** Narrow to lines collected on one node; absent means every node. */
    nodeId: z.string().trim().min(1).max(128).optional(),
    /** Absent means every replica of the service. */
    deploymentId: z.uuid().optional(),
    environment: z.string().trim().min(1).max(100).optional(),
    /** Container names or ids; absent means every selected replica. */
    containers: z.array(z.string().min(1)).max(100).optional(),
    levels: z.array(runtimeLogLevelSchema).min(1).max(3).optional(),
    /** Literal, case-insensitive substring. */
    search: z.string().trim().min(1).max(512).optional(),
    since: z.coerce.date().optional(),
    until: z.coerce.date().optional(),
    /** Older-than cursor for paging backwards; the newest page leaves it absent. */
    before: z.coerce.date().optional(),
    limit: z.coerce.number().int().min(1).max(1_000).default(300),
})
export type RuntimeLogsQuery = z.output<typeof runtimeLogsQuerySchema>

export const runtimeLogsPageSchema = z.object({
    lines: z.array(runtimeLogLineSchema),
    /** The oldest line's timestamp when a full page has older lines, else null. */
    nextCursor: z.string().nullable(),
    /** True when the page was full; older lines may exist. */
    truncated: z.boolean(),
    /** When the retention window currently starts. */
    retentionFrom: z.string(),
    generatedAt: z.string(),
})
export type RuntimeLogsPage = z.output<typeof runtimeLogsPageSchema>

const logsOps = standard.zod(runtimeLogsPageSchema, 'observabilityLogs')

export const observabilityLogsContract = logsOps
    .list()
    .path('/observability/logs')
    .summary('Read persisted container logs of a service')
    .input((b) => b.query(runtimeLogsQuerySchema))
    .output(runtimeLogsPageSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

export const observabilityContract = oc
    .meta(openapi({ tags: ['Observability'] }))
    .router({
        scrape: observabilityScrapeContract,
        logs: observabilityLogsContract,
        metricHistory: serviceMetricHistoryContract,
        logSearch: logSearchContract,
        sloRollback: sloRollbackRouter,
    })

export type ObservabilityContract = typeof observabilityContract
