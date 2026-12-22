import { Context, Effect, Schedule } from 'effect'

import type { ServiceLifecycleShape } from '@deployer/nest-effect'
import type { DatabasePort } from '@deployer/shared/core/modules/database/storage'

import { PlatformAuditRepository } from '../../platform-audit/repositories/platform-audit.repository'
import { requestAuditMetadata } from '../../platform-audit/services/platform-audit.metadata'
import { PlatformAuditService } from '../../platform-audit/services/platform-audit.service'
import { FeatureFlagScheduleRepository } from '../repositories/feature-flag-schedule.repository'

import type {
    FeatureFlagDueOutcome,
    FeatureFlagScheduleRecord,
} from '../feature-flag.model'

/** How often the BFF scans for due scheduled flag changes. */
export const FEATURE_FLAG_SCHEDULE_SCHEDULER_TICK_MS = 30_000
export const FEATURE_FLAG_SCHEDULE_SCHEDULER_BATCH_SIZE = 50

export type FeatureFlagScheduleSchedulerOptions = {
    /** Injected so a spec controls "now". */
    readonly now?: () => Date
    readonly tickMs?: number
    readonly batchSize?: number
}

export type FeatureFlagScheduleSchedulerRequirements =
    | FeatureFlagScheduleRepository
    | PlatformAuditService
    | PlatformAuditRepository
    | DatabasePort

export type FeatureFlagScheduleSchedulerShape =
    ServiceLifecycleShape<FeatureFlagScheduleSchedulerRequirements> & {
        /**
         * One due pass. Per-row failures are logged and the batch continues.
         * Returns the typed outcomes for specs; never throws for a row failure.
         */
        readonly tick: () => Effect.Effect<
            readonly FeatureFlagDueOutcome[],
            never,
            FeatureFlagScheduleSchedulerRequirements
        >
    }

/**
 * Background due-schedule processor for feature-flag changes.
 *
 * The repository transaction owns row locking and the conditional apply; this
 * loop only selects due rows, calls one transaction per row and records the
 * audit outcome. A second tick (or replica) sees the terminal status and does
 * nothing, so double-apply is impossible.
 */
export class FeatureFlagScheduleScheduler extends Context.Service<
    FeatureFlagScheduleScheduler,
    FeatureFlagScheduleSchedulerShape
>()('bff/FeatureFlagScheduleScheduler') {
    static readonly live = class FeatureFlagScheduleSchedulerImpl implements FeatureFlagScheduleSchedulerShape {
        constructor(
            private readonly options: FeatureFlagScheduleSchedulerOptions = {}
        ) {}

        private now(): Date {
            return this.options.now?.() ?? new Date()
        }

        private tickMs(): number {
            return Math.max(
                1_000,
                Math.trunc(
                    this.options.tickMs ??
                        FEATURE_FLAG_SCHEDULE_SCHEDULER_TICK_MS
                )
            )
        }

        private batchSize(): number {
            return Math.max(
                1,
                Math.trunc(
                    this.options.batchSize ??
                        FEATURE_FLAG_SCHEDULE_SCHEDULER_BATCH_SIZE
                )
            )
        }

        run(): Effect.Effect<
            void,
            never,
            FeatureFlagScheduleSchedulerRequirements
        > {
            return Effect.repeat(
                Effect.suspend(() => this.tick()).pipe(
                    Effect.catchCause((cause) =>
                        Effect.logWarning(
                            `Feature flag schedule scheduler tick failed: ${String(cause)}`
                        )
                    )
                ),
                Schedule.spaced(this.tickMs())
            ).pipe(Effect.asVoid)
        }

        tick(): ReturnType<FeatureFlagScheduleSchedulerShape['tick']> {
            return Effect.gen({ self: this }, function* () {
                const schedules = yield* FeatureFlagScheduleRepository
                const audit = yield* PlatformAuditService
                const at = this.now()
                const rows = yield* schedules
                    .listDueSchedulesForBackground({
                        at,
                        limit: this.batchSize(),
                    })
                    .pipe(
                        Effect.catchCause((cause) =>
                            Effect.logWarning(
                                `Feature flag schedule due scan failed: ${String(cause)}`
                            ).pipe(
                                Effect.as(
                                    [] as readonly FeatureFlagScheduleRecord[]
                                )
                            )
                        )
                    )
                const outcomes: FeatureFlagDueOutcome[] = []
                for (const row of rows) {
                    const result = yield* Effect.result(
                        schedules.applyDueSchedule(
                            row.organizationId,
                            row.id,
                            at
                        )
                    )
                    if (result._tag === 'Failure') {
                        yield* Effect.logWarning(
                            `Feature flag schedule ${row.id} due pass failed: ${String(result.failure)}`
                        )
                        continue
                    }
                    const outcome = result.success
                    outcomes.push(outcome)
                    if (outcome.kind === 'applied') {
                        yield* audit.recordQuietly({
                            actorUserId: null,
                            actorLabel: 'system:feature-flag-scheduler',
                            action: 'flag.schedule.apply',
                            resourceType: 'feature_flag_schedule',
                            resourceId: outcome.schedule.id,
                            summary: `Applied scheduled change ${outcome.schedule.id} (${outcome.schedule.status})`,
                            metadata: requestAuditMetadata(
                                'POST',
                                '/flags/schedules/due',
                                200,
                                ['status']
                            ),
                            occurredAt: at,
                        })
                    } else if (outcome.kind === 'refused') {
                        yield* audit.recordQuietly({
                            actorUserId: null,
                            actorLabel: 'system:feature-flag-scheduler',
                            action: 'flag.schedule.refuse',
                            resourceType: 'feature_flag_schedule',
                            resourceId: outcome.schedule.id,
                            summary: `Refused scheduled change ${outcome.schedule.id} (${outcome.code})`,
                            metadata: requestAuditMetadata(
                                'POST',
                                '/flags/schedules/due',
                                200,
                                ['status']
                            ),
                            occurredAt: at,
                        })
                    }
                }
                return outcomes
            })
        }
    }
}
