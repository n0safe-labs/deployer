import { and, asc, desc, eq, inArray, isNull, lte, or, sql } from 'drizzle-orm'
import { Context, Effect } from 'effect'

import { alertRuleEscalationBindings } from '@deployer/schema/global/platform/alert-evaluator'
import {
    notificationRoutes,
    notificationRouteAcks,
    notificationRouteAlertRules,
    notificationRouteDigests,
    notificationRouteDigestWorkerState,
} from '@deployer/schema/global/platform/notification-route'
import {
    notificationEscalationPolicies,
    type NotificationSeverity,
} from '@deployer/schema/global/platform/notifications'
import {
    DatabasePort,
    storage,
    type StorageFailure,
} from '@deployer/shared/core/modules/database/storage'

import type { Context as EffectContext } from 'effect'

type DatabaseShape = EffectContext.Service.Shape<typeof DatabasePort>

export type NotificationRouteRow = typeof notificationRoutes.$inferSelect
export type NotificationRouteAlertRuleRow =
    typeof notificationRouteAlertRules.$inferSelect
export type NotificationRouteAckRow = typeof notificationRouteAcks.$inferSelect
export type NotificationRouteDigestRow =
    typeof notificationRouteDigests.$inferSelect
export type NotificationRouteDigestWorkerStateRow =
    typeof notificationRouteDigestWorkerState.$inferSelect

/** Counts persisted on one successful flusher tick. */
export type NotificationRouteDigestFlushCounts = {
    readonly claimed: number
    readonly flushed: number
    readonly failed: number
    readonly notConfigured: number
    readonly suppressed: number
}

export type NotificationRouteDigestClaimInput = {
    readonly owner: string
    readonly at: Date
    readonly routeId: string | null
    readonly limit: number
    readonly claimTtlMs: number
}

export type NotificationRouteDigestBacklog = {
    /** Retryable digests (same set as `listDigests`). */
    readonly pendingCount: number
    /** Retryable digests whose `due_at` is at or before the read instant. */
    readonly dueCount: number
}

export type NotificationRouteDigestWorkerTickStart = {
    readonly owner: string
    readonly at: Date
    readonly leaseTtlMs: number
}

export type NotificationRouteDigestWorkerTickFinish = {
    readonly owner: string
    readonly finishedAt: Date
    readonly error: string | null
    readonly counts: NotificationRouteDigestFlushCounts
}

/** An ack with the display names the screen needs; both may be null after a delete. */
export type NotificationRouteAckViewRow = NotificationRouteAckRow & {
    readonly routeName: string | null
    readonly escalationPolicyName: string | null
}

/** A digest with its route's current name; the route itself cascades. */
export type NotificationRouteDigestViewRow = NotificationRouteDigestRow & {
    readonly routeName: string | null
}

export type NotificationRouteWrite = {
    readonly name: string
    readonly description: string | null
    readonly enabled: boolean
    readonly scope: NotificationRouteRow['scope']
    readonly projectId: string | null
    readonly serviceId: string | null
    readonly environmentId: string | null
    readonly eventTypes: readonly string[]
    readonly severities: readonly NotificationSeverity[]
    readonly channelIds: readonly string[]
    readonly cooldownSeconds: number
    readonly escalationPolicyId: string | null
    readonly acknowledgeWithinMinutes: number
    readonly digestWindowMinutes: number
    readonly createdBy: string | null
}

export type NotificationRoutePatch = Partial<NotificationRouteWrite>

/** One row of the projection map: the rule a route created for one event type. */
export type NotificationRouteRuleLink = {
    readonly eventType: string
    readonly alertRuleId: string | null
}

export type NotificationRouteAckWrite = {
    readonly routeId: string
    readonly eventId: string
    readonly resourceKey: string
    readonly escalationPolicyId: string | null
    readonly dueAt: Date
}

export type NotificationRouteDigestWrite = {
    readonly routeId: string
    readonly eventId: string
    /** Deterministic from (route, event): a retried flush reuses the ledger key. */
    readonly deliveryEventId: string
    readonly eventType: string
    readonly severity: NotificationSeverity
    readonly title: string
    readonly body: string
    readonly resourceKey: string
    readonly projectId: string | null
    readonly link: string | null
    readonly channelIds: readonly string[]
    readonly occurredAt: Date
    readonly dueAt: Date
}

/** The states a digest may still be flushed from (manual flush or background tick). */
const RETRYABLE_DIGEST_STATUSES = [
    'pending',
    'failed',
    'not_configured',
] as const

const digestWriteCondition = (id: string, owner: string | undefined) =>
    and(
        eq(notificationRouteDigests.id, id),
        owner === undefined
            ? undefined
            : eq(notificationRouteDigests.claimOwner, owner)
    )

export type NotificationRouteRepositoryShape = {
    readonly listRoutes: () => Effect.Effect<
        NotificationRouteRow[],
        StorageFailure
    >
    readonly findRoute: (
        id: string
    ) => Effect.Effect<NotificationRouteRow | null, StorageFailure>
    readonly createRoute: (
        input: NotificationRouteWrite
    ) => Effect.Effect<NotificationRouteRow, StorageFailure>
    readonly updateRoute: (
        id: string,
        patch: NotificationRoutePatch
    ) => Effect.Effect<NotificationRouteRow | null, StorageFailure>
    readonly deleteRoute: (id: string) => Effect.Effect<boolean, StorageFailure>

    readonly listRouteAlertRules: (
        routeId: string
    ) => Effect.Effect<NotificationRouteAlertRuleRow[], StorageFailure>
    /** Replace the projection map in one transaction: no half-saved route. */
    readonly replaceRouteAlertRules: (
        routeId: string,
        links: readonly NotificationRouteRuleLink[]
    ) => Effect.Effect<void, StorageFailure>
    /**
     * Bind a projected rule to the route's escalation policy in the join the
     * existing worker reads (`alert_rule_escalation_bindings`, keyed by rule).
     */
    readonly setEscalationBinding: (
        ruleId: string,
        escalationPolicyId: string,
        at: Date
    ) => Effect.Effect<void, StorageFailure>
    /** Clear the bindings for rules that no longer have a policy or no longer exist. */
    readonly deleteEscalationBindingsForRules: (
        ruleIds: readonly string[]
    ) => Effect.Effect<void, StorageFailure>

    /** Idempotent per (route, event): returns null when the deadline already exists. */
    readonly createAck: (
        input: NotificationRouteAckWrite
    ) => Effect.Effect<NotificationRouteAckRow | null, StorageFailure>
    readonly listPendingAcks: (
        limit: number
    ) => Effect.Effect<NotificationRouteAckViewRow[], StorageFailure>
    readonly findAck: (
        id: string
    ) => Effect.Effect<NotificationRouteAckViewRow | null, StorageFailure>
    /** Only a pending ack transitions; a second call returns the acknowledged row. */
    readonly acknowledgeAck: (
        id: string,
        acknowledgedBy: string,
        at: Date
    ) => Effect.Effect<NotificationRouteAckViewRow | null, StorageFailure>
    /** A recovery closes every open deadline for the resource. */
    readonly cancelPendingAcksForResource: (
        resourceKey: string,
        at: Date
    ) => Effect.Effect<number, StorageFailure>

    /** Idempotent per (route, event): returns null when the digest already exists. */
    readonly createDigest: (
        input: NotificationRouteDigestWrite
    ) => Effect.Effect<NotificationRouteDigestRow | null, StorageFailure>
    readonly listDigests: (
        limit: number
    ) => Effect.Effect<NotificationRouteDigestViewRow[], StorageFailure>
    /** Latest digests regardless of status, for the recent-status view. */
    readonly listRecentDigests: (
        limit: number
    ) => Effect.Effect<NotificationRouteDigestViewRow[], StorageFailure>
    /** Retryable and due counts over the full table, not just the page. */
    readonly countDigests: (
        at: Date
    ) => Effect.Effect<NotificationRouteDigestBacklog, StorageFailure>
    /** Due, unflushed rows; `routeId` null flushes every route. */
    readonly listDueDigests: (
        routeId: string | null,
        at: Date,
        limit: number
    ) => Effect.Effect<NotificationRouteDigestViewRow[], StorageFailure>
    /**
     * Atomically claim due retryable rows for one owner with a TTL lease.
     *
     * The transaction locks candidate rows with `FOR UPDATE SKIP LOCKED` so two
     * replicas or a manual flush and a background tick never claim the same row.
     * Claims whose lease expired are reclaimable.
     */
    readonly claimDueDigests: (
        input: NotificationRouteDigestClaimInput
    ) => Effect.Effect<NotificationRouteDigestViewRow[], StorageFailure>
    /** Release a claim only if this owner still holds it. */
    readonly releaseDigestClaim: (
        id: string,
        owner: string
    ) => Effect.Effect<void, StorageFailure>
    /** Clear status/claim of one row, honouring the claim owner when supplied. */
    readonly markDigestFlushed: (
        id: string,
        at: Date,
        owner?: string
    ) => Effect.Effect<void, StorageFailure>
    readonly markDigestFailed: (
        id: string,
        reason: string,
        owner?: string
    ) => Effect.Effect<void, StorageFailure>
    readonly markDigestNotConfigured: (
        id: string,
        reason: string,
        owner?: string
    ) => Effect.Effect<void, StorageFailure>
    readonly markDigestSuppressed: (
        id: string,
        reason: string,
        owner?: string
    ) => Effect.Effect<void, StorageFailure>
    /** Flusher heartbeat singleton; null only if the migration row is missing. */
    readonly readDigestWorkerState: () => Effect.Effect<
        NotificationRouteDigestWorkerStateRow | null,
        StorageFailure
    >
    /** Begin a tick: record `last_started_at` and take the heartbeat lease. */
    readonly startDigestWorkerTick: (
        input: NotificationRouteDigestWorkerTickStart
    ) => Effect.Effect<void, StorageFailure>
    /**
     * Finish a tick. A success sets `last_success_at` and the counts; a failure
     * records only `last_error`/`last_finished_at` and keeps previous counts.
     */
    readonly finishDigestWorkerTick: (
        input: NotificationRouteDigestWorkerTickFinish
    ) => Effect.Effect<void, StorageFailure>
}

const limitOf = (value: number): number =>
    Math.min(Math.max(Math.trunc(value), 1), 500)

/**
 * The routing-rule store.
 *
 * It owns only the four routing tables. Channels stay in
 * `NotificationRepository`, policies in `OnCallRepository`, and the projected
 * rules in `AlertRuleRepository`; duplicating any of those reads here is how the
 * screen and the dispatcher would start disagreeing.
 */
export class NotificationRouteRepository extends Context.Service<
    NotificationRouteRepository,
    NotificationRouteRepositoryShape
>()('bff/NotificationRouteRepository') {
    static readonly live = class NotificationRouteRepositoryImpl implements NotificationRouteRepositoryShape {
        constructor(private readonly database: DatabaseShape) {}

        listRoutes(): ReturnType<
            NotificationRouteRepositoryShape['listRoutes']
        > {
            return storage(this.database, () =>
                this.database.db
                    .select()
                    .from(notificationRoutes)
                    .orderBy(
                        desc(notificationRoutes.enabled),
                        asc(notificationRoutes.name)
                    )
                    .limit(limitOf(500))
            )
        }

        findRoute(
            id: string
        ): ReturnType<NotificationRouteRepositoryShape['findRoute']> {
            return storage(this.database, async () => {
                const [row] = await this.database.db
                    .select()
                    .from(notificationRoutes)
                    .where(eq(notificationRoutes.id, id))
                    .limit(1)
                return row ?? null
            })
        }

        createRoute(
            input: NotificationRouteWrite
        ): ReturnType<NotificationRouteRepositoryShape['createRoute']> {
            return storage(this.database, async () => {
                const [row] = await this.database.db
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
                    throw new Error('notification route insert returned no row')
                return row
            })
        }

        updateRoute(
            id: string,
            patch: NotificationRoutePatch
        ): ReturnType<NotificationRouteRepositoryShape['updateRoute']> {
            return storage(this.database, async () => {
                const values: Record<string, unknown> = {
                    updatedAt: new Date(),
                }
                if (patch.name !== undefined) values.name = patch.name
                if (patch.description !== undefined)
                    values.description = patch.description
                if (patch.enabled !== undefined) values.enabled = patch.enabled
                if (patch.scope !== undefined) values.scope = patch.scope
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
                    values.digestWindowMinutes = patch.digestWindowMinutes

                const [row] = await this.database.db
                    .update(notificationRoutes)
                    .set(values)
                    .where(eq(notificationRoutes.id, id))
                    .returning()
                return row ?? null
            })
        }

        deleteRoute(
            id: string
        ): ReturnType<NotificationRouteRepositoryShape['deleteRoute']> {
            return storage(this.database, async () => {
                const rows = await this.database.db
                    .delete(notificationRoutes)
                    .where(eq(notificationRoutes.id, id))
                    .returning({ id: notificationRoutes.id })
                return rows.length > 0
            })
        }

        listRouteAlertRules(
            routeId: string
        ): ReturnType<NotificationRouteRepositoryShape['listRouteAlertRules']> {
            return storage(this.database, () =>
                this.database.db
                    .select()
                    .from(notificationRouteAlertRules)
                    .where(eq(notificationRouteAlertRules.routeId, routeId))
                    .orderBy(asc(notificationRouteAlertRules.eventType))
            )
        }

        replaceRouteAlertRules(
            routeId: string,
            links: readonly NotificationRouteRuleLink[]
        ): ReturnType<
            NotificationRouteRepositoryShape['replaceRouteAlertRules']
        > {
            return storage(this.database, () =>
                this.database.db.transaction(async (tx) => {
                    await tx
                        .delete(notificationRouteAlertRules)
                        .where(eq(notificationRouteAlertRules.routeId, routeId))
                    if (links.length === 0) return
                    await tx.insert(notificationRouteAlertRules).values(
                        links.map((link) => ({
                            routeId,
                            eventType: link.eventType,
                            alertRuleId: link.alertRuleId,
                        }))
                    )
                })
            )
        }

        setEscalationBinding(
            ruleId: string,
            escalationPolicyId: string,
            at: Date
        ): ReturnType<
            NotificationRouteRepositoryShape['setEscalationBinding']
        > {
            return storage(this.database, async () => {
                await this.database.db
                    .insert(alertRuleEscalationBindings)
                    .values({
                        ruleId,
                        escalationPolicyId,
                        createdAt: at,
                        updatedAt: at,
                    })
                    .onConflictDoUpdate({
                        target: alertRuleEscalationBindings.ruleId,
                        set: {
                            escalationPolicyId,
                            updatedAt: at,
                        },
                    })
            })
        }

        deleteEscalationBindingsForRules(
            ruleIds: readonly string[]
        ): ReturnType<
            NotificationRouteRepositoryShape['deleteEscalationBindingsForRules']
        > {
            if (ruleIds.length === 0) return Effect.void
            return storage(this.database, async () => {
                await this.database.db
                    .delete(alertRuleEscalationBindings)
                    .where(
                        inArray(alertRuleEscalationBindings.ruleId, [
                            ...ruleIds,
                        ])
                    )
            })
        }

        createAck(
            input: NotificationRouteAckWrite
        ): ReturnType<NotificationRouteRepositoryShape['createAck']> {
            return storage(this.database, async () => {
                const [row] = await this.database.db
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
                return row ?? null
            })
        }

        listPendingAcks(
            limit: number
        ): ReturnType<NotificationRouteRepositoryShape['listPendingAcks']> {
            return storage(this.database, async () => {
                const rows = await this.database.db
                    .select({
                        ack: notificationRouteAcks,
                        routeName: notificationRoutes.name,
                        escalationPolicyName:
                            notificationEscalationPolicies.name,
                    })
                    .from(notificationRouteAcks)
                    .leftJoin(
                        notificationRoutes,
                        eq(notificationRoutes.id, notificationRouteAcks.routeId)
                    )
                    .leftJoin(
                        notificationEscalationPolicies,
                        eq(
                            notificationEscalationPolicies.id,
                            notificationRouteAcks.escalationPolicyId
                        )
                    )
                    .where(eq(notificationRouteAcks.state, 'pending'))
                    .orderBy(asc(notificationRouteAcks.dueAt))
                    .limit(limitOf(limit))
                return rows.map((row) => ({
                    ...row.ack,
                    routeName: row.routeName,
                    escalationPolicyName: row.escalationPolicyName,
                }))
            })
        }

        findAck(
            id: string
        ): ReturnType<NotificationRouteRepositoryShape['findAck']> {
            return storage(this.database, async () => {
                const rows = await this.database.db
                    .select({
                        ack: notificationRouteAcks,
                        routeName: notificationRoutes.name,
                        escalationPolicyName:
                            notificationEscalationPolicies.name,
                    })
                    .from(notificationRouteAcks)
                    .leftJoin(
                        notificationRoutes,
                        eq(notificationRoutes.id, notificationRouteAcks.routeId)
                    )
                    .leftJoin(
                        notificationEscalationPolicies,
                        eq(
                            notificationEscalationPolicies.id,
                            notificationRouteAcks.escalationPolicyId
                        )
                    )
                    .where(eq(notificationRouteAcks.id, id))
                    .limit(1)
                const row = rows[0]
                if (row === undefined) return null
                return {
                    ...row.ack,
                    routeName: row.routeName,
                    escalationPolicyName: row.escalationPolicyName,
                }
            })
        }

        acknowledgeAck(
            id: string,
            acknowledgedBy: string,
            at: Date
        ): ReturnType<NotificationRouteRepositoryShape['acknowledgeAck']> {
            return storage(this.database, async () => {
                await this.database.db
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

                const rows = await this.database.db
                    .select({
                        ack: notificationRouteAcks,
                        routeName: notificationRoutes.name,
                        escalationPolicyName:
                            notificationEscalationPolicies.name,
                    })
                    .from(notificationRouteAcks)
                    .leftJoin(
                        notificationRoutes,
                        eq(notificationRoutes.id, notificationRouteAcks.routeId)
                    )
                    .leftJoin(
                        notificationEscalationPolicies,
                        eq(
                            notificationEscalationPolicies.id,
                            notificationRouteAcks.escalationPolicyId
                        )
                    )
                    .where(eq(notificationRouteAcks.id, id))
                    .limit(1)
                const row = rows[0]
                // The row is the answer either way, so a second acknowledge is
                // idempotent instead of an error.
                if (row === undefined) return null
                return {
                    ...row.ack,
                    routeName: row.routeName,
                    escalationPolicyName: row.escalationPolicyName,
                }
            })
        }

        cancelPendingAcksForResource(
            resourceKey: string,
            at: Date
        ): ReturnType<
            NotificationRouteRepositoryShape['cancelPendingAcksForResource']
        > {
            return storage(this.database, async () => {
                const rows = await this.database.db
                    .update(notificationRouteAcks)
                    .set({ state: 'cancelled', updatedAt: at })
                    .where(
                        and(
                            eq(notificationRouteAcks.resourceKey, resourceKey),
                            eq(notificationRouteAcks.state, 'pending')
                        )
                    )
                    .returning({ id: notificationRouteAcks.id })
                return rows.length
            })
        }

        createDigest(
            input: NotificationRouteDigestWrite
        ): ReturnType<NotificationRouteRepositoryShape['createDigest']> {
            return storage(this.database, async () => {
                const [row] = await this.database.db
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
                return row ?? null
            })
        }

        listDigests(
            limit: number
        ): ReturnType<NotificationRouteRepositoryShape['listDigests']> {
            return storage(this.database, async () => {
                const rows = await this.database.db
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
        }

        listRecentDigests(
            limit: number
        ): ReturnType<NotificationRouteRepositoryShape['listRecentDigests']> {
            return storage(this.database, async () => {
                const rows = await this.database.db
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
                    .orderBy(
                        desc(notificationRouteDigests.dueAt),
                        desc(notificationRouteDigests.createdAt)
                    )
                    .limit(limitOf(limit))
                return rows.map((row) => ({
                    ...row.digest,
                    routeName: row.routeName,
                }))
            })
        }

        countDigests(
            at: Date
        ): ReturnType<NotificationRouteRepositoryShape['countDigests']> {
            return storage(this.database, async () => {
                const [row] = await this.database.db
                    .select({
                        pendingCount: sql<number>`count(*)::int`,
                        dueCount: sql<number>`count(*) filter (where ${notificationRouteDigests.dueAt} <= ${at})::int`,
                    })
                    .from(notificationRouteDigests)
                    .where(
                        inArray(notificationRouteDigests.status, [
                            ...RETRYABLE_DIGEST_STATUSES,
                        ])
                    )
                return {
                    pendingCount: Number(row?.pendingCount ?? 0),
                    dueCount: Number(row?.dueCount ?? 0),
                }
            })
        }

        listDueDigests(
            routeId: string | null,
            at: Date,
            limit: number
        ): ReturnType<NotificationRouteRepositoryShape['listDueDigests']> {
            return storage(this.database, async () => {
                const rows = await this.database.db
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
                                : eq(notificationRouteDigests.routeId, routeId)
                        )
                    )
                    .orderBy(asc(notificationRouteDigests.dueAt))
                    .limit(limitOf(limit))
                return rows.map((row) => ({
                    ...row.digest,
                    routeName: row.routeName,
                }))
            })
        }

        claimDueDigests(
            input: NotificationRouteDigestClaimInput
        ): ReturnType<NotificationRouteRepositoryShape['claimDueDigests']> {
            return storage(this.database, async () => {
                return this.database.db.transaction(async (tx) => {
                    const candidates = await tx
                        .select({ id: notificationRouteDigests.id })
                        .from(notificationRouteDigests)
                        .where(
                            and(
                                inArray(notificationRouteDigests.status, [
                                    ...RETRYABLE_DIGEST_STATUSES,
                                ]),
                                lte(notificationRouteDigests.dueAt, input.at),
                                or(
                                    isNull(
                                        notificationRouteDigests.claimExpiresAt
                                    ),
                                    lte(
                                        notificationRouteDigests.claimExpiresAt,
                                        input.at
                                    )
                                ),
                                input.routeId === null
                                    ? undefined
                                    : eq(
                                          notificationRouteDigests.routeId,
                                          input.routeId
                                      )
                            )
                        )
                        .orderBy(
                            asc(notificationRouteDigests.dueAt),
                            asc(notificationRouteDigests.createdAt)
                        )
                        .limit(limitOf(input.limit))
                        .for('update', { skipLocked: true })
                    if (candidates.length === 0) return []

                    const ids = candidates.map((candidate) => candidate.id)
                    const claimExpiresAt = new Date(
                        input.at.getTime() + Math.max(1, input.claimTtlMs)
                    )
                    const claimed = await tx
                        .update(notificationRouteDigests)
                        .set({
                            claimOwner: input.owner,
                            claimExpiresAt,
                        })
                        .where(inArray(notificationRouteDigests.id, ids))
                        .returning()
                    const routeIds = [
                        ...new Set(claimed.map((row) => row.routeId)),
                    ]
                    const routeRows =
                        routeIds.length === 0
                            ? []
                            : await tx
                                  .select({
                                      id: notificationRoutes.id,
                                      name: notificationRoutes.name,
                                  })
                                  .from(notificationRoutes)
                                  .where(
                                      inArray(notificationRoutes.id, routeIds)
                                  )
                    const routeNames = new Map(
                        routeRows.map((row) => [row.id, row.name])
                    )
                    return [...claimed]
                        .sort(
                            (left, right) =>
                                left.dueAt.getTime() - right.dueAt.getTime() ||
                                left.createdAt.getTime() -
                                    right.createdAt.getTime()
                        )
                        .map((row) => ({
                            ...row,
                            routeName: routeNames.get(row.routeId) ?? null,
                        }))
                })
            })
        }

        releaseDigestClaim(
            id: string,
            owner: string
        ): ReturnType<NotificationRouteRepositoryShape['releaseDigestClaim']> {
            return storage(this.database, async () => {
                await this.database.db
                    .update(notificationRouteDigests)
                    .set({ claimOwner: null, claimExpiresAt: null })
                    .where(
                        and(
                            eq(notificationRouteDigests.id, id),
                            eq(notificationRouteDigests.claimOwner, owner)
                        )
                    )
            })
        }

        markDigestFlushed(
            id: string,
            at: Date,
            owner?: string
        ): ReturnType<NotificationRouteRepositoryShape['markDigestFlushed']> {
            return storage(this.database, async () => {
                await this.database.db
                    .update(notificationRouteDigests)
                    .set({
                        status: 'flushed',
                        deliveredAt: at,
                        lastError: null,
                        claimOwner: null,
                        claimExpiresAt: null,
                        attempts: sql`${notificationRouteDigests.attempts} + 1`,
                    })
                    .where(digestWriteCondition(id, owner))
            })
        }

        markDigestFailed(
            id: string,
            reason: string,
            owner?: string
        ): ReturnType<NotificationRouteRepositoryShape['markDigestFailed']> {
            return storage(this.database, async () => {
                await this.database.db
                    .update(notificationRouteDigests)
                    .set({
                        status: 'failed',
                        lastError: reason.slice(0, 1000),
                        claimOwner: null,
                        claimExpiresAt: null,
                        attempts: sql`${notificationRouteDigests.attempts} + 1`,
                    })
                    .where(digestWriteCondition(id, owner))
            })
        }

        markDigestNotConfigured(
            id: string,
            reason: string,
            owner?: string
        ): ReturnType<
            NotificationRouteRepositoryShape['markDigestNotConfigured']
        > {
            return storage(this.database, async () => {
                await this.database.db
                    .update(notificationRouteDigests)
                    .set({
                        status: 'not_configured',
                        lastError: reason.slice(0, 1000),
                        claimOwner: null,
                        claimExpiresAt: null,
                        attempts: sql`${notificationRouteDigests.attempts} + 1`,
                    })
                    .where(digestWriteCondition(id, owner))
            })
        }

        markDigestSuppressed(
            id: string,
            reason: string,
            owner?: string
        ): ReturnType<
            NotificationRouteRepositoryShape['markDigestSuppressed']
        > {
            return storage(this.database, async () => {
                await this.database.db
                    .update(notificationRouteDigests)
                    .set({
                        status: 'suppressed',
                        lastError: reason.slice(0, 1000),
                        claimOwner: null,
                        claimExpiresAt: null,
                        attempts: sql`${notificationRouteDigests.attempts} + 1`,
                    })
                    .where(digestWriteCondition(id, owner))
            })
        }

        readDigestWorkerState(): ReturnType<
            NotificationRouteRepositoryShape['readDigestWorkerState']
        > {
            return storage(this.database, async () => {
                const [row] = await this.database.db
                    .select()
                    .from(notificationRouteDigestWorkerState)
                    .where(eq(notificationRouteDigestWorkerState.id, 'default'))
                    .limit(1)
                return row ?? null
            })
        }

        startDigestWorkerTick(
            input: NotificationRouteDigestWorkerTickStart
        ): ReturnType<
            NotificationRouteRepositoryShape['startDigestWorkerTick']
        > {
            return storage(this.database, async () => {
                const leaseExpiresAt = new Date(
                    input.at.getTime() + Math.max(1, input.leaseTtlMs)
                )
                await this.database.db
                    .insert(notificationRouteDigestWorkerState)
                    .values({
                        id: 'default',
                        lastStartedAt: input.at,
                        leaseOwner: input.owner,
                        leaseExpiresAt,
                        updatedAt: input.at,
                    })
                    .onConflictDoUpdate({
                        target: notificationRouteDigestWorkerState.id,
                        set: {
                            lastStartedAt: input.at,
                            leaseOwner: input.owner,
                            leaseExpiresAt,
                            updatedAt: input.at,
                        },
                    })
            })
        }

        finishDigestWorkerTick(
            input: NotificationRouteDigestWorkerTickFinish
        ): ReturnType<
            NotificationRouteRepositoryShape['finishDigestWorkerTick']
        > {
            return storage(this.database, async () => {
                const values: Record<string, unknown> = {
                    lastFinishedAt: input.finishedAt,
                    lastError:
                        input.error === null
                            ? null
                            : input.error.slice(0, 2_000),
                    // Release only the heartbeat lease this owner took; a peer's
                    // active tick keeps its own lease.
                    leaseOwner: sql`case when ${notificationRouteDigestWorkerState.leaseOwner} = ${input.owner} then null else ${notificationRouteDigestWorkerState.leaseOwner} end`,
                    leaseExpiresAt: sql`case when ${notificationRouteDigestWorkerState.leaseOwner} = ${input.owner} then null else ${notificationRouteDigestWorkerState.leaseExpiresAt} end`,
                    updatedAt: input.finishedAt,
                }
                if (input.error === null) {
                    // `last_success_at` and the counts are only written by a tick
                    // that actually succeeded; a failed tick keeps the last truth.
                    values.lastSuccessAt = input.finishedAt
                    values.claimed = input.counts.claimed
                    values.flushed = input.counts.flushed
                    values.failed = input.counts.failed
                    values.notConfigured = input.counts.notConfigured
                    values.suppressed = input.counts.suppressed
                }
                await this.database.db
                    .update(notificationRouteDigestWorkerState)
                    .set(values)
                    .where(eq(notificationRouteDigestWorkerState.id, 'default'))
            })
        }
    }
}
