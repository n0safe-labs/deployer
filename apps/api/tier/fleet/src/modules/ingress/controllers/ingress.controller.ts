import { Controller } from '@nestjs/common'
import { Implement } from '@orpc/nest'

import { ingressContract } from '@deployer/fleet-contracts'
import { accessRequired, procedure } from '@deployer/nest-effect'
import {
    requireAuth,
    requirePlatformRole,
} from '@deployer/shared/core/modules/auth/orpc/middlewares'

import { Ingress } from '@/core/access/fleet.resources'

import { IngressService } from '../services/ingress.service'

/** Middleware config reaches every request: changing it is an operational act. */
const INGRESS_OPERATOR_ROLES = ['superAdmin', 'admin', 'operator']

/**
 * Ingress middleware configuration.
 *
 * Reads need `ingress:read`; every write needs `ingress:write` AND an operator role. The service
 * owns the rules (kind, scope, config validity, etag), so this controller stays transport.
 */
@Controller()
export class IngressController {
    @Implement(ingressContract.kinds)
    kinds() {
        return procedure(ingressContract.kinds)
            .use(requireAuth())
            .use(accessRequired(Ingress.can('read')))
            .effect(function* () {
                const ingress = yield* IngressService
                return { kinds: ingress.listKinds() }
            })
    }

    @Implement(ingressContract.listMiddleware)
    listMiddleware() {
        return procedure(ingressContract.listMiddleware)
            .use(requireAuth())
            .use(accessRequired(Ingress.can('read')))
            .effect(function* () {
                const ingress = yield* IngressService
                return { items: [...(yield* ingress.listDefinitions())] }
            })
    }

    @Implement(ingressContract.getMiddleware)
    getMiddleware() {
        return procedure(ingressContract.getMiddleware)
            .use(requireAuth())
            .use(accessRequired(Ingress.can('read')))
            .effect(function* ({ input }) {
                const ingress = yield* IngressService
                return yield* ingress.getDefinition(input.params.id)
            })
    }

    @Implement(ingressContract.createMiddleware)
    createMiddleware() {
        return procedure(ingressContract.createMiddleware)
            .use(requireAuth())
            .use(accessRequired(Ingress.can('write')))
            .use(requirePlatformRole(INGRESS_OPERATOR_ROLES))
            .effect(function* ({ input }) {
                const ingress = yield* IngressService
                return yield* ingress.createDefinition(input)
            })
    }

    @Implement(ingressContract.updateMiddleware)
    updateMiddleware() {
        return procedure(ingressContract.updateMiddleware)
            .use(requireAuth())
            .use(accessRequired(Ingress.can('write')))
            .use(requirePlatformRole(INGRESS_OPERATOR_ROLES))
            .effect(function* ({ input }) {
                const ingress = yield* IngressService
                return yield* ingress.updateDefinition(
                    input.params.id,
                    input.body
                )
            })
    }

    @Implement(ingressContract.deleteMiddleware)
    deleteMiddleware() {
        return procedure(ingressContract.deleteMiddleware)
            .use(requireAuth())
            .use(accessRequired(Ingress.can('write')))
            .use(requirePlatformRole(INGRESS_OPERATOR_ROLES))
            .effect(function* ({ input }) {
                const ingress = yield* IngressService
                return yield* ingress.deleteDefinition(input.params.id)
            })
    }

    @Implement(ingressContract.listValues)
    listValues() {
        return procedure(ingressContract.listValues)
            .use(requireAuth())
            .use(accessRequired(Ingress.can('read')))
            .effect(function* ({ input }) {
                const ingress = yield* IngressService
                return {
                    items: [...(yield* ingress.listValues(input.params.id))],
                }
            })
    }

    @Implement(ingressContract.upsertValue)
    upsertValue() {
        return procedure(ingressContract.upsertValue)
            .use(requireAuth())
            .use(accessRequired(Ingress.can('write')))
            .use(requirePlatformRole(INGRESS_OPERATOR_ROLES))
            .effect(function* ({ input }) {
                const ingress = yield* IngressService
                return yield* ingress.upsertValue(
                    input.params.id,
                    input.body
                )
            })
    }

    @Implement(ingressContract.deleteValue)
    deleteValue() {
        return procedure(ingressContract.deleteValue)
            .use(requireAuth())
            .use(accessRequired(Ingress.can('write')))
            .use(requirePlatformRole(INGRESS_OPERATOR_ROLES))
            .effect(function* ({ input }) {
                const ingress = yield* IngressService
                return yield* ingress.deleteValue(
                    input.params.id,
                    input.params.valueId
                )
            })
    }

    @Implement(ingressContract.chains.list)
    listChains() {
        return procedure(ingressContract.chains.list)
            .use(requireAuth())
            .use(accessRequired(Ingress.can('read')))
            .effect(function* () {
                const ingress = yield* IngressService
                return { items: [...(yield* ingress.listChains())] }
            })
    }

    @Implement(ingressContract.chains.get)
    getChain() {
        return procedure(ingressContract.chains.get)
            .use(requireAuth())
            .use(accessRequired(Ingress.can('read')))
            .effect(function* ({ input }) {
                const ingress = yield* IngressService
                return yield* ingress.getChain(input.params.id)
            })
    }

    @Implement(ingressContract.chains.create)
    createChain() {
        return procedure(ingressContract.chains.create)
            .use(requireAuth())
            .use(accessRequired(Ingress.can('write')))
            .use(requirePlatformRole(INGRESS_OPERATOR_ROLES))
            .effect(function* ({ input }) {
                const ingress = yield* IngressService
                return yield* ingress.createChain(input)
            })
    }

    @Implement(ingressContract.chains.update)
    updateChain() {
        return procedure(ingressContract.chains.update)
            .use(requireAuth())
            .use(accessRequired(Ingress.can('write')))
            .use(requirePlatformRole(INGRESS_OPERATOR_ROLES))
            .effect(function* ({ input }) {
                const ingress = yield* IngressService
                return yield* ingress.updateChain(input.params.id, input.body)
            })
    }

    @Implement(ingressContract.chains.remove)
    deleteChain() {
        return procedure(ingressContract.chains.remove)
            .use(requireAuth())
            .use(accessRequired(Ingress.can('write')))
            .use(requirePlatformRole(INGRESS_OPERATOR_ROLES))
            .effect(function* ({ input }) {
                const ingress = yield* IngressService
                return yield* ingress.deleteChain(input.params.id)
            })
    }

    @Implement(ingressContract.chains.preview)
    previewChain() {
        return procedure(ingressContract.chains.preview)
            .use(requireAuth())
            .use(accessRequired(Ingress.can('read')))
            .effect(function* ({ input }) {
                const ingress = yield* IngressService
                const preview = yield* ingress.previewChain(
                    input.params.id,
                    input.body
                )
                return {
                    items: preview.items.map((item) => ({
                        ...item,
                        issues: item.issues.map((issue) => ({ ...issue })),
                    })),
                    issues: preview.issues.map((issue) => ({ ...issue })),
                }
            })
    }

    @Implement(ingressContract.routes.list)
    listRoutes() {
        return procedure(ingressContract.routes.list)
            .use(requireAuth())
            .use(accessRequired(Ingress.can('read')))
            .effect(function* () {
                const ingress = yield* IngressService
                return { items: [...(yield* ingress.listRoutes())] }
            })
    }

    @Implement(ingressContract.routes.get)
    getRoute() {
        return procedure(ingressContract.routes.get)
            .use(requireAuth())
            .use(accessRequired(Ingress.can('read')))
            .effect(function* ({ input }) {
                const ingress = yield* IngressService
                return yield* ingress.getRoute(input.params.id)
            })
    }

    @Implement(ingressContract.routes.create)
    createRoute() {
        return procedure(ingressContract.routes.create)
            .use(requireAuth())
            .use(accessRequired(Ingress.can('write')))
            .use(requirePlatformRole(INGRESS_OPERATOR_ROLES))
            .effect(function* ({ input }) {
                const ingress = yield* IngressService
                return yield* ingress.createRoute(input)
            })
    }

    @Implement(ingressContract.routes.update)
    updateRoute() {
        return procedure(ingressContract.routes.update)
            .use(requireAuth())
            .use(accessRequired(Ingress.can('write')))
            .use(requirePlatformRole(INGRESS_OPERATOR_ROLES))
            .effect(function* ({ input }) {
                const ingress = yield* IngressService
                return yield* ingress.updateRoute(input.params.id, input.body)
            })
    }

    @Implement(ingressContract.routes.remove)
    deleteRoute() {
        return procedure(ingressContract.routes.remove)
            .use(requireAuth())
            .use(accessRequired(Ingress.can('write')))
            .use(requirePlatformRole(INGRESS_OPERATOR_ROLES))
            .effect(function* ({ input }) {
                const ingress = yield* IngressService
                return yield* ingress.deleteRoute(input.params.id)
            })
    }

    @Implement(ingressContract.compiled)
    compiled() {
        return procedure(ingressContract.compiled)
            .use(requireAuth())
            .use(accessRequired(Ingress.can('read')))
            .effect(function* ({ input }) {
                const ingress = yield* IngressService
                return yield* ingress.compiled(input.query.envKind)
            })
    }

    @Implement(ingressContract.publish)
    publish() {
        return procedure(ingressContract.publish)
            .use(requireAuth())
            .use(accessRequired(Ingress.can('write')))
            .use(requirePlatformRole(INGRESS_OPERATOR_ROLES))
            .effect(function* ({ input }) {
                const ingress = yield* IngressService
                return yield* ingress.publish(input)
            })
    }

    @Implement(ingressContract.snapshots)
    snapshots() {
        return procedure(ingressContract.snapshots)
            .use(requireAuth())
            .use(accessRequired(Ingress.can('read')))
            .effect(function* ({ input }) {
                const ingress = yield* IngressService
                return {
                    items: [
                        ...(yield* ingress.snapshots({
                            ...(input.query?.envKind === undefined
                                ? {}
                                : { envKind: input.query.envKind }),
                            ...(input.query?.limit === undefined
                                ? {}
                                : { limit: input.query.limit }),
                        })),
                    ],
                }
            })
    }

    @Implement(ingressContract.rollback)
    rollback() {
        return procedure(ingressContract.rollback)
            .use(requireAuth())
            .use(accessRequired(Ingress.can('write')))
            .use(requirePlatformRole(INGRESS_OPERATOR_ROLES))
            .effect(function* ({ input }) {
                const ingress = yield* IngressService
                return yield* ingress.rollback(input)
            })
    }

    @Implement(ingressContract.preview)
    preview() {
        return procedure(ingressContract.preview)
            .use(requireAuth())
            .use(accessRequired(Ingress.can('read')))
            .effect(function* ({ input }) {
                const ingress = yield* IngressService
                const preview = yield* ingress.preview(input)
                return {
                    items: preview.items.map((item) => ({
                        ...item,
                        enforced: [...item.enforced],
                        suppressed: item.suppressed.map((entry) => ({
                            ...entry,
                        })),
                        issues: item.issues.map((issue) => ({ ...issue })),
                    })),
                    issues: preview.issues.map((issue) => ({ ...issue })),
                }
            })
    }
}
