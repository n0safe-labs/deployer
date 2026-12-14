import { describe, expect, it, vi } from 'vitest'

// The pure draft helpers live beside the query hooks, which import the API
// client and the toast layer. Neither is exercised here; stubbing them keeps
// this a Node test of the draft model (the config has no DOM).
vi.mock('@/lib/orpc', () => ({ orpc: {}, orpcClient: {} }))
vi.mock('@/lib/query/use-mutation-toast', () => ({ useMutationToast: vi.fn() }))
vi.mock('@/lib/query/invalidation/invalidation', () => ({
    defineInvalidations: vi.fn(),
    wrapWithInvalidations: vi.fn(),
}))
vi.mock('../endpoints', () => ({ serviceConfigEndpoints: {} }))
vi.mock('../invalidations', () => ({ serviceConfigInvalidations: {} }))

import {
    serviceRuntimeSaveBodySchema,
    type ServiceRuntimeOverview,
} from '@deployer/bff-contracts'

import {
    draftFromOverview,
    draftToBuilderConfigYaml,
    draftToSaveBody,
    parsePlacementConstraintText,
    preferredSleepEnvironment,
    sleepConfirmation,
    sleepPreviewBody,
    SleepTargetRequiredError,
    validateRuntimeDraft,
} from './runtime-hooks'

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
        scheduling: {
            placement: { constraints: [], strategy: null },
            updateConfig: {
                parallelism: null,
                delayMs: null,
                monitorMs: null,
                order: null,
                failureAction: null,
                maxFailureRatio: null,
            },
            stopGraceSeconds: null,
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

describe('sleep target', () => {
    const env = (name: string, kind?: string) => ({
        name,
        ...(kind === undefined ? {} : { kind }),
    })

    it('never preselects production and prefers a preview', () => {
        expect(
            preferredSleepEnvironment([
                env('production', 'stable'),
                env('staging', 'stable'),
                env('pr-42', 'preview'),
                env('qa', 'stable'),
            ])
        ).toEqual(env('pr-42', 'preview'))

        expect(
            preferredSleepEnvironment([
                env('production', 'stable'),
                env('staging', 'stable'),
                env('qa', 'stable'),
            ])
        ).toEqual(env('staging', 'stable'))

        expect(
            preferredSleepEnvironment([
                env('production', 'stable'),
                env('development', 'stable'),
                env('qa', 'stable'),
            ])
        ).toEqual(env('development', 'stable'))

        expect(
            preferredSleepEnvironment([
                env('production', 'stable'),
                env('qa', 'stable'),
            ])
        ).toEqual(env('qa', 'stable'))

        expect(
            preferredSleepEnvironment([env('production', 'stable')])
        ).toBeNull()
        expect(preferredSleepEnvironment([])).toBeNull()
    })

    it('requires production to be named and names any other environment', () => {
        expect(sleepConfirmation(null)).toBeNull()

        const production = sleepConfirmation(env('production', 'stable'))
        expect(production?.tone).toBe('danger')
        expect(production?.title).toContain('production')
        expect(production?.consequence).toContain(
            'newest successful production deployment'
        )
        expect(production?.consequence).toContain(
            'Traffic to production goes down'
        )
        expect(production?.confirmPhrase).toBe('production')

        const preview = sleepConfirmation(env('pr-42', 'preview'))
        expect(preview?.tone).toBe('default')
        expect(preview?.title).toContain('pr-42')
        expect(preview?.consequence).toContain(
            'newest successful deployment in pr-42'
        )
        expect(preview?.confirmPhrase).toBeUndefined()
    })

    it('refuses a blank target before any request', () => {
        expect(() => sleepPreviewBody('   ')).toThrow(SleepTargetRequiredError)
        expect(sleepPreviewBody('  pr-42 ')).toEqual({ environment: 'pr-42' })
        expect(sleepPreviewBody('production')).toEqual({
            environment: 'production',
        })
        expect(sleepPreviewBody('production', true)).toEqual({
            environment: 'production',
            confirmProduction: true,
        })
    })

    it('cannot stop production from an unqualified sleep', () => {
        // The UI can only preselect a non-production environment; when production is
        // the only one, there is no default target at all.
        expect(
            preferredSleepEnvironment([env('production', 'stable')])
        ).toBeNull()
        // And the mutation refuses an empty target before sending a request, so
        // `body: {}` (the old "newest of any environment" call) cannot be built.
        expect(() => sleepPreviewBody('')).toThrow(SleepTargetRequiredError)
        // Reaching production is possible, but only by naming it explicitly.
        expect(
            sleepConfirmation(env('production', 'stable'))?.confirmPhrase
        ).toBe('production')
    })
})

describe('environment override maps', () => {
    it('keeps stored environments outside the legacy four', () => {
        const saved = overview()
        saved.deploymentStrategy.perEnvironment = { qa: 'canary' }
        saved.autoSleep.perEnvironment = {
            qa: {
                enabled: true,
                idleSeconds: 120,
                applyTo: 'all',
                schedule: null,
            },
        }

        const draft = draftFromOverview(saved)

        expect(draft.environmentStrategies.qa).toBe('canary')
        expect(draft.environmentAutoSleep.qa).toMatchObject({
            enabled: true,
            idleSeconds: 120,
            applyTo: 'all',
        })

        const body = draftToSaveBody(draft)
        expect(body.builderConfig?.environmentStrategies).toEqual({
            qa: 'canary',
        })
        expect(body.builderConfig?.environmentAutoSleep?.qa).toEqual({
            enabled: true,
            idleSeconds: 120,
            applyTo: 'all',
        })
    })

    it('seeds the server order first, then extra stored keys', () => {
        const saved = overview()
        saved.deploymentStrategy.perEnvironment = {
            qa: 'rolling',
            staging: 'canary',
        }
        saved.autoSleep.perEnvironment = {
            qa: {
                enabled: false,
                idleSeconds: null,
                applyTo: null,
                schedule: null,
            },
        }

        const draft = draftFromOverview(saved, ['production', 'staging'])

        expect(Object.keys(draft.environmentStrategies)).toEqual([
            'production',
            'staging',
            'qa',
        ])
        expect(Object.keys(draft.environmentAutoSleep)).toEqual([
            'production',
            'staging',
            'qa',
        ])
    })
})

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

describe('advanced scheduling draft (FEAT-045)', () => {
    it('seeds placement, update config and stop grace from the service read', () => {
        const saved = overview()
        saved.scheduling = {
            placement: {
                constraints: [
                    'node.labels.zone == eu-west',
                    'node.role != manager',
                ],
                strategy: 'none',
            },
            updateConfig: {
                parallelism: 2,
                delayMs: 1000,
                monitorMs: 500,
                order: 'stop-first',
                failureAction: 'pause',
                maxFailureRatio: 0.25,
            },
            stopGraceSeconds: 45,
        }

        const draft = draftFromOverview(saved)

        expect(draft.placementConstraints).toBe(
            'node.labels.zone == eu-west\nnode.role != manager'
        )
        expect(draft.placementStrategy).toBe('none')
        expect(draft.updateParallelism).toBe(2)
        expect(draft.updateDelayMs).toBe(1000)
        expect(draft.updateMonitorMs).toBe(500)
        expect(draft.updateOrder).toBe('stop-first')
        expect(draft.updateFailureAction).toBe('pause')
        expect(draft.updateMaxFailureRatio).toBe(0.25)
        expect(draft.gracefulShutdownSeconds).toBe(45)
    })

    it('parses one constraint per line and ignores blank lines', () => {
        expect(
            parsePlacementConstraintText(
                '\n  node.labels.zone == eu-west  \n\nnode.role == worker\n'
            )
        ).toEqual({
            constraints: ['node.labels.zone == eu-west', 'node.role == worker'],
            error: null,
        })
    })

    it('refuses more than 20 constraints or one over 300 characters', () => {
        const many = Array.from(
            { length: 21 },
            (_, index) => `node.labels.x${String(index)} == y`
        ).join('\n')
        expect(parsePlacementConstraintText(many).error).toContain('20')

        const long = parsePlacementConstraintText(
            `node.labels.zone == ${'a'.repeat(300)}`
        )
        expect(long.error).toContain('300')

        const draft = draftFromOverview(overview())
        draft.placementConstraints = many
        expect(validateRuntimeDraft(draft).placement).toContain('20')
    })

    it('refuses impossible update values and an out-of-range stop grace', () => {
        const draft = draftFromOverview(overview())
        draft.updateParallelism = 0
        expect(validateRuntimeDraft(draft).update).toContain('1 and 100')

        draft.updateParallelism = 1
        draft.updateMaxFailureRatio = 1.5
        expect(validateRuntimeDraft(draft).update).toContain('0 and 1')

        draft.updateMaxFailureRatio = 0
        draft.updateMonitorMs = 4_000_000
        expect(validateRuntimeDraft(draft).update).toContain('3600000')

        draft.updateMonitorMs = null
        draft.gracefulShutdownSeconds = 601
        expect(validateRuntimeDraft(draft).gracefulShutdown).toContain('600')
    })

    it('saves the scheduler fields and passes the save contract', () => {
        const draft = draftFromOverview(overview())
        draft.placementConstraints =
            'node.labels.zone == eu-west\nnode.role != manager'
        draft.placementStrategy = 'spread'
        draft.updateParallelism = 3
        draft.updateDelayMs = 1000
        draft.updateMonitorMs = 5000
        draft.updateOrder = 'start-first'
        draft.updateFailureAction = 'rollback'
        draft.updateMaxFailureRatio = 0.1
        draft.gracefulShutdownSeconds = 45

        const body = draftToSaveBody(draft)

        expect(body.placement).toEqual({
            constraints: [
                'node.labels.zone == eu-west',
                'node.role != manager',
            ],
            strategy: 'spread',
        })
        expect(body.updateConfig).toEqual({
            parallelism: 3,
            delayMs: 1000,
            monitorMs: 5000,
            order: 'start-first',
            failureAction: 'rollback',
            maxFailureRatio: 0.1,
        })
        expect(body.stopGraceSeconds).toBe(45)
        expect(body.builderConfig?.gracefulShutdownSeconds).toBe(45)
        expect(serviceRuntimeSaveBodySchema.safeParse(body).success).toBe(true)
    })

    it('clears a stored override by omitting it from the sent objects', () => {
        const draft = draftFromOverview(overview())
        draft.placementConstraints = ''
        draft.placementStrategy = ''
        draft.updateParallelism = null
        draft.updateOrder = ''
        draft.updateFailureAction = ''
        draft.updateMaxFailureRatio = null
        draft.updateDelayMs = null
        draft.updateMonitorMs = null

        const body = draftToSaveBody(draft)

        expect(body.placement).toEqual({ constraints: [] })
        expect(body.updateConfig).toEqual({})
        expect(serviceRuntimeSaveBodySchema.safeParse(body).success).toBe(true)
    })

    it('renders the exact builderConfig payload as YAML', () => {
        const draft = draftFromOverview(overview())
        draft.placementConstraints = 'node.labels.zone == eu-west'
        draft.placementStrategy = 'none'
        draft.updateParallelism = 2
        draft.updateDelayMs = 250
        draft.updateMonitorMs = 1000
        draft.updateOrder = 'stop-first'
        draft.updateFailureAction = 'pause'
        draft.updateMaxFailureRatio = 0.2
        draft.gracefulShutdownSeconds = 45

        const yaml = draftToBuilderConfigYaml(draft)

        expect(yaml).toContain('placement:')
        expect(yaml).toContain('"node.labels.zone == eu-west"')
        expect(yaml).toContain('strategy: none')
        expect(yaml).toContain('updateConfig:')
        expect(yaml).toContain('parallelism: 2')
        expect(yaml).toContain('delayMs: 250')
        expect(yaml).toContain('monitorMs: 1000')
        expect(yaml).toContain('order: stop-first')
        expect(yaml).toContain('failureAction: pause')
        expect(yaml).toContain('maxFailureRatio: 0.2')
        expect(yaml).toContain('gracefulShutdownSeconds: 45')
    })
})

describe('advanced scheduling save contract bounds', () => {
    it('accepts the bounded shape and rejects each out-of-range value', () => {
        expect(
            serviceRuntimeSaveBodySchema.safeParse({
                placement: { constraints: [], strategy: 'spread' },
                updateConfig: {
                    parallelism: 1,
                    delayMs: 0,
                    monitorMs: 0,
                    order: 'start-first',
                    failureAction: 'continue',
                    maxFailureRatio: 1,
                },
                stopGraceSeconds: 0,
            }).success
        ).toBe(true)

        const tooMany = Array.from(
            { length: 21 },
            (_, index) => `node.labels.x${String(index)} == y`
        )
        expect(
            serviceRuntimeSaveBodySchema.safeParse({
                placement: { constraints: tooMany },
            }).success
        ).toBe(false)
        expect(
            serviceRuntimeSaveBodySchema.safeParse({
                placement: { constraints: [''] },
            }).success
        ).toBe(false)
        expect(
            serviceRuntimeSaveBodySchema.safeParse({
                placement: { constraints: ['a'.repeat(301)] },
            }).success
        ).toBe(false)
        expect(
            serviceRuntimeSaveBodySchema.safeParse({
                updateConfig: { parallelism: 0 },
            }).success
        ).toBe(false)
        expect(
            serviceRuntimeSaveBodySchema.safeParse({
                updateConfig: { delayMs: -1 },
            }).success
        ).toBe(false)
        expect(
            serviceRuntimeSaveBodySchema.safeParse({
                updateConfig: { order: 'sideways' },
            }).success
        ).toBe(false)
        expect(
            serviceRuntimeSaveBodySchema.safeParse({
                updateConfig: { failureAction: 'explode' },
            }).success
        ).toBe(false)
        expect(
            serviceRuntimeSaveBodySchema.safeParse({
                updateConfig: { maxFailureRatio: 1.1 },
            }).success
        ).toBe(false)
        expect(
            serviceRuntimeSaveBodySchema.safeParse({ stopGraceSeconds: 601 })
                .success
        ).toBe(false)
        expect(
            serviceRuntimeSaveBodySchema.safeParse({ stopGraceSeconds: -1 })
                .success
        ).toBe(false)
    })
})
