import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'

import { Effect } from 'effect'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'

import { useDescribeSharedApiRuntime } from '@/e2e/runtime'

import {
    removeServiceContainers,
    runtimeDeploymentHarness,
    seedDeployment,
    type RuntimeDeploymentHarness,
} from './support/runtime-deployment-harness'

/**
 * DEPLOY-116 — build → run → health gate → route flip, against the real Docker engine.
 *
 * The unit suites mock both ends of this path, which is exactly why a fallback image could be
 * reported as a success: nothing proved the built artifact is what got started. This suite builds
 * a real image from a real checkout, hands that image to the real deployment workflow, and reads
 * the persisted row afterwards. The second case is DEPLOY-001's absence test: a checkout with no
 * Dockerfile and no image fails loudly, and nothing falls back to a stock image.
 */
const runtimeScope = useDescribeSharedApiRuntime()

describe('deployment lifecycle e2e: build, run, health gate, route flip', () => {
    let harness: RuntimeDeploymentHarness
    let serviceId: string
    const buildDirs: string[] = []
    const builtImages: string[] = []

    beforeAll(async () => {
        harness = await runtimeDeploymentHarness(runtimeScope.getContext())
        const project = await harness.fixtures.project(harness.ownerId, {
            baseDomain: 'deploy.e2e.example.test',
        })
        const service = await harness.fixtures.service(project.id, {
            name: `lifecycle-${String(Date.now())}`,
            port: 8080,
        })
        serviceId = service.id
    })

    afterAll(async () => {
        await removeServiceContainers(harness.docker, serviceId)
        for (const image of builtImages) {
            await Effect.runPromise(
                harness.docker.images.remove(image).pipe(Effect.ignore)
            )
        }
        for (const dir of buildDirs) {
            await rm(dir, { recursive: true, force: true })
        }
    })

    async function uploadCheckout(
        files: Record<string, string>
    ): Promise<string> {
        const dir = await mkdtemp(path.join(tmpdir(), 'deployer-e2e-build-'))
        buildDirs.push(dir)
        for (const [name, content] of Object.entries(files)) {
            await writeFile(path.join(dir, name), content)
        }
        return dir
    }

    it('builds the checkout, starts it, passes the health gate and flips the route', async () => {
        const deployment = await seedDeployment(harness, { serviceId })
        const buildContext = await uploadCheckout({
            Dockerfile: [
                'FROM oven/bun:1.4.3',
                'WORKDIR /app',
                'COPY server.js .',
                'EXPOSE 8080',
                'CMD ["bun", "server.js"]',
            ].join('\n'),
            'server.js': [
                'Bun.serve({ port: 8080, fetch: () => new Response("ok") })',
            ].join('\n'),
        })

        const image = await harness.effectRuntime.runPromise(
            harness.builder.buildContainerizedArtifact({
                deploymentId: deployment.id,
                serviceId,
                builder: 'dockerfile',
                sourceCheckout: {
                    provider: 'upload',
                    uploadId: `e2e-${deployment.id}`,
                    uploadPath: buildContext,
                },
                fallbackContainerImage: null,
            })
        )
        expect(image).toBeTruthy()
        // Not the removed fallback: the image is this deployment's build output.
        expect(image).not.toBe('nginx:alpine')
        if (image) builtImages.push(image)

        const containerName = `e2e-lifecycle-${deployment.id.slice(0, 8)}`
        await harness.workflow.persistBuildExecutionResult(
            deployment.id,
            {
                runtimeRunner: 'docker',
                runtimeRunnerOptions: {
                    runner: 'docker',
                    containerName,
                    networkMode: 'bridge',
                },
                containerImage: image,
                containerName,
            },
            null
        )

        const persisted = await Effect.runPromise(
            harness.repository.findById(deployment.id)
        )
        expect(persisted?.status).toBe('success')
        expect(persisted?.containerImage).toBe(image)

        const metadata = persisted?.metadata as
            | {
                  healthGate?: { passed?: boolean }
                  routeVerification?: { applied?: boolean }
                  containerLifecycle?: { status?: string }
              }
            | undefined
        expect(metadata?.containerLifecycle?.status).toBe('started')
        expect(metadata?.healthGate?.passed).toBe(true)
        // Route flip: the runner synced the service's Traefik config before the health gate.
        expect(metadata?.routeVerification?.applied).toBe(true)

        const containers = await Effect.runPromise(
            harness.docker.containers.list({ all: true })
        )
        const running = containers.find((container) =>
            container.Names.includes(containerName)
        )
        expect(running).toBeTruthy()
    })

    it('fails loudly when the checkout produces no image and applies no fallback (DEPLOY-001)', async () => {
        const deployment = await seedDeployment(harness, { serviceId })
        const emptyContext = await uploadCheckout({
            // No Dockerfile, no builder, no prebuilt image: the one case that used to become
            // `nginx:alpine` and report success.
            'README.md': 'nothing to build here\n',
        })

        await expect(
            harness.effectRuntime.runPromise(
                harness.builder.buildContainerizedArtifact({
                    deploymentId: deployment.id,
                    serviceId,
                    builder: null,
                    sourceCheckout: {
                        provider: 'upload',
                        uploadId: `e2e-empty-${deployment.id}`,
                        uploadPath: emptyContext,
                    },
                    fallbackContainerImage: null,
                })
            )
        ).rejects.toThrow(/No builder could be detected/)
    })
})
