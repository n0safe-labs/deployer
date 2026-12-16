/**
 * Cloudflare DNS Provider Contracts
 *
 * Cloudflare-specific endpoints: zones, DNS records, and tunnels. Exposed
 * as `orpc.providers.dns.cloudflare.*`.
 */
import { standard, standardDomainErrorContracts } from '@deployer/orpc-utils'

import z from 'zod/v4'

// ─── Cloudflare Tunnel Schemas ───────────────────────────────────────────

export const cloudflareTunnelConnectionSchema = z.object({
    id: z.string().nullable(),
    clientId: z.string().nullable(),
    coloName: z.string().nullable(),
    clientVersion: z.string().nullable(),
    isPendingReconnect: z.boolean().nullable(),
    openedAt: z.string().nullable(),
    originIp: z.string().nullable(),
})

export const cloudflareTunnelSchema = z.object({
    id: z.string(),
    name: z.string().nullable(),
    status: z.enum(['inactive', 'degraded', 'healthy', 'down']).nullable(),
    tunType: z.string().nullable(),
    createdAt: z.string().nullable(),
    connections: z.array(cloudflareTunnelConnectionSchema).default([]),
})

const cloudflareTunnelListOutputSchema = z.object({
    tunnels: z.array(cloudflareTunnelSchema),
    error: z.string().nullable().optional(),
})

export const cloudflareTunnelRouteSchema = z.object({
    hostname: z.string().nullable(),
    path: z.string().nullable(),
    service: z.string(),
})
export type CloudflareTunnelRoute = z.output<typeof cloudflareTunnelRouteSchema>

export const cloudflareTunnelHealthSchema = z.object({
    status: z.enum(['inactive', 'degraded', 'healthy', 'down', 'unknown']),
    checkedAt: z.string(),
    connections: z.number().int().nonnegative(),
    error: z.string().nullable(),
})
export type CloudflareTunnelHealth = z.output<
    typeof cloudflareTunnelHealthSchema
>

/**
 * Cloudflare's tunnel API exposes connection health and not traffic byte counters. Kept as an
 * explicit block so the console can say "not reported" instead of inventing zeros.
 */
export const cloudflareTunnelTrafficSchema = z.object({
    available: z.literal(false),
    detail: z.string(),
})
export type CloudflareTunnelTraffic = z.output<
    typeof cloudflareTunnelTrafficSchema
>

const cloudflareTunnelDetailOutputSchema = z.object({
    tunnel: cloudflareTunnelSchema.nullable(),
    routes: z.array(cloudflareTunnelRouteSchema),
    routesError: z.string().nullable(),
    health: cloudflareTunnelHealthSchema,
    traffic: cloudflareTunnelTrafficSchema,
    /** Sources that could not be read: their blocks are empty, never zero. */
    notChecked: z.array(z.enum(['routes', 'connections', 'traffic'])),
    error: z.string().nullable().optional(),
})

/** Token used by `cloudflared` to run a tunnel (credentials JSON). */
const cloudflareTunnelTokenOutputSchema = z.object({
    token: z.string().nullable(),
    error: z.string().nullable().optional(),
})

const cloudflareCreateTunnelInputSchema = z.object({
    name: z.string().min(1, 'Tunnel name is required'),
    /** Optional public hostname to route through the tunnel (auto CNAME). */
    hostname: z.string().min(1).optional(),
})

/**
 * NET-002 — no run token on the wire. The connector reads it from the edge's server-side state;
 * a client only ever learns that the tunnel exists.
 */
const cloudflareCreateTunnelOutputSchema = z.object({
    tunnel: cloudflareTunnelSchema,
    /** DNS record created for `hostname` (CNAME → tunnel), when requested. */
    dnsRecord: z.string().nullable(),
    hostname: z.string().nullable(),
    error: z.string().nullable().optional(),
})

// ─── Cloudflare Zone/Record Schemas ──────────────────────────────────────

export const cloudflareZoneSchema = z.object({
    id: z.string(),
    name: z.string(),
    status: z.string(),
    nameServers: z.array(z.string()).optional(),
})

const cloudflareZoneListOutputSchema = z.object({
    zones: z.array(cloudflareZoneSchema),
    error: z.string().nullable().optional(),
})

export const cloudflareDnsRecordSchema = z.object({
    id: z.string(),
    type: z.string(),
    name: z.string(),
    content: z.string(),
    ttl: z.number(),
    proxied: z.boolean().optional(),
})

export const cloudflareDnsRecordTypes = [
    'A',
    'AAAA',
    'CAA',
    'CERT',
    'CNAME',
    'DNSKEY',
    'DS',
    'HTTPS',
    'LOC',
    'MX',
    'NAPTR',
    'NS',
    'OPENPGPKEY',
    'PTR',
    'SMIMEA',
    'SRV',
    'SVCB',
    'TLSA',
    'TXT',
    'URI',
] as const

const cloudflareDnsRecordListInputSchema = z.object({
    type: z.enum(cloudflareDnsRecordTypes).optional(),
    name: z.string().optional(),
    // z.coerce.number(): ORPC standard REST sends query params as strings
    // ("1"), and pluggable coercion does not always apply to query decoding —
    // without coerce, any `page`/`pageSize` query returns 400.
    page: z.coerce.number().int().min(1).optional(),
    pageSize: z.coerce.number().int().min(1).max(200).optional(),
})

const cloudflareDnsRecordListOutputSchema = z.object({
    records: z.array(cloudflareDnsRecordSchema),
    total: z.number(),
    page: z.number(),
    pageSize: z.number(),
    error: z.string().nullable().optional(),
})

const cloudflareDnsRecordCheckInputSchema = z.object({
    recordName: z.string().min(1),
    recordType: z.enum(cloudflareDnsRecordTypes).optional(),
    /** When provided, `matchContent` reports whether a record's content equals it (trailing-dot + case insensitive). */
    recordContent: z.string().min(1).optional(),
})

const cloudflareDnsRecordCheckOutputSchema = z.object({
    exists: z.boolean(),
    records: z.array(cloudflareDnsRecordSchema),
    matchContent: z.boolean().nullable(),
    error: z.string().nullable().optional(),
})

const cloudflareDnsRecordCreateInputSchema = z.object({
    type: z.enum(['A', 'AAAA', 'CNAME', 'TXT']),
    name: z.string().min(1),
    content: z.string().min(1),
    ttl: z.number().int().positive().optional(),
    proxied: z.boolean().optional(),
})

/**
 * Edit keeps the same four types creation supports. `type` is the record's real type — the
 * server refuses an edit that would change it, so an MX/SRV/CAA record can never be rewritten
 * as an A record.
 */
const cloudflareDnsRecordUpdateInputSchema =
    cloudflareDnsRecordCreateInputSchema

// ─── Contract Builders ────────────────────────────────────────────────────

const cloudflareTunnelOps = standard.zod(
    cloudflareTunnelSchema,
    'cloudflareTunnel'
)
const cloudflareZoneOps = standard.zod(cloudflareZoneSchema, 'cloudflareZone')
const cloudflareRecordOps = standard.zod(
    cloudflareDnsRecordSchema,
    'cloudflareDnsRecord'
)
const cloudflareRecordCheckOps = standard.zod(
    cloudflareDnsRecordCheckOutputSchema,
    'cloudflareRecordCheck'
)

// ─── Cloudflare Zone & Record Contracts ──────────────────────────────────

export const cloudflareListZonesContract = cloudflareZoneOps
    .list()
    .input((b) =>
        b.params((p) => p`/dns/cloudflare/${p('providerId', z.string())}/zones`)
    )
    .output(cloudflareZoneListOutputSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

/**
 * Whether this account can host a wildcard for the domain: it owns the zone, it owns
 * the parent (so a child zone can be delegated), or neither. `detail` is a sentence the
 * console shows; the serve action refuses `missing`.
 */
export const cloudflareDomainStateSchema = z.object({
    domain: z.string(),
    status: z.enum(['zone', 'parent-zone', 'missing']),
    zone: cloudflareZoneSchema.nullable(),
    parent: cloudflareZoneSchema.nullable(),
    nameservers: z.array(z.string()),
    delegation: z.array(z.string()),
    /** The delegation records carry this platform's marker. */
    managedByDeployer: z.boolean(),
    detail: z.string(),
})
export type CloudflareDomainState = z.output<typeof cloudflareDomainStateSchema>

const cloudflareDomainOps = standard.zod(
    cloudflareDomainStateSchema,
    'cloudflareDomain'
)

export const cloudflareInspectDomainContract = cloudflareDomainOps
    .list()
    .input((b) =>
        b
            .params(
                (p) => p`/dns/cloudflare/${p('providerId', z.string())}/domains`
            )
            .query(z.object({ domain: z.string().min(3).max(253) }))
    )
    .output(cloudflareDomainStateSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

/**
 * Create the domain's own zone and delegate it from the parent, both marked
 * `managed by deployer`. Idempotent: an existing zone/delegation is returned as it is.
 */
export const cloudflarePrepareDomainContract = cloudflareDomainOps
    .create()
    .input((b) =>
        b
            .params(
                (p) => p`/dns/cloudflare/${p('providerId', z.string())}/domains`
            )
            .body(z.object({ domain: z.string().min(3).max(253) }))
    )
    .output(cloudflareDomainStateSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

export const cloudflareListRecordsContract = cloudflareRecordOps
    .list()
    .input((b) =>
        b
            .params(
                (p) =>
                    p`/dns/cloudflare/${p('providerId', z.string())}/zones/${p('zoneId', z.string())}/records`
            )
            .query(cloudflareDnsRecordListInputSchema)
    )
    .output(cloudflareDnsRecordListOutputSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

export const cloudflareCheckRecordContract = cloudflareRecordCheckOps
    .list()
    .input((b) =>
        b
            .params(
                (p) =>
                    p`/dns/cloudflare/${p('providerId', z.string())}/zones/${p('zoneId', z.string())}/check`
            )
            .query(cloudflareDnsRecordCheckInputSchema)
    )
    .output(cloudflareDnsRecordCheckOutputSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

export const cloudflareCreateRecordContract = cloudflareRecordOps
    .create()
    .input((b) =>
        b
            .params(
                (p) =>
                    p`/dns/cloudflare/${p('providerId', z.string())}/zones/${p('zoneId', z.string())}/records`
            )
            .body(cloudflareDnsRecordCreateInputSchema)
    )
    .output(cloudflareDnsRecordSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

export const cloudflareUpdateRecordContract = cloudflareRecordOps
    .patch()
    .input((b) =>
        b
            .params(
                (p) =>
                    p`/dns/cloudflare/${p('providerId', z.string())}/zones/${p('zoneId', z.string())}/records/${p('id', z.string())}`
            )
            .body(cloudflareDnsRecordUpdateInputSchema)
    )
    .output(cloudflareDnsRecordSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

export const cloudflareDeleteRecordContract = cloudflareRecordOps
    .delete()
    .input((b) =>
        b.params(
            (p) =>
                p`/dns/cloudflare/${p('providerId', z.string())}/zones/${p('zoneId', z.string())}/records/${p('id', z.string())}`
        )
    )
    .output(z.object({ success: z.boolean() }))
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

// ─── Cloudflare Tunnel Contracts ─────────────────────────────────────────

export const cloudflareListTunnelsContract = cloudflareTunnelOps
    .list()
    .input((b) =>
        b.params(
            (p) => p`/dns/cloudflare/${p('providerId', z.string())}/tunnels`
        )
    )
    .output(cloudflareTunnelListOutputSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

export const cloudflareGetTunnelContract = cloudflareTunnelOps
    .read()
    .input((b) =>
        b.params(
            (p) =>
                p`/dns/cloudflare/${p('providerId', z.string())}/tunnels/${p('id', z.string())}`
        )
    )
    .output(cloudflareTunnelDetailOutputSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

/** Auto-setup: create the tunnel, fetch its run token, optional CNAME. */
export const cloudflareCreateTunnelContract = cloudflareTunnelOps
    .create()
    .input((b) =>
        b
            .params(
                (p) => p`/dns/cloudflare/${p('providerId', z.string())}/tunnels`
            )
            .body(cloudflareCreateTunnelInputSchema)
    )
    .output(cloudflareCreateTunnelOutputSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

export const cloudflareDeleteTunnelContract = cloudflareTunnelOps
    .delete()
    .input((b) =>
        b.params(
            (p) =>
                p`/dns/cloudflare/${p('providerId', z.string())}/tunnels/${p('id', z.string())}`
        )
    )
    .output(z.object({ success: z.boolean() }))
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

/** Token used by `cloudflared` to run a tunnel (for setup instructions). */
export const cloudflareGetTunnelTokenContract = cloudflareTunnelOps
    .read()
    .input((b) =>
        b.params(
            (p) =>
                p`/dns/cloudflare/${p('providerId', z.string())}/tunnels/${p('id', z.string())}/token`
        )
    )
    .output(cloudflareTunnelTokenOutputSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

// ─── Aggregated Contracts ─────────────────────────────────────────────────

export const cloudflareProviderContract = {
    listZones: cloudflareListZonesContract,
    inspectDomain: cloudflareInspectDomainContract,
    prepareDomain: cloudflarePrepareDomainContract,
    listRecords: cloudflareListRecordsContract,
    checkRecord: cloudflareCheckRecordContract,
    createRecord: cloudflareCreateRecordContract,
    updateRecord: cloudflareUpdateRecordContract,
    deleteRecord: cloudflareDeleteRecordContract,
    listTunnels: cloudflareListTunnelsContract,
    getTunnel: cloudflareGetTunnelContract,
    createTunnel: cloudflareCreateTunnelContract,
    deleteTunnel: cloudflareDeleteTunnelContract,
    getTunnelToken: cloudflareGetTunnelTokenContract,
}

export type CloudflareProviderContract = typeof cloudflareProviderContract
