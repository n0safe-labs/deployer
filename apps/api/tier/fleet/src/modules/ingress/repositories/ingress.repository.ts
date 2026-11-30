import { and, eq, inArray, isNull, sql } from 'drizzle-orm'
import type { AnyPgColumn } from 'drizzle-orm/pg-core'
import { Context, Effect } from 'effect'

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
import { services } from '@deployer/nest-schema/global/project/deployment'

import { FleetDb } from '@/core/database/fleet-db'

export type RouteRow = typeof ingressRoutes.$inferSelect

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
                        throw new Error('middleware_definitions insert returned no row')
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
                return Number(rows[0]?.count ?? 0)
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

    insertValue(identity: MiddlewareValueIdentity & {
        config: Record<string, unknown>
        enforced: boolean
    }) {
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
                        throw new Error('middleware_values insert returned no row')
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
                        serviceName: byId.get(route.serviceId) ?? route.serviceId,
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
            return yield* database.use(
                async (db): Promise<string | null> => {
                    const rows = await db
                        .select({ name: services.name })
                        .from(services)
                        .where(eq(services.id, serviceId))
                        .limit(1)
                    return rows[0]?.name ?? null
                }
            )
        })
    }

    findRouteByName(name: string) {
        return Effect.gen(function* () {
            const database = yield* FleetDb
            return yield* database.use(
                async (db): Promise<RouteRow | null> => {
                    const rows = await db
                        .select()
                        .from(ingressRoutes)
                        .where(eq(ingressRoutes.name, name))
                        .limit(1)
                    return rows[0] ?? null
                }
            )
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
            return yield* database.use(
                async (db): Promise<RouteRow | null> => {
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
                                eq(
                                    ingressRoutes.rowVersion,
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

    activateSnapshot(id: string) {
        return Effect.gen(function* () {
            const database = yield* FleetDb
            return yield* database.transaction(
                Effect.gen(function* () {
                    const db = yield* FleetDb
                    return yield* db.use(
                        async (tx): Promise<IngressConfigSnapshotRow | null> => {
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
                                        eq(
                                            ingressConfigSnapshots.active,
                                            true
                                        )
                                    )
                                )
                            const updated = await tx
                                .update(ingressConfigSnapshots)
                                .set({ active: true, source: 'rollback' })
                                .where(eq(ingressConfigSnapshots.id, id))
                                .returning()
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
