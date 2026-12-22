import { Context, Effect } from 'effect'

import type { StatusPageSubscriberAdminAction } from '@deployer/schema/global/platform/status-page-admin'
import type {
    DatabasePort,
    StorageFailure,
} from '@deployer/shared/core/modules/database/storage'

import type { StatusPageSubscriberStatus } from './status-page.port'

export type StatusPageAdminChannel = 'email' | 'webhook'

/**
 * The status-page administration store.
 *
 * These records deliberately omit `confirm_token_hash` and
 * `unsubscribe_token_hash`: the admin surface never needs them, and the
 * repository's selected columns exclude them by construction.
 */
export type StatusPageAdminPageRecord = {
    readonly id: string
    readonly organizationId: string
    readonly rootGroupId: string
    readonly slug: string
    readonly title: string
}

export type StatusPageAdminSubscriberRecord = {
    readonly id: string
    readonly statusPageId: string
    readonly channel: StatusPageAdminChannel
    readonly address: string
    readonly status: StatusPageSubscriberStatus
    readonly confirmExpiresAt: Date
    readonly confirmedAt: Date | null
    readonly unsubscribedAt: Date | null
    readonly createdAt: Date
    readonly updatedAt: Date
}

export type StatusPageAdminSuppressionRecord = {
    readonly id: string
    readonly statusPageId: string
    readonly channel: StatusPageAdminChannel
    readonly addressHash: string
    readonly addressHint: string
    readonly reason: string
    readonly createdBy: string | null
    readonly createdAt: Date
    readonly updatedAt: Date
}

export type StatusPageAdminDeliveryRecord = {
    readonly id: string
    readonly subscriberId: string
    readonly incidentUpdateId: string | null
    readonly attempt: number
    readonly responseStatus: number | null
    readonly error: string | null
    readonly deliveredAt: Date | null
    readonly createdAt: Date
}

export type StatusPageAdminEventRecord = {
    readonly id: string
    readonly statusPageId: string
    readonly subscriberId: string | null
    readonly action: StatusPageSubscriberAdminAction
    readonly actorUserId: string
    readonly detail: Record<string, unknown>
    readonly createdAt: Date
}

export type StatusPageAdminSubscriberListInput = {
    readonly pageId: string
    readonly status?: StatusPageSubscriberStatus
    readonly channel?: StatusPageAdminChannel
    readonly queryText?: string
    readonly limit: number
    readonly offset: number
}

export type StatusPageAdminSubscriberPatch = {
    readonly pageId: string
    readonly subscriberId: string
    readonly status: StatusPageSubscriberStatus
    readonly confirmedAt?: Date | null
    readonly unsubscribedAt?: Date | null
    readonly confirmTokenHash?: string
    readonly confirmExpiresAt?: Date
}

export type StatusPageAdminStoreReads = {
    readonly findPageByRootGroupId: (
        rootGroupId: string
    ) => Effect.Effect<
        StatusPageAdminPageRecord | null,
        StorageFailure,
        DatabasePort
    >
    readonly listSubscribers: (
        input: StatusPageAdminSubscriberListInput
    ) => Effect.Effect<
        {
            readonly items: readonly StatusPageAdminSubscriberRecord[]
            readonly total: number
        },
        StorageFailure,
        DatabasePort
    >
    readonly findSubscriberForPage: (
        pageId: string,
        subscriberId: string
    ) => Effect.Effect<
        StatusPageAdminSubscriberRecord | null,
        StorageFailure,
        DatabasePort
    >
    readonly listSuppressions: (
        pageId: string,
        addressHashes: readonly string[]
    ) => Effect.Effect<
        readonly StatusPageAdminSuppressionRecord[],
        StorageFailure,
        DatabasePort
    >
    readonly findSuppression: (
        pageId: string,
        channel: StatusPageAdminChannel,
        addressHash: string
    ) => Effect.Effect<
        StatusPageAdminSuppressionRecord | null,
        StorageFailure,
        DatabasePort
    >
    readonly upsertSuppression: (input: {
        readonly pageId: string
        readonly channel: StatusPageAdminChannel
        readonly addressHash: string
        readonly addressHint: string
        readonly reason: string
        readonly createdBy: string | null
    }) => Effect.Effect<
        StatusPageAdminSuppressionRecord,
        StorageFailure,
        DatabasePort
    >
    readonly deleteSuppression: (
        pageId: string,
        channel: StatusPageAdminChannel,
        addressHash: string
    ) => Effect.Effect<boolean, StorageFailure, DatabasePort>
    readonly patchSubscriber: (
        input: StatusPageAdminSubscriberPatch
    ) => Effect.Effect<
        StatusPageAdminSubscriberRecord,
        StorageFailure,
        DatabasePort
    >
    readonly recordConfirmationDelivery: (input: {
        readonly subscriberId: string
        readonly attempt: number
        readonly error: string | null
        readonly deliveredAt: Date | null
    }) => Effect.Effect<
        StatusPageAdminDeliveryRecord,
        StorageFailure,
        DatabasePort
    >
    readonly countConfirmationDeliveries: (
        subscriberId: string
    ) => Effect.Effect<number, StorageFailure, DatabasePort>
    readonly latestDelivery: (
        subscriberId: string
    ) => Effect.Effect<
        StatusPageAdminDeliveryRecord | null,
        StorageFailure,
        DatabasePort
    >
    readonly recordAdminEvent: (input: {
        readonly pageId: string
        readonly subscriberId: string | null
        readonly action: StatusPageSubscriberAdminAction
        readonly actorUserId: string
        readonly detail: Record<string, unknown>
    }) => Effect.Effect<
        StatusPageAdminEventRecord,
        StorageFailure,
        DatabasePort
    >
}

export class StatusPageAdminStorePort extends Context.Service<
    StatusPageAdminStorePort,
    StatusPageAdminStoreReads
>()('bff/StatusPageAdminStorePort') {}
