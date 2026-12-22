import {
    and,
    asc,
    desc,
    eq,
    inArray,
    isNotNull,
    isNull,
    lte,
    ne,
    or,
} from 'drizzle-orm'
import { Context, Effect } from 'effect'

import { heartbeatMonitors } from '@deployer/schema/global/platform/heartbeat-monitor'
import {
    heartbeatNotificationDeliveries,
    type HeartbeatNotificationDeliveryKind,
    type HeartbeatNotificationDeliveryRow,
    type HeartbeatNotificationDeliveryStatus,
} from '@deployer/schema/global/platform/heartbeat-notification'
import { notificationRoutes } from '@deployer/schema/global/platform/notification-route'
import type { NotificationSeverity } from '@deployer/schema/global/platform/notifications'
import {
    DatabasePort,
    storage,
    type StorageFailure,
} from '@deployer/shared/core/modules/database/storage'
import { currentOrganizationId } from '@deployer/shared/core/modules/tenant/tenant-context'

import { boundedHeartbeatNotificationError } from '../rules/heartbeat-notification.rules'

import type { HeartbeatNotificationRoute } from '../rules/heartbeat-notification.rules'

export type HeartbeatNotificationDeliveryRecord =
    HeartbeatNotificationDeliveryRow

export type HeartbeatNotificationRouteRecord =
    typeof notificationRoutes.$inferSelect

export type HeartbeatNotificationRetryRecord =
    HeartbeatNotificationDeliveryRecord & {
        readonly monitorName: string
        readonly projectId: string | null
        readonly serviceId: string | null
    }

export type HeartbeatNotificationDeliveryEnsureInput = {
    readonly organizationId: string
    readonly monitorId: string
    readonly eventId: string
    readonly deliveryEventId: string
    readonly kind: HeartbeatNotificationDeliveryKind
    readonly channelId: string | null
    readonly routeId: string | null
    readonly title: string
    readonly body: string
    readonly link: string | null
    readonly occurredAt: Date
    readonly status?: HeartbeatNotificationDeliveryStatus
    readonly attempts?: number
    readonly nextAttemptAt?: Date | null
    readonly lastError?: string | null
    readonly statusCode?: number | null
    readonly deliveredAt?: Date | null
}

export type HeartbeatNotificationDeliveryEnsureResult = {
    readonly row: HeartbeatNotificationDeliveryRecord
    readonly created: boolean
}

export type HeartbeatNotificationDeliveryMarkInput = {
    readonly at: Date
    readonly attempts: number
    readonly lastError?: string | null
    readonly nextAttemptAt?: Date | null
    readonly statusCode?: number | null
    readonly owner?: string
}

const limitOf = (value: number): number =>
    Math.min(Math.max(Math.trunc(value), 1), 500)

const channelCondition = (channelId: string | null) =>
    channelId === null
        ? isNull(heartbeatNotificationDeliveries.channelId)
        : eq(heartbeatNotificationDeliveries.channelId, channelId)

const ownerCondition = (owner: string | undefined) =>
    owner === undefined
        ? undefined
        : eq(heartbeatNotificationDeliveries.claimOwner, owner)

export type HeartbeatNotificationLedgerRepositoryShape = {
    /** Enabled platform/project/service routes that could cover this monitor. */
    readonly listEnabledRoutesForMonitor: (input: {
        readonly projectId: string | null
        readonly serviceId: string | null
    }) => Effect.Effect<
        HeartbeatNotificationRouteRecord[],
        StorageFailure,
        DatabasePort
    >
    /**
     * Idempotent insert keyed by `(event_id, channel_id)` (plus the partial
     * unrouted key when channel is null). Returns the existing row untouched so
     * a delivered/suppressed outcome is never reset by a replay.
     */
    readonly ensureDelivery: (
        input: HeartbeatNotificationDeliveryEnsureInput
    ) => Effect.Effect<
        HeartbeatNotificationDeliveryEnsureResult,
        StorageFailure,
        DatabasePort
    >
    readonly findDelivery: (
        eventId: string,
        channelId: string | null
    ) => Effect.Effect<
        HeartbeatNotificationDeliveryRecord | null,
        StorageFailure,
        DatabasePort
    >
    readonly markDeliveryDelivered: (
        id: string,
        input: {
            readonly at: Date
            readonly attempts: number
            readonly statusCode?: number | null
            readonly owner?: string
        }
    ) => Effect.Effect<void, StorageFailure, DatabasePort>
    readonly markDeliveryFailed: (
        id: string,
        input: HeartbeatNotificationDeliveryMarkInput
    ) => Effect.Effect<void, StorageFailure, DatabasePort>
    readonly markDeliverySuppressed: (
        id: string,
        input: HeartbeatNotificationDeliveryMarkInput
    ) => Effect.Effect<void, StorageFailure, DatabasePort>
    readonly markDeliveryNotConfigured: (
        id: string,
        input: {
            readonly at: Date
            readonly error: string
            readonly owner?: string
        }
    ) => Effect.Effect<void, StorageFailure, DatabasePort>
    readonly releaseDeliveryClaim: (
        id: string,
        owner: string
    ) => Effect.Effect<void, StorageFailure, DatabasePort>
    /**
     * Atomically claim due retryable rows for one worker with a TTL lease.
     * Terminal statuses, null channels and test sends are never claimed.
     */
    readonly claimDueDeliveries: (input: {
        readonly owner: string
        readonly at: Date
        readonly limit: number
        readonly claimTtlMs: number
    }) => Effect.Effect<
        HeartbeatNotificationRetryRecord[],
        StorageFailure,
        DatabasePort
    >
    /** Tenant-scoped ledger read; newest first, bounded. */
    readonly listDeliveriesForMonitor: (
        monitorId: string,
        limit: number
    ) => Effect.Effect<
        HeartbeatNotificationDeliveryRecord[],
        StorageFailure,
        DatabasePort
    >
}

export class HeartbeatNotificationLedgerRepository extends Context.Service<
    HeartbeatNotificationLedgerRepository,
    HeartbeatNotificationLedgerRepositoryShape
>()('bff/HeartbeatNotificationLedgerRepository') {
    static readonly live = class HeartbeatNotificationLedgerRepositoryImpl implements HeartbeatNotificationLedgerRepositoryShape {
        listEnabledRoutesForMonitor(
            input: Parameters<
                HeartbeatNotificationLedgerRepositoryShape['listEnabledRoutesForMonitor']
            >[0]
        ): ReturnType<
            HeartbeatNotificationLedgerRepositoryShape['listEnabledRoutesForMonitor']
        > {
            return Effect.gen(function* () {
                const database = yield* DatabasePort
                const scopeCondition =
                    input.projectId !== null && input.serviceId !== null
                        ? or(
                              eq(notificationRoutes.scope, 'platform'),
                              and(
                                  eq(notificationRoutes.scope, 'project'),
                                  eq(
                                      notificationRoutes.projectId,
                                      input.projectId
                                  )
                              ),
                              and(
                                  eq(notificationRoutes.scope, 'service'),
                                  eq(
                                      notificationRoutes.serviceId,
                                      input.serviceId
                                  )
                              )
                          )
                        : input.projectId !== null
                          ? or(
                                eq(notificationRoutes.scope, 'platform'),
                                and(
                                    eq(notificationRoutes.scope, 'project'),
                                    eq(
                                        notificationRoutes.projectId,
                                        input.projectId
                                    )
                                )
                            )
                          : input.serviceId !== null
                            ? or(
                                  eq(notificationRoutes.scope, 'platform'),
                                  and(
                                      eq(notificationRoutes.scope, 'service'),
                                      eq(
                                          notificationRoutes.serviceId,
                                          input.serviceId
                                      )
                                  )
                              )
                            : eq(notificationRoutes.scope, 'platform')
                return yield* storage(database, () =>
                    database.db
                        .select()
                        .from(notificationRoutes)
                        .where(
                            and(
                                eq(notificationRoutes.enabled, true),
                                scopeCondition
                            )
                        )
                        .orderBy(
                            asc(notificationRoutes.createdAt),
                            asc(notificationRoutes.id)
                        )
                        .limit(500)
                )
            })
        }

        ensureDelivery(
            input: HeartbeatNotificationDeliveryEnsureInput
        ): ReturnType<
            HeartbeatNotificationLedgerRepositoryShape['ensureDelivery']
        > {
            return Effect.gen(function* () {
                const database = yield* DatabasePort
                return yield* storage(database, () =>
                    database.db.transaction(async (tx) => {
                        const [inserted] = await tx
                            .insert(heartbeatNotificationDeliveries)
                            .values({
                                organizationId: input.organizationId,
                                monitorId: input.monitorId,
                                eventId: input.eventId,
                                deliveryEventId: input.deliveryEventId,
                                kind: input.kind,
                                channelId: input.channelId,
                                routeId: input.routeId,
                                title:
                                    input.title.trim().slice(0, 500) ||
                                    'Heartbeat notification',
                                body: input.body.slice(0, 4000),
                                link:
                                    input.link === null
                                        ? null
                                        : input.link.slice(0, 2000),
                                status: input.status ?? 'pending',
                                attempts: input.attempts ?? 0,
                                nextAttemptAt: input.nextAttemptAt ?? null,
                                lastError:
                                    input.lastError === undefined ||
                                    input.lastError === null
                                        ? null
                                        : boundedHeartbeatNotificationError(
                                              input.lastError
                                          ),
                                statusCode: input.statusCode ?? null,
                                deliveredAt: input.deliveredAt ?? null,
                                occurredAt: input.occurredAt,
                            })
                            .onConflictDoNothing()
                            .returning()
                        if (inserted !== undefined) {
                            return { row: inserted, created: true }
                        }
                        const [existing] = await tx
                            .select()
                            .from(heartbeatNotificationDeliveries)
                            .where(
                                and(
                                    eq(
                                        heartbeatNotificationDeliveries.eventId,
                                        input.eventId
                                    ),
                                    channelCondition(input.channelId)
                                )
                            )
                            .limit(1)
                        if (existing === undefined) {
                            throw new Error(
                                'heartbeat notification delivery conflict disappeared'
                            )
                        }
                        return { row: existing, created: false }
                    })
                )
            })
        }

        findDelivery(
            eventId: string,
            channelId: string | null
        ): ReturnType<
            HeartbeatNotificationLedgerRepositoryShape['findDelivery']
        > {
            return Effect.gen(function* () {
                const database = yield* DatabasePort
                return yield* storage(database, async () => {
                    const [row] = await database.db
                        .select()
                        .from(heartbeatNotificationDeliveries)
                        .where(
                            and(
                                eq(
                                    heartbeatNotificationDeliveries.eventId,
                                    eventId
                                ),
                                channelCondition(channelId)
                            )
                        )
                        .limit(1)
                    return row ?? null
                })
            })
        }

        markDeliveryDelivered(
            id: string,
            input: {
                readonly at: Date
                readonly attempts: number
                readonly statusCode?: number | null
                readonly owner?: string
            }
        ): ReturnType<
            HeartbeatNotificationLedgerRepositoryShape['markDeliveryDelivered']
        > {
            return Effect.gen(function* () {
                const database = yield* DatabasePort
                return yield* storage(database, async () => {
                    await database.db
                        .update(heartbeatNotificationDeliveries)
                        .set({
                            status: 'delivered',
                            attempts: input.attempts,
                            statusCode: input.statusCode ?? null,
                            lastError: null,
                            nextAttemptAt: null,
                            deliveredAt: input.at,
                            claimOwner: null,
                            claimExpiresAt: null,
                            updatedAt: input.at,
                        })
                        .where(
                            and(
                                eq(heartbeatNotificationDeliveries.id, id),
                                ownerCondition(input.owner)
                            )
                        )
                })
            })
        }

        markDeliveryFailed(
            id: string,
            input: HeartbeatNotificationDeliveryMarkInput
        ): ReturnType<
            HeartbeatNotificationLedgerRepositoryShape['markDeliveryFailed']
        > {
            return Effect.gen(function* () {
                const database = yield* DatabasePort
                return yield* storage(database, async () => {
                    await database.db
                        .update(heartbeatNotificationDeliveries)
                        .set({
                            status: 'failed',
                            attempts: input.attempts,
                            nextAttemptAt: input.nextAttemptAt ?? null,
                            lastError:
                                input.lastError === undefined ||
                                input.lastError === null
                                    ? null
                                    : boundedHeartbeatNotificationError(
                                          input.lastError
                                      ),
                            statusCode: input.statusCode ?? null,
                            deliveredAt: null,
                            claimOwner: null,
                            claimExpiresAt: null,
                            updatedAt: input.at,
                        })
                        .where(
                            and(
                                eq(heartbeatNotificationDeliveries.id, id),
                                ownerCondition(input.owner)
                            )
                        )
                })
            })
        }

        markDeliverySuppressed(
            id: string,
            input: HeartbeatNotificationDeliveryMarkInput
        ): ReturnType<
            HeartbeatNotificationLedgerRepositoryShape['markDeliverySuppressed']
        > {
            return Effect.gen(function* () {
                const database = yield* DatabasePort
                return yield* storage(database, async () => {
                    await database.db
                        .update(heartbeatNotificationDeliveries)
                        .set({
                            status: 'suppressed',
                            attempts: input.attempts,
                            nextAttemptAt: null,
                            lastError:
                                input.lastError === undefined ||
                                input.lastError === null
                                    ? null
                                    : boundedHeartbeatNotificationError(
                                          input.lastError
                                      ),
                            claimOwner: null,
                            claimExpiresAt: null,
                            updatedAt: input.at,
                        })
                        .where(
                            and(
                                eq(heartbeatNotificationDeliveries.id, id),
                                ownerCondition(input.owner)
                            )
                        )
                })
            })
        }

        markDeliveryNotConfigured(
            id: string,
            input: {
                readonly at: Date
                readonly error: string
                readonly owner?: string
            }
        ): ReturnType<
            HeartbeatNotificationLedgerRepositoryShape['markDeliveryNotConfigured']
        > {
            return Effect.gen(function* () {
                const database = yield* DatabasePort
                return yield* storage(database, async () => {
                    await database.db
                        .update(heartbeatNotificationDeliveries)
                        .set({
                            status: 'not_configured',
                            nextAttemptAt: null,
                            lastError: boundedHeartbeatNotificationError(
                                input.error
                            ),
                            claimOwner: null,
                            claimExpiresAt: null,
                            updatedAt: input.at,
                        })
                        .where(
                            and(
                                eq(heartbeatNotificationDeliveries.id, id),
                                ownerCondition(input.owner)
                            )
                        )
                })
            })
        }

        releaseDeliveryClaim(
            id: string,
            owner: string
        ): ReturnType<
            HeartbeatNotificationLedgerRepositoryShape['releaseDeliveryClaim']
        > {
            return Effect.gen(function* () {
                const database = yield* DatabasePort
                return yield* storage(database, async () => {
                    await database.db
                        .update(heartbeatNotificationDeliveries)
                        .set({ claimOwner: null, claimExpiresAt: null })
                        .where(
                            and(
                                eq(heartbeatNotificationDeliveries.id, id),
                                eq(
                                    heartbeatNotificationDeliveries.claimOwner,
                                    owner
                                )
                            )
                        )
                })
            })
        }

        claimDueDeliveries(
            input: Parameters<
                HeartbeatNotificationLedgerRepositoryShape['claimDueDeliveries']
            >[0]
        ): ReturnType<
            HeartbeatNotificationLedgerRepositoryShape['claimDueDeliveries']
        > {
            return Effect.gen(function* () {
                const database = yield* DatabasePort
                return yield* storage(database, () =>
                    database.db.transaction(async (tx) => {
                        const candidates = await tx
                            .select()
                            .from(heartbeatNotificationDeliveries)
                            .where(
                                and(
                                    inArray(
                                        heartbeatNotificationDeliveries.status,
                                        ['pending', 'failed']
                                    ),
                                    isNotNull(
                                        heartbeatNotificationDeliveries.nextAttemptAt
                                    ),
                                    lte(
                                        heartbeatNotificationDeliveries.nextAttemptAt,
                                        input.at
                                    ),
                                    isNotNull(
                                        heartbeatNotificationDeliveries.channelId
                                    ),
                                    ne(
                                        heartbeatNotificationDeliveries.kind,
                                        'test'
                                    ),
                                    or(
                                        isNull(
                                            heartbeatNotificationDeliveries.claimExpiresAt
                                        ),
                                        lte(
                                            heartbeatNotificationDeliveries.claimExpiresAt,
                                            input.at
                                        )
                                    )
                                )
                            )
                            .orderBy(
                                asc(
                                    heartbeatNotificationDeliveries.nextAttemptAt
                                ),
                                asc(heartbeatNotificationDeliveries.createdAt)
                            )
                            .limit(limitOf(input.limit))
                            .for('update', { skipLocked: true })
                        if (candidates.length === 0) return []
                        const ids = candidates.map((row) => row.id)
                        const expiresAt = new Date(
                            input.at.getTime() +
                                Math.max(1, Math.trunc(input.claimTtlMs))
                        )
                        const claimed = await tx
                            .update(heartbeatNotificationDeliveries)
                            .set({
                                claimOwner: input.owner,
                                claimExpiresAt: expiresAt,
                                updatedAt: input.at,
                            })
                            .where(
                                inArray(heartbeatNotificationDeliveries.id, ids)
                            )
                            .returning()
                        const monitorIds = [
                            ...new Set(claimed.map((row) => row.monitorId)),
                        ]
                        const monitors =
                            monitorIds.length === 0
                                ? []
                                : await tx
                                      .select({
                                          id: heartbeatMonitors.id,
                                          name: heartbeatMonitors.name,
                                          projectId:
                                              heartbeatMonitors.projectId,
                                          serviceId:
                                              heartbeatMonitors.serviceId,
                                      })
                                      .from(heartbeatMonitors)
                                      .where(
                                          inArray(
                                              heartbeatMonitors.id,
                                              monitorIds
                                          )
                                      )
                        const monitorById = new Map(
                            monitors.map((monitor) => [monitor.id, monitor])
                        )
                        return claimed
                            .map((row) => {
                                const monitor = monitorById.get(row.monitorId)
                                return {
                                    ...row,
                                    monitorName:
                                        monitor?.name ?? 'Heartbeat monitor',
                                    projectId: monitor?.projectId ?? null,
                                    serviceId: monitor?.serviceId ?? null,
                                }
                            })
                            .sort(
                                (left, right) =>
                                    (left.nextAttemptAt?.getTime() ?? 0) -
                                        (right.nextAttemptAt?.getTime() ?? 0) ||
                                    left.createdAt.getTime() -
                                        right.createdAt.getTime()
                            )
                    })
                )
            })
        }

        listDeliveriesForMonitor(
            monitorId: string,
            limit: number
        ): ReturnType<
            HeartbeatNotificationLedgerRepositoryShape['listDeliveriesForMonitor']
        > {
            return Effect.gen(function* () {
                const database = yield* DatabasePort
                const organizationId = currentOrganizationId()
                return yield* storage(database, () =>
                    database.db
                        .select()
                        .from(heartbeatNotificationDeliveries)
                        .where(
                            and(
                                eq(
                                    heartbeatNotificationDeliveries.organizationId,
                                    organizationId
                                ),
                                eq(
                                    heartbeatNotificationDeliveries.monitorId,
                                    monitorId
                                )
                            )
                        )
                        .orderBy(
                            desc(heartbeatNotificationDeliveries.createdAt),
                            desc(heartbeatNotificationDeliveries.id)
                        )
                        .limit(limitOf(limit))
                )
            })
        }
    }
}

/** Narrow a route row to the pure matcher's input shape. */
export function toHeartbeatNotificationRoute(
    row: HeartbeatNotificationRouteRecord
): HeartbeatNotificationRoute {
    return {
        id: row.id,
        enabled: row.enabled,
        scope: row.scope,
        projectId: row.projectId,
        serviceId: row.serviceId,
        environmentId: row.environmentId,
        eventTypes: row.eventTypes,
        severities: row.severities as readonly NotificationSeverity[],
        channelIds: row.channelIds,
    }
}
