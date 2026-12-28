import { describe, expect, it } from 'vitest'

import { mergeReleaseGuards } from '../release-guard'

import {
    evaluateMaintenance,
    evaluateMaintenanceDeployment,
    isMaintenanceWindowActive,
    maintenanceWindowProblems,
} from './maintenance-rules'

import type { MaintenanceWindowDefinition } from './maintenance-rules'

const window = (
    overrides: Partial<MaintenanceWindowDefinition> = {}
): MaintenanceWindowDefinition => ({
    id: 'window-1',
    name: 'Nightly backup',
    scope: 'platform',
    projectId: null,
    serviceId: null,
    nodeId: null,
    scheduleKind: 'recurring',
    startsAt: null,
    endsAt: null,
    days: [],
    from: '22:00',
    to: '23:00',
    timezone: 'America/New_York',
    suppressNotifications: true,
    deploymentAction: 'allow',
    enabled: true,
    ...overrides,
})

const input = (at: string) => ({
    projectId: 'project-1',
    serviceId: 'service-1',
    nodeId: 'node-1',
    at: new Date(at),
})

describe('maintenance windows', () => {
    it('is active inside a recurring local range, including the overnight case', () => {
        const nightly = window({ from: '22:00', to: '07:00' })
        // 2026-06-10T02:30:00Z = 22:30 EDT the previous evening.
        expect(
            isMaintenanceWindowActive(
                nightly,
                new Date('2026-06-10T02:30:00.000Z')
            )
        ).toBe(true)
        // 2026-06-10T13:00:00Z = 09:00 EDT.
        expect(
            isMaintenanceWindowActive(
                nightly,
                new Date('2026-06-10T13:00:00.000Z')
            )
        ).toBe(false)
    })

    it('honours the day the range starts for an overnight window', () => {
        // 2026-06-10 is a Wednesday. Start only on Wednesday.
        const wednesday = window({ days: [3], from: '22:00', to: '07:00' })
        expect(
            isMaintenanceWindowActive(
                wednesday,
                new Date('2026-06-11T02:30:00.000Z')
            )
        ).toBe(true)
        expect(
            isMaintenanceWindowActive(
                wednesday,
                new Date('2026-06-12T02:30:00.000Z')
            )
        ).toBe(false)
    })

    it('keeps a one-off absolute interval half-open', () => {
        const oneOff = window({
            scheduleKind: 'one_off',
            startsAt: new Date('2026-06-10T10:00:00.000Z'),
            endsAt: new Date('2026-06-10T12:00:00.000Z'),
        })
        expect(
            isMaintenanceWindowActive(
                oneOff,
                new Date('2026-06-10T10:00:00.000Z')
            )
        ).toBe(true)
        expect(
            isMaintenanceWindowActive(
                oneOff,
                new Date('2026-06-10T12:00:00.000Z')
            )
        ).toBe(false)
    })

    it('matches only the window scope and silences the event', () => {
        const projectWindow = window({
            scope: 'project',
            projectId: 'project-1',
        })
        const evaluation = evaluateMaintenance(
            [
                projectWindow,
                window({
                    id: 'other',
                    scope: 'service',
                    serviceId: 'service-2',
                }),
            ],
            input('2026-06-10T02:30:00.000Z')
        )

        expect(evaluation.active.map((entry) => entry.id)).toEqual(['window-1'])
        expect(evaluation.notificationsSuppressed).toBe(true)
        // The default test window is 22:00–23:00 local, so it closes at 03:00Z.
        expect(evaluation.suppressUntil).toBe('2026-06-10T03:00:00.000Z')
        expect(evaluation.deployment.decision).toBe('allow')
    })

    it('lets block beat queue and names the latest close', () => {
        const blocking = window({
            id: 'block',
            from: '22:00',
            to: '06:00',
            deploymentAction: 'block',
        })
        const queued = window({
            id: 'queue',
            from: '22:00',
            to: '08:00',
            deploymentAction: 'queue',
        })
        const decision = evaluateMaintenanceDeployment(
            [blocking, queued],
            input('2026-06-10T02:30:00.000Z')
        )

        expect(decision.decision).toBe('block')
        expect(decision.window?.id).toBe('block')
        expect(decision.until).toBe('2026-06-10T10:00:00.000Z')
    })

    it('queues until the latest close so a release cannot land in another window', () => {
        const first = window({
            id: 'first',
            from: '22:00',
            to: '06:00',
            deploymentAction: 'queue',
        })
        const second = window({
            id: 'second',
            from: '22:00',
            to: '08:00',
            deploymentAction: 'queue',
        })
        const decision = evaluateMaintenanceDeployment(
            [first, second],
            input('2026-06-10T02:30:00.000Z')
        )

        expect(decision.decision).toBe('queue')
        expect(decision.window?.id).toBe('second')
        expect(decision.until).toBe('2026-06-10T12:00:00.000Z')
    })

    it('rejects a node window without a node and a one-off without an end', () => {
        expect(
            maintenanceWindowProblems(
                window({
                    scope: 'node',
                    scheduleKind: 'one_off',
                    startsAt: new Date('2026-06-10T00:00:00.000Z'),
                })
            )
        ).toEqual([
            'a node window needs a node id',
            'a one-off window needs an end',
        ])
    })

    it('merges a freeze queue with a maintenance block by keeping the strongest hold', () => {
        const maintenance = evaluateMaintenanceDeployment(
            [
                window({
                    from: '22:00',
                    to: '08:00',
                    deploymentAction: 'block',
                }),
            ],
            input('2026-06-10T02:30:00.000Z')
        )
        const merged = mergeReleaseGuards({
            freeze: {
                decision: 'queue',
                until: '2026-06-10T09:00:00.000Z',
                reason: 'Release freeze queues deployments',
                label: 'Month-end',
            },
            maintenance,
        })

        expect(merged.decision).toBe('block')
        expect(merged.source).toBe('maintenance')
        expect(merged.until).toBe('2026-06-10T12:00:00.000Z')
    })
})
