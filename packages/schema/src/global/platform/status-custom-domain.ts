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

import { statusPages } from './status-page'

/**
 * Status-page custom domains and their append-only ownership verification ledger
 * (migration 0366, H10 feature 4).
 *
 * ── WHY THE HOSTNAME IS GLOBALLY UNIQUE ────────────────────────────────────
 * A custom domain resolves to exactly one public status page across every
 * organization and page. The unique index is the reservation arbiter, and the
 * service returns a typed conflict that never names the existing owner.
 * `hostname` stores the canonical ASCII/punycode form (lowercase, no trailing
 * dot, IDN converted with `domainToASCII`), so visually identical inputs
 * collide on the same row.
 *
 * ── WHY THE CHALLENGE FIELDS ARE NOT SECRETS ────────────────────────────────
 * The ownership challenge is published in public DNS (a TXT value or CNAME
 * target). It proves control of the hostname; it grants nothing afterwards, so
 * storing and returning it is safe. No secret, private key or PEM body is ever
 * stored in either table: the certificate metadata columns are public X.509
 * facts only, and manual certificate install parses the PEM and discards the
 * body after extracting those facts.
 *
 * ── WHY VERIFICATION ATTEMPTS ARE APPEND-ONLY ───────────────────────────────
 * A verification history is evidence: correcting a DNS record appends a new
 * attempt, never rewrites the old one. The ledger has no `updated_at` and no
 * `row_version`. Attempts cascade with their domain row: removing a domain is a
 * hard disconnect, so its per-domain ledger is removed with it, while the
 * platform audit trail (separate table) keeps who added/verified/removed it.
 *
 * ── TLS STATE COHERENCE ────────────────────────────────────────────────────
 * `tls_status` records the persisted lifecycle (`not_requested`, `requested`,
 * `pending`, `issued`, `failed`; the contract derives `expiring`/`expired` from
 * `certificate_not_after` so time passing never needs a write). Certificate
 * metadata columns are nullable until an issued certificate exists. `sans` is a
 * bounded JSON array of DNS names; errors are bounded text.
 */
export type StatusPageDomainChallengeType = 'txt' | 'cname'
export type StatusPageDomainVerificationStatus =
    'pending' | 'verified' | 'failed'
export type StatusPageDomainTlsStatus =
    | 'not_requested'
    | 'requested'
    | 'pending'
    | 'issued'
    | 'expiring'
    | 'expired'
    | 'failed'
export type StatusPageDomainVerificationOutcome =
    'verified' | 'mismatch' | 'record_missing' | 'dns_unavailable'

export const statusPageCustomDomains = pgTable(
    'status_page_custom_domains',
    {
        id: uuid('id').primaryKey().defaultRandom(),
        /** Tenant boundary. Plain text, no FK (status_pages precedent). */
        organizationId: text('organization_id').notNull(),
        statusPageId: uuid('status_page_id')
            .notNull()
            .references(() => statusPages.id, { onDelete: 'cascade' }),
        /** Canonical lowercase ASCII/punycode hostname, globally unique. */
        hostname: text('hostname').notNull(),
        challengeType: text('challenge_type')
            .$type<StatusPageDomainChallengeType>()
            .notNull()
            .default('txt'),
        /** `_deployer-verify.<hostname>`; canonical lowercase. */
        challengeName: text('challenge_name').notNull(),
        /** Public DNS challenge value: TXT content or expected CNAME target. */
        challengeToken: text('challenge_token').notNull(),
        verificationStatus: text('verification_status')
            .$type<StatusPageDomainVerificationStatus>()
            .notNull()
            .default('pending'),
        lastVerifiedAt: timestamp('last_verified_at', { withTimezone: true }),
        verificationError: text('verification_error'),
        tlsStatus: text('tls_status')
            .$type<StatusPageDomainTlsStatus>()
            .notNull()
            .default('not_requested'),
        certificateSubject: text('certificate_subject'),
        certificateIssuer: text('certificate_issuer'),
        certificateSerial: text('certificate_serial'),
        /** Lowercase SHA-256 hex fingerprint; public X.509 metadata only. */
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
        tlsLastError: text('tls_last_error'),
        tlsRequestedAt: timestamp('tls_requested_at', { withTimezone: true }),
        tlsIssuedAt: timestamp('tls_issued_at', { withTimezone: true }),
        tlsNextRenewalAt: timestamp('tls_next_renewal_at', {
            withTimezone: true,
        }),
        isActive: boolean('is_active').notNull().default(true),
        /** Optimistic concurrency: a write names the version it read. */
        rowVersion: integer('row_version').notNull().default(1),
        createdBy: text('created_by'),
        updatedBy: text('updated_by'),
        createdAt: timestamp('created_at', { withTimezone: true })
            .$defaultFn(() => new Date())
            .notNull(),
        updatedAt: timestamp('updated_at', { withTimezone: true })
            .$defaultFn(() => new Date())
            .notNull(),
    },
    (table) => [
        uniqueIndex('status_page_custom_domains_hostname_uidx').on(
            table.hostname
        ),
        index('status_page_custom_domains_page_created_idx').on(
            table.statusPageId,
            table.createdAt.desc()
        ),
        index('status_page_custom_domains_org_page_idx').on(
            table.organizationId,
            table.statusPageId
        ),
        check(
            'status_page_custom_domains_hostname_check',
            sql`${table.hostname} ~ '^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?:\\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)+$' AND char_length(${table.hostname}) <= 253`
        ),
        check(
            'status_page_custom_domains_challenge_type_check',
            sql`${table.challengeType} IN ('txt', 'cname')`
        ),
        check(
            'status_page_custom_domains_challenge_name_check',
            sql`char_length(${table.challengeName}) BETWEEN 1 AND 255`
        ),
        check(
            'status_page_custom_domains_challenge_token_check',
            sql`char_length(${table.challengeToken}) BETWEEN 1 AND 255`
        ),
        check(
            'status_page_custom_domains_verification_status_check',
            sql`${table.verificationStatus} IN ('pending', 'verified', 'failed')`
        ),
        check(
            'status_page_custom_domains_verification_error_check',
            sql`${table.verificationError} IS NULL OR char_length(${table.verificationError}) <= 1000`
        ),
        check(
            'status_page_custom_domains_tls_status_check',
            sql`${table.tlsStatus} IN ('not_requested', 'requested', 'pending', 'issued', 'expiring', 'expired', 'failed')`
        ),
        check(
            'status_page_custom_domains_certificate_text_check',
            sql`(
                (${table.certificateSubject} IS NULL OR char_length(${table.certificateSubject}) <= 1000)
                AND (${table.certificateIssuer} IS NULL OR char_length(${table.certificateIssuer}) <= 1000)
                AND (${table.certificateSerial} IS NULL OR char_length(${table.certificateSerial}) <= 200)
            )`
        ),
        check(
            'status_page_custom_domains_certificate_fingerprint_check',
            sql`${table.certificateFingerprintSha256} IS NULL OR ${table.certificateFingerprintSha256} ~ '^[0-9a-f]{64}$'`
        ),
        check(
            'status_page_custom_domains_certificate_sans_check',
            sql`jsonb_typeof(${table.certificateSans}) = 'array' AND octet_length(${table.certificateSans}::text) <= 4096`
        ),
        check(
            'status_page_custom_domains_tls_last_error_check',
            sql`${table.tlsLastError} IS NULL OR char_length(${table.tlsLastError}) <= 1000`
        ),
        check(
            'status_page_custom_domains_row_version_check',
            sql`${table.rowVersion} >= 1`
        ),
    ]
)

/** Append-only verification attempt ledger, cascading with its domain row. */
export const statusPageDomainVerifications = pgTable(
    'status_page_domain_verifications',
    {
        id: uuid('id').primaryKey().defaultRandom(),
        domainId: uuid('domain_id')
            .notNull()
            .references(() => statusPageCustomDomains.id, {
                onDelete: 'cascade',
            }),
        checkedAt: timestamp('checked_at', { withTimezone: true })
            .defaultNow()
            .notNull(),
        outcome: text('outcome')
            .$type<StatusPageDomainVerificationOutcome>()
            .notNull(),
        /** Named external dependency (`dns-resolver`, or null on success). */
        dependency: text('dependency'),
        error: text('error'),
        detail: jsonb('detail')
            .$type<Record<string, unknown>>()
            .notNull()
            .default(sql`'{}'::jsonb`),
        checkedBy: text('checked_by'),
    },
    (table) => [
        index('status_page_domain_verifications_domain_checked_idx').on(
            table.domainId,
            table.checkedAt.desc()
        ),
        index('status_page_domain_verifications_domain_outcome_idx').on(
            table.domainId,
            table.outcome
        ),
        check(
            'status_page_domain_verifications_outcome_check',
            sql`${table.outcome} IN ('verified', 'mismatch', 'record_missing', 'dns_unavailable')`
        ),
        check(
            'status_page_domain_verifications_dependency_check',
            sql`${table.dependency} IS NULL OR char_length(${table.dependency}) BETWEEN 1 AND 120`
        ),
        check(
            'status_page_domain_verifications_error_check',
            sql`${table.error} IS NULL OR char_length(${table.error}) <= 1000`
        ),
        check(
            'status_page_domain_verifications_detail_check',
            sql`jsonb_typeof(${table.detail}) = 'object' AND octet_length(${table.detail}::text) <= 4096`
        ),
        check(
            'status_page_domain_verifications_verified_clean_check',
            sql`${table.outcome} <> 'verified' OR ${table.error} IS NULL`
        ),
    ]
)

export type StatusPageCustomDomainRow =
    typeof statusPageCustomDomains.$inferSelect
export type StatusPageCustomDomainInsert =
    typeof statusPageCustomDomains.$inferInsert
export type StatusPageDomainVerificationRow =
    typeof statusPageDomainVerifications.$inferSelect
export type StatusPageDomainVerificationInsert =
    typeof statusPageDomainVerifications.$inferInsert
