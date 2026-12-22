import { Context, Effect, Schedule } from 'effect'

import type { RetentionRun } from '@deployer/bff-contracts/modules/retention/retention'
import type { ServiceLifecycleShape } from '@deployer/nest-effect'
import type { StorageFailure } from '@deployer/shared/core/modules/database/storage'

import {
    RuntimeLogRetentionService,
    type RuntimeLogRetentionServiceRequirements,
} from './retention.service'

/** Worker scan interval is configurable; an invalid value falls back to the default. */
export const RUNTIME_LOG_RETENTION_INTERVAL_ENV =
    'RUNTIME_LOG_RETENTION_INTERVAL_MS'
export const RUNTIME_LOG_RETENTION_INTERVAL_DEFAULT_MS = 60 * 60 * 1000
export const RUNTIME_LOG_RETENTION_INTERVAL_MIN_MS = 60_000

export type RuntimeLogRetentionWorkerOptions = {
    readonly intervalMs?: number
}

export type RuntimeLogRetentionWorkerRequirements =
    RuntimeLogRetentionService | RuntimeLogRetentionServiceRequirements

export type RuntimeLogRetentionWorkerShape =
    ServiceLifecycleShape<RuntimeLogRetentionWorkerRequirements> & {
        readonly tick: () => Effect.Effect<
            { readonly runs: RetentionRun[] },
            StorageFailure,
            RuntimeLogRetentionWorkerRequirements
        >
    }

export function readRuntimeLogRetentionIntervalMs(
    env: Readonly<Record<string, string | undefined>> = process.env
): number {
    const raw = env[RUNTIME_LOG_RETENTION_INTERVAL_ENV]
    if (raw === undefined) {
        return RUNTIME_LOG_RETENTION_INTERVAL_DEFAULT_MS
    }
    const value = Number(raw.trim())
    if (!Number.isSafeInteger(value) || value <= 0) {
        return RUNTIME_LOG_RETENTION_INTERVAL_DEFAULT_MS
    }
    return Math.max(value, RUNTIME_LOG_RETENTION_INTERVAL_MIN_MS)
}

/**
 * Scheduled runtime-log retention worker.
 *
 * ── WHY LEASES ───────────────────────────────────────────────────────────────
 * Multiple BFF replicas tick. Each policy scope has a conditional lease row, so
 * one replica claims a scope and the others skip with a typed conflict instead
 * of pruning the same prefix twice. A crashed replica's lease expires and is
 * taken over along with the persisted checkpoint.
 *
 * ── WHY BOUNDED ──────────────────────────────────────────────────────────────
 * Each tick processes at most the scheduled policy limit; each run processes at
 * most `maxBatches` batches of `batchSize` rows. A partial run leaves its
 * checkpoint for the next tick rather than unbounded deletion in one process.
 */
export class RuntimeLogRetentionWorker extends Context.Service<
    RuntimeLogRetentionWorker,
    RuntimeLogRetentionWorkerShape
>()('bff/RuntimeLogRetentionWorker') {
    static readonly live = class RuntimeLogRetentionWorkerImpl implements RuntimeLogRetentionWorkerShape {
        constructor(
            private readonly options: RuntimeLogRetentionWorkerOptions = {}
        ) {}

        private intervalMs(): number {
            return (
                this.options.intervalMs ?? readRuntimeLogRetentionIntervalMs()
            )
        }

        tick(): ReturnType<RuntimeLogRetentionWorkerShape['tick']> {
            return Effect.gen(function* () {
                const service = yield* RuntimeLogRetentionService
                return yield* service.enforceScheduled()
            })
        }

        run(): Effect.Effect<
            void,
            never,
            RuntimeLogRetentionWorkerRequirements
        > {
            return Effect.repeat(
                Effect.suspend(() => this.tick()).pipe(
                    Effect.catchCause((cause) =>
                        Effect.logWarning(
                            `Runtime-log retention worker tick failed: ${String(cause)}`
                        )
                    )
                ),
                Schedule.spaced(this.intervalMs())
            ).pipe(Effect.asVoid)
        }
    }
}
