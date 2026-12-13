import {
    pgTable,
    text,
    timestamp,
    boolean,
    uuid,
    jsonb,
    index,
    uniqueIndex,
} from 'drizzle-orm/pg-core'

import { encryptedText } from '../../codecs/codec-registry'

/**
 * GitLab source provider accounts.
 *
 * Mirrors `github_apps` but for the simpler GitLab model: a GitLab account is
 * an instance URL + a personal/project access token (no OAuth app manifest).
 * One row per configured GitLab account.
 */
export const gitlabApps = pgTable(
    'gitlab_apps',
    {
        id: uuid('id').primaryKey().defaultRandom(),
        name: text('name').notNull(),
        /** GitLab instance base URL, e.g. https://gitlab.com or a self-hosted host. */
        url: text('url').notNull(),
        /** Personal / project access token (encrypted at rest). */
        accessToken: encryptedText('access_token').notNull(),
        /**
         * The shared secret GitLab puts in `X-Gitlab-Token` on every delivery.
         * Nullable: accounts created before webhooks were wired have none, and
         * the guard fails CLOSED for those accounts until one is set.
         */
        webhookSecret: encryptedText('webhook_secret'),
        isActive: boolean('is_active').notNull().default(true),
        createdAt: timestamp('created_at', { withTimezone: true })
            .$defaultFn(() => new Date())
            .notNull(),
        updatedAt: timestamp('updated_at', { withTimezone: true })
            .$defaultFn(() => new Date())
            .notNull(),
    },
    (table) => [index('gitlab_apps_created_at_idx').on(table.createdAt)]
)

/**
 * GitLab webhook deliveries, the durable idempotency checkpoint.
 *
 * `delivery_id` is the event UUID GitLab sends (`X-Gitlab-Event-UUID`, or the
 * `Idempotency-Key` header), or a stable hash derived from the event body for
 * older GitLab versions. The unique index makes the first INSERT the atomic
 * claim: a GitLab retry conflicts and is skipped, even across a process
 * restart. Mirrors `github_webhook_events`; the deployment path itself stays
 * the shared runtime trigger registry.
 */
export const gitlabWebhookEvents = pgTable(
    'gitlab_webhook_events',
    {
        id: uuid('id').primaryKey().defaultRandom(),
        gitlabAppId: uuid('gitlab_app_id').references(() => gitlabApps.id, {
            onDelete: 'cascade',
        }),
        event: text('event').notNull(),
        deliveryId: text('delivery_id').notNull(),
        payload: jsonb('payload').notNull(),
        processed: boolean('processed').notNull().default(false),
        processedAt: timestamp('processed_at', { withTimezone: true }),
        error: text('error'),
        createdAt: timestamp('created_at', { withTimezone: true })
            .$defaultFn(() => new Date())
            .notNull(),
    },
    (table) => [
        uniqueIndex('gitlab_webhook_events_delivery_id_uniq_idx').on(
            table.deliveryId
        ),
        index('gitlab_webhook_events_app_id_idx').on(table.gitlabAppId),
        index('gitlab_webhook_events_created_at_idx').on(table.createdAt),
    ]
)
