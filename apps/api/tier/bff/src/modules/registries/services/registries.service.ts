import { Context, Effect } from 'effect'

import type {
    RegistryCreateBody,
    RegistryUpdateBody,
} from '@deployer/bff-contracts'
import { providersContract } from '@deployer/fleet-contracts'

import { toRegistryRow } from '../mappers'
import { RegistriesClientsPort } from '../registries.ports'

/**
 * Registry credentials for the `/settings/registries` screen.
 *
 * ── WHY THIS MODULE HOLDS NO RULE ───────────────────────────────────────────
 * Fleet owns the registry: host normalization, the one-credential-per-host rule, the encrypted
 * column and the live probe are all its. This service composes fleet's `providers.registry`
 * procedures and reshapes the answers to the screen contract; a refusal reaches the person
 * unchanged.
 *
 * ── WHY MUTATIONS ANSWER THE ROW ────────────────────────────────────────────
 * Create and update return the credential as the screen renders it, so the table redraws from
 * the server's answer instead of a second read that could race the write. Removal answers only
 * `removed`: there is nothing left to draw.
 */
class RegistriesServiceImpl {
    list() {
        return Effect.gen(function* () {
            const clients = yield* RegistriesClientsPort
            const registry = clients.effectFor('fleet', providersContract).registry
            const answer = yield* registry.list({})
            return { registries: answer.registries.map(toRegistryRow) }
        })
    }

    create(input: RegistryCreateBody) {
        return Effect.gen(function* () {
            const clients = yield* RegistriesClientsPort
            const registry = clients.effectFor('fleet', providersContract).registry
            return toRegistryRow(yield* registry.create(input))
        })
    }

    update(id: string, body: RegistryUpdateBody) {
        return Effect.gen(function* () {
            const clients = yield* RegistriesClientsPort
            const registry = clients.effectFor('fleet', providersContract).registry
            return toRegistryRow(
                yield* registry.update({ params: { id }, body })
            )
        })
    }

    remove(id: string) {
        return Effect.gen(function* () {
            const clients = yield* RegistriesClientsPort
            const registry = clients.effectFor('fleet', providersContract).registry
            yield* registry.delete({ params: { id } })
            return { removed: true as const }
        })
    }

    /** Live `GET /v2/` with the stored credential; the probe reports, it does not raise. */
    check(id: string) {
        return Effect.gen(function* () {
            const clients = yield* RegistriesClientsPort
            const registry = clients.effectFor('fleet', providersContract).registry
            const probe = yield* registry.checkConnection({ params: { id } })
            return {
                reachable: probe.reachable,
                status: probe.status,
                detail: probe.detail,
                checkedAt: new Date().toISOString(),
            }
        })
    }
}

export type RegistriesServiceShape = RegistriesServiceImpl

export class RegistriesService extends Context.Service<
    RegistriesService,
    RegistriesServiceShape
>()('bff/RegistriesService') {
    static readonly live = RegistriesServiceImpl
}
