import { Context, Effect } from 'effect'

import type {
    IngressChain,
    IngressCompiled,
    IngressCreateRoute,
    IngressEnvKind,
    IngressPublishResult,
    IngressRoute,
    IngressSnapshot,
    IngressChainPreview,
    IngressCreateChain,
    IngressCreateMiddleware,
    IngressKind,
    IngressMiddleware,
    IngressPreview,
    IngressUpdateMiddleware,
    IngressUpsertValue,
    IngressUpdateChain,
    IngressUpdateRoute,
    IngressValue,
} from '@deployer/bff-contracts'
import { ingressContract as fleetIngressContract } from '@deployer/fleet-contracts'

import { IngressClientsPort } from '../ingress.clients.port'

type PreviewInput = {
    envKind: string
    groupId?: string | null | undefined
    serviceId?: string | null | undefined
    definitionIds?: string[] | undefined
}

/** The typed fleet client, resolved per call so a restarted client is picked up. */
function fleetClient() {
    return Effect.gen(function* () {
        const clients = yield* IngressClientsPort
        return clients.effectFor('fleet', fleetIngressContract)
    })
}

function envKindOf(value: string): IngressEnvKind {
    if (
        value === 'production' ||
        value === 'staging' ||
        value === 'development' ||
        value === 'custom'
    )
        return value
    throw new Error(`unknown ingress environment kind '${value}'`)
}

function nullableEnvKindOf(value: string | null): IngressEnvKind | null {
    return value === null ? null : envKindOf(value)
}

export type IngressServiceShape = {
    readonly kinds: () => Effect.Effect<
        { kinds: IngressKind[] },
        unknown,
        IngressClientsPort
    >
    readonly list: () => Effect.Effect<
        { items: IngressMiddleware[] },
        unknown,
        IngressClientsPort
    >
    readonly get: (
        id: string
    ) => Effect.Effect<IngressMiddleware, unknown, IngressClientsPort>
    readonly create: (
        input: IngressCreateMiddleware
    ) => Effect.Effect<IngressMiddleware, unknown, IngressClientsPort>
    readonly update: (
        id: string,
        input: IngressUpdateMiddleware
    ) => Effect.Effect<IngressMiddleware, unknown, IngressClientsPort>
    readonly remove: (
        id: string
    ) => Effect.Effect<{ success: boolean }, unknown, IngressClientsPort>
    readonly values: (
        definitionId: string
    ) => Effect.Effect<{ items: IngressValue[] }, unknown, IngressClientsPort>
    readonly upsertValue: (
        definitionId: string,
        input: IngressUpsertValue
    ) => Effect.Effect<IngressValue, unknown, IngressClientsPort>
    readonly deleteValue: (
        definitionId: string,
        valueId: string
    ) => Effect.Effect<{ success: boolean }, unknown, IngressClientsPort>
    readonly preview: (
        input: PreviewInput
    ) => Effect.Effect<IngressPreview, unknown, IngressClientsPort>
    readonly listChains: () => Effect.Effect<
        { items: IngressChain[] },
        unknown,
        IngressClientsPort
    >
    readonly getChain: (
        id: string
    ) => Effect.Effect<IngressChain, unknown, IngressClientsPort>
    readonly createChain: (
        input: IngressCreateChain
    ) => Effect.Effect<IngressChain, unknown, IngressClientsPort>
    readonly updateChain: (
        id: string,
        input: IngressUpdateChain
    ) => Effect.Effect<IngressChain, unknown, IngressClientsPort>
    readonly removeChain: (
        id: string
    ) => Effect.Effect<{ success: boolean }, unknown, IngressClientsPort>
    readonly previewChain: (
        id: string,
        input: {
            envKind: string
            groupId?: string | null | undefined
            serviceId?: string | null | undefined
        }
    ) => Effect.Effect<IngressChainPreview, unknown, IngressClientsPort>
    readonly listRoutes: () => Effect.Effect<
        { items: IngressRoute[] },
        unknown,
        IngressClientsPort
    >
    readonly getRoute: (
        id: string
    ) => Effect.Effect<IngressRoute, unknown, IngressClientsPort>
    readonly createRoute: (
        input: IngressCreateRoute
    ) => Effect.Effect<IngressRoute, unknown, IngressClientsPort>
    readonly updateRoute: (
        id: string,
        input: IngressUpdateRoute
    ) => Effect.Effect<IngressRoute, unknown, IngressClientsPort>
    readonly removeRoute: (
        id: string
    ) => Effect.Effect<{ success: boolean }, unknown, IngressClientsPort>
    readonly compiled: (
        envKind: string
    ) => Effect.Effect<IngressCompiled, unknown, IngressClientsPort>
    readonly publish: (input: {
        envKind: string
        lane?: string
        reason: string
    }) => Effect.Effect<IngressPublishResult, unknown, IngressClientsPort>
    readonly snapshots: (input: {
        envKind?: string
        limit?: number
    }) => Effect.Effect<
        { items: IngressSnapshot[] },
        unknown,
        IngressClientsPort
    >
    readonly rollback: (input: {
        snapshotId: string
        reason: string
    }) => Effect.Effect<IngressPublishResult, unknown, IngressClientsPort>
}

/**
 * The console's middleware configuration, forwarded to the fleet service.
 *
 * The fleet owns every rule: kind validation, scope, config validity, the etag, and the preview
 * computation. The BFF forwards the caller's credentials and never re-implements a decision, so
 * a console call and an internal call cannot disagree about what is allowed.
 */
export class IngressService extends Context.Service<
    IngressService,
    IngressServiceShape
>()('bff/IngressService') {
    static readonly live = class IngressServiceImpl {
        kinds(): ReturnType<IngressServiceShape['kinds']> {
            return Effect.gen(function* () {
                const fleet = yield* fleetClient()
                return yield* fleet.kinds({})
            })
        }

        list(): ReturnType<IngressServiceShape['list']> {
            return Effect.gen(function* () {
                const fleet = yield* fleetClient()
                return yield* fleet.listMiddleware({})
            })
        }

        get(id: string): ReturnType<IngressServiceShape['get']> {
            return Effect.gen(function* () {
                const fleet = yield* fleetClient()
                return yield* fleet.getMiddleware({ params: { id } })
            })
        }

        create(
            input: IngressCreateMiddleware
        ): ReturnType<IngressServiceShape['create']> {
            return Effect.gen(function* () {
                const fleet = yield* fleetClient()
                return yield* fleet.createMiddleware(input)
            })
        }

        update(
            id: string,
            input: IngressUpdateMiddleware
        ): ReturnType<IngressServiceShape['update']> {
            return Effect.gen(function* () {
                const fleet = yield* fleetClient()
                return yield* fleet.updateMiddleware({
                    params: { id },
                    body: input,
                })
            })
        }

        remove(id: string): ReturnType<IngressServiceShape['remove']> {
            return Effect.gen(function* () {
                const fleet = yield* fleetClient()
                return yield* fleet.deleteMiddleware({ params: { id } })
            })
        }

        values(
            definitionId: string
        ): ReturnType<IngressServiceShape['values']> {
            return Effect.gen(function* () {
                const fleet = yield* fleetClient()
                const result = yield* fleet.listValues({
                    params: { id: definitionId },
                })
                return {
                    items: result.items.map((item) => ({
                        ...item,
                        envKind: nullableEnvKindOf(item.envKind),
                    })),
                }
            })
        }

        upsertValue(
            definitionId: string,
            input: IngressUpsertValue
        ): ReturnType<IngressServiceShape['upsertValue']> {
            return Effect.gen(function* () {
                const fleet = yield* fleetClient()
                const result = yield* fleet.upsertValue({
                    params: { id: definitionId },
                    body: input,
                })
                return {
                    ...result,
                    envKind: nullableEnvKindOf(result.envKind),
                }
            })
        }

        deleteValue(
            definitionId: string,
            valueId: string
        ): ReturnType<IngressServiceShape['deleteValue']> {
            return Effect.gen(function* () {
                const fleet = yield* fleetClient()
                return yield* fleet.deleteValue({
                    params: { id: definitionId, valueId },
                })
            })
        }

        preview(
            input: PreviewInput
        ): ReturnType<IngressServiceShape['preview']> {
            return Effect.gen(function* () {
                const fleet = yield* fleetClient()
                return yield* fleet.preview(input)
            })
        }

        listChains(): ReturnType<IngressServiceShape['listChains']> {
            return Effect.gen(function* () {
                const fleet = yield* fleetClient()
                return yield* fleet.chains.list({})
            })
        }

        getChain(id: string): ReturnType<IngressServiceShape['getChain']> {
            return Effect.gen(function* () {
                const fleet = yield* fleetClient()
                return yield* fleet.chains.get({ params: { id } })
            })
        }

        createChain(
            input: IngressCreateChain
        ): ReturnType<IngressServiceShape['createChain']> {
            return Effect.gen(function* () {
                const fleet = yield* fleetClient()
                return yield* fleet.chains.create(input)
            })
        }

        updateChain(
            id: string,
            input: IngressUpdateChain
        ): ReturnType<IngressServiceShape['updateChain']> {
            return Effect.gen(function* () {
                const fleet = yield* fleetClient()
                return yield* fleet.chains.update({
                    params: { id },
                    body: input,
                })
            })
        }

        removeChain(
            id: string
        ): ReturnType<IngressServiceShape['removeChain']> {
            return Effect.gen(function* () {
                const fleet = yield* fleetClient()
                return yield* fleet.chains.remove({ params: { id } })
            })
        }

        previewChain(
            id: string,
            input: {
                envKind: string
                groupId?: string | null | undefined
                serviceId?: string | null | undefined
            }
        ): ReturnType<IngressServiceShape['previewChain']> {
            return Effect.gen(function* () {
                const fleet = yield* fleetClient()
                return yield* fleet.chains.preview({
                    params: { id },
                    body: input,
                })
            })
        }

        listRoutes(): ReturnType<IngressServiceShape['listRoutes']> {
            return Effect.gen(function* () {
                const fleet = yield* fleetClient()
                return yield* fleet.routes.list({})
            })
        }

        getRoute(id: string): ReturnType<IngressServiceShape['getRoute']> {
            return Effect.gen(function* () {
                const fleet = yield* fleetClient()
                return yield* fleet.routes.get({ params: { id } })
            })
        }

        createRoute(
            input: IngressCreateRoute
        ): ReturnType<IngressServiceShape['createRoute']> {
            return Effect.gen(function* () {
                const fleet = yield* fleetClient()
                return yield* fleet.routes.create(input)
            })
        }

        updateRoute(
            id: string,
            input: IngressUpdateRoute
        ): ReturnType<IngressServiceShape['updateRoute']> {
            return Effect.gen(function* () {
                const fleet = yield* fleetClient()
                return yield* fleet.routes.update({
                    params: { id },
                    body: input,
                })
            })
        }

        removeRoute(
            id: string
        ): ReturnType<IngressServiceShape['removeRoute']> {
            return Effect.gen(function* () {
                const fleet = yield* fleetClient()
                return yield* fleet.routes.remove({ params: { id } })
            })
        }

        compiled(envKind: string): ReturnType<IngressServiceShape['compiled']> {
            return Effect.gen(function* () {
                const fleet = yield* fleetClient()
                const result = yield* fleet.compiled({ query: { envKind } })
                return { ...result, envKind: envKindOf(result.envKind) }
            })
        }

        publish(
            input: Parameters<IngressServiceShape['publish']>[0]
        ): ReturnType<IngressServiceShape['publish']> {
            return Effect.gen(function* () {
                const fleet = yield* fleetClient()
                const result = yield* fleet.publish(input)
                return { ...result, envKind: envKindOf(result.envKind) }
            })
        }

        snapshots(
            input: Parameters<IngressServiceShape['snapshots']>[0]
        ): ReturnType<IngressServiceShape['snapshots']> {
            return Effect.gen(function* () {
                const fleet = yield* fleetClient()
                const result = yield* fleet.snapshots({ query: input })
                return {
                    items: result.items.map((item) => ({
                        ...item,
                        envKind: envKindOf(item.envKind),
                    })),
                }
            })
        }

        rollback(
            input: Parameters<IngressServiceShape['rollback']>[0]
        ): ReturnType<IngressServiceShape['rollback']> {
            return Effect.gen(function* () {
                const fleet = yield* fleetClient()
                const result = yield* fleet.rollback(input)
                return { ...result, envKind: envKindOf(result.envKind) }
            })
        }
    }
}
