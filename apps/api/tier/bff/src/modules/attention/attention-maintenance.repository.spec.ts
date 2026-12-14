import { Effect } from 'effect'
import { describe, expect, it, vi } from 'vitest'

import type {
    MaintenanceWindowRow,
    NotificationControlRepositoryShape,
} from '@deployer/shared/core/modules/notifications/index'

import { AttentionMaintenanceRepository } from './attention-maintenance.repository'

const NOW = new Date('2026-12-16T10:00:00.000Z')

const windowRow: MaintenanceWindowRow = {
    id: 'window-1',
    name: 'Platform freeze',
    scope: 'platform',
    projectId: null,
    serviceId: null,
    nodeId: null,
    scheduleKind: 'one_off',
    startsAt: NOW,
    endsAt: NOW,
    days: [],
    fromTime: '00:00',
    toTime: '00:00',
    timezone: 'UTC',
    suppressNotifications: true,
    deploymentAction: 'allow',
    enabled: true,
    reason: 'planned work',
    createdBy: 'Ada',
    createdAt: NOW,
    updatedAt: NOW,
}

describe('AttentionMaintenanceRepository', () => {
    it('delegates window reads and writes to the control repository', async () => {
        const createMaintenanceWindow = vi.fn(() => Effect.succeed(windowRow))
        const control = {
            listMaintenanceWindows: () => Effect.succeed([windowRow]),
            createMaintenanceWindow,
        } as unknown as NotificationControlRepositoryShape
        const repository = new AttentionMaintenanceRepository.live(control)

        await expect(
            Effect.runPromise(repository.listWindows())
        ).resolves.toEqual([windowRow])

        const write = {
            name: 'Platform freeze',
            scope: 'platform' as const,
            projectId: null,
            serviceId: null,
            nodeId: null,
            scheduleKind: 'one_off' as const,
            startsAt: NOW,
            endsAt: NOW,
            days: [],
            from: '00:00',
            to: '00:00',
            timezone: 'UTC',
            suppressNotifications: true,
            deploymentAction: 'allow' as const,
            enabled: true,
            reason: 'planned work',
            createdBy: 'Ada',
        }
        await expect(
            Effect.runPromise(repository.createWindow(write))
        ).resolves.toEqual(windowRow)
        expect(createMaintenanceWindow).toHaveBeenCalledWith(write)
    })

    it('narrows ledger rows to the facts the overview counts', async () => {
        const since = new Date('2026-12-09T10:00:00.000Z')
        const listMaintenanceSuppressionsSince = vi.fn((_since: Date) =>
            Effect.succeed([
                {
                    id: 'row-1',
                    windowId: 'window-1',
                    windowName: 'Platform freeze',
                    eventId: 'event-1',
                    eventType: 'service.down',
                    category: 'fault' as const,
                    scope: 'platform' as const,
                    projectId: null,
                    serviceId: 'svc-1',
                    nodeId: null,
                    reason: 'maintenance window',
                    suppressed: true,
                    createdAt: NOW,
                },
            ])
        )
        const control = {
            listMaintenanceSuppressionsSince,
        } as unknown as NotificationControlRepositoryShape
        const repository = new AttentionMaintenanceRepository.live(control)

        await expect(
            Effect.runPromise(repository.suppressionsSince(since))
        ).resolves.toEqual([
            { windowId: 'window-1', suppressed: true, createdAt: NOW },
        ])
        expect(listMaintenanceSuppressionsSince).toHaveBeenCalledWith(since)
    })
})
