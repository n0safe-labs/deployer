import { Context, Effect } from 'effect'

import type {
    RegistryCreateBody,
    RegistryDependants,
    RegistryManifestResult,
    RegistryRepositories,
    RegistryTags,
    RegistryUpdateBody,
} from '@deployer/bff-contracts'
import { providersContract } from '@deployer/fleet-contracts'
import { standardErrorActions } from '@deployer/orpc-utils'
import { runtimeContract } from '@deployer/runtime-contracts'

import { ProjectReadsPort } from '@/clients/service-clients.clients.port'

import { kindOfHost, toRegistryRow } from '../mappers'
import { RegistriesClientsPort } from '../registries.clients.port'

/** How many service rows one dependant page may read (the project list's max). */
const DEPENDANT_SCAN_LIMIT = 100
/** How many pages the reference scan walks before declaring itself incomplete. */
const DEPENDANT_SCAN_PAGES = 10

/** The host part of an image reference; no host means Docker Hub. */
function imageHostOf(image: string): string {
    const first = image.trim().split('/')[0] ?? ''
    const hasHost =
        image.includes('/') &&
        (first.includes('.') || first.includes(':') || first === 'localhost')
    return hasHost ? first.toLowerCase() : 'docker.io'
}

/** Docker Hub is stored and referenced under three spellings; they are one host. */
function sameRegistryHost(left: string, right: string): boolean {
    const canonical = (host: string): string =>
        host === 'registry-1.docker.io' || host === 'index.docker.io'
            ? 'docker.io'
            : host.toLowerCase()
    return canonical(left) === canonical(right)
}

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
            const registry = clients.bindEffect(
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
            const registry = clients.bindEffect(
                'fleet',
                providersContract
            ).registry
            return toRegistryRow(yield* registry.create(input))
        })
    }

    update(id: string, body: RegistryUpdateBody) {
        return Effect.gen(function* () {
            const clients = yield* RegistriesClientsPort
            const registry = clients.bindEffect(
                'fleet',
                providersContract
            ).registry
            return toRegistryRow(
                yield* registry.update({ params: { id }, body })
            )
        })
    }

    /**
     * Which services pull an image from this credential's host.
     *
     * The scan is server-side over the project service rows, so the dialog and
     * the delete guard see the same list. A registry host is matched on the
     * image reference; a reference with no host means Docker Hub.
     */
    private dependantsOf(id: string) {
        return Effect.gen({ self: this }, function* () {
            const clients = yield* RegistriesClientsPort
            const registry = clients.bindEffect(
                'fleet',
                providersContract
            ).registry
            const rows = yield* registry.list({})
            const row = rows.registries.find((entry) => entry.id === id)
            if (row === undefined) {
                return yield* Effect.fail(
                    standardErrorActions.NOT_FOUND(
                        `Registry '${id}' does not exist`
                    )
                )
            }
            const projects = yield* ProjectReadsPort
            const services: RegistryDependants['services'] = []
            let truncated = false
            for (
                let pageIndex = 0;
                pageIndex < DEPENDANT_SCAN_PAGES;
                pageIndex += 1
            ) {
                const page = yield* projects.effect.service.crud.list({
                    query: {
                        limit: DEPENDANT_SCAN_LIMIT,
                        offset: pageIndex * DEPENDANT_SCAN_LIMIT,
                    },
                })
                for (const service of page.data) {
                    const config = service.providerConfig as {
                        image?: unknown
                    } | null
                    const image = config?.image
                    if (typeof image !== 'string' || image.trim() === '')
                        continue
                    if (!sameRegistryHost(imageHostOf(image), row.host))
                        continue
                    services.push({ id: service.id, name: service.name, image })
                }
                // A short page is the end of the list. A full last page at the
                // bound means there may be rows this scan did not see.
                if (page.data.length < DEPENDANT_SCAN_LIMIT) {
                    truncated = false
                    break
                }
                truncated = pageIndex === DEPENDANT_SCAN_PAGES - 1
            }
            const result: RegistryDependants = {
                id,
                host: row.host,
                services,
                truncated,
            }
            return result
        })
    }

    dependants(id: string) {
        return this.dependantsOf(id)
    }

    remove(id: string) {
        return Effect.gen({ self: this }, function* () {
            const dependants = yield* this.dependantsOf(id)
            if (dependants.services.length > 0) {
                const names = dependants.services
                    .slice(0, 3)
                    .map((service) => service.name)
                    .join(', ')
                return yield* Effect.fail(
                    standardErrorActions.CONFLICT(
                        `Registry '${dependants.host}' is still used by ${names}${
                            dependants.services.length > 3
                                ? ` and ${String(dependants.services.length - 3)} more`
                                : ''
                        }. Point those services at another registry first.`
                    )
                )
            }
            if (dependants.truncated) {
                // No dependant was found, but the scan did not reach the end
                // of the service list: deleting would be a blind delete.
                return yield* Effect.fail(
                    standardErrorActions.CONFLICT(
                        `The reference scan for registry '${dependants.host}' examined the first ${String(DEPENDANT_SCAN_LIMIT * DEPENDANT_SCAN_PAGES)} services and did not reach the end. Delete refused rather than risk removing a credential a service still pulls with.`
                    )
                )
            }
            const clients = yield* RegistriesClientsPort
            const registry = clients.bindEffect(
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
            const registry = clients.bindEffect(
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
            const registry = clients.bindEffect(
                'runtime',
                runtimeContract
            ).registry
            return yield* registry.status({})
        })
    }

    embeddedEnable() {
        return Effect.gen(function* () {
            const clients = yield* RegistriesClientsPort
            const registry = clients.bindEffect(
                'runtime',
                runtimeContract
            ).registry
            return yield* registry.enable({})
        })
    }

    embeddedDisable() {
        return Effect.gen(function* () {
            const clients = yield* RegistriesClientsPort
            const registry = clients.bindEffect(
                'runtime',
                runtimeContract
            ).registry
            return yield* registry.disable({})
        })
    }

    embeddedRotate() {
        return Effect.gen(function* () {
            const clients = yield* RegistriesClientsPort
            const registry = clients.bindEffect(
                'runtime',
                runtimeContract
            ).registry
            return yield* registry.rotate({})
        })
    }

    embeddedTest() {
        return Effect.gen(function* () {
            const clients = yield* RegistriesClientsPort
            const registry = clients.bindEffect(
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
            const registry = clients.bindEffect(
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
            const registry = clients.bindEffect(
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
            const registry = clients.bindEffect(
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
