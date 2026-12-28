import { Effect } from 'effect'
import { describe, expect, it, vi } from 'vitest'

import { workerRuntimeProviders } from '@deployer/shared/server'
import { AppJobsWorker } from '@deployer/svc-runtime/worker-api'

import { appJobsSweepJob, EXECUTION_WORKER_JOBS } from './execution-worker-jobs'

describe('EXECUTION_WORKER_JOBS', () => {
    it('registers the execution app-jobs sweep with a 5s interval schedule', () => {
        expect(EXECUTION_WORKER_JOBS.map((job) => job.kind)).toEqual([
            'execution.app-jobs.sweep',
        ])
        for (const job of EXECUTION_WORKER_JOBS) {
            expect(job.payload.safeParse({}).success).toBe(true)
            expect(job.payload.safeParse('not-an-object').success).toBe(false)
            expect(job.payload.safeParse(null).success).toBe(false)
            expect(job.schedule).toEqual({
                kind: 'interval',
                expression: '5s',
            })
            expect(typeof job.handler).toBe('function')
        }
    })

    it('adds no worker providers in API mode', () => {
        const role = process.env.DEPLOYER_PROCESS_ROLE
        const scope = process.env.DEPLOYER_WORKER_SCOPE
        try {
            delete process.env.DEPLOYER_PROCESS_ROLE
            delete process.env.DEPLOYER_WORKER_SCOPE
            const providers = workerRuntimeProviders(
                'execution',
                EXECUTION_WORKER_JOBS
            )
            expect(providers).toEqual([])
        } finally {
            if (role === undefined) delete process.env.DEPLOYER_PROCESS_ROLE
            else process.env.DEPLOYER_PROCESS_ROLE = role
            if (scope === undefined) delete process.env.DEPLOYER_WORKER_SCOPE
            else process.env.DEPLOYER_WORKER_SCOPE = scope
        }
    })

    it('drains due app jobs synchronously from the handler', async () => {
        const drainDue = vi.fn(() => Effect.succeed(2))
        const result = await Effect.runPromise(
            appJobsSweepJob.handler({ job: {} as never, payload: {} }).pipe(
                Effect.provideService(AppJobsWorker, {
                    drainDue,
                } as never)
            )
        )
        expect(drainDue).toHaveBeenCalledTimes(1)
        expect(result).toBe(2)
    })
})
