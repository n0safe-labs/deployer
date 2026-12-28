import { Effect, Exit } from 'effect'
import { describe, expect, it, vi } from 'vitest'

import { bffWorkerTasksContract } from '@deployer/bff-contracts'
import { healthWorkerTasksContract } from '@deployer/health-contracts'
import { identityWorkerTasksContract } from '@deployer/identity-contracts'
import { WorkerTaskClient } from '@deployer/shared/server'

import {
    MAINTENANCE_WORKER_JOBS,
    metricsSampleIntervalExpression,
} from './maintenance-worker-jobs'

const EXPECTED_JOBS = [
    {
        kind: 'maintenance.platform-backup.tick',
        expression: '30s',
        service: 'bff',
        contract: bffWorkerTasksContract,
        task: 'backups-tick',
    },
    {
        kind: 'maintenance.platform-audit-retention.run',
        expression: '6h',
        service: 'bff',
        contract: bffWorkerTasksContract,
        task: 'platform-audit-retention-run',
    },
    {
        kind: 'maintenance.auth-audit-retention.run',
        expression: '6h',
        service: 'identity',
        contract: identityWorkerTasksContract,
        task: 'auth-audit-retention-run',
    },
    {
        kind: 'maintenance.analytics-reports.run',
        expression: '5m',
        service: 'identity',
        contract: identityWorkerTasksContract,
        task: 'analytics-reports-run',
    },
    {
        kind: 'maintenance.metrics.sample',
        expression: '30s',
        service: 'bff',
        contract: bffWorkerTasksContract,
        task: 'metrics-sample',
    },
    {
        kind: 'maintenance.alerts.evaluate',
        expression: '60s',
        service: 'bff',
        contract: bffWorkerTasksContract,
        task: 'alerts-evaluate',
    },
    {
        kind: 'maintenance.service-health.sweep',
        expression: '60s',
        service: 'health',
        contract: healthWorkerTasksContract,
        task: 'service-health-sweep',
    },
] as const

describe('MAINTENANCE_WORKER_JOBS', () => {
    it('registers the maintenance jobs with interval schedules', () => {
        expect(MAINTENANCE_WORKER_JOBS.map((job) => job.kind)).toEqual(
            EXPECTED_JOBS.map((job) => job.kind)
        )
        for (const [index, job] of MAINTENANCE_WORKER_JOBS.entries()) {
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

    it('derives the metrics sample interval with the BFF mapper semantics', () => {
        expect(metricsSampleIntervalExpression(undefined)).toBe('30s')
        expect(metricsSampleIntervalExpression('')).toBe('30s')
        expect(metricsSampleIntervalExpression('   ')).toBe('30s')
        expect(metricsSampleIntervalExpression('not-a-number')).toBe('30s')
        expect(metricsSampleIntervalExpression('Infinity')).toBe('30s')
        expect(metricsSampleIntervalExpression('100')).toBe('5s')
        expect(metricsSampleIntervalExpression('60000')).toBe('60s')
    })

    it('dispatches each job through WorkerTaskClient', async () => {
        for (const expected of EXPECTED_JOBS) {
            const job = MAINTENANCE_WORKER_JOBS.find(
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
                expected.service,
                expected.contract,
                expected.task
            )
        }
    })
})
