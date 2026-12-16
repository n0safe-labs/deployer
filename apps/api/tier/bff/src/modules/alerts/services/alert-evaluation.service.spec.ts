/* eslint-disable @typescript-eslint/no-unsafe-assignment -- vitest asymmetric matchers are typed `any` */
import { Effect } from 'effect'
import { describe, expect, it, vi } from 'vitest'

import type {
    PlatformOperationalSummary,
    PlatformSloObjective,
} from '@deployer/bff-contracts'
import {
    DatabasePort,
    StorageFailure,
} from '@deployer/shared/core/modules/database/storage'
import {
    AlertRuleRepository,
    NotificationDispatcher,
} from '@deployer/shared/core/modules/notifications/index'
import type { AlertRuleRow } from '@deployer/shared/core/modules/notifications/index'

import { PlatformMetricsClientsPort } from '../../platform-metrics/domain/platform-metrics.clients.port'
import { PlatformMetricsRepository } from '../../platform-metrics/repositories/platform-metrics.repository'
import { PlatformMetricsService } from '../../platform-metrics/services/platform-metrics/platform-metrics.service'
import { AlertEvaluatorRepository } from '../repositories/alert-evaluator.repository'

import { AlertEvaluationService } from './alert-evaluation.service'

import type {
    AlertHealthProbeReading,
    AlertRuleConditionRow,
    AlertRuleConditionStateRow,
    AlertRuleWithConditions,
    AlertSignalTarget,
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

function summary(
    overrides: Partial<PlatformOperationalSummary> = {}
): PlatformOperationalSummary {
    return {
        alerts: [],
        notChecked: [],
        denied: [],
        fleet: { registry: null, engine: null },
        slo: null,
        generatedAt: NOW.toISOString(),
        ...overrides,
    } as unknown as PlatformOperationalSummary
}

function sloObjective(
    overrides: Partial<PlatformSloObjective> = {}
): PlatformSloObjective {
    return {
        key: `service:${SERVICE_ID}:availability`,
        kind: 'availability',
        scope: 'service',
        serviceId: SERVICE_ID,
        projectId: '44444444-4444-4444-8444-444444444444',
        subject: 'api',
        target: 0.999,
        windowSeconds: 2_592_000,
        thresholdMs: null,
        samples: 100,
        good: 95,
        observedRatio: 0.95,
        observedP95Ms: 120,
        errorBudget: {
            allowed: 0.1,
            consumed: 5,
            remaining: 0,
            remainingRatio: 0,
            exhausted: true,
        },
        burnRate: { oneHour: 14.4, sixHours: 6, day: 2 },
        state: 'exhausted',
        ...overrides,
    }
}

type Harness = {
    readonly rules?: readonly AlertRuleWithConditions[]
    readonly readings?: ReadonlyMap<
        string,
        { readonly value: number; readonly observedAt: Date }
    >
    readonly readingsByService?: ReadonlyMap<
        string,
        ReadonlyMap<
            string,
            { readonly value: number; readonly observedAt: Date }
        >
    >
    readonly platformReadings?: ReadonlyMap<
        string,
        { readonly value: number; readonly observedAt: Date }
    >
    readonly health?: ReadonlyMap<string, AlertHealthProbeReading>
    readonly healthByEnvironment?: ReadonlyMap<
        string,
        ReadonlyMap<string, AlertHealthProbeReading>
    >
    readonly healthError?: string
    readonly targets?: {
        readonly services: readonly AlertSignalTarget[]
        readonly projects: readonly string[]
    }
    readonly conditionStates?: readonly AlertRuleConditionStateRow[]
    readonly openIncidents?: readonly {
        readonly id: string
        readonly channelId: string
        readonly resourceKey: string
    }[]
    readonly claim?: () => Effect.Effect<boolean>
    readonly latest?: (input: {
        readonly serviceId: string
    }) => Effect.Effect<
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
    const recordMatchHistory = vi.fn((_rows: unknown) => Effect.void)
    const listOpenIncidentsByResourcePrefix = vi.fn((_prefix: string) =>
        Effect.succeed(input.openIncidents ?? [])
    )
    const latestMetricValues = vi.fn(
        input.latest ??
            ((request: { readonly serviceId: string }) =>
                Effect.succeed(
                    input.readingsByService !== undefined
                        ? (input.readingsByService.get(request.serviceId) ??
                              new Map())
                        : (input.readings ?? new Map())
                ))
    )
    const latestHealthChecks = vi.fn(
        (request: {
            readonly serviceIds: readonly string[]
            readonly environmentId?: string | null | undefined
        }) => {
            if (input.healthError !== undefined)
                return Effect.fail(
                    new StorageFailure({
                        cause: new Error(input.healthError),
                    })
                )
            if (input.healthByEnvironment !== undefined)
                return Effect.succeed(
                    input.healthByEnvironment.get(
                        request.environmentId ?? ''
                    ) ?? new Map()
                )
            return Effect.succeed(input.health ?? new Map())
        }
    )

    const evaluator = {
        listRulesWithConditions: () => Effect.succeed([...(input.rules ?? [])]),
        listConditionsFor: () => Effect.succeed([]),
        replaceConditions: () => Effect.void,
        setEscalationBinding: () => Effect.void,
        listConditionStates: () => Effect.succeed([]),
        listConditionStatesFor: () =>
            Effect.succeed([...(input.conditionStates ?? [])]),
        reconcileConditionStates,
        readEvaluatorState: () => Effect.succeed(null),
        claimEvaluatorLease,
        finishEvaluatorRun,
        latestMetricValues,
        latestPlatformMetricValues: () =>
            Effect.succeed(input.platformReadings ?? new Map()),
        latestHealthChecks,
        listSignalTargets: () =>
            Effect.succeed(input.targets ?? { services: [], projects: [] }),
        recordMatchHistory,
        recordTestRun: () => Effect.succeed({ id: 'test-run' }),
        listMatchHistory: () => Effect.succeed([]),
        listTestRuns: () => Effect.succeed([]),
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
        env: { OBSERVABILITY_BACKGROUND_API_KEY: 'spec-background-key' },
    })
    const outcome = await Effect.runPromise(
        service
            .evaluateOnce(NOW)
            .pipe(
                Effect.provideService(
                    AlertEvaluatorRepository,
                    evaluator as never
                ),
                Effect.provideService(AlertRuleRepository, rules as never),
                Effect.provideService(
                    NotificationDispatcher,
                    dispatcher as never
                ),
                Effect.provideService(PlatformMetricsService, metrics as never),
                Effect.provideService(PlatformMetricsClientsPort, {} as never),
                Effect.provideService(PlatformMetricsRepository, {} as never),
                Effect.provideService(DatabasePort, {} as never)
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
        latestHealthChecks,
        recordMatchHistory,
    }
}

function latestHealthCheckCalls(result: {
    readonly latestHealthChecks: {
        readonly mock: {
            readonly calls: readonly (readonly unknown[])[]
        }
    }
}): readonly unknown[] {
    return result.latestHealthChecks.mock.calls.map((call) => call[0])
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

    it('records a metric read failure as typed notChecked instead of failing the tick', async () => {
        const failure = new StorageFailure({
            cause: new Error('db down'),
        })
        const result = await runOnce({
            rules: [metricRule()],
            latest: () => Effect.fail(failure),
        })

        expect(result.outcome).toHaveLength(1)
        expect(result.outcome[0]?.fired).toBe(false)
        expect(result.dispatchAlert).not.toHaveBeenCalled()
        expect(result.finishEvaluatorRun).toHaveBeenCalledWith(
            expect.objectContaining({
                error: null,
                notChecked: [
                    expect.objectContaining({
                        source: 'metric_samples',
                        reason: 'db down',
                        ruleId: RULE_ID,
                        conditionId: CONDITION_ID,
                        subjectKey: `service:${SERVICE_ID}`,
                        kind: 'metric',
                    }),
                ],
            })
        )
        // An unreadable source retains the previous duration state and never recovers.
        expect(result.reconcileConditionStates).toHaveBeenCalledWith(
            expect.objectContaining({
                ruleIds: [RULE_ID],
                active: [],
                retain: [
                    {
                        ruleId: RULE_ID,
                        conditionId: CONDITION_ID,
                        subjectKey: `service:${SERVICE_ID}`,
                    },
                ],
            })
        )
        expect(
            result.listOpenIncidentsByResourcePrefix
        ).not.toHaveBeenCalledWith(`metric-rule:${RULE_ID}`)
    })

    it('records a tick failure on the heartbeat instead of stopping the loop', async () => {
        const calls: { readonly error: string | null }[] = []
        const failure = new StorageFailure({
            cause: new Error('db down'),
        })
        const service = new AlertEvaluationService.live({
            now: () => NOW,
            owner: 'spec',
            intervalMs: 60_000,
            staleAfterMs: 300_000,
            env: { OBSERVABILITY_BACKGROUND_API_KEY: 'spec-background-key' },
        })
        const evaluator = {
            claimEvaluatorLease: () => Effect.succeed(true),
            listRulesWithConditions: () => Effect.fail(failure),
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
                Effect.provideService(AlertRuleRepository, {} as never),
                Effect.provideService(NotificationDispatcher, {} as never),
                Effect.provideService(PlatformMetricsService, {} as never),
                Effect.provideService(PlatformMetricsClientsPort, {} as never),
                Effect.provideService(PlatformMetricsRepository, {} as never),
                Effect.provideService(DatabasePort, {} as never)
            )
        )

        expect(calls).toHaveLength(1)
        expect(calls[0]?.error).toContain('db down')
    })
})

describe('AlertEvaluationService.status', () => {
    it('reads the heartbeat and reports the last snapshot source lists', async () => {
        const service = new AlertEvaluationService.live(
            {
                now: () => NOW,
                intervalMs: 60_000,
                owner: 'spec',
                env: {
                    OBSERVABILITY_BACKGROUND_API_KEY: 'spec-background-key',
                },
            },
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
                Effect.provideService(DatabasePort, {} as never)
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

describe('AlertEvaluationService multi-scope and adapter coverage', () => {
    const PROJECT_ID = '44444444-4444-4444-8444-444444444444'
    const SERVICE_ID_2 = '55555555-5555-4555-8555-555555555555'
    const CONDITION_ID_2 = '66666666-6666-4666-8666-666666666666'

    it('evaluates a project AND rule per service subject with per-subject state and resource keys', async () => {
        const rule = metricRule({
            rule: ruleRow({
                scope: 'project',
                projectId: PROJECT_ID,
                serviceId: null,
            }),
            conditions: [
                conditionRow({
                    id: CONDITION_ID,
                    kind: 'metric',
                    metric: 'cpu.percent',
                    comparator: 'gt',
                    threshold: 90,
                }),
                conditionRow({
                    id: CONDITION_ID_2,
                    kind: 'health',
                    metric: 'health.healthy',
                    comparator: 'eq',
                    threshold: 1,
                }),
            ],
        })
        const result = await runOnce({
            rules: [rule],
            targets: {
                services: [
                    { id: SERVICE_ID, projectId: PROJECT_ID },
                    { id: SERVICE_ID_2, projectId: PROJECT_ID },
                ],
                projects: [PROJECT_ID],
            },
            readingsByService: new Map([
                [
                    SERVICE_ID,
                    new Map([['cpu.percent', { value: 95, observedAt: NOW }]]),
                ],
                [
                    SERVICE_ID_2,
                    new Map([['cpu.percent', { value: 10, observedAt: NOW }]]),
                ],
            ]),
            health: new Map([
                [
                    SERVICE_ID,
                    { status: 'healthy', responseTime: 20, checkedAt: NOW },
                ],
                [
                    SERVICE_ID_2,
                    { status: 'healthy', responseTime: 20, checkedAt: NOW },
                ],
            ]),
        })

        expect(result.outcome).toHaveLength(2)
        const fired = result.outcome.find((match) => match.fired)
        expect(fired?.signal.subjectKey).toBe(
            `metric-rule:${RULE_ID}:service:${SERVICE_ID}`
        )
        expect(result.dispatchAlert).toHaveBeenCalledTimes(1)
        const delivered = result.dispatchAlert.mock.calls[0]?.[0] as {
            readonly message: { readonly resourceKey: string }
        }
        expect(delivered.message.resourceKey).toBe(
            `metric-rule:${RULE_ID}:service:${SERVICE_ID}`
        )
        expect(result.reconcileConditionStates).toHaveBeenCalledWith(
            expect.objectContaining({
                ruleIds: [RULE_ID],
                active: expect.arrayContaining([
                    expect.objectContaining({
                        ruleId: RULE_ID,
                        conditionId: CONDITION_ID,
                        subjectKey: `service:${SERVICE_ID}`,
                    }),
                    expect.objectContaining({
                        ruleId: RULE_ID,
                        conditionId: CONDITION_ID_2,
                        subjectKey: `service:${SERVICE_ID}`,
                    }),
                ]),
            })
        )
        const historyRows = result.recordMatchHistory.mock
            .calls[0]?.[0] as readonly {
            readonly subjectKey: string
            readonly resourceKey: string
            readonly source: string
            readonly fired: boolean
        }[]
        expect(historyRows).toHaveLength(1)
        expect(historyRows[0]).toMatchObject({
            subjectKey: `service:${SERVICE_ID}`,
            resourceKey: `metric-rule:${RULE_ID}:service:${SERVICE_ID}`,
            source: 'metric',
            fired: true,
        })
    })

    it('reads platform-scope metric conditions from service_id IS NULL series on the platform subject', async () => {
        const rule = metricRule({
            rule: ruleRow({
                scope: 'platform',
                projectId: null,
                serviceId: null,
            }),
            conditions: [
                conditionRow({
                    kind: 'metric',
                    metric: 'platform.deployments',
                    comparator: 'gt',
                    threshold: 10,
                }),
            ],
        })
        const result = await runOnce({
            rules: [rule],
            platformReadings: new Map([
                ['platform.deployments', { value: 15, observedAt: NOW }],
            ]),
        })

        expect(result.outcome).toHaveLength(1)
        expect(result.outcome[0]?.fired).toBe(true)
        expect(result.outcome[0]?.signal.subjectKey).toBe(
            `metric-rule:${RULE_ID}:platform`
        )
        expect(result.dispatchAlert).toHaveBeenCalledTimes(1)
        expect(result.reconcileConditionStates).toHaveBeenCalledWith(
            expect.objectContaining({
                active: [expect.objectContaining({ subjectKey: 'platform' })],
            })
        )
    })

    it('maps health probes honestly and treats no probe as missing, not healthy', async () => {
        const rule = metricRule({
            conditions: [
                conditionRow({
                    kind: 'health',
                    metric: 'health.healthy',
                    comparator: 'eq',
                    threshold: 1,
                }),
            ],
        })
        const missing = await runOnce({ rules: [rule], health: new Map() })
        expect(missing.outcome[0]?.fired).toBe(false)
        expect(missing.dispatchAlert).not.toHaveBeenCalled()
        expect(missing.finishEvaluatorRun).toHaveBeenCalledWith(
            expect.objectContaining({ notChecked: [] })
        )
        expect(missing.reconcileConditionStates).toHaveBeenCalledWith({
            ruleIds: [RULE_ID],
            active: [],
        })

        const healthy = await runOnce({
            rules: [rule],
            health: new Map([
                [
                    SERVICE_ID,
                    { status: 'healthy', responseTime: 12, checkedAt: NOW },
                ],
            ]),
        })
        expect(healthy.outcome[0]?.fired).toBe(true)
    })

    it('types an unavailable health source as notChecked, retains state and skips recovery', async () => {
        const rule = metricRule({
            conditions: [
                conditionRow({
                    kind: 'health',
                    metric: 'health.responseTimeMs',
                    comparator: 'gt',
                    threshold: 1000,
                }),
            ],
        })
        const result = await runOnce({
            rules: [rule],
            healthError: 'health table unavailable',
            openIncidents: [
                {
                    id: 'incident-1',
                    channelId: 'channel-1',
                    resourceKey: `metric-rule:${RULE_ID}`,
                },
            ],
            conditionStates: [
                {
                    id: 'state-1',
                    ruleId: RULE_ID,
                    conditionId: CONDITION_ID,
                    subjectKey: `service:${SERVICE_ID}`,
                    conditionSince: new Date(NOW.getTime() - 60_000),
                    lastValue: 2000,
                    lastSeenAt: NOW,
                    updatedAt: NOW,
                },
            ],
        })

        expect(result.outcome[0]?.fired).toBe(false)
        expect(result.dispatchAlert).not.toHaveBeenCalled()
        expect(result.deliverToChannel).not.toHaveBeenCalled()
        expect(result.reconcileConditionStates).toHaveBeenCalledWith(
            expect.objectContaining({
                active: [],
                retain: [
                    {
                        ruleId: RULE_ID,
                        conditionId: CONDITION_ID,
                        subjectKey: `service:${SERVICE_ID}`,
                    },
                ],
            })
        )
        expect(result.finishEvaluatorRun).toHaveBeenCalledWith(
            expect.objectContaining({
                notChecked: [
                    expect.objectContaining({
                        source: 'health_checks',
                        reason: 'health table unavailable',
                    }),
                ],
            })
        )
    })

    it('reads SLO and budget fields from the platform snapshot and types unavailable slo source', async () => {
        const rule = metricRule({
            conditions: [
                conditionRow({
                    id: CONDITION_ID,
                    kind: 'slo',
                    metric: 'slo.availability.burnRate.oneHour',
                    comparator: 'gt',
                    threshold: 10,
                }),
                conditionRow({
                    id: CONDITION_ID_2,
                    kind: 'budget',
                    metric: 'budget.availability.remainingRatio',
                    comparator: 'lt',
                    threshold: 0.5,
                }),
            ],
        })
        const objective = sloObjective()
        const sloSummary = {
            objectives: [objective],
            exhausted: 1,
            atRisk: 0,
            generatedAt: NOW.toISOString(),
        }
        const fired = await runOnce({
            rules: [rule],
            snapshot: () => Effect.succeed(summary({ slo: sloSummary })),
        })
        expect(fired.outcome[0]?.fired).toBe(true)
        expect(fired.outcome[0]?.signal.value).toBe(14.4)
        expect(fired.dispatchAlert).toHaveBeenCalledTimes(1)
        expect(fired.recordMatchHistory).toHaveBeenCalledWith([
            expect.objectContaining({ source: 'slo', fired: true }),
        ])

        const unavailable = await runOnce({
            rules: [rule],
            snapshot: () =>
                Effect.succeed(
                    summary({
                        notChecked: ['slo'],
                        slo: null,
                    })
                ),
            openIncidents: [
                {
                    id: 'incident-1',
                    channelId: 'channel-1',
                    resourceKey: `metric-rule:${RULE_ID}`,
                },
            ],
        })
        expect(unavailable.outcome[0]?.fired).toBe(false)
        expect(unavailable.dispatchAlert).not.toHaveBeenCalled()
        expect(unavailable.deliverToChannel).not.toHaveBeenCalled()
        expect(
            unavailable.listOpenIncidentsByResourcePrefix
        ).not.toHaveBeenCalledWith(`metric-rule:${RULE_ID}`)
        expect(unavailable.finishEvaluatorRun).toHaveBeenCalledWith(
            expect.objectContaining({
                notChecked: expect.arrayContaining([
                    expect.objectContaining({
                        source: 'slo',
                        reason: expect.stringContaining('not checked'),
                    }),
                ]),
            })
        )
        expect(unavailable.reconcileConditionStates).toHaveBeenCalledWith(
            expect.objectContaining({
                active: [],
                retain: expect.arrayContaining([
                    expect.objectContaining({
                        conditionId: CONDITION_ID,
                        subjectKey: `service:${SERVICE_ID}`,
                    }),
                ]),
            })
        )

        const unknownObjective = await runOnce({
            rules: [rule],
            snapshot: () =>
                Effect.succeed(
                    summary({
                        slo: {
                            ...sloSummary,
                            objectives: [
                                sloObjective({
                                    state: 'unknown',
                                    observedRatio: null,
                                    observedP95Ms: null,
                                    burnRate: {
                                        oneHour: null,
                                        sixHours: null,
                                        day: null,
                                    },
                                }),
                            ],
                        },
                    })
                ),
        })
        expect(unknownObjective.outcome[0]?.fired).toBe(false)
        expect(unknownObjective.finishEvaluatorRun).toHaveBeenCalledWith(
            expect.objectContaining({ notChecked: [] })
        )
    })

    it('reads engine counts on platform scope and types denied engine as notChecked', async () => {
        const rule = metricRule({
            rule: ruleRow({
                scope: 'platform',
                projectId: null,
                serviceId: null,
            }),
            conditions: [
                conditionRow({
                    kind: 'engine',
                    metric: 'engine.nodes.down',
                    comparator: 'gt',
                    threshold: 2,
                }),
            ],
        })
        const fired = await runOnce({
            rules: [rule],
            snapshot: () =>
                Effect.succeed(
                    summary({
                        fleet: {
                            registry: null,
                            engine: {
                                active: 2,
                                down: 3,
                                managers: 1,
                                workers: 1,
                            },
                        },
                    })
                ),
        })
        expect(fired.outcome[0]?.fired).toBe(true)
        expect(fired.outcome[0]?.signal.value).toBe(3)
        expect(fired.dispatchAlert).toHaveBeenCalledWith(
            expect.objectContaining({
                message: expect.objectContaining({
                    resourceKey: `metric-rule:${RULE_ID}:platform`,
                }),
            })
        )
        expect(fired.recordMatchHistory).toHaveBeenCalledWith([
            expect.objectContaining({ source: 'engine', fired: true }),
        ])

        const denied = await runOnce({
            rules: [rule],
            snapshot: () =>
                Effect.succeed(
                    summary({
                        denied: ['engine'],
                        fleet: { registry: null, engine: null },
                    })
                ),
        })
        expect(denied.outcome[0]?.fired).toBe(false)
        expect(denied.dispatchAlert).not.toHaveBeenCalled()
        expect(denied.finishEvaluatorRun).toHaveBeenCalledWith(
            expect.objectContaining({
                notChecked: [
                    expect.objectContaining({
                        source: 'engine',
                        reason: expect.stringContaining('denied'),
                    }),
                ],
            })
        )
    })

    it('evaluates a platform-scope AND rule on the platform subject', async () => {
        const rule = metricRule({
            rule: ruleRow({
                scope: 'platform',
                projectId: null,
                serviceId: null,
            }),
            conditions: [
                conditionRow({
                    id: CONDITION_ID,
                    kind: 'metric',
                    metric: 'platform.deployments',
                    comparator: 'gt',
                    threshold: 10,
                }),
                conditionRow({
                    id: CONDITION_ID_2,
                    kind: 'engine',
                    metric: 'engine.nodes.down',
                    comparator: 'gt',
                    threshold: 2,
                }),
            ],
        })
        const result = await runOnce({
            rules: [rule],
            platformReadings: new Map([
                ['platform.deployments', { value: 15, observedAt: NOW }],
            ]),
            snapshot: () =>
                Effect.succeed(
                    summary({
                        fleet: {
                            registry: null,
                            engine: {
                                active: 2,
                                down: 3,
                                managers: 1,
                                workers: 1,
                            },
                        },
                    })
                ),
        })

        expect(result.outcome).toHaveLength(1)
        expect(result.outcome[0]?.fired).toBe(true)
        expect(result.outcome[0]?.signal.subjectKey).toBe(
            `metric-rule:${RULE_ID}:platform`
        )
        expect(result.dispatchAlert).toHaveBeenCalledTimes(1)
        expect(result.reconcileConditionStates).toHaveBeenCalledWith(
            expect.objectContaining({
                active: expect.arrayContaining([
                    expect.objectContaining({ subjectKey: 'platform' }),
                ]),
            })
        )
    })

    it('scopes health probes to the rule environment and never borrows another environment probe', async () => {
        const ENV_ID = '99999999-9999-4999-8999-999999999999'
        const rule = metricRule({
            rule: ruleRow({ environmentId: ENV_ID }),
            conditions: [
                conditionRow({
                    kind: 'health',
                    metric: 'health.healthy',
                    comparator: 'eq',
                    threshold: 1,
                }),
            ],
        })
        const healthyInOtherEnv = await runOnce({
            rules: [rule],
            healthByEnvironment: new Map([
                [
                    '',
                    new Map([
                        [
                            SERVICE_ID,
                            {
                                status: 'healthy',
                                responseTime: 10,
                                checkedAt: NOW,
                            },
                        ],
                    ]),
                ],
                [ENV_ID, new Map()],
            ]),
        })
        expect(latestHealthCheckCalls(healthyInOtherEnv)[0]).toMatchObject({
            serviceIds: [SERVICE_ID],
            environmentId: ENV_ID,
        })
        expect(healthyInOtherEnv.outcome[0]?.fired).toBe(false)
        expect(healthyInOtherEnv.dispatchAlert).not.toHaveBeenCalled()
        expect(healthyInOtherEnv.reconcileConditionStates).toHaveBeenCalledWith(
            {
                ruleIds: [RULE_ID],
                active: [],
            }
        )

        const healthyInEnv = await runOnce({
            rules: [rule],
            healthByEnvironment: new Map([
                [
                    ENV_ID,
                    new Map([
                        [
                            SERVICE_ID,
                            {
                                status: 'healthy',
                                responseTime: 10,
                                checkedAt: NOW,
                            },
                        ],
                    ]),
                ],
                ['', new Map()],
            ]),
        })
        expect(healthyInEnv.outcome[0]?.fired).toBe(true)
        expect(healthyInEnv.dispatchAlert).toHaveBeenCalledTimes(1)
        expect(latestHealthCheckCalls(healthyInEnv)[0]).toMatchObject({
            environmentId: ENV_ID,
        })
    })

    it('keeps rule.environmentId null as latest probe across environments', async () => {
        const rule = metricRule({
            conditions: [
                conditionRow({
                    kind: 'health',
                    metric: 'health.healthy',
                    comparator: 'eq',
                    threshold: 1,
                }),
            ],
        })
        const result = await runOnce({
            rules: [rule],
            health: new Map([
                [
                    SERVICE_ID,
                    { status: 'healthy', responseTime: 12, checkedAt: NOW },
                ],
            ]),
        })
        expect(result.outcome[0]?.fired).toBe(true)
        expect(latestHealthCheckCalls(result)[0]).toMatchObject({
            environmentId: null,
        })
    })

    it('evaluates project-scope engine rules on a fallback project subject as typed notChecked', async () => {
        const rule = metricRule({
            rule: ruleRow({
                scope: 'project',
                projectId: PROJECT_ID,
                serviceId: null,
            }),
            conditions: [
                conditionRow({
                    kind: 'engine',
                    metric: 'engine.nodes.down',
                    comparator: 'gt',
                    threshold: 1,
                }),
            ],
        })
        const result = await runOnce({
            rules: [rule],
            targets: { services: [], projects: [PROJECT_ID] },
        })

        expect(result.outcome).toHaveLength(1)
        expect(result.outcome[0]?.fired).toBe(false)
        expect(result.outcome[0]?.signal.subjectKey).toBe(
            `metric-rule:${RULE_ID}:project:${PROJECT_ID}`
        )
        expect(result.dispatchAlert).not.toHaveBeenCalled()
        expect(result.deliverToChannel).not.toHaveBeenCalled()
        expect(
            result.listOpenIncidentsByResourcePrefix
        ).not.toHaveBeenCalledWith(
            `metric-rule:${RULE_ID}:project:${PROJECT_ID}`
        )
        expect(result.reconcileConditionStates).toHaveBeenCalledWith(
            expect.objectContaining({
                ruleIds: [RULE_ID],
                active: [],
                retain: [
                    {
                        ruleId: RULE_ID,
                        conditionId: CONDITION_ID,
                        subjectKey: `project:${PROJECT_ID}`,
                    },
                ],
            })
        )
        expect(result.finishEvaluatorRun).toHaveBeenCalledWith(
            expect.objectContaining({
                notChecked: [
                    expect.objectContaining({
                        source: 'engine',
                        ruleId: RULE_ID,
                        conditionId: CONDITION_ID,
                        subjectKey: `project:${PROJECT_ID}`,
                    }),
                ],
            })
        )
    })

    it('types unsupported engine scope as notChecked without dispatching', async () => {
        const rule = metricRule({
            conditions: [
                conditionRow({
                    kind: 'engine',
                    metric: 'engine.nodes.down',
                    comparator: 'gt',
                    threshold: 1,
                }),
            ],
        })
        const result = await runOnce({ rules: [rule] })
        expect(result.outcome[0]?.fired).toBe(false)
        expect(result.dispatchAlert).not.toHaveBeenCalled()
        expect(result.finishEvaluatorRun).toHaveBeenCalledWith(
            expect.objectContaining({
                notChecked: [
                    expect.objectContaining({
                        source: 'engine',
                        reason: expect.stringContaining('platform'),
                    }),
                ],
            })
        )
    })
})

describe('AlertEvaluationService.status persisted notChecked', () => {
    it('reads structured not-checked facts and platform lists from the persisted row', async () => {
        const service = new AlertEvaluationService.live({
            now: () => NOW,
            intervalMs: 60_000,
            owner: 'spec',
            env: { OBSERVABILITY_BACKGROUND_API_KEY: 'spec-background-key' },
        })
        const status = await Effect.runPromise(
            service.status().pipe(
                Effect.provideService(AlertEvaluatorRepository, {
                    readEvaluatorState: () =>
                        Effect.succeed({
                            id: 'default',
                            leaseOwner: null,
                            leaseExpiresAt: null,
                            lastStartedAt: NOW,
                            lastFinishedAt: NOW,
                            lastSuccessAt: NOW,
                            lastError: null,
                            evaluatedRules: 2,
                            activeMatches: 1,
                            lastMatches: [],
                            lastNotChecked: [
                                {
                                    source: 'health_checks',
                                    reason: 'db down',
                                    ruleId: RULE_ID,
                                    conditionId: CONDITION_ID,
                                    subjectKey: `service:${SERVICE_ID}`,
                                    kind: 'health',
                                },
                            ],
                            lastPlatformNotChecked: ['slo'],
                            lastPlatformDenied: ['engine'],
                            updatedAt: NOW,
                        }),
                } as never),
                Effect.provideService(DatabasePort, {} as never)
            )
        )

        expect(status).toMatchObject({
            running: false,
            lastSuccessAt: NOW.toISOString(),
            evaluatedRules: 2,
            activeMatches: 1,
            platformNotChecked: ['slo'],
            platformDenied: ['engine'],
            notChecked: [
                {
                    source: 'health_checks',
                    reason: 'db down',
                    ruleId: RULE_ID,
                    conditionId: CONDITION_ID,
                    subjectKey: `service:${SERVICE_ID}`,
                    kind: 'health',
                },
            ],
        })
    })
})
