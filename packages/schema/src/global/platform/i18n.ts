import { sql } from 'drizzle-orm'
import { check, pgTable, text, timestamp } from 'drizzle-orm/pg-core'

import { user } from '../identity/auth'

/**
 * Per-user locale preference.
 *
 * ── WHY ONE ROW PER USER, KEYED BY THE ACCOUNT ──────────────────────────────
 * The language belongs to the person, not the tenant: the same account must read
 * the console in the same language on every device. `user_id` IS the primary key,
 * so a second write updates the one row instead of appending a history nobody
 * reads, and the cascade removes the preference with the account.
 *
 * ── WHY TEXT + CHECK, NOT A POSTGRES ENUM ───────────────────────────────────
 * The supported set is a product list, not a database type: adding a locale is a
 * normal migration, and an invented value fails at the row that stored it. The
 * CHECK lists the SAME set as `SUPPORTED_LOCALES` in
 * `@deployer/bff-contracts/modules/i18n` (`en`, `de`); this is the last line of
 * defence behind the BFF's own validation, not the only one.
 *
 * The row type is exported for the repository. The table is imported by subpath
 * and is not re-exported from the platform barrel yet: the shared barrel and the
 * ownership claim land with the BFF module registration (see
 * `docs/feature-wave/B10-i18n-integration.md`).
 */

/** The locales the database accepts. Keep identical to the contract's list. */
export type SupportedLocale = 'en' | 'de'

export const userLocalePreferences = pgTable(
    'user_locale_preferences',
    {
        /** The Better Auth user; one preference per account. */
        userId: text('user_id')
            .primaryKey()
            .references(() => user.id, { onDelete: 'cascade' }),
        /** The chosen language. The CHECK below is the database's own guard. */
        locale: text('locale').$type<SupportedLocale>().notNull(),
        /** When the choice was last written; the read reports it as the preference time. */
        updatedAt: timestamp('updated_at', { withTimezone: true })
            .defaultNow()
            .notNull(),
    },
    (table) => [
        check(
            'user_locale_preferences_locale_check',
            sql`${table.locale} IN ('en', 'de')`
        ),
    ]
)

export type UserLocalePreferenceRow = typeof userLocalePreferences.$inferSelect
export type UserLocalePreferenceInsert =
    typeof userLocalePreferences.$inferInsert
