import { and, eq } from 'drizzle-orm'
import { Context, Effect } from 'effect'

import {
    cloudServers,
    type CloudServerRow,
} from '@deployer/schema/global/fleet/cloud'

import { FleetDb } from '@/core/database/fleet-db'

/**
 * The single data-access layer for `cloud_servers` rows. Drizzle only: no business rules.
 */
class CloudServersStoreImpl {
    list() {
        return Effect.gen(function* () {
            const database = yield* FleetDb
            return yield* database.use(async (db): Promise<CloudServerRow[]> =>
                db.select().from(cloudServers).orderBy(cloudServers.createdAt)
            )
        })
    }

    listByAccount(accountId: string) {
        return Effect.gen(function* () {
            const database = yield* FleetDb
            return yield* database.use(async (db): Promise<CloudServerRow[]> =>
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
            return yield* database.use(
                async (db): Promise<CloudServerRow | null> => {
                    const rows = await db
                        .select()
                        .from(cloudServers)
                        .where(eq(cloudServers.id, id))
                        .limit(1)
                    return rows[0] ?? null
                }
            )
        })
    }

    findByProviderServerId(provider: string, providerServerId: string) {
        return Effect.gen(function* () {
            const database = yield* FleetDb
            return yield* database.use(
                async (db): Promise<CloudServerRow | null> => {
                    const rows = await db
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
                }
            )
        })
    }

    create(values: {
        id?: string
        accountId: string
        provider: string
        providerServerId?: string | null
        name: string
        region: string
        size: string
        image: string
        sshKeyIds?: string[]
        labels?: Record<string, string>
        status?: string
        lastError?: string | null
        ipv4?: string | null
        ipv6?: string | null
        adoptionProofHash?: string | null
        adoptedAt?: Date | null
        adoptedBy?: string | null
    }) {
        return Effect.gen(function* () {
            const database = yield* FleetDb
            return yield* database.use(async (db): Promise<CloudServerRow> => {
                const rows = await db
                    .insert(cloudServers)
                    .values(values)
                    .returning()
                const row = rows[0]
                if (row === undefined) {
                    throw new Error('cloud_servers insert returned no row')
                }
                return row
            })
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
            adoptionProofHash?: string | null
            adoptedAt?: Date | null
            adoptedBy?: string | null
        }
    ) {
        return Effect.gen(function* () {
            const database = yield* FleetDb
            return yield* database.use(
                async (db): Promise<CloudServerRow | null> => {
                    const rows = await db
                        .update(cloudServers)
                        .set(values)
                        .where(eq(cloudServers.id, id))
                        .returning()
                    return rows[0] ?? null
                }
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
