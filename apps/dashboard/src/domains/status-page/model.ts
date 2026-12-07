import type { InboxIncident } from '@deployer/bff-contracts'
import type { SortState, Tone } from '@deployer/ui/dashboard'

import { pathOfGroup } from '@/domains/tree/path'
import type { TreeState } from '@/domains/tree/types'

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
