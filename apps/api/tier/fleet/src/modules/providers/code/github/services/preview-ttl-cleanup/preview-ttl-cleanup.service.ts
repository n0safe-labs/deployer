/**
 * Preview TTL Cleanup Service
 *
 * Periodically expires preview environments whose `expiresAt` has passed
 * (TTL from the project's `autoCleanupDays`, set at provision time). For each
 * expired preview it deactivates the traefik route, removes the DNS record, stops
 * the runner resource and marks the row inactive via PreviewProvisioningService.
 *
 * A second, daily sweep collects the orphans: active rows whose deployment failed
 * or was cancelled, or whose row never got an expiry (so the TTL sweep cannot see
 * them). Both go through the same teardown as a PR close.
 *
 * `runCleanup` / `runOrphanGc` are the Effect service; the cadence is a registration
 * (`startPreviewTtlCleanup`) the module calls once when it is built: two fibers on the
 * app's `EffectHost`, matching `startIngressDnsReconciler`. TTL is every 10 minutes,
 * orphan GC once a day.
 */
import { Logger } from '@nestjs/common'
import { Context, Effect, Schedule } from 'effect'

import type { RequirementsOf } from '@n0safe-labs/effect-core'

import type { EffectHostShape } from '@deployer/nest-effect'

import { describeFailure, recover } from '@deployer/shared/core/utils/effects'

import {
    PreviewProvisioningService,
    type PreviewProvisioningServiceShape,
} from '../preview-provisioning/preview-provisioning.service'

export const TTL_CLEANUP_INTERVAL_MS = 10 * 60 * 1000 // 10 minutes
export const ORPHAN_GC_INTERVAL_MS = 24 * 60 * 60 * 1000 // daily

/** What expiring a preview reads: the provisioning service and what its operations read in turn. */
type CleanupRequirements =
    PreviewProvisioningService | RequirementsOf<PreviewProvisioningServiceShape>

/** The scheduled sweeps: expire every preview past its TTL, and collect the daily orphans. */
export type PreviewTtlCleanupServiceShape = {
    readonly runCleanup: () => Effect.Effect<void, never, CleanupRequirements>
    readonly runOrphanGc: () => Effect.Effect<void, never, CleanupRequirements>
}

/** Tag and implementation together: the tag is the contract, `live` the one implementation. */
export class PreviewTtlCleanupService extends Context.Service<
    PreviewTtlCleanupService,
    PreviewTtlCleanupServiceShape
>()('fleet/PreviewTtlCleanupService') {
    static readonly live = class PreviewTtlCleanupServiceImpl implements PreviewTtlCleanupServiceShape {
        /**
         * Expire every preview whose TTL has passed. One preview failing is logged and the next one
         * still runs; the run itself never fails.
         */
        runCleanup(): ReturnType<PreviewTtlCleanupServiceShape['runCleanup']> {
            return Effect.asVoid(
                recover(
                    Effect.gen(function* () {
                        const provisioning = yield* PreviewProvisioningService
                        const expired =
                            yield* provisioning.findExpiredPreviews()
                        for (const preview of expired) {
                            yield* recover(
                                provisioning.expirePreview(
                                    preview.id,
                                    preview.serviceId,
                                    preview.previewName
                                ),
                                (error) =>
                                    Effect.logWarning(
                                        `Failed to expire preview ${preview.fullDomain}: ${describeFailure(error)}`
                                    )
                            )
                            yield* Effect.logInfo(
                                `Expired preview cleaned: ${preview.fullDomain}`
                            )
                        }
                    }),
                    (error) =>
                        Effect.logWarning(
                            `Preview TTL cleanup run failed: ${describeFailure(error)}`
                        )
                )
            )
        }

        /**
         * Destroy every active preview nothing serves any more. Same shape as the TTL sweep: one
         * preview failing does not stop the run, and the run never fails its caller.
         */
        runOrphanGc(): ReturnType<
            PreviewTtlCleanupServiceShape['runOrphanGc']
        > {
            return Effect.asVoid(
                recover(
                    Effect.gen(function* () {
                        const provisioning = yield* PreviewProvisioningService
                        const orphans =
                            yield* provisioning.findOrphanedPreviews()
                        for (const preview of orphans) {
                            yield* recover(
                                provisioning.destroyPreview(
                                    preview.id,
                                    'orphan_gc'
                                ),
                                (error) =>
                                    Effect.logWarning(
                                        `Failed to collect orphaned preview ${preview.fullDomain}: ${describeFailure(error)}`
                                    )
                            )
                            yield* Effect.logInfo(
                                `Orphaned preview collected: ${preview.fullDomain}`
                            )
                        }
                    }),
                    (error) =>
                        Effect.logWarning(
                            `Preview orphan GC run failed: ${describeFailure(error)}`
                        )
                )
            )
        }
    }
}

export const PREVIEW_TTL_CLEANUP = Symbol('fleet:preview-ttl-cleanup')

/**
 * The fork is requested while the module is still being built; `EffectHost` holds it until Nest
 * bootstrap, when the app's Effect context has every port. The extra delay merely keeps the first
 * sweep off the startup path.
 */
const STARTUP_DELAY_MS = 10_000

/**
 * Schedules the sweeps when the module is built and stops them with the application. The handle it
 * returns carries the shutdown hook, which Nest calls on a provider's instance whatever built it;
 * stopping interrupts the fibers and awaits them.
 */
export function startPreviewTtlCleanup(
    host: EffectHostShape,
    intervalMs: number = TTL_CLEANUP_INTERVAL_MS,
    initialDelayMs: number = STARTUP_DELAY_MS
) {
    const logger = new Logger('PreviewTtlCleanup')
    const schedule = (
        label: string,
        everyMs: number,
        sweep: Effect.Effect<
            void,
            never,
            PreviewTtlCleanupService | CleanupRequirements
        >
    ) =>
        host.fork(
            label,
            Effect.sleep(initialDelayMs).pipe(
                Effect.andThen(
                    Effect.repeat(
                        recover(sweep, (error) =>
                            Effect.sync(() => {
                                logger.warn(
                                    `${label} run failed: ${describeFailure(error)}`
                                )
                            })
                        ),
                        Schedule.spaced(everyMs)
                    )
                )
            )
        )

    const stopTtl = schedule(
        'fleet/preview-ttl-cleanup',
        intervalMs,
        Effect.gen(function* () {
            const cleanup = yield* PreviewTtlCleanupService
            yield* cleanup.runCleanup()
        })
    )
    const stopOrphans = schedule(
        'fleet/preview-orphan-gc',
        ORPHAN_GC_INTERVAL_MS,
        Effect.gen(function* () {
            const cleanup = yield* PreviewTtlCleanupService
            yield* cleanup.runOrphanGc()
        })
    )
    logger.log(
        `Preview TTL cleanup scheduled every ${String(intervalMs / 60000)} minutes; orphan GC daily`
    )

    return {
        async onModuleDestroy(): Promise<void> {
            await Promise.all([stopTtl(), stopOrphans()])
        },
    }
}
