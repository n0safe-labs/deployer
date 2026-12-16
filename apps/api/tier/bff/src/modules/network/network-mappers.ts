import type {
    NetworkAcmeSettings,
    NetworkCertificate,
    NetworkCertificateReachabilityCheck,
    NetworkCertificateRenewalAttempt,
    NetworkDnsProvider,
    NetworkDnsRecord,
    NetworkDnsRecordType,
    NetworkDockerNetwork,
    NetworkDoor,
    NetworkEdge,
    NetworkEdgeProvider,
    NetworkExposureRow,
    NetworkIssueCertificateOutput,
    NetworkLane,
    NetworkLaneCheck,
    NetworkLaneKey,
    NetworkLaneState,
    NetworkOverview,
    NetworkTlsCertificate,
    NetworkTlsCertificateAssignment,
    NetworkTlsCertificateAssignResult,
    NetworkTlsCertificateRevokeResult,
    NetworkTlsCertificateUploadResult,
    NetworkTlsLaneApplyResult,
    NetworkTlsPolicy,
    NetworkTlsSettings,
    NetworkTlsSettingsUpdateResult,
    NetworkTunnel,
    NetworkTunnelConnector,
    NetworkTunnelDetail,
} from '@deployer/bff-contracts'
import type { IngressState } from '@deployer/fleet-contracts'

/**
 * Pure mappers from what the fleet service answers to what the Network screens render.
 *
 * Nothing here calls a service: every decision a screen would otherwise make (is this
 * lane serving, is this tunnel the stack's, can this record be edited) is made once, in
 * words, and pinned by `network-mappers.spec.ts`.
 */

// ─── Messages ─────────────────────────────────────────────────────────────

/** The reason a failed effect carries, as one line a person can read. */
export function failureReason(error: unknown): string {
    if (error instanceof Error && error.message !== '') return error.message
    if (typeof error === 'string' && error !== '') return error
    return 'The service did not answer.'
}

// ─── Lanes ────────────────────────────────────────────────────────────────

const LANE_LABEL: Record<NetworkLaneKey, string> = {
    local: 'Local',
    private: 'Private',
    public: 'Public',
}

const LANE_ORDER: readonly NetworkLaneKey[] = ['local', 'private', 'public']

/**
 * What one lane is doing.
 *
 * The lanes' `enabled` flags decide it, never `domains[lane] !== null`: a paused public lane
 * keeps its hostname, so a hostname proves the lane is configured, not that it serves. When the
 * lanes say the public lane serves but the edge block next to it is missing or says it is not
 * serving, the answer is `unverified`: a row must not claim "serving" without evidence.
 */
export function deriveLaneState(
    ingress: Pick<IngressState, 'lanes' | 'edge'>,
    lane: NetworkLaneKey
): NetworkLaneState {
    if (lane === 'local') return 'serving'
    if (lane === 'private') {
        return ingress.lanes.private.enabled ? 'serving' : 'off'
    }
    const configured = ingress.lanes.public
    if (configured === null) return 'notConfigured'
    if (configured.enabled === false) return 'paused'
    return ingress.edge.active?.serving === true ? 'serving' : 'unverified'
}

type RawDoor = IngressState['mesh']['doors'][number]

/** The doors a lane needs on the node serving the request. The public lane has none: its edge is the door. */
export function laneDoors(
    doors: readonly NetworkDoor[],
    lane: NetworkLaneKey
): NetworkDoor[] {
    if (lane === 'public') return []
    return doors.filter(
        (door) =>
            door.lane === lane || (lane === 'private' && door.lane === 'lan')
    )
}

/** Doors with the ones that share an address and port marked: the second cannot bind. */
export function markDoorConflicts(doors: readonly RawDoor[]): NetworkDoor[] {
    const counts = new Map<string, number>()
    for (const door of doors) {
        const key = `${door.bindAddress}:${String(door.port)}`
        counts.set(key, (counts.get(key) ?? 0) + 1)
    }
    return doors.map((door) => ({
        lane: door.lane,
        container: door.container,
        bindAddress: door.bindAddress,
        port: door.port,
        state: door.state,
        detail: door.detail,
        conflict:
            (counts.get(`${door.bindAddress}:${String(door.port)}`) ?? 0) > 1,
    }))
}

/** A serving lane whose door does not run: what is wrong, or null when every door runs. */
export function doorFault(
    state: NetworkLaneState,
    doors: readonly NetworkDoor[]
): string | null {
    if (state !== 'serving') return null
    const broken = doors.find((door) => door.state !== 'running')
    if (broken === undefined) return null
    const where = `${broken.bindAddress}:${String(broken.port)}`
    return broken.detail === null
        ? `The door ${where} is ${broken.state}.`
        : `The door ${where} is ${broken.state}: ${broken.detail}`
}

function toEdge(ingress: IngressState): NetworkEdge | null {
    const active = ingress.edge.active
    if (active === null) return null
    return {
        providerId: active.providerId,
        providerLabel: active.provider?.label ?? active.providerId,
        health: active.status.health,
        provisioned: active.status.provisioned,
        detail: active.status.detail,
        facts: active.status.facts.map((fact) => ({
            label: fact.label,
            value: fact.value,
        })),
    }
}

function toLane(
    ingress: IngressState,
    lane: NetworkLaneKey,
    allDoors: readonly NetworkDoor[]
): NetworkLane {
    const state = deriveLaneState(ingress, lane)
    const doors = laneDoors(allDoors, lane)
    const domain = ingress.domains[lane]
    return {
        key: lane,
        label: LANE_LABEL[lane],
        state,
        hostname: domain === null ? null : `*.${domain}`,
        consoleUrl: ingress.consoleUrls[lane],
        doors,
        doorFault: doorFault(state, doors),
        edge: lane === 'public' ? toEdge(ingress) : null,
    }
}

// ─── Exposure ─────────────────────────────────────────────────────────────

export function toExposure(ingress: IngressState): {
    rows: NetworkExposureRow[]
    summary: string
} {
    const { exposure, lanes, domains } = ingress
    const publicState = deriveLaneState(ingress, 'public')
    const neverConfigured = lanes.public === null
    const paused = lanes.public?.enabled === false
    const edgeUnreadable = !neverConfigured && ingress.edge.active === null

    const internet: NetworkExposureRow =
        publicState === 'serving'
            ? {
                  id: 'internet',
                  label: 'From the internet',
                  answer: 'yes',
                  word: 'yes',
              }
            : publicState === 'unverified'
              ? {
                    id: 'internet',
                    label: 'From the internet',
                    answer: 'notChecked',
                    word: 'not checked',
                }
              : neverConfigured
                ? {
                      id: 'internet',
                      label: 'From the internet',
                      answer: 'no',
                      word: 'no, there is no public lane',
                  }
                : {
                      id: 'internet',
                      label: 'From the internet',
                      answer: 'paused',
                      word: 'no, the public lane is paused',
                  }

    const account: NetworkExposureRow = exposure.usesProviderAccount
        ? {
              id: 'providerAccount',
              label: 'Third-party account',
              answer: 'yes',
              word:
                  ingress.edge.active?.provider?.label ??
                  ingress.edge.active?.providerId ??
                  'yes',
          }
        : edgeUnreadable
          ? {
                id: 'providerAccount',
                label: 'Third-party account',
                answer: 'notChecked',
                word: 'not checked',
            }
          : {
                id: 'providerAccount',
                label: 'Third-party account',
                answer: 'no',
                word: 'none',
            }

    const offMachine: NetworkExposureRow = {
        id: 'offMachine',
        label: 'Off this node',
        answer: exposure.reachableOffMachine ? 'yes' : 'no',
        word: exposure.reachableOffMachine ? 'yes' : 'no',
    }

    const summary =
        publicState === 'serving' && domains.public !== null
            ? `Anyone on the internet can reach routes published on the public lane at *.${domains.public}.`
            : publicState === 'unverified'
              ? 'The API reports no running edge for the public lane, so whether the internet can reach it is not checked.'
              : paused && domains.public !== null
                ? `Nothing is published to the internet while the public lane is paused. Resuming restores *.${domains.public}.`
                : 'Nothing is published to the internet.'

    return { rows: [offMachine, internet, account], summary }
}

// ─── Edge catalog ─────────────────────────────────────────────────────────

type RawEdgeProvider = IngressState['edge']['providers'][number]

export function toEdgeProvider(provider: RawEdgeProvider): NetworkEdgeProvider {
    return {
        id: provider.id,
        label: provider.label,
        kind: provider.kind,
        summary: provider.summary,
        description: provider.description,
        opensInboundPorts: provider.opensInboundPorts,
        usesProviderAccount: provider.usesProviderAccount,
        servesHttps: provider.servesHttps,
        options: provider.options.map((field) => {
            if (field.type === 'boolean') {
                return {
                    key: field.key,
                    label: field.label,
                    description: field.description,
                    type: field.type,
                    required: false,
                    defaultValue: field.defaultValue,
                    placeholder: null,
                    providerType: null,
                }
            }
            if (field.type === 'text') {
                return {
                    key: field.key,
                    label: field.label,
                    description: field.description,
                    type: field.type,
                    required: field.required,
                    defaultValue: false,
                    placeholder: field.placeholder,
                    providerType: null,
                }
            }
            return {
                key: field.key,
                label: field.label,
                description: field.description,
                type: field.type,
                required: field.required,
                defaultValue: false,
                placeholder: null,
                providerType: field.providerType,
            }
        }),
    }
}

// ─── The overview ─────────────────────────────────────────────────────────

/** The overview when the ingress could not be read: every block empty, the source named. */
export function unreadOverview(now: Date): NetworkOverview {
    return {
        lanes: [],
        settings: null,
        exposure: null,
        edgeProviders: [],
        doors: [],
        laneRecords: [],
        mesh: null,
        entryPoints: null,
        teardown: null,
        lastFailure: null,
        notChecked: ['ingress'],
        generatedAt: now.toISOString(),
    }
}

export function toNetworkOverview(
    ingress: IngressState,
    now: Date
): NetworkOverview {
    const { mesh, lanes } = ingress
    const doors = markDoorConflicts(mesh.doors)
    const peers = mesh.members.filter(
        (member) => member.state === 'active' && !member.self
    )
    const edge = ingress.edge.active
    const publicLane = lanes.public

    return {
        lanes: LANE_ORDER.map((lane) => toLane(ingress, lane, doors)),
        settings: {
            entryPort: lanes.entryPort,
            consoleVisibility: lanes.consoleVisibility,
            privateEnabled: lanes.private.enabled,
            privateDomain: lanes.private.domain,
            exposeOnLan: lanes.private.exposeOnLan,
            publicProvider: publicLane?.provider ?? null,
            publicDomain: publicLane?.domain ?? null,
            surfaces: {
                console: {
                    enabled: lanes.surfaces.console.enabled,
                    host: lanes.surfaces.console.host,
                    path: lanes.surfaces.console.path,
                },
                api: {
                    host: lanes.surfaces.api.host,
                    path: lanes.surfaces.api.path,
                },
            },
        },
        exposure: toExposure(ingress),
        edgeProviders: ingress.edge.providers.map(toEdgeProvider),
        doors,
        laneRecords: ingress.dns.map((record) => ({
            lane: record.lane,
            name: record.name,
            type: record.type,
            contents: [...record.contents],
            status: record.status,
            detail: record.detail,
        })),
        mesh: {
            available: mesh.available,
            health:
                mesh.health ?? (mesh.available ? 'notChecked' : 'unavailable'),
            cidr: mesh.cidr,
            listenPort: mesh.listenPort,
            interfaceUp: mesh.interfaceUp,
            peers: peers.length,
            directPeers: peers.filter((member) => member.link.path === 'direct')
                .length,
            lastGossipAt: mesh.lastGossipAt,
            lastError: mesh.lastError,
        },
        entryPoints: {
            joinable: ingress.entryPoints.joinable,
            points: ingress.entryPoints.points.map((point) => ({
                kind: point.kind,
                via: point.via,
                available: point.available,
                target: point.target,
                hostHeader: point.hostHeader,
                sources: point.sources,
                detail: point.detail,
                recommended: ingress.entryPoints.preferred === point.kind,
            })),
        },
        teardown:
            edge === null || publicLane === null
                ? null
                : {
                      providerLabel: edge.provider?.label ?? edge.providerId,
                      domain: publicLane.domain,
                      resources: edge.status.resources.map(
                          (resource) => resource.id
                      ),
                      dnsNames: ingress.dns
                          .filter((record) => record.lane === 'public')
                          .map((record) => record.name),
                  },
        notChecked: [],
        lastFailure: ingress.failure ?? null,
        generatedAt: now.toISOString(),
    }
}

// ─── DNS accounts, zones, records ─────────────────────────────────────────

/** The account fields this screen reads; a service row is assignable. */
export interface DnsProviderRow {
    id: string
    name: string
    providerType: string
    isActive: boolean
    features: { dnsManagement: boolean; tunnelManagement: boolean }
    state: {
        status: 'ok' | 'error' | 'unknown'
        checkedAt: string | null
        accountId: string | null
        tokenValid: boolean | null
        error: string | null
    } | null
}

/**
 * One word for an account. The service reports `ok | error | unknown`; an account that answered but whose token
 * is rejected is `degraded` (the credential exists but nothing can be written with it), not `error`.
 */
export function providerStatus(
    provider: Pick<DnsProviderRow, 'isActive' | 'state'>
): NetworkDnsProvider['status'] {
    if (!provider.isActive) return 'inactive'
    if (provider.state === null) return 'unknown'
    if (provider.state.status === 'error') return 'error'
    if (provider.state.status === 'unknown') return 'unknown'
    return provider.state.tokenValid === false ? 'degraded' : 'connected'
}

export function toNetworkDnsProvider(row: DnsProviderRow): NetworkDnsProvider {
    const tokenValid = row.state?.tokenValid ?? null
    return {
        id: row.id,
        name: row.name,
        providerType: row.providerType,
        isActive: row.isActive,
        dnsManagement: row.features.dnsManagement,
        tunnelManagement: row.features.tunnelManagement,
        status: providerStatus(row),
        accountId: row.state?.accountId ?? null,
        tokenState:
            tokenValid === null
                ? 'notChecked'
                : tokenValid
                  ? 'accepted'
                  : 'rejected',
        checkedAt: row.state?.checkedAt ?? null,
        error: row.state?.error ?? null,
        zoneBrowsable: row.providerType === 'cloudflare',
    }
}

const EDITABLE_TYPES: readonly NetworkDnsRecordType[] = [
    'A',
    'AAAA',
    'CNAME',
    'TXT',
]

/** Only the four types the writer can create or edit; the rest are read only. */
export function isEditableType(type: string): boolean {
    return EDITABLE_TYPES.some((allowed) => allowed === type)
}

export interface DnsRecordRow {
    id: string
    type: string
    name: string
    content: string
    ttl: number
    proxied?: boolean | undefined
}

export function toNetworkDnsRecord(row: DnsRecordRow): NetworkDnsRecord {
    return {
        id: row.id,
        type: row.type,
        name: row.name,
        content: row.content,
        ttl: row.ttl,
        // A TXT record carries no proxy flag; reporting one would state a second fact.
        proxied: row.type === 'TXT' ? null : (row.proxied ?? null),
        editable: isEditableType(row.type),
    }
}

// ─── Tunnels ──────────────────────────────────────────────────────────────

export interface TunnelRow {
    id: string
    name: string | null
    status: 'inactive' | 'degraded' | 'healthy' | 'down' | null
    createdAt: string | null
    connections: readonly unknown[]
}

export interface EdgeResourceRow {
    kind: string
    id: string
    accountId: string | null
}

/**
 * Is this tunnel the one the public lane's edge runs on? Matched by id, and by account when the edge
 * names one; tunnel ids are unique, so an edge that does not name its account still identifies it.
 */
export function isStackTunnel(
    resources: readonly EdgeResourceRow[],
    providerId: string,
    tunnelId: string
): boolean {
    return resources.some(
        (resource) =>
            resource.kind === 'tunnel' &&
            resource.id === tunnelId &&
            (resource.accountId === null || resource.accountId === providerId)
    )
}

export function toNetworkTunnel(
    row: TunnelRow,
    usedByStack: boolean
): NetworkTunnel {
    return {
        id: row.id,
        name: row.name,
        status: row.status ?? 'unknown',
        connections: row.connections.length,
        createdAt: row.createdAt,
        usedByStack,
    }
}

export interface TunnelDetailRow {
    tunnel: (TunnelRow & { tunType?: string | null }) | null
    routes: readonly {
        hostname?: string | null | undefined
        path?: string | null | undefined
        service: string
    }[]
    routesError: string | null
    health: {
        status: 'inactive' | 'degraded' | 'healthy' | 'down' | 'unknown'
        checkedAt: string
        connections: number
        error: string | null
    }
    traffic: { available: boolean; detail: string }
    notChecked: readonly ('routes' | 'connections' | 'traffic')[]
    error?: string | null | undefined
}

export function toNetworkTunnelDetail(
    row: TunnelDetailRow,
    now: Date = new Date()
): NetworkTunnelDetail {
    const tunnel: NetworkTunnelDetail['tunnel'] =
        row.tunnel === null
            ? null
            : {
                  id: row.tunnel.id,
                  name: row.tunnel.name,
                  status: row.tunnel.status ?? 'unknown',
                  connections: row.tunnel.connections.length,
                  createdAt: row.tunnel.createdAt,
              }
    return {
        tunnel,
        connectors: (row.tunnel?.connections ?? []).map((entry) => {
            const c = entry as Partial<NetworkTunnelConnector>
            return {
                id: c.id ?? null,
                clientId: c.clientId ?? null,
                coloName: c.coloName ?? null,
                clientVersion: c.clientVersion ?? null,
                isPendingReconnect: c.isPendingReconnect ?? null,
                openedAt: c.openedAt ?? null,
                originIp: c.originIp ?? null,
            }
        }),
        routes: row.routes.map((route) => ({
            hostname: route.hostname ?? null,
            path: route.path ?? null,
            service: route.service,
        })),
        routesError: row.routesError,
        health: {
            status: row.health.status,
            checkedAt: row.health.checkedAt,
            connections: row.health.connections,
            error: row.health.error,
        },
        traffic: {
            available: row.traffic.available,
            detail: row.traffic.detail,
        },
        notChecked: [...row.notChecked],
        error: row.error ?? null,
        generatedAt: now.toISOString(),
    }
}

export function toNetworkDockerNetwork(row: {
    id: string
    name: string
    driver: string
    scope: string
    internal: boolean
    attachable: boolean
    subnet?: string | null | undefined
    gateway?: string | null | undefined
    containerIds?: readonly string[] | undefined
    createdAt: string
}): NetworkDockerNetwork {
    return {
        id: row.id,
        name: row.name,
        driver: row.driver,
        scope: row.scope,
        internal: row.internal,
        attachable: row.attachable,
        subnet: row.subnet ?? null,
        gateway: row.gateway ?? null,
        containerIds: [...(row.containerIds ?? [])],
        createdAt: row.createdAt,
    }
}

/** Which accounts can run tunnels, and why each of the others cannot. */
export function classifyTunnelAccounts(rows: readonly DnsProviderRow[]): {
    eligible: DnsProviderRow[]
    excluded: { providerId: string; providerName: string; reason: string }[]
} {
    const eligible: DnsProviderRow[] = []
    const excluded: {
        providerId: string
        providerName: string
        reason: string
    }[] = []
    for (const row of rows) {
        const reason = !row.isActive
            ? 'The account is switched off.'
            : row.providerType !== 'cloudflare'
              ? 'Only Cloudflare accounts can run tunnels.'
              : !row.features.tunnelManagement
                ? 'Tunnel management is off for this account.'
                : null
        if (reason === null) {
            eligible.push(row)
        } else {
            excluded.push({
                providerId: row.id,
                providerName: row.name,
                reason,
            })
        }
    }
    return { eligible, excluded }
}

// ─── Checks ───────────────────────────────────────────────────────────────

export function notCheckedLane(
    lane: NetworkLaneKey,
    url: string | null,
    detail: string,
    now: Date
): NetworkLaneCheck {
    return {
        lane,
        url,
        outcome: 'notChecked',
        statusCode: null,
        latencyMs: null,
        resolvedIp: null,
        detail,
        checkedAt: now.toISOString(),
    }
}

export function toLaneCheck(
    lane: NetworkLaneKey,
    url: string,
    result: {
        reachable: boolean
        latencyMs: number
        statusCode?: number | undefined
        resolvedIp?: string | undefined
        error?: string | undefined
    },
    now: Date
): NetworkLaneCheck {
    return {
        lane,
        url,
        outcome: result.reachable ? 'reachable' : 'unreachable',
        statusCode: result.statusCode ?? null,
        latencyMs: result.latencyMs,
        resolvedIp: result.resolvedIp ?? null,
        detail: result.error ?? null,
        checkedAt: now.toISOString(),
    }
}

// ─── Certificates ─────────────────────────────────────────────────────────

/** The fleet row fields this screen reads; the contract's row is assignable. */
export interface CertificateRow {
    id: string
    projectDomainId: string
    host: string
    status: NetworkCertificate['status']
    issuer: string | null
    subject: string | null
    notBefore: string | null
    notAfter: string | null
    lastError: string | null
    lastCheckedAt: string
}

export function toNetworkCertificate(row: CertificateRow): NetworkCertificate {
    return {
        id: row.id,
        projectDomainId: row.projectDomainId,
        host: row.host,
        status: row.status,
        issuer: row.issuer,
        subject: row.subject,
        notBefore: row.notBefore,
        notAfter: row.notAfter,
        lastError: row.lastError,
        lastCheckedAt: row.lastCheckedAt,
    }
}

// ─── Managed certificates and TLS policy ──────────────────────────────────

export interface TlsCertificateRow {
    id: string
    host: string
    domains: readonly string[]
    version: number
    source: NetworkTlsCertificate['source']
    status: NetworkTlsCertificate['status']
    fingerprintSha256: string
    serialNumber: string
    issuer: string | null
    subject: string | null
    notBefore: string
    notAfter: string
    supersedesId: string | null
    revokedAt: string | null
    revokedReason: string | null
    createdAt: string
}

export function toNetworkTlsCertificate(
    row: TlsCertificateRow
): NetworkTlsCertificate {
    return {
        id: row.id,
        host: row.host,
        domains: [...row.domains],
        version: row.version,
        source: row.source,
        status: row.status,
        fingerprintSha256: row.fingerprintSha256,
        serialNumber: row.serialNumber,
        issuer: row.issuer,
        subject: row.subject,
        notBefore: row.notBefore,
        notAfter: row.notAfter,
        supersedesId: row.supersedesId,
        revokedAt: row.revokedAt,
        revokedReason: row.revokedReason,
        createdAt: row.createdAt,
    }
}

export interface TlsCertificateAssignmentRow {
    id: string
    hostname: string
    projectDomainId: string | null
    certificateId: string
    version: number
    assignedBy: string | null
    assignedAt: string
}

export function toNetworkTlsCertificateAssignment(
    row: TlsCertificateAssignmentRow
): NetworkTlsCertificateAssignment {
    return {
        id: row.id,
        hostname: row.hostname,
        projectDomainId: row.projectDomainId,
        certificateId: row.certificateId,
        version: row.version,
        assignedBy: row.assignedBy,
        assignedAt: row.assignedAt,
    }
}

export function toNetworkTlsLaneApplyResult(
    row: NetworkTlsLaneApplyResult
): NetworkTlsLaneApplyResult {
    return {
        written: row.written,
        certificateCount: row.certificateCount,
        detail: row.detail,
    }
}

export function toNetworkTlsPolicy(policy: NetworkTlsPolicy): NetworkTlsPolicy {
    return {
        minVersion: policy.minVersion,
        cipherSuites: [...policy.cipherSuites],
        hsts: {
            enabled: policy.hsts.enabled,
            maxAgeSeconds: policy.hsts.maxAgeSeconds,
            includeSubdomains: policy.hsts.includeSubdomains,
            preload: policy.hsts.preload,
        },
        httpsRedirect: policy.httpsRedirect,
    }
}

export function toNetworkAcmeSettings(
    acme: NetworkAcmeSettings
): NetworkAcmeSettings {
    return {
        email: acme.email,
        ca: acme.ca,
        caDirectoryUrl: acme.caDirectoryUrl,
        challenge: acme.challenge,
        dnsProviderId: acme.dnsProviderId,
        autoRenewEnabled: acme.autoRenewEnabled,
        renewBeforeDays: acme.renewBeforeDays,
    }
}

export function toNetworkTlsSettings(
    row: NetworkTlsSettings
): NetworkTlsSettings {
    return {
        policy: toNetworkTlsPolicy(row.policy),
        acme: toNetworkAcmeSettings(row.acme),
        rowVersion: row.rowVersion,
        updatedAt: row.updatedAt,
        updatedBy: row.updatedBy,
        acmeAccountUrl: row.acmeAccountUrl,
    }
}

export interface CertificateReachabilityCheckRow {
    host: string
    wildcard: boolean
    checkedAt: string
    ready: boolean
    checks: readonly {
        key: NetworkCertificateReachabilityCheck['checks'][number]['key']
        status: NetworkCertificateReachabilityCheck['checks'][number]['status']
        detail: string
        dependency: string | null
    }[]
}

export function toNetworkCertificateReachabilityCheck(
    row: CertificateReachabilityCheckRow
): NetworkCertificateReachabilityCheck {
    return {
        host: row.host,
        wildcard: row.wildcard,
        checkedAt: row.checkedAt,
        ready: row.ready,
        checks: row.checks.map((check) => ({
            key: check.key,
            status: check.status,
            detail: check.detail,
            dependency: check.dependency,
        })),
    }
}

export interface CertificateRenewalAttemptRow {
    id: string
    host: string
    domains: readonly string[]
    trigger: NetworkCertificateRenewalAttempt['trigger']
    challenge: NetworkCertificateRenewalAttempt['challenge']
    ca: string
    status: NetworkCertificateRenewalAttempt['status']
    failureCode: string | null
    detail: string | null
    checklist: CertificateReachabilityCheckRow | null
    certificateId: string | null
    startedAt: string
    finishedAt: string | null
}

export function toNetworkCertificateRenewalAttempt(
    row: CertificateRenewalAttemptRow
): NetworkCertificateRenewalAttempt {
    return {
        id: row.id,
        host: row.host,
        domains: [...row.domains],
        trigger: row.trigger,
        challenge: row.challenge,
        ca: row.ca,
        status: row.status,
        failureCode: row.failureCode,
        detail: row.detail,
        checklist:
            row.checklist === null
                ? null
                : toNetworkCertificateReachabilityCheck(row.checklist),
        certificateId: row.certificateId,
        startedAt: row.startedAt,
        finishedAt: row.finishedAt,
    }
}

export function toNetworkTlsCertificateUploadResult(row: {
    certificate: TlsCertificateRow
    assignment: TlsCertificateAssignmentRow | null
    applied: NetworkTlsLaneApplyResult
}): NetworkTlsCertificateUploadResult {
    return {
        certificate: toNetworkTlsCertificate(row.certificate),
        assignment:
            row.assignment === null
                ? null
                : toNetworkTlsCertificateAssignment(row.assignment),
        applied: toNetworkTlsLaneApplyResult(row.applied),
    }
}

export function toNetworkTlsCertificateAssignResult(row: {
    assignment: TlsCertificateAssignmentRow
    applied: NetworkTlsLaneApplyResult
}): NetworkTlsCertificateAssignResult {
    return {
        assignment: toNetworkTlsCertificateAssignment(row.assignment),
        applied: toNetworkTlsLaneApplyResult(row.applied),
    }
}

export function toNetworkTlsCertificateRevokeResult(row: {
    certificate: TlsCertificateRow
    removedAssignments: number
    applied: NetworkTlsLaneApplyResult
}): NetworkTlsCertificateRevokeResult {
    return {
        certificate: toNetworkTlsCertificate(row.certificate),
        removedAssignments: row.removedAssignments,
        applied: toNetworkTlsLaneApplyResult(row.applied),
    }
}

export function toNetworkTlsSettingsUpdateResult(row: {
    settings: NetworkTlsSettings
    applied: NetworkTlsLaneApplyResult
}): NetworkTlsSettingsUpdateResult {
    return {
        settings: toNetworkTlsSettings(row.settings),
        applied: toNetworkTlsLaneApplyResult(row.applied),
    }
}

export function toNetworkIssueCertificateOutput(row: {
    attempt: CertificateRenewalAttemptRow
    certificate: TlsCertificateRow | null
}): NetworkIssueCertificateOutput {
    return {
        attempt: toNetworkCertificateRenewalAttempt(row.attempt),
        certificate:
            row.certificate === null
                ? null
                : toNetworkTlsCertificate(row.certificate),
    }
}
