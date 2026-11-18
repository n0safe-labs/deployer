import z from 'zod/v4'

/**
 * The ranges a series may cover.
 *
 * `1y` is deliberately absent: at day granularity it is 365 buckets, over the
 * API's 200-bucket ceiling, so the series would either be rejected or silently
 * truncated under a label that still says "Last year". Restore it with a `week`
 * granularity, not by widening this enum.
 */
export const timeRangeSchema = z.enum([
    '1h',
    '6h',
    '12h',
    '1d',
    '3d',
    '7d',
    '30d',
    '90d',
])

export const dateRangeSchema = z.object({
    start: z.coerce.date(),
    end: z.coerce.date(),
})

export const analyticsResourceUsageSchema = z.object({
    timestamp: z.coerce.date(),
    cpu: z.object({
        usage: z.number().min(0).max(100),
        cores: z.number(),
    }),
    memory: z.object({
        used: z.number(),
        total: z.number(),
        percentage: z.number().min(0).max(100),
    }),
    disk: z.object({
        used: z.number(),
        total: z.number(),
        percentage: z.number().min(0).max(100),
    }),
    network: z.object({
        inbound: z.number(),
        outbound: z.number(),
    }),
})

export const applicationMetricsSchema = z.object({
    timestamp: z.coerce.date(),
    requestCount: z.number(),
    responseTime: z.object({
        average: z.number(),
        p50: z.number(),
        p95: z.number(),
        p99: z.number(),
    }),
    errorRate: z.number().min(0).max(100),
    activeConnections: z.number(),
    throughput: z.number(),
})

export const databaseMetricsSchema = z.object({
    timestamp: z.coerce.date(),
    connections: z.object({
        active: z.number(),
        idle: z.number(),
        max: z.number(),
    }),
    queries: z.object({
        total: z.number(),
        slow: z.number(),
        failed: z.number(),
    }),
    performance: z.object({
        averageQueryTime: z.number(),
        cacheHitRatio: z.number().min(0).max(100),
        deadlocks: z.number(),
    }),
    storage: z.object({
        size: z.number(),
        indexSize: z.number(),
        growth: z.number(),
    }),
})

export const deploymentAnalyticsSchema = z.object({
    timestamp: z.coerce.date(),
    deploymentsCount: z.number(),
    successRate: z.number().min(0).max(100),
    averageDeployTime: z.number(),
    failureReasons: z.array(
        z.object({
            reason: z.string(),
            count: z.number(),
        })
    ),
    rollbackCount: z.number(),
})

/**
 * Totals for the equal-length window immediately BEFORE the requested one.
 *
 * `successRate` is `null`, never `0`, when nothing finished in that window: a
 * comparison against 0% reads as a total failure that never happened, and the UI
 * must say "no prior data" instead.
 */
export const deploymentWindowTotalsSchema = z.object({
    deploymentsCount: z.number().int().min(0),
    rollbackCount: z.number().int().min(0),
    successRate: z.number().min(0).max(100).nullable(),
})

/** One row of a `groupBy` breakdown; callers fold the long tail into "Other". */
export const deploymentBreakdownEntrySchema = z.object({
    key: z.string(),
    deploymentsCount: z.number().int().min(0),
    rollbackCount: z.number().int().min(0),
})

/**
 * One run inside the requested window, carrying its OUTCOME.
 *
 * The chart's marker lane is built from these rather than a separate
 * deployments list: the series and the lane then cover the same window by
 * construction, and a tick can be toned by the run's real status.
 */
export const deploymentRunMarkerSchema = z.object({
    id: z.string(),
    serviceName: z.string(),
    status: z.string(),
    createdAt: z.coerce.date(),
})

/** Fold a deployment series per service or per project. */
export const deploymentGroupBySchema = z.enum(['service', 'project'])
export type DeploymentGroupBy = z.infer<typeof deploymentGroupBySchema>

/** Ask the deployment series for the preceding equal-length window. */
export const deploymentCompareSchema = z.enum(['none', 'previous'])
export type DeploymentCompare = z.infer<typeof deploymentCompareSchema>

/**
 * No probe writer records `health_checks` yet, so a row is derived from the
 * service's latest deployment. Both `uptime` and `lastCheck` are therefore
 * nullable: `null` means "no probe/never deployed", which is a different fact
 * from `0` and from `now`.
 */
export const analyticsServiceHealthSchema = z.object({
    serviceName: z.string(),
    status: z.enum(['healthy', 'degraded', 'unhealthy', 'unknown']),
    uptime: z.number().nullable(),
    lastCheck: z.coerce.date().nullable(),
    checks: z.array(
        z.object({
            name: z.string(),
            status: z.enum(['pass', 'fail', 'warn']),
            message: z.string().optional(),
            timestamp: z.coerce.date(),
        })
    ),
})

export const userActivitySchema = z.object({
    timestamp: z.coerce.date(),
    userId: z.string(),
    action: z.string(),
    resource: z.string(),
    details: z.record(z.string(), z.unknown()).optional(),
    ipAddress: z.string().optional(),
    userAgent: z.string().optional(),
})

export const activitySummarySchema = z.object({
    period: z.string(),
    totalActions: z.number(),
    uniqueUsers: z.number(),
    topActions: z.array(
        z.object({
            action: z.string(),
            count: z.number(),
        })
    ),
    topResources: z.array(
        z.object({
            resource: z.string(),
            count: z.number(),
        })
    ),
})

export const reportConfigurationSchema = z.object({
    name: z.string(),
    description: z.string().optional(),
    metrics: z.array(z.string()),
    filters: z.record(z.string(), z.unknown()).optional(),
    schedule: z.enum(['none', 'daily', 'weekly', 'monthly']).default('none'),
    recipients: z.array(z.string()).optional(),
})

export const analyticsReportSchema = z.object({
    id: z.string(),
    name: z.string(),
    generatedAt: z.coerce.date(),
    period: dateRangeSchema,
    summary: z.object({
        totalDeployments: z.number(),
        totalUsers: z.number(),
        totalRequests: z.number(),
        averageResponseTime: z.number(),
        errorRate: z.number(),
    }),
    resourceUsage: z.array(analyticsResourceUsageSchema),
    applicationMetrics: z.array(applicationMetricsSchema),
    databaseMetrics: z.array(databaseMetricsSchema),
    deploymentAnalytics: z.array(deploymentAnalyticsSchema),
    serviceHealth: z.array(analyticsServiceHealthSchema),
    userActivity: activitySummarySchema.optional(),
})

/**
 * Where a metrics/usage payload actually comes from. The analytics module is
 * honest about provenance: metrics backed by real sources (docker stats,
 * deployments tables) declare their source; telemetry with NO connected source
 * (e.g. APM request counts without instrumentation) returns
 * `dataSource: "unavailable"` with an EMPTY payload so the UI never plots
 * fabricated numbers.
 */
export const analyticsDataSourceSchema = z.enum([
    'docker',
    'deployments',
    'services',
    'probes',
    'reports',
    'unavailable',
])

export type AnalyticsDataSource = z.infer<typeof analyticsDataSourceSchema>

export const getMetricsInputSchema = z.object({
    timeRange: timeRangeSchema.default('1d'),
    granularity: z.enum(['minute', 'hour', 'day']).default('hour'),
    metrics: z.array(z.string()).optional(),
    services: z.array(z.string()).optional(),
})

/**
 * The deployment series adds two questions to the shared window: how the runs
 * split per service/project, and whether the previous window was better.
 *
 * Both are optional so the payload stays the same shape when a caller asks
 * neither, and both are echoed back (`breakdown`/`previous`) rather than being
 * assumed: a producer that cannot answer them omits the field and the UI says so.
 */
export const getDeploymentMetricsInputSchema = getMetricsInputSchema.extend({
    groupBy: deploymentGroupBySchema.optional(),
    compare: deploymentCompareSchema.default('none'),
})

export const getUsageInputSchema = z.object({
    timeRange: timeRangeSchema.default('1d'),
    resource: z
        .enum(['cpu', 'memory', 'disk', 'network', 'all'])
        .default('all'),
    aggregation: z.enum(['average', 'max', 'min', 'sum']).default('average'),
})

export const getActivityInputSchema = z.object({
    timeRange: timeRangeSchema.default('1d'),
    userId: z.string().optional(),
    action: z.string().optional(),
    resource: z.string().optional(),
    limit: z.coerce.number().min(1).max(1000).default(100),
    offset: z.coerce.number().min(0).default(0),
})

export const generateReportInputSchema = z.object({
    period: dateRangeSchema,
    includeResourceUsage: z.boolean().default(true),
    includeApplicationMetrics: z.boolean().default(true),
    includeDatabaseMetrics: z.boolean().default(true),
    includeDeploymentAnalytics: z.boolean().default(true),
    includeServiceHealth: z.boolean().default(true),
    includeUserActivity: z.boolean().default(false),
    format: z.enum(['json', 'csv']).default('json'),
})
