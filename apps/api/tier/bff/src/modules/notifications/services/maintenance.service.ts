import { Context, Effect } from 'effect'

import type {
    AlertMaintenanceOverview,
    AlertMaintenanceWindow,
    AlertMaintenanceWindowCreate,
    AlertMaintenanceWindowUpdate,
} from '@deployer/bff-contracts/modules/alerts'
import type { PlatformSecret } from '@deployer/shared/core/modules/auth/orpc/secrets'
import type { StorageFailure } from '@deployer/shared/core/modules/database/storage-failure'
import type { ServiceClients } from '@deployer/shared/server'
import { isMaintenanceWindowActive, maintenanceWindowProblems, nextMaintenanceWindowEnd } from '@deployer/shared/core/modules/notifications/maintenance-rules/maintenance-rules'

import { PlatformAuditRepository } from '../../platform-audit/repositories/platform-audit.repository'
import { requestAuditMetadata } from '../../platform-audit/services/platform-audit.metadata'
import { PlatformAuditService } from '../../platform-audit/services/platform-audit.service'
import {
    MaintenanceWindowNotFoundError,
    NotificationSettingsInvalidError,
} from '../notifications.errors'
import { NotificationControlRepository } from '../remote/control.repository'
import { toMaintenanceWindowDefinition } from '../remote/mappers'

import type { MaintenanceWindowDefinition } from '@deployer/shared/core/modules/notifications/maintenance-rules/maintenance-rules'
import type {
    MaintenanceWindowRow,
    MaintenanceWindowWrite,
} from '../remote/types'
import type { NotificationSettingsActor } from './notification-settings.service'

export type MaintenanceServiceShape = {
    readonly overview: () => Effect.Effect<
        AlertMaintenanceOverview,
        StorageFailure,
        NotificationControlRepository
    >
    readonly create: (
        actor: NotificationSettingsActor,
        input: AlertMaintenanceWindowCreate
    ) => Effect.Effect<
        AlertMaintenanceWindow,
        StorageFailure | NotificationSettingsInvalidError,
        | NotificationControlRepository
        | PlatformAuditService
        | PlatformAuditRepository
        | ServiceClients | PlatformSecret
    >
    readonly update: (
        actor: NotificationSettingsActor,
        id: string,
        input: AlertMaintenanceWindowUpdate
    ) => Effect.Effect<
        AlertMaintenanceWindow,
        | StorageFailure
        | NotificationSettingsInvalidError
        | MaintenanceWindowNotFoundError,
        | NotificationControlRepository
        | PlatformAuditService
        | PlatformAuditRepository
        | ServiceClients | PlatformSecret
    >
    readonly remove: (
        actor: NotificationSettingsActor,
        id: string
    ) => Effect.Effect<
        { readonly deleted: true },
        StorageFailure | MaintenanceWindowNotFoundError,
        | NotificationControlRepository
        | PlatformAuditService
        | PlatformAuditRepository
        | ServiceClients | PlatformSecret
    >
}

const iso = (value: Date | null): string | null =>
    value === null ? null : value.toISOString()

const toView = (
    row: MaintenanceWindowRow,
    at: Date
): AlertMaintenanceWindow => {
    const definition = toMaintenanceWindowDefinition(row)
    const active = isMaintenanceWindowActive(definition, at)
    return {
        id: row.id,
        name: row.name,
        scope: row.scope,
        projectId: row.projectId,
        serviceId: row.serviceId,
        nodeId: row.nodeId,
        scheduleKind: row.scheduleKind,
        startsAt: iso(row.startsAt),
        endsAt: iso(row.endsAt),
        days: [...row.days],
        from: row.fromTime,
        to: row.toTime,
        timezone: row.timezone,
        suppressNotifications: row.suppressNotifications,
        deploymentAction: row.deploymentAction,
        enabled: row.enabled,
        reason: row.reason,
        createdBy: row.createdBy,
        createdAt: row.createdAt.toISOString(),
        updatedAt: row.updatedAt.toISOString(),
        active,
        until: active ? nextMaintenanceWindowEnd(definition, at) : null,
    }
}

const definitionOfWrite = (
    write: MaintenanceWindowWrite
): MaintenanceWindowDefinition => ({
    id: 'pending',
    name: write.name,
    scope: write.scope,
    projectId: write.projectId,
    serviceId: write.serviceId,
    nodeId: write.nodeId,
    scheduleKind: write.scheduleKind,
    startsAt: write.startsAt,
    endsAt: write.endsAt,
    days: write.days,
    from: write.from,
    to: write.to,
    timezone: write.timezone,
    suppressNotifications: write.suppressNotifications,
    deploymentAction: write.deploymentAction,
    enabled: write.enabled,
})

function invalid(reason: string): NotificationSettingsInvalidError {
    return new NotificationSettingsInvalidError({ reason })
}

/**
 * Maintenance windows — Alerts → Maintenance.
 *
 * The screen and the dispatcher read the same pure rules: `active` and `until` here
 * are the exact answer `evaluateMaintenance` gives the dispatcher, so a row cannot
 * look active on screen while the pager keeps ringing.
 */
export class MaintenanceService extends Context.Service<
    MaintenanceService,
    MaintenanceServiceShape
>()('bff/MaintenanceService') {
    static readonly live = class MaintenanceServiceImpl implements MaintenanceServiceShape {
        overview(): ReturnType<MaintenanceServiceShape['overview']> {
            return Effect.gen(function* () {
                const repository = yield* NotificationControlRepository
                const rows = yield* repository.listMaintenanceWindows()
                const at = new Date()
                const windows = rows.map((row) => toView(row, at))
                return {
                    windows,
                    activeCount: windows.filter((row) => row.active).length,
                    suppressingCount: windows.filter(
                        (row) => row.active && row.suppressNotifications
                    ).length,
                    deploymentHoldingCount: windows.filter(
                        (row) => row.active && row.deploymentAction !== 'allow'
                    ).length,
                    generatedAt: at.toISOString(),
                }
            })
        }

        create(
            actor: NotificationSettingsActor,
            input: AlertMaintenanceWindowCreate
        ): ReturnType<MaintenanceServiceShape['create']> {
            return Effect.gen(function* () {
                const repository = yield* NotificationControlRepository
                const audit = yield* PlatformAuditService
                const write = writeOf(input)
                const problems = maintenanceWindowProblems(
                    definitionOfWrite(write)
                )
                if (problems.length > 0)
                    return yield* Effect.fail(
                        invalid(problems[0] ?? 'invalid maintenance window')
                    )

                const row = yield* repository.createMaintenanceWindow({
                    ...write,
                    createdBy: actor.label,
                })
                yield* audit.recordQuietly({
                    actorUserId: actor.userId,
                    actorLabel: actor.label,
                    action: 'alert.maintenance.created',
                    resourceType: 'maintenance_window',
                    resourceId: row.id,
                    projectId: row.projectId,
                    serviceId: row.serviceId,
                    summary: `Created maintenance window '${row.name}' (${row.scope})`,
                    metadata: requestAuditMetadata(
                        'POST',
                        '/alerts/maintenance',
                        200,
                        ['name', 'scope', 'scheduleKind']
                    ),
                })
                return toView(row, new Date())
            })
        }

        update(
            actor: NotificationSettingsActor,
            id: string,
            input: AlertMaintenanceWindowUpdate
        ): ReturnType<MaintenanceServiceShape['update']> {
            return Effect.gen(function* () {
                const repository = yield* NotificationControlRepository
                const audit = yield* PlatformAuditService
                const existing = yield* repository.findMaintenanceWindow(id)
                if (existing === null)
                    return yield* new MaintenanceWindowNotFoundError({ id })

                const merged = mergeWrite(existing, input)
                const problems = maintenanceWindowProblems(
                    definitionOfWrite(merged)
                )
                if (problems.length > 0)
                    return yield* Effect.fail(
                        invalid(problems[0] ?? 'invalid maintenance window')
                    )

                const row = yield* repository.updateMaintenanceWindow(id, {
                    name: merged.name,
                    scope: merged.scope,
                    projectId: merged.projectId,
                    serviceId: merged.serviceId,
                    nodeId: merged.nodeId,
                    scheduleKind: merged.scheduleKind,
                    startsAt: merged.startsAt,
                    endsAt: merged.endsAt,
                    days: merged.days,
                    from: merged.from,
                    to: merged.to,
                    timezone: merged.timezone,
                    suppressNotifications: merged.suppressNotifications,
                    deploymentAction: merged.deploymentAction,
                    enabled: merged.enabled,
                    reason: merged.reason,
                })
                if (row === null)
                    return yield* new MaintenanceWindowNotFoundError({ id })

                yield* audit.recordQuietly({
                    actorUserId: actor.userId,
                    actorLabel: actor.label,
                    action: 'alert.maintenance.updated',
                    resourceType: 'maintenance_window',
                    resourceId: row.id,
                    projectId: row.projectId,
                    serviceId: row.serviceId,
                    summary: `Updated maintenance window '${row.name}'`,
                    metadata: requestAuditMetadata(
                        'PATCH',
                        `/alerts/maintenance/${id}`,
                        200,
                        Object.keys(input)
                    ),
                })
                return toView(row, new Date())
            })
        }

        remove(
            actor: NotificationSettingsActor,
            id: string
        ): ReturnType<MaintenanceServiceShape['remove']> {
            return Effect.gen(function* () {
                const repository = yield* NotificationControlRepository
                const audit = yield* PlatformAuditService
                const existing = yield* repository.findMaintenanceWindow(id)
                if (existing === null)
                    return yield* new MaintenanceWindowNotFoundError({ id })
                const deleted = yield* repository.deleteMaintenanceWindow(id)
                if (!deleted)
                    return yield* new MaintenanceWindowNotFoundError({ id })

                yield* audit.recordQuietly({
                    actorUserId: actor.userId,
                    actorLabel: actor.label,
                    action: 'alert.maintenance.deleted',
                    resourceType: 'maintenance_window',
                    resourceId: id,
                    projectId: existing.projectId,
                    serviceId: existing.serviceId,
                    summary: `Deleted maintenance window '${existing.name}'`,
                    metadata: requestAuditMetadata(
                        'DELETE',
                        `/alerts/maintenance/${id}`,
                        200,
                        ['name']
                    ),
                })
                return { deleted: true as const }
            })
        }
    }
}

const asDate = (value: string | null): Date | null =>
    value === null ? null : new Date(value)

function writeOf(input: AlertMaintenanceWindowCreate): MaintenanceWindowWrite {
    return {
        name: input.name,
        scope: input.scope,
        projectId: input.projectId,
        serviceId: input.serviceId,
        nodeId: input.nodeId,
        scheduleKind: input.scheduleKind,
        startsAt: asDate(input.startsAt),
        endsAt: asDate(input.endsAt),
        days: [...input.days],
        from: input.from,
        to: input.to,
        timezone: input.timezone,
        suppressNotifications: input.suppressNotifications,
        deploymentAction: input.deploymentAction,
        enabled: input.enabled,
        reason: input.reason,
        createdBy: null,
    }
}

/**
 * Merge a partial update onto the stored row.
 *
 * Scope ids are cleared when the scope changes away from the one that owns them; a
 * project window edited into a node window must not keep the old `project_id`, or
 * the next reader would see two scopes on one row.
 */
function mergeWrite(
    existing: MaintenanceWindowRow,
    input: AlertMaintenanceWindowUpdate
): MaintenanceWindowWrite {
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
    const nodeId =
        scope === 'node'
            ? input.nodeId === undefined
                ? existing.nodeId
                : input.nodeId
            : null

    return {
        name: input.name ?? existing.name,
        scope,
        projectId,
        serviceId,
        nodeId,
        scheduleKind: input.scheduleKind ?? existing.scheduleKind,
        startsAt:
            input.startsAt === undefined
                ? existing.startsAt
                : asDate(input.startsAt),
        endsAt:
            input.endsAt === undefined ? existing.endsAt : asDate(input.endsAt),
        days: [...(input.days ?? existing.days)],
        from: input.from ?? existing.fromTime,
        to: input.to ?? existing.toTime,
        timezone: input.timezone ?? existing.timezone,
        suppressNotifications:
            input.suppressNotifications ?? existing.suppressNotifications,
        deploymentAction: input.deploymentAction ?? existing.deploymentAction,
        enabled: input.enabled ?? existing.enabled,
        reason: input.reason === undefined ? existing.reason : input.reason,
        createdBy: existing.createdBy,
    }
}
