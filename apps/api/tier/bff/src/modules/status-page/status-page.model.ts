import type {
    InboxIncident,
    StatusPageIncident,
    StatusPageOverall,
    StatusPageService,
    StatusPageServiceState,
} from '@deployer/bff-contracts'

import type { StatusPageComponentView } from './status-page.port'

/** A UUID and the 8-character short form the incident titles use as a label. */
const UUID = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/gi

/** The service an incident belongs to, if the ledger names one. */
export function incidentServiceId(incident: InboxIncident): string | null {
    if (incident.serviceId !== null) return incident.serviceId
    if (incident.resourceType === 'service') return incident.resourceId
    const prefix = 'service:'
    return incident.key.startsWith(prefix)
        ? incident.key.slice(prefix.length)
        : null
}

/**
 * An incident title with its resource id replaced by the service's public name.
 *
 * The internal title is the event definition plus the resource's short id. A public page
 * may say which service is affected, never the id it is stored under. When the service is
 * not in the published tree (a deleted row, a node) the id becomes "a resource", which is
 * still a true sentence.
 */
export function publicIncidentTitle(
    incident: InboxIncident,
    serviceNames: ReadonlyMap<string, string>
): string {
    const serviceId = incidentServiceId(incident)
    const name = serviceId === null ? undefined : serviceNames.get(serviceId)
    const replacement = name ?? 'a resource'
    let title = incident.title.split(incident.key).join(replacement)
    if (incident.resourceId !== null && incident.resourceId !== '') {
        title = title.split(incident.resourceId).join(replacement)
        const short = incident.resourceId.slice(0, 8)
        if (short.length >= 4) title = title.split(short).join(replacement)
    }
    return title.replace(UUID, replacement)
}

/** A stored service as the public page displays it. */
export function toPublicService(
    service: StatusPageComponentView
): StatusPageService {
    const state: StatusPageServiceState = service.active
        ? 'operational'
        : 'degraded'
    return { name: service.name, state }
}

/** An open incident, stripped to the fields a visitor may see. */
export function toPublicIncident(
    incident: InboxIncident,
    serviceNames: ReadonlyMap<string, string>
): StatusPageIncident {
    return {
        title: publicIncidentTitle(incident, serviceNames),
        severity: incident.severity,
        openedAt: incident.openedAt,
    }
}

/**
 * The one overall verdict, in the same order as the internal status preview:
 *   1. any open blocking incident -> major;
 *   2. any open action incident or paused service -> degraded;
 *   3. the incident ledger could not be read -> not checked;
 *   4. no stored service -> no services;
 *   5. any other open incident -> degraded;
 *   6. otherwise -> operational.
 *
 * `openTotal` is the ledger's own count; `null` means the incident read failed. A failed
 * read is never turned into zero, because "could not check" and "nothing is wrong" are
 * different facts a visitor is entitled to tell apart.
 */
export function deriveOverallState(input: {
    readonly services: readonly StatusPageComponentView[]
    readonly incidents: readonly InboxIncident[]
    readonly openTotal: number | null
}): StatusPageOverall {
    const paused = input.services.filter((service) => !service.active).length
    const blocking = input.incidents.filter(
        (incident) => incident.severity === 'blocking'
    ).length
    const action = input.incidents.filter(
        (incident) => incident.severity === 'action'
    ).length
    const openTotal = input.openTotal ?? input.incidents.length
    const incidentsUnread = input.openTotal === null

    if (blocking > 0) return 'major'
    if (action > 0 || paused > 0) return 'degraded'
    if (incidentsUnread) return 'not-checked'
    if (input.services.length === 0) return 'no-services'
    if (openTotal > 0) return 'degraded'
    return 'operational'
}
