import { sql } from 'drizzle-orm'
import {
    index,
    integer,
    jsonb,
    pgEnum,
    pgTable,
    text,
    timestamp,
    uniqueIndex,
    uuid,
} from 'drizzle-orm/pg-core'

import { managedDatabases } from './managed-database'

/**
 * The managed-database lifecycle ledger (C08 slot 0170).
 *
 * One row per operator-visible action: create, resize, engine upgrade, backup,
 * restore, credential rotation and delete. The row is written BEFORE the side
 * effect and closed after it, so a crash between the two leaves evidence of an
 * attempt instead of an unexplained state.
 *
 * `database_id` is `ON DELETE SET NULL`: THE OPERATION ROW OUTLIVES THE DATABASE
 * IT DELETES. A delete that removes the last reference must not cascade its own
 * history away, so `database_name` is a snapshot and `project_id` keeps the row
 * scoped after the reference is gone.
 *
 * The delete confirmation token is never stored. `confirmation_token_hash` is
 * its SHA-256; the plaintext exists only in the response that minted it.
 */
export const databaseOperationKindEnum = pgEnum('database_operation_kind', [
    'create',
    'resize',
    'upgrade_engine',
    'backup',
    'restore',
    'rotate_credentials',
    'delete',
    'drill',
    'import',
])

export const databaseOperationStatusEnum = pgEnum('database_operation_status', [
    'pending',
    'running',
    'succeeded',
    'failed',
    'refused',
])

export const databaseOperations = pgTable(
    'database_operations',
    {
        id: uuid('id').primaryKey().defaultRandom(),
        /** The project the database belonged to; kept after the row is deleted. */
        projectId: uuid('project_id').notNull(),
        /** Null once the database this row describes was deleted. */
        databaseId: uuid('database_id').references(() => managedDatabases.id, {
            onDelete: 'set null',
        }),
        serviceId: uuid('service_id'),
        /** A snapshot: the name is readable even after the database is gone. */
        databaseName: text('database_name').notNull(),
        kind: databaseOperationKindEnum('kind').notNull(),
        status: databaseOperationStatusEnum('status')
            .notNull()
            .default('pending'),
        /**
         * Durable lifecycle state for leases/reaper: pending | running |
         * succeeded | failed | refused | interrupted. `status` remains the
         * coarse public enum; `state` records the interrupted outcome.
         */
        state: text('state').notNull().default('pending'),
        /** Replica/worker that currently owns the lease for this operation. */
        leaseOwner: text('lease_owner'),
        leaseExpiresAt: timestamp('lease_expires_at', { withTimezone: true }),
        heartbeatAt: timestamp('heartbeat_at', { withTimezone: true }),
        interruptedAt: timestamp('interrupted_at', { withTimezone: true }),
        /** Who asked; null for a system actor (provisioning, scheduler). */
        actor: text('actor'),
        /** Client-chosen retry key for an action that accepts one. */
        idempotencyKey: text('idempotency_key'),
        attempt: integer('attempt').notNull().default(0),
        /** SHA-256 (hex) of a one-shot confirmation token; never the token. */
        confirmationTokenHash: text('confirmation_token_hash'),
        confirmationExpiresAt: timestamp('confirmation_expires_at', {
            withTimezone: true,
        }),
        /** The request as it was made, including the delete plan's dependents. */
        params: jsonb('params').$type<Record<string, unknown> | null>(),
        /** What the provider answered; never a credential. */
        result: jsonb('result').$type<Record<string, unknown> | null>(),
        /** The machine-readable refusal/failure code; see the contract enum. */
        errorCode: text('error_code'),
        /** A safe sentence; it never contains a password or command output. */
        error: text('error'),
        startedAt: timestamp('started_at', { withTimezone: true }),
        finishedAt: timestamp('finished_at', { withTimezone: true }),
        createdAt: timestamp('created_at', { withTimezone: true })
            .notNull()
            .defaultNow(),
        updatedAt: timestamp('updated_at', { withTimezone: true })
            .notNull()
            .defaultNow(),
    },
    (table) => [
        // NULLS DISTINCT (the default): a row without a key is not a duplicate
        // of another row without one, while a retry with the same key is.
        uniqueIndex('database_operations_database_idempotency_uidx').on(
            table.databaseId,
            table.idempotencyKey
        ),
        index('database_operations_database_created_idx').on(
            table.databaseId,
            table.createdAt.desc()
        ),
        index('database_operations_project_created_idx').on(
            table.projectId,
            table.createdAt.desc()
        ),
        index('database_operations_status_created_idx').on(
            table.status,
            table.createdAt
        ),
        uniqueIndex('database_operations_drill_active_uidx')
            .on(table.databaseId)
            .where(
                sql`"deployer_database_operation_kind_text"("kind") = 'drill' AND "status" IN ('pending', 'running')`
            ),
    ]
)

export type DatabaseOperationRow = typeof databaseOperations.$inferSelect
export type DatabaseOperationInsert = typeof databaseOperations.$inferInsert
