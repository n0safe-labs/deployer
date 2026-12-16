import { Effect } from 'effect'
import { describe, expect, it, vi } from 'vitest'

import {
    RuntimeConflict,
    RuntimeNotFound,
} from '../../../../core/runtime.errors'
import { DeploymentQueueLifecycle } from '../deployment-queue-lifecycle/deployment-queue-lifecycle.service'
import { InMemoryDeploymentQueueRepository } from '../repositories/in-memory-deployment-queue.repository'

import { deploymentRetryPolicyFor } from './deployment-queue-policy'

const base = deploymentRetryPolicyFor('deploy')

describe('persisted deployment retry policies', () => {
    const updateInput = (expectedRevision: number) => ({
        label: base.label,
        jobType: 'deploy' as const,
        taskType: 'execute' as const,
        maxAttempts: 2,
        strategy: 'fixed' as const,
        initialBackoffMs: 250,
        maxBackoffMs: 500,
        multiplier: 1,
        jitterRatio: 0,
        retryableErrorCodes: ['NETWORK'],
        nonRetryableErrorCodes: ['VALIDATION'],
        enabled: true,
        metadata: null,
        expectedRevision,
    })

    it('stores a version-guarded update and refuses a stale revision', async () => {
        const repo = new InMemoryDeploymentQueueRepository()
        const updated = await Effect.runPromise(
            repo.updateRetryPolicy('deploy-default', updateInput(1), 'op-1')
        )
        expect(updated.ok).toBe(true)
        if (!updated.ok) return
        expect(updated.record.revision).toBe(2)
        expect(updated.record.policy.maxAttempts).toBe(2)
        expect(updated.record.policy.revision).toBe(2)

        const conflict = await Effect.runPromise(
            repo.updateRetryPolicy('deploy-default', updateInput(1), 'op-2')
        )
        expect(conflict).toMatchObject({
            ok: false,
            reason: 'conflict',
            current: { revision: 2 },
        })
        const missing = await Effect.runPromise(
            repo.updateRetryPolicy('unknown', updateInput(1), 'op-2')
        )
        expect(missing).toEqual({ ok: false, reason: 'not_found' })
    })

    it('resolves the persisted cap for a job type and maps lifecycle conflicts to typed errors', async () => {
        const repo = new InMemoryDeploymentQueueRepository()
        const events = { emit: vi.fn() }
        const lifecycle = new DeploymentQueueLifecycle.live(
            repo,
            events as never
        )
        expect(
            await Effect.runPromise(lifecycle.resolveRetryPolicy('deploy'))
        ).toMatchObject({ maxAttempts: 5 })

        await Effect.runPromise(
            lifecycle.updateRetryPolicy(
                'deploy-default',
                updateInput(1),
                'op-1'
            )
        )
        expect(
            await Effect.runPromise(lifecycle.resolveRetryPolicy('deploy'))
        ).toMatchObject({ maxAttempts: 2, strategy: 'fixed' })

        const conflict = await Effect.runPromise(
            Effect.flip(
                lifecycle.updateRetryPolicy(
                    'deploy-default',
                    updateInput(1),
                    'op-2'
                )
            )
        )
        expect(conflict).toBeInstanceOf(RuntimeConflict)
        const missing = await Effect.runPromise(
            Effect.flip(
                lifecycle.updateRetryPolicy('nope', updateInput(1), 'op-2')
            )
        )
        expect(missing).toBeInstanceOf(RuntimeNotFound)
    })

    it('cancels queued jobs of the same service when the release policy says cancel', async () => {
        const repo = new InMemoryDeploymentQueueRepository()
        const lifecycle = new DeploymentQueueLifecycle.live(repo, {
            emit: vi.fn(),
        } as never)
        const serviceId = '11111111-1111-4111-8111-111111111111'
        const projectId = '22222222-2222-4222-8222-222222222222'
        await Effect.runPromise(
            lifecycle.enqueueQueueJob({
                type: 'deploy',
                idempotencyKey: 'old-deploy',
                maxAttempts: 5,
                payload: {
                    deploymentId: '33333333-3333-4333-8333-333333333333',
                    serviceId,
                    projectId,
                    context: { releaseConcurrency: 'queue' },
                },
            })
        )
        const newest = await Effect.runPromise(
            lifecycle.enqueueQueueJob({
                type: 'deploy',
                idempotencyKey: 'new-deploy',
                maxAttempts: 5,
                payload: {
                    deploymentId: '44444444-4444-4444-8444-444444444444',
                    serviceId,
                    projectId,
                    context: { releaseConcurrency: 'cancel' },
                },
            })
        )
        const old = await Effect.runPromise(
            repo.findById(
                (
                    await Effect.runPromise(
                        lifecycle.listQueueJobs({
                            limit: 10,
                            offset: 0,
                        })
                    )
                ).items.find((job) => job.idempotencyKey === 'old-deploy')
                    ?.id ?? ''
            )
        )
        expect(old?.status).toBe('cancelled')
        expect(old?.lastError).toBe('superseded_by_newer_release')
        expect(newest.job.status).toBe('queued')
    })

    it('keeps an allow-mode job untouched beside a same-service queued job', async () => {
        const repo = new InMemoryDeploymentQueueRepository()
        const lifecycle = new DeploymentQueueLifecycle.live(repo, {
            emit: vi.fn(),
        } as never)
        const serviceId = '11111111-1111-4111-8111-111111111111'
        const projectId = '22222222-2222-4222-8222-222222222222'
        const first = await Effect.runPromise(
            lifecycle.enqueueQueueJob({
                type: 'deploy',
                idempotencyKey: 'first',
                maxAttempts: 5,
                payload: {
                    deploymentId: '33333333-3333-4333-8333-333333333333',
                    serviceId,
                    projectId,
                    context: { releaseConcurrency: 'allow' },
                },
            })
        )
        const second = await Effect.runPromise(
            lifecycle.enqueueQueueJob({
                type: 'deploy',
                idempotencyKey: 'second',
                maxAttempts: 5,
                payload: {
                    deploymentId: '44444444-4444-4444-8444-444444444444',
                    serviceId,
                    projectId,
                    context: { releaseConcurrency: 'allow' },
                },
            })
        )
        expect(first.job.status).toBe('queued')
        expect(second.job.status).toBe('queued')
    })
})
