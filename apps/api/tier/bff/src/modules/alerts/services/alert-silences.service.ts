import { Context, Effect } from 'effect'

import type {
    AlertSilence,
    AlertSilenceCreate,
    AlertSilenceUpdate,
} from '@deployer/bff-contracts/modules/alerts'
import type {
    DatabasePort,
    StorageFailure,
} from '@deployer/shared/core/modules/database/storage'
import {
    AlertRuleRepository,
    alertSilenceProblems,
} from '@deployer/shared/core/modules/notifications/index'
import type {
    AlertSilenceDefinition,
    AlertSilenceRow,
    AlertSilenceWrite,
} from '@deployer/shared/core/modules/notifications/index'

import { PlatformAuditRepository } from '../../platform-audit/repositories/platform-audit.repository'
import { requestAuditMetadata } from '../../platform-audit/services/platform-audit.metadata'
import { PlatformAuditService } from '../../platform-audit/services/platform-audit.service'
import {
    AlertSilenceNotFoundError,
    AlertRuleInvalidError,
} from '../alerts.errors'
import { toAlertSilenceView } from '../alerts.model'

import type { NotificationSettingsActor } from '../../notifications/services/notification-settings.service'

export type AlertSilencesServiceShape = {
    readonly create: (
        actor: NotificationSettingsActor,
        input: AlertSilenceCreate
    ) => Effect.Effect<
        AlertSilence,
        StorageFailure | AlertRuleInvalidError,
        | AlertRuleRepository
        | PlatformAuditService
        | PlatformAuditRepository
        | DatabasePort
    >
    readonly update: (
        actor: NotificationSettingsActor,
        id: string,
        input: AlertSilenceUpdate
    ) => Effect.Effect<
        AlertSilence,
        StorageFailure | AlertRuleInvalidError | AlertSilenceNotFoundError,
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
        StorageFailure | AlertSilenceNotFoundError,
        | AlertRuleRepository
        | PlatformAuditService
        | PlatformAuditRepository
        | DatabasePort
    >
}

const invalid = (reason: string) => new AlertRuleInvalidError({ reason })

const asDate = (value: string): Date => new Date(value)

function definitionOf(
    write: AlertSilenceWrite,
    id = 'pending'
): AlertSilenceDefinition {
    return {
        id,
        name: write.name,
        scope: write.scope,
        projectId: write.projectId,
        serviceId: write.serviceId,
        ruleId: write.ruleId,
        labelKey: write.labelKey,
        labelValue: write.labelValue,
        startsAt: write.startsAt,
        endsAt: write.endsAt,
        reason: write.reason,
        createdBy: write.createdBy,
    }
}

function writeOf(
    input: AlertSilenceCreate,
    createdBy: string | null
): AlertSilenceWrite {
    return {
        name: input.name,
        scope: input.scope,
        projectId: input.projectId,
        serviceId: input.serviceId,
        ruleId: input.ruleId,
        labelKey: input.labelKey,
        labelValue: input.labelValue,
        startsAt: asDate(input.startsAt),
        endsAt: asDate(input.endsAt),
        reason: input.reason,
        createdBy,
    }
}

/**
 * Merge a partial update onto the stored row.
 *
 * Scope ids follow the same rule as maintenance windows: changing the scope
 * clears the ids the old scope owned, so a service silence edited into a rule
 * silence cannot keep matching two different things.
 */
function mergeWrite(
    existing: AlertSilenceRow,
    input: AlertSilenceUpdate
): AlertSilenceWrite {
    const scope = input.scope ?? existing.scope
    return {
        name: input.name ?? existing.name,
        scope,
        projectId:
            scope === 'project'
                ? input.projectId === undefined
                    ? existing.projectId
                    : input.projectId
                : null,
        serviceId:
            scope === 'service'
                ? input.serviceId === undefined
                    ? existing.serviceId
                    : input.serviceId
                : null,
        ruleId:
            scope === 'rule'
                ? input.ruleId === undefined
                    ? existing.ruleId
                    : input.ruleId
                : null,
        labelKey:
            scope === 'label'
                ? input.labelKey === undefined
                    ? existing.labelKey
                    : input.labelKey
                : null,
        labelValue:
            scope === 'label'
                ? input.labelValue === undefined
                    ? existing.labelValue
                    : input.labelValue
                : null,
        startsAt:
            input.startsAt === undefined
                ? existing.startsAt
                : asDate(input.startsAt),
        endsAt:
            input.endsAt === undefined ? existing.endsAt : asDate(input.endsAt),
        reason: input.reason ?? existing.reason,
        createdBy: existing.createdBy,
    }
}

/**
 * Ad-hoc silences — Alerts → Silences.
 *
 * A silence is deliberately not a maintenance window: it is the short, explicit
 * "we are on it" exception, always bounded and always carrying a reason. The
 * dispatcher evaluates the same rows before delivery, so saving one takes effect
 * on the next event with no restart and no second implementation.
 */
export class AlertSilencesService extends Context.Service<
    AlertSilencesService,
    AlertSilencesServiceShape
>()('bff/AlertSilencesService') {
    static readonly live = class AlertSilencesServiceImpl implements AlertSilencesServiceShape {
        create(
            actor: NotificationSettingsActor,
            input: AlertSilenceCreate
        ): ReturnType<AlertSilencesServiceShape['create']> {
            return Effect.gen(function* () {
                const repository = yield* AlertRuleRepository
                const audit = yield* PlatformAuditService
                const write = writeOf(input, actor.label)
                const problems = alertSilenceProblems(definitionOf(write))
                if (problems.length > 0)
                    return yield* Effect.fail(
                        invalid(problems[0] ?? 'invalid alert silence')
                    )

                const row = yield* repository.createAlertSilence(write)
                yield* audit.recordQuietly({
                    actorUserId: actor.userId,
                    actorLabel: actor.label,
                    action: 'alert.silence.created',
                    resourceType: 'alert_silence',
                    resourceId: row.id,
                    projectId: row.projectId,
                    serviceId: row.serviceId,
                    summary: `Created alert silence '${row.name}' (${row.scope})`,
                    metadata: requestAuditMetadata(
                        'POST',
                        '/alerts/silences',
                        200,
                        ['name', 'scope', 'reason']
                    ),
                })
                return toAlertSilenceView(row, new Date())
            })
        }

        update(
            actor: NotificationSettingsActor,
            id: string,
            input: AlertSilenceUpdate
        ): ReturnType<AlertSilencesServiceShape['update']> {
            return Effect.gen(function* () {
                const repository = yield* AlertRuleRepository
                const audit = yield* PlatformAuditService
                const existing = yield* repository.findAlertSilence(id)
                if (existing === null)
                    return yield* new AlertSilenceNotFoundError({ id })

                const merged = mergeWrite(existing, input)
                const problems = alertSilenceProblems(definitionOf(merged, id))
                if (problems.length > 0)
                    return yield* Effect.fail(
                        invalid(problems[0] ?? 'invalid alert silence')
                    )

                const row = yield* repository.updateAlertSilence(id, merged)
                if (row === null)
                    return yield* new AlertSilenceNotFoundError({ id })

                yield* audit.recordQuietly({
                    actorUserId: actor.userId,
                    actorLabel: actor.label,
                    action: 'alert.silence.updated',
                    resourceType: 'alert_silence',
                    resourceId: row.id,
                    projectId: row.projectId,
                    serviceId: row.serviceId,
                    summary: `Updated alert silence '${row.name}'`,
                    metadata: requestAuditMetadata(
                        'PATCH',
                        `/alerts/silences/${id}`,
                        200,
                        Object.keys(input)
                    ),
                })
                return toAlertSilenceView(row, new Date())
            })
        }

        remove(
            actor: NotificationSettingsActor,
            id: string
        ): ReturnType<AlertSilencesServiceShape['remove']> {
            return Effect.gen(function* () {
                const repository = yield* AlertRuleRepository
                const audit = yield* PlatformAuditService
                const existing = yield* repository.findAlertSilence(id)
                if (existing === null)
                    return yield* new AlertSilenceNotFoundError({ id })
                const deleted = yield* repository.deleteAlertSilence(id)
                if (!deleted)
                    return yield* new AlertSilenceNotFoundError({ id })

                yield* audit.recordQuietly({
                    actorUserId: actor.userId,
                    actorLabel: actor.label,
                    action: 'alert.silence.deleted',
                    resourceType: 'alert_silence',
                    resourceId: id,
                    projectId: existing.projectId,
                    serviceId: existing.serviceId,
                    summary: `Deleted alert silence '${existing.name}'`,
                    metadata: requestAuditMetadata(
                        'DELETE',
                        `/alerts/silences/${id}`,
                        200,
                        ['name']
                    ),
                })
                return { deleted: true as const }
            })
        }
    }
}
