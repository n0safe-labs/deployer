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

/** The lifecycle word of a persisted incident; the inbox ledger has no such word. */
export const statusPageIncidentStatusSchema = z.enum([
    'investigating',
    'identified',
    'monitoring',
    'resolved',
])
export type StatusPageIncidentStatus = z.output<
    typeof statusPageIncidentStatusSchema
>

/** One operator-authored update on a persisted incident, as a visitor may read it. */
export const statusPageIncidentUpdateViewSchema = z.object({
    kind: z.enum([
        'investigating',
        'identified',
        'monitoring',
        'resolved',
        'note',
    ]),
    body: z.string(),
    at: z.iso.datetime(),
})
export type StatusPageIncidentUpdateView = z.output<
    typeof statusPageIncidentUpdateViewSchema
>

/**
 * An open incident as a visitor may see it: no resource key, no owner, no channel.
 *
 * `status` and `updates` exist only for incidents persisted on the canonical
 * `status_page_incidents` rows; inbox-ledger incidents answer without them. Neither
 * carries an internal id, an author or a delivery fact.
 */
export const statusPageIncidentSchema = z.object({
    title: z.string(),
    severity: z.enum(['blocking', 'action']),
    openedAt: z.iso.datetime(),
    status: statusPageIncidentStatusSchema.optional(),
    updates: z.array(statusPageIncidentUpdateViewSchema).optional(),
})
export type StatusPageIncident = z.output<typeof statusPageIncidentSchema>

/** A read that could not answer. Named, never turned into an empty list. */
export const statusPageNotCheckedSchema = z.enum(['incidents', 'checks'])
export type StatusPageNotChecked = z.output<typeof statusPageNotCheckedSchema>

/**
 * The one address grammar a published page may have.
 *
 * Exported so the console's form and the server-side publish check validate the same
 * thing: a client-only regex is a suggestion, not a reservation.
 */
export const STATUS_PAGE_SLUG_PATTERN = /^[a-z0-9]+(?:-[a-z0-9]+)*$/
export const STATUS_PAGE_SLUG_MAX = 63

/** The exact sentence the server and the form both show for an unusable address. */
export function statusPageSlugProblem(slug: string): string | null {
    const value = slug.trim()
    if (value === '') return 'Enter the address the page answers on.'
    if (value.length > STATUS_PAGE_SLUG_MAX)
        return `Use at most ${String(STATUS_PAGE_SLUG_MAX)} characters.`
    if (!STATUS_PAGE_SLUG_PATTERN.test(value))
        return 'Use lowercase letters, digits and dashes.'
    return null
}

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

/**
 * The settings screen's draft, overlaid on the stored tree for the preview.
 *
 * `enabled` and `slug` decide what the panel says it is about to publish; `title`
 * and `message` are the two copy fields. Nothing here identifies a service: the
 * projection always comes from the stored tree.
 */
export const statusPageDraftSchema = z.object({
    enabled: z.boolean(),
    slug: z.string().max(STATUS_PAGE_SLUG_MAX),
    title: z.string().max(200),
    message: z.string().max(2000),
})
export type StatusPageDraft = z.output<typeof statusPageDraftSchema>

/**
 * The preview answer: the same projection a visitor would receive, plus the facts
 * the panel needs to label it honestly (whether the draft is live and whether it
 * differs from what is stored).
 */
export const statusPagePreviewSchema = z.object({
    /** Publishing is on after the draft is applied. */
    enabled: z.boolean(),
    slug: z.string(),
    /** The draft changes at least one stored `statusPage.*` value. */
    dirty: z.boolean(),
    /** The one projection the public procedure also answers. */
    view: statusPageViewSchema,
})
export type StatusPagePreview = z.output<typeof statusPagePreviewSchema>

/** The publish-time answer: the address is valid and reserved for this root. */
export const statusPagePublishedSchema = z.object({ ok: z.literal(true) })
export type StatusPagePublished = z.output<typeof statusPagePublishedSchema>

/** The cache-clear answer; the audit is best-effort and reported separately. */
export const statusPageInvalidatedSchema = z.object({
    invalidated: z.literal(true),
    /** The named audit action that was attempted, so the screen can say what happened. */
    action: z.enum(['status-page.publish', 'status-page.unpublish']),
})
export type StatusPageInvalidated = z.output<typeof statusPageInvalidatedSchema>

export const statusPagePreviewInputSchema = z.object({
    /** The root group whose tree is previewed; omitted means this caller's root. */
    rootId: z.uuid().optional(),
    draft: statusPageDraftSchema.optional(),
})
export type StatusPagePreviewInput = z.output<
    typeof statusPagePreviewInputSchema
>

/** The publish-time check the panel must pass before it calls `groups.save`. */
export const statusPageValidateInputSchema = z.object({
    rootId: z.uuid(),
    slug: z.string().trim().max(STATUS_PAGE_SLUG_MAX),
    enabled: z.boolean(),
})
export type StatusPageValidateInput = z.output<
    typeof statusPageValidateInputSchema
>

/**
 * What the panel reports after the tree save succeeded: the slugs whose cached
 * answers must stop being served, and the action to audit.
 */
export const statusPageInvalidateInputSchema = z.object({
    rootId: z.uuid(),
    /** The address that is published now. Empty when the draft is unpublished. */
    slug: z.string().trim().max(STATUS_PAGE_SLUG_MAX),
    /** The address that was published before the save, so its cache also clears. */
    previousSlug: z.string().trim().max(STATUS_PAGE_SLUG_MAX).optional(),
    enabled: z.boolean(),
})
export type StatusPageInvalidateInput = z.output<
    typeof statusPageInvalidateInputSchema
>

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

//
// ─── Publish path: one projection, server-side reservation, cache clear ─────
//

const previewOps = standard.zod(statusPagePreviewSchema, 'statusPagePreview')
const validateOps = standard.zod(
    statusPagePublishedSchema,
    'statusPageValidate'
)
const invalidateOps = standard.zod(
    statusPageInvalidatedSchema,
    'statusPageInvalidate'
)

/**
 * The settings screen's preview.
 *
 * It composes the SAME `StatusPageView` the public procedure answers, from the
 * caller's stored tree plus the draft the panel has not saved yet. The preview
 * therefore cannot disagree with the published page about a component's state,
 * an incident or the overall verdict; the draft only changes the title, message,
 * address and publishing flag.
 */
export const statusPagePreviewContract = previewOps
    .create()
    .path('/status-page/preview')
    .input((b) => b.body(statusPagePreviewInputSchema))
    .output(statusPagePreviewSchema)
    .summary('The visitor projection with the unsaved draft applied')
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

/**
 * Reserve an address before the tree save.
 *
 * Publishing is still `groups.save`, which validates setting KEYS but not VALUES.
 * This is the server-side value check the panel calls first: the grammar, the
 * length and the uniqueness across published roots. A slug another published
 * page already claims is refused here instead of silently answering 404 for both.
 */
export const statusPageValidateContract = validateOps
    .create()
    .path('/status-page/validate')
    .input((b) => b.body(statusPageValidateInputSchema))
    .output(statusPagePublishedSchema)
    .summary('Validate and reserve the status page address')
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

/**
 * Clear the 5 s public cache after a save, and record the named publish audit.
 *
 * The caller must be able to read the root's tree (the project service decides
 * that); a failed audit never fails the response, because the page is already
 * stored by the time this runs.
 */
export const statusPageInvalidateContract = invalidateOps
    .create()
    .path('/status-page/invalidate')
    .input((b) => b.body(statusPageInvalidateInputSchema))
    .output(statusPageInvalidatedSchema)
    .summary('Clear the public cache and audit a publish/unpublish')
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

//
// ─── Persisted incidents, updates and subscriptions (C09) ────────────────────
//
// The canonical rows (`status_pages`, `status_page_incidents`, ...) sit beside the
// legacy group-settings fallback above: when a canonical row exists it wins, and the
// legacy path stays the answer for pages published before the tables existed. The
// public subscribe/confirm/unsubscribe procedures are the only writes a visitor can
// reach; every answer is token-free, and an unknown or spent token answers the same
// typed refusal so the surface cannot be used to enumerate subscribers.
//

export const statusPageIncidentUpdateViewAdminSchema =
    statusPageIncidentUpdateViewSchema.extend({
        id: z.string(),
        authorUserId: z.string().nullable(),
    })
export type StatusPageIncidentUpdateViewAdmin = z.output<
    typeof statusPageIncidentUpdateViewAdminSchema
>

/** An operator's view of one persisted incident. Authenticated, so it may carry ids. */
export const statusPageIncidentAdminSchema = z.object({
    id: z.string(),
    incidentKey: z.string(),
    title: z.string(),
    status: statusPageIncidentStatusSchema,
    severity: z.enum(['blocking', 'action']),
    openedAt: z.iso.datetime(),
    updates: z.array(statusPageIncidentUpdateViewAdminSchema),
})
export type StatusPageIncidentAdmin = z.output<
    typeof statusPageIncidentAdminSchema
>

export const statusPageIncidentsAdminSchema = z.object({
    items: z.array(statusPageIncidentAdminSchema),
})
export type StatusPageIncidentsAdmin = z.output<
    typeof statusPageIncidentsAdminSchema
>

export const statusPageIncidentCreateInputSchema = z.object({
    rootId: z.uuid(),
    title: z.string().trim().min(1).max(280),
    severity: z.enum(['blocking', 'action']).default('action'),
    status: statusPageIncidentStatusSchema.default('investigating'),
})
export type StatusPageIncidentCreateInput = z.output<
    typeof statusPageIncidentCreateInputSchema
>

export const statusPageIncidentUpdateCreateInputSchema = z.object({
    rootId: z.uuid(),
    incidentId: z.string().min(1).optional(),
    incidentKey: z.string().trim().min(1).max(128).optional(),
    kind: z
        .enum(['investigating', 'identified', 'monitoring', 'resolved', 'note'])
        .default('note'),
    body: z.string().trim().min(1).max(4000),
})
export type StatusPageIncidentUpdateCreateInput = z.output<
    typeof statusPageIncidentUpdateCreateInputSchema
>

export const statusPageIncidentListInputSchema = z.object({
    rootId: z.uuid(),
})
export type StatusPageIncidentListInput = z.output<
    typeof statusPageIncidentListInputSchema
>

/** How a visitor asks to follow a page. The answer never carries a token. */
export const statusPageSubscribeInputSchema = z.object({
    channel: z.enum(['email', 'webhook']),
    address: z.string().trim().min(3).max(2048),
})
export type StatusPageSubscribeInput = z.output<
    typeof statusPageSubscribeInputSchema
>

export const statusPageSubscribedSchema = z.object({
    subscribed: z.literal(true),
    status: z.literal('pending'),
})
export type StatusPageSubscribed = z.output<typeof statusPageSubscribedSchema>

export const statusPageSubscriptionTokenInputSchema = z.object({
    token: z.string().trim().min(16).max(256),
})
export type StatusPageSubscriptionTokenInput = z.output<
    typeof statusPageSubscriptionTokenInputSchema
>

const incidentOps = standard.zod(
    statusPageIncidentAdminSchema,
    'statusPageIncident'
)
const incidentsOps = standard.zod(
    statusPageIncidentsAdminSchema,
    'statusPageIncidents'
)
const updateOps = standard.zod(
    statusPageIncidentUpdateViewAdminSchema,
    'statusPageIncidentUpdate'
)
const subscribedOps = standard.zod(
    statusPageSubscribedSchema,
    'statusPageSubscribed'
)

/** The operator's persisted incidents for one root, newest first. */
export const statusPageIncidentsListContract = incidentsOps
    .list()
    .path('/status-page/incidents')
    .input((b) => b.body(statusPageIncidentListInputSchema))
    .output(statusPageIncidentsAdminSchema)
    .summary('Persisted incidents and their updates for a root')
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

/** Open a persisted incident on the caller's own root. */
export const statusPageIncidentCreateContract = incidentOps
    .create()
    .path('/status-page/incidents/create')
    .input((b) => b.body(statusPageIncidentCreateInputSchema))
    .output(statusPageIncidentAdminSchema)
    .summary('Open a persisted incident')
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

/** Append an update; confirmed subscribers are notified from this write. */
export const statusPageIncidentUpdateCreateContract = updateOps
    .create()
    .path('/status-page/incident-updates/create')
    .input((b) => b.body(statusPageIncidentUpdateCreateInputSchema))
    .output(statusPageIncidentUpdateViewAdminSchema)
    .summary('Append an incident update and notify subscribers')
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

/** PUBLIC. Subscribe an email address or a webhook URL; the row starts `pending`. */
export const statusPageSubscribeContract = subscribedOps
    .create()
    .path('/status/{slug}/subscribe')
    .input((b) =>
        b
            .params(
                z.object({
                    slug: z.string().trim().min(1).max(63),
                })
            )
            .body(statusPageSubscribeInputSchema)
    )
    .output(statusPageSubscribedSchema)
    .summary('Subscribe to a published status page')
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

/** PUBLIC. Spend a confirmation token inside its window. */
export const statusPageConfirmSubscriptionContract = subscribedOps
    .create()
    .path('/status/subscriptions/confirm')
    .input((b) => b.body(statusPageSubscriptionTokenInputSchema))
    .output(z.object({ confirmed: z.literal(true) }))
    .summary('Confirm a status page subscription')
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

/** PUBLIC. Stop a subscription with its unsubscribe token. */
export const statusPageUnsubscribeContract = subscribedOps
    .create()
    .path('/status/subscriptions/unsubscribe')
    .input((b) => b.body(statusPageSubscriptionTokenInputSchema))
    .output(z.object({ unsubscribed: z.literal(true) }))
    .summary('Unsubscribe from a status page')
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

export const statusPageContract = oc.router({
    get: statusPageGetContract,
    preview: statusPagePreviewContract,
    validate: statusPageValidateContract,
    invalidate: statusPageInvalidateContract,
    checks: statusPageChecksGetContract,
    refreshChecks: statusPageChecksRefreshContract,
    setCheck: statusPageCheckUpdateContract,
    incidentsList: statusPageIncidentsListContract,
    incidentCreate: statusPageIncidentCreateContract,
    incidentUpdateCreate: statusPageIncidentUpdateCreateContract,
    subscribe: statusPageSubscribeContract,
    confirmSubscription: statusPageConfirmSubscriptionContract,
    unsubscribe: statusPageUnsubscribeContract,
})
