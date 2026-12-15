import { Context, Effect } from 'effect'

import { domainError } from '@n0safe-labs/effect-core'

import type {
    AttentionMaintenanceCreate,
    AttentionMaintenanceOverview,
    AttentionMaintenanceOverviewQuery,
    AttentionMaintenanceWindow,
} from '@deployer/bff-contracts/modules/attention'
import type {
    DatabasePort,
    StorageFailure,
} from '@deployer/shared/core/modules/database/storage'
import {
    maintenanceWindowDefinitionOf,
    type MaintenanceWindowRow,
    type MaintenanceWindowWrite,
} from '@deployer/shared/core/modules/notifications/index'
import {
    MAINTENANCE_NEVER_SUPPRESSIBLE_EVENT_TYPES,
    MAINTENANCE_SUPPRESSIBLE_EVENT_TYPES,
    isMaintenanceWindowActive,
    maintenanceWindowOverlapProblems,
    maintenanceWindowProblems,
    nextMaintenanceWindowEnd,
} from '@deployer/shared/core/modules/notifications/maintenance-rules/maintenance-rules'

import { PlatformAuditRepository } from '../platform-audit/repositories/platform-audit.repository'
import { requestAuditMetadata } from '../platform-audit/services/platform-audit.metadata'
import { PlatformAuditService } from '../platform-audit/services/platform-audit.service'

import { AttentionMaintenanceRepository } from './attention-maintenance.repository'

/** A one-off window breaks a rule about what the row may mean. */
export class MaintenanceWindowInvalidError extends domainError(
    'MaintenanceWindowInvalidError',
    'validation'
)<{ readonly reason: string }>() {
    override publicMessage() {
        return this.reason
    }
}

/** An enabled window on the same scope already covers part of the candidate. */
export class MaintenanceWindowOverlapError extends domainError(
    'MaintenanceWindowOverlapError',
    'conflict'
)<{
    readonly conflictingWindowId: string
    readonly conflictingWindowName: string
    readonly reason: string
}>() {
    override publicMessage() {
        return this.reason
    }
}

/** Who asked: the session id and the label the audit row and `createdBy` carry. */
export type AttentionMaintenanceActor = {
    readonly userId: string
    readonly label: string
}

export type AttentionMaintenanceServiceShape = {
    readonly overview: (
        input: AttentionMaintenanceOverviewQuery
    ) => Effect.Effect<
        AttentionMaintenanceOverview,
        StorageFailure,
        AttentionMaintenanceRepository
    >
    readonly create: (
        actor: AttentionMaintenanceActor,
        input: AttentionMaintenanceCreate
    ) => Effect.Effect<
        AttentionMaintenanceWindow,
        | StorageFailure
        | MaintenanceWindowInvalidError
        | MaintenanceWindowOverlapError,
        | AttentionMaintenanceRepository
        | PlatformAuditService
        | PlatformAuditRepository
        | DatabasePort
    >
}

/** The visibility window the counts are read over: the last 7 days. */
const SUPPRESSION_WINDOW_MS = 7 * 24 * 60 * 60 * 1000

const isoOrNull = (value: Date | null): string | null =>
    value === null ? null : value.toISOString()

const toView = (
    row: MaintenanceWindowRow,
    at: Date,
    suppressedCount: number
): AttentionMaintenanceWindow => {
    const definition = maintenanceWindowDefinitionOf(row)
    const active = isMaintenanceWindowActive(definition, at)
    return {
        id: row.id,
        name: row.name,
        scope: row.scope,
        projectId: row.projectId,
        serviceId: row.serviceId,
        startsAt: isoOrNull(row.startsAt),
        endsAt: isoOrNull(row.endsAt),
        reason: row.reason,
        createdBy: row.createdBy,
        until: active ? nextMaintenanceWindowEnd(definition, at) : null,
        suppressNotifications: row.suppressNotifications,
        suppressedCount,
    }
}

/**
 * The caller's scope filter for the overview list.
 *
 * No filter means every active window. With a filter, platform windows are
 * always included (they silence every scope), plus the windows of exactly the
 * named project or service; a node window matches neither filter.
 */
function matchesScopeFilter(
    row: MaintenanceWindowRow,
    input: AttentionMaintenanceOverviewQuery
): boolean {
    const hasServiceId = input.serviceId !== undefined
    const hasProjectId = input.projectId !== undefined
    if (!hasServiceId && !hasProjectId) return true
    if (row.scope === 'platform') return true
    if (
        hasServiceId &&
        row.scope === 'service' &&
        row.serviceId === input.serviceId
    )
        return true
    if (
        hasProjectId &&
        row.scope === 'project' &&
        row.projectId === input.projectId
    )
        return true
    return false
}

const trimmedOrNull = (value: string | null | undefined): string | null => {
    const trimmed = value?.trim() ?? ''
    return trimmed === '' ? null : trimmed
}

function invalid(reason: string): MaintenanceWindowInvalidError {
    return new MaintenanceWindowInvalidError({ reason })
}

/**
 * Maintenance windows under attention: which windows are active now, what they
 * may never silence, and the one-off create the inbox/service surfaces need.
 *
 * This is a thin, typed write path, not a replacement for the settings editor:
 * `create` always writes a one-off, suppressing, deployment-allowing window,
 * and recurring schedules stay with the alerts screen.
 */
export class AttentionMaintenanceService extends Context.Service<
    AttentionMaintenanceService,
    AttentionMaintenanceServiceShape
>()('bff/AttentionMaintenanceService') {
    static readonly live = class AttentionMaintenanceServiceImpl implements AttentionMaintenanceServiceShape {
        overview(
            input: AttentionMaintenanceOverviewQuery
        ): ReturnType<AttentionMaintenanceServiceShape['overview']> {
            return Effect.gen(function* () {
                const repository = yield* AttentionMaintenanceRepository
                const at = new Date()
                const since = new Date(at.getTime() - SUPPRESSION_WINDOW_MS)
                const [rows, suppressions] = yield* Effect.all([
                    repository.listWindows(),
                    repository.suppressionsSince(since),
                ])

                // The repository already reads from `since`; filtering again
                // keeps a fake (or a wide read) from inflating the 7-day counts.
                const suppressed = suppressions.filter(
                    (row) => row.suppressed && row.createdAt >= since
                )
                let lastAt: string | null = null
                for (const row of suppressed) {
                    if (
                        lastAt === null ||
                        row.createdAt.getTime() > Date.parse(lastAt)
                    )
                        lastAt = row.createdAt.toISOString()
                }

                const windows = rows
                    .filter((row) =>
                        isMaintenanceWindowActive(
                            maintenanceWindowDefinitionOf(row),
                            at
                        )
                    )
                    .filter((row) => matchesScopeFilter(row, input))
                    .map((row) =>
                        toView(
                            row,
                            at,
                            suppressed.filter(
                                (entry) => entry.windowId === row.id
                            ).length
                        )
                    )

                return {
                    windows,
                    suppressionPolicy: {
                        suppressible: [...MAINTENANCE_SUPPRESSIBLE_EVENT_TYPES],
                        never: [...MAINTENANCE_NEVER_SUPPRESSIBLE_EVENT_TYPES],
                    },
                    suppressed: { count: suppressed.length, lastAt },
                    generatedAt: at.toISOString(),
                }
            })
        }

        create(
            actor: AttentionMaintenanceActor,
            input: AttentionMaintenanceCreate
        ): ReturnType<AttentionMaintenanceServiceShape['create']> {
            return Effect.gen(function* () {
                const repository = yield* AttentionMaintenanceRepository
                const audit = yield* PlatformAuditService

                const name = input.name.trim()
                if (name === '')
                    return yield* Effect.fail(
                        invalid('a maintenance window needs a name')
                    )
                const reason = input.reason.trim()
                if (reason.length < 3)
                    return yield* Effect.fail(
                        invalid(
                            'a maintenance window needs a reason of at least 3 characters'
                        )
                    )
                const projectId = trimmedOrNull(input.projectId)
                const serviceId = trimmedOrNull(input.serviceId)
                if (input.scope === 'platform') {
                    if (projectId !== null || serviceId !== null)
                        return yield* Effect.fail(
                            invalid(
                                'a platform maintenance window must not name a project or service'
                            )
                        )
                } else if (input.scope === 'project') {
                    if (projectId === null)
                        return yield* Effect.fail(
                            invalid(
                                'a project maintenance window needs a project id'
                            )
                        )
                    if (serviceId !== null)
                        return yield* Effect.fail(
                            invalid(
                                'a project maintenance window must not name a service'
                            )
                        )
                } else {
                    if (serviceId === null)
                        return yield* Effect.fail(
                            invalid(
                                'a service maintenance window needs a service id'
                            )
                        )
                    if (projectId !== null)
                        return yield* Effect.fail(
                            invalid(
                                'a service maintenance window must not name a project'
                            )
                        )
                }

                const startsAt = new Date(input.startsAt)
                const endsAt = new Date(input.endsAt)
                if (
                    !Number.isFinite(startsAt.getTime()) ||
                    !Number.isFinite(endsAt.getTime()) ||
                    endsAt.getTime() <= startsAt.getTime()
                )
                    return yield* Effect.fail(
                        invalid('a maintenance window must end after it starts')
                    )

                const days: readonly number[] = []
                const candidate = {
                    id: 'pending',
                    name,
                    scope: input.scope,
                    projectId,
                    serviceId,
                    nodeId: null,
                    scheduleKind: 'one_off' as const,
                    startsAt,
                    endsAt,
                    days,
                    from: '00:00',
                    to: '00:00',
                    timezone: 'UTC',
                    suppressNotifications: true,
                    deploymentAction: 'allow' as const,
                    enabled: true,
                }
                const problems = maintenanceWindowProblems(candidate)
                if (problems.length > 0)
                    return yield* Effect.fail(
                        invalid(problems[0] ?? 'invalid maintenance window')
                    )

                const existing = yield* repository.listWindows()
                for (const row of existing) {
                    const overlapProblems = maintenanceWindowOverlapProblems(
                        candidate,
                        [maintenanceWindowDefinitionOf(row)]
                    )
                    const first = overlapProblems[0]
                    if (first !== undefined)
                        return yield* new MaintenanceWindowOverlapError({
                            conflictingWindowId: row.id,
                            conflictingWindowName: row.name,
                            reason: first,
                        })
                }

                const write: MaintenanceWindowWrite = {
                    name,
                    scope: input.scope,
                    projectId,
                    serviceId,
                    nodeId: null,
                    scheduleKind: 'one_off',
                    startsAt,
                    endsAt,
                    days: [],
                    from: '00:00',
                    to: '00:00',
                    timezone: 'UTC',
                    suppressNotifications: true,
                    deploymentAction: 'allow',
                    enabled: true,
                    reason,
                    createdBy: actor.label,
                }
                const row = yield* repository.createWindow(write)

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
                        '/maintenance/windows',
                        200,
                        ['name', 'scope', 'startsAt', 'endsAt']
                    ),
                })

                return toView(row, new Date(), 0)
            })
        }
    }
}
