import {
    boolean,
    index,
    pgTable,
    text,
    timestamp,
    uniqueIndex,
    uuid,
} from 'drizzle-orm/pg-core'

import { encryptedText } from '../../codecs/codec-registry'

/**
 * C05 / FEAT-041 — a project's own registry push/pull credential.
 *
 * ── WHY A SECOND CREDENTIAL TABLE ──────────────────────────────────────────
 * `registries` (fleet, CLUSTER-050) is the PLATFORM's credential: one row per
 * host, used by every tenant. A project may push to its own registry namespace
 * (GHCR org token, a private Harbor project) and that token must not be shared
 * with another project. This table scopes a credential to one project and one
 * image host.
 *
 * ── THE SECRET ─────────────────────────────────────────────────────────────
 * `password` is `encryptedText`: sealed by the schema codec on write and opened
 * on read. A read model maps the row to a view with `hasPassword`, never the
 * value, so the secret cannot leak through an API answer. The runtime is the
 * only reader that needs the plaintext (to build the OCI `Authorization`
 * header) and never logs it.
 *
 * ── THE HOST KEY ───────────────────────────────────────────────────────────
 * `(project_id, host)` is unique. `host` is normalized before storage
 * (lower-case, no scheme/trailing slash, Docker Hub aliases → `docker.io`) so
 * two spellings of one registry cannot become two credentials and an image
 * reference resolves to exactly one.
 */
export const projectRegistryCredentials = pgTable(
    'project_registry_credentials',
    {
        id: uuid('id').primaryKey().defaultRandom(),
        projectId: uuid('project_id').notNull(),
        name: text('name').notNull(),
        host: text('host').notNull(),
        username: text('username').notNull(),
        password: encryptedText('password').notNull(),
        isActive: boolean('is_active').notNull().default(true),
        /** The last time a registry call actually used this credential. */
        lastUsedAt: timestamp('last_used_at', { withTimezone: true }),
        createdAt: timestamp('created_at', { withTimezone: true })
            .notNull()
            .defaultNow(),
        updatedAt: timestamp('updated_at', { withTimezone: true })
            .notNull()
            .defaultNow()
            .$onUpdate(() => new Date()),
    },
    (table) => [
        uniqueIndex('project_registry_credentials_project_host_unique').on(
            table.projectId,
            table.host
        ),
        index('project_registry_credentials_project_created_idx').on(
            table.projectId,
            table.createdAt
        ),
    ]
)

export type ProjectRegistryCredentialRow =
    typeof projectRegistryCredentials.$inferSelect
export type ProjectRegistryCredentialInsert =
    typeof projectRegistryCredentials.$inferInsert
