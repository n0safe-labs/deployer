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
 * Bitbucket Cloud source provider accounts.
 *
 * A Bitbucket Cloud account is a WORKSPACE plus a credential. Unlike GitLab
 * (`gitlab_apps.url`), there is no self-hosted instance to point at: every
 * repository lives at `bitbucket.org/<workspace>/<repo>`, so the workspace slug
 * is the account identity and the link between a webhook delivery and the
 * credential that verifies it.
 *
 * Two credential shapes are supported:
 *   - `app_password`: HTTP Basic with the Bitbucket username and the password;
 *   - `access_token`: a repository/project/workspace access token. The REST API
 *     takes it as a Bearer token, while git over HTTPS takes it as the password
 *     for the static `x-token-auth` username.
 *
 * `access_token` and `webhook_secret` are `encryptedText`: encryption happens in
 * the column codec's `toDriver`/`fromDriver`, so the database stores ciphertext
 * while the app reads plaintext. The webhook secret is nullable on purpose:
 * accounts created before webhooks were wired keep cloning, and the guard fails
 * CLOSED until an operator sets one.
 */
export const bitbucketApps = pgTable(
    'bitbucket_apps',
    {
        id: uuid('id').primaryKey().defaultRandom(),
        name: text('name').notNull(),
        /** Bitbucket Cloud workspace slug (case-insensitive), e.g. `acme`. */
        workspace: text('workspace').notNull(),
        /** Bitbucket username for Basic auth / app passwords; null for a token-only row. */
        username: text('username'),
        /** `app_password` (Basic) or `access_token` (Bearer API / x-token-auth git). */
        authType: text('auth_type').notNull().default('app_password'),
        /** App password / API token / repository access token (encrypted at rest). */
        accessToken: encryptedText('access_token').notNull(),
        /**
         * The shared secret Bitbucket signs deliveries with (`X-Hub-Signature`,
         * HMAC-SHA256 over the raw body). Nullable: the guard fails CLOSED.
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
    (table) => [
        index('bitbucket_apps_created_at_idx').on(table.createdAt),
        index('bitbucket_apps_workspace_idx').on(table.workspace),
    ]
)

/**
 * Bitbucket webhook deliveries, the durable idempotency checkpoint.
 *
 * Bitbucket Cloud has no GitHub-style delivery-id header that survives a retry.
 * `delivery_id` is therefore a stable fingerprint of the event (event key +
 * repository identity + branch/commit or PR id/commit/updated_on), computed by
 * the route guard. The unique index makes the first INSERT the atomic claim: a
 * redelivery conflicts and is skipped, even across a process restart.
 *
 * The table is keyed to its own account row, not the GitHub/GitLab ledgers:
 * mixing providers in one idempotency namespace would let one provider's
 * delivery claim another provider's owner. The DEPLOYMENT path stays shared —
 * fleet verifies and claims, then hands the event to the runtime trigger
 * registry the GitHub and GitLab webhooks use.
 */
export const bitbucketWebhookEvents = pgTable(
    'bitbucket_webhook_events',
    {
        id: uuid('id').primaryKey().defaultRandom(),
        bitbucketAppId: uuid('bitbucket_app_id').references(
            () => bitbucketApps.id,
            { onDelete: 'cascade' }
        ),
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
        uniqueIndex('bitbucket_webhook_events_delivery_id_uniq_idx').on(
            table.deliveryId
        ),
        index('bitbucket_webhook_events_app_id_idx').on(table.bitbucketAppId),
        index('bitbucket_webhook_events_created_at_idx').on(table.createdAt),
    ]
)
