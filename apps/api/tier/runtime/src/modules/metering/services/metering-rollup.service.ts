import { Context, Effect } from 'effect'

import type { ServiceLifecycleShape } from '@deployer/nest-effect'

import { MeteringRepositoryPort } from '../metering.ports'
import {
    bucketsToRebuild,
    buildRollups,
    retentionCutoffs,
} from '../metering.rollup'
import {
    METERING_RETENTION_DAYS,
    type MeteringRollup,
} from '../metering.types'

const DAY_MS = 24 * 60 * 60 * 1000

/** How often the rollup/retention pass runs. */
const ROLLUP_INTERVAL_MS = 60_000

export type MeteringRollupResult = {
    hourlyBuckets: number
    dailyBuckets: number
    deletedSamples: number
    deletedHourly: number
    deletedDaily: number
}

export type MeteringRollupShape =
    ServiceLifecycleShape<MeteringRepositoryPort> & {
    /** Rebuild recent buckets, then apply retention. Safe to call repeatedly. */
    readonly rebuild: (
        now: Date
    ) => Effect.Effect<MeteringRollupResult, never, MeteringRepositoryPort>
}

/**
 * Turns immutable samples into hourly and daily buckets.
 *
 * The first pass after a restart backfills every day still present in the
 * sample window, so a process that was down for a day does not leave a hole in
 * the daily series. Later passes only touch the current and previous bucket at
 * each resolution. Buckets are REPLACED from the samples, never incremented, so
 * an overlapping pass is idempotent.
 */
export class MeteringRollupService extends Context.Service<
    MeteringRollupService,
    MeteringRollupShape
>()('runtime/MeteringRollupService') {
    static readonly live = class MeteringRollupServiceImpl implements MeteringRollupShape {
        private backfilled = false

        onStart(): Effect.Effect<void> {
            this.backfilled = false
            return Effect.void
        }

        onStop(): Effect.Effect<void> {
            return Effect.void
        }

        run(): Effect.Effect<void, unknown, MeteringRepositoryPort> {
            return Effect.forever(
                this.rebuild(new Date())
                    .pipe(
                        Effect.catchCause((cause) =>
                            Effect.logWarning(
                                `Metering rollup failed: ${String(cause)}`
                            )
                        )
                    )
                    .pipe(Effect.andThen(Effect.sleep(ROLLUP_INTERVAL_MS)))
            )
        }

        rebuild(
            now: Date
        ): ReturnType<MeteringRollupShape['rebuild']> {
            return Effect.gen({ self: this }, function* () {
                const repository = yield* MeteringRepositoryPort
                const cutoffs = retentionCutoffs(now)
                const rollups: MeteringRollup[] = []

                if (!this.backfilled) {
                    const samples = yield* Effect.promise(() =>
                        repository.listSamples(
                            new Date(
                                now.getTime() -
                                    METERING_RETENTION_DAYS * DAY_MS
                            ),
                            now
                        )
                    )
                    rollups.push(
                        ...buildRollups(samples, 'hour'),
                        ...buildRollups(samples, 'day')
                    )
                    this.backfilled = true
                } else {
                    const windows = bucketsToRebuild(now)
                    const hourStart = windows.hours[0] ?? now
                    const dayStart = windows.days[0] ?? now
                    const hourSamples = yield* Effect.promise(() =>
                        repository.listSamples(hourStart, now)
                    )
                    const daySamples = yield* Effect.promise(() =>
                        repository.listSamples(dayStart, now)
                    )
                    const wantedHours = new Set(
                        windows.hours.map((entry) => entry.getTime())
                    )
                    const wantedDays = new Set(
                        windows.days.map((entry) => entry.getTime())
                    )
                    rollups.push(
                        ...buildRollups(hourSamples, 'hour').filter((entry) =>
                            wantedHours.has(entry.bucketStart.getTime())
                        ),
                        ...buildRollups(daySamples, 'day').filter((entry) =>
                            wantedDays.has(entry.bucketStart.getTime())
                        )
                    )
                }

                // Deduplicate by the same key the table's unique index uses.
                const unique = new Map<string, MeteringRollup>()
                for (const rollup of rollups) {
                    unique.set(
                        [
                            rollup.resolution,
                            rollup.serviceId,
                            rollup.environment,
                            String(rollup.bucketStart.getTime()),
                        ].join('|'),
                        rollup
                    )
                }
                yield* Effect.promise(() =>
                    repository.upsertRollups([...unique.values()])
                )

                // Retention runs AFTER the upsert, so a day is rolled up before
                // its source samples disappear.
                const deletedSamples = yield* Effect.promise(() =>
                    repository.deleteSamplesBefore(cutoffs.samplesBefore)
                )
                const deletedHourly = yield* Effect.promise(() =>
                    repository.deleteRollupsBefore(
                        'hour',
                        cutoffs.hourlyBefore
                    )
                )
                const deletedDaily = yield* Effect.promise(() =>
                    repository.deleteRollupsBefore(
                        'day',
                        cutoffs.dailyBefore
                    )
                )

                return {
                    hourlyBuckets: [...unique.values()].filter(
                        (entry) => entry.resolution === 'hour'
                    ).length,
                    dailyBuckets: [...unique.values()].filter(
                        (entry) => entry.resolution === 'day'
                    ).length,
                    deletedSamples,
                    deletedHourly,
                    deletedDaily,
                }
            })
        }
    }
}
