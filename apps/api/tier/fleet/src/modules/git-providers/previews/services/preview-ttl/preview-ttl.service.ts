/**
 * Preview TTL sweep.
 *
 * A preview nobody touches expires, and the sweep is what makes the stored
 * `ttlAt` real: every expired row goes through `PreviewLifecycleService`'s
 * remove path (route + DNS + runner resource + row), the same one a PR close
 * or an operator's remove uses. One row failing is logged and the next still
 * runs; the sweep itself never fails its scheduler.
 *
 * The cadence is a registration beside the module (`startPreviewTtlSweep`) so a
 * spec calls `sweepExpired` directly and never waits on a timer.
 */
import { Context, Effect } from 'effect'

import type { RequirementsOf } from '@n0safe-labs/effect-core'

import { describeFailure, recover } from '@deployer/shared/core/utils/effects'

import {
    PullRequestPreviewsStore,
    type PullRequestPreviewsStoreShape,
} from '../../repositories/pull-request-previews.repository'

import {
    PreviewLifecycleService,
    type PreviewLifecycleServiceShape,
} from '../preview-lifecycle/preview-lifecycle.service'

/** How many rows one sweep claims; the next tick picks up the rest. */
export const PREVIEW_TTL_SWEEP_LIMIT = 25

export type PreviewTtlSweepResult = {
    /** Rows whose `ttlAt` had passed when the sweep read them. */
    expired: number
    destroyed: number
    alreadyGone: number
    failed: number
}

type TtlRequirements =
    | PullRequestPreviewsStore
    | RequirementsOf<PullRequestPreviewsStoreShape>
    | PreviewLifecycleService
    | RequirementsOf<PreviewLifecycleServiceShape>

export type PreviewTtlServiceShape = {
    readonly sweepExpired: (
        limit?: number
    ) => Effect.Effect<PreviewTtlSweepResult, never, TtlRequirements>
}

/** Tag and implementation together: the tag is the contract, `live` the one implementation. */
export class PreviewTtlService extends Context.Service<
    PreviewTtlService,
    PreviewTtlServiceShape
>()('fleet/PreviewTtlService') {
    static readonly live = class PreviewTtlServiceImpl implements PreviewTtlServiceShape {
        sweepExpired(
            limit: number = PREVIEW_TTL_SWEEP_LIMIT
        ): ReturnType<PreviewTtlServiceShape['sweepExpired']> {
            const sweep = Effect.gen(function* () {
                const previews = yield* PullRequestPreviewsStore
                const lifecycle = yield* PreviewLifecycleService
                const rows = yield* previews.findExpired(
                    new Date(),
                    Math.max(1, limit)
                )
                let destroyed = 0
                let alreadyGone = 0
                let failed = 0
                for (const row of rows) {
                    const outcome = yield* recover(
                        lifecycle.destroyPreview(row.id, 'ttl_expired'),
                        (error) =>
                            Effect.logWarning(
                                `Expired preview ${row.previewName} was not cleaned: ${describeFailure(error)}`
                            ).pipe(Effect.as(null))
                    )
                    if (outcome === null) {
                        failed += 1
                    } else if (outcome.alreadyGone) {
                        alreadyGone += 1
                    } else if (outcome.destroyed) {
                        destroyed += 1
                    }
                }
                if (rows.length > 0) {
                    yield* Effect.logInfo(
                        `Preview TTL sweep: expired=${String(rows.length)} destroyed=${String(destroyed)} alreadyGone=${String(alreadyGone)} failed=${String(failed)}`
                    )
                }
                return {
                    expired: rows.length,
                    destroyed,
                    alreadyGone,
                    failed,
                } satisfies PreviewTtlSweepResult
            })
            return recover(sweep, (error) =>
                Effect.logWarning(
                    `Preview TTL sweep failed: ${describeFailure(error)}`
                ).pipe(
                    Effect.as({
                        expired: 0,
                        destroyed: 0,
                        alreadyGone: 0,
                        failed: 0,
                    } satisfies PreviewTtlSweepResult)
                )
            )
        }
    }
}
