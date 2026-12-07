/** FEAT-051 — the periodic evaluator. It ticks often; the policy decides when a sweep actually runs. */

import { Logger } from '@nestjs/common'
import { Effect, Schedule } from 'effect'

import type { EffectHostShape } from '@deployer/nest-effect'

import { DockerCleanup } from './docker-cleanup.service'

export const DOCKER_CLEANUP_TICK_MS = 60_000
export const DOCKER_CLEANUP_STARTUP_DELAY_MS = 60_000

/** Nest provider token for the forked clock; mirrors the image-GC sweep's factory token. */
export const DOCKER_CLEANUP_SCHEDULER = Symbol(
    'runtime:docker-cleanup-scheduler'
)

/**
 * Fork the clock with the host so shutdown interrupts it, exactly like the
 * image-GC and retention sweeps. The tick itself is cheap: it reads the policy
 * and only calls the sweeper when the interval and disk threshold allow it.
 */
export function startDockerCleanupScheduler(
    host: EffectHostShape,
    options: {
        readonly tickMs?: number
        readonly initialDelayMs?: number
    } = {}
) {
    const logger = new Logger('DockerCleanupScheduler')
    const tickMs = options.tickMs ?? DOCKER_CLEANUP_TICK_MS
    const initialDelayMs =
        options.initialDelayMs ?? DOCKER_CLEANUP_STARTUP_DELAY_MS

    const stop = host.fork(
        'runtime/docker-cleanup-scheduler',
        Effect.sleep(initialDelayMs).pipe(
            Effect.andThen(
                Effect.repeat(
                    Effect.gen(function* () {
                        const cleanup = yield* DockerCleanup
                        const result = yield* cleanup.runIfDue()
                        if (result?.accepted === true) {
                            logger.log(
                                `Docker cleanup ${result.run?.status ?? 'finished'} (${result.run?.trigger ?? 'scheduled'})`
                            )
                        }
                    }).pipe(
                        Effect.catch((error) =>
                            Effect.sync(() => {
                                logger.warn(
                                    `Docker cleanup tick failed: ${String(error)}`
                                )
                            })
                        )
                    ),
                    Schedule.spaced(tickMs)
                )
            )
        )
    )

    logger.log(`Docker cleanup scheduled every ${String(tickMs / 1000)}s`)

    return {
        async onModuleDestroy(): Promise<void> {
            await stop()
        },
    }
}
