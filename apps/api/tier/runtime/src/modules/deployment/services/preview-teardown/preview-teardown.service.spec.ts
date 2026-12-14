/**
 * DEPLOY-077 — what a DELETE must destroy. The preview path already had a spec
 * (e2e, real engine); this one covers the resource/image decision in isolation,
 * because the image must survive by default (rollback) and go only when the
 * service's retention marks artifacts disposable.
 */
import { Effect } from 'effect'
import { describe, expect, it, vi } from 'vitest'

import { DockerEngine, DockerNotFound } from '@deployer/docker'

import { DeploymentRepositoryPort } from '../../ports/deployment.ports'

import { PreviewTeardownService } from './preview-teardown.service'

const deployment = {
    id: 'deploy-1',
    serviceId: 'service-1',
    containerName: 'acme-web',
    containerImage: 'registry/acme-web:1',
    metadata: null,
}

function setup(
    options: {
        row?: typeof deployment | null
        retention?: { keepArtifacts?: boolean } | null
        swarmExists?: boolean
        containerExists?: boolean
    } = {}
) {
    const repository = {
        findById: vi.fn(() =>
            Promise.resolve(
                options.row === undefined ? deployment : options.row
            )
        ),
        findServiceRetention: vi.fn(() =>
            Promise.resolve(
                options.retention === undefined
                    ? { keepArtifacts: true }
                    : options.retention
            )
        ),
        updateStatus: vi.fn(() => Promise.resolve(null)),
    }
    const swarmRemove = vi.fn(() => Effect.void)
    const containerRemove = vi.fn(() => Effect.void)
    const imagesRemove = vi.fn(() => Effect.void)
    const notFound = (resource: string) =>
        Effect.fail(new DockerNotFound({ resource }))

    const docker = {
        swarmServices: {
            inspect: vi.fn(() =>
                options.swarmExists
                    ? Effect.succeed({ ID: 'swarm-1' })
                    : notFound('swarm service')
            ),
            remove: swarmRemove,
        },
        containers: {
            inspect: vi.fn(() =>
                options.containerExists
                    ? Effect.succeed({ Id: 'container-1' })
                    : notFound('container')
            ),
            remove: containerRemove,
        },
        images: { remove: imagesRemove },
    }

    const run = () =>
        Effect.runPromise(
            Effect.gen(function* () {
                const teardown = yield* PreviewTeardownService
                return yield* teardown.teardownResources('deploy-1')
            }).pipe(
                Effect.provideService(
                    PreviewTeardownService,
                    new PreviewTeardownService.live()
                ),
                Effect.provideService(
                    DeploymentRepositoryPort,
                    repository as never
                ),
                Effect.provideService(DockerEngine, docker as never)
            )
        )

    return {
        repository,
        swarmRemove,
        containerRemove,
        imagesRemove,
        run,
    }
}

describe('PreviewTeardownService.teardownResources (DEPLOY-077)', () => {
    it('removes the swarm service and keeps the image by default', async () => {
        const { swarmRemove, containerRemove, imagesRemove, run } = setup({
            swarmExists: true,
        })

        await expect(run()).resolves.toEqual({
            deploymentId: 'deploy-1',
            resourceRemoved: true,
            imageRemoved: false,
        })
        expect(swarmRemove).toHaveBeenCalledWith('acme-web')
        expect(containerRemove).not.toHaveBeenCalled()
        expect(imagesRemove).not.toHaveBeenCalled()
    })

    it('falls back to the plain container when no swarm service carries the name', async () => {
        const { containerRemove, run } = setup({ containerExists: true })

        await expect(run()).resolves.toEqual({
            deploymentId: 'deploy-1',
            resourceRemoved: true,
            imageRemoved: false,
        })
        expect(containerRemove).toHaveBeenCalledWith('acme-web')
    })

    it('removes the image when retention marks artifacts disposable', async () => {
        const { imagesRemove, run } = setup({
            swarmExists: true,
            retention: { keepArtifacts: false },
        })

        await expect(run()).resolves.toMatchObject({ imageRemoved: true })
        expect(imagesRemove).toHaveBeenCalledWith('registry/acme-web:1')
    })

    it('removes nothing for a deployment that is already gone', async () => {
        const { swarmRemove, containerRemove, imagesRemove, run } = setup({
            row: null,
        })

        await expect(run()).resolves.toEqual({
            deploymentId: 'deploy-1',
            resourceRemoved: false,
            imageRemoved: false,
        })
        expect(swarmRemove).not.toHaveBeenCalled()
        expect(containerRemove).not.toHaveBeenCalled()
        expect(imagesRemove).not.toHaveBeenCalled()
    })
})
