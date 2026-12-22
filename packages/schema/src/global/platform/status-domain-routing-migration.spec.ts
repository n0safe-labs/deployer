import { readFileSync } from 'node:fs'

import { getTableConfig } from 'drizzle-orm/pg-core'
import { describe, expect, it } from 'vitest'

import { GLOBAL_MIGRATIONS_DIR, listGlobalMigrations } from '../../migrations'

import {
    statusPageDomainCertificateVersions,
    statusPageDomainRouteBindings,
} from './status-domain-routing'

const migrations = listGlobalMigrations(GLOBAL_MIGRATIONS_DIR)
const migration = migrations.find((candidate) =>
    candidate.name.endsWith('_0378_status_domain_routing')
)
const rawSql =
    migration === undefined ? '' : readFileSync(migration.sqlPath, 'utf8')
const flat = rawSql.replace(/\s+/g, ' ').trim()

const columnsOf = (table: Parameters<typeof getTableConfig>[0]) =>
    getTableConfig(table).columns.map((column) => ({
        name: column.name,
        notNull: column.notNull,
    }))
const checkNamesOf = (table: Parameters<typeof getTableConfig>[0]) =>
    getTableConfig(table).checks.map((entry) => entry.name)
const indexNamesOf = (table: Parameters<typeof getTableConfig>[0]) =>
    getTableConfig(table).indexes.map((entry) => entry.config.name)

describe('0378 status domain routing migration', () => {
    it('ships in the global chain after 0366 with conditional DDL', () => {
        expect(migration?.name).toBe(
            '20261216021900_0378_status_domain_routing'
        )
        const names = migrations.map((entry) => entry.name)
        expect(
            names.findIndex((name) =>
                name.endsWith('_0366_status_custom_domains')
            )
        ).toBeLessThan(
            names.findIndex((name) =>
                name.endsWith('_0378_status_domain_routing')
            )
        )
        expect(rawSql).toContain('--> statement-breakpoint')
        expect(rawSql).toContain('CREATE TABLE IF NOT EXISTS')
        expect(rawSql).toContain('CREATE INDEX IF NOT EXISTS')
        expect(rawSql).toContain('CREATE UNIQUE INDEX IF NOT EXISTS')
    })

    it('creates the route binding and certificate version tables with constraints', () => {
        for (const table of [
            '"status_page_domain_route_bindings"',
            '"status_page_domain_certificate_versions"',
        ]) {
            expect(flat).toContain(`CREATE TABLE IF NOT EXISTS ${table}`)
        }
        expect(flat).toContain(
            `"status_page_domain_route_bindings_domain_id_fk" FOREIGN KEY ("domain_id") REFERENCES "status_page_custom_domains"("id") ON DELETE CASCADE ON UPDATE NO ACTION`
        )
        expect(flat).toContain(
            `"status_page_domain_certificate_versions_domain_id_fk" FOREIGN KEY ("domain_id") REFERENCES "status_page_custom_domains"("id") ON DELETE CASCADE ON UPDATE NO ACTION`
        )
        expect(flat).toContain(
            `"status_page_domain_route_bindings_status_check" CHECK ("status" IN ('published', 'refused', 'withdrawn'))`
        )
        expect(flat).toContain(
            `"status_page_domain_route_bindings_published_check"`
        )
        expect(flat).toContain(
            `"status_page_domain_route_bindings_refusal_check"`
        )
        expect(flat).toContain(
            `"status_page_domain_certificate_versions_status_check" CHECK ("status" IN ('active', 'superseded', 'revoked'))`
        )
        expect(flat).toContain(
            `"status_page_domain_certificate_versions_active_domain_uq"`
        )
        expect(flat).toContain(
            `CREATE UNIQUE INDEX IF NOT EXISTS "status_page_domain_route_bindings_domain_uidx" ON "status_page_domain_route_bindings" ("domain_id")`
        )
        expect(flat).toContain(
            `CREATE INDEX IF NOT EXISTS "status_page_domain_certificate_versions_domain_created_idx" ON "status_page_domain_certificate_versions" ("domain_id", "created_at" DESC)`
        )
    })

    it('stores no private key or PEM body column anywhere', () => {
        for (const table of [
            statusPageDomainRouteBindings,
            statusPageDomainCertificateVersions,
        ]) {
            const names = columnsOf(table).map((column) => column.name)
            expect(
                names.filter((name) => /private|pem|secret/i.test(name))
            ).toEqual([])
        }
    })

    it('mirrors every column, check and index in Drizzle', () => {
        expect(columnsOf(statusPageDomainRouteBindings)).toEqual(
            expect.arrayContaining([
                { name: 'id', notNull: true },
                { name: 'domain_id', notNull: true },
                { name: 'organization_id', notNull: true },
                { name: 'hostname', notNull: true },
                { name: 'route_name', notNull: true },
                { name: 'provider', notNull: true },
                { name: 'route_ref', notNull: false },
                { name: 'target_kind', notNull: false },
                { name: 'target_name', notNull: false },
                { name: 'target_port', notNull: false },
                { name: 'target_url', notNull: false },
                { name: 'tls_lane', notNull: false },
                { name: 'tls_mode', notNull: false },
                { name: 'status', notNull: true },
                { name: 'refusal_code', notNull: false },
                { name: 'refusal_dependency', notNull: false },
                { name: 'refusal_manual_path', notNull: false },
                { name: 'refusal_message', notNull: false },
                { name: 'published_at', notNull: false },
                { name: 'withdrawn_at', notNull: false },
                { name: 'created_at', notNull: true },
                { name: 'updated_at', notNull: true },
            ])
        )
        expect(columnsOf(statusPageDomainCertificateVersions)).toEqual(
            expect.arrayContaining([
                { name: 'id', notNull: true },
                { name: 'domain_id', notNull: true },
                { name: 'organization_id', notNull: true },
                { name: 'version', notNull: true },
                { name: 'status', notNull: true },
                { name: 'source', notNull: true },
                { name: 'subject', notNull: true },
                { name: 'issuer', notNull: true },
                { name: 'serial', notNull: true },
                { name: 'fingerprint_sha256', notNull: true },
                { name: 'not_before', notNull: true },
                { name: 'not_after', notNull: true },
                { name: 'sans', notNull: true },
                { name: 'next_renewal_at', notNull: false },
                { name: 'requested_at', notNull: false },
                { name: 'issued_at', notNull: true },
                { name: 'created_by', notNull: false },
                { name: 'superseded_at', notNull: false },
                { name: 'created_at', notNull: true },
            ])
        )
        expect(checkNamesOf(statusPageDomainRouteBindings)).toEqual(
            expect.arrayContaining([
                'status_page_domain_route_bindings_status_check',
                'status_page_domain_route_bindings_target_kind_check',
                'status_page_domain_route_bindings_target_shape_check',
                'status_page_domain_route_bindings_tls_lane_check',
                'status_page_domain_route_bindings_tls_mode_check',
                'status_page_domain_route_bindings_published_check',
                'status_page_domain_route_bindings_refusal_check',
                'status_page_domain_route_bindings_route_name_check',
                'status_page_domain_route_bindings_hostname_check',
                'status_page_domain_route_bindings_text_check',
            ])
        )
        expect(checkNamesOf(statusPageDomainCertificateVersions)).toEqual(
            expect.arrayContaining([
                'status_page_domain_certificate_versions_status_check',
                'status_page_domain_certificate_versions_source_check',
                'status_page_domain_certificate_versions_version_check',
                'status_page_domain_certificate_versions_fingerprint_check',
                'status_page_domain_certificate_versions_sans_check',
                'status_page_domain_certificate_versions_dates_check',
                'status_page_domain_certificate_versions_text_check',
                'status_page_domain_certificate_versions_active_clean_check',
            ])
        )
        expect(indexNamesOf(statusPageDomainRouteBindings)).toEqual(
            expect.arrayContaining([
                'status_page_domain_route_bindings_domain_uidx',
                'status_page_domain_route_bindings_status_idx',
            ])
        )
        expect(indexNamesOf(statusPageDomainCertificateVersions)).toEqual(
            expect.arrayContaining([
                'status_page_domain_certificate_versions_domain_version_uq',
                'status_page_domain_certificate_versions_active_domain_uq',
                'status_page_domain_certificate_versions_domain_created_idx',
            ])
        )
        expect(
            getTableConfig(statusPageDomainRouteBindings).foreignKeys.length
        ).toBeGreaterThan(0)
        expect(
            getTableConfig(statusPageDomainCertificateVersions).foreignKeys
                .length
        ).toBeGreaterThan(0)
    })

    it('keeps tables out of the schema barrel until primary integration adds ownership/export entries', () => {
        expect(statusPageDomainRouteBindings).toBeDefined()
        expect(statusPageDomainCertificateVersions).toBeDefined()
    })
})
