import {
    and,
    asc,
    desc,
    eq,
    inArray,
    isNull,
    like,
    lt,
    lte,
    or,
    sql,
    type SQL,
} from 'drizzle-orm'
import { Context, Effect } from 'effect'

import {
    alertEvaluatorState,
    alertRuleConditionStates,
    alertRuleConditions,
    alertRuleEscalationBindings,
    alertRuleMatches,
    alertRuleTestRuns,
} from '@deployer/schema/global/platform/alert-evaluator'
import type {
    AlertConditionKind,
    AlertEvaluatorNotChecked,
} from '@deployer/schema/global/platform/alert-evaluator'
import {
    alertRules,
    notificationChannels,
    notificationDigestQueue,
    notificationEscalationPolicies,
    notificationIncidents,
} from '@deployer/schema/global/platform/notifications'
import type { AlertRuleScope } from '@deployer/schema/global/platform/notifications'
import { projects, services } from '@deployer/schema/global/project/deployment'
import {
    alertDigestRetries,
    alertEvaluatorCredentialStatus,
    alertRuleSubjects,
} from '@deployer/schema/global/runtime/alert-evaluator'
import type {
    AlertDigestRetryRow,
    AlertRuleSubjectKind,
} from '@deployer/schema/global/runtime/alert-evaluator'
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

/** One persisted match-history row. */
export type AlertRuleMatchHistoryRow = typeof alertRuleMatches.$inferSelect

/** One persisted dry-run/test-run row. */
export type AlertRuleTestRunRow = typeof alertRuleTestRuns.$inferSelect

/** One service/project target used to resolve multi-subject scopes. */
export type AlertSignalTarget = {
    readonly id: string
    readonly projectId: string
}

/** One latest health probe for a service, read within the freshness window. */
export type AlertHealthProbeReading = {
    readonly status: 'healthy' | 'unhealthy' | 'unknown' | 'starting'
    readonly responseTime: number | null
    readonly checkedAt: Date
}

/** One metric reading from `metric_samples`. */
export type AlertMetricReading = {
    readonly value: number
    readonly observedAt: Date
}

/** One rule together with its AND list and escalation binding. */
export type AlertRuleWithConditions = {
    readonly rule: AlertRuleRow
    readonly conditions: readonly AlertRuleConditionRow[]
    readonly escalationPolicyId: string | null
    /** Persisted pre-0312-compatible subject extension; null when absent. */
    readonly subjectKind?: AlertRuleSubjectKind | null
    readonly platformAlertCode?: string | null
}

/** One persisted background-credential status row. */
export type AlertEvaluatorCredentialStatusRow =
    typeof alertEvaluatorCredentialStatus.$inferSelect

/** One queued digest row as the retry wrapper reads it. */
export type AlertDigestQueueRow = typeof notificationDigestQueue.$inferSelect

/** One persisted digest retry state row. */
export type AlertDigestRetryStateRow = AlertDigestRetryRow

/** One persisted retry outcome update, applied transactionally. */
export type AlertDigestRetryOutcomeInput = {
    readonly queueIds: readonly string[]
    readonly attempts: number
    readonly maxAttempts: number
    readonly status: 'retrying' | 'delivered' | 'dead_letter'
    readonly nextAttemptAt: Date
    readonly lastError: string | null
    readonly queueStatus: 'pending' | 'delivered' | 'failed'
    readonly queueDueAt?: Date | null | undefined
    readonly now: Date
}

/** One condition observation the evaluator persists. */
export type AlertRuleConditionObservation = {
    readonly ruleId: string
    readonly conditionId: string
    readonly subjectKey: string
    readonly conditionSince: Date
    readonly lastValue: number | null
    readonly lastSeenAt: Date
}

/** One condition state the evaluator keeps untouched because its source was unreadable. */
export type AlertRuleConditionRetain = {
    readonly ruleId: string
    readonly conditionId: string
    readonly subjectKey: string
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
    readonly notChecked: readonly AlertEvaluatorNotChecked[]
    readonly platformNotChecked: readonly string[]
    readonly platformDenied: readonly string[]
}

/** One row the evaluator appends to match history. */
export type AlertRuleMatchHistoryInsert = {
    readonly ruleId: string | null
    readonly ruleName: string
    readonly ruleScope: AlertRuleScope
    readonly severity: 'critical' | 'warning' | 'info'
    readonly source: AlertConditionKindValue
    readonly condition: string
    readonly subjectKey: string
    readonly resourceKey: string
    readonly title: string
    readonly message: string
    readonly since: Date | null
    readonly fired: boolean
    readonly evaluatedAt: Date
}

/** The signal namespace stored in history (validated by the migration CHECK). */
type AlertConditionKindValue =
    'metric' | 'health' | 'slo' | 'budget' | 'engine' | 'database' | 'node'

/** One dry-run/test-run row the service persists. */
export type AlertRuleTestRunInsert = {
    readonly ruleId: string | null
    readonly ruleName: string
    readonly mode: 'saved' | 'draft'
    readonly actorUserId: string | null
    readonly actorLabel: string | null
    readonly input: Record<string, unknown>
    readonly result: Record<string, unknown>
    readonly notChecked: readonly AlertEvaluatorNotChecked[]
    readonly evaluatedAt: Date
}

/**
 * Bounded-history window measured from the latest evaluatedAt in the written
 * batch (never the wall clock), so an injected/fake evaluator clock cannot
 * prune live rows.
 */
export const ALERT_MATCH_HISTORY_RETENTION_MS = 14 * 24 * 60 * 60 * 1_000
/** Hard row cap for match history, independent of retention. */
export const ALERT_MATCH_HISTORY_MAX_ROWS = 10_000
/** Bounded dry-run history window measured from the test run's evaluatedAt. */
export const ALERT_TEST_RUN_RETENTION_MS = 30 * 24 * 60 * 60 * 1_000
/** Hard row cap for dry-run history. */
export const ALERT_TEST_RUN_MAX_ROWS = 1_000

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
    /**
     * Persist what this tick saw; a held condition absent from `active` and
     * `retain` is cleared. `retain` keeps the last state of a condition whose
     * source was unreadable (notChecked), so an outage does not reset or fake a
     * transition.
     */
    readonly reconcileConditionStates: (input: {
        readonly ruleIds: readonly string[]
        readonly active: readonly AlertRuleConditionObservation[]
        readonly retain?: readonly AlertRuleConditionRetain[]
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
    /** Latest platform series (`service_id IS NULL`) per metric. */
    readonly latestPlatformMetricValues: (input: {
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
    /**
     * Latest fresh health probe per service inside the read window.
     *
     * `environmentId` filters to one environment's probe rows; null/undefined
     * keeps the latest probe across environments (rule.environmentId = null).
     */
    readonly latestHealthChecks: (input: {
        readonly serviceIds: readonly string[]
        readonly environmentId?: string | null | undefined
        readonly at: Date
        readonly maxAgeMs: number
    }) => Effect.Effect<
        ReadonlyMap<string, AlertHealthProbeReading>,
        StorageFailure,
        DatabasePort
    >
    /** Services and projects used to resolve project/platform rule subjects. */
    readonly listSignalTargets: () => Effect.Effect<
        {
            readonly services: readonly AlertSignalTarget[]
            readonly projects: readonly string[]
        },
        StorageFailure,
        DatabasePort
    >
    /**
     * Append match history and prune it to bounded retention/row count.
     *
     * Rows dedupe by the unique `(rule_id, subject_key, since, fired)` key
     * (`ON CONFLICT DO NOTHING`). Retention cutoff is derived from the latest
     * `evaluatedAt` in this batch (never wall-clock `Date.now()`), and rows
     * beyond `ALERT_MATCH_HISTORY_MAX_ROWS` are deleted in the same write.
     */
    readonly recordMatchHistory: (
        matches: readonly AlertRuleMatchHistoryInsert[]
    ) => Effect.Effect<void, StorageFailure, DatabasePort>
    /**
     * Persist one dry-run/test run and prune old rows using the run's
     * `evaluatedAt` as the retention clock; returns the row id.
     */
    readonly recordTestRun: (
        input: AlertRuleTestRunInsert
    ) => Effect.Effect<{ readonly id: string }, StorageFailure, DatabasePort>
    readonly listMatchHistory: (filter: {
        readonly limit: number
        readonly ruleId?: string | undefined
        readonly source?: AlertConditionKindValue | undefined
    }) => Effect.Effect<
        AlertRuleMatchHistoryRow[],
        StorageFailure,
        DatabasePort
    >
    readonly listTestRuns: (filter: {
        readonly limit: number
        readonly ruleId?: string | undefined
    }) => Effect.Effect<AlertRuleTestRunRow[], StorageFailure, DatabasePort>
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
    /** Persist a rule's subject extension (upsert). */
    readonly setRuleSubject: (
        ruleId: string,
        subjectKind: AlertRuleSubjectKind,
        platformAlertCode: string | null
    ) => Effect.Effect<void, StorageFailure, DatabasePort>
    /** Persist the honest background-credential presence/copy row. */
    readonly recordCredentialStatus: (input: {
        readonly envVar: string
        readonly status: 'configured' | 'notChecked' | 'denied'
        readonly checked: boolean
        readonly reason: string | null
        readonly manualPath: string
        readonly checkedAt: Date
    }) => Effect.Effect<void, StorageFailure, DatabasePort>
    readonly readCredentialStatus: () => Effect.Effect<
        AlertEvaluatorCredentialStatusRow | null,
        StorageFailure,
        DatabasePort
    >
    /**
     * Resolve open notification incidents opened by one metric rule (resource
     * keys `metric-rule:<ruleId>` / `metric-rule:<ruleId>:<subject>`). Never
     * touches platform-alert incidents or other rules. Idempotent.
     */
    readonly resolveOpenIncidentsForRule: (
        ruleId: string
    ) => Effect.Effect<
        { readonly resolved: number; readonly incidentIds: readonly string[] },
        StorageFailure,
        DatabasePort
    >
    /** Pending digest queue rows due at `at` (shared queue, read-only here). */
    readonly listDueDigestQueueRows: (
        at: Date,
        limit: number
    ) => Effect.Effect<AlertDigestQueueRow[], StorageFailure, DatabasePort>
    /** Persisted retry state rows for the given digest queue rows. */
    readonly listDigestRetryRows: (
        queueIds: readonly string[]
    ) => Effect.Effect<AlertDigestRetryStateRow[], StorageFailure, DatabasePort>
    readonly findDigestChannel: (
        channelId: string
    ) => Effect.Effect<
        { readonly id: string } | null,
        StorageFailure,
        DatabasePort
    >
    /** Persist one attempt outcome onto retry rows + the shared digest queue. */
    readonly persistDigestRetryOutcome: (
        input: AlertDigestRetryOutcomeInput
    ) => Effect.Effect<void, StorageFailure, DatabasePort>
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
                    const [ruleRows, conditionRows, bindingRows, subjectRows] =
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
                            db.select().from(alertRuleSubjects),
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
                    const subjectOf = new Map(
                        subjectRows.map((row) => [row.ruleId, row])
                    )
                    return ruleRows.map((rule) => {
                        const subject = subjectOf.get(rule.id)
                        return {
                            rule,
                            conditions: conditionsOf.get(rule.id) ?? [],
                            escalationPolicyId: bindingOf.get(rule.id) ?? null,
                            subjectKind:
                                subject === undefined
                                    ? null
                                    : (subject.subjectKind as AlertRuleSubjectKind),
                            platformAlertCode:
                                subject?.platformAlertCode ?? null,
                        }
                    })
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
                        const retain = input.retain ?? []
                        for (const ruleId of input.ruleIds) {
                            const keep = [...input.active, ...retain].filter(
                                (entry) => entry.ruleId === ruleId
                            )
                            if (keep.length === 0) {
                                await tx
                                    .delete(alertRuleConditionStates)
                                    .where(
                                        eq(
                                            alertRuleConditionStates.ruleId,
                                            ruleId
                                        )
                                    )
                                continue
                            }
                            const pairs = keep.map(
                                (entry) =>
                                    sql`(${entry.conditionId}::uuid, ${entry.subjectKey})`
                            )
                            await tx
                                .delete(alertRuleConditionStates)
                                .where(
                                    and(
                                        eq(
                                            alertRuleConditionStates.ruleId,
                                            ruleId
                                        ),
                                        sql`(${alertRuleConditionStates.conditionId}, ${alertRuleConditionStates.subjectKey}) NOT IN (${sql.join(pairs, sql`, `)})`
                                    )
                                )
                        }
                        for (const entry of input.active) {
                            await tx
                                .insert(alertRuleConditionStates)
                                .values({
                                    ruleId: entry.ruleId,
                                    conditionId: entry.conditionId,
                                    subjectKey: entry.subjectKey,
                                    conditionSince: entry.conditionSince,
                                    lastValue: entry.lastValue,
                                    lastSeenAt: entry.lastSeenAt,
                                })
                                .onConflictDoUpdate({
                                    target: [
                                        alertRuleConditionStates.ruleId,
                                        alertRuleConditionStates.conditionId,
                                        alertRuleConditionStates.subjectKey,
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
                        values.lastNotChecked = [...input.notChecked]
                        values.lastPlatformNotChecked = [
                            ...input.platformNotChecked,
                        ]
                        values.lastPlatformDenied = [...input.platformDenied]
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

        latestPlatformMetricValues(
            input: Parameters<
                AlertEvaluatorRepositoryShape['latestPlatformMetricValues']
            >[0]
        ): ReturnType<
            AlertEvaluatorRepositoryShape['latestPlatformMetricValues']
        > {
            return Effect.gen(function* () {
                const values = new Map<string, AlertMetricReading>()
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
                        WHERE service_id IS NULL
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

        latestHealthChecks(
            input: Parameters<
                AlertEvaluatorRepositoryShape['latestHealthChecks']
            >[0]
        ): ReturnType<AlertEvaluatorRepositoryShape['latestHealthChecks']> {
            return Effect.gen(function* () {
                const values = new Map<string, AlertHealthProbeReading>()
                if (input.serviceIds.length === 0) return values
                const database = yield* DatabasePort
                return yield* storage(database, async (db) => {
                    const from = new Date(input.at.getTime() - input.maxAgeMs)
                    const environmentFilter =
                        input.environmentId !== undefined &&
                        input.environmentId !== null
                            ? sql`AND environment_id = ${input.environmentId}`
                            : sql``
                    const result = await db.execute(sql`
                        SELECT DISTINCT ON (service_id)
                            service_id,
                            status,
                            response_time,
                            checked_at
                        FROM health_checks
                        WHERE service_id IN (${sql.join(
                            input.serviceIds.map((id) => sql`${id}`),
                            sql`, `
                        )})
                            AND checked_at <= ${input.at}
                            AND checked_at >= ${from}
                            ${environmentFilter}
                        ORDER BY service_id, checked_at DESC
                    `)
                    for (const row of result.rows as Readonly<
                        Record<string, unknown>
                    >[]) {
                        const serviceId = row.service_id
                        const status = row.status
                        const checkedAt = dateOf(row.checked_at)
                        if (
                            typeof serviceId !== 'string' ||
                            serviceId === '' ||
                            (status !== 'healthy' &&
                                status !== 'unhealthy' &&
                                status !== 'unknown' &&
                                status !== 'starting') ||
                            checkedAt === null
                        )
                            continue
                        values.set(serviceId, {
                            status,
                            responseTime: numberOrNull(row.response_time),
                            checkedAt,
                        })
                    }
                    return values
                })
            })
        }

        listSignalTargets(): ReturnType<
            AlertEvaluatorRepositoryShape['listSignalTargets']
        > {
            return Effect.gen(function* () {
                const database = yield* DatabasePort
                return yield* storage(database, async (db) => {
                    const [serviceRows, projectRows] = await Promise.all([
                        db
                            .select({
                                id: services.id,
                                projectId: services.projectId,
                            })
                            .from(services)
                            .orderBy(asc(services.id)),
                        db
                            .select({ id: projects.id })
                            .from(projects)
                            .orderBy(asc(projects.id)),
                    ])
                    return {
                        services: serviceRows.map((row) => ({
                            id: row.id,
                            projectId: row.projectId,
                        })),
                        projects: projectRows.map((row) => row.id),
                    }
                })
            })
        }

        recordMatchHistory(
            matches: Parameters<
                AlertEvaluatorRepositoryShape['recordMatchHistory']
            >[0]
        ): ReturnType<AlertEvaluatorRepositoryShape['recordMatchHistory']> {
            return Effect.gen(function* () {
                if (matches.length === 0) return
                const database = yield* DatabasePort
                let latestEvaluatedAtMs = Number.NEGATIVE_INFINITY
                for (const match of matches)
                    latestEvaluatedAtMs = Math.max(
                        latestEvaluatedAtMs,
                        match.evaluatedAt.getTime()
                    )
                const cutoff = new Date(
                    latestEvaluatedAtMs - ALERT_MATCH_HISTORY_RETENTION_MS
                )
                return yield* storage(database, async () => {
                    await database.db.transaction(async (tx) => {
                        await tx
                            .insert(alertRuleMatches)
                            .values(
                                matches.map((match) => ({
                                    ruleId: match.ruleId,
                                    ruleName: match.ruleName,
                                    ruleScope: match.ruleScope,
                                    severity: match.severity,
                                    source: match.source as AlertConditionKind,
                                    condition: match.condition,
                                    subjectKey: match.subjectKey,
                                    resourceKey: match.resourceKey,
                                    title: match.title,
                                    message: match.message,
                                    since: match.since,
                                    fired: match.fired,
                                    evaluatedAt: match.evaluatedAt,
                                }))
                            )
                            .onConflictDoNothing()
                        await tx.execute(sql`
                            DELETE FROM alert_rule_matches
                            WHERE evaluated_at < ${cutoff}
                               OR id IN (
                                   SELECT id FROM alert_rule_matches
                                   ORDER BY evaluated_at DESC, created_at DESC, id DESC
                                   OFFSET ${ALERT_MATCH_HISTORY_MAX_ROWS}
                               )
                        `)
                    })
                })
            })
        }

        recordTestRun(
            input: Parameters<AlertEvaluatorRepositoryShape['recordTestRun']>[0]
        ): ReturnType<AlertEvaluatorRepositoryShape['recordTestRun']> {
            return Effect.gen(function* () {
                const database = yield* DatabasePort
                const cutoff = new Date(
                    input.evaluatedAt.getTime() - ALERT_TEST_RUN_RETENTION_MS
                )
                return yield* storage(database, async () => {
                    return database.db.transaction(async (tx) => {
                        const rows = await tx
                            .insert(alertRuleTestRuns)
                            .values({
                                ruleId: input.ruleId,
                                ruleName: input.ruleName,
                                mode: input.mode,
                                actorUserId: input.actorUserId,
                                actorLabel: input.actorLabel,
                                input: input.input,
                                result: input.result,
                                notChecked: [...input.notChecked],
                                evaluatedAt: input.evaluatedAt,
                            })
                            .returning({ id: alertRuleTestRuns.id })
                        await tx.execute(sql`
                            DELETE FROM alert_rule_test_runs
                            WHERE evaluated_at < ${cutoff}
                               OR id IN (
                                   SELECT id FROM alert_rule_test_runs
                                   ORDER BY evaluated_at DESC, created_at DESC, id DESC
                                   OFFSET ${ALERT_TEST_RUN_MAX_ROWS}
                               )
                        `)
                        const id = rows[0]?.id
                        if (id === undefined)
                            throw new Error(
                                'alert test run insert returned no id'
                            )
                        return { id }
                    })
                })
            })
        }

        listMatchHistory(
            filter: Parameters<
                AlertEvaluatorRepositoryShape['listMatchHistory']
            >[0]
        ): ReturnType<AlertEvaluatorRepositoryShape['listMatchHistory']> {
            return Effect.gen(function* () {
                const database = yield* DatabasePort
                return yield* storage(database, () => {
                    const conditions: SQL[] = []
                    if (filter.ruleId !== undefined)
                        conditions.push(
                            eq(alertRuleMatches.ruleId, filter.ruleId)
                        )
                    if (filter.source !== undefined)
                        conditions.push(
                            eq(
                                alertRuleMatches.source,
                                filter.source as AlertConditionKind
                            )
                        )
                    const base = database.db
                        .select()
                        .from(alertRuleMatches)
                        .orderBy(
                            desc(alertRuleMatches.evaluatedAt),
                            desc(alertRuleMatches.id)
                        )
                        .limit(filter.limit)
                    return conditions.length === 0
                        ? base
                        : base.where(and(...conditions))
                })
            })
        }

        listTestRuns(
            filter: Parameters<AlertEvaluatorRepositoryShape['listTestRuns']>[0]
        ): ReturnType<AlertEvaluatorRepositoryShape['listTestRuns']> {
            return Effect.gen(function* () {
                const database = yield* DatabasePort
                return yield* storage(database, () => {
                    const base = database.db
                        .select()
                        .from(alertRuleTestRuns)
                        .orderBy(
                            desc(alertRuleTestRuns.evaluatedAt),
                            desc(alertRuleTestRuns.id)
                        )
                        .limit(filter.limit)
                    return filter.ruleId === undefined
                        ? base
                        : base.where(
                              eq(alertRuleTestRuns.ruleId, filter.ruleId)
                          )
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

        setRuleSubject(
            ruleId: string,
            subjectKind: AlertRuleSubjectKind,
            platformAlertCode: string | null
        ): ReturnType<AlertEvaluatorRepositoryShape['setRuleSubject']> {
            return Effect.gen(function* () {
                const database = yield* DatabasePort
                return yield* storage(database, async () => {
                    await database.db
                        .insert(alertRuleSubjects)
                        .values({
                            ruleId,
                            subjectKind,
                            platformAlertCode,
                        })
                        .onConflictDoUpdate({
                            target: alertRuleSubjects.ruleId,
                            set: {
                                subjectKind,
                                platformAlertCode,
                                updatedAt: new Date(),
                            },
                        })
                })
            })
        }

        recordCredentialStatus(
            input: Parameters<
                AlertEvaluatorRepositoryShape['recordCredentialStatus']
            >[0]
        ): ReturnType<AlertEvaluatorRepositoryShape['recordCredentialStatus']> {
            return Effect.gen(function* () {
                const database = yield* DatabasePort
                return yield* storage(database, async () => {
                    const values = {
                        envVar: input.envVar,
                        status: input.status,
                        checked: input.checked ? 1 : 0,
                        reason: input.reason,
                        manualPath: input.manualPath,
                        checkedAt: input.checkedAt,
                        updatedAt: input.checkedAt,
                    }
                    await database.db
                        .insert(alertEvaluatorCredentialStatus)
                        .values({ id: 'default', ...values })
                        .onConflictDoUpdate({
                            target: alertEvaluatorCredentialStatus.id,
                            set: values,
                        })
                })
            })
        }

        readCredentialStatus(): ReturnType<
            AlertEvaluatorRepositoryShape['readCredentialStatus']
        > {
            return Effect.gen(function* () {
                const database = yield* DatabasePort
                return yield* storage(database, async () => {
                    const [row] = await database.db
                        .select()
                        .from(alertEvaluatorCredentialStatus)
                        .where(eq(alertEvaluatorCredentialStatus.id, 'default'))
                        .limit(1)
                    return row ?? null
                })
            })
        }

        resolveOpenIncidentsForRule(
            ruleId: string
        ): ReturnType<
            AlertEvaluatorRepositoryShape['resolveOpenIncidentsForRule']
        > {
            return Effect.gen(function* () {
                const database = yield* DatabasePort
                return yield* storage(database, async () => {
                    const bare = `metric-rule:${ruleId}`
                    const prefixed = `${bare}:%`
                    return database.db.transaction(async (tx) => {
                        const rows = await tx
                            .update(notificationIncidents)
                            .set({ state: 'resolved', updatedAt: new Date() })
                            .where(
                                and(
                                    eq(notificationIncidents.state, 'open'),
                                    or(
                                        eq(
                                            notificationIncidents.resourceKey,
                                            bare
                                        ),
                                        like(
                                            notificationIncidents.resourceKey,
                                            prefixed
                                        )
                                    )
                                )
                            )
                            .returning({ id: notificationIncidents.id })
                        const incidentIds = rows.map((row) => row.id)
                        return { resolved: incidentIds.length, incidentIds }
                    })
                })
            })
        }

        listDueDigestQueueRows(
            at: Date,
            limit: number
        ): ReturnType<AlertEvaluatorRepositoryShape['listDueDigestQueueRows']> {
            return Effect.gen(function* () {
                const database = yield* DatabasePort
                return yield* storage(database, () =>
                    database.db
                        .select()
                        .from(notificationDigestQueue)
                        .where(
                            and(
                                eq(notificationDigestQueue.status, 'pending'),
                                lte(notificationDigestQueue.dueAt, at)
                            )
                        )
                        .orderBy(asc(notificationDigestQueue.dueAt))
                        .limit(Math.min(Math.max(1, limit), 500))
                )
            })
        }

        listDigestRetryRows(
            queueIds: readonly string[]
        ): ReturnType<AlertEvaluatorRepositoryShape['listDigestRetryRows']> {
            return Effect.gen(function* () {
                if (queueIds.length === 0) return []
                const database = yield* DatabasePort
                return yield* storage(database, () =>
                    database.db
                        .select()
                        .from(alertDigestRetries)
                        .where(
                            inArray(alertDigestRetries.digestQueueId, [
                                ...queueIds,
                            ])
                        )
                )
            })
        }

        findDigestChannel(
            channelId: string
        ): ReturnType<AlertEvaluatorRepositoryShape['findDigestChannel']> {
            return Effect.gen(function* () {
                const database = yield* DatabasePort
                return yield* storage(database, async () => {
                    const [row] = await database.db
                        .select({ id: notificationChannels.id })
                        .from(notificationChannels)
                        .where(eq(notificationChannels.id, channelId))
                        .limit(1)
                    return row ?? null
                })
            })
        }

        persistDigestRetryOutcome(
            input: Parameters<
                AlertEvaluatorRepositoryShape['persistDigestRetryOutcome']
            >[0]
        ): ReturnType<
            AlertEvaluatorRepositoryShape['persistDigestRetryOutcome']
        > {
            return Effect.gen(function* () {
                if (input.queueIds.length === 0) return
                const database = yield* DatabasePort
                return yield* storage(database, async () => {
                    await database.db.transaction(async (tx) => {
                        const rows = await tx
                            .select()
                            .from(notificationDigestQueue)
                            .where(
                                inArray(notificationDigestQueue.id, [
                                    ...input.queueIds,
                                ])
                            )
                        for (const row of rows) {
                            await tx
                                .insert(alertDigestRetries)
                                .values({
                                    digestQueueId: row.id,
                                    userId: row.userId,
                                    channelId: row.channelId,
                                    eventId: row.eventId,
                                    attempts: input.attempts,
                                    maxAttempts: input.maxAttempts,
                                    status: input.status,
                                    nextAttemptAt: input.nextAttemptAt,
                                    lastError: input.lastError,
                                    deadLetteredAt:
                                        input.status === 'dead_letter'
                                            ? input.now
                                            : null,
                                    deliveredAt:
                                        input.status === 'delivered'
                                            ? input.now
                                            : null,
                                    updatedAt: input.now,
                                })
                                .onConflictDoUpdate({
                                    target: alertDigestRetries.digestQueueId,
                                    set: {
                                        attempts: input.attempts,
                                        maxAttempts: input.maxAttempts,
                                        status: input.status,
                                        nextAttemptAt: input.nextAttemptAt,
                                        lastError: input.lastError,
                                        deadLetteredAt:
                                            input.status === 'dead_letter'
                                                ? input.now
                                                : null,
                                        deliveredAt:
                                            input.status === 'delivered'
                                                ? input.now
                                                : null,
                                        updatedAt: input.now,
                                    },
                                })
                        }
                        await tx
                            .update(notificationDigestQueue)
                            .set({
                                status: input.queueStatus,
                                attempts: input.attempts,
                                lastError: input.lastError,
                                ...(input.queueStatus === 'pending' &&
                                input.queueDueAt !== undefined &&
                                input.queueDueAt !== null
                                    ? { dueAt: input.queueDueAt }
                                    : {}),
                                ...(input.queueStatus === 'delivered'
                                    ? { deliveredAt: input.now }
                                    : {}),
                            })
                            .where(
                                inArray(notificationDigestQueue.id, [
                                    ...input.queueIds,
                                ])
                            )
                    })
                })
            })
        }
    }
}
