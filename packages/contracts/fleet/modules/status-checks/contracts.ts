import { oc } from '@orpc/contract'
import z from 'zod/v4'

import { standard, standardDomainErrorContracts } from '@deployer/orpc-utils'

/**
 * Synthetic status checks — the probes behind the public status page.
 *
 * ── WHY THE TARGET IS NOT PART OF THE INPUT ────────────────────────────────
 * The checker probes a URL the platform published itself: a verified custom-domain route
 * from `PlatformRoutesSource`, matched to a stored service through its newest successful
 * deployment. A caller can name a service id and turn its check on or off; it cannot name a
 * URL. There is deliberately no `url` field in any input below, so "probe this" is not a
 * request the surface can express — the SSRF class a caller-supplied URL would open is
 * not reachable through this contract.
 *
 * ── WHY UPTIME IS THREE BUCKETS, EACH WITH A SAMPLE COUNT ──────────────────
 * "100%" from one probe and "100%" from a month of hourly probes are different claims.
 * Each window therefore carries the number of samples it was computed from, and reports
 * `unknown` — not `0`, not `100` — below the minimum the model defines.
 *
 * ── WHY THE OPERATOR VIEW CARRIES THE HOST AND ERROR, THE PUBLIC VIEW DOES NOT ─
 * This is the authenticated surface (`edge:read` in fleet). The BFF is what strips these
 * fields before the anonymous status page answers; keeping them here is what lets an
 * operator see which host is failing and why.
 */

export const statusCheckOutcomeSchema = z.enum(['up', 'down'])
export type StatusCheckOutcome = z.output<typeof statusCheckOutcomeSchema>

export const statusCheckServiceStateSchema = z.enum([
    'operational',
    'degraded',
    'not-checked',
])
export type StatusCheckServiceState = z.output<
    typeof statusCheckServiceStateSchema
>

export const statusCheckCertificateStateSchema = z.enum([
    'valid',
    'expiring',
    'expired',
    'unknown',
])
export type StatusCheckCertificateState = z.output<
    typeof statusCheckCertificateStateSchema
>

/** One uptime window. `percentage` is null when `state` is `unknown`. */
export const statusCheckUptimeSchema = z.object({
    percentage: z.number().min(0).max(100).nullable(),
    samples: z.number().int().nonnegative(),
    state: z.enum(['known', 'unknown']),
})
export type StatusCheckUptime = z.output<typeof statusCheckUptimeSchema>

/** The newest stored probe, as an operator reads it. */
export const statusCheckLastProbeSchema = z.object({
    observedAt: z.iso.datetime(),
    outcome: statusCheckOutcomeSchema,
    latencyMs: z.number().int().nonnegative(),
    statusCode: z.number().int().nullable(),
    error: z.string().nullable(),
})
export type StatusCheckLastProbe = z.output<typeof statusCheckLastProbeSchema>

/** Certificate facts read during the newest probe. `expiresAt` is the exact `notAfter`. */
export const statusCheckCertificateSchema = z.object({
    state: statusCheckCertificateStateSchema,
    issuer: z.string().nullable(),
    expiresAt: z.iso.datetime().nullable(),
    checkedAt: z.iso.datetime().nullable(),
})
export type StatusCheckCertificate = z.output<
    typeof statusCheckCertificateSchema
>

/** Where a probe went. Operator-only: the public page never receives this object. */
export const statusCheckTargetSchema = z.object({
    host: z.string(),
    path: z.string().nullable(),
    url: z.string(),
})
export type StatusCheckTargetView = z.output<typeof statusCheckTargetSchema>

export const statusCheckServiceSchema = z.object({
    serviceId: z.uuid(),
    serviceName: z.string(),
    /**
     * The stored service's own lifecycle flag.
     *
     * The console needs "active" for the preview's service table; carrying it on this row
     * is what lets one checks read replace a `services.get` per stored service. The
     * public schema below deliberately omits it.
     */
    serviceActive: z.boolean(),
    /** The operator's switch. A disabled check keeps its history and stops probing. */
    enabled: z.boolean(),
    state: statusCheckServiceStateSchema,
    /** Whether a published, probeable route exists for this service. */
    availability: z.enum(['available', 'no-route', 'unknown']),
    availabilityReason: z.string().nullable(),
    target: statusCheckTargetSchema.nullable(),
    last: statusCheckLastProbeSchema.nullable(),
    uptime: z.object({
        day: statusCheckUptimeSchema,
        week: statusCheckUptimeSchema,
        month: statusCheckUptimeSchema,
    }),
    certificate: statusCheckCertificateSchema,
    /** Why the row is not simply operational, in operator language. */
    reasons: z.array(z.string()),
})
export type StatusCheckService = z.output<typeof statusCheckServiceSchema>

export const statusCheckViewSchema = z.object({
    services: z.array(statusCheckServiceSchema),
    generatedAt: z.iso.datetime(),
})
export type StatusCheckView = z.output<typeof statusCheckViewSchema>

/**
 * The public projection: state, uptime and certificate only.
 *
 * The anonymous status page needs these facts, not the host or the error text. The BFF
 * calls this procedure for a visitor with no session; the operator view above stays
 * authenticated. Keeping the projection here means the redaction rule is one schema,
 * not a field-by-field promise made by every caller.
 */
export const statusCheckPublicServiceSchema = z.object({
    serviceId: z.uuid(),
    state: statusCheckServiceStateSchema,
    uptime: z.object({
        day: statusCheckUptimeSchema,
        week: statusCheckUptimeSchema,
        month: statusCheckUptimeSchema,
    }),
    certificate: z.object({
        state: statusCheckCertificateStateSchema,
        expiresAt: z.iso.datetime().nullable(),
    }),
})
export type StatusCheckPublicService = z.output<
    typeof statusCheckPublicServiceSchema
>

export const statusCheckPublicViewSchema = z.object({
    services: z.array(statusCheckPublicServiceSchema),
    generatedAt: z.iso.datetime(),
})
export type StatusCheckPublicView = z.output<typeof statusCheckPublicViewSchema>

export const statusCheckServiceIdsSchema = z.array(z.uuid()).max(500)
export type StatusCheckServiceIds = z.output<typeof statusCheckServiceIdsSchema>

/** A manual refresh of the given services (all enabled checks when omitted). */
export const statusCheckRefreshInputSchema = z.object({
    serviceIds: statusCheckServiceIdsSchema.optional(),
})
export type StatusCheckRefreshInput = z.output<
    typeof statusCheckRefreshInputSchema
>

/**
 * The answer to "run the checks now".
 *
 * The sweep can outlive any HTTP deadline (one wave per
 * `STATUS_CHECK_PROBE_CONCURRENCY`, two probe timeouts per wave), so the request
 * only ACCEPTS the work: the scheduler's fiber (or the refresh job it starts) owns
 * the sweep and the console reads the stored samples afterwards. `accepted` is
 * false when a sweep is already in flight; that is not an error, it is the same
 * work already owned by one job.
 */
export const statusCheckRefreshResultSchema = z.object({
    accepted: z.boolean(),
    running: z.boolean(),
    startedAt: z.iso.datetime().nullable(),
})
export type StatusCheckRefreshResult = z.output<
    typeof statusCheckRefreshResultSchema
>

export const statusCheckUpdateInputSchema = z.object({
    enabled: z.boolean(),
})
export type StatusCheckUpdateInput = z.output<
    typeof statusCheckUpdateInputSchema
>

const viewOps = standard.zod(statusCheckViewSchema, 'statusCheck')
const serviceOps = standard.zod(statusCheckServiceSchema, 'statusCheckService')

export const listStatusChecksContract = viewOps
    .create()
    .path('/status-checks/list')
    .input((b) => b.body(statusCheckRefreshInputSchema))
    .output(statusCheckViewSchema)
    .summary('Synthetic check state, uptime and certificate facts for services')
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

const refreshResultOps = standard.zod(
    statusCheckRefreshResultSchema,
    'statusCheckRefresh'
)

export const refreshStatusChecksContract = refreshResultOps
    .create()
    .path('/status-checks/refresh')
    .input((b) => b.body(statusCheckRefreshInputSchema))
    .output(statusCheckRefreshResultSchema)
    .summary('Accept a manual sweep; the scheduler owns the probe work')
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

export const updateStatusCheckContract = serviceOps
    .update({ idFieldName: 'serviceId', idSchema: z.uuid() })
    .path('/status-checks/{serviceId}')
    .input((b) =>
        b
            .params(z.object({ serviceId: z.uuid() }))
            .body(statusCheckUpdateInputSchema)
    )
    .output(statusCheckServiceSchema)
    .summary('Enable or disable the synthetic check of one service')
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

const publicViewOps = standard.zod(
    statusCheckPublicViewSchema,
    'statusCheckPublic'
)

/** The anonymous page's read: redacted by schema, not by a caller's memory. */
export const publicStatusChecksContract = publicViewOps
    .create()
    .path('/status-checks/public')
    .input((b) => b.body(statusCheckRefreshInputSchema))
    .output(statusCheckPublicViewSchema)
    .summary(
        'Public state, uptime and certificate facts for published services'
    )
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

/** The fleet service's status-check procedures. */
export const statusChecksContract = oc.router({
    list: listStatusChecksContract,
    public: publicStatusChecksContract,
    refresh: refreshStatusChecksContract,
    update: updateStatusCheckContract,
})

export type StatusChecksContract = typeof statusChecksContract
