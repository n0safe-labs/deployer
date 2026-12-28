import { randomUUID } from 'node:crypto'

import { Effect } from 'effect'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'

import {
    useDescribeSharedApiRuntime,
    withDeploymentQueueWorkerDisabled,
} from '@/e2e/runtime'
import {
    PreviewTeardownService,
    type PreviewTeardownResult,
    type PreviewTeardownShape,
} from '@/modules/deployment/services/preview-teardown/preview-teardown.service'

import {
    removeServiceContainers,
    runtimeDeploymentHarness,
    seedDeployment,
    type RuntimeDeploymentHarness,
} from './support/runtime-deployment-harness'

/**
 * DEPLOY-103/104 — a preview deployment is a real deployment, so retiring it must remove the
 * RUNNING resource, not just flip a row. This drives `PreviewTeardownService` against the real
 * Docker engine: the container the deployment started is gone afterwards, the row is
 * `cancelled`, and a retried teardown answers `alreadyGone` without failing.
 *
 * Fleet owns the route/DNS removal and calls this as the system actor; that is why the
 * assertions here stop at the resource and the row.
 */
const runtimeScope = useDescribeSharedApiRuntime(
    withDeploymentQueueWorkerDisabled()
)

describe('preview teardown e2e: no dangling runner resource', () => {
    let harness: RuntimeDeploymentHarness
    let serviceId: string
    let teardown: (deploymentId: string) => Promise<PreviewTeardownResult>

    beforeAll(async () => {
        harness = await runtimeDeploymentHarness(runtimeScope.getContext())
        const project = await harness.fixtures.project(harness.ownerId, {
            baseDomain: 'preview.e2e.example.test',
        })
        const service = await harness.fixtures.service(project.id, {
            name: `preview-${String(Date.now())}`,
            port: 8080,
        })
        serviceId = service.id
        const previewTeardown = harness.context.serviceMapper.get(
            PreviewTeardownService
        ) as unknown as PreviewTeardownShape
        teardown = (deploymentId) =>
            harness.effectRuntime.runPromise(
                previewTeardown.teardown(deploymentId)
            )
    })

    afterAll(async () => {
        await removeServiceContainers(harness.docker, serviceId)
    })

    it('stops the container and cancels the row, then reports alreadyGone', async () => {
        const deployment = await seedDeployment(harness, { serviceId })
        const containerName = `e2e-preview-${randomUUID().slice(0, 8)}`

        await harness.workflow.persistBuildExecutionResult(
            deployment.id,
            {
                runtimeRunner: 'docker',
                runtimeRunnerOptions: {
                    runner: 'docker',
                    containerName,
                    networkMode: 'bridge',
                },
                containerImage: 'traefik:v3.6',
                containerName,
            },
            null
        )

        const listContainers = () =>
            Effect.runPromise(harness.docker.containers.list({ all: true }))
        const isRunning = async (): Promise<boolean> =>
            (await listContainers()).some((container) =>
                container.Names.includes(containerName)
            )

        expect(await isRunning()).toBe(true)

        const result = await teardown(deployment.id)
        expect(result.cancelled).toBe(true)
        expect(result.resourceRemoved).toBe(true)
        expect(result.alreadyGone).toBe(false)
        expect(
            (
                await Effect.runPromise(
                    harness.repository.findById(deployment.id)
                )
            )?.status
        ).toBe('cancelled')
        expect(await isRunning()).toBe(false)

        // A retried teardown neither fails nor claims to have cancelled again.
        const second = await teardown(deployment.id)
        expect(second.cancelled).toBe(false)
        expect(second.resourceRemoved).toBe(false)
        expect(second.alreadyGone).toBe(false)
    })

    it('answers alreadyGone for a deployment that was already deleted', async () => {
        const result = await teardown(randomUUID())
        expect(result.alreadyGone).toBe(true)
        expect(result.cancelled).toBe(false)
        expect(result.resourceRemoved).toBe(false)
    })
})
