import type { IngressState } from '@deployer/fleet-contracts/modules/reachability/contracts'
import { NODE_ID_LABEL } from '@deployer/mesh-client'

/** One mesh member as the ingress state reports it. */
export type MeshLinkMember = IngressState['mesh']['members'][number]

/**
 * How old the last WireGuard handshake may be before a link is called stale.
 *
 * Generous on purpose: WireGuard rekeys on traffic, so an idle-but-reachable peer legitimately
 * carries an old handshake. Real liveness/RTT is NET-063; this window only catches a link that
 * has stopped handshaking at all.
 */
export const MESH_HANDSHAKE_STALE_MS = 10 * 60_000

export type MeshLinkHealth = 'fresh' | 'stale' | 'relayed' | 'down'

export type MeshHealthTransition = {
    readonly memberId: string
    /** The platform node id when the member published one, so a notification can name the fleet row. */
    readonly nodeId: string | null
    readonly name: string
    readonly eventType:
        | 'mesh.link.down'
        | 'mesh.handshake.stale'
        | 'mesh.link.relayed'
        | 'mesh.link.up'
    readonly health: MeshLinkHealth
    readonly latestHandshakeAt: string | null
}

export type MeshHealthPlan = {
    readonly next: ReadonlyMap<string, MeshLinkHealth>
    /** Only CHANGES: an unchanged link is silent, which is what keeps the channel usable. */
    readonly transitions: readonly MeshHealthTransition[]
}

const healthOf = (
    member: MeshLinkMember,
    now: Date,
    staleAfterMs: number
): MeshLinkHealth => {
    const raw = member.link.latestHandshakeAt
    if (raw === null) return 'down'
    const at = Date.parse(raw)
    // An unreadable timestamp is not evidence of a working link.
    if (Number.isNaN(at)) return 'down'
    // A relayed link handshakes with the relay, not with the peer: it proves the relay answered, not that an
    // end-to-end path works. NET-061 reports it as its own state instead of healthy until NET-073's e2e lands.
    // A stale handshake still wins: whatever the path, traffic stopped.
    if (now.getTime() - at > staleAfterMs) return 'stale'
    return member.link.path === 'relay' ? 'relayed' : 'fresh'
}

const eventFor = (health: MeshLinkHealth): MeshHealthTransition['eventType'] =>
    health === 'fresh'
        ? 'mesh.link.up'
        : health === 'relayed'
          ? 'mesh.link.relayed'
          : health === 'stale'
            ? 'mesh.handshake.stale'
            : 'mesh.link.down'

/**
 * Diff the mesh's link state against the previous observation (`NET-064`).
 *
 * A relayed member is `relayed`, never `fresh`: its handshake is with the relay's endpoint, so it is not proof of an
 * end-to-end path (NET-061).
 *
 * The first observation of a member is a baseline, not an incident: a process that just
 * started must not page about every peer it has not handshaken with yet. A local interface
 * that is down is the node's own failure and would fake a dead link for every peer, so the
 * previous state is kept untouched until the overlay is up again.
 */
export function planMeshHealth(input: {
    readonly previous: ReadonlyMap<string, MeshLinkHealth>
    readonly available: boolean
    readonly interfaceUp: boolean
    readonly members: readonly MeshLinkMember[]
    readonly now: Date
    readonly staleAfterMs?: number
}): MeshHealthPlan {
    if (!input.available || !input.interfaceUp)
        return { next: input.previous, transitions: [] }

    const staleAfterMs = input.staleAfterMs ?? MESH_HANDSHAKE_STALE_MS
    const next = new Map<string, MeshLinkHealth>()
    const transitions: MeshHealthTransition[] = []

    for (const member of input.members) {
        // `self` has no link to itself, and a member that left is not a network fault.
        if (member.self || member.state !== 'active') continue

        const health = healthOf(member, input.now, staleAfterMs)
        const previous = input.previous.get(member.memberId)
        next.set(member.memberId, health)

        if (previous === undefined || previous === health) continue
        transitions.push({
            memberId: member.memberId,
            nodeId: member.labels[NODE_ID_LABEL] ?? null,
            name: member.name,
            eventType: eventFor(health),
            health,
            latestHandshakeAt: member.link.latestHandshakeAt,
        })
    }

    return { next, transitions }
}
