import {
    and,
    asc,
    desc,
    eq,
    inArray,
    isNull,
    lt,
    notInArray,
    or,
    sql,
} from 'drizzle-orm'
import { Context, Effect } from 'effect'

import {
    alertEvaluatorState,
    alertRuleConditionStates,
    alertRuleConditions,
    alertRuleEscalationBindings,
} from '@deployer/schema/global/platform/alert-evaluator'
import {
    alertRules,
    notificationEscalationPolicies,
} from '@deployer/schema/global/platform/notifications'
import {
    DatabasePort,
    storage,
    type StorageFailure,
} from '@deployer/shared/core/modules/database/storage'
import type { MetricConditionInput } from '@deployer/shared/core/modules/notifications/alert-rules/alert-rules'
import type { AlertRuleRow } from '@deployer/shared/core/modules/notifications/index'

/** One stored condition row, exactly as the table returns it. */
export type AlertRuleConditionRow = typeof alertRuleConditions.$inferSelect

/** One stored per-condition duration state. */
export type AlertRuleConditionStateRow =
    typeof alertRuleConditionStates.$inferSelect

/** The evaluator's heartbeat/lease row. */
export type AlertEvaluatorStateRow = typeof alertEvaluatorState.$inferSelect

/** One rule together with its AND list and escalation binding. */
export type AlertRuleWithConditions = {
    readonly rule: AlertRuleRow
    readonly conditions: readonly AlertRuleConditionRow[]
    readonly escalationPolicyId: string | null
}

/** One condition observation the evaluator persists. */
export type AlertRuleConditionObservation = {
    readonly ruleId: string
    readonly conditionId: string
    readonly conditionSince: Date
    readonly lastValue: number | null
    readonly lastSeenAt: Date
}

/** What one finished tick writes: counts, the snapshot and the cleared lease. */
export type AlertEvaluatorRunResult = {
    readonly owner: string
    readonly startedAt: Date
    readonly finishedAt: Date
    readonly error: string | null
    readonly evaluatedRules: number
    readonly activeMatches: number
    readonly lastMatches: readonly unknown[]
}

export type AlertEvaluatorRepositoryShape = {
    /** Every rule with its ordered conditions and escalation binding. */
    readonly listRulesWithConditions: () => Effect.Effect<
        AlertRuleWithConditions[],
        StorageFailure,
        DatabasePort
    >
    /** One rule's conditions, in `position` order. */
    readonly listConditionsFor: (
        ruleId: string
    ) => Effect.Effect<AlertRuleConditionRow[], StorageFailure, DatabasePort>
    /** Replace a rule's whole AND list; positions are assigned 0..n-1. */
    readonly replaceConditions: (
        ruleId: string,
        conditions: readonly MetricConditionInput[]
    ) => Effect.Effect<void, StorageFailure, DatabasePort>
    /** Bind (or unbind, with null) the escalation policy a rule pages through. */
    readonly setEscalationBinding: (
        ruleId: string,
        policyId: string | null
    ) => Effect.Effect<void, StorageFailure, DatabasePort>
    readonly listConditionStates: () => Effect.Effect<
        AlertRuleConditionStateRow[],
        StorageFailure,
        DatabasePort
    >
    readonly listConditionStatesFor: (
        ruleIds: readonly string[]
    ) => Effect.Effect<
        AlertRuleConditionStateRow[],
        StorageFailure,
        DatabasePort
    >
    /** Persist what this tick saw; a held condition absent from `active` is cleared. */
    readonly reconcileConditionStates: (input: {
        readonly ruleIds: readonly string[]
        readonly active: readonly AlertRuleConditionObservation[]
    }) => Effect.Effect<void, StorageFailure, DatabasePort>
    readonly readEvaluatorState: () => Effect.Effect<
        AlertEvaluatorStateRow | null,
        StorageFailure,
        DatabasePort
    >
    /**
     * Acquire the singleton's lease if it is free or expired.
     *
     * A healthy replica renews it every tick, so an expired lease means nobody
     * is evaluating; that is why the same condition is the health read's "down".
     */
    readonly claimEvaluatorLease: (input: {
        readonly owner: string
        readonly ttlMs: number
    }) => Effect.Effect<boolean, StorageFailure, DatabasePort>
    /** Write the tick's outcome and release the lease. */
    readonly finishEvaluatorRun: (
        input: AlertEvaluatorRunResult
    ) => Effect.Effect<void, StorageFailure, DatabasePort>
    /**
     * The latest value per metric for one service, inside the read window.
     *
     * An empty map means "no data", never zero: a synthesized zero pages on a
     * metric nobody collected.
     */
    readonly latestMetricValues: (input: {
        readonly serviceId: string
        readonly metrics: readonly string[]
        readonly at: Date
        readonly maxAgeMs: number
    }) => Effect.Effect<
        ReadonlyMap<
            string,
            { readonly value: number; readonly observedAt: Date }
        >,
        StorageFailure,
        DatabasePort
    >
    /** Enabled escalation policies, the default first. */
    readonly listEscalationPolicies: () => Effect.Effect<
        readonly {
            readonly id: string
            readonly name: string
            readonly isDefault: boolean
        }[],
        StorageFailure,
        DatabasePort
    >
}

const numberOrNull = (value: unknown): number | null => {
    if (value === null || value === undefined) return null
    const parsed = Number(value)
    return Number.isFinite(parsed) ? parsed : null
}

const dateOf = (value: unknown): Date | null => {
    if (value instanceof Date) return value
    if (typeof value === 'string') {
        const parsed = new Date(value)
        return Number.isFinite(parsed.getTime()) ? parsed : null
    }
    return null
}

/**
 * The alert-evaluator store.
 *
 * It owns only the rows the background worker needs and the screen reads back:
 * the AND conditions, their duration state, the per-rule escalation binding,
 * the evaluator singleton and the latest metric samples. Rules themselves stay
 * in `AlertRuleRepository`, so the dispatcher and this worker read one rule row.
 */
export class AlertEvaluatorRepository extends Context.Service<
    AlertEvaluatorRepository,
    AlertEvaluatorRepositoryShape
>()('bff/AlertEvaluatorRepository') {
    static readonly live = class AlertEvaluatorRepositoryImpl implements AlertEvaluatorRepositoryShape {
        listRulesWithConditions(): ReturnType<
            AlertEvaluatorRepositoryShape['listRulesWithConditions']
        > {
            return Effect.gen(function* () {
                const database = yield* DatabasePort
                return yield* storage(database, async (db) => {
                    const [ruleRows, conditionRows, bindingRows] =
                        await Promise.all([
                            db
                                .select()
                                .from(alertRules)
                                .orderBy(asc(alertRules.name)),
                            db
                                .select()
                                .from(alertRuleConditions)
                                .orderBy(
                                    asc(alertRuleConditions.ruleId),
                                    asc(alertRuleConditions.position)
                                ),
                            db.select().from(alertRuleEscalationBindings),
                        ])
                    const conditionsOf = new Map<
                        string,
                        AlertRuleConditionRow[]
                    >()
                    for (const condition of conditionRows) {
                        const list = conditionsOf.get(condition.ruleId)
                        if (list === undefined)
                            conditionsOf.set(condition.ruleId, [condition])
                        else list.push(condition)
                    }
                    const bindingOf = new Map<string, string>()
                    for (const row of bindingRows)
                        bindingOf.set(row.ruleId, row.escalationPolicyId)
                    return ruleRows.map((rule) => ({
                        rule,
                        conditions: conditionsOf.get(rule.id) ?? [],
                        escalationPolicyId: bindingOf.get(rule.id) ?? null,
                    }))
                })
            })
        }

        listConditionsFor(
            ruleId: string
        ): ReturnType<AlertEvaluatorRepositoryShape['listConditionsFor']> {
            return Effect.gen(function* () {
                const database = yield* DatabasePort
                return yield* storage(database, () =>
                    database.db
                        .select()
                        .from(alertRuleConditions)
                        .where(eq(alertRuleConditions.ruleId, ruleId))
                        .orderBy(asc(alertRuleConditions.position))
                )
            })
        }

        replaceConditions(
            ruleId: string,
            conditions: readonly MetricConditionInput[]
        ): ReturnType<AlertEvaluatorRepositoryShape['replaceConditions']> {
            return Effect.gen(function* () {
                const database = yield* DatabasePort
                return yield* storage(database, async () => {
                    await database.db.transaction(async (tx) => {
                        await tx
                            .delete(alertRuleConditions)
                            .where(eq(alertRuleConditions.ruleId, ruleId))
                        if (conditions.length === 0) return
                        await tx.insert(alertRuleConditions).values(
                            conditions.map((condition, position) => ({
                                ruleId,
                                position,
                                kind: condition.kind,
                                metric: condition.metric,
                                comparator: condition.comparator,
                                threshold: condition.threshold,
                                durationSeconds: condition.durationSeconds,
                                enabled: condition.enabled,
                            }))
                        )
                    })
                })
            })
        }

        setEscalationBinding(
            ruleId: string,
            policyId: string | null
        ): ReturnType<AlertEvaluatorRepositoryShape['setEscalationBinding']> {
            return Effect.gen(function* () {
                const database = yield* DatabasePort
                return yield* storage(database, async () => {
                    if (policyId === null) {
                        await database.db
                            .delete(alertRuleEscalationBindings)
                            .where(
                                eq(alertRuleEscalationBindings.ruleId, ruleId)
                            )
                        return
                    }
                    await database.db
                        .insert(alertRuleEscalationBindings)
                        .values({ ruleId, escalationPolicyId: policyId })
                        .onConflictDoUpdate({
                            target: alertRuleEscalationBindings.ruleId,
                            set: {
                                escalationPolicyId: policyId,
                                updatedAt: new Date(),
                            },
                        })
                })
            })
        }

        listConditionStates(): ReturnType<
            AlertEvaluatorRepositoryShape['listConditionStates']
        > {
            return Effect.gen(function* () {
                const database = yield* DatabasePort
                return yield* storage(database, () =>
                    database.db.select().from(alertRuleConditionStates)
                )
            })
        }

        listConditionStatesFor(
            ruleIds: readonly string[]
        ): ReturnType<AlertEvaluatorRepositoryShape['listConditionStatesFor']> {
            return Effect.gen(function* () {
                if (ruleIds.length === 0) return []
                const database = yield* DatabasePort
                return yield* storage(database, () =>
                    database.db
                        .select()
                        .from(alertRuleConditionStates)
                        .where(
                            inArray(alertRuleConditionStates.ruleId, [
                                ...ruleIds,
                            ])
                        )
                )
            })
        }

        reconcileConditionStates(
            input: Parameters<
                AlertEvaluatorRepositoryShape['reconcileConditionStates']
            >[0]
        ): ReturnType<
            AlertEvaluatorRepositoryShape['reconcileConditionStates']
        > {
            return Effect.gen(function* () {
                const database = yield* DatabasePort
                return yield* storage(database, async () => {
                    await database.db.transaction(async (tx) => {
                        for (const ruleId of input.ruleIds) {
                            const activeIds = input.active
                                .filter((entry) => entry.ruleId === ruleId)
                                .map((entry) => entry.conditionId)
                            await tx
                                .delete(alertRuleConditionStates)
                                .where(
                                    activeIds.length === 0
                                        ? eq(
                                              alertRuleConditionStates.ruleId,
                                              ruleId
                                          )
                                        : and(
                                              eq(
                                                  alertRuleConditionStates.ruleId,
                                                  ruleId
                                              ),
                                              notInArray(
                                                  alertRuleConditionStates.conditionId,
                                                  activeIds
                                              )
                                          )
                                )
                        }
                        for (const entry of input.active) {
                            await tx
                                .insert(alertRuleConditionStates)
                                .values({
                                    ruleId: entry.ruleId,
                                    conditionId: entry.conditionId,
                                    conditionSince: entry.conditionSince,
                                    lastValue: entry.lastValue,
                                    lastSeenAt: entry.lastSeenAt,
                                })
                                .onConflictDoUpdate({
                                    target: [
                                        alertRuleConditionStates.ruleId,
                                        alertRuleConditionStates.conditionId,
                                    ],
                                    set: {
                                        conditionSince: entry.conditionSince,
                                        lastValue: entry.lastValue,
                                        lastSeenAt: entry.lastSeenAt,
                                        updatedAt: entry.lastSeenAt,
                                    },
                                })
                        }
                    })
                })
            })
        }

        readEvaluatorState(): ReturnType<
            AlertEvaluatorRepositoryShape['readEvaluatorState']
        > {
            return Effect.gen(function* () {
                const database = yield* DatabasePort
                return yield* storage(database, async () => {
                    const [row] = await database.db
                        .select()
                        .from(alertEvaluatorState)
                        .where(eq(alertEvaluatorState.id, 'default'))
                        .limit(1)
                    return row ?? null
                })
            })
        }

        claimEvaluatorLease(
            input: Parameters<
                AlertEvaluatorRepositoryShape['claimEvaluatorLease']
            >[0]
        ): ReturnType<AlertEvaluatorRepositoryShape['claimEvaluatorLease']> {
            return Effect.gen(function* () {
                const database = yield* DatabasePort
                return yield* storage(database, async () => {
                    const now = new Date()
                    const rows = await database.db
                        .update(alertEvaluatorState)
                        .set({
                            leaseOwner: input.owner,
                            leaseExpiresAt: new Date(
                                now.getTime() + input.ttlMs
                            ),
                            lastStartedAt: now,
                            updatedAt: now,
                        })
                        .where(
                            and(
                                eq(alertEvaluatorState.id, 'default'),
                                or(
                                    isNull(alertEvaluatorState.leaseExpiresAt),
                                    lt(alertEvaluatorState.leaseExpiresAt, now)
                                )
                            )
                        )
                        .returning({ id: alertEvaluatorState.id })
                    return rows.length > 0
                })
            })
        }

        finishEvaluatorRun(
            input: Parameters<
                AlertEvaluatorRepositoryShape['finishEvaluatorRun']
            >[0]
        ): ReturnType<AlertEvaluatorRepositoryShape['finishEvaluatorRun']> {
            return Effect.gen(function* () {
                const database = yield* DatabasePort
                return yield* storage(database, async () => {
                    const values: Record<string, unknown> = {
                        lastStartedAt: input.startedAt,
                        lastFinishedAt: input.finishedAt,
                        lastError: input.error,
                        // Release only the lease this run acquired: a tick that
                        // outlived its TTL must not clear a peer's fresh lease.
                        leaseOwner: null,
                        leaseExpiresAt: null,
                        updatedAt: input.finishedAt,
                    }
                    if (input.error === null) {
                        // `lastSuccessAt` is the only freshness proof. On a
                        // failed tick the previous successful snapshot and
                        // counts stay, so the screen keeps the last truth.
                        values.lastSuccessAt = input.finishedAt
                        values.evaluatedRules = input.evaluatedRules
                        values.activeMatches = input.activeMatches
                        values.lastMatches = [...input.lastMatches]
                    }
                    await database.db
                        .update(alertEvaluatorState)
                        .set(values)
                        .where(
                            and(
                                eq(alertEvaluatorState.id, 'default'),
                                eq(alertEvaluatorState.leaseOwner, input.owner)
                            )
                        )
                })
            })
        }

        latestMetricValues(
            input: Parameters<
                AlertEvaluatorRepositoryShape['latestMetricValues']
            >[0]
        ): ReturnType<AlertEvaluatorRepositoryShape['latestMetricValues']> {
            return Effect.gen(function* () {
                const values = new Map<
                    string,
                    { readonly value: number; readonly observedAt: Date }
                >()
                if (input.metrics.length === 0) return values
                const database = yield* DatabasePort
                return yield* storage(database, async (db) => {
                    const from = new Date(input.at.getTime() - input.maxAgeMs)
                    const result = await db.execute(sql`
                        SELECT DISTINCT ON (metric)
                            metric,
                            value,
                            observed_at
                        FROM metric_samples
                        WHERE service_id = ${input.serviceId}
                            AND metric IN (${sql.join(
                                input.metrics.map((metric) => sql`${metric}`),
                                sql`, `
                            )})
                            AND observed_at <= ${input.at}
                            AND observed_at >= ${from}
                        ORDER BY metric, observed_at DESC
                    `)
                    for (const row of result.rows as Readonly<
                        Record<string, unknown>
                    >[]) {
                        const metric = row.metric
                        const value = numberOrNull(row.value)
                        const observedAt = dateOf(row.observed_at)
                        if (
                            typeof metric !== 'string' ||
                            metric === '' ||
                            value === null ||
                            observedAt === null
                        )
                            continue
                        values.set(metric, { value, observedAt })
                    }
                    return values
                })
            })
        }

        listEscalationPolicies(): ReturnType<
            AlertEvaluatorRepositoryShape['listEscalationPolicies']
        > {
            return Effect.gen(function* () {
                const database = yield* DatabasePort
                return yield* storage(database, async () => {
                    const rows = await database.db
                        .select({
                            id: notificationEscalationPolicies.id,
                            name: notificationEscalationPolicies.name,
                            isDefault: notificationEscalationPolicies.isDefault,
                        })
                        .from(notificationEscalationPolicies)
                        .where(eq(notificationEscalationPolicies.enabled, true))
                        .orderBy(
                            desc(notificationEscalationPolicies.isDefault),
                            asc(notificationEscalationPolicies.name)
                        )
                    return rows
                })
            })
        }
    }
}
