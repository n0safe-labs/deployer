/**
 * F04 — the periodic image-scan lifecycle tick.
 *
 * Every tick reads the persisted fleet policy and prunes scan history (expired rows plus
 * per-image overflow) whether or not rescan is enabled. When rescan is enabled it also
 * asks the auto-scan listener for an age-based pass over tracked images, reusing the
 * queue's dedupe, cooldown and host-pressure gates.
 */

import { Logger } from '@nestjs/common'
import { Effect, Schedule } from 'effect'

import type { EffectHostShape } from '@deployer/nest-effect'

import { DockerImageScansStore } from '../../../repositories/images/security/docker-image-scans.store'

import { DockerImageAutoScanListenerService } from './docker-image-auto-scan-listener.service'

export const DOCKER_IMAGE_SCAN_POLICY_TICK_MS = 15 * 60 * 1_000
export const DOCKER_IMAGE_SCAN_POLICY_STARTUP_DELAY_MS = 60_000

/** Nest provider token for the forked clock; mirrors the docker-cleanup scheduler's token. */
export const DOCKER_IMAGE_SCAN_POLICY_SCHEDULER = Symbol(
    'runtime:docker-image-scan-policy-scheduler'
)

/**
 * Fork the policy tick with the host so shutdown interrupts it. Each tick catches its
 * own failure so one bad database or scanner pass does not kill the loop.
 */
export function startDockerImageScanPolicyScheduler(
    host: EffectHostShape,
    options: {
        readonly tickMs?: number
        readonly initialDelayMs?: number
    } = {}
) {
    const logger = new Logger('DockerImageScanPolicyScheduler')
    const tickMs = options.tickMs ?? DOCKER_IMAGE_SCAN_POLICY_TICK_MS
    const initialDelayMs =
        options.initialDelayMs ?? DOCKER_IMAGE_SCAN_POLICY_STARTUP_DELAY_MS

    const stop = host.fork(
        'runtime/docker-image-scan-policy-scheduler',
        Effect.sleep(initialDelayMs).pipe(
            Effect.andThen(
                Effect.repeat(
                    Effect.gen(function* () {
                        const scans = yield* DockerImageScansStore
                        const policy = yield* scans.readPolicy()
                        const now = new Date()
                        const deleted = yield* scans.pruneHistory({
                            now,
                            retentionDays: policy.historyRetentionDays,
                            maxEntriesPerImage:
                                policy.historyMaxEntriesPerImage,
                        })

                        let queued = 0
                        if (policy.rescanEnabled) {
                            const listener =
                                yield* DockerImageAutoScanListenerService
                            const result = yield* Effect.tryPromise({
                                try: async (signal) => {
                                    signal.throwIfAborted()
                                    const result =
                                        await listener.runRescanPolicyPass(
                                            policy
                                        )
                                    signal.throwIfAborted()
                                    return result
                                },
                                catch: (error) => error,
                            }).pipe(
                                Effect.catch((error) =>
                                    Effect.sync(() => {
                                        logger.warn(
                                            `Image scan rescan pass failed: ${
                                                error instanceof Error
                                                    ? error.message
                                                    : String(error)
                                            }`
                                        )
                                        return { checked: 0, queued: 0 }
                                    })
                                )
                            )
                            queued = result.queued
                        }

                        logger.log(
                            `Image scan policy tick: pruned ${String(deleted)} history row(s), ${
                                policy.rescanEnabled
                                    ? `queued ${String(queued)} rescan(s) older than ${String(policy.rescanMaxAgeHours)}h`
                                    : 'rescan disabled'
                            }`
                        )
                    }).pipe(
                        Effect.catch((error) =>
                            Effect.sync(() => {
                                logger.warn(
                                    `Image scan policy tick failed: ${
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
        `Image scan policy scheduled every ${String(tickMs / 60_000)} min`
    )

    return {
        async onModuleDestroy(): Promise<void> {
            await stop()
        },
    }
}
