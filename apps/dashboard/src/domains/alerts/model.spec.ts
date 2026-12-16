import { describe, expect, it } from 'vitest'

import type {
    AlertEvaluatorNotChecked,
    AlertEvaluatorStatus,
    AlertRule,
    AlertRuleDryRunCondition,
    AlertRuleDryRunEvaluation,
    AlertRuleDryRunSubject,
    AlertRuleTestRun,
} from '@deployer/bff-contracts/modules/alerts'

import { copy } from './copy'
import {
    ALERT_ENGINE_SIGNAL_KEYS,
    ALERT_HEALTH_SIGNAL_KEYS,
    alertRuleHistoryQuery,
    comparatorOptions,
    conditionDraftIsComplete,
    conditionDraftsFromRule,
    dryRunConditionMark,
    dryRunRefusalOf,
    dryRunSubjectMark,
    dryRunSummaryLine,
    dryRunVerdict,
    ruleSubjectKindWord,
    subjectKindOptions,
    emptyConditionDraft,
    evaluatorHealth,
    evaluatorLease,
    groupNotChecked,
    legacyConditionSummaryOf,
    legacyNotCheckedFacts,
    matchStateMark,
    ruleConditionWords,
    ruleScopeWord,
    ruleStateMark,
    routingWords,
    severityMark,
    signalKeyHint,
    signalKeyOptions,
    signalKeyPlaceholder,
    signalKindOptions,
    targetWords,
    testRunActorWord,
    testRunModeMark,
    testRunNotCheckedCount,
    toConditionInput,
} from './model'

const AT = new Date('2026-12-15T12:00:00.000Z')

const evaluatorStatus = (
    overrides: Partial<AlertEvaluatorStatus> = {}
): AlertEvaluatorStatus => ({
    running: false,
    leaseHeld: false,
    intervalSeconds: 60,
    lastStartedAt: null,
    lastFinishedAt: null,
    lastSuccessAt: null,
    lastError: null,
    evaluatedRules: 0,
    activeMatches: 0,
    platformNotChecked: [],
    platformDenied: [],
    notChecked: [],
    generatedAt: AT.toISOString(),
    ...overrides,
})

const notChecked = (
    overrides: Partial<AlertEvaluatorNotChecked> = {}
): AlertEvaluatorNotChecked => ({
    source: 'metric_samples',
    reason: 'database read failed',
    ruleId: 'rule-1',
    conditionId: 'condition-1',
    subjectKey: 'service:svc-1',
    kind: 'metric',
    ...overrides,
})

const healthyRule = (overrides: Partial<AlertRule> = {}): AlertRule => ({
    id: 'rule-1',
    name: 'CPU high',
    description: null,
    scope: 'service',
    projectId: null,
    serviceId: 'svc-1',
    environmentId: null,
    subjectKind: 'service',
    condition: {
        kind: 'metric',
        eventType: null,
        metric: 'container.cpu',
        comparator: 'gte',
        threshold: 80,
        durationSeconds: 30,
    },
    conditions: [],
    escalationPolicyId: null,
    severity: 'warning',
    routing: { channelIds: [], allChannels: true },
    labels: {},
    cooldownSeconds: 900,
    enabled: true,
    createdBy: null,
    createdAt: AT.toISOString(),
    updatedAt: AT.toISOString(),
    firing: false,
    ...overrides,
})

const dryRunCondition = (
    overrides: Partial<AlertRuleDryRunCondition> = {}
): AlertRuleDryRunCondition => ({
    conditionId: 'condition-1',
    position: 0,
    kind: 'metric',
    metric: 'container.cpu',
    comparator: 'gte',
    threshold: 80,
    durationSeconds: 30,
    enabled: true,
    lastValue: 91,
    held: true,
    firing: false,
    missing: false,
    notChecked: null,
    conditionSince: null,
    ...overrides,
})

const dryRunSubject = (
    overrides: Partial<AlertRuleDryRunSubject> = {}
): AlertRuleDryRunSubject => ({
    subjectKey: 'service:svc-1',
    serviceId: 'svc-1',
    projectId: null,
    held: true,
    firing: false,
    conditionSince: null,
    missing: [],
    notChecked: [],
    conditions: [dryRunCondition()],
    ...overrides,
})

const dryRunResult = (
    overrides: Partial<AlertRuleDryRunEvaluation> = {}
): AlertRuleDryRunEvaluation => ({
    mode: 'draft',
    ruleId: null,
    ruleName: 'CPU high',
    ruleScope: 'service',
    projectId: null,
    serviceId: 'svc-1',
    ruleEnabled: true,
    evaluatedAt: AT.toISOString(),
    subjects: [dryRunSubject()],
    held: true,
    firing: false,
    conditionSince: null,
    wouldFire: false,
    missing: [],
    notChecked: [],
    ...overrides,
})

describe('evaluator freshness and lease', () => {
    it('treats only lastSuccessAt inside twice the interval as healthy', () => {
        const healthy = evaluatorHealth(
            evaluatorStatus({
                lastSuccessAt: '2026-12-15T11:59:30.000Z',
            }),
            AT
        )
        expect(healthy.kind).toBe('healthy')
        expect(healthy.tone).toBe('live')
        expect(healthy.word).toBe(copy.evaluator.health.healthy.word)

        const boundary = evaluatorHealth(
            evaluatorStatus({
                lastSuccessAt: '2026-12-15T11:58:00.000Z',
            }),
            AT
        )
        expect(boundary.kind).toBe('healthy')

        const stale = evaluatorHealth(
            evaluatorStatus({
                lastSuccessAt: '2026-12-15T11:57:59.000Z',
            }),
            AT
        )
        expect(stale.kind).toBe('stale')
        expect(stale.tone).toBe('fault')
        expect(stale.word).toBe(copy.evaluator.health.stale.word)
        expect(stale.detail).toContain('60s')
    })

    it('never calls a running lease or a recent lastFinishedAt a success', () => {
        const never = evaluatorHealth(
            evaluatorStatus({
                running: true,
                leaseHeld: true,
                lastStartedAt: '2026-12-15T11:59:55.000Z',
                lastFinishedAt: '2026-12-15T11:59:58.000Z',
                lastSuccessAt: null,
            }),
            AT
        )
        expect(never.kind).toBe('never-ran')
        expect(never.tone).toBe('idle')
        expect(never.word).toBe(copy.evaluator.health.never.word)
        expect(never.tone).not.toBe('live')

        expect(evaluatorLease({ running: true })).toEqual({
            tone: 'motion',
            word: copy.evaluator.lease.running,
        })
        expect(evaluatorLease({ running: false })).toEqual({
            tone: 'idle',
            word: copy.evaluator.lease.notRunning,
        })
    })

    it('keeps a persisted error until the next success and treats unreadable timestamps as stale', () => {
        const error = evaluatorHealth(
            evaluatorStatus({
                lastSuccessAt: '2026-12-15T11:59:50.000Z',
                lastError: 'signal load failed',
            }),
            AT
        )
        expect(error.kind).toBe('error')
        expect(error.tone).toBe('fault')
        expect(error.word).toBe(copy.evaluator.health.error.word)

        const unreadable = evaluatorHealth(
            evaluatorStatus({ lastSuccessAt: 'not-a-date' }),
            AT
        )
        expect(unreadable.kind).toBe('stale')
        expect(unreadable.tone).toBe('fault')
        expect(unreadable.detail).toBe(copy.evaluator.health.invalidDetail)
    })

    it('groups typed not-checked facts by source and reason and keeps legacy platform sources', () => {
        const groups = groupNotChecked([
            notChecked({ subjectKey: 'service:svc-2' }),
            notChecked(),
            notChecked({
                source: 'engine',
                reason: 'platform source engine denied',
                kind: 'engine',
                subjectKey: 'platform',
            }),
            notChecked({ reason: 'slo summary unavailable', source: 'slo' }),
        ])
        expect(
            groups.map((group) => [group.source, group.reason, group.count])
        ).toEqual([
            ['engine', 'platform source engine denied', 1],
            ['metric_samples', 'database read failed', 2],
            ['slo', 'slo summary unavailable', 1],
        ])
        expect(groups[1]?.refs).toHaveLength(2)

        const legacy = legacyNotCheckedFacts(
            evaluatorStatus({
                platformNotChecked: ['fleet'],
                platformDenied: ['slo'],
            })
        )
        expect(legacy).toEqual([
            { source: 'fleet', word: copy.evaluator.legacy.notChecked },
            { source: 'slo', word: copy.evaluator.legacy.denied },
        ])
    })
})

describe('signal vocabulary hints and options', () => {
    it('lists the documented fixed keys and leaves metric keys free-form', () => {
        expect(signalKindOptions.map((option) => option.value)).toEqual([
            'metric',
            'health',
            'slo',
            'budget',
            'engine',
            'database',
            'node',
        ])
        expect(signalKeyOptions('metric')).toEqual([])
        expect(signalKeyOptions('health')).toEqual([
            ...ALERT_HEALTH_SIGNAL_KEYS,
        ])
        expect(signalKeyOptions('engine')).toEqual([
            ...ALERT_ENGINE_SIGNAL_KEYS,
        ])
        const slo = signalKeyOptions('slo')
        expect(slo).toHaveLength(28)
        expect(slo).toContain('slo.availability.burnRate.oneHour')
        expect(slo).toContain('slo.deployment-latency.observedP95Ms')
        const budget = signalKeyOptions('budget')
        expect(budget).toHaveLength(20)
        expect(budget).toContain('budget.latency.remainingRatio')
    })

    it('explains scope and key shape without pretending to validate', () => {
        expect(signalKeyPlaceholder('metric')).toBe('container.cpu')
        expect(signalKeyHint('metric', 'service')).toContain(
            'metric_samples.metric'
        )
        expect(signalKeyHint('health', 'service')).toContain(
            'health.responseTimeMs'
        )
        const slo = signalKeyHint('slo', 'project')
        expect(slo).toContain('availability')
        expect(slo).toContain('deployment-success')
        expect(slo).toContain('burnRate.oneHour')
        expect(signalKeyHint('budget', 'project')).toContain('errorBudget')
        expect(signalKeyHint('engine', 'platform')).toContain(
            'engine.alerts.node-down'
        )
        expect(signalKeyHint('engine', 'service')).toContain(
            'require the platform'
        )
        expect(comparatorOptions.map((option) => option.value)).toContain('neq')
    })
})

describe('condition drafts', () => {
    const entry = (
        position: number,
        overrides: Partial<AlertRule['conditions'][number]> = {}
    ) => ({
        id: `c-${String(position)}`,
        position,
        kind: 'metric' as const,
        metric: `metric.${String(position)}`,
        comparator: 'gt' as const,
        threshold: 10 + position,
        durationSeconds: position * 5,
        enabled: true,
        ...overrides,
    })

    it('initializes from the stored AND list, preserving order and enabled state', () => {
        const drafts = conditionDraftsFromRule(
            healthyRule({
                conditions: [
                    entry(1, { enabled: false, kind: 'health' }),
                    entry(0),
                ],
            })
        )
        expect(drafts).toEqual([
            {
                kind: 'metric',
                metric: 'metric.0',
                comparator: 'gt',
                threshold: '10',
                durationSeconds: '0',
                enabled: true,
            },
            {
                kind: 'health',
                metric: 'metric.1',
                comparator: 'gt',
                threshold: '11',
                durationSeconds: '5',
                enabled: false,
            },
        ])
    })

    it('synthesizes one row from a legacy signal condition and none for an event rule', () => {
        expect(conditionDraftsFromRule(healthyRule())).toEqual([
            {
                kind: 'metric',
                metric: 'container.cpu',
                comparator: 'gte',
                threshold: '80',
                durationSeconds: '30',
                enabled: true,
            },
        ])
        expect(
            conditionDraftsFromRule(
                healthyRule({
                    condition: {
                        kind: 'event',
                        eventType: 'deployment.failed',
                        metric: null,
                        comparator: null,
                        threshold: null,
                        durationSeconds: 0,
                    },
                })
            )
        ).toEqual([])
        expect(emptyConditionDraft('slo')).toMatchObject({
            kind: 'slo',
            enabled: true,
        })
    })

    it('validates obvious missing values and builds the full AND list', () => {
        const draft = {
            kind: 'metric' as const,
            metric: ' container.cpu ',
            comparator: 'gte' as const,
            threshold: '80',
            durationSeconds: '15',
            enabled: false,
        }
        expect(conditionDraftIsComplete(draft)).toBe(true)
        expect(conditionDraftIsComplete({ ...draft, metric: ' ' })).toBe(false)
        expect(conditionDraftIsComplete({ ...draft, threshold: '' })).toBe(
            false
        )
        expect(
            conditionDraftIsComplete({ ...draft, durationSeconds: '-1' })
        ).toBe(false)
        expect(toConditionInput(draft)).toEqual({
            kind: 'metric',
            metric: 'container.cpu',
            comparator: 'gte',
            threshold: 80,
            durationSeconds: 15,
            enabled: false,
        })
        expect(
            legacyConditionSummaryOf([
                { ...draft, enabled: false },
                { ...draft, metric: 'memory', enabled: true },
            ])
        ).toEqual({
            kind: 'metric',
            eventType: null,
            metric: 'memory',
            comparator: 'gte',
            threshold: 80,
            durationSeconds: 0,
        })
    })

    it('renders enabled AND conditions joined and falls back to the legacy condition', () => {
        const rule = healthyRule({
            conditions: [
                entry(0),
                entry(1, { metric: 'memory', comparator: 'lt', threshold: 2 }),
                entry(2, { enabled: false }),
            ],
        })
        expect(ruleConditionWords(rule)).toBe(
            'metric metric.0 > 10 AND metric memory < 2 for 5s'
        )
        expect(ruleConditionWords(healthyRule())).toBe(
            'metric container.cpu ≥ 80 for 30s'
        )
    })
})

describe('dry-run verdicts and per-subject wording', () => {
    it('reports disabled rules as would-not-fire even when conditions fire', () => {
        const disabled = dryRunVerdict(
            dryRunResult({
                ruleEnabled: false,
                held: true,
                firing: true,
                wouldFire: false,
            })
        )
        expect(disabled.tone).toBe('idle')
        expect(disabled.word).toBe(copy.dryRun.verdict.disabled)
        expect(disabled.word).not.toBe(copy.dryRun.verdict.wouldFire)
    })

    it('reports wouldFire, incomplete, missing, held and clear distinctly', () => {
        expect(
            dryRunVerdict(dryRunResult({ firing: true, wouldFire: true })).word
        ).toBe(copy.dryRun.verdict.wouldFire)
        expect(dryRunVerdict(dryRunResult()).word).toBe(
            copy.dryRun.verdict.held
        )

        const incomplete = dryRunVerdict(
            dryRunResult({
                held: false,
                missing: ['container.cpu'],
                notChecked: [notChecked()],
            })
        )
        expect(incomplete.word).toBe(copy.dryRun.verdict.incomplete)
        expect(incomplete.tone).not.toBe('live')
        expect(incomplete.detail).toBe(copy.dryRun.verdict.incompleteDetail)

        const missing = dryRunVerdict(
            dryRunResult({
                held: false,
                missing: ['container.cpu'],
            })
        )
        expect(missing.word).toBe(copy.dryRun.verdict.missing)
        expect(missing.tone).not.toBe('live')

        const clear = dryRunVerdict(
            dryRunResult({ held: false, firing: false, wouldFire: false })
        )
        expect(clear.word).toBe(copy.dryRun.verdict.clear)
        expect(clear.tone).toBe('live')
    })

    it('marks per-condition and per-subject states honestly', () => {
        expect(
            dryRunConditionMark(dryRunCondition({ enabled: false })).word
        ).toBe(copy.dryRun.condition.disabled)
        const unchecked = dryRunConditionMark(
            dryRunCondition({
                held: false,
                notChecked: {
                    source: 'engine',
                    reason: 'snapshot unavailable',
                },
            })
        )
        expect(unchecked.word).toBe(copy.dryRun.condition.notChecked)
        expect(unchecked.detail).toContain('engine')
        expect(unchecked.detail).toContain('snapshot unavailable')
        expect(unchecked.tone).not.toBe('live')
        expect(
            dryRunConditionMark(dryRunCondition({ held: false, missing: true }))
                .word
        ).toBe(copy.dryRun.condition.missing)
        expect(
            dryRunConditionMark(dryRunCondition({ firing: true, held: true }))
        ).toMatchObject({ tone: 'fault', word: copy.dryRun.condition.firing })

        expect(
            dryRunSubjectMark(
                dryRunSubject({
                    held: false,
                    notChecked: [notChecked()],
                })
            ).word
        ).toBe(copy.dryRun.verdict.incomplete)
        expect(
            dryRunSubjectMark(
                dryRunSubject({ held: false, missing: ['container.cpu'] })
            ).word
        ).toBe(copy.dryRun.condition.missing)
        expect(dryRunSubjectMark(dryRunSubject({ firing: true })).tone).toBe(
            'fault'
        )
    })

    it('summarizes subjects and not-checked counts for history rows', () => {
        const line = dryRunSummaryLine(
            dryRunResult({
                held: false,
                missing: [],
                notChecked: [notChecked()],
                subjects: [
                    dryRunSubject(),
                    dryRunSubject({ subjectKey: 'service:svc-2' }),
                ],
            })
        )
        expect(line).toContain(copy.dryRun.verdict.incomplete)
        expect(line).toContain('2 subjects')
        expect(line).toContain('1 not checked')
    })
})

describe('G09 subject kind and dry-run refusal wording', () => {
    it('words the subject kinds and exposes the legacy platform_alert option', () => {
        expect(subjectKindOptions.map((option) => option.value)).toEqual([
            'service',
            'service_environment',
            'project',
            'platform',
            'platform_alert',
        ])
        expect(
            ruleSubjectKindWord({ subjectKind: 'service_environment' })
        ).toBe('Service + environment')
        expect(ruleSubjectKindWord({ subjectKind: 'platform_alert' })).toBe(
            'Platform alert'
        )
    })

    it('recognises a typed event dry-run refusal and returns null for unrelated errors', () => {
        expect(
            dryRunRefusalOf(
                new Error(
                    'AlertRuleDryRunRefused (event_rule_not_dry_runnable). Manual path: Save the event rule first.'
                )
            )
        ).toEqual({
            title: copy.dryRun.refused.title,
            reason: 'event_rule_not_dry_runnable',
            manualPath: 'Save the event rule first.',
        })
        expect(
            dryRunRefusalOf({
                data: {
                    message: 'refused',
                    reason: 'event_rule_not_dry_runnable',
                    manualPath: 'manual path copy',
                },
            })
        ).toMatchObject({
            reason: 'event_rule_not_dry_runnable',
            manualPath: 'manual path copy',
        })
        expect(dryRunRefusalOf(new Error('network down'))).toBeNull()
    })
})

describe('history, match and rule panel wording', () => {
    it('labels scope, severity, match state and test run mode', () => {
        expect(ruleScopeWord('platform')).toBe('Platform')
        expect(ruleScopeWord('project')).toBe('Project')
        expect(severityMark('critical')).toEqual({
            tone: 'fault',
            word: 'Critical',
        })
        expect(severityMark('info').tone).toBe('idle')
        expect(matchStateMark(true)).toEqual({
            tone: 'fault',
            word: copy.history.matchState.fired,
        })
        expect(matchStateMark(false)).toEqual({
            tone: 'idle',
            word: copy.history.matchState.pending,
        })
        expect(testRunModeMark('saved').word).toBe(copy.history.runMode.saved)
        expect(testRunModeMark('draft').word).toBe(copy.history.runMode.draft)
    })

    it('names test-run actors and not-checked counts without inventing data', () => {
        const run = (
            overrides: Partial<AlertRuleTestRun> = {}
        ): AlertRuleTestRun => ({
            id: 'run-1',
            ruleId: null,
            ruleName: 'CPU high',
            mode: 'draft',
            actorUserId: null,
            actorLabel: null,
            input: {},
            result: dryRunResult(),
            notChecked: [],
            evaluatedAt: AT.toISOString(),
            ...overrides,
        })
        expect(testRunActorWord(run({ actorLabel: 'Ada' }))).toBe('Ada')
        expect(testRunActorWord(run({ actorUserId: 'user-7' }))).toBe('user-7')
        expect(testRunActorWord(run())).toBe(copy.history.runActorUnknown)
        expect(testRunNotCheckedCount(0)).toBe(copy.history.runNotCheckedNone)
        expect(testRunNotCheckedCount(2)).toBe('2 not checked')
    })

    it('builds the history query with optional rule/source filters', () => {
        expect(alertRuleHistoryQuery()).toEqual({ limit: 50 })
        expect(
            alertRuleHistoryQuery({ ruleId: ' rule-1 ', source: 'health' })
        ).toEqual({ limit: 50, ruleId: 'rule-1', source: 'health' })
        expect(alertRuleHistoryQuery({ ruleId: '  ' })).toEqual({ limit: 50 })
    })

    it('describes rule targets, routing and state', () => {
        expect(targetWords(healthyRule())).toBe('Service svc-1')
        expect(
            targetWords(healthyRule({ scope: 'project', projectId: 'proj-1' }))
        ).toBe('Project proj-1')
        expect(routingWords(healthyRule())).toBe('Every accepting channel')
        expect(
            routingWords(
                healthyRule({
                    routing: { channelIds: ['c1', 'c2'], allChannels: false },
                })
            )
        ).toBe('2 channels')
        expect(ruleStateMark({ enabled: true, firing: false }).word).toBe(
            'Armed'
        )
        expect(ruleStateMark({ enabled: true, firing: true }).tone).toBe(
            'fault'
        )
        expect(ruleStateMark({ enabled: false, firing: true }).word).toBe(
            'Disabled'
        )
    })
})
