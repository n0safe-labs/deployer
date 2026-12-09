import { and, desc, eq, sql } from 'drizzle-orm'
import { Context, Effect } from 'effect'

import type { DbError } from '@deployer/effect-infra'
import {
    projects,
    services,
} from '@deployer/nest-schema/global/project/deployment'
import {
    edgeFunctionDeployments,
    edgeFunctionVersions,
    edgeFunctions,
    type EdgeFunctionDeployAction,
    type EdgeFunctionDeploymentOutcome,
    type EdgeFunctionDeploymentRow,
    type EdgeFunctionEnvRef,
    type EdgeFunctionReasonCode,
    type EdgeFunctionRow,
    type EdgeFunctionSourceKind,
    type EdgeFunctionVersionRow,
} from '@deployer/nest-schema/global/runtime/edge-function'
import type { GlobalDatabase } from '@deployer/shared/core/modules/database/services/global-database.service'

import {
    RuntimeDatabasePort,
    RuntimeDb,
} from '../../../core/database/runtime-db'
import { snapshotOf } from '../edge.rules'

export type EdgeFunctionRepositoryRequirements = RuntimeDb | RuntimeDatabasePort

export type EdgeFunctionCreateInput = {
    readonly organizationId: string
    readonly projectId: string
    readonly serviceId: string | null
    readonly name: string
    readonly slug: string
    readonly runtime: string
    readonly route: string
    readonly domain: string
    readonly sourceKind: EdgeFunctionSourceKind
    readonly source: string
    readonly envRefs: readonly EdgeFunctionEnvRef[]
    readonly createdBy: string | null
}

export type EdgeFunctionUpdateInput = {
    readonly name?: string
    readonly runtime?: string
    readonly route?: string
    readonly domain?: string
    readonly sourceKind?: EdgeFunctionSourceKind
    readonly source?: string
    readonly envRefs?: readonly EdgeFunctionEnvRef[]
    readonly updatedBy?: string | null
}

export type EdgeFunctionDeploymentCreateInput = {
    readonly functionId: string
    readonly version: number
    readonly action: EdgeFunctionDeployAction
    readonly outcome: EdgeFunctionDeploymentOutcome
    readonly reasonCode: EdgeFunctionReasonCode | null
    readonly detail: Record<string, unknown>
    readonly actor: string | null
}

export type EdgeFunctionRepositoryShape = {
    readonly list: (filter: {
        readonly organizationId: string
        readonly projectId?: string
        readonly serviceId?: string
        readonly limit: number
    }) => Effect.Effect<
        EdgeFunctionRow[],
        DbError,
        EdgeFunctionRepositoryRequirements
    >
    readonly find: (
        id: string,
        organizationId: string
    ) => Effect.Effect<
        EdgeFunctionRow | null,
        DbError,
        EdgeFunctionRepositoryRequirements
    >
    readonly findBySlug: (
        projectId: string,
        slug: string
    ) => Effect.Effect<
        EdgeFunctionRow | null,
        DbError,
        EdgeFunctionRepositoryRequirements
    >
    readonly findProjectScope: (
        projectId: string
    ) => Effect.Effect<
        { readonly organizationId: string } | null,
        DbError,
        EdgeFunctionRepositoryRequirements
    >
    readonly findServiceScope: (
        serviceId: string
    ) => Effect.Effect<
        { readonly projectId: string; readonly organizationId: string } | null,
        DbError,
        EdgeFunctionRepositoryRequirements
    >
    readonly create: (
        input: EdgeFunctionCreateInput
    ) => Effect.Effect<
        EdgeFunctionRow,
        DbError,
        EdgeFunctionRepositoryRequirements
    >
    /** Null when the row is gone or its `rowVersion` is not the expected one. */
    readonly update: (
        id: string,
        expectedRowVersion: number,
        patch: EdgeFunctionUpdateInput,
        bumpVersion: boolean
    ) => Effect.Effect<
        EdgeFunctionRow | null,
        DbError,
        EdgeFunctionRepositoryRequirements
    >
    readonly remove: (
        id: string,
        organizationId: string
    ) => Effect.Effect<boolean, DbError, EdgeFunctionRepositoryRequirements>
    readonly listVersions: (
        functionId: string
    ) => Effect.Effect<
        EdgeFunctionVersionRow[],
        DbError,
        EdgeFunctionRepositoryRequirements
    >
    readonly findVersion: (
        functionId: string,
        version: number
    ) => Effect.Effect<
        EdgeFunctionVersionRow | null,
        DbError,
        EdgeFunctionRepositoryRequirements
    >
    readonly deployedVersions: (
        functionId: string
    ) => Effect.Effect<
        ReadonlySet<number>,
        DbError,
        EdgeFunctionRepositoryRequirements
    >
    readonly createDeployment: (
        input: EdgeFunctionDeploymentCreateInput
    ) => Effect.Effect<
        EdgeFunctionDeploymentRow,
        DbError,
        EdgeFunctionRepositoryRequirements
    >
    readonly listDeployments: (
        functionId: string,
        limit: number
    ) => Effect.Effect<
        EdgeFunctionDeploymentRow[],
        DbError,
        EdgeFunctionRepositoryRequirements
    >
    /** Only a confirmed deploy advances the pointer. */
    readonly markDeployed: (
        id: string,
        version: number,
        at: Date
    ) => Effect.Effect<void, DbError, EdgeFunctionRepositoryRequirements>
}

export class EdgeFunctionRepositoryImpl implements EdgeFunctionRepositoryShape {
    private use<A>(
        run: (db: GlobalDatabase) => Promise<A>
    ): Effect.Effect<A, DbError, EdgeFunctionRepositoryRequirements> {
        return Effect.gen(function* () {
            const database = yield* RuntimeDb
            return yield* database.use(run)
        })
    }

    list(
        filter: Parameters<EdgeFunctionRepositoryShape['list']>[0]
    ): ReturnType<EdgeFunctionRepositoryShape['list']> {
        return this.use(async (db) => {
            const conditions = [
                eq(edgeFunctions.organizationId, filter.organizationId),
                ...(filter.projectId === undefined
                    ? []
                    : [eq(edgeFunctions.projectId, filter.projectId)]),
                ...(filter.serviceId === undefined
                    ? []
                    : [eq(edgeFunctions.serviceId, filter.serviceId)]),
            ]
            return db
                .select()
                .from(edgeFunctions)
                .where(and(...conditions))
                .orderBy(desc(edgeFunctions.createdAt))
                .limit(filter.limit)
        })
    }

    find(
        id: string,
        organizationId: string
    ): ReturnType<EdgeFunctionRepositoryShape['find']> {
        return this.use(async (db) => {
            const [row] = await db
                .select()
                .from(edgeFunctions)
                .where(
                    and(
                        eq(edgeFunctions.id, id),
                        eq(edgeFunctions.organizationId, organizationId)
                    )
                )
                .limit(1)
            return row ?? null
        })
    }

    findBySlug(
        projectId: string,
        slug: string
    ): ReturnType<EdgeFunctionRepositoryShape['findBySlug']> {
        return this.use(async (db) => {
            const [row] = await db
                .select()
                .from(edgeFunctions)
                .where(
                    and(
                        eq(edgeFunctions.projectId, projectId),
                        eq(edgeFunctions.slug, slug)
                    )
                )
                .limit(1)
            return row ?? null
        })
    }

    findProjectScope(
        projectId: string
    ): ReturnType<EdgeFunctionRepositoryShape['findProjectScope']> {
        return this.use(async (db) => {
            const [row] = await db
                .select({ organizationId: projects.organizationId })
                .from(projects)
                .where(eq(projects.id, projectId))
                .limit(1)
            return row ?? null
        })
    }

    findServiceScope(
        serviceId: string
    ): ReturnType<EdgeFunctionRepositoryShape['findServiceScope']> {
        return this.use(async (db) => {
            const [row] = await db
                .select({
                    projectId: services.projectId,
                    organizationId: services.organizationId,
                })
                .from(services)
                .where(eq(services.id, serviceId))
                .limit(1)
            return row ?? null
        })
    }

    create(
        input: EdgeFunctionCreateInput
    ): ReturnType<EdgeFunctionRepositoryShape['create']> {
        return this.use((db) =>
            db.transaction(async (tx) => {
                const [row] = await tx
                    .insert(edgeFunctions)
                    .values({
                        organizationId: input.organizationId,
                        projectId: input.projectId,
                        serviceId: input.serviceId,
                        name: input.name,
                        slug: input.slug,
                        runtime: input.runtime,
                        route: input.route,
                        domain: input.domain,
                        sourceKind: input.sourceKind,
                        source: input.source,
                        envRefs: [...input.envRefs],
                        createdBy: input.createdBy,
                        updatedBy: input.createdBy,
                    })
                    .returning()
                if (row === undefined) {
                    throw new Error('edge function write returned no row')
                }
                // Version 1 exists before the first deploy so a later rollback
                // can always name the definition the function was created with.
                const snapshot = snapshotOf(row)
                await tx.insert(edgeFunctionVersions).values({
                    functionId: row.id,
                    version: row.version,
                    runtime: snapshot.runtime,
                    route: snapshot.route,
                    domain: snapshot.domain,
                    sourceKind: snapshot.sourceKind,
                    source: snapshot.source,
                    envRefs: [...snapshot.envRefs],
                    createdBy: input.createdBy,
                })
                return row
            })
        )
    }

    update(
        id: string,
        expectedRowVersion: number,
        patch: EdgeFunctionUpdateInput,
        bumpVersion: boolean
    ): ReturnType<EdgeFunctionRepositoryShape['update']> {
        return this.use((db) =>
            db.transaction(async (tx) => {
                const [row] = await tx
                    .update(edgeFunctions)
                    .set({
                        ...(patch.name === undefined
                            ? {}
                            : { name: patch.name }),
                        ...(patch.runtime === undefined
                            ? {}
                            : { runtime: patch.runtime }),
                        ...(patch.route === undefined
                            ? {}
                            : { route: patch.route }),
                        ...(patch.domain === undefined
                            ? {}
                            : { domain: patch.domain }),
                        ...(patch.sourceKind === undefined
                            ? {}
                            : { sourceKind: patch.sourceKind }),
                        ...(patch.source === undefined
                            ? {}
                            : { source: patch.source }),
                        ...(patch.envRefs === undefined
                            ? {}
                            : { envRefs: [...patch.envRefs] }),
                        ...(patch.updatedBy === undefined
                            ? {}
                            : { updatedBy: patch.updatedBy }),
                        ...(bumpVersion
                            ? {
                                  version: sql`${edgeFunctions.version} + 1`,
                              }
                            : {}),
                        rowVersion: expectedRowVersion + 1,
                        updatedAt: new Date(),
                    })
                    .where(
                        and(
                            eq(edgeFunctions.id, id),
                            eq(edgeFunctions.rowVersion, expectedRowVersion)
                        )
                    )
                    .returning()
                if (row === undefined) return null
                if (bumpVersion) {
                    const snapshot = snapshotOf(row)
                    await tx.insert(edgeFunctionVersions).values({
                        functionId: row.id,
                        version: row.version,
                        runtime: snapshot.runtime,
                        route: snapshot.route,
                        domain: snapshot.domain,
                        sourceKind: snapshot.sourceKind,
                        source: snapshot.source,
                        envRefs: [...snapshot.envRefs],
                        createdBy: patch.updatedBy ?? null,
                    })
                }
                return row
            })
        )
    }

    remove(
        id: string,
        organizationId: string
    ): ReturnType<EdgeFunctionRepositoryShape['remove']> {
        return this.use(async (db) => {
            const rows = await db
                .delete(edgeFunctions)
                .where(
                    and(
                        eq(edgeFunctions.id, id),
                        eq(edgeFunctions.organizationId, organizationId)
                    )
                )
                .returning({ id: edgeFunctions.id })
            return rows.length > 0
        })
    }

    listVersions(
        functionId: string
    ): ReturnType<EdgeFunctionRepositoryShape['listVersions']> {
        return this.use((db) =>
            db
                .select()
                .from(edgeFunctionVersions)
                .where(eq(edgeFunctionVersions.functionId, functionId))
                .orderBy(desc(edgeFunctionVersions.version))
        )
    }

    findVersion(
        functionId: string,
        version: number
    ): ReturnType<EdgeFunctionRepositoryShape['findVersion']> {
        return this.use(async (db) => {
            const [row] = await db
                .select()
                .from(edgeFunctionVersions)
                .where(
                    and(
                        eq(edgeFunctionVersions.functionId, functionId),
                        eq(edgeFunctionVersions.version, version)
                    )
                )
                .limit(1)
            return row ?? null
        })
    }

    deployedVersions(
        functionId: string
    ): ReturnType<EdgeFunctionRepositoryShape['deployedVersions']> {
        return this.use(async (db) => {
            const rows = await db
                .select({ version: edgeFunctionDeployments.version })
                .from(edgeFunctionDeployments)
                .where(
                    and(
                        eq(edgeFunctionDeployments.functionId, functionId),
                        eq(edgeFunctionDeployments.outcome, 'deployed')
                    )
                )
            return new Set(rows.map((row) => row.version))
        })
    }

    createDeployment(
        input: EdgeFunctionDeploymentCreateInput
    ): ReturnType<EdgeFunctionRepositoryShape['createDeployment']> {
        return this.use(async (db) => {
            const [row] = await db
                .insert(edgeFunctionDeployments)
                .values({
                    functionId: input.functionId,
                    version: input.version,
                    action: input.action,
                    outcome: input.outcome,
                    reasonCode: input.reasonCode,
                    detail: input.detail,
                    actor: input.actor,
                })
                .returning()
            if (row === undefined) {
                throw new Error(
                    'edge function deployment write returned no row'
                )
            }
            return row
        })
    }

    listDeployments(
        functionId: string,
        limit: number
    ): ReturnType<EdgeFunctionRepositoryShape['listDeployments']> {
        return this.use((db) =>
            db
                .select()
                .from(edgeFunctionDeployments)
                .where(eq(edgeFunctionDeployments.functionId, functionId))
                .orderBy(desc(edgeFunctionDeployments.createdAt))
                .limit(limit)
        )
    }

    markDeployed(
        id: string,
        version: number,
        at: Date
    ): ReturnType<EdgeFunctionRepositoryShape['markDeployed']> {
        return this.use(async (db) => {
            await db
                .update(edgeFunctions)
                .set({
                    deployedVersion: version,
                    deployedAt: at,
                    updatedAt: at,
                })
                .where(eq(edgeFunctions.id, id))
        })
    }
}

export class EdgeFunctionRepository extends Context.Service<
    EdgeFunctionRepository,
    EdgeFunctionRepositoryShape
>()('runtime/EdgeFunctionRepository') {
    static readonly live = EdgeFunctionRepositoryImpl
}
