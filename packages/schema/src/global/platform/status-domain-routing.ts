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
} from 'drizzle-orm/pg-core'

import { statusPageCustomDomains } from './status-custom-domain'

/**
 * Status-page custom-domain routing and certificate history (I03 feature 1,
 * migration 0378).
 *
 * ── WHY THESE TABLES ARE SEPARATE FROM `status_page_custom_domains` ─────────
 * The H10 table owns ownership verification and the currently visible
 * certificate metadata. Route/TLS-lane publication is a separate fact (a
 * verified domain can exist without a public lane, and a refused publish must
 * never masquerade as a published route), and rollback needs the previous
 * certificate metadata as history. Keeping both in dedicated tables means the
 * H10 migration and its checks stay untouched and both facts cascade with the
 * domain row.
 *
 * No private key, PEM body or secret column exists on either table:
 * certificate versions carry public X.509 metadata only.
 */

export type StatusPageDomainRouteBindingStatus =
    'published' | 'refused' | 'withdrawn'
export type StatusPageDomainRouteTargetKind = 'api' | 'container' | 'url'
export type StatusPageDomainRouteTlsLane = 'public' | 'public-tls'
export type StatusPageDomainRouteTlsMode = 'acme' | 'edge' | 'none'

export const statusPageDomainRouteBindings = pgTable(
    'status_page_domain_route_bindings',
    {
        id: uuid('id').primaryKey().defaultRandom(),
        domainId: uuid('domain_id')
            .notNull()
            .references(() => statusPageCustomDomains.id, {
                onDelete: 'cascade',
            }),
        organizationId: text('organization_id').notNull(),
        hostname: text('hostname').notNull(),
        routeName: text('route_name').notNull(),
        provider: text('provider').notNull().default('platform-routes'),
        routeRef: text('route_ref'),
        targetKind:
            text('target_kind').$type<StatusPageDomainRouteTargetKind>(),
        targetName: text('target_name'),
        targetPort: integer('target_port'),
        targetUrl: text('target_url'),
        tlsLane: text('tls_lane').$type<StatusPageDomainRouteTlsLane>(),
        tlsMode: text('tls_mode').$type<StatusPageDomainRouteTlsMode>(),
        status: text('status')
            .$type<StatusPageDomainRouteBindingStatus>()
            .notNull()
            .default('withdrawn'),
        refusalCode: text('refusal_code'),
        refusalDependency: text('refusal_dependency'),
        refusalManualPath: text('refusal_manual_path'),
        refusalMessage: text('refusal_message'),
        publishedAt: timestamp('published_at', { withTimezone: true }),
        withdrawnAt: timestamp('withdrawn_at', { withTimezone: true }),
        createdAt: timestamp('created_at', { withTimezone: true })
            .defaultNow()
            .notNull(),
        updatedAt: timestamp('updated_at', { withTimezone: true })
            .defaultNow()
            .notNull(),
    },
    (table) => [
        uniqueIndex('status_page_domain_route_bindings_domain_uidx').on(
            table.domainId
        ),
        index('status_page_domain_route_bindings_status_idx').on(
            table.status,
            table.hostname
        ),
        check(
            'status_page_domain_route_bindings_status_check',
            sql`${table.status} IN ('published', 'refused', 'withdrawn')`
        ),
        check(
            'status_page_domain_route_bindings_target_kind_check',
            sql`${table.targetKind} IS NULL OR ${table.targetKind} IN ('api', 'container', 'url')`
        ),
        check(
            'status_page_domain_route_bindings_target_shape_check',
            sql`(
                ${table.targetKind} IS NULL
                OR (${table.targetKind} = 'api' AND ${table.targetName} IS NULL AND ${table.targetPort} IS NULL AND ${table.targetUrl} IS NULL)
                OR (${table.targetKind} = 'container' AND ${table.targetName} IS NOT NULL AND ${table.targetPort} IS NOT NULL AND ${table.targetPort} BETWEEN 1 AND 65535 AND ${table.targetUrl} IS NULL)
                OR (${table.targetKind} = 'url' AND ${table.targetUrl} IS NOT NULL AND ${table.targetName} IS NULL AND ${table.targetPort} IS NULL)
            )`
        ),
        check(
            'status_page_domain_route_bindings_tls_lane_check',
            sql`${table.tlsLane} IS NULL OR ${table.tlsLane} IN ('public', 'public-tls')`
        ),
        check(
            'status_page_domain_route_bindings_tls_mode_check',
            sql`${table.tlsMode} IS NULL OR ${table.tlsMode} IN ('acme', 'edge', 'none')`
        ),
        check(
            'status_page_domain_route_bindings_published_check',
            sql`${table.status} <> 'published' OR (${table.targetKind} IS NOT NULL AND ${table.tlsLane} IS NOT NULL AND ${table.tlsMode} IS NOT NULL)`
        ),
        check(
            'status_page_domain_route_bindings_refusal_check',
            sql`${table.status} <> 'refused' OR ${table.refusalCode} IS NOT NULL`
        ),
        check(
            'status_page_domain_route_bindings_route_name_check',
            sql`${table.routeName} ~ '^[a-z0-9-]{1,80}$'`
        ),
        check(
            'status_page_domain_route_bindings_hostname_check',
            sql`char_length(${table.hostname}) BETWEEN 1 AND 253 AND ${table.hostname} = lower(${table.hostname})`
        ),
        check(
            'status_page_domain_route_bindings_text_check',
            sql`(
                (${table.refusalCode} IS NULL OR char_length(${table.refusalCode}) <= 120)
                AND (${table.refusalDependency} IS NULL OR char_length(${table.refusalDependency}) <= 200)
                AND (${table.refusalManualPath} IS NULL OR char_length(${table.refusalManualPath}) <= 500)
                AND (${table.refusalMessage} IS NULL OR char_length(${table.refusalMessage}) <= 1000)
                AND (${table.routeRef} IS NULL OR char_length(${table.routeRef}) <= 200)
            )`
        ),
    ]
)

export type StatusPageDomainCertificateVersionStatus =
    'active' | 'superseded' | 'revoked'
export type StatusPageDomainCertificateVersionSource = 'acme' | 'manual'

export const statusPageDomainCertificateVersions = pgTable(
    'status_page_domain_certificate_versions',
    {
        id: uuid('id').primaryKey().defaultRandom(),
        domainId: uuid('domain_id')
            .notNull()
            .references(() => statusPageCustomDomains.id, {
                onDelete: 'cascade',
            }),
        organizationId: text('organization_id').notNull(),
        version: integer('version').notNull(),
        status: text('status')
            .$type<StatusPageDomainCertificateVersionStatus>()
            .notNull()
            .default('active'),
        source: text('source')
            .$type<StatusPageDomainCertificateVersionSource>()
            .notNull(),
        subject: text('subject').notNull(),
        issuer: text('issuer').notNull(),
        serial: text('serial').notNull(),
        fingerprintSha256: text('fingerprint_sha256').notNull(),
        notBefore: timestamp('not_before', { withTimezone: true }).notNull(),
        notAfter: timestamp('not_after', { withTimezone: true }).notNull(),
        sans: jsonb('sans')
            .$type<string[]>()
            .notNull()
            .default(sql`'[]'::jsonb`),
        nextRenewalAt: timestamp('next_renewal_at', {
            withTimezone: true,
        }),
        requestedAt: timestamp('requested_at', { withTimezone: true }),
        issuedAt: timestamp('issued_at', { withTimezone: true }).notNull(),
        createdBy: text('created_by'),
        supersededAt: timestamp('superseded_at', { withTimezone: true }),
        createdAt: timestamp('created_at', { withTimezone: true })
            .defaultNow()
            .notNull(),
    },
    (table) => [
        uniqueIndex(
            'status_page_domain_certificate_versions_domain_version_uq'
        ).on(table.domainId, table.version),
        uniqueIndex('status_page_domain_certificate_versions_active_domain_uq')
            .on(table.domainId)
            .where(sql`${table.status} = 'active'`),
        index('status_page_domain_certificate_versions_domain_created_idx').on(
            table.domainId,
            table.createdAt.desc()
        ),
        check(
            'status_page_domain_certificate_versions_status_check',
            sql`${table.status} IN ('active', 'superseded', 'revoked')`
        ),
        check(
            'status_page_domain_certificate_versions_source_check',
            sql`${table.source} IN ('acme', 'manual')`
        ),
        check(
            'status_page_domain_certificate_versions_version_check',
            sql`${table.version} >= 1`
        ),
        check(
            'status_page_domain_certificate_versions_fingerprint_check',
            sql`${table.fingerprintSha256} ~ '^[0-9a-f]{64}$'`
        ),
        check(
            'status_page_domain_certificate_versions_sans_check',
            sql`jsonb_typeof(${table.sans}) = 'array' AND octet_length(${table.sans}::text) <= 4096`
        ),
        check(
            'status_page_domain_certificate_versions_dates_check',
            sql`${table.notAfter} > ${table.notBefore}`
        ),
        check(
            'status_page_domain_certificate_versions_text_check',
            sql`(
                char_length(${table.subject}) BETWEEN 1 AND 1000
                AND char_length(${table.issuer}) BETWEEN 1 AND 1000
                AND char_length(${table.serial}) BETWEEN 1 AND 200
            )`
        ),
        check(
            'status_page_domain_certificate_versions_active_clean_check',
            sql`${table.status} <> 'active' OR ${table.supersededAt} IS NULL`
        ),
    ]
)

export type StatusPageDomainRouteBindingRow =
    typeof statusPageDomainRouteBindings.$inferSelect
export type StatusPageDomainRouteBindingInsert =
    typeof statusPageDomainRouteBindings.$inferInsert
export type StatusPageDomainCertificateVersionRow =
    typeof statusPageDomainCertificateVersions.$inferSelect
export type StatusPageDomainCertificateVersionInsert =
    typeof statusPageDomainCertificateVersions.$inferInsert
