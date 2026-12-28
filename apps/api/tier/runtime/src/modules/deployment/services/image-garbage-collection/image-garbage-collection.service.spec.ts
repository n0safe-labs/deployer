import { Effect } from 'effect'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import { DockerEngine } from '@deployer/docker'

import { DeploymentRepositoryPort } from '../../ports/deployment.ports'

import { ImageGarbageCollectionService } from './image-garbage-collection.service'

import type { ImageGcConfig } from './image-garbage-collection.policy'

/** The shape `findRetentionTargets` hands the sweep, so the mock can carry any policy field. */
type RetentionTarget = {
    id: string
    deploymentRetention: ImageGcConfig | null
}

const run = (id: string, hour: number) => ({
    id,
    status: 'success' as const,
    createdAt: new Date(Date.UTC(2026, 0, 1, hour)),
    containerImage: `registry/app:${id}`,
})

function setup() {
    const targets: RetentionTarget[] = [
        { id: 'svc-1', deploymentRetention: { maxImages: 1 } },
    ]
    const repository = {
        findRetentionTargets: vi.fn(() => Effect.succeed(targets)),
        findRetentionCandidates: vi.fn(() =>
            Effect.succeed([run('4', 4), run('3', 3), run('2', 2)])
        ),
        findRollbackTargetDeploymentIds: vi.fn(() => Effect.succeed(['2'])),
        markImagePruned: vi.fn(() => Effect.void),
    }
    const remove = vi.fn((): Effect.Effect<void, unknown> => Effect.void)
    const prune = vi.fn(() =>
        Effect.succeed({ reclaimedBytes: 1024, deleted: ['sha256:dangling'] })
    )
    const list = vi.fn(() =>
        Effect.succeed([] as { Id?: string; RepoTags?: string[] }[])
    )
    const containerList = vi.fn(
        (): Effect.Effect<{ ImageID?: string }[], unknown> => Effect.succeed([])
    )
    const docker = {
        images: { remove, prune, list },
        containers: { list: containerList },
    }

    const sweep = () =>
        Effect.runPromise(
            Effect.gen(function* () {
                const gc = yield* ImageGarbageCollectionService
                return yield* gc.runSweep()
            }).pipe(
                Effect.provideService(
                    ImageGarbageCollectionService,
                    new ImageGarbageCollectionService.live()
                ),
                Effect.provideService(
                    DeploymentRepositoryPort,
                    repository as never
                ),
                Effect.provideService(DockerEngine, docker as never)
            )
        )

    return { repository, remove, prune, list, containerList, sweep }
}

describe('ImageGarbageCollectionService', () => {
    beforeEach(() => {
        vi.clearAllMocks()
    })

    it('removes below the retention window and marks the manifest', async () => {
        const { repository, remove, prune, sweep } = setup()

        const report = await sweep()

        // maxImages 1 keeps 4 and the pinned rollback target 2; 3 is over the line.
        expect(remove).toHaveBeenCalledTimes(1)
        expect(remove).toHaveBeenCalledWith('registry/app:3')
        expect(repository.markImagePruned).toHaveBeenCalledWith(
            ['3'],
            expect.any(Date)
        )
        expect(report.removedImages).toEqual(['registry/app:3'])
        expect(report.prunedDeployments).toBe(1)
        // dangling prune runs once and reports what the engine freed
        expect(prune).toHaveBeenCalledTimes(1)
        expect(report.dangling).toEqual({
            reclaimedBytes: 1024,
            deleted: ['sha256:dangling'],
        })
    })

    it('does not touch a service that opted out of cleanup', async () => {
        const { repository, remove, sweep } = setup()
        repository.findRetentionTargets.mockReturnValue(
            Effect.succeed([
                {
                    id: 'svc-1',
                    deploymentRetention: { autoCleanup: false, maxImages: 1 },
                },
            ])
        )

        await sweep()

        expect(repository.findRetentionCandidates).not.toHaveBeenCalled()
        expect(remove).not.toHaveBeenCalled()
        expect(repository.markImagePruned).not.toHaveBeenCalled()
    })

    it('never marks a manifest when its image could not be removed', async () => {
        const { repository, remove, sweep } = setup()
        remove.mockReturnValueOnce(Effect.fail(new Error('in use')))

        const report = await sweep()

        // only the over-the-line image is attempted; a failure is reported, not marked
        expect(remove).toHaveBeenCalledTimes(1)
        expect(remove).toHaveBeenCalledWith('registry/app:3')
        expect(repository.markImagePruned).not.toHaveBeenCalled()
        expect(report.removedImages).toEqual([])
    })

    it('removes a service tag whose deployment row is gone, but not the cache tag', async () => {
        const { list, remove, sweep } = setup()
        list.mockReturnValue(
            Effect.succeed([
                {
                    RepoTags: [
                        'deployer/svc-1:7c9e6679-7425-40de-944b-e07fc1f9-dockerfile',
                        'deployer/svc-1:cache',
                    ],
                },
            ])
        )

        await sweep()

        expect(remove).toHaveBeenCalledWith(
            'deployer/svc-1:7c9e6679-7425-40de-944b-e07fc1f9-dockerfile'
        )
        expect(remove).not.toHaveBeenCalledWith('deployer/svc-1:cache')
    })

    it('never prunes a tag of an image a container still runs', async () => {
        const { list, remove, containerList, sweep } = setup()
        list.mockReturnValue(
            Effect.succeed([
                {
                    Id: 'sha256:in-use',
                    RepoTags: ['deployer/svc-1:preview'],
                },
            ])
        )
        containerList.mockReturnValue(
            Effect.succeed([{ ImageID: 'sha256:in-use' }])
        )

        await sweep()

        expect(remove).not.toHaveBeenCalledWith('deployer/svc-1:preview')
    })

    it('does not prune unreferenced tags when the container list fails', async () => {
        const { list, remove, containerList, sweep } = setup()
        list.mockReturnValue(
            Effect.succeed([{ RepoTags: ['deployer/svc-1:orphan'] }])
        )
        containerList.mockReturnValue(Effect.fail(new Error('daemon busy')))

        await sweep()

        expect(remove).not.toHaveBeenCalledWith('deployer/svc-1:orphan')
    })
})
