import { and, desc, eq, gte, inArray, isNull, lt, or, sql } from 'drizzle-orm'
import { Context } from 'effect'

import type { WorkloadAssertionClaims } from '@deployer/runtime-app-contracts'
import {
    cdnConfigurations,
    type CdnProvider,
} from '@deployer/schema/global/runtime/cdn'
import { runtimeAppAuditEvents } from '@deployer/schema/global/runtime/runtime-app-audit'
import {
    runtimeAppCdnPurgeRequests,
    type RuntimeAppCdnPurgeRequestInsert,
    type RuntimeAppCdnPurgeRequestRow,
    type RuntimeAppCdnPurgeStatus,
} from '@deployer/schema/global/runtime/runtime-app-h04-cdn'
import { runtimeAppHostnames } from '@deployer/schema/global/runtime/runtime-app-h04-edge'
import {
    projectDomains,
    serviceDomainMappings,
} from '@deployer/schema/global/project/domain'
import { services } from '@deployer/schema/global/project/deployment'
import { ingressRoutes } from '@deployer/schema/global/traefik/ingress'
import type { GlobalDatabaseServiceShape } from '@deployer/shared/core/modules/database/services/global-database.service'

import { serviceDomainHost } from './runtime-app.access-log.repository'

export type RuntimeAppCdnConfigRecord = {
    readonly id: string
    readonly host: string
    readonly provider: CdnProvider
    readonly enabled: boolean
}

export type RuntimeAppCdnAppScope = {
    readonly hosts: readonly string[]
    readonly configs: readonly RuntimeAppCdnConfigRecord[]
}

export type RuntimeAppCdnPurgeUpdatePatch = {
    readonly status?: RuntimeAppCdnPurgeStatus
    readonly hosts?: readonly string[]
    readonly configIds?: readonly string[]
    readonly hostResults?: readonly Record<string, unknown>[]
    readonly refusalCode?: string | null
    readonly dependency?: string | null
    readonly manualPath?: string | null
    readonly error?: string | null
    readonly completedAt?: Date | null
    readonly updatedAt?: Date
}

export type RuntimeAppCdnPurgeListFilters = {
    readonly status?: RuntimeAppCdnPurgeStatus | undefined
    readonly limit: number
    readonly cursor?: {
        readonly createdAt: Date
        readonly id: string
    } | null
}

export type RuntimeAppCdnAuditOutcome = 'allowed' | 'denied' | 'failed'

export type RuntimeAppCdnRepositoryShape = {
    readonly resolveAppHostsAndConfigs: (
        claims: WorkloadAssertionClaims
    ) => Promise<RuntimeAppCdnAppScope>
    readonly insertPurgeRequest: (
        input: RuntimeAppCdnPurgeRequestInsert
    ) => Promise<RuntimeAppCdnPurgeRequestRow>
    readonly findByIdempotency: (
        claims: WorkloadAssertionClaims,
        idempotencyKey: string
    ) => Promise<RuntimeAppCdnPurgeRequestRow | null>
    readonly findPurge: (
        claims: WorkloadAssertionClaims,
        id: string
    ) => Promise<RuntimeAppCdnPurgeRequestRow | null>
    readonly listPurges: (
        claims: WorkloadAssertionClaims,
        filters: RuntimeAppCdnPurgeListFilters
    ) => Promise<RuntimeAppCdnPurgeRequestRow[]>
    readonly updatePurge: (
        claims: WorkloadAssertionClaims,
        id: string,
        patch: RuntimeAppCdnPurgeUpdatePatch
    ) => Promise<RuntimeAppCdnPurgeRequestRow | null>
    readonly countPurgesSince: (
        claims: WorkloadAssertionClaims,
        since: Date
    ) => Promise<number>
    readonly recordAudit: (
        claims: WorkloadAssertionClaims,
        action: string,
        resourceType: string,
        resourceId: string | null,
        outcome: RuntimeAppCdnAuditOutcome,
        reason?: string | null,
        metadata?: Record<string, unknown> | null
    ) => Promise<void>
}

const UUID_SHAPE =
    /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

function scopeConditions(claims: WorkloadAssertionClaims) {
    return [
        eq(runtimeAppCdnPurgeRequests.organizationId, claims.organizationId),
        eq(runtimeAppCdnPurgeRequests.serviceId, claims.serviceId),
        eq(runtimeAppCdnPurgeRequests.deploymentId, claims.deploymentId),
        eq(runtimeAppCdnPurgeRequests.workloadId, claims.sub),
    ]
}

function normalizeHost(value: string): string {
    return value.trim().toLowerCase().replace(/\.$/u, '')
}

/**
 * Reads app-owned hosts (domain mappings, ingress route matchers and own
 * verified hostname ledger rows) and matching CDN configurations. The CDN
 * configuration table is read-only here; this repository only writes the
 * purge request ledger and audit rows.
 */
export class RuntimeAppCdnRepository extends Context.Service<
    RuntimeAppCdnRepository,
    RuntimeAppCdnRepositoryShape
>()('runtime/RuntimeAppCdnRepository') {
    static readonly live = class RuntimeAppCdnRepositoryImpl implements RuntimeAppCdnRepositoryShape {
        constructor(
            private readonly databaseService: GlobalDatabaseServiceShape
        ) {}

        async resolveAppHostsAndConfigs(
            claims: WorkloadAssertionClaims
        ): Promise<RuntimeAppCdnAppScope> {
            if (
                !UUID_SHAPE.test(claims.serviceId) ||
                !UUID_SHAPE.test(claims.projectId)
            ) {
                return { hosts: [], configs: [] }
            }
            const hosts = new Set<string>()

            const ingress = await this.databaseService.db
                .select({ matcher: ingressRoutes.matcher })
                .from(ingressRoutes)
                .innerJoin(services, eq(ingressRoutes.serviceId, services.id))
                .where(
                    and(
                        eq(services.id, claims.serviceId),
                        eq(services.organizationId, claims.organizationId),
                        eq(services.projectId, claims.projectId),
                        eq(ingressRoutes.enabled, true)
                    )
                )
            for (const row of ingress) {
                const matcher = row.matcher as { readonly hosts?: unknown }
                if (!Array.isArray(matcher.hosts)) continue
                for (const host of matcher.hosts) {
                    if (typeof host !== 'string') continue
                    const normalized = normalizeHost(host)
                    if (normalized !== '') hosts.add(normalized)
                }
            }

            const mapped = await this.databaseService.db
                .select({
                    subdomain: serviceDomainMappings.subdomain,
                    domain: projectDomains.domain,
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
            for (const row of mapped) {
                if (row.domain.trim() === '') continue
                const host = normalizeHost(
                    serviceDomainHost(row.subdomain, row.domain)
                )
                if (host !== '') hosts.add(host)
            }

            const ownHostnames = await this.databaseService.db
                .select({ host: runtimeAppHostnames.host })
                .from(runtimeAppHostnames)
                .where(
                    and(
                        eq(
                            runtimeAppHostnames.organizationId,
                            claims.organizationId
                        ),
                        eq(runtimeAppHostnames.serviceId, claims.serviceId),
                        eq(
                            runtimeAppHostnames.deploymentId,
                            claims.deploymentId
                        ),
                        eq(runtimeAppHostnames.workloadId, claims.sub),
                        inArray(runtimeAppHostnames.status, [
                            'verified',
                            'verified_unrouted',
                        ])
                    )
                )
            for (const row of ownHostnames) {
                const normalized = normalizeHost(row.host)
                if (normalized !== '') hosts.add(normalized)
            }

            const hostList = [...hosts].sort((left, right) =>
                left.localeCompare(right)
            )
            if (hostList.length === 0) {
                return { hosts: [], configs: [] }
            }
            const configRows = await this.databaseService.db
                .select({
                    id: cdnConfigurations.id,
                    host: cdnConfigurations.host,
                    provider: cdnConfigurations.provider,
                    enabled: cdnConfigurations.enabled,
                })
                .from(cdnConfigurations)
                .where(
                    and(
                        eq(
                            cdnConfigurations.organizationId,
                            claims.organizationId
                        ),
                        inArray(cdnConfigurations.host, hostList),
                        or(
                            isNull(cdnConfigurations.projectId),
                            eq(cdnConfigurations.projectId, claims.projectId)
                        )
                    )
                )
            const configs: RuntimeAppCdnConfigRecord[] = configRows
                .map((row) => ({
                    id: row.id,
                    host: normalizeHost(row.host),
                    provider: row.provider as CdnProvider,
                    enabled: row.enabled,
                }))
                .sort((left, right) => left.host.localeCompare(right.host))
            return { hosts: hostList, configs }
        }

        async insertPurgeRequest(
            input: RuntimeAppCdnPurgeRequestInsert
        ): Promise<RuntimeAppCdnPurgeRequestRow> {
            const rows = await this.databaseService.db
                .insert(runtimeAppCdnPurgeRequests)
                .values(input)
                .returning()
            const row = rows[0]
            if (row === undefined) {
                throw new Error('CDN purge request insert returned no row')
            }
            return row
        }

        async findByIdempotency(
            claims: WorkloadAssertionClaims,
            idempotencyKey: string
        ): Promise<RuntimeAppCdnPurgeRequestRow | null> {
            const rows = await this.databaseService.db
                .select()
                .from(runtimeAppCdnPurgeRequests)
                .where(
                    and(
                        ...scopeConditions(claims),
                        eq(
                            runtimeAppCdnPurgeRequests.idempotencyKey,
                            idempotencyKey
                        )
                    )
                )
                .limit(1)
            return rows[0] ?? null
        }

        async findPurge(
            claims: WorkloadAssertionClaims,
            id: string
        ): Promise<RuntimeAppCdnPurgeRequestRow | null> {
            if (!UUID_SHAPE.test(id)) return null
            const rows = await this.databaseService.db
                .select()
                .from(runtimeAppCdnPurgeRequests)
                .where(
                    and(
                        ...scopeConditions(claims),
                        eq(runtimeAppCdnPurgeRequests.id, id)
                    )
                )
                .limit(1)
            return rows[0] ?? null
        }

        async listPurges(
            claims: WorkloadAssertionClaims,
            filters: RuntimeAppCdnPurgeListFilters
        ): Promise<RuntimeAppCdnPurgeRequestRow[]> {
            const conditions = [...scopeConditions(claims)]
            if (filters.status !== undefined) {
                conditions.push(
                    eq(runtimeAppCdnPurgeRequests.status, filters.status)
                )
            }
            if (filters.cursor !== undefined && filters.cursor !== null) {
                const cursor = filters.cursor
                const cursorCondition = or(
                    lt(runtimeAppCdnPurgeRequests.createdAt, cursor.createdAt),
                    and(
                        eq(
                            runtimeAppCdnPurgeRequests.createdAt,
                            cursor.createdAt
                        ),
                        lt(runtimeAppCdnPurgeRequests.id, cursor.id)
                    )
                )
                if (cursorCondition !== undefined) {
                    conditions.push(cursorCondition)
                }
            }
            return this.databaseService.db
                .select()
                .from(runtimeAppCdnPurgeRequests)
                .where(and(...conditions))
                .orderBy(
                    desc(runtimeAppCdnPurgeRequests.createdAt),
                    desc(runtimeAppCdnPurgeRequests.id)
                )
                .limit(filters.limit)
        }

        async updatePurge(
            claims: WorkloadAssertionClaims,
            id: string,
            patch: RuntimeAppCdnPurgeUpdatePatch
        ): Promise<RuntimeAppCdnPurgeRequestRow | null> {
            if (!UUID_SHAPE.test(id)) return null
            const rows = await this.databaseService.db
                .update(runtimeAppCdnPurgeRequests)
                .set({
                    ...(patch.status === undefined
                        ? {}
                        : { status: patch.status }),
                    ...(patch.hosts === undefined
                        ? {}
                        : { hosts: [...patch.hosts] }),
                    ...(patch.configIds === undefined
                        ? {}
                        : { configIds: [...patch.configIds] }),
                    ...(patch.hostResults === undefined
                        ? {}
                        : {
                              hostResults: patch.hostResults.map((result) => ({
                                  ...result,
                              })),
                          }),
                    ...(patch.refusalCode === undefined
                        ? {}
                        : { refusalCode: patch.refusalCode }),
                    ...(patch.dependency === undefined
                        ? {}
                        : { dependency: patch.dependency }),
                    ...(patch.manualPath === undefined
                        ? {}
                        : { manualPath: patch.manualPath }),
                    ...(patch.error === undefined
                        ? {}
                        : { error: patch.error }),
                    ...(patch.completedAt === undefined
                        ? {}
                        : { completedAt: patch.completedAt }),
                    updatedAt: patch.updatedAt ?? new Date(),
                })
                .where(
                    and(
                        ...scopeConditions(claims),
                        eq(runtimeAppCdnPurgeRequests.id, id)
                    )
                )
                .returning()
            return rows[0] ?? null
        }

        async countPurgesSince(
            claims: WorkloadAssertionClaims,
            since: Date
        ): Promise<number> {
            const [row] = await this.databaseService.db
                .select({ count: sql<number>`count(*)::int` })
                .from(runtimeAppCdnPurgeRequests)
                .where(
                    and(
                        ...scopeConditions(claims),
                        gte(runtimeAppCdnPurgeRequests.createdAt, since)
                    )
                )
            return typeof row?.count === 'number'
                ? row.count
                : Number(row?.count ?? 0)
        }

        async recordAudit(
            claims: WorkloadAssertionClaims,
            action: string,
            resourceType: string,
            resourceId: string | null,
            outcome: RuntimeAppCdnAuditOutcome,
            reason?: string | null,
            metadata?: Record<string, unknown> | null
        ): Promise<void> {
            await this.databaseService.db.insert(runtimeAppAuditEvents).values({
                organizationId: claims.organizationId,
                projectId: claims.projectId,
                environmentId: claims.environmentId,
                environment: claims.environment,
                serviceId: claims.serviceId,
                deploymentId: claims.deploymentId,
                workloadId: claims.sub,
                action,
                resourceType,
                resourceId,
                outcome,
                reason: reason ?? null,
                requestId: claims.requestId,
                traceparent: claims.traceparent,
                leaseId: null,
                metadata: metadata ?? null,
                createdAt: new Date(),
            })
        }
    }
}
