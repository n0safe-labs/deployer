import { eq } from 'drizzle-orm'
import { Context, Effect } from 'effect'

import { registries } from '@deployer/schema/global/fleet/registries'
import {
    StorageFailure,
    storage,
} from '@deployer/shared/core/modules/database/storage'

import { FleetDb } from '@/core/database/fleet-db'

/**
 * The single data-access layer for `registries` rows. Drizzle only: no business rules, every method
 * yields `FleetDb` when it runs.
 *
 * The `password` column is an `encryptedText` column, so a row read here carries the DECRYPTED value.
 * The repository is therefore internal: only `RegistriesService` may map a row to a response.
 */
class RegistriesStoreImpl {
    findById(id: string) {
        return Effect.gen(function* () {
            const database = yield* FleetDb
            return yield* storage(database, (db) =>
                Effect.gen(function* () {
                    const rows = yield* db
                        .select()
                        .from(registries)
                        .where(eq(registries.id, id))
                        .limit(1)
                    return rows[0] ?? null
                })
            )
        })
    }

    findByHost(host: string) {
        return Effect.gen(function* () {
            const database = yield* FleetDb
            return yield* storage(database, (db) =>
                Effect.gen(function* () {
                    const rows = yield* db
                        .select()
                        .from(registries)
                        .where(eq(registries.host, host))
                        .limit(1)
                    return rows[0] ?? null
                })
            )
        })
    }

    list() {
        return Effect.gen(function* () {
            const database = yield* FleetDb
            return yield* storage(database, (db) => db.select().from(registries))
        })
    }

    create(values: {
        name: string
        host: string
        username: string
        password: string
        isActive?: boolean
    }) {
        return Effect.gen(function* () {
            const database = yield* FleetDb
            return yield* storage(database, (db) =>
                Effect.gen(function* () {
                    const rows = yield* db
                        .insert(registries)
                        .values(values)
                        .returning()
                    const row = rows[0]
                    if (row === undefined) {
                        return yield* Effect.fail(
                            new StorageFailure({
                                cause: new Error(
                                    'registries insert returned no row'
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
            name?: string
            host?: string
            username?: string
            password?: string
            isActive?: boolean
        }
    ) {
        return Effect.gen(function* () {
            const database = yield* FleetDb
            return yield* storage(database, (db) =>
                Effect.gen(function* () {
                    const rows = yield* db
                        .update(registries)
                        .set(values)
                        .where(eq(registries.id, id))
                        .returning()
                    return rows[0] ?? null
                })
            )
        })
    }

    deleteById(id: string) {
        return Effect.gen(function* () {
            const database = yield* FleetDb
            return yield* storage(database, (db) =>
                Effect.gen(function* () {
                    const rows = yield* db
                        .delete(registries)
                        .where(eq(registries.id, id))
                        .returning({ id: registries.id })
                    return rows.length
                })
            )
        })
    }
}

/**
 * The store's public surface IS the implementation's methods, so the requirement channel (`FleetDb`)
 * is inferred instead of being re-spelled by hand.
 */
export type RegistriesStoreShape = RegistriesStoreImpl

/** Effect key = NestJS token; `live` is the class the module provides. */
export class RegistriesStore extends Context.Service<
    RegistriesStore,
    RegistriesStoreShape
>()('fleet/RegistriesStore') {
    static readonly live = RegistriesStoreImpl
}
