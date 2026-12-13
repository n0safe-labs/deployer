/**
 * Domain ownership and subdomain delegation on a Cloudflare account.
 *
 * Why this exists: a wildcard `*.<domain>` is only useful when Cloudflare has a zone
 * for `<domain>`. For a second-level name like `deployer.sebille.net` the parent zone
 * (`sebille.net`) owns the delegation, and Universal SSL does not cover a second-level
 * wildcard — so the working shape is a CHILD zone delegated with NS records. This
 * service inspects that, and can create the child zone plus its delegation from the
 * app, marking every record it writes so the console can say what it did.
 *
 * Guards:
 *   - `missing`  — neither the domain nor its parent is a zone in this account; serving
 *                  would write records nowhere, so the edge refuses it.
 *   - `delegated` by someone else — the parent already delegates the name to nameservers
 *                  this account does not own; creating a zone here would fight it.
 */

import { Context, Effect } from 'effect'

import type { RequirementsOf } from '@n0safe-labs/effect-core'

import { FleetInvalid, FleetUpstreamFailed } from '@/core/fleet.errors'

import {
    DEPLOYER_DNS_COMMENT,
    DEPLOYER_DNS_TAG,
    type DnsProviderAccountRef,
    type DnsProviderRecord,
    type DnsProviderZone,
} from '../../../../../../shared/dns/dns-provider.interface'

import { CloudflareAppService } from '../cloudflare-app/cloudflare-app.service'
import {
    CloudflareDnsProviderService,
    type CloudflareDnsProviderServiceShape,
    requireDnsApp,
} from '../cloudflare-dns-provider/cloudflare-dns-provider.service'

/** Preserve a deliberate refusal; anything else is the provider failing, said as a 502. */
const asUpstream = (error: unknown): FleetInvalid | FleetUpstreamFailed =>
    error instanceof FleetInvalid || error instanceof FleetUpstreamFailed
        ? error
        : new FleetUpstreamFailed({
              reason: `Cloudflare could not be reached: ${error instanceof Error ? error.message : String(error)}`,
          })

/** The account a lane names is always a Cloudflare DNS account. */
const accountOf = (providerId: string): DnsProviderAccountRef => ({
    providerId,
    providerType: 'cloudflare',
})

/** `deployer.sebille.net` → `sebille.net`; null for a host too shallow to have a parent. */
export const parentDomainOf = (domain: string): string | null => {
    const parent = domain.split('.').slice(1).join('.')
    return parent.includes('.') ? parent : null
}

/** The first label: the NS record name inside the parent zone. */
const labelOf = (domain: string): string => domain.split('.')[0] ?? domain

export type DomainState = {
    domain: string
    /**
     * `zone`         — the domain is a zone this account owns (serve can write its records);
     * `parent-zone`  — the parent is, and the child zone can be created + delegated here;
     * `missing`      — this account owns neither, so it cannot host the lane.
     */
    status: 'zone' | 'parent-zone' | 'missing'
    /** The zone that holds the lane's records, once it exists. */
    zone: DnsProviderZone | null
    /** The account's zone one level up. */
    parent: DnsProviderZone | null
    /** Nameservers assigned to the child zone (once it exists). */
    nameservers: string[]
    /** NS contents the parent currently delegates this label to. */
    delegation: string[]
    /** True when the delegation records carry this platform's marker. */
    managedByDeployer: boolean
    /** A sentence written for the console. */
    detail: string
}

export type CloudflareDomainServiceShape = {
    /** Read-only: is the domain a zone here; can it be delegated; or is it on another account? */
    readonly inspect: (
        providerId: string,
        domain: string
    ) => Effect.Effect<
        DomainState,
        unknown,
        CloudflareDomainServiceRequirements
    >
    /**
     * Make the domain servable: create the child zone when the parent is here, write
     * the NS delegation (marked), and return the resulting state. Idempotent.
     */
    readonly prepare: (
        providerId: string,
        domain: string
    ) => Effect.Effect<
        DomainState,
        unknown,
        CloudflareDomainServiceRequirements
    >
}

export type CloudflareDomainServiceRequirements =
    | CloudflareDnsProviderService
    | RequirementsOf<CloudflareDnsProviderServiceShape>

const zoneRef = (zone: DnsProviderZone): DnsProviderZone => ({
    id: zone.id,
    name: zone.name,
    status: zone.status,
    nameServers: zone.nameServers,
})

/** The NS records the parent zone holds for `label`, as delegations to that child. */
const delegationRecordsIn = (
    dns: CloudflareDnsProviderServiceShape,
    account: DnsProviderAccountRef,
    parent: DnsProviderZone,
    label: string
) =>
    dns.listRecordsFiltered(account, parent.id, { type: 'NS' }).pipe(
        Effect.map((page) =>
            page.records.filter(
                (record) =>
                    record.name.toLowerCase().replace(/\.$/, '') ===
                    `${label}.${parent.name}`.toLowerCase()
            )
        ),
        Effect.catch(() => Effect.succeed([]))
    )

/** Tag and implementation together. */
export class CloudflareDomainService extends Context.Service<
    CloudflareDomainService,
    CloudflareDomainServiceShape
>()('fleet/CloudflareDomainService') {
    static readonly live = class CloudflareDomainServiceImpl implements CloudflareDomainServiceShape {
        private inspectLive(
            dns: CloudflareDnsProviderServiceShape,
            providerId: string,
            domain: string
        ): ReturnType<CloudflareDomainServiceShape['inspect']> {
            return Effect.gen(function* () {
                const account = accountOf(providerId)
                const wanted = domain.trim().toLowerCase()
                const exact = yield* dns.findZoneByName(account, wanted)
                const parentName = parentDomainOf(wanted)
                const parent =
                    parentName === null
                        ? null
                        : yield* dns.findZoneByName(account, parentName)

                const delegationRecords =
                    parent === null
                        ? []
                        : yield* delegationRecordsIn(
                              dns,
                              account,
                              parent,
                              labelOf(wanted)
                          )
                const delegation = delegationRecords.map((record) =>
                    record.content.replace(/\.$/, '')
                )
                const managedByDeployer = delegationRecords.some(
                    (record) =>
                        record.comment === DEPLOYER_DNS_COMMENT ||
                        record.tags?.includes(DEPLOYER_DNS_TAG) === true
                )

                if (exact !== null) {
                    return {
                        domain: wanted,
                        status: 'zone' as const,
                        zone: zoneRef(exact),
                        parent: parent === null ? null : zoneRef(parent),
                        nameservers: exact.nameServers,
                        delegation,
                        managedByDeployer,
                        detail:
                            exact.status === 'active'
                                ? `${wanted} is a zone in this account and is active.`
                                : `${wanted} is a zone in this account; Cloudflare reports it "${exact.status}" until the nameservers settle.`,
                    }
                }
                if (parent !== null && delegation.length > 0) {
                    return {
                        domain: wanted,
                        status: 'parent-zone' as const,
                        zone: null,
                        parent: zoneRef(parent),
                        nameservers: [],
                        delegation,
                        managedByDeployer,
                        detail: `${wanted} is delegated to ${delegation.join(', ')}, nameservers this account does not own. Add that zone to this account (or use a domain it owns).`,
                    }
                }
                if (parent !== null && delegation.length === 0) {
                    return {
                        domain: wanted,
                        status: 'parent-zone' as const,
                        zone: null,
                        parent: zoneRef(parent),
                        nameservers: [],
                        delegation: [],
                        managedByDeployer: false,
                        detail: `${parent.name} is a zone in this account. ${wanted} is not its own zone, and Cloudflare only offers subdomain zones ("subdomain setup") on the Enterprise plan. The lane can still serve through the tunnel, but Cloudflare cannot certify a *.${wanted} wildcard: use ${parent.name} with no subdomain for a free certificate, or Advanced Certificate Manager / Total TLS for the second-level wildcard.`,
                    }
                }
                return {
                    domain: wanted,
                    status: 'missing' as const,
                    zone: null,
                    parent: null,
                    nameservers: [],
                    delegation: [],
                    managedByDeployer: false,
                    detail:
                        parentName === null
                            ? `${wanted} cannot be hosted by this account: it is not a zone here.`
                            : `Neither ${wanted} nor ${parentName} is a zone in this Cloudflare account. Add the zone to this account, or pick the account that owns it.`,
                }
            })
        }

        inspect(
            providerId: string,
            domain: string
        ): ReturnType<CloudflareDomainServiceShape['inspect']> {
            return Effect.gen({ self: this }, function* () {
                const dns = yield* CloudflareDnsProviderService
                return yield* this.inspectLive(dns, providerId, domain)
            }).pipe(Effect.catch((error) => Effect.fail(asUpstream(error))))
        }

        prepare(
            providerId: string,
            domain: string
        ): ReturnType<CloudflareDomainServiceShape['prepare']> {
            return Effect.gen({ self: this }, function* () {
                const apps = yield* CloudflareAppService
                // Preparing a domain writes the child zone's delegation, so it is a DNS write:
                // the same active + dnsManagement gate the record writes use.
                yield* requireDnsApp(apps, providerId)
                const dns = yield* CloudflareDnsProviderService
                const account = accountOf(providerId)
                const state = yield* this.inspectLive(dns, providerId, domain)

                if (state.status === 'missing') {
                    return yield* new FleetInvalid({ reason: state.detail })
                }
                const parent = state.parent

                if (state.status === 'zone') {
                    // The zone can exist without being delegated (created by hand in the
                    // dashboard). Prepare then only writes the missing NS records, which
                    // needs DNS:Edit — not Zone:Create.
                    if (parent !== null && state.zone !== null) {
                        yield* this.ensureDelegation(
                            dns,
                            account,
                            parent,
                            state.domain,
                            state.zone.nameServers
                        )
                        return yield* this.inspectLive(dns, providerId, domain)
                    }
                    return state
                }
                if (state.delegation.length > 0) {
                    return yield* new FleetInvalid({ reason: state.detail })
                }
                if (parent === null) {
                    return yield* new FleetInvalid({ reason: state.detail })
                }

                // Cloudflare's API refuses to create a SUBDOMAIN zone (error 1116: "root
                // domain"), and subdomain setup is an Enterprise-only feature. There is
                // nothing to create here; the parent zone can still carry the records.
                return yield* new FleetInvalid({
                    reason: `Cloudflare only allows subdomain zones on the Enterprise plan, so ${state.domain} cannot be created here. Serve ${parent.name} (no subdomain) for a free first-level certificate, or add Advanced Certificate Manager / Total TLS to certify the second-level wildcard.`,
                })
            }).pipe(Effect.catch((error) => Effect.fail(asUpstream(error))))
        }

        /**
         * Write the NS records the parent needs for the child. Existing records with the
         * same content are kept; nothing foreign is deleted.
         */
        private ensureDelegation(
            dns: CloudflareDnsProviderServiceShape,
            account: DnsProviderAccountRef,
            parent: DnsProviderZone,
            domain: string,
            nameservers: readonly string[]
        ): Effect.Effect<void, unknown, CloudflareDomainServiceRequirements> {
            return Effect.gen(function* () {
                if (nameservers.length === 0) return
                const label = labelOf(domain)
                const existing = yield* delegationRecordsIn(
                    dns,
                    account,
                    parent,
                    label
                )
                const present = new Set(
                    existing.map((record: DnsProviderRecord) =>
                        record.content.toLowerCase().replace(/\.$/, '')
                    )
                )
                for (const nameserver of nameservers) {
                    const normalized = nameserver
                        .toLowerCase()
                        .replace(/\.$/, '')
                    if (present.has(normalized)) continue
                    yield* dns.createRecord(account, {
                        zoneId: parent.id,
                        type: 'NS',
                        name: label,
                        content: normalized,
                        ttl: 1,
                        comment: DEPLOYER_DNS_COMMENT,
                    })
                }
            })
        }
    }
}
