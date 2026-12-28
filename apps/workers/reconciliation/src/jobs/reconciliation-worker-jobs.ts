import { Effect } from 'effect'
import z from 'zod/v4'

import { fleetWorkerTasksContract } from '@deployer/fleet-contracts'
import { projectWorkerTasksContract } from '@deployer/project-contracts'
import {
    WorkerTaskClient,
    workerJob,
    type WorkerJobDefinition,
} from '@deployer/shared/server'

/**
 * Jobs the standalone reconciliation worker app/service
 * (`svc-reconciliation-worker`) runs. The worker module auto-upserts these
 * schedules into `svc-jobs` at startup.
 */
export const RECONCILIATION_WORKER_JOBS: readonly WorkerJobDefinition[] = [
    workerJob({
        kind: 'reconciliation.domain-verification.run',
        payload: z.object({}),
        schedule: { kind: 'interval', expression: '1m' },
        handler: () =>
            Effect.gen(function* () {
                const tasks = yield* WorkerTaskClient
                return yield* tasks.run(
                    'project',
                    projectWorkerTasksContract,
                    'domain-verification-run'
                )
            }),
    }),
    workerJob({
        kind: 'reconciliation.status-checks.sweep',
        payload: z.object({}),
        schedule: { kind: 'interval', expression: '5m' },
        handler: () =>
            Effect.gen(function* () {
                const tasks = yield* WorkerTaskClient
                return yield* tasks.run(
                    'fleet',
                    fleetWorkerTasksContract,
                    'status-checks-sweep'
                )
            }),
    }),
    workerJob({
        kind: 'reconciliation.preview-ttl.sweep',
        payload: z.object({}),
        schedule: { kind: 'interval', expression: '5m' },
        handler: () =>
            Effect.gen(function* () {
                const tasks = yield* WorkerTaskClient
                return yield* tasks.run(
                    'fleet',
                    fleetWorkerTasksContract,
                    'preview-ttl-sweep'
                )
            }),
    }),
    workerJob({
        kind: 'reconciliation.certificate-inventory.refresh',
        payload: z.object({}),
        schedule: { kind: 'interval', expression: '24h' },
        handler: () =>
            Effect.gen(function* () {
                const tasks = yield* WorkerTaskClient
                return yield* tasks.run(
                    'fleet',
                    fleetWorkerTasksContract,
                    'certificate-inventory-refresh'
                )
            }),
    }),
    workerJob({
        kind: 'reconciliation.ingress-dns.reconcile',
        payload: z.object({}),
        schedule: { kind: 'interval', expression: '10m' },
        handler: () =>
            Effect.gen(function* () {
                const tasks = yield* WorkerTaskClient
                return yield* tasks.run(
                    'fleet',
                    fleetWorkerTasksContract,
                    'ingress-dns-reconcile'
                )
            }),
    }),
    workerJob({
        kind: 'reconciliation.mesh-health.tick',
        payload: z.object({}),
        schedule: { kind: 'interval', expression: '60s' },
        handler: () =>
            Effect.gen(function* () {
                const tasks = yield* WorkerTaskClient
                return yield* tasks.run(
                    'fleet',
                    fleetWorkerTasksContract,
                    'mesh-health-tick'
                )
            }),
    }),
    workerJob({
        kind: 'reconciliation.node-inventory.sync',
        payload: z.object({}),
        schedule: { kind: 'interval', expression: '30s' },
        handler: () =>
            Effect.gen(function* () {
                const tasks = yield* WorkerTaskClient
                return yield* tasks.run(
                    'fleet',
                    fleetWorkerTasksContract,
                    'node-inventory-sync'
                )
            }),
    }),
    workerJob({
        kind: 'reconciliation.node-evacuation.sweep',
        payload: z.object({}),
        schedule: { kind: 'interval', expression: '30s' },
        handler: () =>
            Effect.gen(function* () {
                const tasks = yield* WorkerTaskClient
                return yield* tasks.run(
                    'fleet',
                    fleetWorkerTasksContract,
                    'node-evacuation-sweep'
                )
            }),
    }),
    workerJob({
        kind: 'reconciliation.preview-cleanup.sweep',
        payload: z.object({}),
        schedule: { kind: 'interval', expression: '10m' },
        handler: () =>
            Effect.gen(function* () {
                const tasks = yield* WorkerTaskClient
                return yield* tasks.run(
                    'fleet',
                    fleetWorkerTasksContract,
                    'preview-cleanup-sweep'
                )
            }),
    }),
    workerJob({
        kind: 'reconciliation.preview-orphan-gc.sweep',
        payload: z.object({}),
        schedule: { kind: 'interval', expression: '24h' },
        handler: () =>
            Effect.gen(function* () {
                const tasks = yield* WorkerTaskClient
                return yield* tasks.run(
                    'fleet',
                    fleetWorkerTasksContract,
                    'preview-orphan-gc'
                )
            }),
    }),
]
