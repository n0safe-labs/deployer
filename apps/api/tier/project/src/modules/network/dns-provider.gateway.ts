// `providersContract` from the package root: the wildcard subpath (`./*` → `./*.ts`)
// does not resolve a directory's `index.ts`, so `modules/providers` is not importable
// even though the file exists.
import { Effect } from 'effect'

import { providersContract } from '@deployer/fleet-contracts'
import type { ServiceClientRegistry } from '@deployer/shared/server'

import type { ForwardedAuthHeaders } from './forwarded-auth'

/**
 * The DNS/provider facts `project` needs, reached through fleet's CONTRACT.
 *
 * ── WHY AN ADAPTER AND NOT THE SERVICES ─────────────────────────────────────
 * The project domain builds a network view (zones, records, provider list) that is
 * entirely fleet's data: the provider apps, their zones and their DNS records all live
 * in fleet, which owns `dns_providers`. `project` used to inject fleet's
 * `CloudflareAppService` / `CloudflareDnsProviderService` directly, which is the
 * coupling the service split exists to remove — and which could not actually resolve,
 * since those modules are not in this app.
 *
 * Reaching fleet through `providersContract` keeps the boundary: fleet decides what a
 * zone or a record IS, and this class only narrows the contract's output to the view
 * shapes `project` renders. If fleet is unreachable the call fails loudly rather than
 * silently returning an empty network view, which would look like "no zones configured"
 * on a screen that is actually broken.
 *
 * ── WHY EVERY CALL TAKES `auth` (ARCH-057) ─────────────────────────────────
 * Fleet's DNS procedures `requireAuth()` and gate on the platform-operator role, so a
 * client that sends nothing is an anonymous 401 — which is what this gateway used to
 * be. The caller's headers are a REQUIRED argument (not optional, not defaulted): the
 * gateway cannot be used to build an anonymous leg, and a future call site cannot
 * forget one without a type error. `ServiceClientRegistry.bindEffectWithHeaders` is
 * the only client this class holds for that reason.
 */
/** The fleet DNS calls project needs. A class over the service client: nothing here needs a lifecycle. */
export class DnsProviderGateway {
    constructor(
        private readonly clients: Pick<
            ServiceClientRegistry,
            'bindEffectWithHeaders'
        >
    ) {}

    /** The provider apps an operator can pin a project to, with their live state. */
    listProviders(auth: ForwardedAuthHeaders) {
        return Effect.gen({ self: this }, function* () {
            const client = this.clients.bindEffectWithHeaders(
                'fleet',
                providersContract,
                () => auth
            )
            const result = yield* client.dns.list({})
            return result.providers
        })
    }

    /** The zones a provider account exposes. */
    listZones(providerId: string, auth: ForwardedAuthHeaders) {
        return Effect.gen({ self: this }, function* () {
            const client = this.clients.bindEffectWithHeaders(
                'fleet',
                providersContract,
                () => auth
            )
            const result = yield* client.dns.cloudflare.listZones({
                params: { providerId },
            })
            return result.zones
        })
    }

    /** The DNS records in a zone, optionally narrowed to one name. */
    listRecords(
        providerId: string,
        zoneId: string,
        auth: ForwardedAuthHeaders,
        filter?: { name?: string; pageSize?: number }
    ) {
        return Effect.gen({ self: this }, function* () {
            const client = this.clients.bindEffectWithHeaders(
                'fleet',
                providersContract,
                () => auth
            )
            const result = yield* client.dns.cloudflare.listRecords({
                params: { providerId, zoneId },
                ...(filter ? { query: filter } : {}),
            })
            return result.records
        })
    }

    /** Create a record in a zone. */
    createRecord(
        providerId: string,
        zoneId: string,
        input: {
            type: 'A' | 'AAAA' | 'CNAME' | 'TXT'
            name: string
            content: string
            ttl?: number
            proxied?: boolean
        },
        auth: ForwardedAuthHeaders
    ) {
        return Effect.gen({ self: this }, function* () {
            const client = this.clients.bindEffectWithHeaders(
                'fleet',
                providersContract,
                () => auth
            )
            return yield* client.dns.cloudflare.createRecord({
                params: { providerId, zoneId },
                body: input,
            })
        })
    }

    /**
     * Delete a record from a zone.
     *
     * A record the provider no longer has is not a failure the caller has to act on; the
     * caller verifies that with `listRecords` (the provider's own 404 is not distinguishable
     * through the contract).
     */
    deleteRecord(
        providerId: string,
        zoneId: string,
        recordId: string,
        auth: ForwardedAuthHeaders
    ) {
        return Effect.gen({ self: this }, function* () {
            const client = this.clients.bindEffectWithHeaders(
                'fleet',
                providersContract,
                () => auth
            )
            return yield* client.dns.cloudflare.deleteRecord({
                params: { providerId, zoneId, id: recordId },
            })
        })
    }

    /**
     * Resolve a zone's name, for syncing a project's base domain.
     *
     * Returns `undefined` when the provider is reachable but the zone is gone, and
     * lets a transport failure propagate — the two cases mean different things and
     * collapsing them would hide a broken fleet behind "zone not found".
     */
    findZoneName(
        providerId: string,
        zoneId: string,
        auth: ForwardedAuthHeaders
    ) {
        return Effect.gen({ self: this }, function* () {
            const zones = yield* this.listZones(providerId, auth)
            return zones.find((z) => z.id === zoneId)?.name
        })
    }
}
