import { Context, Effect } from 'effect'

import type {
    AlertRule,
    AlertRuleCreate,
    AlertRuleUpdate,
    AlertRulesOverview,
} from '@deployer/bff-contracts/modules/alerts'
import type {
    DatabasePort,
    StorageFailure,
} from '@deployer/shared/core/modules/database/storage'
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
import type { NotificationDispatcher } from '@deployer/shared/core/modules/notifications/index'

import { PlatformAuditRepository } from '../../platform-audit/repositories/platform-audit.repository'
import { requestAuditMetadata } from '../../platform-audit/services/platform-audit.metadata'
import { PlatformAuditService } from '../../platform-audit/services/platform-audit.service'
import { AlertRuleInvalidError, AlertRuleNotFoundError } from '../alerts.errors'
import {
    toAlertRuleMatchView,
    toAlertRuleView,
    toAlertSilenceView,
} from '../alerts.model'

import { AlertEvaluationService } from './alert-evaluation.service'

import type { NotificationSettingsActor } from '../../notifications/services/notification-settings.service'
import type { PlatformMetricsClientsPort } from '../../platform-metrics/platform-metrics.ports'
import type { PlatformMetricsRepository } from '../../platform-metrics/repositories/platform-metrics.repository'
import type { PlatformMetricsService } from '../../platform-metrics/services/platform-metrics.service'

export type AlertRulesServiceShape = {
    /** Rules, silences and the matches the last evaluation produced. */
    readonly overview: () => Effect.Effect<
        AlertRulesOverview,
        StorageFailure,
        | AlertRuleRepository
        | NotificationRepository
        | AlertEvaluationService
        | PlatformMetricsService
        | NotificationDispatcher
        | PlatformMetricsClientsPort
        | PlatformMetricsRepository
        | DatabasePort
    >
    readonly create: (
        actor: NotificationSettingsActor,
        input: AlertRuleCreate
    ) => Effect.Effect<
        AlertRule,
        StorageFailure | AlertRuleInvalidError,
        | AlertRuleRepository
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

function writeOf(
    input: AlertRuleCreate,
    createdBy: string | null
): AlertRuleWrite {
    return {
        name: input.name,
        description: input.description,
        scope: input.scope,
        projectId: input.projectId,
        serviceId: input.serviceId,
        environmentId: input.environmentId,
        conditionKind: input.condition.kind,
        eventType: input.condition.eventType,
        metric: input.condition.metric,
        comparator: input.condition.comparator,
        threshold: input.condition.threshold,
        durationSeconds: input.condition.durationSeconds,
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
        overview(): ReturnType<AlertRulesServiceShape['overview']> {
            return Effect.gen(function* () {
                const repository = yield* AlertRuleRepository
                const channels = yield* NotificationRepository
                const evaluation = yield* AlertEvaluationService
                const [ruleRows, silenceRows, matches, channelRows] =
                    yield* Effect.all(
                        [
                            repository.listAlertRules(),
                            repository.listAlertSilences(),
                            evaluation.evaluate(),
                            channels.listChannels(null),
                        ],
                        { concurrency: 4 }
                    )
                const at = new Date()
                const firing = new Set(
                    matches
                        .filter((match) => match.fired)
                        .map((match) => match.rule.id)
                )
                return {
                    rules: ruleRows.map((row) =>
                        toAlertRuleView(row, firing.has(row.id))
                    ),
                    silences: silenceRows.map((row) =>
                        toAlertSilenceView(row, at)
                    ),
                    matches: matches
                        .filter((match) => match.fired)
                        .map(toAlertRuleMatchView),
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
                const audit = yield* PlatformAuditService
                const write = writeOf(input, actor.label)
                const problems = ruleProblems(write)
                if (problems.length > 0)
                    return yield* Effect.fail(
                        invalid(problems[0] ?? 'invalid alert rule')
                    )

                const row = yield* repository.createAlertRule(write)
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
                return toAlertRuleView(row, false)
            })
        }

        update(
            actor: NotificationSettingsActor,
            id: string,
            input: AlertRuleUpdate
        ): ReturnType<AlertRulesServiceShape['update']> {
            return Effect.gen(function* () {
                const repository = yield* AlertRuleRepository
                const audit = yield* PlatformAuditService
                const existing = yield* repository.findAlertRule(id)
                if (existing === null)
                    return yield* new AlertRuleNotFoundError({ id })

                const merged = mergeWrite(existing, input)
                const problems = ruleProblems(merged)
                if (problems.length > 0)
                    return yield* Effect.fail(
                        invalid(problems[0] ?? 'invalid alert rule')
                    )

                const row = yield* repository.updateAlertRule(id, merged)
                if (row === null)
                    return yield* new AlertRuleNotFoundError({ id })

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
                return toAlertRuleView(row, false)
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
