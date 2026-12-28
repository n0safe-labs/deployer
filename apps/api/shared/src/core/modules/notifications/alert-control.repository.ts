import { and, asc, desc, eq, gt, like, lte, notInArray } from 'drizzle-orm'
import { Context, Effect } from 'effect'

import {
    alertRuleStates,
    alertRules,
    alertSilences,
    notificationIncidents,
} from '@deployer/schema/global/platform/notifications'
import type {
    AlertRuleComparator,
    AlertRuleConditionKind,
    AlertRuleRouting,
    AlertRuleScope,
} from '@deployer/schema/global/platform/notifications'

import { DatabasePort, storage, StorageFailure } from '../database/storage'

import {
    evaluateAlertRules,
    evaluateAlertSilences,
    selectAlertRule,
} from './alert-rules/alert-rules'

import type {
    AlertRuleDefinition,
    AlertRuleMatch,
    AlertRuleState,
    AlertSilenceDefinition,
    AlertSilenceEvaluation,
    AlertSignal,
} from './alert-rules/alert-rules'
import type { Context as EffectContext } from 'effect'

type DatabaseShape = EffectContext.Service.Shape<typeof DatabasePort>

export type AlertRuleRow = typeof alertRules.$inferSelect
export type AlertSilenceRow = typeof alertSilences.$inferSelect
export type AlertRuleStateRow = typeof alertRuleStates.$inferSelect

/** Everything a screen may write; ids and timestamps are the store's. */
export type AlertRuleWrite = {
    readonly name: string
    readonly description: string | null
    readonly scope: AlertRuleScope
    readonly projectId: string | null
    readonly serviceId: string | null
    readonly environmentId: string | null
    readonly conditionKind: AlertRuleConditionKind
    readonly eventType: string | null
    readonly metric: string | null
    readonly comparator: AlertRuleComparator | null
    readonly threshold: number | null
    readonly durationSeconds: number
    readonly severity: 'critical' | 'warning' | 'info'
    readonly routing: AlertRuleRouting
    readonly labels: Readonly<Record<string, string>>
    readonly cooldownSeconds: number
    readonly enabled: boolean
    readonly createdBy: string | null
}

export type AlertRulePatch = Partial<AlertRuleWrite>

export type AlertSilenceWrite = {
    readonly name: string
    readonly scope: AlertSilenceDefinition['scope']
    readonly projectId: string | null
    readonly serviceId: string | null
    readonly ruleId: string | null
    readonly labelKey: string | null
    readonly labelValue: string | null
    readonly startsAt: Date
    readonly endsAt: Date
    readonly reason: string
    readonly createdBy: string | null
}

export type AlertSilencePatch = Partial<AlertSilenceWrite>

/** One observation to persist after an evaluation. */
export type AlertRuleObservation = {
    readonly ruleId: string
    readonly subjectKey: string
    readonly conditionSince: Date
    readonly lastValue: number | null
}

/**
 * The alert-rule and silence store.
 *
 * It is separate from `NotificationRepository` so a host that only composes the
 * channel store (tests, older callers) does not grow a method for every new
 * rule control — and separate from `NotificationControlRepository` so the
 * preference/digest screen keeps its narrow shape.
 */
export type AlertRuleRepositoryShape = {
    readonly listAlertRules: () => Effect.Effect<AlertRuleRow[], StorageFailure>
    readonly findAlertRule: (
        id: string
    ) => Effect.Effect<AlertRuleRow | null, StorageFailure>
    readonly createAlertRule: (
        input: AlertRuleWrite
    ) => Effect.Effect<AlertRuleRow, StorageFailure>
    readonly updateAlertRule: (
        id: string,
        patch: AlertRulePatch
    ) => Effect.Effect<AlertRuleRow | null, StorageFailure>
    readonly deleteAlertRule: (
        id: string
    ) => Effect.Effect<boolean, StorageFailure>
    readonly listAlertSilences: () => Effect.Effect<
        AlertSilenceRow[],
        StorageFailure
    >
    readonly findAlertSilence: (
        id: string
    ) => Effect.Effect<AlertSilenceRow | null, StorageFailure>
    readonly createAlertSilence: (
        input: AlertSilenceWrite
    ) => Effect.Effect<AlertSilenceRow, StorageFailure>
    readonly updateAlertSilence: (
        id: string,
        patch: AlertSilencePatch
    ) => Effect.Effect<AlertSilenceRow | null, StorageFailure>
    readonly deleteAlertSilence: (
        id: string
    ) => Effect.Effect<boolean, StorageFailure>
    readonly listAlertRuleStates: () => Effect.Effect<
        AlertRuleStateRow[],
        StorageFailure
    >
    /**
     * Persist what one evaluation saw.
     *
     * `ruleIds` are the rules the evaluator processed. A state row for one of
     * them whose subject is not in `active` is cleared: the condition is gone,
     * so the next firing starts a fresh duration clock.
     */
    readonly reconcileAlertRuleStates: (input: {
        readonly at: Date
        readonly ruleIds: readonly string[]
        readonly active: readonly AlertRuleObservation[]
    }) => Effect.Effect<void, StorageFailure>
    readonly markAlertRuleNotified: (
        ruleId: string,
        subjectKey: string,
        at: Date
    ) => Effect.Effect<void, StorageFailure>
    /** Every enabled rule that matches one event, best attribution first. */
    readonly matchEventRules: (
        signal: AlertSignal
    ) => Effect.Effect<readonly AlertRuleMatch[], StorageFailure>
    /** The silence that stops one delivery, evaluated against the stored rows. */
    readonly evaluateSilences: (input: {
        readonly ruleId: string | null
        readonly projectId: string | null
        readonly serviceId: string | null
        readonly labels: Readonly<Record<string, string>>
        readonly at: Date
    }) => Effect.Effect<AlertSilenceEvaluation, StorageFailure>
    /** Open incidents the platform-alert evaluator opened, for recovery. */
    readonly listOpenIncidentsByResourcePrefix: (
        prefix: string
    ) => Effect.Effect<
        readonly {
            readonly id: string
            readonly channelId: string
            readonly resourceKey: string
        }[],
        StorageFailure
    >
    readonly resolveIncident: (
        incidentId: string
    ) => Effect.Effect<void, StorageFailure>
}

const routingOf = (value: unknown): AlertRuleRouting => {
    if (value === null || typeof value !== 'object' || Array.isArray(value))
        return { channelIds: [], allChannels: true }
    const record = value as Record<string, unknown>
    return {
        channelIds: Array.isArray(record.channelIds)
            ? record.channelIds.filter(
                  (id): id is string => typeof id === 'string'
              )
            : [],
        allChannels:
            typeof record.allChannels === 'boolean' ? record.allChannels : true,
    }
}

const labelsOf = (value: unknown): Record<string, string> => {
    if (value === null || typeof value !== 'object' || Array.isArray(value))
        return {}
    const labels: Record<string, string> = {}
    for (const [key, entry] of Object.entries(value)) {
        if (typeof entry === 'string') labels[key] = entry
    }
    return labels
}

/** Map a stored row to the immutable shape the rules read. */
export function alertRuleDefinitionOfRow(
    row: AlertRuleRow
): AlertRuleDefinition {
    return {
        id: row.id,
        name: row.name,
        description: row.description,
        scope: row.scope,
        projectId: row.projectId,
        serviceId: row.serviceId,
        environmentId: row.environmentId,
        condition: {
            kind: row.conditionKind,
            eventType: row.eventType,
            metric: row.metric,
            comparator: row.comparator,
            threshold: row.threshold,
            durationSeconds: row.durationSeconds,
        },
        severity: row.severity,
        routing: routingOf(row.routing),
        labels: labelsOf(row.labels),
        cooldownSeconds: row.cooldownSeconds,
        enabled: row.enabled,
        createdBy: row.createdBy,
    }
}

export function alertSilenceDefinitionOfRow(
    row: AlertSilenceRow
): AlertSilenceDefinition {
    return {
        id: row.id,
        name: row.name,
        scope: row.scope,
        projectId: row.projectId,
        serviceId: row.serviceId,
        ruleId: row.ruleId,
        labelKey: row.labelKey,
        labelValue: row.labelValue,
        startsAt: row.startsAt,
        endsAt: row.endsAt,
        reason: row.reason,
        createdBy: row.createdBy,
    }
}

export function alertRuleStateOfRow(row: AlertRuleStateRow): AlertRuleState {
    return {
        ruleId: row.ruleId,
        subjectKey: row.subjectKey,
        conditionSince: row.conditionSince,
        lastValue: row.lastValue,
        lastSeenAt: row.lastSeenAt,
        lastNotifiedAt: row.lastNotifiedAt,
    }
}

export class AlertRuleRepository extends Context.Service<
    AlertRuleRepository,
    AlertRuleRepositoryShape
>()('shared/AlertRuleRepository') {
    static readonly live = class AlertRuleRepositoryImpl implements AlertRuleRepositoryShape {
        constructor(private readonly database: DatabaseShape) {}

        listAlertRules(): ReturnType<
            AlertRuleRepositoryShape['listAlertRules']
        > {
            return storage(this.database, () =>
                this.database.db
                    .select()
                    .from(alertRules)
                    .orderBy(asc(alertRules.name))
            )
        }

        findAlertRule(
            id: string
        ): ReturnType<AlertRuleRepositoryShape['findAlertRule']> {
            return Effect.gen({ self: this }, function* () {
                const [row] = yield* storage(this.database, (db) =>
                    db
                        .select()
                        .from(alertRules)
                        .where(eq(alertRules.id, id))
                        .limit(1)
                )
                return row ?? null
            })
        }

        createAlertRule(
            input: AlertRuleWrite
        ): ReturnType<AlertRuleRepositoryShape['createAlertRule']> {
            return Effect.gen({ self: this }, function* () {
                const [row] = yield* storage(this.database, (db) =>
                    db
                        .insert(alertRules)
                        .values({
                            name: input.name,
                            description: input.description,
                            scope: input.scope,
                            projectId: input.projectId,
                            serviceId: input.serviceId,
                            environmentId: input.environmentId,
                            conditionKind: input.conditionKind,
                            eventType: input.eventType,
                            metric: input.metric,
                            comparator: input.comparator,
                            threshold: input.threshold,
                            durationSeconds: input.durationSeconds,
                            severity: input.severity,
                            routing: { ...input.routing },
                            labels: { ...input.labels },
                            cooldownSeconds: input.cooldownSeconds,
                            enabled: input.enabled,
                            createdBy: input.createdBy,
                        })
                        .returning()
                )
                // `.returning()` is non-empty for a single insert; the guard keeps
                // the type honest without a cast.
                if (row === undefined)
                    return yield* new StorageFailure({
                        cause: new Error('alert rule insert returned no row'),
                    })
                return row
            })
        }

        updateAlertRule(
            id: string,
            patch: AlertRulePatch
        ): ReturnType<AlertRuleRepositoryShape['updateAlertRule']> {
            return Effect.gen({ self: this }, function* () {
                const values: Record<string, unknown> = {
                    updatedAt: new Date(),
                }
                if (patch.name !== undefined) values.name = patch.name
                if (patch.description !== undefined)
                    values.description = patch.description
                if (patch.scope !== undefined) values.scope = patch.scope
                if (patch.projectId !== undefined)
                    values.projectId = patch.projectId
                if (patch.serviceId !== undefined)
                    values.serviceId = patch.serviceId
                if (patch.environmentId !== undefined)
                    values.environmentId = patch.environmentId
                if (patch.conditionKind !== undefined)
                    values.conditionKind = patch.conditionKind
                if (patch.eventType !== undefined)
                    values.eventType = patch.eventType
                if (patch.metric !== undefined) values.metric = patch.metric
                if (patch.comparator !== undefined)
                    values.comparator = patch.comparator
                if (patch.threshold !== undefined)
                    values.threshold = patch.threshold
                if (patch.durationSeconds !== undefined)
                    values.durationSeconds = patch.durationSeconds
                if (patch.severity !== undefined)
                    values.severity = patch.severity
                if (patch.routing !== undefined)
                    values.routing = { ...patch.routing }
                if (patch.labels !== undefined)
                    values.labels = { ...patch.labels }
                if (patch.cooldownSeconds !== undefined)
                    values.cooldownSeconds = patch.cooldownSeconds
                if (patch.enabled !== undefined) values.enabled = patch.enabled

                const [row] = yield* storage(this.database, (db) =>
                    db
                        .update(alertRules)
                        .set(values)
                        .where(eq(alertRules.id, id))
                        .returning()
                )
                return row ?? null
            })
        }

        deleteAlertRule(
            id: string
        ): ReturnType<AlertRuleRepositoryShape['deleteAlertRule']> {
            return Effect.gen({ self: this }, function* () {
                const rows = yield* storage(this.database, (db) =>
                    db
                        .delete(alertRules)
                        .where(eq(alertRules.id, id))
                        .returning({ id: alertRules.id })
                )
                return rows.length > 0
            })
        }

        listAlertSilences(): ReturnType<
            AlertRuleRepositoryShape['listAlertSilences']
        > {
            return storage(this.database, () =>
                this.database.db
                    .select()
                    .from(alertSilences)
                    .orderBy(desc(alertSilences.startsAt))
            )
        }

        findAlertSilence(
            id: string
        ): ReturnType<AlertRuleRepositoryShape['findAlertSilence']> {
            return Effect.gen({ self: this }, function* () {
                const [row] = yield* storage(this.database, (db) =>
                    db
                        .select()
                        .from(alertSilences)
                        .where(eq(alertSilences.id, id))
                        .limit(1)
                )
                return row ?? null
            })
        }

        createAlertSilence(
            input: AlertSilenceWrite
        ): ReturnType<AlertRuleRepositoryShape['createAlertSilence']> {
            return Effect.gen({ self: this }, function* () {
                const [row] = yield* storage(this.database, (db) =>
                    db
                        .insert(alertSilences)
                        .values({
                            name: input.name,
                            scope: input.scope,
                            projectId: input.projectId,
                            serviceId: input.serviceId,
                            ruleId: input.ruleId,
                            labelKey: input.labelKey,
                            labelValue: input.labelValue,
                            startsAt: input.startsAt,
                            endsAt: input.endsAt,
                            reason: input.reason,
                            createdBy: input.createdBy,
                        })
                        .returning()
                )
                if (row === undefined)
                    return yield* new StorageFailure({
                        cause: new Error(
                            'alert silence insert returned no row'
                        ),
                    })
                return row
            })
        }

        updateAlertSilence(
            id: string,
            patch: AlertSilencePatch
        ): ReturnType<AlertRuleRepositoryShape['updateAlertSilence']> {
            return Effect.gen({ self: this }, function* () {
                const values: Record<string, unknown> = {
                    updatedAt: new Date(),
                }
                if (patch.name !== undefined) values.name = patch.name
                if (patch.scope !== undefined) values.scope = patch.scope
                if (patch.projectId !== undefined)
                    values.projectId = patch.projectId
                if (patch.serviceId !== undefined)
                    values.serviceId = patch.serviceId
                if (patch.ruleId !== undefined) values.ruleId = patch.ruleId
                if (patch.labelKey !== undefined)
                    values.labelKey = patch.labelKey
                if (patch.labelValue !== undefined)
                    values.labelValue = patch.labelValue
                if (patch.startsAt !== undefined)
                    values.startsAt = patch.startsAt
                if (patch.endsAt !== undefined) values.endsAt = patch.endsAt
                if (patch.reason !== undefined) values.reason = patch.reason

                const [row] = yield* storage(this.database, (db) =>
                    db
                        .update(alertSilences)
                        .set(values)
                        .where(eq(alertSilences.id, id))
                        .returning()
                )
                return row ?? null
            })
        }

        deleteAlertSilence(
            id: string
        ): ReturnType<AlertRuleRepositoryShape['deleteAlertSilence']> {
            return Effect.gen({ self: this }, function* () {
                const rows = yield* storage(this.database, (db) =>
                    db
                        .delete(alertSilences)
                        .where(eq(alertSilences.id, id))
                        .returning({ id: alertSilences.id })
                )
                return rows.length > 0
            })
        }

        listAlertRuleStates(): ReturnType<
            AlertRuleRepositoryShape['listAlertRuleStates']
        > {
            return storage(this.database, () =>
                this.database.db.select().from(alertRuleStates)
            )
        }

        reconcileAlertRuleStates(
            input: Parameters<
                AlertRuleRepositoryShape['reconcileAlertRuleStates']
            >[0]
        ): ReturnType<AlertRuleRepositoryShape['reconcileAlertRuleStates']> {
            return Effect.gen({ self: this }, function* () {
                if (input.ruleIds.length > 0) {
                    for (const ruleId of input.ruleIds) {
                        const activeKeys = input.active
                            .filter((entry) => entry.ruleId === ruleId)
                            .map((entry) => entry.subjectKey)
                        yield* storage(this.database, (db) =>
                            db
                                .delete(alertRuleStates)
                                .where(
                                    activeKeys.length === 0
                                        ? eq(alertRuleStates.ruleId, ruleId)
                                        : and(
                                              eq(
                                                  alertRuleStates.ruleId,
                                                  ruleId
                                              ),
                                              notInArray(
                                                  alertRuleStates.subjectKey,
                                                  activeKeys
                                              )
                                          )
                                )
                        )
                    }
                }

                for (const entry of input.active) {
                    yield* storage(this.database, (db) =>
                        db
                            .insert(alertRuleStates)
                            .values({
                                ruleId: entry.ruleId,
                                subjectKey: entry.subjectKey,
                                conditionSince: entry.conditionSince,
                                lastValue: entry.lastValue,
                                lastSeenAt: input.at,
                            })
                            .onConflictDoUpdate({
                                target: [
                                    alertRuleStates.ruleId,
                                    alertRuleStates.subjectKey,
                                ],
                                set: {
                                    lastSeenAt: input.at,
                                    lastValue: entry.lastValue,
                                    updatedAt: input.at,
                                },
                            })
                    )
                }
            })
        }

        markAlertRuleNotified(
            ruleId: string,
            subjectKey: string,
            at: Date
        ): ReturnType<AlertRuleRepositoryShape['markAlertRuleNotified']> {
            return Effect.gen({ self: this }, function* () {
                yield* storage(this.database, (db) =>
                    db
                        .update(alertRuleStates)
                        .set({ lastNotifiedAt: at, updatedAt: at })
                        .where(
                            and(
                                eq(alertRuleStates.ruleId, ruleId),
                                eq(alertRuleStates.subjectKey, subjectKey)
                            )
                        )
                )
            })
        }

        matchEventRules(
            signal: AlertSignal
        ): ReturnType<AlertRuleRepositoryShape['matchEventRules']> {
            return Effect.gen({ self: this }, function* () {
                if (signal.kind !== 'event') return []
                const rows = yield* storage(this.database, (db) =>
                    db
                        .select()
                        .from(alertRules)
                        .where(
                            and(
                                eq(alertRules.enabled, true),
                                eq(alertRules.conditionKind, 'event'),
                                eq(alertRules.eventType, signal.name)
                            )
                        )
                )
                const matches = evaluateAlertRules({
                    rules: rows.map(alertRuleDefinitionOfRow),
                    signals: [signal],
                    states: [],
                    at: new Date(signal.occurredAt),
                })
                const chosen = selectAlertRule(matches)
                return chosen === null ? [] : [chosen]
            })
        }

        evaluateSilences(
            input: Parameters<AlertRuleRepositoryShape['evaluateSilences']>[0]
        ): ReturnType<AlertRuleRepositoryShape['evaluateSilences']> {
            return Effect.gen({ self: this }, function* () {
                // The window is filtered in SQL so an old silence does not make a
                // growing read; the pure matcher still decides scope.
                const rows = yield* storage(this.database, (db) =>
                    db
                        .select()
                        .from(alertSilences)
                        .where(
                            and(
                                lte(alertSilences.startsAt, input.at),
                                gt(alertSilences.endsAt, input.at)
                            )
                        )
                )
                return evaluateAlertSilences(
                    rows.map(alertSilenceDefinitionOfRow),
                    {
                        ruleId: input.ruleId,
                        projectId: input.projectId,
                        serviceId: input.serviceId,
                        labels: input.labels,
                        at: input.at,
                    }
                )
            })
        }

        listOpenIncidentsByResourcePrefix(
            prefix: string
        ): ReturnType<
            AlertRuleRepositoryShape['listOpenIncidentsByResourcePrefix']
        > {
            return Effect.gen({ self: this }, function* () {
                const rows = yield* storage(this.database, (db) =>
                    db
                        .select({
                            id: notificationIncidents.id,
                            channelId: notificationIncidents.channelId,
                            resourceKey: notificationIncidents.resourceKey,
                        })
                        .from(notificationIncidents)
                        .where(
                            and(
                                eq(notificationIncidents.state, 'open'),
                                like(
                                    notificationIncidents.resourceKey,
                                    `${prefix}%`
                                )
                            )
                        )
                )
                return rows
            })
        }

        resolveIncident(
            incidentId: string
        ): ReturnType<AlertRuleRepositoryShape['resolveIncident']> {
            return Effect.gen({ self: this }, function* () {
                yield* storage(this.database, (db) =>
                    db
                        .update(notificationIncidents)
                        .set({ state: 'resolved', updatedAt: new Date() })
                        .where(eq(notificationIncidents.id, incidentId))
                )
            })
        }
    }
}
