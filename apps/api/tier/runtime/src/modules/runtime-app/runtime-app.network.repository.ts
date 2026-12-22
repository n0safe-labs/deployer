import { and, asc, desc, eq, gte, inArray, ne, sql } from 'drizzle-orm'
import { Context } from 'effect'

import type { WorkloadAssertionClaims } from '@deployer/runtime-app-contracts'
import {
    domainCertificates,
    projectDomains,
    serviceDomainMappings,
    tlsCertificateAssignments,
    tlsCertificateVersions,
} from '@deployer/schema/global/project/domain'
import { deploymentRuntimeBindings } from '@deployer/schema/global/runtime/deployment-runtime-binding'
import type { RuntimeAppAuditOutcome } from '@deployer/schema/global/runtime/runtime-app-audit'
import { runtimeAppAuditEvents } from '@deployer/schema/global/runtime/runtime-app-audit'
import {
    runtimeAppHostnames,
    type RuntimeAppHostnameInsert,
    type RuntimeAppHostnameRow,
    type RuntimeAppHostnameScheme,
    type RuntimeAppHostnameStatus,
} from '@deployer/schema/global/runtime/runtime-app-h04-edge'
import { ingressLanePublications } from '@deployer/schema/global/traefik/index'
import { ingressRoutes } from '@deployer/schema/global/traefik/ingress'
import type { GlobalDatabaseServiceShape } from '@deployer/shared/core/modules/database/services/global-database.service'

import {
    mappingHostOf,
    normalizeHostname,
    parseRouteMatcher,
} from './runtime-app.network.rules'

export type NetworkSourceAvailability = 'available' | 'empty' | 'unavailable'

export type WorkloadRouteSourceRow = {
    readonly id: string
    readonly name: string
    readonly source: string
    readonly sourceRef: string | null
    readonly port: number | null
    readonly externalUrl: string | null
    readonly protocol: string
    readonly matcher: unknown
    readonly tls: string
    readonly visibility: string
    readonly enabled: boolean
    readonly priority: number | null
    readonly createdAt: Date
    readonly updatedAt: Date
}

export type WorkloadDomainMappingSourceRow = {
    readonly mappingId: string
    readonly serviceId: string
    readonly subdomain: string | null
    readonly basePath: string | null
    readonly mappingIsPrimary: boolean
    readonly sslEnabled: boolean
    readonly sslProvider: string
    readonly domainId: string
    readonly projectId: string
    readonly domain: string
    readonly verificationStatus: string
    readonly verificationMethod: string
    readonly dnsRecordChecked: boolean
    readonly lastVerificationAttempt: Date | null
    readonly verifiedAt: Date | null
}

export type WorkloadDomainCertificateSourceRow = {
    readonly id: string
    readonly projectDomainId: string
    readonly host: string
    readonly status: string
    readonly issuer: string | null
    readonly subject: string | null
    readonly notBefore: Date | null
    readonly notAfter: Date | null
    readonly lastError: string | null
    readonly lastCheckedAt: Date
}

export type WorkloadTlsAssignmentSourceRow = {
    readonly assignmentId: string
    readonly hostname: string
    readonly projectDomainId: string | null
    readonly assignedAt: Date
    readonly certificateId: string
    readonly certificateHost: string
    readonly domains: readonly string[]
    readonly version: number
    readonly source: string
    readonly status: string
    readonly issuer: string | null
    readonly subject: string | null
    readonly notBefore: Date
    readonly notAfter: Date
}

export type WorkloadRuntimeBindingSourceRow = {
    readonly id: string
    readonly deploymentId: string
    readonly workloadId: string
    readonly nodeId: string
    readonly status: string
    readonly boundAt: Date | null
}

export type WorkloadLanePublicationSourceRow = {
    readonly id: string
    readonly envKind: string
    readonly lane: string
    readonly document: Record<string, unknown>
    readonly publishedAt: Date
}

export type WorkloadUrlsSource = {
    readonly routes: readonly WorkloadRouteSourceRow[]
    readonly domainMappings: readonly WorkloadDomainMappingSourceRow[]
    readonly domainCertificates: readonly WorkloadDomainCertificateSourceRow[]
    readonly tlsAssignments: readonly WorkloadTlsAssignmentSourceRow[]
    readonly runtimeBindings: readonly WorkloadRuntimeBindingSourceRow[]
    readonly lanePublications: readonly WorkloadLanePublicationSourceRow[]
    readonly hostnames: readonly RuntimeAppHostnameRow[]
    readonly sourceErrors: Readonly<Record<string, string>>
    readonly availability: {
        readonly ingress: NetworkSourceAvailability
        readonly domains: NetworkSourceAvailability
        readonly tls: NetworkSourceAvailability
        readonly bindings: NetworkSourceAvailability
    }
}

export type ExistingDomainMappingRow = {
    readonly domainId: string
    readonly domain: string
    readonly projectId: string
    readonly verificationStatus: string
    readonly verifiedAt: Date | null
    readonly verificationToken: string
    readonly mappingId: string | null
    readonly subdomain: string | null
    readonly basePath: string | null
    readonly sslEnabled: boolean | null
    readonly sslProvider: string | null
}

export type RuntimeAppHostnamePatch = Partial<{
    readonly status: RuntimeAppHostnameStatus
    readonly scheme: RuntimeAppHostnameScheme
    readonly verifiedAt: Date | null
    readonly lastCheckedAt: Date | null
    readonly lastError: string | null
    readonly refusalCode: string | null
    readonly dependency: string | null
    readonly manualPath: string | null
    readonly routeStatus: RuntimeAppHostnameRow['routeStatus']
    readonly routeProvider: string | null
    readonly routeRef: string | null
    readonly routeRefusalCode: string | null
    readonly routeDependency: string | null
    readonly routeManualPath: string | null
    readonly routeAppliedAt: Date | null
    readonly metadata: Record<string, unknown>
    readonly updatedAt: Date
}>

export type RuntimeAppNetworkRepositoryShape = {
    readonly workloadUrlsSource: (
        claims: WorkloadAssertionClaims
    ) => Promise<WorkloadUrlsSource>
    readonly listHostnameRequests: (
        claims: WorkloadAssertionClaims
    ) => Promise<RuntimeAppHostnameRow[]>
    readonly findHostnameRequest: (
        claims: WorkloadAssertionClaims,
        requestId: string
    ) => Promise<RuntimeAppHostnameRow | null>
    readonly findHostnameByHost: (
        claims: WorkloadAssertionClaims,
        host: string,
        pathPrefix: string
    ) => Promise<RuntimeAppHostnameRow | null>
    readonly insertHostnameRequest: (
        row: RuntimeAppHostnameInsert
    ) => Promise<RuntimeAppHostnameRow>
    readonly updateHostnameRequest: (
        claims: WorkloadAssertionClaims,
        requestId: string,
        patch: RuntimeAppHostnamePatch
    ) => Promise<RuntimeAppHostnameRow | null>
    readonly countActiveHostnames: (
        claims: WorkloadAssertionClaims
    ) => Promise<number>
    readonly countHostnameCreatesSince: (
        claims: WorkloadAssertionClaims,
        since: Date
    ) => Promise<number>
    readonly findExistingMappingForHost: (
        claims: WorkloadAssertionClaims,
        host: string
    ) => Promise<ExistingDomainMappingRow | null>
    readonly recordAudit: (
        claims: WorkloadAssertionClaims,
        action: string,
        resourceType: string,
        resourceId: string | null,
        outcome: RuntimeAppAuditOutcome,
        reason?: string | null,
        metadata?: Record<string, unknown> | null
    ) => Promise<void>
}

const HOSTNAME_PATCH_COLUMNS = [
    'status',
    'scheme',
    'verifiedAt',
    'lastCheckedAt',
    'lastError',
    'refusalCode',
    'dependency',
    'manualPath',
    'routeStatus',
    'routeProvider',
    'routeRef',
    'routeRefusalCode',
    'routeDependency',
    'routeManualPath',
    'routeAppliedAt',
    'metadata',
    'updatedAt',
] as const

function hostnameScope(claims: WorkloadAssertionClaims) {
    return [
        eq(runtimeAppHostnames.organizationId, claims.organizationId),
        eq(runtimeAppHostnames.serviceId, claims.serviceId),
        eq(runtimeAppHostnames.deploymentId, claims.deploymentId),
        eq(runtimeAppHostnames.workloadId, claims.sub),
    ]
}

function sourceAvailability(count: number): NetworkSourceAvailability {
    return count > 0 ? 'available' : 'empty'
}

function hostMatchesDomain(
    host: string,
    domain: string
): string | null | false {
    const normalizedDomain = domain.trim().toLowerCase()
    if (normalizedDomain === '') return false
    if (host === normalizedDomain) return null
    if (!host.endsWith(`.${normalizedDomain}`)) return false
    const prefix = host.slice(0, host.length - normalizedDomain.length - 1)
    return prefix === '' ? null : prefix
}

/**
 * Read-only Drizzle repository for the runtime-app network read model and the
 * workload-owned `runtime_app_hostnames` request ledger.
 *
 * Shared project/fleet tables are selected read-only and never mutated here.
 * TLS private key columns are never selected.
 */
export class RuntimeAppNetworkRepository extends Context.Service<
    RuntimeAppNetworkRepository,
    RuntimeAppNetworkRepositoryShape
>()('runtime/RuntimeAppNetworkRepository') {
    static readonly live = class RuntimeAppNetworkRepositoryImpl implements RuntimeAppNetworkRepositoryShape {
        constructor(
            private readonly databaseService: GlobalDatabaseServiceShape
        ) {}

        private get db() {
            return this.databaseService.db
        }

        async workloadUrlsSource(
            claims: WorkloadAssertionClaims
        ): Promise<WorkloadUrlsSource> {
            const routes = await this.db
                .select({
                    id: ingressRoutes.id,
                    name: ingressRoutes.name,
                    source: ingressRoutes.source,
                    sourceRef: ingressRoutes.sourceRef,
                    port: ingressRoutes.port,
                    externalUrl: ingressRoutes.externalUrl,
                    protocol: ingressRoutes.protocol,
                    matcher: ingressRoutes.matcher,
                    tls: ingressRoutes.tls,
                    visibility: ingressRoutes.visibility,
                    enabled: ingressRoutes.enabled,
                    priority: ingressRoutes.priority,
                    createdAt: ingressRoutes.createdAt,
                    updatedAt: ingressRoutes.updatedAt,
                })
                .from(ingressRoutes)
                .where(eq(ingressRoutes.serviceId, claims.serviceId))
                .orderBy(asc(ingressRoutes.name), asc(ingressRoutes.id))

            const domainMappings = await this.db
                .select({
                    mappingId: serviceDomainMappings.id,
                    serviceId: serviceDomainMappings.serviceId,
                    subdomain: serviceDomainMappings.subdomain,
                    basePath: serviceDomainMappings.basePath,
                    mappingIsPrimary: serviceDomainMappings.isPrimary,
                    sslEnabled: serviceDomainMappings.sslEnabled,
                    sslProvider: serviceDomainMappings.sslProvider,
                    domainId: projectDomains.id,
                    projectId: projectDomains.projectId,
                    domain: projectDomains.domain,
                    verificationStatus: projectDomains.verificationStatus,
                    verificationMethod: projectDomains.verificationMethod,
                    dnsRecordChecked: projectDomains.dnsRecordChecked,
                    lastVerificationAttempt:
                        projectDomains.lastVerificationAttempt,
                    verifiedAt: projectDomains.verifiedAt,
                })
                .from(serviceDomainMappings)
                .innerJoin(
                    projectDomains,
                    eq(serviceDomainMappings.projectDomainId, projectDomains.id)
                )
                .where(
                    and(
                        eq(serviceDomainMappings.serviceId, claims.serviceId),
                        eq(projectDomains.projectId, claims.projectId)
                    )
                )
                .orderBy(
                    asc(projectDomains.domain),
                    asc(serviceDomainMappings.subdomain),
                    asc(serviceDomainMappings.basePath)
                )

            const hostnames = await this.db
                .select()
                .from(runtimeAppHostnames)
                .where(
                    and(
                        ...hostnameScope(claims),
                        ne(runtimeAppHostnames.status, 'removed')
                    )
                )
                .orderBy(
                    asc(runtimeAppHostnames.createdAt),
                    asc(runtimeAppHostnames.id)
                )

            const projectDomainIds = [
                ...new Set(domainMappings.map((row) => row.domainId)),
            ]
            const domainCertificateRows =
                projectDomainIds.length === 0
                    ? []
                    : await this.db
                          .select({
                              id: domainCertificates.id,
                              projectDomainId:
                                  domainCertificates.projectDomainId,
                              host: domainCertificates.host,
                              status: domainCertificates.status,
                              issuer: domainCertificates.issuer,
                              subject: domainCertificates.subject,
                              notBefore: domainCertificates.notBefore,
                              notAfter: domainCertificates.notAfter,
                              lastError: domainCertificates.lastError,
                              lastCheckedAt: domainCertificates.lastCheckedAt,
                          })
                          .from(domainCertificates)
                          .where(
                              inArray(
                                  domainCertificates.projectDomainId,
                                  projectDomainIds
                              )
                          )
                          .orderBy(asc(domainCertificates.host))

            const candidateHostSet = new Set<string>()
            for (const mapping of domainMappings) {
                const host = mappingHostOf(mapping.domain, mapping.subdomain)
                const normalized = normalizeHostname(host)
                if (normalized.ok) candidateHostSet.add(normalized.value)
            }
            for (const route of routes) {
                for (const host of parseRouteMatcher(route.matcher).hosts) {
                    candidateHostSet.add(host)
                }
            }
            for (const request of hostnames) {
                const normalized = normalizeHostname(request.host)
                if (normalized.ok) candidateHostSet.add(normalized.value)
            }
            const candidateHosts = [...candidateHostSet]
            const tlsAssignments =
                candidateHosts.length === 0
                    ? []
                    : await this.db
                          .select({
                              assignmentId: tlsCertificateAssignments.id,
                              hostname: tlsCertificateAssignments.hostname,
                              projectDomainId:
                                  tlsCertificateAssignments.projectDomainId,
                              assignedAt: tlsCertificateAssignments.assignedAt,
                              certificateId:
                                  tlsCertificateAssignments.certificateId,
                              certificateHost: tlsCertificateVersions.host,
                              domains: tlsCertificateVersions.domains,
                              version: tlsCertificateVersions.version,
                              source: tlsCertificateVersions.source,
                              status: tlsCertificateVersions.status,
                              issuer: tlsCertificateVersions.issuer,
                              subject: tlsCertificateVersions.subject,
                              notBefore: tlsCertificateVersions.notBefore,
                              notAfter: tlsCertificateVersions.notAfter,
                          })
                          .from(tlsCertificateAssignments)
                          .innerJoin(
                              tlsCertificateVersions,
                              eq(
                                  tlsCertificateAssignments.certificateId,
                                  tlsCertificateVersions.id
                              )
                          )
                          .where(
                              inArray(
                                  tlsCertificateAssignments.hostname,
                                  candidateHosts
                              )
                          )
                          .orderBy(asc(tlsCertificateAssignments.hostname))

            const runtimeBindings = await this.db
                .select({
                    id: deploymentRuntimeBindings.id,
                    deploymentId: deploymentRuntimeBindings.deploymentId,
                    workloadId: deploymentRuntimeBindings.workloadId,
                    nodeId: deploymentRuntimeBindings.nodeId,
                    status: deploymentRuntimeBindings.status,
                    boundAt: deploymentRuntimeBindings.boundAt,
                })
                .from(deploymentRuntimeBindings)
                .where(
                    and(
                        eq(
                            deploymentRuntimeBindings.organizationId,
                            claims.organizationId
                        ),
                        eq(
                            deploymentRuntimeBindings.serviceId,
                            claims.serviceId
                        ),
                        eq(
                            deploymentRuntimeBindings.deploymentId,
                            claims.deploymentId
                        ),
                        eq(deploymentRuntimeBindings.workloadId, claims.sub)
                    )
                )
                .orderBy(asc(deploymentRuntimeBindings.id))

            const lanePublications = await this.db
                .select({
                    id: ingressLanePublications.id,
                    envKind: ingressLanePublications.envKind,
                    lane: ingressLanePublications.lane,
                    document: ingressLanePublications.document,
                    publishedAt: ingressLanePublications.publishedAt,
                })
                .from(ingressLanePublications)
                .where(eq(ingressLanePublications.active, true))
                .orderBy(desc(ingressLanePublications.publishedAt))

            return {
                routes,
                domainMappings,
                domainCertificates: domainCertificateRows,
                tlsAssignments,
                runtimeBindings,
                lanePublications,
                hostnames,
                sourceErrors: {},
                availability: {
                    ingress: sourceAvailability(
                        routes.length + lanePublications.length
                    ),
                    domains: sourceAvailability(domainMappings.length),
                    tls: sourceAvailability(
                        domainCertificateRows.length + tlsAssignments.length
                    ),
                    bindings: sourceAvailability(runtimeBindings.length),
                },
            }
        }

        async listHostnameRequests(
            claims: WorkloadAssertionClaims
        ): Promise<RuntimeAppHostnameRow[]> {
            return this.db
                .select()
                .from(runtimeAppHostnames)
                .where(
                    and(
                        ...hostnameScope(claims),
                        ne(runtimeAppHostnames.status, 'removed')
                    )
                )
                .orderBy(
                    asc(runtimeAppHostnames.createdAt),
                    asc(runtimeAppHostnames.id)
                )
        }

        async findHostnameRequest(
            claims: WorkloadAssertionClaims,
            requestId: string
        ): Promise<RuntimeAppHostnameRow | null> {
            const rows = await this.db
                .select()
                .from(runtimeAppHostnames)
                .where(
                    and(
                        eq(runtimeAppHostnames.id, requestId),
                        ...hostnameScope(claims)
                    )
                )
                .limit(1)
            return rows[0] ?? null
        }

        async findHostnameByHost(
            claims: WorkloadAssertionClaims,
            host: string,
            pathPrefix: string
        ): Promise<RuntimeAppHostnameRow | null> {
            const rows = await this.db
                .select()
                .from(runtimeAppHostnames)
                .where(
                    and(
                        ...hostnameScope(claims),
                        eq(runtimeAppHostnames.host, host),
                        eq(runtimeAppHostnames.pathPrefix, pathPrefix),
                        ne(runtimeAppHostnames.status, 'removed')
                    )
                )
                .limit(1)
            return rows[0] ?? null
        }

        async insertHostnameRequest(
            row: RuntimeAppHostnameInsert
        ): Promise<RuntimeAppHostnameRow> {
            const rows = await this.db
                .insert(runtimeAppHostnames)
                .values(row)
                .returning()
            const inserted = rows[0]
            if (inserted === undefined) {
                throw new Error('Hostname insert returned no row')
            }
            return inserted
        }

        async updateHostnameRequest(
            claims: WorkloadAssertionClaims,
            requestId: string,
            patch: RuntimeAppHostnamePatch
        ): Promise<RuntimeAppHostnameRow | null> {
            const values: Record<string, unknown> = {
                updatedAt: patch.updatedAt ?? new Date(),
            }
            for (const column of HOSTNAME_PATCH_COLUMNS) {
                if (patch[column] !== undefined) {
                    values[column] = patch[column]
                }
            }
            const rows = await this.db
                .update(runtimeAppHostnames)
                .set(values as never)
                .where(
                    and(
                        eq(runtimeAppHostnames.id, requestId),
                        ...hostnameScope(claims)
                    )
                )
                .returning()
            return rows[0] ?? null
        }

        async countActiveHostnames(
            claims: WorkloadAssertionClaims
        ): Promise<number> {
            const rows = await this.db
                .select({ count: sql<number>`count(*)::int` })
                .from(runtimeAppHostnames)
                .where(
                    and(
                        ...hostnameScope(claims),
                        ne(runtimeAppHostnames.status, 'removed')
                    )
                )
            return (rows[0]?.count ?? 0)
        }

        async countHostnameCreatesSince(
            claims: WorkloadAssertionClaims,
            since: Date
        ): Promise<number> {
            const rows = await this.db
                .select({ count: sql<number>`count(*)::int` })
                .from(runtimeAppHostnames)
                .where(
                    and(
                        ...hostnameScope(claims),
                        gte(runtimeAppHostnames.createdAt, since)
                    )
                )
            return (rows[0]?.count ?? 0)
        }

        async findExistingMappingForHost(
            claims: WorkloadAssertionClaims,
            host: string
        ): Promise<ExistingDomainMappingRow | null> {
            const domains = await this.db
                .select({
                    id: projectDomains.id,
                    projectId: projectDomains.projectId,
                    domain: projectDomains.domain,
                    verificationStatus: projectDomains.verificationStatus,
                    verifiedAt: projectDomains.verifiedAt,
                    verificationToken: projectDomains.verificationToken,
                })
                .from(projectDomains)
                .where(eq(projectDomains.projectId, claims.projectId))
            const candidates = domains
                .map((domain) => ({
                    domain,
                    subdomain: hostMatchesDomain(host, domain.domain),
                }))
                .filter(
                    (
                        candidate
                    ): candidate is {
                        domain: (typeof domains)[number]
                        subdomain: string | null
                    } => candidate.subdomain !== false
                )
                .sort(
                    (left, right) =>
                        right.domain.domain.length - left.domain.domain.length
                )
            const matched = candidates[0]
            if (matched === undefined) return null
            const mappings = await this.db
                .select({
                    id: serviceDomainMappings.id,
                    subdomain: serviceDomainMappings.subdomain,
                    basePath: serviceDomainMappings.basePath,
                    isPrimary: serviceDomainMappings.isPrimary,
                    sslEnabled: serviceDomainMappings.sslEnabled,
                    sslProvider: serviceDomainMappings.sslProvider,
                })
                .from(serviceDomainMappings)
                .where(
                    and(
                        eq(serviceDomainMappings.serviceId, claims.serviceId),
                        eq(
                            serviceDomainMappings.projectDomainId,
                            matched.domain.id
                        )
                    )
                )
            const expectedSubdomain =
                matched.subdomain === null
                    ? null
                    : matched.subdomain.toLowerCase()
            const matchingMappings = mappings
                .filter((mapping) => {
                    const mappingSubdomain =
                        mapping.subdomain?.trim().toLowerCase() ?? null
                    return mappingSubdomain === expectedSubdomain
                })
                .sort((left, right) => {
                    if (left.isPrimary !== right.isPrimary) {
                        return Number(right.isPrimary) - Number(left.isPrimary)
                    }
                    return (left.basePath ?? '/').localeCompare(
                        right.basePath ?? '/'
                    )
                })
            const mapping = matchingMappings[0]
            return {
                domainId: matched.domain.id,
                domain: matched.domain.domain,
                projectId: matched.domain.projectId,
                verificationStatus: matched.domain.verificationStatus,
                verifiedAt: matched.domain.verifiedAt,
                verificationToken: matched.domain.verificationToken,
                mappingId: mapping?.id ?? null,
                subdomain: mapping?.subdomain ?? null,
                basePath: mapping?.basePath ?? null,
                sslEnabled: mapping?.sslEnabled ?? null,
                sslProvider: mapping?.sslProvider ?? null,
            }
        }

        async recordAudit(
            claims: WorkloadAssertionClaims,
            action: string,
            resourceType: string,
            resourceId: string | null,
            outcome: RuntimeAppAuditOutcome,
            reason?: string | null,
            metadata?: Record<string, unknown> | null
        ): Promise<void> {
            await this.db.insert(runtimeAppAuditEvents).values({
                organizationId: claims.organizationId,
                projectId: claims.projectId,
                environmentId: claims.environmentId,
                environment: claims.environment,
                serviceId: claims.serviceId,
                deploymentId: claims.deploymentId,
                workloadId: claims.sub,
                action,
                resourceType,
                resourceId: resourceId ?? null,
                outcome,
                reason: reason ?? null,
                requestId: claims.requestId,
                traceparent: claims.traceparent,
                metadata: metadata ?? null,
                createdAt: new Date(),
            })
        }
    }
}
