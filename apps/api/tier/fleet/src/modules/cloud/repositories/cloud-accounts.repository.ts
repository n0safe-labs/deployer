import { and, desc, eq } from 'drizzle-orm'
import { Context, Effect } from 'effect'

import {
    cloudAccountValidations,
    cloudAccounts,
    type CloudAccountRow,
    type CloudAccountValidationRow,
} from '@deployer/schema/global/fleet/cloud'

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

    recordValidation(values: {
        accountId: string
        valid: boolean
        detail?: string | null
        checkedAt?: Date
        actorId?: string | null
    }) {
        return Effect.gen(function* () {
            const database = yield* FleetDb
            return yield* database.use(
                async (db): Promise<CloudAccountValidationRow> => {
                    const rows = await db
                        .insert(cloudAccountValidations)
                        .values({
                            accountId: values.accountId,
                            valid: values.valid,
                            detail: values.detail ?? null,
                            checkedAt: values.checkedAt ?? new Date(),
                            actorId: values.actorId ?? null,
                        })
                        .returning()
                    const row = rows[0]
                    if (row === undefined) {
                        throw new Error(
                            'cloud_account_validations insert returned no row'
                        )
                    }
                    return row
                }
            )
        })
    }

    listValidations(accountId: string, limit = 50) {
        return Effect.gen(function* () {
            const database = yield* FleetDb
            return yield* database.use(
                async (db): Promise<CloudAccountValidationRow[]> =>
                    db
                        .select()
                        .from(cloudAccountValidations)
                        .where(eq(cloudAccountValidations.accountId, accountId))
                        .orderBy(
                            desc(cloudAccountValidations.checkedAt),
                            desc(cloudAccountValidations.createdAt),
                            desc(cloudAccountValidations.id)
                        )
                        .limit(Math.min(200, Math.max(1, Math.floor(limit))))
            )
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
