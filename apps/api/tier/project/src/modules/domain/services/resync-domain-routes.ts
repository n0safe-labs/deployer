import { Cause, Effect } from 'effect'

import { ServiceDomainMappingRepository } from '@deployer/shared/core/modules/domain/repositories/service-domain-mapping.repository'
import { DomainRouteSync } from '@deployer/shared/core/modules/traefik/ports/domain-route-sync.port'

/**
 * Re-derive one service's routes after a domain/mapping mutation, best effort.
 *
 * The row is already written when this runs, so an ingress hiccup cannot un-write it: the failure is
 * logged (naming the domain) and the mutation still returns its result — otherwise a deleted host
 * would keep answering, because nothing else removes a route until the next deployment.
 */
export function resyncServiceRoutes(serviceId: string, domain: string) {
    return Effect.gen(function* () {
        const routes = yield* DomainRouteSync
        yield* routes
            .syncServiceRoutes(serviceId)
            .pipe(
                Effect.catch((error) =>
                    Effect.logWarning(
                        `Domain route re-sync failed for ${domain} (service ${serviceId}): ${error.message}`
                    )
                )
            )
    }).pipe(
        // A DEFECT here (an unwired port, a thrown error) must not turn a mapping that was already
        // written into a 500: the row is the truth, the route catches up on the next deploy.
        Effect.catchCause((cause) =>
            Effect.logWarning(
                `Domain route re-sync defect for ${domain} (service ${serviceId}): ${String(Cause.squash(cause))}`
            )
        )
    )
}

/** Re-sync every service this project domain is mapped to (one motion for a domain-wide change). */
export function resyncProjectDomainRoutes(projectDomain: {
    readonly id: string
    readonly domain: string
}) {
    return Effect.gen(function* () {
        const mappings = yield* ServiceDomainMappingRepository
        const rows = yield* mappings.findByProjectDomainId(projectDomain.id)
        yield* Effect.forEach(
            [...new Set(rows.map((row) => row.serviceId))],
            (serviceId) => resyncServiceRoutes(serviceId, projectDomain.domain)
        )
    }).pipe(
        Effect.catch((error) =>
            Effect.logWarning(
                `Domain route re-sync failed for ${projectDomain.domain}: ${error.message}`
            )
        )
    )
}
