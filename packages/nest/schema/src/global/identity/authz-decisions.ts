import { sql } from 'drizzle-orm'
import {
    bigserial,
    boolean,
    check,
    index,
    integer,
    pgTable,
    text,
    timestamp,
} from 'drizzle-orm/pg-core'

/**
 * The bounded authorization decision log (`AUTHZ-030`, `AUTHZ-043`).
 *
 * Explain writes one row per permission it evaluated; the admin drawer reads the most
 * recent rows for the same subject. This is the persisted source of truth behind the
 * "why?" screen, not a sampled telemetry stream.
 *
 * ── BOUNDED BY THE WRITER, NOT AN UNBOUNDED APPEND ─────────────────────────
 * A decision log that is never pruned is a disk-filling liability and a PII archive.
 * `RoleRepository.appendDecisions` deletes everything older than the newest 5000 rows
 * INSIDE the inserting transaction, so the table is a fixed-size window. The primary
 * key (`id`) is the ordering the delete uses; a separate `id` index is created in the
 * migration so that delete is cheap even on a restored table that was not VACUUMed.
 *
 * `actor_id` is REDACTED before insert (the service hashes the subject id). `reason`
 * is the decision's own explanation, scrubbed of token-shaped values. The table is
 * not a place to store a raw grant, a session or a credential.
 */
export const authzDecisions = pgTable(
    'authz_decisions',
    {
        /** Monotonic: the retention window is "everything at or below max(id) - 5000". */
        id: bigserial('id', { mode: 'number' }).primaryKey(),
        at: timestamp('at', { withTimezone: true }).notNull().defaultNow(),
        actorKind: text('actor_kind').notNull(),
        /** Hashed/redacted subject id: the log must not become a second account directory. */
        actorId: text('actor_id').notNull(),
        actorRole: text('actor_role'),
        permission: text('permission').notNull(),
        resource: text('resource').notNull(),
        action: text('action').notNull(),
        scopeKind: text('scope_kind').notNull(),
        scopeId: text('scope_id'),
        decision: text('decision').$type<'allow' | 'deny'>().notNull(),
        /** `shadow` for an explain preview; `enforce` when a request was actually gated. */
        mode: text('mode').$type<'shadow' | 'enforce'>().notNull(),
        enforced: boolean('enforced').notNull(),
        wouldStatus: integer('would_status').notNull(),
        reason: text('reason').notNull(),
        undeclared: boolean('undeclared').notNull().default(false),
        correlationId: text('correlation_id'),
    },
    (table) => [
        check(
            'authz_decisions_decision_check',
            sql`${table.decision} in ('allow', 'deny')`
        ),
        check(
            'authz_decisions_mode_check',
            sql`${table.mode} in ('shadow', 'enforce')`
        ),
        index('authz_decisions_at_idx').on(table.at.desc()),
        index('authz_decisions_actor_at_idx').on(
            table.actorId,
            table.at.desc()
        ),
        index('authz_decisions_permission_at_idx').on(
            table.permission,
            table.at.desc()
        ),
        // DELETE-friendly: retention deletes `id <= cutoff`, so the PK order is the read order.
        index('authz_decisions_retention_idx').on(table.id),
    ]
)

export type AuthzDecisionRow = typeof authzDecisions.$inferSelect
export type AuthzDecisionInsert = typeof authzDecisions.$inferInsert
