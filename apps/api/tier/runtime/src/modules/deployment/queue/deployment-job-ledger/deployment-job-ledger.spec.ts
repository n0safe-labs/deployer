import { Effect } from 'effect'
import { beforeEach, describe, expect, it } from 'vitest'

import { InMemoryDeploymentJobLedger } from '../repositories/in-memory-deployment-job-ledger'

import {
    DeploymentJobConflict,
    type DeploymentJobClaimInput,
    type DeploymentJobLedgerShape,
} from './deployment-job-ledger'

describe('DeploymentJobLedger (in-memory)', () => {
    const deploymentId = '11111111-1111-4111-8111-111111111111'
    const queueJobId = '22222222-2222-4222-8222-222222222222'

    let ledger: DeploymentJobLedgerShape

    const run = <A, E>(effect: Effect.Effect<A, E>) => Effect.runPromise(effect)

    const claimInput = (
        overrides: Partial<DeploymentJobClaimInput> = {}
    ): DeploymentJobClaimInput => ({
        deploymentId,
        queueJobId,
        idempotencyKey: 'deploy:job:1',
        type: 'deploy',
        attempt: 1,
        maxAttempts: 5,
        availableAt: '2026-12-13T09:00:00.000Z',
        leaseOwner: 'worker-1',
        lockToken: 'lock-token-1',
        leaseExpiresAt: '2026-12-13T09:01:00.000Z',
        ...overrides,
    })

    const list = () => run(ledger.listForDeployment(deploymentId))

    beforeEach(() => {
        ledger = new InMemoryDeploymentJobLedger()
    })

    it('records one attempt from claim through heartbeat to completion', async () => {
        const claimed = await run(ledger.claim(claimInput()))
        expect(claimed).toMatchObject({
            deploymentId,
            queueJobId,
            idempotencyKey: 'deploy:job:1',
            attempt: 1,
            status: 'claimed',
            leaseOwner: 'worker-1',
            lockToken: 'lock-token-1',
            completedAt: null,
        })

        const beat = await run(
            ledger.heartbeat({
                queueJobId,
                leaseOwner: 'worker-1',
                lockToken: 'lock-token-1',
                heartbeatAt: '2026-12-13T09:00:30.000Z',
                leaseExpiresAt: '2026-12-13T09:01:30.000Z',
            })
        )
        expect(beat).toMatchObject({
            status: 'running',
            heartbeatAt: '2026-12-13T09:00:30.000Z',
            leaseExpiresAt: '2026-12-13T09:01:30.000Z',
        })

        const completed = await run(
            ledger.complete({
                queueJobId,
                lockToken: 'lock-token-1',
                result: { image: 'registry/acme/api:sha' },
                completedAt: '2026-12-13T09:00:45.000Z',
            })
        )
        expect(completed).toMatchObject({
            status: 'succeeded',
            outcome: 'succeeded',
            completedAt: '2026-12-13T09:00:45.000Z',
            metadata: {
                result: { image: 'registry/acme/api:sha' },
            },
        })
        expect(await list()).toHaveLength(1)
    })

    it('never overwrites a terminal attempt: a late complete is a typed conflict and writes nothing', async () => {
        await run(ledger.claim(claimInput()))
        await run(
            ledger.cancel({
                queueJobId,
                reason: 'operator cancelled the deployment',
            })
        )
        const before = await list()
        expect(before[0]).toMatchObject({
            status: 'cancelled',
            outcome: 'cancelled',
            error: 'operator cancelled the deployment',
        })

        const refused = await run(
            Effect.flip(
                ledger.complete({
                    queueJobId,
                    lockToken: 'lock-token-1',
                    result: { image: 'must-not-be-written' },
                })
            )
        )

        expect(refused).toBeInstanceOf(DeploymentJobConflict)
        expect(refused).toMatchObject({
            code: 'stale_job_result',
            queueJobId,
            lockToken: 'lock-token-1',
        })
        expect(refused.message).toContain('not recorded')
        expect(await list()).toEqual(before)
    })

    it('closes a failed attempt with its error; the next claim is a new attempt', async () => {
        await run(ledger.claim(claimInput()))
        const failed = await run(
            ledger.fail({
                queueJobId,
                lockToken: 'lock-token-1',
                error: 'builder exploded',
                outcome: 'retry_scheduled',
            })
        )
        expect(failed).toMatchObject({
            status: 'failed',
            error: 'builder exploded',
            outcome: 'retry_scheduled',
        })

        const second = await run(
            ledger.claim(
                claimInput({
                    attempt: 2,
                    lockToken: 'lock-token-2',
                })
            )
        )
        expect(second).toMatchObject({ status: 'claimed', attempt: 2 })
        expect((await list()).map((attempt) => attempt.status)).toEqual([
            'failed',
            'claimed',
        ])
    })

    it('expires a held attempt whose lease lapsed and refuses its late completion', async () => {
        await run(ledger.claim(claimInput()))
        expect(
            await run(
                ledger.expire({
                    queueJobId,
                    at: '2026-12-13T09:00:59.000Z',
                })
            )
        ).toBe(0)
        expect(
            await run(
                ledger.expire({
                    queueJobId,
                    at: '2026-12-13T09:01:00.000Z',
                })
            )
        ).toBe(1)

        expect((await list())[0]).toMatchObject({
            status: 'expired',
            outcome: 'expired',
        })
        await expect(
            run(
                ledger.complete({
                    queueJobId,
                    lockToken: 'lock-token-1',
                })
            )
        ).rejects.toBeInstanceOf(DeploymentJobConflict)
    })

    it('opens a distinct attempt row on a re-claim after a reap', async () => {
        const first = await run(ledger.claim(claimInput()))
        await run(
            ledger.expire({
                queueJobId,
                at: '2026-12-13T09:02:00.000Z',
            })
        )
        const second = await run(
            ledger.claim(
                claimInput({
                    attempt: 2,
                    lockToken: 'lock-token-2',
                    leaseExpiresAt: '2026-12-13T09:03:00.000Z',
                })
            )
        )

        expect(second.id).not.toBe(first.id)
        expect(second.attemptKey).not.toBe(first.attemptKey)
        const attempts = await list()
        expect(attempts.map((attempt) => attempt.status)).toEqual([
            'expired',
            'claimed',
        ])
        expect(attempts.map((attempt) => attempt.attemptKey)).toEqual([
            first.attemptKey,
            second.attemptKey,
        ])
    })

    it('is idempotent on one attempt key and scopes a claim to one queue job', async () => {
        const first = await run(ledger.claim(claimInput()))
        const again = await run(ledger.claim(claimInput()))

        expect(again.id).toBe(first.id)
        expect(await list()).toHaveLength(1)

        const secondQueueJob = '33333333-3333-4333-8333-333333333333'
        await run(
            ledger.claim(
                claimInput({
                    queueJobId: secondQueueJob,
                    lockToken: 'lock-token-other-job',
                    leaseExpiresAt: '2026-12-13T09:05:00.000Z',
                })
            )
        )
        expect(await list()).toHaveLength(2)
    })
})
