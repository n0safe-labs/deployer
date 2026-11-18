import type { MeshMemberView } from '@deployer/fleet-contracts/modules/reachability/contracts'

/**
 * How one mesh link is reported on the Network pages (NET-061).
 *
 * The agent's `node.status` is the only source: a peer's handshake time and whether its traffic is planned through
 * another member's UDP relay. Two facts decide the path:
 *
 *  - a relayed peer is `relay`, never `direct`: its handshake is with the relay's endpoint, which proves the relay
 *    answered, not that an end-to-end path works. The relay dataplane exists (NET-073) but its symmetric-NAT e2e does
 *    not, so a relayed link is reported as degraded until that is proven;
 *  - a handshake older than the freshness window is not a live link. WireGuard rekeys roughly every two minutes and
 *    peers send a keepalive every 25 s, so a stale timestamp means traffic stopped.
 *
 * A peer with no handshake is `passive`: it must dial this node (or it has no overlay address yet). That is the
 * both-sides-behind-NAT state, and the Network page's legend explains the fix.
 */

/** Same window the agent uses for its relay's fresh-link set (`FRESH_HANDSHAKE_MS` in the node agent). */
export const FRESH_LINK_MS = 180_000

export type MeshLinkFacts = {
    /** The member answering the request: it has no link to itself. */
    readonly self: boolean
    /** The agent plans this peer's endpoint through another member's UDP relay. */
    readonly relayed: boolean
    /** The peer has settled an overlay address, so the kernel can hold it as a peer at all. */
    readonly hasOverlay: boolean
    /** Epoch ms of the last WireGuard handshake, or null when none completed. */
    readonly latestHandshakeAt: number | null
    readonly now: number
}

export type MeshLinkPath = MeshMemberView['link']['path']

export function deriveMeshLink(facts: MeshLinkFacts): MeshLinkPath {
    if (facts.self) return 'self'
    if (facts.relayed) return 'relay'
    if (!facts.hasOverlay || facts.latestHandshakeAt === null) return 'passive'
    return facts.now - facts.latestHandshakeAt <= FRESH_LINK_MS
        ? 'direct'
        : 'trying'
}
