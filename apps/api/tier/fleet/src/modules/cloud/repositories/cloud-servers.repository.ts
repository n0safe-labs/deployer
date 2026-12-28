import { and, eq } from 'drizzle-orm'
import { Context, Effect } from 'effect'

import {
    cloudServers,
    type CloudServerRow,
} from '@deployer/schema/global/fleet/cloud'
import {
    StorageFailure,
    storage,
} from '@deployer/shared/core/modules/database/storage'

import { FleetDb } from '@/core/database/fleet-db'

/**
 * The single data-access layer for `cloud_servers` rows. Drizzle only: no business rules.
 */
class CloudServersStoreImpl {
    list() {
        return Effect.gen(function* () {
            const database = yield* FleetDb
            return yield* storage(database, (db) =>
                db.select().from(cloudServers).orderBy(cloudServers.createdAt)
            )
        })
    }

    listByAccount(accountId: string) {
        return Effect.gen(function* () {
            const database = yield* FleetDb
            return yield* storage(database, (db) =>
                db
                    .select()
                    .from(cloudServers)
                    .where(eq(cloudServers.accountId, accountId))
            )
        })
    }

    findById(id: string) {
        return Effect.gen(function* () {
            const database = yield* FleetDb
            return yield* storage(database, (db) =>
                Effect.gen(function* () {
                    const rows = yield* db
                        .select()
                        .from(cloudServers)
                        .where(eq(cloudServers.id, id))
                        .limit(1)
                    return rows[0] ?? null
                })
            )
        })
    }

    findByProviderServerId(provider: string, providerServerId: string) {
        return Effect.gen(function* () {
            const database = yield* FleetDb
            return yield* storage(database, (db) =>
                Effect.gen(function* () {
                    const rows = yield* db
                        .select()
                        .from(cloudServers)
                        .where(
                            and(
                                eq(cloudServers.provider, provider),
                                eq(
                                    cloudServers.providerServerId,
                                    providerServerId
                                )
                            )
                        )
                        .limit(1)
                    return rows[0] ?? null
                })
            )
        })
    }

    create(values: {
        id?: string
        accountId: string
        provider: string
        name: string
        region: string
        size: string
        image: string
        sshKeyIds?: string[]
        labels?: Record<string, string>
        status?: string
    }) {
        return Effect.gen(function* () {
            const database = yield* FleetDb
            return yield* storage(database, (db) =>
                Effect.gen(function* () {
                    const rows = yield* db
                        .insert(cloudServers)
                        .values(values)
                        .returning()
                    const row = rows[0]
                    if (row === undefined) {
                        return yield* Effect.fail(
                            new StorageFailure({
                                cause: new Error(
                                    'cloud_servers insert returned no row'
                                ),
                            })
                        )
                    }
                    return row
                })
            )
        })
    }

    updateById(
        id: string,
        values: {
            providerServerId?: string | null
            status?: string
            lastError?: string | null
            ipv4?: string | null
            ipv6?: string | null
            destroyedAt?: Date | null
        }
    ) {
        return Effect.gen(function* () {
            const database = yield* FleetDb
            return yield* storage(database, (db) =>
                Effect.gen(function* () {
                    const rows = yield* db
                        .update(cloudServers)
                        .set(values)
                        .where(eq(cloudServers.id, id))
                        .returning()
                    return rows[0] ?? null
                })
            )
        })
    }
}

export type CloudServersStoreShape = CloudServersStoreImpl

export class CloudServersStore extends Context.Service<
    CloudServersStore,
    CloudServersStoreShape
>()('fleet/CloudServersStore') {
    static readonly live = CloudServersStoreImpl
}
