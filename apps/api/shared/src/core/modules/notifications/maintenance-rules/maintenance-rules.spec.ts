import { describe, expect, it } from 'vitest'

import { mergeReleaseGuards } from '../release-guard'

import {
    MAINTENANCE_NEVER_SUPPRESSIBLE_EVENT_TYPES,
    MAINTENANCE_SUPPRESSIBLE_FAULT_EVENT_TYPES,
    MAINTENANCE_SUPPRESSIBLE_RECOVERY_EVENT_TYPES,
    evaluateMaintenance,
    evaluateMaintenanceDeployment,
    isMaintenanceSuppressible,
    isMaintenanceWindowActive,
    maintenanceSuppressionCategoryOf,
    maintenanceWindowOverlapProblems,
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

    it('classifies suppressible faults and recoveries', () => {
        for (const eventType of MAINTENANCE_SUPPRESSIBLE_FAULT_EVENT_TYPES) {
            expect(maintenanceSuppressionCategoryOf(eventType)).toBe('fault')
            expect(isMaintenanceSuppressible(eventType)).toBe(true)
        }
        for (const eventType of MAINTENANCE_SUPPRESSIBLE_RECOVERY_EVENT_TYPES) {
            expect(maintenanceSuppressionCategoryOf(eventType)).toBe('recovery')
            expect(isMaintenanceSuppressible(eventType)).toBe(true)
        }
        expect(maintenanceSuppressionCategoryOf('deployment.succeeded')).toBe(
            'fault'
        )
        expect(maintenanceSuppressionCategoryOf('mesh.link.relayed')).toBe(
            'fault'
        )
    })

    it('never suppresses hard failures or unknown types', () => {
        for (const eventType of MAINTENANCE_NEVER_SUPPRESSIBLE_EVENT_TYPES) {
            expect(maintenanceSuppressionCategoryOf(eventType)).toBe('hard')
            expect(isMaintenanceSuppressible(eventType)).toBe(false)
        }
        expect(maintenanceSuppressionCategoryOf('on_call.escalated')).toBe(
            'hard'
        )
        for (const eventType of [
            'deployment.started',
            'notification.test',
            'something.else',
            '',
        ]) {
            expect(maintenanceSuppressionCategoryOf(eventType)).toBe('unknown')
            expect(isMaintenanceSuppressible(eventType)).toBe(false)
        }
    })

    const oneOff = (
        startsAt: string,
        endsAt: string,
        overrides: Partial<MaintenanceWindowDefinition> = {}
    ): MaintenanceWindowDefinition =>
        window({
            scheduleKind: 'one_off',
            startsAt: new Date(startsAt),
            endsAt: new Date(endsAt),
            timezone: 'UTC',
            ...overrides,
        })

    it('refuses overlapping one-off windows and allows adjacent ones', () => {
        const candidate = oneOff(
            '2026-06-10T10:00:00.000Z',
            '2026-06-10T12:00:00.000Z',
            { id: 'candidate' }
        )
        const overlapping = oneOff(
            '2026-06-10T11:00:00.000Z',
            '2026-06-10T13:00:00.000Z',
            { id: 'other', name: 'Database migration' }
        )
        const adjacent = oneOff(
            '2026-06-10T12:00:00.000Z',
            '2026-06-10T13:00:00.000Z',
            { id: 'adjacent' }
        )

        const problems = maintenanceWindowOverlapProblems(candidate, [
            overlapping,
            adjacent,
        ])
        expect(problems).toHaveLength(1)
        expect(problems[0]).toContain('Database migration')
    })

    it('does not conflict across scopes or with a disabled window', () => {
        const candidate = oneOff(
            '2026-06-10T10:00:00.000Z',
            '2026-06-10T12:00:00.000Z',
            { id: 'candidate', scope: 'project', projectId: 'project-1' }
        )
        const otherProject = oneOff(
            '2026-06-10T10:00:00.000Z',
            '2026-06-10T12:00:00.000Z',
            {
                id: 'other-project',
                scope: 'project',
                projectId: 'project-2',
            }
        )
        const platform = oneOff(
            '2026-06-10T10:00:00.000Z',
            '2026-06-10T12:00:00.000Z',
            { id: 'platform' }
        )
        const disabledSameProject = oneOff(
            '2026-06-10T10:00:00.000Z',
            '2026-06-10T12:00:00.000Z',
            {
                id: 'disabled',
                scope: 'project',
                projectId: 'project-1',
                enabled: false,
            }
        )

        expect(
            maintenanceWindowOverlapProblems(candidate, [
                otherProject,
                platform,
                disabledSameProject,
            ])
        ).toEqual([])
        expect(
            maintenanceWindowOverlapProblems({ ...candidate, enabled: false }, [
                oneOff(
                    candidate.startsAt as string,
                    candidate.endsAt as string,
                    {
                        id: 'same',
                        scope: 'project',
                        projectId: 'project-1',
                    }
                ),
            ])
        ).toEqual([])
    })

    it('refuses recurring windows whose overnight ranges share a weekday', () => {
        // Monday 22:00-02:00 recurs into Tuesday 00:00-02:00.
        const mondayNight = window({
            id: 'monday-night',
            name: 'Monday night',
            days: [1],
            from: '22:00',
            to: '02:00',
            timezone: 'UTC',
        })
        const tuesdayEarly = window({
            id: 'tuesday-early',
            name: 'Tuesday early',
            days: [2],
            from: '01:00',
            to: '03:00',
            timezone: 'UTC',
        })
        const wednesdayEarly = window({
            id: 'wednesday-early',
            days: [3],
            from: '01:00',
            to: '03:00',
            timezone: 'UTC',
        })

        const problems = maintenanceWindowOverlapProblems(mondayNight, [
            tuesdayEarly,
            wednesdayEarly,
        ])
        expect(problems).toHaveLength(1)
        expect(problems[0]).toContain('Tuesday early')
    })

    it('treats a whole-day recurring range as overlapping that day', () => {
        const wholeDay = window({
            id: 'whole-day',
            days: [3],
            from: '00:00',
            to: '00:00',
            timezone: 'UTC',
        })
        const daytime = window({
            id: 'daytime',
            name: 'Daytime',
            days: [3],
            from: '10:00',
            to: '11:00',
            timezone: 'UTC',
        })

        expect(
            maintenanceWindowOverlapProblems(wholeDay, [daytime])
        ).toHaveLength(1)
    })

    it('tests a one-off against a recurring range over the next 8 days', () => {
        const nightly = window({
            id: 'nightly',
            name: 'Nightly',
            from: '22:00',
            to: '02:00',
            timezone: 'UTC',
        })
        const overlapping = oneOff(
            '2026-06-10T23:00:00.000Z',
            '2026-06-11T01:00:00.000Z',
            { id: 'overlapping' }
        )
        const daytime = oneOff(
            '2026-06-10T10:00:00.000Z',
            '2026-06-10T12:00:00.000Z',
            { id: 'daytime' }
        )

        expect(
            maintenanceWindowOverlapProblems(overlapping, [nightly])
        ).toHaveLength(1)
        expect(maintenanceWindowOverlapProblems(daytime, [nightly])).toEqual([])
        // Candidate recurring against an existing one-off is symmetric.
        expect(
            maintenanceWindowOverlapProblems(nightly, [overlapping])
        ).toHaveLength(1)
    })

    it('refuses a one-off longer than 8 days or open-ended against a recurring range', () => {
        const nightly = window({
            id: 'nightly',
            name: 'Nightly',
            from: '22:00',
            to: '02:00',
            timezone: 'UTC',
        })
        const longOneOff = oneOff(
            '2026-06-10T10:00:00.000Z',
            '2026-06-21T10:00:00.000Z',
            { id: 'long', name: 'Long freeze' }
        )
        const openEnded = window({
            id: 'open',
            name: 'Open ended',
            scheduleKind: 'one_off',
            startsAt: new Date('2026-06-10T10:00:00.000Z'),
            endsAt: null,
            timezone: 'UTC',
        })

        const longProblems = maintenanceWindowOverlapProblems(longOneOff, [
            nightly,
        ])
        expect(longProblems).toHaveLength(1)
        expect(longProblems[0]).toContain('more than 8 days')
        expect(longProblems[0]).toContain('Long freeze')
        expect(longProblems[0]).toContain('Nightly')

        const openProblems = maintenanceWindowOverlapProblems(openEnded, [
            nightly,
        ])
        expect(openProblems).toHaveLength(1)
        expect(openProblems[0]).toContain('open-ended')
    })
})
