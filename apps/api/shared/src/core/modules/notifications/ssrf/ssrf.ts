import { lookup } from 'node:dns/promises'
import { isIP } from 'node:net'

import type { RequestOptions } from 'node:http'

/**
 * A user-supplied notification target may not point at the platform's own network.
 *
 * A Slack/Discord/webhook URL is chosen by an operator, and the platform then makes
 * an outbound request to it — the classic SSRF shape. Redirects are refused by the
 * transport (see `postJson`), and this guard refuses a target that resolves to
 * loopback, private, link-local (cloud metadata: `169.254.169.254`), CGNAT, mesh or
 * otherwise non-public space.
 *
 * ── CLOSING DNS REBINDING ───────────────────────────────────────────────────
 * `resolveNotificationTarget` captures every address this guard approved, and
 * `pinnedAddressLookup` hands exactly those addresses to the socket. The HTTP client
 * never resolves the name a second time, so a hostile DNS server cannot answer
 * public for the check and private for the connection.
 */
export class UnsafeNotificationTarget extends Error {
    readonly host: string

    constructor(host: string, reason: string) {
        super(`Notification target '${host}' is refused: ${reason}`)
        this.name = 'UnsafeNotificationTarget'
        this.host = host
    }
}

export type ResolvedTargetAddress = {
    readonly address: string
    readonly family: number
}

type ResolvedAddress = ResolvedTargetAddress

export type TargetGuardOptions = {
    /** Injectable for tests; the real guard uses the system resolver. */
    readonly resolve?: (
        host: string
    ) => Promise<readonly ResolvedAddress[] | ResolvedAddress>
    /** Tests and local development only. Production callers keep https. */
    readonly allowInsecure?: boolean
}

const BLOCKED_HOST_SUFFIXES = [
    '.localhost',
    '.local',
    '.internal',
    '.home',
    '.lan',
    '.arpa',
]

function blockedIpv4(address: string): boolean {
    const parts = address.split('.').map(Number)
    if (parts.length !== 4 || parts.some((part) => Number.isNaN(part)))
        return true
    const [a = 0, b = 0] = parts
    if (a === 0) return true
    if (a === 10) return true
    if (a === 127) return true
    if (a === 169 && b === 254) return true
    if (a === 172 && b >= 16 && b <= 31) return true
    if (a === 192 && b === 168) return true
    if (a === 100 && b >= 64 && b <= 127) return true
    if (a === 192 && b === 0) return true
    if (a === 198 && (b === 18 || b === 19)) return true
    if (a === 198 && b === 51) return true
    if (a === 203 && b === 0) return true
    // Multicast, reserved and broadcast.
    if (a >= 224) return true
    return false
}

const IPV4_MAPPED_PREFIX = '::ffff:'

function mappedIpv4Tail(address: string): string | null {
    if (!address.startsWith(IPV4_MAPPED_PREFIX)) return null
    return address.slice(IPV4_MAPPED_PREFIX.length)
}

/** Decode the two-hextet tail WHATWG emits for a mapped literal (`7f00:1`). */
function decodeMappedIpv4(tail: string): string | null {
    if (tail.includes('.')) return tail
    const groups = tail.split(':')
    if (groups.length !== 2) return null
    const [high = '', low = ''] = groups
    if (!/^[0-9a-f]{1,4}$/.test(high) || !/^[0-9a-f]{1,4}$/.test(low))
        return null
    const hi = Number.parseInt(high, 16)
    const lo = Number.parseInt(low, 16)
    return [hi >> 8, hi & 0xff, lo >> 8, lo & 0xff].join('.')
}

function blockedIpv6(address: string): boolean {
    const value = address.toLowerCase()
    const tail = mappedIpv4Tail(value)
    if (tail !== null) {
        // A URL parser normalizes `::ffff:127.0.0.1` to `::ffff:7f00:1`, so the
        // dotted form alone is not enough. An undecodable tail fails closed.
        const mapped = decodeMappedIpv4(tail)
        return mapped === null || blockedIpv4(mapped)
    }

    // NAT64 (64:ff9b::/96) and 6to4 (2002::/16) embed an IPv4 address that can
    // be private or metadata; no notification endpoint uses either prefix.
    if (value.startsWith('64:ff9b:') || value.startsWith('2002:')) return true

    if (value === '::' || value === '::1') return true
    // fc00::/7 unique-local, fe80::/10 link-local, ff00::/8 multicast.
    if (/^f[cd]/.test(value)) return true
    if (/^fe[89ab]/.test(value)) return true
    if (value.startsWith('ff')) return true
    return false
}

export function blockedAddress(address: string): boolean {
    const family = isIP(address)
    if (family === 4) return blockedIpv4(address)
    if (family === 6) return blockedIpv6(address)
    return true
}

/**
 * Validate and return the URL, or throw {@link UnsafeNotificationTarget}.
 *
 * Uniform errors (one class with a reason) keep this usable from a controller that
 * turns it into a 400, and from a dispatcher that records it as a delivery failure.
 */
export async function assertSafeNotificationUrl(
    raw: string,
    options: TargetGuardOptions = {}
): Promise<URL> {
    let url: URL
    try {
        url = new URL(raw)
    } catch {
        throw new UnsafeNotificationTarget(raw, 'not a valid URL')
    }

    const allowInsecure = options.allowInsecure ?? false
    if (
        url.protocol !== 'https:' &&
        !(allowInsecure && url.protocol === 'http:')
    )
        throw new UnsafeNotificationTarget(url.host, 'only https is allowed')
    if (url.username !== '' || url.password !== '')
        throw new UnsafeNotificationTarget(url.host, 'credentials in the URL')
    if (url.hostname === '')
        throw new UnsafeNotificationTarget(raw, 'missing host')

    const host = url.hostname.toLowerCase().replace(/^\[|\]$/g, '')
    if (
        host === 'localhost' ||
        BLOCKED_HOST_SUFFIXES.some((s) => host.endsWith(s))
    )
        throw new UnsafeNotificationTarget(host, 'local host name')

    // A literal IP is checked directly; a name is resolved and EVERY answer is checked,
    // so a mixed public/private record set is refused rather than raced.
    if (isIP(host) !== 0) {
        if (blockedAddress(host))
            throw new UnsafeNotificationTarget(host, 'non-public address')
        return url
    }

    const resolve =
        options.resolve ?? ((name: string) => lookup(name, { all: true }))
    let addresses: readonly ResolvedAddress[]
    try {
        const answer = await resolve(host)
        addresses = Array.isArray(answer) ? answer : [answer]
    } catch {
        throw new UnsafeNotificationTarget(host, 'host does not resolve')
    }
    if (addresses.length === 0)
        throw new UnsafeNotificationTarget(host, 'host does not resolve')
    for (const { address } of addresses)
        if (blockedAddress(address))
            throw new UnsafeNotificationTarget(
                host,
                `resolves to non-public ${address}`
            )

    return url
}

/** The lookup shape `http.request`/`https.request` accept, so a transport can pin an address. */
export type PinnedAddressLookup = NonNullable<RequestOptions['lookup']>

export type ResolvedNotificationTarget = {
    readonly url: URL
    /** Every address the guard approved. The transport must connect to one of these. */
    readonly addresses: readonly ResolvedTargetAddress[]
}

/**
 * Validate a URL with the platform SSRF guard AND capture the addresses it checked.
 *
 * The guard's `resolve` callback is ours, so the answers it accepted are kept. Pair
 * this with {@link pinnedAddressLookup} to close DNS rebinding: the HTTP request is
 * given a lookup that can only return these answers, and never performs its own.
 */
export async function resolveNotificationTarget(
    raw: string,
    options: TargetGuardOptions = {}
): Promise<ResolvedNotificationTarget> {
    const answers: ResolvedTargetAddress[] = []
    const base: NonNullable<TargetGuardOptions['resolve']> =
        options.resolve ?? ((host: string) => lookup(host, { all: true }))

    const url = await assertSafeNotificationUrl(raw, {
        ...options,
        resolve: (host: string) => {
            const result = base(host)
            return Promise.resolve(result).then((value) => {
                const list: readonly ResolvedTargetAddress[] = Array.isArray(
                    value
                )
                    ? (value as readonly ResolvedTargetAddress[])
                    : [value as ResolvedTargetAddress]
                answers.length = 0
                for (const answer of list) answers.push(answer)
                return value
            })
        },
    })

    const host = url.hostname.toLowerCase().replace(/^\[|\]$/g, '')
    const family = isIP(host)
    if (family !== 0) {
        // The guard already refused a blocked literal; pin it as-is.
        return { url, addresses: [{ address: host, family }] }
    }
    if (answers.length === 0)
        throw new UnsafeNotificationTarget(
            host,
            'host did not resolve to an address'
        )
    return { url, addresses: [...answers] }
}

/**
 * A lookup that can only return the addresses the guard approved.
 *
 * A mixed (public + private) answer set never reaches this function: the guard
 * refuses the whole host. A family hint from the transport selects among the
 * approved addresses; it can never introduce a new one.
 */
export function pinnedAddressLookup(
    addresses: readonly ResolvedTargetAddress[]
): PinnedAddressLookup {
    return (hostname, options, callback) => {
        const family = options.family
        const allowed =
            family === 4 || family === 6
                ? addresses.filter((answer) => answer.family === family)
                : addresses
        const usable = allowed.length > 0 ? allowed : addresses
        const first = usable[0]
        if (first === undefined) {
            callback(
                Object.assign(
                    new Error(`No approved address for '${hostname}'`),
                    { code: 'ENOTFOUND' }
                ),
                [],
                0
            )
            return
        }
        if (options.all === true) {
            callback(
                null,
                usable.map((answer) => ({
                    address: answer.address,
                    family: answer.family,
                })),
                0
            )
            return
        }
        callback(null, first.address, first.family)
    }
}
