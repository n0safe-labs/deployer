import { Effect } from 'effect'
import { describe, expect, it, vi } from 'vitest'

import type { PlatformOperationalSummary } from '@deployer/bff-contracts'
import {
    alertRuleDryRunEvaluationSchema,
    type AlertRuleCreate,
    type AlertRuleDryRunInput,
    type AlertRuleUpdate,
} from '@deployer/bff-contracts/modules/alerts'
import type { AlertEvaluatorNotChecked } from '@deployer/schema/global/platform/alert-evaluator'
import {
    DatabasePort,
    StorageFailure,
} from '@deployer/shared/core/modules/database/storage'
import {
    AlertRuleRepository,
    NotificationRepository,
} from '@deployer/shared/core/modules/notifications/index'
import type { AlertRuleRow } from '@deployer/shared/core/modules/notifications/index'

import { PlatformAuditRepository } from '../../platform-audit/repositories/platform-audit.repository'
import { PlatformAuditService } from '../../platform-audit/services/platform-audit.service'
import { PlatformMetricsClientsPort } from '../../platform-metrics/domain/platform-metrics.clients.port'
import { PlatformMetricsRepository } from '../../platform-metrics/repositories/platform-metrics.repository'
import { PlatformMetricsService } from '../../platform-metrics/services/platform-metrics/platform-metrics.service'
import { AlertEvaluatorRepository } from '../repositories/alert-evaluator.repository'

import { AlertEvaluationService } from './alert-evaluation.service'
import { AlertRulesService } from './alert-rules.service'

import type {
    AlertRuleConditionRow,
    AlertRuleConditionStateRow,
    AlertRuleMatchHistoryRow,
    AlertRuleTestRunRow,
} from '../repositories/alert-evaluator.repository'

const NOW = new Date()
const RULE_ID = '11111111-1111-4111-8111-111111111111'
const SERVICE_ID = '22222222-2222-4222-8222-222222222222'
const PROJECT_ID = '44444444-4444-4444-8444-444444444444'
const CONDITION_ID = '33333333-3333-4333-8333-333333333333'

function ruleRow(overrides: Partial<AlertRuleRow> = {}): AlertRuleRow {
    return {
        id: RULE_ID,
        name: 'CPU high',
        description: null,
        scope: 'service',
        projectId: null,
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
        durationSeconds: 60,
        enabled: true,
        createdAt: NOW,
        ...overrides,
    }
}

function summary(): PlatformOperationalSummary {
    return {
        alerts: [],
        notChecked: [],
        denied: [],
        fleet: { registry: null, engine: null },
        slo: null,
        generatedAt: NOW.toISOString(),
    } as unknown as PlatformOperationalSummary
}

const actor = { userId: 'user-1', label: 'Operator' }

function provideRuleDeps(
    effect: Effect.Effect<unknown, unknown, unknown>,
    deps: {
        readonly evaluator: Record<string, unknown>
        readonly repository?: Record<string, unknown>
        readonly snapshot?: () => Effect.Effect<PlatformOperationalSummary>
        readonly audit?: Record<string, unknown>
    }
) {
    const evaluation = new AlertEvaluationService.live({
        now: () => NOW,
        owner: 'spec',
        intervalMs: 60_000,
        staleAfterMs: 300_000,
        env: { OBSERVABILITY_BACKGROUND_API_KEY: 'spec-background-key' },
    })
    return Effect.runPromise(
        (effect as Effect.Effect<unknown, unknown>).pipe(
            Effect.provideService(
                AlertEvaluatorRepository,
                deps.evaluator as never
            ),
            Effect.provideService(
                AlertRuleRepository,
                (deps.repository ?? {}) as never
            ),
            Effect.provideService(NotificationRepository, {} as never),
            Effect.provideService(AlertEvaluationService, evaluation as never),
            Effect.provideService(PlatformMetricsService, {
                snapshot: deps.snapshot ?? (() => Effect.succeed(summary())),
            } as never),
            Effect.provideService(PlatformMetricsClientsPort, {} as never),
            Effect.provideService(PlatformMetricsRepository, {} as never),
            Effect.provideService(
                PlatformAuditService,
                (deps.audit ?? {
                    recordQuietly: () => Effect.void,
                }) as never
            ),
            Effect.provideService(PlatformAuditRepository, {} as never),
            Effect.provideService(DatabasePort, {} as never)
        )
    )
}

describe('AlertRulesService.dryRun', () => {
    it('previews a draft rule against current signals, persists a test run and mutates nothing', async () => {
        const recordTestRun = vi.fn((_input: unknown) =>
            Effect.succeed({ id: 'test-run-1' })
        )
        const reconcileConditionStates = vi.fn(() => Effect.void)
        const recordMatchHistory = vi.fn(() => Effect.void)
        const listConditionStatesFor = vi.fn(() => Effect.succeed([]))
        const latestMetricValues = vi.fn(() =>
            Effect.succeed(
                new Map([['cpu.percent', { value: 95, observedAt: NOW }]])
            )
        )
        const evaluator = {
            listConditionStatesFor,
            reconcileConditionStates,
            recordMatchHistory,
            recordTestRun,
            latestMetricValues,
            latestPlatformMetricValues: () => Effect.succeed(new Map()),
            latestHealthChecks: () => Effect.succeed(new Map()),
            listSignalTargets: () =>
                Effect.succeed({ services: [], projects: [] }),
            listMatchHistory: () => Effect.succeed([]),
            listTestRuns: () => Effect.succeed([]),
            readEvaluatorState: () => Effect.succeed(null),
        }
        const draft: AlertRuleDryRunInput = {
            rule: {
                name: 'Draft CPU',
                description: null,
                scope: 'service',
                projectId: null,
                serviceId: SERVICE_ID,
                environmentId: null,
                conditions: [
                    {
                        kind: 'metric',
                        metric: 'cpu.percent',
                        comparator: 'gt',
                        threshold: 90,
                        durationSeconds: 0,
                        enabled: true,
                    },
                ],
                severity: 'critical',
                routing: { channelIds: [], allChannels: true },
                labels: {},
                cooldownSeconds: 900,
                enabled: true,
            } as unknown as NonNullable<AlertRuleDryRunInput['rule']>,
        }
        const service = new AlertRulesService.live()
        const result = (await provideRuleDeps(service.dryRun(actor, draft), {
            evaluator,
        })) as {
            readonly testRunId: string
            readonly mode: string
            readonly ruleId: string | null
            readonly wouldFire: boolean
            readonly firing: boolean
            readonly notChecked: readonly unknown[]
            readonly subjects: readonly {
                readonly held: boolean
                readonly conditions: readonly {
                    readonly lastValue: number | null
                    readonly held: boolean
                    readonly notChecked: unknown
                }[]
            }[]
        }

        expect(result.testRunId).toBe('test-run-1')
        expect(result.mode).toBe('draft')
        expect(result.ruleId).toBeNull()
        expect(result.wouldFire).toBe(true)
        expect(result.firing).toBe(true)
        expect(result.notChecked).toEqual([])
        expect(result.subjects).toHaveLength(1)
        expect(result.subjects[0]?.held).toBe(true)
        expect(result.subjects[0]?.conditions[0]).toMatchObject({
            lastValue: 95,
            held: true,
            notChecked: null,
        })
        // No runtime state, history match, rule state or dispatch side effects.
        expect(reconcileConditionStates).not.toHaveBeenCalled()
        expect(recordMatchHistory).not.toHaveBeenCalled()
        expect(listConditionStatesFor).not.toHaveBeenCalled()
        expect(recordTestRun).toHaveBeenCalledTimes(1)
        const stored = recordTestRun.mock.calls[0]?.[0] as {
            readonly ruleId: string | null
            readonly ruleName: string
            readonly mode: string
            readonly actorUserId: string
            readonly result: Record<string, unknown>
            readonly notChecked: readonly unknown[]
        }
        expect(stored).toMatchObject({
            ruleId: null,
            ruleName: 'Draft CPU',
            mode: 'draft',
            actorUserId: 'user-1',
            notChecked: [],
        })
        expect(
            alertRuleDryRunEvaluationSchema.safeParse(stored.result).success
        ).toBe(true)
    })

    it('persists typed notChecked from an unavailable source and never marks wouldFire', async () => {
        const recordTestRun = vi.fn((_input: unknown) =>
            Effect.succeed({ id: 'test-run-2' })
        )
        const evaluator = {
            listConditionStatesFor: () => Effect.succeed([]),
            reconcileConditionStates: vi.fn(() => Effect.void),
            recordMatchHistory: vi.fn(() => Effect.void),
            recordTestRun,
            latestMetricValues: () =>
                Effect.fail(
                    new StorageFailure({
                        cause: new Error('metric store down'),
                    })
                ),
            latestPlatformMetricValues: () => Effect.succeed(new Map()),
            latestHealthChecks: () => Effect.succeed(new Map()),
            listSignalTargets: () =>
                Effect.succeed({ services: [], projects: [] }),
            listMatchHistory: () => Effect.succeed([]),
            listTestRuns: () => Effect.succeed([]),
            readEvaluatorState: () => Effect.succeed(null),
        }
        const draft: AlertRuleDryRunInput = {
            rule: {
                name: 'Draft CPU',
                description: null,
                scope: 'service',
                projectId: null,
                serviceId: SERVICE_ID,
                environmentId: null,
                conditions: [
                    {
                        kind: 'metric',
                        metric: 'cpu.percent',
                        comparator: 'gt',
                        threshold: 90,
                        durationSeconds: 0,
                        enabled: true,
                    },
                ],
                severity: 'critical',
                routing: { channelIds: [], allChannels: true },
                labels: {},
                cooldownSeconds: 900,
                enabled: true,
            } as unknown as NonNullable<AlertRuleDryRunInput['rule']>,
        }
        const service = new AlertRulesService.live()
        const result = (await provideRuleDeps(service.dryRun(actor, draft), {
            evaluator,
        })) as {
            readonly wouldFire: boolean
            readonly notChecked: readonly {
                readonly source: string
                readonly reason: string
            }[]
            readonly subjects: readonly {
                readonly conditions: readonly {
                    readonly notChecked: { readonly source: string } | null
                }[]
            }[]
        }

        expect(result.wouldFire).toBe(false)
        expect(result.notChecked[0]).toMatchObject({
            source: 'metric_samples',
            reason: 'metric store down',
        })
        expect(result.subjects[0]?.conditions[0]?.notChecked).toMatchObject({
            source: 'metric_samples',
        })
        const stored = recordTestRun.mock.calls[0]?.[0] as {
            readonly notChecked: readonly { readonly source: string }[]
        }
        expect(stored.notChecked[0]?.source).toBe('metric_samples')
    })

    it('previews a saved rule with persisted duration state without mutating it', async () => {
        const recordTestRun = vi.fn((_input: unknown) =>
            Effect.succeed({ id: 'test-run-3' })
        )
        const reconcileConditionStates = vi.fn(() => Effect.void)
        const listConditionStatesFor = vi.fn(() =>
            Effect.succeed([
                {
                    id: 'state-1',
                    ruleId: RULE_ID,
                    conditionId: CONDITION_ID,
                    subjectKey: `service:${SERVICE_ID}`,
                    conditionSince: new Date(NOW.getTime() - 120_000),
                    lastValue: 95,
                    lastSeenAt: NOW,
                    updatedAt: NOW,
                } satisfies AlertRuleConditionStateRow,
            ])
        )
        const evaluator = {
            listConditionsFor: () => Effect.succeed([conditionRow()]),
            listConditionStatesFor,
            reconcileConditionStates,
            recordMatchHistory: vi.fn(() => Effect.void),
            recordTestRun,
            latestMetricValues: () =>
                Effect.succeed(
                    new Map([['cpu.percent', { value: 95, observedAt: NOW }]])
                ),
            latestPlatformMetricValues: () => Effect.succeed(new Map()),
            latestHealthChecks: () => Effect.succeed(new Map()),
            listSignalTargets: () =>
                Effect.succeed({ services: [], projects: [] }),
            listMatchHistory: () => Effect.succeed([]),
            listTestRuns: () => Effect.succeed([]),
            readEvaluatorState: () => Effect.succeed(null),
        }
        const repository = {
            findAlertRule: () => Effect.succeed(ruleRow()),
        }
        const service = new AlertRulesService.live()
        const result = (await provideRuleDeps(
            service.dryRun(actor, { ruleId: RULE_ID }),
            { evaluator, repository }
        )) as {
            readonly mode: string
            readonly ruleId: string | null
            readonly wouldFire: boolean
            readonly subjects: readonly {
                readonly firing: boolean
                readonly conditionSince: string | null
            }[]
        }

        expect(result.mode).toBe('saved')
        expect(result.ruleId).toBe(RULE_ID)
        expect(result.wouldFire).toBe(true)
        expect(result.subjects[0]?.firing).toBe(true)
        expect(result.subjects[0]?.conditionSince).toBe(
            new Date(NOW.getTime() - 120_000).toISOString()
        )
        expect(listConditionStatesFor).toHaveBeenCalledWith([RULE_ID])
        expect(reconcileConditionStates).not.toHaveBeenCalled()
        const stored = recordTestRun.mock.calls[0]?.[0] as {
            readonly ruleId: string | null
            readonly mode: string
        }
        expect(stored).toMatchObject({
            ruleId: RULE_ID,
            mode: 'saved',
        })
    })
})

describe('AlertRulesService.history', () => {
    it('returns mapped match history, test runs and evaluator health', async () => {
        const notChecked: AlertEvaluatorNotChecked[] = [
            {
                source: 'health_checks',
                reason: 'db down',
                ruleId: RULE_ID,
                conditionId: CONDITION_ID,
                subjectKey: `service:${SERVICE_ID}`,
                kind: 'health',
            },
        ]
        const evaluation = alertRuleDryRunEvaluationSchema.parse({
            mode: 'draft',
            ruleId: null,
            ruleName: 'Draft CPU',
            ruleScope: 'service',
            projectId: null,
            serviceId: SERVICE_ID,
            ruleEnabled: true,
            evaluatedAt: NOW.toISOString(),
            subjects: [],
            held: false,
            firing: false,
            conditionSince: null,
            wouldFire: false,
            missing: [],
            notChecked,
        })
        const listMatchHistory = vi.fn((_filter: unknown) =>
            Effect.succeed<AlertRuleMatchHistoryRow[]>([])
        )
        const listTestRuns = vi.fn((_filter: unknown) =>
            Effect.succeed<AlertRuleTestRunRow[]>([])
        )
        const matchRow: AlertRuleMatchHistoryRow = {
            id: 'match-1',
            ruleId: RULE_ID,
            ruleName: 'CPU high',
            ruleScope: 'service',
            severity: 'critical',
            source: 'metric',
            condition: 'metric cpu.percent > 90',
            subjectKey: `service:${SERVICE_ID}`,
            resourceKey: `metric-rule:${RULE_ID}`,
            title: 'CPU high',
            message: 'cpu.percent is 95',
            since: new Date(NOW.getTime() - 60_000),
            fired: true,
            evaluatedAt: NOW,
            createdAt: NOW,
        }
        const testRunRow: AlertRuleTestRunRow = {
            id: 'test-run-1',
            ruleId: RULE_ID,
            ruleName: 'Draft CPU',
            mode: 'draft',
            actorUserId: 'user-1',
            actorLabel: 'Operator',
            input: { ruleId: RULE_ID },
            result: evaluation,
            notChecked,
            evaluatedAt: NOW,
            createdAt: NOW,
        }
        listMatchHistory.mockImplementation(() => Effect.succeed([matchRow]))
        listTestRuns.mockImplementation(() => Effect.succeed([testRunRow]))
        const evaluator = {
            listMatchHistory,
            listTestRuns,
            readEvaluatorState: () =>
                Effect.succeed({
                    id: 'default',
                    leaseOwner: 'bff:1',
                    leaseExpiresAt: new Date(NOW.getTime() + 60_000),
                    lastStartedAt: NOW,
                    lastFinishedAt: NOW,
                    lastSuccessAt: NOW,
                    lastError: null,
                    evaluatedRules: 3,
                    activeMatches: 1,
                    lastMatches: [],
                    lastNotChecked: notChecked,
                    lastPlatformNotChecked: ['slo'],
                    lastPlatformDenied: [],
                    updatedAt: NOW,
                }),
        }
        const service = new AlertRulesService.live()
        const result = (await provideRuleDeps(
            service.history({ limit: 50, ruleId: RULE_ID, source: 'metric' }),
            { evaluator }
        )) as {
            readonly matches: readonly {
                readonly id: string
                readonly since: string | null
                readonly evaluatedAt: string
            }[]
            readonly testRuns: readonly {
                readonly id: string
                readonly result: unknown
                readonly evaluatedAt: string
            }[]
            readonly evaluator: {
                readonly running: boolean
                readonly lastSuccessAt: string | null
                readonly evaluatedRules: number
                readonly activeMatches: number
                readonly intervalSeconds: number
                readonly notChecked: readonly unknown[]
                readonly platformNotChecked: readonly string[]
            }
        }

        expect(result.matches[0]).toMatchObject({
            id: 'match-1',
            since: new Date(NOW.getTime() - 60_000).toISOString(),
            evaluatedAt: NOW.toISOString(),
        })
        expect(result.testRuns[0]).toMatchObject({
            id: 'test-run-1',
            evaluatedAt: NOW.toISOString(),
        })
        expect(result.evaluator).toMatchObject({
            running: true,
            lastSuccessAt: NOW.toISOString(),
            evaluatedRules: 3,
            activeMatches: 1,
            intervalSeconds: 60,
            platformNotChecked: ['slo'],
        })
        expect(result.evaluator.notChecked).toHaveLength(1)
        expect(listMatchHistory).toHaveBeenCalledWith({
            limit: 50,
            ruleId: RULE_ID,
            source: 'metric',
        })
        expect(listTestRuns).toHaveBeenCalledWith({
            limit: 50,
            ruleId: RULE_ID,
        })
    })
})

describe('AlertRulesService multi-condition scope validation', () => {
    it('accepts AND conditions on a project-scoped rule on create', async () => {
        const replaceConditions = vi.fn(() => Effect.void)
        const setEscalationBinding = vi.fn(() => Effect.void)
        const evaluator = {
            replaceConditions,
            setEscalationBinding,
            listConditionsFor: () =>
                Effect.succeed([
                    conditionRow({ id: CONDITION_ID, kind: 'metric' }),
                    conditionRow({
                        id: '77777777-7777-4777-8777-777777777777',
                        ruleId: '88888888-8888-4888-8888-888888888888',
                        position: 1,
                        kind: 'health',
                        metric: 'health.healthy',
                        comparator: 'eq',
                        threshold: 1,
                    }),
                ]),
        }
        const created = ruleRow({
            id: '88888888-8888-4888-8888-888888888888',
            scope: 'project',
            projectId: PROJECT_ID,
            serviceId: null,
            name: 'Project CPU and health',
        })
        const repository = {
            createAlertRule: () => Effect.succeed(created),
        }
        const input = {
            name: 'Project CPU and health',
            description: null,
            scope: 'project',
            projectId: PROJECT_ID,
            serviceId: null,
            environmentId: null,
            conditions: [
                {
                    kind: 'metric',
                    metric: 'cpu.percent',
                    comparator: 'gt',
                    threshold: 90,
                    durationSeconds: 0,
                    enabled: true,
                },
                {
                    kind: 'health',
                    metric: 'health.healthy',
                    comparator: 'eq',
                    threshold: 1,
                    durationSeconds: 0,
                    enabled: true,
                },
            ],
            escalationPolicyId: null,
            severity: 'critical',
            routing: { channelIds: [], allChannels: true },
            labels: {},
            cooldownSeconds: 900,
            enabled: true,
        } as unknown as AlertRuleCreate
        const service = new AlertRulesService.live()
        const result = (await provideRuleDeps(service.create(actor, input), {
            evaluator,
            repository,
        })) as {
            readonly scope: string
            readonly conditions: readonly unknown[]
        }

        expect(result.scope).toBe('project')
        expect(result.conditions).toHaveLength(2)
        expect(replaceConditions).toHaveBeenCalledWith(
            created.id,
            input.conditions
        )
    })
})

describe('AlertRulesService legacy single-condition migration to adapters', () => {
    const createdId = '88888888-8888-4888-8888-888888888888'

    function evaluatorFor(input: {
        readonly replaceConditions: ReturnType<typeof vi.fn>
        readonly listConditionsFor: () => Effect.Effect<AlertRuleConditionRow[]>
        readonly current?: readonly {
            readonly rule: AlertRuleRow
            readonly conditions: readonly AlertRuleConditionRow[]
            readonly escalationPolicyId: string | null
        }[]
    }) {
        return {
            replaceConditions: input.replaceConditions,
            setEscalationBinding: vi.fn(() => Effect.void),
            listConditionsFor: input.listConditionsFor,
            listRulesWithConditions: () =>
                Effect.succeed([...(input.current ?? [])]),
        }
    }

    it('persists one adapter condition row for legacy metric and health rules', async () => {
        const cases = [
            {
                kind: 'metric' as const,
                metric: 'cpu.percent',
                comparator: 'gt' as const,
                threshold: 90,
                durationSeconds: 30,
            },
            {
                kind: 'health' as const,
                metric: 'health.healthy',
                comparator: 'eq' as const,
                threshold: 1,
                durationSeconds: 0,
            },
        ]
        for (const legacy of cases) {
            const replaceConditions = vi.fn(() => Effect.void)
            const created = ruleRow({
                id: createdId,
                name: `Legacy ${legacy.kind}`,
                conditionKind: legacy.kind,
                metric: legacy.metric,
                comparator: legacy.comparator,
                threshold: legacy.threshold,
                durationSeconds: legacy.durationSeconds,
            })
            const saved = conditionRow({
                id: 'saved-condition',
                ruleId: createdId,
                kind: legacy.kind,
                metric: legacy.metric,
                comparator: legacy.comparator,
                threshold: legacy.threshold,
                durationSeconds: legacy.durationSeconds,
            })
            const evaluator = evaluatorFor({
                replaceConditions,
                listConditionsFor: () => Effect.succeed([saved]),
            })
            const repository = {
                createAlertRule: () => Effect.succeed(created),
            }
            const input = {
                name: created.name,
                description: null,
                scope: 'service',
                projectId: null,
                serviceId: SERVICE_ID,
                environmentId: null,
                condition: {
                    kind: legacy.kind,
                    eventType: null,
                    metric: legacy.metric,
                    comparator: legacy.comparator,
                    threshold: legacy.threshold,
                    durationSeconds: legacy.durationSeconds,
                },
                severity: 'critical',
                routing: { channelIds: [], allChannels: true },
                labels: {},
                cooldownSeconds: 900,
                enabled: true,
                escalationPolicyId: null,
            } as unknown as AlertRuleCreate
            const service = new AlertRulesService.live()
            const result = (await provideRuleDeps(
                service.create(actor, input),
                { evaluator, repository }
            )) as {
                readonly conditions: readonly AlertRuleConditionRow[]
            }

            expect(replaceConditions).toHaveBeenCalledWith(createdId, [
                {
                    kind: legacy.kind,
                    metric: legacy.metric,
                    comparator: legacy.comparator,
                    threshold: legacy.threshold,
                    durationSeconds: legacy.durationSeconds,
                    enabled: true,
                },
            ])
            expect(result.conditions).toHaveLength(1)
            expect(result.conditions[0]).toMatchObject({
                kind: legacy.kind,
                metric: legacy.metric,
                comparator: legacy.comparator,
                threshold: legacy.threshold,
            })
        }
    })

    it('keeps platform.alert.* legacy rules on the platform pass with zero condition rows', async () => {
        const replaceConditions = vi.fn(() => Effect.void)
        const created = ruleRow({
            id: createdId,
            name: 'Platform node down',
            conditionKind: 'metric',
            metric: 'platform.alert.node-down',
            comparator: 'eq',
            threshold: 1,
            durationSeconds: 0,
        })
        const evaluator = evaluatorFor({
            replaceConditions,
            listConditionsFor: () => Effect.succeed([]),
        })
        const repository = {
            createAlertRule: () => Effect.succeed(created),
        }
        const input = {
            name: created.name,
            description: null,
            scope: 'platform',
            projectId: null,
            serviceId: null,
            environmentId: null,
            condition: {
                kind: 'metric',
                eventType: null,
                metric: 'platform.alert.node-down',
                comparator: 'eq',
                threshold: 1,
                durationSeconds: 0,
            },
            severity: 'critical',
            routing: { channelIds: [], allChannels: true },
            labels: {},
            cooldownSeconds: 900,
            enabled: true,
            escalationPolicyId: null,
        } as unknown as AlertRuleCreate
        const service = new AlertRulesService.live()
        const result = (await provideRuleDeps(service.create(actor, input), {
            evaluator,
            repository,
        })) as { readonly conditions: readonly unknown[] }

        expect(replaceConditions).toHaveBeenCalledWith(createdId, [])
        expect(result.conditions).toEqual([])
    })

    it('replaces the condition row when a legacy condition changes on update', async () => {
        const replaceConditions = vi.fn(() => Effect.void)
        const existing = ruleRow({
            conditionKind: 'metric',
            metric: 'cpu.percent',
            comparator: 'gt',
            threshold: 90,
            durationSeconds: 30,
        })
        const oldCondition = conditionRow({
            id: 'old-condition',
            kind: 'metric',
            metric: 'cpu.percent',
            comparator: 'gt',
            threshold: 90,
            durationSeconds: 30,
        })
        const updated = ruleRow({
            ...existing,
            conditionKind: 'health',
            metric: 'health.healthy',
            comparator: 'eq',
            threshold: 1,
            durationSeconds: 0,
        })
        const newCondition = conditionRow({
            id: 'new-condition',
            ruleId: existing.id,
            kind: 'health',
            metric: 'health.healthy',
            comparator: 'eq',
            threshold: 1,
            durationSeconds: 0,
        })
        const evaluator = evaluatorFor({
            replaceConditions,
            listConditionsFor: () => Effect.succeed([newCondition]),
            current: [
                {
                    rule: existing,
                    conditions: [oldCondition],
                    escalationPolicyId: null,
                },
            ],
        })
        const repository = {
            findAlertRule: () => Effect.succeed(existing),
            updateAlertRule: vi.fn(() => Effect.succeed(updated)),
        }
        const input = {
            condition: {
                kind: 'health',
                eventType: null,
                metric: 'health.healthy',
                comparator: 'eq',
                threshold: 1,
                durationSeconds: 0,
            },
        } as AlertRuleUpdate
        const service = new AlertRulesService.live()
        const result = (await provideRuleDeps(
            service.update(actor, existing.id, input),
            { evaluator, repository }
        )) as {
            readonly condition: {
                readonly kind: string
                readonly metric: string
            }
            readonly conditions: readonly AlertRuleConditionRow[]
        }

        expect(replaceConditions).toHaveBeenCalledWith(existing.id, [
            {
                kind: 'health',
                metric: 'health.healthy',
                comparator: 'eq',
                threshold: 1,
                durationSeconds: 0,
                enabled: true,
            },
        ])
        expect(result.condition).toMatchObject({
            kind: 'health',
            metric: 'health.healthy',
        })
        expect(result.conditions).toHaveLength(1)
        expect(result.conditions[0]).toMatchObject({
            id: 'new-condition',
            kind: 'health',
        })
    })

    it('synthesizes a condition row when an existing zero-row legacy signal rule is updated', async () => {
        const replaceConditions = vi.fn(() => Effect.void)
        const existing = ruleRow({
            conditionKind: 'budget',
            metric: 'budget.availability.remainingRatio',
            comparator: 'lt',
            threshold: 0.2,
            durationSeconds: 0,
        })
        const saved = conditionRow({
            id: 'synth-condition',
            ruleId: existing.id,
            kind: 'budget',
            metric: 'budget.availability.remainingRatio',
            comparator: 'lt',
            threshold: 0.2,
            durationSeconds: 0,
        })
        const evaluator = evaluatorFor({
            replaceConditions,
            listConditionsFor: () => Effect.succeed([saved]),
            current: [
                {
                    rule: existing,
                    conditions: [],
                    escalationPolicyId: null,
                },
            ],
        })
        const repository = {
            findAlertRule: () => Effect.succeed(existing),
            updateAlertRule: () => Effect.succeed(existing),
        }
        const service = new AlertRulesService.live()
        const result = (await provideRuleDeps(
            service.update(actor, existing.id, { name: 'Renamed budget rule' }),
            { evaluator, repository }
        )) as { readonly conditions: readonly AlertRuleConditionRow[] }

        expect(replaceConditions).toHaveBeenCalledWith(existing.id, [
            {
                kind: 'budget',
                metric: 'budget.availability.remainingRatio',
                comparator: 'lt',
                threshold: 0.2,
                durationSeconds: 0,
                enabled: true,
            },
        ])
        expect(result.conditions).toHaveLength(1)
        expect(result.conditions[0]?.id).toBe('synth-condition')
    })

    it('mirrors the first enabled condition into legacy columns when conditions are supplied', async () => {
        const replaceConditions = vi.fn(() => Effect.void)
        const existing = ruleRow({
            conditionKind: 'metric',
            metric: 'old.metric',
        })
        const submitted = [
            {
                kind: 'metric' as const,
                metric: 'old.metric',
                comparator: 'gt' as const,
                threshold: 1,
                durationSeconds: 0,
                enabled: false,
            },
            {
                kind: 'health' as const,
                metric: 'health.healthy',
                comparator: 'eq' as const,
                threshold: 1,
                durationSeconds: 0,
                enabled: true,
            },
        ]
        const updated = ruleRow({
            ...existing,
            conditionKind: 'health',
            metric: 'health.healthy',
            comparator: 'eq',
            threshold: 1,
            durationSeconds: 0,
        })
        const parkedCondition = conditionRow({
            id: 'parked-condition',
            ruleId: existing.id,
            position: 0,
            kind: 'metric',
            metric: 'old.metric',
            comparator: 'gt',
            threshold: 1,
            enabled: false,
        })
        const savedRows = [
            parkedCondition,
            conditionRow({
                id: 'enabled-condition',
                ruleId: existing.id,
                position: 1,
                kind: 'health',
                metric: 'health.healthy',
                comparator: 'eq',
                threshold: 1,
                enabled: true,
            }),
        ]
        const evaluator = evaluatorFor({
            replaceConditions,
            listConditionsFor: () => Effect.succeed(savedRows),
            current: [
                {
                    rule: existing,
                    conditions: [parkedCondition],
                    escalationPolicyId: null,
                },
            ],
        })
        const updateAlertRule = vi.fn(() => Effect.succeed(updated))
        const repository = {
            findAlertRule: () => Effect.succeed(existing),
            updateAlertRule,
        }
        const input = {
            condition: {
                kind: 'metric',
                eventType: null,
                metric: 'conflicting.metric',
                comparator: 'gt',
                threshold: 99,
                durationSeconds: 0,
            },
            conditions: submitted,
        } as unknown as AlertRuleUpdate
        const service = new AlertRulesService.live()
        const result = (await provideRuleDeps(
            service.update(actor, existing.id, input),
            { evaluator, repository }
        )) as { readonly conditions: readonly AlertRuleConditionRow[] }

        // The AND list is authoritative; conflicting legacy `condition` does not
        // leave mismatched flat summary columns on the stored rule row.
        expect(updateAlertRule).toHaveBeenCalledWith(
            existing.id,
            expect.objectContaining({
                conditionKind: 'health',
                eventType: null,
                metric: 'health.healthy',
                comparator: 'eq',
                threshold: 1,
                durationSeconds: 0,
            })
        )
        expect(replaceConditions).toHaveBeenCalledWith(existing.id, submitted)
        expect(result.conditions).toHaveLength(2)
    })
})
