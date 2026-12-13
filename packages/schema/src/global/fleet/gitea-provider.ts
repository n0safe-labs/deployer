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
 * Gitea source provider accounts.
 *
 * A Gitea account is an instance URL + a personal/project access token (no
 * OAuth app manifest — Gitea has no GitHub-App equivalent). The authenticated
 * login is stored alongside the token: Gitea's git-over-HTTP authentication
 * takes a username and the token as the password, unlike GitHub's
 * "any username" Basic auth, so the clone credential needs the real one.
 */
export const giteaApps = pgTable(
    'gitea_apps',
    {
        id: uuid('id').primaryKey().defaultRandom(),
        name: text('name').notNull(),
        /** Gitea instance base URL, e.g. https://gitea.example.com or a subpath. */
        url: text('url').notNull(),
        /**
         * The login `GET /api/v1/user` answered for `accessToken`. Nullable for
         * accounts created before the login was recorded; the clone then falls
         * back to Gitea's `oauth2` username convention.
         */
        username: text('username'),
        /** Personal / project access token (encrypted at rest). */
        accessToken: encryptedText('access_token').notNull(),
        /**
         * The webhook secret Gitea signs every delivery with (HMAC-SHA256 of
         * the raw body in `X-Gitea-Signature`). Nullable: accounts without one
         * fail CLOSED at the webhook guard until a secret is set.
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
    (table) => [index('gitea_apps_created_at_idx').on(table.createdAt)]
)

/**
 * Gitea webhook deliveries, the durable idempotency checkpoint.
 *
 * `delivery_id` is `X-Gitea-Delivery` when Gitea sends it, or a stable hash of
 * the facts that make two deliveries the same event. The unique index makes
 * the first INSERT the atomic claim: a retry conflicts and is skipped, even
 * across a process restart. Mirrors `github_webhook_events` and
 * `gitlab_webhook_events`; the deployment path itself stays the shared runtime
 * trigger registry.
 */
export const giteaWebhookEvents = pgTable(
    'gitea_webhook_events',
    {
        id: uuid('id').primaryKey().defaultRandom(),
        giteaAppId: uuid('gitea_app_id').references(() => giteaApps.id, {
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
        uniqueIndex('gitea_webhook_events_delivery_id_uniq_idx').on(
            table.deliveryId
        ),
        index('gitea_webhook_events_app_id_idx').on(table.giteaAppId),
        index('gitea_webhook_events_created_at_idx').on(table.createdAt),
    ]
)
