import { sql } from 'drizzle-orm'
import {
    boolean,
    check,
    index,
    jsonb,
    pgTable,
    text,
    timestamp,
    uniqueIndex,
    uuid,
} from 'drizzle-orm/pg-core'

import { encryptedText } from '../../codecs/codec-registry'
import { user } from '../identity/auth'

/**
 * C06 — the canonical git-provider CONNECTION.
 *
 * One row per provider account the platform can pull from, open pull-request
 * previews against and post status checks to. It is the single write model for
 * the new `/git-providers` surface; the legacy `github_apps`, `gitlab_apps`,
 * `bitbucket_apps` and `gitea_apps` rows are kept in step by the connection
 * store because the runtime clone-credential resolvers and the webhook guards
 * still read them (the mirror is deliberate, not a second source of truth).
 *
 * ── SECRETS ─────────────────────────────────────────────────────────────────
 * Every credential column is `encryptedText`: the codec seals the value on the
 * way to the driver and unseals it on read, so a backup, a `SELECT` in a shell
 * or a log line sees ciphertext. No contract returns any of these columns.
 *
 * ── WHY TEXT + CHECK, NOT A POSTGRES ENUM ───────────────────────────────────
 * The provider/auth/status vocabulary is part of the API contract. A native
 * enum makes every added provider a type rewrite that locks each reader; the
 * CHECK constraint keeps the database honest while the contract stays the
 * validator the screens are typed by.
 */
export type GitProviderConnectionAuthKind = 'app' | 'token' | 'app_password'

/** What a connection has actually been proved able to do (written by a probe). */
export type GitProviderCapabilities = {
    repositoryRead: boolean
    branchRead: boolean
    webhookRegistration: boolean
    statusWrite: boolean
    checkRuns: boolean
}

export const gitProviderConnections = pgTable(
    'git_provider_connections',
    {
        id: uuid('id').primaryKey().defaultRandom(),
        /** Operator-facing label; unique per provider. */
        name: text('name').notNull(),
        /** `github` | `gitlab` | `bitbucket` | `gitea`. */
        provider: text('provider').notNull(),
        /** API base URL, normalized (no trailing slash, lower-case host). */
        baseUrl: text('base_url').notNull(),
        /** `app` (GitHub App), `token` (PAT/access token) or `app_password` (Bitbucket). */
        authKind: text('auth_kind')
            .$type<GitProviderConnectionAuthKind>()
            .notNull(),
        /** The account `GET /user` (or the installation) answered for this credential. */
        accountLogin: text('account_login'),
        /** Username for Basic auth (`app_password`, some tokens). */
        username: text('username'),
        /** GitHub App id (numeric, as text). */
        appId: text('app_id'),
        /** GitHub App client id (used by the manifest/OAuth flow and legacy rows). */
        clientId: text('client_id'),
        /** GitHub App installation id, discovered or captured by the installation webhook. */
        installationId: text('installation_id'),
        /** GitHub App PEM (sealed). */
        privateKey: encryptedText('private_key'),
        /** GitHub App client secret / OAuth secret (sealed). */
        clientSecret: encryptedText('client_secret'),
        /** PAT or provider access token (sealed). */
        accessToken: encryptedText('access_token'),
        /** The shared secret a webhook delivery is signed with (sealed). */
        webhookSecret: encryptedText('webhook_secret'),
        /** The provider-side webhook id, after the platform registered one. */
        webhookId: text('webhook_id'),
        /** The URL the provider was asked to deliver to. */
        webhookUrl: text('webhook_url'),
        /**
         * The mirrored legacy provider-app row id (`github_apps.id`, …). No FK:
         * the legacy table is a compatibility mirror, and a cascade here would
         * turn a mirror cleanup into a connection deletion.
         */
        legacyAppId: text('legacy_app_id'),
        /** What the last probe proved; every field false until a probe succeeds. */
        capabilities: jsonb('capabilities')
            .$type<GitProviderCapabilities>()
            .notNull()
            .default({
                repositoryRead: false,
                branchRead: false,
                webhookRegistration: false,
                statusWrite: false,
                checkRuns: false,
            }),
        /** `connected` | `not_configured` | `unauthorized` | `error`. */
        status: text('status').notNull().default('not_configured'),
        /** Why the last probe answered what it did (never contains a secret). */
        statusDetail: text('status_detail'),
        lastProbedAt: timestamp('last_probed_at', { withTimezone: true }),
        /** A failed/unauthorized probe disables the connection, so no build picks it up. */
        isActive: boolean('is_active').notNull().default(true),
        createdBy: text('created_by').references(() => user.id, {
            onDelete: 'set null',
        }),
        createdAt: timestamp('created_at', { withTimezone: true })
            .$defaultFn(() => new Date())
            .notNull(),
        updatedAt: timestamp('updated_at', { withTimezone: true })
            .$defaultFn(() => new Date())
            .notNull(),
    },
    (table) => [
        uniqueIndex('git_provider_connections_provider_name_uidx').on(
            table.provider,
            table.name
        ),
        index('git_provider_connections_provider_idx').on(table.provider),
        index('git_provider_connections_account_login_idx').on(
            table.accountLogin
        ),
        index('git_provider_connections_status_idx').on(table.status),
        check(
            'git_provider_connections_provider_check',
            sql`${table.provider} IN ('github', 'gitlab', 'bitbucket', 'gitea')`
        ),
        check(
            'git_provider_connections_auth_kind_check',
            sql`${table.authKind} IN ('app', 'token', 'app_password')`
        ),
        check(
            'git_provider_connections_status_check',
            sql`${table.status} IN ('connected', 'not_configured', 'unauthorized', 'error')`
        ),
    ]
)

export type GitProviderConnectionRow =
    typeof gitProviderConnections.$inferSelect
export type GitProviderConnectionInsert =
    typeof gitProviderConnections.$inferInsert
