/**
 * The private address space a swarm's replicas answer in: `10.88.0.0/16`, the overlay the agents converge on.
 *
 * A replica's address travels through gossip, so it is not trusted until it is inside the swarm's own prefix. A caller
 * that dialled whatever a peer named could be pointed at loopback, the cloud metadata service or any host this node can
 * reach; refusing an address outside the prefix stays the default, and a spec that serves replicas on loopback narrows
 * the guard explicitly.
 */
export const SWARM_CIDR = '10.88.0.0/16'

/** Strict dotted quad, or `undefined`. No hex, octal or integer forms. */
const octets = (value: string): readonly number[] | undefined => {
    const parts = value.split('.')
    if (parts.length !== 4) return undefined
    if (!parts.every((part) => /^\d{1,3}$/.test(part))) return undefined
    const numbers = parts.map(Number)
    return numbers.every(
        (part) => Number.isInteger(part) && part >= 0 && part <= 255
    )
        ? numbers
        : undefined
}

const toInt = (value: readonly number[]): number =>
    (((value[0] ?? 0) << 24) |
        ((value[1] ?? 0) << 16) |
        ((value[2] ?? 0) << 8) |
        (value[3] ?? 0)) >>>
    0

/**
 * Whether `address` (a websocket URL or a bare host) has a host inside `cidr`. A hostname, an IPv6 literal or a malformed
 * prefix answers false: only an IPv4 address the swarm assigned is a replica this node may dial.
 */
export function inSwarmCidr(
    address: string,
    cidr: string = SWARM_CIDR
): boolean {
    const [network, bits] = cidr.split('/')
    const prefix = Number(bits)
    const networkOctets = octets(network ?? '')
    if (
        networkOctets === undefined ||
        !Number.isInteger(prefix) ||
        prefix < 0 ||
        prefix > 32
    ) {
        return false
    }
    let host = address
    try {
        if (address.includes('://')) host = new URL(address).hostname
    } catch {
        return false
    }
    const hostOctets = octets(host)
    if (hostOctets === undefined) return false
    const mask = prefix === 0 ? 0 : (0xff_ff_ff_ff << (32 - prefix)) >>> 0
    return (toInt(hostOctets) & mask) === (toInt(networkOctets) & mask)
}
