import { Effect } from 'effect'
import { describe, expect, it, vi } from 'vitest'

import type {
    AttentionMaintenanceCreate,
    AttentionMaintenanceOverview,
} from '@deployer/bff-contracts/modules/attention'
import { DatabasePort } from '@deployer/shared/core/modules/database/storage'
import type { MaintenanceWindowRow } from '@deployer/shared/core/modules/notifications/index'

import { PlatformAuditRepository } from '../platform-audit/repositories/platform-audit.repository'
import { PlatformAuditService } from '../platform-audit/services/platform-audit.service'

import {
    AttentionMaintenanceRepository,
    type AttentionMaintenanceRepositoryShape,
    type AttentionMaintenanceSuppression,
} from './attention-maintenance.repository'
import { AttentionMaintenanceService } from './attention-maintenance.service'

const HOUR = 60 * 60 * 1000
const DAY = 24 * HOUR
const at = (offsetMs: number): Date => new Date(Date.now() + offsetMs)

function row(
    overrides: Partial<MaintenanceWindowRow> = {}
): MaintenanceWindowRow {
    return {
        id: 'window-1',
        name: 'Platform freeze',
        scope: 'platform',
        projectId: null,
        serviceId: null,
        nodeId: null,
        scheduleKind: 'one_off',
        startsAt: at(-HOUR),
        endsAt: at(HOUR),
        days: [],
        fromTime: '00:00',
        toTime: '00:00',
        timezone: 'UTC',
        suppressNotifications: true,
        deploymentAction: 'allow',
        enabled: true,
        reason: 'planned work',
        createdBy: 'Ada',
        createdAt: at(-DAY),
        updatedAt: at(-DAY),
        ...overrides,
    }
}

function makeRepository(
    options: {
        readonly windows?: MaintenanceWindowRow[]
        readonly suppressions?: AttentionMaintenanceSuppression[]
    } = {}
) {
    const windows = [...(options.windows ?? [])]
    const writes: unknown[] = []
    const repository: AttentionMaintenanceRepositoryShape = {
        listWindows: () => Effect.succeed(windows),
        createWindow: (input) =>
            Effect.sync(() => {
                writes.push(input)
                const created = row({
                    id: `window-${String(windows.length + 1)}`,
                    name: input.name,
                    scope: input.scope,
                    projectId: input.projectId,
                    serviceId: input.serviceId,
                    nodeId: input.nodeId,
                    scheduleKind: input.scheduleKind,
                    startsAt: input.startsAt,
                    endsAt: input.endsAt,
                    days: [...input.days],
                    fromTime: input.from,
                    toTime: input.to,
                    timezone: input.timezone,
                    suppressNotifications: input.suppressNotifications,
                    deploymentAction: input.deploymentAction,
                    enabled: input.enabled,
                    reason: input.reason,
                    createdBy: input.createdBy,
                })
                windows.push(created)
                return created
            }),
        suppressionsSince: () =>
            Effect.succeed([...(options.suppressions ?? [])]),
    }
    return { repository, writes }
}

function makeAudit() {
    const recorded: unknown[] = []
    const audit = {
        recordQuietly: (input: unknown) =>
            Effect.sync(() => {
                recorded.push(input)
            }),
    } as unknown as PlatformAuditService['Service']
    return { audit, recorded }
}

function run<E>(
    effect: Effect.Effect<unknown, E, AttentionMaintenanceRepository>,
    repository: AttentionMaintenanceRepositoryShape
) {
    return Effect.runPromise(
        effect.pipe(
            Effect.provideService(AttentionMaintenanceRepository, repository)
        )
    )
}

const service = new AttentionMaintenanceService.live()
const actor = { userId: 'user-1', label: 'Ada' }

const createInput = (
    overrides: Partial<AttentionMaintenanceCreate> = {}
): AttentionMaintenanceCreate => ({
    name: 'Database migration',
    scope: 'platform',
    projectId: null,
    serviceId: null,
    startsAt: at(DAY).toISOString(),
    endsAt: at(2 * DAY).toISOString(),
    reason: 'planned migration',
    ...overrides,
})

describe('AttentionMaintenanceService overview', () => {
    it('lists only active windows, keeps platform under a service filter, and counts the ledger', async () => {
        const recentTrue = at(-2 * HOUR)
        const { repository } = makeRepository({
            windows: [
                row({ id: 'win-1' }),
                row({
                    id: 'win-2',
                    name: 'Other service',
                    scope: 'service',
                    serviceId: 'svc-other',
                }),
                row({
                    id: 'win-3',
                    name: 'Api service',
                    scope: 'service',
                    serviceId: 'svc-1',
                }),
                row({
                    id: 'win-4',
                    name: 'Future',
                    startsAt: at(DAY),
                    endsAt: at(2 * DAY),
                }),
                row({ id: 'win-5', name: 'Disabled', enabled: false }),
            ],
            suppressions: [
                { windowId: 'win-1', suppressed: true, createdAt: at(-DAY) },
                {
                    windowId: 'win-1',
                    suppressed: true,
                    createdAt: recentTrue,
                },
                { windowId: 'win-3', suppressed: false, createdAt: at(-HOUR) },
                {
                    windowId: 'win-1',
                    suppressed: true,
                    createdAt: at(-8 * DAY),
                },
            ],
        })

        const overview = (await run(
            service.overview({ serviceId: 'svc-1' }),
            repository
        )) as AttentionMaintenanceOverview

        expect(overview.windows.map((window) => window.id)).toEqual([
            'win-1',
            'win-3',
        ])
        expect(overview.windows[0]?.suppressedCount).toBe(2)
        expect(overview.windows[1]?.suppressedCount).toBe(0)
        expect(overview.suppressed).toEqual({
            count: 2,
            lastAt: recentTrue.toISOString(),
        })
        expect(overview.suppressionPolicy.suppressible).toContain(
            'service.down'
        )
        expect(overview.suppressionPolicy.suppressible).toContain(
            'deployment.succeeded'
        )
        expect(overview.suppressionPolicy.never).toContain('on_call.escalated')
        expect(overview.suppressionPolicy.never).not.toContain('service.down')
        expect(overview.generatedAt).toBeTypeOf('string')
    })
})

describe('AttentionMaintenanceService create', () => {
    it('writes a suppressing one-off window and audits it', async () => {
        const { repository, writes } = makeRepository()
        const { audit, recorded } = makeAudit()
        const program = service.create(
            actor,
            createInput({ scope: 'service', serviceId: 'svc-1' })
        )

        const created = (await Effect.runPromise(
            program.pipe(
                Effect.provideService(
                    AttentionMaintenanceRepository,
                    repository
                ),
                Effect.provideService(PlatformAuditService, audit),
                Effect.provideService(DatabasePort, {} as never),
                Effect.provideService(PlatformAuditRepository, {} as never)
            )
        )) as { id: string; suppressedCount: number }

        expect(created.suppressedCount).toBe(0)
        expect(writes).toHaveLength(1)
        expect(writes[0]).toMatchObject({
            name: 'Database migration',
            scope: 'service',
            serviceId: 'svc-1',
            projectId: null,
            nodeId: null,
            scheduleKind: 'one_off',
            suppressNotifications: true,
            deploymentAction: 'allow',
            enabled: true,
            createdBy: 'Ada',
            days: [],
            timezone: 'UTC',
        })
        expect(recorded).toHaveLength(1)
        expect(recorded[0]).toMatchObject({
            actorUserId: 'user-1',
            actorLabel: 'Ada',
            action: 'alert.maintenance.created',
            resourceType: 'maintenance_window',
            resourceId: created.id,
        })
    })

    it('refuses an inverted interval with a validation error', async () => {
        const { repository, writes } = makeRepository()
        const { audit } = makeAudit()
        const program = service
            .create(
                actor,
                createInput({
                    startsAt: at(2 * DAY).toISOString(),
                    endsAt: at(DAY).toISOString(),
                })
            )
            .pipe(
                Effect.provideService(
                    AttentionMaintenanceRepository,
                    repository
                ),
                Effect.provideService(PlatformAuditService, audit),
                Effect.provideService(DatabasePort, {} as never),
                Effect.provideService(PlatformAuditRepository, {} as never)
            )

        await expect(Effect.runPromise(program)).rejects.toMatchObject({
            _tag: 'MaintenanceWindowInvalidError',
        })
        expect(writes).toHaveLength(0)
    })

    it('refuses a scope id mismatched to the scope', async () => {
        const { repository, writes } = makeRepository()
        const { audit } = makeAudit()
        const program = service
            .create(actor, createInput({ scope: 'service', serviceId: null }))
            .pipe(
                Effect.provideService(
                    AttentionMaintenanceRepository,
                    repository
                ),
                Effect.provideService(PlatformAuditService, audit),
                Effect.provideService(DatabasePort, {} as never),
                Effect.provideService(PlatformAuditRepository, {} as never)
            )

        await expect(Effect.runPromise(program)).rejects.toMatchObject({
            _tag: 'MaintenanceWindowInvalidError',
        })
        expect(writes).toHaveLength(0)
    })

    it('refuses an overlap with a conflict naming the existing window', async () => {
        const { repository, writes } = makeRepository({
            windows: [
                row({
                    id: 'existing-1',
                    name: 'Existing freeze',
                    startsAt: at(HOUR),
                    endsAt: at(3 * HOUR),
                }),
            ],
        })
        const { audit } = makeAudit()
        const program = service
            .create(
                actor,
                createInput({
                    startsAt: at(2 * HOUR).toISOString(),
                    endsAt: at(4 * HOUR).toISOString(),
                })
            )
            .pipe(
                Effect.provideService(
                    AttentionMaintenanceRepository,
                    repository
                ),
                Effect.provideService(PlatformAuditService, audit),
                Effect.provideService(DatabasePort, {} as never),
                Effect.provideService(PlatformAuditRepository, {} as never)
            )

        let caught: unknown
        try {
            await Effect.runPromise(program)
        } catch (error) {
            caught = error
        }

        expect(caught).toMatchObject({
            _tag: 'MaintenanceWindowOverlapError',
            conflictingWindowId: 'existing-1',
            conflictingWindowName: 'Existing freeze',
        })
        expect(
            (caught as { publicMessage: () => string }).publicMessage()
        ).toContain('Existing freeze')
        expect(writes).toHaveLength(0)
    })

    it('allows the same interval on a different scope', async () => {
        const { repository, writes } = makeRepository({
            windows: [
                row({
                    id: 'existing-1',
                    name: 'Other service freeze',
                    scope: 'service',
                    serviceId: 'svc-other',
                    startsAt: at(HOUR),
                    endsAt: at(3 * HOUR),
                }),
            ],
        })
        const { audit } = makeAudit()

        await Effect.runPromise(
            service
                .create(
                    actor,
                    createInput({
                        startsAt: at(2 * HOUR).toISOString(),
                        endsAt: at(4 * HOUR).toISOString(),
                    })
                )
                .pipe(
                    Effect.provideService(
                        AttentionMaintenanceRepository,
                        repository
                    ),
                    Effect.provideService(PlatformAuditService, audit),
                    Effect.provideService(DatabasePort, {} as never),
                    Effect.provideService(PlatformAuditRepository, {} as never)
                )
        )

        expect(writes).toHaveLength(1)
    })

    it('never calls the audit writer on a refusal', async () => {
        const { repository } = makeRepository()
        const recordQuietly = vi.fn(() => Effect.void)
        const audit = {
            recordQuietly,
        } as unknown as PlatformAuditService['Service']

        await expect(
            Effect.runPromise(
                service
                    .create(
                        actor,
                        createInput({ scope: 'project', projectId: null })
                    )
                    .pipe(
                        Effect.provideService(
                            AttentionMaintenanceRepository,
                            repository
                        ),
                        Effect.provideService(PlatformAuditService, audit),
                        Effect.provideService(DatabasePort, {} as never),
                        Effect.provideService(
                            PlatformAuditRepository,
                            {} as never
                        )
                    )
            )
        ).rejects.toMatchObject({
            _tag: 'MaintenanceWindowInvalidError',
        })
        expect(recordQuietly).not.toHaveBeenCalled()
    })
})
