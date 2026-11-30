import { Controller } from '@nestjs/common'
import { Implement } from '@orpc/nest'

import { bffContract } from '@deployer/bff-contracts'
import { accessDelegated, procedure } from '@deployer/nest-effect'

import { requireAuth } from '@/core/modules/auth/orpc/middlewares'

import { IngressService } from '../services/ingress.service'

/**
 * The console's Ingress section.
 *
 * Access is delegated for every procedure: the fleet service owns `ingress:read` / `ingress:write`
 * and the operator role, and the BFF forwards the caller's credentials. No rule is repeated here,
 * so the console cannot be allowed something the service would refuse.
 */
const DELEGATED =
    'the fleet service decides what the caller may read or change; the BFF forwards the credentials'

@Controller()
export class IngressController {
    @Implement(bffContract.ingress.kinds)
    kinds() {
        return procedure(bffContract.ingress.kinds)
            .use(requireAuth())
            .use(accessDelegated(DELEGATED))
            .effect(function* () {
                const ingress = yield* IngressService
                return yield* ingress.kinds()
            })
    }

    @Implement(bffContract.ingress.list)
    list() {
        return procedure(bffContract.ingress.list)
            .use(requireAuth())
            .use(accessDelegated(DELEGATED))
            .effect(function* () {
                const ingress = yield* IngressService
                return yield* ingress.list()
            })
    }

    @Implement(bffContract.ingress.get)
    get() {
        return procedure(bffContract.ingress.get)
            .use(requireAuth())
            .use(accessDelegated(DELEGATED))
            .effect(function* ({ input }) {
                const ingress = yield* IngressService
                return yield* ingress.get(input.params.id)
            })
    }

    @Implement(bffContract.ingress.create)
    create() {
        return procedure(bffContract.ingress.create)
            .use(requireAuth())
            .use(accessDelegated(DELEGATED))
            .effect(function* ({ input }) {
                const ingress = yield* IngressService
                return yield* ingress.create(input)
            })
    }

    @Implement(bffContract.ingress.update)
    update() {
        return procedure(bffContract.ingress.update)
            .use(requireAuth())
            .use(accessDelegated(DELEGATED))
            .effect(function* ({ input }) {
                const ingress = yield* IngressService
                return yield* ingress.update(input.params.id, input.body)
            })
    }

    @Implement(bffContract.ingress.remove)
    remove() {
        return procedure(bffContract.ingress.remove)
            .use(requireAuth())
            .use(accessDelegated(DELEGATED))
            .effect(function* ({ input }) {
                const ingress = yield* IngressService
                return yield* ingress.remove(input.params.id)
            })
    }

    @Implement(bffContract.ingress.values)
    values() {
        return procedure(bffContract.ingress.values)
            .use(requireAuth())
            .use(accessDelegated(DELEGATED))
            .effect(function* ({ input }) {
                const ingress = yield* IngressService
                return yield* ingress.values(input.params.id)
            })
    }

    @Implement(bffContract.ingress.upsertValue)
    upsertValue() {
        return procedure(bffContract.ingress.upsertValue)
            .use(requireAuth())
            .use(accessDelegated(DELEGATED))
            .effect(function* ({ input }) {
                const ingress = yield* IngressService
                return yield* ingress.upsertValue(
                    input.params.id,
                    input.body
                )
            })
    }

    @Implement(bffContract.ingress.deleteValue)
    deleteValue() {
        return procedure(bffContract.ingress.deleteValue)
            .use(requireAuth())
            .use(accessDelegated(DELEGATED))
            .effect(function* ({ input }) {
                const ingress = yield* IngressService
                return yield* ingress.deleteValue(
                    input.params.id,
                    input.params.valueId
                )
            })
    }

    @Implement(bffContract.ingress.chains.list)
    listChains() {
        return procedure(bffContract.ingress.chains.list)
            .use(requireAuth())
            .use(accessDelegated(DELEGATED))
            .effect(function* () {
                const ingress = yield* IngressService
                return yield* ingress.listChains()
            })
    }

    @Implement(bffContract.ingress.chains.get)
    getChain() {
        return procedure(bffContract.ingress.chains.get)
            .use(requireAuth())
            .use(accessDelegated(DELEGATED))
            .effect(function* ({ input }) {
                const ingress = yield* IngressService
                return yield* ingress.getChain(input.params.id)
            })
    }

    @Implement(bffContract.ingress.chains.create)
    createChain() {
        return procedure(bffContract.ingress.chains.create)
            .use(requireAuth())
            .use(accessDelegated(DELEGATED))
            .effect(function* ({ input }) {
                const ingress = yield* IngressService
                return yield* ingress.createChain(input)
            })
    }

    @Implement(bffContract.ingress.chains.update)
    updateChain() {
        return procedure(bffContract.ingress.chains.update)
            .use(requireAuth())
            .use(accessDelegated(DELEGATED))
            .effect(function* ({ input }) {
                const ingress = yield* IngressService
                return yield* ingress.updateChain(input.params.id, input.body)
            })
    }

    @Implement(bffContract.ingress.chains.remove)
    removeChain() {
        return procedure(bffContract.ingress.chains.remove)
            .use(requireAuth())
            .use(accessDelegated(DELEGATED))
            .effect(function* ({ input }) {
                const ingress = yield* IngressService
                return yield* ingress.removeChain(input.params.id)
            })
    }

    @Implement(bffContract.ingress.chains.preview)
    previewChain() {
        return procedure(bffContract.ingress.chains.preview)
            .use(requireAuth())
            .use(accessDelegated(DELEGATED))
            .effect(function* ({ input }) {
                const ingress = yield* IngressService
                return yield* ingress.previewChain(
                    input.params.id,
                    input.body
                )
            })
    }

    @Implement(bffContract.ingress.routes.list)
    listRoutes() {
        return procedure(bffContract.ingress.routes.list)
            .use(requireAuth())
            .use(accessDelegated(DELEGATED))
            .effect(function* () {
                const ingress = yield* IngressService
                return yield* ingress.listRoutes()
            })
    }

    @Implement(bffContract.ingress.routes.get)
    getRoute() {
        return procedure(bffContract.ingress.routes.get)
            .use(requireAuth())
            .use(accessDelegated(DELEGATED))
            .effect(function* ({ input }) {
                const ingress = yield* IngressService
                return yield* ingress.getRoute(input.params.id)
            })
    }

    @Implement(bffContract.ingress.routes.create)
    createRoute() {
        return procedure(bffContract.ingress.routes.create)
            .use(requireAuth())
            .use(accessDelegated(DELEGATED))
            .effect(function* ({ input }) {
                const ingress = yield* IngressService
                return yield* ingress.createRoute(input)
            })
    }

    @Implement(bffContract.ingress.routes.update)
    updateRoute() {
        return procedure(bffContract.ingress.routes.update)
            .use(requireAuth())
            .use(accessDelegated(DELEGATED))
            .effect(function* ({ input }) {
                const ingress = yield* IngressService
                return yield* ingress.updateRoute(input.params.id, input.body)
            })
    }

    @Implement(bffContract.ingress.routes.remove)
    removeRoute() {
        return procedure(bffContract.ingress.routes.remove)
            .use(requireAuth())
            .use(accessDelegated(DELEGATED))
            .effect(function* ({ input }) {
                const ingress = yield* IngressService
                return yield* ingress.removeRoute(input.params.id)
            })
    }

    @Implement(bffContract.ingress.compiled)
    compiled() {
        return procedure(bffContract.ingress.compiled)
            .use(requireAuth())
            .use(accessDelegated(DELEGATED))
            .effect(function* ({ input }) {
                const ingress = yield* IngressService
                return yield* ingress.compiled(input.query.envKind)
            })
    }

    @Implement(bffContract.ingress.publish)
    publish() {
        return procedure(bffContract.ingress.publish)
            .use(requireAuth())
            .use(accessDelegated(DELEGATED))
            .effect(function* ({ input }) {
                const ingress = yield* IngressService
                return yield* ingress.publish(input)
            })
    }

    @Implement(bffContract.ingress.snapshots)
    snapshots() {
        return procedure(bffContract.ingress.snapshots)
            .use(requireAuth())
            .use(accessDelegated(DELEGATED))
            .effect(function* ({ input }) {
                const ingress = yield* IngressService
                return yield* ingress.snapshots({
                    ...(input.query?.envKind === undefined
                        ? {}
                        : { envKind: input.query.envKind }),
                    ...(input.query?.limit === undefined
                        ? {}
                        : { limit: input.query.limit }),
                })
            })
    }

    @Implement(bffContract.ingress.rollback)
    rollback() {
        return procedure(bffContract.ingress.rollback)
            .use(requireAuth())
            .use(accessDelegated(DELEGATED))
            .effect(function* ({ input }) {
                const ingress = yield* IngressService
                return yield* ingress.rollback(input)
            })
    }

    @Implement(bffContract.ingress.preview)
    preview() {
        return procedure(bffContract.ingress.preview)
            .use(requireAuth())
            .use(accessDelegated(DELEGATED))
            .effect(function* ({ input }) {
                const ingress = yield* IngressService
                return yield* ingress.preview(input)
            })
    }
}
