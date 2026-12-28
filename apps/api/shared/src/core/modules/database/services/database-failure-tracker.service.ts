import { Logger } from '@nestjs/common'
import { Context, Effect } from 'effect'

import {
    AppLifecyclePhase,
    type AppLifecycleShape,
} from '@n0safe-labs/lifecycle'

import type { ServiceLifecycleShape } from '@deployer/nest-effect'

/** The full PgClient service shape (`PgClient` + `SqlClient`). */
type PgClientShape = Context.Service.Shape<
    typeof import('@effect/sql-pg/PgClient').PgClient
>

export type DatabaseFailureTrackerShape = ServiceLifecycleShape & {
    /** Counts a database failure; the fifth in a row moves the lifecycle to DEGRADED and schedules a recovery probe. */
    readonly recordFailure: () => void
    /** Resets the count, and leaves DEGRADED if the platform was in it. */
    readonly recordSuccess: () => void
}

const THRESHOLD = 5

/** An observer, not a flow: it is called from the pool's error edge, which is synchronous. */
export class DatabaseFailureTracker extends Context.Service<
    DatabaseFailureTracker,
    DatabaseFailureTrackerShape
>()('shared/DatabaseFailureTracker') {
    static readonly live = class DatabaseFailureTrackerImpl implements DatabaseFailureTrackerShape {
        private readonly logger = new Logger('DatabaseFailureTracker')
        private failureCount = 0
        private recoveryTimer: ReturnType<typeof setTimeout> | null = null

        constructor(
            private readonly lifecycle: Pick<
                AppLifecycleShape,
                'stateNow' | 'transitionNow'
            >,
            private readonly client?: PgClientShape | null
        ) {}

        recordSuccess(): void {
            this.failureCount = 0
            if (
                this.lifecycle.stateNow().phase === AppLifecyclePhase.DEGRADED
            ) {
                this.lifecycle.transitionNow(AppLifecyclePhase.READY, {
                    databaseReachable: true,
                })
            }
            if (this.recoveryTimer) {
                clearTimeout(this.recoveryTimer)
                this.recoveryTimer = null
            }
        }

        private scheduleRecovery(): void {
            const delay = Math.min(
                2_000 * Math.pow(2, this.failureCount - THRESHOLD),
                30_000
            )
            this.recoveryTimer = setTimeout(() => {
                void (async () => {
                    try {
                        const client = this.client
                        if (client === undefined || client === null) return
                        await Effect.runPromise(
                            client
                                .unsafe<Record<string, unknown>>('SELECT 1')
                                .pipe(Effect.asVoid)
                        )
                        this.recordSuccess()
                    } catch {
                        this.scheduleRecovery()
                    }
                })()
            }, delay)
        }

        recordFailure(): void {
            this.failureCount++
            if (
                this.failureCount >= THRESHOLD &&
                this.lifecycle.stateNow().phase !== AppLifecyclePhase.DEGRADED
            ) {
                this.logger.warn(
                    `🚨 ${String(this.failureCount)} consecutive DB failures — entering degraded mode`
                )
                this.lifecycle.transitionNow(AppLifecyclePhase.DEGRADED, {
                    error: `${String(this.failureCount)} consecutive database failures`,
                    databaseReachable: false,
                })
                if (this.client !== undefined && this.client !== null)
                    this.scheduleRecovery()
            }
        }

        // A pending recovery probe must not outlive the application.
        onModuleDestroy(): Effect.Effect<void> {
            return Effect.sync(() => {
                if (this.recoveryTimer) {
                    clearTimeout(this.recoveryTimer)
                    this.recoveryTimer = null
                }
            })
        }
    }
}
