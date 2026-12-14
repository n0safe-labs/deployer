import type { HlcStamp } from '@deployer/node-agent-contracts'

import {
    MAX_CLOCK_SKEW_MS,
    compareStamps,
    stampDrift,
    stampOf,
} from '../roster-clock/roster-clock'

/**
 * Whether a gossiped setting may replace the one this node holds (NET-076).
 *
 * A pure function of the two records, the checkpoint fence and this node's clock, so every member reaches the same
 * answer without a coordinator. The cases are deliberately separate, because each is a different event in the log and
 * a different answer to "why did my write not land?":
 *
 *   - **skew** — the record is stamped further into the future than `MAX_CLOCK_SKEW_MS`. Refused, never stored: nobody
 *     wins a merge by moving a clock forward.
 *   - **replay** — the record is older than a stamp an already-stored checkpoint attests for that key. This is the
 *     replay case: a correct, signed, older value re-sent after a newer one, or (with a stolen key) a backdated write
 *     that contradicts what a member already signed.
 *   - **duplicate** — the exact record this node already holds. Nothing to do, and nothing to re-broadcast.
 *   - **equivocation** — the same order with a different value. Two records the writer signed for one instant: the
 *     local one is kept and the conflict is reported, because silently picking either would hide a forked writer.
 *   - **stale** — an older record with no checkpoint to contradict it. Ordinary gossip: a peer has not caught up.
 *   - **apply** — newer, signed and not contradicted.
 */

export type SettingMergeVerdict =
    | { readonly kind: 'apply' }
    | { readonly kind: 'duplicate' }
    | { readonly kind: 'stale' }
    | { readonly kind: 'replay'; readonly fence: HlcStamp }
    | { readonly kind: 'skew'; readonly aheadMs: number }
    | { readonly kind: 'equivocation' }

export type MergeableSetting = {
    readonly updatedAt: number
    readonly counter?: number | null
    readonly revision?: number | null
    readonly writer: string
    readonly value: string
}

/**
 * The total merge order: compare-and-set first (NET-049), then the hybrid logical clock, then the node id.
 *
 * Revision leads because it is the per-key counter a CAS writer read and wrote; the clock only orders what a CAS cannot
 * see across members, and the node id makes the last tie deterministic rather than "whoever gossiped last".
 */
export function compareSettingRecords(
    left: MergeableSetting,
    right: MergeableSetting
): number {
    const leftRevision = left.revision ?? 0
    const rightRevision = right.revision ?? 0
    if (leftRevision !== rightRevision) {
        return leftRevision < rightRevision ? -1 : 1
    }
    return compareStamps(stampOf(left), stampOf(right))
}

export function decideSettingMerge(input: {
    readonly incoming: MergeableSetting
    /** The row this node holds, if any. */
    readonly local?: MergeableSetting | undefined
    /** The stamp the newest verified checkpoint attests for this key, if it attests one. */
    readonly fence?: HlcStamp | null | undefined
    readonly now: number
    readonly maxSkewMs?: number
}): SettingMergeVerdict {
    const stamp = stampOf(input.incoming)
    const aheadMs = stampDrift(stamp, input.now)
    if (aheadMs > (input.maxSkewMs ?? MAX_CLOCK_SKEW_MS)) {
        return { kind: 'skew', aheadMs }
    }

    // An older stamp than a checkpoint already attests is not gossip, it is history being rewritten.
    const fence = input.fence
    if (
        fence !== null &&
        fence !== undefined &&
        compareStamps(stamp, fence) < 0
    ) {
        return { kind: 'replay', fence }
    }

    const local = input.local
    // A row from before settings were signed carries no writer to order against: any signed record replaces it.
    if (local === undefined || local.writer === '') return { kind: 'apply' }

    const order = compareSettingRecords(input.incoming, local)
    if (order > 0) return { kind: 'apply' }
    if (order < 0) return { kind: 'stale' }
    return local.value === input.incoming.value
        ? { kind: 'duplicate' }
        : { kind: 'equivocation' }
}
