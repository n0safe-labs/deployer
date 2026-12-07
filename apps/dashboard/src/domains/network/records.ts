import type {
    NetworkDnsRecord,
    NetworkDnsRecordType,
    NetworkLaneRecord,
} from '@deployer/bff-contracts'

/**
 * The questions the DNS screens ask of a record, answered once and without a browser.
 *
 * The record editor, the adoption sheet and the lane table all need the same answers: is this
 * value plausible for this type, what would adopting a planned record write, what does an edit
 * send. The server (and the provider) stay the authority; these functions only decide what to ask.
 */

export const RECORD_TYPES: readonly NetworkDnsRecordType[] = [
    'A',
    'AAAA',
    'CNAME',
    'TXT',
]

/** Trailing dots and case are DNS noise, not different answers. */
function normalize(value: string): string {
    return value.trim().toLowerCase().replace(/\.$/, '')
}

export function sameContent(left: string, right: string): boolean {
    return normalize(left) === normalize(right)
}

/**
 * The one content check per type. It catches a paste with a scheme or an A record with three
 * octets before the provider does, and says what is expected. Returns undefined when plausible.
 */
export function contentError(
    type: NetworkDnsRecordType,
    value: string
): string | undefined {
    const trimmed = value.trim()
    if (trimmed === '') return 'Enter a value for the record'
    if (type === 'TXT') {
        return trimmed.length > 2048
            ? 'A TXT record is at most 2048 characters'
            : undefined
    }
    if (/\s/.test(trimmed))
        return `A ${type} record takes one value, with no spaces`
    if (type === 'A') {
        return isIpv4(trimmed)
            ? undefined
            : 'An A record takes an IPv4 address, such as 203.0.113.10'
    }
    if (type === 'AAAA') {
        return isIpv6(trimmed)
            ? undefined
            : 'An AAAA record takes an IPv6 address, such as 2001:db8::1'
    }
    if (isIpv4(trimmed) || isIpv6(trimmed)) {
        return 'A CNAME points at a hostname, not an address. Use an A or AAAA record for an address'
    }
    return isHostname(trimmed)
        ? undefined
        : 'A CNAME points at a hostname only, with no scheme, port or path'
}

/** Four decimal octets, 0 to 255, no leading zeros. */
export function isIpv4(value: string): boolean {
    const octets = value.split('.')
    return (
        octets.length === 4 &&
        octets.every(
            (octet) => /^(0|[1-9]\d{0,2})$/.test(octet) && Number(octet) <= 255
        )
    )
}

/** Up to eight groups of 1 to 4 hex digits, at most one `::`, optionally ending in an IPv4 address. */
export function isIpv6(value: string): boolean {
    if (!value.includes(':') || !/^[0-9a-fA-F:.]+$/.test(value)) return false
    const halves = value.split('::')
    if (halves.length > 2) return false
    const parts = (text: string | undefined): string[] =>
        text === undefined || text === '' ? [] : text.split(':')
    const head = parts(halves[0])
    const tail = halves.length === 2 ? parts(halves[1]) : []
    const all = [...head, ...tail]
    const mayEndInIpv4 = halves.length === 1 || tail.length > 0
    let units = 0
    for (let index = 0; index < all.length; index += 1) {
        const group = all[index]
        if (group === undefined) return false
        if (index === all.length - 1 && mayEndInIpv4 && group.includes('.')) {
            if (!isIpv4(group)) return false
            units += 2
            continue
        }
        if (!/^[0-9a-fA-F]{1,4}$/.test(group)) return false
        units += 1
    }
    return halves.length === 2 ? units <= 7 : units === 8
}

/** Dot separated labels of letters, digits, dashes and underscores; a label is at most 63 characters. */
export function isHostname(value: string): boolean {
    const host = value.replace(/\.$/, '')
    if (host === '' || host.length > 253) return false
    return host
        .split('.')
        .every((label) =>
            /^[a-z0-9_]([a-z0-9_-]{0,61}[a-z0-9_])?$/i.test(label)
        )
}

/** The domain rule the lane contract applies, mirrored so a typo never reaches the mutation. */
const DOMAIN = /^(?!-)[a-z0-9-]+(\.[a-z0-9-]+)+$/

export function domainValidationError(value: string): string | undefined {
    const trimmed = value.trim()
    if (trimmed === '') return 'Enter the public domain'
    if (trimmed.length > 253) return 'A domain is at most 253 characters'
    return DOMAIN.test(trimmed)
        ? undefined
        : 'Use lowercase letters, numbers and dashes, such as apps.example.com'
}

// ─── Editing ──────────────────────────────────────────────────────────────

/**
 * What a TTL edit sends for an existing record. Type, name and content come from the stored
 * record, so an edit can never turn an existing row into a different one. Null when the record's
 * type is read only here and must not be written at all.
 */
export function editBody(
    record: NetworkDnsRecord,
    change: { ttl?: number; proxied?: boolean }
): {
    type: NetworkDnsRecordType
    name: string
    content: string
    ttl?: number
    proxied?: boolean
} | null {
    const type = RECORD_TYPES.find((allowed) => allowed === record.type)
    if (type === undefined) return null
    const ttl = change.ttl ?? (record.ttl === 1 ? undefined : record.ttl)
    const proxied =
        type === 'TXT'
            ? undefined
            : (change.proxied ?? record.proxied ?? undefined)
    return {
        type,
        name: record.name,
        content: record.content,
        ...(ttl === undefined ? {} : { ttl }),
        ...(proxied === undefined ? {} : { proxied }),
    }
}

// ─── Adoption ─────────────────────────────────────────────────────────────

export type AdoptionStep =
    | {
          kind: 'create'
          type: NetworkDnsRecordType
          name: string
          content: string
      }
    | {
          kind: 'update'
          id: string
          type: NetworkDnsRecordType
          name: string
          content: string
          ttl: number
          proxied: boolean | null
      }

export interface AdoptionPlan {
    /**
     * `create` the name answers nothing yet. `match` it already answers the planned values.
     * `conflict` it answers something else: the operator chooses to keep it or replace it.
     */
    mode: 'create' | 'match' | 'conflict'
    steps: AdoptionStep[]
    /** Records at this name left exactly as they are. */
    kept: NetworkDnsRecord[]
}

/**
 * What adopting a planned lane record would write, given what the zone answers now.
 *
 * Matching content is never rewritten. A planned value with no answer reuses an existing record of
 * the same type in place (an update, not a delete then create, which would empty the name between
 * two requests) and only creates when the name has no record of that type to carry it. Records of
 * another type are never touched.
 */
export function planAdoption(
    planned: Pick<NetworkLaneRecord, 'name' | 'type' | 'contents'>,
    existing: readonly NetworkDnsRecord[]
): AdoptionPlan {
    const steps: AdoptionStep[] = []
    const claimed = new Set<string>()
    const pending: string[] = []

    for (const content of planned.contents) {
        const match = existing.find(
            (record) =>
                !claimed.has(record.id) &&
                record.type === planned.type &&
                sameContent(record.content, content)
        )
        if (match === undefined) pending.push(content)
        else claimed.add(match.id)
    }

    const reusable = existing.filter(
        (record) =>
            !claimed.has(record.id) &&
            record.type === planned.type &&
            record.editable
    )

    for (const content of pending) {
        const target = reusable.shift()
        if (target === undefined) {
            steps.push({
                kind: 'create',
                type: planned.type,
                name: planned.name,
                content,
            })
            continue
        }
        claimed.add(target.id)
        steps.push({
            kind: 'update',
            id: target.id,
            type: planned.type,
            name: planned.name,
            content,
            ttl: target.ttl,
            proxied: target.proxied,
        })
    }

    const replaced = new Set(
        steps.flatMap((step) => (step.kind === 'update' ? [step.id] : []))
    )

    return {
        mode:
            existing.length === 0
                ? 'create'
                : steps.length === 0
                  ? 'match'
                  : 'conflict',
        steps,
        kept: existing.filter((record) => !replaced.has(record.id)),
    }
}

/** TTL in words: 1 means the provider chooses. */
export function ttlLabel(ttl: number): string {
    if (ttl === 1) return 'Automatic'
    if (ttl % 86400 === 0) {
        const days = ttl / 86400
        return days === 1 ? '1 day' : `${String(days)} days`
    }
    if (ttl % 3600 === 0) return `${String(ttl / 3600)} h`
    if (ttl % 60 === 0) return `${String(ttl / 60)} min`
    return `${String(ttl)} s`
}
