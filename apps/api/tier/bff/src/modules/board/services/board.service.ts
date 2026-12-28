import { Context, Effect } from 'effect'

import type { Board, Release } from '@deployer/bff-contracts'
import type { Deployment } from '@deployer/contracts-entities'

import {
    ATTENTION_AGGREGATE_BUDGET_MS,
    AttentionService,
} from '../../attention/services/attention/attention.service'
import {
    optional,
    ScreenReadService,
    type Section,
} from '../../../shared/screen-read/services/screen-read.service'
import { toNeedsYou } from '../board-items'

/** Runs that have not finished: they belong under "Rolling out", not "Just left". */
const IN_FLIGHT = new Set<Deployment['status']>([
    'pending',
    'awaiting_approval',
    'queued',
    'building',
    'deploying',
])

/** A page of runs wide enough that a busy day does not push a live one off it. */
const WINDOW = 50

/** How many finished runs the Board lists; the rest live under Releases. */
const RECENT_LIMIT = 8

function iso(value: string | Date): string {
    return new Date(value).toISOString()
}

function toRelease(run: Deployment): Release {
    return {
        id: run.id,
        name: run.containerName ?? `run ${run.id.slice(0, 8)}`,
        environment: run.environment,
        status: run.status,
        createdAt: iso(run.createdAt),
    }
}

/**
 * The Board: what is rolling out, what just left, and what needs a person.
 *
 * ── WHY EACH LEG IS OPTIONAL ────────────────────────────────────────────────
 * A dead runtime must not blank the "needs you" list, and a dead inbox must not
 * hide a rollout in progress. Each source is folded under `optional`, and a
 * failure is NAMED in `notChecked` with its block left empty — never `0`.
 *
 * ── WHY THE WINDOW IS NEWEST-FIRST ──────────────────────────────────────────
 * The runtime returns runs newest first, so one page answers both blocks: the
 * in-flight ones are always recent, and the first finished ones are the newest.
 */
class BoardServiceImpl {
    compose(userId: string) {
        return Effect.gen(function* () {
            const reads = yield* ScreenReadService
            const attention = yield* AttentionService
            const sections: Section[] = []

            const [page, queue] = yield* Effect.all(
                [
                    optional(
                        sections,
                        'releases',
                        reads.listDeployments({ limit: WINDOW, offset: 0 })
                    ),
                    // The attention fan-out's own legs are bounded at 2 s each and
                    // run concurrently; the aggregate deadline must exceed one leg
                    // budget (2.5 s) so it cannot race and kill the final answer.
                    optional(
                        sections,
                        'needsYou',
                        attention.list(userId, 'open'),
                        { timeoutMs: ATTENTION_AGGREGATE_BUDGET_MS }
                    ),
                ] as const,
                { concurrency: 'unbounded' }
            )

            const runs = page?.data ?? []
            const rollingOut = runs.filter((run) => IN_FLIGHT.has(run.status))
            const finished = runs.filter((run) => !IN_FLIGHT.has(run.status))

            const board: Board = {
                rollingOut: rollingOut.map(toRelease),
                recent: {
                    items: finished.slice(0, RECENT_LIMIT).map(toRelease),
                    total: page?.meta.total ?? 0,
                },
                needsYou: queue?.items.map(toNeedsYou) ?? [],
                notChecked: sections.flatMap((section) =>
                    section.ok
                        ? []
                        : [section.name as Board['notChecked'][number]]
                ),
                generatedAt: new Date().toISOString(),
            }
            return board
        })
    }
}

export type BoardServiceShape = BoardServiceImpl

/** A `Context.Service`, so a procedure `yield*`s it instead of taking it in a constructor. */
export class BoardService extends Context.Service<
    BoardService,
    BoardServiceShape
>()('bff/BoardService') {
    static readonly live = BoardServiceImpl
}
