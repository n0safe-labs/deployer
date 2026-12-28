import { Effect } from 'effect'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import type { Deployment } from '@deployer/contracts-entities'
import { DockerEngine } from '@deployer/docker'

import {
    DeploymentQueueReconciliation,
    type DeploymentQueueReconciliationShape,
} from './deployment-queue-reconciliation.service'

type FindManyInput = { filter?: { status?: { value?: string } } }
type FindManyPage = {
    data: Deployment[]
    meta: { total: number; limit: number; offset: number; hasMore: boolean }
}

const deploymentRow = (
    id: string,
    status: Deployment['status'],
    overrides: Partial<Deployment> & {
        metadata?: Record<string, unknown>
    } = {}
): Deployment =>
    ({
        id,
        serviceId: '11111111-1111-4111-8111-111111111111',
        projectId: '33333333-3333-4333-8333-333333333333',
        environment: 'production',
        status,
        phase: status === 'deploying' ? 'health_check' : status,
        phaseProgress: 25,
        triggeredBy: null,
        environmentId: null,
        sourceType: 'github',
        sourceConfig: { provider: 'github', repository: 'acme/app' } as never,
        createdAt: '2026-08-29T00:00:00.000Z',
        updatedAt: '2026-08-29T00:00:05.000Z',
        metadata: null,
        buildStartedAt: '2026-08-29T00:00:01.000Z',
        buildCompletedAt: null,
        deployStartedAt: null,
        deployCompletedAt: null,
        containerName: null,
        containerImage: null,
        domainUrl: null,
        healthCheckUrl: null,
        errorMessage: null,
        phaseMetadata: null,
        phaseUpdatedAt: '2026-08-29T00:00:05.000Z',
        ...overrides,
    }) as unknown as Deployment

describe('DeploymentQueueReconciliationService', () => {
    let repository: {
        findMany: ReturnType<
            typeof vi.fn<
                (input: FindManyInput) => Effect.Effect<FindManyPage>
            >
        >
        updateStatus: ReturnType<typeof vi.fn>
        insertLog: ReturnType<typeof vi.fn>
    }
    let queueLifecycle: { hasLiveJobForDeployment: ReturnType<typeof vi.fn> }
    let service: DeploymentQueueReconciliationShape

    /** Rows the fake `findMany` returns, keyed by the status filter it was asked for. */
    const rowsByStatus =
        (rows: Deployment[]) =>
        (input: FindManyInput): Effect.Effect<FindManyPage> => {
            const status = input.filter?.status?.value
            const data = rows.filter((row) => row.status === status)
            return Effect.succeed({
                data,
                meta: {
                    total: data.length,
                    limit: 500,
                    offset: 0,
                    hasMore: false,
                },
            })
        }

    /** A minimal service summary, enough for the adoption check. */
    const liveSwarmService = () =>
        Effect.succeed([
            {
                ID: 'service-1',
                Version: { Index: 1 },
                CreatedAt: '2026-08-29T00:00:00.000Z',
                UpdatedAt: '2026-08-29T00:00:05.000Z',
                Spec: { Name: 'acme-app', Labels: {} },
            },
        ])

    const reconcile = (options?: { olderThanMs?: number }) =>
        Effect.runPromise(
            Effect.provideService(
                service.reconcileOrphanedInFlightDeployments(options),
                DockerEngine,
                {} as never
            )
        )

    beforeEach(() => {
        repository = {
            findMany: vi.fn<(input: FindManyInput) => Effect.Effect<FindManyPage>>(
                () =>
                    Effect.succeed({
                        data: [],
                        meta: {
                            total: 0,
                            limit: 500,
                            offset: 0,
                            hasMore: false,
                        },
                    })
            ),
            updateStatus: vi.fn(() => Effect.succeed(null)),
            insertLog: vi.fn(() => Effect.void),
        }
        queueLifecycle = {
            hasLiveJobForDeployment: vi.fn(() => Effect.succeed(false)),
        }
        service = new DeploymentQueueReconciliation.live(
            repository as never,
            queueLifecycle as never
        )
        vi.clearAllMocks()
    })

    afterEach(() => {
        vi.unstubAllGlobals()
    })

    it('removes the settled deployment workspace, including a cleanup that throws (DEPLOY-040)', async () => {
        const cleanupDeployment = vi
            .fn()
            .mockReturnValueOnce(Effect.void)
            .mockReturnValueOnce(Effect.die(new Error('disk busy')))
        service = new DeploymentQueueReconciliation.live(
            repository as never,
            queueLifecycle as never,
            undefined,
            { cleanupDeployment }
        )
        repository.findMany.mockImplementation(
            rowsByStatus([
                deploymentRow('deployment-queued', 'queued'),
                deploymentRow('deployment-building', 'building'),
            ])
        )

        const reconciled = await reconcile()

        expect(reconciled).toEqual(['deployment-queued', 'deployment-building'])
        expect(cleanupDeployment).toHaveBeenCalledWith('deployment-queued')
        expect(cleanupDeployment).toHaveBeenCalledWith('deployment-building')
    })

    it('fails orphaned rows in every non-terminal status, naming the status (DEPLOY-016)', async () => {
        repository.findMany.mockImplementation(
            rowsByStatus([
                deploymentRow('deployment-queued', 'queued'),
                deploymentRow('deployment-building', 'building', {
                    metadata: { buildExecution: { status: 'started' } },
                }),
                deploymentRow('deployment-deploying', 'deploying'),
            ])
        )

        const reconciled = await reconcile()

        expect(reconciled).toEqual([
            'deployment-queued',
            'deployment-building',
            'deployment-deploying',
        ])
        expect(repository.findMany).toHaveBeenCalledTimes(4)
        for (const status of ['pending', 'queued', 'building', 'deploying']) {
            expect(repository.findMany).toHaveBeenCalledWith(
                expect.objectContaining({
                    filter: { status: { operator: 'eq', value: status } },
                })
            )
        }
        expect(repository.updateStatus).toHaveBeenCalledTimes(3)
        expect(repository.updateStatus).toHaveBeenCalledWith(
            'deployment-queued',
            'failed',
            expect.objectContaining({
                crashReconciledAt: expect.any(String),
                crashReconciledReason: expect.stringContaining("'queued'"),
            })
        )
        // metadata merge: preserves existing row metadata
        expect(repository.updateStatus).toHaveBeenCalledWith(
            'deployment-building',
            'failed',
            expect.objectContaining({
                buildExecution: { status: 'started' },
            })
        )
        expect(repository.insertLog).toHaveBeenCalledTimes(3)
        expect(repository.insertLog.mock.calls[0]?.[1]).toMatchObject({
            level: 'error',
            phase: 'failed',
            step: 'startup_reconcile',
            stage: 'queue',
        })
    })

    it('does NOT fail a row that still has a live queue job', async () => {
        repository.findMany.mockImplementation(
            rowsByStatus([deploymentRow('deployment-live', 'building')])
        )
        queueLifecycle.hasLiveJobForDeployment.mockReturnValue(
            Effect.succeed(true)
        )

        const reconciled = await reconcile()

        expect(reconciled).toEqual([])
        expect(repository.updateStatus).not.toHaveBeenCalled()
        expect(repository.insertLog).not.toHaveBeenCalled()
    })

    it('settles only rows stuck past the deadline (DEPLOY-078 zombie sweep)', async () => {
        const stale = deploymentRow('deployment-stale', 'building', {
            updatedAt: '2026-08-29T00:00:05.000Z',
        })
        const fresh = deploymentRow('deployment-fresh', 'deploying', {
            updatedAt: new Date().toISOString(),
        })
        repository.findMany.mockImplementation(rowsByStatus([stale, fresh]))

        const reconciled = await reconcile({ olderThanMs: 30 * 60 * 1000 })

        expect(reconciled).toEqual(['deployment-stale'])
        expect(repository.updateStatus).toHaveBeenCalledTimes(1)
        expect(repository.updateStatus).toHaveBeenCalledWith(
            'deployment-stale',
            'failed',
            expect.objectContaining({
                crashReconciledReason: expect.stringContaining("'building'"),
            })
        )
        expect(repository.insertLog).toHaveBeenCalledTimes(1)
    })

    it('adopts a surviving swarm service only after its health gate passes (DEPLOY-016)', async () => {
        const fetchMock = vi.fn(() =>
            Promise.resolve(new Response(null, { status: 204 }))
        )
        vi.stubGlobal('fetch', fetchMock)
        service = new DeploymentQueueReconciliation.live(
            repository as never,
            queueLifecycle as never,
            {
                assertClusterReady: () => Effect.succeed(undefined),
                listSwarmServicesForDeployment: liveSwarmService,
            }
        )
        repository.findMany.mockImplementation(
            rowsByStatus([
                deploymentRow('deployment-alive', 'deploying', {
                    healthCheckUrl: 'https://app.example.test/health',
                }),
            ])
        )

        const reconciled = await reconcile()

        expect(reconciled).toEqual(['deployment-alive'])
        expect(fetchMock).toHaveBeenCalledWith(
            'https://app.example.test/health',
            expect.objectContaining({ signal: expect.anything() })
        )
        expect(repository.updateStatus).toHaveBeenCalledWith(
            'deployment-alive',
            'success',
            expect.objectContaining({ swarmAdoptedAt: expect.any(String) })
        )
    })

    it('fails an adopted-by-swarm row whose health gate does not answer 2xx (DEPLOY-016)', async () => {
        vi.stubGlobal(
            'fetch',
            vi.fn(() => Promise.resolve(new Response(null, { status: 503 })))
        )
        service = new DeploymentQueueReconciliation.live(
            repository as never,
            queueLifecycle as never,
            {
                assertClusterReady: () => Effect.succeed(undefined),
                listSwarmServicesForDeployment: liveSwarmService,
            }
        )
        repository.findMany.mockImplementation(
            rowsByStatus([
                deploymentRow('deployment-unhealthy', 'deploying', {
                    healthCheckUrl: 'https://app.example.test/health',
                }),
            ])
        )

        const reconciled = await reconcile()

        expect(reconciled).toEqual(['deployment-unhealthy'])
        expect(repository.updateStatus).toHaveBeenCalledWith(
            'deployment-unhealthy',
            'failed',
            expect.objectContaining({
                crashReconciledReason: expect.stringContaining('health gate'),
            })
        )
    })

    it('reconciles nothing when there are no non-terminal rows', async () => {
        const reconciled = await reconcile()
        expect(reconciled).toEqual([])
        expect(repository.updateStatus).not.toHaveBeenCalled()
    })
})
