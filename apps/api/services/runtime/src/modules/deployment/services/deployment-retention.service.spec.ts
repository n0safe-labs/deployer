import { Effect } from 'effect'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import { DockerEngine } from '@deployer/docker'

import { DeploymentRepositoryPort } from '../deployment.ports'

import { DeploymentRetentionService } from './deployment-retention.service'

type RetentionTarget = {
    id: string
    deploymentRetention: {
        maxSuccessfulDeployments?: number
        keepArtifacts?: boolean
        autoCleanup?: boolean
    } | null
}

const candidate = (id: string, status: string, hour: number) => ({
    id,
    status,
    createdAt: new Date(Date.UTC(2026, 0, 1, hour)),
    containerImage: `image-${id}`,
})

function setup() {
    const repository = {
        findRetentionTargets: vi.fn(
            (): Promise<RetentionTarget[]> =>
                Promise.resolve([
                    {
                        id: 'svc-1',
                        deploymentRetention: { maxSuccessfulDeployments: 2 },
                    },
                ])
        ),
        findRetentionCandidates: vi.fn(() =>
            Promise.resolve([
                candidate('4', 'success', 4),
                candidate('3', 'success', 3),
                candidate('2', 'success', 2),
                candidate('1', 'failed', 1),
            ])
        ),
        delete: vi.fn(() => Promise.resolve()),
    }
    const remove = vi.fn(() => Effect.void)
    const docker = { images: { remove } }

    const run = () =>
        Effect.runPromise(
            Effect.gen(function* () {
                const retention = yield* DeploymentRetentionService
                yield* retention.runSweep()
            }).pipe(
                Effect.provideService(
                    DeploymentRetentionService,
                    new DeploymentRetentionService.live()
                ),
                Effect.provideService(
                    DeploymentRepositoryPort,
                    repository as never
                ),
                Effect.provideService(
                    DockerEngine,
                    docker as never
                )
            )
        )

    return { repository, remove, run }
}

describe('DeploymentRetentionService', () => {
    beforeEach(() => {
        vi.clearAllMocks()
    })

    it('deletes runs older than the newest N successes', async () => {
        const { repository, remove, run } = setup()

        await run()

        expect(repository.delete).toHaveBeenCalledTimes(2)
        expect(repository.delete).toHaveBeenCalledWith('2')
        expect(repository.delete).toHaveBeenCalledWith('1')
        // keepArtifacts is not false: images stay for rollback.
        expect(remove).not.toHaveBeenCalled()
    })

    it('removes the image of each pruned run when keepArtifacts is off', async () => {
        const { repository, remove, run } = setup()
        repository.findRetentionTargets.mockResolvedValue([
            {
                id: 'svc-1',
                deploymentRetention: {
                    maxSuccessfulDeployments: 2,
                    keepArtifacts: false,
                },
            },
        ])

        await run()

        expect(remove).toHaveBeenCalledWith('image-2')
        expect(remove).toHaveBeenCalledWith('image-1')
    })

    it('skips a service that opted out of cleanup', async () => {
        const { repository, run } = setup()
        repository.findRetentionTargets.mockResolvedValue([
            {
                id: 'svc-1',
                deploymentRetention: {
                    maxSuccessfulDeployments: 2,
                    autoCleanup: false,
                },
            },
        ])

        await run()

        expect(repository.findRetentionCandidates).not.toHaveBeenCalled()
        expect(repository.delete).not.toHaveBeenCalled()
    })
})
