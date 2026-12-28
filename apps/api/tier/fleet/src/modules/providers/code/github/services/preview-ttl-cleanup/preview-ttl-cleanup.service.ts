/**
 * Preview TTL Cleanup Service
 *
 * Expires preview environments whose `expiresAt` has passed
 * (TTL from the project's `autoCleanupDays`, set at provision time). For each
 * expired preview it deactivates the traefik route, removes the DNS record, stops
 * the runner resource and marks the row inactive via PreviewProvisioningService.
 *
 * A second sweep collects the orphans: active rows whose deployment failed
 * or was cancelled, or whose row never got an expiry (so the TTL sweep cannot see
 * them). Both go through the same teardown as a PR close.
 *
 * `runCleanup` / `runOrphanGc` are the Effect service; the one-shot worker tasks
 * `preview-cleanup-sweep` and `preview-orphan-gc` call them on their schedule.
 */
import { Context, Effect } from 'effect'

import type { RequirementsOf } from '@n0safe-labs/effect-core'

import { describeFailure, recover } from '@deployer/shared/core/utils/effects'

import {
    PreviewProvisioningService,
    type PreviewProvisioningServiceShape,
} from '../preview-provisioning/preview-provisioning.service'

/** What expiring a preview reads: the provisioning service and what its operations read in turn. */
type CleanupRequirements =
    PreviewProvisioningService | RequirementsOf<PreviewProvisioningServiceShape>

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
