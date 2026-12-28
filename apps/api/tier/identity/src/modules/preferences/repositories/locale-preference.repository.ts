import { eq } from 'drizzle-orm'
import { Context, Effect } from 'effect'

import type { IdentityLocale } from '@deployer/identity-contracts'
import { userLocalePreferences } from '@deployer/schema/global/platform/i18n'
import {
    DatabasePort,
    storage,
} from '@deployer/shared/core/modules/database/storage'

export type LocalePreferenceRecord = {
    readonly userId: string
    readonly locale: IdentityLocale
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
        locale: IdentityLocale
    ) => Effect.Effect<LocalePreferenceRecord, unknown, DatabasePort>
}

export class LocalePreferenceRepository extends Context.Service<
    LocalePreferenceRepository,
    LocalePreferenceRepositoryShape
>()('identity/LocalePreferenceRepository') {
    static readonly live = class LocalePreferenceRepositoryImpl implements LocalePreferenceRepositoryShape {
        findByUserId(
            userId: string
        ): ReturnType<LocalePreferenceRepositoryShape['findByUserId']> {
            return Effect.gen(function* () {
                const database = yield* DatabasePort
                return yield* storage(database, (db) =>
                    Effect.gen(function* () {
                        const [row] = yield* db
                            .select()
                            .from(userLocalePreferences)
                            .where(eq(userLocalePreferences.userId, userId))
                            .limit(1)
                        return row === undefined ? null : toRecord(row)
                    })
                )
            })
        }

        upsert(
            userId: string,
            locale: IdentityLocale
        ): ReturnType<LocalePreferenceRepositoryShape['upsert']> {
            return Effect.gen(function* () {
                const database = yield* DatabasePort
                const now = new Date()
                return yield* storage(database, (db) =>
                    Effect.gen(function* () {
                        const [row] = yield* db
                            .insert(userLocalePreferences)
                            .values({ userId, locale, updatedAt: now })
                            .onConflictDoUpdate({
                                target: userLocalePreferences.userId,
                                set: { locale, updatedAt: now },
                            })
                            .returning()
                        if (row === undefined) {
                            return yield* Effect.fail(
                                new Error(
                                    'locale preference upsert returned no row'
                                )
                            )
                        }
                        return toRecord(row)
                    })
                )
            })
        }
    }
}
