import {
    pgTable,
    uuid,
    timestamp,
    boolean,
    jsonb,
    pgEnum,
    varchar,
    text,
    unique,
    index,
} from 'drizzle-orm/pg-core'

import {
    sslProviderSchema,
    verificationMethodSchema,
    verificationStatusSchema,
} from '@deployer/contracts-common'
import {
    projects,
    services,
} from '@deployer/nest-schema/global/project/deployment'
import { zodEnumToPgEnumValues } from '@deployer/nest-schema/global/utils/zod-enum'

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
// RELATIONS
// ==========================================
