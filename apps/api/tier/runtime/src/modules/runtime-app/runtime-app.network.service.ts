import { randomBytes } from 'node:crypto'

import { Context, Effect } from 'effect'

import type { WorkloadAssertionClaims } from '@deployer/runtime-app-contracts'
import type {
    RuntimeAppHostnameAdd,
    RuntimeAppHostnameAddInput,
    RuntimeAppHostnameRemove,
    RuntimeAppHostnameRequest,
    RuntimeAppHostnameRequestStatus,
    RuntimeAppHostnameVerify,
    RuntimeAppUrls,
    RuntimeAppUrl,
    RuntimeAppUrlSource,
    RuntimeAppUrlTls,
} from '@deployer/runtime-app-contracts/modules/network/index'
import type { RuntimeAppHostnameRow } from '@deployer/schema/global/runtime/runtime-app-h04-edge'

import {
    RuntimeAppG03ConflictError,
    RuntimeAppG03InvalidArgumentError,
    RuntimeAppG03NotFoundError,
    RuntimeAppG03PreconditionError,
    RuntimeAppG03QuotaExceededError,
    RuntimeAppG03UnavailableError,
    type RuntimeAppG03ServiceError,
} from './runtime-app.g03.errors'
import {
    HOSTNAME_ROUTE_DEPENDENCY,
    HOSTNAME_ROUTE_MANUAL_PATH,
    HOSTNAME_ROUTE_REFUSAL_CODE,
    HostnameDnsLookupError,
    HostnameDnsResolver,
    RuntimeAppHostnameRoutePort,
    type HostnameRouteRefusal,
    type RuntimeAppHostnameRouteRequirements,
} from './runtime-app.network.hostname-port'
import {
    RuntimeAppNetworkRepository,
    type NetworkSourceAvailability,
    type RuntimeAppHostnamePatch,
    type RuntimeAppNetworkRepositoryShape,
    type WorkloadDomainMappingSourceRow,
    type WorkloadLanePublicationSourceRow,
    type WorkloadTlsAssignmentSourceRow,
    type WorkloadUrlsSource,
} from './runtime-app.network.repository'
import {
    RUNTIME_APP_HOSTNAME_CREATE_RATE_WINDOW_MS,
    certificateSanList,
    composeUrl,
    deriveTlsStatus,
    mapHostnameRequestVerificationStatus,
    mapVerificationStatus,
    mappingHostOf,
    matchTxtToken,
    normalizeHostname,
    normalizePathPrefix,
    normalizeScheme,
    parseRouteMatcher,
    readHostnameLimits,
    sanitizeDnsErrorReason,
    verificationRecordNameFor,
    type HostnameLimits,
    type RuntimeAppHostnameVerificationStatus,
} from './runtime-app.network.rules'

export type RuntimeAppNetworkServiceOptions = {
    readonly now?: () => Date
    readonly limits?: Partial<HostnameLimits>
    readonly env?: Record<string, string | undefined>
}

export type RuntimeAppNetworkServiceRequirements =
    | RuntimeAppNetworkRepository
    | HostnameDnsResolver
    | RuntimeAppHostnameRoutePort
    | RuntimeAppHostnameRouteRequirements

export type RuntimeAppNetworkServiceShape = {
    readonly listUrls: (
        claims: WorkloadAssertionClaims
    ) => Effect.Effect<
        RuntimeAppUrls,
        RuntimeAppG03ServiceError,
        RuntimeAppNetworkRepository
    >
    readonly addHostname: (
        claims: WorkloadAssertionClaims,
        input: RuntimeAppHostnameAddInput
    ) => Effect.Effect<
        RuntimeAppHostnameAdd,
        RuntimeAppG03ServiceError,
        RuntimeAppNetworkRepository
    >
    readonly verifyHostname: (
        claims: WorkloadAssertionClaims,
        requestId: string
    ) => Effect.Effect<
        RuntimeAppHostnameVerify,
        RuntimeAppG03ServiceError,
        RuntimeAppNetworkServiceRequirements
    >
    readonly removeHostname: (
        claims: WorkloadAssertionClaims,
        requestId: string
    ) => Effect.Effect<
        RuntimeAppHostnameRemove,
        RuntimeAppG03ServiceError,
        RuntimeAppNetworkServiceRequirements
    >
}

type RouteRefusalMetadata = {
    readonly message?: string
}

function attemptStore<T>(
    fn: () => Promise<T>
): Effect.Effect<T, RuntimeAppG03UnavailableError> {
    return Effect.tryPromise({
        try: async (signal) => {
            signal.throwIfAborted()
            const result = await fn()
            signal.throwIfAborted()
            return result
        },
        catch: (cause) =>
            cause instanceof RuntimeAppG03UnavailableError
                ? cause
                : new RuntimeAppG03UnavailableError(
                      'runtime_store_unavailable',
                      'Runtime app network store is unavailable',
                      { dependency: 'platform-database' }
                  ),
    })
}

function recordAudit(
    repository: RuntimeAppNetworkRepositoryShape,
    claims: WorkloadAssertionClaims,
    action: string,
    resourceType: string,
    resourceId: string | null,
    outcome: 'allowed' | 'denied' | 'failed',
    reason?: string | null,
    metadata?: Record<string, unknown> | null
): Effect.Effect<void> {
    return Effect.tryPromise({
        try: async (signal) => {
            signal.throwIfAborted()
            await repository.recordAudit(
                claims,
                action,
                resourceType,
                resourceId,
                outcome,
                reason ?? null,
                metadata ?? null
            )
            signal.throwIfAborted()
        },
        catch: (cause) => cause,
    }).pipe(Effect.catch(() => Effect.void))
}

function iso(value: Date | null | undefined): string | null {
    return value instanceof Date ? value.toISOString() : null
}

function routeRefusalMessage(
    row: RuntimeAppHostnameRow,
    refusal: Pick<HostnameRouteRefusal, 'code' | 'dependency' | 'manualPath'>
): string {
    const stored = (row.metadata as Record<string, unknown> | null)?.[
        'routeRefusalMessage'
    ]
    if (typeof stored === 'string' && stored.trim() !== '') {
        return stored
    }
    return refusal.code === HOSTNAME_ROUTE_REFUSAL_CODE
        ? 'No hostname route provider is configured; apply the route manually'
        : `Hostname route provider refused the request (${refusal.code})`
}

export function hostnameRequestView(
    row: RuntimeAppHostnameRow
): RuntimeAppHostnameRequest {
    const refusal =
        row.routeRefusalCode !== null
            ? {
                  code: row.routeRefusalCode,
                  dependency: row.routeDependency ?? HOSTNAME_ROUTE_DEPENDENCY,
                  manualPath: row.routeManualPath ?? HOSTNAME_ROUTE_MANUAL_PATH,
                  message: routeRefusalMessage(row, {
                      code: row.routeRefusalCode,
                      dependency:
                          row.routeDependency ?? HOSTNAME_ROUTE_DEPENDENCY,
                      manualPath:
                          row.routeManualPath ?? HOSTNAME_ROUTE_MANUAL_PATH,
                  }),
              }
            : null
    return {
        id: row.id,
        host: row.host,
        pathPrefix: row.pathPrefix,
        scheme: row.scheme,
        status: row.status as RuntimeAppHostnameRequestStatus,
        verification: {
            method: row.verificationMethod,
            recordName: row.verificationRecordName,
            recordValue: row.verificationToken,
            verifiedAt: iso(row.verifiedAt),
            lastCheckedAt: iso(row.lastCheckedAt),
        },
        routing: {
            status: row.routeStatus,
            provider: row.routeProvider,
            ref: row.routeRef,
            refusal,
        },
        createdAt: row.createdAt.toISOString(),
        updatedAt: row.updatedAt.toISOString(),
    }
}

function verificationView(input: {
    readonly status: RuntimeAppHostnameVerificationStatus
    readonly method: string | null
    readonly checkedAt: Date | null
    readonly verifiedAt: Date | null
    readonly reason: string | null
}): RuntimeAppUrl['verification'] {
    return {
        status: input.status,
        method: input.method,
        checkedAt: iso(input.checkedAt),
        verifiedAt: iso(input.verifiedAt),
        reason: input.reason,
    }
}

function mapDomainVerification(
    row: WorkloadDomainMappingSourceRow
): RuntimeAppUrl['verification'] {
    const status = mapVerificationStatus(row.verificationStatus)
    return verificationView({
        status,
        method: row.verificationMethod,
        checkedAt: row.lastVerificationAttempt,
        verifiedAt: row.verifiedAt,
        reason:
            status === 'verified'
                ? null
                : status === 'unverified'
                  ? 'domain_verification_failed'
                  : status === 'pending'
                    ? 'domain_verification_pending'
                    : 'domain_verification_unknown',
    })
}

function mapRequestVerification(
    row: RuntimeAppHostnameRow
): RuntimeAppUrl['verification'] {
    const status = mapHostnameRequestVerificationStatus(row.status)
    return verificationView({
        status,
        method: row.verificationMethod,
        checkedAt: row.lastCheckedAt,
        verifiedAt: row.verifiedAt,
        reason:
            row.status === 'refused'
                ? (row.refusalCode ?? 'hostname_refused')
                : (row.lastError ??
                  (row.status === 'failed' ? 'verification_failed' : null)),
    })
}

const HOST_PATTERN = /Host\(\s*`([^`]+)`\s*\)/g

function recordOf(value: unknown): Record<string, unknown> | null {
    return typeof value === 'object' && value !== null
        ? (value as Record<string, unknown>)
        : null
}

function lanesByHostOf(
    publications: readonly WorkloadLanePublicationSourceRow[]
): Map<string, string[]> {
    const lanes = new Map<string, Set<string>>()
    for (const publication of publications) {
        const routers = recordOf(
            recordOf(recordOf(publication.document)?.['http'])?.['routers']
        )
        if (routers === null) continue
        for (const router of Object.values(routers)) {
            const rule = recordOf(router)?.['rule']
            if (typeof rule !== 'string') continue
            HOST_PATTERN.lastIndex = 0
            let match: RegExpExecArray | null
            while ((match = HOST_PATTERN.exec(rule)) !== null) {
                const host = match[1]?.trim().toLowerCase()
                if (host === undefined || host === '') continue
                const existing = lanes.get(host) ?? new Set<string>()
                existing.add(publication.lane)
                lanes.set(host, existing)
            }
        }
    }
    const result = new Map<string, string[]>()
    for (const [host, set] of lanes) {
        result.set(
            host,
            [...set].sort((left, right) => left.localeCompare(right))
        )
    }
    return result
}

function laneForHost(
    lanesByHost: ReadonlyMap<string, readonly string[]>,
    host: string,
    visibility: RuntimeAppUrl['visibility']
): string | null {
    const lanes = lanesByHost.get(host.toLowerCase())
    if (lanes !== undefined && lanes.length > 0) {
        if (visibility !== 'unknown' && lanes.includes(visibility)) {
            return visibility
        }
        return lanes[0] ?? null
    }
    return visibility === 'public' || visibility === 'private'
        ? visibility
        : null
}

function visibilityOf(value: unknown): RuntimeAppUrl['visibility'] {
    return value === 'public' || value === 'private' ? value : 'unknown'
}

function tlsOf(input: {
    readonly host: string
    readonly scheme: 'https' | 'http'
    readonly routeTls: string | null
    readonly mappingSslEnabled: boolean | null
    readonly mappingSslProvider: string | null
    readonly assignment: WorkloadTlsAssignmentSourceRow | undefined
    readonly domainCertificate:
        WorkloadUrlsSource['domainCertificates'][number] | undefined
    readonly now: Date
}): RuntimeAppUrlTls {
    const host = input.host.toLowerCase()
    const baseSans = certificateSanList([], host)
    if (input.routeTls === 'none' || input.mappingSslEnabled === false) {
        return {
            enabled: false,
            status: 'missing',
            provider:
                input.routeTls === 'none'
                    ? 'none'
                    : (input.mappingSslProvider ?? null),
            issuer: null,
            sans: baseSans,
            notBefore: null,
            notAfter: null,
            lastCheckedAt: null,
            source: input.routeTls === 'none' ? 'route' : 'none',
            reason: 'tls_disabled',
        }
    }
    if (input.assignment !== undefined) {
        const derived = deriveTlsStatus({
            status: input.assignment.status,
            notBefore: input.assignment.notBefore,
            notAfter: input.assignment.notAfter,
            now: input.now,
        })
        return {
            enabled: true,
            status: derived.status,
            provider: input.assignment.source,
            issuer: input.assignment.issuer,
            sans: certificateSanList(input.assignment.domains, host),
            notBefore: iso(input.assignment.notBefore),
            notAfter: iso(input.assignment.notAfter),
            lastCheckedAt: iso(input.assignment.assignedAt),
            source: 'assignment',
            reason: derived.reason,
        }
    }
    if (input.domainCertificate !== undefined) {
        const cert = input.domainCertificate
        const derived = deriveTlsStatus({
            status: cert.status,
            notBefore: cert.notBefore,
            notAfter: cert.notAfter,
            now: input.now,
        })
        return {
            enabled: true,
            status: derived.status,
            provider: input.mappingSslProvider ?? 'domain_probe',
            issuer: cert.issuer,
            sans: certificateSanList([], cert.host || host),
            notBefore: iso(cert.notBefore),
            notAfter: iso(cert.notAfter),
            lastCheckedAt: iso(cert.lastCheckedAt),
            source: 'domain_probe',
            reason:
                derived.status === 'missing'
                    ? (cert.lastError ?? derived.reason)
                    : derived.reason,
        }
    }
    if (input.routeTls === 'acme' || input.routeTls === 'edge') {
        return {
            enabled: true,
            status: 'pending',
            provider: input.routeTls,
            issuer: null,
            sans: baseSans,
            notBefore: null,
            notAfter: null,
            lastCheckedAt: null,
            source: 'route',
            reason: 'certificate_pending',
        }
    }
    if (input.mappingSslEnabled === true) {
        return {
            enabled: true,
            status: 'unknown',
            provider: input.mappingSslProvider ?? null,
            issuer: null,
            sans: baseSans,
            notBefore: null,
            notAfter: null,
            lastCheckedAt: null,
            source: 'none',
            reason: 'certificate_metadata_unavailable',
        }
    }
    if (input.scheme === 'https') {
        return {
            enabled: true,
            status: 'unknown',
            provider: null,
            issuer: null,
            sans: baseSans,
            notBefore: null,
            notAfter: null,
            lastCheckedAt: null,
            source: input.routeTls !== null ? 'route' : 'none',
            reason: 'certificate_metadata_unavailable',
        }
    }
    return {
        enabled: false,
        status: 'missing',
        provider: null,
        issuer: null,
        sans: baseSans,
        notBefore: null,
        notAfter: null,
        lastCheckedAt: null,
        source: 'none',
        reason: 'tls_disabled',
    }
}

function sourceStatusOf(
    source: RuntimeAppUrlSource['source'],
    availability: NetworkSourceAvailability,
    sourceErrors: Readonly<Record<string, string>>
): RuntimeAppUrlSource {
    const errorReason = sourceErrors[source]
    if (errorReason !== undefined || availability === 'unavailable') {
        return {
            source,
            status: 'unavailable',
            dependency: 'platform-database',
            manualPath:
                'Verify the platform database connection and retry the request',
            reason:
                errorReason ??
                sourceErrors['runtime_store_unavailable'] ??
                'source_unavailable',
        }
    }
    return {
        source,
        status: availability,
        dependency: null,
        manualPath: null,
        reason: null,
    }
}

function urlStatusForHostnameRequest(
    row: RuntimeAppHostnameRow
): RuntimeAppUrl['status'] {
    if (
        row.routeStatus === 'routed' &&
        (row.status === 'verified' || row.status === 'verified_unrouted')
    ) {
        return 'active'
    }
    switch (row.status) {
        case 'verified':
        case 'verified_unrouted':
        case 'pending_verification':
            return 'pending'
        case 'failed':
        case 'refused':
            return 'disabled'
        default:
            return 'unknown'
    }
}

/**
 * Runtime-app network service (H04 F2): derives the own-URL/TLS/route read
 * model and manages workload-owned hostname verification requests.
 */
export class RuntimeAppNetworkService extends Context.Service<
    RuntimeAppNetworkService,
    RuntimeAppNetworkServiceShape
>()('runtime/RuntimeAppNetworkService') {
    static readonly live = class RuntimeAppNetworkServiceImpl implements RuntimeAppNetworkServiceShape {
        private readonly now: () => Date
        private readonly limits: HostnameLimits

        constructor(options: RuntimeAppNetworkServiceOptions = {}) {
            this.now = options.now ?? (() => new Date())
            this.limits = readHostnameLimits(
                options.env ?? process.env,
                options.limits
            )
        }

        listUrls(
            claims: WorkloadAssertionClaims
        ): Effect.Effect<
            RuntimeAppUrls,
            RuntimeAppG03ServiceError,
            RuntimeAppNetworkRepository
        > {
            const now = this.now()
            return Effect.gen(function* () {
                const repository = yield* RuntimeAppNetworkRepository
                const source = yield* attemptStore(() =>
                    repository.workloadUrlsSource(claims)
                )
                const urls: RuntimeAppUrl[] = []
                const representedKeys = new Set<string>()
                const tlsAssignmentsByHost = new Map<
                    string,
                    WorkloadTlsAssignmentSourceRow
                >()
                for (const assignment of source.tlsAssignments) {
                    const host = assignment.hostname.trim().toLowerCase()
                    if (!tlsAssignmentsByHost.has(host)) {
                        tlsAssignmentsByHost.set(host, assignment)
                    }
                }
                const domainCertificatesByHost = new Map<
                    string,
                    WorkloadUrlsSource['domainCertificates'][number]
                >()
                for (const certificate of source.domainCertificates) {
                    const host = certificate.host.trim().toLowerCase()
                    const existing = domainCertificatesByHost.get(host)
                    if (
                        existing === undefined ||
                        certificate.lastCheckedAt.getTime() >
                            existing.lastCheckedAt.getTime()
                    ) {
                        domainCertificatesByHost.set(host, certificate)
                    }
                }
                const lanesByHost = lanesByHostOf(source.lanePublications)
                const domainMappingByHost = new Map<
                    string,
                    WorkloadDomainMappingSourceRow
                >()
                const domainMappingByHostPath = new Map<
                    string,
                    WorkloadDomainMappingSourceRow
                >()
                const mappingVerificationByHost = new Map<
                    string,
                    RuntimeAppUrl['verification']
                >()
                const mappingUrlByHost = new Map<string, RuntimeAppUrl>()
                for (const mapping of source.domainMappings) {
                    const hostResult = normalizeHostname(
                        mappingHostOf(mapping.domain, mapping.subdomain)
                    )
                    if (!hostResult.ok) continue
                    const pathResult = normalizePathPrefix(
                        mapping.basePath ?? '/'
                    )
                    const path = pathResult.ok ? pathResult.value : '/'
                    const host = hostResult.value
                    const scheme = mapping.sslEnabled ? 'https' : 'http'
                    const status = mapVerificationStatus(
                        mapping.verificationStatus
                    )
                    const verification = mapDomainVerification(mapping)
                    const tls = tlsOf({
                        host,
                        scheme,
                        routeTls: null,
                        mappingSslEnabled: mapping.sslEnabled,
                        mappingSslProvider: mapping.sslProvider,
                        assignment: tlsAssignmentsByHost.get(host),
                        domainCertificate: domainCertificatesByHost.get(host),
                        now,
                    })
                    const url: RuntimeAppUrl = {
                        id: `service_domain_mapping:${mapping.mappingId}:${host}:${path}`,
                        scheme,
                        host,
                        path,
                        url: composeUrl({ scheme, host, pathPrefix: path }),
                        targetPort: null,
                        visibility: 'unknown',
                        lane: laneForHost(lanesByHost, host, 'unknown'),
                        source: 'service_domain_mapping',
                        status: status === 'verified' ? 'active' : 'pending',
                        verification,
                        ownership: {
                            routeId: null,
                            projectDomainId: mapping.domainId,
                            mappingId: mapping.mappingId,
                            hostnameRequestId: null,
                        },
                        tls,
                    }
                    urls.push(url)
                    representedKeys.add(`${host}|${path}`)
                    if (!domainMappingByHost.has(host)) {
                        domainMappingByHost.set(host, mapping)
                        mappingVerificationByHost.set(host, verification)
                        mappingUrlByHost.set(host, url)
                    }
                    const hostPathKey = `${host}|${path}`
                    if (!domainMappingByHostPath.has(hostPathKey)) {
                        domainMappingByHostPath.set(hostPathKey, mapping)
                    }
                }
                const requestByHostPath = new Map<
                    string,
                    RuntimeAppHostnameRow
                >()
                const requestByHost = new Map<string, RuntimeAppHostnameRow>()
                for (const request of source.hostnames) {
                    const host = request.host.trim().toLowerCase()
                    const path = request.pathPrefix.startsWith('/')
                        ? request.pathPrefix
                        : '/'
                    const key = `${host}|${path}`
                    if (!requestByHostPath.has(key)) {
                        requestByHostPath.set(key, request)
                    }
                    if (!requestByHost.has(host)) {
                        requestByHost.set(host, request)
                    }
                }
                const routeVerification = (
                    host: string,
                    path: string,
                    exactPath: string
                ): RuntimeAppUrl['verification'] => {
                    const mapping =
                        domainMappingByHostPath.get(`${host}|${exactPath}`) ??
                        domainMappingByHost.get(host)
                    if (mapping !== undefined) {
                        return mapDomainVerification(mapping)
                    }
                    const request =
                        requestByHostPath.get(`${host}|${path}`) ??
                        requestByHost.get(host)
                    if (request !== undefined) {
                        return mapRequestVerification(request)
                    }
                    return verificationView({
                        status: 'unknown',
                        method: null,
                        checkedAt: null,
                        verifiedAt: null,
                        reason: 'route_verification_unknown',
                    })
                }
                for (const route of source.routes) {
                    const matcher = parseRouteMatcher(route.matcher)
                    const visibility = visibilityOf(route.visibility)
                    if (route.externalUrl !== null) {
                        let parsed: URL
                        try {
                            parsed = new URL(route.externalUrl)
                        } catch {
                            continue
                        }
                        const scheme: 'https' | 'http' =
                            parsed.protocol === 'https:' ? 'https' : 'http'
                        const host = parsed.hostname.toLowerCase()
                        if (host === '') continue
                        const path = parsed.pathname || '/'
                        const url: RuntimeAppUrl = {
                            id: `external_url:${route.id}`,
                            scheme,
                            host,
                            path,
                            url: `${parsed.origin}${path}`,
                            targetPort: null,
                            visibility,
                            lane: laneForHost(lanesByHost, host, visibility),
                            source: 'external_url',
                            status: route.enabled ? 'active' : 'disabled',
                            verification: verificationView({
                                status: 'unknown',
                                method: null,
                                checkedAt: null,
                                verifiedAt: null,
                                reason: 'external_url',
                            }),
                            ownership: {
                                routeId: route.id,
                                projectDomainId: null,
                                mappingId: null,
                                hostnameRequestId: null,
                            },
                            tls: tlsOf({
                                host,
                                scheme,
                                routeTls: route.tls,
                                mappingSslEnabled: null,
                                mappingSslProvider: null,
                                assignment: tlsAssignmentsByHost.get(host),
                                domainCertificate:
                                    domainCertificatesByHost.get(host),
                                now,
                            }),
                        }
                        urls.push(url)
                        representedKeys.add(`${host}|${path}`)
                        continue
                    }
                    if (matcher.hosts.length === 0) continue
                    const scheme: 'https' | 'http' =
                        route.protocol === 'https' || route.tls !== 'none'
                            ? 'https'
                            : 'http'
                    for (const host of matcher.hosts) {
                        const path = matcher.pathPrefix
                        const url: RuntimeAppUrl = {
                            id: `ingress_route:${route.id}:${host}:${path}`,
                            scheme,
                            host,
                            path,
                            url: composeUrl({ scheme, host, pathPrefix: path }),
                            targetPort: route.port,
                            visibility,
                            lane: laneForHost(lanesByHost, host, visibility),
                            source: 'ingress_route',
                            status: route.enabled ? 'active' : 'disabled',
                            verification: routeVerification(host, path, path),
                            ownership: {
                                routeId: route.id,
                                projectDomainId: null,
                                mappingId: null,
                                hostnameRequestId: null,
                            },
                            tls: tlsOf({
                                host,
                                scheme,
                                routeTls: route.tls,
                                mappingSslEnabled: null,
                                mappingSslProvider: null,
                                assignment: tlsAssignmentsByHost.get(host),
                                domainCertificate:
                                    domainCertificatesByHost.get(host),
                                now,
                            }),
                        }
                        urls.push(url)
                        representedKeys.add(`${host}|${path}`)
                    }
                }
                for (const request of source.hostnames) {
                    const hostResult = normalizeHostname(request.host)
                    if (!hostResult.ok) continue
                    const pathResult = normalizePathPrefix(request.pathPrefix)
                    if (!pathResult.ok) continue
                    const host = hostResult.value
                    const path = pathResult.value
                    if (representedKeys.has(`${host}|${path}`)) continue
                    const scheme = request.scheme
                    urls.push({
                        id: `hostname_request:${request.id}`,
                        scheme,
                        host,
                        path,
                        url: composeUrl({ scheme, host, pathPrefix: path }),
                        targetPort: null,
                        visibility:
                            mappingUrlByHost.get(host)?.visibility ?? 'unknown',
                        lane: laneForHost(
                            lanesByHost,
                            host,
                            mappingUrlByHost.get(host)?.visibility ?? 'unknown'
                        ),
                        source: 'service_domain_mapping',
                        status: urlStatusForHostnameRequest(request),
                        verification: mapRequestVerification(request),
                        ownership: {
                            routeId: null,
                            projectDomainId: null,
                            mappingId: null,
                            hostnameRequestId: request.id,
                        },
                        tls: tlsOf({
                            host,
                            scheme,
                            routeTls: null,
                            mappingSslEnabled: scheme === 'https',
                            mappingSslProvider:
                                mappingUrlByHost.get(host)?.tls.provider ??
                                null,
                            assignment: tlsAssignmentsByHost.get(host),
                            domainCertificate:
                                domainCertificatesByHost.get(host),
                            now,
                        }),
                    })
                }
                urls.sort(
                    (left, right) =>
                        left.host.localeCompare(right.host) ||
                        left.path.localeCompare(right.path) ||
                        left.source.localeCompare(right.source) ||
                        left.id.localeCompare(right.id)
                )
                const sources: RuntimeAppUrlSource[] = [
                    sourceStatusOf(
                        'ingress',
                        source.availability.ingress,
                        source.sourceErrors
                    ),
                    sourceStatusOf(
                        'domains',
                        source.availability.domains,
                        source.sourceErrors
                    ),
                    sourceStatusOf(
                        'tls',
                        source.availability.tls,
                        source.sourceErrors
                    ),
                    sourceStatusOf(
                        'bindings',
                        source.availability.bindings,
                        source.sourceErrors
                    ),
                ]
                return {
                    serviceId: claims.serviceId,
                    deploymentId: claims.deploymentId,
                    environment: claims.environment,
                    organizationId: claims.organizationId,
                    urls,
                    sources,
                    generatedAt: now.toISOString(),
                } satisfies RuntimeAppUrls
            })
        }

        addHostname(
            claims: WorkloadAssertionClaims,
            input: RuntimeAppHostnameAddInput
        ): Effect.Effect<
            RuntimeAppHostnameAdd,
            RuntimeAppG03ServiceError,
            RuntimeAppNetworkRepository
        > {
            const now = this.now()
            const limits = this.limits
            return Effect.gen(function* () {
                const repository = yield* RuntimeAppNetworkRepository
                const hostResult = normalizeHostname(input.host)
                const pathResult = normalizePathPrefix(input.pathPrefix)
                const schemeResult = normalizeScheme(input.scheme)
                if (!hostResult.ok) {
                    const error = new RuntimeAppG03InvalidArgumentError(
                        hostResult.reason,
                        hostResult.message
                    )
                    yield* recordAudit(
                        repository,
                        claims,
                        'network.hostname.add',
                        'network_hostname',
                        null,
                        'denied',
                        error.reason,
                        {
                            host:
                                typeof input.host === 'string'
                                    ? input.host
                                    : null,
                        }
                    )
                    return yield* Effect.fail(error)
                }
                if (!pathResult.ok) {
                    const error = new RuntimeAppG03InvalidArgumentError(
                        pathResult.reason,
                        pathResult.message
                    )
                    yield* recordAudit(
                        repository,
                        claims,
                        'network.hostname.add',
                        'network_hostname',
                        null,
                        'denied',
                        error.reason,
                        { host: hostResult.value }
                    )
                    return yield* Effect.fail(error)
                }
                if (!schemeResult.ok) {
                    const error = new RuntimeAppG03InvalidArgumentError(
                        schemeResult.reason,
                        schemeResult.message
                    )
                    yield* recordAudit(
                        repository,
                        claims,
                        'network.hostname.add',
                        'network_hostname',
                        null,
                        'denied',
                        error.reason,
                        { host: hostResult.value }
                    )
                    return yield* Effect.fail(error)
                }
                const host = hostResult.value
                const pathPrefix = pathResult.value
                const scheme = schemeResult.value
                const duplicate = yield* attemptStore(() =>
                    repository.findHostnameByHost(claims, host, pathPrefix)
                )
                if (duplicate !== null) {
                    const error = new RuntimeAppG03ConflictError(
                        'hostname_exists',
                        'This hostname and path are already registered for the workload'
                    )
                    yield* recordAudit(
                        repository,
                        claims,
                        'network.hostname.add',
                        'network_hostname',
                        duplicate.id,
                        'denied',
                        error.reason,
                        { host, pathPrefix, scheme }
                    )
                    return yield* Effect.fail(error)
                }
                const activeCount = yield* attemptStore(() =>
                    repository.countActiveHostnames(claims)
                )
                if (activeCount >= limits.maxPerWorkload) {
                    const error = new RuntimeAppG03QuotaExceededError(
                        'quota_exceeded',
                        'Hostname quota for this workload is exhausted',
                        { limit: limits.maxPerWorkload }
                    )
                    yield* recordAudit(
                        repository,
                        claims,
                        'network.hostname.add',
                        'network_hostname',
                        null,
                        'denied',
                        error.reason,
                        { host, pathPrefix, scheme }
                    )
                    return yield* Effect.fail(error)
                }
                const since = new Date(
                    now.getTime() - RUNTIME_APP_HOSTNAME_CREATE_RATE_WINDOW_MS
                )
                const recentCreates = yield* attemptStore(() =>
                    repository.countHostnameCreatesSince(claims, since)
                )
                if (recentCreates >= limits.createRatePerMinute) {
                    const error = new RuntimeAppG03QuotaExceededError(
                        'rate_limit_exceeded',
                        'Hostname create rate limit exceeded',
                        { limit: limits.createRatePerMinute }
                    )
                    yield* recordAudit(
                        repository,
                        claims,
                        'network.hostname.add',
                        'network_hostname',
                        null,
                        'denied',
                        error.reason,
                        { host, pathPrefix, scheme }
                    )
                    return yield* Effect.fail(error)
                }
                const existingMapping = yield* attemptStore(() =>
                    repository.findExistingMappingForHost(claims, host)
                )
                const verifiedMapping =
                    existingMapping !== null &&
                    existingMapping.mappingId !== null &&
                    mapVerificationStatus(
                        existingMapping.verificationStatus
                    ) === 'verified'
                        ? existingMapping
                        : null
                const existingVerified = verifiedMapping !== null
                const verificationToken = existingVerified
                    ? verifiedMapping.verificationToken
                    : `deployer-verify-${randomBytes(16).toString('hex')}-${host}`
                const recordName = existingVerified
                    ? `${'_deployer-verify'}.${verifiedMapping.domain}`
                    : verificationRecordNameFor(host)
                const verifiedAt = existingVerified
                    ? (verifiedMapping.verifiedAt ?? now)
                    : null
                const inserted = yield* attemptStore(() =>
                    repository.insertHostnameRequest({
                        organizationId: claims.organizationId,
                        projectId: claims.projectId,
                        environmentId: claims.environmentId,
                        environment: claims.environment,
                        serviceId: claims.serviceId,
                        deploymentId: claims.deploymentId,
                        workloadId: claims.sub,
                        host,
                        pathPrefix,
                        scheme,
                        status: existingVerified
                            ? 'verified'
                            : 'pending_verification',
                        verificationToken,
                        verificationMethod: 'txt_record',
                        verificationRecordName: recordName,
                        verifiedAt,
                        lastCheckedAt: existingVerified ? now : null,
                        lastError: null,
                        refusalCode: null,
                        dependency: null,
                        manualPath: null,
                        routeStatus: existingVerified ? 'routed' : 'unrouted',
                        routeProvider: existingVerified
                            ? 'project-domain'
                            : null,
                        routeRef: existingVerified
                            ? verifiedMapping.mappingId
                            : null,
                        routeRefusalCode: null,
                        routeDependency: null,
                        routeManualPath: null,
                        routeAppliedAt: existingVerified
                            ? (verifiedMapping.verifiedAt ?? now)
                            : null,
                        metadata: existingVerified
                            ? {
                                  existingMapping: true,
                                  projectDomainId: verifiedMapping.domainId,
                              }
                            : { existingMapping: existingMapping !== null },
                        createdAt: now,
                        updatedAt: now,
                    })
                )
                yield* recordAudit(
                    repository,
                    claims,
                    'network.hostname.add',
                    'network_hostname',
                    inserted.id,
                    'allowed',
                    null,
                    {
                        host,
                        pathPrefix,
                        scheme,
                        status: inserted.status,
                        existingMapping: existingMapping !== null,
                    }
                )
                const instructions = existingVerified
                    ? `Existing project domain mapping already verifies and routes ${host}. No DNS TXT record is required.`
                    : `Add DNS TXT record ${recordName} = ${verificationToken}, then verify the hostname. Apply the route through ${HOSTNAME_ROUTE_DEPENDENCY}: ${HOSTNAME_ROUTE_MANUAL_PATH}.`
                return {
                    request: hostnameRequestView(inserted),
                    recordName,
                    recordValue: verificationToken,
                    instructions,
                    routingDependency: HOSTNAME_ROUTE_DEPENDENCY,
                    routingManualPath: HOSTNAME_ROUTE_MANUAL_PATH,
                } satisfies RuntimeAppHostnameAdd
            })
        }

        verifyHostname(
            claims: WorkloadAssertionClaims,
            requestId: string
        ): Effect.Effect<
            RuntimeAppHostnameVerify,
            RuntimeAppG03ServiceError,
            RuntimeAppNetworkServiceRequirements
        > {
            const now = this.now()
            return Effect.gen(function* () {
                const repository = yield* RuntimeAppNetworkRepository
                const resolver = yield* HostnameDnsResolver
                const routePort = yield* RuntimeAppHostnameRoutePort
                const row = yield* attemptStore(() =>
                    repository.findHostnameRequest(claims, requestId)
                )
                if (row === null) {
                    return yield* Effect.fail(
                        new RuntimeAppG03NotFoundError(
                            'hostname_request_not_found',
                            'Hostname request not found'
                        )
                    )
                }
                if (row.status === 'removed') {
                    yield* recordAudit(
                        repository,
                        claims,
                        'network.hostname.verify',
                        'network_hostname',
                        row.id,
                        'denied',
                        'hostname_removed',
                        { host: row.host }
                    )
                    return yield* Effect.fail(
                        new RuntimeAppG03PreconditionError(
                            'hostname_removed',
                            'Hostname request was removed'
                        )
                    )
                }
                const dnsResult = yield* resolver
                    .resolveTxt(row.verificationRecordName)
                    .pipe(
                        Effect.map(
                            (records) => ({ ok: true, records }) as const
                        ),
                        Effect.catch((error) =>
                            Effect.succeed({
                                ok: false as const,
                                reason:
                                    error instanceof HostnameDnsLookupError
                                        ? error.reason
                                        : sanitizeDnsErrorReason(error),
                            })
                        )
                    )
                if (!dnsResult.ok) {
                    const updated = yield* attemptStore(() =>
                        repository.updateHostnameRequest(claims, row.id, {
                            lastCheckedAt: now,
                            lastError: dnsResult.reason,
                            updatedAt: now,
                        })
                    )
                    yield* recordAudit(
                        repository,
                        claims,
                        'network.hostname.verify',
                        'network_hostname',
                        row.id,
                        'failed',
                        'dns_lookup_failed',
                        {
                            host: row.host,
                            dnsReason: dnsResult.reason,
                        }
                    )
                    const current = updated ?? row
                    return {
                        request: hostnameRequestView(current),
                        verification: {
                            ok: false,
                            reason: 'dns_lookup_failed',
                            checkedAt: now.toISOString(),
                            recordName: current.verificationRecordName,
                            recordValue: current.verificationToken,
                        },
                    } satisfies RuntimeAppHostnameVerify
                }
                const matched =
                    matchTxtToken(dnsResult.records, row.verificationToken) ===
                    'match'
                if (!matched) {
                    const hasRecords = dnsResult.records.length > 0
                    const reason = hasRecords
                        ? 'record_mismatch'
                        : 'record_not_found'
                    const nextStatus =
                        row.status === 'verified' ||
                        row.status === 'verified_unrouted'
                            ? row.status
                            : 'failed'
                    const updated = yield* attemptStore(() =>
                        repository.updateHostnameRequest(claims, row.id, {
                            status: nextStatus,
                            lastCheckedAt: now,
                            lastError: reason,
                            updatedAt: now,
                        })
                    )
                    yield* recordAudit(
                        repository,
                        claims,
                        'network.hostname.verify',
                        'network_hostname',
                        row.id,
                        'failed',
                        reason,
                        { host: row.host }
                    )
                    const current = updated ?? row
                    return {
                        request: hostnameRequestView(current),
                        verification: {
                            ok: false,
                            reason,
                            checkedAt: now.toISOString(),
                            recordName: current.verificationRecordName,
                            recordValue: current.verificationToken,
                        },
                    } satisfies RuntimeAppHostnameVerify
                }
                const routeResult = yield* routePort.applyHostnameRoute({
                    claims,
                    recordId: row.id,
                    host: row.host,
                    pathPrefix: row.pathPrefix,
                    scheme: row.scheme,
                })
                const verifiedAt = row.verifiedAt ?? now
                if (routeResult.ok) {
                    const patch: RuntimeAppHostnamePatch = {
                        status: 'verified',
                        verifiedAt,
                        lastCheckedAt: now,
                        lastError: null,
                        routeStatus: 'routed',
                        routeProvider: routeResult.provider,
                        routeRef: routeResult.ref,
                        routeRefusalCode: null,
                        routeDependency: null,
                        routeManualPath: null,
                        routeAppliedAt: now,
                        metadata: {
                            ...row.metadata,
                            routeRefusalMessage: null,
                        },
                        updatedAt: now,
                    }
                    const updated = yield* attemptStore(() =>
                        repository.updateHostnameRequest(claims, row.id, patch)
                    )
                    yield* recordAudit(
                        repository,
                        claims,
                        'network.hostname.verify',
                        'network_hostname',
                        row.id,
                        'allowed',
                        null,
                        {
                            host: row.host,
                            routeStatus: 'routed',
                            provider: routeResult.provider,
                            ref: routeResult.ref,
                        }
                    )
                    const current = updated ?? row
                    return {
                        request: hostnameRequestView(current),
                        verification: {
                            ok: true,
                            reason: null,
                            checkedAt: now.toISOString(),
                            recordName: current.verificationRecordName,
                            recordValue: current.verificationToken,
                        },
                    } satisfies RuntimeAppHostnameVerify
                }
                const refusal = routeResult.refusal
                const updated = yield* attemptStore(() =>
                    repository.updateHostnameRequest(claims, row.id, {
                        status: 'verified_unrouted',
                        verifiedAt,
                        lastCheckedAt: now,
                        lastError: null,
                        routeStatus: 'routing_refused',
                        routeProvider: null,
                        routeRef: null,
                        routeRefusalCode: refusal.code,
                        routeDependency: refusal.dependency,
                        routeManualPath: refusal.manualPath,
                        routeAppliedAt: null,
                        metadata: {
                            ...row.metadata,
                            routeRefusalMessage: refusal.message,
                        },
                        updatedAt: now,
                    })
                )
                yield* recordAudit(
                    repository,
                    claims,
                    'network.hostname.verify',
                    'network_hostname',
                    row.id,
                    'allowed',
                    null,
                    {
                        host: row.host,
                        verification: 'verified',
                        routeStatus: 'routing_refused',
                        routeRefusalCode: refusal.code,
                        dependency: refusal.dependency,
                    }
                )
                const current = updated ?? row
                return {
                    request: hostnameRequestView(current),
                    verification: {
                        ok: true,
                        reason: null,
                        checkedAt: now.toISOString(),
                        recordName: current.verificationRecordName,
                        recordValue: current.verificationToken,
                    },
                } satisfies RuntimeAppHostnameVerify
            })
        }

        removeHostname(
            claims: WorkloadAssertionClaims,
            requestId: string
        ): Effect.Effect<
            RuntimeAppHostnameRemove,
            RuntimeAppG03ServiceError,
            RuntimeAppNetworkServiceRequirements
        > {
            const now = this.now()
            return Effect.gen(function* () {
                const repository = yield* RuntimeAppNetworkRepository
                const routePort = yield* RuntimeAppHostnameRoutePort
                const row = yield* attemptStore(() =>
                    repository.findHostnameRequest(claims, requestId)
                )
                if (row === null) {
                    return yield* Effect.fail(
                        new RuntimeAppG03NotFoundError(
                            'hostname_request_not_found',
                            'Hostname request not found'
                        )
                    )
                }
                if (row.status === 'removed') {
                    return { removed: true } satisfies RuntimeAppHostnameRemove
                }
                if (row.routeStatus === 'routed') {
                    const result = yield* routePort.removeHostnameRoute({
                        claims,
                        recordId: row.id,
                        host: row.host,
                        pathPrefix: row.pathPrefix,
                        scheme: row.scheme,
                        provider: row.routeProvider,
                        ref: row.routeRef,
                    })
                    if (!result.ok) {
                        const refusal = result.refusal
                        yield* attemptStore(() =>
                            repository.updateHostnameRequest(claims, row.id, {
                                routeRefusalCode: refusal.code,
                                routeDependency: refusal.dependency,
                                routeManualPath: refusal.manualPath,
                                lastError: refusal.message,
                                metadata: {
                                    ...row.metadata,
                                    routeRefusalMessage: refusal.message,
                                },
                                updatedAt: now,
                            })
                        )
                        yield* recordAudit(
                            repository,
                            claims,
                            'network.hostname.remove',
                            'network_hostname',
                            row.id,
                            'failed',
                            refusal.code,
                            {
                                host: row.host,
                                routeStatus: row.routeStatus,
                                dependency: refusal.dependency,
                            }
                        )
                        return yield* Effect.fail(
                            new RuntimeAppG03PreconditionError(
                                HOSTNAME_ROUTE_REFUSAL_CODE,
                                refusal.message,
                                {
                                    refusalCode: refusal.code,
                                    dependency: refusal.dependency,
                                    manualPath: refusal.manualPath,
                                    message: refusal.message,
                                }
                            )
                        )
                    }
                    const updated = yield* attemptStore(() =>
                        repository.updateHostnameRequest(claims, row.id, {
                            status: 'removed',
                            routeStatus: 'removed',
                            routeRefusalCode: null,
                            routeDependency: null,
                            routeManualPath: null,
                            lastError: null,
                            metadata: {
                                ...row.metadata,
                                routeRefusalMessage: null,
                            },
                            updatedAt: now,
                        })
                    )
                    yield* recordAudit(
                        repository,
                        claims,
                        'network.hostname.remove',
                        'network_hostname',
                        updated?.id ?? row.id,
                        'allowed',
                        null,
                        {
                            host: row.host,
                            previousRouteStatus: row.routeStatus,
                            removed: true,
                        }
                    )
                    return { removed: true } satisfies RuntimeAppHostnameRemove
                }
                const updated = yield* attemptStore(() =>
                    repository.updateHostnameRequest(claims, row.id, {
                        status: 'removed',
                        routeStatus: 'removed',
                        routeRefusalCode: null,
                        routeDependency: null,
                        routeManualPath: null,
                        lastError: null,
                        metadata: {
                            ...row.metadata,
                            routeRefusalMessage: null,
                        },
                        updatedAt: now,
                    })
                )
                yield* recordAudit(
                    repository,
                    claims,
                    'network.hostname.remove',
                    'network_hostname',
                    updated?.id ?? row.id,
                    'allowed',
                    null,
                    {
                        host: row.host,
                        previousRouteStatus: row.routeStatus,
                        removed: true,
                    }
                )
                return { removed: true } satisfies RuntimeAppHostnameRemove
            })
        }
    }
}
