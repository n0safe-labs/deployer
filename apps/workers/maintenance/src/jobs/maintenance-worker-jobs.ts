import { Effect } from 'effect'
import z from 'zod/v4'

import { bffWorkerTasksContract } from '@deployer/bff-contracts'
import { healthWorkerTasksContract } from '@deployer/health-contracts'
import { identityWorkerTasksContract } from '@deployer/identity-contracts'
import {
    WorkerTaskClient,
    workerJob,
    type WorkerJobDefinition,
} from '@deployer/shared/server'

const DEFAULT_METRICS_SAMPLE_INTERVAL_MS = 30_000
const MIN_METRICS_SAMPLE_INTERVAL_MS = 5_000

/**
 * Map `OBSERVABILITY_SAMPLE_INTERVAL_MS` to the job schedule expression using
 * the same fallback/clamp semantics as the BFF observability env mapper.
 */
export function metricsSampleIntervalExpression(
    value: string | undefined
): string {
    const parsed = value === undefined ? Number.NaN : Number(value)
    const ms =
        value === undefined ||
        value.trim().length === 0 ||
        !Number.isFinite(parsed)
            ? DEFAULT_METRICS_SAMPLE_INTERVAL_MS
            : Math.max(MIN_METRICS_SAMPLE_INTERVAL_MS, Math.trunc(parsed))
    const seconds = Math.max(5, Math.round(ms / 1000))
    return `${String(seconds)}s`
}

const metricsSampleInterval = metricsSampleIntervalExpression(
    process.env.OBSERVABILITY_SAMPLE_INTERVAL_MS
)

/**
 * Jobs the standalone maintenance worker app/service (`svc-maintenance-worker`)
 * runs. The worker module auto-upserts these schedules into `svc-jobs` at
 * startup.
 */
export const MAINTENANCE_WORKER_JOBS: readonly WorkerJobDefinition[] = [
    workerJob({
        kind: 'maintenance.platform-backup.tick',
        payload: z.object({}),
        schedule: { kind: 'interval', expression: '30s' },
        handler: () =>
            Effect.gen(function* () {
                const tasks = yield* WorkerTaskClient
                return yield* tasks.run(
                    'bff',
                    bffWorkerTasksContract,
                    'backups-tick'
                )
            }),
    }),
    workerJob({
        kind: 'maintenance.platform-audit-retention.run',
        payload: z.object({}),
        schedule: { kind: 'interval', expression: '6h' },
        handler: () =>
            Effect.gen(function* () {
                const tasks = yield* WorkerTaskClient
                return yield* tasks.run(
                    'bff',
                    bffWorkerTasksContract,
                    'platform-audit-retention-run'
                )
            }),
    }),
    workerJob({
        kind: 'maintenance.auth-audit-retention.run',
        payload: z.object({}),
        schedule: { kind: 'interval', expression: '6h' },
        handler: () =>
            Effect.gen(function* () {
                const tasks = yield* WorkerTaskClient
                return yield* tasks.run(
                    'identity',
                    identityWorkerTasksContract,
                    'auth-audit-retention-run'
                )
            }),
    }),
    workerJob({
        kind: 'maintenance.analytics-reports.run',
        payload: z.object({}),
        schedule: { kind: 'interval', expression: '5m' },
        handler: () =>
            Effect.gen(function* () {
                const tasks = yield* WorkerTaskClient
                return yield* tasks.run(
                    'identity',
                    identityWorkerTasksContract,
                    'analytics-reports-run'
                )
            }),
    }),
    workerJob({
        kind: 'maintenance.metrics.sample',
        payload: z.object({}),
        schedule: { kind: 'interval', expression: metricsSampleInterval },
        handler: () =>
            Effect.gen(function* () {
                const tasks = yield* WorkerTaskClient
                return yield* tasks.run(
                    'bff',
                    bffWorkerTasksContract,
                    'metrics-sample'
                )
            }),
    }),
    workerJob({
        kind: 'maintenance.alerts.evaluate',
        payload: z.object({}),
        schedule: { kind: 'interval', expression: '60s' },
        handler: () =>
            Effect.gen(function* () {
                const tasks = yield* WorkerTaskClient
                return yield* tasks.run(
                    'bff',
                    bffWorkerTasksContract,
                    'alerts-evaluate'
                )
            }),
    }),
    workerJob({
        kind: 'maintenance.service-health.sweep',
        payload: z.object({}),
        schedule: { kind: 'interval', expression: '60s' },
        handler: () =>
            Effect.gen(function* () {
                const tasks = yield* WorkerTaskClient
                return yield* tasks.run(
                    'health',
                    healthWorkerTasksContract,
                    'service-health-sweep'
                )
            }),
    }),
]
