import { and, desc, eq, inArray, isNull, sql } from 'drizzle-orm'
import { Context, Effect } from 'effect'

import {
    trafficPolicyReports,
    type TrafficPolicyReportInsert,
} from '@deployer/schema/global/fleet/index'
import { ingressLanePublications } from '@deployer/schema/global/traefik/index'
import {
    ingressConfigSnapshots,
    ingressRoutes,
    middlewareChainEntries,
    middlewareChains,
    middlewareDefinitions,
    middlewareValues,
    type MiddlewareValueRow,
} from '@deployer/schema/global/traefik/ingress'
import {
    databaseTransaction,
    storage,
    StorageFailure,
} from '@deployer/shared/core/modules/database/storage'
import {
    PeerReads,
    projectInternalReadsContract,
    requirePeerReads,
} from '@deployer/shared/core/modules/peer-reads/index'
import type { TrafficPolicyReportView } from '@deployer/shared/core/modules/platform-ingress/services/traffic-policy-report/traffic-policy-report'

import { FleetDb } from '@/core/database/fleet-db'

import type { AnyPgColumn } from 'drizzle-orm/pg-core'

export type RouteRow = typeof ingressRoutes.$inferSelect

/** The boundary policy of the group that owns a route's service. */
export type BoundaryGroupPolicy = {
    readonly groupId: string
    readonly stance: 'allow-inside' | 'deny-all'
    readonly mutualTls: boolean
}

const POLICY_KEYS = ['network.stance', 'network.mutualTls'] as const

export type MiddlewareScope = {
    readonly scopeKind: 'global' | 'group' | 'service'
    readonly groupId?: string | null
    readonly serviceId?: string | null
}

/** The `(scope, env)` identity of a value row. A null env kind means every environment. */
export type MiddlewareValueIdentity = MiddlewareScope & {
    readonly definitionId: string
    readonly envKind?: string | null
}

function scopeConditions(
    table: {
        readonly scopeKind: AnyPgColumn
        readonly groupId: AnyPgColumn
        readonly serviceId: AnyPgColumn
    },
    scope: MiddlewareScope
) {
    return [
        eq(table.scopeKind, scope.scopeKind),
        scope.groupId === undefined || scope.groupId === null
            ? isNull(table.groupId)
            : eq(table.groupId, scope.groupId),
        scope.serviceId === undefined || scope.serviceId === null
            ? isNull(table.serviceId)
            : eq(table.serviceId, scope.serviceId),
    ]
}

/**
 * The single data-access layer for middleware definitions and their scoped values.
 *
 * Drizzle only: no rules, no validation, no view mapping. The service owns every decision, so the
 * store stays a place where optimistic concurrency is expressed (`expectedRowVersion`) and not
 * interpreted.
 */
class IngressStoreImpl {
    constructor(private readonly peer?: PeerReads) {}

    listDefinitions() {
        return Effect.gen(function* () {
            const database = yield* FleetDb
            return yield* storage(database, (db) =>
                db
                    .select()
                    .from(middlewareDefinitions)
                    .orderBy(middlewareDefinitions.name)
            )
        })
    }

    findDefinition(id: string) {
        return Effect.gen(function* () {
            const database = yield* FleetDb
            return yield* storage(database, (db) =>
                Effect.gen(function* () {
                    const rows = yield* db
                        .select()
                        .from(middlewareDefinitions)
                        .where(eq(middlewareDefinitions.id, id))
                        .limit(1)
                    return rows[0] ?? null
                })
            )
        })
    }

    findDefinitionByName(name: string, scope: MiddlewareScope) {
        return Effect.gen(function* () {
            const database = yield* FleetDb
            return yield* storage(database, (db) =>
                Effect.gen(function* () {
                    const rows = yield* db
                        .select()
                        .from(middlewareDefinitions)
                        .where(
                            and(
                                eq(middlewareDefinitions.name, name),
                                ...scopeConditions(middlewareDefinitions, scope)
                            )
                        )
                        .limit(1)
                    return rows[0] ?? null
                })
            )
        })
    }

    createDefinition(values: {
        name: string
        kind: string
        scopeKind: MiddlewareScope['scopeKind']
        groupId: string | null
        serviceId: string | null
        description: string | null
        config: Record<string, unknown>
        enabled: boolean
    }) {
        return Effect.gen(function* () {
            const database = yield* FleetDb
            return yield* storage(database, (db) =>
                Effect.gen(function* () {
                    const rows = yield* db
                        .insert(middlewareDefinitions)
                        .values(values)
                        .returning()
                    const row = rows[0]
                    if (row === undefined) {
                        return yield* Effect.fail(
                            new StorageFailure({
                                cause: new Error(
                                    'middleware_definitions insert returned no row'
                                ),
                            })
                        )
                    }
                    return row
                })
            )
        })
    }

    /**
     * `expectedRowVersion` is the etag the caller read: a mismatch updates nothing, so two operators
     * cannot silently overwrite each other.
     */
    updateDefinition(
        id: string,
        expectedRowVersion: number,
        values: {
            name?: string
            description?: string | null
            config?: Record<string, unknown>
            enabled?: boolean
        }
    ) {
        return Effect.gen(function* () {
            const database = yield* FleetDb
            return yield* storage(database, (db) =>
                Effect.gen(function* () {
                    const rows = yield* db
                        .update(middlewareDefinitions)
                        .set({
                            ...values,
                            rowVersion: sql<number>`${middlewareDefinitions.rowVersion} + 1`,
                            updatedAt: new Date(),
                        })
                        .where(
                            and(
                                eq(middlewareDefinitions.id, id),
                                eq(
                                    middlewareDefinitions.rowVersion,
                                    expectedRowVersion
                                )
                            )
                        )
                        .returning()
                    return rows[0] ?? null
                })
            )
        })
    }

    /** How many chain entries still use a definition; a delete is refused while this is non-zero. */
    countChainUses(definitionId: string) {
        return Effect.gen(function* () {
            const database = yield* FleetDb
            return yield* storage(database, (db) =>
                Effect.gen(function* () {
                    const rows = yield* db
                        .select({ count: sql<number>`count(*)` })
                        .from(middlewareChainEntries)
                        .where(
                            eq(middlewareChainEntries.definitionId, definitionId)
                        )
                    return rows[0]?.count ?? 0
                })
            )
        })
    }

    /**
     * How many routes still name a chain in their `chains` array; a delete is refused while this is
     * non-zero. JSONB containment counts the matches in the database instead of loading routes.
     */
    countRouteUses(chainId: string) {
        return Effect.gen(function* () {
            const database = yield* FleetDb
            return yield* storage(database, (db) =>
                Effect.gen(function* () {
                    const rows = yield* db
                        .select({ count: sql<number>`count(*)` })
                        .from(ingressRoutes)
                        .where(
                            sql`${ingressRoutes.chains} @> ${JSON.stringify([chainId])}::jsonb`
                        )
                    return rows[0]?.count ?? 0
                })
            )
        })
    }

    deleteDefinition(id: string) {
        return Effect.gen(function* () {
            const database = yield* FleetDb
            return yield* storage(database, (db) =>
                Effect.gen(function* () {
                    const rows = yield* db
                        .delete(middlewareDefinitions)
                        .where(eq(middlewareDefinitions.id, id))
                        .returning({ id: middlewareDefinitions.id })
                    return rows.length
                })
            )
        })
    }

    listValues(definitionId: string) {
        return Effect.gen(function* () {
            const database = yield* FleetDb
            return yield* storage(database, (db) =>
                db
                    .select()
                    .from(middlewareValues)
                    .where(eq(middlewareValues.definitionId, definitionId))
                    .orderBy(
                        middlewareValues.scopeKind,
                        middlewareValues.createdAt
                    )
            )
        })
    }

    listValuesFor(definitionIds: readonly string[]) {
        if (definitionIds.length === 0) {
            return Effect.succeed([] as MiddlewareValueRow[])
        }
        return Effect.gen(function* () {
            const database = yield* FleetDb
            return yield* storage(database, (db) =>
                db
                    .select()
                    .from(middlewareValues)
                    .where(
                        inArray(middlewareValues.definitionId, [
                            ...definitionIds,
                        ])
                    )
            )
        })
    }

    findValue(identity: MiddlewareValueIdentity) {
        return Effect.gen(function* () {
            const database = yield* FleetDb
            return yield* storage(database, (db) =>
                Effect.gen(function* () {
                    const rows = yield* db
                        .select()
                        .from(middlewareValues)
                        .where(
                            and(
                                eq(
                                    middlewareValues.definitionId,
                                    identity.definitionId
                                ),
                                ...scopeConditions(middlewareValues, identity),
                                identity.envKind === undefined ||
                                    identity.envKind === null
                                    ? isNull(middlewareValues.envKind)
                                    : eq(
                                          middlewareValues.envKind,
                                          identity.envKind
                                      )
                            )
                        )
                        .limit(1)
                    return rows[0] ?? null
                })
            )
        })
    }

    insertValue(
        identity: MiddlewareValueIdentity & {
            config: Record<string, unknown>
            enforced: boolean
        }
    ) {
        return Effect.gen(function* () {
            const database = yield* FleetDb
            return yield* storage(database, (db) =>
                Effect.gen(function* () {
                    const rows = yield* db
                        .insert(middlewareValues)
                        .values({
                            definitionId: identity.definitionId,
                            scopeKind: identity.scopeKind,
                            groupId: identity.groupId ?? null,
                            serviceId: identity.serviceId ?? null,
                            envKind: identity.envKind ?? null,
                            config: identity.config,
                            enforced: identity.enforced,
                        })
                        .returning()
                    const row = rows[0]
                    if (row === undefined) {
                        return yield* Effect.fail(
                            new StorageFailure({
                                cause: new Error(
                                    'middleware_values insert returned no row'
                                ),
                            })
                        )
                    }
                    return row
                })
            )
        })
    }

    updateValue(
        id: string,
        values: {
            config: Record<string, unknown>
            enforced: boolean
        }
    ) {
        return Effect.gen(function* () {
            const database = yield* FleetDb
            return yield* storage(database, (db) =>
                Effect.gen(function* () {
                    const rows = yield* db
                        .update(middlewareValues)
                        .set({ ...values, updatedAt: new Date() })
                        .where(eq(middlewareValues.id, id))
                        .returning()
                    return rows[0] ?? null
                })
            )
        })
    }

    listChains() {
        return Effect.gen(function* () {
            const database = yield* FleetDb
            return yield* storage(database, (db) =>
                Effect.gen(function* () {
                    const chains = yield* db
                        .select()
                        .from(middlewareChains)
                        .orderBy(middlewareChains.name)
                    const entries = yield* db
                        .select()
                        .from(middlewareChainEntries)
                        .orderBy(middlewareChainEntries.position)
                    return chains.map((chain) => ({
                        chain,
                        entries: entries.filter(
                            (entry) => entry.chainId === chain.id
                        ),
                    }))
                })
            )
        })
    }

    findChain(id: string) {
        return Effect.gen(function* () {
            const database = yield* FleetDb
            return yield* storage(database, (db) =>
                Effect.gen(function* () {
                    const chains = yield* db
                        .select()
                        .from(middlewareChains)
                        .where(eq(middlewareChains.id, id))
                        .limit(1)
                    const chain = chains[0]
                    if (chain === undefined) return null
                    const entries = yield* db
                        .select()
                        .from(middlewareChainEntries)
                        .where(eq(middlewareChainEntries.chainId, id))
                        .orderBy(middlewareChainEntries.position)
                    return { chain, entries }
                })
            )
        })
    }

    findChainByName(name: string, scope: MiddlewareScope) {
        return Effect.gen(function* () {
            const database = yield* FleetDb
            return yield* storage(database, (db) =>
                Effect.gen(function* () {
                    const rows = yield* db
                        .select()
                        .from(middlewareChains)
                        .where(
                            and(
                                eq(middlewareChains.name, name),
                                ...scopeConditions(middlewareChains, scope)
                            )
                        )
                        .limit(1)
                    return rows[0] ?? null
                })
            )
        })
    }

    createChain(
        values: {
            name: string
            scopeKind: MiddlewareScope['scopeKind']
            groupId: string | null
            serviceId: string | null
            description: string | null
            enabled: boolean
        },
        entries: readonly {
            definitionId: string
            overrides: Record<string, unknown>
            enabled: boolean
        }[]
    ) {
        return Effect.gen(function* () {
            const database = yield* FleetDb
            return yield* databaseTransaction(database, (tx) =>
                Effect.gen(function* () {
                    const chains = yield* tx
                        .insert(middlewareChains)
                        .values(values)
                        .returning()
                    const chain = chains[0]
                    if (chain === undefined) {
                        return yield* Effect.fail(
                            new StorageFailure({
                                cause: new Error(
                                    'middleware_chains insert returned no row'
                                ),
                            })
                        )
                    }
                    if (entries.length === 0) {
                        return { chain, entries: [] }
                    }
                    const inserted = yield* tx
                        .insert(middlewareChainEntries)
                        .values(
                            entries.map((entry, position) => ({
                                chainId: chain.id,
                                definitionId: entry.definitionId,
                                position,
                                overrides: entry.overrides,
                                enabled: entry.enabled,
                            }))
                        )
                        .returning()
                    return {
                        chain,
                        entries: inserted.sort(
                            (left, right) => left.position - right.position
                        ),
                    }
                })
            )
        })
    }

    updateChain(
        id: string,
        expectedRowVersion: number,
        values: {
            name?: string
            description?: string | null
            enabled?: boolean
        },
        entries:
            | readonly {
                  definitionId: string
                  overrides: Record<string, unknown>
                  enabled: boolean
              }[]
            | undefined
    ) {
        return Effect.gen(function* () {
            const database = yield* FleetDb
            return yield* databaseTransaction(database, (tx) =>
                Effect.gen(function* () {
                    const chains = yield* tx
                        .update(middlewareChains)
                        .set({
                            ...values,
                            rowVersion: sql<number>`${middlewareChains.rowVersion} + 1`,
                            updatedAt: new Date(),
                        })
                        .where(
                            and(
                                eq(middlewareChains.id, id),
                                eq(
                                    middlewareChains.rowVersion,
                                    expectedRowVersion
                                )
                            )
                        )
                        .returning()
                    const chain = chains[0]
                    if (chain === undefined) return null

                    if (entries !== undefined) {
                        yield* tx
                            .delete(middlewareChainEntries)
                            .where(eq(middlewareChainEntries.chainId, id))
                        if (entries.length > 0) {
                            yield* tx
                                .insert(middlewareChainEntries)
                                .values(
                                    entries.map((entry, position) => ({
                                        chainId: id,
                                        definitionId: entry.definitionId,
                                        position,
                                        overrides: entry.overrides,
                                        enabled: entry.enabled,
                                    }))
                                )
                        }
                    }

                    const stored = yield* tx
                        .select()
                        .from(middlewareChainEntries)
                        .where(eq(middlewareChainEntries.chainId, id))
                        .orderBy(middlewareChainEntries.position)
                    return { chain, entries: stored }
                })
            )
        })
    }

    deleteChain(id: string) {
        return Effect.gen(function* () {
            const database = yield* FleetDb
            return yield* storage(database, (db) =>
                Effect.gen(function* () {
                    const rows = yield* db
                        .delete(middlewareChains)
                        .where(eq(middlewareChains.id, id))
                        .returning({ id: middlewareChains.id })
                    return rows.length
                })
            )
        })
    }

    listRoutes() {
        const peerReads = this.peer
        return Effect.gen(function* () {
            const database = yield* FleetDb
            const routes = yield* storage(database, (db) =>
                db
                    .select()
                    .from(ingressRoutes)
                    .orderBy(ingressRoutes.name)
            )
            const peer = yield* requirePeerReads(peerReads)
            const { services } = yield* peer.call(
                'project',
                projectInternalReadsContract,
                (client) => client.serviceCatalog({ limit: 2000 })
            )
            const byId = new Map(
                services.map((service) => [service.id, service.name])
            )
            return routes.map((route) => ({
                route,
                serviceName: byId.get(route.serviceId) ?? route.serviceId,
            }))
        })
    }

    findRoute(id: string) {
        const peerReads = this.peer
        return Effect.gen(function* () {
            const database = yield* FleetDb
            const rows = yield* storage(database, (db) =>
                db
                    .select()
                    .from(ingressRoutes)
                    .where(eq(ingressRoutes.id, id))
                    .limit(1)
            )
            const route = rows[0]
            if (route === undefined) return null
            const peer = yield* requirePeerReads(peerReads)
            const { services } = yield* peer.call(
                'project',
                projectInternalReadsContract,
                (client) => client.serviceRefs({ ids: [route.serviceId] })
            )
            return {
                route,
                serviceName: services[0]?.name ?? route.serviceId,
            }
        })
    }

    /** The target service exists and belongs to an existing project; returns its name. */
    serviceName(serviceId: string) {
        const peerReads = this.peer
        return Effect.gen(function* () {
            const peer = yield* requirePeerReads(peerReads)
            const { services } = yield* peer.call(
                'project',
                projectInternalReadsContract,
                (client) => client.serviceRefs({ ids: [serviceId] })
            )
            return services[0]?.name ?? null
        })
    }

    findRouteByName(name: string) {
        return Effect.gen(function* () {
            const database = yield* FleetDb
            return yield* storage(database, (db) =>
                Effect.gen(function* () {
                    const rows = yield* db
                        .select()
                        .from(ingressRoutes)
                        .where(eq(ingressRoutes.name, name))
                        .limit(1)
                    return rows[0] ?? null
                })
            )
        })
    }

    serviceNames(ids: readonly string[]) {
        const peerReads = this.peer
        return Effect.gen(function* () {
            if (ids.length === 0) return new Map<string, string>()
            const peer = yield* requirePeerReads(peerReads)
            const names = new Map<string, string>()
            for (let index = 0; index < ids.length; index += 500) {
                const { services } = yield* peer.call(
                    'project',
                    projectInternalReadsContract,
                    (client) =>
                        client.serviceRefs({
                            ids: [...ids.slice(index, index + 500)],
                        })
                )
                for (const service of services) {
                    names.set(service.id, service.name)
                }
            }
            return names
        })
    }

    createRoute(values: typeof ingressRoutes.$inferInsert) {
        return Effect.gen(function* () {
            const database = yield* FleetDb
            return yield* storage(database, (db) =>
                Effect.gen(function* () {
                    const rows = yield* db
                        .insert(ingressRoutes)
                        .values(values)
                        .returning()
                    const row = rows[0]
                    if (row === undefined) {
                        return yield* Effect.fail(
                            new StorageFailure({
                                cause: new Error(
                                    'ingress_routes insert returned no row'
                                ),
                            })
                        )
                    }
                    return row
                })
            )
        })
    }

    updateRoute(
        id: string,
        expectedRowVersion: number,
        values: Partial<typeof ingressRoutes.$inferInsert>
    ) {
        return Effect.gen(function* () {
            const database = yield* FleetDb
            return yield* storage(database, (db) =>
                Effect.gen(function* () {
                    const rows = yield* db
                        .update(ingressRoutes)
                        .set({
                            ...values,
                            rowVersion: sql<number>`${ingressRoutes.rowVersion} + 1`,
                            updatedAt: new Date(),
                        })
                        .where(
                            and(
                                eq(ingressRoutes.id, id),
                                eq(ingressRoutes.rowVersion, expectedRowVersion)
                            )
                        )
                        .returning()
                    return rows[0] ?? null
                })
            )
        })
    }

    deleteRoute(id: string) {
        return Effect.gen(function* () {
            const database = yield* FleetDb
            return yield* storage(database, (db) =>
                Effect.gen(function* () {
                    const rows = yield* db
                        .delete(ingressRoutes)
                        .where(
                            and(
                                eq(ingressRoutes.id, id),
                                eq(ingressRoutes.owner, 'operator')
                            )
                        )
                        .returning({ id: ingressRoutes.id })
                    return rows.length
                })
            )
        })
    }

    listSnapshots(envKind: string | undefined, limit: number) {
        return Effect.gen(function* () {
            const database = yield* FleetDb
            return yield* storage(database, (db) => {
                const base = db
                    .select()
                    .from(ingressConfigSnapshots)
                    .orderBy(desc(ingressConfigSnapshots.createdAt))
                    .limit(limit)
                return envKind === undefined
                    ? base
                    : base.where(eq(ingressConfigSnapshots.envKind, envKind))
            })
        })
    }

    findSnapshot(id: string) {
        return Effect.gen(function* () {
            const database = yield* FleetDb
            return yield* storage(database, (db) =>
                Effect.gen(function* () {
                    const rows = yield* db
                        .select()
                        .from(ingressConfigSnapshots)
                        .where(eq(ingressConfigSnapshots.id, id))
                        .limit(1)
                    return rows[0] ?? null
                })
            )
        })
    }

    findActiveSnapshot(envKind: string) {
        return Effect.gen(function* () {
            const database = yield* FleetDb
            return yield* storage(database, (db) =>
                Effect.gen(function* () {
                    const rows = yield* db
                        .select()
                        .from(ingressConfigSnapshots)
                        .where(
                            and(
                                eq(ingressConfigSnapshots.envKind, envKind),
                                eq(ingressConfigSnapshots.active, true)
                            )
                        )
                        .limit(1)
                    return rows[0] ?? null
                })
            )
        })
    }

    findSnapshotByHash(hash: string) {
        return Effect.gen(function* () {
            const database = yield* FleetDb
            return yield* storage(database, (db) =>
                Effect.gen(function* () {
                    const rows = yield* db
                        .select()
                        .from(ingressConfigSnapshots)
                        .where(eq(ingressConfigSnapshots.hash, hash))
                        .limit(1)
                    return rows[0] ?? null
                })
            )
        })
    }

    /**
     * Every active lane document across environments, oldest first.
     *
     * The live-config reader selects the environment (production, else the most recent) and the
     * publish path filters the environment it is replacing; both work from this one read.
     */
    listActiveLanePublications() {
        return Effect.gen(function* () {
            const database = yield* FleetDb
            return yield* storage(database, (db) =>
                db
                    .select()
                    .from(ingressLanePublications)
                    .where(eq(ingressLanePublications.active, true))
                    .orderBy(ingressLanePublications.publishedAt)
            )
        })
    }

    /**
     * The boundary policy (`network.stance`, `network.mutualTls`) of each route's service group.
     *
     * The settings are group values, resolved up the lineage exactly as the runtime resolves
     * them: an enforced row wins, an env-scoped row beats an unscoped one at the same level, and
     * the nearest group wins over an ancestor. A service with no group has no boundary policy
     * (`network.boundary` is group-scoped), so it is absent from the map.
     */
    groupPoliciesForServices(serviceIds: readonly string[], envKind: string) {
        const peerReads = this.peer
        return Effect.gen(function* () {
            const peer = yield* requirePeerReads(peerReads)
            const result = new Map<string, BoundaryGroupPolicy>()
            if (serviceIds.length === 0) return result
            const {
                services: serviceRows,
                groups: groupRows,
                groupSettings: settingRows,
            } = yield* peer.call(
                'project',
                projectInternalReadsContract,
                (client) =>
                    client.fleetRoutingPolicies({
                        serviceIds: [...serviceIds],
                        envKind,
                        keys: [...POLICY_KEYS],
                    })
            )
            const parentOf = new Map(
                groupRows.map((group) => [group.id, group.parentId])
            )
            const byGroup = new Map<string, typeof settingRows>()
            for (const row of settingRows) {
                const list = byGroup.get(row.groupId) ?? []
                list.push(row)
                byGroup.set(row.groupId, list)
            }

            /** Nearest group wins; at one group, the env row beats the null row. */
            const valueOf = (
                lineage: readonly string[],
                key: (typeof POLICY_KEYS)[number]
            ): unknown => {
                const rows = lineage.flatMap((groupId) =>
                    (byGroup.get(groupId) ?? []).filter(
                        (row) => row.key === key
                    )
                )
                const enforced = rows.filter((row) => row.enforced)
                const pool = enforced.length > 0 ? enforced : rows
                for (const groupId of lineage) {
                    const atGroup = pool.filter(
                        (row) => row.groupId === groupId
                    )
                    const chosen =
                        atGroup.find((row) => row.envKind === envKind) ??
                        atGroup.find((row) => row.envKind === null)
                    if (chosen !== undefined) return chosen.value
                }
                return undefined
            }

            for (const row of serviceRows) {
                if (row.groupId === null) continue
                const lineage: string[] = []
                const seen = new Set<string>()
                let current: string | null = row.groupId
                while (
                    current !== null &&
                    !seen.has(current) &&
                    lineage.length < 32
                ) {
                    seen.add(current)
                    lineage.push(current)
                    current = parentOf.get(current) ?? null
                }
                const stanceValue = valueOf(lineage, 'network.stance')
                const mutualTlsValue = valueOf(lineage, 'network.mutualTls')
                result.set(row.id, {
                    groupId: row.groupId,
                    stance:
                        stanceValue === 'deny-all'
                            ? 'deny-all'
                            : 'allow-inside',
                    mutualTls: mutualTlsValue === true,
                })
            }
            return result
        })
    }

    /**
     * Replace this environment's policy report rows for the given scopes.
     *
     * A report is keyed by `(env, scope, runtime)`. Deleting then inserting in one
     * transaction means republishing updates `updated_at` rather than duplicating rows, and the
     * partial unique indexes stay a backstop.
     */
    recordTrafficPolicyReports(reports: readonly TrafficPolicyReportView[]) {
        return Effect.gen(function* () {
            if (reports.length === 0) return
            const database = yield* FleetDb
            yield* databaseTransaction(database, (tx) =>
                Effect.gen(function* () {
                    for (const report of reports) {
                        yield* tx
                            .delete(trafficPolicyReports)
                            .where(
                                and(
                                    eq(
                                        trafficPolicyReports.envKind,
                                        report.envKind
                                    ),
                                    eq(
                                        trafficPolicyReports.scopeKind,
                                        report.scopeKind
                                    ),
                                    eq(
                                        trafficPolicyReports.runtimeKind,
                                        report.runtimeKind
                                    ),
                                    report.groupId === null
                                        ? isNull(trafficPolicyReports.groupId)
                                        : eq(
                                              trafficPolicyReports.groupId,
                                              report.groupId
                                          ),
                                    report.serviceId === null
                                        ? isNull(
                                              trafficPolicyReports.serviceId
                                          )
                                        : eq(
                                              trafficPolicyReports.serviceId,
                                              report.serviceId
                                          )
                                )
                            )
                    }
                    yield* tx.insert(trafficPolicyReports).values(
                        reports.map(
                            (report): TrafficPolicyReportInsert => ({
                                envKind: report.envKind,
                                scopeKind: report.scopeKind,
                                groupId: report.groupId,
                                serviceId: report.serviceId,
                                runtimeKind: report.runtimeKind,
                                stance: report.stance,
                                mutualTls: report.mutualTls,
                                ingressEnforced: report.ingressEnforced,
                                workloadIdentity: report.workloadIdentity,
                                enforcementState: report.enforcementState,
                                reason: report.reason,
                            })
                        )
                    )
                })
            )
        })
    }

    /**
     * Replace an environment's active lane documents AND record the audit snapshot in one
     * transaction: either the edge serves the new documents and the audit exists, or neither
     * changed. The partial unique index is the backstop if two publishes race.
     */
    publishLanePublications(input: {
        envKind: string
        hash: string
        content: Record<string, unknown>
        reason: string
        actor: string | null
        lanes: readonly {
            lane: string
            hash: string
            document: Record<string, unknown>
        }[]
    }) {
        return Effect.gen(function* () {
            const database = yield* FleetDb
            return yield* databaseTransaction(database, (tx) =>
                Effect.gen(function* () {
                    for (const lane of input.lanes) {
                        yield* tx
                            .update(ingressLanePublications)
                            .set({ active: false })
                            .where(
                                and(
                                    eq(
                                        ingressLanePublications.envKind,
                                        input.envKind
                                    ),
                                    eq(
                                        ingressLanePublications.lane,
                                        lane.lane
                                    ),
                                    eq(
                                        ingressLanePublications.active,
                                        true
                                    )
                                )
                            )
                        yield* tx.insert(ingressLanePublications).values({
                            envKind: input.envKind,
                            lane: lane.lane,
                            hash: lane.hash,
                            document: lane.document,
                            reason: input.reason,
                            actor: input.actor,
                            active: true,
                        })
                    }

                    yield* tx
                        .update(ingressConfigSnapshots)
                        .set({ active: false })
                        .where(
                            and(
                                eq(
                                    ingressConfigSnapshots.envKind,
                                    input.envKind
                                ),
                                eq(ingressConfigSnapshots.active, true)
                            )
                        )
                    const rows = yield* tx
                        .insert(ingressConfigSnapshots)
                        .values({
                            envKind: input.envKind,
                            hash: input.hash,
                            content: input.content,
                            reason: input.reason,
                            actor: input.actor,
                            source: 'publish',
                            active: true,
                        })
                        .returning()
                    const row = rows[0]
                    if (row === undefined) {
                        return yield* Effect.fail(
                            new StorageFailure({
                                cause: new Error(
                                    'ingress_config_snapshots insert returned no row'
                                ),
                            })
                        )
                    }
                    return row
                })
            )
        })
    }

    /** Make one new snapshot the environment's active document, in one transaction. */
    publishSnapshot(input: {
        envKind: string
        hash: string
        content: Record<string, unknown>
        reason: string
        actor: string | null
    }) {
        return Effect.gen(function* () {
            const database = yield* FleetDb
            return yield* databaseTransaction(database, (tx) =>
                Effect.gen(function* () {
                    yield* tx
                        .update(ingressConfigSnapshots)
                        .set({ active: false })
                        .where(
                            and(
                                eq(
                                    ingressConfigSnapshots.envKind,
                                    input.envKind
                                ),
                                eq(ingressConfigSnapshots.active, true)
                            )
                        )
                    const rows = yield* tx
                        .insert(ingressConfigSnapshots)
                        .values({
                            envKind: input.envKind,
                            hash: input.hash,
                            content: input.content,
                            reason: input.reason,
                            actor: input.actor,
                            source: 'publish',
                            active: true,
                        })
                        .returning()
                    const row = rows[0]
                    if (row === undefined) {
                        return yield* Effect.fail(
                            new StorageFailure({
                                cause: new Error(
                                    'ingress_config_snapshots insert returned no row'
                                ),
                            })
                        )
                    }
                    return row
                })
            )
        })
    }

    activateSnapshot(id: string) {
        return Effect.gen(function* () {
            const database = yield* FleetDb
            return yield* databaseTransaction(database, (tx) =>
                Effect.gen(function* () {
                    const rows = yield* tx
                        .select()
                        .from(ingressConfigSnapshots)
                        .where(eq(ingressConfigSnapshots.id, id))
                        .limit(1)
                    const snapshot = rows[0]
                    if (snapshot === undefined) return null
                    yield* tx
                        .update(ingressConfigSnapshots)
                        .set({ active: false })
                        .where(
                            and(
                                eq(
                                    ingressConfigSnapshots.envKind,
                                    snapshot.envKind
                                ),
                                eq(ingressConfigSnapshots.active, true)
                            )
                        )
                    const updated = yield* tx
                        .update(ingressConfigSnapshots)
                        .set({ active: true, source: 'rollback' })
                        .where(eq(ingressConfigSnapshots.id, id))
                        .returning()
                    // The live Traefik config reads `ingress_lane_publications`,
                    // not the snapshot. A rollback that only flips the snapshot
                    // would report the old document while the edge keeps serving
                    // the new one. Restore the lane rows in the same transaction.
                    const content = snapshot.content as {
                        readonly lanes?: Record<
                            string,
                            {
                                readonly hash?: unknown
                                readonly document?: unknown
                            }
                        >
                    }
                    for (const [lane, entry] of Object.entries(
                        content.lanes ?? {}
                    )) {
                        if (
                            typeof entry.hash !== 'string' ||
                            typeof entry.document !== 'object' ||
                            entry.document === null
                        ) {
                            continue
                        }
                        yield* tx
                            .update(ingressLanePublications)
                            .set({ active: false })
                            .where(
                                and(
                                    eq(
                                        ingressLanePublications.envKind,
                                        snapshot.envKind
                                    ),
                                    eq(ingressLanePublications.lane, lane),
                                    eq(ingressLanePublications.active, true)
                                )
                            )
                        yield* tx.insert(ingressLanePublications).values({
                            envKind: snapshot.envKind,
                            lane,
                            hash: entry.hash,
                            document: entry.document as Record<string, unknown>,
                            reason: `rollback to snapshot ${id}`,
                            actor: null,
                            active: true,
                        })
                    }
                    return updated[0] ?? null
                })
            )
        })
    }

    deleteValue(definitionId: string, valueId: string) {
        return Effect.gen(function* () {
            const database = yield* FleetDb
            return yield* storage(database, (db) =>
                Effect.gen(function* () {
                    const rows = yield* db
                        .delete(middlewareValues)
                        .where(
                            and(
                                eq(middlewareValues.id, valueId),
                                eq(middlewareValues.definitionId, definitionId)
                            )
                        )
                        .returning({ id: middlewareValues.id })
                    return rows.length
                })
            )
        })
    }
}

export type IngressStoreShape = IngressStoreImpl

export class IngressStore extends Context.Service<
    IngressStore,
    IngressStoreShape
>()('fleet/IngressStore') {
    static readonly live = IngressStoreImpl
}
