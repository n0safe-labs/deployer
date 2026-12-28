import { Effect } from 'effect'

import { callIdentityInternal } from '../../platform-audit/repositories/platform-internal.client'
import type {
    NewStatusPageDelivery,
    NewStatusPageIncident,
    NewStatusPageIncidentUpdate,
    NewStatusPageSubscriber,
    StatusPageStoreReads,
} from '../status-page.port'

const subscriberPatchInput = (patch: {
    readonly status: Parameters<
        StatusPageStoreReads['setSubscriberStatus']
    >[1]['status']
    readonly confirmedAt?: Date | null
    readonly unsubscribedAt?: Date | null
}) => ({
    status: patch.status,
    ...(patch.confirmedAt === undefined
        ? {}
        : { confirmedAt: patch.confirmedAt }),
    ...(patch.unsubscribedAt === undefined
        ? {}
        : { unsubscribedAt: patch.unsubscribedAt }),
})

/**
 * The canonical status-page store adapter over identity's peer-only internal
 * contract. Identity owns `status_pages` and its component, incident, update,
 * subscriber and delivery tables.
 */
class StatusPageStoreRepositoryImpl implements StatusPageStoreReads {
    findPublishedBySlug(
        slug: string
    ): ReturnType<StatusPageStoreReads['findPublishedBySlug']> {
        return callIdentityInternal((client) =>
            client.findStatusPageBySlug({ slug })
        )
    }

    findByRootGroupId(
        rootGroupId: string
    ): ReturnType<StatusPageStoreReads['findByRootGroupId']> {
        return callIdentityInternal((client) =>
            client.findStatusPageByRootGroupId({ rootGroupId })
        )
    }

    ensurePageForRoot(
        input: Parameters<StatusPageStoreReads['ensurePageForRoot']>[0]
    ): ReturnType<StatusPageStoreReads['ensurePageForRoot']> {
        return callIdentityInternal((client) =>
            client.ensureStatusPageForRoot({ ...input })
        )
    }

    listOpenIncidents(
        statusPageId: string
    ): ReturnType<StatusPageStoreReads['listOpenIncidents']> {
        return callIdentityInternal((client) =>
            client
                .listOpenStatusPageIncidents({ statusPageId })
                .pipe(Effect.map((result) => result.incidents))
        )
    }

    listIncidents(
        statusPageId: string
    ): ReturnType<StatusPageStoreReads['listIncidents']> {
        return callIdentityInternal((client) =>
            client
                .listStatusPageIncidents({ statusPageId })
                .pipe(Effect.map((result) => result.incidents))
        )
    }

    createIncident(
        input: NewStatusPageIncident
    ): ReturnType<StatusPageStoreReads['createIncident']> {
        return callIdentityInternal((client) =>
            client.createStatusPageIncident({ ...input })
        )
    }

    findIncidentById(
        id: string
    ): ReturnType<StatusPageStoreReads['findIncidentById']> {
        return callIdentityInternal((client) =>
            client.findStatusPageIncidentById({ id })
        )
    }

    findIncidentByKey(
        statusPageId: string,
        incidentKey: string
    ): ReturnType<StatusPageStoreReads['findIncidentByKey']> {
        return callIdentityInternal((client) =>
            client.findStatusPageIncidentByKey({
                statusPageId,
                incidentKey,
            })
        )
    }

    addIncidentUpdate(
        input: NewStatusPageIncidentUpdate
    ): ReturnType<StatusPageStoreReads['addIncidentUpdate']> {
        return callIdentityInternal((client) =>
            client.createStatusPageIncidentUpdate({ ...input })
        )
    }

    listIncidentUpdates(
        statusPageId: string
    ): ReturnType<StatusPageStoreReads['listIncidentUpdates']> {
        return callIdentityInternal((client) =>
            client
                .listStatusPageIncidentUpdates({ statusPageId })
                .pipe(Effect.map((result) => result.updates))
        )
    }

    createSubscriber(
        input: NewStatusPageSubscriber
    ): ReturnType<StatusPageStoreReads['createSubscriber']> {
        return callIdentityInternal((client) =>
            client.createStatusPageSubscriber({ ...input })
        )
    }

    findSubscriberByConfirmHash(
        confirmTokenHash: string
    ): ReturnType<StatusPageStoreReads['findSubscriberByConfirmHash']> {
        return callIdentityInternal((client) =>
            client.findStatusPageSubscriberByConfirmHash({
                confirmTokenHash,
            })
        )
    }

    findSubscriberByUnsubscribeHash(
        unsubscribeTokenHash: string
    ): ReturnType<StatusPageStoreReads['findSubscriberByUnsubscribeHash']> {
        return callIdentityInternal((client) =>
            client.findStatusPageSubscriberByUnsubscribeHash({
                unsubscribeTokenHash,
            })
        )
    }

    setSubscriberStatus(
        id: string,
        patch: Parameters<StatusPageStoreReads['setSubscriberStatus']>[1]
    ): ReturnType<StatusPageStoreReads['setSubscriberStatus']> {
        return callIdentityInternal((client) =>
            client.updateStatusPageSubscriberStatus({
                id,
                patch: subscriberPatchInput(patch),
            })
        )
    }

    listConfirmedSubscribers(
        statusPageId: string
    ): ReturnType<StatusPageStoreReads['listConfirmedSubscribers']> {
        return callIdentityInternal((client) =>
            client
                .listConfirmedStatusPageSubscribers({ statusPageId })
                .pipe(Effect.map((result) => result.subscribers))
        )
    }

    recordDelivery(
        input: NewStatusPageDelivery
    ): ReturnType<StatusPageStoreReads['recordDelivery']> {
        return callIdentityInternal((client) =>
            client.recordStatusPageDelivery({ ...input })
        )
    }

    countDeliveries(
        subscriberId: string,
        incidentUpdateId: string | null
    ): ReturnType<StatusPageStoreReads['countDeliveries']> {
        return callIdentityInternal((client) =>
            client
                .countStatusPageDeliveries({
                    subscriberId,
                    incidentUpdateId,
                })
                .pipe(Effect.map((result) => result.count))
        )
    }
}

export class StatusPageStoreRepository {
    static readonly live = StatusPageStoreRepositoryImpl
}
