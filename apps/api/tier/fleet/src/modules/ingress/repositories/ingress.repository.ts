import { and, eq, inArray, isNull, or, sql } from 'drizzle-orm'
import { Context, Effect } from 'effect'

import { services } from '@deployer/nest-schema/global/project/deployment'
import {
    groupSettings,
    groups,
} from '@deployer/nest-schema/global/project/group'
import {
    trafficPolicyReports,
    type TrafficPolicyReportInsert,
} from '@deployer/nest-schema/global/fleet/index'
import {
    ingressConfigSnapshots,
    ingressRoutes,
    middlewareChainEntries,
    middlewareChains,
    middlewareDefinitions,
    middlewareValues,
    type IngressConfigSnapshotRow,
    type MiddlewareChainEntryRow,
    type MiddlewareChainRow,
    type MiddlewareDefinitionRow,
    type MiddlewareValueRow,
} from '@deployer/nest-schema/global/traefik/ingress'
import {
    ingressLanePublications,
    type IngressLanePublicationRow,
} from '@deployer/nest-schema/global/traefik/index'

import { FleetDb } from '@/core/database/fleet-db'

import type { TrafficPolicyReportView } from '@deployer/shared/core/modules/platform-ingress/services/traffic-policy-report'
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
    listDefinitions() {
        return Effect.gen(function* () {
            const database = yield* FleetDb
            return yield* database.use(
                async (db): Promise<MiddlewareDefinitionRow[]> =>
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
            return yield* database.use(
                async (db): Promise<MiddlewareDefinitionRow | null> => {
                    const rows = await db
                        .select()
                        .from(middlewareDefinitions)
                        .where(eq(middlewareDefinitions.id, id))
                        .limit(1)
                    return rows[0] ?? null
                }
            )
        })
    }

    findDefinitionByName(name: string, scope: MiddlewareScope) {
        return Effect.gen(function* () {
            const database = yield* FleetDb
            return yield* database.use(
                async (db): Promise<MiddlewareDefinitionRow | null> => {
                    const rows = await db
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
                }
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
            return yield* database.use(
                async (db): Promise<MiddlewareDefinitionRow> => {
                    const rows = await db
                        .insert(middlewareDefinitions)
                        .values(values)
                        .returning()
                    const row = rows[0]
                    if (row === undefined) {
                        throw new Error(
                            'middleware_definitions insert returned no row'
                        )
                    }
                    return row
                }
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
            return yield* database.use(
                async (db): Promise<MiddlewareDefinitionRow | null> => {
                    const rows = await db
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
                }
            )
        })
    }

    /** How many chain entries still use a definition; a delete is refused while this is non-zero. */
    countChainUses(definitionId: string) {
        return Effect.gen(function* () {
            const database = yield* FleetDb
            return yield* database.use(async (db): Promise<number> => {
                const rows = await db
                    .select({ count: sql<number>`count(*)` })
                    .from(middlewareChainEntries)
                    .where(
                        eq(middlewareChainEntries.definitionId, definitionId)
                    )
                return rows[0]?.count ?? 0
            })
        })
    }

    deleteDefinition(id: string) {
        return Effect.gen(function* () {
            const database = yield* FleetDb
            return yield* database.use(async (db): Promise<number> => {
                const rows = await db
                    .delete(middlewareDefinitions)
                    .where(eq(middlewareDefinitions.id, id))
                    .returning({ id: middlewareDefinitions.id })
                return rows.length
            })
        })
    }

    listValues(definitionId: string) {
        return Effect.gen(function* () {
            const database = yield* FleetDb
            return yield* database.use(
                async (db): Promise<MiddlewareValueRow[]> =>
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
            return yield* database.use(
                async (db): Promise<MiddlewareValueRow[]> =>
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
            return yield* database.use(
                async (db): Promise<MiddlewareValueRow | null> => {
                    const rows = await db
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
                }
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
            return yield* database.use(
                async (db): Promise<MiddlewareValueRow> => {
                    const rows = await db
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
                        throw new Error(
                            'middleware_values insert returned no row'
                        )
                    }
                    return row
                }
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
            return yield* database.use(
                async (db): Promise<MiddlewareValueRow | null> => {
                    const rows = await db
                        .update(middlewareValues)
                        .set({ ...values, updatedAt: new Date() })
                        .where(eq(middlewareValues.id, id))
                        .returning()
                    return rows[0] ?? null
                }
            )
        })
    }

    listChains() {
        return Effect.gen(function* () {
            const database = yield* FleetDb
            return yield* database.use(
                async (
                    db
                ): Promise<
                    {
                        chain: MiddlewareChainRow
                        entries: MiddlewareChainEntryRow[]
                    }[]
                > => {
                    const chains = await db
                        .select()
                        .from(middlewareChains)
                        .orderBy(middlewareChains.name)
                    const entries = await db
                        .select()
                        .from(middlewareChainEntries)
                        .orderBy(middlewareChainEntries.position)
                    return chains.map((chain) => ({
                        chain,
                        entries: entries.filter(
                            (entry) => entry.chainId === chain.id
                        ),
                    }))
                }
            )
        })
    }

    findChain(id: string) {
        return Effect.gen(function* () {
            const database = yield* FleetDb
            return yield* database.use(
                async (
                    db
                ): Promise<{
                    chain: MiddlewareChainRow
                    entries: MiddlewareChainEntryRow[]
                } | null> => {
                    const chains = await db
                        .select()
                        .from(middlewareChains)
                        .where(eq(middlewareChains.id, id))
                        .limit(1)
                    const chain = chains[0]
                    if (chain === undefined) return null
                    const entries = await db
                        .select()
                        .from(middlewareChainEntries)
                        .where(eq(middlewareChainEntries.chainId, id))
                        .orderBy(middlewareChainEntries.position)
                    return { chain, entries }
                }
            )
        })
    }

    findChainByName(name: string, scope: MiddlewareScope) {
        return Effect.gen(function* () {
            const database = yield* FleetDb
            return yield* database.use(
                async (db): Promise<MiddlewareChainRow | null> => {
                    const rows = await db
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
                }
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
            return yield* database.transaction(
                Effect.gen(function* () {
                    const db = yield* FleetDb
                    return yield* db.use(
                        async (
                            tx
                        ): Promise<{
                            chain: MiddlewareChainRow
                            entries: MiddlewareChainEntryRow[]
                        }> => {
                            const chains = await tx
                                .insert(middlewareChains)
                                .values(values)
                                .returning()
                            const chain = chains[0]
                            if (chain === undefined) {
                                throw new Error(
                                    'middleware_chains insert returned no row'
                                )
                            }
                            if (entries.length === 0) {
                                return { chain, entries: [] }
                            }
                            const inserted = await tx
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
                                    (left, right) =>
                                        left.position - right.position
                                ),
                            }
                        }
                    )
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
            return yield* database.transaction(
                Effect.gen(function* () {
                    const db = yield* FleetDb
                    return yield* db.use(
                        async (
                            tx
                        ): Promise<{
                            chain: MiddlewareChainRow
                            entries: MiddlewareChainEntryRow[]
                        } | null> => {
                            const chains = await tx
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
                                await tx
                                    .delete(middlewareChainEntries)
                                    .where(
                                        eq(middlewareChainEntries.chainId, id)
                                    )
                                if (entries.length > 0) {
                                    await tx
                                        .insert(middlewareChainEntries)
                                        .values(
                                            entries.map((entry, position) => ({
                                                chainId: id,
                                                definitionId:
                                                    entry.definitionId,
                                                position,
                                                overrides: entry.overrides,
                                                enabled: entry.enabled,
                                            }))
                                        )
                                }
                            }

                            const stored = await tx
                                .select()
                                .from(middlewareChainEntries)
                                .where(eq(middlewareChainEntries.chainId, id))
                                .orderBy(middlewareChainEntries.position)
                            return { chain, entries: stored }
                        }
                    )
                })
            )
        })
    }

    deleteChain(id: string) {
        return Effect.gen(function* () {
            const database = yield* FleetDb
            return yield* database.use(async (db): Promise<number> => {
                const rows = await db
                    .delete(middlewareChains)
                    .where(eq(middlewareChains.id, id))
                    .returning({ id: middlewareChains.id })
                return rows.length
            })
        })
    }

    listRoutes() {
        return Effect.gen(function* () {
            const database = yield* FleetDb
            return yield* database.use(
                async (
                    db
                ): Promise<{ route: RouteRow; serviceName: string }[]> => {
                    const routes = await db
                        .select()
                        .from(ingressRoutes)
                        .orderBy(ingressRoutes.name)
                    const names = await db
                        .select({ id: services.id, name: services.name })
                        .from(services)
                    const byId = new Map(
                        names.map((entry) => [entry.id, entry.name])
                    )
                    return routes.map((route) => ({
                        route,
                        serviceName:
                            byId.get(route.serviceId) ?? route.serviceId,
                    }))
                }
            )
        })
    }

    findRoute(id: string) {
        return Effect.gen(function* () {
            const database = yield* FleetDb
            return yield* database.use(
                async (
                    db
                ): Promise<{ route: RouteRow; serviceName: string } | null> => {
                    const rows = await db
                        .select()
                        .from(ingressRoutes)
                        .where(eq(ingressRoutes.id, id))
                        .limit(1)
                    const route = rows[0]
                    if (route === undefined) return null
                    const names = await db
                        .select({ id: services.id, name: services.name })
                        .from(services)
                        .where(eq(services.id, route.serviceId))
                        .limit(1)
                    return {
                        route,
                        serviceName: names[0]?.name ?? route.serviceId,
                    }
                }
            )
        })
    }

    /** The target service exists and belongs to an existing project; returns its name. */
    serviceName(serviceId: string) {
        return Effect.gen(function* () {
            const database = yield* FleetDb
            return yield* database.use(async (db): Promise<string | null> => {
                const rows = await db
                    .select({ name: services.name })
                    .from(services)
                    .where(eq(services.id, serviceId))
                    .limit(1)
                return rows[0]?.name ?? null
            })
        })
    }

    findRouteByName(name: string) {
        return Effect.gen(function* () {
            const database = yield* FleetDb
            return yield* database.use(async (db): Promise<RouteRow | null> => {
                const rows = await db
                    .select()
                    .from(ingressRoutes)
                    .where(eq(ingressRoutes.name, name))
                    .limit(1)
                return rows[0] ?? null
            })
        })
    }

    serviceNames(ids: readonly string[]) {
        if (ids.length === 0) return Effect.succeed(new Map<string, string>())
        return Effect.gen(function* () {
            const database = yield* FleetDb
            return yield* database.use(
                async (db): Promise<Map<string, string>> => {
                    const rows = await db
                        .select({ id: services.id, name: services.name })
                        .from(services)
                        .where(inArray(services.id, [...ids]))
                    return new Map(rows.map((row) => [row.id, row.name]))
                }
            )
        })
    }

    createRoute(values: typeof ingressRoutes.$inferInsert) {
        return Effect.gen(function* () {
            const database = yield* FleetDb
            return yield* database.use(async (db): Promise<RouteRow> => {
                const rows = await db
                    .insert(ingressRoutes)
                    .values(values)
                    .returning()
                const row = rows[0]
                if (row === undefined) {
                    throw new Error('ingress_routes insert returned no row')
                }
                return row
            })
        })
    }

    updateRoute(
        id: string,
        expectedRowVersion: number,
        values: Partial<typeof ingressRoutes.$inferInsert>
    ) {
        return Effect.gen(function* () {
            const database = yield* FleetDb
            return yield* database.use(async (db): Promise<RouteRow | null> => {
                const rows = await db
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
        })
    }

    deleteRoute(id: string) {
        return Effect.gen(function* () {
            const database = yield* FleetDb
            return yield* database.use(async (db): Promise<number> => {
                const rows = await db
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
        })
    }

    listSnapshots(envKind: string | undefined, limit: number) {
        return Effect.gen(function* () {
            const database = yield* FleetDb
            return yield* database.use(
                async (db): Promise<IngressConfigSnapshotRow[]> => {
                    const base = db
                        .select()
                        .from(ingressConfigSnapshots)
                        .orderBy(ingressConfigSnapshots.createdAt)
                        .limit(limit)
                    return envKind === undefined
                        ? await base
                        : await base.where(
                              eq(ingressConfigSnapshots.envKind, envKind)
                          )
                }
            )
        })
    }

    findSnapshot(id: string) {
        return Effect.gen(function* () {
            const database = yield* FleetDb
            return yield* database.use(
                async (db): Promise<IngressConfigSnapshotRow | null> => {
                    const rows = await db
                        .select()
                        .from(ingressConfigSnapshots)
                        .where(eq(ingressConfigSnapshots.id, id))
                        .limit(1)
                    return rows[0] ?? null
                }
            )
        })
    }

    findActiveSnapshot(envKind: string) {
        return Effect.gen(function* () {
            const database = yield* FleetDb
            return yield* database.use(
                async (db): Promise<IngressConfigSnapshotRow | null> => {
                    const rows = await db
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
                }
            )
        })
    }

    findSnapshotByHash(hash: string) {
        return Effect.gen(function* () {
            const database = yield* FleetDb
            return yield* database.use(
                async (db): Promise<IngressConfigSnapshotRow | null> => {
                    const rows = await db
                        .select()
                        .from(ingressConfigSnapshots)
                        .where(eq(ingressConfigSnapshots.hash, hash))
                        .limit(1)
                    return rows[0] ?? null
                }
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
            return yield* database.use(
                async (db): Promise<IngressLanePublicationRow[]> =>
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
    groupPoliciesForServices(
        serviceIds: readonly string[],
        envKind: string
    ) {
        return Effect.gen(function* () {
            const database = yield* FleetDb
            return yield* database.use(
                async (db): Promise<Map<string, BoundaryGroupPolicy>> => {
                    const result = new Map<string, BoundaryGroupPolicy>()
                    if (serviceIds.length === 0) return result
                    const serviceRows = await db
                        .select({
                            serviceId: services.id,
                            groupId: services.groupId,
                        })
                        .from(services)
                        .where(inArray(services.id, [...serviceIds]))
                    const groupIds = [
                        ...new Set(
                            serviceRows
                                .map((row) => row.groupId)
                                .filter(
                                    (id): id is string => id !== null
                                )
                        ),
                    ]
                    if (groupIds.length === 0) return result

                    const groupRows = await db
                        .select({
                            id: groups.id,
                            parentId: groups.parentId,
                        })
                        .from(groups)
                    const parentOf = new Map(
                        groupRows.map((group) => [
                            group.id,
                            group.parentId,
                        ])
                    )
                    const settingRows = await db
                        .select({
                            groupId: groupSettings.groupId,
                            key: groupSettings.key,
                            value: groupSettings.value,
                            enforced: groupSettings.enforced,
                            envKind: groupSettings.envKind,
                        })
                        .from(groupSettings)
                        .where(
                            and(
                                inArray(groupSettings.key, [
                                    ...POLICY_KEYS,
                                ]),
                                // Filter the environment BEFORE enforcing, exactly as the
                                // canonical resolver does: an enforced staging row must not
                                // mask a production value.
                                or(
                                    isNull(groupSettings.envKind),
                                    eq(groupSettings.envKind, envKind)
                                )
                            )
                        )
                    const byGroup = new Map<
                        string,
                        typeof settingRows
                    >()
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
                        const rows = lineage.flatMap(
                            (groupId) =>
                                (byGroup.get(groupId) ?? []).filter(
                                    (row) => row.key === key
                                )
                        )
                        const enforced = rows.filter(
                            (row) => row.enforced
                        )
                        const pool =
                            enforced.length > 0 ? enforced : rows
                        for (const groupId of lineage) {
                            const atGroup = pool.filter(
                                (row) => row.groupId === groupId
                            )
                            const chosen =
                                atGroup.find(
                                    (row) => row.envKind === envKind
                                ) ??
                                atGroup.find(
                                    (row) => row.envKind === null
                                )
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
                        const stanceValue = valueOf(
                            lineage,
                            'network.stance'
                        )
                        const mutualTlsValue = valueOf(
                            lineage,
                            'network.mutualTls'
                        )
                        result.set(row.serviceId, {
                            groupId: row.groupId,
                            stance:
                                stanceValue === 'deny-all'
                                    ? 'deny-all'
                                    : 'allow-inside',
                            mutualTls: mutualTlsValue === true,
                        })
                    }
                    return result
                }
            )
        })
    }

    /**
     * Replace this environment's policy report rows for the given scopes.
     *
     * A report is keyed by `(env, scope, runtime)`. Deleting then inserting in one
     * transaction means republishing updates `updated_at` rather than duplicating rows, and the
     * partial unique indexes stay a backstop.
     */
    recordTrafficPolicyReports(
        reports: readonly TrafficPolicyReportView[]
    ) {
        return Effect.gen(function* () {
            if (reports.length === 0) return
            const database = yield* FleetDb
            yield* database.transaction(
                Effect.gen(function* () {
                    const db = yield* FleetDb
                    yield* db.use(async (tx) => {
                        for (const report of reports) {
                            await tx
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
                                            ? isNull(
                                                  trafficPolicyReports.groupId
                                              )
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
                        await tx.insert(trafficPolicyReports).values(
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
                                    workloadIdentity:
                                        report.workloadIdentity,
                                    enforcementState:
                                        report.enforcementState,
                                    reason: report.reason,
                                })
                            )
                        )
                    })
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
            return yield* database.transaction(
                Effect.gen(function* () {
                    const db = yield* FleetDb
                    return yield* db.use(
                        async (tx): Promise<IngressConfigSnapshotRow> => {
                            for (const lane of input.lanes) {
                                await tx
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
                                await tx
                                    .insert(ingressLanePublications)
                                    .values({
                                        envKind: input.envKind,
                                        lane: lane.lane,
                                        hash: lane.hash,
                                        document: lane.document,
                                        reason: input.reason,
                                        actor: input.actor,
                                        active: true,
                                    })
                            }

                            await tx
                                .update(ingressConfigSnapshots)
                                .set({ active: false })
                                .where(
                                    and(
                                        eq(
                                            ingressConfigSnapshots.envKind,
                                            input.envKind
                                        ),
                                        eq(
                                            ingressConfigSnapshots.active,
                                            true
                                        )
                                    )
                                )
                            const rows = await tx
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
                                throw new Error(
                                    'ingress_config_snapshots insert returned no row'
                                )
                            }
                            return row
                        }
                    )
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
            return yield* database.transaction(
                Effect.gen(function* () {
                    const db = yield* FleetDb
                    return yield* db.use(
                        async (tx): Promise<IngressConfigSnapshotRow> => {
                            await tx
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
                            const rows = await tx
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
                                throw new Error(
                                    'ingress_config_snapshots insert returned no row'
                                )
                            }
                            return row
                        }
                    )
                })
            )
        })
    }

    activateSnapshot(id: string) {
        return Effect.gen(function* () {
            const database = yield* FleetDb
            return yield* database.transaction(
                Effect.gen(function* () {
                    const db = yield* FleetDb
                    return yield* db.use(
                        async (
                            tx
                        ): Promise<IngressConfigSnapshotRow | null> => {
                            const rows = await tx
                                .select()
                                .from(ingressConfigSnapshots)
                                .where(eq(ingressConfigSnapshots.id, id))
                                .limit(1)
                            const snapshot = rows[0]
                            if (snapshot === undefined) return null
                            await tx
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
                            const updated = await tx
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
                                await tx
                                    .update(ingressLanePublications)
                                    .set({ active: false })
                                    .where(
                                        and(
                                            eq(
                                                ingressLanePublications.envKind,
                                                snapshot.envKind
                                            ),
                                            eq(
                                                ingressLanePublications.lane,
                                                lane
                                            ),
                                            eq(
                                                ingressLanePublications.active,
                                                true
                                            )
                                        )
                                    )
                                await tx
                                    .insert(ingressLanePublications)
                                    .values({
                                        envKind: snapshot.envKind,
                                        lane,
                                        hash: entry.hash,
                                        document: entry.document as Record<
                                            string,
                                            unknown
                                        >,
                                        reason: `rollback to snapshot ${id}`,
                                        actor: null,
                                        active: true,
                                    })
                            }
                            return updated[0] ?? null
                        }
                    )
                })
            )
        })
    }

    deleteValue(definitionId: string, valueId: string) {
        return Effect.gen(function* () {
            const database = yield* FleetDb
            return yield* database.use(async (db): Promise<number> => {
                const rows = await db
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
