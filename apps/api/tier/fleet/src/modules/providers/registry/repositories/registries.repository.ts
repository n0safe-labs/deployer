import { eq } from 'drizzle-orm'
import { Context, Effect } from 'effect'

import {
    registries,
    type RegistryRow,
} from '@deployer/nest-schema/global/fleet/registries'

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
            return yield* database.use(
                async (db): Promise<RegistryRow | null> => {
                    const rows = await db
                        .select()
                        .from(registries)
                        .where(eq(registries.id, id))
                        .limit(1)
                    return rows[0] ?? null
                }
            )
        })
    }

    findByHost(host: string) {
        return Effect.gen(function* () {
            const database = yield* FleetDb
            return yield* database.use(
                async (db): Promise<RegistryRow | null> => {
                    const rows = await db
                        .select()
                        .from(registries)
                        .where(eq(registries.host, host))
                        .limit(1)
                    return rows[0] ?? null
                }
            )
        })
    }

    list() {
        return Effect.gen(function* () {
            const database = yield* FleetDb
            return yield* database.use(
                async (db): Promise<RegistryRow[]> =>
                    db.select().from(registries)
            )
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
            return yield* database.use(
                async (db): Promise<RegistryRow> => {
                    const rows = await db
                        .insert(registries)
                        .values(values)
                        .returning()
                    const row = rows[0]
                    if (row === undefined) {
                        throw new Error('registries insert returned no row')
                    }
                    return row
                }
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
            return yield* database.use(
                async (db): Promise<RegistryRow | null> => {
                    const rows = await db
                        .update(registries)
                        .set(values)
                        .where(eq(registries.id, id))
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
                    .delete(registries)
                    .where(eq(registries.id, id))
                    .returning({ id: registries.id })
                return rows.length
            })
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
