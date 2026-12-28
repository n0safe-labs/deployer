import { Effect } from 'effect'

import { statusChecksContract } from '@deployer/fleet-contracts'

import {
    StatusPageClientsPort,
    type StatusPageChecksReads,
} from '../status-page.port'

/**
 * The one forwarding path to fleet's synthetic checks.
 *
 * ── WHY THE CONTRACT IS BOUND HERE ─────────────────────────────────────────
 * The BFF's public status page and its settings panel read the same fleet rows; binding
 * the contract once means both call the same procedures with the same shapes. The BFF
 * never reads the check tables itself: fleet owns the switch, the history and the
 * certificate facts.
 *
 * ── WHY NO URL IS ACCEPTED ─────────────────────────────────────────────────
 * The forwarder only carries service ids and booleans. A probe target is resolved inside
 * fleet from the routes the platform publishes, so there is nothing here that could be
 * turned into an arbitrary-address request.
 */
class FleetStatusPageChecksRepositoryImpl implements StatusPageChecksReads {
    publicView(
        serviceIds: readonly string[]
    ): ReturnType<StatusPageChecksReads['publicView']> {
        // An empty page has nothing to read. Forwarding `{}` would ask fleet for every
        // enabled check on the platform, which is both wasteful and broader than the
        // anonymous page needs.
        if (serviceIds.length === 0) {
            return Effect.succeed({
                services: [],
                generatedAt: new Date(0).toISOString(),
            })
        }
        return Effect.gen(function* () {
            const clients = yield* StatusPageClientsPort
            const checks = clients.bindEffect('fleet', statusChecksContract)
            return yield* checks.public(
                serviceIds.length === 0 ? {} : { serviceIds: [...serviceIds] }
            )
        })
    }

    list(
        serviceIds: readonly string[]
    ): ReturnType<StatusPageChecksReads['list']> {
        return Effect.gen(function* () {
            const clients = yield* StatusPageClientsPort
            const checks = clients.bindEffect('fleet', statusChecksContract)
            return yield* checks.list(
                serviceIds.length === 0 ? {} : { serviceIds: [...serviceIds] }
            )
        })
    }

    refresh(
        serviceIds?: readonly string[]
    ): ReturnType<StatusPageChecksReads['refresh']> {
        // The fleet procedure now accepts the sweep and returns its token; forwarding
        // the result unchanged is all the BFF should do with an operation fleet owns.
        return Effect.gen(function* () {
            const clients = yield* StatusPageClientsPort
            const checks = clients.bindEffect('fleet', statusChecksContract)
            return yield* checks.refresh(
                serviceIds === undefined || serviceIds.length === 0
                    ? {}
                    : { serviceIds: [...serviceIds] }
            )
        })
    }

    setEnabled(
        serviceId: string,
        enabled: boolean
    ): ReturnType<StatusPageChecksReads['setEnabled']> {
        return Effect.gen(function* () {
            const clients = yield* StatusPageClientsPort
            const checks = clients.bindEffect('fleet', statusChecksContract)
            return yield* checks.update({
                params: { serviceId },
                body: { enabled },
            })
        })
    }
}

export class FleetStatusPageChecksRepository {
    static readonly live = FleetStatusPageChecksRepositoryImpl
}
