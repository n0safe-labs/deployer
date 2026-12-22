import { sql } from 'drizzle-orm'
import {
    check,
    index,
    integer,
    jsonb,
    pgTable,
    text,
    timestamp,
    uniqueIndex,
    uuid,
    varchar,
} from 'drizzle-orm/pg-core'

import { encryptedText } from '../../codecs/codec-registry'

/**
 * Fleet-side ACME HTTP-01 solver state (H09 feature 4, migration 0361).
 *
 * ── WHY THESE TABLES EXIST BESIDE `certificate_renewal_attempts` ─────────────
 * `certificate_renewal_attempts` is the append-only issuance summary ledger and
 * remains the history view for manual/auto certificate issuance. The HTTP-01
 * solver needs resumable, step-by-step state: a durable ACME account key,
 * persisted order/authz/challenge URLs, live challenge tokens served over
 * `/.well-known/acme-challenge/<token>`, and certificate material. Those are
 * separated here so a process restart can resume from the last completed step
 * without redoing dangerous remote mutations or losing a served token.
 *
 * ── WHY NO SECRET COLUMN IS PLAINTEXT ───────────────────────────────────────
 * The account private key and the certificate private key are `encryptedText`
 * columns (`account_key_sealed`, `certificate_private_key_sealed`): the schema
 * codec seals them on write and unseals them only inside the repository. The
 * public certificate chain (`certificate_pem`) is separate and may leave via a
 * view; no private key ever appears in an order view, error or audit row.
 *
 * ── WHY CHALLENGE TOKENS ARE PUBLIC ROWS ────────────────────────────────────
 * An HTTP-01 token and its `keyAuthorization` are published at an unauthenticated
 * URL by design. They grant nothing after the order finishes, so storing them is
 * safe, but they are bounded and status/expiry-scoped (`active`, `consumed`,
 * `revoked`) so the handler can answer only an active, matching token. No key
 * material is ever written to this table.
 */

export type AcmeHttp01AccountScope = 'organization' | 'platform'
export type AcmeHttp01AccountStatus = 'active' | 'disabled'

export type AcmeHttp01OrderStatus =
    | 'pending'
    | 'ready'
    | 'processing'
    | 'valid'
    | 'invalid'
    | 'refused'
    | 'failed'
    | 'expired'

export type AcmeHttp01OrderCheckpoint =
    | 'created'
    | 'account_ready'
    | 'order_created'
    | 'authorization_fetched'
    | 'challenge_ready'
    | 'challenge_responded'
    | 'authorized'
    | 'finalized'
    | 'certificate_downloaded'
    | 'completed'

export type AcmeHttp01ChallengeStatus = 'active' | 'consumed' | 'revoked'
export type AcmeHttp01OwnerKind =
    'status_page_custom_domain' | 'custom_certificate'
export type AcmeHttp01AttemptKind =
    | 'attempt'
    | 'transition'
    | 'refusal'
    | 'retry'
    | 'rate_limited'
    | 'poll'
    | 'cancel'

export const ACME_HTTP01_ORDER_STATUSES: readonly AcmeHttp01OrderStatus[] = [
    'pending',
    'ready',
    'processing',
    'valid',
    'invalid',
    'refused',
    'failed',
    'expired',
]

export const ACME_HTTP01_ORDER_CHECKPOINTS: readonly AcmeHttp01OrderCheckpoint[] =
    [
        'created',
        'account_ready',
        'order_created',
        'authorization_fetched',
        'challenge_ready',
        'challenge_responded',
        'authorized',
        'finalized',
        'certificate_downloaded',
        'completed',
    ]

export const ACME_HTTP01_CHALLENGE_STATUSES: readonly AcmeHttp01ChallengeStatus[] =
    ['active', 'consumed', 'revoked']

export const ACME_HTTP01_OWNER_KINDS: readonly AcmeHttp01OwnerKind[] = [
    'status_page_custom_domain',
    'custom_certificate',
]

export type AcmeHttp01AuthorizationRecord = {
    readonly authzUrl: string
    readonly challengeUrl: string
    readonly domain: string
    readonly token: string
    readonly status: string
}

export const acmeHttp01Accounts = pgTable(
    'acme_http01_accounts',
    {
        id: uuid('id').primaryKey().defaultRandom(),
        /** `organization` rows belong to one tenant; `platform` rows are global. */
        scope: text('scope')
            .$type<AcmeHttp01AccountScope>()
            .notNull()
            .default('organization'),
        /** Tenant boundary for organization-scoped accounts; null for platform scope. */
        organizationId: text('organization_id'),
        /** Unique key part: the organization id or the literal `platform`. */
        scopeKey: text('scope_key').notNull(),
        directoryUrl: text('directory_url').notNull(),
        /** CA account URL returned by newAccount; null until registration answers. */
        accountUrl: text('account_url'),
        contactEmail: text('contact_email').notNull(),
        /** Sealed ACME account private key (P-256 PEM) through the schema encryptedText codec. */
        accountKeySealed: encryptedText('account_key_sealed').notNull(),
        /** RFC 7638 SHA-256 JWK thumbprint (base64url). */
        jwkThumbprint: text('jwk_thumbprint').notNull(),
        status: text('status')
            .$type<AcmeHttp01AccountStatus>()
            .notNull()
            .default('active'),
        lastUsedAt: timestamp('last_used_at', { withTimezone: true }),
        createdAt: timestamp('created_at', { withTimezone: true })
            .defaultNow()
            .notNull(),
        updatedAt: timestamp('updated_at', { withTimezone: true })
            .defaultNow()
            .notNull(),
    },
    (table) => [
        uniqueIndex('acme_http01_accounts_scope_directory_uidx').on(
            table.scopeKey,
            table.directoryUrl
        ),
        index('acme_http01_accounts_org_idx').on(table.organizationId),
        check(
            'acme_http01_accounts_scope_check',
            sql`${table.scope} IN ('organization', 'platform')`
        ),
        check(
            'acme_http01_accounts_scope_tenant_check',
            sql`(
                (${table.scope} = 'platform' AND ${table.organizationId} IS NULL AND ${table.scopeKey} = 'platform')
                OR (${table.scope} = 'organization' AND ${table.organizationId} IS NOT NULL AND ${table.scopeKey} = ${table.organizationId})
            )`
        ),
        check(
            'acme_http01_accounts_directory_url_check',
            sql`char_length(${table.directoryUrl}) BETWEEN 8 AND 2048 AND ${table.directoryUrl} LIKE 'https://%'`
        ),
        check(
            'acme_http01_accounts_account_url_check',
            sql`${table.accountUrl} IS NULL OR (char_length(${table.accountUrl}) BETWEEN 8 AND 2048 AND ${table.accountUrl} LIKE 'https://%')`
        ),
        check(
            'acme_http01_accounts_contact_email_check',
            sql`char_length(${table.contactEmail}) BETWEEN 3 AND 320`
        ),
        check(
            'acme_http01_accounts_thumbprint_check',
            sql`${table.jwkThumbprint} ~ '^[A-Za-z0-9_-]{20,128}$'`
        ),
        check(
            'acme_http01_accounts_status_check',
            sql`${table.status} IN ('active', 'disabled')`
        ),
    ]
)

export const acmeHttp01Orders = pgTable(
    'acme_http01_orders',
    {
        id: uuid('id').primaryKey().defaultRandom(),
        /** Tenant boundary derived from the authenticated principal. */
        organizationId: text('organization_id').notNull(),
        /** Optional owner reference, e.g. a status-page custom domain or a custom certificate. */
        ownerKind: text('owner_kind').$type<AcmeHttp01OwnerKind>(),
        ownerId: text('owner_id'),
        idempotencyKey: text('idempotency_key').notNull(),
        /** SHA-256 hex of the normalized request; same key + different request is a conflict. */
        requestFingerprint: text('request_fingerprint').notNull(),
        hostname: varchar('hostname', { length: 255 }).notNull(),
        domains: jsonb('domains')
            .$type<string[]>()
            .notNull()
            .default(sql`'[]'::jsonb`),
        accountId: uuid('account_id')
            .notNull()
            .references(() => acmeHttp01Accounts.id, { onDelete: 'restrict' }),
        orderUrl: text('order_url'),
        authzUrl: text('authz_url'),
        challengeUrl: text('challenge_url'),
        finalizeUrl: text('finalize_url'),
        certificateUrl: text('certificate_url'),
        authorizations: jsonb('authorizations')
            .$type<AcmeHttp01AuthorizationRecord[]>()
            .notNull()
            .default(sql`'[]'::jsonb`),
        status: text('status')
            .$type<AcmeHttp01OrderStatus>()
            .notNull()
            .default('pending'),
        checkpoint: text('checkpoint')
            .$type<AcmeHttp01OrderCheckpoint>()
            .notNull()
            .default('created'),
        attemptCount: integer('attempt_count').notNull().default(0),
        retryAfter: timestamp('retry_after', { withTimezone: true }),
        backoffUntil: timestamp('backoff_until', { withTimezone: true }),
        expiresAt: timestamp('expires_at', { withTimezone: true }),
        refusalCode: text('refusal_code'),
        refusalDependency: text('refusal_dependency'),
        refusalDetail: text('refusal_detail'),
        /** Redacted error detail; never a private key, token or PEM secret. */
        error: text('error'),
        certificateSubject: text('certificate_subject'),
        certificateIssuer: text('certificate_issuer'),
        certificateSerial: text('certificate_serial'),
        certificateFingerprintSha256: text('certificate_fingerprint_sha256'),
        certificateNotBefore: timestamp('certificate_not_before', {
            withTimezone: true,
        }),
        certificateNotAfter: timestamp('certificate_not_after', {
            withTimezone: true,
        }),
        certificateSans: jsonb('certificate_sans')
            .$type<string[]>()
            .notNull()
            .default(sql`'[]'::jsonb`),
        /** Public PEM certificate chain; safe to return to an owner after validation. */
        certificatePem: text('certificate_pem'),
        /** Sealed certificate private key; never part of a view or error. */
        certificatePrivateKeySealed: encryptedText(
            'certificate_private_key_sealed'
        ),
        certificateIssuedAt: timestamp('certificate_issued_at', {
            withTimezone: true,
        }),
        runMetadata: jsonb('run_metadata')
            .$type<Record<string, unknown>>()
            .notNull()
            .default(sql`'{}'::jsonb`),
        startedAt: timestamp('started_at', { withTimezone: true })
            .defaultNow()
            .notNull(),
        completedAt: timestamp('completed_at', { withTimezone: true }),
        createdAt: timestamp('created_at', { withTimezone: true })
            .defaultNow()
            .notNull(),
        updatedAt: timestamp('updated_at', { withTimezone: true })
            .defaultNow()
            .notNull(),
    },
    (table) => [
        uniqueIndex('acme_http01_orders_org_idempotency_uidx').on(
            table.organizationId,
            table.idempotencyKey
        ),
        uniqueIndex('acme_http01_orders_org_host_active_uidx')
            .on(table.organizationId, table.hostname)
            .where(sql`${table.status} IN ('pending', 'ready', 'processing')`),
        index('acme_http01_orders_org_status_idx').on(
            table.organizationId,
            table.status
        ),
        index('acme_http01_orders_account_idx').on(table.accountId),
        index('acme_http01_orders_expires_idx').on(table.expiresAt),
        check(
            'acme_http01_orders_organization_id_check',
            sql`char_length(${table.organizationId}) BETWEEN 1 AND 64`
        ),
        check(
            'acme_http01_orders_owner_check',
            sql`(
                (${table.ownerKind} IS NULL AND ${table.ownerId} IS NULL)
                OR (${table.ownerKind} IN ('status_page_custom_domain', 'custom_certificate')
                    AND ${table.ownerId} IS NOT NULL
                    AND char_length(${table.ownerId}) BETWEEN 1 AND 200)
            )`
        ),
        check(
            'acme_http01_orders_idempotency_key_check',
            sql`char_length(${table.idempotencyKey}) BETWEEN 1 AND 200`
        ),
        check(
            'acme_http01_orders_request_fingerprint_check',
            sql`${table.requestFingerprint} ~ '^[0-9a-f]{64}$'`
        ),
        check(
            'acme_http01_orders_hostname_check',
            sql`${table.hostname} ~ '^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?:\\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)+$' AND char_length(${table.hostname}) <= 253`
        ),
        check(
            'acme_http01_orders_domains_check',
            sql`jsonb_typeof(${table.domains}) = 'array' AND jsonb_array_length(${table.domains}) BETWEEN 1 AND 100 AND octet_length(${table.domains}::text) <= 8192`
        ),
        check(
            'acme_http01_orders_status_check',
            sql`${table.status} IN ('pending', 'ready', 'processing', 'valid', 'invalid', 'refused', 'failed', 'expired')`
        ),
        check(
            'acme_http01_orders_checkpoint_check',
            sql`${table.checkpoint} IN ('created', 'account_ready', 'order_created', 'authorization_fetched', 'challenge_ready', 'challenge_responded', 'authorized', 'finalized', 'certificate_downloaded', 'completed')`
        ),
        check(
            'acme_http01_orders_attempt_count_check',
            sql`${table.attemptCount} >= 0`
        ),
        check(
            'acme_http01_orders_authorizations_check',
            sql`jsonb_typeof(${table.authorizations}) = 'array' AND octet_length(${table.authorizations}::text) <= 16384`
        ),
        check(
            'acme_http01_orders_refusal_code_check',
            sql`${table.refusalCode} IS NULL OR char_length(${table.refusalCode}) BETWEEN 1 AND 120`
        ),
        check(
            'acme_http01_orders_refusal_dependency_check',
            sql`${table.refusalDependency} IS NULL OR char_length(${table.refusalDependency}) BETWEEN 1 AND 200`
        ),
        check(
            'acme_http01_orders_refusal_detail_check',
            sql`${table.refusalDetail} IS NULL OR char_length(${table.refusalDetail}) <= 1000`
        ),
        check(
            'acme_http01_orders_error_check',
            sql`${table.error} IS NULL OR char_length(${table.error}) <= 1000`
        ),
        check(
            'acme_http01_orders_certificate_text_check',
            sql`(
                (${table.certificateSubject} IS NULL OR char_length(${table.certificateSubject}) <= 1000)
                AND (${table.certificateIssuer} IS NULL OR char_length(${table.certificateIssuer}) <= 1000)
                AND (${table.certificateSerial} IS NULL OR char_length(${table.certificateSerial}) <= 200)
            )`
        ),
        check(
            'acme_http01_orders_certificate_fingerprint_check',
            sql`${table.certificateFingerprintSha256} IS NULL OR ${table.certificateFingerprintSha256} ~ '^[0-9a-f]{64}$'`
        ),
        check(
            'acme_http01_orders_certificate_sans_check',
            sql`jsonb_typeof(${table.certificateSans}) = 'array' AND octet_length(${table.certificateSans}::text) <= 4096`
        ),
        check(
            'acme_http01_orders_certificate_pem_check',
            sql`${table.certificatePem} IS NULL OR (char_length(${table.certificatePem}) BETWEEN 1 AND 65536 AND ${table.certificatePem} LIKE '-----BEGIN CERTIFICATE-----%')`
        ),
        check(
            'acme_http01_orders_certificate_validity_check',
            sql`${table.certificateNotBefore} IS NULL OR ${table.certificateNotAfter} IS NULL OR ${table.certificateNotAfter} > ${table.certificateNotBefore}`
        ),
        check(
            'acme_http01_orders_run_metadata_check',
            sql`jsonb_typeof(${table.runMetadata}) = 'object' AND octet_length(${table.runMetadata}::text) <= 8192`
        ),
    ]
)

export const acmeHttp01Challenges = pgTable(
    'acme_http01_challenges',
    {
        id: uuid('id').primaryKey().defaultRandom(),
        organizationId: text('organization_id').notNull(),
        orderId: uuid('order_id')
            .notNull()
            .references(() => acmeHttp01Orders.id, { onDelete: 'cascade' }),
        domain: varchar('domain', { length: 255 }).notNull(),
        token: varchar('token', { length: 255 }).notNull(),
        /** Public key authorization (`token.thumbprint`); served at the well-known path. */
        keyAuthorization: varchar('key_authorization', {
            length: 1024,
        }).notNull(),
        accountThumbprint: varchar('account_thumbprint', {
            length: 128,
        }).notNull(),
        status: text('status')
            .$type<AcmeHttp01ChallengeStatus>()
            .notNull()
            .default('active'),
        expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
        consumedAt: timestamp('consumed_at', { withTimezone: true }),
        revokedAt: timestamp('revoked_at', { withTimezone: true }),
        createdAt: timestamp('created_at', { withTimezone: true })
            .defaultNow()
            .notNull(),
    },
    (table) => [
        uniqueIndex('acme_http01_challenges_token_uidx').on(table.token),
        index('acme_http01_challenges_order_idx').on(table.orderId),
        index('acme_http01_challenges_token_domain_status_idx').on(
            table.token,
            table.domain,
            table.status
        ),
        index('acme_http01_challenges_expires_idx').on(table.expiresAt),
        check(
            'acme_http01_challenges_organization_id_check',
            sql`char_length(${table.organizationId}) BETWEEN 1 AND 64`
        ),
        check(
            'acme_http01_challenges_domain_check',
            sql`${table.domain} ~ '^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?:\\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)+$' AND char_length(${table.domain}) <= 253`
        ),
        check(
            'acme_http01_challenges_token_check',
            sql`${table.token} ~ '^[A-Za-z0-9_-]{1,255}$'`
        ),
        check(
            'acme_http01_challenges_key_authorization_check',
            sql`char_length(${table.keyAuthorization}) BETWEEN 1 AND 1024 AND ${table.keyAuthorization} LIKE ${table.token} || '.%'`
        ),
        check(
            'acme_http01_challenges_account_thumbprint_check',
            sql`${table.accountThumbprint} ~ '^[A-Za-z0-9_-]{20,128}$'`
        ),
        check(
            'acme_http01_challenges_status_check',
            sql`${table.status} IN ('active', 'consumed', 'revoked')`
        ),
    ]
)

export const acmeHttp01OrderAttempts = pgTable(
    'acme_http01_order_attempts',
    {
        id: uuid('id').primaryKey().defaultRandom(),
        orderId: uuid('order_id')
            .notNull()
            .references(() => acmeHttp01Orders.id, { onDelete: 'cascade' }),
        organizationId: text('organization_id').notNull(),
        attemptNumber: integer('attempt_number').notNull(),
        kind: text('kind').$type<AcmeHttp01AttemptKind>().notNull(),
        step: text('step').notNull(),
        orderStatus: text('order_status').$type<AcmeHttp01OrderStatus>(),
        refusalCode: text('refusal_code'),
        refusalDependency: text('refusal_dependency'),
        refusalDetail: text('refusal_detail'),
        error: text('error'),
        metadata: jsonb('metadata')
            .$type<Record<string, unknown>>()
            .notNull()
            .default(sql`'{}'::jsonb`),
        actorId: text('actor_id'),
        occurredAt: timestamp('occurred_at', { withTimezone: true })
            .defaultNow()
            .notNull(),
    },
    (table) => [
        index('acme_http01_order_attempts_order_occurred_idx').on(
            table.orderId,
            table.occurredAt.desc()
        ),
        index('acme_http01_order_attempts_org_occurred_idx').on(
            table.organizationId,
            table.occurredAt.desc()
        ),
        check(
            'acme_http01_order_attempts_organization_id_check',
            sql`char_length(${table.organizationId}) BETWEEN 1 AND 64`
        ),
        check(
            'acme_http01_order_attempts_attempt_number_check',
            sql`${table.attemptNumber} >= 0`
        ),
        check(
            'acme_http01_order_attempts_kind_check',
            sql`${table.kind} IN ('attempt', 'transition', 'refusal', 'retry', 'rate_limited', 'poll', 'cancel')`
        ),
        check(
            'acme_http01_order_attempts_step_check',
            sql`char_length(${table.step}) BETWEEN 1 AND 64`
        ),
        check(
            'acme_http01_order_attempts_order_status_check',
            sql`${table.orderStatus} IS NULL OR ${table.orderStatus} IN ('pending', 'ready', 'processing', 'valid', 'invalid', 'refused', 'failed', 'expired')`
        ),
        check(
            'acme_http01_order_attempts_refusal_code_check',
            sql`${table.refusalCode} IS NULL OR char_length(${table.refusalCode}) BETWEEN 1 AND 120`
        ),
        check(
            'acme_http01_order_attempts_refusal_dependency_check',
            sql`${table.refusalDependency} IS NULL OR char_length(${table.refusalDependency}) BETWEEN 1 AND 200`
        ),
        check(
            'acme_http01_order_attempts_refusal_detail_check',
            sql`${table.refusalDetail} IS NULL OR char_length(${table.refusalDetail}) <= 1000`
        ),
        check(
            'acme_http01_order_attempts_error_check',
            sql`${table.error} IS NULL OR char_length(${table.error}) <= 1000`
        ),
        check(
            'acme_http01_order_attempts_metadata_check',
            sql`jsonb_typeof(${table.metadata}) = 'object' AND octet_length(${table.metadata}::text) <= 8192`
        ),
        check(
            'acme_http01_order_attempts_actor_id_check',
            sql`${table.actorId} IS NULL OR char_length(${table.actorId}) BETWEEN 1 AND 200`
        ),
    ]
)

export type AcmeHttp01AccountRow = typeof acmeHttp01Accounts.$inferSelect
export type AcmeHttp01AccountInsert = typeof acmeHttp01Accounts.$inferInsert
export type AcmeHttp01OrderRow = typeof acmeHttp01Orders.$inferSelect
export type AcmeHttp01OrderInsert = typeof acmeHttp01Orders.$inferInsert
export type AcmeHttp01ChallengeRow = typeof acmeHttp01Challenges.$inferSelect
export type AcmeHttp01ChallengeInsert = typeof acmeHttp01Challenges.$inferInsert
export type AcmeHttp01OrderAttemptRow =
    typeof acmeHttp01OrderAttempts.$inferSelect
export type AcmeHttp01OrderAttemptInsert =
    typeof acmeHttp01OrderAttempts.$inferInsert
