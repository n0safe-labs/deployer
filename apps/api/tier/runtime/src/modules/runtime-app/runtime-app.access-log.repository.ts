import { Context } from 'effect'
import { and, desc, eq, gte, inArray, lte, lt, or, sql } from 'drizzle-orm'

import type { WorkloadAssertionClaims } from '@deployer/runtime-app-contracts'
import {
    projectDomains,
    serviceDomainMappings,
} from '@deployer/schema/global/project/domain'
import { services } from '@deployer/schema/global/project/deployment'
import { requestEvents } from '@deployer/schema/global/runtime/request-events'
import { ingressRoutes } from '@deployer/schema/global/traefik/ingress'
import type { GlobalDatabaseServiceShape } from '@deployer/shared/core/modules/database/services/global-database.service'

import type { AccessLogStatusClass } from '@deployer/runtime-app-contracts/modules/access-log/index'

export type RuntimeAppAccessLogRow = {
    readonly id: string
    readonly occurredAt: Date
    readonly method: string
    readonly host: string
    readonly path: string
    readonly status: number
    readonly statusClass: AccessLogStatusClass
    readonly durationMs: number | null
    readonly bytes: number | null
}

export type RuntimeAppAccessLogFilters = {
    readonly from: Date
    readonly to: Date
    readonly exactHosts: readonly string[]
    readonly wildcardSuffixes: readonly string[]
    readonly cursor: { readonly occurredAt: Date; readonly id: string } | null
}

export type RuntimeAppAccessLogRepositoryShape = {
    readonly ownedHosts: (claims: WorkloadAssertionClaims) => Promise<string[]>
    readonly countEvents: (
        filters: RuntimeAppAccessLogFilters
    ) => Promise<number>
    readonly listEvents: (
        filters: RuntimeAppAccessLogFilters,
        limit: number
    ) => Promise<RuntimeAppAccessLogRow[]>
}

const UUID_SHAPE =
    /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

/** Resolve a service domain mapping row into its request host. */
export function serviceDomainHost(
    subdomain: string | null,
    domain: string
): string {
    const cleanDomain = domain.trim().toLowerCase().replace(/\.$/u, '')
    const cleanSubdomain =
        typeof subdomain === 'string'
            ? subdomain.trim().toLowerCase().replace(/\.$/u, '')
            : ''
    if (cleanSubdomain === '') return cleanDomain
    if (cleanSubdomain === '*') return `*.${cleanDomain}`
    return `${cleanSubdomain}.${cleanDomain}`
}

export function hostMatchersOf(
    filters: Pick<RuntimeAppAccessLogFilters, 'exactHosts' | 'wildcardSuffixes'>
) {
    return {
        exactHosts: [
            ...new Set(filters.exactHosts.map((h) => h.toLowerCase())),
        ],
        wildcardSuffixes: [
            ...new Set(filters.wildcardSuffixes.map((h) => h.toLowerCase())),
        ],
    }
}

export class RuntimeAppAccessLogRepository extends Context.Service<
    RuntimeAppAccessLogRepository,
    RuntimeAppAccessLogRepositoryShape
>()('runtime/RuntimeAppAccessLogRepository') {
    static readonly live = class RuntimeAppAccessLogRepositoryImpl implements RuntimeAppAccessLogRepositoryShape {
        constructor(
            private readonly databaseService: GlobalDatabaseServiceShape
        ) {}

        async ownedHosts(claims: WorkloadAssertionClaims): Promise<string[]> {
            if (!UUID_SHAPE.test(claims.serviceId)) return []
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
            const hosts = new Set<string>()
            for (const row of ingress) {
                const matcher = row.matcher as { readonly hosts?: unknown }
                if (!Array.isArray(matcher.hosts)) continue
                for (const host of matcher.hosts) {
                    if (typeof host === 'string' && host.trim() !== '') {
                        hosts.add(host.trim().toLowerCase().replace(/\.$/u, ''))
                    }
                }
            }
            for (const row of mapped) {
                if (row.domain.trim() !== '') {
                    hosts.add(serviceDomainHost(row.subdomain, row.domain))
                }
            }
            return [...hosts]
        }

        private conditions(filters: RuntimeAppAccessLogFilters) {
            const { exactHosts, wildcardSuffixes } = hostMatchersOf(filters)
            const hostConditions = [
                ...(exactHosts.length > 0
                    ? [inArray(requestEvents.host, exactHosts)]
                    : []),
                ...wildcardSuffixes.map(
                    (suffix) =>
                        sql`lower(${requestEvents.host}) LIKE ${`%.${suffix}`}`
                ),
            ]
            const clauses = [
                gte(requestEvents.occurredAt, filters.from),
                lte(requestEvents.occurredAt, filters.to),
                hostConditions.length === 0
                    ? sql`false`
                    : or(...hostConditions),
                ...(filters.cursor === null
                    ? []
                    : [
                          or(
                              lt(
                                  requestEvents.occurredAt,
                                  filters.cursor.occurredAt
                              ),
                              and(
                                  eq(
                                      requestEvents.occurredAt,
                                      filters.cursor.occurredAt
                                  ),
                                  lt(requestEvents.id, filters.cursor.id)
                              )
                          ),
                      ]),
            ]
            return and(...clauses)
        }

        async countEvents(
            filters: RuntimeAppAccessLogFilters
        ): Promise<number> {
            const [row] = await this.databaseService.db
                .select({ count: sql<number>`count(*)::int` })
                .from(requestEvents)
                .where(this.conditions(filters))
            return typeof row?.count === 'number'
                ? row.count
                : Number(row?.count ?? 0)
        }

        async listEvents(
            filters: RuntimeAppAccessLogFilters,
            limit: number
        ): Promise<RuntimeAppAccessLogRow[]> {
            const rows = await this.databaseService.db
                .select({
                    id: requestEvents.id,
                    occurredAt: requestEvents.occurredAt,
                    method: requestEvents.method,
                    host: requestEvents.host,
                    path: requestEvents.path,
                    status: requestEvents.status,
                    statusClass: requestEvents.statusClass,
                    durationMs: requestEvents.durationMs,
                    bytes: requestEvents.bytes,
                })
                .from(requestEvents)
                .where(this.conditions(filters))
                .orderBy(desc(requestEvents.occurredAt), desc(requestEvents.id))
                .limit(limit)
            return rows.map((row) => ({
                ...row,
                statusClass: row.statusClass as AccessLogStatusClass,
            }))
        }
    }
}
