/**
 * Pure IP/CIDR allowlist parsing, canonicalization and matching (`H06`).
 *
 * Every rule accepts only canonical, host-bits-zero CIDRs (or an exact address, normalized to `/32` for IPv4 and
 * `/128` for IPv6). IPv4 leading zeros, IPv6 zone ids / ports, malformed prefixes and non-canonical host bits are
 * rejected on write; on read a malformed rule never matches, so a typo can only narrow access, never widen it.
 *
 * IPv4-mapped IPv6 addresses (`::ffff:10.0.0.1`) are normalized to their IPv4 form when the prefix covers the mapped
 * block (`/96` or narrower); other IPv6 syntax, including IPv4-embedded forms like `2001:db8::192.0.2.1`, stays IPv6.
 */

export const MAX_IP_ALLOWLIST_ENTRIES = 64
export const MAX_IP_ALLOWLIST_ENTRY_LENGTH = 64
export const INVALID_IP_ALLOWLIST = 'invalid_ip_allowlist' as const

export type IpAllowlistNormalization =
    | { readonly ok: true; readonly value: string[] }
    | {
          readonly ok: false
          readonly code: typeof INVALID_IP_ALLOWLIST
          readonly reason: string
      }

export type IpAllowlistEvaluation =
    | { readonly allowed: true }
    | {
          readonly allowed: false
          readonly code: 'client_ip_unavailable' | 'ip_not_allowed'
          readonly reason: string
      }

interface ParsedIp {
    readonly family: 4 | 6
    readonly value: bigint
}

interface ParsedCidr {
    readonly canonical: string
    readonly family: 4 | 6
    readonly value: bigint
    readonly prefix: number
}

const IPV4_MAPPED_HIGH = 0xffffn
const IPV4_MASK = 0xffffffffn

function parseIpv4(input: string): ParsedIp | null {
    const parts = input.split('.')
    if (parts.length !== 4) return null
    let value = 0n
    for (const part of parts) {
        // Leading zeros are rejected: `010` is not a canonical octet and can be read as octal elsewhere.
        if (!/^(?:0|[1-9]\d{0,2})$/u.test(part)) return null
        const octet = Number(part)
        if (octet > 255) return null
        value = (value << 8n) | BigInt(octet)
    }
    return { family: 4, value }
}

function formatIpv4(value: bigint): string {
    return [24n, 16n, 8n, 0n]
        .map((shift) => String((value >> shift) & 0xffn))
        .join('.')
}

function parseIpv6(input: string): ParsedIp | null {
    if (input.length === 0 || input.includes('%')) return null
    if (/\s/u.test(input)) return null

    // An IPv4-embedded suffix is rewritten to two hex groups before the regular IPv6 grammar parses it.
    if (input.includes('.')) {
        const lastColon = input.lastIndexOf(':')
        if (lastColon < 0) return null
        const embedded = parseIpv4(input.slice(lastColon + 1))
        if (embedded === null) return null
        const high = ((embedded.value >> 16n) & 0xffffn).toString(16)
        const low = (embedded.value & 0xffffn).toString(16)
        input = `${input.slice(0, lastColon + 1)}${high}:${low}`
    }

    if (!/^[0-9a-fA-F:]+$/u.test(input)) return null
    const doubleIndex = input.indexOf('::')
    if (doubleIndex !== -1 && input.includes('::', doubleIndex + 2)) {
        return null
    }

    const groupPattern = /^[0-9a-fA-F]{1,4}$/u
    let groups: string[]
    if (doubleIndex !== -1) {
        const leftRaw = input.slice(0, doubleIndex)
        const rightRaw = input.slice(doubleIndex + 2)
        const left = leftRaw === '' ? [] : leftRaw.split(':')
        const right = rightRaw === '' ? [] : rightRaw.split(':')
        if (
            left.some((group) => !groupPattern.test(group)) ||
            right.some((group) => !groupPattern.test(group))
        ) {
            return null
        }
        const missing = 8 - left.length - right.length
        if (missing < 1) return null
        groups = [...left, ...Array<string>(missing).fill('0'), ...right]
    } else {
        const parts = input.split(':')
        if (parts.length !== 8) return null
        if (parts.some((group) => !groupPattern.test(group))) return null
        groups = parts
    }

    let value = 0n
    for (const group of groups) {
        value = (value << 16n) | BigInt(Number.parseInt(group, 16))
    }
    return { family: 6, value }
}

/** RFC 5952: lowercase, no leading zeroes per group, longest zero run (first on a tie) compressed to `::`. */
function formatIpv6(value: bigint): string {
    const groups: number[] = []
    for (let index = 0; index < 8; index += 1) {
        const shift = BigInt((7 - index) * 16)
        groups.push(Number((value >> shift) & 0xffffn))
    }
    let bestStart = -1
    let bestLength = 0
    let index = 0
    while (index < groups.length) {
        if (groups[index] !== 0) {
            index += 1
            continue
        }
        let end = index
        while (end < groups.length && groups[end] === 0) end += 1
        const length = end - index
        if (length > bestLength) {
            bestStart = index
            bestLength = length
        }
        index = end
    }
    const render = (entries: readonly number[]) =>
        entries.map((group) => group.toString(16)).join(':')
    if (bestLength < 2) return render(groups)
    const before = render(groups.slice(0, bestStart))
    const after = render(groups.slice(bestStart + bestLength))
    return `${before}::${after}`
}

function parseIpLiteral(input: string): ParsedIp | null {
    return input.includes(':') ? parseIpv6(input) : parseIpv4(input)
}

function unmapMapped(parsed: ParsedIp): ParsedIp {
    if (parsed.family === 6 && parsed.value >> 32n === IPV4_MAPPED_HIGH) {
        return { family: 4, value: parsed.value & IPV4_MASK }
    }
    return parsed
}

function parseCidrEntry(entry: string): ParsedCidr | null {
    if (
        entry.length === 0 ||
        entry.length > MAX_IP_ALLOWLIST_ENTRY_LENGTH ||
        entry !== entry.trim() ||
        /\s/u.test(entry)
    ) {
        return null
    }
    const slash = entry.indexOf('/')
    if (slash !== -1 && entry.includes('/', slash + 1)) return null
    const addressText = slash === -1 ? entry : entry.slice(0, slash)
    const prefixText = slash === -1 ? null : entry.slice(slash + 1)
    if (addressText.length === 0) return null

    const parsed = parseIpLiteral(addressText)
    if (parsed === null) return null
    const maxBits = parsed.family === 4 ? 32 : 128

    let prefix = maxBits
    if (prefixText !== null) {
        if (!/^(?:0|[1-9]\d*)$/u.test(prefixText)) return null
        prefix = Number(prefixText)
        if (!Number.isInteger(prefix) || prefix < 0 || prefix > maxBits) {
            return null
        }
    }

    const hostBits = maxBits - prefix
    if (hostBits > 0) {
        const hostMask = (1n << BigInt(hostBits)) - 1n
        if ((parsed.value & hostMask) !== 0n) return null
    }

    let family = parsed.family
    let value = parsed.value
    let canonicalPrefix = prefix
    if (
        family === 6 &&
        canonicalPrefix >= 96 &&
        value >> 32n === IPV4_MAPPED_HIGH
    ) {
        family = 4
        value = value & IPV4_MASK
        canonicalPrefix = canonicalPrefix - 96
    }

    const address = family === 4 ? formatIpv4(value) : formatIpv6(value)
    return {
        canonical: `${address}/${String(canonicalPrefix)}`,
        family,
        value,
        prefix: canonicalPrefix,
    }
}

function matchesCidr(
    rule: Pick<ParsedCidr, 'family' | 'value' | 'prefix'>,
    client: ParsedIp
): boolean {
    if (rule.family !== client.family) return false
    const bits = rule.family === 4 ? 32 : 128
    if (rule.prefix === 0) return true
    const shift = BigInt(bits - rule.prefix)
    return rule.value >> shift === client.value >> shift
}

function parseClientIp(raw: string): ParsedIp | null {
    if (raw.length === 0 || raw !== raw.trim() || /\s/u.test(raw)) return null
    const parsed = parseIpLiteral(raw)
    return parsed === null ? null : unmapMapped(parsed)
}

function invalid(reason: string): IpAllowlistNormalization {
    return { ok: false, code: INVALID_IP_ALLOWLIST, reason }
}

/**
 * Validate and canonicalize an allowlist. An empty array is valid and means "no restriction". Exact addresses become
 * `/32` or `/128` CIDRs; duplicates collapse in first-seen order.
 */
export function normalizeIpAllowlist(input: unknown): IpAllowlistNormalization {
    if (!Array.isArray(input)) {
        return invalid('ipAllowlist must be an array of IP addresses or CIDRs')
    }
    if (input.length > MAX_IP_ALLOWLIST_ENTRIES) {
        return invalid(
            `ipAllowlist may contain at most ${String(MAX_IP_ALLOWLIST_ENTRIES)} entries`
        )
    }

    const seen = new Set<string>()
    const value: string[] = []
    for (let index = 0; index < input.length; index += 1) {
        const raw: unknown = input[index]
        if (typeof raw !== 'string') {
            return invalid(`entry ${String(index)} must be a string`)
        }
        if (raw.length === 0 || raw.length > MAX_IP_ALLOWLIST_ENTRY_LENGTH) {
            return invalid(`entry ${String(index)} is empty or too long`)
        }
        if (raw !== raw.trim() || /\s/u.test(raw)) {
            return invalid(`entry ${String(index)} contains whitespace`)
        }
        const parsed = parseCidrEntry(raw)
        if (parsed === null) {
            return invalid(
                `entry ${String(index)} is not a canonical IP address or CIDR with host bits zero`
            )
        }
        if (!seen.has(parsed.canonical)) {
            seen.add(parsed.canonical)
            value.push(parsed.canonical)
        }
    }
    return { ok: true, value }
}

/**
 * Whether a presented client address is allowed by an allowlist.
 *
 * An empty allowlist allows everything, including a request with no address. A non-empty allowlist fails closed when
 * the client address is missing (or unparseable: `client_ip_unavailable`) or is outside every rule (`ip_not_allowed`).
 */
export function evaluateIpAllowlist(input: {
    readonly allowlist: readonly string[]
    readonly clientIp?: string | null
}): IpAllowlistEvaluation {
    const { allowlist, clientIp } = input
    if (!Array.isArray(allowlist)) {
        return {
            allowed: false,
            code: 'ip_not_allowed',
            reason: 'ip allowlist is malformed',
        }
    }
    if (allowlist.length === 0) return { allowed: true }

    if (typeof clientIp !== 'string' || clientIp.trim() === '') {
        return {
            allowed: false,
            code: 'client_ip_unavailable',
            reason: 'the client IP is unavailable',
        }
    }
    const client = parseClientIp(clientIp)
    if (client === null) {
        return {
            allowed: false,
            code: 'client_ip_unavailable',
            reason: 'the client IP is not a valid IP address',
        }
    }

    let anyValidRule = false
    for (const entry of allowlist) {
        if (typeof entry !== 'string') continue
        const parsed = parseCidrEntry(entry)
        if (parsed === null) continue
        anyValidRule = true
        if (matchesCidr(parsed, client)) return { allowed: true }
    }
    return {
        allowed: false,
        code: 'ip_not_allowed',
        reason: anyValidRule
            ? 'the client IP is not in the allowlist'
            : 'the allowlist contains no valid entries',
    }
}

/**
 * Whether `ip` matches an allowlist entry: exact address or IPv4/IPv6 CIDR.
 *
 * Malformed entries (and malformed client addresses) never match, so a typo can only narrow access, never widen it.
 */
export function ipAllowed(ip: string, allow: readonly string[]): boolean {
    if (!Array.isArray(allow)) return false
    const client = parseClientIp(ip)
    if (client === null) return false
    for (const entry of allow) {
        if (typeof entry !== 'string') continue
        const parsed = parseCidrEntry(entry)
        if (parsed === null) continue
        if (matchesCidr(parsed, client)) return true
    }
    return false
}

export const TRUSTED_PROXY_HEADERS_ENV = 'API_KEY_TRUSTED_PROXY_HEADERS'

export type TrustedProxyHeadersInput =
    string | readonly string[] | null | undefined

const HEADER_NAME_PATTERN = /^[a-z0-9][a-z0-9-]*$/u

/**
 * The configured proxy headers a request may derive its client IP from.
 *
 * `API_KEY_TRUSTED_PROXY_HEADERS` is a comma-separated allowlist of header names (e.g. `x-forwarded-for,x-real-ip`).
 * An empty/absent value trusts NOTHING: an allowlisted key then sees `client_ip_unavailable` until an operator
 * configures the header its edge proxy sets. Arbitrary client-supplied headers are never read.
 */
export function parseTrustedProxyHeaders(
    input: TrustedProxyHeadersInput
): string[] {
    if (input === null || input === undefined) return []
    const parts = typeof input === 'string' ? input.split(',') : input
    const names: string[] = []
    for (const part of parts) {
        if (typeof part !== 'string') continue
        const name = part.trim().toLowerCase()
        if (!HEADER_NAME_PATTERN.test(name)) continue
        if (!names.includes(name)) names.push(name)
    }
    return names
}

export function trustedProxyHeadersFromEnv(
    env: Readonly<Record<string, string | undefined>> = process.env
): string[] {
    return parseTrustedProxyHeaders(env[TRUSTED_PROXY_HEADERS_ENV])
}

function canonicalClientIp(raw: string): string | null {
    const parsed = parseClientIp(raw)
    if (parsed === null) return null
    return parsed.family === 4
        ? formatIpv4(parsed.value)
        : formatIpv6(parsed.value)
}

/**
 * The client IP from configured trusted proxy headers, or null.
 *
 * Only headers named in `configuredHeaders` are read, in that order. For `x-forwarded-for` the deterministic trusted
 * position is the LEFTMOST comma-separated entry (the originating client; the edge proxy must overwrite/sanitize the
 * header, and only configuring it asserts that trust). Any other configured header is treated as a single address.
 * A present but malformed/empty/garbled value fails closed (null) instead of falling through to a spoofable header.
 */
export function clientIpFromTrustedProxyHeaders(
    headers: { get(name: string): string | null } | null | undefined,
    configuredHeaders: TrustedProxyHeadersInput
): string | null {
    if (headers === null || headers === undefined) return null
    const names = parseTrustedProxyHeaders(configuredHeaders)
    for (const name of names) {
        const raw = headers.get(name)
        if (raw === null) continue
        const value = raw.trim()
        if (value === '') return null
        if (name === 'x-forwarded-for') {
            const leftmost = value.split(',')[0]?.trim() ?? ''
            if (leftmost === '') return null
            return canonicalClientIp(leftmost)
        }
        if (value.includes(',')) return null
        return canonicalClientIp(value)
    }
    return null
}
