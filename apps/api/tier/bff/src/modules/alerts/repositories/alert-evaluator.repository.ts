import { Context, Effect } from 'effect'

import type {
    IdentityAlertEvaluatorRunResult,
    IdentityAlertEvaluatorStateRow,
    IdentityAlertRuleConditionObservation,
    IdentityAlertRuleConditionRow,
    IdentityAlertRuleConditionStateRow,
} from '@deployer/identity-contracts'
import { identityNotificationsInternalContract } from '@deployer/identity-contracts'
import { identityInternalToken } from '@deployer/shared/core/authz/identity-internal-token'
import type { PlatformSecret } from '@deployer/shared/core/modules/auth/orpc/secrets'
import { StorageFailure } from '@deployer/shared/core/modules/database/storage-failure'
import type { MetricConditionInput } from '@deployer/shared/core/modules/notifications/alert-rules/alert-rules'
import { ServiceClients } from '@deployer/shared/server'

import { callIdentityInternal } from '../../platform-audit/repositories/platform-internal.client'
import { MetricStoreRepository } from '../../platform-metrics/repositories/metric-store.repository'
import { asDate } from '../../notifications/remote/mapping'
import type { AlertRuleRow } from '../remote/types'

/** One stored condition row, as returned by identity's internal contract. */
export type AlertRuleConditionRow = IdentityAlertRuleConditionRow

/** One stored per-condition duration state. */
export type AlertRuleConditionStateRow = IdentityAlertRuleConditionStateRow

/** The evaluator's heartbeat/lease row. */
export type AlertEvaluatorStateRow = IdentityAlertEvaluatorStateRow

/** One condition observation the evaluator persists. */
export type AlertRuleConditionObservation =
    IdentityAlertRuleConditionObservation

/** What one finished tick writes: counts, the snapshot and the cleared lease. */
export type AlertEvaluatorRunResult = IdentityAlertEvaluatorRunResult

/** One rule together with its AND list and escalation binding. */
export type AlertRuleWithConditions = {
    readonly rule: AlertRuleRow
    readonly conditions: readonly AlertRuleConditionRow[]
    readonly escalationPolicyId: string | null
}

export type AlertEvaluatorRepositoryShape = {
    /** Every rule with its ordered conditions and escalation binding. */
    readonly listRulesWithConditions: () => Effect.Effect<
        AlertRuleWithConditions[],
        StorageFailure,
        ServiceClients | PlatformSecret
    >
    /** One rule's conditions, in `position` order. */
    readonly listConditionsFor: (
        ruleId: string
    ) => Effect.Effect<
        AlertRuleConditionRow[],
        StorageFailure,
        ServiceClients | PlatformSecret
    >
    /** Replace a rule's whole AND list; positions are assigned 0..n-1. */
    readonly replaceConditions: (
        ruleId: string,
        conditions: readonly MetricConditionInput[]
    ) => Effect.Effect<void, StorageFailure, ServiceClients | PlatformSecret>
    /** Bind (or unbind, with null) the escalation policy a rule pages through. */
    readonly setEscalationBinding: (
        ruleId: string,
        policyId: string | null
    ) => Effect.Effect<void, StorageFailure, ServiceClients | PlatformSecret>
    readonly listConditionStates: () => Effect.Effect<
        AlertRuleConditionStateRow[],
        StorageFailure,
        ServiceClients | PlatformSecret
    >
    readonly listConditionStatesFor: (
        ruleIds: readonly string[]
    ) => Effect.Effect<
        AlertRuleConditionStateRow[],
        StorageFailure,
        ServiceClients | PlatformSecret
    >
    /** Persist what this tick saw; a held condition absent from `active` is cleared. */
    readonly reconcileConditionStates: (input: {
        readonly ruleIds: readonly string[]
        readonly active: readonly AlertRuleConditionObservation[]
    }) => Effect.Effect<void, StorageFailure, ServiceClients | PlatformSecret>
    readonly readEvaluatorState: () => Effect.Effect<
        AlertEvaluatorStateRow | null,
        StorageFailure,
        ServiceClients | PlatformSecret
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
    }) => Effect.Effect<
        boolean,
        StorageFailure,
        ServiceClients | PlatformSecret
    >
    /** Write the tick's outcome and release the lease. */
    readonly finishEvaluatorRun: (
        input: AlertEvaluatorRunResult
    ) => Effect.Effect<void, StorageFailure, ServiceClients | PlatformSecret>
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
        MetricStoreRepository | ServiceClients | PlatformSecret
    >
    /** Enabled escalation policies, the default first. */
    readonly listEscalationPolicies: () => Effect.Effect<
        readonly {
            readonly id: string
            readonly name: string
            readonly isDefault: boolean
        }[],
        StorageFailure,
        ServiceClients | PlatformSecret
    >
}

/**
 * The alert-evaluator store.
 *
 * Identity owns alert rules, the AND conditions, their duration state, the
 * per-rule escalation binding and the evaluator lease; those reads and writes
 * go through its peer-only internal contract. The latest metric samples remain
 * in the BFF's platform telemetry store until platform-metrics migrates.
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
                const clients = yield* ServiceClients
                const token = yield* identityInternalToken({
                    source: 'svc-bff',
                }).pipe(
                    Effect.mapError((cause) => new StorageFailure({ cause }))
                )
                const [rulesResult, conditionRows, bindingRows] =
                    yield* Effect.all(
                        [
                            clients
                                .systemActorEffectFor(
                                    'identity',
                                    identityNotificationsInternalContract,
                                    token
                                )
                                .listAlertRules({})
                                .pipe(
                                    Effect.mapError(
                                        (cause) => new StorageFailure({ cause })
                                    )
                                ),
                            callIdentityInternal((client) =>
                                client
                                    .listAlertRuleConditions({})
                                    .pipe(
                                        Effect.map(
                                            (result) => result.conditions
                                        )
                                    )
                            ),
                            callIdentityInternal((client) =>
                                client
                                    .listAlertRuleEscalationBindings({})
                                    .pipe(
                                        Effect.map((result) => result.bindings)
                                    )
                            ),
                        ],
                        { concurrency: 'unbounded' }
                    )
                const conditionsOf = new Map<string, AlertRuleConditionRow[]>()
                for (const condition of conditionRows) {
                    const list = conditionsOf.get(condition.ruleId)
                    if (list === undefined)
                        conditionsOf.set(condition.ruleId, [condition])
                    else list.push(condition)
                }
                const bindingOf = new Map<string, string>()
                for (const row of bindingRows)
                    bindingOf.set(row.ruleId, row.escalationPolicyId)
                return rulesResult.map((rule) => ({
                    rule: {
                        ...rule,
                        routing: {
                            channelIds: [...rule.routing.channelIds],
                            allChannels: rule.routing.allChannels,
                        },
                        labels: { ...rule.labels },
                        createdAt: asDate(rule.createdAt),
                        updatedAt: asDate(rule.updatedAt),
                    },
                    conditions: conditionsOf.get(rule.id) ?? [],
                    escalationPolicyId: bindingOf.get(rule.id) ?? null,
                }))
            })
        }

        listConditionsFor(
            ruleId: string
        ): ReturnType<AlertEvaluatorRepositoryShape['listConditionsFor']> {
            return callIdentityInternal((client) =>
                client
                    .listAlertRuleConditionsFor({ ruleId })
                    .pipe(Effect.map((result) => [...result.conditions]))
            )
        }

        replaceConditions(
            ruleId: string,
            conditions: readonly MetricConditionInput[]
        ): ReturnType<AlertEvaluatorRepositoryShape['replaceConditions']> {
            return callIdentityInternal((client) =>
                client
                    .replaceAlertRuleConditions({
                        ruleId,
                        conditions: conditions.map((condition) => ({
                            kind: condition.kind,
                            metric: condition.metric,
                            comparator: condition.comparator,
                            threshold: condition.threshold,
                            durationSeconds: condition.durationSeconds,
                            enabled: condition.enabled,
                        })),
                    })
                    .pipe(Effect.asVoid)
            )
        }

        setEscalationBinding(
            ruleId: string,
            policyId: string | null
        ): ReturnType<AlertEvaluatorRepositoryShape['setEscalationBinding']> {
            return callIdentityInternal((client) =>
                client
                    .setAlertRuleEscalationBinding({
                        ruleId,
                        escalationPolicyId: policyId,
                    })
                    .pipe(Effect.asVoid)
            )
        }

        listConditionStates(): ReturnType<
            AlertEvaluatorRepositoryShape['listConditionStates']
        > {
            return callIdentityInternal((client) =>
                client
                    .listAlertRuleConditionStates({ ruleIds: null })
                    .pipe(Effect.map((result) => [...result.states]))
            )
        }

        listConditionStatesFor(
            ruleIds: readonly string[]
        ): ReturnType<AlertEvaluatorRepositoryShape['listConditionStatesFor']> {
            if (ruleIds.length === 0) return Effect.succeed([])
            return callIdentityInternal((client) =>
                client
                    .listAlertRuleConditionStates({ ruleIds: [...ruleIds] })
                    .pipe(Effect.map((result) => [...result.states]))
            )
        }

        reconcileConditionStates(
            input: Parameters<
                AlertEvaluatorRepositoryShape['reconcileConditionStates']
            >[0]
        ): ReturnType<
            AlertEvaluatorRepositoryShape['reconcileConditionStates']
        > {
            return callIdentityInternal((client) =>
                client
                    .reconcileAlertRuleConditionStates({
                        ruleIds: [...input.ruleIds],
                        active: input.active.map((entry) => ({
                            ruleId: entry.ruleId,
                            conditionId: entry.conditionId,
                            conditionSince: entry.conditionSince,
                            lastValue: entry.lastValue,
                            lastSeenAt: entry.lastSeenAt,
                        })),
                    })
                    .pipe(Effect.asVoid)
            )
        }

        readEvaluatorState(): ReturnType<
            AlertEvaluatorRepositoryShape['readEvaluatorState']
        > {
            return callIdentityInternal((client) =>
                client.readAlertEvaluatorState({})
            )
        }

        claimEvaluatorLease(
            input: Parameters<
                AlertEvaluatorRepositoryShape['claimEvaluatorLease']
            >[0]
        ): ReturnType<AlertEvaluatorRepositoryShape['claimEvaluatorLease']> {
            return callIdentityInternal((client) =>
                client
                    .claimAlertEvaluatorLease({
                        owner: input.owner,
                        ttlMs: input.ttlMs,
                    })
                    .pipe(Effect.map((result) => result.claimed))
            )
        }

        finishEvaluatorRun(
            input: Parameters<
                AlertEvaluatorRepositoryShape['finishEvaluatorRun']
            >[0]
        ): ReturnType<AlertEvaluatorRepositoryShape['finishEvaluatorRun']> {
            return callIdentityInternal((client) =>
                client
                    .finishAlertEvaluatorRun({
                        ...input,
                        lastMatches: [...input.lastMatches],
                    })
                    .pipe(Effect.asVoid)
            )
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
                const store = yield* MetricStoreRepository
                const readings = yield* store.readsForEvaluator({
                    metrics: input.metrics,
                    serviceId: input.serviceId,
                    at: input.at,
                    maxAgeMs: input.maxAgeMs,
                })
                for (const reading of readings) {
                    values.set(reading.metric, {
                        value: reading.value,
                        observedAt: reading.observedAt,
                    })
                }
                return values
            })
        }

        listEscalationPolicies(): ReturnType<
            AlertEvaluatorRepositoryShape['listEscalationPolicies']
        > {
            return Effect.gen(function* () {
                const clients = yield* ServiceClients
                const token = yield* identityInternalToken({
                    source: 'svc-bff',
                }).pipe(
                    Effect.mapError((cause) => new StorageFailure({ cause }))
                )
                const policies = yield* clients
                    .systemActorEffectFor(
                        'identity',
                        identityNotificationsInternalContract,
                        token
                    )
                    .listPoliciesWithSteps({})
                    .pipe(
                        Effect.mapError(
                            (cause) => new StorageFailure({ cause })
                        )
                    )
                return policies
                    .filter(({ policy }) => policy.enabled)
                    .map(({ policy }) => ({
                        id: policy.id,
                        name: policy.name,
                        isDefault: policy.isDefault,
                    }))
            })
        }
    }
}
