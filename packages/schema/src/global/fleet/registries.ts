import {
    boolean,
    pgTable,
    text,
    timestamp,
    uniqueIndex,
    uuid,
} from 'drizzle-orm/pg-core'

import { encryptedText } from '../../codecs/codec-registry'

/**
 * A container registry the platform can pull from and push to (CLUSTER-050).
 *
 * The password/token is `encryptedText`: sealed by the schema codec at write, unsealed at read, and
 * NEVER part of a read model — the service maps rows to a view without it, so a credential cannot leak
 * through an API response.
 *
 * `host` is the registry as it appears in an image reference (`ghcr.io`, `registry.example:5000`,
 * `docker.io`). Unique so one image host resolves to exactly one credential.
 */
export const registries = pgTable(
    'registries',
    {
        id: uuid('id').primaryKey().defaultRandom(),
        name: text('name').notNull(),
        host: text('host').notNull(),
        username: text('username').notNull(),
        password: encryptedText('password').notNull(),
        isActive: boolean('is_active').notNull().default(true),
        createdAt: timestamp('created_at', { withTimezone: true })
            .notNull()
            .defaultNow(),
        updatedAt: timestamp('updated_at', { withTimezone: true })
            .notNull()
            .defaultNow()
            .$onUpdate(() => new Date()),
    },
    (table) => [uniqueIndex('registries_host_unique').on(table.host)]
)

export type RegistryRow = typeof registries.$inferSelect
export type RegistryInsert = typeof registries.$inferInsert
