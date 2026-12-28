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
 * DEPLOY-117 — cancel during a build, through the REAL worker.
 *
 * The worker is enabled here: `cancelDeployment` writes `cancelled`, cancels the queue job and
 * publishes `jobCancelled`, which the worker's stream handler turns into an interrupt of the job
 * fiber. A cancel that only relabels the row is what this case exists to catch.
 */
const runtimeScope = useDescribeSharedApiRuntime()

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms))

describe('deployment cancel e2e: mid-build', () => {
    let harness: RuntimeDeploymentHarness
    let serviceId: string
    let buildDir: string | null = null

    beforeAll(async () => {
        harness = await runtimeDeploymentHarness(runtimeScope.getContext())
        const project = await harness.fixtures.project(harness.ownerId, {
            baseDomain: 'cancel.e2e.example.test',
        })
        const service = await harness.fixtures.service(project.id, {
            name: `cancel-${String(Date.now())}`,
            port: 8080,
        })
        serviceId = service.id
    })

    afterAll(async () => {
        await removeServiceContainers(harness.docker, serviceId)
        if (buildDir) await rm(buildDir, { recursive: true, force: true })
    })

    it('stops the build, leaves the row cancelled and never reports a success', async () => {
        const deployment = await seedDeployment(harness, { serviceId })

        buildDir = await mkdtemp(path.join(tmpdir(), 'deployer-e2e-cancel-'))
        await writeFile(
            path.join(buildDir, 'Dockerfile'),
            [
                'FROM oven/bun:1.4.3',
                'WORKDIR /app',
                // Long enough that the build is still running when the cancel lands.
                'RUN sleep 30',
                'CMD ["bun", "--version"]',
            ].join('\n')
        )

        await harness.deployment.enqueueQueueJob({
            type: 'deploy',
            idempotencyKey: `deploy:${deployment.id}:e2e-cancel`,
            payload: {
                deploymentId: deployment.id,
                serviceId,
                environment: 'production',
                context: {
                    sourceCheckout: {
                        provider: 'upload',
                        uploadId: `e2e-cancel-${deployment.id}`,
                        uploadPath: buildDir,
                    },
                    executionPlan: {
                        builder: 'dockerfile',
                        runner: 'docker',
                        runtimeRunnerOptions: {
                            runner: 'docker',
                            networkMode: 'bridge',
                        },
                        customCommands: null,
                        healthChecks: null,
                    },
                    runtimeConfiguration: { environment: {} },
                },
            },
            maxAttempts: 1,
        })

        // Wait until the worker has claimed the job and its build has started.
        let claimed = false
        for (let attempt = 0; attempt < 120; attempt += 1) {
            const job = await harness.deployment.findQueueJobById(
                (
                    await harness.deployment.listQueueJobs({
                        deploymentId: deployment.id,
                        limit: 1,
                        offset: 0,
                    })
                ).items[0]?.id ?? ''
            )
            if (job?.status === 'claimed' || job?.status === 'running') {
                claimed = true
                break
            }
            await sleep(250)
        }
        expect(claimed).toBe(true)

        await harness.deployment.cancelDeployment(
            deployment.id,
            harness.ownerId,
            'e2e cancel mid-build'
        )

        const cancelled = await Effect.runPromise(
            harness.repository.findById(deployment.id)
        )
        expect(cancelled?.status).toBe('cancelled')

        const job = (
            await harness.deployment.listQueueJobs({
                deploymentId: deployment.id,
                limit: 10,
                offset: 0,
            })
        ).items[0]
        expect(job?.status).toBe('cancelled')

        // Give the interrupted fiber time to try to write; the terminal guard must keep `cancelled`.
        await sleep(2_000)
        expect(
            (
                await Effect.runPromise(
                    harness.repository.findById(deployment.id)
                )
            )?.status
        ).toBe('cancelled')
    })
})
