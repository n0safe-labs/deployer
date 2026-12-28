import { and, count, desc, eq, ne } from 'drizzle-orm'
import { Context, Effect } from 'effect'

import type {
    IdentityStatusPageComponentRow,
    IdentityStatusPageDeliveryRow,
    IdentityStatusPageIncidentRow,
    IdentityStatusPageIncidentUpdateRow,
    IdentityStatusPageIncidentWithUpdatesRow,
    IdentityStatusPageRow,
    IdentityStatusPageSubscriberRow,
} from '@deployer/identity-contracts'
import {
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
    type StorageFailure,
} from '@deployer/shared/core/modules/database/storage'

const toPage = (
    row: typeof statusPages.$inferSelect
): IdentityStatusPageRow => ({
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
    row: typeof statusPageComponents.$inferSelect
): IdentityStatusPageComponentRow => ({
    id: row.id,
    statusPageId: row.statusPageId,
    serviceId: row.serviceId,
    displayName: row.displayName,
    sortOrder: row.sortOrder,
    isShown: row.isShown,
})

const toIncident = (
    row: typeof statusPageIncidents.$inferSelect
): IdentityStatusPageIncidentRow => ({
    id: row.id,
    statusPageId: row.statusPageId,
    incidentKey: row.incidentKey,
    title: row.title,
    status: row.status,
    severity: row.severity,
    openedAt: row.startedAt,
})

const toUpdate = (
    row: typeof statusPageIncidentUpdates.$inferSelect
): IdentityStatusPageIncidentUpdateRow => ({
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
    row: typeof statusPageSubscribers.$inferSelect
): IdentityStatusPageSubscriberRow => ({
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
})

const toDelivery = (
    row: typeof statusPageDeliveries.$inferSelect
): IdentityStatusPageDeliveryRow => ({
    id: row.id,
    subscriberId: row.subscriberId,
    incidentUpdateId: row.incidentUpdateId,
    attempt: row.attempt,
    responseStatus: row.responseStatus,
    error: row.error,
    deliveredAt: row.deliveredAt,
})

export type StatusPageRepositoryShape = {
    readonly findPublishedBySlug: (slug: string) => Effect.Effect<
        {
            readonly page: IdentityStatusPageRow
            readonly components: IdentityStatusPageComponentRow[]
        } | null,
        StorageFailure,
        DatabasePort
    >
    readonly findByRootGroupId: (
        rootGroupId: string
    ) => Effect.Effect<
        IdentityStatusPageRow | null,
        StorageFailure,
        DatabasePort
    >
    readonly ensurePageForRoot: (input: {
        readonly organizationId: string
        readonly rootGroupId: string
        readonly slug: string
        readonly title: string
        readonly message: string
    }) => Effect.Effect<IdentityStatusPageRow, StorageFailure, DatabasePort>
    readonly listOpenIncidents: (
        statusPageId: string
    ) => Effect.Effect<
        IdentityStatusPageIncidentRow[],
        StorageFailure,
        DatabasePort
    >
    readonly listIncidents: (
        statusPageId: string
    ) => Effect.Effect<
        IdentityStatusPageIncidentWithUpdatesRow[],
        StorageFailure,
        DatabasePort
    >
    readonly createIncident: (input: {
        readonly statusPageId: string
        readonly incidentKey: string
        readonly title: string
        readonly status: IdentityStatusPageIncidentRow['status']
        readonly severity: IdentityStatusPageIncidentRow['severity']
    }) => Effect.Effect<
        IdentityStatusPageIncidentRow,
        StorageFailure,
        DatabasePort
    >
    readonly findIncidentById: (
        id: string
    ) => Effect.Effect<
        IdentityStatusPageIncidentRow | null,
        StorageFailure,
        DatabasePort
    >
    readonly findIncidentByKey: (
        statusPageId: string,
        incidentKey: string
    ) => Effect.Effect<
        IdentityStatusPageIncidentRow | null,
        StorageFailure,
        DatabasePort
    >
    readonly addIncidentUpdate: (input: {
        readonly statusPageId: string
        readonly incidentId: string | null
        readonly incidentKey: string
        readonly kind: IdentityStatusPageIncidentUpdateRow['kind']
        readonly body: string
        readonly authorUserId: string | null
    }) => Effect.Effect<
        IdentityStatusPageIncidentUpdateRow,
        StorageFailure,
        DatabasePort
    >
    readonly listIncidentUpdates: (
        statusPageId: string
    ) => Effect.Effect<
        IdentityStatusPageIncidentUpdateRow[],
        StorageFailure,
        DatabasePort
    >
    readonly createSubscriber: (input: {
        readonly statusPageId: string
        readonly channel: IdentityStatusPageSubscriberRow['channel']
        readonly address: string
        readonly confirmTokenHash: string
        readonly unsubscribeTokenHash: string
        readonly confirmExpiresAt: Date
    }) => Effect.Effect<
        IdentityStatusPageSubscriberRow,
        StorageFailure,
        DatabasePort
    >
    readonly findSubscriberByConfirmHash: (
        confirmTokenHash: string
    ) => Effect.Effect<
        IdentityStatusPageSubscriberRow | null,
        StorageFailure,
        DatabasePort
    >
    readonly findSubscriberByUnsubscribeHash: (
        unsubscribeTokenHash: string
    ) => Effect.Effect<
        IdentityStatusPageSubscriberRow | null,
        StorageFailure,
        DatabasePort
    >
    readonly setSubscriberStatus: (
        id: string,
        patch: {
            readonly status: IdentityStatusPageSubscriberRow['status']
            readonly confirmedAt?: Date | null
            readonly unsubscribedAt?: Date | null
        }
    ) => Effect.Effect<
        IdentityStatusPageSubscriberRow,
        StorageFailure,
        DatabasePort
    >
    readonly listConfirmedSubscribers: (
        statusPageId: string
    ) => Effect.Effect<
        IdentityStatusPageSubscriberRow[],
        StorageFailure,
        DatabasePort
    >
    readonly recordDelivery: (input: {
        readonly subscriberId: string
        readonly incidentUpdateId: string | null
        readonly attempt: number
        readonly responseStatus: number | null
        readonly error: string | null
        readonly deliveredAt: Date | null
    }) => Effect.Effect<
        IdentityStatusPageDeliveryRow,
        StorageFailure,
        DatabasePort
    >
    readonly countDeliveries: (
        subscriberId: string,
        incidentUpdateId: string | null
    ) => Effect.Effect<number, StorageFailure, DatabasePort>
}

/** Identity owns the canonical status-page tables. */
export class StatusPageRepository extends Context.Service<
    StatusPageRepository,
    StatusPageRepositoryShape
>()('identity/StatusPageRepository') {
    static readonly live = class StatusPageRepositoryImpl implements StatusPageRepositoryShape {
        findPublishedBySlug(
            slug: string
        ): ReturnType<StatusPageRepositoryShape['findPublishedBySlug']> {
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
        ): ReturnType<StatusPageRepositoryShape['findByRootGroupId']> {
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
            input: Parameters<StatusPageRepositoryShape['ensurePageForRoot']>[0]
        ): ReturnType<StatusPageRepositoryShape['ensurePageForRoot']> {
            return Effect.gen({ self: this }, function* () {
                const database = yield* DatabasePort
                const existing = yield* this.findByRootGroupId(
                    input.rootGroupId
                )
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
                        .onConflictDoNothing({
                            target: statusPages.rootGroupId,
                        })
                        .returning()
                )
                if (row !== undefined) return toPage(row)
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
        ): ReturnType<StatusPageRepositoryShape['listOpenIncidents']> {
            return Effect.gen(function* () {
                const database = yield* DatabasePort
                const rows = yield* storage(database, (db) =>
                    db
                        .select()
                        .from(statusPageIncidents)
                        .where(
                            and(
                                eq(
                                    statusPageIncidents.statusPageId,
                                    statusPageId
                                ),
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
        ): ReturnType<StatusPageRepositoryShape['listIncidents']> {
            return Effect.gen(function* () {
                const database = yield* DatabasePort
                const incidents = yield* storage(database, (db) =>
                    db
                        .select()
                        .from(statusPageIncidents)
                        .where(
                            eq(statusPageIncidents.statusPageId, statusPageId)
                        )
                        .orderBy(desc(statusPageIncidents.createdAt))
                )
                if (incidents.length === 0) return []
                const updates = yield* storage(database, (db) =>
                    db
                        .select()
                        .from(statusPageIncidentUpdates)
                        .where(
                            eq(
                                statusPageIncidentUpdates.statusPageId,
                                statusPageId
                            )
                        )
                        .orderBy(statusPageIncidentUpdates.createdAt)
                        .limit(1000)
                )
                const byIncident = new Map<
                    string,
                    IdentityStatusPageIncidentUpdateRow[]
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
            input: Parameters<StatusPageRepositoryShape['createIncident']>[0]
        ): ReturnType<StatusPageRepositoryShape['createIncident']> {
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
        ): ReturnType<StatusPageRepositoryShape['findIncidentById']> {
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
        ): ReturnType<StatusPageRepositoryShape['findIncidentByKey']> {
            return Effect.gen(function* () {
                const database = yield* DatabasePort
                const [row] = yield* storage(database, (db) =>
                    db
                        .select()
                        .from(statusPageIncidents)
                        .where(
                            and(
                                eq(
                                    statusPageIncidents.statusPageId,
                                    statusPageId
                                ),
                                eq(statusPageIncidents.incidentKey, incidentKey)
                            )
                        )
                        .limit(1)
                )
                return row === undefined ? null : toIncident(row)
            })
        }

        addIncidentUpdate(
            input: Parameters<StatusPageRepositoryShape['addIncidentUpdate']>[0]
        ): ReturnType<StatusPageRepositoryShape['addIncidentUpdate']> {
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
                const nextStatus:
                    IdentityStatusPageIncidentRow['status'] | null =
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
        ): ReturnType<StatusPageRepositoryShape['listIncidentUpdates']> {
            return Effect.gen(function* () {
                const database = yield* DatabasePort
                const rows = yield* storage(database, (db) =>
                    db
                        .select()
                        .from(statusPageIncidentUpdates)
                        .where(
                            eq(
                                statusPageIncidentUpdates.statusPageId,
                                statusPageId
                            )
                        )
                        .orderBy(statusPageIncidentUpdates.createdAt)
                        .limit(1000)
                )
                return rows.map(toUpdate)
            })
        }

        createSubscriber(
            input: Parameters<StatusPageRepositoryShape['createSubscriber']>[0]
        ): ReturnType<StatusPageRepositoryShape['createSubscriber']> {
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
                        new Error(
                            'status page subscriber insert returned no row'
                        )
                    )
                }
                return toSubscriber(row)
            })
        }

        findSubscriberByConfirmHash(
            confirmTokenHash: string
        ): ReturnType<
            StatusPageRepositoryShape['findSubscriberByConfirmHash']
        > {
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
        ): ReturnType<
            StatusPageRepositoryShape['findSubscriberByUnsubscribeHash']
        > {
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
            patch: Parameters<
                StatusPageRepositoryShape['setSubscriberStatus']
            >[1]
        ): ReturnType<StatusPageRepositoryShape['setSubscriberStatus']> {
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
                        new Error(
                            'status page subscriber update returned no row'
                        )
                    )
                }
                return toSubscriber(row)
            })
        }

        listConfirmedSubscribers(
            statusPageId: string
        ): ReturnType<StatusPageRepositoryShape['listConfirmedSubscribers']> {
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
            input: Parameters<StatusPageRepositoryShape['recordDelivery']>[0]
        ): ReturnType<StatusPageRepositoryShape['recordDelivery']> {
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
        ): ReturnType<StatusPageRepositoryShape['countDeliveries']> {
            return Effect.gen(function* () {
                const database = yield* DatabasePort
                const clause =
                    incidentUpdateId === null
                        ? eq(statusPageDeliveries.subscriberId, subscriberId)
                        : and(
                              eq(
                                  statusPageDeliveries.subscriberId,
                                  subscriberId
                              ),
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
}
