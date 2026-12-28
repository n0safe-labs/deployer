import { Effect } from 'effect'

import { fleetInternalContract } from '@deployer/fleet-contracts'
import {
    PeerReads,
    requirePeerReads,
} from '@deployer/shared/core/modules/peer-reads/index'

import type { DomainRouteSyncShape } from '@deployer/shared/core/modules/traefik/ports/domain-route-sync.port'

/**
 * Project-side implementation of `DomainRouteSync`: fleet owns ingress
 * routes, so a mapping mutation asks fleet to re-sync the service's routes
 * through the internal peer contract.
 */
export class FleetRouteSyncService implements DomainRouteSyncShape {
    constructor(private readonly peer?: PeerReads) {}

    syncServiceRoutes(
        serviceId: string,
        options?: { port?: number; healthCheckPath?: string | null }
    ): ReturnType<DomainRouteSyncShape['syncServiceRoutes']> {
        const peerReads = this.peer
        return Effect.gen(function* () {
            const peer = yield* requirePeerReads(peerReads)
            const result = yield* peer.call(
                'fleet',
                fleetInternalContract,
                (client) =>
                    client.ingressSyncServiceRoutes(
                        options === undefined
                            ? { serviceId }
                            : { serviceId, options }
                    )
            )
            return result.reason === undefined
                ? { success: result.success }
                : { success: result.success, reason: result.reason }
        })
    }
}
