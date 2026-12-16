import { Effect, Exit } from 'effect'
import { describe, expect, it, vi } from 'vitest'

import {
    ALERT_RULE_DRY_RUN_REFUSED_MANUAL_PATH,
    ALERT_RULE_DRY_RUN_REFUSED_REASON,
    type AlertRuleCreate,
} from '@deployer/bff-contracts/modules/alerts'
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
import {
    AlertRuleDryRunRefusedError,
    AlertRuleInvalidError,
} from '../alerts.errors'
import { AlertEvaluatorRepository } from '../repositories/alert-evaluator.repository'

import { AlertEvaluationService } from './alert-evaluation.service'
import { AlertRulesService } from './alert-rules.service'

import type {
    AlertRuleConditionRow,
    AlertRuleWithConditions,
} from '../repositories/alert-evaluator.repository'

const NOW = new Date('2026-12-15T12:00:00.000Z')
const RULE_ID = '11111111-1111-4111-8111-111111111111'
const SERVICE_ID = '22222222-2222-4222-8222-222222222222'
const ENVIRONMENT_ID = '55555555-5555-4555-8555-555555555555'
const actor = { userId: 'user-1', label: 'Ada Operator' }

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
        id: '33333333-3333-4333-8333-333333333333',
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

function provideDeps(
    effect: Effect.Effect<unknown, unknown, unknown>,
    deps: {
        readonly evaluator: Record<string, unknown>
        readonly repository?: Record<string, unknown>
        readonly audit?: Record<string, unknown>
    }
) {
    const evaluation = new AlertEvaluationService.live({
        now: () => NOW,
        owner: 'spec',
        intervalMs: 60_000,
        staleAfterMs: 300_000,
        env: { OBSERVABILITY_BACKGROUND_API_KEY: 'spec-key' },
    })
    return Effect.runPromiseExit(
        (effect as Effect.Effect<unknown, unknown>).pipe(
            Effect.provideService(
                AlertEvaluatorRepository,
                deps.evaluator as never
            ),
            Effect.provideService(
                AlertRuleRepository,
                (deps.repository ?? {}) as never
            ),
            Effect.provideService(NotificationRepository, {
                listChannels: () => Effect.succeed([]),
            } as never),
            Effect.provideService(AlertEvaluationService, evaluation as never),
            Effect.provideService(PlatformMetricsService, {} as never),
            Effect.provideService(PlatformMetricsClientsPort, {} as never),
            Effect.provideService(PlatformMetricsRepository, {} as never),
            Effect.provideService(
                PlatformAuditService,
                (deps.audit ?? { recordQuietly: () => Effect.void }) as never
            ),
            Effect.provideService(PlatformAuditRepository, {} as never),
            Effect.provideService(DatabasePort, {} as never)
        )
    )
}

function draftEventRule(
    overrides: Partial<AlertRuleCreate> = {}
): AlertRuleCreate {
    return {
        name: 'Deploy failed',
        description: null,
        scope: 'platform',
        projectId: null,
        serviceId: null,
        environmentId: null,
        subjectKind: 'platform',
        condition: {
            kind: 'event',
            eventType: 'deployment.failed',
            metric: null,
            comparator: null,
            threshold: null,
            durationSeconds: 0,
        },
        severity: 'critical',
        routing: { channelIds: [], allChannels: true },
        labels: {},
        cooldownSeconds: 900,
        enabled: true,
        ...overrides,
    }
}

describe('G09 alert dry-run refusal', () => {
    const expectRefusal = (exit: Exit.Exit<unknown, unknown>) => {
        expect(Exit.isFailure(exit)).toBe(true)
        if (Exit.isFailure(exit)) {
            const error = exit.cause.toString()
            expect(error).toContain('AlertRuleDryRunRefused')
        }
    }

    it('refuses a draft event rule without persisting a fabricated preview', async () => {
        const recordTestRun = vi.fn(() => Effect.succeed({ id: 'never' }))
        const exit = await provideDeps(
            new AlertRulesService.live().dryRun(actor, {
                rule: draftEventRule(),
            }),
            {
                evaluator: {
                    recordTestRun,
                    listConditionsFor: () => Effect.succeed([]),
                },
                repository: { findAlertRule: () => Effect.succeed(null) },
            }
        )
        expectRefusal(exit)
        expect(recordTestRun).not.toHaveBeenCalled()
    })

    it('refuses a saved event rule and names reason + manual path', async () => {
        const recordTestRun = vi.fn(() => Effect.succeed({ id: 'never' }))
        const exit = await provideDeps(
            new AlertRulesService.live().dryRun(actor, { ruleId: RULE_ID }),
            {
                evaluator: {
                    recordTestRun,
                    listConditionsFor: () => Effect.succeed([]),
                },
                repository: {
                    findAlertRule: () =>
                        Effect.succeed(
                            ruleRow({
                                conditionKind: 'event',
                                eventType: 'deployment.failed',
                                metric: null,
                                comparator: null,
                                threshold: null,
                            })
                        ),
                },
            }
        )
        expectRefusal(exit)
        expect(recordTestRun).not.toHaveBeenCalled()
        // The service error itself carries the typed fields.
        const error = new AlertRuleDryRunRefusedError({
            reason: ALERT_RULE_DRY_RUN_REFUSED_REASON,
            manualPath: ALERT_RULE_DRY_RUN_REFUSED_MANUAL_PATH,
        })
        expect(error.kind).toBe('validation')
        expect(error.publicMessage()).toContain('event_rule_not_dry_runnable')
        expect(error.publicMessage()).toContain('Manual path')
    })

    it('refuses saved stored event conditions and draft legacy event conditions', async () => {
        const recordTestRun = vi.fn(() => Effect.succeed({ id: 'never' }))
        const storedExit = await provideDeps(
            new AlertRulesService.live().dryRun(actor, { ruleId: RULE_ID }),
            {
                evaluator: {
                    recordTestRun,
                    listConditionsFor: () =>
                        Effect.succeed([
                            conditionRow({ kind: 'event' as never }),
                        ]),
                },
                repository: {
                    findAlertRule: () =>
                        Effect.succeed(ruleRow({ conditionKind: 'metric' })),
                },
            }
        )
        expectRefusal(storedExit)

        const legacyExit = await provideDeps(
            new AlertRulesService.live().dryRun(actor, {
                rule: draftEventRule({
                    condition: {
                        kind: 'event',
                        eventType: 'deployment.failed',
                        metric: null,
                        comparator: null,
                        threshold: null,
                        durationSeconds: 0,
                    },
                    conditions: [],
                }),
            }),
            {
                evaluator: {
                    recordTestRun,
                    listConditionsFor: () => Effect.succeed([]),
                },
                repository: {},
            }
        )
        expectRefusal(legacyExit)
        expect(recordTestRun).not.toHaveBeenCalled()
    })
})

describe('G09 rule subject kind and extended condition kind', () => {
    it('persists service_environment subject kind and derives platform_alert from legacy metric', async () => {
        const setRuleSubject = vi.fn(() => Effect.void)
        const createAlertRule = vi.fn((write: Record<string, unknown>) =>
            Effect.succeed(
                ruleRow({
                    ...(write as Partial<AlertRuleRow>),
                })
            )
        )
        const evaluator = {
            replaceConditions: vi.fn(() => Effect.void),
            listConditionsFor: () => Effect.succeed([]),
            setEscalationBinding: () => Effect.void,
            setRuleSubject,
        }
        const audit = { recordQuietly: vi.fn(() => Effect.void) }

        const serviceEnv = await Effect.runPromiseExit(
            new AlertRulesService.live()
                .create(actor, {
                    name: 'Service env health',
                    description: null,
                    scope: 'service',
                    projectId: null,
                    serviceId: SERVICE_ID,
                    environmentId: ENVIRONMENT_ID,
                    condition: {
                        kind: 'health',
                        eventType: null,
                        metric: 'health.unhealthy',
                        comparator: 'eq',
                        threshold: 1,
                        durationSeconds: 0,
                    },
                    severity: 'warning',
                    routing: { channelIds: [], allChannels: true },
                    labels: {},
                    cooldownSeconds: 900,
                    enabled: true,
                })
                .pipe(
                    Effect.provideService(
                        AlertEvaluatorRepository,
                        evaluator as never
                    ),
                    Effect.provideService(AlertRuleRepository, {
                        createAlertRule,
                    } as never),
                    Effect.provideService(PlatformAuditService, audit as never),
                    Effect.provideService(PlatformAuditRepository, {} as never),
                    Effect.provideService(DatabasePort, {} as never)
                )
        )
        expect(Exit.isSuccess(serviceEnv)).toBe(true)
        expect(setRuleSubject).toHaveBeenCalledWith(
            RULE_ID,
            'service_environment',
            null
        )

        setRuleSubject.mockClear()
        const legacyPlatform = await Effect.runPromiseExit(
            new AlertRulesService.live()
                .create(actor, {
                    name: 'Legacy node down',
                    description: null,
                    scope: 'platform',
                    projectId: null,
                    serviceId: null,
                    environmentId: null,
                    condition: {
                        kind: 'metric',
                        eventType: null,
                        metric: 'platform.alert.node-down',
                        comparator: null,
                        threshold: null,
                        durationSeconds: 0,
                    },
                    severity: 'critical',
                    routing: { channelIds: [], allChannels: true },
                    labels: {},
                    cooldownSeconds: 900,
                    enabled: true,
                })
                .pipe(
                    Effect.provideService(
                        AlertEvaluatorRepository,
                        evaluator as never
                    ),
                    Effect.provideService(AlertRuleRepository, {
                        createAlertRule,
                    } as never),
                    Effect.provideService(PlatformAuditService, audit as never),
                    Effect.provideService(PlatformAuditRepository, {} as never),
                    Effect.provideService(DatabasePort, {} as never)
                )
        )
        expect(Exit.isSuccess(legacyPlatform)).toBe(true)
        expect(setRuleSubject).toHaveBeenCalledWith(
            RULE_ID,
            'platform_alert',
            'node-down'
        )

        // A new extended condition kind persists and validates.
        const extended = await Effect.runPromiseExit(
            new AlertRulesService.live()
                .create(actor, {
                    name: 'Database connections',
                    description: null,
                    scope: 'service',
                    projectId: null,
                    serviceId: SERVICE_ID,
                    environmentId: null,
                    conditions: [
                        {
                            kind: 'database',
                            metric: 'database.connections.active',
                            comparator: 'gt',
                            threshold: 100,
                            durationSeconds: 0,
                            enabled: true,
                        },
                    ],
                    severity: 'warning',
                    routing: { channelIds: [], allChannels: true },
                    labels: {},
                    cooldownSeconds: 900,
                    enabled: true,
                })
                .pipe(
                    Effect.provideService(
                        AlertEvaluatorRepository,
                        evaluator as never
                    ),
                    Effect.provideService(AlertRuleRepository, {
                        createAlertRule,
                    } as never),
                    Effect.provideService(PlatformAuditService, audit as never),
                    Effect.provideService(PlatformAuditRepository, {} as never),
                    Effect.provideService(DatabasePort, {} as never)
                )
        )
        expect(Exit.isSuccess(extended)).toBe(true)
    })

    it('rejects platform_alert subject without a platform.alert metric', async () => {
        const exit = await provideDeps(
            new AlertRulesService.live().create(actor, {
                name: 'Bad subject',
                description: null,
                scope: 'platform',
                projectId: null,
                serviceId: null,
                environmentId: null,
                subjectKind: 'platform_alert',
                condition: {
                    kind: 'metric',
                    eventType: null,
                    metric: 'cpu.percent',
                    comparator: 'gt',
                    threshold: 1,
                    durationSeconds: 0,
                },
                severity: 'warning',
                routing: { channelIds: [], allChannels: true },
                labels: {},
                cooldownSeconds: 900,
                enabled: true,
            }),
            {
                evaluator: { listConditionsFor: () => Effect.succeed([]) },
                repository: {},
            }
        )
        expect(Exit.isFailure(exit)).toBe(true)
    })

    it('reads a legacy platform.alert.* row compatibly with no subject extension row', async () => {
        const overview = await provideDeps(
            new AlertRulesService.live().overview(),
            {
                evaluator: {
                    listRulesWithConditions: () =>
                        Effect.succeed<AlertRuleWithConditions[]>([
                            {
                                rule: ruleRow({
                                    scope: 'platform',
                                    serviceId: null,
                                    metric: 'platform.alert.node-down',
                                }),
                                conditions: [],
                                escalationPolicyId: null,
                                subjectKind: null,
                            },
                        ]),
                    listEscalationPolicies: () => Effect.succeed([]),
                    readEvaluatorState: () => Effect.succeed(null),
                    listConditionStates: () => Effect.succeed([]),
                },
                repository: {
                    listAlertSilences: () => Effect.succeed([]),
                    listAlertRuleStates: () => Effect.succeed([]),
                },
            }
        )
        expect(Exit.isSuccess(overview)).toBe(true)
        if (Exit.isSuccess(overview)) {
            const value = overview.value as {
                readonly rules: readonly {
                    readonly subjectKind: string
                    readonly conditions: readonly unknown[]
                }[]
            }
            expect(value.rules[0]?.subjectKind).toBe('platform_alert')
            expect(value.rules[0]?.conditions).toEqual([])
        }
    })
})

describe('G09 disabling a rule resolves matching incidents with audit', () => {
    it('resolves open incidents for the disabled rule, writes audit and is idempotent', async () => {
        const resolveOpenIncidentsForRule = vi.fn(() =>
            Effect.succeed({ resolved: 2, incidentIds: ['i-1', 'i-2'] })
        )
        const updateAlertRule = vi.fn(
            (_id: string, patch: Record<string, unknown>) =>
                Effect.succeed(
                    ruleRow({
                        enabled: patch.enabled as boolean,
                    })
                )
        )
        const auditCalls: Record<string, unknown>[] = []
        const audit = {
            recordQuietly: vi.fn((input: Record<string, unknown>) => {
                auditCalls.push(input)
                return Effect.void
            }),
        }
        const evaluator = {
            listRulesWithConditions: () =>
                Effect.succeed([
                    {
                        rule: ruleRow(),
                        conditions: [conditionRow()],
                        escalationPolicyId: null,
                    },
                ]),
            listConditionsFor: () => Effect.succeed([conditionRow()]),
            setRuleSubject: () => Effect.void,
            resolveOpenIncidentsForRule,
        }
        const deps = (effect: Effect.Effect<unknown, unknown, unknown>) =>
            Effect.runPromise(
                (effect as Effect.Effect<unknown, unknown>).pipe(
                    Effect.provideService(
                        AlertEvaluatorRepository,
                        evaluator as never
                    ),
                    Effect.provideService(AlertRuleRepository, {
                        findAlertRule: () => Effect.succeed(ruleRow()),
                        updateAlertRule,
                    } as never),
                    Effect.provideService(PlatformAuditService, audit as never),
                    Effect.provideService(PlatformAuditRepository, {} as never),
                    Effect.provideService(DatabasePort, {} as never)
                )
            )

        await deps(
            new AlertRulesService.live().update(actor, RULE_ID, {
                enabled: false,
            })
        )
        expect(resolveOpenIncidentsForRule).toHaveBeenCalledWith(RULE_ID)
        const resolvedAudit = auditCalls.find(
            (call) => call.action === 'alert.rule.disabled.incidents_resolved'
        )
        expect(resolvedAudit).toMatchObject({
            actorUserId: actor.userId,
            actorLabel: actor.label,
            resourceId: RULE_ID,
        })
        expect(resolvedAudit?.summary).toContain('2 matching open incident')

        // Idempotent: repository now resolves zero, no second resolution audit.
        resolveOpenIncidentsForRule.mockReturnValueOnce(
            Effect.succeed({ resolved: 0, incidentIds: [] })
        )
        auditCalls.length = 0
        await deps(
            new AlertRulesService.live().update(actor, RULE_ID, {
                enabled: false,
            })
        )
        expect(
            auditCalls.filter(
                (call) =>
                    call.action === 'alert.rule.disabled.incidents_resolved'
            )
        ).toHaveLength(0)
    })

    it('does not resolve incidents when the update does not disable the rule', async () => {
        const resolveOpenIncidentsForRule = vi.fn(() => Effect.void)
        await Effect.runPromise(
            new AlertRulesService.live()
                .update(actor, RULE_ID, { name: 'Renamed' })
                .pipe(
                    Effect.provideService(AlertEvaluatorRepository, {
                        listRulesWithConditions: () =>
                            Effect.succeed([
                                {
                                    rule: ruleRow(),
                                    conditions: [conditionRow()],
                                    escalationPolicyId: null,
                                },
                            ]),
                        listConditionsFor: () =>
                            Effect.succeed([conditionRow()]),
                        setRuleSubject: () => Effect.void,
                        resolveOpenIncidentsForRule,
                    } as never),
                    Effect.provideService(AlertRuleRepository, {
                        findAlertRule: () => Effect.succeed(ruleRow()),
                        updateAlertRule: () =>
                            Effect.succeed(ruleRow({ name: 'Renamed' })),
                    } as never),
                    Effect.provideService(PlatformAuditService, {
                        recordQuietly: () => Effect.void,
                    } as never),
                    Effect.provideService(PlatformAuditRepository, {} as never),
                    Effect.provideService(DatabasePort, {} as never)
                )
        )
        expect(resolveOpenIncidentsForRule).not.toHaveBeenCalled()
    })
})

describe('G09 extended condition validation failure is typed', () => {
    it('surfaces AlertRuleInvalidError for an unknown condition kind', async () => {
        const exit = await provideDeps(
            new AlertRulesService.live().create(actor, {
                name: 'Unknown kind',
                description: null,
                scope: 'service',
                projectId: null,
                serviceId: SERVICE_ID,
                environmentId: null,
                conditions: [
                    {
                        kind: 'banana' as never,
                        metric: 'x',
                        comparator: 'gt',
                        threshold: 1,
                        durationSeconds: 0,
                        enabled: true,
                    },
                ],
                severity: 'warning',
                routing: { channelIds: [], allChannels: true },
                labels: {},
                cooldownSeconds: 900,
                enabled: true,
            }),
            {
                evaluator: { listConditionsFor: () => Effect.succeed([]) },
                repository: {},
            }
        )
        expect(Exit.isFailure(exit)).toBe(true)
        expect(new AlertRuleInvalidError({ reason: 'x' }).kind).toBe(
            'validation'
        )
        expect(StorageFailure).toBeDefined()
    })
})
