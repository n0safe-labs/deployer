import type {
    AlertRuleDefinition,
    AlertRuleState,
    AlertSilenceDefinition,
} from '@deployer/shared/core/modules/notifications/alert-rules/alert-rules'
import type { MaintenanceWindowDefinition } from '@deployer/shared/core/modules/notifications/maintenance-rules/maintenance-rules'
import type { NotificationPreferenceSettings } from '@deployer/shared/core/modules/notifications/preference-rules/preference-rules'

import type {
    AlertRuleRow,
    AlertRuleStateRow,
    AlertSilenceRow,
} from '../../alerts/remote/types'
import type { MaintenanceWindowRow, NotificationPreferenceRow } from './types'

/** Map a stored preference row to the planner's immutable shape. */
export function toPreferenceSettings(
    row: NotificationPreferenceRow
): NotificationPreferenceSettings {
    return {
        enabled: row.enabled,
        emailEnabled: row.emailEnabled,
        eventTypes: row.eventTypes,
        minSeverity: row.minSeverity ?? null,
        quietHoursEnabled: row.quietHoursEnabled,
        quietHoursStart: row.quietHoursStart,
        quietHoursEnd: row.quietHoursEnd,
        quietHoursTimezone: row.quietHoursTimezone,
        quietHoursAllowCritical: row.quietHoursAllowCritical,
        digestCadence: row.digestCadence,
        digestHour: row.digestHour,
    }
}

/** Map a stored maintenance window to the pure rule shape. */
export function toMaintenanceWindowDefinition(
    row: MaintenanceWindowRow
): MaintenanceWindowDefinition {
    return {
        id: row.id,
        name: row.name,
        scope: row.scope,
        projectId: row.projectId,
        serviceId: row.serviceId,
        nodeId: row.nodeId,
        scheduleKind: row.scheduleKind,
        startsAt: row.startsAt,
        endsAt: row.endsAt,
        days: row.days,
        from: row.fromTime,
        to: row.toTime,
        timezone: row.timezone,
        suppressNotifications: row.suppressNotifications,
        deploymentAction: row.deploymentAction,
        enabled: row.enabled,
    }
}

/** Map a stored alert-rule row to the immutable shape the rules read. */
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
        routing: {
            channelIds: [...row.routing.channelIds],
            allChannels: row.routing.allChannels,
        },
        labels: { ...row.labels },
        cooldownSeconds: row.cooldownSeconds,
        enabled: row.enabled,
        createdBy: row.createdBy,
    }
}

/** Map a stored alert-silence row to the immutable shape the rules read. */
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

/** Map a stored alert-rule state row to the engine's state shape. */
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
