import { Effect } from 'effect'
import z from 'zod/v4'

import { identityWorkerTasksContract } from '@deployer/identity-contracts'
import {
    WorkerTaskClient,
    workerJob,
    type WorkerJobDefinition,
} from '@deployer/shared/server'

/**
 * Jobs the standalone delivery worker app/service (`svc-delivery-worker`) runs.
 *
 * The worker module auto-upserts these schedules into `svc-jobs` at startup.
 */
export const DELIVERY_WORKER_JOBS: readonly WorkerJobDefinition[] = [
    workerJob({
        kind: 'delivery.email-outbox.flush',
        payload: z.object({}),
        schedule: { kind: 'interval', expression: '60s' },
        handler: () =>
            Effect.gen(function* () {
                const tasks = yield* WorkerTaskClient
                return yield* tasks.run(
                    'identity',
                    identityWorkerTasksContract,
                    'email-outbox-flush'
                )
            }),
    }),
    workerJob({
        kind: 'delivery.notifications.digest',
        payload: z.object({}),
        schedule: { kind: 'interval', expression: '60s' },
        handler: () =>
            Effect.gen(function* () {
                const tasks = yield* WorkerTaskClient
                return yield* tasks.run(
                    'identity',
                    identityWorkerTasksContract,
                    'notifications-digest'
                )
            }),
    }),
    workerJob({
        kind: 'delivery.notifications.escalation',
        payload: z.object({}),
        schedule: { kind: 'interval', expression: '30s' },
        handler: () =>
            Effect.gen(function* () {
                const tasks = yield* WorkerTaskClient
                return yield* tasks.run(
                    'identity',
                    identityWorkerTasksContract,
                    'notifications-escalation'
                )
            }),
    }),
]
