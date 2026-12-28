import { randomUUID } from 'node:crypto'

import { Effect } from 'effect'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'

import {
    useDescribeSharedApiRuntime,
    withDeploymentQueueWorkerDisabled,
} from '@/e2e/runtime'

import {
    removeServiceContainers,
    runtimeDeploymentHarness,
    sealedManifest,
    seedDeployment,
    type RuntimeDeploymentHarness,
} from './support/runtime-deployment-harness'

/**
 * DEPLOY-117 — the recovery paths that decide whether an operator can trust the platform.
 *
 * The worker is disabled: each case drives the queue itself (claim → complete), so the
 * assertions are about the domain's behaviour and not a race with the background worker.
 * Rollback and reconciliation run against real Postgres rows; rollback also starts a real
 * container, because "reverts" must mean the recorded image is running again.
 */
const runtimeScope = useDescribeSharedApiRuntime(
    withDeploymentQueueWorkerDisabled()
)

describe('deployment recovery e2e', () => {
    let harness: RuntimeDeploymentHarness
    let serviceId: string

    beforeAll(async () => {
        harness = await runtimeDeploymentHarness(runtimeScope.getContext())
        const project = await harness.fixtures.project(harness.ownerId, {
            baseDomain: 'recovery.e2e.example.test',
        })
        const service = await harness.fixtures.service(project.id, {
            name: `recovery-${String(Date.now())}`,
            port: 8080,
        })
        serviceId = service.id
    })

    afterAll(async () => {
        await removeServiceContainers(harness.docker, serviceId)
    })

    it('rolls back by redeploying the target image, without a build (DEPLOY-074)', async () => {
        const targetImage = 'traefik:v3.6'
        const currentImage = 'redis:7-alpine'

        // The release that is being replaced, actually running.
        const from = await seedDeployment(harness, { serviceId })
        await harness.workflow.persistBuildExecutionResult(
            from.id,
            {
                runtimeRunner: 'docker',
                runtimeRunnerOptions: {
                    runner: 'docker',
                    containerName: `e2e-from-${from.id.slice(0, 8)}`,
                    networkMode: 'bridge',
                },
                containerImage: currentImage,
                containerName: `e2e-from-${from.id.slice(0, 8)}`,
            },
            null
        )
        expect(
            (
                await Effect.runPromise(
                    harness.repository.findById(from.id)
                )
            )?.status
        ).toBe('success')

        // The sealed release to go back to.
        const targetId = randomUUID()
        const target = await Effect.runPromise(
            harness.repository.create({
                id: targetId,
                serviceId,
                triggeredBy: harness.ownerId,
                environment: 'production',
                sourceType: 'custom',
                sourceConfig: {
                    sourceType: 'custom',
                    customData: { containerImage: targetImage },
                },
                releaseManifest: sealedManifest({
                    deploymentId: targetId,
                    serviceId,
                    image: targetImage,
                    actorUserId: harness.ownerId,
                }),
            })
        )
        const targetName = `e2e-target-${target.id.slice(0, 8)}`
        await Effect.runPromise(
            harness.repository.persistBuildArtifacts(target.id, {
                status: 'success',
                containerImage: targetImage,
                containerName: targetName,
            })
        )

        const rollback = await harness.deployment.rollbackDeployment(
            from.id,
            target.id,
            harness.ownerId
        )
        expect(rollback.status).toBe('queued')

        const history = await harness.deployment.getRollbackHistory(from.id)
        const rollbackId = history.rollbacks.at(-1)?.id
        if (!rollbackId) throw new Error('expected a rollback record')

        const workerId = `e2e-recovery-${randomUUID()}`
        const claimed = await harness.deployment.claimQueueJobByIdempotencyKey(
            `rollback:${rollbackId}`,
            {
                workerId,
                types: ['rollback'],
                limit: 1,
                leaseDurationSec: 120,
            }
        )
        if (!claimed?.lockToken) {
            throw new Error('expected a claimed rollback job with a lock token')
        }
        await harness.deployment.completeQueueJob(claimed.id, {
            workerId,
            lockToken: claimed.lockToken,
            result: {},
        })

        const rolledBack = await Effect.runPromise(
            harness.repository.findById(rollback.id)
        )
        expect(rolledBack?.status).toBe('success')
        expect(rolledBack?.containerImage).toBe(targetImage)
        // A revert is a redeploy, never a rebuild.
        expect(rolledBack?.buildStartedAt).toBeNull()

        const metadata = rolledBack?.metadata as
            | {
                  rollbackExecution?: { status?: string }
                  containerLifecycle?: { containerImage?: string }
              }
            | undefined
        expect(metadata?.rollbackExecution?.status).toBe('completed')
        expect(metadata?.containerLifecycle?.containerImage).toBe(targetImage)

        const containers = await Effect.runPromise(
            harness.docker.containers.list({ all: true })
        )
        const restored = containers.find((container) =>
            container.Names.some((name) => name.includes(targetName))
        )
        expect(restored?.Image).toBe(targetImage)
    })

    it('re-emits a job whose lease expired so it runs again (DEPLOY-015)', async () => {
        const idempotencyKey = `e2e:reap:${randomUUID()}`
        const enqueued = await harness.deployment.enqueueQueueJob({
            type: 'cleanup',
            idempotencyKey,
            payload: { serviceId, context: {} },
            maxAttempts: 3,
        })

        const claimed = await harness.deployment.claimQueueJobByIdempotencyKey(
            idempotencyKey,
            {
                workerId: 'e2e-dead-worker',
                types: ['cleanup'],
                limit: 1,
                leaseDurationSec: 1,
            }
        )
        expect(claimed?.status).toBe('claimed')

        const released = await Effect.runPromise(
            harness.lifecycle.reapExpiredLeases(
                new Date(Date.now() + 60 * 60 * 1000)
            )
        )
        expect(released).toBeGreaterThanOrEqual(1)

        const requeued = await harness.deployment.listQueueJobs({
            deploymentId: undefined,
            limit: 100,
            offset: 0,
        })
        const job = requeued.items.find((entry) => entry.id === enqueued.job.id)
        expect(job?.status).toBe('queued')
        expect(job?.workerId).toBeNull()
    })

    it('settles a stranded non-terminal row on restart, leaving no stuck deployment (DEPLOY-016)', async () => {
        const stranded = await seedDeployment(harness, { serviceId })
        await Effect.runPromise(
            harness.repository.updateStatus(stranded.id, 'deploying')
        )

        const reconciled = await harness.effectRuntime.runPromise(
            harness.reconciliation.reconcileOrphanedInFlightDeployments()
        )
        expect(reconciled).toContain(stranded.id)

        const settled = await Effect.runPromise(
            harness.repository.findById(stranded.id)
        )
        expect(settled?.status).toBe('failed')
        expect(settled?.errorMessage ?? '').toBeTruthy()
    })
})
