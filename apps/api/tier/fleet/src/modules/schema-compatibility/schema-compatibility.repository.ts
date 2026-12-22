import { and, asc, eq } from 'drizzle-orm'
import { Context, Effect } from 'effect'

import { clusterMigrationState } from '@deployer/schema/global/fleet/cluster-migration-state'
import { schemaVersion } from '@deployer/schema/global/platform/schema-version'
import type { DatabasePort } from '@deployer/shared/core/modules/database/storage'
import { StorageFailure } from '@deployer/shared/core/modules/database/storage'

import { FleetDb } from '../../core/database/fleet-db'

export type NodeSchemaVersionRow = typeof schemaVersion.$inferSelect
export type ClusterMigrationStateRow = typeof clusterMigrationState.$inferSelect

export type UpsertNodeSchemaVersionInput = {
    readonly nodeId: string
    readonly schemaVersion: string
    readonly appliedMigrations: string[]
    readonly appVersion: string
    readonly verifiedAt?: string
}

export type WriteClusterMigrationStateInput = {
    readonly clusterSchemaVersion: string
    readonly requiredAppVersion: string
    readonly consensusNodeIds: readonly string[]
    readonly expectedRecordVersion: number | null
    readonly now?: string
}

export type SchemaCompatibilityRepositoryShape = {
    readonly upsertNodeSchemaVersion: (
        input: UpsertNodeSchemaVersionInput
    ) => Effect.Effect<
        NodeSchemaVersionRow,
        StorageFailure,
        FleetDb | DatabasePort
    >
    readonly findNodeSchemaVersion: (
        nodeId: string
    ) => Effect.Effect<
        NodeSchemaVersionRow | null,
        StorageFailure,
        FleetDb | DatabasePort
    >
    readonly listNodeSchemaVersions: () => Effect.Effect<
        NodeSchemaVersionRow[],
        StorageFailure,
        FleetDb | DatabasePort
    >
    readonly readClusterMigrationState: () => Effect.Effect<
        ClusterMigrationStateRow | null,
        StorageFailure,
        FleetDb | DatabasePort
    >
    readonly writeClusterMigrationState: (
        input: WriteClusterMigrationStateInput
    ) => Effect.Effect<
        ClusterMigrationStateRow | null,
        StorageFailure,
        FleetDb | DatabasePort
    >
}

function mapStorageFailure<A, E, R>(
    effect: Effect.Effect<A, E, R>
): Effect.Effect<A, StorageFailure, R> {
    return Effect.mapError(effect, (cause) => new StorageFailure({ cause }))
}

/**
 * Drizzle access for the EXISTING `schema_version` and
 * `cluster_migration_state` tables (created by migration 0011). No new table
 * or migration is introduced by Feature 3.
 */
class SchemaCompatibilityRepositoryImpl implements SchemaCompatibilityRepositoryShape {
    upsertNodeSchemaVersion(
        input: UpsertNodeSchemaVersionInput
    ): ReturnType<
        SchemaCompatibilityRepositoryShape['upsertNodeSchemaVersion']
    > {
        return mapStorageFailure(
            Effect.gen(function* () {
                const database = yield* FleetDb
                return yield* database.use(
                    async (db): Promise<NodeSchemaVersionRow> => {
                        const now = new Date()
                        const lastVerification =
                            input.verifiedAt === undefined
                                ? now
                                : new Date(input.verifiedAt)
                        const rows = await db
                            .insert(schemaVersion)
                            .values({
                                nodeId: input.nodeId,
                                schemaVersion: input.schemaVersion,
                                appliedMigrations: [...input.appliedMigrations],
                                appVersion: input.appVersion,
                                lastVerification,
                                createdAt: now,
                                updatedAt: now,
                            })
                            .onConflictDoUpdate({
                                target: schemaVersion.nodeId,
                                set: {
                                    schemaVersion: input.schemaVersion,
                                    appliedMigrations: [
                                        ...input.appliedMigrations,
                                    ],
                                    appVersion: input.appVersion,
                                    lastVerification,
                                    updatedAt: now,
                                },
                            })
                            .returning()
                        const row = rows[0]
                        if (row === undefined) {
                            throw new Error(
                                'schema_version upsert returned no row'
                            )
                        }
                        return row
                    }
                )
            })
        )
    }

    findNodeSchemaVersion(
        nodeId: string
    ): ReturnType<SchemaCompatibilityRepositoryShape['findNodeSchemaVersion']> {
        return mapStorageFailure(
            Effect.gen(function* () {
                const database = yield* FleetDb
                return yield* database.use(
                    async (db): Promise<NodeSchemaVersionRow | null> => {
                        const rows = await db
                            .select()
                            .from(schemaVersion)
                            .where(eq(schemaVersion.nodeId, nodeId))
                            .limit(1)
                        return rows[0] ?? null
                    }
                )
            })
        )
    }

    listNodeSchemaVersions(): ReturnType<
        SchemaCompatibilityRepositoryShape['listNodeSchemaVersions']
    > {
        return mapStorageFailure(
            Effect.gen(function* () {
                const database = yield* FleetDb
                return yield* database.use(
                    async (db): Promise<NodeSchemaVersionRow[]> =>
                        db
                            .select()
                            .from(schemaVersion)
                            .orderBy(asc(schemaVersion.nodeId))
                )
            })
        )
    }

    readClusterMigrationState(): ReturnType<
        SchemaCompatibilityRepositoryShape['readClusterMigrationState']
    > {
        return mapStorageFailure(
            Effect.gen(function* () {
                const database = yield* FleetDb
                return yield* database.use(
                    async (db): Promise<ClusterMigrationStateRow | null> => {
                        const rows = await db
                            .select()
                            .from(clusterMigrationState)
                            .where(eq(clusterMigrationState.id, 1))
                            .limit(1)
                        return rows[0] ?? null
                    }
                )
            })
        )
    }

    writeClusterMigrationState(
        input: WriteClusterMigrationStateInput
    ): ReturnType<
        SchemaCompatibilityRepositoryShape['writeClusterMigrationState']
    > {
        return mapStorageFailure(
            Effect.gen(function* () {
                const database = yield* FleetDb
                return yield* database.use(
                    async (db): Promise<ClusterMigrationStateRow | null> => {
                        const now =
                            input.now === undefined
                                ? new Date()
                                : new Date(input.now)
                        if (input.expectedRecordVersion === null) {
                            const rows = await db
                                .insert(clusterMigrationState)
                                .values({
                                    id: 1,
                                    clusterSchemaVersion:
                                        input.clusterSchemaVersion,
                                    requiredAppVersion:
                                        input.requiredAppVersion,
                                    consensusNodeIds: [
                                        ...input.consensusNodeIds,
                                    ],
                                    recordVersion: 1,
                                    lastConsensusAt: now,
                                    createdAt: now,
                                    updatedAt: now,
                                })
                                .onConflictDoNothing()
                                .returning()
                            return rows[0] ?? null
                        }
                        const rows = await db
                            .update(clusterMigrationState)
                            .set({
                                clusterSchemaVersion:
                                    input.clusterSchemaVersion,
                                requiredAppVersion: input.requiredAppVersion,
                                consensusNodeIds: [...input.consensusNodeIds],
                                recordVersion: input.expectedRecordVersion + 1,
                                lastConsensusAt: now,
                                updatedAt: now,
                            })
                            .where(
                                and(
                                    eq(clusterMigrationState.id, 1),
                                    eq(
                                        clusterMigrationState.recordVersion,
                                        input.expectedRecordVersion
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
}

export class SchemaCompatibilityRepository extends Context.Service<
    SchemaCompatibilityRepository,
    SchemaCompatibilityRepositoryShape
>()('fleet/SchemaCompatibilityRepository') {
    static readonly live = SchemaCompatibilityRepositoryImpl
}
