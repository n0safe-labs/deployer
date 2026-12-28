import { oc } from '@orpc/contract'
import { openapi } from '@orpc/openapi'
import z from 'zod/v4'

import { standard, standardDomainErrorContracts } from '@deployer/orpc-utils'

/**
 * The probe store, offered to the two services that compose screens from it.
 *
 * ── WHY THIS IS A SEPARATE CONTRACT ─────────────────────────────────────────
 * `health_checks` and `service_health_configs` are health-owned (the ownership
 * registry says so). The BFF's Health tab and identity's analytics used to read
 * the tables directly, which made a schema change a cross-service edit. These
 * procedures are the owner answering the actual questions instead: one bounded
 * history read, the newest probe per service, the analytics aggregates, and the
 * service SLO windows.
 *
 * ── WHY IT IS NOT IN `healthContract` ───────────────────────────────────────
 * Every procedure here needs a signed system-actor claim. Adding them to the
 * public router would advertise an endpoint on the BFF's published surface that
 * no session can reach.
 *
 * ── THE SHAPES ARE RAW ROWS, DELIBERATELY ───────────────────────────────────
 * The consumers already own their presentation models. Returning the stored
 * columns lets each one map with the functions it already has instead of the
 * owner growing a shape per screen.
 */
export const healthProbeStatusSchema = z.enum([
    'healthy',
    'unhealthy',
    'unknown',
    'starting',
])

export const healthProbeRowSchema = z.object({
    checkedAt: z.date(),
    status: healthProbeStatusSchema,
    message: z.string(),
    details: z.unknown(),
    responseTime: z.number().nullable(),
    environmentId: z.string().nullable(),
})

export const healthStatusCountSchema = z.object({
    status: healthProbeStatusSchema,
    count: z.number(),
})

export const healthConfigSchema = z.object({
    alertOnFailure: z.boolean(),
    alertWebhookUrl: z.string().nullable(),
    alertEmail: z.string().nullable(),
})

/** One (environment, status) aggregate row, newest-window counts as numbers. */
export const healthEnvironmentCountSchema = z.object({
    environmentId: z.string(),
    environmentName: z.string().nullable(),
    status: healthProbeStatusSchema,
    day: z.number(),
    week: z.number(),
    month: z.number(),
})

/** The newest probe of one environment, with the environment's display name. */
export const healthEnvironmentLatestSchema = z.object({
    environmentId: z.string(),
    environmentName: z.string().nullable(),
    checkedAt: z.date(),
    status: healthProbeStatusSchema,
    message: z.string(),
    details: z.unknown(),
    responseTime: z.number().nullable(),
})

const historyInput = z.object({ serviceId: z.string() })

/**
 * Everything the BFF's Health tab reads for one service.
 *
 * `history` is bounded (newest-first, limit+1 rows so the consumer can say
 * `truncated`), the three count arrays are the uptime windows, and the alert
 * state carries the newest failure plus the first recovery after it.
 */
export const healthInternalHistoryOutput = z.object({
    history: z.array(healthProbeRowSchema),
    day: z.array(healthStatusCountSchema),
    week: z.array(healthStatusCountSchema),
    month: z.array(healthStatusCountSchema),
    latest: healthProbeRowSchema.nullable(),
    config: healthConfigSchema.nullable(),
    lastFailureAt: z.date().nullable(),
    lastRecoveryAt: z.date().nullable(),
    environments: z.array(healthEnvironmentCountSchema),
    environmentLatest: z.array(healthEnvironmentLatestSchema),
})

const latestInput = z.object({ serviceIds: z.array(z.string()) })

export const healthInternalLatestOutput = z.object({
    rows: z.array(
        z.object({
            serviceId: z.string(),
            status: healthProbeStatusSchema,
            checkedAt: z.date(),
        })
    ),
})

const analyticsInput = z.object({
    serviceIds: z.array(z.string()),
    since: z.coerce.date(),
})

/** The newest probe and the windowed status counts identity's analytics composes. */
export const healthInternalAnalyticsOutput = z.object({
    latest: z.array(
        z.object({
            serviceId: z.string(),
            status: healthProbeStatusSchema,
            message: z.string(),
            checkedAt: z.date(),
            responseTime: z.number().nullable(),
        })
    ),
    stats: z.array(
        z.object({
            serviceId: z.string(),
            status: healthProbeStatusSchema,
            count: z.number(),
        })
    ),
})

export const healthSloWindowSchema = z.object({
    samples: z.number(),
    good: z.number(),
    latencyGood: z.number(),
    p95Ms: z.number().nullable(),
})

export const healthServiceSloSchema = z.object({
    serviceId: z.string(),
    projectId: z.string(),
    serviceName: z.string(),
    windows: z.object({
        oneHour: healthSloWindowSchema,
        sixHours: healthSloWindowSchema,
        day: healthSloWindowSchema,
        month: healthSloWindowSchema,
    }),
})

const sloInput = z.object({ now: z.coerce.date() })

export const healthInternalSloOutput = z.object({
    rows: z.array(healthServiceSloSchema),
})

const historyOps = standard.zod(
    healthInternalHistoryOutput,
    'healthInternalHistory'
)
const latestOps = standard.zod(healthInternalLatestOutput, 'healthInternalLatest')
const analyticsOps = standard.zod(
    healthInternalAnalyticsOutput,
    'healthInternalAnalytics'
)
const sloOps = standard.zod(healthInternalSloOutput, 'healthInternalSlo')

const errors = (e: Parameters<typeof standardDomainErrorContracts>[0]) => [
    ...standardDomainErrorContracts(e),
]

/** Peer-only reads. Callers sign `{source, aud:'health'}` with the platform secret. */
export const healthInternalContract = oc
    .meta(openapi({ tags: ['Health (internal)'], prefix: '/internal/health' }))
    .router({
        history: historyOps
            .create()
            .path('/history')
            .input((b) => b.body(historyInput))
            .output(healthInternalHistoryOutput)
            .errors(errors)
            .build(),
        latest: latestOps
            .create()
            .path('/latest')
            .input((b) => b.body(latestInput))
            .output(healthInternalLatestOutput)
            .errors(errors)
            .build(),
        analytics: analyticsOps
            .create()
            .path('/analytics')
            .input((b) => b.body(analyticsInput))
            .output(healthInternalAnalyticsOutput)
            .errors(errors)
            .build(),
        slo: sloOps
            .create()
            .path('/slo')
            .input((b) => b.body(sloInput))
            .output(healthInternalSloOutput)
            .errors(errors)
            .build(),
    })

export type HealthInternalContract = typeof healthInternalContract
