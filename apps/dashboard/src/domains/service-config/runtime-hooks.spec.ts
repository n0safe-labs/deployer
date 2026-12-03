import { describe, expect, it, vi } from 'vitest'

// The pure draft helpers live beside the query hooks, which import the API
// client and the toast layer. Neither is exercised here; stubbing them keeps
// this a Node test of the draft model (the config has no DOM).
vi.mock('@/lib/orpc', () => ({ orpc: {}, orpcClient: {} }))
vi.mock('@/lib/use-mutation-toast', () => ({ useMutationToast: vi.fn() }))

import {
    draftFromOverview,
    draftToSaveBody,
    validateRuntimeDraft,
} from './runtime-hooks'

import type { ServiceRuntimeOverview } from '@deployer/bff-contracts'

function overview(): ServiceRuntimeOverview {
    return {
        service: {
            id: 'service-1',
            name: 'api',
            type: 'application',
            port: 3000,
        },
        replicas: 1,
        resources: {
            cpuLimit: null,
            memoryLimitMiB: null,
            cpuReservation: null,
            memoryReservationMiB: null,
        },
        restartPolicy: {
            condition: null,
            maxAttempts: null,
            delaySeconds: null,
        },
        deploymentStrategy: {
            mode: 'rolling',
            options: {
                progressDeadlineSeconds: null,
                drainSeconds: null,
                canaryPauseSeconds: null,
                canaryWeight: null,
                maxUnavailable: null,
                maxSurge: null,
            },
            perEnvironment: {},
        },
        autoSleep: {
            policy: { enabled: true, idleSeconds: null, schedule: null },
            perEnvironment: {},
        },
        process: { startCommand: null, gracefulShutdownSeconds: null },
        healthCheck: {
            path: null,
            intervalSeconds: null,
            timeoutSeconds: null,
            retries: null,
            method: null,
            scheme: null,
            host: null,
            port: null,
            startPeriodSeconds: null,
            expectedStatus: null,
            expectedText: null,
            command: null,
        },
        retention: null,
        processes: [],
        portMappings: [],
        notChecked: [],
        denied: [],
        generatedAt: '2026-01-05T00:00:00.000Z',
    }
}

describe('auto-sleep schedule draft', () => {
    it('seeds the editor from a saved schedule and keeps a missing one off', () => {
        const saved = overview()
        saved.autoSleep.policy.schedule = {
            timezone: 'Europe/Paris',
            start: '22:00',
            end: '06:00',
            days: [1, 2, 3, 4, 5],
        }
        const draft = draftFromOverview(saved)

        expect(draft.autoSleepScheduleEnabled).toBe(true)
        expect(draft.autoSleepScheduleTimezone).toBe('Europe/Paris')
        expect(draft.autoSleepScheduleStart).toBe('22:00')
        expect(draft.autoSleepScheduleEnd).toBe('06:00')
        expect(draft.autoSleepScheduleDays).toEqual([1, 2, 3, 4, 5])

        expect(draftFromOverview(overview()).autoSleepScheduleEnabled).toBe(
            false
        )
    })

    it('flags an unknown zone, a non-HH:MM time and an empty day list', () => {
        const draft = draftFromOverview(overview())
        draft.autoSleepScheduleEnabled = true

        draft.autoSleepScheduleTimezone = 'Mars/Olympus_Mons'
        expect(validateRuntimeDraft(draft).autoSleepSchedule).toContain('IANA')

        draft.autoSleepScheduleTimezone = 'UTC'
        draft.autoSleepScheduleStart = '9:00'
        expect(validateRuntimeDraft(draft).autoSleepSchedule).toContain('HH:MM')

        draft.autoSleepScheduleStart = '09:00'
        draft.autoSleepScheduleDays = []
        expect(validateRuntimeDraft(draft).autoSleepSchedule).toBeDefined()
    })

    it('validates a per-environment schedule only when it overrides the service one', () => {
        const draft = draftFromOverview(overview())
        draft.environmentAutoSleep.preview = {
            enabled: true,
            idleSeconds: 0,
            schedule: {
                timezone: 'UTC',
                start: '25:00',
                end: '06:00',
                days: [1, 2],
            },
        }

        expect(validateRuntimeDraft(draft).autoSleepSchedule).toContain(
            'preview sleep schedule'
        )
    })

    it('saves a full window, sorts the days, and clears it when switched off', () => {
        const draft = draftFromOverview(overview())
        draft.autoSleepScheduleEnabled = true
        draft.autoSleepScheduleTimezone = ' Europe/Paris '
        draft.autoSleepScheduleStart = '22:00'
        draft.autoSleepScheduleEnd = '06:00'
        draft.autoSleepScheduleDays = [5, 1, 3]

        const body = draftToSaveBody(draft)
        expect(body.builderConfig?.autoSleep).toEqual({
            enabled: true,
            schedule: {
                timezone: 'Europe/Paris',
                start: '22:00',
                end: '06:00',
                days: [1, 3, 5],
            },
        })

        draft.autoSleepScheduleEnabled = false
        expect(
            draftToSaveBody(draft).builderConfig?.autoSleep
        ).not.toHaveProperty('schedule')
    })

    it('saves an environment schedule override and omits an inherited one', () => {
        const draft = draftFromOverview(overview())
        draft.environmentAutoSleep.preview = {
            enabled: true,
            idleSeconds: 300,
            schedule: {
                timezone: 'America/New_York',
                start: '20:00',
                end: '08:00',
                days: [1, 2, 3, 4, 5],
            },
        }

        expect(
            draftToSaveBody(draft).builderConfig?.environmentAutoSleep?.preview
        ).toEqual({
            enabled: true,
            idleSeconds: 300,
            schedule: {
                timezone: 'America/New_York',
                start: '20:00',
                end: '08:00',
                days: [1, 2, 3, 4, 5],
            },
        })

        draft.environmentAutoSleep.preview = {
            enabled: true,
            idleSeconds: 300,
            schedule: null,
        }
        expect(
            draftToSaveBody(draft).builderConfig?.environmentAutoSleep?.preview
        ).not.toHaveProperty('schedule')
    })
})
