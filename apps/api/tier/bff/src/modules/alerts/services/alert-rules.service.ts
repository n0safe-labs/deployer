import { Context, Effect } from 'effect'

import {
    ALERT_RULE_DRY_RUN_REFUSED_MANUAL_PATH,
    ALERT_RULE_DRY_RUN_REFUSED_REASON,
    alertRuleDryRunEvaluationSchema,
    type AlertRule,
    type AlertRuleConditionInput,
    type AlertRuleCreate,
    type AlertRuleDryRunEvaluation,
    type AlertRuleDryRunInput,
    type AlertRuleDryRunResult,
    type AlertRuleHistory,
    type AlertRuleHistoryQuery,
    type AlertRuleSubjectKind,
    type AlertRuleUpdate,
    type AlertRulesOverview,
} from '@deployer/bff-contracts/modules/alerts'
import type { AlertEvaluatorNotChecked } from '@deployer/schema/global/platform/alert-evaluator'
import { DatabasePort } from '@deployer/shared/core/modules/database/storage'
import type { StorageFailure } from '@deployer/shared/core/modules/database/storage'
import type { AlertRuleStateRow } from '@deployer/shared/core/modules/notifications/alert-control.repository'
import {
    metricConditionProblems,
    type MetricCondition,
    type MetricConditionInput,
} from '@deployer/shared/core/modules/notifications/alert-rules/alert-rules'
import {
    AlertRuleRepository,
    EVENT_REGISTRY,
    alertRuleProblems,
    eventDefinition,
    NotificationRepository,
} from '@deployer/shared/core/modules/notifications/index'
import type {
    AlertRuleDefinition,
    AlertRuleRow,
    AlertRuleWrite,
} from '@deployer/shared/core/modules/notifications/index'

import { PlatformAuditRepository } from '../../platform-audit/repositories/platform-audit.repository'
import { requestAuditMetadata } from '../../platform-audit/services/platform-audit.metadata'
import { PlatformAuditService } from '../../platform-audit/services/platform-audit.service'
import {
    AlertRuleDryRunRefusedError,
    AlertRuleInvalidError,
    AlertRuleNotFoundError,
} from '../alerts.errors'
import {
    PLATFORM_ALERT_METRIC_PREFIX,
    alertRuleMatchViewOfSnapshot,
    deriveAlertRuleSubjectKind,
    platformAlertCodeOfMetric,
    toAlertRuleView,
    toAlertSilenceView,
} from '../alerts.model'
import {
    AlertEvaluatorRepository,
    type AlertRuleConditionRow,
    type AlertRuleWithConditions,
} from '../repositories/alert-evaluator.repository'

import {
    AlertEvaluationService,
    type AlertRulePreviewResult,
} from './alert-evaluation.service'
import { notCheckedEntries } from './alert-rule-signals'

import type { NotificationSettingsActor } from '../../notifications/services/notification-settings.service'
import type { PlatformMetricsClientsPort } from '../../platform-metrics/domain/platform-metrics.clients.port'
import type { PlatformMetricsRepository } from '../../platform-metrics/repositories/platform-metrics.repository'
import type { PlatformMetricsService } from '../../platform-metrics/services/platform-metrics/platform-metrics.service'

/** A condition as submitted by the screen, before the store assigns ids. */
type SubmittedCondition = AlertRuleConditionInput

export type AlertRulesServiceShape = {
    /** Rules, silences and the worker's last persisted evaluation snapshot. */
    readonly overview: () => Effect.Effect<
        AlertRulesOverview,
        StorageFailure,
        | AlertRuleRepository
        | NotificationRepository
        | AlertEvaluatorRepository
        | AlertEvaluationService
        | DatabasePort
    >
    readonly create: (
        actor: NotificationSettingsActor,
        input: AlertRuleCreate
    ) => Effect.Effect<
        AlertRule,
        StorageFailure | AlertRuleInvalidError,
        | AlertRuleRepository
        | AlertEvaluatorRepository
        | PlatformAuditService
        | PlatformAuditRepository
        | DatabasePort
    >
    readonly update: (
        actor: NotificationSettingsActor,
        id: string,
        input: AlertRuleUpdate
    ) => Effect.Effect<
        AlertRule,
        StorageFailure | AlertRuleInvalidError | AlertRuleNotFoundError,
        | AlertRuleRepository
        | AlertEvaluatorRepository
        | PlatformAuditService
        | PlatformAuditRepository
        | DatabasePort
    >
    readonly remove: (
        actor: NotificationSettingsActor,
        id: string
    ) => Effect.Effect<
        { readonly deleted: true },
        StorageFailure | AlertRuleNotFoundError,
        | AlertRuleRepository
        | PlatformAuditService
        | PlatformAuditRepository
        | DatabasePort
    >
    /** Evaluate a saved/draft rule against current signals without side effects. */
    readonly dryRun: (
        actor: NotificationSettingsActor,
        input: AlertRuleDryRunInput
    ) => Effect.Effect<
        AlertRuleDryRunResult,
        | StorageFailure
        | AlertRuleInvalidError
        | AlertRuleNotFoundError
        | AlertRuleDryRunRefusedError,
        | AlertRuleRepository
        | AlertEvaluatorRepository
        | AlertEvaluationService
        | PlatformMetricsService
        | PlatformMetricsClientsPort
        | PlatformMetricsRepository
        | DatabasePort
    >
    /** Persisted match history + recent dry-run/test runs + evaluator health. */
    readonly history: (
        query: AlertRuleHistoryQuery
    ) => Effect.Effect<
        AlertRuleHistory,
        StorageFailure,
        AlertEvaluatorRepository | AlertEvaluationService | DatabasePort
    >
}

const invalid = (reason: string) => new AlertRuleInvalidError({ reason })

const dryRunRefused = () =>
    new AlertRuleDryRunRefusedError({
        reason: ALERT_RULE_DRY_RUN_REFUSED_REASON,
        manualPath: ALERT_RULE_DRY_RUN_REFUSED_MANUAL_PATH,
    })

const EXTENDED_CONDITION_KINDS = new Set(['database', 'node'])
const KNOWN_CONDITION_KINDS = new Set([
    'metric',
    'health',
    'slo',
    'budget',
    'engine',
    'database',
    'node',
])

function conditionProblems(
    conditions: readonly MetricCondition[]
): readonly string[] {
    const unknown = conditions.find(
        (condition) => !KNOWN_CONDITION_KINDS.has(condition.kind as string)
    )
    if (unknown !== undefined) return ['a condition needs a known signal kind']
    // Shared validator only knows the legacy vocabulary; extended kinds are
    // shape-equivalent, so validate them under the neutral `metric` label and
    // let the evaluator report them as typed notChecked until adapters exist.
    const normalized = conditions.map((condition) =>
        EXTENDED_CONDITION_KINDS.has(condition.kind as string)
            ? { ...condition, kind: 'metric' as const }
            : condition
    )
    return metricConditionProblems(normalized)
}

function subjectKindProblems(
    write: AlertRuleWrite,
    subjectKind: AlertRuleSubjectKind
): readonly string[] {
    const problems: string[] = []
    switch (subjectKind) {
        case 'service':
            if (write.scope !== 'service')
                problems.push('a service subject needs a service rule')
            break
        case 'service_environment':
            if (write.scope !== 'service')
                problems.push(
                    'a service_environment subject needs a service rule'
                )
            if (write.environmentId === null)
                problems.push(
                    'a service_environment subject needs an environment'
                )
            break
        case 'project':
            if (write.scope !== 'project')
                problems.push('a project subject needs a project rule')
            break
        case 'platform':
            if (write.scope !== 'platform')
                problems.push('a platform subject needs a platform rule')
            break
        case 'platform_alert':
            if (platformAlertCodeOfMetric(write.metric) === null)
                problems.push(
                    'a platform_alert subject needs a platform.alert.<code> metric'
                )
            break
    }
    return problems
}

const definitionOf = (write: AlertRuleWrite): AlertRuleDefinition => ({
    id: 'pending',
    name: write.name,
    description: write.description,
    scope: write.scope,
    projectId: write.projectId,
    serviceId: write.serviceId,
    environmentId: write.environmentId,
    condition: {
        kind: write.conditionKind,
        eventType: write.eventType,
        metric: write.metric,
        comparator: write.comparator,
        threshold: write.threshold,
        durationSeconds: write.durationSeconds,
    },
    severity: write.severity,
    routing: write.routing,
    labels: write.labels,
    cooldownSeconds: write.cooldownSeconds,
    enabled: write.enabled,
    createdBy: write.createdBy,
})

/**
 * Everything a submitted rule must satisfy beyond the contract's shape.
 *
 * The vocabulary is fixed (`events.registry.ts`): an event rule on a type no
 * producer writes would be a control that can never fire, so it is refused
 * instead of stored. A derived-signal rule may name any key; the evaluator
 * reports a condition it never sees as "not firing", which is honest.
 */
function ruleProblems(write: AlertRuleWrite): readonly string[] {
    const problems = [...alertRuleProblems(definitionOf(write))]
    if (
        write.conditionKind === 'event' &&
        write.eventType !== null &&
        eventDefinition(write.eventType)?.producer !== 'live'
    )
        problems.push(
            `'${write.eventType}' has no producer, so a rule on it can never fire`
        )
    if (!write.routing.allChannels && write.routing.channelIds.length === 0)
        problems.push('choose at least one channel or route to every channel')
    return problems
}

/** The legacy condition columns a metric-condition rule summarizes from. */
type LegacyCondition = {
    readonly kind: AlertRuleWrite['conditionKind']
    readonly eventType: string | null
    readonly metric: string | null
    readonly comparator: AlertRuleWrite['comparator']
    readonly threshold: number | null
    readonly durationSeconds: number
}

function legacyConditionOf(
    conditions: readonly SubmittedCondition[] | undefined
): LegacyCondition {
    const list = conditions ?? []
    const primary = list.find((condition) => condition.enabled) ?? list[0]
    if (primary === undefined)
        return {
            kind: 'metric',
            eventType: null,
            metric: null,
            comparator: null,
            threshold: null,
            durationSeconds: 0,
        }
    return {
        kind: primary.kind as LegacyCondition['kind'],
        eventType: null,
        metric: primary.metric,
        comparator: primary.comparator,
        threshold: primary.threshold,
        durationSeconds: 0,
    }
}

/**
 * Synthesize the single AND-condition row for a legacy signal rule.
 *
 * Older rules store only the flat condition columns. A non-event derived rule
 * with a metric key (not platform-derived `platform.alert.*`) and a numeric
 * comparator/threshold becomes one adapter-evaluated condition row; event and
 * platform-derived rules intentionally keep zero rows so they stay on the
 * event/platform legacy pass.
 */
function legacyConditionInputs(
    write: AlertRuleWrite
): readonly SubmittedCondition[] {
    if (write.conditionKind === 'event') return []
    if (write.metric === null || write.metric.trim() === '') return []
    if (write.comparator === null || write.threshold === null) return []
    if (write.metric.startsWith(PLATFORM_ALERT_METRIC_PREFIX)) return []
    return [
        {
            kind: write.conditionKind,
            metric: write.metric,
            comparator: write.comparator,
            threshold: write.threshold,
            durationSeconds: write.durationSeconds,
            enabled: true,
        },
    ]
}

/** The flat legacy summary columns mirrored from the condition list. */
function legacySummaryOf(
    conditions: readonly SubmittedCondition[]
): Pick<
    AlertRuleWrite,
    | 'conditionKind'
    | 'eventType'
    | 'metric'
    | 'comparator'
    | 'threshold'
    | 'durationSeconds'
> {
    const legacy = legacyConditionOf(conditions)
    return {
        conditionKind: legacy.kind,
        eventType: legacy.eventType,
        metric: legacy.metric,
        comparator: legacy.comparator,
        threshold: legacy.threshold,
        durationSeconds: legacy.durationSeconds,
    }
}

function conditionRowMatchesWrite(
    row: AlertRuleConditionRow,
    write: AlertRuleWrite
): boolean {
    return (
        row.enabled &&
        row.kind === write.conditionKind &&
        row.metric === write.metric &&
        row.comparator === write.comparator &&
        row.threshold === write.threshold &&
        row.durationSeconds === write.durationSeconds
    )
}

function writeOf(
    input: AlertRuleCreate,
    createdBy: string | null
): AlertRuleWrite {
    const condition =
        input.conditions !== undefined && input.conditions.length > 0
            ? legacyConditionOf(input.conditions)
            : (input.condition ?? legacyConditionOf(input.conditions))
    return {
        name: input.name,
        description: input.description,
        scope: input.scope,
        projectId: input.projectId,
        serviceId: input.serviceId,
        environmentId: input.environmentId,
        conditionKind: condition.kind as AlertRuleWrite['conditionKind'],
        eventType: condition.eventType,
        metric: condition.metric,
        comparator: condition.comparator,
        threshold: condition.threshold,
        durationSeconds: condition.durationSeconds,
        severity: input.severity,
        routing: {
            channelIds: [...input.routing.channelIds],
            allChannels: input.routing.allChannels,
        },
        labels: { ...input.labels },
        cooldownSeconds: input.cooldownSeconds,
        enabled: input.enabled,
        createdBy,
    }
}

/**
 * Merge a partial update onto the stored row.
 *
 * A scope change clears the id that belonged to the old scope, so a project rule
 * edited into a service rule cannot keep both targets. The condition is replaced
 * as a whole when supplied: a comparator from the old condition next to a new
 * threshold is exactly the half-edited rule the validator exists to refuse.
 */
function mergeWrite(
    existing: AlertRuleRow,
    input: AlertRuleUpdate
): AlertRuleWrite {
    const scope = input.scope ?? existing.scope
    const projectId =
        scope === 'project'
            ? input.projectId === undefined
                ? existing.projectId
                : input.projectId
            : null
    const serviceId =
        scope === 'service'
            ? input.serviceId === undefined
                ? existing.serviceId
                : input.serviceId
            : null
    const condition = input.condition ?? {
        kind: existing.conditionKind,
        eventType: existing.eventType,
        metric: existing.metric,
        comparator: existing.comparator,
        threshold: existing.threshold,
        durationSeconds: existing.durationSeconds,
    }
    return {
        name: input.name ?? existing.name,
        description:
            input.description === undefined
                ? existing.description
                : input.description,
        scope,
        projectId,
        serviceId,
        environmentId:
            input.environmentId === undefined
                ? existing.environmentId
                : input.environmentId,
        conditionKind: condition.kind as AlertRuleWrite['conditionKind'],
        eventType: condition.eventType,
        metric: condition.metric,
        comparator: condition.comparator,
        threshold: condition.threshold,
        durationSeconds: condition.durationSeconds,
        severity: input.severity ?? existing.severity,
        routing: input.routing ?? {
            channelIds: [...existing.routing.channelIds],
            allChannels: existing.routing.allChannels,
        },
        labels: input.labels ?? { ...existing.labels },
        cooldownSeconds: input.cooldownSeconds ?? existing.cooldownSeconds,
        enabled: input.enabled ?? existing.enabled,
        createdBy: existing.createdBy,
    }
}

/** A stored or submitted condition, normalized for the pure validator. */
function conditionsForValidation(
    conditions: readonly (SubmittedCondition | AlertRuleConditionRow)[]
): readonly MetricCondition[] {
    return conditions.map((condition, position) =>
        'id' in condition
            ? (condition as unknown as MetricCondition)
            : ({
                  id: `pending-${String(position)}`,
                  position,
                  kind: condition.kind,
                  metric: condition.metric,
                  comparator: condition.comparator,
                  threshold: condition.threshold,
                  durationSeconds: condition.durationSeconds,
                  enabled: condition.enabled,
              } as unknown as MetricCondition)
    )
}

/**
 * Whether the persisted state proves this rule is firing right now.
 *
 * The page never evaluates. A legacy rule fires when its state row has held for
 * the rule's duration; a metric rule fires only when EVERY enabled condition has
 * its own state row that has held for that condition's duration. A missing row
 * is "not firing", never "firing since now".
 */
function isFiring(
    entry: AlertRuleWithConditions,
    at: Date,
    statesByRule: ReadonlyMap<string, readonly AlertRuleStateRow[]>,
    statesByCondition: ReadonlyMap<string, ReadonlyMap<string, Date>>
): boolean {
    if (!entry.rule.enabled) return false
    const enabled = entry.conditions.filter((condition) => condition.enabled)
    if (enabled.length === 0) {
        const rows = statesByRule.get(entry.rule.id) ?? []
        return rows.some(
            (state) =>
                at.getTime() - state.conditionSince.getTime() >=
                entry.rule.durationSeconds * 1000
        )
    }
    const first = enabled[0]
    if (first === undefined) return false
    const firstStates = statesByCondition.get(first.id)
    if (firstStates === undefined) return false
    return [...firstStates.entries()].some(([subjectKey]) =>
        enabled.every((condition) => {
            const since = statesByCondition.get(condition.id)?.get(subjectKey)
            if (since === undefined) return false
            return (
                at.getTime() - since.getTime() >=
                condition.durationSeconds * 1000
            )
        })
    )
}

function lastMatchesOf(
    rows: readonly unknown[] | null | undefined
): AlertRulesOverview['matches'] {
    if (rows === null || rows === undefined) return []
    const matches: AlertRulesOverview['matches'] = []
    for (const row of rows) {
        const match = alertRuleMatchViewOfSnapshot(row)
        if (match !== null) matches.push(match)
    }
    return matches
}

function dryRunEvaluationOf(input: {
    readonly rule: AlertRuleRow
    readonly preview: AlertRulePreviewResult
    readonly saved: boolean
    readonly at: Date
}): AlertRuleDryRunEvaluation {
    const ruleId = input.saved ? input.rule.id : null
    return {
        mode: input.saved ? 'saved' : 'draft',
        ruleId,
        ruleName: input.rule.name,
        ruleScope: input.rule.scope,
        projectId: input.rule.projectId,
        serviceId: input.rule.serviceId,
        ruleEnabled: input.rule.enabled,
        evaluatedAt: input.at.toISOString(),
        subjects: input.preview.subjects.map(({ subject, evaluation }) => ({
            subjectKey: subject.subjectKey,
            serviceId: subject.serviceId,
            projectId: subject.projectId,
            held: evaluation.held,
            firing: evaluation.firing,
            conditionSince: evaluation.conditionSince?.toISOString() ?? null,
            missing: [...evaluation.missing],
            notChecked: notCheckedEntries({
                ruleId,
                subjectKey: subject.subjectKey,
                evaluation,
            }).map((entry) => ({ ...entry })),
            conditions: evaluation.evaluations.map((entry) => ({
                conditionId: entry.condition.id,
                position: entry.condition.position,
                kind: entry.condition.kind,
                metric: entry.condition.metric,
                comparator: entry.condition.comparator,
                threshold: entry.condition.threshold,
                durationSeconds: entry.condition.durationSeconds,
                enabled: entry.condition.enabled,
                lastValue: entry.lastValue,
                held: entry.held,
                firing: entry.firing,
                missing: entry.missing,
                notChecked: entry.notChecked,
                conditionSince: entry.conditionSince?.toISOString() ?? null,
            })),
        })),
        held: input.preview.held,
        firing: input.preview.firing,
        conditionSince: input.preview.conditionSince?.toISOString() ?? null,
        wouldFire: input.rule.enabled && input.preview.firing,
        missing: [...input.preview.missing],
        notChecked: input.preview.notChecked.map((entry) => ({
            ...entry,
        })),
    }
}

/**
 * Alert rules — Alerts → Rules.
 *
 * The same row the dispatcher reads is what this service writes; the screen's
 * validation is `alertRuleProblems`, so a saved rule and an evaluated rule can
 * never disagree about what its condition means.
 */
export class AlertRulesService extends Context.Service<
    AlertRulesService,
    AlertRulesServiceShape
>()('bff/AlertRulesService') {
    static readonly live = class AlertRulesServiceImpl implements AlertRulesServiceShape {
        /**
         * The read-only overview.
         *
         * It deliberately does NOT evaluate: the background worker owns that,
         * and a page load must not page, write a heartbeat or restart a
         * duration clock. `matches` is the worker's last persisted snapshot;
         * `firing` is computed from the persisted rule/condition state.
         */
        overview(): ReturnType<AlertRulesServiceShape['overview']> {
            return Effect.gen(function* () {
                const repository = yield* AlertRuleRepository
                const channels = yield* NotificationRepository
                const evaluator = yield* AlertEvaluatorRepository
                const evaluation = yield* AlertEvaluationService
                const [
                    ruleEntries,
                    silenceRows,
                    channelRows,
                    policies,
                    evaluatorStatus,
                    evaluatorState,
                    stateRows,
                    conditionStates,
                ] = yield* Effect.all(
                    [
                        evaluator.listRulesWithConditions(),
                        repository.listAlertSilences(),
                        channels.listChannels(null),
                        evaluator.listEscalationPolicies(),
                        evaluation.status(),
                        evaluator.readEvaluatorState(),
                        repository.listAlertRuleStates(),
                        evaluator.listConditionStates(),
                    ],
                    { concurrency: 8 }
                )
                const at = new Date()
                const statesByRule = new Map<string, AlertRuleStateRow[]>()
                for (const state of stateRows) {
                    const list = statesByRule.get(state.ruleId)
                    if (list === undefined)
                        statesByRule.set(state.ruleId, [state])
                    else list.push(state)
                }
                const statesByCondition = new Map<string, Map<string, Date>>()
                for (const state of conditionStates) {
                    const bySubject = statesByCondition.get(state.conditionId)
                    if (bySubject === undefined)
                        statesByCondition.set(
                            state.conditionId,
                            new Map([[state.subjectKey, state.conditionSince]])
                        )
                    else bySubject.set(state.subjectKey, state.conditionSince)
                }
                const firing = new Set<string>()
                for (const entry of ruleEntries) {
                    if (isFiring(entry, at, statesByRule, statesByCondition))
                        firing.add(entry.rule.id)
                }
                // `lastFinishedAt === null` means the worker never ran; an empty
                // array is never fabricated.
                const matches = !evaluatorState?.lastFinishedAt
                    ? []
                    : lastMatchesOf(evaluatorState.lastMatches)
                return {
                    rules: ruleEntries.map((entry) =>
                        toAlertRuleView(
                            entry.rule,
                            firing.has(entry.rule.id),
                            entry.conditions,
                            entry.escalationPolicyId,
                            entry.subjectKind
                        )
                    ),
                    silences: silenceRows.map((row) =>
                        toAlertSilenceView(row, at)
                    ),
                    matches,
                    events: EVENT_REGISTRY.filter(
                        (event) => event.producer === 'live'
                    ).map((event) => ({
                        type: event.type,
                        severity: event.severity,
                        producer: event.producer,
                    })),
                    channels: channelRows.map((channel) => ({
                        id: channel.id,
                        name: channel.name,
                        kind: channel.kind,
                        enabled: channel.enabled,
                    })),
                    evaluator: evaluatorStatus,
                    escalationPolicies: policies.map((policy) => ({
                        id: policy.id,
                        name: policy.name,
                        isDefault: policy.isDefault,
                    })),
                    firingCount: firing.size,
                    activeSilenceCount: silenceRows.filter(
                        (row) => at >= row.startsAt && at < row.endsAt
                    ).length,
                    generatedAt: at.toISOString(),
                }
            })
        }

        create(
            actor: NotificationSettingsActor,
            input: AlertRuleCreate
        ): ReturnType<AlertRulesServiceShape['create']> {
            return Effect.gen(function* () {
                const repository = yield* AlertRuleRepository
                const evaluator = yield* AlertEvaluatorRepository
                const audit = yield* PlatformAuditService
                const write = writeOf(input, actor.label)
                const subjectKind = deriveAlertRuleSubjectKind(
                    {
                        scope: write.scope,
                        environmentId: write.environmentId,
                        metric: write.metric,
                    },
                    input.subjectKind ?? null
                )
                const submitted = input.conditions ?? []
                const conditions =
                    submitted.length > 0
                        ? submitted
                        : legacyConditionInputs(write)
                const escalationPolicyId = input.escalationPolicyId ?? null
                const problems = [
                    ...ruleProblems(write),
                    ...subjectKindProblems(write, subjectKind),
                ]
                if (conditions.length > 0)
                    problems.push(
                        ...conditionProblems(
                            conditionsForValidation(conditions)
                        )
                    )
                if (problems.length > 0)
                    return yield* Effect.fail(
                        invalid(problems[0] ?? 'invalid alert rule')
                    )

                const row = yield* repository.createAlertRule(write)
                yield* evaluator.replaceConditions(
                    row.id,
                    conditions as unknown as readonly MetricConditionInput[]
                )
                if (typeof evaluator.setRuleSubject === 'function')
                    yield* evaluator.setRuleSubject(
                        row.id,
                        subjectKind,
                        platformAlertCodeOfMetric(write.metric)
                    )
                yield* evaluator.setEscalationBinding(
                    row.id,
                    escalationPolicyId
                )
                const savedConditions = yield* evaluator.listConditionsFor(
                    row.id
                )

                yield* audit.recordQuietly({
                    actorUserId: actor.userId,
                    actorLabel: actor.label,
                    action: 'alert.rule.created',
                    resourceType: 'alert_rule',
                    resourceId: row.id,
                    projectId: row.projectId,
                    serviceId: row.serviceId,
                    summary: `Created alert rule '${row.name}' (${row.conditionKind})`,
                    metadata: requestAuditMetadata(
                        'POST',
                        '/alerts/rules',
                        200,
                        ['name', 'scope', 'severity']
                    ),
                })
                return toAlertRuleView(
                    row,
                    false,
                    savedConditions,
                    escalationPolicyId,
                    subjectKind
                )
            })
        }

        update(
            actor: NotificationSettingsActor,
            id: string,
            input: AlertRuleUpdate
        ): ReturnType<AlertRulesServiceShape['update']> {
            return Effect.gen(function* () {
                const repository = yield* AlertRuleRepository
                const evaluator = yield* AlertEvaluatorRepository
                const audit = yield* PlatformAuditService
                const existing = yield* repository.findAlertRule(id)
                if (existing === null)
                    return yield* new AlertRuleNotFoundError({ id })

                const current =
                    (yield* evaluator.listRulesWithConditions()).find(
                        (entry) => entry.rule.id === id
                    )
                const currentConditions: SubmittedCondition[] = (
                    current?.conditions ?? []
                ).map((condition) => ({
                    kind: condition.kind,
                    metric: condition.metric,
                    comparator: condition.comparator,
                    threshold: condition.threshold,
                    durationSeconds: condition.durationSeconds,
                    enabled: condition.enabled,
                }))
                const escalationPolicyId =
                    input.escalationPolicyId === undefined
                        ? (current?.escalationPolicyId ?? null)
                        : input.escalationPolicyId

                let merged = mergeWrite(existing, input)
                let conditionsToPersist: readonly SubmittedCondition[] =
                    currentConditions
                let persistConditions = false
                if (
                    input.conditions !== undefined &&
                    input.conditions.length > 0
                ) {
                    // The AND list is authoritative when supplied; mirror its
                    // first enabled condition into the legacy summary columns.
                    conditionsToPersist = input.conditions
                    persistConditions = true
                    merged = {
                        ...merged,
                        ...legacySummaryOf(input.conditions),
                    }
                } else if (input.conditions !== undefined) {
                    conditionsToPersist = legacyConditionInputs(merged)
                    persistConditions = true
                } else if (
                    input.condition !== undefined &&
                    currentConditions.length <= 1
                ) {
                    const next = legacyConditionInputs(merged)
                    const currentRow = current?.conditions[0]
                    const unchanged =
                        currentConditions.length === 1 &&
                        currentRow !== undefined &&
                        next.length === 1 &&
                        conditionRowMatchesWrite(currentRow, merged)
                    if (!unchanged) {
                        conditionsToPersist = next
                        persistConditions = true
                    }
                } else if (currentConditions.length === 0) {
                    const next = legacyConditionInputs(merged)
                    if (next.length > 0) {
                        conditionsToPersist = next
                        persistConditions = true
                    }
                }

                const subjectKind = deriveAlertRuleSubjectKind(
                    {
                        scope: merged.scope,
                        environmentId: merged.environmentId,
                        metric: merged.metric,
                    },
                    input.subjectKind ?? current?.subjectKind ?? null
                )
                const problems = [
                    ...ruleProblems(merged),
                    ...subjectKindProblems(merged, subjectKind),
                ]
                if (conditionsToPersist.length > 0)
                    problems.push(
                        ...conditionProblems(
                            conditionsForValidation(conditionsToPersist)
                        )
                    )
                if (problems.length > 0)
                    return yield* Effect.fail(
                        invalid(problems[0] ?? 'invalid alert rule')
                    )

                const row = yield* repository.updateAlertRule(id, merged)
                if (row === null)
                    return yield* new AlertRuleNotFoundError({ id })

                if (persistConditions)
                    yield* evaluator.replaceConditions(
                        id,
                        conditionsToPersist as unknown as readonly MetricConditionInput[]
                    )
                if (typeof evaluator.setRuleSubject === 'function')
                    yield* evaluator.setRuleSubject(
                        id,
                        subjectKind,
                        platformAlertCodeOfMetric(merged.metric)
                    )
                if (input.escalationPolicyId !== undefined)
                    yield* evaluator.setEscalationBinding(
                        id,
                        input.escalationPolicyId
                    )
                const savedConditions = persistConditions
                    ? yield* evaluator.listConditionsFor(id)
                    : (current?.conditions ?? [])

                if (
                    input.enabled === false &&
                    typeof evaluator.resolveOpenIncidentsForRule === 'function'
                ) {
                    const resolvedIncidents =
                        yield* evaluator.resolveOpenIncidentsForRule(id)
                    if (resolvedIncidents.resolved > 0) {
                        yield* audit.recordQuietly({
                            actorUserId: actor.userId,
                            actorLabel: actor.label,
                            action: 'alert.rule.disabled.incidents_resolved',
                            resourceType: 'alert_rule',
                            resourceId: row.id,
                            projectId: row.projectId,
                            serviceId: row.serviceId,
                            summary: `Disabled alert rule '${row.name}' and resolved ${String(resolvedIncidents.resolved)} matching open incident(s)`,
                            metadata: requestAuditMetadata(
                                'PATCH',
                                `/alerts/rules/${id}`,
                                200,
                                ['enabled', 'incidentsResolved']
                            ),
                        })
                    }
                }

                yield* audit.recordQuietly({
                    actorUserId: actor.userId,
                    actorLabel: actor.label,
                    action: 'alert.rule.updated',
                    resourceType: 'alert_rule',
                    resourceId: row.id,
                    projectId: row.projectId,
                    serviceId: row.serviceId,
                    summary: `Updated alert rule '${row.name}'`,
                    metadata: requestAuditMetadata(
                        'PATCH',
                        `/alerts/rules/${id}`,
                        200,
                        Object.keys(input)
                    ),
                })
                return toAlertRuleView(
                    row,
                    false,
                    savedConditions,
                    escalationPolicyId,
                    subjectKind
                )
            })
        }

        dryRun(
            actor: NotificationSettingsActor,
            input: AlertRuleDryRunInput
        ): ReturnType<AlertRulesServiceShape['dryRun']> {
            return Effect.gen(function* () {
                const repository = yield* AlertRuleRepository
                const evaluator = yield* AlertEvaluatorRepository
                const evaluation = yield* AlertEvaluationService
                const at = new Date()

                if (input.ruleId === undefined && input.rule === undefined)
                    return yield* Effect.fail(
                        invalid('provide either ruleId or rule')
                    )

                let rule: AlertRuleRow
                let conditions: AlertRuleConditionRow[]
                let saved: boolean
                let mode: 'saved' | 'draft'
                let storedInput: Record<string, unknown>

                if (input.ruleId !== undefined) {
                    const found = yield* repository.findAlertRule(input.ruleId)
                    if (found === null)
                        return yield* new AlertRuleNotFoundError({
                            id: input.ruleId,
                        })
                    rule = found
                    saved = true
                    mode = 'saved'
                    storedInput = { ruleId: input.ruleId }
                    if (found.conditionKind === 'event')
                        return yield* Effect.fail(dryRunRefused())
                    const stored = yield* evaluator.listConditionsFor(found.id)
                    if (
                        stored.some(
                            (condition) =>
                                (condition.kind as string) === 'event'
                        )
                    )
                        return yield* Effect.fail(dryRunRefused())
                    if (stored.length > 0) {
                        conditions = [...stored]
                    } else {
                        const kind = found.conditionKind
                        if (found.metric === null || found.metric.trim() === '')
                            return yield* Effect.fail(
                                invalid(
                                    'the saved rule has no signal key to preview'
                                )
                            )
                        if (
                            found.comparator === null ||
                            found.threshold === null
                        )
                            return yield* Effect.fail(
                                invalid(
                                    'a dry-run needs both a comparator and a threshold'
                                )
                            )
                        conditions = [
                            {
                                id: 'legacy',
                                ruleId: found.id,
                                position: 0,
                                kind,
                                metric: found.metric,
                                comparator: found.comparator,
                                threshold: found.threshold,
                                durationSeconds: found.durationSeconds,
                                enabled: true,
                                createdAt: found.createdAt,
                            },
                        ]
                    }
                } else {
                    const draft = input.rule
                    if (draft === undefined)
                        return yield* Effect.fail(
                            invalid('provide either ruleId or rule')
                        )
                    saved = false
                    mode = 'draft'
                    storedInput = { rule: draft }
                    const write = writeOf(draft, actor.label)
                    if (write.conditionKind === 'event')
                        return yield* Effect.fail(dryRunRefused())
                    if (
                        draft.conditions?.some(
                            (condition) =>
                                (condition.kind as string) === 'event'
                        ) === true
                    )
                        return yield* Effect.fail(dryRunRefused())
                    const problems = [...ruleProblems(write)]
                    if (
                        draft.conditions !== undefined &&
                        draft.conditions.length > 0
                    ) {
                        problems.push(
                            ...conditionProblems(
                                conditionsForValidation(draft.conditions)
                            )
                        )
                        if (problems.length > 0)
                            return yield* Effect.fail(
                                invalid(problems[0] ?? 'invalid alert rule')
                            )
                        conditions = draft.conditions.map(
                            (condition, position) => ({
                                id: `draft-${String(position)}`,
                                ruleId: 'draft',
                                position,
                                kind: condition.kind as AlertRuleConditionRow['kind'],
                                metric: condition.metric,
                                comparator: condition.comparator,
                                threshold: condition.threshold,
                                durationSeconds: condition.durationSeconds,
                                enabled: condition.enabled,
                                createdAt: at,
                            })
                        )
                    } else {
                        const legacy = draft.condition
                        if (legacy === undefined)
                            return yield* Effect.fail(
                                invalid(
                                    'a rule needs a condition or at least one conditions entry'
                                )
                            )
                        if (legacy.kind === 'event')
                            return yield* Effect.fail(dryRunRefused())
                        if (
                            legacy.metric === null ||
                            legacy.metric.trim() === ''
                        )
                            return yield* Effect.fail(
                                invalid(
                                    'a signal rule needs a metric or signal key'
                                )
                            )
                        if (
                            legacy.comparator === null ||
                            legacy.threshold === null
                        )
                            return yield* Effect.fail(
                                invalid(
                                    'a dry-run needs both a comparator and a threshold'
                                )
                            )
                        if (problems.length > 0)
                            return yield* Effect.fail(
                                invalid(problems[0] ?? 'invalid alert rule')
                            )
                        conditions = [
                            {
                                id: 'draft-0',
                                ruleId: 'draft',
                                position: 0,
                                kind: legacy.kind as AlertRuleConditionRow['kind'],
                                metric: legacy.metric,
                                comparator: legacy.comparator,
                                threshold: legacy.threshold,
                                durationSeconds: legacy.durationSeconds,
                                enabled: true,
                                createdAt: at,
                            },
                        ]
                    }
                    rule = {
                        id: 'draft',
                        name: write.name,
                        description: write.description,
                        scope: write.scope,
                        projectId: write.projectId,
                        serviceId: write.serviceId,
                        environmentId: write.environmentId,
                        conditionKind: write.conditionKind,
                        eventType: write.eventType,
                        metric: write.metric,
                        comparator: write.comparator,
                        threshold: write.threshold,
                        durationSeconds: write.durationSeconds,
                        severity: write.severity,
                        routing: write.routing,
                        labels: { ...write.labels },
                        cooldownSeconds: write.cooldownSeconds,
                        enabled: write.enabled,
                        createdBy: actor.label,
                        createdAt: at,
                        updatedAt: at,
                    }
                }

                const preview = yield* evaluation.preview({
                    rule,
                    conditions,
                    saved,
                    at,
                })
                const result = dryRunEvaluationOf({
                    rule,
                    preview,
                    saved,
                    at,
                })
                const { id } = yield* evaluator.recordTestRun({
                    ruleId: saved ? rule.id : null,
                    ruleName: rule.name,
                    mode,
                    actorUserId: actor.userId,
                    actorLabel: actor.label,
                    input: storedInput,
                    result: result,
                    notChecked:
                        result.notChecked as readonly AlertEvaluatorNotChecked[],
                    evaluatedAt: at,
                })
                return { ...result, testRunId: id }
            })
        }

        history(
            query: AlertRuleHistoryQuery
        ): ReturnType<AlertRulesServiceShape['history']> {
            return Effect.gen(function* () {
                const evaluator = yield* AlertEvaluatorRepository
                const evaluation = yield* AlertEvaluationService
                const [matchRows, testRunRows, evaluatorStatus] =
                    yield* Effect.all(
                        [
                            evaluator.listMatchHistory({
                                limit: query.limit,
                                ruleId: query.ruleId,
                                source: query.source,
                            }),
                            evaluator.listTestRuns({
                                limit: query.limit,
                                ruleId: query.ruleId,
                            }),
                            evaluation.status(),
                        ],
                        { concurrency: 3 }
                    )
                const at = new Date()
                const testRuns = testRunRows.flatMap((row) => {
                    const parsed = alertRuleDryRunEvaluationSchema.safeParse(
                        row.result
                    )
                    if (!parsed.success) return []
                    return [
                        {
                            id: row.id,
                            ruleId: row.ruleId,
                            ruleName: row.ruleName,
                            mode: row.mode,
                            actorUserId: row.actorUserId,
                            actorLabel: row.actorLabel,
                            input: row.input,
                            result: parsed.data,
                            notChecked: row.notChecked.map((entry) => ({
                                source: entry.source,
                                reason: entry.reason,
                                ruleId: entry.ruleId,
                                conditionId: entry.conditionId,
                                subjectKey: entry.subjectKey,
                                kind: entry.kind,
                            })),
                            evaluatedAt: row.evaluatedAt.toISOString(),
                        },
                    ]
                })
                return {
                    matches: matchRows.map((row) => ({
                        id: row.id,
                        ruleId: row.ruleId,
                        ruleName: row.ruleName,
                        ruleScope: row.ruleScope,
                        severity: row.severity,
                        source: row.source,
                        condition: row.condition,
                        subjectKey: row.subjectKey,
                        resourceKey: row.resourceKey,
                        title: row.title,
                        message: row.message,
                        since: row.since?.toISOString() ?? null,
                        fired: row.fired,
                        evaluatedAt: row.evaluatedAt.toISOString(),
                    })),
                    testRuns,
                    evaluator: evaluatorStatus,
                    generatedAt: at.toISOString(),
                }
            })
        }

        remove(
            actor: NotificationSettingsActor,
            id: string
        ): ReturnType<AlertRulesServiceShape['remove']> {
            return Effect.gen(function* () {
                const repository = yield* AlertRuleRepository
                const audit = yield* PlatformAuditService
                const existing = yield* repository.findAlertRule(id)
                if (existing === null)
                    return yield* new AlertRuleNotFoundError({ id })
                const deleted = yield* repository.deleteAlertRule(id)
                if (!deleted) return yield* new AlertRuleNotFoundError({ id })

                yield* audit.recordQuietly({
                    actorUserId: actor.userId,
                    actorLabel: actor.label,
                    action: 'alert.rule.deleted',
                    resourceType: 'alert_rule',
                    resourceId: id,
                    projectId: existing.projectId,
                    serviceId: existing.serviceId,
                    summary: `Deleted alert rule '${existing.name}'`,
                    metadata: requestAuditMetadata(
                        'DELETE',
                        `/alerts/rules/${id}`,
                        200,
                        ['name']
                    ),
                })
                return { deleted: true as const }
            })
        }
    }
}
