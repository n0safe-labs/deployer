import { orpc } from '@/lib/orpc'

/**
 * The operations inbox surface.
 *
 * One domain for the whole queue: the list and the three acknowledgements write
 * to the same per-user state, so splitting them across screens is how the bell and
 * the page would end up with two counts.
 */
export const attentionEndpoints = {
    list: orpc.attention.list,
    seen: orpc.attention.seen,
    snooze: orpc.attention.snooze,
    dismiss: orpc.attention.dismiss,
} as const

export type AttentionEndpoints = typeof attentionEndpoints
