import { and, asc, desc, eq, inArray, lte, sql } from 'drizzle-orm'
import { Context, Effect } from 'effect'

import type {
    IdentityNotificationRouteAckRow,
    IdentityNotificationRouteAckViewRow,
    IdentityNotificationRouteAckWrite,
    IdentityNotificationRouteAlertRuleRow,
    IdentityNotificationRouteDigestRow,
    IdentityNotificationRouteDigestViewRow,
    IdentityNotificationRouteDigestWrite,
    IdentityNotificationRoutePatch,
    IdentityNotificationRouteRow,
    IdentityNotificationRouteRuleLink,
    IdentityNotificationRouteWrite,
} from '@deployer/identity-contracts'
import {
    notificationRouteAcks,
    notificationRouteAlertRules,
    notificationRouteDigests,
    notificationRoutes,
} from '@deployer/schema/global/platform/notification-route'
import { alertRuleEscalationBindings } from '@deployer/schema/global/platform/alert-evaluator'
import { notificationEscalationPolicies } from '@deployer/schema/global/platform/notifications'
import {
    DatabasePort,
    databaseTransaction,
    storage,
    StorageFailure,
} from '@deployer/shared/core/modules/database/storage'

const RETRYABLE_DIGEST_STATUSES = [
    'pending',
    'failed',
    'not_configured',
] as const
const limitOf = (value: number): number =>
    Math.min(Math.max(Math.trunc(value), 1), 500)
const distinctPolicyIds = (
    rows: readonly { readonly escalationPolicyId: string | null }[]
): string[] => [
    ...new Set(
        rows
            .map((row) => row.escalationPolicyId)
            .filter((id): id is string => id !== null)
    ),
]

export type NotificationRouteRepositoryShape = {
    readonly listRoutes: () => Effect.Effect<
        IdentityNotificationRouteRow[],
        StorageFailure,
        DatabasePort
    >
    readonly findRoute: (
        id: string
    ) => Effect.Effect<
        IdentityNotificationRouteRow | null,
        StorageFailure,
        DatabasePort
    >
    readonly createRoute: (
        input: IdentityNotificationRouteWrite
    ) => Effect.Effect<
        IdentityNotificationRouteRow,
        StorageFailure,
        DatabasePort
    >
    readonly updateRoute: (
        id: string,
        patch: IdentityNotificationRoutePatch
    ) => Effect.Effect<
        IdentityNotificationRouteRow | null,
        StorageFailure,
        DatabasePort
    >
    readonly deleteRoute: (
        id: string
    ) => Effect.Effect<boolean, StorageFailure, DatabasePort>
    readonly listRouteAlertRules: (
        routeId: string
    ) => Effect.Effect<
        IdentityNotificationRouteAlertRuleRow[],
        StorageFailure,
        DatabasePort
    >
    readonly replaceRouteAlertRules: (
        routeId: string,
        links: readonly IdentityNotificationRouteRuleLink[]
    ) => Effect.Effect<void, StorageFailure, DatabasePort>
    readonly setEscalationBinding: (
        ruleId: string,
        escalationPolicyId: string,
        at: Date
    ) => Effect.Effect<void, StorageFailure, DatabasePort>
    readonly deleteEscalationBindingsForRules: (
        ruleIds: readonly string[]
    ) => Effect.Effect<void, StorageFailure, DatabasePort>
    readonly listEscalationBindings: () => Effect.Effect<
        { readonly ruleId: string; readonly escalationPolicyId: string }[],
        StorageFailure,
        DatabasePort
    >
    readonly createAck: (
        input: IdentityNotificationRouteAckWrite
    ) => Effect.Effect<
        IdentityNotificationRouteAckRow | null,
        StorageFailure,
        DatabasePort
    >
    readonly listPendingAcks: (
        limit: number
    ) => Effect.Effect<
        IdentityNotificationRouteAckViewRow[],
        StorageFailure,
        DatabasePort
    >
    readonly findAck: (
        id: string
    ) => Effect.Effect<
        IdentityNotificationRouteAckViewRow | null,
        StorageFailure,
        DatabasePort
    >
    readonly acknowledgeAck: (
        id: string,
        acknowledgedBy: string,
        at: Date
    ) => Effect.Effect<
        IdentityNotificationRouteAckViewRow | null,
        StorageFailure,
        DatabasePort
    >
    readonly cancelPendingAcksForResource: (
        resourceKey: string,
        at: Date
    ) => Effect.Effect<number, StorageFailure, DatabasePort>
    readonly createDigest: (
        input: IdentityNotificationRouteDigestWrite
    ) => Effect.Effect<
        IdentityNotificationRouteDigestRow | null,
        StorageFailure,
        DatabasePort
    >
    readonly listDigests: (
        limit: number
    ) => Effect.Effect<
        IdentityNotificationRouteDigestViewRow[],
        StorageFailure,
        DatabasePort
    >
    readonly listDueDigests: (
        routeId: string | null,
        at: Date,
        limit: number
    ) => Effect.Effect<
        IdentityNotificationRouteDigestViewRow[],
        StorageFailure,
        DatabasePort
    >
    readonly markDigestFlushed: (
        id: string,
        at: Date
    ) => Effect.Effect<void, StorageFailure, DatabasePort>
    readonly markDigestFailed: (
        id: string,
        reason: string
    ) => Effect.Effect<void, StorageFailure, DatabasePort>
    readonly markDigestNotConfigured: (
        id: string,
        reason: string
    ) => Effect.Effect<void, StorageFailure, DatabasePort>
    readonly markDigestSuppressed: (
        id: string,
        reason: string
    ) => Effect.Effect<void, StorageFailure, DatabasePort>
}

function escalationPolicyNamesOf(
    ids: readonly string[]
): Effect.Effect<ReadonlyMap<string, string>, StorageFailure, DatabasePort> {
    if (ids.length === 0) return Effect.succeed(new Map())
    return Effect.gen(function* () {
        const database = yield* DatabasePort
        return yield* storage(database, (db) =>
            Effect.gen(function* () {
                const rows = yield* db
                    .select({
                        id: notificationEscalationPolicies.id,
                        name: notificationEscalationPolicies.name,
                    })
                    .from(notificationEscalationPolicies)
                    .where(inArray(notificationEscalationPolicies.id, [...ids]))
                return new Map(
                    rows.map((row): [string, string] => [row.id, row.name])
                )
            })
        )
    })
}

/** Identity owns the notification route, rule-link, ack and digest rows. */
export class NotificationRouteRepository extends Context.Service<
    NotificationRouteRepository,
    NotificationRouteRepositoryShape
>()('identity/NotificationRouteRepository') {
    static readonly live = class NotificationRouteRepositoryImpl implements NotificationRouteRepositoryShape {
        listRoutes(): ReturnType<
            NotificationRouteRepositoryShape['listRoutes']
        > {
            return Effect.gen(function* () {
                const database = yield* DatabasePort
                return yield* storage(database, (db) =>
                    db
                        .select()
                        .from(notificationRoutes)
                        .orderBy(
                            desc(notificationRoutes.enabled),
                            asc(notificationRoutes.name)
                        )
                        .limit(limitOf(500))
                )
            })
        }
        findRoute(
            id: string
        ): ReturnType<NotificationRouteRepositoryShape['findRoute']> {
            return Effect.gen(function* () {
                const database = yield* DatabasePort
                return yield* storage(database, (db) =>
                    db
                        .select()
                        .from(notificationRoutes)
                        .where(eq(notificationRoutes.id, id))
                        .limit(1)
                        .pipe(Effect.map(([row]) => row ?? null))
                )
            })
        }
        createRoute(
            input: IdentityNotificationRouteWrite
        ): ReturnType<NotificationRouteRepositoryShape['createRoute']> {
            return Effect.gen(function* () {
                const database = yield* DatabasePort
                return yield* storage(database, (db) =>
                    Effect.gen(function* () {
                        const [row] = yield* db
                            .insert(notificationRoutes)
                            .values({
                                name: input.name,
                                description: input.description,
                                enabled: input.enabled,
                                scope: input.scope,
                                projectId: input.projectId,
                                serviceId: input.serviceId,
                                environmentId: input.environmentId,
                                eventTypes: [...input.eventTypes],
                                severities: [...input.severities],
                                channelIds: [...input.channelIds],
                                cooldownSeconds: input.cooldownSeconds,
                                escalationPolicyId: input.escalationPolicyId,
                                acknowledgeWithinMinutes:
                                    input.acknowledgeWithinMinutes,
                                digestWindowMinutes: input.digestWindowMinutes,
                                createdBy: input.createdBy,
                            })
                            .returning()
                        if (row === undefined)
                            return yield* Effect.fail(
                                new StorageFailure({
                                    cause: new Error(
                                        'notification route insert returned no row'
                                    ),
                                })
                            )
                        return row
                    })
                )
            })
        }
        updateRoute(
            id: string,
            patch: IdentityNotificationRoutePatch
        ): ReturnType<NotificationRouteRepositoryShape['updateRoute']> {
            return Effect.gen(function* () {
                const database = yield* DatabasePort
                return yield* storage(database, (db) =>
                    Effect.gen(function* () {
                        const values: Record<string, unknown> = {
                            updatedAt: new Date(),
                        }
                        if (patch.name !== undefined) values.name = patch.name
                        if (patch.description !== undefined)
                            values.description = patch.description
                        if (patch.enabled !== undefined)
                            values.enabled = patch.enabled
                        if (patch.scope !== undefined)
                            values.scope = patch.scope
                        if (patch.projectId !== undefined)
                            values.projectId = patch.projectId
                        if (patch.serviceId !== undefined)
                            values.serviceId = patch.serviceId
                        if (patch.environmentId !== undefined)
                            values.environmentId = patch.environmentId
                        if (patch.eventTypes !== undefined)
                            values.eventTypes = [...patch.eventTypes]
                        if (patch.severities !== undefined)
                            values.severities = [...patch.severities]
                        if (patch.channelIds !== undefined)
                            values.channelIds = [...patch.channelIds]
                        if (patch.cooldownSeconds !== undefined)
                            values.cooldownSeconds = patch.cooldownSeconds
                        if (patch.escalationPolicyId !== undefined)
                            values.escalationPolicyId = patch.escalationPolicyId
                        if (patch.acknowledgeWithinMinutes !== undefined)
                            values.acknowledgeWithinMinutes =
                                patch.acknowledgeWithinMinutes
                        if (patch.digestWindowMinutes !== undefined)
                            values.digestWindowMinutes =
                                patch.digestWindowMinutes
                        const [row] = yield* db
                            .update(notificationRoutes)
                            .set(values)
                            .where(eq(notificationRoutes.id, id))
                            .returning()
                        return row ?? null
                    })
                )
            })
        }
        deleteRoute(
            id: string
        ): ReturnType<NotificationRouteRepositoryShape['deleteRoute']> {
            return Effect.gen(function* () {
                const database = yield* DatabasePort
                return yield* storage(database, (db) =>
                    db
                        .delete(notificationRoutes)
                        .where(eq(notificationRoutes.id, id))
                        .returning({ id: notificationRoutes.id })
                        .pipe(Effect.map((rows) => rows.length > 0))
                )
            })
        }
        listRouteAlertRules(
            routeId: string
        ): ReturnType<NotificationRouteRepositoryShape['listRouteAlertRules']> {
            return Effect.gen(function* () {
                const database = yield* DatabasePort
                return yield* storage(database, (db) =>
                    db
                        .select()
                        .from(notificationRouteAlertRules)
                        .where(eq(notificationRouteAlertRules.routeId, routeId))
                        .orderBy(asc(notificationRouteAlertRules.eventType))
                )
            })
        }
        replaceRouteAlertRules(
            routeId: string,
            links: readonly IdentityNotificationRouteRuleLink[]
        ): ReturnType<
            NotificationRouteRepositoryShape['replaceRouteAlertRules']
        > {
            return Effect.gen(function* () {
                const database = yield* DatabasePort
                yield* databaseTransaction(database, (tx) =>
                    Effect.gen(function* () {
                        yield* tx
                            .delete(notificationRouteAlertRules)
                            .where(
                                eq(notificationRouteAlertRules.routeId, routeId)
                            )
                        if (links.length === 0) return
                        yield* tx.insert(notificationRouteAlertRules).values(
                            links.map((link) => ({
                                routeId,
                                eventType: link.eventType,
                                alertRuleId: link.alertRuleId,
                            }))
                        )
                    })
                ).pipe(Effect.asVoid)
            })
        }
        setEscalationBinding(
            ruleId: string,
            escalationPolicyId: string,
            at: Date
        ): ReturnType<
            NotificationRouteRepositoryShape['setEscalationBinding']
        > {
            return Effect.gen(function* () {
                const database = yield* DatabasePort
                yield* storage(database, (db) =>
                    db
                        .insert(alertRuleEscalationBindings)
                        .values({
                            ruleId,
                            escalationPolicyId,
                            createdAt: at,
                            updatedAt: at,
                        })
                        .onConflictDoUpdate({
                            target: alertRuleEscalationBindings.ruleId,
                            set: { escalationPolicyId, updatedAt: at },
                        })
                        .pipe(Effect.asVoid)
                )
            })
        }
        deleteEscalationBindingsForRules(
            ruleIds: readonly string[]
        ): ReturnType<
            NotificationRouteRepositoryShape['deleteEscalationBindingsForRules']
        > {
            if (ruleIds.length === 0) return Effect.void
            return Effect.gen(function* () {
                const database = yield* DatabasePort
                yield* storage(database, (db) =>
                    db
                        .delete(alertRuleEscalationBindings)
                        .where(
                            inArray(alertRuleEscalationBindings.ruleId, [
                                ...ruleIds,
                            ])
                        )
                        .pipe(Effect.asVoid)
                )
            })
        }
        listEscalationBindings(): ReturnType<
            NotificationRouteRepositoryShape['listEscalationBindings']
        > {
            return Effect.gen(function* () {
                const database = yield* DatabasePort
                return yield* storage(database, (db) =>
                    db
                        .select({
                            ruleId: alertRuleEscalationBindings.ruleId,
                            escalationPolicyId:
                                alertRuleEscalationBindings.escalationPolicyId,
                        })
                        .from(alertRuleEscalationBindings)
                )
            })
        }
        createAck(
            input: IdentityNotificationRouteAckWrite
        ): ReturnType<NotificationRouteRepositoryShape['createAck']> {
            return Effect.gen(function* () {
                const database = yield* DatabasePort
                return yield* storage(database, (db) =>
                    db
                        .insert(notificationRouteAcks)
                        .values({
                            routeId: input.routeId,
                            eventId: input.eventId,
                            resourceKey: input.resourceKey,
                            escalationPolicyId: input.escalationPolicyId,
                            dueAt: input.dueAt,
                        })
                        .onConflictDoNothing()
                        .returning()
                        .pipe(Effect.map(([row]) => row ?? null))
                )
            })
        }
        listPendingAcks(
            limit: number
        ): ReturnType<NotificationRouteRepositoryShape['listPendingAcks']> {
            return Effect.gen(function* () {
                const database = yield* DatabasePort
                const rows = yield* storage(database, (db) =>
                    db
                        .select({
                            ack: notificationRouteAcks,
                            routeName: notificationRoutes.name,
                        })
                        .from(notificationRouteAcks)
                        .leftJoin(
                            notificationRoutes,
                            eq(
                                notificationRoutes.id,
                                notificationRouteAcks.routeId
                            )
                        )
                        .where(eq(notificationRouteAcks.state, 'pending'))
                        .orderBy(asc(notificationRouteAcks.dueAt))
                        .limit(limitOf(limit))
                )
                const names = yield* escalationPolicyNamesOf(
                    distinctPolicyIds(rows.map((row) => row.ack))
                )
                return rows.map((row) => ({
                    ...row.ack,
                    routeName: row.routeName,
                    escalationPolicyName:
                        row.ack.escalationPolicyId === null
                            ? null
                            : (names.get(row.ack.escalationPolicyId) ?? null),
                }))
            })
        }
        findAck(
            id: string
        ): ReturnType<NotificationRouteRepositoryShape['findAck']> {
            return Effect.gen(function* () {
                const database = yield* DatabasePort
                const rows = yield* storage(database, (db) =>
                    db
                        .select({
                            ack: notificationRouteAcks,
                            routeName: notificationRoutes.name,
                        })
                        .from(notificationRouteAcks)
                        .leftJoin(
                            notificationRoutes,
                            eq(
                                notificationRoutes.id,
                                notificationRouteAcks.routeId
                            )
                        )
                        .where(eq(notificationRouteAcks.id, id))
                        .limit(1)
                )
                const row = rows[0]
                if (row === undefined) return null
                const names = yield* escalationPolicyNamesOf(
                    distinctPolicyIds([row.ack])
                )
                return {
                    ...row.ack,
                    routeName: row.routeName,
                    escalationPolicyName:
                        row.ack.escalationPolicyId === null
                            ? null
                            : (names.get(row.ack.escalationPolicyId) ?? null),
                }
            })
        }
        acknowledgeAck(
            id: string,
            acknowledgedBy: string,
            at: Date
        ): ReturnType<NotificationRouteRepositoryShape['acknowledgeAck']> {
            return Effect.gen(function* () {
                const database = yield* DatabasePort
                yield* storage(database, (db) =>
                    db
                        .update(notificationRouteAcks)
                        .set({
                            state: 'acknowledged',
                            acknowledgedAt: at,
                            acknowledgedBy,
                            updatedAt: at,
                        })
                        .where(
                            and(
                                eq(notificationRouteAcks.id, id),
                                eq(notificationRouteAcks.state, 'pending')
                            )
                        )
                        .pipe(Effect.asVoid)
                )
                const rows = yield* storage(database, (db) =>
                    db
                        .select({
                            ack: notificationRouteAcks,
                            routeName: notificationRoutes.name,
                        })
                        .from(notificationRouteAcks)
                        .leftJoin(
                            notificationRoutes,
                            eq(
                                notificationRoutes.id,
                                notificationRouteAcks.routeId
                            )
                        )
                        .where(eq(notificationRouteAcks.id, id))
                        .limit(1)
                )
                const row = rows[0]
                if (row === undefined) return null
                const names = yield* escalationPolicyNamesOf(
                    distinctPolicyIds([row.ack])
                )
                return {
                    ...row.ack,
                    routeName: row.routeName,
                    escalationPolicyName:
                        row.ack.escalationPolicyId === null
                            ? null
                            : (names.get(row.ack.escalationPolicyId) ?? null),
                }
            })
        }
        cancelPendingAcksForResource(
            resourceKey: string,
            at: Date
        ): ReturnType<
            NotificationRouteRepositoryShape['cancelPendingAcksForResource']
        > {
            return Effect.gen(function* () {
                const database = yield* DatabasePort
                return yield* storage(database, (db) =>
                    db
                        .update(notificationRouteAcks)
                        .set({ state: 'cancelled', updatedAt: at })
                        .where(
                            and(
                                eq(
                                    notificationRouteAcks.resourceKey,
                                    resourceKey
                                ),
                                eq(notificationRouteAcks.state, 'pending')
                            )
                        )
                        .returning({ id: notificationRouteAcks.id })
                        .pipe(Effect.map((rows) => rows.length))
                )
            })
        }
        createDigest(
            input: IdentityNotificationRouteDigestWrite
        ): ReturnType<NotificationRouteRepositoryShape['createDigest']> {
            return Effect.gen(function* () {
                const database = yield* DatabasePort
                return yield* storage(database, (db) =>
                    db
                        .insert(notificationRouteDigests)
                        .values({
                            routeId: input.routeId,
                            eventId: input.eventId,
                            deliveryEventId: input.deliveryEventId,
                            eventType: input.eventType,
                            severity: input.severity,
                            title: input.title,
                            body: input.body,
                            resourceKey: input.resourceKey,
                            projectId: input.projectId,
                            link: input.link,
                            channelIds: [...input.channelIds],
                            occurredAt: input.occurredAt,
                            dueAt: input.dueAt,
                        })
                        .onConflictDoNothing()
                        .returning()
                        .pipe(Effect.map(([row]) => row ?? null))
                )
            })
        }
        listDigests(
            limit: number
        ): ReturnType<NotificationRouteRepositoryShape['listDigests']> {
            return Effect.gen(function* () {
                const database = yield* DatabasePort
                return yield* storage(database, (db) =>
                    Effect.gen(function* () {
                        const rows = yield* db
                            .select({
                                digest: notificationRouteDigests,
                                routeName: notificationRoutes.name,
                            })
                            .from(notificationRouteDigests)
                            .leftJoin(
                                notificationRoutes,
                                eq(
                                    notificationRoutes.id,
                                    notificationRouteDigests.routeId
                                )
                            )
                            .where(
                                inArray(notificationRouteDigests.status, [
                                    ...RETRYABLE_DIGEST_STATUSES,
                                ])
                            )
                            .orderBy(asc(notificationRouteDigests.dueAt))
                            .limit(limitOf(limit))
                        return rows.map((row) => ({
                            ...row.digest,
                            routeName: row.routeName,
                        }))
                    })
                )
            })
        }
        listDueDigests(
            routeId: string | null,
            at: Date,
            limit: number
        ): ReturnType<NotificationRouteRepositoryShape['listDueDigests']> {
            return Effect.gen(function* () {
                const database = yield* DatabasePort
                return yield* storage(database, (db) =>
                    Effect.gen(function* () {
                        const rows = yield* db
                            .select({
                                digest: notificationRouteDigests,
                                routeName: notificationRoutes.name,
                            })
                            .from(notificationRouteDigests)
                            .leftJoin(
                                notificationRoutes,
                                eq(
                                    notificationRoutes.id,
                                    notificationRouteDigests.routeId
                                )
                            )
                            .where(
                                and(
                                    inArray(notificationRouteDigests.status, [
                                        ...RETRYABLE_DIGEST_STATUSES,
                                    ]),
                                    lte(notificationRouteDigests.dueAt, at),
                                    routeId === null
                                        ? undefined
                                        : eq(
                                              notificationRouteDigests.routeId,
                                              routeId
                                          )
                                )
                            )
                            .orderBy(asc(notificationRouteDigests.dueAt))
                            .limit(limitOf(limit))
                        return rows.map((row) => ({
                            ...row.digest,
                            routeName: row.routeName,
                        }))
                    })
                )
            })
        }
        markDigestFlushed(
            id: string,
            at: Date
        ): ReturnType<NotificationRouteRepositoryShape['markDigestFlushed']> {
            return Effect.gen(function* () {
                const database = yield* DatabasePort
                yield* storage(database, (db) =>
                    db
                        .update(notificationRouteDigests)
                        .set({
                            status: 'flushed',
                            deliveredAt: at,
                            lastError: null,
                            attempts: sql`${notificationRouteDigests.attempts} + 1`,
                        })
                        .where(eq(notificationRouteDigests.id, id))
                        .pipe(Effect.asVoid)
                )
            })
        }
        markDigestFailed(
            id: string,
            reason: string
        ): ReturnType<NotificationRouteRepositoryShape['markDigestFailed']> {
            return Effect.gen(function* () {
                const database = yield* DatabasePort
                yield* storage(database, (db) =>
                    db
                        .update(notificationRouteDigests)
                        .set({
                            status: 'failed',
                            lastError: reason.slice(0, 1000),
                            attempts: sql`${notificationRouteDigests.attempts} + 1`,
                        })
                        .where(eq(notificationRouteDigests.id, id))
                        .pipe(Effect.asVoid)
                )
            })
        }
        markDigestNotConfigured(
            id: string,
            reason: string
        ): ReturnType<
            NotificationRouteRepositoryShape['markDigestNotConfigured']
        > {
            return Effect.gen(function* () {
                const database = yield* DatabasePort
                yield* storage(database, (db) =>
                    db
                        .update(notificationRouteDigests)
                        .set({
                            status: 'not_configured',
                            lastError: reason.slice(0, 1000),
                            attempts: sql`${notificationRouteDigests.attempts} + 1`,
                        })
                        .where(eq(notificationRouteDigests.id, id))
                        .pipe(Effect.asVoid)
                )
            })
        }
        markDigestSuppressed(
            id: string,
            reason: string
        ): ReturnType<
            NotificationRouteRepositoryShape['markDigestSuppressed']
        > {
            return Effect.gen(function* () {
                const database = yield* DatabasePort
                yield* storage(database, (db) =>
                    db
                        .update(notificationRouteDigests)
                        .set({
                            status: 'suppressed',
                            lastError: reason.slice(0, 1000),
                            attempts: sql`${notificationRouteDigests.attempts} + 1`,
                        })
                        .where(eq(notificationRouteDigests.id, id))
                        .pipe(Effect.asVoid)
                )
            })
        }
    }
}
