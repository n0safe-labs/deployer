/**
 * Choosing and addressing a UDP relay (NET-073, ideas-mesh C1).
 *
 * Two members that cannot complete a WireGuard handshake directly can still reach each other through a third member that
 * has a fresh handshake to both. The relay never decrypts: the datagram inside the tunnel is the target's WireGuard
 * handshake and transport data, so end-to-end encryption and member authentication are preserved.
 *
 * No negotiation is needed because the port is a pure function of the target's public key: the caller, the relay and the
 * target all derive the same number. No chain is allowed: the relay must be fresh to BOTH sides, which is what keeps a
 * relayed path at one hop and prevents a relay-of-relay loop.
 */

/** Relays listen in this range; it is above the ephemeral range most kernels use (32768–60999 is not universal, but the
 * range is deliberately high and stable rather than dynamic). */
export const RELAY_PORT_MIN = 41_000
export const RELAY_PORT_MAX = 49_999

/** A relayed packet is an inner WireGuard packet inside an outer tunnel: 1420 minus the extra header, with headroom. */
export const RELAY_MTU = 1280

/** FNV-1a over the target key, mapped into the relay port range. Cheap, stable, identical on every member. */
export function relayPortFor(wireguardKey: string): number {
    let hash = 0x811c9dc5
    for (let index = 0; index < wireguardKey.length; index += 1) {
        hash ^= wireguardKey.charCodeAt(index)
        hash = Math.imul(hash, 0x01000193)
    }
    const span = RELAY_PORT_MAX - RELAY_PORT_MIN + 1
    return RELAY_PORT_MIN + ((hash >>> 0) % span)
}

export type RelayCandidate = {
    readonly nodeId: string
    readonly meshAddress: string
    /** Members this candidate had a fresh handshake with at its last overlay pass. */
    readonly freshLinks: readonly string[]
}

export type RelayChoiceInput = {
    readonly selfId: string
    readonly targetId: string
    /** Whether this member's own direct link to the target failed and is remembered as unreachable. */
    readonly targetUnreachable: boolean
    readonly candidates: readonly RelayCandidate[]
}

/**
 * The relay this member should use for `targetId`, or null for a direct path.
 *
 * Only a target this member cannot reach is relayed. Candidates must have an overlay address and a fresh handshake with
 * BOTH this member and the target (no chains), and the first by node id wins so every member reaching the same target
 * picks the same relay without a consensus round. RTT-based ordering is the next step (NET-063 exposes the numbers);
 * node id is deterministic and sufficient to make the path work.
 */
export function chooseRelay(input: RelayChoiceInput): RelayCandidate | null {
    if (!input.targetUnreachable) return null
    const candidates = input.candidates
        .filter(
            (candidate) =>
                candidate.nodeId !== input.selfId &&
                candidate.nodeId !== input.targetId &&
                candidate.meshAddress.length > 0 &&
                candidate.freshLinks.includes(input.selfId) &&
                candidate.freshLinks.includes(input.targetId)
        )
        .sort((left, right) => left.nodeId.localeCompare(right.nodeId))
    return candidates[0] ?? null
}

/** The WireGuard endpoint a relayed peer is dialled at: the relay's overlay address and the target's derived port. */
export function relayedEndpoint(
    relay: RelayCandidate,
    targetWireguardKey: string
): string {
    return `${relay.meshAddress}:${String(relayPortFor(targetWireguardKey))}`
}
