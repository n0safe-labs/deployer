import type {
    StatusPageAdminSubscriber,
    StatusPageAdminSubscriberChannel,
    StatusPageAdminSubscriberDetail,
    StatusPageAdminSubscriberStatus,
    StatusPageAdminSubscribersListQuery,
} from '@deployer/bff-contracts/modules/status-page-admin/status-page-admin'
import type {
    InboxIncident,
    StatusPageCertificate,
    StatusPageCheckService,
    StatusPageCheckState,
    StatusPageDraft,
    StatusPageIncident,
    StatusPageIncidentAdmin,
    StatusPageIncidentUpdateView,
} from '@deployer/bff-contracts'
import { statusPageSlugProblem } from '@deployer/bff-contracts'
import type { SortState, Tone } from '@deployer/ui/dashboard'

import { pathOfGroup } from '@/domains/tree/core/path'
import { resolveSetting } from '@/domains/tree/settings-previews/settings'
import type { TreeState } from '@/domains/tree/core/types'

import { STATUS_PAGE_ADMIN_COPY } from './admin-copy'

/**
 * The status page preview, as pure derivations.
 *
 * The page is published from the root group's `statusPage.*` settings, and the public read
 * derives its verdict with the same rules over the stored services and the real incident
 * ledger. These functions hold those rules so the preview, its empty states and the public
 * answer cannot disagree about what "operational" means.
 */

export const SERVICE_FILTERS = ['all', 'active', 'paused', 'incident'] as const
export type ServiceFilter = (typeof SERVICE_FILTERS)[number]

export type StatusServiceState = 'active' | 'paused' | 'draft' | 'unread'

export interface StatusServiceRow {
    id: string
    name: string
    type: string
    groupName: string
    groupPath: string
    /** `draft` is a browser-only tree service with no server row to read a state from. */
    state: StatusServiceState
    /** Declared ports in the tree; `port` is the service's own stored port when no rows exist. */
    ports: number
    port: number | null
    bindings: number
    /** The most urgent open incident on this service, if the ledger has one. */
    openIncident: InboxIncident | null
    openIncidentCount: number
}

function compareText(a: string, b: string): number {
    return a.localeCompare(b, undefined, { sensitivity: 'base', numeric: true })
}

const SEVERITY_RANK: Record<InboxIncident['severity'], number> = {
    blocking: 0,
    action: 1,
}

function compareOpenIncidents(a: InboxIncident, b: InboxIncident): number {
    return (
        SEVERITY_RANK[a.severity] - SEVERITY_RANK[b.severity] ||
        b.openedAt.localeCompare(a.openedAt)
    )
}

/**
 * The service an incident belongs to. The list read sets `serviceId` only for
 * `service:` resources; the key is the fallback so a service incident is not lost when the
 * resource block is the one that could not be resolved.
 */
export function incidentServiceId(incident: InboxIncident): string | null {
    if (incident.serviceId !== null) return incident.serviceId
    if (incident.resourceType === 'service') return incident.resourceId
    const prefix = 'service:'
    return incident.key.startsWith(prefix)
        ? incident.key.slice(prefix.length)
        : null
}

/**
 * One row per tree service. A service's `active` flag comes from the service read, never from
 * the tree (the tree carries identity, not lifecycle). Ports and bindings are the tree's
 * declared facts; a local draft has no server state and is reported as a draft.
 */
export function buildStatusServiceRows(
    tree: TreeState,
    activeById: ReadonlyMap<string, boolean>,
    openIncidents: readonly InboxIncident[]
): StatusServiceRow[] {
    const incidentsByService = new Map<string, InboxIncident[]>()
    for (const incident of openIncidents) {
        const serviceId = incidentServiceId(incident)
        if (serviceId === null) continue
        const found = incidentsByService.get(serviceId)
        if (found === undefined) incidentsByService.set(serviceId, [incident])
        else found.push(incident)
    }

    return tree.services
        .map((service) => {
            const group = tree.groups.find(
                (entry) => entry.id === service.groupId
            )
            const groupPath =
                group === undefined ? '' : pathOfGroup(tree, group.id)
            const serviceIncidents = [
                ...(incidentsByService.get(service.id) ?? []),
            ].sort(compareOpenIncidents)
            const active = activeById.get(service.id)
            const state: StatusServiceState =
                service.projectId === null
                    ? 'draft'
                    : active === undefined
                      ? 'unread'
                      : active
                        ? 'active'
                        : 'paused'

            return {
                id: service.id,
                name: service.name,
                type: service.type ?? 'service',
                groupName: group?.name ?? 'Unplaced',
                groupPath,
                state,
                ports: tree.ports.filter(
                    (port) => port.serviceId === service.id
                ).length,
                port: service.port ?? null,
                bindings: tree.bindings.filter(
                    (binding) => binding.consumerId === service.id
                ).length,
                openIncident: serviceIncidents[0] ?? null,
                openIncidentCount: serviceIncidents.length,
            }
        })
        .sort((a, b) => compareText(a.name, b.name))
}

/**
 * The stored `active` flag of every service, from ONE checks read.
 *
 * The checks payload carries `serviceActive` per row precisely so the preview does not
 * issue a `services.get` per service. This is a plain pass over that list; a service
 * missing from the list (a deleted row, or a failed read) is simply absent, which the
 * hook reports as unread rather than inventing a state.
 */
export function activeByServiceId(
    checks: readonly StatusPageCheckService[] | undefined
): ReadonlyMap<string, boolean> {
    const active = new Map<string, boolean>()
    for (const check of checks ?? []) {
        active.set(check.serviceId, check.serviceActive)
    }
    return active
}

export interface StatusServiceFilter {
    q: string
    state: ServiceFilter
    /** A group path, inclusive of its descendants. Empty means every group. */
    groupPath: string
}

export function matchesStatusService(
    row: StatusServiceRow,
    filter: StatusServiceFilter
): boolean {
    if (filter.groupPath !== '') {
        const underGroup =
            row.groupPath === filter.groupPath ||
            row.groupPath.startsWith(`${filter.groupPath}/`)
        if (!underGroup) return false
    }

    switch (filter.state) {
        case 'active':
            if (row.state !== 'active') return false
            break
        case 'paused':
            if (row.state !== 'paused') return false
            break
        case 'incident':
            if (row.openIncidentCount === 0) return false
            break
        case 'all':
            break
    }

    const needle = filter.q.trim().toLowerCase()
    if (needle === '') return true
    const hay =
        `${row.name} ${row.groupPath} ${row.groupName} ${row.type}`.toLowerCase()
    return hay.includes(needle)
}

export function filterStatusServices(
    rows: readonly StatusServiceRow[],
    filter: StatusServiceFilter
): StatusServiceRow[] {
    return rows.filter((row) => matchesStatusService(row, filter))
}

/** Sorts a copy. The default is service name; group is the only other sort the table offers. */
export function sortStatusServices(
    rows: readonly StatusServiceRow[],
    sort: SortState | null
): StatusServiceRow[] {
    const id = sort?.id ?? 'name'
    const sign = sort?.direction === 'desc' ? -1 : 1
    return [...rows].sort((a, b) => {
        const primary =
            id === 'group'
                ? compareText(a.groupPath, b.groupPath)
                : compareText(a.name, b.name)
        if (primary !== 0) return primary * sign
        return (
            compareText(a.name, b.name) || compareText(a.groupPath, b.groupPath)
        )
    })
}

export type OverallVerdictWord =
    'Operational' | 'Degraded' | 'Major' | 'Not checked' | 'No services'

export interface OverallVerdict {
    word: OverallVerdictWord
    tone: Tone
    summary: string
}

function plural(count: number, one: string, many: string): string {
    return `${String(count)} ${count === 1 ? one : many}`
}

function sentence(parts: readonly string[]): string {
    if (parts.length <= 1) return parts[0] ?? ''
    return `${parts.slice(0, -1).join(', ')} and ${parts[parts.length - 1] ?? ''}`
}

/**
 * The one overall verdict, in this order:
 *   1. any open blocking incident -> Major;
 *   2. any open action incident or paused service -> Degraded;
 *   3. a source or service state that could not be read -> Not checked;
 *   4. no server-backed service -> No services;
 *   5. otherwise -> Operational.
 *
 * Drafts are ignored: they have no server-side record, so calling them paused or active would
 * invent a fact. `openTotal` is the ledger's own count; `null` means the incident read failed.
 */
export function deriveOverallVerdict(input: {
    services: readonly StatusServiceRow[]
    openIncidents: readonly InboxIncident[]
    openTotal: number | null
    /** The tree itself did not answer, so no service list is known. */
    treeUnread?: boolean
}): OverallVerdict {
    const real = input.services.filter((service) => service.state !== 'draft')
    const active = real.filter((service) => service.state === 'active').length
    const paused = real.filter((service) => service.state === 'paused').length
    const unread = real.filter((service) => service.state === 'unread').length
    const blocking = input.openIncidents.filter(
        (incident) => incident.severity === 'blocking'
    ).length
    const action = input.openIncidents.filter(
        (incident) => incident.severity === 'action'
    ).length
    const openTotal = input.openTotal ?? input.openIncidents.length
    const incidentsUnread = input.openTotal === null

    if (blocking > 0) {
        const parts = [
            plural(
                blocking,
                'blocking incident is open',
                'blocking incidents are open'
            ),
        ]
        if (paused > 0) {
            parts.push(
                plural(paused, 'service is paused', 'services are paused')
            )
        }
        return {
            word: 'Major',
            tone: 'fault',
            summary: `${sentence(parts)}.`,
        }
    }

    if (action > 0 || paused > 0) {
        const parts: string[] = []
        if (action > 0) {
            parts.push(
                plural(action, 'incident needs action', 'incidents need action')
            )
        }
        if (paused > 0) {
            parts.push(
                plural(paused, 'service is paused', 'services are paused')
            )
        }
        return {
            word: 'Degraded',
            tone: 'fault',
            summary: `${sentence(parts)}.`,
        }
    }

    if (incidentsUnread || input.treeUnread === true || unread > 0) {
        const parts: string[] = []
        if (incidentsUnread) parts.push('the incident ledger')
        if (input.treeUnread === true) parts.push('the services tree')
        if (unread > 0) parts.push('the active state of some services')
        return {
            word: 'Not checked',
            tone: 'idle',
            summary: `Could not read ${sentence(parts)}.`,
        }
    }

    if (real.length === 0) {
        return {
            word: 'No services',
            tone: 'idle',
            summary: 'No service with a server-side record is in the tree yet.',
        }
    }

    if (openTotal > 0) {
        return {
            word: 'Degraded',
            tone: 'fault',
            summary: `${plural(openTotal, 'incident is open', 'incidents are open')}.`,
        }
    }

    return {
        word: 'Operational',
        tone: 'live',
        summary: `No open incidents. ${plural(active, 'service is active', 'services are active')}.`,
    }
}

// ─── Synthetic checks (operator panel + public warnings) ────────────────────

export interface StatusPageCheckMark {
    readonly word: string
    readonly tone: Tone
}

/** The check's word and tone, shared by the console and the public component list. */
export function checkStateMark(
    state: StatusPageCheckState
): StatusPageCheckMark {
    switch (state) {
        case 'operational':
            return { word: 'Operational', tone: 'live' }
        case 'degraded':
            return { word: 'Degraded', tone: 'fault' }
        case 'not-checked':
            return { word: 'Not checked', tone: 'idle' }
    }
}

/**
 * `null` is "too few samples", not zero.
 *
 * One decimal is enough to tell 99.9% from 100%; more would claim precision hourly
 * samples do not have, and `0%` would claim a failure that may not have happened.
 */
export function uptimePercentLabel(percentage: number | null): string {
    return percentage === null ? 'Unknown' : `${percentage.toFixed(1)}%`
}

/** A percentage's tone: unknown is idle, not a fault; below 95% is a fault. */
export function uptimeTone(percentage: number | null): Tone {
    if (percentage === null) return 'idle'
    if (percentage >= 99.9) return 'live'
    if (percentage >= 95) return 'motion'
    return 'fault'
}

/** The certificate's operator mark; `expiring` is a fault because the page warns. */
export function certificateMark(
    certificate: Pick<StatusPageCertificate, 'state'>
): StatusPageCheckMark {
    switch (certificate.state) {
        case 'valid':
            return { word: 'Valid', tone: 'live' }
        case 'expiring':
            return { word: 'Expiring', tone: 'fault' }
        case 'expired':
            return { word: 'Expired', tone: 'fault' }
        case 'unknown':
            return { word: 'Unknown', tone: 'idle' }
    }
}

/** The three windows of one check row; derived so the contract stays the one source. */
export type StatusPageCheckUptimes = StatusPageCheckService['uptime']

/** "24h / 7d / 30d" as one row, so the table cell is one line. */
export function uptimeTripletLabel(uptime: StatusPageCheckUptimes): string {
    return `${uptimePercentLabel(uptime.day.percentage)} / ${uptimePercentLabel(uptime.week.percentage)} / ${uptimePercentLabel(uptime.month.percentage)}`
}

export interface StatusCheckRow {
    readonly serviceId: string
    readonly serviceName: string
    readonly check: StatusPageCheckService | null
}

/**
 * One row per published service, joined to its check by id.
 *
 * A service with no check row keeps its place: "no check has been saved" is different
 * from "this service is not in the tree", and hiding the row would hide the switch an
 * operator needs.
 */
export function buildStatusCheckRows(
    services: readonly { readonly id: string; readonly name: string }[],
    checks: readonly StatusPageCheckService[] | undefined
): StatusCheckRow[] {
    const byService = new Map(
        (checks ?? []).map((check) => [check.serviceId, check])
    )
    return services
        .map((service) => ({
            serviceId: service.id,
            serviceName: service.name,
            check: byService.get(service.id) ?? null,
        }))
        .sort((a, b) => a.serviceName.localeCompare(b.serviceName))
}

/**
 * The warning the public component may carry.
 *
 * Only an expiring/expired certificate produces a sentence; `valid` and `unknown` stay
 * quiet. The exact expiry travels with it so the page can render the date with `Time`.
 */
export function publicCertificateWarning(
    certificate: StatusPageCertificate
): 'expiring' | 'expired' | null {
    if (certificate.state === 'expiring') return 'expiring'
    if (certificate.state === 'expired') return 'expired'
    return null
}

// ─── The publishing draft ────────────────────────────────────────────────────

/** What an unpublished page's form starts from. */
export const EMPTY_STATUS_PAGE_DRAFT: StatusPageDraft = {
    enabled: false,
    slug: '',
    title: '',
    message: '',
}

function textOf(value: unknown): string {
    return typeof value === 'string' ? value.trim() : ''
}

/**
 * The stored `statusPage.*` values of one root.
 *
 * The form and the preview both read this, so the "configured" side of dirty is
 * one derivation: the page cannot think it is publishing one address while the
 * save writes another.
 */
export function readStatusPageDraft(
    state: TreeState,
    rootId: string
): StatusPageDraft {
    return {
        enabled:
            resolveSetting(state, rootId, 'statusPage.enabled')?.value === true,
        slug: textOf(resolveSetting(state, rootId, 'statusPage.slug')?.value),
        title: textOf(resolveSetting(state, rootId, 'statusPage.title')?.value),
        message: textOf(
            resolveSetting(state, rootId, 'statusPage.message')?.value
        ),
    }
}

export function sameStatusPageDraft(
    a: StatusPageDraft,
    b: StatusPageDraft
): boolean {
    const left = normalizeStatusPageDraft(a)
    const right = normalizeStatusPageDraft(b)
    return (
        left.enabled === right.enabled &&
        left.slug === right.slug &&
        left.title === right.title &&
        left.message === right.message
    )
}

/** The trimmed form values a save writes; the client mirror of the server's rule. */
export function normalizeStatusPageDraft(
    draft: StatusPageDraft
): StatusPageDraft {
    return {
        enabled: draft.enabled,
        slug: draft.slug.trim(),
        title: draft.title.trim(),
        message: draft.message.trim(),
    }
}

// ─── Subscriptions, incident updates (C09 contract surface) ──────────────────
//
// The shapes below are the BFF contract's own (`statusPageIncidentUpdateView`,
// `statusPageIncidentAdmin`, …), re-exported under the dashboard's vocabulary.
// The one gap: there is no administrator subscribers-list procedure yet, so
// `StatusPageSubscriber` stays a local row shape for the day it lands; the
// settings panel says so instead of inventing data.

/** One operator update on a public incident: its kind, body text and time. */
export type StatusIncidentUpdate = StatusPageIncidentUpdateView

export type StatusIncidentUpdateKind = StatusPageIncidentUpdateView['kind']

/**
 * The updates a public incident carries.
 *
 * Persisted incidents answer with `updates`; inbox-ledger incidents answer
 * without the field, which is "no timeline posted", not an error.
 */
export function incidentUpdatesOf(
    incident: StatusPageIncident
): readonly StatusIncidentUpdate[] {
    return incident.updates ?? []
}

export type StatusSubscriptionChannel = 'email' | 'webhook'

export type StatusSubscriptionState = 'pending' | 'confirmed' | 'unsubscribed'

/** One subscriber row for the settings panel. A token is never part of it. */
export interface StatusPageSubscriber {
    readonly id: string
    readonly channel: StatusSubscriptionChannel
    readonly address: string
    readonly status: StatusSubscriptionState
    readonly createdAt: string
    readonly confirmedAt: string | null
}

export function subscriberMark(
    status: StatusSubscriptionState
): StatusPageCheckMark {
    switch (status) {
        case 'pending':
            return { word: 'Pending confirmation', tone: 'motion' }
        case 'confirmed':
            return { word: 'Confirmed', tone: 'live' }
        case 'unsubscribed':
            return { word: 'Unsubscribed', tone: 'idle' }
    }
}

/** An incident as the settings screen manages it: the contract's admin view. */
export type StatusAdminIncident = StatusPageIncidentAdmin

export const STATUS_INCIDENT_STATUSES = [
    'investigating',
    'identified',
    'monitoring',
    'resolved',
] as const
export type StatusIncidentStatus = (typeof STATUS_INCIDENT_STATUSES)[number]

export const STATUS_INCIDENT_UPDATE_KINDS = [
    ...STATUS_INCIDENT_STATUSES,
    'note',
] as const

export function statusIncidentStatusWord(status: string): string {
    switch (status) {
        case 'investigating':
            return 'Investigating'
        case 'identified':
            return 'Identified'
        case 'monitoring':
            return 'Monitoring'
        case 'resolved':
            return 'Resolved'
        case 'note':
            return 'Note'
        default:
            return status
    }
}

/** Field problems, shared by the form and its tests. Empty values are allowed here. */
export function statusPageDraftProblems(draft: StatusPageDraft): {
    slug?: string
    title?: string
    message?: string
} {
    const normalized = normalizeStatusPageDraft(draft)
    const slug = statusPageSlugProblem(normalized.slug) ?? undefined
    return {
        ...(slug === undefined ? {} : { slug }),
        ...(normalized.title.length > 80
            ? { title: 'Use at most 80 characters.' }
            : {}),
        ...(normalized.message.length > 500
            ? { message: 'Use at most 500 characters.' }
            : {}),
    }
}

// ─── Subscriber administration (H10 F3) ──────────────────────────────────────

export type StatusAdminSubscriber = StatusPageAdminSubscriber
export type StatusAdminSubscriberDetail = StatusPageAdminSubscriberDetail
export type StatusAdminSubscriberStatus = StatusPageAdminSubscriberStatus
export type StatusAdminSubscriberChannel = StatusPageAdminSubscriberChannel

export const STATUS_ADMIN_SUBSCRIBER_STATUSES = [
    'pending',
    'confirmed',
    'unsubscribed',
] as const

export const STATUS_ADMIN_SUBSCRIBER_CHANNELS = ['email', 'webhook'] as const

export function subscriberChannelWord(
    channel: StatusAdminSubscriberChannel
): string {
    return STATUS_PAGE_ADMIN_COPY.channel[channel]
}

export function subscriberStatusMark(
    status: StatusAdminSubscriberStatus
): StatusPageCheckMark {
    switch (status) {
        case 'pending':
            return {
                word: STATUS_PAGE_ADMIN_COPY.status.pending,
                tone: 'motion',
            }
        case 'confirmed':
            return {
                word: STATUS_PAGE_ADMIN_COPY.status.confirmed,
                tone: 'live',
            }
        case 'unsubscribed':
            return {
                word: STATUS_PAGE_ADMIN_COPY.status.unsubscribed,
                tone: 'idle',
            }
    }
}

export function subscriberSuppressionMark(
    suppressed: boolean
): StatusPageCheckMark {
    return suppressed
        ? { word: STATUS_PAGE_ADMIN_COPY.suppression.active, tone: 'fault' }
        : { word: STATUS_PAGE_ADMIN_COPY.suppression.inactive, tone: 'idle' }
}

export interface StatusAdminSubscriberActions {
    readonly canVerify: boolean
    readonly canRemove: boolean
    readonly canResend: boolean
    readonly canSuppress: boolean
    readonly canUnsuppress: boolean
}

export function subscriberActions(
    row: Pick<StatusAdminSubscriber, 'channel' | 'status' | 'suppression'>
): StatusAdminSubscriberActions {
    const suppressed = row.suppression.suppressed
    return {
        canVerify: !suppressed && row.status !== 'confirmed',
        canRemove: row.status !== 'unsubscribed',
        canResend: row.channel === 'email' && !suppressed,
        canSuppress: !suppressed,
        canUnsuppress: suppressed,
    }
}

export interface StatusAdminSubscriberFilter {
    readonly query?: string
    readonly status?: StatusAdminSubscriberStatus | 'all'
    readonly channel?: StatusAdminSubscriberChannel | 'all'
    readonly limit?: number
    readonly offset?: number
}

export function buildStatusAdminSubscriberQuery(
    rootId: string,
    filter: StatusAdminSubscriberFilter = {}
): StatusPageAdminSubscribersListQuery {
    const query = filter.query?.trim() ?? ''
    return {
        rootId,
        ...(filter.status === undefined || filter.status === 'all'
            ? {}
            : { status: filter.status }),
        ...(filter.channel === undefined || filter.channel === 'all'
            ? {}
            : { channel: filter.channel }),
        ...(query === '' ? {} : { query }),
        limit: filter.limit ?? 50,
        offset: filter.offset ?? 0,
    }
}

export function subscriberSuppressionDetail(
    row: Pick<StatusAdminSubscriber, 'suppression'>
): string | null {
    const suppression = row.suppression
    if (!suppression.suppressed) return null
    const parts: string[] = []
    if (suppression.reason !== null && suppression.reason !== '') {
        parts.push(
            STATUS_PAGE_ADMIN_COPY.suppression.reason(suppression.reason)
        )
    }
    parts.push(STATUS_PAGE_ADMIN_COPY.suppression.by(suppression.createdBy))
    return parts.join(' · ')
}
