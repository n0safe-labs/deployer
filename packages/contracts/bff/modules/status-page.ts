import { oc } from '@orpc/contract'
import z from 'zod/v4'

import {
    statusCheckRefreshInputSchema,
    statusCheckRefreshResultSchema,
    statusCheckServiceSchema,
    statusCheckUpdateInputSchema,
    statusCheckViewSchema,
} from '@deployer/fleet-contracts/modules/status-checks/contracts'

import type { StatusCheckView as FleetStatusCheckView } from '@deployer/fleet-contracts/modules/status-checks/contracts'
import { standard, standardDomainErrorContracts } from '@deployer/orpc-utils'

/**
 * The operator checks view is fleet's own shape, re-exported under the status-page
 * vocabulary so the dashboard can name it without importing the fleet package.
 */
export type {
    StatusCheckCertificate as StatusPageCheckCertificate,
    StatusCheckLastProbe as StatusPageLastProbe,
    StatusCheckRefreshResult as StatusPageCheckRefreshResult,
    StatusCheckService as StatusPageCheckService,
    StatusCheckServiceState as StatusPageCheckState,
    StatusCheckTargetView as StatusPageCheckTarget,
    StatusCheckUptime as StatusPageCheckUptime,
    StatusCheckView as StatusPageChecksView,
} from '@deployer/fleet-contracts/modules/status-checks/contracts'

/** The three uptime windows of one service (`day`, `week`, `month`). */
export type StatusPageCheckUptimes =
    FleetStatusCheckView['services'][number]['uptime']

/**
 * Status page — the anonymous page a customer reads when they want to know whether the
 * platform is up.
 *
 * ── WHAT IT IS MADE OF ──────────────────────────────────────────────────────
 * The root group's `statusPage.*` settings decide whether it is published, its address,
 * its title and its message. The components are the stored services in that tree and the
 * incidents are the real notification ledger. Nothing here is sample data.
 *
 * ── WHY THE PAYLOAD CARRIES NO IDS ─────────────────────────────────────────
 * This procedure is public. A visitor needs a service name and a state, an incident title,
 * its severity and when it opened — never a service id, a host, an environment variable or
 * a person. The screen-shaped payload is the boundary that keeps those out.
 *
 * ── WHY `notChecked` IS PART OF THE ANSWER ─────────────────────────────────
 * The incident ledger can fail alone. The page then says it could not check incidents
 * instead of drawing a healthy-looking empty list (the same rule as the internal preview).
 */

export const statusPageOverallSchema = z.enum([
    'operational',
    'degraded',
    'major',
    'not-checked',
    'no-services',
])
export type StatusPageOverall = z.output<typeof statusPageOverallSchema>

/** A component's public state: the internal `active` flag, without the id that carries it. */
export const statusPageServiceStateSchema = z.enum([
    'operational',
    'degraded',
    'not-checked',
])
export type StatusPageServiceState = z.output<
    typeof statusPageServiceStateSchema
>

/**
 * Uptime, as the public page may show it.
 *
 * A window is `null` when there are too few samples. That is deliberately not `0`: an
 * unknown percentage and a service that never answered are different claims, and the
 * page renders them differently.
 */
export const statusPageUptimeSchema = z.object({
    day: z.number().min(0).max(100).nullable(),
    week: z.number().min(0).max(100).nullable(),
    month: z.number().min(0).max(100).nullable(),
})
export type StatusPageUptime = z.output<typeof statusPageUptimeSchema>

/** The certificate's public facts: its state and the exact expiry, never the host or issuer. */
export const statusPageCertificateSchema = z.object({
    state: z.enum(['valid', 'expiring', 'expired', 'unknown']),
    expiresAt: z.iso.datetime().nullable(),
})
export type StatusPageCertificate = z.output<typeof statusPageCertificateSchema>

export const statusPageServiceSchema = z.object({
    name: z.string(),
    state: statusPageServiceStateSchema,
    uptime: statusPageUptimeSchema,
    certificate: statusPageCertificateSchema,
})
export type StatusPageService = z.output<typeof statusPageServiceSchema>

/** An open incident as a visitor may see it: no resource key, no owner, no channel. */
export const statusPageIncidentSchema = z.object({
    title: z.string(),
    severity: z.enum(['blocking', 'action']),
    openedAt: z.iso.datetime(),
})
export type StatusPageIncident = z.output<typeof statusPageIncidentSchema>

/** A read that could not answer. Named, never turned into an empty list. */
export const statusPageNotCheckedSchema = z.enum(['incidents', 'checks'])
export type StatusPageNotChecked = z.output<typeof statusPageNotCheckedSchema>

export const statusPageViewSchema = z.object({
    title: z.string(),
    /** The operator's own sentence under the title; empty when they wrote none. */
    message: z.string(),
    /**
     * When the evidence behind this answer last changed: the newest of the root
     * settings, an open incident and the last stored check sample. It is not the read
     * clock, so an unchanged page keeps the same timestamp.
     */
    generatedAt: z.string(),
    overall: statusPageOverallSchema,
    services: z.array(statusPageServiceSchema),
    incidents: z.array(statusPageIncidentSchema),
    notChecked: z.array(statusPageNotCheckedSchema),
})
export type StatusPageView = z.output<typeof statusPageViewSchema>

const statusPageOps = standard.zod(statusPageViewSchema, 'statusPage')

/**
 * The one public read. The slug addresses the published page; a disabled page, an empty
 * slug or a different slug all answer 404, so an unpublished draft is indistinguishable
 * from a page that never existed.
 */
export const statusPageGetContract = statusPageOps
    .read()
    .path('/status/{slug}')
    .input((b) =>
        b.params(
            z.object({
                slug: z.string().trim().min(1).max(63),
            })
        )
    )
    .output(statusPageViewSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

//
// ─── Operator surface: the settings screen's synthetic checks ────────────────
//
// These are authenticated. They carry the host and the error text because an operator
// needs them; the public procedure above maps those away before a visitor sees anything.
//
const statusChecksOps = standard.zod(statusCheckViewSchema, 'statusChecks')
const statusCheckOps = standard.zod(statusCheckServiceSchema, 'statusCheck')
const statusCheckRefreshOps = standard.zod(
    statusCheckRefreshResultSchema,
    'statusCheckRefresh'
)

/** The checks of the published services the console names (all when omitted). */
export const statusPageChecksGetContract = statusChecksOps
    .create()
    .path('/status-checks/list')
    .input((b) => b.body(statusCheckRefreshInputSchema))
    .output(statusCheckViewSchema)
    .summary('Synthetic check state, uptime and certificate facts')
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

/** Accept a manual sweep. The normal cadence is the scheduler; this is the button. */
export const statusPageChecksRefreshContract = statusCheckRefreshOps
    .create()
    .path('/status-checks/refresh')
    .input((b) => b.body(statusCheckRefreshInputSchema))
    .output(statusCheckRefreshResultSchema)
    .summary('Ask fleet to run the synthetic checks now')
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

/** Turn one service's synthetic check on or off. */
export const statusPageCheckUpdateContract = statusCheckOps
    .update({ idFieldName: 'serviceId', idSchema: z.uuid() })
    .path('/status-checks/{serviceId}')
    .input((b) =>
        b
            .params(z.object({ serviceId: z.uuid() }))
            .body(statusCheckUpdateInputSchema)
    )
    .output(statusCheckServiceSchema)
    .summary('Enable or disable a service synthetic check')
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

export const statusPageContract = oc.router({
    get: statusPageGetContract,
    checks: statusPageChecksGetContract,
    refreshChecks: statusPageChecksRefreshContract,
    setCheck: statusPageCheckUpdateContract,
})
