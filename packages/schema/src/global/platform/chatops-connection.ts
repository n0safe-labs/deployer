import { sql } from 'drizzle-orm'
import {
    boolean,
    check,
    index,
    integer,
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
 * ChatOps connections (Slack / Discord / Teams) and the invocation ledger
 * (migration 0174).
 *
 * ── WHY THE CREDENTIALS LIVE ON THE CONNECTION ROW ──────────────────────────
 * One connection is one workspace's credential set: its signing secret, its
 * bot token and its app id are created together, rotated together and
 * disabled together. A separate credentials table would add a join and a
 * second lifecycle (orphan credentials, a credential with no connection) for
 * a 1:1 fact. Both secrets are `encryptedText`: the codec seals them on the
 * way to the driver, so a backup, a shell `SELECT` or a log line sees
 * ciphertext, and only identity's peer-only internal contract returns them to
 * the BFF for signature verification; no public contract returns them.
 * Discord's Ed25519 `public_key` is deliberately plain text — it is a public
 * verification key, not a secret — and `app_id` is a public identifier.
 *
 * ── WHY `scope` + A SOFT `project_id` ───────────────────────────────────────
 * A connection is either platform-wide or bound to one project. The project
 * is owned by the project tier, so `project_id` is a soft reference with no
 * FK: deleting or recreating the project must not cascade the connection
 * (with its sealed credentials and invocation history) away. The service
 * enforces the coherence the column pair implies — `platform` carries no
 * `project_id`, `project` requires one — because the same soft-reference
 * precedent (`feature_flags` scope ids aside) keeps cross-tier references
 * from becoming cross-tier cascades. `capabilities` is a `string[]` of what
 * a probe proved the bot can do, and `user_mappings` maps an external
 * workspace user id to `{ userId, role }`; a mapped role is a ceiling the
 * service may not exceed when it acts for that external user.
 *
 * ── WHY `status` AND `is_enabled` ARE SEPARATE ──────────────────────────────
 * `status` is what the last verification proved (`not_configured` …
 * `connected` … `disabled`); `is_enabled` is the operator's kill switch. A
 * connection can be verifiably connected and still switched off, and
 * conflating the two would erase the evidence of which one refused a
 * command. Every invocation — refused ones included — is a ledger row:
 * `provider_event_id` is unique per connection because providers retry
 * webhook deliveries, and the unique key is what makes a retry an
 * idempotent no-op instead of a double execution. `payload` is the REDACTED
 * provider event; secrets are stripped before the row is written, never
 * after.
 *
 * ── WHY TEXT + CHECK, AND `row_version` ─────────────────────────────────────
 * Provider, scope and status vocabularies are contract values; a native
 * enum would make adding a provider a type rewrite locking every reader.
 * The CHECK keeps the database honest (`git_provider_connections`
 * precedent). A connection is a human-edited document (secrets rotated,
 * mappings edited), so it carries `row_version`; the append-only
 * invocation ledger does not. `organization_id` is plain text, no FK.
 */

/** Where a connection applies: the whole tenant, or one (soft) project. */
export type ChatOpsConnectionScope = 'platform' | 'project'

export type ChatOpsProvider = 'slack' | 'discord' | 'teams'

/** What the last verification proved about the provider credentials. */
export type ChatOpsConnectionStatus =
    'not_configured' | 'unauthorized' | 'connected' | 'error' | 'disabled'

/**
 * One external workspace user mapped to a platform user and a role ceiling.
 * The service must never act above `role` for this external user.
 */
export type ChatOpsUserMapping = {
    userId: string
    role: string
}

/** The outcome of one provider event, refusals included. */
export type ChatOpsInvocationStatus =
    | 'received'
    | 'authorized'
    | 'running'
    | 'succeeded'
    | 'failed'
    | 'refused'
    | 'not_configured'
    | 'unauthorized'

/**
 * One provider workspace connection: sealed credentials, proved
 * capabilities, external-user mappings and the operator kill switch.
 * Unique per tenant + provider + workspace, so re-registering the same
 * Slack workspace updates one row instead of forking its history.
 */
export const chatopsConnections = pgTable(
    'chatops_connections',
    {
        id: uuid('id').primaryKey().defaultRandom(),
        /** Tenant boundary. Plain text, no FK (see the WHY block). */
        organizationId: text('organization_id').notNull(),
        scope: text('scope')
            .$type<ChatOpsConnectionScope>()
            .notNull()
            .default('platform'),
        /** Soft reference to the project-owned project; deliberately no FK. */
        projectId: uuid('project_id'),
        provider: text('provider').$type<ChatOpsProvider>().notNull(),
        /** Operator-facing label. */
        name: text('name').notNull(),
        /** The provider's workspace/team id (`T…` on Slack, guild id on Discord). */
        workspaceId: text('workspace_id').notNull(),
        /** Webhook/chat signing secret (sealed). */
        signingSecret: encryptedText('signing_secret'),
        /** Bot token used to post and act in the workspace (sealed). */
        botToken: encryptedText('bot_token'),
        /** Discord Ed25519 public key; public, so stored plain (not a secret). */
        publicKey: text('public_key'),
        /** Provider app/bot application id; a public identifier. */
        appId: text('app_id'),
        status: text('status')
            .$type<ChatOpsConnectionStatus>()
            .notNull()
            .default('not_configured'),
        /** Capability names a probe actually proved; empty until then. */
        capabilities: jsonb('capabilities')
            .$type<string[]>()
            .notNull()
            .default([]),
        /** External user id → mapped platform user and role ceiling. */
        userMappings: jsonb('user_mappings')
            .$type<Record<string, ChatOpsUserMapping>>()
            .notNull()
            .default({}),
        /** Operator kill switch, independent of the proved `status`. */
        isEnabled: boolean('is_enabled').notNull().default(true),
        lastVerifiedAt: timestamp('last_verified_at', { withTimezone: true }),
        createdBy: text('created_by').references(() => user.id, {
            onDelete: 'set null',
        }),
        /** Optimistic concurrency: a write names the version it read. */
        rowVersion: integer('row_version').notNull().default(1),
        createdAt: timestamp('created_at', { withTimezone: true })
            .$defaultFn(() => new Date())
            .notNull(),
        updatedAt: timestamp('updated_at', { withTimezone: true })
            .$defaultFn(() => new Date())
            .notNull(),
    },
    (table) => [
        uniqueIndex('chatops_connections_org_provider_workspace_uidx').on(
            table.organizationId,
            table.provider,
            table.workspaceId
        ),
        index('chatops_connections_org_idx').on(table.organizationId),
        index('chatops_connections_provider_idx').on(table.provider),
        check(
            'chatops_connections_scope_check',
            sql`${table.scope} IN ('platform', 'project')`
        ),
        check(
            'chatops_connections_provider_check',
            sql`${table.provider} IN ('slack', 'discord', 'teams')`
        ),
        check(
            'chatops_connections_status_check',
            sql`${table.status} IN ('not_configured', 'unauthorized', 'connected', 'error', 'disabled')`
        ),
        check(
            'chatops_connections_row_version_check',
            sql`${table.rowVersion} >= 1`
        ),
    ]
)

/**
 * One provider event received over one connection.
 *
 * `provider_event_id` is unique per connection: providers retry deliveries,
 * and that key is the idempotency guard that turns a retry into a no-op.
 * Refusals are rows too — "the command arrived and was refused because the
 * connection is disabled" is evidence an operator needs. `payload` holds
 * the redacted event only; nothing secret-bearing is written here.
 */
export const chatopsInvocations = pgTable(
    'chatops_invocations',
    {
        id: uuid('id').primaryKey().defaultRandom(),
        connectionId: uuid('connection_id')
            .notNull()
            .references(() => chatopsConnections.id, { onDelete: 'cascade' }),
        /** The provider's event/delivery id; the idempotency key. */
        providerEventId: text('provider_event_id').notNull(),
        command: text('command').notNull(),
        externalUserId: text('external_user_id'),
        channelId: text('channel_id'),
        status: text('status').$type<ChatOpsInvocationStatus>().notNull(),
        resultSummary: text('result_summary'),
        error: text('error'),
        /** The redacted provider event, exactly as received after stripping. */
        payload: jsonb('payload').$type<Record<string, unknown>>(),
        invokedAt: timestamp('invoked_at', { withTimezone: true })
            .defaultNow()
            .notNull(),
        createdAt: timestamp('created_at', { withTimezone: true })
            .$defaultFn(() => new Date())
            .notNull(),
    },
    (table) => [
        uniqueIndex('chatops_invocations_connection_event_uidx').on(
            table.connectionId,
            table.providerEventId
        ),
        index('chatops_invocations_connection_created_idx').on(
            table.connectionId,
            table.createdAt.desc()
        ),
        index('chatops_invocations_status_created_idx').on(
            table.status,
            table.createdAt
        ),
        check(
            'chatops_invocations_status_check',
            sql`${table.status} IN ('received', 'authorized', 'running', 'succeeded', 'failed', 'refused', 'not_configured', 'unauthorized')`
        ),
    ]
)

export type ChatOpsConnectionRow = typeof chatopsConnections.$inferSelect
export type ChatOpsConnectionInsert = typeof chatopsConnections.$inferInsert
export type ChatOpsInvocationRow = typeof chatopsInvocations.$inferSelect
export type ChatOpsInvocationInsert = typeof chatopsInvocations.$inferInsert
