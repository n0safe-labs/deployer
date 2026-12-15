import { sql } from 'drizzle-orm'
import {
    check,
    integer,
    pgTable,
    uuid,
    timestamp,
    boolean,
    jsonb,
    pgEnum,
    varchar,
    text,
    unique,
    uniqueIndex,
    index,
    type AnyPgColumn,
} from 'drizzle-orm/pg-core'

import {
    sslProviderSchema,
    verificationMethodSchema,
    verificationStatusSchema,
} from '@deployer/contracts-common'

import { encryptedText } from '../../codecs/codec-registry'
import { user } from '../identity/auth'
import { zodEnumToPgEnumValues } from '../utils/zod-enum'

import { projects, services } from './deployment'

// ==========================================
// ENUMS
// ==========================================

export const verificationStatusEnum = pgEnum('verification_status', [
    ...zodEnumToPgEnumValues(verificationStatusSchema),
])

export const verificationMethodEnum = pgEnum('verification_method', [
    ...zodEnumToPgEnumValues(verificationMethodSchema),
])

export const sslProviderEnum = pgEnum('ssl_provider', [
    ...zodEnumToPgEnumValues(sslProviderSchema),
])

// ==========================================
// PROJECT DOMAINS
// Domains belong DIRECTLY to a project (the mesh is the single tenant — there
// is no organization layer). A project domain carries its own verification
// state; once verified it is available to the project's services via
// subdomain mappings.
// ==========================================

export const projectDomains = pgTable(
    'project_domains',
    {
        id: uuid('id').primaryKey().defaultRandom(),
        projectId: uuid('project_id')
            .notNull()
            .references(() => projects.id, { onDelete: 'cascade' }),
        domain: varchar('domain', { length: 255 }).notNull(),

        // Verification
        verificationStatus: verificationStatusEnum('verification_status')
            .notNull()
            .default('pending'),
        verificationMethod: verificationMethodEnum('verification_method')
            .notNull()
            .default('txt_record'),
        verificationToken: varchar('verification_token', {
            length: 255,
        }).notNull(),
        dnsRecordChecked: boolean('dns_record_checked')
            .notNull()
            .default(false),
        lastVerificationAttempt: timestamp('last_verification_attempt'),
        verifiedAt: timestamp('verified_at'),

        // Subdomain management
        // e.g., ["api", "web", "admin", "*"]
        // "*" means any subdomain is allowed
        // Empty array means only root domain allowed
        allowedSubdomains: varchar('allowed_subdomains', { length: 100 })
            .array()
            .notNull()
            .default([]),
        isPrimary: boolean('is_primary').notNull().default(false),

        // Metadata
        createdAt: timestamp('created_at').notNull().defaultNow(),
        updatedAt: timestamp('updated_at').notNull().defaultNow(),
        metadata: jsonb('metadata')
            .$type<{
                notes?: string
                registrar?: string
                expiresAt?: Date
                autoRenew?: boolean
                [key: string]: unknown
            }>()
            .default({}),
    },
    (table) => [
        {
            uniqueProjectDomain: unique().on(table.projectId, table.domain),
            projectIdIdx: index('project_domains_project_id_idx').on(
                table.projectId
            ),
            verificationStatusIdx: index(
                'project_domains_verification_status_idx'
            ).on(table.verificationStatus),
        },
    ]
)

// ==========================================
// DOMAIN CERTIFICATES
// The TLS certificate inventory (NET-032): one row per domain the platform has
// probed, fed by a real handshake, never by a claim. `missing` is an honest
// state, not an error: no certificate was presented (or the host did not
// answer), and `lastError` says which.
// ==========================================

export const domainCertificates = pgTable(
    'domain_certificates',
    {
        id: uuid('id').primaryKey().defaultRandom(),
        projectDomainId: uuid('project_domain_id')
            .notNull()
            .references(() => projectDomains.id, { onDelete: 'cascade' }),
        /** The FQDN that was probed (`www.example.com`), lowercased. */
        host: varchar('host', { length: 255 }).notNull(),
        status: text('status', {
            enum: ['valid', 'expiring', 'expired', 'missing'],
        })
            .notNull()
            .default('missing'),
        issuer: text('issuer'),
        subject: text('subject'),
        notBefore: timestamp('not_before'),
        notAfter: timestamp('not_after'),
        /** Why the last probe could not read a certificate, or null. */
        lastError: text('last_error'),
        lastCheckedAt: timestamp('last_checked_at').notNull().defaultNow(),
        createdAt: timestamp('created_at').notNull().defaultNow(),
        updatedAt: timestamp('updated_at').notNull().defaultNow(),
    },
    (table) => [
        unique('domain_certificates_domain_host_unique').on(
            table.projectDomainId,
            table.host
        ),
        index('domain_certificates_not_after_idx').on(table.notAfter),
        index('domain_certificates_status_idx').on(table.status),
    ]
)

// ==========================================
// SERVICE DOMAIN MAPPINGS
// Service's actual domain usage with subdomain and base path
// ==========================================

export const serviceDomainMappings = pgTable(
    'service_domain_mappings',
    {
        id: uuid('id').primaryKey().defaultRandom(),
        serviceId: uuid('service_id')
            .notNull()
            .references(() => services.id, { onDelete: 'cascade' }),
        projectDomainId: uuid('project_domain_id')
            .notNull()
            .references(() => projectDomains.id, { onDelete: 'cascade' }),

        // URL configuration
        // subdomain: "api", "web", "admin", null for root domain
        subdomain: varchar('subdomain', { length: 63 }), // DNS subdomain max length
        // basePath: "/v1", "/api", "/app", null for root path
        basePath: varchar('base_path', { length: 255 }),

        // Priority and SSL
        isPrimary: boolean('is_primary').notNull().default(false),
        sslEnabled: boolean('ssl_enabled').notNull().default(true),
        sslProvider: sslProviderEnum('ssl_provider')
            .notNull()
            .default('letsencrypt'),

        // Metadata
        createdAt: timestamp('created_at').notNull().defaultNow(),
        updatedAt: timestamp('updated_at').notNull().defaultNow(),
        metadata: jsonb('metadata')
            .$type<{
                healthCheckPath?: string
                [key: string]: unknown
            }>()
            .default({}),
    },
    (table) => [
        {
            // Prevent exact URL duplicates (same domain + subdomain + path)
            uniqueUrl: unique().on(
                table.projectDomainId,
                table.subdomain,
                table.basePath
            ),
            serviceIdIdx: index('service_domain_mappings_service_id_idx').on(
                table.serviceId
            ),
            projectDomainIdIdx: index(
                'service_domain_mappings_project_domain_id_idx'
            ).on(table.projectDomainId),
        },
    ]
)

// ==========================================
// TLS CERTIFICATE LIFECYCLE (F03)
// Every uploaded or ACME-issued certificate is an immutable version row per host;
// the private key is sealed through the codec registry and never read back into
// views. A single active version per host is enforced by a partial unique index;
// assignments bind a hostname to the active certificate version.
// ==========================================

export const tlsCertificateVersions = pgTable(
    'tls_certificate_versions',
    {
        id: uuid('id').primaryKey().defaultRandom(),
        host: varchar('host', { length: 255 }).notNull(),
        domains: text('domains').array().notNull().default([]),
        source: text('source', { enum: ['uploaded', 'acme'] }).notNull(),
        version: integer('version').notNull(),
        status: text('status', {
            enum: ['active', 'superseded', 'revoked'],
        })
            .notNull()
            .default('active'),
        certificateChainPem: text('certificate_chain_pem').notNull(),
        privateKeySealed: encryptedText('private_key_sealed').notNull(),
        fingerprintSha256: text('fingerprint_sha256').notNull(),
        serialNumber: text('serial_number').notNull(),
        issuer: text('issuer'),
        subject: text('subject'),
        notBefore: timestamp('not_before', { withTimezone: true }).notNull(),
        notAfter: timestamp('not_after', { withTimezone: true }).notNull(),
        supersedesId: uuid('supersedes_id').references(
            (): AnyPgColumn => tlsCertificateVersions.id,
            { onDelete: 'set null' }
        ),
        revokedAt: timestamp('revoked_at', { withTimezone: true }),
        revokedReason: text('revoked_reason'),
        createdBy: text('created_by').references(() => user.id, {
            onDelete: 'set null',
        }),
        createdAt: timestamp('created_at', { withTimezone: true })
            .notNull()
            .defaultNow(),
        updatedAt: timestamp('updated_at', { withTimezone: true })
            .notNull()
            .defaultNow(),
    },
    (table) => [
        uniqueIndex('tls_certificate_versions_host_version_uq').on(
            table.host,
            table.version
        ),
        uniqueIndex('tls_certificate_versions_active_host_uq')
            .on(table.host)
            .where(sql`${table.status} = 'active'`),
        index('tls_certificate_versions_not_after_idx').on(table.notAfter),
        check(
            'tls_certificate_versions_source_check',
            sql`${table.source} IN ('uploaded', 'acme')`
        ),
        check(
            'tls_certificate_versions_status_check',
            sql`${table.status} IN ('active', 'superseded', 'revoked')`
        ),
        check(
            'tls_certificate_versions_version_check',
            sql`${table.version} >= 1`
        ),
    ]
)

export const tlsCertificateAssignments = pgTable(
    'tls_certificate_assignments',
    {
        id: uuid('id').primaryKey().defaultRandom(),
        hostname: varchar('hostname', { length: 255 }).notNull(),
        projectDomainId: uuid('project_domain_id').references(
            () => projectDomains.id,
            { onDelete: 'set null' }
        ),
        certificateId: uuid('certificate_id')
            .notNull()
            .references(() => tlsCertificateVersions.id, {
                onDelete: 'cascade',
            }),
        assignedBy: text('assigned_by').references(() => user.id, {
            onDelete: 'set null',
        }),
        assignedAt: timestamp('assigned_at', { withTimezone: true })
            .notNull()
            .defaultNow(),
    },
    (table) => [
        uniqueIndex('tls_certificate_assignments_hostname_uq').on(
            table.hostname
        ),
        index('tls_certificate_assignments_certificate_id_idx').on(
            table.certificateId
        ),
    ]
)

export const tlsSettings = pgTable(
    'tls_settings',
    {
        id: text('id').primaryKey().default('default'),
        acmeEmail: text('acme_email').notNull().default(''),
        acmeCa: text('acme_ca', {
            enum: ['letsencrypt', 'zerossl', 'custom'],
        })
            .notNull()
            .default('letsencrypt'),
        acmeCaDirectoryUrl: text('acme_ca_directory_url')
            .notNull()
            .default('https://acme-v02.api.letsencrypt.org/directory'),
        acmeChallenge: text('acme_challenge', {
            enum: ['http-01', 'dns-01'],
        })
            .notNull()
            .default('http-01'),
        acmeDnsProviderId: text('acme_dns_provider_id'),
        acmeAutoRenewEnabled: boolean('acme_auto_renew_enabled')
            .notNull()
            .default(true),
        acmeRenewBeforeDays: integer('acme_renew_before_days')
            .notNull()
            .default(30),
        tlsMinVersion: text('tls_min_version', { enum: ['1.2', '1.3'] })
            .notNull()
            .default('1.2'),
        tlsCipherSuites: text('tls_cipher_suites')
            .array()
            .notNull()
            .default([]),
        hstsEnabled: boolean('hsts_enabled').notNull().default(true),
        hstsMaxAgeSeconds: integer('hsts_max_age_seconds')
            .notNull()
            .default(31536000),
        hstsIncludeSubdomains: boolean('hsts_include_subdomains')
            .notNull()
            .default(true),
        hstsPreload: boolean('hsts_preload').notNull().default(false),
        httpsRedirectEnabled: boolean('https_redirect_enabled')
            .notNull()
            .default(true),
        acmeAccountKeySealed: encryptedText('acme_account_key_sealed'),
        acmeAccountUrl: text('acme_account_url'),
        rowVersion: integer('row_version').notNull().default(1),
        updatedBy: text('updated_by').references(() => user.id, {
            onDelete: 'set null',
        }),
        createdAt: timestamp('created_at', { withTimezone: true })
            .notNull()
            .defaultNow(),
        updatedAt: timestamp('updated_at', { withTimezone: true })
            .notNull()
            .defaultNow(),
    },
    (table) => [
        check('tls_settings_row_version_check', sql`${table.rowVersion} >= 1`),
        check(
            'tls_settings_acme_renew_before_days_check',
            sql`${table.acmeRenewBeforeDays} BETWEEN 1 AND 90`
        ),
        check(
            'tls_settings_hsts_max_age_seconds_check',
            sql`${table.hstsMaxAgeSeconds} BETWEEN 0 AND 63072000`
        ),
        check(
            'tls_settings_custom_ca_url_check',
            sql`${table.acmeCa} <> 'custom' OR ${table.acmeCaDirectoryUrl} LIKE 'https://%'`
        ),
    ]
)

export const certificateRenewalAttempts = pgTable(
    'certificate_renewal_attempts',
    {
        id: uuid('id').primaryKey().defaultRandom(),
        host: varchar('host', { length: 255 }).notNull(),
        domains: text('domains').array().notNull().default([]),
        trigger: text('trigger', { enum: ['manual', 'auto'] }).notNull(),
        challenge: text('challenge', {
            enum: ['http-01', 'dns-01'],
        }).notNull(),
        ca: text('ca').notNull(),
        status: text('status', {
            enum: ['running', 'succeeded', 'failed', 'refused'],
        }).notNull(),
        failureCode: text('failure_code'),
        detail: text('detail'),
        checklist: jsonb('checklist').$type<Record<string, unknown> | null>(),
        certificateId: uuid('certificate_id').references(
            () => tlsCertificateVersions.id,
            { onDelete: 'set null' }
        ),
        startedAt: timestamp('started_at', { withTimezone: true })
            .notNull()
            .defaultNow(),
        finishedAt: timestamp('finished_at', { withTimezone: true }),
        createdBy: text('created_by').references(() => user.id, {
            onDelete: 'set null',
        }),
    },
    (table) => [
        index('certificate_renewal_attempts_host_started_at_idx').on(
            table.host,
            table.startedAt
        ),
        index('certificate_renewal_attempts_status_idx').on(table.status),
        uniqueIndex('certificate_renewal_attempts_running_host_uq')
            .on(table.host)
            .where(sql`${table.status} = 'running'`),
    ]
)

// ==========================================
// RELATIONS
// ==========================================
