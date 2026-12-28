import { and, asc, desc, eq, gte, inArray } from 'drizzle-orm'
import { Context, Effect } from 'effect'

import type {
    IdentityEscalationPolicyNamesOutput,
    IdentityFindIncidentRowsByResourceKeyOutput,
    IdentityIncidentRow,
    IdentityListAlertRulesOutput,
    IdentityListEnabledEscalationPoliciesOutput,
    IdentityListFailedNotificationDeliveriesOutput,
    IdentityListIncidentAuditEntriesOutput,
    IdentityListIncidentDeliveriesOutput,
    IdentityListIncidentRowsInput,
    IdentityListIncidentRowsOutput,
} from '@deployer/identity-contracts'
import { authAuditEvents } from '@deployer/schema/global/identity/audit'
import {
    alertRules,
    notificationChannels,
    notificationDeliveries,
    notificationEscalationPolicies,
    notificationIncidents,
} from '@deployer/schema/global/platform/notifications'
import {
    DatabasePort,
    storage,
    type StorageFailure,
} from '@deployer/shared/core/modules/database/storage'

/** Row caps preserved from the BFF reads these endpoints replace. */
const LIST_ROW_CAP = 2_000
const KEY_ROW_CAP = 500
const FAILED_DELIVERY_CAP = 500

const INCIDENT_ACTIONS = [
    'incident-note',
    'incident-ack',
    'incident-close',
] as const

const toIncidentRow = (
    row: typeof notificationIncidents.$inferSelect
): IdentityIncidentRow => ({
    id: row.id,
    channelId: row.channelId,
    resourceKey: row.resourceKey,
    eventType: row.eventType,
    state: row.state,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
    notifyCount: row.notifyCount,
})

export type NotificationReadRepositoryShape = {
    readonly listIncidentRows: (
        input: IdentityListIncidentRowsInput
    ) => Effect.Effect<
        IdentityListIncidentRowsOutput,
        StorageFailure,
        DatabasePort
    >
    readonly findIncidentRowsByResourceKey: (
        resourceKey: string
    ) => Effect.Effect<
        IdentityFindIncidentRowsByResourceKeyOutput,
        StorageFailure,
        DatabasePort
    >
    readonly listIncidentDeliveries: (
        incidentRowIds: readonly string[]
    ) => Effect.Effect<
        IdentityListIncidentDeliveriesOutput,
        StorageFailure,
        DatabasePort
    >
    readonly listIncidentAuditEntries: (
        targetIds: readonly string[]
    ) => Effect.Effect<
        IdentityListIncidentAuditEntriesOutput,
        StorageFailure,
        DatabasePort
    >
    readonly listFailedNotificationDeliveries: (
        since: Date
    ) => Effect.Effect<
        IdentityListFailedNotificationDeliveriesOutput,
        StorageFailure,
        DatabasePort
    >
    readonly listAlertRules: () => Effect.Effect<
        IdentityListAlertRulesOutput,
        StorageFailure,
        DatabasePort
    >
    readonly listEnabledEscalationPolicies: () => Effect.Effect<
        IdentityListEnabledEscalationPoliciesOutput,
        StorageFailure,
        DatabasePort
    >
    readonly escalationPolicyNames: (
        ids: readonly string[]
    ) => Effect.Effect<
        IdentityEscalationPolicyNamesOutput,
        StorageFailure,
        DatabasePort
    >
}

/**
 * Read-only admin/internal queries over identity-owned notification/audit rows.
 *
 * Predicates, ordering and row caps are ported from the BFF repositories these
 * endpoints replace so the BFF screen models stay unchanged.
 */
export class NotificationReadRepository extends Context.Service<
    NotificationReadRepository,
    NotificationReadRepositoryShape
>()('identity/NotificationReadRepository') {
    static readonly live = class NotificationReadRepositoryImpl implements NotificationReadRepositoryShape {
        listIncidentRows(
            input: IdentityListIncidentRowsInput
        ): ReturnType<NotificationReadRepositoryShape['listIncidentRows']> {
            if (input.serviceIds?.length === 0) {
                return Effect.succeed({ rows: [], truncated: false })
            }
            return Effect.gen(function* () {
                const database = yield* DatabasePort
                return yield* storage(database, (db) =>
                    Effect.gen(function* () {
                        const rows = yield* db
                            .select()
                            .from(notificationIncidents)
                            .where(
                                and(
                                    input.since === null
                                        ? undefined
                                        : gte(
                                              notificationIncidents.createdAt,
                                              input.since
                                          ),
                                    input.serviceIds === undefined
                                        ? undefined
                                        : inArray(
                                              notificationIncidents.resourceKey,
                                              input.serviceIds.map(
                                                  (id) => `service:${id}`
                                              )
                                          )
                                )
                            )
                            .orderBy(desc(notificationIncidents.createdAt))
                            .limit(LIST_ROW_CAP)
                        return {
                            rows: rows.map(toIncidentRow),
                            truncated: rows.length === LIST_ROW_CAP,
                        }
                    })
                )
            })
        }

        findIncidentRowsByResourceKey(
            resourceKey: string
        ): ReturnType<
            NotificationReadRepositoryShape['findIncidentRowsByResourceKey']
        > {
            return Effect.gen(function* () {
                const database = yield* DatabasePort
                return yield* storage(database, (db) =>
                    Effect.gen(function* () {
                        const rows = yield* db
                            .select()
                            .from(notificationIncidents)
                            .where(
                                eq(
                                    notificationIncidents.resourceKey,
                                    resourceKey
                                )
                            )
                            .orderBy(
                                asc(notificationIncidents.createdAt),
                                asc(notificationIncidents.id)
                            )
                            .limit(KEY_ROW_CAP)
                        return { rows: rows.map(toIncidentRow) }
                    })
                )
            })
        }

        listIncidentDeliveries(
            incidentRowIds: readonly string[]
        ): ReturnType<
            NotificationReadRepositoryShape['listIncidentDeliveries']
        > {
            if (incidentRowIds.length === 0) {
                return Effect.succeed({ deliveries: [] })
            }
            return Effect.gen(function* () {
                const database = yield* DatabasePort
                return yield* storage(database, (db) =>
                    Effect.gen(function* () {
                        const rows = yield* db
                            .select({
                                id: notificationDeliveries.id,
                                channelId: notificationDeliveries.channelId,
                                channelName: notificationChannels.name,
                                status: notificationDeliveries.status,
                                statusCode: notificationDeliveries.statusCode,
                                error: notificationDeliveries.error,
                                createdAt: notificationDeliveries.createdAt,
                            })
                            .from(notificationDeliveries)
                            .leftJoin(
                                notificationChannels,
                                eq(
                                    notificationChannels.id,
                                    notificationDeliveries.channelId
                                )
                            )
                            .where(
                                inArray(notificationDeliveries.incidentId, [
                                    ...incidentRowIds,
                                ])
                            )
                            .orderBy(desc(notificationDeliveries.createdAt))
                        return {
                            deliveries: rows.map((row) => ({
                                ...row,
                                channelName: row.channelName ?? null,
                            })),
                        }
                    })
                )
            })
        }

        listIncidentAuditEntries(
            targetIds: readonly string[]
        ): ReturnType<
            NotificationReadRepositoryShape['listIncidentAuditEntries']
        > {
            if (targetIds.length === 0) {
                return Effect.succeed({ entries: [] })
            }
            return Effect.gen(function* () {
                const database = yield* DatabasePort
                return yield* storage(database, (db) =>
                    Effect.gen(function* () {
                        const entries = yield* db
                            .select({
                                id: authAuditEvents.id,
                                action: authAuditEvents.action,
                                actorId: authAuditEvents.actorId,
                                targetId: authAuditEvents.targetId,
                                detail: authAuditEvents.detail,
                                createdAt: authAuditEvents.createdAt,
                            })
                            .from(authAuditEvents)
                            .where(
                                and(
                                    inArray(authAuditEvents.targetId, [
                                        ...targetIds,
                                    ]),
                                    inArray(authAuditEvents.action, [
                                        ...INCIDENT_ACTIONS,
                                    ])
                                )
                            )
                            .orderBy(asc(authAuditEvents.id))
                        return { entries }
                    })
                )
            })
        }

        listFailedNotificationDeliveries(
            since: Date
        ): ReturnType<
            NotificationReadRepositoryShape['listFailedNotificationDeliveries']
        > {
            return Effect.gen(function* () {
                const database = yield* DatabasePort
                return yield* storage(database, (db) =>
                    Effect.gen(function* () {
                        const rows = yield* db
                            .select({
                                id: notificationDeliveries.id,
                                channelId: notificationDeliveries.channelId,
                                channelName: notificationChannels.name,
                                resourceKey: notificationIncidents.resourceKey,
                                error: notificationDeliveries.error,
                                statusCode: notificationDeliveries.statusCode,
                                createdAt: notificationDeliveries.createdAt,
                            })
                            .from(notificationDeliveries)
                            .leftJoin(
                                notificationChannels,
                                eq(
                                    notificationChannels.id,
                                    notificationDeliveries.channelId
                                )
                            )
                            .leftJoin(
                                notificationIncidents,
                                eq(
                                    notificationIncidents.id,
                                    notificationDeliveries.incidentId
                                )
                            )
                            .where(
                                and(
                                    eq(
                                        notificationDeliveries.status,
                                        'failed'
                                    ),
                                    gte(
                                        notificationDeliveries.createdAt,
                                        since
                                    )
                                )
                            )
                            .orderBy(desc(notificationDeliveries.createdAt))
                            .limit(FAILED_DELIVERY_CAP)
                        return {
                            deliveries: rows.map((row) => ({
                                ...row,
                                channelName: row.channelName ?? null,
                                resourceKey: row.resourceKey ?? null,
                            })),
                        }
                    })
                )
            })
        }

        listAlertRules(): ReturnType<
            NotificationReadRepositoryShape['listAlertRules']
        > {
            return Effect.gen(function* () {
                const database = yield* DatabasePort
                return yield* storage(database, (db) =>
                    Effect.gen(function* () {
                        const rows = yield* db
                            .select({
                                id: alertRules.id,
                                name: alertRules.name,
                                description: alertRules.description,
                                scope: alertRules.scope,
                                projectId: alertRules.projectId,
                                serviceId: alertRules.serviceId,
                                environmentId: alertRules.environmentId,
                                conditionKind: alertRules.conditionKind,
                                eventType: alertRules.eventType,
                                metric: alertRules.metric,
                                comparator: alertRules.comparator,
                                threshold: alertRules.threshold,
                                durationSeconds: alertRules.durationSeconds,
                                severity: alertRules.severity,
                                routing: alertRules.routing,
                                labels: alertRules.labels,
                                cooldownSeconds: alertRules.cooldownSeconds,
                                enabled: alertRules.enabled,
                                createdBy: alertRules.createdBy,
                                createdAt: alertRules.createdAt,
                                updatedAt: alertRules.updatedAt,
                            })
                            .from(alertRules)
                            .orderBy(asc(alertRules.name))
                        return { rules: rows }
                    })
                )
            })
        }

        listEnabledEscalationPolicies(): ReturnType<
            NotificationReadRepositoryShape['listEnabledEscalationPolicies']
        > {
            return Effect.gen(function* () {
                const database = yield* DatabasePort
                return yield* storage(database, (db) =>
                    Effect.gen(function* () {
                        const policies = yield* db
                            .select({
                                id: notificationEscalationPolicies.id,
                                name: notificationEscalationPolicies.name,
                                isDefault:
                                    notificationEscalationPolicies.isDefault,
                            })
                            .from(notificationEscalationPolicies)
                            .where(
                                eq(notificationEscalationPolicies.enabled, true)
                            )
                            .orderBy(
                                desc(notificationEscalationPolicies.isDefault),
                                asc(notificationEscalationPolicies.name)
                            )
                        return { policies }
                    })
                )
            })
        }

        escalationPolicyNames(
            ids: readonly string[]
        ): ReturnType<
            NotificationReadRepositoryShape['escalationPolicyNames']
        > {
            if (ids.length === 0) {
                return Effect.succeed({ policies: [] })
            }
            return Effect.gen(function* () {
                const database = yield* DatabasePort
                return yield* storage(database, (db) =>
                    Effect.gen(function* () {
                        const policies = yield* db
                            .select({
                                id: notificationEscalationPolicies.id,
                                name: notificationEscalationPolicies.name,
                            })
                            .from(notificationEscalationPolicies)
                            .where(
                                inArray(notificationEscalationPolicies.id, [
                                    ...ids,
                                ])
                            )
                        return { policies }
                    })
                )
            })
        }
    }
}
