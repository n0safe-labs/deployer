/**
 * One clock for "is this node still there?".
 *
 * Every surface used to declare its own window: the fleet table called a node
 * stale after 24 h while the mesh pulse called the same 5-minute silence stale
 * under its own constant, so the fleet said `online` while the pulse said
 * `stale`. Both read these.
 */

/** A node that reported this recently is live (heartbeats are far more frequent). */
export const LIVE_MS = 5 * 60_000

/** Beyond this silence the node is gone, not late. */
export const STALE_MS = 24 * 60 * 60_000
