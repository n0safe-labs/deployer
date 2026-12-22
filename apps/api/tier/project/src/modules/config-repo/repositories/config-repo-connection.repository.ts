import { and, desc, eq } from 'drizzle-orm'
import { Context, Effect } from 'effect'

import {
    configRepoConnections,
    type ConfigRepoConnectionProvider,
    type ConfigRepoConnectionRow,
} from '@deployer/schema/global/project/config-repo-connection'
import {
    DatabasePort,
    storage,
    type StorageFailure,
} from '@deployer/shared/core/modules/database/storage'

import { redactConfigRepoRemoteUrl } from '../domain/config-repo-connection'

export type ConfigRepoConnectionInsert = {
    readonly id: string
    readonly organizationId: string
    readonly name: string
    readonly provider: ConfigRepoConnectionProvider
    readonly remoteUrl: string
    readonly branch: string
    readonly accessToken: string | null
    readonly createdBy: string | null
}

/**
 * The `config_repo_connections` rows. Tenant-scoped: every read and delete is
 * filtered by the active `organization_id`, so a connection id from another
 * organization is indistinguishable from an unknown id.
 */
export type ConfigRepoConnectionStoreShape = {
    readonly listActive: (
        organizationId: string
    ) => Effect.Effect<ConfigRepoConnectionRow[], StorageFailure, DatabasePort>
    readonly findActiveByOrganization: (
        organizationId: string
    ) => Effect.Effect<
        ConfigRepoConnectionRow | null,
        StorageFailure,
        DatabasePort
    >
    readonly findActiveByName: (
        organizationId: string,
        name: string
    ) => Effect.Effect<
        ConfigRepoConnectionRow | null,
        StorageFailure,
        DatabasePort
    >
    readonly insert: (
        input: ConfigRepoConnectionInsert
    ) => Effect.Effect<ConfigRepoConnectionRow, StorageFailure, DatabasePort>
    readonly deleteActive: (
        organizationId: string,
        connectionId: string
    ) => Effect.Effect<
        ConfigRepoConnectionRow | null,
        StorageFailure,
        DatabasePort
    >
}

export class ConfigRepoConnectionStore extends Context.Service<
    ConfigRepoConnectionStore,
    ConfigRepoConnectionStoreShape
>()('project/ConfigRepoConnectionStore') {
    static readonly live = class ConfigRepoConnectionStoreImpl implements ConfigRepoConnectionStoreShape {
        listActive(
            organizationId: string
        ): ReturnType<ConfigRepoConnectionStoreShape['listActive']> {
            return Effect.gen(function* () {
                const database = yield* DatabasePort
                const rows = yield* storage(database, (db) =>
                    db
                        .select()
                        .from(configRepoConnections)
                        .where(
                            and(
                                eq(
                                    configRepoConnections.organizationId,
                                    organizationId
                                ),
                                eq(configRepoConnections.isActive, true)
                            )
                        )
                        .orderBy(desc(configRepoConnections.createdAt))
                )
                return rows
            })
        }

        findActiveByOrganization(
            organizationId: string
        ): ReturnType<
            ConfigRepoConnectionStoreShape['findActiveByOrganization']
        > {
            return Effect.gen(function* () {
                const database = yield* DatabasePort
                const rows = yield* storage(database, (db) =>
                    db
                        .select()
                        .from(configRepoConnections)
                        .where(
                            and(
                                eq(
                                    configRepoConnections.organizationId,
                                    organizationId
                                ),
                                eq(configRepoConnections.isActive, true)
                            )
                        )
                        .orderBy(desc(configRepoConnections.createdAt))
                        .limit(1)
                )
                return rows[0] ?? null
            })
        }

        findActiveByName(
            organizationId: string,
            name: string
        ): ReturnType<ConfigRepoConnectionStoreShape['findActiveByName']> {
            return Effect.gen(function* () {
                const database = yield* DatabasePort
                const rows = yield* storage(database, (db) =>
                    db
                        .select()
                        .from(configRepoConnections)
                        .where(
                            and(
                                eq(
                                    configRepoConnections.organizationId,
                                    organizationId
                                ),
                                eq(configRepoConnections.name, name),
                                eq(configRepoConnections.isActive, true)
                            )
                        )
                        .limit(1)
                )
                return rows[0] ?? null
            })
        }

        insert(
            input: ConfigRepoConnectionInsert
        ): ReturnType<ConfigRepoConnectionStoreShape['insert']> {
            return Effect.gen(function* () {
                const database = yield* DatabasePort
                const rows = yield* storage(database, (db) =>
                    db
                        .insert(configRepoConnections)
                        .values({
                            id: input.id,
                            organizationId: input.organizationId,
                            name: input.name,
                            provider: input.provider,
                            remoteUrl: input.remoteUrl,
                            branch: input.branch,
                            accessToken: input.accessToken,
                            isActive: true,
                            createdBy: input.createdBy,
                        })
                        .returning()
                )
                const row = rows[0]
                if (row === undefined) {
                    return yield* Effect.die(
                        new Error(
                            'config_repo_connections insert returned no row'
                        )
                    )
                }
                return row
            })
        }

        deleteActive(
            organizationId: string,
            connectionId: string
        ): ReturnType<ConfigRepoConnectionStoreShape['deleteActive']> {
            return Effect.gen(function* () {
                const database = yield* DatabasePort
                const rows = yield* storage(database, (db) =>
                    db
                        .delete(configRepoConnections)
                        .where(
                            and(
                                eq(
                                    configRepoConnections.organizationId,
                                    organizationId
                                ),
                                eq(configRepoConnections.id, connectionId),
                                eq(configRepoConnections.isActive, true)
                            )
                        )
                        .returning()
                )
                return rows[0] ?? null
            })
        }
    }
}

/** Public view: never includes the token, and redacts credentials from the URL. */
export function configRepoConnectionView(row: ConfigRepoConnectionRow) {
    return {
        id: row.id,
        organizationId: row.organizationId,
        name: row.name,
        provider: row.provider,
        remoteUrl: redactConfigRepoRemoteUrl(row.remoteUrl) ?? '',
        branch: row.branch,
        hasAccessToken: row.accessToken !== null,
        isActive: row.isActive,
        createdBy: row.createdBy,
        createdAt: row.createdAt.toISOString(),
        updatedAt: row.updatedAt.toISOString(),
    }
}
