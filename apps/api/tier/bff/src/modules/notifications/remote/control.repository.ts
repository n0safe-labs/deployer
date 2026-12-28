import { Context, Effect } from 'effect'

import type { StorageFailure } from '@deployer/shared/core/modules/database/storage-failure'

import { callIdentityNotifications } from './identity-notifications.client'
import { asDate, asNullableDate } from './mapping'

import type {
    MaintenanceWindowPatch,
    MaintenanceWindowRow,
    MaintenanceWindowWrite,
    NotificationPreferencePatch,
    NotificationPreferenceRow,
} from './types'

export type NotificationControlRepositoryShape = {
    readonly getPreferences: (
        userId: string
    ) => Effect.Effect<NotificationPreferenceRow | null, StorageFailure>
    /** The address personal email is delivered to. */
    readonly findUserEmail: (
        userId: string
    ) => Effect.Effect<string | null, StorageFailure>
    readonly upsertPreferences: (
        userId: string,
        patch: NotificationPreferencePatch,
        at?: Date
    ) => Effect.Effect<NotificationPreferenceRow, StorageFailure>
    readonly listMaintenanceWindows: () => Effect.Effect<
        MaintenanceWindowRow[],
        StorageFailure
    >
    readonly findMaintenanceWindow: (
        id: string
    ) => Effect.Effect<MaintenanceWindowRow | null, StorageFailure>
    readonly createMaintenanceWindow: (
        input: MaintenanceWindowWrite
    ) => Effect.Effect<MaintenanceWindowRow, StorageFailure>
    readonly updateMaintenanceWindow: (
        id: string,
        patch: MaintenanceWindowPatch,
        at?: Date
    ) => Effect.Effect<MaintenanceWindowRow | null, StorageFailure>
    readonly deleteMaintenanceWindow: (
        id: string
    ) => Effect.Effect<boolean, StorageFailure>
}

const toPreferenceRow = (row: {
    id: string
    userId: string
    enabled: boolean
    emailEnabled: boolean
    eventTypes: string[]
    minSeverity: 'critical' | 'warning' | 'info' | null
    quietHoursEnabled: boolean
    quietHoursStart: string
    quietHoursEnd: string
    quietHoursTimezone: string
    quietHoursAllowCritical: boolean
    digestCadence: 'immediate' | 'hourly' | 'daily'
    digestHour: number
    createdAt: Date | string
    updatedAt: Date | string
}): NotificationPreferenceRow => ({
    ...row,
    createdAt: asDate(row.createdAt),
    updatedAt: asDate(row.updatedAt),
})

const toMaintenanceRow = (row: {
    id: string
    name: string
    scope: MaintenanceWindowRow['scope']
    projectId: string | null
    serviceId: string | null
    nodeId: string | null
    scheduleKind: MaintenanceWindowRow['scheduleKind']
    startsAt: Date | string | null
    endsAt: Date | string | null
    days: number[]
    fromTime: string
    toTime: string
    timezone: string
    suppressNotifications: boolean
    deploymentAction: MaintenanceWindowRow['deploymentAction']
    enabled: boolean
    reason: string | null
    createdBy: string | null
    createdAt: Date | string
    updatedAt: Date | string
}): MaintenanceWindowRow => ({
    ...row,
    startsAt: asNullableDate(row.startsAt),
    endsAt: asNullableDate(row.endsAt),
    createdAt: asDate(row.createdAt),
    updatedAt: asDate(row.updatedAt),
})

const maintenanceWriteOf = (input: MaintenanceWindowWrite) => ({
    name: input.name,
    scope: input.scope,
    projectId: input.projectId,
    serviceId: input.serviceId,
    nodeId: input.nodeId,
    scheduleKind: input.scheduleKind,
    startsAt: input.startsAt,
    endsAt: input.endsAt,
    days: [...input.days],
    from: input.from,
    to: input.to,
    timezone: input.timezone,
    suppressNotifications: input.suppressNotifications,
    deploymentAction: input.deploymentAction,
    enabled: input.enabled,
    reason: input.reason,
    createdBy: input.createdBy,
})

const maintenancePatchOf = (patch: MaintenanceWindowPatch) => ({
    ...(patch.name === undefined ? {} : { name: patch.name }),
    ...(patch.scope === undefined ? {} : { scope: patch.scope }),
    ...(patch.projectId === undefined ? {} : { projectId: patch.projectId }),
    ...(patch.serviceId === undefined ? {} : { serviceId: patch.serviceId }),
    ...(patch.nodeId === undefined ? {} : { nodeId: patch.nodeId }),
    ...(patch.scheduleKind === undefined
        ? {}
        : { scheduleKind: patch.scheduleKind }),
    ...(patch.startsAt === undefined ? {} : { startsAt: patch.startsAt }),
    ...(patch.endsAt === undefined ? {} : { endsAt: patch.endsAt }),
    ...(patch.days === undefined ? {} : { days: [...patch.days] }),
    ...(patch.from === undefined ? {} : { from: patch.from }),
    ...(patch.to === undefined ? {} : { to: patch.to }),
    ...(patch.timezone === undefined ? {} : { timezone: patch.timezone }),
    ...(patch.suppressNotifications === undefined
        ? {}
        : { suppressNotifications: patch.suppressNotifications }),
    ...(patch.deploymentAction === undefined
        ? {}
        : { deploymentAction: patch.deploymentAction }),
    ...(patch.enabled === undefined ? {} : { enabled: patch.enabled }),
    ...(patch.reason === undefined ? {} : { reason: patch.reason }),
    ...(patch.createdBy === undefined ? {} : { createdBy: patch.createdBy }),
})

/**
 * Identity-owned notification preferences and maintenance windows, reached
 * through identity's peer-only internal contract with a signed system claim.
 */
export class NotificationControlRepository extends Context.Service<
    NotificationControlRepository,
    NotificationControlRepositoryShape
>()('bff/NotificationControlRepository') {
    static readonly live = class NotificationControlRepositoryImpl implements NotificationControlRepositoryShape {
        getPreferences(
            userId: string
        ): ReturnType<NotificationControlRepositoryShape['getPreferences']> {
            return callIdentityNotifications((client) =>
                client.getPreferences({ userId }).pipe(
                    Effect.map((row) =>
                        row === null ? null : toPreferenceRow(row)
                    )
                )
            )
        }

        findUserEmail(
            userId: string
        ): ReturnType<NotificationControlRepositoryShape['findUserEmail']> {
            return callIdentityNotifications((client) =>
                client.findUserEmail({ userId })
            )
        }

        upsertPreferences(
            userId: string,
            patch: NotificationPreferencePatch,
            at?: Date
        ): ReturnType<NotificationControlRepositoryShape['upsertPreferences']> {
            return callIdentityNotifications((client) =>
                Effect.gen(function* () {
                    const row = yield* client.upsertPreferences({
                        userId,
                        patch: {
                            ...(patch.enabled === undefined
                                ? {}
                                : { enabled: patch.enabled }),
                            ...(patch.emailEnabled === undefined
                                ? {}
                                : { emailEnabled: patch.emailEnabled }),
                            ...(patch.eventTypes === undefined
                                ? {}
                                : { eventTypes: [...patch.eventTypes] }),
                            ...(patch.minSeverity === undefined
                                ? {}
                                : { minSeverity: patch.minSeverity }),
                            ...(patch.quietHoursEnabled === undefined
                                ? {}
                                : {
                                      quietHoursEnabled:
                                          patch.quietHoursEnabled,
                                  }),
                            ...(patch.quietHoursStart === undefined
                                ? {}
                                : { quietHoursStart: patch.quietHoursStart }),
                            ...(patch.quietHoursEnd === undefined
                                ? {}
                                : { quietHoursEnd: patch.quietHoursEnd }),
                            ...(patch.quietHoursTimezone === undefined
                                ? {}
                                : {
                                      quietHoursTimezone:
                                          patch.quietHoursTimezone,
                                  }),
                            ...(patch.quietHoursAllowCritical === undefined
                                ? {}
                                : {
                                      quietHoursAllowCritical:
                                          patch.quietHoursAllowCritical,
                                  }),
                            ...(patch.digestCadence === undefined
                                ? {}
                                : { digestCadence: patch.digestCadence }),
                            ...(patch.digestHour === undefined
                                ? {}
                                : { digestHour: patch.digestHour }),
                        },
                        ...(at === undefined ? {} : { at }),
                    })
                    return toPreferenceRow(row)
                })
            )
        }

        listMaintenanceWindows(): ReturnType<
            NotificationControlRepositoryShape['listMaintenanceWindows']
        > {
            return callIdentityNotifications((client) =>
                client
                    .listMaintenanceWindows({})
                    .pipe(Effect.map((rows) => rows.map(toMaintenanceRow)))
            )
        }

        findMaintenanceWindow(
            id: string
        ): ReturnType<
            NotificationControlRepositoryShape['findMaintenanceWindow']
        > {
            return callIdentityNotifications((client) =>
                client.findMaintenanceWindow({ id }).pipe(
                    Effect.map((row) =>
                        row === null ? null : toMaintenanceRow(row)
                    )
                )
            )
        }

        createMaintenanceWindow(
            input: MaintenanceWindowWrite
        ): ReturnType<
            NotificationControlRepositoryShape['createMaintenanceWindow']
        > {
            return callIdentityNotifications((client) =>
                client
                    .createMaintenanceWindow(maintenanceWriteOf(input))
                    .pipe(Effect.map(toMaintenanceRow))
            )
        }

        updateMaintenanceWindow(
            id: string,
            patch: MaintenanceWindowPatch,
            at?: Date
        ): ReturnType<
            NotificationControlRepositoryShape['updateMaintenanceWindow']
        > {
            return callIdentityNotifications((client) =>
                client
                    .updateMaintenanceWindow({
                        id,
                        patch: maintenancePatchOf(patch),
                        ...(at === undefined ? {} : { at }),
                    })
                    .pipe(
                        Effect.map((row) =>
                            row === null ? null : toMaintenanceRow(row)
                        )
                    )
            )
        }

        deleteMaintenanceWindow(
            id: string
        ): ReturnType<
            NotificationControlRepositoryShape['deleteMaintenanceWindow']
        > {
            return callIdentityNotifications((client) =>
                client.deleteMaintenanceWindow({ id })
            )
        }
    }
}
