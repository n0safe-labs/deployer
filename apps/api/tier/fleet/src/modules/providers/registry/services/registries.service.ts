import { Context, Effect } from 'effect'
import type { RequirementsOf } from '@n0safe-labs/effect-core'

import type {
    CreateRegistryInput,
    RegistryConnectionResult,
    RegistryView,
    UpdateRegistryInput,
} from '@deployer/fleet-contracts'
import { resolveRegistryAuth } from '@deployer/docker'

import { describeFailure } from '@/core/effects'
import {
    FleetConflict,
    FleetInvalid,
    FleetNotFound,
} from '@/core/fleet.errors'

import {
    RegistriesStore,
    type RegistriesStoreShape,
} from '../repositories/registries.repository'

/**
 * Registry credentials as a use case (CLUSTER-050).
 *
 * The read model (`RegistryView`) has no password field, and `toView` is the ONLY way a row leaves
 * this service, so the decrypted column cannot reach a response. `authForImage` is the pull/push seam:
 * it answers the `X-Registry-Auth` payload for an image reference, or null for a public image.
 */

/** Registry hosts are stored and compared lower-case, without scheme or trailing slash. */
export function normalizeRegistryHost(host: string): string {
    return host
        .trim()
        .toLowerCase()
        .replace(/^https?:\/\//, '')
        .replace(/\/+$/, '')
}

/** The engine's `authconfig` payload, inferred so this service does not import dockerode. */
type RegistryAuth = ReturnType<typeof resolveRegistryAuth>

/** The store, plus whatever its implementation yields (`FleetDb`). */
type RegistryRequirements = RegistriesStore | RequirementsOf<RegistriesStoreShape>

const toView = (row: {
    id: string
    name: string
    host: string
    username: string
    isActive: boolean
    createdAt: Date
    updatedAt: Date
}): RegistryView => ({
    id: row.id,
    name: row.name,
    host: row.host,
    username: row.username,
    isActive: row.isActive,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
})

/** The registry's Docker API endpoint, used for the live credential probe. */
function apiHost(host: string): string {
    return host === 'docker.io' ? 'registry-1.docker.io' : host
}

export type RegistriesServiceShape = {
    readonly list: () => Effect.Effect<
        RegistryView[],
        unknown,
        RegistryRequirements
    >
    readonly create: (
        input: CreateRegistryInput
    ) => Effect.Effect<RegistryView, unknown, RegistryRequirements>
    readonly update: (
        id: string,
        input: UpdateRegistryInput
    ) => Effect.Effect<RegistryView, unknown, RegistryRequirements>
    readonly remove: (
        id: string
    ) => Effect.Effect<{ success: boolean }, unknown, RegistryRequirements>
    /** Live `GET /v2/` with the stored credential; reports, never raises an upstream failure. */
    readonly checkConnection: (
        id: string
    ) => Effect.Effect<RegistryConnectionResult, unknown, RegistryRequirements>
    /** Auth for pulling/pushing `image`, or null when no active credential serves its host. */
    readonly authForImage: (
        image: string
    ) => Effect.Effect<RegistryAuth, unknown, RegistryRequirements>
}

export class RegistriesService extends Context.Service<
    RegistriesService,
    RegistriesServiceShape
>()('fleet/RegistriesService') {
    static readonly live = class RegistriesServiceImpl implements RegistriesServiceShape {
        list(): ReturnType<RegistriesServiceShape['list']> {
            return Effect.gen(function* () {
                const store = yield* RegistriesStore
                const rows = yield* store.list()
                return rows.map(toView)
            })
        }

        create(
            input: CreateRegistryInput
        ): ReturnType<RegistriesServiceShape['create']> {
            return Effect.gen(function* () {
                const store = yield* RegistriesStore
                const host = normalizeRegistryHost(input.host)
                if (host.length === 0) {
                    return yield* Effect.fail(
                        new FleetInvalid({
                            reason: `'${input.host}' is not a registry host`,
                        })
                    )
                }
                if ((yield* store.findByHost(host)) !== null) {
                    return yield* Effect.fail(
                        new FleetConflict({
                            reason: `A registry for '${host}' already exists`,
                        })
                    )
                }
                const row = yield* store
                    .create({
                        name: input.name,
                        host,
                        username: input.username,
                        password: input.password,
                        isActive: input.isActive ?? true,
                    })
                    // A concurrent create still hits the unique index; report it as the conflict it is.
                    .pipe(
                        Effect.catchIf(
                            (error) =>
                                describeFailure(error).includes(
                                    'registries_host_unique'
                                ),
                            () =>
                                Effect.fail(
                                    new FleetConflict({
                                        reason: `A registry for '${host}' already exists`,
                                    })
                                )
                        )
                    )
                return toView(row)
            })
        }

        update(
            id: string,
            input: UpdateRegistryInput
        ): ReturnType<RegistriesServiceShape['update']> {
            return Effect.gen(function* () {
                const store = yield* RegistriesStore
                const current = yield* store.findById(id)
                if (current === null) {
                    return yield* Effect.fail(
                        new FleetNotFound({ reason: `No registry ${id}` })
                    )
                }
                const host =
                    input.host === undefined
                        ? undefined
                        : normalizeRegistryHost(input.host)
                if (host !== undefined && host !== current.host) {
                    const clash = yield* store.findByHost(host)
                    if (clash !== null && clash.id !== id) {
                        return yield* Effect.fail(
                            new FleetConflict({
                                reason: `A registry for '${host}' already exists`,
                            })
                        )
                    }
                }
                const row = yield* store.updateById(id, {
                    name: input.name,
                    host,
                    username: input.username,
                    password: input.password,
                    isActive: input.isActive,
                })
                if (row === null) {
                    return yield* Effect.fail(
                        new FleetNotFound({ reason: `No registry ${id}` })
                    )
                }
                return toView(row)
            })
        }

        remove(id: string): ReturnType<RegistriesServiceShape['remove']> {
            return Effect.gen(function* () {
                const store = yield* RegistriesStore
                const deleted = yield* store.deleteById(id)
                if (deleted === 0) {
                    return yield* Effect.fail(
                        new FleetNotFound({ reason: `No registry ${id}` })
                    )
                }
                return { success: true }
            })
        }

        checkConnection(
            id: string
        ): ReturnType<RegistriesServiceShape['checkConnection']> {
            return Effect.gen(function* () {
                const store = yield* RegistriesStore
                const row = yield* store.findById(id)
                if (row === null) {
                    return yield* Effect.fail(
                        new FleetNotFound({ reason: `No registry ${id}` })
                    )
                }
                const basic = btoa(`${row.username}:${row.password}`)
                // A probe reports; an unreachable registry is a result, not an exception.
                return yield* Effect.promise(
                    async (): Promise<RegistryConnectionResult> => {
                        try {
                            const response = await fetch(
                                `https://${apiHost(row.host)}/v2/`,
                                {
                                    headers: {
                                        authorization: `Basic ${basic}`,
                                    },
                                    signal: AbortSignal.timeout(5_000),
                                }
                            )
                            return {
                                reachable: response.ok,
                                status: response.status,
                                detail: response.ok
                                    ? null
                                    : `registry answered ${String(response.status)}`,
                            }
                        } catch (error) {
                            return {
                                reachable: false,
                                status: null,
                                detail: describeFailure(error),
                            }
                        }
                    }
                )
            })
        }

        authForImage(
            image: string
        ): ReturnType<RegistriesServiceShape['authForImage']> {
            return Effect.gen(function* () {
                const store = yield* RegistriesStore
                const rows = yield* store.list()
                return resolveRegistryAuth(
                    image,
                    rows
                        .filter((row) => row.isActive)
                        .map((row) => ({
                            host: row.host,
                            username: row.username,
                            password: row.password,
                        }))
                )
            })
        }
    }
}
