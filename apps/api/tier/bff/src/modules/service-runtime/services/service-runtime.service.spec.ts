import { Effect } from 'effect'
import { describe, expect, it, vi } from 'vitest'

import { provideTo } from '@n0safe-labs/effect-core'

import { ProjectsWriteService } from '../../projects/services/projects-write.service'
import { ScreenReadService } from '../../../shared/screen-read/services/screen-read.service'
import {
    ServiceRuntimeEnvironmentNotComparableError,
    ServiceRuntimeNoSuccessfulReleaseError,
} from '../service-runtime.errors'
import { ServiceRuntimeClientsPort } from '../service-runtime.clients.port'

import { ServiceRuntimeService } from './service-runtime.service'

import type { ProjectsWriteServiceShape } from '../../projects/services/projects-write.service'
import type { ScreenReadServiceShape } from '../../../shared/screen-read/services/screen-read.service'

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
const ENV_ID = '44444444-4444-4444-8444-444444444444'

/** What the runtime answers for a comparable environment with one env change. */
const redeployStatusAnswer = {
    serviceId: SERVICE_ID,
    environment: 'Production',
    environmentId: ENV_ID,
    needed: true,
    currentHash: 'current',
    deployedHash: 'deployed',
    changes: [
        { kind: 'environment' as const, key: 'API_TOKEN' },
        { kind: 'config' as const, key: 'port' },
    ],
    truncated: false,
    deployedDeploymentId: SOURCE_ID,
    deployedAt: '2026-01-01T00:00:00.000Z',
    reason: 'Saved environment differs from the release in force',
}

function makeService(
    options: {
        list?: ReturnType<typeof vi.fn>
        redeployStatus?: ReturnType<typeof vi.fn>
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
    const redeployStatus =
        options.redeployStatus ??
        vi.fn(() => Effect.succeed(redeployStatusAnswer))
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
                effectFor: () => ({
                    list,
                    redeployStatus,
                    rollback,
                    findById,
                }),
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
        applyEnvironmentChanges: (
            serviceId: string,
            environmentId: string
        ) => Effect.Effect<
            {
                releaseId: string
                status: string
                environment: string
                affectedKeys: number
                message: string
            },
            unknown
        >
    }
    return { service: handle, list, redeployStatus, rollback, findById }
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

describe('applyEnvironmentChanges', () => {
    it('redeploys the release in force for the environment and carries the reason', async () => {
        const { service, redeployStatus, rollback, findById, list } =
            makeService()

        const answer = await Effect.runPromise(
            service.applyEnvironmentChanges(SERVICE_ID, ENV_ID)
        )

        expect(redeployStatus).toHaveBeenCalledWith({
            params: { id: SERVICE_ID, serviceId: SERVICE_ID },
            query: { environment: ENV_ID },
        })
        expect(rollback).toHaveBeenCalledWith({
            params: { id: SOURCE_ID },
            body: {
                targetDeploymentId: SOURCE_ID,
                // The reason is what the release timeline shows for this replay.
                reason: 'environment variables changed',
            },
        })
        // `redeployStatus` already named the release in force: no second list.
        expect(list).not.toHaveBeenCalled()
        expect(findById).toHaveBeenCalledWith({ params: { id: RESTART_ID } })
        expect(answer).toEqual({
            releaseId: RESTART_ID,
            status: 'queued',
            environment: 'Production',
            affectedKeys: 1,
            message:
                "Redeployed the release in force for 'Production'; no build ran.",
        })
    })

    it('answers a conflict when the environment cannot be compared', async () => {
        const { service, rollback } = makeService({
            redeployStatus: vi.fn(() =>
                Effect.succeed({
                    ...redeployStatusAnswer,
                    needed: null,
                    deployedDeploymentId: null,
                    reason: 'This environment has no sealed plan to compare',
                })
            ),
        })

        const error = await Effect.runPromise(
            Effect.flip(service.applyEnvironmentChanges(SERVICE_ID, ENV_ID))
        )

        expect(error).toBeInstanceOf(
            ServiceRuntimeEnvironmentNotComparableError
        )
        expect((error as Error).message).toBe(
            'This environment has no sealed plan to compare'
        )
        expect(rollback).not.toHaveBeenCalled()
    })

    it('answers a conflict when the environment has no successful release', async () => {
        const { service, rollback } = makeService({
            redeployStatus: vi.fn(() =>
                Effect.succeed({
                    ...redeployStatusAnswer,
                    deployedDeploymentId: null,
                })
            ),
        })

        const error = await Effect.runPromise(
            Effect.flip(service.applyEnvironmentChanges(SERVICE_ID, ENV_ID))
        )

        expect(error).toBeInstanceOf(ServiceRuntimeNoSuccessfulReleaseError)
        expect(rollback).not.toHaveBeenCalled()
    })

    it('surfaces a runtime refusal from the status read unchanged', async () => {
        const refusal = new Error(
            'Environment is frozen by a change freeze; redeploy refused'
        )
        const { service, rollback } = makeService({
            redeployStatus: vi.fn(() => Effect.fail(refusal)),
        })

        const error = await Effect.runPromise(
            Effect.flip(service.applyEnvironmentChanges(SERVICE_ID, ENV_ID))
        )

        expect(error).toBe(refusal)
        expect(rollback).not.toHaveBeenCalled()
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
            imageAutoUpdate: {
                policy: { enabled: boolean; intervalSeconds: number }
                status: {
                    lastCheckedAt: string | null
                    lastDigest: string | null
                    lastAction: string | null
                    reason: string | null
                }
                supported: boolean
                sourceImage: string | null
            }
            scheduling: {
                placement: {
                    constraints: string[]
                    strategy: 'spread' | 'none' | null
                }
                updateConfig: {
                    parallelism: number | null
                    delayMs: number | null
                    monitorMs: number | null
                    order: 'stop-first' | 'start-first' | null
                    failureAction: 'pause' | 'continue' | 'rollback' | null
                    maxFailureRatio: number | null
                }
                stopGraceSeconds: number | null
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

function makePlacementService(options: {
    builderConfig?: Record<string, unknown>
    nodes?: Record<string, unknown>[]
}) {
    const listNodes = vi.fn(() => Effect.succeed(options.nodes ?? []))
    const reads = {
        findService: vi.fn(() =>
            Effect.succeed({
                id: SERVICE_ID,
                name: 'api',
                type: 'application',
                port: 3000,
                replicas: 1,
                builderConfig: options.builderConfig ?? {},
            })
        ),
    } as unknown as ScreenReadServiceShape
    const service = provideTo(new ServiceRuntimeService.live(), (effect) =>
        effect.pipe(
            Effect.provideService(ScreenReadService, reads),
            Effect.provideService(ServiceRuntimeClientsPort, {
                effectFor: () => ({ listNodes }),
            } as unknown as ServiceRuntimeClientsPort['Service'])
        )
    ) as unknown as {
        placement: (serviceId: string) => Effect.Effect<{
            nodes: {
                id: string
                name: string
                schedulable: boolean
                eligible: boolean | null
            }[]
            constraints: string[]
            strategy: 'spread' | 'none' | null
            constraintsServed: boolean
        }>
    }
    return { service, listNodes }
}

function fleetNode(
    nodeId: string,
    labels: Record<string, string>,
    overrides: Record<string, unknown> = {}
) {
    return {
        nodeId,
        hostname: `${nodeId}.local`,
        swarmRole: 'worker' as const,
        availability: 'active' as const,
        state: 'active' as const,
        labels,
        ...overrides,
    }
}

describe('advanced scheduling save mapping (FEAT-045)', () => {
    it('writes placement, updateConfig and stop grace where the runtime reads them', async () => {
        const { service, updateService } = makeRuntimeService({})

        await Effect.runPromise(
            service.save(SERVICE_ID, {
                placement: {
                    constraints: [
                        'node.labels.zone == eu-west',
                        'node.role != manager',
                    ],
                    strategy: 'spread',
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
            })
        )

        expect(updateService).toHaveBeenLastCalledWith(SERVICE_ID, {
            builderConfig: {
                placement: {
                    constraints: [
                        'node.labels.zone == eu-west',
                        'node.role != manager',
                    ],
                    strategy: 'spread',
                },
                updateConfig: {
                    parallelism: 2,
                    delayMs: 1000,
                    monitorMs: 500,
                    order: 'stop-first',
                    failureAction: 'pause',
                    maxFailureRatio: 0.25,
                },
                // The runner's option is `stopGraceSeconds`; the saved key is
                // `gracefulShutdownSeconds`, the one the resolver reads.
                gracefulShutdownSeconds: 45,
            },
        })
    })

    it('preserves builderConfig keys the caller did not send', async () => {
        const { service, updateService } = makeRuntimeService({})

        await Effect.runPromise(
            service.save(SERVICE_ID, {
                builderConfig: { startCommand: 'bun start' },
                placement: { constraints: ['node.labels.zone == eu-west'] },
            })
        )

        expect(updateService).toHaveBeenLastCalledWith(SERVICE_ID, {
            builderConfig: {
                startCommand: 'bun start',
                placement: {
                    constraints: ['node.labels.zone == eu-west'],
                },
            },
        })
    })

    it('does not write a scheduler key that was omitted', async () => {
        const { service, updateService } = makeRuntimeService({})

        await Effect.runPromise(
            service.save(SERVICE_ID, { updateConfig: { parallelism: 3 } })
        )
        expect(updateService).toHaveBeenLastCalledWith(SERVICE_ID, {
            builderConfig: { updateConfig: { parallelism: 3 } },
        })

        await Effect.runPromise(
            service.save(SERVICE_ID, { stopGraceSeconds: 10 })
        )
        expect(updateService).toHaveBeenLastCalledWith(SERVICE_ID, {
            builderConfig: { gracefulShutdownSeconds: 10 },
        })

        await Effect.runPromise(service.save(SERVICE_ID, { replicas: 2 }))
        expect(updateService).toHaveBeenLastCalledWith(SERVICE_ID, {
            replicas: 2,
        })
    })
})

describe('advanced scheduling read (FEAT-045)', () => {
    it('reads the stored placement, update config and stop grace into the overview', async () => {
        const { service } = makeRuntimeService({
            service: {
                id: SERVICE_ID,
                name: 'api',
                type: 'application',
                port: 3000,
                replicas: 1,
                builderConfig: {
                    placement: {
                        constraints: [
                            'node.labels.zone == eu-west',
                            'node.role != manager',
                        ],
                        strategy: 'spread',
                    },
                    updateConfig: {
                        parallelism: 2,
                        delayMs: 1000,
                        monitorMs: 500,
                        order: 'stop-first',
                        failureAction: 'pause',
                        maxFailureRatio: 0.25,
                    },
                    gracefulShutdownSeconds: 45,
                },
            },
        })

        const answer = await Effect.runPromise(service.overview(SERVICE_ID))

        expect(answer.scheduling).toEqual({
            placement: {
                constraints: [
                    'node.labels.zone == eu-west',
                    'node.role != manager',
                ],
                strategy: 'spread',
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
        })
    })

    it('reads the disabled defaults and refuses out-of-range stored values', async () => {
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
        expect(defaults.scheduling).toEqual({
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
        })

        const invalid = await Effect.runPromise(
            makeRuntimeService({
                service: {
                    id: SERVICE_ID,
                    name: 'api',
                    type: 'application',
                    port: 3000,
                    replicas: 1,
                    builderConfig: {
                        placement: {
                            constraints: ['', 42],
                            strategy: 'packed',
                        },
                        updateConfig: {
                            parallelism: 0,
                            delayMs: -1,
                            monitorMs: 'soon',
                            order: 'sideways',
                            failureAction: 'explode',
                            maxFailureRatio: 2,
                        },
                        gracefulShutdownSeconds: 900,
                    },
                },
            }).service.overview(SERVICE_ID)
        )
        expect(invalid.scheduling).toEqual({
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
        })
    })

    it('returns the stored constraints and computes eligibility from node labels', async () => {
        const { service } = makePlacementService({
            builderConfig: {
                placement: {
                    constraints: ['node.labels.zone == eu-west'],
                    strategy: 'spread',
                },
            },
            nodes: [
                fleetNode('node-a', { zone: 'eu-west' }),
                fleetNode('node-b', { zone: 'us-east' }),
                fleetNode(
                    'node-c',
                    { zone: 'eu-west' },
                    {
                        availability: 'drain',
                    }
                ),
            ],
        })

        const answer = await Effect.runPromise(service.placement(SERVICE_ID))

        expect(answer.constraints).toEqual(['node.labels.zone == eu-west'])
        expect(answer.strategy).toBe('spread')
        expect(answer.constraintsServed).toBe(true)
        expect(
            answer.nodes.map((node) => ({
                id: node.id,
                schedulable: node.schedulable,
                eligible: node.eligible,
            }))
        ).toEqual([
            { id: 'node-a', schedulable: true, eligible: true },
            { id: 'node-b', schedulable: true, eligible: false },
            // Drained nodes take no new tasks, even when the label matches.
            { id: 'node-c', schedulable: false, eligible: false },
        ])
    })

    it('reports no verdict when a constraint cannot be evaluated', async () => {
        const { service } = makePlacementService({
            builderConfig: {
                placement: {
                    constraints: ['engine.labels.os == linux'],
                },
            },
            nodes: [fleetNode('node-a', { zone: 'eu-west' })],
        })

        const answer = await Effect.runPromise(service.placement(SERVICE_ID))

        expect(answer.constraints).toEqual(['engine.labels.os == linux'])
        expect(answer.strategy).toBeNull()
        expect(answer.nodes[0]?.eligible).toBeNull()
    })

    it('treats no constraints as "every schedulable node is eligible"', async () => {
        const { service } = makePlacementService({
            nodes: [
                fleetNode('node-a', {}),
                fleetNode('node-b', {}, { state: 'down' }),
            ],
        })

        const answer = await Effect.runPromise(service.placement(SERVICE_ID))

        expect(answer.constraints).toEqual([])
        expect(answer.nodes.map((node) => node.eligible)).toEqual([true, false])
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

describe('image auto-update policy (FEAT-069)', () => {
    it('reads the policy and the last recorded status for an image service', async () => {
        const saved = await Effect.runPromise(
            makeRuntimeService({
                service: {
                    id: SERVICE_ID,
                    name: 'api',
                    type: 'application',
                    port: 3000,
                    replicas: 1,
                    providerId: 'container-registry',
                    providerConfig: { image: 'ghcr.io/acme/app:latest' },
                    builderConfig: {
                        autoUpdate: {
                            enabled: true,
                            intervalSeconds: 900,
                        },
                    },
                    metadata: {
                        autoUpdate: {
                            lastCheckedAt: '2026-01-05T12:00:00.000Z',
                            lastDigest: `sha256:${'a'.repeat(64)}`,
                            lastAction: 'unchanged',
                            reason: 'still the same digest',
                            failureCount: 0,
                        },
                    },
                },
            }).service.overview(SERVICE_ID)
        )

        expect(saved.imageAutoUpdate).toEqual({
            policy: { enabled: true, intervalSeconds: 900 },
            status: {
                lastCheckedAt: '2026-01-05T12:00:00.000Z',
                lastDigest: `sha256:${'a'.repeat(64)}`,
                lastAction: 'unchanged',
                reason: 'still the same digest',
            },
            supported: true,
            sourceImage: 'ghcr.io/acme/app:latest',
        })
    })

    it('uses the disabled defaults and reports a repository source unsupported', async () => {
        const saved = await Effect.runPromise(
            makeRuntimeService({
                service: {
                    id: SERVICE_ID,
                    name: 'api',
                    type: 'application',
                    port: 3000,
                    replicas: 1,
                    providerId: 'github',
                    providerConfig: {
                        sourceUrl: 'https://github.com/acme/app',
                        branch: 'main',
                    },
                    builderConfig: {
                        autoUpdate: {
                            enabled: true,
                            intervalSeconds: 60,
                        },
                    },
                },
            }).service.overview(SERVICE_ID)
        )

        expect(saved.imageAutoUpdate).toEqual({
            policy: { enabled: true, intervalSeconds: 300 },
            status: {
                lastCheckedAt: null,
                lastDigest: null,
                lastAction: null,
                reason: null,
            },
            supported: false,
            sourceImage: null,
        })
    })

    it('round-trips the policy on save', async () => {
        const { service, updateService } = makeRuntimeService({})

        await Effect.runPromise(
            service.save(SERVICE_ID, {
                builderConfig: {
                    imageAutoUpdate: {
                        enabled: true,
                        intervalSeconds: 3600,
                    },
                },
            })
        )

        expect(updateService).toHaveBeenLastCalledWith(SERVICE_ID, {
            builderConfig: {
                imageAutoUpdate: {
                    enabled: true,
                    intervalSeconds: 3600,
                },
            },
        })
    })
})

function makeCheckService(checkImageAutoUpdate: ReturnType<typeof vi.fn>) {
    const service = provideTo(new ServiceRuntimeService.live(), (effect) =>
        effect.pipe(
            Effect.provideService(ServiceRuntimeClientsPort, {
                effectFor: () => ({ checkImageAutoUpdate }),
            } as unknown as ServiceRuntimeClientsPort['Service'])
        )
    ) as unknown as {
        checkImageUpdate: (serviceId: string) => Effect.Effect<{
            serviceId: string
            status: Record<string, unknown>
            message: string
        }>
    }
    return { service, checkImageAutoUpdate }
}

describe('image auto-update manual check (FEAT-069)', () => {
    it('forwards the service id to the runtime and returns its status', async () => {
        const checkImageAutoUpdate = vi.fn(() =>
            Effect.succeed({
                serviceId: SERVICE_ID,
                status: {
                    lastCheckedAt: '2026-01-05T12:00:00.000Z',
                    lastDigest: `sha256:${'a'.repeat(64)}`,
                    lastAction: 'updated' as const,
                    reason: 'queued deployment 2',
                },
                message: 'queued deployment 2',
            })
        )
        const { service } = makeCheckService(checkImageAutoUpdate)

        const answer = await Effect.runPromise(
            service.checkImageUpdate(SERVICE_ID)
        )

        expect(checkImageAutoUpdate).toHaveBeenCalledWith({
            params: { serviceId: SERVICE_ID },
        })
        expect(answer.status.lastAction).toBe('updated')
        expect(answer.message).toBe('queued deployment 2')
    })
})

function makeImageUpdateService(compareImageUpdate: ReturnType<typeof vi.fn>) {
    const service = provideTo(new ServiceRuntimeService.live(), (effect) =>
        effect.pipe(
            Effect.provideService(ServiceRuntimeClientsPort, {
                effectFor: () => ({ compareImageUpdate }),
            } as unknown as ServiceRuntimeClientsPort['Service'])
        )
    ) as unknown as {
        imageUpdate: (
            serviceId: string
        ) => Effect.Effect<Record<string, unknown>>
    }
    return { service, compareImageUpdate }
}

describe('image update comparison (E10, read-only)', () => {
    const answer = {
        serviceId: SERVICE_ID,
        image: 'ghcr.io/acme/app:latest',
        runningDigest: `sha256:${'a'.repeat(64)}`,
        registryDigest: `sha256:${'b'.repeat(64)}`,
        verdict: 'update_available' as const,
        source: 'registry' as const,
        reason: null,
        checkedAt: '2026-01-05T12:00:00.000Z',
    }

    it('forwards the service id to the runtime and returns its answer unchanged', async () => {
        const compareImageUpdate = vi.fn(() => Effect.succeed(answer))
        const { service } = makeImageUpdateService(compareImageUpdate)

        const result = await Effect.runPromise(service.imageUpdate(SERVICE_ID))

        expect(compareImageUpdate).toHaveBeenCalledWith({
            params: { serviceId: SERVICE_ID },
        })
        expect(result).toEqual(answer)
    })

    it('surfaces a typed runtime failure unchanged', async () => {
        const refusal = new Error('Service not found')
        const compareImageUpdate = vi.fn(() => Effect.fail(refusal))
        const { service } = makeImageUpdateService(compareImageUpdate)

        const error = await Effect.runPromise(
            Effect.flip(service.imageUpdate(SERVICE_ID))
        )

        expect(error).toBe(refusal)
    })
})

// ─── Named-volume backups ───────────────────────────────────────────────────

const BACKUP_ID = '33333333-3333-4333-8333-333333333333'

function makeVolumeService(runtime: Record<string, ReturnType<typeof vi.fn>>) {
    const service = provideTo(new ServiceRuntimeService.live(), (effect) =>
        effect.pipe(
            Effect.provideService(ServiceRuntimeClientsPort, {
                effectFor: () => runtime,
            } as unknown as ServiceRuntimeClientsPort['Service'])
        )
    ) as unknown as {
        volumes: (serviceId: string) => Effect.Effect<{
            serviceId: string
            volumes: Record<string, unknown>[]
        }>
        backups: (serviceId: string) => Effect.Effect<{
            serviceId: string
            backups: Record<string, unknown>[]
        }>
        createBackup: (
            serviceId: string,
            body: { volumeName: string }
        ) => Effect.Effect<Record<string, unknown>>
        downloadBackup: (
            serviceId: string,
            backupId: string
        ) => Effect.Effect<Record<string, unknown>>
        restoreBackup: (
            serviceId: string,
            backupId: string,
            confirm: boolean
        ) => Effect.Effect<Record<string, unknown>>
        deleteBackup: (
            serviceId: string,
            backupId: string
        ) => Effect.Effect<Record<string, unknown>>
        copyBackup: (
            serviceId: string,
            backupId: string
        ) => Effect.Effect<{ backup: Record<string, unknown>; message: string }>
        drillBackup: (
            serviceId: string,
            backupId: string
        ) => Effect.Effect<Record<string, unknown>>
    }
    return service
}

const runtimeVolume = {
    name: 'deployer-storage-111111111111-production',
    driver: 'local',
    createdAt: '2026-01-01T00:00:00.000Z',
    sizeBytes: 4096,
    environment: 'production',
    ownership: 'name' as const,
    inUse: true,
}

const runtimeBackup = {
    id: BACKUP_ID,
    volumeName: runtimeVolume.name,
    serviceId: SERVICE_ID,
    environment: 'production',
    sizeBytes: 2048,
    createdAt: '2026-01-02T00:00:00.000Z',
    status: 'completed' as const,
    encryption: {
        status: 'unencrypted',
        algorithm: null,
        version: null,
        keyVersion: null,
        kdfVersion: null,
    },
    lastDrill: null,
    source: 'local' as const,
    sourceDestination: null,
    remote: {
        status: 'not-configured' as const,
        destination: null,
        objectKey: null,
        uploadedAt: null,
        sizeBytes: null,
        etag: null,
        error: null,
    },
    secondary: {
        status: 'not-configured' as const,
        destination: null,
        objectKey: null,
        uploadedAt: null,
        sizeBytes: null,
        etag: null,
        error: null,
    },
}

describe('named-volume backups (contract mapping)', () => {
    it('maps the runtime volume list and forwards the service id', async () => {
        const listVolumes = vi.fn(() =>
            Effect.succeed({
                serviceId: SERVICE_ID,
                volumes: [runtimeVolume],
            })
        )
        const service = makeVolumeService({ listVolumes })

        const answer = await Effect.runPromise(service.volumes(SERVICE_ID))

        expect(listVolumes).toHaveBeenCalledWith({
            params: { serviceId: SERVICE_ID },
        })
        expect(answer).toEqual({
            serviceId: SERVICE_ID,
            volumes: [runtimeVolume],
        })
    })

    it('maps the backup list', async () => {
        const listBackups = vi.fn(() =>
            Effect.succeed({
                serviceId: SERVICE_ID,
                backups: [runtimeBackup],
                destination: {
                    configured: false,
                    misconfigured: false,
                    healthy: null,
                    endpoint: null,
                    bucket: null,
                    prefix: null,
                    reason: null,
                },
                secondaryDestination: {
                    configured: false,
                    misconfigured: false,
                    healthy: null,
                    endpoint: null,
                    bucket: null,
                    prefix: null,
                    reason: null,
                },
                copyCounts: {
                    total: 1,
                    local: 1,
                    primary: 0,
                    secondary: 0,
                    localOnly: 1,
                    primaryOnly: 0,
                    secondaryOnly: 0,
                    bothRemote: 0,
                    remoteOnly: 0,
                },
                encryption: {
                    configured: false,
                    misconfigured: false,
                    algorithm: null,
                    reason: null,
                },
                retentionKeep: 7,
                lastPrune: {
                    at: '2026-01-03T00:00:00.000Z',
                    volumeName: runtimeVolume.name,
                    keep: 7,
                    completedCount: 8,
                    prunedCount: 1,
                    prunedBackupIds: ['44444444-4444-4444-8444-444444444444'],
                    skippedRemoteOnlyCount: 0,
                    skippedRemoteOnlyIds: [],
                    failed: false,
                    error: null,
                },
            })
        )
        const service = makeVolumeService({ listBackups })

        const answer = await Effect.runPromise(service.backups(SERVICE_ID))

        expect(listBackups).toHaveBeenCalledWith({
            params: { serviceId: SERVICE_ID },
        })
        expect(answer).toEqual({
            serviceId: SERVICE_ID,
            backups: [runtimeBackup],
            destination: {
                configured: false,
                misconfigured: false,
                healthy: null,
                endpoint: null,
                bucket: null,
                prefix: null,
                reason: null,
            },
            secondaryDestination: {
                configured: false,
                misconfigured: false,
                healthy: null,
                endpoint: null,
                bucket: null,
                prefix: null,
                reason: null,
            },
            copyCounts: {
                total: 1,
                local: 1,
                primary: 0,
                secondary: 0,
                localOnly: 1,
                primaryOnly: 0,
                secondaryOnly: 0,
                bothRemote: 0,
                remoteOnly: 0,
            },
            encryption: {
                configured: false,
                misconfigured: false,
                algorithm: null,
                reason: null,
            },
            retentionKeep: 7,
            lastPrune: {
                at: '2026-01-03T00:00:00.000Z',
                volumeName: runtimeVolume.name,
                keep: 7,
                completedCount: 8,
                prunedCount: 1,
                prunedBackupIds: ['44444444-4444-4444-8444-444444444444'],
                skippedRemoteOnlyCount: 0,
                skippedRemoteOnlyIds: [],
                failed: false,
                error: null,
            },
        })
    })

    it('forwards create, download, restore and delete with safe ids', async () => {
        const createBackup = vi.fn(() => Effect.succeed(runtimeBackup))
        const downloadBackup = vi.fn(() =>
            Effect.succeed({
                backupId: BACKUP_ID,
                filename: 'volume.tar.gz',
                contentType: 'application/gzip' as const,
                content: 'H4sI',
                sizeBytes: 2048,
            })
        )
        const restoreBackup = vi.fn(() =>
            Effect.succeed({
                backupId: BACKUP_ID,
                volumeName: runtimeVolume.name,
                environment: 'production',
                restoredAt: '2026-01-03T00:00:00.000Z',
                message: 'Restored',
            })
        )
        const deleteBackup = vi.fn(() =>
            Effect.succeed({ success: true, message: 'Deleted' })
        )
        const copyBackup = vi.fn(() =>
            Effect.succeed({ backup: runtimeBackup, message: 'Copied' })
        )
        const service = makeVolumeService({
            createBackup,
            downloadBackup,
            restoreBackup,
            deleteBackup,
            copyBackup,
        })

        await Effect.runPromise(
            service.createBackup(SERVICE_ID, { volumeName: runtimeVolume.name })
        )
        await Effect.runPromise(service.downloadBackup(SERVICE_ID, BACKUP_ID))
        await Effect.runPromise(
            service.restoreBackup(SERVICE_ID, BACKUP_ID, true)
        )
        await Effect.runPromise(service.deleteBackup(SERVICE_ID, BACKUP_ID))
        await Effect.runPromise(service.copyBackup(SERVICE_ID, BACKUP_ID))

        expect(createBackup).toHaveBeenCalledWith({
            params: { serviceId: SERVICE_ID },
            body: { volumeName: runtimeVolume.name },
        })
        expect(downloadBackup).toHaveBeenCalledWith({
            params: { serviceId: SERVICE_ID, backupId: BACKUP_ID },
        })
        expect(restoreBackup).toHaveBeenCalledWith({
            params: { serviceId: SERVICE_ID, backupId: BACKUP_ID },
            body: { confirm: true },
        })
        expect(deleteBackup).toHaveBeenCalledWith({
            params: { serviceId: SERVICE_ID, backupId: BACKUP_ID },
        })
        expect(copyBackup).toHaveBeenCalledWith({
            params: { serviceId: SERVICE_ID, backupId: BACKUP_ID },
        })
    })

    it('forwards a restore drill and maps its result', async () => {
        const drill = {
            status: 'passed' as const,
            kind: 'volume' as const,
            startedAt: '2026-01-03T00:00:00.000Z',
            finishedAt: '2026-01-03T00:00:02.000Z',
            durationMs: 2000,
            scratchName: 'deployer-volume-restore-drill-abc',
            tableCount: null,
            fileCount: 9,
            message: 'passed',
        }
        const drillBackup = vi.fn(() =>
            Effect.succeed({
                backup: { ...runtimeBackup, lastDrill: drill },
                drill,
                message: 'passed',
            })
        )
        const service = makeVolumeService({ drillBackup })

        const answer = await Effect.runPromise(
            service.drillBackup(SERVICE_ID, BACKUP_ID)
        )

        expect(drillBackup).toHaveBeenCalledWith({
            params: { serviceId: SERVICE_ID, backupId: BACKUP_ID },
        })
        expect(answer.drill).toMatchObject({ status: 'passed', fileCount: 9 })
        expect((answer.backup as { lastDrill?: unknown }).lastDrill).toEqual(
            drill
        )
    })
})
