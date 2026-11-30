/**
 * Shared (global) services: tools and databases one project runs and other projects consume.
 *
 * A shared service has an owner project, the ports it shares, and GRANTS: which projects may
 * consume it, per environment kind. Consumers are the services that actually connect. The
 * rules here are pure so the screen only renders them and the spec can pin them down.
 */

import type { EnvKind } from '../infra/types'
import type { Exposure, PortProtocol } from './types'

/** Which of a consumer project's environments a grant covers. */
export type GrantScope = 'production' | 'non-production' | 'all'

export const GRANT_SCOPES: readonly { value: GrantScope; label: string; hint: string }[] = [
    { value: 'production', label: 'Production only', hint: 'Only production environments of the project may connect.' },
    { value: 'non-production', label: 'Non-production only', hint: 'Staging, development and previews may connect; production may not.' },
    { value: 'all', label: 'All environments', hint: 'Every environment of the project may connect.' },
]

export const GRANT_SCOPE_LABEL: Record<GrantScope, string> = {
    production: 'Production only',
    'non-production': 'Non-production only',
    all: 'All environments',
}

export interface SharedGrant {
    id: string
    projectId: string
    projectName: string
    scope: GrantScope
}

export interface SharedConsumer {
    id: string
    projectId: string
    projectName: string
    serviceName: string
    envKind: EnvKind
    envName: string
}

export interface SharedPort {
    name: string
    number: number
    protocol: PortProtocol
}

/** What data the shared service holds: decides which warnings a grant raises. */
export type SharedBacking = 'production' | 'non-production'

export interface SharedService {
    id: string
    name: string
    description: string
    image: string
    /** The project that runs it; null until it is bound to a real project. */
    ownerProjectId: string | null
    ownerName: string
    exposure: Exposure
    ports: SharedPort[]
    status: 'live' | 'idle' | 'fault'
    backing: SharedBacking
    grants: SharedGrant[]
    consumers: SharedConsumer[]
}

// ── evaluation ───────────────────────────────────────────────────────────────

export function isProduction(envKind: EnvKind): boolean {
    return envKind === 'production'
}

/** Does this scope cover an environment of that kind? */
export function scopeCovers(scope: GrantScope, envKind: EnvKind): boolean {
    if (scope === 'all') return true
    return scope === 'production' ? isProduction(envKind) : !isProduction(envKind)
}

/**
 * May a service of `consumerProjectId`, running in an environment of `envKind`, consume the
 * shared service? Any one grant that covers the environment is enough; no grant means no.
 */
export function canConsume(
    grants: readonly Pick<SharedGrant, 'projectId' | 'scope'>[],
    consumerProjectId: string,
    envKind: EnvKind
): boolean {
    return grants.some((grant) => grant.projectId === consumerProjectId && scopeCovers(grant.scope, envKind))
}

/** The warning a grant raises on a service, or null when it is unremarkable. */
export function grantWarning(backing: SharedBacking, scope: GrantScope): string | null {
    if (backing === 'production' && scope !== 'production') {
        return 'A staging service would read production data. Limit the grant to production, or share a non-production copy.'
    }
    if (backing === 'non-production' && scope !== 'non-production') {
        return 'A production service would depend on a non-production service that can be reset or removed.'
    }
    return null
}

/** Consumers that connect without a grant covering them (after a revoke, or a hand edit). */
export function consumersWithoutGrant(service: Pick<SharedService, 'grants' | 'consumers'>): SharedConsumer[] {
    return service.consumers.filter((consumer) => !canConsume(service.grants, consumer.projectId, consumer.envKind))
}

/** Consumers whose environment crosses the backing data (non-production on production, and the reverse). */
export function crossingConsumers(service: Pick<SharedService, 'backing' | 'consumers'>): SharedConsumer[] {
    return service.consumers.filter((consumer) =>
        service.backing === 'production' ? !isProduction(consumer.envKind) : isProduction(consumer.envKind)
    )
}

/** A project that already has a grant gets it replaced rather than duplicated. */
export function addGrants(
    service: SharedService,
    projects: readonly { id: string; name: string }[],
    scope: GrantScope,
    nextId: (index: number) => string
): SharedService {
    const ids = new Set(projects.map((project) => project.id))
    const kept = service.grants.filter((grant) => !ids.has(grant.projectId))
    const added = projects.map((project, index) => ({
        id: nextId(index),
        projectId: project.id,
        projectName: project.name,
        scope,
    }))
    return { ...service, grants: [...kept, ...added] }
}

/** Removes a grant and disconnects the consumers it was the only reason for. */
export function revokeGrant(service: SharedService, grantId: string): { service: SharedService; disconnected: SharedConsumer[] } {
    const grants = service.grants.filter((grant) => grant.id !== grantId)
    const remaining = { ...service, grants }
    const disconnected = consumersWithoutGrant(remaining)
    const gone = new Set(disconnected.map((consumer) => consumer.id))
    return { service: { ...remaining, consumers: service.consumers.filter((consumer) => !gone.has(consumer.id)) }, disconnected }
}

export function disconnectConsumer(service: SharedService, consumerId: string): SharedService {
    return { ...service, consumers: service.consumers.filter((consumer) => consumer.id !== consumerId) }
}

/** Distinct consumer projects, for a count in a table. */
export function consumerProjects(service: Pick<SharedService, 'consumers'>): string[] {
    return [...new Set(service.consumers.map((consumer) => consumer.projectName))]
}

// ── seed binding ─────────────────────────────────────────────────────────────

/** Seed rows point at "slot:N" instead of a project id; this swaps in the real projects. */
export const SLOT = 'slot:'

export function bindProjects(
    services: readonly SharedService[],
    projects: readonly { id: string; name: string }[]
): SharedService[] {
    if (projects.length === 0) return [...services]
    const resolve = (id: string | null, fallbackName: string) => {
        if (id === null || !id.startsWith(SLOT)) return null
        const slot = Number(id.slice(SLOT.length))
        const project = projects[Number.isInteger(slot) ? slot % projects.length : 0]
        return project ? { id: project.id, name: project.name } : { id: id, name: fallbackName }
    }
    return services.map((service) => {
        const owner = resolve(service.ownerProjectId, service.ownerName)
        return {
            ...service,
            ownerProjectId: owner ? owner.id : service.ownerProjectId,
            ownerName: owner ? owner.name : service.ownerName,
            grants: service.grants.map((grant) => {
                const bound = resolve(grant.projectId, grant.projectName)
                return bound ? { ...grant, projectId: bound.id, projectName: bound.name } : grant
            }),
            consumers: service.consumers.map((consumer) => {
                const bound = resolve(consumer.projectId, consumer.projectName)
                return bound ? { ...consumer, projectId: bound.id, projectName: bound.name } : consumer
            }),
        }
    })
}

export function hasUnboundSlots(services: readonly SharedService[]): boolean {
    return services.some(
        (service) =>
            service.ownerProjectId?.startsWith(SLOT) === true ||
            service.grants.some((grant) => grant.projectId.startsWith(SLOT)) ||
            service.consumers.some((consumer) => consumer.projectId.startsWith(SLOT))
    )
}

/** Duplicate ports in a share request are collapsed; the first wins. */
export function uniquePorts(ports: readonly SharedPort[]): SharedPort[] {
    const seen = new Set<string>()
    const out: SharedPort[] = []
    for (const port of ports) {
        const key = `${String(port.number)}/${port.protocol}`
        if (seen.has(key)) continue
        seen.add(key)
        out.push(port)
    }
    return out
}
