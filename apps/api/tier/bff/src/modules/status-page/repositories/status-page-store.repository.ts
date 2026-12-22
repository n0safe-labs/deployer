import { and, count, desc, eq, ne } from 'drizzle-orm'
import { Effect } from 'effect'

import {
    type StatusPageComponentRow,
    type StatusPageDeliveryRow,
    type StatusPageIncidentRow,
    type StatusPageIncidentUpdateRow,
    type StatusPageRow,
    type StatusPageSubscriberRow,
    statusPageComponents,
    statusPageDeliveries,
    statusPageIncidentUpdates,
    statusPageIncidents,
    statusPageSubscribers,
    statusPages,
} from '@deployer/schema/global/platform/status-page'
import {
    DatabasePort,
    storage,
} from '@deployer/shared/core/modules/database/storage'

import type {
    NewStatusPageDelivery,
    NewStatusPageIncident,
    NewStatusPageIncidentUpdate,
    NewStatusPageSubscriber,
    StatusPageComponentRecord,
    StatusPageDeliveryRecord,
    StatusPageIncidentRecord,
    StatusPageIncidentUpdateRecord,
    StatusPageRecord,
    StatusPageStoreReads,
    StatusPageSubscriberRecord,
} from '../status-page.port'

/**
 * The canonical status-page tables (`status_pages` and friends, Worker A).
 *
 * Every read is bounded and tenant-shaped: the public slug read resolves exactly
 * one enabled row (two claimants answer `null`, the same rule the legacy
 * group-settings path applies), incidents and subscribers are always scoped by
 * their page id, and token lookups match the stored SHA-256 digest — never a
 * plaintext token column, because there is none.
 */

const toPage = (row: StatusPageRow): StatusPageRecord => ({
    id: row.id,
    organizationId: row.organizationId,
    rootGroupId: row.rootGroupId,
    slug: row.slug,
    title: row.title,
    message: row.message,
    description: row.description,
    isEnabled: row.isEnabled,
    updatedAt: row.updatedAt,
})

const toComponent = (
    row: StatusPageComponentRow
): StatusPageComponentRecord => ({
    id: row.id,
    statusPageId: row.statusPageId,
    serviceId: row.serviceId,
    displayName: row.displayName,
    sortOrder: row.sortOrder,
    isShown: row.isShown,
})

const toIncident = (row: StatusPageIncidentRow): StatusPageIncidentRecord => ({
    id: row.id,
    statusPageId: row.statusPageId,
    incidentKey: row.incidentKey,
    title: row.title,
    status: row.status,
    severity: row.severity,
    openedAt: row.startedAt,
})

const toUpdate = (
    row: StatusPageIncidentUpdateRow
): StatusPageIncidentUpdateRecord => ({
    id: row.id,
    statusPageId: row.statusPageId,
    incidentId: row.incidentId,
    incidentKey: row.incidentKey,
    kind: row.kind,
    body: row.body,
    authorUserId: row.authorUserId,
    createdAt: row.createdAt,
})

const toSubscriber = (
    row: StatusPageSubscriberRow
): StatusPageSubscriberRecord => ({
    id: row.id,
    statusPageId: row.statusPageId,
    channel: row.channel,
    address: row.address,
    status: row.status,
    confirmTokenHash: row.confirmTokenHash,
    unsubscribeTokenHash: row.unsubscribeTokenHash,
    confirmExpiresAt: row.confirmExpiresAt,
    confirmedAt: row.confirmedAt,
    unsubscribedAt: row.unsubscribedAt,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
})

const toDelivery = (row: StatusPageDeliveryRow): StatusPageDeliveryRecord => ({
    id: row.id,
    subscriberId: row.subscriberId,
    incidentUpdateId: row.incidentUpdateId,
    attempt: row.attempt,
    responseStatus: row.responseStatus,
    error: row.error,
    deliveredAt: row.deliveredAt,
})

class StatusPageStoreRepositoryImpl implements StatusPageStoreReads {
    findPublishedBySlug(
        slug: string
    ): ReturnType<StatusPageStoreReads['findPublishedBySlug']> {
        return Effect.gen(function* () {
            const database = yield* DatabasePort
            const requested = slug.trim()
            if (requested === '') return null
            const pages = yield* storage(database, (db) =>
                db
                    .select()
                    .from(statusPages)
                    .where(
                        and(
                            eq(statusPages.slug, requested),
                            eq(statusPages.isEnabled, true)
                        )
                    )
                    .limit(2)
            )
            if (pages.length !== 1) return null
            const page = pages[0]
            if (page === undefined) return null
            const components = yield* storage(database, (db) =>
                db
                    .select()
                    .from(statusPageComponents)
                    .where(eq(statusPageComponents.statusPageId, page.id))
                    .orderBy(statusPageComponents.sortOrder)
            )
            return {
                page: toPage(page),
                components: components.map(toComponent),
            }
        })
    }

    findByRootGroupId(
        rootGroupId: string
    ): ReturnType<StatusPageStoreReads['findByRootGroupId']> {
        return Effect.gen(function* () {
            const database = yield* DatabasePort
            const [row] = yield* storage(database, (db) =>
                db
                    .select()
                    .from(statusPages)
                    .where(eq(statusPages.rootGroupId, rootGroupId))
                    .limit(1)
            )
            return row === undefined ? null : toPage(row)
        })
    }

    ensurePageForRoot(
        input: Parameters<StatusPageStoreReads['ensurePageForRoot']>[0]
    ): ReturnType<StatusPageStoreReads['ensurePageForRoot']> {
        return Effect.gen({ self: this }, function* () {
            const database = yield* DatabasePort
            const existing = yield* this.findByRootGroupId(input.rootGroupId)
            if (existing !== null) return existing
            const [row] = yield* storage(database, (db) =>
                db
                    .insert(statusPages)
                    .values({
                        organizationId: input.organizationId,
                        rootGroupId: input.rootGroupId,
                        slug: input.slug,
                        title: input.title,
                        message: input.message,
                        description: '',
                        isEnabled: false,
                    })
                    .onConflictDoNothing({ target: statusPages.rootGroupId })
                    .returning()
            )
            if (row !== undefined) return toPage(row)
            // A concurrent writer created it first; the unique root key is the arbiter.
            const raced = yield* this.findByRootGroupId(input.rootGroupId)
            if (raced === null) {
                return yield* Effect.die(
                    new Error(
                        'status page ensure failed after a concurrent insert'
                    )
                )
            }
            return raced
        })
    }

    listOpenIncidents(
        statusPageId: string
    ): ReturnType<StatusPageStoreReads['listOpenIncidents']> {
        return Effect.gen(function* () {
            const database = yield* DatabasePort
            const rows = yield* storage(database, (db) =>
                db
                    .select()
                    .from(statusPageIncidents)
                    .where(
                        and(
                            eq(statusPageIncidents.statusPageId, statusPageId),
                            ne(statusPageIncidents.status, 'resolved')
                        )
                    )
                    .orderBy(statusPageIncidents.createdAt)
            )
            return rows.map(toIncident)
        })
    }

    listIncidents(
        statusPageId: string
    ): ReturnType<StatusPageStoreReads['listIncidents']> {
        return Effect.gen(function* () {
            const database = yield* DatabasePort
            const incidents = yield* storage(database, (db) =>
                db
                    .select()
                    .from(statusPageIncidents)
                    .where(eq(statusPageIncidents.statusPageId, statusPageId))
                    .orderBy(desc(statusPageIncidents.createdAt))
            )
            if (incidents.length === 0) return []
            const updates = yield* storage(database, (db) =>
                db
                    .select()
                    .from(statusPageIncidentUpdates)
                    .where(
                        eq(statusPageIncidentUpdates.statusPageId, statusPageId)
                    )
                    .orderBy(statusPageIncidentUpdates.createdAt)
                    .limit(1000)
            )
            const byIncident = new Map<
                string,
                StatusPageIncidentUpdateRecord[]
            >()
            for (const row of updates) {
                const record = toUpdate(row)
                const key = record.incidentId ?? record.incidentKey
                const holders = byIncident.get(key) ?? []
                holders.push(record)
                byIncident.set(key, holders)
            }
            return incidents.map((row) => {
                const incident = toIncident(row)
                return {
                    ...incident,
                    updates:
                        byIncident.get(incident.id) ??
                        byIncident.get(incident.incidentKey) ??
                        [],
                }
            })
        })
    }

    createIncident(
        input: NewStatusPageIncident
    ): ReturnType<StatusPageStoreReads['createIncident']> {
        return Effect.gen(function* () {
            const database = yield* DatabasePort
            const [row] = yield* storage(database, (db) =>
                db
                    .insert(statusPageIncidents)
                    .values({
                        statusPageId: input.statusPageId,
                        incidentKey: input.incidentKey,
                        title: input.title,
                        status: input.status,
                        severity: input.severity,
                    })
                    .returning()
            )
            if (row === undefined) {
                return yield* Effect.die(
                    new Error('status page incident insert returned no row')
                )
            }
            return toIncident(row)
        })
    }

    findIncidentById(
        id: string
    ): ReturnType<StatusPageStoreReads['findIncidentById']> {
        return Effect.gen(function* () {
            const database = yield* DatabasePort
            const [row] = yield* storage(database, (db) =>
                db
                    .select()
                    .from(statusPageIncidents)
                    .where(eq(statusPageIncidents.id, id))
                    .limit(1)
            )
            return row === undefined ? null : toIncident(row)
        })
    }

    findIncidentByKey(
        statusPageId: string,
        incidentKey: string
    ): ReturnType<StatusPageStoreReads['findIncidentByKey']> {
        return Effect.gen(function* () {
            const database = yield* DatabasePort
            const [row] = yield* storage(database, (db) =>
                db
                    .select()
                    .from(statusPageIncidents)
                    .where(
                        and(
                            eq(statusPageIncidents.statusPageId, statusPageId),
                            eq(statusPageIncidents.incidentKey, incidentKey)
                        )
                    )
                    .limit(1)
            )
            return row === undefined ? null : toIncident(row)
        })
    }

    addIncidentUpdate(
        input: NewStatusPageIncidentUpdate
    ): ReturnType<StatusPageStoreReads['addIncidentUpdate']> {
        return Effect.gen(function* () {
            const database = yield* DatabasePort
            const [row] = yield* storage(database, (db) =>
                db
                    .insert(statusPageIncidentUpdates)
                    .values({
                        statusPageId: input.statusPageId,
                        incidentId: input.incidentId ?? undefined,
                        incidentKey: input.incidentKey,
                        kind: input.kind,
                        body: input.body,
                        authorUserId: input.authorUserId ?? '',
                    })
                    .returning()
            )
            // A lifecycle update moves the incident with it; a `note` does not.
            const nextStatus: StatusPageIncidentRecord['status'] | null =
                input.kind === 'investigating' ||
                input.kind === 'identified' ||
                input.kind === 'monitoring' ||
                input.kind === 'resolved'
                    ? input.kind
                    : null
            if (
                row !== undefined &&
                input.incidentId !== null &&
                nextStatus !== null
            ) {
                const incidentId = input.incidentId
                const status = nextStatus
                yield* storage(database, (db) =>
                    db
                        .update(statusPageIncidents)
                        .set({ status, updatedAt: new Date() })
                        .where(eq(statusPageIncidents.id, incidentId))
                )
            }
            if (row === undefined) {
                return yield* Effect.die(
                    new Error(
                        'status page incident update insert returned no row'
                    )
                )
            }
            return toUpdate(row)
        })
    }

    listIncidentUpdates(
        statusPageId: string
    ): ReturnType<StatusPageStoreReads['listIncidentUpdates']> {
        return Effect.gen(function* () {
            const database = yield* DatabasePort
            const rows = yield* storage(database, (db) =>
                db
                    .select()
                    .from(statusPageIncidentUpdates)
                    .where(
                        eq(statusPageIncidentUpdates.statusPageId, statusPageId)
                    )
                    .orderBy(statusPageIncidentUpdates.createdAt)
                    .limit(1000)
            )
            return rows.map(toUpdate)
        })
    }

    createSubscriber(
        input: NewStatusPageSubscriber
    ): ReturnType<StatusPageStoreReads['createSubscriber']> {
        return Effect.gen(function* () {
            const database = yield* DatabasePort
            const [row] = yield* storage(database, (db) =>
                db
                    .insert(statusPageSubscribers)
                    .values({
                        statusPageId: input.statusPageId,
                        channel: input.channel,
                        address: input.address,
                        status: 'pending',
                        confirmTokenHash: input.confirmTokenHash,
                        unsubscribeTokenHash: input.unsubscribeTokenHash,
                        confirmExpiresAt: input.confirmExpiresAt,
                    })
                    .returning()
            )
            if (row === undefined) {
                return yield* Effect.die(
                    new Error('status page subscriber insert returned no row')
                )
            }
            return toSubscriber(row)
        })
    }

    findSubscriberByConfirmHash(
        confirmTokenHash: string
    ): ReturnType<StatusPageStoreReads['findSubscriberByConfirmHash']> {
        return Effect.gen(function* () {
            const database = yield* DatabasePort
            const [row] = yield* storage(database, (db) =>
                db
                    .select()
                    .from(statusPageSubscribers)
                    .where(
                        eq(
                            statusPageSubscribers.confirmTokenHash,
                            confirmTokenHash
                        )
                    )
                    .limit(1)
            )
            return row === undefined ? null : toSubscriber(row)
        })
    }

    findSubscriberByUnsubscribeHash(
        unsubscribeTokenHash: string
    ): ReturnType<StatusPageStoreReads['findSubscriberByUnsubscribeHash']> {
        return Effect.gen(function* () {
            const database = yield* DatabasePort
            const [row] = yield* storage(database, (db) =>
                db
                    .select()
                    .from(statusPageSubscribers)
                    .where(
                        eq(
                            statusPageSubscribers.unsubscribeTokenHash,
                            unsubscribeTokenHash
                        )
                    )
                    .limit(1)
            )
            return row === undefined ? null : toSubscriber(row)
        })
    }

    setSubscriberStatus(
        id: string,
        patch: Parameters<StatusPageStoreReads['setSubscriberStatus']>[1]
    ): ReturnType<StatusPageStoreReads['setSubscriberStatus']> {
        return Effect.gen(function* () {
            const database = yield* DatabasePort
            const [row] = yield* storage(database, (db) =>
                db
                    .update(statusPageSubscribers)
                    .set({
                        status: patch.status,
                        ...(patch.confirmedAt === undefined
                            ? {}
                            : { confirmedAt: patch.confirmedAt }),
                        ...(patch.unsubscribedAt === undefined
                            ? {}
                            : { unsubscribedAt: patch.unsubscribedAt }),
                        updatedAt: new Date(),
                    })
                    .where(eq(statusPageSubscribers.id, id))
                    .returning()
            )
            if (row === undefined) {
                return yield* Effect.die(
                    new Error('status page subscriber update returned no row')
                )
            }
            return toSubscriber(row)
        })
    }

    listConfirmedSubscribers(
        statusPageId: string
    ): ReturnType<StatusPageStoreReads['listConfirmedSubscribers']> {
        return Effect.gen(function* () {
            const database = yield* DatabasePort
            const rows = yield* storage(database, (db) =>
                db
                    .select()
                    .from(statusPageSubscribers)
                    .where(
                        and(
                            eq(
                                statusPageSubscribers.statusPageId,
                                statusPageId
                            ),
                            eq(statusPageSubscribers.status, 'confirmed')
                        )
                    )
            )
            return rows.map(toSubscriber)
        })
    }

    recordDelivery(
        input: NewStatusPageDelivery
    ): ReturnType<StatusPageStoreReads['recordDelivery']> {
        return Effect.gen(function* () {
            const database = yield* DatabasePort
            const [row] = yield* storage(database, (db) =>
                db
                    .insert(statusPageDeliveries)
                    .values({
                        subscriberId: input.subscriberId,
                        incidentUpdateId: input.incidentUpdateId,
                        attempt: input.attempt,
                        responseStatus: input.responseStatus,
                        error: input.error,
                        deliveredAt: input.deliveredAt,
                    })
                    .returning()
            )
            if (row === undefined) {
                return yield* Effect.die(
                    new Error('status page delivery insert returned no row')
                )
            }
            return toDelivery(row)
        })
    }

    countDeliveries(
        subscriberId: string,
        incidentUpdateId: string | null
    ): ReturnType<StatusPageStoreReads['countDeliveries']> {
        return Effect.gen(function* () {
            const database = yield* DatabasePort
            const clause =
                incidentUpdateId === null
                    ? eq(statusPageDeliveries.subscriberId, subscriberId)
                    : and(
                          eq(statusPageDeliveries.subscriberId, subscriberId),
                          eq(
                              statusPageDeliveries.incidentUpdateId,
                              incidentUpdateId
                          )
                      )
            const [row] = yield* storage(database, (db) =>
                db
                    .select({ value: count() })
                    .from(statusPageDeliveries)
                    .where(clause)
            )
            return row?.value ?? 0
        })
    }
}

export class StatusPageStoreRepository {
    static readonly live = StatusPageStoreRepositoryImpl
}
