import { Effect } from 'effect'
import z from 'zod/v4'

import { workerJob, type WorkerJobDefinition } from '@deployer/shared/server'
import { AppJobsWorker } from '@deployer/svc-runtime/worker-api'

/**
 * Jobs the standalone execution worker app/service (`svc-execution-worker`) runs.
 *
 * The worker module auto-upserts these schedules into `svc-jobs` at startup.
 * The runtime API tier registers no worker runtime or jobs.
 */
export const appJobsSweepJob = workerJob({
    kind: 'execution.app-jobs.sweep',
    payload: z.object({}),
    schedule: { kind: 'interval', expression: '5s' },
    handler: () =>
        Effect.gen(function* () {
            const worker = yield* AppJobsWorker
            return yield* worker.drainDue()
        }),
})

export const EXECUTION_WORKER_JOBS: readonly WorkerJobDefinition[] = [
    appJobsSweepJob,
]
