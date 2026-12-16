import { oc } from '@orpc/contract'
import z from 'zod/v4'

import {
    networkDnsRecordTypeSchema,
    type NetworkDnsRecordType,
} from '@deployer/contracts-entities'
import { standard, standardDomainErrorContracts } from '@deployer/orpc-utils'

import { networkSwarmContracts } from './swarm'

/**
 * NETWORK — how the stack is reached: the three ingress lanes, the tunnels an edge runs on,
 * the DNS accounts that write names, and the checks that prove any of it works.
 *
 * ── WHY THE SERVER DECIDES WHAT A LANE IS DOING ─────────────────────────────
 * Whether a lane "serves" is a fact about configuration plus what its edge reports, not
 * about how a screen draws it. A paused public lane keeps its hostname, so a hostname proves
 * the lane is configured, not that it answers. The BFF derives `state` once; a client that
 * re-derived it from `domain !== null` would call a paused lane live.
 *
 * ── WHY `notChecked` AND NOT A DEFAULT ──────────────────────────────────────
 * A source that could not be read and an empty one are different facts. Each block that comes
 * from a source that can fail names that source in `notChecked` and is left empty, so the
 * screen says "not checked" instead of drawing a healthy-looking nothing. A reachability probe
 * that could not run answers `outcome: 'notChecked'` with the reason, never `unreachable`.
 *
 * ── WHY NO SECRET EVER LEAVES ───────────────────────────────────────────────
 * A DNS account's token goes in (create, replace) and never comes back, and no tunnel run
 * token is exposed: the connector reads it server-side.
 *
 * Every exported symbol is prefixed `network` because `index.ts` re-exports every module.
 */

// ─── Shared vocabulary ────────────────────────────────────────────────────

export const networkLaneKeySchema = z.enum(['local', 'private', 'public'])
export type NetworkLaneKey = z.output<typeof networkLaneKeySchema>

/**
 * `serving` the lane answers · `off` a lane that is switched off (private) · `paused` a configured
 * public lane that keeps its edge but publishes nothing · `notConfigured` a public lane never set up ·
 * `unverified` the lanes say serving but the edge reports nothing to prove it.
 */
export const networkLaneStateSchema = z.enum([
    'serving',
    'off',
    'paused',
    'notConfigured',
    'unverified',
])
export type NetworkLaneState = z.output<typeof networkLaneStateSchema>

export const networkDoorSchema = z.object({
    lane: z.enum(['local', 'private', 'lan']),
    container: z.string(),
    bindAddress: z.string(),
    port: z.number(),
    state: z.enum(['running', 'absent', 'failed']),
    detail: z.string().nullable(),
    /** Another door on this node claims the same address and port, so the second cannot bind. */
    conflict: z.boolean(),
})
export type NetworkDoor = z.output<typeof networkDoorSchema>

export const networkEdgeSchema = z.object({
    providerId: z.string(),
    /** The provider's label, or its id when this API does not register it. */
    providerLabel: z.string(),
    health: z.enum(['healthy', 'degraded', 'down', 'unknown']),
    /** The provider side exists (a tunnel is created). */
    provisioned: z.boolean(),
    detail: z.string().nullable(),
    facts: z.array(z.object({ label: z.string(), value: z.string() })),
})
export type NetworkEdge = z.output<typeof networkEdgeSchema>

export const networkLaneSchema = z.object({
    key: networkLaneKeySchema,
    label: z.string(),
    state: networkLaneStateSchema,
    /** The wildcard apps answer on, e.g. `*.apps.example.com`; null when the lane has no hostname. */
    hostname: z.string().nullable(),
    /** Where the console answers on this lane; null when the lane is off or does not carry it. */
    consoleUrl: z.string().nullable(),
    /** The doors this lane needs on the node serving the request. */
    doors: z.array(networkDoorSchema),
    /** When the lane serves but one of its doors does not run: what is wrong. */
    doorFault: z.string().nullable(),
    /** The public lane's edge; null on the other lanes and when no edge is reported. */
    edge: networkEdgeSchema.nullable(),
})
export type NetworkLane = z.output<typeof networkLaneSchema>

export const networkExposureRowSchema = z.object({
    id: z.enum(['offMachine', 'internet', 'providerAccount']),
    label: z.string(),
    answer: z.enum(['yes', 'no', 'paused', 'notChecked']),
    /** The answer in words: "yes", "no, paused", "Cloudflare Tunnel", "not checked". */
    word: z.string(),
})
export type NetworkExposureRow = z.output<typeof networkExposureRowSchema>

export const networkEdgeFieldSchema = z.object({
    key: z.string(),
    label: z.string(),
    description: z.string().nullable(),
    type: z.enum(['boolean', 'text', 'dns-account']),
    required: z.boolean(),
    /** Only meaningful for `boolean`. */
    defaultValue: z.boolean(),
    placeholder: z.string().nullable(),
    /** For `dns-account`: the kind of DNS account to name. */
    providerType: z.string().nullable(),
})
export type NetworkEdgeField = z.output<typeof networkEdgeFieldSchema>

export const networkEdgeProviderSchema = z.object({
    id: z.string(),
    label: z.string(),
    kind: z.enum(['tunnel', 'inbound']),
    summary: z.string(),
    description: z.string(),
    opensInboundPorts: z.boolean(),
    usesProviderAccount: z.boolean(),
    servesHttps: z.boolean(),
    options: z.array(networkEdgeFieldSchema),
})
export type NetworkEdgeProvider = z.output<typeof networkEdgeProviderSchema>

export const networkLaneRecordSchema = z.object({
    lane: z.enum(['public', 'private']),
    name: z.string(),
    type: z.enum(['A', 'CNAME']),
    contents: z.array(z.string()),
    /** `manual`: no DNS account owns the zone, so the record is listed with what to create. */
    status: z.enum(['synced', 'manual', 'error']),
    detail: z.string().nullable(),
})
export type NetworkLaneRecord = z.output<typeof networkLaneRecordSchema>

export const networkMeshSummarySchema = z.object({
    available: z.boolean(),
    health: z.enum(['healthy', 'degraded', 'unavailable', 'notChecked']),
    cidr: z.string().nullable(),
    listenPort: z.number().nullable(),
    interfaceUp: z.boolean(),
    /** Active members other than the node answering. */
    peers: z.number(),
    /** Of those, how many have a fresh direct WireGuard path. */
    directPeers: z.number(),
    lastGossipAt: z.string().nullable(),
    lastError: z.string().nullable(),
})
export type NetworkMeshSummary = z.output<typeof networkMeshSummarySchema>

export const networkEntryPointSchema = z.object({
    kind: z.enum(['lan', 'public']),
    via: z.string(),
    available: z.boolean(),
    target: z.string().nullable(),
    hostHeader: z.string().nullable(),
    /** How many members offer this path. */
    sources: z.number(),
    detail: z.string(),
    recommended: z.boolean(),
})
export type NetworkEntryPoint = z.output<typeof networkEntryPointSchema>

export const networkSettingsSchema = z.object({
    entryPort: z.number(),
    consoleVisibility: z.enum(['private', 'public']),
    privateEnabled: z.boolean(),
    privateDomain: z.string(),
    exposeOnLan: z.boolean(),
    publicProvider: z.string().nullable(),
    publicDomain: z.string().nullable(),
    /**
     * Explicit hosts/paths for the platform's own surfaces. `host: null` means the
     * lane-generated `web.<domain>` / `api.<domain>`; `console.enabled` false means
     * the stack runs without the dashboard (the API's HTML console remains).
     */
    surfaces: z.object({
        console: z.object({
            enabled: z.boolean(),
            host: z.string().nullable(),
            path: z.string().nullable(),
        }),
        api: z.object({
            host: z.string().nullable(),
            path: z.string().nullable(),
        }),
    }),
})
export type NetworkSettings = z.output<typeof networkSettingsSchema>

/** What tearing the public edge down removes, so the confirmation can name it. */
export const networkTeardownPreviewSchema = z.object({
    providerLabel: z.string(),
    domain: z.string(),
    /** Resources the provider deletes (tunnel ids). */
    resources: z.array(z.string()),
    /** DNS records removed. */
    dnsNames: z.array(z.string()),
})
export type NetworkTeardownPreview = z.output<
    typeof networkTeardownPreviewSchema
>

// ─── Overview (the lanes page) ────────────────────────────────────────────

export const networkOverviewSchema = z.object({
    /** Least exposed first: local, private, public. Empty when the ingress could not be read. */
    lanes: z.array(networkLaneSchema),
    settings: networkSettingsSchema.nullable(),
    exposure: z
        .object({
            rows: z.array(networkExposureRowSchema),
            /** One plain sentence about what the internet can reach. */
            summary: z.string(),
        })
        .nullable(),
    /** Every edge provider this API can run the public lane on (the serve form is drawn from it). */
    edgeProviders: z.array(networkEdgeProviderSchema),
    /** The node's doors with address conflicts marked; empty when the mesh agent did not answer. */
    doors: z.array(networkDoorSchema),
    laneRecords: z.array(networkLaneRecordSchema),
    mesh: networkMeshSummarySchema.nullable(),
    entryPoints: z
        .object({
            joinable: z.boolean(),
            points: z.array(networkEntryPointSchema),
        })
        .nullable(),
    /** Null when there is no public edge to name. */
    teardown: networkTeardownPreviewSchema.nullable(),
    /**
     * The last public-edge operation that failed, with the provider's reason.
     * Null when the last serve/teardown succeeded. Served from the fleet's cluster
     * store, so it survives the toast and a page reload.
     */
    lastFailure: z
        .object({
            operation: z.string(),
            message: z.string(),
            at: z.string(),
        })
        .nullable(),
    /** Sources that did not answer: their blocks above are empty, not zero. */
    notChecked: z.array(z.enum(['ingress'])),
    generatedAt: z.string(),
})
export type NetworkOverview = z.output<typeof networkOverviewSchema>

// ─── DNS accounts, zones and records ──────────────────────────────────────

export const networkDnsProviderSchema = z.object({
    id: z.string(),
    name: z.string(),
    providerType: z.string(),
    isActive: z.boolean(),
    dnsManagement: z.boolean(),
    tunnelManagement: z.boolean(),
    status: z.enum(['connected', 'degraded', 'error', 'inactive', 'unknown']),
    accountId: z.string().nullable(),
    tokenState: z.enum(['accepted', 'rejected', 'notChecked']),
    checkedAt: z.string().nullable(),
    error: z.string().nullable(),
    /** Zones and records can be browsed (Cloudflare is the only variant with a browser). */
    zoneBrowsable: z.boolean(),
})
export type NetworkDnsProvider = z.output<typeof networkDnsProviderSchema>

export const networkDnsProvidersSchema = z.object({
    providers: z.array(networkDnsProviderSchema),
    notChecked: z.array(z.enum(['dnsProviders'])),
})
export type NetworkDnsProviders = z.output<typeof networkDnsProvidersSchema>

export const networkDnsZoneSchema = z.object({
    id: z.string(),
    name: z.string(),
    status: z.string(),
    nameServers: z.array(z.string()),
})
export type NetworkDnsZone = z.output<typeof networkDnsZoneSchema>

export const networkDnsZonesSchema = z.object({
    zones: z.array(networkDnsZoneSchema),
    /** Every zone the provider returned, across all pages: `zones.length` here is the whole set. */
    total: z.number(),
    notChecked: z.array(z.enum(['zones'])),
    /** What the provider said when it could not answer. */
    detail: z.string().nullable(),
})
export type NetworkDnsZones = z.output<typeof networkDnsZonesSchema>

/**
 * Whether the chosen Cloudflare account can host `*.<domain>`.
 *
 * `zone`   — it owns the domain's zone, so the lane's records can be written;
 * `parent-zone` — it owns the parent, and Deployer can create the child zone and
 *                 delegate it (the action that makes the wildcard first-level);
 * `missing` — it owns neither, so serving would write records nowhere.
 */
export const networkDomainStateSchema = z.object({
    domain: z.string(),
    status: z.enum(['zone', 'parent-zone', 'missing']),
    zone: z
        .object({ id: z.string(), name: z.string(), status: z.string() })
        .nullable(),
    parent: z
        .object({ id: z.string(), name: z.string(), status: z.string() })
        .nullable(),
    nameservers: z.array(z.string()),
    delegation: z.array(z.string()),
    /** The delegation records carry Deployer's marker (created from this app). */
    managedByDeployer: z.boolean(),
    detail: z.string(),
})
export type NetworkDomainState = z.output<typeof networkDomainStateSchema>

/** Which account and which domain the operator is asking about. */
export const networkDomainQuerySchema = z.object({
    providerId: z.string().min(1),
    domain: z.string().min(3).max(253),
})
export type NetworkDomainQuery = z.output<typeof networkDomainQuerySchema>

export { networkDnsRecordTypeSchema, type NetworkDnsRecordType }

export const networkDnsRecordSchema = z.object({
    id: z.string(),
    type: z.string(),
    name: z.string(),
    content: z.string(),
    /** Seconds; 1 means the provider chooses (automatic). */
    ttl: z.number(),
    /** Null for a type that has no proxy flag. */
    proxied: z.boolean().nullable(),
    /** A, AAAA, CNAME and TXT can be edited here; MX, SRV, CAA and the rest are read only. */
    editable: z.boolean(),
})
export type NetworkDnsRecord = z.output<typeof networkDnsRecordSchema>

export const networkDnsRecordsSchema = z.object({
    records: z.array(networkDnsRecordSchema),
    total: z.number(),
    page: z.number(),
    pageSize: z.number(),
    notChecked: z.array(z.enum(['records'])),
    detail: z.string().nullable(),
})
export type NetworkDnsRecords = z.output<typeof networkDnsRecordsSchema>

export const networkDnsRecordCheckSchema = z.object({
    /** Null when the zone could not be read. */
    exists: z.boolean().nullable(),
    records: z.array(networkDnsRecordSchema),
    /** Whether a record at this name already carries the content asked about; null when not asked or not read. */
    matchesContent: z.boolean().nullable(),
    notChecked: z.array(z.enum(['record'])),
    detail: z.string().nullable(),
})
export type NetworkDnsRecordCheck = z.output<typeof networkDnsRecordCheckSchema>

// ─── Tunnels ──────────────────────────────────────────────────────────────

export const networkTunnelSchema = z.object({
    id: z.string(),
    name: z.string().nullable(),
    status: z.enum(['inactive', 'degraded', 'healthy', 'down', 'unknown']),
    /** Live connector connections. */
    connections: z.number(),
    createdAt: z.string().nullable(),
    /** The public lane's edge runs on this tunnel, so removing it takes the lane down. */
    usedByStack: z.boolean(),
})
export type NetworkTunnel = z.output<typeof networkTunnelSchema>

export const networkTunnelAccountSchema = z.object({
    providerId: z.string(),
    providerName: z.string(),
    tunnels: z.array(networkTunnelSchema),
    /** Why this account's tunnels could not be listed; the list is then empty, not zero. */
    readError: z.string().nullable(),
})
export type NetworkTunnelAccount = z.output<typeof networkTunnelAccountSchema>

export const networkTunnelsSchema = z.object({
    accounts: z.array(networkTunnelAccountSchema),
    /** DNS accounts that cannot run tunnels, and why. */
    excluded: z.array(
        z.object({
            providerId: z.string(),
            providerName: z.string(),
            reason: z.string(),
        })
    ),
    notChecked: z.array(z.enum(['dnsProviders', 'ingress'])),
    generatedAt: z.string(),
})
export type NetworkTunnels = z.output<typeof networkTunnelsSchema>

export const networkTunnelConnectorSchema = z.object({
    id: z.string().nullable(),
    clientId: z.string().nullable(),
    coloName: z.string().nullable(),
    clientVersion: z.string().nullable(),
    isPendingReconnect: z.boolean().nullable(),
    openedAt: z.string().nullable(),
    originIp: z.string().nullable(),
})
export type NetworkTunnelConnector = z.output<
    typeof networkTunnelConnectorSchema
>

export const networkTunnelRouteSchema = z.object({
    hostname: z.string().nullable(),
    path: z.string().nullable(),
    service: z.string(),
})
export type NetworkTunnelRoute = z.output<typeof networkTunnelRouteSchema>

export const networkTunnelDetailHealthSchema = z.object({
    status: z.enum(['inactive', 'degraded', 'healthy', 'down', 'unknown']),
    checkedAt: z.string(),
    connections: z.number().int().nonnegative(),
    error: z.string().nullable(),
})
export type NetworkTunnelDetailHealth = z.output<
    typeof networkTunnelDetailHealthSchema
>

export const networkTunnelDetailTrafficSchema = z.object({
    available: z.boolean(),
    detail: z.string(),
})
export type NetworkTunnelDetailTraffic = z.output<
    typeof networkTunnelDetailTrafficSchema
>

export const networkTunnelDetailSchema = z.object({
    tunnel: networkTunnelSchema.omit({ usedByStack: true }).nullable(),
    connectors: z.array(networkTunnelConnectorSchema),
    routes: z.array(networkTunnelRouteSchema),
    routesError: z.string().nullable(),
    health: networkTunnelDetailHealthSchema,
    traffic: networkTunnelDetailTrafficSchema,
    /** Sources that did not answer: their block is empty, never zero. */
    notChecked: z.array(z.enum(['routes', 'connections', 'traffic'])),
    error: z.string().nullable(),
    generatedAt: z.string(),
})
export type NetworkTunnelDetail = z.output<typeof networkTunnelDetailSchema>

export const networkTunnelDetailQuerySchema = z.object({
    providerId: z.string().min(1),
    tunnelId: z.string().min(1),
})
export type NetworkTunnelDetailQuery = z.output<
    typeof networkTunnelDetailQuerySchema
>

// ─── Checks ───────────────────────────────────────────────────────────────

export const networkLaneCheckSchema = z.object({
    lane: networkLaneKeySchema,
    url: z.string().nullable(),
    /** `notChecked`: the probe could not run (no URL, or the check failed to start); that is not "unreachable". */
    outcome: z.enum(['reachable', 'unreachable', 'notChecked']),
    statusCode: z.number().nullable(),
    latencyMs: z.number().nullable(),
    resolvedIp: z.string().nullable(),
    detail: z.string().nullable(),
    checkedAt: z.string(),
})
export type NetworkLaneCheck = z.output<typeof networkLaneCheckSchema>

export const networkHostnameCheckSchema = z.object({
    domain: z.string(),
    expectedIp: z.string().nullable(),
    outcome: z.enum(['checked', 'notChecked']),
    resolvedIps: z.array(z.string()),
    httpReachable: z.boolean().nullable(),
    httpStatusCode: z.number().nullable(),
    /** Null when no address was expected or the check did not run. */
    dnsMatch: z.boolean().nullable(),
    detail: z.string().nullable(),
    checkedAt: z.string(),
})
export type NetworkHostnameCheck = z.output<typeof networkHostnameCheckSchema>

export const networkPublicIpSchema = z.object({
    ip: z.string().nullable(),
    notChecked: z.array(z.enum(['publicIp'])),
})
export type NetworkPublicIp = z.output<typeof networkPublicIpSchema>

// ─── Certificates ─────────────────────────────────────────────────────────

/**
 * `missing` is honest: the TLS handshake did not produce a certificate, and `lastError` says why.
 * `expiring` is the fleet's own window (30 days), not a threshold this screen invents.
 */
export const networkCertificateStatusSchema = z.enum([
    'valid',
    'expiring',
    'expired',
    'missing',
])
export type NetworkCertificateStatus = z.output<
    typeof networkCertificateStatusSchema
>

export const networkCertificateSchema = z.object({
    id: z.string(),
    /** The project domain this probe belongs to; the screen joins it to its project. */
    projectDomainId: z.string(),
    host: z.string(),
    status: networkCertificateStatusSchema,
    issuer: z.string().nullable(),
    subject: z.string().nullable(),
    notBefore: z.string().nullable(),
    notAfter: z.string().nullable(),
    lastError: z.string().nullable(),
    lastCheckedAt: z.string(),
})
export type NetworkCertificate = z.output<typeof networkCertificateSchema>

export const networkCertificatesSchema = z.object({
    certificates: z.array(networkCertificateSchema),
    /** The fleet did not answer: the rows are missing, not absent. */
    notChecked: z.array(z.enum(['certificates'])),
    /** This caller may not read the inventory. */
    denied: z.array(z.enum(['certificates'])),
    /** What the fleet said when the inventory could not be read; null otherwise. */
    detail: z.string().nullable(),
    generatedAt: z.string(),
})
export type NetworkCertificates = z.output<typeof networkCertificatesSchema>

// ─── Managed certificates and TLS policy ──────────────────────────────────

export const networkTlsCertificateSchema = z.object({
    id: z.string(),
    host: z.string(),
    domains: z.array(z.string()),
    version: z.number().int(),
    source: z.enum(['uploaded', 'acme']),
    status: z.enum(['active', 'superseded', 'revoked']),
    fingerprintSha256: z.string(),
    serialNumber: z.string(),
    issuer: z.string().nullable(),
    subject: z.string().nullable(),
    notBefore: z.string(),
    notAfter: z.string(),
    supersedesId: z.string().nullable(),
    revokedAt: z.string().nullable(),
    revokedReason: z.string().nullable(),
    createdAt: z.string(),
})
export type NetworkTlsCertificate = z.output<typeof networkTlsCertificateSchema>

export const networkTlsCertificateAssignmentSchema = z.object({
    id: z.string(),
    hostname: z.string(),
    projectDomainId: z.string().nullable(),
    certificateId: z.string(),
    version: z.number().int(),
    assignedBy: z.string().nullable(),
    assignedAt: z.string(),
})
export type NetworkTlsCertificateAssignment = z.output<
    typeof networkTlsCertificateAssignmentSchema
>

export const networkTlsLaneApplyResultSchema = z.object({
    written: z.boolean(),
    certificateCount: z.number().int(),
    detail: z.string().nullable(),
})
export type NetworkTlsLaneApplyResult = z.output<
    typeof networkTlsLaneApplyResultSchema
>

export const networkTlsPolicySchema = z.object({
    minVersion: z.enum(['1.2', '1.3']),
    cipherSuites: z.array(z.string()),
    hsts: z.object({
        enabled: z.boolean(),
        maxAgeSeconds: z.number().int().min(0).max(63072000),
        includeSubdomains: z.boolean(),
        preload: z.boolean(),
    }),
    httpsRedirect: z.boolean(),
})
export type NetworkTlsPolicy = z.output<typeof networkTlsPolicySchema>

export const networkAcmeSettingsSchema = z.object({
    email: z.string(),
    ca: z.enum(['letsencrypt', 'zerossl', 'custom']),
    caDirectoryUrl: z.string(),
    challenge: z.enum(['http-01', 'dns-01']),
    dnsProviderId: z.string().nullable(),
    autoRenewEnabled: z.boolean(),
    renewBeforeDays: z.number().int().min(1).max(90),
})
export type NetworkAcmeSettings = z.output<typeof networkAcmeSettingsSchema>

export const networkTlsSettingsSchema = z.object({
    policy: networkTlsPolicySchema,
    acme: networkAcmeSettingsSchema,
    rowVersion: z.number().int(),
    updatedAt: z.string(),
    updatedBy: z.string().nullable(),
    acmeAccountUrl: z.string().nullable(),
})
export type NetworkTlsSettings = z.output<typeof networkTlsSettingsSchema>

export const networkTlsSettingsUpdateInputSchema = z.object({
    policy: networkTlsPolicySchema,
    acme: networkAcmeSettingsSchema,
    rowVersion: z.number().int().min(0),
})
export type NetworkTlsSettingsUpdateInput = z.output<
    typeof networkTlsSettingsUpdateInputSchema
>

export const networkTlsSettingsUpdateResultSchema = z.object({
    settings: networkTlsSettingsSchema,
    applied: networkTlsLaneApplyResultSchema,
})
export type NetworkTlsSettingsUpdateResult = z.output<
    typeof networkTlsSettingsUpdateResultSchema
>

export const networkTlsCertificateUploadInputSchema = z.object({
    host: z.string().min(1).max(253),
    certificateChainPem: z.string().min(1),
    privateKeyPem: z.string().min(1),
    assignHostname: z.string().nullable().optional(),
    projectDomainId: z.string().nullable().optional(),
})
export type NetworkTlsCertificateUploadInput = z.output<
    typeof networkTlsCertificateUploadInputSchema
>

export const networkTlsCertificateAssignInputSchema = z.object({
    certificateId: z.string().min(1),
    hostname: z.string().min(1).max(253),
    projectDomainId: z.string().nullable().optional(),
})
export type NetworkTlsCertificateAssignInput = z.output<
    typeof networkTlsCertificateAssignInputSchema
>

export const networkTlsCertificateRevokeInputSchema = z.object({
    certificateId: z.string().min(1),
    reason: z.string().min(1).max(500),
})
export type NetworkTlsCertificateRevokeInput = z.output<
    typeof networkTlsCertificateRevokeInputSchema
>

export const networkTlsCertificateUploadResultSchema = z.object({
    certificate: networkTlsCertificateSchema,
    assignment: networkTlsCertificateAssignmentSchema.nullable(),
    applied: networkTlsLaneApplyResultSchema,
})
export type NetworkTlsCertificateUploadResult = z.output<
    typeof networkTlsCertificateUploadResultSchema
>

export const networkTlsCertificateAssignResultSchema = z.object({
    assignment: networkTlsCertificateAssignmentSchema,
    applied: networkTlsLaneApplyResultSchema,
})
export type NetworkTlsCertificateAssignResult = z.output<
    typeof networkTlsCertificateAssignResultSchema
>

export const networkTlsCertificateRevokeResultSchema = z.object({
    certificate: networkTlsCertificateSchema,
    removedAssignments: z.number().int(),
    applied: networkTlsLaneApplyResultSchema,
})
export type NetworkTlsCertificateRevokeResult = z.output<
    typeof networkTlsCertificateRevokeResultSchema
>

export const networkTlsCertificatesSchema = z.object({
    certificates: z.array(networkTlsCertificateSchema),
})
export type NetworkTlsCertificates = z.output<
    typeof networkTlsCertificatesSchema
>

export const networkTlsCertificateAssignmentsSchema = z.object({
    assignments: z.array(networkTlsCertificateAssignmentSchema),
})
export type NetworkTlsCertificateAssignments = z.output<
    typeof networkTlsCertificateAssignmentsSchema
>

export const networkCertificateReachabilityCheckSchema = z.object({
    host: z.string(),
    wildcard: z.boolean(),
    checkedAt: z.string(),
    ready: z.boolean(),
    checks: z.array(
        z.object({
            key: z.enum([
                'accountEmail',
                'ca',
                'dnsProvider',
                'challenge',
                'traefik',
            ]),
            status: z.enum(['ok', 'failed', 'notChecked']),
            detail: z.string(),
            dependency: z.string().nullable(),
        })
    ),
})
export type NetworkCertificateReachabilityCheck = z.output<
    typeof networkCertificateReachabilityCheckSchema
>

export const networkCertificateRenewalAttemptSchema = z.object({
    id: z.string(),
    host: z.string(),
    domains: z.array(z.string()),
    trigger: z.enum(['manual', 'auto']),
    challenge: z.enum(['http-01', 'dns-01']),
    ca: z.string(),
    status: z.enum(['running', 'succeeded', 'failed', 'refused']),
    failureCode: z.string().nullable(),
    detail: z.string().nullable(),
    checklist: networkCertificateReachabilityCheckSchema.nullable(),
    certificateId: z.string().nullable(),
    startedAt: z.string(),
    finishedAt: z.string().nullable(),
})
export type NetworkCertificateRenewalAttempt = z.output<
    typeof networkCertificateRenewalAttemptSchema
>

export const networkIssueCertificateInputSchema = z.object({
    domain: z.string().min(1).max(253),
    wildcard: z.boolean().optional(),
    dnsProviderId: z.string().nullable().optional(),
})
export type NetworkIssueCertificateInput = z.output<
    typeof networkIssueCertificateInputSchema
>

export const networkIssueCertificateOutputSchema = z.object({
    attempt: networkCertificateRenewalAttemptSchema,
    certificate: networkTlsCertificateSchema.nullable(),
})
export type NetworkIssueCertificateOutput = z.output<
    typeof networkIssueCertificateOutputSchema
>

export const networkCheckCertificateReachabilityInputSchema = z.object({
    domain: z.string().min(1).max(253),
    dnsProviderId: z.string().nullable().optional(),
})
export type NetworkCheckCertificateReachabilityInput = z.output<
    typeof networkCheckCertificateReachabilityInputSchema
>

export const networkCertificateRenewalAttemptsQuerySchema = z.object({
    host: z.string().optional(),
    limit: z.coerce.number().int().min(1).max(200).optional(),
})
export type NetworkCertificateRenewalAttemptsQuery = z.output<
    typeof networkCertificateRenewalAttemptsQuerySchema
>

export const networkCertificateRenewalAttemptsSchema = z.object({
    attempts: z.array(networkCertificateRenewalAttemptSchema),
})
export type NetworkCertificateRenewalAttempts = z.output<
    typeof networkCertificateRenewalAttemptsSchema
>

// ─── Reachability console ─────────────────────────────────────────────────

/**
 * The public address THIS node is configured to answer on, as stored in
 * `node_network_config`. It is the configuration behind the live access point,
 * not a second opinion: the access point below is where it is actually probed.
 */
export const networkReachabilityConfigSchema = z.object({
    nodeId: z.string(),
    publicAddress: z.string().nullable(),
    addressKind: z.enum(['ip', 'hostname']).nullable(),
    updatedAt: z.string(),
})
export type NetworkReachabilityConfig = z.output<
    typeof networkReachabilityConfigSchema
>

/**
 * How this node reaches one mesh member. `self` is the answering node; the other
 * paths are the agent's own classification and are never re-derived here.
 */
export const networkReachabilityLinkSchema = z.object({
    path: z.enum(['self', 'direct', 'trying', 'relay', 'passive']),
    endpoint: z.string().nullable(),
    latestHandshakeAt: z.string().nullable(),
})
export type NetworkReachabilityLink = z.output<
    typeof networkReachabilityLinkSchema
>

/** One mesh peer, with the facts that make its state mean something. */
export const networkReachabilityPeerSchema = z.object({
    memberId: z.string(),
    name: z.string(),
    kind: z.enum(['node', 'operator']),
    address: z.string(),
    state: z.enum(['active', 'left']),
    /** True for the node answering this request. */
    self: z.boolean(),
    /**
     * The roster has not heard from it within its window: listed, but not proof
     * of life. Null on an older fleet that does not publish staleness, which is
     * not the same as "fresh".
     */
    stale: z.boolean().nullable(),
    /** Null when the roster names it but this agent never completed an exchange. */
    lastSeenAt: z.string().nullable(),
    endpoints: z.array(z.object({ kind: z.string(), address: z.string() })),
    link: networkReachabilityLinkSchema,
})
export type NetworkReachabilityPeer = z.output<
    typeof networkReachabilityPeerSchema
>

/**
 * The node's public access point, live. `reachable` is null only before a probe;
 * a configured access point that failed carries `reachable: false` and the reason.
 */
export const networkPublicAccessPointSchema = z.object({
    configured: z.boolean(),
    kind: z.enum(['ip', 'hostname', 'tunnel']).nullable(),
    address: z.string().nullable(),
    publicUrl: z.string().nullable(),
    providerId: z.string().nullable(),
    tunnelEnabled: z.boolean(),
    reachable: z.boolean().nullable(),
    lastCheckedAt: z.string().nullable(),
    latencyMs: z.number().nullable(),
    statusCode: z.number().nullable(),
    error: z.string().nullable(),
})
export type NetworkPublicAccessPoint = z.output<
    typeof networkPublicAccessPointSchema
>

export const networkReachabilityMeshSchema = z.object({
    available: z.boolean(),
    health: z.enum(['healthy', 'degraded', 'unavailable']).nullable(),
    clusterId: z.string().nullable(),
    cidr: z.string().nullable(),
    address: z.string().nullable(),
    interfaceUp: z.boolean(),
    lastGossipAt: z.string().nullable(),
    lastError: z.string().nullable(),
})
export type NetworkReachabilityMesh = z.output<
    typeof networkReachabilityMeshSchema
>

/**
 * The reachability console in one round trip: the configured address, the live
 * access point, and every mesh peer's own state.
 *
 * `notChecked` names each source that did not answer; its block is null/empty
 * rather than healthy-looking, and `detail` carries the first reason. A peer
 * list is empty only when the ingress named no peers or could not be read, and
 * the second case always comes with `'ingress'` in `notChecked`.
 */
export const networkReachabilitySchema = z.object({
    config: networkReachabilityConfigSchema.nullable(),
    accessPoint: networkPublicAccessPointSchema.nullable(),
    peers: z.array(networkReachabilityPeerSchema),
    mesh: networkReachabilityMeshSchema.nullable(),
    notChecked: z.array(z.enum(['config', 'accessPoint', 'ingress'])),
    detail: z.string().nullable(),
    generatedAt: z.string(),
})
export type NetworkReachability = z.output<typeof networkReachabilitySchema>

// ─── Inputs ───────────────────────────────────────────────────────────────

const networkEmptyInputSchema = z.object({}).optional()

export const networkSetPrivateLaneInputSchema = z.object({
    enabled: z.boolean(),
    /** Also bind the private door on each node's LAN address. Omitted = leave it as it is. */
    exposeOnLan: z.boolean().optional(),
})

export const networkSetConsoleVisibilityInputSchema = z.object({
    /** `public` publishes the console and its API on the public lane; `private` withdraws them. */
    visibility: z.enum(['private', 'public']),
})

/**
 * Where the console and the API answer while serving. Omitted fields keep the lane
 * default; null clears an override. Part of the serve form so a lane is configured in
 * one place, not two.
 */
export const networkSurfacesInputSchema = z.object({
    console: z
        .object({
            enabled: z.boolean().optional(),
            host: z.string().min(3).max(253).nullable().optional(),
            path: z.string().nullable().optional(),
        })
        .optional(),
    api: z
        .object({
            host: z.string().min(3).max(253).nullable().optional(),
            path: z.string().nullable().optional(),
        })
        .optional(),
})

export const networkServePublicLaneInputSchema = z.object({
    provider: z.string().min(2),
    domain: z.string().min(3).max(253),
    /** The operator's statement that nodes may open inbound ports; required when the provider says so. */
    acknowledgedInboundPorts: z.boolean(),
    /** Where the console/API answer once this lane serves. Omitted = keep the current settings. */
    surfaces: networkSurfacesInputSchema.optional(),
    options: z.record(
        z.string(),
        z.union([z.string(), z.number(), z.boolean(), z.null()])
    ),
})

export const networkCheckLaneInputSchema = z.object({
    lane: networkLaneKeySchema,
})

export const networkCheckHostnameInputSchema = z.object({
    domain: z.string().min(1),
    expectedIp: z.string().min(1).optional(),
})

/** Set or clear this node's configured public address. `null` clears it. */
export const networkSetReachabilityConfigInputSchema = z.object({
    publicAddress: z.string().trim().min(1).max(500).nullable(),
})

const networkDnsCredentialShape = {
    /** Cloudflare API token (write-only; never returned). */
    apiToken: z.string().min(1).optional(),
    accountEmail: z.email().optional(),
    /** Route 53 access key credentials (write-only; never returned). */
    accessKeyId: z.string().min(1).optional(),
    secretAccessKey: z.string().min(1).optional(),
    sessionToken: z.string().min(1).optional(),
    /** Route 53 non-secret config. */
    region: z.string().min(1).optional(),
    endpoint: z.url().optional(),
    hostedZoneId: z.string().min(1).optional(),
}

const hasDnsCredential = (value: {
    apiToken?: string | undefined
    accessKeyId?: string | undefined
    secretAccessKey?: string | undefined
}): boolean =>
    value.apiToken !== undefined ||
    value.accessKeyId !== undefined ||
    value.secretAccessKey !== undefined

export const networkCreateDnsProviderInputSchema = z
    .object({
        name: z.string().min(1),
        providerType: z.string().min(1),
        ...networkDnsCredentialShape,
    })
    .refine(hasDnsCredential, {
        message: 'Provide credentials for the DNS provider',
        path: ['providerType'],
    })

export const networkUpdateDnsProviderInputSchema = z.object({
    id: z.string().min(1),
    name: z.string().min(1).optional(),
    isActive: z.boolean().optional(),
    dnsManagement: z.boolean().optional(),
    tunnelManagement: z.boolean().optional(),
})

export const networkDnsProviderIdInputSchema = z.object({
    id: z.string().min(1),
})

export const networkReplaceDnsTokenInputSchema = z
    .object({
        id: z.string().min(1),
        ...networkDnsCredentialShape,
    })
    .refine(hasDnsCredential, {
        message: 'Provide new credentials for the DNS provider',
        path: ['id'],
    })

export const networkZonesQuerySchema = z.object({
    providerId: z.string().min(1),
})

export const networkRecordsQuerySchema = z.object({
    providerId: z.string().min(1),
    zoneId: z.string().min(1),
    type: networkDnsRecordTypeSchema.optional(),
    /** Exact record name the provider filters by. */
    name: z.string().optional(),
    page: z.coerce.number().int().min(1).optional(),
    pageSize: z.coerce.number().int().min(1).max(200).optional(),
})

export const networkRecordCheckQuerySchema = z.object({
    providerId: z.string().min(1),
    zoneId: z.string().min(1),
    recordName: z.string().min(1),
    recordType: networkDnsRecordTypeSchema.optional(),
    recordContent: z.string().min(1).optional(),
})

export const networkCreateDnsRecordInputSchema = z.object({
    providerId: z.string().min(1),
    zoneId: z.string().min(1),
    type: networkDnsRecordTypeSchema,
    name: z.string().min(1),
    content: z.string().min(1),
    ttl: z.number().int().positive().optional(),
    proxied: z.boolean().optional(),
})

export const networkUpdateDnsRecordInputSchema = z.object({
    providerId: z.string().min(1),
    zoneId: z.string().min(1),
    id: z.string().min(1),
    type: networkDnsRecordTypeSchema,
    name: z.string().min(1),
    content: z.string().min(1),
    ttl: z.number().int().positive().optional(),
    proxied: z.boolean().optional(),
})

export const networkRemoveDnsRecordInputSchema = z.object({
    providerId: z.string().min(1),
    zoneId: z.string().min(1),
    id: z.string().min(1),
})

export const networkCreateTunnelInputSchema = z.object({
    providerId: z.string().min(1),
    name: z.string().min(1),
    /** A public hostname to route through the tunnel; the provider adds the CNAME. */
    hostname: z.string().min(1).optional(),
})

export const networkRemoveTunnelInputSchema = z.object({
    providerId: z.string().min(1),
    id: z.string().min(1),
})

export const networkOkSchema = z.object({ ok: z.boolean() })

export const networkCreatedTunnelSchema = z.object({
    tunnel: networkTunnelSchema,
    hostname: z.string().nullable(),
    /** The DNS record the provider created for `hostname`, when asked. */
    dnsRecord: z.string().nullable(),
})
export type NetworkCreatedTunnel = z.output<typeof networkCreatedTunnelSchema>

// ─── Docker networks (edge ops) ───────────────────────────────────────────

export const networkDockerNetworkDriverSchema = z.enum(['bridge', 'overlay'])
export type NetworkDockerNetworkDriver = z.output<
    typeof networkDockerNetworkDriverSchema
>

export const networkDockerNetworkSchema = z.object({
    id: z.string(),
    name: z.string(),
    driver: z.string(),
    scope: z.string(),
    internal: z.boolean(),
    attachable: z.boolean(),
    subnet: z.string().nullable(),
    gateway: z.string().nullable(),
    containerIds: z.array(z.string()),
    createdAt: z.string(),
})
export type NetworkDockerNetwork = z.output<typeof networkDockerNetworkSchema>

export const networkDockerNetworksSchema = z.object({
    networks: z.array(networkDockerNetworkSchema),
    total: z.number().nullable(),
    notChecked: z.array(z.enum(['dockerNetworks'])),
    detail: z.string().nullable(),
    generatedAt: z.string(),
})
export type NetworkDockerNetworks = z.output<typeof networkDockerNetworksSchema>

export const networkDockerNetworkCreateInputSchema = z.object({
    name: z
        .string()
        .trim()
        .min(1, 'Name is required')
        .max(128)
        .regex(
            /^[a-zA-Z0-9][a-zA-Z0-9_.-]*$/u,
            'Use letters, digits, dot, dash or underscore, starting with a letter or digit'
        ),
    driver: networkDockerNetworkDriverSchema.default('bridge'),
    subnet: z.string().trim().min(1).optional(),
    gateway: z.string().trim().min(1).optional(),
    ipam: z
        .object({
            subnet: z.string().trim().min(1).optional(),
            gateway: z.string().trim().min(1).optional(),
        })
        .optional(),
    internal: z.boolean().optional(),
    attachable: z.boolean().optional(),
    options: z.record(z.string(), z.string()).optional(),
})
export type NetworkDockerNetworkCreateInput = z.output<
    typeof networkDockerNetworkCreateInputSchema
>

export const networkDockerNetworkRemoveInputSchema = z.object({
    networkIdOrName: z.string().trim().min(1),
})
export type NetworkDockerNetworkRemoveInput = z.output<
    typeof networkDockerNetworkRemoveInputSchema
>

export const networkDockerNetworkConnectInputSchema = z.object({
    networkIdOrName: z.string().trim().min(1),
    containerId: z.string().trim().min(1),
    aliases: z.array(z.string().trim().min(1)).optional(),
})
export type NetworkDockerNetworkConnectInput = z.output<
    typeof networkDockerNetworkConnectInputSchema
>

export const networkDockerNetworkDisconnectInputSchema = z.object({
    networkIdOrName: z.string().trim().min(1),
    containerId: z.string().trim().min(1),
    force: z.boolean().optional(),
})
export type NetworkDockerNetworkDisconnectInput = z.output<
    typeof networkDockerNetworkDisconnectInputSchema
>

export const networkDockerNetworkCreatedSchema = z.object({
    id: z.string(),
    name: z.string(),
    driver: z.string(),
})
export type NetworkDockerNetworkCreated = z.output<
    typeof networkDockerNetworkCreatedSchema
>

// ─── Builders ─────────────────────────────────────────────────────────────

const overviewOps = standard.zod(networkOverviewSchema, 'networkOverview')
const tunnelsOps = standard.zod(networkTunnelsSchema, 'networkTunnels')
const dnsProvidersOps = standard.zod(
    networkDnsProvidersSchema,
    'networkDnsProviders'
)
const dnsProviderOps = standard.zod(
    networkDnsProviderSchema,
    'networkDnsProvider'
)
const dnsZonesOps = standard.zod(networkDnsZonesSchema, 'networkDnsZones')
const dnsRecordsOps = standard.zod(networkDnsRecordsSchema, 'networkDnsRecords')
const dnsRecordOps = standard.zod(networkDnsRecordSchema, 'networkDnsRecord')
const dnsRecordCheckOps = standard.zod(
    networkDnsRecordCheckSchema,
    'networkDnsRecordCheck'
)
const publicIpOps = standard.zod(networkPublicIpSchema, 'networkPublicIp')
const certificatesOps = standard.zod(
    networkCertificatesSchema,
    'networkCertificates'
)
const managedCertificatesOps = standard.zod(
    networkTlsCertificatesSchema,
    'networkTlsCertificates'
)
const uploadCertificateOps = standard.zod(
    networkTlsCertificateUploadResultSchema,
    'networkTlsCertificateUploadResult'
)
const assignCertificateOps = standard.zod(
    networkTlsCertificateAssignResultSchema,
    'networkTlsCertificateAssignResult'
)
const revokeCertificateOps = standard.zod(
    networkTlsCertificateRevokeResultSchema,
    'networkTlsCertificateRevokeResult'
)
const certificateAssignmentsOps = standard.zod(
    networkTlsCertificateAssignmentsSchema,
    'networkTlsCertificateAssignments'
)
const tlsSettingsOps = standard.zod(
    networkTlsSettingsSchema,
    'networkTlsSettings'
)
const updateTlsSettingsOps = standard.zod(
    networkTlsSettingsUpdateResultSchema,
    'networkTlsSettingsUpdateResult'
)
const checkCertificateReachabilityOps = standard.zod(
    networkCertificateReachabilityCheckSchema,
    'networkCertificateReachabilityCheck'
)
const issueCertificateOps = standard.zod(
    networkIssueCertificateOutputSchema,
    'networkIssueCertificateOutput'
)
const certificateAttemptsOps = standard.zod(
    networkCertificateRenewalAttemptsSchema,
    'networkCertificateRenewalAttempts'
)
const reachabilityOps = standard.zod(
    networkReachabilitySchema,
    'networkReachability'
)
const laneCheckOps = standard.zod(networkLaneCheckSchema, 'networkLaneCheck')
const hostnameCheckOps = standard.zod(
    networkHostnameCheckSchema,
    'networkHostnameCheck'
)
const okOps = standard.zod(networkOkSchema, 'networkOk')
const domainOps = standard.zod(networkDomainStateSchema, 'networkDomain')
const createdTunnelOps = standard.zod(
    networkCreatedTunnelSchema,
    'networkCreatedTunnel'
)
const tunnelDetailOps = standard.zod(
    networkTunnelDetailSchema,
    'networkTunnelDetail'
)
const dockerNetworksOps = standard.zod(
    networkDockerNetworksSchema,
    'networkDockerNetworks'
)
const dockerNetworkCreatedOps = standard.zod(
    networkDockerNetworkCreatedSchema,
    'networkDockerNetworkCreated'
)

// ─── Reads ────────────────────────────────────────────────────────────────

/** The lanes page in one round trip: lanes, exposure, doors, DNS records the lanes need, mesh, join paths. */
export const networkOverviewContract = overviewOps
    .list()
    .path('/network/overview')
    .input(z.object({}).optional())
    .output(networkOverviewSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

/** Tunnels of every DNS account that can run them. */
export const networkTunnelsContract = tunnelsOps
    .list()
    .path('/network/tunnels')
    .input(z.object({}).optional())
    .output(networkTunnelsSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

/** One tunnel's connectors, configured ingress routes and health. */
export const networkTunnelDetailContract = tunnelDetailOps
    .list()
    .path('/network/tunnels/detail')
    .input((b) => b.query(networkTunnelDetailQuerySchema))
    .output(networkTunnelDetailSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

export const networkDnsProvidersContract = dnsProvidersOps
    .list()
    .path('/network/dns/providers')
    .input(z.object({}).optional())
    .output(networkDnsProvidersSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

export const networkDnsZonesContract = dnsZonesOps
    .list()
    .path('/network/dns/zones')
    .input((b) => b.query(networkZonesQuerySchema))
    .output(networkDnsZonesSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

/** Does the chosen account own the domain (or its parent, so it can be delegated)? */
export const networkInspectDomainContract = domainOps
    .list()
    .path('/network/domain')
    .input((b) => b.query(networkDomainQuerySchema))
    .output(networkDomainStateSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

/** Create the domain's own zone and delegate it from the parent, marked as Deployer's. */
export const networkPrepareDomainContract = domainOps
    .create()
    .path('/network/domain/prepare')
    .input((b) => b.body(networkDomainQuerySchema))
    .output(networkDomainStateSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

export const networkDnsRecordsContract = dnsRecordsOps
    .list()
    .path('/network/dns/records')
    .input((b) => b.query(networkRecordsQuerySchema))
    .output(networkDnsRecordsSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

/** What a name answers in a zone right now, read before adopting a lane record. */
export const networkDnsRecordCheckContract = dnsRecordCheckOps
    .list()
    .path('/network/dns/records/check')
    .input((b) => b.query(networkRecordCheckQuerySchema))
    .output(networkDnsRecordCheckSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

/** The address this API reaches the internet from, to fill the expected address of a hostname check. */
export const networkPublicIpContract = publicIpOps
    .list()
    .path('/network/checks/public-ip')
    .input(z.object({}).optional())
    .output(networkPublicIpSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

// ─── Lane changes (each answers the fresh overview) ───────────────────────

export const networkSetPrivateLaneContract = overviewOps
    .create()
    .path('/network/lanes/private')
    .input((b) => b.body(networkSetPrivateLaneInputSchema))
    .output(networkOverviewSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

/**
 * Expose or withdraw the platform console (`web.<public domain>`) and its API on the
 * public lane. Separate from the lane itself: an operator can serve workloads publicly
 * while keeping the console private, and this is the one switch that says otherwise.
 */
export const networkSetConsoleVisibilityContract = overviewOps
    .create()
    .path('/network/console')
    .input((b) => b.body(networkSetConsoleVisibilityInputSchema))
    .output(networkOverviewSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

/** Publish the console and the API on explicit hosts (or one host with the API under a path). */
export const networkServePublicLaneContract = overviewOps
    .create()
    .path('/network/lanes/public/serve')
    .input((b) => b.body(networkServePublicLaneInputSchema))
    .output(networkOverviewSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

/** Stop publishing; the provider's tunnel and connector are kept. Reversible. */
export const networkPausePublicLaneContract = overviewOps
    .create()
    .path('/network/lanes/public/pause')
    .input((b) => b.body(networkEmptyInputSchema))
    .output(networkOverviewSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

export const networkResumePublicLaneContract = overviewOps
    .create()
    .path('/network/lanes/public/resume')
    .input((b) => b.body(networkEmptyInputSchema))
    .output(networkOverviewSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

/** Delete the provider's edge and its DNS records, and turn the public lane off. Not reversible. */
export const networkTeardownPublicLaneContract = overviewOps
    .create()
    .path('/network/lanes/public/teardown')
    .input((b) => b.body(networkEmptyInputSchema))
    .output(networkOverviewSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

// ─── Checks ───────────────────────────────────────────────────────────────

export const networkCheckLaneContract = laneCheckOps
    .create()
    .path('/network/checks/lane')
    .input((b) => b.body(networkCheckLaneInputSchema))
    .output(networkLaneCheckSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

export const networkCheckHostnameContract = hostnameCheckOps
    .create()
    .path('/network/checks/hostname')
    .input((b) => b.body(networkCheckHostnameInputSchema))
    .output(networkHostnameCheckSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

// ─── Certificates ─────────────────────────────────────────────────────────

/**
 * Every certificate the fleet last probed, one row per verified domain.
 *
 * The inventory is a fact about the last handshake; the managed certificate lifecycle
 * (upload, assignment, revocation, issuance and renewal history) is below.
 */
export const networkCertificatesContract = certificatesOps
    .list()
    .path('/network/certificates')
    .input(z.object({}).optional())
    .output(networkCertificatesSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

/** Probe every verified domain now, then answer the fresh inventory. A read, not a change. */
export const networkRefreshCertificatesContract = certificatesOps
    .create()
    .path('/network/certificates/refresh')
    .input((b) => b.body(networkEmptyInputSchema))
    .output(networkCertificatesSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

// ─── Managed certificates and TLS policy ──────────────────────────────────

export const networkManagedCertificatesContract = managedCertificatesOps
    .list()
    .path('/network/certificates/managed')
    .input(z.object({}).optional())
    .output(networkTlsCertificatesSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

export const networkUploadCertificateContract = uploadCertificateOps
    .create()
    .path('/network/certificates/managed/upload')
    .input((b) => b.body(networkTlsCertificateUploadInputSchema))
    .output(networkTlsCertificateUploadResultSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

export const networkAssignCertificateContract = assignCertificateOps
    .create()
    .path('/network/certificates/managed/assign')
    .input((b) => b.body(networkTlsCertificateAssignInputSchema))
    .output(networkTlsCertificateAssignResultSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

export const networkRevokeCertificateContract = revokeCertificateOps
    .create()
    .path('/network/certificates/managed/revoke')
    .input((b) => b.body(networkTlsCertificateRevokeInputSchema))
    .output(networkTlsCertificateRevokeResultSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

export const networkCertificateAssignmentsContract = certificateAssignmentsOps
    .list()
    .path('/network/certificates/managed/assignments')
    .input(z.object({}).optional())
    .output(networkTlsCertificateAssignmentsSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

export const networkTlsSettingsContract = tlsSettingsOps
    .list()
    .path('/network/tls/settings')
    .input(z.object({}).optional())
    .output(networkTlsSettingsSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

export const networkUpdateTlsSettingsContract = updateTlsSettingsOps
    .create()
    .path('/network/tls/settings')
    .input((b) => b.body(networkTlsSettingsUpdateInputSchema))
    .output(networkTlsSettingsUpdateResultSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

export const networkCheckCertificateReachabilityContract =
    checkCertificateReachabilityOps
        .create()
        .path('/network/certificates/check')
        .input((b) => b.body(networkCheckCertificateReachabilityInputSchema))
        .output(networkCertificateReachabilityCheckSchema)
        .errors((e) => [...standardDomainErrorContracts(e)])
        .build()

export const networkIssueCertificateContract = issueCertificateOps
    .create()
    .path('/network/certificates/issue')
    .input((b) => b.body(networkIssueCertificateInputSchema))
    .output(networkIssueCertificateOutputSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

export const networkCertificateAttemptsContract = certificateAttemptsOps
    .list()
    .path('/network/certificates/attempts')
    .input((b) => b.query(networkCertificateRenewalAttemptsQuerySchema))
    .output(networkCertificateRenewalAttemptsSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

// ─── Reachability console ─────────────────────────────────────────────────

/**
 * The reachability console: the node's configured public address, its live
 * public access point, and every mesh peer.
 *
 * The access point read re-checks (the fleet treats a request as the moment to
 * prove the node is reachable), so opening the screen is an honest probe, not a
 * cached claim. A source that cannot be read is named in `notChecked`.
 */
export const networkReachabilityContract = reachabilityOps
    .list()
    .path('/network/reachability')
    .input(z.object({}).optional())
    .output(networkReachabilitySchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

/**
 * Probe now: the same answer, with the access point re-checked and emitted onto
 * the fleet's global relay. POST because the probe reaches the public URL.
 */
export const networkProbeReachabilityContract = reachabilityOps
    .create()
    .path('/network/reachability/probe')
    .input((b) => b.body(networkEmptyInputSchema))
    .output(networkReachabilitySchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

/**
 * Set or clear the node's configured public address. The fleet verifies a new
 * address points at this node before storing it; a rejected address changes
 * nothing and fails with the fleet's reason. A successful save answers the
 * fresh console state (the access point is re-checked).
 */
export const networkSetReachabilityConfigContract = reachabilityOps
    .create()
    .path('/network/reachability/config')
    .input((b) => b.body(networkSetReachabilityConfigInputSchema))
    .output(networkReachabilitySchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

// ─── DNS accounts ─────────────────────────────────────────────────────────

/** The token is verified with the provider before it is stored. */
export const networkCreateDnsProviderContract = dnsProviderOps
    .create()
    .path('/network/dns/providers/create')
    .input((b) => b.body(networkCreateDnsProviderInputSchema))
    .output(networkDnsProviderSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

export const networkUpdateDnsProviderContract = dnsProviderOps
    .create()
    .path('/network/dns/providers/update')
    .input((b) => b.body(networkUpdateDnsProviderInputSchema))
    .output(networkDnsProviderSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

/** Records already written at the provider stay. */
export const networkRemoveDnsProviderContract = okOps
    .create()
    .path('/network/dns/providers/remove')
    .input((b) => b.body(networkDnsProviderIdInputSchema))
    .output(networkOkSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

/** A live re-check of the token with the provider. */
export const networkVerifyDnsProviderContract = dnsProviderOps
    .create()
    .path('/network/dns/providers/verify')
    .input((b) => b.body(networkDnsProviderIdInputSchema))
    .output(networkDnsProviderSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

/** The new token is verified before it replaces the old one, so a rejected token changes nothing. */
export const networkReplaceDnsTokenContract = dnsProviderOps
    .create()
    .path('/network/dns/providers/replace-token')
    .input((b) => b.body(networkReplaceDnsTokenInputSchema))
    .output(networkDnsProviderSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

// ─── DNS records ──────────────────────────────────────────────────────────

export const networkCreateDnsRecordContract = dnsRecordOps
    .create()
    .path('/network/dns/records/create')
    .input((b) => b.body(networkCreateDnsRecordInputSchema))
    .output(networkDnsRecordSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

/** Edited in place: the record keeps its id, so nothing that resolves the name sees it vanish. */
export const networkUpdateDnsRecordContract = dnsRecordOps
    .create()
    .path('/network/dns/records/update')
    .input((b) => b.body(networkUpdateDnsRecordInputSchema))
    .output(networkDnsRecordSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

export const networkRemoveDnsRecordContract = okOps
    .create()
    .path('/network/dns/records/remove')
    .input((b) => b.body(networkRemoveDnsRecordInputSchema))
    .output(networkOkSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

// ─── Tunnels ──────────────────────────────────────────────────────────────

export const networkCreateTunnelContract = createdTunnelOps
    .create()
    .path('/network/tunnels/create')
    .input((b) => b.body(networkCreateTunnelInputSchema))
    .output(networkCreatedTunnelSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

export const networkRemoveTunnelContract = okOps
    .create()
    .path('/network/tunnels/remove')
    .input((b) => b.body(networkRemoveTunnelInputSchema))
    .output(networkOkSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

// ─── Docker networks ──────────────────────────────────────────────────────

export const networkDockerNetworksContract = dockerNetworksOps
    .list()
    .path('/network/docker/networks')
    .input(z.object({}).optional())
    .output(networkDockerNetworksSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

export const networkCreateDockerNetworkContract = dockerNetworkCreatedOps
    .create()
    .path('/network/docker/networks/create')
    .input((b) => b.body(networkDockerNetworkCreateInputSchema))
    .output(networkDockerNetworkCreatedSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

export const networkRemoveDockerNetworkContract = okOps
    .create()
    .path('/network/docker/networks/remove')
    .input((b) => b.body(networkDockerNetworkRemoveInputSchema))
    .output(networkOkSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

export const networkConnectDockerNetworkContract = okOps
    .create()
    .path('/network/docker/networks/connect')
    .input((b) => b.body(networkDockerNetworkConnectInputSchema))
    .output(networkOkSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

export const networkDisconnectDockerNetworkContract = okOps
    .create()
    .path('/network/docker/networks/disconnect')
    .input((b) => b.body(networkDockerNetworkDisconnectInputSchema))
    .output(networkOkSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

export const networkContract = oc.router({
    overview: networkOverviewContract,
    setPrivateLane: networkSetPrivateLaneContract,
    setConsoleVisibility: networkSetConsoleVisibilityContract,
    servePublicLane: networkServePublicLaneContract,
    pausePublicLane: networkPausePublicLaneContract,
    resumePublicLane: networkResumePublicLaneContract,
    teardownPublicLane: networkTeardownPublicLaneContract,
    checkLane: networkCheckLaneContract,
    checkHostname: networkCheckHostnameContract,
    publicIp: networkPublicIpContract,
    certificates: networkCertificatesContract,
    refreshCertificates: networkRefreshCertificatesContract,
    reachability: networkReachabilityContract,
    probeReachability: networkProbeReachabilityContract,
    setReachabilityConfig: networkSetReachabilityConfigContract,
    ...networkSwarmContracts,
    tunnels: networkTunnelsContract,
    tunnelDetail: networkTunnelDetailContract,
    createTunnel: networkCreateTunnelContract,
    removeTunnel: networkRemoveTunnelContract,
    dockerNetworks: networkDockerNetworksContract,
    createDockerNetwork: networkCreateDockerNetworkContract,
    removeDockerNetwork: networkRemoveDockerNetworkContract,
    connectDockerNetwork: networkConnectDockerNetworkContract,
    disconnectDockerNetwork: networkDisconnectDockerNetworkContract,
    dnsProviders: networkDnsProvidersContract,
    createDnsProvider: networkCreateDnsProviderContract,
    updateDnsProvider: networkUpdateDnsProviderContract,
    removeDnsProvider: networkRemoveDnsProviderContract,
    verifyDnsProvider: networkVerifyDnsProviderContract,
    replaceDnsToken: networkReplaceDnsTokenContract,
    dnsZones: networkDnsZonesContract,
    inspectDomain: networkInspectDomainContract,
    prepareDomain: networkPrepareDomainContract,
    dnsRecords: networkDnsRecordsContract,
    dnsRecordCheck: networkDnsRecordCheckContract,
    createDnsRecord: networkCreateDnsRecordContract,
    updateDnsRecord: networkUpdateDnsRecordContract,
    removeDnsRecord: networkRemoveDnsRecordContract,
    managedCertificates: networkManagedCertificatesContract,
    uploadCertificate: networkUploadCertificateContract,
    assignCertificate: networkAssignCertificateContract,
    revokeCertificate: networkRevokeCertificateContract,
    certificateAssignments: networkCertificateAssignmentsContract,
    tlsSettings: networkTlsSettingsContract,
    updateTlsSettings: networkUpdateTlsSettingsContract,
    checkCertificateReachability: networkCheckCertificateReachabilityContract,
    issueCertificate: networkIssueCertificateContract,
    certificateAttempts: networkCertificateAttemptsContract,
})

/**
 * The swarm procedure *types* are re-exported through the Network module, so the
 * package barrel keeps one `network` namespace. The values above are the same
 * procedures; this only makes the schemas importable from `@deployer/bff-contracts`.
 */
export * from './swarm'
