import { Effect, Exit } from 'effect'
import { describe, expect, it, vi } from 'vitest'

import { fleetWorkerTasksContract } from '@deployer/fleet-contracts'
import { projectWorkerTasksContract } from '@deployer/project-contracts'
import { WorkerTaskClient } from '@deployer/shared/server'

import { RECONCILIATION_WORKER_JOBS } from './reconciliation-worker-jobs'

const EXPECTED_JOBS = [
    {
        kind: 'reconciliation.domain-verification.run',
        expression: '1m',
        service: 'project',
        contract: projectWorkerTasksContract,
        task: 'domain-verification-run',
    },
    {
        kind: 'reconciliation.status-checks.sweep',
        expression: '5m',
        service: 'fleet',
        contract: fleetWorkerTasksContract,
        task: 'status-checks-sweep',
    },
    {
        kind: 'reconciliation.preview-ttl.sweep',
        expression: '5m',
        service: 'fleet',
        contract: fleetWorkerTasksContract,
        task: 'preview-ttl-sweep',
    },
    {
        kind: 'reconciliation.certificate-inventory.refresh',
        expression: '24h',
        service: 'fleet',
        contract: fleetWorkerTasksContract,
        task: 'certificate-inventory-refresh',
    },
    {
        kind: 'reconciliation.ingress-dns.reconcile',
        expression: '10m',
        service: 'fleet',
        contract: fleetWorkerTasksContract,
        task: 'ingress-dns-reconcile',
    },
    {
        kind: 'reconciliation.mesh-health.tick',
        expression: '60s',
        service: 'fleet',
        contract: fleetWorkerTasksContract,
        task: 'mesh-health-tick',
    },
    {
        kind: 'reconciliation.node-inventory.sync',
        expression: '30s',
        service: 'fleet',
        contract: fleetWorkerTasksContract,
        task: 'node-inventory-sync',
    },
    {
        kind: 'reconciliation.node-evacuation.sweep',
        expression: '30s',
        service: 'fleet',
        contract: fleetWorkerTasksContract,
        task: 'node-evacuation-sweep',
    },
    {
        kind: 'reconciliation.preview-cleanup.sweep',
        expression: '10m',
        service: 'fleet',
        contract: fleetWorkerTasksContract,
        task: 'preview-cleanup-sweep',
    },
    {
        kind: 'reconciliation.preview-orphan-gc.sweep',
        expression: '24h',
        service: 'fleet',
        contract: fleetWorkerTasksContract,
        task: 'preview-orphan-gc',
    },
] as const

describe('RECONCILIATION_WORKER_JOBS', () => {
    it('registers the reconciliation jobs with interval schedules', () => {
        expect(RECONCILIATION_WORKER_JOBS.map((job) => job.kind)).toEqual(
            EXPECTED_JOBS.map((job) => job.kind)
        )
        for (const [index, job] of RECONCILIATION_WORKER_JOBS.entries()) {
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
            const job = RECONCILIATION_WORKER_JOBS.find(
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
