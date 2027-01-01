import z from 'zod/v4'

import {
    edgeOptionsSchema,
    edgeProviderDescriptorSchema,
    edgeProviderIdSchema,
    edgeStatusSchema,
    ingressLanesSchema,
    joinEntryPointSummarySchema,
    routeVisibilitySchema,
} from '@deployer/contracts-entities'
import { standard, standardDomainErrorContracts } from '@deployer/orpc-utils'

// ─── Schemas ──────────────────────────────────────────────────────────────

export const reachabilityCheckResultSchema = z.object({
    url: z.string(),
    reachable: z.boolean(),
    latencyMs: z.number(),
    statusCode: z.number().optional(),
    resolvedIp: z.string().optional(),
    error: z.string().optional(),
})

export const reachabilityConfigSchema = z.object({
    publicUrl: z.string().nullable(),
    lastCheckedAt: z.string().nullable(),
    lastStatus: z.string().nullable(),
    reachable: z.boolean().nullable(),
})

const reachabilityConfigUpdateSchema = z.object({
    publicUrl: z.url('Must be a valid URL'),
})

const reachabilityCheckInputSchema = z.object({
    url: z.url('Must be a valid URL'),
})

// ─── Domain check schemas ─────────────────────────────────────────────────

export const domainReachabilityResultSchema = z.object({
    domain: z.string(),
    expectedIp: z.string().optional(),
    resolvedIps: z.array(z.string()),
    httpReachable: z.boolean(),
    httpStatusCode: z.number().optional(),
    dnsMatch: z.boolean().nullable(),
    error: z.string().optional(),
})

const domainReachabilityInputSchema = z.object({
    domain: z.string().min(1),
    expectedIp: z.string().optional(),
})

const publicIpOutputSchema = z.object({
    ip: z.string().nullable(),
})

// ─── Certificate inventory (NET-032) ──────────────────────────────────────

export const domainCertificateSchema = z.object({
    id: z.string(),
    projectDomainId: z.string(),
    host: z.string(),
    /** `missing` is honest: no certificate could be read, and `lastError` says why. */
    status: z.enum(['valid', 'expiring', 'expired', 'missing']),
    issuer: z.string().nullable(),
    subject: z.string().nullable(),
    notBefore: z.string().nullable(),
    notAfter: z.string().nullable(),
    lastError: z.string().nullable(),
    lastCheckedAt: z.string(),
})

const domainCertificatesOutputSchema = z.object({
    certificates: z.array(domainCertificateSchema),
})

// ─── Managed TLS certificates and settings (F03) ───────────────────────────

export const tlsCertificateSchema = z.object({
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
export type TlsCertificate = z.output<typeof tlsCertificateSchema>

export const tlsCertificateAssignmentSchema = z.object({
    id: z.string(),
    hostname: z.string(),
    projectDomainId: z.string().nullable(),
    certificateId: z.string(),
    version: z.number().int(),
    assignedBy: z.string().nullable(),
    assignedAt: z.string(),
})
export type TlsCertificateAssignment = z.output<
    typeof tlsCertificateAssignmentSchema
>

export const tlsLaneApplyResultSchema = z.object({
    written: z.boolean(),
    certificateCount: z.number().int(),
    detail: z.string().nullable(),
})
export type TlsLaneApplyResult = z.output<typeof tlsLaneApplyResultSchema>

export const tlsPolicySchema = z.object({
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
export type TlsPolicy = z.output<typeof tlsPolicySchema>

export const acmeSettingsSchema = z.object({
    email: z.string(),
    ca: z.enum(['letsencrypt', 'zerossl', 'custom']),
    caDirectoryUrl: z.string(),
    challenge: z.enum(['http-01', 'dns-01']),
    dnsProviderId: z.string().nullable(),
    autoRenewEnabled: z.boolean(),
    renewBeforeDays: z.number().int().min(1).max(90),
})
export type AcmeSettings = z.output<typeof acmeSettingsSchema>

export const tlsSettingsSchema = z.object({
    policy: tlsPolicySchema,
    acme: acmeSettingsSchema,
    rowVersion: z.number().int(),
    updatedAt: z.string(),
    updatedBy: z.string().nullable(),
    acmeAccountUrl: z.string().nullable(),
})
export type TlsSettings = z.output<typeof tlsSettingsSchema>

export const tlsSettingsUpdateInputSchema = z.object({
    policy: tlsPolicySchema,
    acme: acmeSettingsSchema,
    rowVersion: z.number().int().min(0),
})
export type TlsSettingsUpdateInput = z.output<
    typeof tlsSettingsUpdateInputSchema
>

export const tlsSettingsUpdateResultSchema = z.object({
    settings: tlsSettingsSchema,
    applied: tlsLaneApplyResultSchema,
})
export type TlsSettingsUpdateResult = z.output<
    typeof tlsSettingsUpdateResultSchema
>

export const tlsCertificateUploadInputSchema = z.object({
    host: z.string().min(1).max(253),
    certificateChainPem: z.string().min(1),
    privateKeyPem: z.string().min(1),
    assignHostname: z.string().nullable().optional(),
    projectDomainId: z.string().nullable().optional(),
})
export type TlsCertificateUploadInput = z.output<
    typeof tlsCertificateUploadInputSchema
>

export const tlsCertificateAssignInputSchema = z.object({
    certificateId: z.string().min(1),
    hostname: z.string().min(1).max(253),
    projectDomainId: z.string().nullable().optional(),
})
export type TlsCertificateAssignInput = z.output<
    typeof tlsCertificateAssignInputSchema
>

export const tlsCertificateRevokeInputSchema = z.object({
    certificateId: z.string().min(1),
    reason: z.string().min(1).max(500),
})
export type TlsCertificateRevokeInput = z.output<
    typeof tlsCertificateRevokeInputSchema
>

export const tlsCertificateUploadResultSchema = z.object({
    certificate: tlsCertificateSchema,
    assignment: tlsCertificateAssignmentSchema.nullable(),
    applied: tlsLaneApplyResultSchema,
})
export type TlsCertificateUploadResult = z.output<
    typeof tlsCertificateUploadResultSchema
>

export const tlsCertificateRevokeResultSchema = z.object({
    certificate: tlsCertificateSchema,
    removedAssignments: z.number().int(),
    applied: tlsLaneApplyResultSchema,
})
export type TlsCertificateRevokeResult = z.output<
    typeof tlsCertificateRevokeResultSchema
>

export const tlsCertificatesOutputSchema = z.object({
    certificates: z.array(tlsCertificateSchema),
})
export type TlsCertificatesOutput = z.output<typeof tlsCertificatesOutputSchema>

export const tlsCertificateAssignmentsOutputSchema = z.object({
    assignments: z.array(tlsCertificateAssignmentSchema),
})
export type TlsCertificateAssignmentsOutput = z.output<
    typeof tlsCertificateAssignmentsOutputSchema
>

export const certificateReachabilityCheckItemSchema = z.object({
    key: z.enum(['accountEmail', 'ca', 'dnsProvider', 'challenge', 'traefik']),
    status: z.enum(['ok', 'failed', 'notChecked']),
    detail: z.string(),
    dependency: z.string().nullable(),
})
export type CertificateReachabilityCheckItem = z.output<
    typeof certificateReachabilityCheckItemSchema
>

export const certificateReachabilityCheckSchema = z.object({
    host: z.string(),
    wildcard: z.boolean(),
    checkedAt: z.string(),
    ready: z.boolean(),
    checks: z.array(certificateReachabilityCheckItemSchema),
})
export type CertificateReachabilityCheck = z.output<
    typeof certificateReachabilityCheckSchema
>

export const certificateRenewalAttemptSchema = z.object({
    id: z.string(),
    host: z.string(),
    domains: z.array(z.string()),
    trigger: z.enum(['manual', 'auto']),
    challenge: z.enum(['http-01', 'dns-01']),
    ca: z.string(),
    status: z.enum(['running', 'succeeded', 'failed', 'refused']),
    failureCode: z.string().nullable(),
    detail: z.string().nullable(),
    checklist: certificateReachabilityCheckSchema.nullable(),
    certificateId: z.string().nullable(),
    startedAt: z.string(),
    finishedAt: z.string().nullable(),
})
export type CertificateRenewalAttempt = z.output<
    typeof certificateRenewalAttemptSchema
>

export const issueCertificateInputSchema = z.object({
    domain: z.string().min(1).max(253),
    wildcard: z.boolean().default(true),
    dnsProviderId: z.string().nullable().optional(),
})
export type IssueCertificateInput = z.output<typeof issueCertificateInputSchema>

export const issueCertificateOutputSchema = z.object({
    attempt: certificateRenewalAttemptSchema,
    certificate: tlsCertificateSchema.nullable(),
})
export type IssueCertificateOutput = z.output<
    typeof issueCertificateOutputSchema
>

export const checkCertificateReachabilityInputSchema = z.object({
    domain: z.string().min(1).max(253),
    dnsProviderId: z.string().nullable().optional(),
})
export type CheckCertificateReachabilityInput = z.output<
    typeof checkCertificateReachabilityInputSchema
>

export const listCertificateRenewalAttemptsQuerySchema = z.object({
    host: z.string().optional(),
    limit: z.coerce.number().int().min(1).max(200).optional(),
})
export type ListCertificateRenewalAttemptsQuery = z.output<
    typeof listCertificateRenewalAttemptsQuerySchema
>

export const certificateRenewalAttemptsOutputSchema = z.object({
    attempts: z.array(certificateRenewalAttemptSchema),
})
export type CertificateRenewalAttemptsOutput = z.output<
    typeof certificateRenewalAttemptsOutputSchema
>

// ─── Node Network Config (public IP + tunnel) ──────────────────────────────

/**
 * Per-node network config. `nodeId` links to the mesh node
 * (cluster_nodes.nodeId / node_config.nodeId). Stored in the global DB.
 */
export const nodeNetworkConfigSchema = z.object({
    nodeId: z.string(),
    /** Manually-configured globally reachable address (IP/hostname/origin). */
    publicAddress: z.string().nullable(),
    addressKind: z.enum(['ip', 'hostname']).nullable(),
    updatedAt: z.string(),
})

const nodeNetworkConfigUpdateSchema = z.object({
    /** Target node — defaults to the current node when omitted. */
    nodeId: z.string().optional(),
    /** Set/clear the manual address. Passing null clears it. */
    publicAddress: z.string().nullable().optional(),
})

const nodeNetworkConfigListOutputSchema = z.object({
    configs: z.array(nodeNetworkConfigSchema),
})

const nodeNetworkGateSchema = z.object({
    allowed: z.boolean(),
    reason: z.string().nullable(),
    publicAddress: z.string().nullable(),
    addressKind: z.enum(['ip', 'hostname']).nullable(),
})

// ─── Ingress lanes (local · private · public) and the mesh under them ──────

/**
 * The public edge: every edge provider this API can run the public lane on (the
 * catalog the UI renders its picker and forms from), and the active one's status.
 */
export const publicEdgeViewSchema = z.object({
    providers: z.array(edgeProviderDescriptorSchema),
    /** Null when there is no public lane. */
    active: z
        .object({
            /** The provider the lane names — reported even when it is not registered here. */
            providerId: z.string(),
            provider: edgeProviderDescriptorSchema.nullable(),
            status: edgeStatusSchema,
            /**
             * Whether the lane is serving right now. `false` = paused: the provider's
             * tunnel and connector are kept, but no router and no DNS record is published.
             */
            serving: z.boolean(),
        })
        .nullable(),
})

/** One mesh member as the Network pages show it. */
export const meshMemberViewSchema = z.object({
    memberId: z.string(),
    name: z.string(),
    kind: z.enum(['node', 'operator']),
    address: z.string(),
    state: z.enum(['active', 'left']),
    /** True for the member answering this request (the node the API runs on). */
    self: z.boolean(),
    /** Facts the member published about itself (swarm node id, platform node id…). */
    labels: z.record(z.string(), z.string()),
    /** Addresses peers may try to reach it on (LAN, declared, STUN-reflexive). */
    endpoints: z.array(z.object({ kind: z.string(), address: z.string() })),
    /**
     * When the agent answering last completed an exchange with this member, or null when it only knows of it through
     * someone else. Absent on an older server: then the roster is all it has (NET-072).
     */
    lastSeenAt: z.string().nullable().optional(),
    /** The member has not answered within the roster window: still listed, but not evidence of a live node. */
    stale: z.boolean().optional(),
    /**
     * `self` for the node answering; `direct` when a WireGuard handshake is fresh and the peer is not relayed;
     * `relay` when the agent plans the peer through another member's UDP relay (degraded until an end-to-end relay
     * path is proven); `trying` when the last handshake is stale; `passive` when the peer has not dialled us yet.
     */
    link: z.object({
        path: z.enum(['self', 'direct', 'trying', 'relay', 'passive']),
        endpoint: z.string().nullable(),
        latestHandshakeAt: z.string().nullable(),
    }),
})

/** One node door (loopback, LAN or mesh-address listener in front of Traefik). */
export const meshDoorViewSchema = z.object({
    lane: z.enum(['local', 'private', 'lan']),
    container: z.string(),
    bindAddress: z.string(),
    port: z.number().int(),
    state: z.enum(['running', 'absent', 'failed']),
    detail: z.string().nullable(),
})

export const ingressStateSchema = z.object({
    lanes: ingressLanesSchema,
    /** Plain answers derived server-side from the lanes. */
    exposure: z.object({
        reachableOffMachine: z.boolean(),
        reachableFromInternet: z.boolean(),
        opensInboundPorts: z.boolean(),
        usesProviderAccount: z.boolean(),
        reachableOnLan: z.boolean(),
    }),
    /** The wildcard base of each lane: apps answer on `<label>.<domain>` (null when the lane is off). */
    domains: z.object({
        local: z.string(),
        private: z.string().nullable(),
        public: z.string().nullable(),
    }),
    /** Where the console answers on each lane (null when the lane is off or the console is not on it). */
    consoleUrls: z.object({
        local: z.string(),
        private: z.string().nullable(),
        public: z.string().nullable(),
    }),
    edge: publicEdgeViewSchema,
    /**
     * The last public-edge operation that failed, kept so the lane can show the
     * provider's reason after the toast and a reload. Cleared by the next success.
     */
    failure: z
        .object({
            operation: z.string(),
            message: z.string(),
            at: z.string(),
        })
        .nullable()
        .optional(),
    /** DNS records the lanes need, as last converged (`manual` = no provider owns the zone). */
    dns: z.array(
        z.object({
            lane: z.enum(['public', 'private']),
            name: z.string(),
            type: z.enum(['A', 'CNAME']),
            contents: z.array(z.string()),
            status: z.enum(['synced', 'manual', 'error']),
            detail: z.string().nullable(),
        })
    ),
    /** The mesh as seen by the agent on the node serving this request. */
    mesh: z.object({
        available: z.boolean(),
        /**
         * One state for the mesh itself: `unavailable` when the agent did not answer, `degraded` when it answered but
         * the overlay is not up or a member went stale, `healthy` otherwise. Absent on an older server.
         */
        health: z.enum(['healthy', 'degraded', 'unavailable']).optional(),
        clusterId: z.string().nullable(),
        cidr: z.string().nullable(),
        address: z.string().nullable(),
        listenPort: z.number().int().nullable(),
        interfaceUp: z.boolean(),
        members: z.array(meshMemberViewSchema),
        doors: z.array(meshDoorViewSchema),
        lastGossipAt: z.string().nullable(),
        lastError: z.string().nullable(),
    }),
    /**
     * How a node that is NOT a member yet reaches one. Separate from `exposure`:
     * exposure describes who can reach the RUNNING stack, this describes the
     * routes that exist to JOIN it at all.
     */
    entryPoints: joinEntryPointSummarySchema,
})

export type IngressState = z.output<typeof ingressStateSchema>

/** One member as the Network pages show it. */
export type MeshMemberView = z.output<typeof meshMemberViewSchema>

/** One node door as the Network pages show it. */
export type MeshDoorView = z.output<typeof meshDoorViewSchema>

export type PublicEdgeView = z.output<typeof publicEdgeViewSchema>

/**
 * What a change to the public lane asks for.
 *
 *   serve    configure it (or change its provider/domain/options) and serve it
 *   pause    stop serving; KEEP the provider's tunnel and connector
 *   resume   serve the lane already configured again
 */
const servePublicLaneInputSchema = z.object({
    action: z.literal('serve'),
    provider: edgeProviderIdSchema,
    domain: z.string().min(3).max(253),
    acknowledgedInboundPorts: z.boolean().optional(),
    options: edgeOptionsSchema.optional(),
})

const publicLaneChangeInputSchema = z.union([
    servePublicLaneInputSchema,
    z.object({ action: z.literal('pause') }),
    z.object({ action: z.literal('resume') }),
])

/**
 * The lane configuration WITHOUT an action, as the merged tree's callers (and
 * its specs) already send it: a bare config means `serve`.
 */
const publicLaneConfigInputSchema = z.object({
    provider: edgeProviderIdSchema,
    domain: z.string().min(3).max(253),
    acknowledgedInboundPorts: z.boolean().optional(),
    options: edgeOptionsSchema.optional(),
})

export const updateIngressInputSchema = z.object({
    entryPort: z.number().int().min(1).max(65_535).optional(),
    private: z
        .object({
            enabled: z.boolean(),
            domain: z.string().min(3).max(253).optional(),
            /** Also bind the private lane on the node's LAN address (same-network joins). */
            exposeOnLan: z.boolean().optional(),
        })
        .optional(),
    /**
     * Change the public lane. Omitted = leave it alone; `serve` names a registered
     * edge provider and its options, as its descriptor lists them. A provider that
     * opens inbound ports requires `acknowledgedInboundPorts: true`.
     *
     * `pause`/`resume` flip whether the configured lane serves while keeping every
     * provider resource. The older `null`/bare-config shapes stay accepted because
     * existing callers send them: bare config = `serve`, `null` = turn the lane off.
     * Removing the edge outright is `teardownPublicEdge`.
     */
    public: z
        .union([
            publicLaneChangeInputSchema,
            publicLaneConfigInputSchema.nullable(),
        ])
        .optional(),
    consoleVisibility: routeVisibilitySchema.optional(),
    /**
     * Where the platform's own surfaces are published. Omitted = keep the current
     * value; a null host/path clears an override.
     */
    surfaces: z
        .object({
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
        .optional(),
})

export type UpdateIngressInput = z.output<typeof updateIngressInputSchema>

const revokeMeshMemberInputSchema = z.object({
    memberId: z.string().min(1),
    /** Why — recorded in the signed revocation every member keeps. */
    reason: z.string().min(1).max(512),
})

// ─── Contract Builders ────────────────────────────────────────────────────

const checkOps = standard.zod(
    reachabilityCheckResultSchema,
    'reachabilityCheck'
)
const configOps = standard.zod(reachabilityConfigSchema, 'reachabilityConfig')
const domainCheckOps = standard.zod(
    domainReachabilityResultSchema,
    'domainReachability'
)
const publicIpOps = standard.zod(publicIpOutputSchema, 'publicIp')
const nodeNetworkOps = standard.zod(nodeNetworkConfigSchema, 'nodeNetwork')
const nodeGateOps = standard.zod(nodeNetworkGateSchema, 'nodeNetworkGate')
const ingressOps = standard.zod(ingressStateSchema, 'ingress')
const certificatesOps = standard.zod(
    domainCertificatesOutputSchema,
    'domainCertificates'
)
const tlsCertificateOps = standard.zod(tlsCertificateSchema, 'tlsCertificate')
const tlsCertificateAssignmentOps = standard.zod(
    tlsCertificateAssignmentSchema,
    'tlsCertificateAssignment'
)
const tlsSettingsOps = standard.zod(tlsSettingsSchema, 'tlsSettings')
const certificateReachabilityCheckOps = standard.zod(
    certificateReachabilityCheckSchema,
    'certificateReachabilityCheck'
)
const certificateRenewalAttemptOps = standard.zod(
    certificateRenewalAttemptSchema,
    'certificateRenewalAttempt'
)

// ─── Contracts ────────────────────────────────────────────────────────────

export const checkReachabilityContract = checkOps
    .list()
    .path('/reachability/check')
    .input(reachabilityCheckInputSchema)
    .output(reachabilityCheckResultSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

export const getReachabilityConfigContract = configOps
    .read()
    .path('/reachability/config')
    .input(z.object({}))
    .output(reachabilityConfigSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

export const updateReachabilityConfigContract = configOps
    .update()
    .path('/reachability/config')
    .input((b) => b.body(reachabilityConfigUpdateSchema))
    .output(reachabilityConfigSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

// ─── Domain reachability contracts ─────────────────────────────────────

export const checkDomainReachabilityContract = domainCheckOps
    .list()
    .path('/reachability/domain')
    .input(domainReachabilityInputSchema)
    .output(domainReachabilityResultSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

export const getPublicIpContract = publicIpOps
    .read()
    .path('/reachability/public-ip')
    .input(z.object({}))
    .output(publicIpOutputSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

// ─── Node network config contracts ─────────────────────────────────────

export const getNodeNetworkConfigContract = nodeNetworkOps
    .read()
    .path('/reachability/node-network')
    .input(z.object({ nodeId: z.string().optional() }))
    .output(nodeNetworkConfigSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

export const updateNodeNetworkConfigContract = nodeNetworkOps
    .create()
    .path('/reachability/node-network')
    .input((b) => b.body(nodeNetworkConfigUpdateSchema))
    .output(nodeNetworkConfigSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

export const listNodeNetworkConfigsContract = nodeNetworkOps
    .list()
    .path('/reachability/node-network/all')
    .input(z.object({}))
    .output(nodeNetworkConfigListOutputSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

export const checkDomainGateContract = nodeGateOps
    .read()
    .path('/reachability/domain-gate')
    .input(z.object({}))
    .output(nodeNetworkGateSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

// ─── Public Access Point (first-class, global relay) ─────────────────────

/**
 * The node's public access point — the single, checked answer to
 * "where is this node reachable, and is it actually up?". Populated by the
 * core PublicAccessPointService (from node-config + a live probe) and pushed
 * through the global relay observable so every feature sees the same state.
 */
export const publicAccessPointStateSchema = z.object({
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

const accessPointOps = standard.zod(
    publicAccessPointStateSchema,
    'publicAccessPoint'
)

export const getPublicAccessPointContract = accessPointOps
    .read()
    .path('/reachability/public-access-point')
    .input(z.object({}))
    .output(publicAccessPointStateSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

export const watchPublicAccessPointContract = accessPointOps
    .list()
    .path('/reachability/public-access-point/watch')
    .input(z.object({}))
    .output((b) => b.observable(publicAccessPointStateSchema))
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

// ─── Ingress lane contracts ───────────────────────────────────────────────

/** Read the stack's lanes, exposure, console URLs, tunnel and mesh status. */
export const getIngressContract = ingressOps
    .read()
    .path('/reachability/ingress')
    .input(z.object({}))
    .output(ingressStateSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

/**
 * Change the lanes.
 *
 * POST, not PUT: the lanes are a SINGLETON (one per stack), and the standard
 * `update()` builder generates an `:id` path param that does not exist here.
 * Only the fields sent change; the rest keep their current value.
 *
 * Nothing here destroys anything: the public lane can be served, paused or
 * resumed. Removing the edge is `teardownPublicEdge` alone.
 */
export const updateIngressContract = ingressOps
    .create()
    .path('/reachability/ingress')
    .input((b) => b.body(updateIngressInputSchema))
    .output(ingressStateSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

/**
 * Tear the public edge down: delete what its provider created (a tunnel, its
 * routing), remove its DNS records, and turn the public lane off.
 *
 * Destructive on the provider side, which is why switching providers through
 * `updateIngress` is the everyday path and this is the explicit "remove it all".
 * `updateIngress { action: 'pause' }` stops serving while keeping every provider
 * resource, and is what the everyday "not right now" should use.
 */
export const teardownPublicEdgeContract = ingressOps
    .delete()
    .path('/reachability/ingress/public-edge')
    .input(z.object({}))
    .output(ingressStateSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

/**
 * Revoke a mesh member (a dead or retired node, a lost operator laptop).
 *
 * Every member drops it on the next gossip round; its WireGuard key stops being
 * accepted anywhere. It cannot re-join without a new admission.
 */
export const revokeMeshMemberContract = ingressOps
    .create()
    .path('/reachability/mesh/revocations')
    .input((b) => b.body(revokeMeshMemberInputSchema))
    .output(ingressStateSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

// ─── Certificate inventory ────────────────────────────────────────────────

/** Every probed domain certificate, with its real issuer/expiry or the reason none was read. */
export const listCertificatesContract = certificatesOps
    .list()
    .path('/reachability/certificates')
    .input(z.object({}))
    .output(domainCertificatesOutputSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

/** Probe every verified domain now, instead of waiting for the daily sweep. */
export const refreshCertificatesContract = certificatesOps
    .create()
    .path('/reachability/certificates/refresh')
    .input(z.object({}))
    .output(domainCertificatesOutputSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

// ─── Managed TLS certificate lifecycle ────────────────────────────────────

export const listTlsCertificatesContract = tlsCertificateOps
    .list()
    .path('/reachability/certificates/managed')
    .input(z.object({}))
    .output(tlsCertificatesOutputSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

export const uploadTlsCertificateContract = tlsCertificateOps
    .create()
    .path('/reachability/certificates/managed/upload')
    .input((b) => b.body(tlsCertificateUploadInputSchema))
    .output(tlsCertificateUploadResultSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

export const assignTlsCertificateContract = tlsCertificateAssignmentOps
    .create()
    .path('/reachability/certificates/managed/assign')
    .input((b) => b.body(tlsCertificateAssignInputSchema))
    .output(
        z.object({
            assignment: tlsCertificateAssignmentSchema,
            applied: tlsLaneApplyResultSchema,
        })
    )
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

export const revokeTlsCertificateContract = tlsCertificateOps
    .create()
    .path('/reachability/certificates/managed/revoke')
    .input((b) => b.body(tlsCertificateRevokeInputSchema))
    .output(tlsCertificateRevokeResultSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

export const listTlsCertificateAssignmentsContract = tlsCertificateAssignmentOps
    .list()
    .path('/reachability/certificates/managed/assignments')
    .input(z.object({}))
    .output(tlsCertificateAssignmentsOutputSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

export const getTlsSettingsContract = tlsSettingsOps
    .read()
    .path('/reachability/tls/settings')
    .input(z.object({}))
    .output(tlsSettingsSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

export const updateTlsSettingsContract = tlsSettingsOps
    .create()
    .path('/reachability/tls/settings')
    .input((b) => b.body(tlsSettingsUpdateInputSchema))
    .output(tlsSettingsUpdateResultSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

export const checkCertificateReachabilityContract =
    certificateReachabilityCheckOps
        .create()
        .path('/reachability/certificates/check')
        .input((b) => b.body(checkCertificateReachabilityInputSchema))
        .output(certificateReachabilityCheckSchema)
        .errors((e) => [...standardDomainErrorContracts(e)])
        .build()

export const issueCertificateContract = certificateRenewalAttemptOps
    .create()
    .path('/reachability/certificates/issue')
    .input((b) => b.body(issueCertificateInputSchema))
    .output(issueCertificateOutputSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

export const provisionCertificateContract = certificateRenewalAttemptOps
    .create()
    .path('/reachability/certificates/provision')
    .input((b) => b.body(issueCertificateInputSchema))
    .output(issueCertificateOutputSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

export const listCertificateRenewalAttemptsContract =
    certificateRenewalAttemptOps
        .list()
        .path('/reachability/certificates/attempts')
        .input((b) => b.query(listCertificateRenewalAttemptsQuerySchema))
        .output(certificateRenewalAttemptsOutputSchema)
        .errors((e) => [...standardDomainErrorContracts(e)])
        .build()

export const reachabilityContract = {
    check: checkReachabilityContract,
    getConfig: getReachabilityConfigContract,
    updateConfig: updateReachabilityConfigContract,
    checkDomain: checkDomainReachabilityContract,
    getPublicIp: getPublicIpContract,
    getNodeNetworkConfig: getNodeNetworkConfigContract,
    updateNodeNetworkConfig: updateNodeNetworkConfigContract,
    listNodeNetworkConfigs: listNodeNetworkConfigsContract,
    checkDomainGate: checkDomainGateContract,
    listCertificates: listCertificatesContract,
    refreshCertificates: refreshCertificatesContract,
    getPublicAccessPoint: getPublicAccessPointContract,
    watchPublicAccessPoint: watchPublicAccessPointContract,
    getIngress: getIngressContract,
    updateIngress: updateIngressContract,
    teardownPublicEdge: teardownPublicEdgeContract,
    revokeMeshMember: revokeMeshMemberContract,
    listTlsCertificates: listTlsCertificatesContract,
    uploadTlsCertificate: uploadTlsCertificateContract,
    assignTlsCertificate: assignTlsCertificateContract,
    revokeTlsCertificate: revokeTlsCertificateContract,
    listTlsCertificateAssignments: listTlsCertificateAssignmentsContract,
    getTlsSettings: getTlsSettingsContract,
    updateTlsSettings: updateTlsSettingsContract,
    checkCertificateReachability: checkCertificateReachabilityContract,
    issueCertificate: issueCertificateContract,
    provisionCertificate: provisionCertificateContract,
    listCertificateRenewalAttempts: listCertificateRenewalAttemptsContract,
}

export type ReachabilityContract = typeof reachabilityContract
