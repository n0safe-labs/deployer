import { and, desc, eq } from 'drizzle-orm'
import { Context, Effect } from 'effect'

import {
    cdnConfigurations,
    cdnPurges,
    type CdnCacheRule,
    type CdnConfigurationRow,
    type CdnProvider,
    type CdnPurgeKind,
    type CdnPurgeOutcome,
    type CdnPurgeReasonCode,
    type CdnPurgeRow,
} from '@deployer/schema/global/runtime/cdn'
import type { GlobalDatabase } from '@deployer/shared/core/modules/database/services/global-database.service'
import {
    DatabasePort,
    StorageFailure,
    storage,
} from '@deployer/shared/core/modules/database/storage'
import {
    PeerReads,
    fleetInternalReadsContract,
    projectInternalReadsContract,
    requirePeerReads,
} from '@deployer/shared/core/modules/peer-reads/index'
import type { PublishedLaneDocument } from '@deployer/shared/core/modules/traefik/services/published-ingress/published-ingress'

export type CdnRepositoryRequirements = DatabasePort

export type CdnConfigurationCreateInput = {
    readonly organizationId: string
    readonly projectId: string | null
    readonly host: string
    readonly provider: CdnProvider
    readonly defaultTtlSeconds: number
    readonly cacheRules: readonly CdnCacheRule[]
    readonly enabled: boolean
    readonly createdBy: string | null
}

export type CdnConfigurationUpdateInput = {
    readonly provider?: CdnProvider
    readonly defaultTtlSeconds?: number
    readonly cacheRules?: readonly CdnCacheRule[]
    readonly enabled?: boolean
    readonly updatedBy?: string | null
}

export type CdnPurgeCreateInput = {
    readonly configId: string
    readonly kind: CdnPurgeKind
    readonly targets: readonly string[]
    readonly outcome: CdnPurgeOutcome
    readonly reasonCode: CdnPurgeReasonCode | null
    readonly detail: Record<string, unknown>
    readonly actor: string | null
}

export type CdnRepositoryShape = {
    readonly list: (filter: {
        readonly organizationId: string
        readonly projectId?: string
        readonly limit: number
    }) => Effect.Effect<
        CdnConfigurationRow[],
        StorageFailure,
        CdnRepositoryRequirements
    >
    readonly find: (
        id: string,
        organizationId: string
    ) => Effect.Effect<
        CdnConfigurationRow | null,
        StorageFailure,
        CdnRepositoryRequirements
    >
    readonly findByHost: (
        organizationId: string,
        host: string
    ) => Effect.Effect<
        CdnConfigurationRow | null,
        StorageFailure,
        CdnRepositoryRequirements
    >
    readonly findProjectScope: (
        projectId: string
    ) => Effect.Effect<
        { readonly organizationId: string } | null,
        StorageFailure,
        CdnRepositoryRequirements
    >
    readonly create: (
        input: CdnConfigurationCreateInput
    ) => Effect.Effect<CdnConfigurationRow, StorageFailure, CdnRepositoryRequirements>
    /** Null when the row is gone or its `rowVersion` is not the expected one. */
    readonly update: (
        id: string,
        expectedRowVersion: number,
        patch: CdnConfigurationUpdateInput
    ) => Effect.Effect<
        CdnConfigurationRow | null,
        StorageFailure,
        CdnRepositoryRequirements
    >
    readonly remove: (
        id: string,
        organizationId: string
    ) => Effect.Effect<boolean, StorageFailure, CdnRepositoryRequirements>
    readonly createPurge: (
        input: CdnPurgeCreateInput
    ) => Effect.Effect<CdnPurgeRow, StorageFailure, CdnRepositoryRequirements>
    readonly listPurges: (
        configId: string,
        limit: number
    ) => Effect.Effect<CdnPurgeRow[], StorageFailure, CdnRepositoryRequirements>
    /**
     * READ-ONLY view of the one ingress's active dataplane. The CDN never
     * publishes here; it only answers which hosts already exist.
     */
    readonly activeIngressDocuments: () => Effect.Effect<
        readonly PublishedLaneDocument[],
        StorageFailure,
        CdnRepositoryRequirements
    >
}

export class CdnRepositoryImpl implements CdnRepositoryShape {
    constructor(private readonly peer?: PeerReads) {}

    private use<A, E>(
        run: (db: GlobalDatabase) => Effect.Effect<A, E>
    ): Effect.Effect<A, StorageFailure, DatabasePort> {
        return Effect.gen(function* () {
            const database = yield* DatabasePort
            return yield* storage(database, run)
        })
    }

    list(
        filter: Parameters<CdnRepositoryShape['list']>[0]
    ): ReturnType<CdnRepositoryShape['list']> {
        return this.use((db) =>
            Effect.gen(function* () {
                const conditions = [
                    eq(cdnConfigurations.organizationId, filter.organizationId),
                    ...(filter.projectId === undefined
                        ? []
                        : [eq(cdnConfigurations.projectId, filter.projectId)]),
                ]
                return yield* db
                    .select()
                    .from(cdnConfigurations)
                    .where(and(...conditions))
                    .orderBy(desc(cdnConfigurations.createdAt))
                    .limit(filter.limit)
            })
        )
    }

    find(
        id: string,
        organizationId: string
    ): ReturnType<CdnRepositoryShape['find']> {
        return this.use((db) =>
            Effect.gen(function* () {
                const [row] = yield* db
                    .select()
                    .from(cdnConfigurations)
                    .where(
                        and(
                            eq(cdnConfigurations.id, id),
                            eq(cdnConfigurations.organizationId, organizationId)
                        )
                    )
                    .limit(1)
                return row ?? null
            })
        )
    }

    findByHost(
        organizationId: string,
        host: string
    ): ReturnType<CdnRepositoryShape['findByHost']> {
        return this.use((db) =>
            Effect.gen(function* () {
                const [row] = yield* db
                    .select()
                    .from(cdnConfigurations)
                    .where(
                        and(
                            eq(cdnConfigurations.organizationId, organizationId),
                            eq(cdnConfigurations.host, host)
                        )
                    )
                    .limit(1)
                return row ?? null
            })
        )
    }

    findProjectScope(
        projectId: string
    ): ReturnType<CdnRepositoryShape['findProjectScope']> {
        const peerReads = this.peer
        return Effect.gen(function* () {
            const peer = yield* requirePeerReads(peerReads)
            const { projects } = yield* peer.call(
                'project',
                projectInternalReadsContract,
                (client) => client.projectRefs({ ids: [projectId] })
            )
            const project = projects[0]
            return project === undefined
                ? null
                : { organizationId: project.organizationId }
        })
    }

    create(
        input: CdnConfigurationCreateInput
    ): ReturnType<CdnRepositoryShape['create']> {
        return this.use((db) =>
            Effect.gen(function* () {
                const [row] = yield* db
                    .insert(cdnConfigurations)
                    .values({
                        organizationId: input.organizationId,
                        projectId: input.projectId,
                        host: input.host,
                        provider: input.provider,
                        defaultTtlSeconds: input.defaultTtlSeconds,
                        cacheRules: [...input.cacheRules],
                        enabled: input.enabled,
                        createdBy: input.createdBy,
                        updatedBy: input.createdBy,
                    })
                    .returning()
                if (row === undefined) {
                    return yield* Effect.fail(
                        new StorageFailure({
                            cause: new Error(
                                'cdn configuration write returned no row'
                            ),
                        })
                    )
                }
                return row
            })
        )
    }

    update(
        id: string,
        expectedRowVersion: number,
        patch: CdnConfigurationUpdateInput
    ): ReturnType<CdnRepositoryShape['update']> {
        return this.use((db) =>
            Effect.gen(function* () {
                const [row] = yield* db
                    .update(cdnConfigurations)
                    .set({
                        ...(patch.provider === undefined
                            ? {}
                            : { provider: patch.provider }),
                        ...(patch.defaultTtlSeconds === undefined
                            ? {}
                            : { defaultTtlSeconds: patch.defaultTtlSeconds }),
                        ...(patch.cacheRules === undefined
                            ? {}
                            : { cacheRules: [...patch.cacheRules] }),
                        ...(patch.enabled === undefined
                            ? {}
                            : { enabled: patch.enabled }),
                        ...(patch.updatedBy === undefined
                            ? {}
                            : { updatedBy: patch.updatedBy }),
                        rowVersion: expectedRowVersion + 1,
                        updatedAt: new Date(),
                    })
                    .where(
                        and(
                            eq(cdnConfigurations.id, id),
                            eq(
                                cdnConfigurations.rowVersion,
                                expectedRowVersion
                            )
                        )
                    )
                    .returning()
                return row ?? null
            })
        )
    }

    remove(
        id: string,
        organizationId: string
    ): ReturnType<CdnRepositoryShape['remove']> {
        return this.use((db) =>
            Effect.gen(function* () {
                const rows = yield* db
                    .delete(cdnConfigurations)
                    .where(
                        and(
                            eq(cdnConfigurations.id, id),
                            eq(cdnConfigurations.organizationId, organizationId)
                        )
                    )
                    .returning({ id: cdnConfigurations.id })
                return rows.length > 0
            })
        )
    }

    createPurge(
        input: CdnPurgeCreateInput
    ): ReturnType<CdnRepositoryShape['createPurge']> {
        return this.use((db) =>
            Effect.gen(function* () {
                const [row] = yield* db
                    .insert(cdnPurges)
                    .values({
                        configId: input.configId,
                        kind: input.kind,
                        targets: [...input.targets],
                        outcome: input.outcome,
                        reasonCode: input.reasonCode,
                        detail: input.detail,
                        actor: input.actor,
                    })
                    .returning()
                if (row === undefined) {
                    return yield* Effect.fail(
                        new StorageFailure({
                            cause: new Error('cdn purge write returned no row'),
                        })
                    )
                }
                return row
            })
        )
    }

    listPurges(
        configId: string,
        limit: number
    ): ReturnType<CdnRepositoryShape['listPurges']> {
        return this.use((db) =>
            db
                .select()
                .from(cdnPurges)
                .where(eq(cdnPurges.configId, configId))
                .orderBy(desc(cdnPurges.createdAt))
                .limit(limit)
        )
    }

    activeIngressDocuments(): ReturnType<
        CdnRepositoryShape['activeIngressDocuments']
    > {
        const peerReads = this.peer
        return Effect.gen(function* () {
            const peer = yield* requirePeerReads(peerReads)
            const { publications } = yield* peer.call(
                'fleet',
                fleetInternalReadsContract,
                (client) => client.activeLanePublications({})
            )
            return publications
                .filter((publication) => publication.active !== false)
                .map((publication) => ({
                    envKind: publication.envKind,
                    lane: publication.lane,
                    hash: publication.hash,
                    document: publication.document,
                    publishedAt: publication.publishedAt,
                }))
        })
    }
}

export class CdnRepository extends Context.Service<
    CdnRepository,
    CdnRepositoryShape
>()('runtime/CdnRepository') {
    static readonly live = CdnRepositoryImpl
}
