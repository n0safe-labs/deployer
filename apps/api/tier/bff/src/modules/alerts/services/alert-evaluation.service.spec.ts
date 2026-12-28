import { Effect } from 'effect'
import { describe, expect, it, vi } from 'vitest'

import type { PlatformOperationalSummary } from '@deployer/bff-contracts'
import { PlatformSecret } from '@deployer/shared/core/modules/auth/orpc/secrets'
import { StorageFailure } from '@deployer/shared/core/modules/database/storage'
import { ServiceClients } from '@deployer/shared/server'

import { NotificationDispatcher } from '../../notifications/remote/dispatcher'
import { PlatformMetricsClientsPort } from '../../platform-metrics/domain/platform-metrics.clients.port'
import { MetricStoreRepository } from '../../platform-metrics/repositories/metric-store.repository'
import { PlatformMetricsRepository } from '../../platform-metrics/repositories/platform-metrics.repository'
import { PlatformMetricsService } from '../../platform-metrics/services/platform-metrics/platform-metrics.service'
import { AlertRuleRepository } from '../remote/alert-rule.repository'
import type { AlertRuleRow } from '../remote/types'
import { AlertEvaluatorRepository } from '../repositories/alert-evaluator.repository'

import { AlertEvaluationService } from './alert-evaluation.service'

import type {
    AlertRuleConditionRow,
    AlertRuleWithConditions,
} from '../repositories/alert-evaluator.repository'

const NOW = new Date('2026-01-01T00:10:00.000Z')
const RULE_ID = '11111111-1111-4111-8111-111111111111'
const CONDITION_ID = '33333333-3333-4333-8333-333333333333'
const SERVICE_ID = '22222222-2222-4222-8222-222222222222'

function ruleRow(overrides: Partial<AlertRuleRow> = {}): AlertRuleRow {
    return {
        id: RULE_ID,
        name: 'CPU high',
        description: null,
        scope: 'service',
        projectId: '44444444-4444-4444-8444-444444444444',
        serviceId: SERVICE_ID,
        environmentId: null,
        conditionKind: 'metric',
        eventType: null,
        metric: 'cpu.percent',
        comparator: 'gt',
        threshold: 90,
        durationSeconds: 0,
        severity: 'critical',
        routing: { channelIds: [], allChannels: true },
        labels: {},
        cooldownSeconds: 300,
        enabled: true,
        createdBy: null,
        createdAt: NOW,
        updatedAt: NOW,
        ...overrides,
    }
}

function conditionRow(
    overrides: Partial<AlertRuleConditionRow> = {}
): AlertRuleConditionRow {
    return {
        id: CONDITION_ID,
        ruleId: RULE_ID,
        position: 0,
        kind: 'metric',
        metric: 'cpu.percent',
        comparator: 'gt',
        threshold: 90,
        durationSeconds: 0,
        enabled: true,
        createdAt: NOW,
        ...overrides,
    }
}

function metricRule(
    overrides: Partial<AlertRuleWithConditions> = {}
): AlertRuleWithConditions {
    return {
        rule: ruleRow(),
        conditions: [conditionRow()],
        escalationPolicyId: null,
        ...overrides,
    }
}

function summary(): PlatformOperationalSummary {
    return {
        alerts: [],
        notChecked: [],
        denied: [],
    } as unknown as PlatformOperationalSummary
}

type Harness = {
    readonly rules?: readonly AlertRuleWithConditions[]
    readonly readings?: ReadonlyMap<
        string,
        { readonly value: number; readonly observedAt: Date }
    >
    readonly openIncidents?: readonly {
        readonly id: string
        readonly channelId: string
        readonly resourceKey: string
    }[]
    readonly claim?: () => Effect.Effect<boolean>
    readonly latest?: () => Effect.Effect<
        ReadonlyMap<
            string,
            { readonly value: number; readonly observedAt: Date }
        >,
        StorageFailure
    >
    readonly snapshot?: () => Effect.Effect<PlatformOperationalSummary>
}

async function runOnce(input: Harness = {}) {
    const dispatchAlert = vi.fn((_input: unknown) => Effect.void)
    const deliverToChannel = vi.fn((_input: unknown) =>
        Effect.succeed({ delivered: true })
    )
    const claimEvaluatorLease = vi.fn(
        input.claim ?? (() => Effect.succeed(true))
    )
    const reconcileConditionStates = vi.fn((_input: unknown) => Effect.void)
    const finishEvaluatorRun = vi.fn((_input: unknown) => Effect.void)
    const resolveIncident = vi.fn((_input: unknown) => Effect.void)
    const listOpenIncidentsByResourcePrefix = vi.fn((_prefix: string) =>
        Effect.succeed(input.openIncidents ?? [])
    )
    const latestMetricValues = vi.fn(
        input.latest ?? (() => Effect.succeed(input.readings ?? new Map()))
    )

    const evaluator = {
        listRulesWithConditions: () => Effect.succeed([...(input.rules ?? [])]),
        listConditionsFor: () => Effect.succeed([]),
        replaceConditions: () => Effect.void,
        setEscalationBinding: () => Effect.void,
        listConditionStates: () => Effect.succeed([]),
        listConditionStatesFor: () => Effect.succeed([]),
        reconcileConditionStates,
        readEvaluatorState: () => Effect.succeed(null),
        claimEvaluatorLease,
        finishEvaluatorRun,
        latestMetricValues,
        listEscalationPolicies: () => Effect.succeed([]),
    }
    const rules = {
        listAlertRuleStates: () => Effect.succeed([]),
        reconcileAlertRuleStates: () => Effect.void,
        listOpenIncidentsByResourcePrefix,
        resolveIncident,
    }
    const dispatcher = {
        dispatchAlert,
        deliverToChannel,
    }
    const metrics = {
        snapshot: input.snapshot ?? (() => Effect.succeed(summary())),
    }

    const service = new AlertEvaluationService.live({
        now: () => NOW,
        owner: 'spec',
        intervalMs: 60_000,
        staleAfterMs: 300_000,
    })
    const outcome = await Effect.runPromise(
        service.evaluateOnce(NOW).pipe(
            Effect.provideService(AlertEvaluatorRepository, evaluator as never),
            Effect.provideService(AlertRuleRepository, rules as never),
            Effect.provideService(NotificationDispatcher, dispatcher as never),
            Effect.provideService(PlatformMetricsService, metrics as never),
            Effect.provideService(PlatformMetricsClientsPort, {} as never),
            Effect.provideService(PlatformMetricsRepository, {} as never),
            Effect.provideService(MetricStoreRepository, {} as never),
            Effect.provideService(PlatformSecret, {
                get: () => Effect.succeed('platform-secret'),
                accepted: () => Effect.succeed([]),
            } as never),
            Effect.provideService(ServiceClients, {} as never)
        )
    )

    return {
        outcome,
        dispatchAlert,
        deliverToChannel,
        claimEvaluatorLease,
        reconcileConditionStates,
        finishEvaluatorRun,
        listOpenIncidentsByResourcePrefix,
        latestMetricValues,
    }
}

describe('AlertEvaluationService.evaluateOnce', () => {
    it('does nothing when the lease is held by another replica', async () => {
        const result = await runOnce({
            rules: [metricRule()],
            claim: () => Effect.succeed(false),
        })

        expect(result.outcome).toEqual([])
        expect(result.claimEvaluatorLease).toHaveBeenCalledWith({
            owner: 'spec',
            ttlMs: 180_000,
        })
        expect(result.dispatchAlert).not.toHaveBeenCalled()
        expect(result.finishEvaluatorRun).not.toHaveBeenCalled()
    })

    it('dispatches one fired metric rule with its id and cooldown', async () => {
        const result = await runOnce({
            rules: [metricRule()],
            readings: new Map([
                ['cpu.percent', { value: 95, observedAt: NOW }],
            ]),
        })

        expect(result.outcome).toHaveLength(1)
        expect(result.dispatchAlert).toHaveBeenCalledTimes(1)
        const delivered = result.dispatchAlert.mock.calls[0]?.[0] as {
            readonly ruleId: string
            readonly cooldownMs: number
            readonly channelIds: readonly string[] | null
            readonly message: {
                readonly resourceKey: string
                readonly severity: string
            }
        }
        expect(delivered.ruleId).toBe(RULE_ID)
        expect(delivered.cooldownMs).toBe(300_000)
        expect(delivered.channelIds).toBeNull()
        expect(delivered.message.resourceKey).toBe(`metric-rule:${RULE_ID}`)
        expect(delivered.message.severity).toBe('critical')
        expect(result.reconcileConditionStates).toHaveBeenCalledWith(
            expect.objectContaining({
                ruleIds: [RULE_ID],
                active: [
                    expect.objectContaining({
                        ruleId: RULE_ID,
                        conditionId: CONDITION_ID,
                    }),
                ],
            })
        )
        expect(result.finishEvaluatorRun).toHaveBeenCalledWith(
            expect.objectContaining({
                error: null,
                evaluatedRules: 1,
                activeMatches: 1,
            })
        )
        expect(
            (
                result.finishEvaluatorRun.mock.calls[0]?.[0] as {
                    readonly lastMatches: readonly unknown[]
                }
            ).lastMatches
        ).toHaveLength(1)
    })

    it('clears the condition state and does not dispatch when the condition is false', async () => {
        const result = await runOnce({
            rules: [metricRule()],
            readings: new Map([
                ['cpu.percent', { value: 10, observedAt: NOW }],
            ]),
        })

        expect(result.outcome).toHaveLength(1)
        expect(result.outcome[0]?.fired).toBe(false)
        expect(result.dispatchAlert).not.toHaveBeenCalled()
        expect(result.reconcileConditionStates).toHaveBeenCalledWith({
            ruleIds: [RULE_ID],
            active: [],
        })
        expect(result.listOpenIncidentsByResourcePrefix).toHaveBeenCalledWith(
            `metric-rule:${RULE_ID}`
        )
        expect(result.deliverToChannel).not.toHaveBeenCalled()
    })

    it('does not dispatch or recover when the metric is missing', async () => {
        const result = await runOnce({ rules: [metricRule()] })

        expect(result.outcome).toHaveLength(1)
        expect(result.outcome[0]?.fired).toBe(false)
        expect(result.dispatchAlert).not.toHaveBeenCalled()
        expect(
            result.listOpenIncidentsByResourcePrefix
        ).not.toHaveBeenCalledWith(`metric-rule:${RULE_ID}`)
        expect(result.deliverToChannel).not.toHaveBeenCalled()
        expect(result.reconcileConditionStates).toHaveBeenCalledWith({
            ruleIds: [RULE_ID],
            active: [],
        })
    })

    it('records the failure on the heartbeat instead of stopping the loop', async () => {
        const calls: { readonly error: string | null }[] = []
        const failure = new StorageFailure({
            cause: new Error('db down'),
        })
        const service = new AlertEvaluationService.live({
            now: () => NOW,
            owner: 'spec',
            intervalMs: 60_000,
            staleAfterMs: 300_000,
        })
        const evaluator = {
            claimEvaluatorLease: () => Effect.succeed(true),
            listRulesWithConditions: () => Effect.succeed([metricRule()]),
            listConditionStatesFor: () => Effect.succeed([]),
            latestMetricValues: () => Effect.fail(failure),
            reconcileConditionStates: () => Effect.void,
            finishEvaluatorRun: (input: { readonly error: string | null }) =>
                Effect.sync(() => {
                    calls.push({ error: input.error })
                }),
        }

        await Effect.runPromise(
            service.evaluateOnce(NOW).pipe(
                Effect.catchCause(() => Effect.void),
                Effect.provideService(
                    AlertEvaluatorRepository,
                    evaluator as never
                ),
                Effect.provideService(AlertRuleRepository, {
                    listAlertRuleStates: () => Effect.succeed([]),
                    reconcileAlertRuleStates: () => Effect.void,
                    listOpenIncidentsByResourcePrefix: () => Effect.succeed([]),
                    resolveIncident: () => Effect.void,
                } as never),
                Effect.provideService(NotificationDispatcher, {
                    dispatchAlert: () => Effect.void,
                    deliverToChannel: () => Effect.succeed({ delivered: true }),
                } as never),
                Effect.provideService(PlatformMetricsService, {
                    snapshot: () => Effect.succeed(summary()),
                } as never),
                Effect.provideService(PlatformMetricsClientsPort, {} as never),
                Effect.provideService(PlatformMetricsRepository, {} as never),
                Effect.provideService(MetricStoreRepository, {} as never),
                Effect.provideService(PlatformSecret, {
                    get: () => Effect.succeed('platform-secret'),
                    accepted: () => Effect.succeed([]),
                } as never),
                Effect.provideService(ServiceClients, {} as never)
            )
        )

        expect(calls).toHaveLength(1)
        expect(calls[0]?.error).toContain('db down')
    })
})

describe('AlertEvaluationService.status', () => {
    it('reads the heartbeat and reports the last snapshot source lists', async () => {
        const service = new AlertEvaluationService.live(
            { now: () => NOW, intervalMs: 60_000, owner: 'spec' },
            { notChecked: ['fleet'], denied: ['runtime'] }
        )

        const status = await Effect.runPromise(
            service.status().pipe(
                Effect.provideService(AlertEvaluatorRepository, {
                    readEvaluatorState: () => Effect.succeed(null),
                } as never),
                Effect.provideService(AlertRuleRepository, {} as never),
                Effect.provideService(NotificationDispatcher, {} as never),
                Effect.provideService(PlatformMetricsService, {} as never),
                Effect.provideService(PlatformMetricsClientsPort, {} as never),
                Effect.provideService(PlatformMetricsRepository, {} as never),
                Effect.provideService(ServiceClients, {} as never),
                Effect.provideService(PlatformSecret, {
                    get: () => Effect.succeed('platform-secret'),
                    accepted: () => Effect.succeed([]),
                } as never)
            )
        )

        expect(status).toMatchObject({
            running: false,
            leaseHeld: false,
            intervalSeconds: 60,
            lastError: null,
            platformNotChecked: ['fleet'],
            platformDenied: ['runtime'],
        })
    })
})
