/**
 * The private address space a swarm's replicas answer in: `10.88.0.0/16`, the overlay the agents converge on.
 *
 * A replica's address travels through gossip, so it is not trusted until it is inside the swarm's own prefix. A caller
 * that dialled whatever a peer named could be pointed at loopback, the cloud metadata service or any host this node can
 * reach; refusing an address outside the prefix stays the default, and a spec that serves replicas on loopback narrows
 * the guard explicitly.
 */
export const SWARM_CIDR = '10.88.0.0/16'

/** A strict IPv4 prefix: the network address as four octets, and a prefix length from 0 to 32. */
export type ParsedSwarmCidr = {
    readonly network: readonly number[]
    readonly prefix: number
}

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

/** The configuration form: no leading zeros, so `010` cannot be read as octal. */
const strictOctets = (value: string): readonly number[] | undefined => {
    const parts = value.split('.')
    if (!parts.every((part) => /^(?:0|[1-9]\d{0,2})$/.test(part))) {
        return undefined
    }
    return octets(value)
}

const toInt = (value: readonly number[]): number =>
    (((value[0] ?? 0) << 24) |
        ((value[1] ?? 0) << 16) |
        ((value[2] ?? 0) << 8) |
        (value[3] ?? 0)) >>>
    0

/**
 * Parses a strict IPv4 CIDR (`10.88.0.0/16`), or answers `undefined` for anything else: a missing or extra `/`, a
 * non-numeric or out-of-range prefix, or an address that is not four dotted decimal octets. No shorthand, no IPv6.
 */
export function parseSwarmCidr(cidr: string): ParsedSwarmCidr | undefined {
    const [network, bits, extra] = cidr.split('/')
    if (bits === undefined || extra !== undefined) return undefined
    const networkOctets = strictOctets(network ?? '')
    if (networkOctets === undefined) return undefined
    if (!/^\d{1,2}$/.test(bits)) return undefined
    const prefix = Number(bits)
    if (!Number.isInteger(prefix) || prefix < 0 || prefix > 32) return undefined
    return { network: networkOctets, prefix }
}

/** Whether `cidr` is an IPv4 prefix this code may hand to `inSwarmCidr`. */
export function isValidSwarmCidr(cidr: string): boolean {
    return parseSwarmCidr(cidr) !== undefined
}

/** Whether `host` is a strict dotted-quad IPv4 literal, not a hostname and not an IPv6 literal. */
export function isIPv4Literal(host: string): boolean {
    return octets(host) !== undefined
}

/**
 * Docker names a container's host (`hostname()`) after its id: twelve lowercase hex characters for the short id, or
 * sixty-four for the full one. A hostname with a dot is DNS, even when its first label looks hex, and uppercase is not
 * how Docker writes an id.
 */
const DOCKER_CONTAINER_ID = /^(?:[0-9a-f]{12}|[0-9a-f]{64})$/

/** Whether `host` is the name Docker generated for a container, which no peer outside the engine can resolve. */
export function isDockerGeneratedHostname(host: string): boolean {
    if (host.includes('.')) return false
    if (host !== host.toLowerCase()) return false
    return DOCKER_CONTAINER_ID.test(host)
}

/**
 * Whether `address` (a websocket URL or a bare host) has a host inside `cidr`. A hostname, an IPv6 literal or a malformed
 * prefix answers false: only an IPv4 address the swarm assigned is a replica this node may dial.
 */
export function inSwarmCidr(
    address: string,
    cidr: string = SWARM_CIDR
): boolean {
    const parsed = parseSwarmCidr(cidr)
    if (parsed === undefined) return false
    let host = address
    try {
        if (address.includes('://')) host = new URL(address).hostname
    } catch {
        return false
    }
    const hostOctets = octets(host)
    if (hostOctets === undefined) return false
    const mask =
        parsed.prefix === 0 ? 0 : (0xff_ff_ff_ff << (32 - parsed.prefix)) >>> 0
    return (toInt(hostOctets) & mask) === (toInt(parsed.network) & mask)
}
