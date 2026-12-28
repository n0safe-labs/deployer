import { Effect, Exit } from 'effect'
import { describe, expect, it, vi } from 'vitest'

import { identityWorkerTasksContract } from '@deployer/identity-contracts'
import { WorkerTaskClient } from '@deployer/shared/server'

import { DELIVERY_WORKER_JOBS } from './delivery-worker-jobs'

const EXPECTED_JOBS = [
    {
        kind: 'delivery.email-outbox.flush',
        expression: '60s',
        task: 'email-outbox-flush',
    },
    {
        kind: 'delivery.notifications.digest',
        expression: '60s',
        task: 'notifications-digest',
    },
    {
        kind: 'delivery.notifications.escalation',
        expression: '30s',
        task: 'notifications-escalation',
    },
] as const

describe('DELIVERY_WORKER_JOBS', () => {
    it('registers the delivery jobs with interval schedules', () => {
        expect(DELIVERY_WORKER_JOBS.map((job) => job.kind)).toEqual(
            EXPECTED_JOBS.map((job) => job.kind)
        )
        for (const [index, job] of DELIVERY_WORKER_JOBS.entries()) {
            const expected = EXPECTED_JOBS[index]
            if (expected === undefined) throw new Error('missing expected job')
            expect(job.payload.safeParse({}).success).toBe(true)
            expect(job.payload.safeParse('not-an-object').success).toBe(false)
            expect(job.payload.safeParse(null).success).toBe(false)
            expect(job.schedule).toEqual({
                kind: 'interval',
                expression: expected.expression,
            })
            expect(typeof job.handler).toBe('function')
        }
    })

    it('dispatches each job through WorkerTaskClient', async () => {
        for (const expected of EXPECTED_JOBS) {
            const job = DELIVERY_WORKER_JOBS.find(
                (candidate) => candidate.kind === expected.kind
            )
            if (job === undefined) throw new Error('missing job')
            const run = vi.fn(() => Effect.succeed({ result: 'ok' }))
            const exit = await Effect.runPromiseExit(
                job.handler({ job: {} as never, payload: {} }).pipe(
                    Effect.provideService(WorkerTaskClient, {
                        run,
                    } as never)
                )
            )
            expect(Exit.isSuccess(exit)).toBe(true)
            expect(run).toHaveBeenCalledTimes(1)
            expect(run).toHaveBeenCalledWith(
                'identity',
                identityWorkerTasksContract,
                expected.task
            )
        }
    })
})
