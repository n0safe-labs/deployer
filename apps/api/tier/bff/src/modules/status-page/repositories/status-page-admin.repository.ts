import { and, count, desc, eq, ilike, inArray, isNull } from 'drizzle-orm'
import { Effect } from 'effect'

import {
    statusPageDeliveries,
    statusPageSubscribers,
    statusPages,
} from '@deployer/schema/global/platform/status-page'
import {
    statusPageSubscriberAdminEvents,
    statusPageSubscriberSuppressions,
} from '@deployer/schema/global/platform/status-page-admin'
import {
    DatabasePort,
    storage,
} from '@deployer/shared/core/modules/database/storage'

import type {
    StatusPageAdminDeliveryRecord,
    StatusPageAdminEventRecord,
    StatusPageAdminPageRecord,
    StatusPageAdminStoreReads,
    StatusPageAdminSubscriberPatch,
    StatusPageAdminSubscriberRecord,
    StatusPageAdminSubscriberListInput,
    StatusPageAdminSuppressionRecord,
} from '../status-page-admin.port'

/**
 * Postgres repository for status-page subscriber administration.
 *
 * Every subscriber read selects an explicit column list that omits
 * `confirm_token_hash` and `unsubscribe_token_hash`; the admin service never
 * receives a token hash to leak. Suppression rows are matched by the SHA-256
 * address hash and carry only the masked hint.
 */

const subscriberColumns = {
    id: statusPageSubscribers.id,
    statusPageId: statusPageSubscribers.statusPageId,
    channel: statusPageSubscribers.channel,
    address: statusPageSubscribers.address,
    status: statusPageSubscribers.status,
    confirmExpiresAt: statusPageSubscribers.confirmExpiresAt,
    confirmedAt: statusPageSubscribers.confirmedAt,
    unsubscribedAt: statusPageSubscribers.unsubscribedAt,
    createdAt: statusPageSubscribers.createdAt,
    updatedAt: statusPageSubscribers.updatedAt,
}

type SubscriberViewRow = {
    readonly id: string
    readonly statusPageId: string
    readonly channel: 'email' | 'webhook'
    readonly address: string
    readonly status: 'pending' | 'confirmed' | 'unsubscribed'
    readonly confirmExpiresAt: Date
    readonly confirmedAt: Date | null
    readonly unsubscribedAt: Date | null
    readonly createdAt: Date
    readonly updatedAt: Date
}

const toSubscriber = (
    row: SubscriberViewRow
): StatusPageAdminSubscriberRecord => ({
    id: row.id,
    statusPageId: row.statusPageId,
    channel: row.channel,
    address: row.address,
    status: row.status,
    confirmExpiresAt: row.confirmExpiresAt,
    confirmedAt: row.confirmedAt,
    unsubscribedAt: row.unsubscribedAt,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
})

const toSuppression = (row: {
    readonly id: string
    readonly statusPageId: string
    readonly channel: 'email' | 'webhook'
    readonly addressHash: string
    readonly addressHint: string
    readonly reason: string
    readonly createdBy: string | null
    readonly createdAt: Date
    readonly updatedAt: Date
}): StatusPageAdminSuppressionRecord => ({
    id: row.id,
    statusPageId: row.statusPageId,
    channel: row.channel,
    addressHash: row.addressHash,
    addressHint: row.addressHint,
    reason: row.reason,
    createdBy: row.createdBy,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
})

const toDelivery = (row: {
    readonly id: string
    readonly subscriberId: string
    readonly incidentUpdateId: string | null
    readonly attempt: number
    readonly responseStatus: number | null
    readonly error: string | null
    readonly deliveredAt: Date | null
    readonly createdAt: Date
}): StatusPageAdminDeliveryRecord => ({
    id: row.id,
    subscriberId: row.subscriberId,
    incidentUpdateId: row.incidentUpdateId,
    attempt: row.attempt,
    responseStatus: row.responseStatus,
    error: row.error,
    deliveredAt: row.deliveredAt,
    createdAt: row.createdAt,
})

const toAdminEvent = (row: {
    readonly id: string
    readonly statusPageId: string
    readonly subscriberId: string | null
    readonly action:
        'verify' | 'remove' | 'resend_confirmation' | 'suppress' | 'unsuppress'
    readonly actorUserId: string
    readonly detail: Record<string, unknown>
    readonly createdAt: Date
}): StatusPageAdminEventRecord => ({
    id: row.id,
    statusPageId: row.statusPageId,
    subscriberId: row.subscriberId,
    action: row.action,
    actorUserId: row.actorUserId,
    detail: row.detail,
    createdAt: row.createdAt,
})

/** Escape LIKE wildcards so a query searches the literal text the operator typed. */
const escapeLike = (value: string): string => value.replace(/[\\%_]/g, '\\$&')

class StatusPageAdminStoreRepositoryImpl implements StatusPageAdminStoreReads {
    findPageByRootGroupId(
        rootGroupId: string
    ): ReturnType<StatusPageAdminStoreReads['findPageByRootGroupId']> {
        return Effect.gen(function* () {
            const database = yield* DatabasePort
            const [row] = yield* storage(database, (db) =>
                db
                    .select({
                        id: statusPages.id,
                        organizationId: statusPages.organizationId,
                        rootGroupId: statusPages.rootGroupId,
                        slug: statusPages.slug,
                        title: statusPages.title,
                    })
                    .from(statusPages)
                    .where(eq(statusPages.rootGroupId, rootGroupId))
                    .limit(1)
            )
            if (row === undefined) return null
            const page: StatusPageAdminPageRecord = {
                id: row.id,
                organizationId: row.organizationId,
                rootGroupId: row.rootGroupId,
                slug: row.slug,
                title: row.title,
            }
            return page
        })
    }

    listSubscribers(
        input: StatusPageAdminSubscriberListInput
    ): ReturnType<StatusPageAdminStoreReads['listSubscribers']> {
        return Effect.gen(function* () {
            const database = yield* DatabasePort
            const conditions = [
                eq(statusPageSubscribers.statusPageId, input.pageId),
            ]
            if (input.status !== undefined) {
                conditions.push(eq(statusPageSubscribers.status, input.status))
            }
            if (input.channel !== undefined) {
                conditions.push(
                    eq(statusPageSubscribers.channel, input.channel)
                )
            }
            const needle = input.queryText?.trim() ?? ''
            if (needle !== '') {
                conditions.push(
                    ilike(
                        statusPageSubscribers.address,
                        `%${escapeLike(needle)}%`
                    )
                )
            }
            const where = and(...conditions)
            const items = yield* storage(database, (db) =>
                db
                    .select(subscriberColumns)
                    .from(statusPageSubscribers)
                    .where(where)
                    .orderBy(
                        desc(statusPageSubscribers.createdAt),
                        desc(statusPageSubscribers.id)
                    )
                    .limit(input.limit)
                    .offset(input.offset)
            )
            const [totalRow] = yield* storage(database, (db) =>
                db
                    .select({ value: count() })
                    .from(statusPageSubscribers)
                    .where(where)
            )
            return {
                items: items.map((row) => toSubscriber(row)),
                total: totalRow?.value ?? 0,
            }
        })
    }

    findSubscriberForPage(
        pageId: string,
        subscriberId: string
    ): ReturnType<StatusPageAdminStoreReads['findSubscriberForPage']> {
        return Effect.gen(function* () {
            const database = yield* DatabasePort
            const [row] = yield* storage(database, (db) =>
                db
                    .select(subscriberColumns)
                    .from(statusPageSubscribers)
                    .where(
                        and(
                            eq(statusPageSubscribers.statusPageId, pageId),
                            eq(statusPageSubscribers.id, subscriberId)
                        )
                    )
                    .limit(1)
            )
            return row === undefined ? null : toSubscriber(row)
        })
    }

    listSuppressions(
        pageId: string,
        addressHashes: readonly string[]
    ): ReturnType<StatusPageAdminStoreReads['listSuppressions']> {
        return Effect.gen(function* () {
            if (addressHashes.length === 0) return []
            const database = yield* DatabasePort
            const rows = yield* storage(database, (db) =>
                db
                    .select()
                    .from(statusPageSubscriberSuppressions)
                    .where(
                        and(
                            eq(
                                statusPageSubscriberSuppressions.statusPageId,
                                pageId
                            ),
                            inArray(
                                statusPageSubscriberSuppressions.addressHash,
                                [...new Set(addressHashes)]
                            )
                        )
                    )
            )
            return rows.map(toSuppression)
        })
    }

    findSuppression(
        pageId: string,
        channel: 'email' | 'webhook',
        addressHash: string
    ): ReturnType<StatusPageAdminStoreReads['findSuppression']> {
        return Effect.gen(function* () {
            const database = yield* DatabasePort
            const [row] = yield* storage(database, (db) =>
                db
                    .select()
                    .from(statusPageSubscriberSuppressions)
                    .where(
                        and(
                            eq(
                                statusPageSubscriberSuppressions.statusPageId,
                                pageId
                            ),
                            eq(
                                statusPageSubscriberSuppressions.channel,
                                channel
                            ),
                            eq(
                                statusPageSubscriberSuppressions.addressHash,
                                addressHash
                            )
                        )
                    )
                    .limit(1)
            )
            return row === undefined ? null : toSuppression(row)
        })
    }

    upsertSuppression(
        input: Parameters<StatusPageAdminStoreReads['upsertSuppression']>[0]
    ): ReturnType<StatusPageAdminStoreReads['upsertSuppression']> {
        return Effect.gen(function* () {
            const database = yield* DatabasePort
            const [row] = yield* storage(database, (db) =>
                db
                    .insert(statusPageSubscriberSuppressions)
                    .values({
                        statusPageId: input.pageId,
                        channel: input.channel,
                        addressHash: input.addressHash,
                        addressHint: input.addressHint,
                        reason: input.reason,
                        createdBy: input.createdBy,
                    })
                    .onConflictDoUpdate({
                        target: [
                            statusPageSubscriberSuppressions.statusPageId,
                            statusPageSubscriberSuppressions.channel,
                            statusPageSubscriberSuppressions.addressHash,
                        ],
                        set: {
                            addressHint: input.addressHint,
                            reason: input.reason,
                            createdBy: input.createdBy,
                            updatedAt: new Date(),
                        },
                    })
                    .returning()
            )
            if (row === undefined) {
                return yield* Effect.die(
                    new Error('status page suppression upsert returned no row')
                )
            }
            return toSuppression(row)
        })
    }

    deleteSuppression(
        pageId: string,
        channel: 'email' | 'webhook',
        addressHash: string
    ): ReturnType<StatusPageAdminStoreReads['deleteSuppression']> {
        return Effect.gen(function* () {
            const database = yield* DatabasePort
            const rows = yield* storage(database, (db) =>
                db
                    .delete(statusPageSubscriberSuppressions)
                    .where(
                        and(
                            eq(
                                statusPageSubscriberSuppressions.statusPageId,
                                pageId
                            ),
                            eq(
                                statusPageSubscriberSuppressions.channel,
                                channel
                            ),
                            eq(
                                statusPageSubscriberSuppressions.addressHash,
                                addressHash
                            )
                        )
                    )
                    .returning({ id: statusPageSubscriberSuppressions.id })
            )
            return rows.length > 0
        })
    }

    patchSubscriber(
        input: StatusPageAdminSubscriberPatch
    ): ReturnType<StatusPageAdminStoreReads['patchSubscriber']> {
        return Effect.gen(function* () {
            const database = yield* DatabasePort
            const [row] = yield* storage(database, (db) =>
                db
                    .update(statusPageSubscribers)
                    .set({
                        status: input.status,
                        ...(input.confirmedAt === undefined
                            ? {}
                            : { confirmedAt: input.confirmedAt }),
                        ...(input.unsubscribedAt === undefined
                            ? {}
                            : { unsubscribedAt: input.unsubscribedAt }),
                        ...(input.confirmTokenHash === undefined
                            ? {}
                            : { confirmTokenHash: input.confirmTokenHash }),
                        ...(input.confirmExpiresAt === undefined
                            ? {}
                            : { confirmExpiresAt: input.confirmExpiresAt }),
                        updatedAt: new Date(),
                    })
                    .where(
                        and(
                            eq(
                                statusPageSubscribers.statusPageId,
                                input.pageId
                            ),
                            eq(statusPageSubscribers.id, input.subscriberId)
                        )
                    )
                    .returning(subscriberColumns)
            )
            if (row === undefined) {
                return yield* Effect.die(
                    new Error('status page subscriber patch returned no row')
                )
            }
            return toSubscriber(row)
        })
    }

    recordConfirmationDelivery(
        input: Parameters<
            StatusPageAdminStoreReads['recordConfirmationDelivery']
        >[0]
    ): ReturnType<StatusPageAdminStoreReads['recordConfirmationDelivery']> {
        return Effect.gen(function* () {
            const database = yield* DatabasePort
            const [row] = yield* storage(database, (db) =>
                db
                    .insert(statusPageDeliveries)
                    .values({
                        subscriberId: input.subscriberId,
                        incidentUpdateId: null,
                        attempt: input.attempt,
                        responseStatus: null,
                        error: input.error,
                        deliveredAt: input.deliveredAt,
                    })
                    .returning()
            )
            if (row === undefined) {
                return yield* Effect.die(
                    new Error(
                        'status page confirmation delivery insert returned no row'
                    )
                )
            }
            return toDelivery(row)
        })
    }

    countConfirmationDeliveries(
        subscriberId: string
    ): ReturnType<StatusPageAdminStoreReads['countConfirmationDeliveries']> {
        return Effect.gen(function* () {
            const database = yield* DatabasePort
            const [row] = yield* storage(database, (db) =>
                db
                    .select({ value: count() })
                    .from(statusPageDeliveries)
                    .where(
                        and(
                            eq(statusPageDeliveries.subscriberId, subscriberId),
                            isNull(statusPageDeliveries.incidentUpdateId)
                        )
                    )
            )
            return row?.value ?? 0
        })
    }

    latestDelivery(
        subscriberId: string
    ): ReturnType<StatusPageAdminStoreReads['latestDelivery']> {
        return Effect.gen(function* () {
            const database = yield* DatabasePort
            const [row] = yield* storage(database, (db) =>
                db
                    .select()
                    .from(statusPageDeliveries)
                    .where(eq(statusPageDeliveries.subscriberId, subscriberId))
                    .orderBy(
                        desc(statusPageDeliveries.createdAt),
                        desc(statusPageDeliveries.id)
                    )
                    .limit(1)
            )
            return row === undefined ? null : toDelivery(row)
        })
    }

    recordAdminEvent(
        input: Parameters<StatusPageAdminStoreReads['recordAdminEvent']>[0]
    ): ReturnType<StatusPageAdminStoreReads['recordAdminEvent']> {
        return Effect.gen(function* () {
            const database = yield* DatabasePort
            const [row] = yield* storage(database, (db) =>
                db
                    .insert(statusPageSubscriberAdminEvents)
                    .values({
                        statusPageId: input.pageId,
                        subscriberId: input.subscriberId ?? undefined,
                        action: input.action,
                        actorUserId: input.actorUserId,
                        detail: input.detail,
                    })
                    .returning()
            )
            if (row === undefined) {
                return yield* Effect.die(
                    new Error(
                        'status page subscriber admin event insert returned no row'
                    )
                )
            }
            return toAdminEvent(row)
        })
    }
}

export class StatusPageAdminStoreRepository {
    static readonly live = StatusPageAdminStoreRepositoryImpl
}
