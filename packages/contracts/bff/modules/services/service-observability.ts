import { oc } from '@orpc/contract'
import z from 'zod/v4'

import { standard, standardDomainErrorContracts } from '@deployer/orpc-utils'

import { fleetContainerStatusSchema } from '../fleet/fleet'

import { serviceIdSchema } from './services'

/**
 * Service observability — the log and metric tabs of `/services/[serviceId]`.
 *
 * ── WHAT THE RUNTIME ACTUALLY SERVES ────────────────────────────────────────
 * `svc-runtime` can tail one container's log (`docker.containers.logs.list`), stream the
 * same lines (`docker.containers.streams.logs`), stream the Docker event feed with live
 * container metrics (`docker.runtime.stream`, `action = metrics`), and list this service's
 * containers through the Docker inventory. This module composes exactly those.
 *
 * ── THERE IS NO HISTORY STORE ───────────────────────────────────────────────
 * Nothing before the read or the subscription exists. `metrics` therefore samples the LIVE
 * event feed for a bounded moment and says `since this read`; `metricsStream` starts when the
 * tab subscribes. No point is invented, back-filled or averaged into a fake range. A caller
 * that wants "the last hour" must be told the runtime has none.
 *
 * ── WHY `notChecked` AND `denied` ARE TWO LISTS ─────────────────────────────
 * A source the runtime could not answer and a source this caller may not read are different
 * facts. Both leave their block empty; only one means "ask someone with more rights".
 */

// ─── Shared vocabulary ──────────────────────────────────────────────────────

export const serviceObservabilityContainerHealthSchema = z.enum([
    'healthy',
    'unhealthy',
    'starting',
    'none',
])

/** One container of the service, as the Docker inventory reports it. */
export const serviceObservabilityContainerSchema = z.object({
    id: z.string(),
    name: z.string(),
    status: fleetContainerStatusSchema,
    health: serviceObservabilityContainerHealthSchema,
    restartCount: z.number().int().nonnegative(),
    startedAt: z.string().nullable(),
})
export type ServiceObservabilityContainer = z.output<
    typeof serviceObservabilityContainerSchema
>

/** One live container-stats sample. Percentages are 0–100; the byte figures are KiB. */
export const serviceObservabilitySampleSchema = z.object({
    at: z.string(),
    cpu: z.number(),
    memory: z.number(),
    networkRxKb: z.number(),
    networkTxKb: z.number(),
    ioReadKb: z.number(),
    ioWriteKb: z.number(),
})
export type ServiceObservabilitySample = z.output<
    typeof serviceObservabilitySampleSchema
>

// ─── Logs ───────────────────────────────────────────────────────────────────

/** One line attributed to the container that wrote it. */
export const serviceObservabilityLogLineSchema = z.object({
    /** `${containerId}:${runtime log id}` — unique across the service's containers. */
    id: z.string(),
    containerId: z.string(),
    containerName: z.string(),
    at: z.string(),
    stream: z.enum(['stdout', 'stderr']),
    level: z.enum(['info', 'warn', 'error']),
    text: z.string(),
})
export type ServiceObservabilityLogLine = z.output<
    typeof serviceObservabilityLogLineSchema
>

export const serviceObservabilityLogsQuerySchema = z.object({
    /**
     * Narrow the read to the containers of one deployment; absent means every container of
     * the service. A release page passes this so it shows its own replicas only.
     */
    deploymentId: z.uuid().optional(),
    /** Container names or ids to narrow the read; absent means every container of the service. */
    containers: z.array(z.string().min(1)).max(100).optional(),
    since: z.coerce.date().optional(),
    limit: z.coerce.number().int().min(1).max(2_000).default(300),
})

export const serviceObservabilityLogsStreamQuerySchema = z.object({
    /** Absent means every container of the service; set it to follow one deployment's replicas. */
    deploymentId: z.uuid().optional(),
    containers: z.array(z.string().min(1)).max(100).optional(),
})

/**
 * `deploymentId` narrows the read to the containers of one deployment and `containers` to
 * named ones; absent, both mean the whole service.
 */
export const serviceObservabilityMetricsQuerySchema = z.object({
    deploymentId: z.uuid().optional(),
    containers: z.array(z.string().min(1)).max(100).optional(),
})

export const serviceObservabilityLogsSchema = z.object({
    /** The service's name, or null when the project read did not answer. */
    serviceName: z.string().nullable(),
    /** The containers this read looked at, by their real engine names. */
    containers: z.array(serviceObservabilityContainerSchema),
    /** Newest last; the merged tail of every selected container. */
    lines: z.array(serviceObservabilityLogLineSchema),
    /** Sources that did not answer: `service`, `containers`, or a container name. */
    notChecked: z.array(z.string()),
    /** Sources this caller may not read. */
    denied: z.array(z.string()),
    generatedAt: z.string(),
})
export type ServiceObservabilityLogs = z.output<
    typeof serviceObservabilityLogsSchema
>

/**
 * The persisted history query.
 *
 * The live read above tails what Docker still holds; this reads the runtime's log
 * store, which keeps lines after their container is gone. Filters are applied by
 * the store, so `search` is a literal case-insensitive substring, not a regex.
 */
export const serviceObservabilityLogsHistoryQuerySchema = z.object({
    deploymentId: z.uuid().optional(),
    environment: z.string().trim().min(1).max(100).optional(),
    containers: z.array(z.string().min(1)).max(100).optional(),
    levels: z
        .array(z.enum(['info', 'warn', 'error']))
        .min(1)
        .max(3)
        .optional(),
    search: z.string().trim().min(1).max(512).optional(),
    since: z.coerce.date().optional(),
    until: z.coerce.date().optional(),
    before: z.coerce.date().optional(),
    limit: z.coerce.number().int().min(1).max(1_000).default(300),
})

export const serviceObservabilityLogsHistorySchema = z.object({
    /** Newest last, same projection as the live read. */
    lines: z.array(serviceObservabilityLogLineSchema),
    /** The oldest timestamp when older lines may exist; null when the page is the end. */
    nextCursor: z.string().nullable(),
    truncated: z.boolean(),
    /** When the store's retention window currently starts. */
    retentionFrom: z.string(),
    notChecked: z.array(z.string()),
    denied: z.array(z.string()),
    generatedAt: z.string(),
})
export type ServiceObservabilityLogsHistory = z.output<
    typeof serviceObservabilityLogsHistorySchema
>

// ─── Metrics ────────────────────────────────────────────────────────────────

/** One container with the newest sample the live feed supplied during this read. */
export const serviceObservabilityContainerMetricsSchema =
    serviceObservabilityContainerSchema.extend({
        /** Null when no sample arrived in the read window; never a zero-filled sample. */
        sample: serviceObservabilitySampleSchema.nullable(),
    })
export type ServiceObservabilityContainerMetrics = z.output<
    typeof serviceObservabilityContainerMetricsSchema
>

export const serviceObservabilityMetricsSchema = z.object({
    serviceName: z.string().nullable(),
    /**
     * The read is a snapshot of the live feed, not a range. CPU and the byte figures are
     * summed across containers; memory is the mean of each container's share of its own
     * limit. Null when no container produced a sample.
     */
    aggregate: serviceObservabilitySampleSchema.nullable(),
    containers: z.array(serviceObservabilityContainerMetricsSchema),
    /** This is the whole contract: the runtime keeps no previous samples. */
    window: z.literal('since this read'),
    notChecked: z.array(z.string()),
    denied: z.array(z.string()),
    generatedAt: z.string(),
})
export type ServiceObservabilityMetrics = z.output<
    typeof serviceObservabilityMetricsSchema
>

/** A live sample attributed to its container, as the stream emits it. */
export const serviceObservabilityMetricSampleSchema = z.object({
    containerId: z.string(),
    containerName: z.string(),
    at: z.string(),
    cpu: z.number(),
    memory: z.number(),
    networkRxKb: z.number(),
    networkTxKb: z.number(),
    ioReadKb: z.number(),
    ioWriteKb: z.number(),
})
export type ServiceObservabilityMetricSample = z.output<
    typeof serviceObservabilityMetricSampleSchema
>

// ─── Procedures ─────────────────────────────────────────────────────────────

export const serviceObservabilityLogsContract = standard
    .zod(serviceObservabilityLogsSchema, 'serviceObservabilityLogs')
    .read({ idFieldName: 'serviceId', idSchema: serviceIdSchema })
    .input((b) =>
        b
            .params((p) => p`/services/${p('serviceId', serviceIdSchema)}/logs`)
            .query(serviceObservabilityLogsQuerySchema)
    )
    .output(serviceObservabilityLogsSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

export const serviceObservabilityLogsStreamContract = standard
    .zod(serviceObservabilityLogLineSchema, 'serviceObservabilityLogsStream')
    .list()
    .path('/services/:serviceId/logs/stream')
    .input((b) =>
        b
            .params(
                (p) =>
                    p`/services/${p('serviceId', serviceIdSchema)}/logs/stream`
            )
            .query(serviceObservabilityLogsStreamQuerySchema)
    )
    .output((b) => b.observable(serviceObservabilityLogLineSchema))
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

export const serviceObservabilityLogsHistoryContract = standard
    .zod(
        serviceObservabilityLogsHistorySchema,
        'serviceObservabilityLogsHistory'
    )
    .read({ idFieldName: 'serviceId', idSchema: serviceIdSchema })
    .input((b) =>
        b
            .params(
                (p) =>
                    p`/services/${p('serviceId', serviceIdSchema)}/logs/history`
            )
            .query(serviceObservabilityLogsHistoryQuerySchema)
    )
    .output(serviceObservabilityLogsHistorySchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

export const serviceObservabilityMetricsContract = standard
    .zod(serviceObservabilityMetricsSchema, 'serviceObservabilityMetrics')
    .read({ idFieldName: 'serviceId', idSchema: serviceIdSchema })
    .input((b) =>
        b
            .params(
                (p) => p`/services/${p('serviceId', serviceIdSchema)}/metrics`
            )
            .query(serviceObservabilityMetricsQuerySchema)
    )
    .output(serviceObservabilityMetricsSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

export const serviceObservabilityMetricsStreamContract = standard
    .zod(
        serviceObservabilityMetricSampleSchema,
        'serviceObservabilityMetricsStream'
    )
    .list()
    .path('/services/:serviceId/metrics/stream')
    .input((b) =>
        b
            .params(
                (p) =>
                    p`/services/${p('serviceId', serviceIdSchema)}/metrics/stream`
            )
            .query(serviceObservabilityMetricsQuerySchema)
    )
    .output((b) => b.observable(serviceObservabilityMetricSampleSchema))
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

export const serviceObservabilityContract = oc.router({
    logs: serviceObservabilityLogsContract,
    logsHistory: serviceObservabilityLogsHistoryContract,
    logsStream: serviceObservabilityLogsStreamContract,
    metrics: serviceObservabilityMetricsContract,
    metricsStream: serviceObservabilityMetricsStreamContract,
})

export type ServiceObservabilityContract = typeof serviceObservabilityContract
