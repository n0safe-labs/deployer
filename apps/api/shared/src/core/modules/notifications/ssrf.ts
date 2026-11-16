import { lookup } from 'node:dns/promises'
import { isIP } from 'node:net'

/**
 * A user-supplied notification target may not point at the platform's own network.
 *
 * A Slack/Discord/webhook URL is chosen by an operator, and the platform then makes
 * an outbound request to it — the classic SSRF shape. Redirects are refused by the
 * transport (see `postJson`), and this guard refuses a target that resolves to
 * loopback, private, link-local (cloud metadata: `169.254.169.254`), CGNAT, mesh or
 * otherwise non-public space.
 *
 * ── CEILING ─────────────────────────────────────────────────────────────────
 * The check is resolve-then-fetch, so a hostile DNS server can answer public in this
 * lookup and private in the connection's own lookup (DNS rebinding). Closing that
 * needs a custom dispatcher that pins the validated address; until then the guard
 * raises the bar for every ordinary misconfiguration and every naive attacker.
 */
export class UnsafeNotificationTarget extends Error {
    readonly host: string

    constructor(host: string, reason: string) {
        super(`Notification target '${host}' is refused: ${reason}`)
        this.name = 'UnsafeNotificationTarget'
        this.host = host
    }
}

type ResolvedAddress = { readonly address: string; readonly family: number }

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

function mappedIpv4(address: string): string | null {
    const value = address.toLowerCase()
    if (!value.startsWith('::ffff:')) return null
    const tail = value.slice('::ffff:'.length)
    return tail.includes('.') ? tail : null
}

function blockedIpv6(address: string): boolean {
    const value = address.toLowerCase()
    const mapped = mappedIpv4(value)
    if (mapped !== null) return blockedIpv4(mapped)

    if (value === '::' || value === '::1') return true
    // fc00::/7 unique-local, fe80::/10 link-local, ff00::/8 multicast.
    if (/^f[cd]/.test(value)) return true
    if (/^fe[89ab]/.test(value)) return true
    if (value.startsWith("ff")) return true
    return false
}

function blockedAddress(address: string): boolean {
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
