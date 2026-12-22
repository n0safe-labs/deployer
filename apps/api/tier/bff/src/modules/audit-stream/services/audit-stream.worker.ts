import { Context, Effect, Schedule } from 'effect'

import type { ServiceLifecycleShape } from '@deployer/nest-effect'

import {
    AuditSiemService,
    type AuditSiemServiceRequirements,
    type AuditSiemWorkerResult,
} from './audit-stream.service'

export const AUDIT_SIEM_WORKER_INTERVAL_ENV = 'AUDIT_SIEM_WORKER_INTERVAL_MS'
export const AUDIT_SIEM_WORKER_INTERVAL_DEFAULT_MS = 15_000
export const AUDIT_SIEM_WORKER_INTERVAL_MIN_MS = 1_000

export type AuditSiemWorkerOptions = {
    readonly intervalMs?: number
}

export type AuditSiemWorkerRequirements =
    AuditSiemService | AuditSiemServiceRequirements

export type AuditSiemWorkerShape =
    ServiceLifecycleShape<AuditSiemWorkerRequirements> & {
        readonly tick: () => Effect.Effect<
            AuditSiemWorkerResult,
            unknown,
            AuditSiemWorkerRequirements
        >
    }

export function readAuditSiemWorkerIntervalMs(
    env: Readonly<Record<string, string | undefined>> = process.env
): number {
    const raw = env[AUDIT_SIEM_WORKER_INTERVAL_ENV]
    if (raw === undefined) return AUDIT_SIEM_WORKER_INTERVAL_DEFAULT_MS
    const value = Number(raw.trim())
    if (!Number.isSafeInteger(value) || value <= 0) {
        return AUDIT_SIEM_WORKER_INTERVAL_DEFAULT_MS
    }
    return Math.max(value, AUDIT_SIEM_WORKER_INTERVAL_MIN_MS)
}

/**
 * Background SIEM delivery worker.
 *
 * Every replica ticks, but each `(sink, source)` checkpoint row carries a lease
 * and `claimDueCheckpoint` uses `FOR UPDATE SKIP LOCKED`: one replica sends a
 * bounded batch, others skip it. A crashed replica's lease expires and the same
 * checkpoint resumes with the same deterministic batch key; delivery is
 * explicitly at-least-once and the cursor advances only after a transport
 * acknowledgement. A failed batch never advances the cursor and backs off
 * exponentially up to the sink's cap.
 */
export class AuditSiemWorker extends Context.Service<
    AuditSiemWorker,
    AuditSiemWorkerShape
>()('bff/AuditSiemWorker') {
    static readonly live = class AuditSiemWorkerImpl implements AuditSiemWorkerShape {
        constructor(private readonly options: AuditSiemWorkerOptions = {}) {}

        private intervalMs(): number {
            return this.options.intervalMs ?? readAuditSiemWorkerIntervalMs()
        }

        tick(): ReturnType<AuditSiemWorkerShape['tick']> {
            return Effect.gen(function* () {
                const service = yield* AuditSiemService
                return yield* service.processDue()
            })
        }

        run(): Effect.Effect<void, never, AuditSiemWorkerRequirements> {
            return Effect.repeat(
                Effect.suspend(() => this.tick()).pipe(
                    Effect.catchCause((cause) =>
                        Effect.logWarning(
                            `Audit SIEM worker tick failed: ${String(cause)}`
                        )
                    )
                ),
                Schedule.spaced(this.intervalMs())
            ).pipe(Effect.asVoid)
        }
    }
}
