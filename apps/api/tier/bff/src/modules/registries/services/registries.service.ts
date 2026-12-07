import { Context, Effect } from 'effect'

import type {
    RegistryCreateBody,
    RegistryManifestResult,
    RegistryRepositories,
    RegistryTags,
    RegistryUpdateBody,
} from '@deployer/bff-contracts'
import { providersContract } from '@deployer/fleet-contracts'
import { runtimeContract } from '@deployer/runtime-contracts'

import { kindOfHost, toRegistryRow } from '../mappers'
import { RegistriesClientsPort } from '../registries.ports'

/**
 * The registry as the browser header names it. The screen derives `kind` from the host exactly
 * like the credentials table does; no second taxonomy lives in the browser.
 */
function browseRef(id: string, host: string) {
    return { id, host, kind: kindOfHost(host) }
}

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
            const registry = clients.effectFor(
                'fleet',
                providersContract
            ).registry
            const answer = yield* registry.list({})
            return { registries: answer.registries.map(toRegistryRow) }
        })
    }

    create(input: RegistryCreateBody) {
        return Effect.gen(function* () {
            const clients = yield* RegistriesClientsPort
            const registry = clients.effectFor(
                'fleet',
                providersContract
            ).registry
            return toRegistryRow(yield* registry.create(input))
        })
    }

    update(id: string, body: RegistryUpdateBody) {
        return Effect.gen(function* () {
            const clients = yield* RegistriesClientsPort
            const registry = clients.effectFor(
                'fleet',
                providersContract
            ).registry
            return toRegistryRow(
                yield* registry.update({ params: { id }, body })
            )
        })
    }

    remove(id: string) {
        return Effect.gen(function* () {
            const clients = yield* RegistriesClientsPort
            const registry = clients.effectFor(
                'fleet',
                providersContract
            ).registry
            yield* registry.delete({ params: { id } })
            return { removed: true as const }
        })
    }

    /** Live `GET /v2/` with the stored credential; the probe reports, it does not raise. */
    check(id: string) {
        return Effect.gen(function* () {
            const clients = yield* RegistriesClientsPort
            const registry = clients.effectFor(
                'fleet',
                providersContract
            ).registry
            const probe = yield* registry.checkConnection({ params: { id } })
            return {
                reachable: probe.reachable,
                status: probe.status,
                detail: probe.detail,
                checkedAt: new Date().toISOString(),
            }
        })
    }

    /**
     * FEAT-043 — the embedded registry is RUNTIME's platform service, not a fleet credential row.
     *
     * The screen calls these through the same named namespace as the credential procedures so it
     * does not learn the service topology, but the answer is runtime's own status shape — no
     * screen-side re-mapping that could disagree with the service that owns the engine facts.
     */
    embeddedStatus() {
        return Effect.gen(function* () {
            const clients = yield* RegistriesClientsPort
            const registry = clients.effectFor(
                'runtime',
                runtimeContract
            ).registry
            return yield* registry.status({})
        })
    }

    embeddedEnable() {
        return Effect.gen(function* () {
            const clients = yield* RegistriesClientsPort
            const registry = clients.effectFor(
                'runtime',
                runtimeContract
            ).registry
            return yield* registry.enable({})
        })
    }

    embeddedDisable() {
        return Effect.gen(function* () {
            const clients = yield* RegistriesClientsPort
            const registry = clients.effectFor(
                'runtime',
                runtimeContract
            ).registry
            return yield* registry.disable({})
        })
    }

    embeddedRotate() {
        return Effect.gen(function* () {
            const clients = yield* RegistriesClientsPort
            const registry = clients.effectFor(
                'runtime',
                runtimeContract
            ).registry
            return yield* registry.rotate({})
        })
    }

    embeddedTest() {
        return Effect.gen(function* () {
            const clients = yield* RegistriesClientsPort
            const registry = clients.effectFor(
                'runtime',
                runtimeContract
            ).registry
            return yield* registry.test({})
        })
    }

    /**
     * Repositories as the browser lists them. An unsupported catalog keeps its reason: the sheet
     * shows "this registry cannot be listed" and offers a name field, never an empty page.
     */
    repositories(
        id: string,
        input: {
            q?: string | undefined
            cursor?: string | undefined
            limit?: number | undefined
        }
    ) {
        return Effect.gen(function* () {
            const clients = yield* RegistriesClientsPort
            const registry = clients.effectFor(
                'fleet',
                providersContract
            ).registry
            const answer = yield* registry.repositories({
                query: {
                    id,
                    ...(input.q === undefined ? {} : { q: input.q }),
                    ...(input.cursor === undefined
                        ? {}
                        : { cursor: input.cursor }),
                    ...(input.limit === undefined
                        ? {}
                        : { limit: input.limit }),
                },
            })
            const result: RegistryRepositories = {
                registry: browseRef(answer.registryId, answer.host),
                supported: answer.supported,
                reason: answer.reason,
                repositories: answer.repositories,
                nextCursor: answer.nextCursor,
                scanned: answer.scanned,
                truncated: answer.truncated,
            }
            return result
        })
    }

    /** One bounded tag page; the manifest facts are fleet's, the registry header is this screen's. */
    tags(
        id: string,
        input: {
            repository: string
            cursor?: string | undefined
            limit?: number | undefined
        }
    ) {
        return Effect.gen(function* () {
            const clients = yield* RegistriesClientsPort
            const registry = clients.effectFor(
                'fleet',
                providersContract
            ).registry
            const answer = yield* registry.tags({
                query: {
                    id,
                    repository: input.repository,
                    ...(input.cursor === undefined
                        ? {}
                        : { cursor: input.cursor }),
                    ...(input.limit === undefined
                        ? {}
                        : { limit: input.limit }),
                },
            })
            const result: RegistryTags = {
                registry: browseRef(answer.registryId, answer.host),
                repository: answer.repository,
                tags: answer.tags,
                nextCursor: answer.nextCursor,
            }
            return result
        })
    }

    /** One manifest; the registry's facts are passed through untouched. */
    manifest(id: string, input: { repository: string; reference: string }) {
        return Effect.gen(function* () {
            const clients = yield* RegistriesClientsPort
            const registry = clients.effectFor(
                'fleet',
                providersContract
            ).registry
            const answer = yield* registry.manifest({
                query: {
                    id,
                    repository: input.repository,
                    reference: input.reference,
                },
            })
            const result: RegistryManifestResult = {
                registry: browseRef(answer.registryId, answer.host),
                repository: answer.repository,
                reference: answer.reference,
                digest: answer.digest,
                mediaType: answer.mediaType,
                sizeBytes: answer.sizeBytes,
                updatedAt: answer.updatedAt,
                image: answer.image,
            }
            return result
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
