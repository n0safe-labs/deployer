import { Context, Effect } from 'effect'

import type { StorageFailure } from '@deployer/shared/core/modules/database/storage-failure'

import { callIdentityNotifications } from '../../notifications/remote/identity-notifications.client'
import { asDate } from '../../notifications/remote/mapping'

import type {
    AlertRuleObservation,
    AlertRulePatch,
    AlertRuleRow,
    AlertRuleStateRow,
    AlertRuleWrite,
    AlertSilencePatch,
    AlertSilenceRow,
    AlertSilenceWrite,
} from './types'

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

const toRuleRow = (row: {
    id: string
    name: string
    description: string | null
    scope: AlertRuleRow['scope']
    projectId: string | null
    serviceId: string | null
    environmentId: string | null
    conditionKind: AlertRuleRow['conditionKind']
    eventType: string | null
    metric: string | null
    comparator: AlertRuleRow['comparator']
    threshold: number | null
    durationSeconds: number
    severity: AlertRuleRow['severity']
    routing: AlertRuleRow['routing']
    labels: Record<string, string>
    cooldownSeconds: number
    enabled: boolean
    createdBy: string | null
    createdAt: Date | string
    updatedAt: Date | string
}): AlertRuleRow => ({
    ...row,
    routing: {
        channelIds: [...row.routing.channelIds],
        allChannels: row.routing.allChannels,
    },
    labels: { ...row.labels },
    createdAt: asDate(row.createdAt),
    updatedAt: asDate(row.updatedAt),
})

const ruleWriteOf = (input: AlertRuleWrite) => ({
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
    routing: {
        channelIds: [...input.routing.channelIds],
        allChannels: input.routing.allChannels,
    },
    labels: { ...input.labels },
    cooldownSeconds: input.cooldownSeconds,
    enabled: input.enabled,
    createdBy: input.createdBy,
})

const rulePatchOf = (patch: AlertRulePatch) => ({
    ...(patch.name === undefined ? {} : { name: patch.name }),
    ...(patch.description === undefined
        ? {}
        : { description: patch.description }),
    ...(patch.scope === undefined ? {} : { scope: patch.scope }),
    ...(patch.projectId === undefined ? {} : { projectId: patch.projectId }),
    ...(patch.serviceId === undefined ? {} : { serviceId: patch.serviceId }),
    ...(patch.environmentId === undefined
        ? {}
        : { environmentId: patch.environmentId }),
    ...(patch.conditionKind === undefined
        ? {}
        : { conditionKind: patch.conditionKind }),
    ...(patch.eventType === undefined ? {} : { eventType: patch.eventType }),
    ...(patch.metric === undefined ? {} : { metric: patch.metric }),
    ...(patch.comparator === undefined
        ? {}
        : { comparator: patch.comparator }),
    ...(patch.threshold === undefined ? {} : { threshold: patch.threshold }),
    ...(patch.durationSeconds === undefined
        ? {}
        : { durationSeconds: patch.durationSeconds }),
    ...(patch.severity === undefined ? {} : { severity: patch.severity }),
    ...(patch.routing === undefined
        ? {}
        : {
              routing: {
                  channelIds: [...patch.routing.channelIds],
                  allChannels: patch.routing.allChannels,
              },
          }),
    ...(patch.labels === undefined ? {} : { labels: { ...patch.labels } }),
    ...(patch.cooldownSeconds === undefined
        ? {}
        : { cooldownSeconds: patch.cooldownSeconds }),
    ...(patch.enabled === undefined ? {} : { enabled: patch.enabled }),
    ...(patch.createdBy === undefined ? {} : { createdBy: patch.createdBy }),
})

const toSilenceRow = (row: {
    id: string
    name: string
    scope: AlertSilenceRow['scope']
    projectId: string | null
    serviceId: string | null
    ruleId: string | null
    labelKey: string | null
    labelValue: string | null
    startsAt: Date | string
    endsAt: Date | string
    reason: string
    createdBy: string | null
    createdAt: Date | string
    updatedAt: Date | string
}): AlertSilenceRow => ({
    ...row,
    startsAt: asDate(row.startsAt),
    endsAt: asDate(row.endsAt),
    createdAt: asDate(row.createdAt),
    updatedAt: asDate(row.updatedAt),
})

const silenceWriteOf = (input: AlertSilenceWrite) => ({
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

const silencePatchOf = (patch: AlertSilencePatch) => ({
    ...(patch.name === undefined ? {} : { name: patch.name }),
    ...(patch.scope === undefined ? {} : { scope: patch.scope }),
    ...(patch.projectId === undefined ? {} : { projectId: patch.projectId }),
    ...(patch.serviceId === undefined ? {} : { serviceId: patch.serviceId }),
    ...(patch.ruleId === undefined ? {} : { ruleId: patch.ruleId }),
    ...(patch.labelKey === undefined ? {} : { labelKey: patch.labelKey }),
    ...(patch.labelValue === undefined
        ? {}
        : { labelValue: patch.labelValue }),
    ...(patch.startsAt === undefined ? {} : { startsAt: patch.startsAt }),
    ...(patch.endsAt === undefined ? {} : { endsAt: patch.endsAt }),
    ...(patch.reason === undefined ? {} : { reason: patch.reason }),
    ...(patch.createdBy === undefined ? {} : { createdBy: patch.createdBy }),
})

/**
 * Identity-owned alert rules, silences, rule states and open-incident anchors,
 * reached through identity's peer-only internal contract.
 */
export class AlertRuleRepository extends Context.Service<
    AlertRuleRepository,
    AlertRuleRepositoryShape
>()('bff/AlertRuleRepository') {
    static readonly live = class AlertRuleRepositoryImpl implements AlertRuleRepositoryShape {
        listAlertRules(): ReturnType<
            AlertRuleRepositoryShape['listAlertRules']
        > {
            return callIdentityNotifications((client) =>
                client
                    .listAlertRules({})
                    .pipe(Effect.map((rows) => rows.map(toRuleRow)))
            )
        }

        findAlertRule(
            id: string
        ): ReturnType<AlertRuleRepositoryShape['findAlertRule']> {
            return callIdentityNotifications((client) =>
                client
                    .findAlertRule({ id })
                    .pipe(
                        Effect.map((row) =>
                            row === null ? null : toRuleRow(row)
                        )
                    )
            )
        }

        createAlertRule(
            input: AlertRuleWrite
        ): ReturnType<AlertRuleRepositoryShape['createAlertRule']> {
            return callIdentityNotifications((client) =>
                client
                    .createAlertRule(ruleWriteOf(input))
                    .pipe(Effect.map(toRuleRow))
            )
        }

        updateAlertRule(
            id: string,
            patch: AlertRulePatch
        ): ReturnType<AlertRuleRepositoryShape['updateAlertRule']> {
            return callIdentityNotifications((client) =>
                client
                    .updateAlertRule({
                        id,
                        patch: rulePatchOf(patch),
                    })
                    .pipe(
                        Effect.map((row) =>
                            row === null ? null : toRuleRow(row)
                        )
                    )
            )
        }

        deleteAlertRule(
            id: string
        ): ReturnType<AlertRuleRepositoryShape['deleteAlertRule']> {
            return callIdentityNotifications((client) =>
                client.deleteAlertRule({ id })
            )
        }

        listAlertSilences(): ReturnType<
            AlertRuleRepositoryShape['listAlertSilences']
        > {
            return callIdentityNotifications((client) =>
                client
                    .listAlertSilences({})
                    .pipe(Effect.map((rows) => rows.map(toSilenceRow)))
            )
        }

        findAlertSilence(
            id: string
        ): ReturnType<AlertRuleRepositoryShape['findAlertSilence']> {
            return callIdentityNotifications((client) =>
                client
                    .findAlertSilence({ id })
                    .pipe(
                        Effect.map((row) =>
                            row === null ? null : toSilenceRow(row)
                        )
                    )
            )
        }

        createAlertSilence(
            input: AlertSilenceWrite
        ): ReturnType<AlertRuleRepositoryShape['createAlertSilence']> {
            return callIdentityNotifications((client) =>
                client
                    .createAlertSilence(silenceWriteOf(input))
                    .pipe(Effect.map(toSilenceRow))
            )
        }

        updateAlertSilence(
            id: string,
            patch: AlertSilencePatch
        ): ReturnType<AlertRuleRepositoryShape['updateAlertSilence']> {
            return callIdentityNotifications((client) =>
                client
                    .updateAlertSilence({
                        id,
                        patch: silencePatchOf(patch),
                    })
                    .pipe(
                        Effect.map((row) =>
                            row === null ? null : toSilenceRow(row)
                        )
                    )
            )
        }

        deleteAlertSilence(
            id: string
        ): ReturnType<AlertRuleRepositoryShape['deleteAlertSilence']> {
            return callIdentityNotifications((client) =>
                client.deleteAlertSilence({ id })
            )
        }

        listAlertRuleStates(): ReturnType<
            AlertRuleRepositoryShape['listAlertRuleStates']
        > {
            return callIdentityNotifications((client) =>
                client.listAlertRuleStates({}).pipe(
                    Effect.map((rows) =>
                        rows.map((row) => ({
                            ...row,
                            conditionSince: asDate(row.conditionSince),
                            lastSeenAt: asDate(row.lastSeenAt),
                            lastNotifiedAt:
                                row.lastNotifiedAt === null
                                    ? null
                                    : asDate(row.lastNotifiedAt),
                            updatedAt: asDate(row.updatedAt),
                        }))
                    )
                )
            )
        }

        reconcileAlertRuleStates(
            input: Parameters<
                AlertRuleRepositoryShape['reconcileAlertRuleStates']
            >[0]
        ): ReturnType<AlertRuleRepositoryShape['reconcileAlertRuleStates']> {
            return callIdentityNotifications((client) =>
                client
                    .reconcileAlertRuleStates({
                        at: input.at,
                        ruleIds: [...input.ruleIds],
                        active: input.active.map((entry) => ({
                            ruleId: entry.ruleId,
                            subjectKey: entry.subjectKey,
                            conditionSince: entry.conditionSince,
                            lastValue: entry.lastValue,
                        })),
                    })
                    .pipe(Effect.asVoid)
            )
        }

        listOpenIncidentsByResourcePrefix(
            prefix: string
        ): ReturnType<
            AlertRuleRepositoryShape['listOpenIncidentsByResourcePrefix']
        > {
            return callIdentityNotifications((client) =>
                client.listOpenIncidentsByResourcePrefix({ prefix })
            )
        }

        resolveIncident(
            incidentId: string
        ): ReturnType<AlertRuleRepositoryShape['resolveIncident']> {
            return callIdentityNotifications((client) =>
                client.resolveIncident({ incidentId }).pipe(Effect.asVoid)
            )
        }
    }
}
