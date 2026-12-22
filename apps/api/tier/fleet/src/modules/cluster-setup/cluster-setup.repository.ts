import { and, desc, eq, gt } from 'drizzle-orm'
import { Context, Effect } from 'effect'

import {
    clusterJoinCapabilities,
    clusterSetupSigningKeys,
    clusterSpecRevisions,
    type ClusterJoinCapabilityRow,
    type ClusterSetupSigningKeyRow,
    type ClusterSpecRevisionRow,
    type NewClusterJoinCapabilityRow,
    type NewClusterSpecRevisionRow,
} from '@deployer/schema/global/fleet/cluster-setup'
import type { DatabasePort } from '@deployer/shared/core/modules/database/storage'
import { StorageFailure } from '@deployer/shared/core/modules/database/storage'

import { FleetDb } from '../../core/database/fleet-db'

import { ClusterSetupConflictError } from './cluster-setup.errors'

function isUniqueViolation(error: unknown): boolean {
    let current: unknown = error
    for (let depth = 0; depth < 5; depth += 1) {
        if (current === null || typeof current !== 'object') return false
        const record = current as Record<string, unknown>
        if (record.code === '23505') return true
        const message = typeof record.message === 'string' ? record.message : ''
        if (
            message.includes('duplicate key value violates unique constraint')
        ) {
            return true
        }
        current = record.cause
    }
    return false
}

function mapStorageFailure<A, E, R>(
    effect: Effect.Effect<A, E, R>
): Effect.Effect<A, StorageFailure, R> {
    return Effect.mapError(effect, (cause) => new StorageFailure({ cause }))
}

export type GeneratedClusterSetupSigningKey = {
    readonly kid: string
    readonly algorithm: string
    readonly publicKeyJwk: Record<string, unknown>
    readonly privateKeyPem: string
}

export type MarkCapabilityUsedInput = {
    readonly jti: string
    readonly tokenHash: string
    readonly nodeId: string
    readonly now: Date
}

export type MarkCapabilityRevokedInput = {
    readonly jti: string
    readonly now: Date
}

export type RotateSigningKeyInput = {
    readonly next: GeneratedClusterSetupSigningKey
    readonly now: Date
}

export type ClusterSetupRepositoryShape = {
    readonly latestSpecRevision: (
        clusterId: string
    ) => Effect.Effect<
        ClusterSpecRevisionRow | null,
        StorageFailure,
        FleetDb | DatabasePort
    >
    readonly findSpecRevision: (
        clusterId: string,
        revision: number
    ) => Effect.Effect<
        ClusterSpecRevisionRow | null,
        StorageFailure,
        FleetDb | DatabasePort
    >
    readonly listSpecRevisions: (
        clusterId: string,
        limit: number
    ) => Effect.Effect<
        ClusterSpecRevisionRow[],
        StorageFailure,
        FleetDb | DatabasePort
    >
    readonly insertSpecRevision: (
        values: NewClusterSpecRevisionRow
    ) => Effect.Effect<
        ClusterSpecRevisionRow,
        StorageFailure | ClusterSetupConflictError,
        FleetDb | DatabasePort
    >
    readonly findCapabilityByTokenHash: (
        tokenHash: string
    ) => Effect.Effect<
        ClusterJoinCapabilityRow | null,
        StorageFailure,
        FleetDb | DatabasePort
    >
    readonly findCapabilityByJti: (
        jti: string
    ) => Effect.Effect<
        ClusterJoinCapabilityRow | null,
        StorageFailure,
        FleetDb | DatabasePort
    >
    readonly insertCapability: (
        values: NewClusterJoinCapabilityRow
    ) => Effect.Effect<
        ClusterJoinCapabilityRow,
        StorageFailure,
        FleetDb | DatabasePort
    >
    readonly markCapabilityUsed: (
        input: MarkCapabilityUsedInput
    ) => Effect.Effect<
        ClusterJoinCapabilityRow | null,
        StorageFailure,
        FleetDb | DatabasePort
    >
    readonly markCapabilityRevoked: (
        input: MarkCapabilityRevokedInput
    ) => Effect.Effect<
        ClusterJoinCapabilityRow | null,
        StorageFailure,
        FleetDb | DatabasePort
    >
    readonly getOrCreateActiveSigningKey: (
        generate: () => GeneratedClusterSetupSigningKey
    ) => Effect.Effect<
        ClusterSetupSigningKeyRow,
        StorageFailure,
        FleetDb | DatabasePort
    >
    readonly rotateSigningKey: (
        input: RotateSigningKeyInput
    ) => Effect.Effect<
        ClusterSetupSigningKeyRow,
        StorageFailure,
        FleetDb | DatabasePort
    >
}

/**
 * Drizzle access for cluster spec revisions, join capabilities and setup
 * signing keys. It owns the conditional one-time redemption update, the
 * expected-revision unique-conflict translation and active-key reuse; no
 * business rules live here. Raw join codes are never passed to this layer —
 * only their SHA-256 token hashes.
 */
class ClusterSetupRepositoryImpl implements ClusterSetupRepositoryShape {
    latestSpecRevision(
        clusterId: string
    ): ReturnType<ClusterSetupRepositoryShape['latestSpecRevision']> {
        return mapStorageFailure(
            Effect.gen(function* () {
                const database = yield* FleetDb
                return yield* database.use(
                    async (db): Promise<ClusterSpecRevisionRow | null> => {
                        const rows = await db
                            .select()
                            .from(clusterSpecRevisions)
                            .where(
                                eq(clusterSpecRevisions.clusterId, clusterId)
                            )
                            .orderBy(desc(clusterSpecRevisions.revision))
                            .limit(1)
                        return rows[0] ?? null
                    }
                )
            })
        )
    }

    findSpecRevision(
        clusterId: string,
        revision: number
    ): ReturnType<ClusterSetupRepositoryShape['findSpecRevision']> {
        return mapStorageFailure(
            Effect.gen(function* () {
                const database = yield* FleetDb
                return yield* database.use(
                    async (db): Promise<ClusterSpecRevisionRow | null> => {
                        const rows = await db
                            .select()
                            .from(clusterSpecRevisions)
                            .where(
                                and(
                                    eq(
                                        clusterSpecRevisions.clusterId,
                                        clusterId
                                    ),
                                    eq(clusterSpecRevisions.revision, revision)
                                )
                            )
                            .limit(1)
                        return rows[0] ?? null
                    }
                )
            })
        )
    }

    listSpecRevisions(
        clusterId: string,
        limit: number
    ): ReturnType<ClusterSetupRepositoryShape['listSpecRevisions']> {
        return mapStorageFailure(
            Effect.gen(function* () {
                const database = yield* FleetDb
                return yield* database.use(
                    async (db): Promise<ClusterSpecRevisionRow[]> =>
                        db
                            .select()
                            .from(clusterSpecRevisions)
                            .where(
                                eq(clusterSpecRevisions.clusterId, clusterId)
                            )
                            .orderBy(desc(clusterSpecRevisions.revision))
                            .limit(limit)
                )
            })
        )
    }

    insertSpecRevision(
        values: NewClusterSpecRevisionRow
    ): ReturnType<ClusterSetupRepositoryShape['insertSpecRevision']> {
        return Effect.gen(function* () {
            const database = yield* FleetDb
            return yield* database
                .use(async (db): Promise<ClusterSpecRevisionRow> => {
                    const rows = await db
                        .insert(clusterSpecRevisions)
                        .values(values)
                        .returning()
                    const row = rows[0]
                    if (row === undefined) {
                        throw new Error(
                            'cluster_spec_revisions insert returned no row'
                        )
                    }
                    return row
                })
                .pipe(
                    Effect.mapError((error) =>
                        isUniqueViolation(error)
                            ? new ClusterSetupConflictError({
                                  code: 'cluster_spec_conflict',
                                  reason: 'Another spec revision was written concurrently; reload the current revision and retry.',
                                  currentRevision: null,
                              })
                            : new StorageFailure({ cause: error })
                    )
                )
        })
    }

    findCapabilityByTokenHash(
        tokenHash: string
    ): ReturnType<ClusterSetupRepositoryShape['findCapabilityByTokenHash']> {
        return mapStorageFailure(
            Effect.gen(function* () {
                const database = yield* FleetDb
                return yield* database.use(
                    async (db): Promise<ClusterJoinCapabilityRow | null> => {
                        const rows = await db
                            .select()
                            .from(clusterJoinCapabilities)
                            .where(
                                eq(clusterJoinCapabilities.tokenHash, tokenHash)
                            )
                            .limit(1)
                        return rows[0] ?? null
                    }
                )
            })
        )
    }

    findCapabilityByJti(
        jti: string
    ): ReturnType<ClusterSetupRepositoryShape['findCapabilityByJti']> {
        return mapStorageFailure(
            Effect.gen(function* () {
                const database = yield* FleetDb
                return yield* database.use(
                    async (db): Promise<ClusterJoinCapabilityRow | null> => {
                        const rows = await db
                            .select()
                            .from(clusterJoinCapabilities)
                            .where(eq(clusterJoinCapabilities.jti, jti))
                            .limit(1)
                        return rows[0] ?? null
                    }
                )
            })
        )
    }

    insertCapability(
        values: NewClusterJoinCapabilityRow
    ): ReturnType<ClusterSetupRepositoryShape['insertCapability']> {
        return mapStorageFailure(
            Effect.gen(function* () {
                const database = yield* FleetDb
                return yield* database.use(
                    async (db): Promise<ClusterJoinCapabilityRow> => {
                        const rows = await db
                            .insert(clusterJoinCapabilities)
                            .values(values)
                            .returning()
                        const row = rows[0]
                        if (row === undefined) {
                            throw new Error(
                                'cluster_join_capabilities insert returned no row'
                            )
                        }
                        return row
                    }
                )
            })
        )
    }

    markCapabilityUsed(
        input: MarkCapabilityUsedInput
    ): ReturnType<ClusterSetupRepositoryShape['markCapabilityUsed']> {
        return mapStorageFailure(
            Effect.gen(function* () {
                const database = yield* FleetDb
                return yield* database.use(
                    async (db): Promise<ClusterJoinCapabilityRow | null> => {
                        const rows = await db
                            .update(clusterJoinCapabilities)
                            .set({
                                status: 'used',
                                usedAt: input.now,
                                usedByNodeId: input.nodeId,
                            })
                            .where(
                                and(
                                    eq(
                                        clusterJoinCapabilities.tokenHash,
                                        input.tokenHash
                                    ),
                                    eq(clusterJoinCapabilities.jti, input.jti),
                                    eq(
                                        clusterJoinCapabilities.status,
                                        'issued'
                                    ),
                                    gt(
                                        clusterJoinCapabilities.expiresAt,
                                        input.now
                                    )
                                )
                            )
                            .returning()
                        return rows[0] ?? null
                    }
                )
            })
        )
    }

    markCapabilityRevoked(
        input: MarkCapabilityRevokedInput
    ): ReturnType<ClusterSetupRepositoryShape['markCapabilityRevoked']> {
        return mapStorageFailure(
            Effect.gen(function* () {
                const database = yield* FleetDb
                return yield* database.use(
                    async (db): Promise<ClusterJoinCapabilityRow | null> => {
                        const rows = await db
                            .update(clusterJoinCapabilities)
                            .set({ status: 'revoked' })
                            .where(
                                and(
                                    eq(clusterJoinCapabilities.jti, input.jti),
                                    eq(clusterJoinCapabilities.status, 'issued')
                                )
                            )
                            .returning()
                        return rows[0] ?? null
                    }
                )
            })
        )
    }

    getOrCreateActiveSigningKey(
        generate: () => GeneratedClusterSetupSigningKey
    ): ReturnType<ClusterSetupRepositoryShape['getOrCreateActiveSigningKey']> {
        return Effect.gen(function* () {
            const database = yield* FleetDb
            return yield* database
                .use(async (db): Promise<ClusterSetupSigningKeyRow> => {
                    const activeRows = await db
                        .select()
                        .from(clusterSetupSigningKeys)
                        .where(eq(clusterSetupSigningKeys.status, 'active'))
                        .orderBy(desc(clusterSetupSigningKeys.createdAt))
                        .limit(1)
                    if (activeRows[0] !== undefined) return activeRows[0]

                    const insertKey = async (
                        values: GeneratedClusterSetupSigningKey
                    ): Promise<ClusterSetupSigningKeyRow> => {
                        const rows = await db
                            .insert(clusterSetupSigningKeys)
                            .values({
                                ...values,
                                status: 'active',
                            })
                            .returning()
                        const row = rows[0]
                        if (row === undefined) {
                            throw new Error(
                                'cluster_setup_signing_keys insert returned no row'
                            )
                        }
                        return row
                    }

                    try {
                        return await insertKey(generate())
                    } catch (error) {
                        if (!isUniqueViolation(error)) throw error
                        const racedRows = await db
                            .select()
                            .from(clusterSetupSigningKeys)
                            .where(eq(clusterSetupSigningKeys.status, 'active'))
                            .orderBy(desc(clusterSetupSigningKeys.createdAt))
                            .limit(1)
                        if (racedRows[0] !== undefined) return racedRows[0]
                        return await insertKey(generate())
                    }
                })
                .pipe(Effect.mapError((cause) => new StorageFailure({ cause })))
        })
    }

    rotateSigningKey(
        input: RotateSigningKeyInput
    ): ReturnType<ClusterSetupRepositoryShape['rotateSigningKey']> {
        return mapStorageFailure(
            Effect.gen(function* () {
                const database = yield* FleetDb
                return yield* database.use(
                    async (db): Promise<ClusterSetupSigningKeyRow> => {
                        await db
                            .update(clusterSetupSigningKeys)
                            .set({ status: 'previous', rotatedAt: input.now })
                            .where(eq(clusterSetupSigningKeys.status, 'active'))
                        const rows = await db
                            .insert(clusterSetupSigningKeys)
                            .values({
                                ...input.next,
                                status: 'active',
                                createdAt: input.now,
                            })
                            .returning()
                        const row = rows[0]
                        if (row === undefined) {
                            throw new Error(
                                'cluster_setup_signing_keys insert returned no row'
                            )
                        }
                        return row
                    }
                )
            })
        )
    }
}

export class ClusterSetupRepository extends Context.Service<
    ClusterSetupRepository,
    ClusterSetupRepositoryShape
>()('fleet/ClusterSetupRepository') {
    static readonly live = ClusterSetupRepositoryImpl
}
