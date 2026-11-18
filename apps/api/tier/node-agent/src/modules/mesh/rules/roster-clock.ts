import type { HlcStamp } from '@deployer/node-agent-contracts'

/**
 * The hybrid logical clock for replicated settings and checkpoints (NET-076).
 *
 * `updatedAt` alone is a wall clock every member writes itself, so two writes in the same millisecond were ordered by
 * `>` on a number that could not distinguish them, and a write from a node whose clock was a minute behind simply lost.
 * A stamp adds a counter to the same physical time and tags it with the node that produced it, which makes the order
 * total and identical on every member:
 *
 *   `(wall, counter, nodeId)` compared left to right.
 *
 * The two properties the merge relies on are `nextStamp` (a write is always above every stamp its node has already
 * seen for that key, so a clock that steps backwards cannot un-order history) and `MAX_CLOCK_SKEW_MS` (a stamp from
 * the future is refused, so a node cannot win every merge by moving its clock forward).
 */

/** How far ahead of this node's clock a peer's stamp may be before the record is refused. */
export const MAX_CLOCK_SKEW_MS = 5 * 60 * 1_000

/** Total order: wall, then counter, then the node id (a plain compare, not a locale one: every node must agree). */
export function compareStamps(left: HlcStamp, right: HlcStamp): number {
    if (left.wall !== right.wall) return left.wall < right.wall ? -1 : 1
    if (left.counter !== right.counter) return left.counter < right.counter ? -1 : 1
    if (left.nodeId === right.nodeId) return 0
    return left.nodeId < right.nodeId ? -1 : 1
}

/**
 * The stamp of a new local write, above every stamp this node has seen for that key.
 *
 * A clock that stepped back keeps the wall it last observed and bumps the counter instead, so the new write still
 * orders after the old one rather than silently losing to it.
 */
export function nextStamp(
    previous: HlcStamp | null | undefined,
    now: number,
    nodeId: string
): HlcStamp {
    const wall = Math.max(now, previous?.wall ?? 0)
    const counter =
        previous !== null && previous !== undefined && previous.wall === wall
            ? previous.counter + 1
            : 0
    return { wall, counter, nodeId }
}

/** The stamp of a stored or gossiped record. */
export function stampOf(record: {
    readonly updatedAt: number
    readonly counter?: number | null
    readonly writer: string
}): HlcStamp {
    return {
        wall: record.updatedAt,
        counter: record.counter ?? 0,
        nodeId: record.writer,
    }
}

/** How far `stamp` is ahead of `now`, negative when it is behind. */
export function stampDrift(stamp: HlcStamp, now: number): number {
    return stamp.wall - now
}
