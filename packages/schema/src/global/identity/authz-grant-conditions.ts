import { sql } from 'drizzle-orm'
import {
    check,
    index,
    jsonb,
    pgTable,
    text,
    timestamp,
    uniqueIndex,
    uuid,
} from 'drizzle-orm/pg-core'

import { authzGrants } from './authz'

/**
 * The typed condition of ONE grant (`AUTHZ-002`, `AUTHZ-053`).
 *
 * ── WHY A SIBLING TABLE, NOT A COLUMN ──────────────────────────────────────
 * `authz_grants.condition` already exists, but it is an untyped JSONB blob: a DFilter
 * expression, a legacy rule, or a free-form note depending on who wrote the row. The
 * evaluator needs a small, fixed vocabulary it can check — `owner`, `environment`,
 * `time`, `ip` — and the UI needs to name the predicate without parsing JSON. One typed
 * row per grant keeps the old column as the compatibility surface and gives the new
 * code a shape it can reason about.
 *
 * ── THE CHECK THE WRITER MUST STILL SATISFY ────────────────────────────────
 * `authz_grants` requires a NON-NULL `condition` for `effect = 'deny'`
 * (`authz_grants_effect_check` plus the historical deny-must-say-why rule). This table
 * does not lift that: a deny writer MUST also write a JSONB condition to
 * `authz_grants.condition` (the repository writes `{ kind, ...params, reason }`, or at
 * least `{ reason }`). A sibling row alone is not enough and a migration that inserted
 * only one would fail the existing CHECK.
 *
 * ── EXPIRY IS NOT HERE ─────────────────────────────────────────────────────
 * `expires_at` / `not_before` stay on `authz_grants`: they are grant lifetime, not a
 * condition, and the live-grant indexes already read them.
 */
export type AuthzGrantConditionKind =
    'owner' | 'environment' | 'time' | 'ip' | 'cidr' | 'ip-range' | 'weekday'

export const authzGrantConditions = pgTable(
    'authz_grant_conditions',
    {
        id: uuid('id').primaryKey().defaultRandom(),
        /** One condition per grant; the unique index below makes a second one a bug, not a second rule. */
        grantId: uuid('grant_id')
            .notNull()
            .references(() => authzGrants.id, { onDelete: 'cascade' }),
        kind: text('kind').$type<AuthzGrantConditionKind>().notNull(),
        /** `ownerId`, `kind`, `notBefore` / `notAfter`, `ip` — the predicate's own arguments. */
        params: jsonb('params')
            .$type<Readonly<Record<string, unknown>>>()
            .notNull()
            .default({}),
        /** Why the condition exists; a deny always carries one. */
        reason: text('reason'),
        createdAt: timestamp('created_at', { withTimezone: true })
            .notNull()
            .defaultNow(),
    },
    (table) => [
        uniqueIndex('authz_grant_conditions_grant_id_key').on(table.grantId),
        index('authz_grant_conditions_kind_idx').on(table.kind),
        check(
            'authz_grant_conditions_kind_check',
            sql`${table.kind} in ('owner', 'environment', 'time', 'ip', 'cidr', 'ip-range', 'weekday')`
        ),
    ]
)

export type AuthzGrantConditionRow = typeof authzGrantConditions.$inferSelect
export type AuthzGrantConditionInsert = typeof authzGrantConditions.$inferInsert
