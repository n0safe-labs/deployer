/**
 * Domain record planning — how a hostname becomes provider records.
 *
 * The hard case is the zone apex: a CNAME is illegal there (RFC 1034/2181). Providers
 * differ:
 *   - Cloudflare flattens an apex CNAME transparently, so the plan can stay a CNAME.
 *   - Route 53 has no CNAME flattening; it offers ALIAS, but only to an AWS target whose
 *     hosted zone id the caller knows. For anything else the caller must resolve the
 *     target and hand us the addresses.
 *   - Other providers get no apex CNAME at all: the plan refuses rather than writing a
 *     record that resolvers will reject.
 *
 * Pure: resolution is the caller's job, so this stays testable and cannot make a network
 * call in the middle of a deploy.
 */

export type DomainRecordTarget =
    | {
          readonly kind: 'addresses'
          readonly addresses: readonly string[]
      }
    | {
          readonly kind: 'hostname'
          readonly hostname: string
          /** Addresses the caller resolved for a target that cannot be flattened by DNS. */
          readonly flattenedAddresses?: readonly string[]
          /** Route 53 ALIAS only: the target's hosted zone id. */
          readonly aliasHostedZoneId?: string
      }

export type PlannedDomainRecord = {
    readonly name: string
    readonly type: 'A' | 'AAAA' | 'CNAME' | 'ALIAS'
    readonly content: string
    readonly ttl: number
    readonly proxied: boolean
    /** Why this shape was chosen, shown in the preview. */
    readonly reason:
        | 'address'
        | 'cname'
        | 'provider-flattening'
        | 'cname-flattened'
        | 'alias'
}

export type DomainRecordPlan = {
    readonly records: readonly PlannedDomainRecord[]
    /** True when the caller supplied addresses because the target could not stay a CNAME. */
    readonly flattened: boolean
    /** Set when no legal record can be planned; the caller refuses the provisioning. */
    readonly refusedReason: string | null
}

const isIpv4 = (value: string): boolean =>
    /^(?:\d{1,3}\.){3}\d{1,3}$/.test(value)

const isIpv6 = (value: string): boolean => value.includes(':')

const normalize = (value: string): string =>
    value.trim().toLowerCase().replace(/\.$/, '')

const insideZone = (hostname: string, zoneName: string): boolean =>
    hostname === zoneName || hostname.endsWith(`.${zoneName}`)

const recordsForAddresses = (
    name: string,
    addresses: readonly string[],
    input: {
        readonly ttl: number
        readonly proxied: boolean
        readonly reason: PlannedDomainRecord['reason']
    }
): PlannedDomainRecord[] =>
    addresses
        .filter((address) => address.trim() !== '')
        .map((address) => ({
            name,
            type: isIpv6(address)
                ? ('AAAA' as const)
                : isIpv4(address)
                  ? ('A' as const)
                  : ('A' as const),
            content: address.trim(),
            ttl: input.ttl,
            proxied: input.proxied,
            reason: input.reason,
        }))

export function planDomainRecords(input: {
    /** The hostname being planned; `@` is accepted for the apex. */
    readonly hostname: string
    readonly zoneName: string
    readonly target: DomainRecordTarget
    /** Lowercase provider key: `cloudflare`, `route53`, … */
    readonly providerType: string
    readonly ttl?: number
    /** Provider proxy flag; only Cloudflare has one and it is ignored elsewhere. */
    readonly proxied?: boolean
}): DomainRecordPlan {
    const zoneName = normalize(input.zoneName)
    const requested = normalize(input.hostname)
    if (zoneName === '') {
        return {
            records: [],
            flattened: false,
            refusedReason: 'No DNS zone is configured for this domain',
        }
    }
    const hostname =
        requested === '' || requested === '@'
            ? zoneName
            : requested === zoneName || requested.endsWith(`.${zoneName}`)
              ? requested
              : `${requested}.${zoneName}`
    if (!insideZone(hostname, zoneName)) {
        return {
            records: [],
            flattened: false,
            refusedReason: `Record name ${hostname} is outside the zone ${zoneName}`,
        }
    }
    const apex = hostname === zoneName
    const provider = input.providerType.trim().toLowerCase()
    const ttl = input.ttl ?? 300
    const proxied = input.proxied === true && provider === 'cloudflare'

    if (input.target.kind === 'addresses') {
        const records = recordsForAddresses(hostname, input.target.addresses, {
            ttl,
            proxied,
            reason: 'address',
        })
        return {
            records,
            flattened: false,
            refusedReason:
                records.length === 0
                    ? 'No address was supplied for this domain'
                    : null,
        }
    }

    const target = normalize(input.target.hostname)
    if (!apex) {
        return {
            records: [
                {
                    name: hostname,
                    type: 'CNAME',
                    content: target,
                    ttl,
                    proxied,
                    reason: 'cname',
                },
            ],
            flattened: false,
            refusedReason: null,
        }
    }

    const flattenedAddresses = input.target.flattenedAddresses ?? []
    if (flattenedAddresses.length > 0) {
        return {
            records: recordsForAddresses(hostname, flattenedAddresses, {
                ttl,
                proxied,
                reason: 'cname-flattened',
            }),
            flattened: true,
            refusedReason: null,
        }
    }

    if (provider === 'cloudflare') {
        // Cloudflare's CNAME flattening is a provider guarantee; the record stays a CNAME.
        return {
            records: [
                {
                    name: hostname,
                    type: 'CNAME',
                    content: target,
                    ttl,
                    proxied,
                    reason: 'provider-flattening',
                },
            ],
            flattened: false,
            refusedReason: null,
        }
    }

    if (
        provider === 'route53' &&
        input.target.aliasHostedZoneId !== undefined
    ) {
        return {
            records: [
                {
                    name: hostname,
                    type: 'ALIAS',
                    content: target,
                    ttl,
                    proxied: false,
                    reason: 'alias',
                },
            ],
            flattened: false,
            refusedReason: null,
        }
    }

    return {
        records: [],
        flattened: false,
        refusedReason:
            provider === 'route53'
                ? `Route 53 cannot put a CNAME at the apex ${zoneName}. Supply the target's hosted zone id for an ALIAS, or resolve ${target} to addresses so the record can be flattened.`
                : `A CNAME cannot live at the zone apex ${zoneName} with ${provider || 'this provider'}. Resolve ${target} to addresses and plan A/AAAA records instead.`,
    }
}
