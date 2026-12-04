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
            policy: {
                enabled: true,
                idleSeconds: null,
                schedule: null,
                applyTo: 'previews',
            },
            perEnvironment: {},
        },
        autoscaling: {
            enabled: false,
            minReplicas: 1,
            maxReplicas: 10,
            targetCpuPercent: null,
            targetMemoryPercent: null,
            cooldownSeconds: 300,
        },
        securityScan: {
            enabled: false,
            severityThreshold: 'high',
            failOnScannerError: true,
        },
        imageAutoUpdate: {
            policy: { enabled: false, intervalSeconds: 3600 },
            status: {
                lastCheckedAt: null,
                lastDigest: null,
                lastAction: null,
                reason: null,
            },
            supported: true,
            sourceImage: 'ghcr.io/acme/app:latest',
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
            applyTo: null,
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
            applyTo: 'previews',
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

    it('saves the service scope and clears a per-environment override', () => {
        const saved = overview()
        saved.autoSleep.policy.applyTo = 'all'
        const draft = draftFromOverview(saved)

        expect(draft.autoSleepApplyTo).toBe('all')

        draft.autoSleepApplyTo = 'previews'
        expect(draftToSaveBody(draft).builderConfig?.autoSleep).toEqual({
            enabled: true,
            applyTo: 'previews',
        })

        draft.environmentAutoSleep.preview = {
            enabled: true,
            idleSeconds: 300,
            applyTo: 'all',
            schedule: null,
        }
        expect(
            draftToSaveBody(draft).builderConfig?.environmentAutoSleep?.preview
        ).toEqual({
            enabled: true,
            idleSeconds: 300,
            applyTo: 'all',
        })

        draft.environmentAutoSleep.preview.applyTo = null
        expect(
            draftToSaveBody(draft).builderConfig?.environmentAutoSleep?.preview
        ).not.toHaveProperty('applyTo')
    })

    it('saves the autoscaling policy and nulls unused targets', () => {
        const draft = draftFromOverview(overview())
        draft.autoscalingEnabled = true
        draft.autoscalingMinReplicas = 2
        draft.autoscalingMaxReplicas = 6
        draft.autoscalingTargetCpuPercent = 70
        draft.autoscalingTargetMemoryPercent = 0
        draft.autoscalingCooldownSeconds = 120

        expect(validateRuntimeDraft(draft).autoscaling).toBeUndefined()
        expect(draftToSaveBody(draft).builderConfig?.autoscaling).toEqual({
            enabled: true,
            minReplicas: 2,
            maxReplicas: 6,
            targetCpuPercent: 70,
            targetMemoryPercent: null,
            cooldownSeconds: 120,
        })
    })

    it('refuses impossible autoscaling bounds and a missing target', () => {
        const draft = draftFromOverview(overview())
        draft.autoscalingEnabled = true
        expect(validateRuntimeDraft(draft).autoscaling).toContain(
            'CPU or memory target'
        )

        draft.autoscalingTargetCpuPercent = 70
        draft.autoscalingMinReplicas = 5
        draft.autoscalingMaxReplicas = 2
        expect(validateRuntimeDraft(draft).autoscaling).toContain(
            'must not exceed'
        )
    })

    it('saves an environment schedule override and omits an inherited one', () => {
        const draft = draftFromOverview(overview())
        draft.environmentAutoSleep.preview = {
            enabled: true,
            idleSeconds: 300,
            applyTo: null,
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
            applyTo: null,
            schedule: null,
        }
        expect(
            draftToSaveBody(draft).builderConfig?.environmentAutoSleep?.preview
        ).not.toHaveProperty('schedule')
    })
})

describe('image security scan draft (FEAT-067)', () => {
    it('seeds the editor from the saved policy', () => {
        const saved = overview()
        saved.securityScan = {
            enabled: true,
            severityThreshold: 'medium',
            failOnScannerError: false,
        }

        const draft = draftFromOverview(saved)

        expect(draft.securityScanEnabled).toBe(true)
        expect(draft.securityScanThreshold).toBe('medium')
        expect(draft.securityScanFailOnScannerError).toBe(false)
    })

    it('round-trips the policy on save', () => {
        const draft = draftFromOverview(overview())
        draft.securityScanEnabled = true
        draft.securityScanThreshold = 'critical'
        draft.securityScanFailOnScannerError = true

        expect(draftToSaveBody(draft).builderConfig?.securityScan).toEqual({
            enabled: true,
            severityThreshold: 'critical',
            failOnScannerError: true,
        })
    })
})

describe('image auto-update draft (FEAT-069)', () => {
    it('seeds the editor from the saved policy', () => {
        const saved = overview()
        saved.imageAutoUpdate.policy = {
            enabled: true,
            intervalSeconds: 900,
        }

        const draft = draftFromOverview(saved)

        expect(draft.imageAutoUpdateEnabled).toBe(true)
        expect(draft.imageAutoUpdateIntervalSeconds).toBe(900)
    })

    it('refuses an interval below the runtime minimum', () => {
        const draft = draftFromOverview(overview())
        draft.imageAutoUpdateIntervalSeconds = 60

        expect(validateRuntimeDraft(draft).imageAutoUpdate).toContain('300')
    })

    it('round-trips the policy on save', () => {
        const draft = draftFromOverview(overview())
        draft.imageAutoUpdateEnabled = true
        draft.imageAutoUpdateIntervalSeconds = 1800

        expect(draftToSaveBody(draft).builderConfig?.imageAutoUpdate).toEqual({
            enabled: true,
            intervalSeconds: 1800,
        })
    })
})
