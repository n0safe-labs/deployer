import { Effect } from 'effect'
import { describe, expect, it, vi } from 'vitest'

import { MeteringClientsPort } from '../metering.clients.port'

import { MeteringService } from './metering.service'

const PROJECT = '11111111-1111-4111-8111-111111111111'
const SERVICE = '22222222-2222-4222-8222-222222222222'

function read(overrides: Record<string, unknown> = {}) {
    return {
        range: '30d',
        resolution: 'day',
        buckets: [
            {
                resolution: 'day',
                bucketStart: '2025-12-31T00:00:00.000Z',
                bucketEnd: '2026-01-01T00:00:00.000Z',
                projectId: PROJECT,
                projectName: 'Platform',
                serviceId: SERVICE,
                serviceName: 'api',
                environment: 'production',
                cpuCoreSeconds: 7200,
                memoryByteSeconds: 1024 ** 3 * 3600,
                networkRxBytes: 10,
                networkTxBytes: 2048,
                blockReadBytes: 0,
                blockWriteBytes: 0,
                runningReplicasMax: 2,
                sampleCount: 60,
                storageBytesMax: 4096,
            },
        ],
        totals: {
            cpuHours: 2,
            memoryGibHours: 1,
            egressBytes: 2048,
            storageBytes: 4096,
            runningReplicas: 2,
            reclaimedBytes: 512,
        },
        sampleCount: 60,
        generatedAt: '2026-01-01T00:00:00.000Z',
        ...overrides,
    }
}

function projectPage() {
    return {
        data: [
            {
                id: PROJECT,
                name: 'Platform',
                ownerId: 'user-1',
                planId: 'free',
                plan: {
                    id: 'free',
                    name: 'Free',
                    description: null,
                    entitlements: {
                        seats: 50,
                        projects: 10,
                        services: 20,
                        concurrency: 3,
                        deploysPerMonth: 1000,
                        storageBytes: 10 * 1024 ** 3,
                    },
                },
                usage: {
                    deploymentsThisMonth: 4,
                    liveDeployments: 1,
                },
                archivedAt: null,
                settings: {
                    maxCpuLimit: '1',
                    maxMemoryLimit: '1GiB',
                    maxReplicasPerService: 3,
                    maxServicesPerProject: 10,
                    maxStorageBytes: 4096,
                },
                _count: { services: 2, environments: 1, members: 1 },
            },
        ],
        meta: { total: 1, limit: 100, offset: 0 },
    }
}

function makeService(options?: {
    runtimeRead?: unknown
    projectList?: unknown
    projectError?: boolean
}) {
    const runtimeGet = vi.fn(() =>
        Effect.succeed(options?.runtimeRead ?? read())
    )
    const projectList = vi.fn(() =>
        options?.projectError === true
            ? Effect.fail(new Error('project down'))
            : Effect.succeed(options?.projectList ?? projectPage())
    )
    const getDeploymentMetrics = vi.fn(() =>
        Effect.succeed({
            data: [],
            breakdown:
                getDeploymentMetrics.mock.calls.length === 1
                    ? [
                          {
                              key: 'Platform',
                              deploymentsCount: 5,
                              rollbackCount: 1,
                          },
                      ]
                    : [
                          {
                              key: 'api',
                              deploymentsCount: 5,
                              rollbackCount: 1,
                          },
                      ],
        })
    )
    const updateResourceConfig = vi.fn(() =>
        Effect.succeed({
            defaultCpuLimit: '0.5',
            defaultMemoryLimit: '512MB',
            defaultStorageLimit: '10GB',
            maxServicesPerProject: 10,
            maxCpuLimit: '2',
            maxMemoryLimit: null,
            maxReplicasPerService: 4,
            maxStorageBytes: 8192,
        })
    )
    const setPlan = vi.fn(() =>
        Effect.succeed({
            ...projectPage().data[0],
            planId: 'starter',
        })
    )
    const findById = vi.fn(() =>
        Effect.succeed({
            ...projectPage().data[0],
            planId: 'free',
        })
    )
    const port = {
        bindEffect: (name: string) =>
            name === 'runtime'
                ? { get: runtimeGet }
                : name === 'identity'
                  ? { getDeploymentMetrics }
                  : {
                        list: projectList,
                        updateResourceConfig,
                        setPlan,
                        findById,
                    },
    }
    const service = new MeteringService.live()
    const run = <A, E>(effect: Effect.Effect<A, E, MeteringClientsPort>) =>
        Effect.runPromise(
            effect.pipe(
                Effect.provideService(MeteringClientsPort, port as never)
            )
        )
    return {
        service,
        run,
        runtimeGet,
        projectList,
        updateResourceConfig,
        setPlan,
        findById,
    }
}

describe('MeteringService.screen', () => {
    it('replaces nulls with measured figures and joins project names', async () => {
        const { service, run } = makeService()

        const screen = await run(service.screen('30d'))

        expect(screen.figures).toEqual({
            cpuHours: 2,
            memoryGibHours: 1,
            egressBytes: 2048,
            storageBytes: 4096,
            runningReplicas: 2,
            reclaimedBytes: 512,
        })
        expect(screen.groups[0]).toMatchObject({
            projectName: 'Platform',
            serviceName: 'api',
            cpuHours: 2,
            memoryGibHours: 1,
            egressBytes: 2048,
            storageBytes: 4096,
            runningReplicas: 2,
            releases: 5,
            rollbacks: 1,
        })
        expect(screen.quotas[0]).toMatchObject({
            projectName: 'Platform',
            planId: 'free',
            planName: 'Free',
            maxCpuLimit: '1',
            maxReplicasPerService: 3,
            currentServices: 2,
            releases: 5,
            usage: {
                seats: 1,
                projects: 1,
                services: 2,
                liveDeployments: 1,
                deploymentsThisMonth: 4,
                storageBytes: 4096,
            },
        })
        expect(screen.notChecked).toEqual([])
    })

    it('keeps figures null when the runtime has no samples', async () => {
        const { service, run } = makeService({
            runtimeRead: read({ buckets: [], sampleCount: 0 }),
        })

        const screen = await run(service.screen('30d'))

        expect(screen.figures.cpuHours).toBeNull()
        expect(screen.figures.memoryGibHours).toBeNull()
        expect(screen.figures.egressBytes).toBeNull()
        expect(screen.figures.storageBytes).toBeNull()
        expect(screen.series.cpu).toBeNull()
        expect(screen.groups).toEqual([])
    })

    it('keeps measured figures and names the project leg when it fails', async () => {
        const { service, run } = makeService({ projectError: true })

        const screen = await run(service.screen('30d'))

        // The runtime answer is still a real measurement; only the quota rows
        // (and project-name join) are unavailable.
        expect(screen.figures.cpuHours).toBe(2)
        expect(screen.notChecked).toEqual(['projects'])
        expect(screen.quotas).toEqual([])
    })
})

describe('MeteringService.updateQuota', () => {
    it('forwards the quota patch and returns the saved row', async () => {
        const { service, run, updateResourceConfig } = makeService()

        const saved = await run(
            service.updateQuota({
                projectId: PROJECT,
                maxCpuLimit: '2',
                maxReplicasPerService: 4,
                maxStorageBytes: 8192,
            })
        )

        expect(updateResourceConfig).toHaveBeenCalledWith({
            params: { id: PROJECT },
            body: {
                maxCpuLimit: '2',
                maxReplicasPerService: 4,
                maxStorageBytes: 8192,
            },
        })
        expect(saved).toMatchObject({
            projectId: PROJECT,
            planId: 'free',
            maxCpuLimit: '2',
            maxMemoryLimit: null,
            maxReplicasPerService: 4,
            maxStorageBytes: 8192,
            maxServicesPerProject: 10,
        })
    })

    it('moves the project onto another plan before saving the quota', async () => {
        const { service, run, setPlan } = makeService()

        await run(
            service.updateQuota({
                projectId: PROJECT,
                planId: 'starter',
            })
        )

        expect(setPlan).toHaveBeenCalledWith({
            params: { id: PROJECT },
            body: { planId: 'starter' },
        })
    })
})
