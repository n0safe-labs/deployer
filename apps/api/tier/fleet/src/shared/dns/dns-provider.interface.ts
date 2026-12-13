import type { DnsRecordType } from '@deployer/contracts-common'

/** The record types an adapter may be asked to write; `ALIAS` is Route 53's apex form. */
export type DnsProviderRecordType = DnsRecordType | 'ALIAS'

/**
 * DNS Provider Interface — the shapes every DNS provider adapter answers.
 *
 * The adapters themselves are Effect services (one `Context.Service` tag each, e.g.
 * `CloudflareDnsProviderService`); the registry dispatches on the key it registers them under, so no
 * adapter carries a type key of its own and no separate adapter type is declared here.
 */

export type DnsProviderAccountRef = {
    /** Provider app row id (dns_providers.id). */
    providerId: string
    /** Provider type: "cloudflare" | "route53" | "google-dns" | ... */
    providerType: string
}

export type DnsProviderZone = {
    id: string
    name: string
    status: string
    nameServers: string[]
}

export type DnsProviderRecord = {
    id: string
    zoneId: string
    name: string
    type: string
    content: string
    ttl: number
    proxied: boolean
    /** Ours, when the platform wrote the record. */
    comment?: string | null
    tags?: string[]
}

export type CreateDnsRecordInput = {
    zoneId: string
    type: DnsProviderRecordType
    name: string
    content: string
    ttl?: number
    proxied?: boolean
    /** A marker Cloudflare keeps and shows next to the record. */
    comment?: string
    tags?: string[]
    /**
     * Route 53 only: the hosted zone of an ALIAS target (an AWS load balancer, CloudFront
     * distribution, …). Without it an ALIAS is refused rather than guessed.
     */
    aliasHostedZoneId?: string
}

/**
 * The marker every record the platform writes carries. Cloudflare shows it next to
 * the record, and a later inspection can tell a delegation this app created from one
 * an operator made by hand.
 *
 * The same value as a TAG is accepted on read (older records, or an account with the
 * feature) but is NEVER sent on create: Cloudflare rejects record tags on plans
 * without that feature (`9300 … exceeding the quota of 0`), which silently left the
 * lane's wildcard uncreated.
 */
export const DEPLOYER_DNS_COMMENT = 'managed by deployer'
export const DEPLOYER_DNS_TAG = 'deployer'

export type UpdateDnsRecordInput = CreateDnsRecordInput & {
    /** Id of the record being edited within `zoneId`. */
    recordId: string
}
