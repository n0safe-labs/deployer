import {
    boolean,
    index,
    jsonb,
    pgTable,
    text,
    timestamp,
    uniqueIndex,
    uuid,
} from 'drizzle-orm/pg-core'

import { encryptedText } from '../../codecs/codec-registry'

/**
 * A cloud account the platform can create nodes with.
 *
 * The API token is `encryptedText`: sealed at write, unsealed at read, and never part of a
 * read model — the cloud services map a row to a view without it, so a credential cannot leak
 * through an API response.
 *
 * `provider` is the provider id (`hetzner`, `digitalocean`); `label` is the operator's name for
 * this account. Both are unique together: one account per provider and label.
 */
export const cloudAccounts = pgTable(
    'cloud_accounts',
    {
        id: uuid('id').primaryKey().defaultRandom(),
        provider: text('provider').notNull(),
        label: text('label').notNull(),
        apiToken: encryptedText('api_token').notNull(),
        isActive: boolean('is_active').notNull().default(true),
        createdAt: timestamp('created_at', { withTimezone: true })
            .notNull()
            .defaultNow(),
        updatedAt: timestamp('updated_at', { withTimezone: true })
            .notNull()
            .defaultNow()
            .$onUpdate(() => new Date()),
    },
    (table) => [
        uniqueIndex('cloud_accounts_provider_label_unique').on(
            table.provider,
            table.label
        ),
    ]
)

/**
 * One persisted credential-validation attempt for a cloud account.
 *
 * `detail` is operator-facing and already redacted by the accounts service; it never carries the
 * API token. Rows are appended by explicit probes and by token checks during create/update.
 */
export const cloudAccountValidations = pgTable(
    'cloud_account_validations',
    {
        id: uuid('id').primaryKey().defaultRandom(),
        accountId: uuid('account_id')
            .notNull()
            .references(() => cloudAccounts.id, { onDelete: 'cascade' }),
        valid: boolean('valid').notNull(),
        detail: text('detail'),
        checkedAt: timestamp('checked_at', { withTimezone: true })
            .notNull()
            .defaultNow(),
        actorId: text('actor_id'),
        createdAt: timestamp('created_at', { withTimezone: true })
            .notNull()
            .defaultNow(),
    },
    (table) => [
        index('cloud_account_validations_account_checked_idx').on(
            table.accountId,
            table.checkedAt
        ),
    ]
)

/**
 * One server this platform asked a cloud provider to create.
 *
 * The row is written BEFORE the provider call (`requested`) and updated with the provider's
 * answer (`running` or `failed`). `providerServerId` is the provider's id for the machine, and
 * `destroyedAt` is set only after the provider confirmed the deletion (or the server was
 * already gone). `lastError` is the operator-facing reason the last step failed — it never
 * carries a credential.
 *
 * `providerServerId` is unique per provider: two rows cannot claim the same remote machine.
 */
export const cloudServers = pgTable(
    'cloud_servers',
    {
        id: uuid('id').primaryKey().defaultRandom(),
        accountId: uuid('account_id')
            .notNull()
            .references(() => cloudAccounts.id, { onDelete: 'restrict' }),
        provider: text('provider').notNull(),
        providerServerId: text('provider_server_id'),
        name: text('name').notNull(),
        region: text('region').notNull(),
        size: text('size').notNull(),
        image: text('image').notNull(),
        sshKeyIds: jsonb('ssh_key_ids')
            .$type<string[]>()
            .notNull()
            .$defaultFn(() => []),
        labels: jsonb('labels')
            .$type<Record<string, string>>()
            .notNull()
            .$defaultFn(() => ({})),
        /** requested | creating | running | failed | destroyed */
        status: text('status').notNull().default('requested'),
        lastError: text('last_error'),
        /** SHA-256 of the provider-side proof label an adoption verified; null for created rows. */
        adoptionProofHash: text('adoption_proof_hash'),
        adoptedAt: timestamp('adopted_at', { withTimezone: true }),
        adoptedBy: text('adopted_by'),
        ipv4: text('ipv4'),
        ipv6: text('ipv6'),
        createdAt: timestamp('created_at', { withTimezone: true })
            .notNull()
            .defaultNow(),
        updatedAt: timestamp('updated_at', { withTimezone: true })
            .notNull()
            .defaultNow()
            .$onUpdate(() => new Date()),
        destroyedAt: timestamp('destroyed_at', { withTimezone: true }),
    },
    (table) => [
        index('cloud_servers_account_idx').on(table.accountId),
        index('cloud_servers_status_idx').on(table.status),
        uniqueIndex('cloud_servers_provider_server_unique').on(
            table.provider,
            table.providerServerId
        ),
    ]
)

export type CloudAccountRow = typeof cloudAccounts.$inferSelect
export type CloudAccountInsert = typeof cloudAccounts.$inferInsert
export type CloudServerRow = typeof cloudServers.$inferSelect
export type CloudServerInsert = typeof cloudServers.$inferInsert
export type CloudAccountValidationRow =
    typeof cloudAccountValidations.$inferSelect
export type CloudAccountValidationInsert =
    typeof cloudAccountValidations.$inferInsert
