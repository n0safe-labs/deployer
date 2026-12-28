import { Controller } from '@nestjs/common'
import { Implement } from '@orpc/nest'

import { identityInternalContract } from '@deployer/identity-contracts'
import { accessDelegated, procedure } from '@deployer/nest-effect'
import { requireSystemActor } from '@deployer/shared/core/modules/auth/orpc/middlewares/middlewares'

import { NotificationRouteRepository } from '../repositories/notification-route.repository'

const DELEGATED_REASON =
    'identity owns notification_routes, notification_route_alert_rules, notification_route_acks and notification_route_digests; the BFF verified its caller and delegates these reads and writes'

@Controller()
export class NotificationRouteInternalController {
    @Implement(identityInternalContract.listNotificationRoutes)
    listNotificationRoutes() {
        return procedure(identityInternalContract.listNotificationRoutes)
            .use(requireSystemActor('identity'))
            .use(accessDelegated(DELEGATED_REASON))
            .effect(function* () {
                const repository = yield* NotificationRouteRepository
                return { routes: yield* repository.listRoutes() }
            })
    }
    @Implement(identityInternalContract.findNotificationRoute)
    findNotificationRoute() {
        return procedure(identityInternalContract.findNotificationRoute)
            .use(requireSystemActor('identity'))
            .use(accessDelegated(DELEGATED_REASON))
            .effect(function* ({ input }) {
                const repository = yield* NotificationRouteRepository
                return yield* repository.findRoute(input.id)
            })
    }
    @Implement(identityInternalContract.createNotificationRoute)
    createNotificationRoute() {
        return procedure(identityInternalContract.createNotificationRoute)
            .use(requireSystemActor('identity'))
            .use(accessDelegated(DELEGATED_REASON))
            .effect(function* ({ input }) {
                const repository = yield* NotificationRouteRepository
                return yield* repository.createRoute(input)
            })
    }
    @Implement(identityInternalContract.updateNotificationRoute)
    updateNotificationRoute() {
        return procedure(identityInternalContract.updateNotificationRoute)
            .use(requireSystemActor('identity'))
            .use(accessDelegated(DELEGATED_REASON))
            .effect(function* ({ input }) {
                const repository = yield* NotificationRouteRepository
                return yield* repository.updateRoute(input.id, input.patch)
            })
    }
    @Implement(identityInternalContract.deleteNotificationRoute)
    deleteNotificationRoute() {
        return procedure(identityInternalContract.deleteNotificationRoute)
            .use(requireSystemActor('identity'))
            .use(accessDelegated(DELEGATED_REASON))
            .effect(function* ({ input }) {
                const repository = yield* NotificationRouteRepository
                return { deleted: yield* repository.deleteRoute(input.id) }
            })
    }
    @Implement(identityInternalContract.listNotificationRouteAlertRules)
    listNotificationRouteAlertRules() {
        return procedure(
            identityInternalContract.listNotificationRouteAlertRules
        )
            .use(requireSystemActor('identity'))
            .use(accessDelegated(DELEGATED_REASON))
            .effect(function* ({ input }) {
                const repository = yield* NotificationRouteRepository
                return {
                    rules: yield* repository.listRouteAlertRules(input.routeId),
                }
            })
    }
    @Implement(identityInternalContract.replaceNotificationRouteAlertRules)
    replaceNotificationRouteAlertRules() {
        return procedure(
            identityInternalContract.replaceNotificationRouteAlertRules
        )
            .use(requireSystemActor('identity'))
            .use(accessDelegated(DELEGATED_REASON))
            .effect(function* ({ input }) {
                const repository = yield* NotificationRouteRepository
                yield* repository.replaceRouteAlertRules(
                    input.routeId,
                    input.links
                )
                return { ok: true as const }
            })
    }
    @Implement(identityInternalContract.setNotificationRouteEscalationBinding)
    setNotificationRouteEscalationBinding() {
        return procedure(
            identityInternalContract.setNotificationRouteEscalationBinding
        )
            .use(requireSystemActor('identity'))
            .use(accessDelegated(DELEGATED_REASON))
            .effect(function* ({ input }) {
                const repository = yield* NotificationRouteRepository
                yield* repository.setEscalationBinding(
                    input.ruleId,
                    input.escalationPolicyId,
                    input.at
                )
                return { ok: true as const }
            })
    }
    @Implement(
        identityInternalContract.deleteNotificationRouteEscalationBindings
    )
    deleteNotificationRouteEscalationBindings() {
        return procedure(
            identityInternalContract.deleteNotificationRouteEscalationBindings
        )
            .use(requireSystemActor('identity'))
            .use(accessDelegated(DELEGATED_REASON))
            .effect(function* ({ input }) {
                const repository = yield* NotificationRouteRepository
                yield* repository.deleteEscalationBindingsForRules(
                    input.ruleIds
                )
                return { ok: true as const }
            })
    }
    @Implement(identityInternalContract.listAlertRuleEscalationBindings)
    listAlertRuleEscalationBindings() {
        return procedure(
            identityInternalContract.listAlertRuleEscalationBindings
        )
            .use(requireSystemActor('identity'))
            .use(accessDelegated(DELEGATED_REASON))
            .effect(function* () {
                const repository = yield* NotificationRouteRepository
                return { bindings: yield* repository.listEscalationBindings() }
            })
    }
    @Implement(identityInternalContract.setAlertRuleEscalationBinding)
    setAlertRuleEscalationBinding() {
        return procedure(identityInternalContract.setAlertRuleEscalationBinding)
            .use(requireSystemActor('identity'))
            .use(accessDelegated(DELEGATED_REASON))
            .effect(function* ({ input }) {
                const repository = yield* NotificationRouteRepository
                if (input.escalationPolicyId === null) {
                    yield* repository.deleteEscalationBindingsForRules([
                        input.ruleId,
                    ])
                } else {
                    yield* repository.setEscalationBinding(
                        input.ruleId,
                        input.escalationPolicyId,
                        new Date()
                    )
                }
                return { ok: true as const }
            })
    }
    @Implement(identityInternalContract.createNotificationRouteAck)
    createNotificationRouteAck() {
        return procedure(identityInternalContract.createNotificationRouteAck)
            .use(requireSystemActor('identity'))
            .use(accessDelegated(DELEGATED_REASON))
            .effect(function* ({ input }) {
                const repository = yield* NotificationRouteRepository
                return yield* repository.createAck(input)
            })
    }
    @Implement(identityInternalContract.listPendingNotificationRouteAcks)
    listPendingNotificationRouteAcks() {
        return procedure(
            identityInternalContract.listPendingNotificationRouteAcks
        )
            .use(requireSystemActor('identity'))
            .use(accessDelegated(DELEGATED_REASON))
            .effect(function* ({ input }) {
                const repository = yield* NotificationRouteRepository
                return { acks: yield* repository.listPendingAcks(input.limit) }
            })
    }
    @Implement(identityInternalContract.findNotificationRouteAck)
    findNotificationRouteAck() {
        return procedure(identityInternalContract.findNotificationRouteAck)
            .use(requireSystemActor('identity'))
            .use(accessDelegated(DELEGATED_REASON))
            .effect(function* ({ input }) {
                const repository = yield* NotificationRouteRepository
                return yield* repository.findAck(input.id)
            })
    }
    @Implement(identityInternalContract.acknowledgeNotificationRouteAck)
    acknowledgeNotificationRouteAck() {
        return procedure(
            identityInternalContract.acknowledgeNotificationRouteAck
        )
            .use(requireSystemActor('identity'))
            .use(accessDelegated(DELEGATED_REASON))
            .effect(function* ({ input }) {
                const repository = yield* NotificationRouteRepository
                return yield* repository.acknowledgeAck(
                    input.id,
                    input.acknowledgedBy,
                    input.at
                )
            })
    }
    @Implement(identityInternalContract.cancelPendingNotificationRouteAcks)
    cancelPendingNotificationRouteAcks() {
        return procedure(
            identityInternalContract.cancelPendingNotificationRouteAcks
        )
            .use(requireSystemActor('identity'))
            .use(accessDelegated(DELEGATED_REASON))
            .effect(function* ({ input }) {
                const repository = yield* NotificationRouteRepository
                return {
                    cancelled: yield* repository.cancelPendingAcksForResource(
                        input.resourceKey,
                        input.at
                    ),
                }
            })
    }
    @Implement(identityInternalContract.createNotificationRouteDigest)
    createNotificationRouteDigest() {
        return procedure(identityInternalContract.createNotificationRouteDigest)
            .use(requireSystemActor('identity'))
            .use(accessDelegated(DELEGATED_REASON))
            .effect(function* ({ input }) {
                const repository = yield* NotificationRouteRepository
                return yield* repository.createDigest(input)
            })
    }
    @Implement(identityInternalContract.listNotificationRouteDigests)
    listNotificationRouteDigests() {
        return procedure(identityInternalContract.listNotificationRouteDigests)
            .use(requireSystemActor('identity'))
            .use(accessDelegated(DELEGATED_REASON))
            .effect(function* ({ input }) {
                const repository = yield* NotificationRouteRepository
                return { digests: yield* repository.listDigests(input.limit) }
            })
    }
    @Implement(identityInternalContract.listDueNotificationRouteDigests)
    listDueNotificationRouteDigests() {
        return procedure(
            identityInternalContract.listDueNotificationRouteDigests
        )
            .use(requireSystemActor('identity'))
            .use(accessDelegated(DELEGATED_REASON))
            .effect(function* ({ input }) {
                const repository = yield* NotificationRouteRepository
                return {
                    digests: yield* repository.listDueDigests(
                        input.routeId,
                        input.at,
                        input.limit
                    ),
                }
            })
    }
    @Implement(identityInternalContract.markNotificationRouteDigestFlushed)
    markNotificationRouteDigestFlushed() {
        return procedure(
            identityInternalContract.markNotificationRouteDigestFlushed
        )
            .use(requireSystemActor('identity'))
            .use(accessDelegated(DELEGATED_REASON))
            .effect(function* ({ input }) {
                const repository = yield* NotificationRouteRepository
                yield* repository.markDigestFlushed(input.id, input.at)
                return { ok: true as const }
            })
    }
    @Implement(identityInternalContract.markNotificationRouteDigestFailed)
    markNotificationRouteDigestFailed() {
        return procedure(
            identityInternalContract.markNotificationRouteDigestFailed
        )
            .use(requireSystemActor('identity'))
            .use(accessDelegated(DELEGATED_REASON))
            .effect(function* ({ input }) {
                const repository = yield* NotificationRouteRepository
                yield* repository.markDigestFailed(input.id, input.reason)
                return { ok: true as const }
            })
    }
    @Implement(
        identityInternalContract.markNotificationRouteDigestNotConfigured
    )
    markNotificationRouteDigestNotConfigured() {
        return procedure(
            identityInternalContract.markNotificationRouteDigestNotConfigured
        )
            .use(requireSystemActor('identity'))
            .use(accessDelegated(DELEGATED_REASON))
            .effect(function* ({ input }) {
                const repository = yield* NotificationRouteRepository
                yield* repository.markDigestNotConfigured(
                    input.id,
                    input.reason
                )
                return { ok: true as const }
            })
    }
    @Implement(identityInternalContract.markNotificationRouteDigestSuppressed)
    markNotificationRouteDigestSuppressed() {
        return procedure(
            identityInternalContract.markNotificationRouteDigestSuppressed
        )
            .use(requireSystemActor('identity'))
            .use(accessDelegated(DELEGATED_REASON))
            .effect(function* ({ input }) {
                const repository = yield* NotificationRouteRepository
                yield* repository.markDigestSuppressed(input.id, input.reason)
                return { ok: true as const }
            })
    }
}
