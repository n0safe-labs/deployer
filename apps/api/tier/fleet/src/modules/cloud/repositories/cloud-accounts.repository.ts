import { and, eq } from 'drizzle-orm'
import { Context, Effect } from 'effect'

import {
    cloudAccounts,
    type CloudAccountRow,
} from '@deployer/nest-schema/global/fleet/cloud'

import { FleetDb } from '@/core/database/fleet-db'

/**
 * The single data-access layer for `cloud_accounts` rows. Drizzle only: no business rules.
 *
 * `apiToken` is an `encryptedText` column, so a row read here carries the DECRYPTED value. The
 * repository is internal: only `CloudAccountsService` may map a row to a response.
 */
class CloudAccountsStoreImpl {
    list() {
        return Effect.gen(function* () {
            const database = yield* FleetDb
            return yield* database.use(async (db): Promise<CloudAccountRow[]> =>
                db.select().from(cloudAccounts).orderBy(cloudAccounts.label)
            )
        })
    }

    findById(id: string) {
        return Effect.gen(function* () {
            const database = yield* FleetDb
            return yield* database.use(
                async (db): Promise<CloudAccountRow | null> => {
                    const rows = await db
                        .select()
                        .from(cloudAccounts)
                        .where(eq(cloudAccounts.id, id))
                        .limit(1)
                    return rows[0] ?? null
                }
            )
        })
    }

    findByProviderLabel(provider: string, label: string) {
        return Effect.gen(function* () {
            const database = yield* FleetDb
            return yield* database.use(
                async (db): Promise<CloudAccountRow | null> => {
                    const rows = await db
                        .select()
                        .from(cloudAccounts)
                        .where(
                            and(
                                eq(cloudAccounts.provider, provider),
                                eq(cloudAccounts.label, label)
                            )
                        )
                        .limit(1)
                    return rows[0] ?? null
                }
            )
        })
    }

    create(values: {
        provider: string
        label: string
        apiToken: string
        isActive?: boolean
    }) {
        return Effect.gen(function* () {
            const database = yield* FleetDb
            return yield* database.use(async (db): Promise<CloudAccountRow> => {
                const rows = await db
                    .insert(cloudAccounts)
                    .values(values)
                    .returning()
                const row = rows[0]
                if (row === undefined) {
                    throw new Error('cloud_accounts insert returned no row')
                }
                return row
            })
        })
    }

    updateById(
        id: string,
        values: {
            label?: string
            apiToken?: string
            isActive?: boolean
        }
    ) {
        return Effect.gen(function* () {
            const database = yield* FleetDb
            return yield* database.use(
                async (db): Promise<CloudAccountRow | null> => {
                    const rows = await db
                        .update(cloudAccounts)
                        .set(values)
                        .where(eq(cloudAccounts.id, id))
                        .returning()
                    return rows[0] ?? null
                }
            )
        })
    }

    deleteById(id: string) {
        return Effect.gen(function* () {
            const database = yield* FleetDb
            return yield* database.use(async (db): Promise<number> => {
                const rows = await db
                    .delete(cloudAccounts)
                    .where(eq(cloudAccounts.id, id))
                    .returning({ id: cloudAccounts.id })
                return rows.length
            })
        })
    }
}

export type CloudAccountsStoreShape = CloudAccountsStoreImpl

export class CloudAccountsStore extends Context.Service<
    CloudAccountsStore,
    CloudAccountsStoreShape
>()('fleet/CloudAccountsStore') {
    static readonly live = CloudAccountsStoreImpl
}
