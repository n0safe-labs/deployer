import type {
    InboxIncident,
    StatusPageCertificate,
    StatusPageIncident,
    StatusPageOverall,
    StatusPageService,
    StatusPageServiceState,
    StatusPageUptime,
} from '@deployer/bff-contracts'
import type { StatusCheckPublicService } from '@deployer/fleet-contracts'

import type { StatusPageComponentView } from './status-page.port'

/**
 * The facts the anonymous mapper accepts. The fleet public view satisfies it, and so
 * does the operator view — the mapper never reaches for the host or error either way.
 */
type PublicCheckFacts = Pick<
    StatusCheckPublicService,
    'state' | 'uptime' | 'certificate'
>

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

/** No probe exists (or its source could not be read): every window is unknown. */
export const UNKNOWN_PUBLIC_UPTIME: StatusPageUptime = {
    day: null,
    week: null,
    month: null,
}

export const UNKNOWN_PUBLIC_CERTIFICATE: StatusPageCertificate = {
    state: 'unknown',
    expiresAt: null,
}

/** Uptime as the anonymous page may show it. Sample counts and hosts stay internal. */
export function toPublicUptime(
    check: PublicCheckFacts | undefined
): StatusPageUptime {
    if (check === undefined) return UNKNOWN_PUBLIC_UPTIME
    return {
        day: check.uptime.day.percentage,
        week: check.uptime.week.percentage,
        month: check.uptime.month.percentage,
    }
}

/** Certificate state and exact expiry; the issuer is an internal fact. */
export function toPublicCertificate(
    check: PublicCheckFacts | undefined
): StatusPageCertificate {
    if (check === undefined) return UNKNOWN_PUBLIC_CERTIFICATE
    return {
        state: check.certificate.state,
        expiresAt: check.certificate.expiresAt,
    }
}

/**
 * A stored service as the public page displays it.
 *
 * The synthetic check's verdict is the component's state. A paused service stays
 * `degraded` even when its probe is green: the check says the route answers, not that
 * the operator wants it serving. A missing check is `not-checked`, never "operational by
 * default" — the page has no evidence either way.
 */
export function toPublicService(
    service: StatusPageComponentView,
    check: PublicCheckFacts | undefined
): StatusPageService {
    const state: StatusPageServiceState = !service.active
        ? 'degraded'
        : (check?.state ?? 'not-checked')
    return {
        name: service.name,
        state,
        uptime: toPublicUptime(check),
        certificate: toPublicCertificate(check),
    }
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
 *   3. any synthetic check reporting degraded -> degraded;
 *   4. the incident ledger or the check read could not answer -> not checked;
 *   5. no stored service -> no services;
 *   6. no service has evidence yet (checks off or never run) -> not checked;
 *   7. any other open incident -> degraded;
 *   8. otherwise -> operational.
 *
 * `openTotal` is the ledger's own count; `null` means the incident read failed. A failed
 * read is never turned into zero, because "could not check" and "nothing is wrong" are
 * different facts a visitor is entitled to tell apart. The same rule governs
 * `checksUnread`: a failed fleet read leaves every component `not-checked`, and the
 * overall word says so instead of promoting the page to operational.
 */
export function deriveOverallState(input: {
    readonly services: readonly StatusPageComponentView[]
    readonly incidents: readonly InboxIncident[]
    readonly openTotal: number | null
    readonly checksUnread: boolean
    /** Components whose synthetic check produced a verdict (operational/degraded). */
    readonly checkedServices: number
    /** Components whose synthetic check is degraded. */
    readonly degradedChecks: number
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
    if (input.degradedChecks > 0) return 'degraded'
    if (incidentsUnread || input.checksUnread) return 'not-checked'
    if (input.services.length === 0) return 'no-services'
    if (input.checkedServices === 0) return 'not-checked'
    if (openTotal > 0) return 'degraded'
    return 'operational'
}
