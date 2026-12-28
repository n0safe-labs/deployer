import { eq } from 'drizzle-orm'
import { Context, Effect } from 'effect'

import { dnsProviders } from '@deployer/schema/global/fleet/dns-providers'
import { storage } from '@deployer/shared/core/modules/database/storage'

import { FleetDb } from '@/core/database/fleet-db'

type DnsProviderRow = typeof dnsProviders.$inferSelect
type DnsProviderInsert = typeof dnsProviders.$inferInsert

/**
 * The single data-access layer for `dns_providers` rows. Drizzle only: no constructor DI, every
 * method yields `FleetDb` when it runs.
 */
export class DnsProvidersStoreImpl {
    /** Load a provider row by id. */
    findById(providerId: string) {
        return Effect.gen(function* () {
            const database = yield* FleetDb
            return yield* storage(database, (db) =>
                Effect.gen(function* () {
                    const rows = yield* db
                        .select()
                        .from(dnsProviders)
                        .where(eq(dnsProviders.id, providerId))
                        .limit(1)
                    return rows[0] ?? null
                })
            )
        })
    }

    /** List provider rows, optionally filtered by provider type. */
    list(providerType?: string) {
        return Effect.gen(function* () {
            const database = yield* FleetDb
            return yield* storage(database, (db) => {
                const query = db.select().from(dnsProviders)
                return providerType
                    ? query.where(eq(dnsProviders.providerType, providerType))
                    : query
            })
        })
    }

    /** Create a provider row. */
    create(values: DnsProviderInsert) {
        return Effect.gen(function* () {
            const database = yield* FleetDb
            return yield* storage(database, (db) =>
                Effect.gen(function* () {
                    const rows = yield* db
                        .insert(dnsProviders)
                        .values(values)
                        .returning()
                    return rows[0] ?? null
                })
            )
        })
    }

    /** Update a provider row by id. Returns the updated row or null. */
    updateById(providerId: string, values: Partial<DnsProviderInsert>) {
        return Effect.gen(function* () {
            const database = yield* FleetDb
            return yield* storage(database, (db) =>
                Effect.gen(function* () {
                    const rows = yield* db
                        .update(dnsProviders)
                        .set(values)
                        .where(eq(dnsProviders.id, providerId))
                        .returning()
                    return rows[0] ?? null
                })
            )
        })
    }

    /** Delete a provider row by id. */
    deleteById(providerId: string) {
        return Effect.gen(function* () {
            const database = yield* FleetDb
            yield* storage(database, (db) =>
                db
                    .delete(dnsProviders)
                    .where(eq(dnsProviders.id, providerId))
            )
        })
    }
}

/** The store's public surface is exactly the implementation's methods. */
export type DnsProvidersStoreShape = DnsProvidersStoreImpl

/** Effect key = NestJS token. */
export class DnsProvidersStore extends Context.Service<
    DnsProvidersStore,
    DnsProvidersStoreShape
>()('fleet/DnsProvidersStore') {
    /** Resolves the requirements the methods name when a call runs. */
    static readonly live: DnsProvidersStoreShape = new DnsProvidersStoreImpl()
}
