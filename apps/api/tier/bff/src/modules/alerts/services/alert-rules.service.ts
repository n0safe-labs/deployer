import { Context, Effect } from 'effect'

import type {
    AlertRule,
    AlertRuleConditionInput,
    AlertRuleCreate,
    AlertRuleUpdate,
    AlertRulesOverview,
} from '@deployer/bff-contracts/modules/alerts'
import type { PlatformSecret } from '@deployer/shared/core/modules/auth/orpc/secrets'
import type { StorageFailure } from '@deployer/shared/core/modules/database/storage-failure'
import {
    metricConditionProblems,
    type MetricCondition,
} from '@deployer/shared/core/modules/notifications/alert-rules/alert-rules'
import {
    EVENT_REGISTRY,
    eventDefinition,
} from '@deployer/shared/core/modules/notifications/events.registry'
import { alertRuleProblems } from '@deployer/shared/core/modules/notifications/alert-rules/alert-rules'
import type { AlertRuleDefinition } from '@deployer/shared/core/modules/notifications/alert-rules/alert-rules'
import type { ServiceClients } from '@deployer/shared/server'

import { NotificationRepository } from '../../notifications/remote/notification.repository'
import { PlatformAuditRepository } from '../../platform-audit/repositories/platform-audit.repository'
import { requestAuditMetadata } from '../../platform-audit/services/platform-audit.metadata'
import { PlatformAuditService } from '../../platform-audit/services/platform-audit.service'
import { AlertRuleInvalidError, AlertRuleNotFoundError } from '../alerts.errors'
import {
    alertRuleMatchViewOfSnapshot,
    toAlertRuleView,
    toAlertSilenceView,
} from '../alerts.model'
import { AlertRuleRepository } from '../remote/alert-rule.repository'
import type {
    AlertRuleRow,
    AlertRuleStateRow,
    AlertRuleWrite,
} from '../remote/types'
import {
    AlertEvaluatorRepository,
    type AlertRuleConditionRow,
    type AlertRuleWithConditions,
} from '../repositories/alert-evaluator.repository'

import { AlertEvaluationService } from './alert-evaluation.service'

import type { NotificationSettingsActor } from '../../notifications/services/notification-settings.service'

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
        | ServiceClients
        | PlatformSecret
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
        | ServiceClients
        | PlatformSecret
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
        | ServiceClients
        | PlatformSecret
    >
    readonly remove: (
        actor: NotificationSettingsActor,
        id: string
    ) => Effect.Effect<
        { readonly deleted: true },
        StorageFailure | AlertRuleNotFoundError,
        AlertRuleRepository | PlatformAuditService | PlatformAuditRepository
    >
}

const invalid = (reason: string) => new AlertRuleInvalidError({ reason })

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
        kind: primary.kind,
        eventType: null,
        metric: primary.metric,
        comparator: primary.comparator,
        threshold: primary.threshold,
        durationSeconds: 0,
    }
}

function writeOf(
    input: AlertRuleCreate,
    createdBy: string | null
): AlertRuleWrite {
    const condition = input.condition ?? legacyConditionOf(input.conditions)
    return {
        name: input.name,
        description: input.description,
        scope: input.scope,
        projectId: input.projectId,
        serviceId: input.serviceId,
        environmentId: input.environmentId,
        conditionKind: condition.kind,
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
        conditionKind: condition.kind,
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
            ? condition
            : {
                  id: `pending-${String(position)}`,
                  position,
                  kind: condition.kind,
                  metric: condition.metric,
                  comparator: condition.comparator,
                  threshold: condition.threshold,
                  durationSeconds: condition.durationSeconds,
                  enabled: condition.enabled,
              }
    )
}

/**
 * Refuse a metric-condition rule that is not service-scoped.
 *
 * Conditions read `metric_samples` by service id. A project or platform rule
 * would have no single series to read, so it is refused instead of matching
 * nothing forever.
 */
function conditionScopeProblems(
    write: AlertRuleWrite,
    conditions: readonly unknown[]
): readonly string[] {
    if (conditions.length === 0) return []
    if (write.scope !== 'service' || write.serviceId === null)
        return ['a metric-condition rule must be scoped to a service']
    return []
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
    statesByCondition: ReadonlyMap<string, { readonly conditionSince: Date }>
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
    return enabled.every((condition) => {
        const state = statesByCondition.get(condition.id)
        if (state === undefined) return false
        return (
            at.getTime() - state.conditionSince.getTime() >=
            condition.durationSeconds * 1000
        )
    })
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
                const statesByCondition = new Map<
                    string,
                    { readonly conditionSince: Date }
                >(
                    conditionStates.map((state) => [
                        state.conditionId,
                        { conditionSince: state.conditionSince },
                    ])
                )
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
                            entry.escalationPolicyId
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
                const conditions = input.conditions ?? []
                const escalationPolicyId = input.escalationPolicyId ?? null
                const problems = [
                    ...ruleProblems(write),
                    ...conditionScopeProblems(write, conditions),
                ]
                if (conditions.length > 0)
                    problems.push(
                        ...metricConditionProblems(
                            conditionsForValidation(conditions)
                        )
                    )
                if (problems.length > 0)
                    return yield* Effect.fail(
                        invalid(problems[0] ?? 'invalid alert rule')
                    )

                const row = yield* repository.createAlertRule(write)
                yield* evaluator.replaceConditions(row.id, conditions)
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
                    escalationPolicyId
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
                const conditions =
                    input.conditions ??
                    (current?.conditions ?? []).map((condition) => ({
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

                const merged = mergeWrite(existing, input)
                const problems = [
                    ...ruleProblems(merged),
                    ...conditionScopeProblems(merged, conditions),
                ]
                if (conditions.length > 0)
                    problems.push(
                        ...metricConditionProblems(
                            conditionsForValidation(
                                input.conditions ?? conditions
                            )
                        )
                    )
                if (problems.length > 0)
                    return yield* Effect.fail(
                        invalid(problems[0] ?? 'invalid alert rule')
                    )

                const row = yield* repository.updateAlertRule(id, merged)
                if (row === null)
                    return yield* new AlertRuleNotFoundError({ id })

                if (input.conditions !== undefined)
                    yield* evaluator.replaceConditions(id, input.conditions)
                if (input.escalationPolicyId !== undefined)
                    yield* evaluator.setEscalationBinding(
                        id,
                        input.escalationPolicyId
                    )
                const savedConditions =
                    input.conditions === undefined
                        ? (current?.conditions ?? [])
                        : yield* evaluator.listConditionsFor(id)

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
                    escalationPolicyId
                )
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
