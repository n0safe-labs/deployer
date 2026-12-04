import { Effect } from 'effect'
import { describe, expect, it, vi } from 'vitest'

import { provideTo } from '@n0safe-labs/effect-core'

import { ProjectsWriteService } from '../../projects/services/projects-write.service'
import { ScreenReadService } from '../../shared/services/screen-read.service'
import { ServiceRuntimeNoSuccessfulReleaseError } from '../service-runtime.errors'
import { ServiceRuntimeClientsPort } from '../service-runtime.ports'

import { ServiceRuntimeService } from './service-runtime.service'

import type { ProjectsWriteServiceShape } from '../../projects/services/projects-write.service'
import type { ScreenReadServiceShape } from '../../shared/services/screen-read.service'

/**
 * Restarting a service: what the BFF asks of the runtime.
 *
 * The runtime has no service-level restart. `retry` only accepts failed or cancelled
 * deployments, so the BFF finds the latest SUCCESS and asks `rollback` to replay it —
 * same sealed manifest, same recorded image, no build. These cases pin that choice,
 * the conflict when there is nothing to replay, and that a runtime refusal is not
 * swallowed.
 */
const SERVICE_ID = '11111111-1111-4111-8111-111111111111'
const SOURCE_ID = '22222222-2222-4222-8222-222222222222'
const RESTART_ID = '33333333-3333-4333-8333-333333333333'

function makeService(
    options: {
        list?: ReturnType<typeof vi.fn>
        rollback?: ReturnType<typeof vi.fn>
        findById?: ReturnType<typeof vi.fn>
    } = {}
) {
    const list =
        options.list ??
        vi.fn(() =>
            Effect.succeed({
                data: [{ id: SOURCE_ID, status: 'success' as const }],
            })
        )
    const rollback =
        options.rollback ??
        vi.fn(() =>
            Effect.succeed({
                rollbackDeploymentId: RESTART_ID,
                message: 'Rollback deployment queued successfully',
            })
        )
    const findById =
        options.findById ??
        vi.fn(() =>
            Effect.succeed({ id: RESTART_ID, status: 'queued' as const })
        )

    const service = provideTo(new ServiceRuntimeService.live(), (effect) =>
        effect.pipe(
            Effect.provideService(ServiceRuntimeClientsPort, {
                effectFor: () => ({ list, rollback, findById }),
            } as unknown as ServiceRuntimeClientsPort['Service'])
        )
    )
    // `provideTo` leaves the tier client's own requirements in the effect's type;
    // the fake above stands in for it, so the handle is typed by what a test calls.
    const handle = service as unknown as {
        restart: (serviceId: string) => Effect.Effect<
            {
                releaseId: string
                status: string
                message: string
            },
            unknown
        >
    }
    return { service: handle, list, rollback, findById }
}

describe('restart', () => {
    it('replays the latest successful release and does not ask the runtime to build', async () => {
        const { service, list, rollback, findById } = makeService()

        const answer = await Effect.runPromise(service.restart(SERVICE_ID))

        expect(list).toHaveBeenCalledWith({
            query: {
                limit: 1,
                offset: 0,
                sortBy: 'createdAt',
                sortDirection: 'desc',
                filter: {
                    serviceId: { operator: 'eq', value: SERVICE_ID },
                    status: { operator: 'eq', value: 'success' },
                },
            },
        })
        expect(rollback).toHaveBeenCalledWith({
            params: { id: SOURCE_ID },
            body: {
                targetDeploymentId: SOURCE_ID,
                reason: 'Restart requested from the service Runtime tab',
            },
        })
        expect(findById).toHaveBeenCalledWith({ params: { id: RESTART_ID } })
        expect(answer).toEqual({
            releaseId: RESTART_ID,
            status: 'queued',
            message: `Redeployed the last successful release (${SOURCE_ID}); no build ran.`,
        })
    })

    it('answers a conflict instead of queueing a fresh build when nothing succeeded', async () => {
        const { service, rollback } = makeService({
            list: vi.fn(() => Effect.succeed({ data: [] })),
        })

        const error = await Effect.runPromise(
            Effect.flip(service.restart(SERVICE_ID))
        )

        expect(error).toBeInstanceOf(ServiceRuntimeNoSuccessfulReleaseError)
        expect(rollback).not.toHaveBeenCalled()
    })

    it('surfaces a runtime refusal unchanged', async () => {
        const refusal = new Error(
            'Deployment image was pruned; it cannot be replayed'
        )
        const { service } = makeService({
            rollback: vi.fn(() => Effect.fail(refusal)),
        })

        const error = await Effect.runPromise(
            Effect.flip(service.restart(SERVICE_ID))
        )

        expect(error).toBe(refusal)
    })
})

const SCHEDULE = {
    timezone: 'Europe/Paris',
    start: '22:00',
    end: '06:00',
    days: [1, 2, 3, 4, 5],
}

function makeRuntimeService(options: {
    service?: Record<string, unknown> | null
    updateService?: ReturnType<typeof vi.fn>
}) {
    const updateService =
        options.updateService ?? vi.fn(() => Effect.succeed({ id: SERVICE_ID }))
    const reads = {
        findService: vi.fn(() =>
            Effect.succeed(
                options.service === undefined ? null : options.service
            )
        ),
    } as unknown as ScreenReadServiceShape
    const writes = {
        updateService,
    } as unknown as ProjectsWriteServiceShape

    const service = provideTo(new ServiceRuntimeService.live(), (effect) =>
        effect.pipe(
            Effect.provideService(ScreenReadService, reads),
            Effect.provideService(ProjectsWriteService, writes)
        )
    ) as unknown as {
        overview: (serviceId: string) => Effect.Effect<{
            autoSleep: {
                policy: {
                    enabled: boolean
                    idleSeconds: number | null
                    schedule: typeof SCHEDULE | null
                    applyTo: 'previews' | 'all'
                }
                perEnvironment: Record<
                    string,
                    {
                        enabled: boolean
                        idleSeconds: number | null
                        schedule: typeof SCHEDULE | null
                        applyTo: 'previews' | 'all' | null
                    }
                >
            }
            autoscaling: {
                enabled: boolean
                minReplicas: number
                maxReplicas: number
                targetCpuPercent: number | null
                targetMemoryPercent: number | null
                cooldownSeconds: number
            }
            securityScan: {
                enabled: boolean
                severityThreshold: string
                failOnScannerError: boolean
            }
        }>
        save: (
            serviceId: string,
            body: Record<string, unknown>
        ) => Effect.Effect<unknown>
    }
    return { service, updateService }
}

describe('auto-sleep schedule', () => {
    it('reads the service and per-environment windows into the overview', async () => {
        const { service } = makeRuntimeService({
            service: {
                id: SERVICE_ID,
                name: 'api',
                type: 'application',
                port: 3000,
                replicas: 1,
                builderConfig: {
                    autoSleep: {
                        enabled: true,
                        idleSeconds: 900,
                        schedule: SCHEDULE,
                    },
                    environmentAutoSleep: {
                        preview: {
                            enabled: true,
                            idleSeconds: 300,
                            schedule: {
                                ...SCHEDULE,
                                timezone: 'America/New_York',
                            },
                        },
                    },
                },
            },
        })

        const answer = await Effect.runPromise(service.overview(SERVICE_ID))

        expect(answer.autoSleep.policy).toEqual({
            enabled: true,
            idleSeconds: 900,
            schedule: SCHEDULE,
            applyTo: 'previews',
        })
        expect(answer.autoSleep.perEnvironment.preview).toEqual({
            enabled: true,
            idleSeconds: 300,
            schedule: {
                ...SCHEDULE,
                timezone: 'America/New_York',
            },
            applyTo: null,
        })
    })

    it('writes a schedule on save and clears it when the body omits it', async () => {
        const { service, updateService } = makeRuntimeService({})

        await Effect.runPromise(
            service.save(SERVICE_ID, {
                builderConfig: {
                    autoSleep: { enabled: true, schedule: SCHEDULE },
                    environmentAutoSleep: {
                        preview: {
                            enabled: true,
                            idleSeconds: 300,
                            schedule: SCHEDULE,
                        },
                    },
                },
            })
        )
        expect(updateService).toHaveBeenLastCalledWith(SERVICE_ID, {
            builderConfig: {
                autoSleep: { enabled: true, schedule: SCHEDULE },
                environmentAutoSleep: {
                    preview: {
                        enabled: true,
                        idleSeconds: 300,
                        schedule: SCHEDULE,
                    },
                },
            },
        })

        await Effect.runPromise(
            service.save(SERVICE_ID, {
                builderConfig: {
                    autoSleep: { enabled: true, schedule: null },
                    environmentAutoSleep: {
                        preview: {
                            enabled: true,
                            idleSeconds: 300,
                            schedule: null,
                        },
                    },
                },
            })
        )
        expect(updateService).toHaveBeenLastCalledWith(SERVICE_ID, {
            builderConfig: {
                autoSleep: { enabled: true },
                environmentAutoSleep: {
                    preview: { enabled: true, idleSeconds: 300 },
                },
            },
        })
    })

    it('round-trips the applyTo scope on save', async () => {
        const { service, updateService } = makeRuntimeService({})

        await Effect.runPromise(
            service.save(SERVICE_ID, {
                builderConfig: {
                    autoSleep: { enabled: true, applyTo: 'all' },
                    environmentAutoSleep: {
                        preview: { enabled: true, applyTo: 'previews' },
                    },
                },
            })
        )

        expect(updateService).toHaveBeenLastCalledWith(SERVICE_ID, {
            builderConfig: {
                autoSleep: { enabled: true, applyTo: 'all' },
                environmentAutoSleep: {
                    preview: { enabled: true, applyTo: 'previews' },
                },
            },
        })
    })

    it('omits a null environment applyTo so it inherits the service scope', async () => {
        const { service, updateService } = makeRuntimeService({})

        await Effect.runPromise(
            service.save(SERVICE_ID, {
                builderConfig: {
                    environmentAutoSleep: {
                        preview: { enabled: true, applyTo: null },
                    },
                },
            })
        )

        expect(updateService).toHaveBeenLastCalledWith(SERVICE_ID, {
            builderConfig: {
                environmentAutoSleep: {
                    preview: { enabled: true },
                },
            },
        })
    })

    it('round-trips the service autoscaling policy', async () => {
        const { service, updateService } = makeRuntimeService({
            service: {
                id: SERVICE_ID,
                name: 'api',
                type: 'application',
                port: 3000,
                replicas: 1,
                builderConfig: {
                    autoscaling: {
                        enabled: true,
                        minReplicas: 2,
                        maxReplicas: 6,
                        targetCpuPercent: 70,
                        cooldownSeconds: 120,
                    },
                },
            },
        })

        const answer = await Effect.runPromise(service.overview(SERVICE_ID))
        expect(answer.autoscaling).toEqual({
            enabled: true,
            minReplicas: 2,
            maxReplicas: 6,
            targetCpuPercent: 70,
            targetMemoryPercent: null,
            cooldownSeconds: 120,
        })

        await Effect.runPromise(
            service.save(SERVICE_ID, {
                builderConfig: {
                    autoscaling: {
                        enabled: true,
                        minReplicas: 2,
                        maxReplicas: 6,
                        targetCpuPercent: 70,
                        targetMemoryPercent: null,
                        cooldownSeconds: 120,
                    },
                },
            })
        )
        expect(updateService).toHaveBeenLastCalledWith(SERVICE_ID, {
            builderConfig: {
                autoscaling: {
                    enabled: true,
                    minReplicas: 2,
                    maxReplicas: 6,
                    targetCpuPercent: 70,
                    cooldownSeconds: 120,
                },
            },
        })
    })
})

describe('image security scan policy (FEAT-067)', () => {
    it('reads the stored policy and the disabled defaults', async () => {
        const saved = await Effect.runPromise(
            makeRuntimeService({
                service: {
                    id: SERVICE_ID,
                    name: 'api',
                    type: 'application',
                    port: 3000,
                    replicas: 1,
                    builderConfig: {
                        securityScan: {
                            enabled: true,
                            severityThreshold: 'medium',
                            failOnScannerError: false,
                        },
                    },
                },
            }).service.overview(SERVICE_ID)
        )
        expect(saved.securityScan).toEqual({
            enabled: true,
            severityThreshold: 'medium',
            failOnScannerError: false,
        })

        const defaults = await Effect.runPromise(
            makeRuntimeService({
                service: {
                    id: SERVICE_ID,
                    name: 'api',
                    type: 'application',
                    port: 3000,
                    replicas: 1,
                    builderConfig: {},
                },
            }).service.overview(SERVICE_ID)
        )
        expect(defaults.securityScan).toEqual({
            enabled: false,
            severityThreshold: 'high',
            failOnScannerError: true,
        })
    })

    it('round-trips the policy on save', async () => {
        const { service, updateService } = makeRuntimeService({})

        await Effect.runPromise(
            service.save(SERVICE_ID, {
                builderConfig: {
                    securityScan: {
                        enabled: true,
                        severityThreshold: 'critical',
                        failOnScannerError: true,
                    },
                },
            })
        )

        expect(updateService).toHaveBeenLastCalledWith(SERVICE_ID, {
            builderConfig: {
                securityScan: {
                    enabled: true,
                    severityThreshold: 'critical',
                    failOnScannerError: true,
                },
            },
        })
    })

    it('keeps an enabled gate enabled when only the threshold is malformed', async () => {
        const answer = await Effect.runPromise(
            makeRuntimeService({
                service: {
                    id: SERVICE_ID,
                    name: 'api',
                    type: 'application',
                    port: 3000,
                    replicas: 1,
                    builderConfig: {
                        securityScan: {
                            enabled: true,
                            severityThreshold: 'severe',
                        },
                    },
                },
            }).service.overview(SERVICE_ID)
        )

        expect(answer.securityScan).toEqual({
            enabled: true,
            severityThreshold: 'high',
            failOnScannerError: true,
        })
    })
})
