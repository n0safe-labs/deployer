/**
 * The periodic prune of `docker_runtime_activities`.
 *
 * The table takes one row per docker event (a measured ~18.7k/hour), so without a bound it is the largest
 * table in the database within days. The feed only explains a recent incident: rows older than the window
 * are deleted hourly, and each tick logs the count it removed.
 */

import { Logger } from '@nestjs/common'
import { Effect, Schedule } from 'effect'

import type { EffectHostShape } from '@deployer/nest-effect'

import { DockerRuntimeActivities } from '../../repositories/runtime/docker-runtime-activities'

export const DOCKER_RUNTIME_ACTIVITY_RETENTION_TICK_MS = 60 * 60 * 1_000
export const DOCKER_RUNTIME_ACTIVITY_RETENTION_STARTUP_DELAY_MS = 60_000

/** Nest provider token for the forked clock; mirrors the docker-cleanup scheduler's token. */
export const DOCKER_RUNTIME_ACTIVITY_RETENTION_SCHEDULER = Symbol(
    'runtime:docker-runtime-activity-retention-scheduler'
)

/**
 * Fork the prune with the host so shutdown interrupts it, exactly like the docker-cleanup clock.
 * The first pass waits out boot; each tick deletes the window in one indexed statement.
 */
export function startDockerRuntimeActivityRetentionScheduler(
    host: EffectHostShape,
    options: {
        readonly tickMs?: number
        readonly initialDelayMs?: number
    } = {}
) {
    const logger = new Logger('DockerRuntimeActivityRetentionScheduler')
    const tickMs = options.tickMs ?? DOCKER_RUNTIME_ACTIVITY_RETENTION_TICK_MS
    const initialDelayMs =
        options.initialDelayMs ??
        DOCKER_RUNTIME_ACTIVITY_RETENTION_STARTUP_DELAY_MS

    const stop = host.fork(
        'runtime/docker-runtime-activity-retention',
        Effect.sleep(initialDelayMs).pipe(
            Effect.andThen(
                Effect.repeat(
                    Effect.gen(function* () {
                        const activities = yield* DockerRuntimeActivities
                        const policy = yield* activities.retentionPolicy()
                        if (!policy.enabled) {
                            logger.log(
                                'Runtime activity retention is disabled by retention_policies.docker_activity; skipped prune'
                            )
                            return
                        }
                        if (!policy.usable || policy.days === null) {
                            logger.warn(
                                `Runtime activity retention skipped: ${policy.configurationError ?? 'policy did not resolve a usable window'}`
                            )
                            return
                        }
                        const deleted = yield* activities.prune(
                            new Date(),
                            policy.days
                        )
                        logger.log(
                            `Runtime activity retention deleted ${String(deleted)} row(s) older than ${String(policy.days)} days (source: ${policy.source})`
                        )
                    }).pipe(
                        Effect.catch((error) =>
                            Effect.sync(() => {
                                logger.warn(
                                    `Runtime activity retention failed: ${
                                        error instanceof Error
                                            ? error.message
                                            : String(error)
                                    }`
                                )
                            })
                        )
                    ),
                    Schedule.spaced(tickMs)
                )
            )
        )
    )

    logger.log(
        `Runtime activity retention scheduled every ${String(tickMs / 60_000)} min (window from retention_policies.docker_activity, falling back to docker_event_log_policies)`
    )

    return {
        async onModuleDestroy(): Promise<void> {
            await stop()
        },
    }
}
