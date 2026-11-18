import z from 'zod/v4'

/**
 * A hybrid logical clock stamp (NET-076): physical time plus a counter, tagged with the node that produced it.
 *
 * The pair `(wall, counter)` is what makes "newest wins" a total order even when two writes land in the same
 * millisecond, and `nodeId` only breaks the remaining tie so every node reaches the same answer. `wall` is the
 * writer's clock, which is why a receiver refuses a stamp from too far in the future (`MAX_CLOCK_SKEW_MS`): a node
 * cannot jump the queue by moving its clock forward.
 */
export const hlcStampSchema = z.object({
    /** Epoch ms of the physical part of the clock. */
    wall: z.number().int().nonnegative(),
    /** Writes at the same `wall` are ordered by this counter, starting at 0. */
    counter: z.number().int().nonnegative(),
    /** The node that produced the stamp. */
    nodeId: z.string().min(1).max(256),
})

export type HlcStamp = z.infer<typeof hlcStampSchema>
