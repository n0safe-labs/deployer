import { eq } from 'drizzle-orm'
import { Context, Effect } from 'effect'

import type { Locale } from '@deployer/bff-contracts/modules/i18n'
import { userLocalePreferences } from '@deployer/nest-schema/global/platform/i18n'
import {
    DatabasePort,
    storage,
} from '@deployer/shared/core/modules/database/storage'

/**
 * The locale-preference store.
 *
 * One row per account, keyed by the user id: the repository never takes an id from
 * a request body, and the upsert targets `user_id` so a second choice replaces the
 * first instead of failing on the primary key. `updatedAt` is written by the
 * repository (the server clock), never by the caller.
 *
 * The row type stays inside this module; the service projects it into the
 * contract's `LocalePreference`, so a column rename does not reach the screen.
 */

export type LocalePreferenceRecord = {
    readonly userId: string
    readonly locale: Locale
    /** ISO timestamp from the stored `updated_at`. */
    readonly updatedAt: string
}

const toRecord = (
    row: typeof userLocalePreferences.$inferSelect
): LocalePreferenceRecord => ({
    userId: row.userId,
    locale: row.locale,
    updatedAt: row.updatedAt.toISOString(),
})

export type LocalePreferenceRepositoryShape = {
    readonly findByUserId: (
        userId: string
    ) => Effect.Effect<LocalePreferenceRecord | null, unknown, DatabasePort>
    readonly upsert: (
        userId: string,
        locale: Locale
    ) => Effect.Effect<LocalePreferenceRecord, unknown, DatabasePort>
}

export class LocalePreferenceRepository extends Context.Service<
    LocalePreferenceRepository,
    LocalePreferenceRepositoryShape
>()('bff/LocalePreferenceRepository') {
    static readonly live = class LocalePreferenceRepositoryImpl implements LocalePreferenceRepositoryShape {
        findByUserId(
            userId: string
        ): ReturnType<LocalePreferenceRepositoryShape['findByUserId']> {
            return Effect.gen(function* () {
                const database = yield* DatabasePort
                return yield* storage(database, async () => {
                    const [row] = await database.db
                        .select()
                        .from(userLocalePreferences)
                        .where(eq(userLocalePreferences.userId, userId))
                        .limit(1)
                    return row === undefined ? null : toRecord(row)
                })
            })
        }

        upsert(
            userId: string,
            locale: Locale
        ): ReturnType<LocalePreferenceRepositoryShape['upsert']> {
            return Effect.gen(function* () {
                const database = yield* DatabasePort
                const now = new Date()
                return yield* storage(database, async () => {
                    const [row] = await database.db
                        .insert(userLocalePreferences)
                        .values({ userId, locale, updatedAt: now })
                        .onConflictDoUpdate({
                            target: userLocalePreferences.userId,
                            set: { locale, updatedAt: now },
                        })
                        .returning()
                    if (row === undefined) {
                        throw new Error(
                            'locale preference upsert returned no row'
                        )
                    }
                    return toRecord(row)
                })
            })
        }
    }
}
