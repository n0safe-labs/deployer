import { readFileSync } from 'node:fs'

import { getTableConfig } from 'drizzle-orm/pg-core'
import { describe, expect, it } from 'vitest'

import { GLOBAL_MIGRATIONS_DIR, listGlobalMigrations } from '../../migrations'

import {
    statusPageCustomDomains,
    statusPageDomainVerifications,
} from './status-custom-domain'

const migrations = listGlobalMigrations(GLOBAL_MIGRATIONS_DIR)
const migration = migrations.find((candidate) =>
    candidate.name.endsWith('_0366_status_custom_domains')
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

describe('0366 status custom domains migration', () => {
    it('ships in the global chain after 0357 with conditional DDL', () => {
        expect(migration?.name).toBe(
            '20261216020700_0366_status_custom_domains'
        )
        const names = migrations.map((entry) => entry.name)
        expect(
            names.findIndex((name) =>
                name.endsWith('_0357_runtime_log_retention')
            )
        ).toBeLessThan(
            names.findIndex((name) =>
                name.endsWith('_0366_status_custom_domains')
            )
        )
        expect(rawSql).toContain('--> statement-breakpoint')
        expect(rawSql).toContain('CREATE TABLE IF NOT EXISTS')
        expect(rawSql).toContain('CREATE INDEX IF NOT EXISTS')
        expect(rawSql).toContain('CREATE UNIQUE INDEX IF NOT EXISTS')
    })

    it('creates the domain and verification ledger tables with constraints', () => {
        for (const table of [
            '"status_page_custom_domains"',
            '"status_page_domain_verifications"',
        ]) {
            expect(flat).toContain(`CREATE TABLE IF NOT EXISTS ${table}`)
        }
        expect(flat).toContain(
            `"status_page_custom_domains_status_page_id_fk" FOREIGN KEY ("status_page_id") REFERENCES "status_pages"("id") ON DELETE CASCADE ON UPDATE NO ACTION`
        )
        expect(flat).toContain(
            `"status_page_domain_verifications_domain_id_fk" FOREIGN KEY ("domain_id") REFERENCES "status_page_custom_domains"("id") ON DELETE CASCADE ON UPDATE NO ACTION`
        )
        expect(flat).toContain(
            `"status_page_custom_domains_challenge_type_check" CHECK ("challenge_type" IN ('txt', 'cname'))`
        )
        expect(flat).toContain(
            `"status_page_custom_domains_verification_status_check" CHECK ("verification_status" IN ('pending', 'verified', 'failed'))`
        )
        expect(flat).toContain(
            `"status_page_custom_domains_tls_status_check" CHECK ("tls_status" IN ('not_requested', 'requested', 'pending', 'issued', 'expiring', 'expired', 'failed'))`
        )
        expect(flat).toContain(
            `"status_page_custom_domains_certificate_fingerprint_check" CHECK ("certificate_fingerprint_sha256" IS NULL OR "certificate_fingerprint_sha256" ~ '^[0-9a-f]{64}$')`
        )
        expect(flat).toContain(
            `"status_page_custom_domains_certificate_sans_check" CHECK (jsonb_typeof("certificate_sans") = 'array' AND octet_length("certificate_sans"::text) <= 4096)`
        )
        expect(flat).toContain(
            `"status_page_custom_domains_row_version_check" CHECK ("row_version" >= 1)`
        )
        expect(flat).toContain(
            `"status_page_domain_verifications_outcome_check" CHECK ("outcome" IN ('verified', 'mismatch', 'record_missing', 'dns_unavailable'))`
        )
        expect(flat).toContain(
            `"status_page_domain_verifications_detail_check" CHECK (jsonb_typeof("detail") = 'object' AND octet_length("detail"::text) <= 4096)`
        )
        expect(flat).toContain(
            `"status_page_domain_verifications_verified_clean_check" CHECK ("outcome" <> 'verified' OR "error" IS NULL)`
        )
        expect(flat).toContain(
            `CREATE UNIQUE INDEX IF NOT EXISTS "status_page_custom_domains_hostname_uidx" ON "status_page_custom_domains" ("hostname")`
        )
        expect(flat).toContain(
            `CREATE INDEX IF NOT EXISTS "status_page_custom_domains_page_created_idx" ON "status_page_custom_domains" ("status_page_id", "created_at" DESC)`
        )
        expect(flat).toContain(
            `CREATE INDEX IF NOT EXISTS "status_page_domain_verifications_domain_checked_idx" ON "status_page_domain_verifications" ("domain_id", "checked_at" DESC)`
        )
    })

    it('stores no private key or PEM body column anywhere', () => {
        for (const table of [
            statusPageCustomDomains,
            statusPageDomainVerifications,
        ]) {
            const names = columnsOf(table).map((column) => column.name)
            expect(
                names.filter((name) => /private|pem|secret/i.test(name))
            ).toEqual([])
        }
    })

    it('mirrors every column, check and index in Drizzle', () => {
        expect(columnsOf(statusPageCustomDomains)).toEqual(
            expect.arrayContaining([
                { name: 'id', notNull: true },
                { name: 'organization_id', notNull: true },
                { name: 'status_page_id', notNull: true },
                { name: 'hostname', notNull: true },
                { name: 'challenge_type', notNull: true },
                { name: 'challenge_name', notNull: true },
                { name: 'challenge_token', notNull: true },
                { name: 'verification_status', notNull: true },
                { name: 'last_verified_at', notNull: false },
                { name: 'verification_error', notNull: false },
                { name: 'tls_status', notNull: true },
                { name: 'certificate_subject', notNull: false },
                { name: 'certificate_issuer', notNull: false },
                { name: 'certificate_serial', notNull: false },
                { name: 'certificate_fingerprint_sha256', notNull: false },
                { name: 'certificate_not_before', notNull: false },
                { name: 'certificate_not_after', notNull: false },
                { name: 'certificate_sans', notNull: true },
                { name: 'tls_last_error', notNull: false },
                { name: 'tls_requested_at', notNull: false },
                { name: 'tls_issued_at', notNull: false },
                { name: 'tls_next_renewal_at', notNull: false },
                { name: 'is_active', notNull: true },
                { name: 'row_version', notNull: true },
                { name: 'created_by', notNull: false },
                { name: 'updated_by', notNull: false },
                { name: 'created_at', notNull: true },
                { name: 'updated_at', notNull: true },
            ])
        )
        expect(checkNamesOf(statusPageCustomDomains)).toEqual(
            expect.arrayContaining([
                'status_page_custom_domains_hostname_check',
                'status_page_custom_domains_challenge_type_check',
                'status_page_custom_domains_challenge_name_check',
                'status_page_custom_domains_challenge_token_check',
                'status_page_custom_domains_verification_status_check',
                'status_page_custom_domains_verification_error_check',
                'status_page_custom_domains_tls_status_check',
                'status_page_custom_domains_certificate_text_check',
                'status_page_custom_domains_certificate_fingerprint_check',
                'status_page_custom_domains_certificate_sans_check',
                'status_page_custom_domains_tls_last_error_check',
                'status_page_custom_domains_row_version_check',
            ])
        )
        expect(indexNamesOf(statusPageCustomDomains)).toEqual(
            expect.arrayContaining([
                'status_page_custom_domains_hostname_uidx',
                'status_page_custom_domains_page_created_idx',
                'status_page_custom_domains_org_page_idx',
            ])
        )

        expect(columnsOf(statusPageDomainVerifications)).toEqual(
            expect.arrayContaining([
                { name: 'id', notNull: true },
                { name: 'domain_id', notNull: true },
                { name: 'checked_at', notNull: true },
                { name: 'outcome', notNull: true },
                { name: 'dependency', notNull: false },
                { name: 'error', notNull: false },
                { name: 'detail', notNull: true },
                { name: 'checked_by', notNull: false },
            ])
        )
        expect(checkNamesOf(statusPageDomainVerifications)).toEqual(
            expect.arrayContaining([
                'status_page_domain_verifications_outcome_check',
                'status_page_domain_verifications_dependency_check',
                'status_page_domain_verifications_error_check',
                'status_page_domain_verifications_detail_check',
                'status_page_domain_verifications_verified_clean_check',
            ])
        )
        expect(indexNamesOf(statusPageDomainVerifications)).toEqual(
            expect.arrayContaining([
                'status_page_domain_verifications_domain_checked_idx',
                'status_page_domain_verifications_domain_outcome_idx',
            ])
        )
    })
})
