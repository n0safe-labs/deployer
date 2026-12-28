import { and, asc, eq, inArray, isNull, lt, notInArray, or } from 'drizzle-orm'
import { Context, Effect } from 'effect'

import type {
    IdentityAlertEvaluatorRunResult,
    IdentityAlertEvaluatorStateRow,
    IdentityAlertRuleConditionObservation,
    IdentityAlertRuleConditionRow,
    IdentityAlertRuleConditionStateRow,
} from '@deployer/identity-contracts'
import {
    alertEvaluatorState,
    alertRuleConditionStates,
    alertRuleConditions,
} from '@deployer/schema/global/platform/alert-evaluator'
import {
    DatabasePort,
    databaseTransaction,
    storage,
    type StorageFailure,
} from '@deployer/shared/core/modules/database/storage'

const toCondition = (
    row: typeof alertRuleConditions.$inferSelect
): IdentityAlertRuleConditionRow => ({
    id: row.id,
    ruleId: row.ruleId,
    position: row.position,
    kind: row.kind,
    metric: row.metric,
    comparator: row.comparator,
    threshold: row.threshold,
    durationSeconds: row.durationSeconds,
    enabled: row.enabled,
    createdAt: row.createdAt,
})

const toConditionState = (
    row: typeof alertRuleConditionStates.$inferSelect
): IdentityAlertRuleConditionStateRow => ({
    id: row.id,
    ruleId: row.ruleId,
    conditionId: row.conditionId,
    conditionSince: row.conditionSince,
    lastValue: row.lastValue,
    lastSeenAt: row.lastSeenAt,
    updatedAt: row.updatedAt,
})

const toEvaluatorState = (
    row: typeof alertEvaluatorState.$inferSelect
): IdentityAlertEvaluatorStateRow => ({
    id: row.id,
    lastStartedAt: row.lastStartedAt,
    lastFinishedAt: row.lastFinishedAt,
    lastSuccessAt: row.lastSuccessAt,
    lastError: row.lastError,
    evaluatedRules: row.evaluatedRules,
    activeMatches: row.activeMatches,
    lastMatches: [...row.lastMatches],
    leaseOwner: row.leaseOwner,
    leaseExpiresAt: row.leaseExpiresAt,
    updatedAt: row.updatedAt,
})

export type AlertEvaluatorRepositoryShape = {
    readonly listConditions: () => Effect.Effect<
        IdentityAlertRuleConditionRow[],
        StorageFailure,
        DatabasePort
    >
    readonly listConditionsFor: (
        ruleId: string
    ) => Effect.Effect<
        IdentityAlertRuleConditionRow[],
        StorageFailure,
        DatabasePort
    >
    readonly replaceConditions: (
        ruleId: string,
        conditions: readonly {
            readonly kind: IdentityAlertRuleConditionRow['kind']
            readonly metric: string
            readonly comparator: IdentityAlertRuleConditionRow['comparator']
            readonly threshold: number
            readonly durationSeconds: number
            readonly enabled: boolean
        }[]
    ) => Effect.Effect<void, StorageFailure, DatabasePort>
    readonly listConditionStates: (
        ruleIds: readonly string[] | null
    ) => Effect.Effect<
        IdentityAlertRuleConditionStateRow[],
        StorageFailure,
        DatabasePort
    >
    readonly reconcileConditionStates: (input: {
        readonly ruleIds: readonly string[]
        readonly active: readonly IdentityAlertRuleConditionObservation[]
    }) => Effect.Effect<void, StorageFailure, DatabasePort>
    readonly readEvaluatorState: () => Effect.Effect<
        IdentityAlertEvaluatorStateRow | null,
        StorageFailure,
        DatabasePort
    >
    readonly claimEvaluatorLease: (input: {
        readonly owner: string
        readonly ttlMs: number
    }) => Effect.Effect<boolean, StorageFailure, DatabasePort>
    readonly finishEvaluatorRun: (
        input: IdentityAlertEvaluatorRunResult
    ) => Effect.Effect<void, StorageFailure, DatabasePort>
}

/** Identity owns alert-rule conditions, condition duration state and the evaluator lease. */
export class AlertEvaluatorRepository extends Context.Service<
    AlertEvaluatorRepository,
    AlertEvaluatorRepositoryShape
>()('identity/AlertEvaluatorRepository') {
    static readonly live = class AlertEvaluatorRepositoryImpl implements AlertEvaluatorRepositoryShape {
        listConditions(): ReturnType<
            AlertEvaluatorRepositoryShape['listConditions']
        > {
            return Effect.gen(function* () {
                const database = yield* DatabasePort
                const rows = yield* storage(database, (db) =>
                    db
                        .select()
                        .from(alertRuleConditions)
                        .orderBy(
                            asc(alertRuleConditions.ruleId),
                            asc(alertRuleConditions.position)
                        )
                )
                return rows.map(toCondition)
            })
        }

        listConditionsFor(
            ruleId: string
        ): ReturnType<AlertEvaluatorRepositoryShape['listConditionsFor']> {
            return Effect.gen(function* () {
                const database = yield* DatabasePort
                const rows = yield* storage(database, (db) =>
                    db
                        .select()
                        .from(alertRuleConditions)
                        .where(eq(alertRuleConditions.ruleId, ruleId))
                        .orderBy(asc(alertRuleConditions.position))
                )
                return rows.map(toCondition)
            })
        }

        replaceConditions(
            ruleId: string,
            conditions: Parameters<
                AlertEvaluatorRepositoryShape['replaceConditions']
            >[1]
        ): ReturnType<AlertEvaluatorRepositoryShape['replaceConditions']> {
            return Effect.gen(function* () {
                const database = yield* DatabasePort
                yield* databaseTransaction(database, (tx) =>
                    Effect.gen(function* () {
                        yield* tx
                            .delete(alertRuleConditions)
                            .where(eq(alertRuleConditions.ruleId, ruleId))
                        if (conditions.length === 0) return
                        yield* tx.insert(alertRuleConditions).values(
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
                )
            })
        }

        listConditionStates(
            ruleIds: readonly string[] | null
        ): ReturnType<AlertEvaluatorRepositoryShape['listConditionStates']> {
            if (ruleIds !== null && ruleIds.length === 0) {
                return Effect.succeed([])
            }
            return Effect.gen(function* () {
                const database = yield* DatabasePort
                const rows = yield* storage(database, (db) =>
                    db
                        .select()
                        .from(alertRuleConditionStates)
                        .where(
                            ruleIds === null
                                ? undefined
                                : inArray(alertRuleConditionStates.ruleId, [
                                      ...ruleIds,
                                  ])
                        )
                )
                return rows.map(toConditionState)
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
                yield* databaseTransaction(database, (tx) =>
                    Effect.gen(function* () {
                        for (const ruleId of input.ruleIds) {
                            const activeIds = input.active
                                .filter((entry) => entry.ruleId === ruleId)
                                .map((entry) => entry.conditionId)
                            yield* tx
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
                            yield* tx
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
                )
            })
        }

        readEvaluatorState(): ReturnType<
            AlertEvaluatorRepositoryShape['readEvaluatorState']
        > {
            return Effect.gen(function* () {
                const database = yield* DatabasePort
                const [row] = yield* storage(database, (db) =>
                    db
                        .select()
                        .from(alertEvaluatorState)
                        .where(eq(alertEvaluatorState.id, 'default'))
                        .limit(1)
                )
                return row === undefined ? null : toEvaluatorState(row)
            })
        }

        claimEvaluatorLease(
            input: Parameters<
                AlertEvaluatorRepositoryShape['claimEvaluatorLease']
            >[0]
        ): ReturnType<AlertEvaluatorRepositoryShape['claimEvaluatorLease']> {
            return Effect.gen(function* () {
                const database = yield* DatabasePort
                const now = new Date()
                const rows = yield* storage(database, (db) =>
                    db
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
                )
                return rows.length > 0
            })
        }

        finishEvaluatorRun(
            input: Parameters<
                AlertEvaluatorRepositoryShape['finishEvaluatorRun']
            >[0]
        ): ReturnType<AlertEvaluatorRepositoryShape['finishEvaluatorRun']> {
            return Effect.gen(function* () {
                const database = yield* DatabasePort
                const values: Record<string, unknown> = {
                    lastStartedAt: input.startedAt,
                    lastFinishedAt: input.finishedAt,
                    lastError: input.error,
                    leaseOwner: null,
                    leaseExpiresAt: null,
                    updatedAt: input.finishedAt,
                }
                if (input.error === null) {
                    values.lastSuccessAt = input.finishedAt
                    values.evaluatedRules = input.evaluatedRules
                    values.activeMatches = input.activeMatches
                    values.lastMatches = [...input.lastMatches]
                }
                yield* storage(database, (db) =>
                    db
                        .update(alertEvaluatorState)
                        .set(values)
                        .where(
                            and(
                                eq(alertEvaluatorState.id, 'default'),
                                eq(alertEvaluatorState.leaseOwner, input.owner)
                            )
                        )
                        .pipe(Effect.asVoid)
                )
            })
        }
    }
}
