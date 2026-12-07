import { oc } from '@orpc/contract'
import z from 'zod/v4'

import { standard, standardDomainErrorContracts } from '@deployer/orpc-utils'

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

export const statusPageServiceSchema = z.object({
    name: z.string(),
    state: statusPageServiceStateSchema,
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
export const statusPageNotCheckedSchema = z.enum(['incidents'])
export type StatusPageNotChecked = z.output<typeof statusPageNotCheckedSchema>

export const statusPageViewSchema = z.object({
    title: z.string(),
    /** The operator's own sentence under the title; empty when they wrote none. */
    message: z.string(),
    /** When this answer was composed, not when an incident happened. */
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

export const statusPageContract = oc.router({
    get: statusPageGetContract,
})
