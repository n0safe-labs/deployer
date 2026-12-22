import { sql } from 'drizzle-orm'
import {
    boolean,
    check,
    index,
    pgTable,
    text,
    timestamp,
    uniqueIndex,
    uuid,
} from 'drizzle-orm/pg-core'

import { encryptedText } from '../../codecs/codec-registry'

/** The git hosts a config-repo connection may name (generic covers an unmappable remote). */
export type ConfigRepoConnectionProvider =
    'github' | 'gitlab' | 'bitbucket' | 'gitea' | 'generic'

/**
 * Tenant-scoped configuration repository connections (H07 feature 1).
 *
 * ── SECRETS ────────────────────────────────────────────────────────────────
 * `access_token` is an `encryptedText` column: the schema codec seals it on
 * the way to Postgres and unseals it on read, and no contract or view maps it
 * back to a caller. `remote_url` is validated credential-free; the service
 * still redacts any embedded credentials from every output as defence in depth.
 *
 * ── ACTIVE NAME UNIQUENESS ─────────────────────────────────────────────────
 * A tenant may reuse a connection name after disconnecting the older row. The
 * partial unique index applies only to active rows (`is_active = true`), while
 * the service reads the newest active row for git resolution.
 */
export const configRepoConnections = pgTable(
    'config_repo_connections',
    {
        id: uuid('id').primaryKey().defaultRandom(),
        organizationId: text('organization_id').notNull(),
        name: text('name').notNull(),
        provider: text('provider')
            .$type<ConfigRepoConnectionProvider>()
            .notNull(),
        remoteUrl: text('remote_url').notNull(),
        branch: text('branch').notNull().default('main'),
        /** Write-only sealed PAT/access token; never returned by a read. */
        accessToken: encryptedText('access_token'),
        isActive: boolean('is_active').notNull().default(true),
        createdBy: text('created_by'),
        createdAt: timestamp('created_at', { withTimezone: true })
            .defaultNow()
            .notNull(),
        updatedAt: timestamp('updated_at', { withTimezone: true })
            .defaultNow()
            .notNull(),
    },
    (table) => [
        index('config_repo_connections_organization_active_idx').on(
            table.organizationId,
            table.isActive
        ),
        uniqueIndex('config_repo_connections_active_name_uidx')
            .on(table.organizationId, table.name)
            .where(sql`${table.isActive} = true`),
        check(
            'config_repo_connections_provider_check',
            sql`${table.provider} IN ('github', 'gitlab', 'bitbucket', 'gitea', 'generic')`
        ),
    ]
)

export type ConfigRepoConnectionRow = typeof configRepoConnections.$inferSelect
export type ConfigRepoConnectionInsert =
    typeof configRepoConnections.$inferInsert
