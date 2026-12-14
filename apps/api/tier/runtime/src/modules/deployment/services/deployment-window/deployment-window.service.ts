import { Context, Effect } from 'effect'

import type {
    DeploymentWindowQuery,
    DeploymentWindowSummary,
} from '@deployer/runtime-contracts/modules/deployment/window'
import { DatabasePort } from '@deployer/shared/core/modules/database/storage'

import { RuntimeInvalid } from '../../../../core/runtime.errors'
import { DeploymentWindowRepository } from '../../repositories/deployment-window.repository'

/** A window wider than a year is a paging problem; the chart cannot draw it anyway. */
const MAX_WINDOW_MS = 366 * 24 * 60 * 60 * 1_000

export type DeploymentWindowServiceShape = {
    /** Exact per-key counts plus the newest deploy/rollback markers of one window. */
    readonly summary: (
        query: DeploymentWindowQuery
    ) => Effect.Effect<DeploymentWindowSummary, unknown, DatabasePort>
}

/**
 * E09 — the read-only release window.
 *
 * It answers exactly the window it was given: an inverted range is a refusal,
 * not a silent swap, and nothing is clamped. A caller asking for more than a
 * year is told so instead of receiving a truncated series that looks complete.
 */
export class DeploymentWindowService extends Context.Service<
    DeploymentWindowService,
    DeploymentWindowServiceShape
>()('runtime/DeploymentWindowService') {
    static readonly live = class DeploymentWindowServiceImpl implements DeploymentWindowServiceShape {
        summary(
            query: DeploymentWindowQuery
        ): ReturnType<DeploymentWindowServiceShape['summary']> {
            return Effect.gen(function* () {
                const span = query.to.getTime() - query.from.getTime()
                if (span < 0) {
                    return yield* new RuntimeInvalid({
                        reason: 'The window ends before it starts',
                    })
                }
                if (span > MAX_WINDOW_MS) {
                    return yield* new RuntimeInvalid({
                        reason: 'The window is longer than 366 days',
                    })
                }

                const database = yield* DatabasePort
                const repository = new DeploymentWindowRepository(database)
                const window = {
                    from: query.from,
                    to: query.to,
                    serviceIds: query.serviceIds,
                }
                const [breakdown, markers] = yield* Effect.all(
                    [
                        repository.breakdown({
                            ...window,
                            groupBy: query.groupBy,
                        }),
                        repository.events({
                            ...window,
                            markerLimit: query.markerLimit,
                        }),
                    ],
                    { concurrency: 2 }
                )

                return {
                    from: query.from,
                    to: query.to,
                    groupBy: query.groupBy,
                    breakdown,
                    events: markers.events,
                    eventsTruncated: markers.truncated,
                }
            })
        }
    }
}
