import { index, pgTable, text, timestamp, uuid } from 'drizzle-orm/pg-core'

import { user } from './auth'

/**
 * Platform invitations (`AUTH-065`), owned by the identity service.
 *
 * This is NOT the plugin's `platform_invite` table: the token is stored HASHED (the raw value is shown once), the row
 * carries the grant it will hand out, and single use is decided by a conditional `UPDATE`, not by a read-then-write.
 *
 * `role` is the platform role the accepted account gets. The service caps it against the INVITER's own rank, and
 * `superAdmin` is never inviteable, so the table cannot hold an escalation even if a writer is wrong.
 */
export const invitations = pgTable(
    'invitations',
    {
        id: uuid('id').primaryKey().defaultRandom(),
        /** SHA-256 of the token. The token itself exists only in the create response. */
        tokenHash: text('token_hash').notNull().unique(),
        email: text('email').notNull(),
        /** The platform role the invitee receives on accept. */
        role: text('role').notNull(),
        /** Who issued it. Kept when the inviter is deleted: the row is an audit fact, not a child. */
        createdBy: text('created_by').references(() => user.id, {
            onDelete: 'set null',
        }),
        expiresAt: timestamp('expires_at').notNull(),
        usedAt: timestamp('used_at'),
        revokedAt: timestamp('revoked_at'),
        createdAt: timestamp('created_at').defaultNow().notNull(),
    },
    (table) => [
        index('invitations_email_idx').on(table.email),
        index('invitations_pending_idx').on(table.expiresAt, table.usedAt),
    ]
)
