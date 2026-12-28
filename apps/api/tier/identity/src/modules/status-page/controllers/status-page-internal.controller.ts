import { Controller } from '@nestjs/common'
import { Implement } from '@orpc/nest'

import { identityInternalContract } from '@deployer/identity-contracts'
import { accessDelegated, procedure } from '@deployer/nest-effect'
import { requireSystemActor } from '@deployer/shared/core/modules/auth/orpc/middlewares/middlewares'

import { StatusPageRepository } from '../repositories/status-page.repository'

const DELEGATED_REASON =
    'identity owns status_pages, status_page_components, status_page_incidents, status_page_incident_updates, status_page_subscribers and status_page_deliveries; the BFF verified its caller and delegates these status-page reads and writes'

@Controller()
export class StatusPageInternalController {
    @Implement(identityInternalContract.findStatusPageBySlug)
    findStatusPageBySlug() {
        return procedure(identityInternalContract.findStatusPageBySlug)
            .use(requireSystemActor('identity'))
            .use(accessDelegated(DELEGATED_REASON))
            .effect(function* ({ input }) {
                const repository = yield* StatusPageRepository
                return yield* repository.findPublishedBySlug(input.slug)
            })
    }

    @Implement(identityInternalContract.findStatusPageByRootGroupId)
    findStatusPageByRootGroupId() {
        return procedure(identityInternalContract.findStatusPageByRootGroupId)
            .use(requireSystemActor('identity'))
            .use(accessDelegated(DELEGATED_REASON))
            .effect(function* ({ input }) {
                const repository = yield* StatusPageRepository
                return yield* repository.findByRootGroupId(input.rootGroupId)
            })
    }

    @Implement(identityInternalContract.ensureStatusPageForRoot)
    ensureStatusPageForRoot() {
        return procedure(identityInternalContract.ensureStatusPageForRoot)
            .use(requireSystemActor('identity'))
            .use(accessDelegated(DELEGATED_REASON))
            .effect(function* ({ input }) {
                const repository = yield* StatusPageRepository
                return yield* repository.ensurePageForRoot(input)
            })
    }

    @Implement(identityInternalContract.listOpenStatusPageIncidents)
    listOpenStatusPageIncidents() {
        return procedure(identityInternalContract.listOpenStatusPageIncidents)
            .use(requireSystemActor('identity'))
            .use(accessDelegated(DELEGATED_REASON))
            .effect(function* ({ input }) {
                const repository = yield* StatusPageRepository
                return {
                    incidents: yield* repository.listOpenIncidents(
                        input.statusPageId
                    ),
                }
            })
    }

    @Implement(identityInternalContract.listStatusPageIncidents)
    listStatusPageIncidents() {
        return procedure(identityInternalContract.listStatusPageIncidents)
            .use(requireSystemActor('identity'))
            .use(accessDelegated(DELEGATED_REASON))
            .effect(function* ({ input }) {
                const repository = yield* StatusPageRepository
                return {
                    incidents: yield* repository.listIncidents(
                        input.statusPageId
                    ),
                }
            })
    }

    @Implement(identityInternalContract.createStatusPageIncident)
    createStatusPageIncident() {
        return procedure(identityInternalContract.createStatusPageIncident)
            .use(requireSystemActor('identity'))
            .use(accessDelegated(DELEGATED_REASON))
            .effect(function* ({ input }) {
                const repository = yield* StatusPageRepository
                return yield* repository.createIncident(input)
            })
    }

    @Implement(identityInternalContract.findStatusPageIncidentById)
    findStatusPageIncidentById() {
        return procedure(identityInternalContract.findStatusPageIncidentById)
            .use(requireSystemActor('identity'))
            .use(accessDelegated(DELEGATED_REASON))
            .effect(function* ({ input }) {
                const repository = yield* StatusPageRepository
                return yield* repository.findIncidentById(input.id)
            })
    }

    @Implement(identityInternalContract.findStatusPageIncidentByKey)
    findStatusPageIncidentByKey() {
        return procedure(identityInternalContract.findStatusPageIncidentByKey)
            .use(requireSystemActor('identity'))
            .use(accessDelegated(DELEGATED_REASON))
            .effect(function* ({ input }) {
                const repository = yield* StatusPageRepository
                return yield* repository.findIncidentByKey(
                    input.statusPageId,
                    input.incidentKey
                )
            })
    }

    @Implement(identityInternalContract.createStatusPageIncidentUpdate)
    createStatusPageIncidentUpdate() {
        return procedure(
            identityInternalContract.createStatusPageIncidentUpdate
        )
            .use(requireSystemActor('identity'))
            .use(accessDelegated(DELEGATED_REASON))
            .effect(function* ({ input }) {
                const repository = yield* StatusPageRepository
                return yield* repository.addIncidentUpdate(input)
            })
    }

    @Implement(identityInternalContract.listStatusPageIncidentUpdates)
    listStatusPageIncidentUpdates() {
        return procedure(identityInternalContract.listStatusPageIncidentUpdates)
            .use(requireSystemActor('identity'))
            .use(accessDelegated(DELEGATED_REASON))
            .effect(function* ({ input }) {
                const repository = yield* StatusPageRepository
                return {
                    updates: yield* repository.listIncidentUpdates(
                        input.statusPageId
                    ),
                }
            })
    }

    @Implement(identityInternalContract.createStatusPageSubscriber)
    createStatusPageSubscriber() {
        return procedure(identityInternalContract.createStatusPageSubscriber)
            .use(requireSystemActor('identity'))
            .use(accessDelegated(DELEGATED_REASON))
            .effect(function* ({ input }) {
                const repository = yield* StatusPageRepository
                return yield* repository.createSubscriber(input)
            })
    }

    @Implement(identityInternalContract.findStatusPageSubscriberByConfirmHash)
    findStatusPageSubscriberByConfirmHash() {
        return procedure(
            identityInternalContract.findStatusPageSubscriberByConfirmHash
        )
            .use(requireSystemActor('identity'))
            .use(accessDelegated(DELEGATED_REASON))
            .effect(function* ({ input }) {
                const repository = yield* StatusPageRepository
                return yield* repository.findSubscriberByConfirmHash(
                    input.confirmTokenHash
                )
            })
    }

    @Implement(
        identityInternalContract.findStatusPageSubscriberByUnsubscribeHash
    )
    findStatusPageSubscriberByUnsubscribeHash() {
        return procedure(
            identityInternalContract.findStatusPageSubscriberByUnsubscribeHash
        )
            .use(requireSystemActor('identity'))
            .use(accessDelegated(DELEGATED_REASON))
            .effect(function* ({ input }) {
                const repository = yield* StatusPageRepository
                return yield* repository.findSubscriberByUnsubscribeHash(
                    input.unsubscribeTokenHash
                )
            })
    }

    @Implement(identityInternalContract.updateStatusPageSubscriberStatus)
    updateStatusPageSubscriberStatus() {
        return procedure(
            identityInternalContract.updateStatusPageSubscriberStatus
        )
            .use(requireSystemActor('identity'))
            .use(accessDelegated(DELEGATED_REASON))
            .effect(function* ({ input }) {
                const repository = yield* StatusPageRepository
                return yield* repository.setSubscriberStatus(
                    input.id,
                    input.patch
                )
            })
    }

    @Implement(identityInternalContract.listConfirmedStatusPageSubscribers)
    listConfirmedStatusPageSubscribers() {
        return procedure(
            identityInternalContract.listConfirmedStatusPageSubscribers
        )
            .use(requireSystemActor('identity'))
            .use(accessDelegated(DELEGATED_REASON))
            .effect(function* ({ input }) {
                const repository = yield* StatusPageRepository
                return {
                    subscribers: yield* repository.listConfirmedSubscribers(
                        input.statusPageId
                    ),
                }
            })
    }

    @Implement(identityInternalContract.recordStatusPageDelivery)
    recordStatusPageDelivery() {
        return procedure(identityInternalContract.recordStatusPageDelivery)
            .use(requireSystemActor('identity'))
            .use(accessDelegated(DELEGATED_REASON))
            .effect(function* ({ input }) {
                const repository = yield* StatusPageRepository
                return yield* repository.recordDelivery(input)
            })
    }

    @Implement(identityInternalContract.countStatusPageDeliveries)
    countStatusPageDeliveries() {
        return procedure(identityInternalContract.countStatusPageDeliveries)
            .use(requireSystemActor('identity'))
            .use(accessDelegated(DELEGATED_REASON))
            .effect(function* ({ input }) {
                const repository = yield* StatusPageRepository
                return {
                    count: yield* repository.countDeliveries(
                        input.subscriberId,
                        input.incidentUpdateId
                    ),
                }
            })
    }
}
