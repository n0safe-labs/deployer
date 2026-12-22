import { readFileSync } from 'node:fs'

import { getTableConfig } from 'drizzle-orm/pg-core'
import { describe, expect, it } from 'vitest'

import { GLOBAL_MIGRATIONS_DIR, listGlobalMigrations } from '../../migrations'

import {
    acmeHttp01Accounts,
    acmeHttp01Challenges,
    acmeHttp01OrderAttempts,
    acmeHttp01Orders,
} from './acme-http01'

const migrations = listGlobalMigrations(GLOBAL_MIGRATIONS_DIR)
const migration = migrations.find((candidate) =>
    candidate.name.endsWith('_0361_acme_http01_solver')
)
const rawSql =
    migration === undefined ? '' : readFileSync(migration.sqlPath, 'utf8')
const flat = rawSql.replace(/\s+/g, ' ').trim()

const tableConfig = (table: Parameters<typeof getTableConfig>[0]) =>
    getTableConfig(table)
const columnsOf = (table: Parameters<typeof getTableConfig>[0]) =>
    tableConfig(table).columns.map((column) => ({
        name: column.name,
        notNull: column.notNull,
        hasDefault: column.hasDefault,
        dataType: column.dataType,
    }))
const columnShapeOf = (table: Parameters<typeof getTableConfig>[0]) =>
    tableConfig(table).columns.map((column) => ({
        name: column.name,
        notNull: column.notNull,
    }))
const checkNamesOf = (table: Parameters<typeof getTableConfig>[0]) =>
    tableConfig(table).checks.map((entry) => entry.name)
const indexNamesOf = (table: Parameters<typeof getTableConfig>[0]) =>
    tableConfig(table).indexes.map((entry) => entry.config.name)

describe('0361 ACME HTTP-01 solver migration', () => {
    it('ships in the global chain in slot 0361 with conditional DDL', () => {
        expect(migration?.name).toBe('20261216020200_0361_acme_http01_solver')
        const names = migrations.map((entry) => entry.name)
        expect(new Set(names).size).toBe(names.length)
        expect(names).toEqual([...names].sort((a, b) => a.localeCompare(b)))
        const before = names.findIndex((name) =>
            name.endsWith('_0360_schedule_external_executors')
        )
        const slot = names.findIndex((name) =>
            name.endsWith('_0361_acme_http01_solver')
        )
        const after = names.findIndex((name) =>
            name.endsWith('_0362_registry_mutations')
        )
        expect(before).toBeGreaterThanOrEqual(0)
        expect(slot).toBeGreaterThan(before)
        expect(after === -1 || slot < after).toBe(true)
        expect(rawSql).toContain('--> statement-breakpoint')
        expect(rawSql).toContain('CREATE TABLE IF NOT EXISTS')
        expect(rawSql).toContain('CREATE INDEX IF NOT EXISTS')
        expect(rawSql).toContain('CREATE UNIQUE INDEX IF NOT EXISTS')
    })

    it('creates accounts, orders, challenge tokens and attempts with constraints', () => {
        for (const table of [
            '"acme_http01_accounts"',
            '"acme_http01_orders"',
            '"acme_http01_challenges"',
            '"acme_http01_order_attempts"',
        ]) {
            expect(flat).toContain(`CREATE TABLE IF NOT EXISTS ${table}`)
        }
        expect(flat).toContain(
            `"acme_http01_orders_account_id_acme_http01_accounts_id_fk" FOREIGN KEY ("account_id") REFERENCES "acme_http01_accounts"("id") ON DELETE RESTRICT ON UPDATE NO ACTION`
        )
        expect(flat).toContain(
            `"acme_http01_challenges_order_id_acme_http01_orders_id_fk" FOREIGN KEY ("order_id") REFERENCES "acme_http01_orders"("id") ON DELETE CASCADE ON UPDATE NO ACTION`
        )
        expect(flat).toContain(
            `"acme_http01_order_attempts_order_id_acme_http01_orders_id_fk" FOREIGN KEY ("order_id") REFERENCES "acme_http01_orders"("id") ON DELETE CASCADE ON UPDATE NO ACTION`
        )
        expect(flat).toContain(
            `"acme_http01_accounts_scope_check" CHECK ("scope" IN ('organization', 'platform'))`
        )
        expect(flat).toContain(
            `"acme_http01_accounts_status_check" CHECK ("status" IN ('active', 'disabled'))`
        )
        expect(flat).toContain(
            `"acme_http01_orders_status_check" CHECK ("status" IN ('pending', 'ready', 'processing', 'valid', 'invalid', 'refused', 'failed', 'expired'))`
        )
        expect(flat).toContain(
            `"acme_http01_orders_checkpoint_check" CHECK ("checkpoint" IN ('created', 'account_ready', 'order_created', 'authorization_fetched', 'challenge_ready', 'challenge_responded', 'authorized', 'finalized', 'certificate_downloaded', 'completed'))`
        )
        expect(flat).toContain(
            `"acme_http01_challenges_status_check" CHECK ("status" IN ('active', 'consumed', 'revoked'))`
        )
        expect(flat).toContain(
            `"acme_http01_order_attempts_kind_check" CHECK ("kind" IN ('attempt', 'transition', 'refusal', 'retry', 'rate_limited', 'poll', 'cancel'))`
        )
        expect(flat).toContain(
            `"acme_http01_orders_certificate_fingerprint_check" CHECK ("certificate_fingerprint_sha256" IS NULL OR "certificate_fingerprint_sha256" ~ '^[0-9a-f]{64}$')`
        )
        expect(flat).toContain(
            'CREATE UNIQUE INDEX IF NOT EXISTS "acme_http01_accounts_scope_directory_uidx" ON "acme_http01_accounts" ("scope_key", "directory_url")'
        )
        expect(flat).toContain(
            'CREATE UNIQUE INDEX IF NOT EXISTS "acme_http01_orders_org_idempotency_uidx" ON "acme_http01_orders" ("organization_id", "idempotency_key")'
        )
        expect(flat).toContain(
            `CREATE UNIQUE INDEX IF NOT EXISTS "acme_http01_orders_org_host_active_uidx" ON "acme_http01_orders" ("organization_id", "hostname") WHERE "status" IN ('pending', 'ready', 'processing')`
        )
        expect(flat).toContain(
            'CREATE UNIQUE INDEX IF NOT EXISTS "acme_http01_challenges_token_uidx" ON "acme_http01_challenges" ("token")'
        )
        expect(flat).toContain(
            'CREATE INDEX IF NOT EXISTS "acme_http01_challenges_token_domain_status_idx" ON "acme_http01_challenges" ("token", "domain", "status")'
        )
        expect(flat).toContain(
            'CREATE INDEX IF NOT EXISTS "acme_http01_order_attempts_order_occurred_idx" ON "acme_http01_order_attempts" ("order_id", "occurred_at" DESC)'
        )
    })

    it('seals account and certificate private keys through encryptedText and stores no raw secret columns', () => {
        const accountPassword = columnsOf(acmeHttp01Accounts).find(
            (column) => column.name === 'account_key_sealed'
        )
        expect(accountPassword).toMatchObject({
            notNull: true,
            dataType: 'custom',
        })
        const certificateKey = columnsOf(acmeHttp01Orders).find(
            (column) => column.name === 'certificate_private_key_sealed'
        )
        expect(certificateKey).toMatchObject({
            notNull: false,
            dataType: 'custom',
        })
        expect(flat).toContain('"account_key_sealed" text NOT NULL')
        expect(flat).toContain('"certificate_private_key_sealed" text,')
        expect(rawSql).not.toMatch(/BEGIN [A-Z ]*PRIVATE KEY/)
        const rawSecretColumns = [
            ...columnsOf(acmeHttp01Accounts),
            ...columnsOf(acmeHttp01Orders),
            ...columnsOf(acmeHttp01Challenges),
            ...columnsOf(acmeHttp01OrderAttempts),
        ]
            .map((column) => column.name)
            .filter((name) =>
                /^(account_key|private_key|certificate_private_key|account_key_pem)$/i.test(
                    name
                )
            )
        expect(rawSecretColumns).toEqual([])
        const challengeColumns = columnsOf(acmeHttp01Challenges).map(
            (column) => column.name
        )
        expect(
            challengeColumns.filter((name) =>
                /private|secret|account_key/i.test(name)
            )
        ).toEqual([])
    })

    it('mirrors every column, check, index and FK in Drizzle', () => {
        expect(columnShapeOf(acmeHttp01Accounts)).toEqual(
            expect.arrayContaining([
                { name: 'id', notNull: true },
                { name: 'scope', notNull: true },
                { name: 'organization_id', notNull: false },
                { name: 'scope_key', notNull: true },
                { name: 'directory_url', notNull: true },
                { name: 'account_url', notNull: false },
                { name: 'contact_email', notNull: true },
                { name: 'account_key_sealed', notNull: true },
                { name: 'jwk_thumbprint', notNull: true },
                { name: 'status', notNull: true },
                { name: 'last_used_at', notNull: false },
                { name: 'created_at', notNull: true },
                { name: 'updated_at', notNull: true },
            ])
        )
        expect(checkNamesOf(acmeHttp01Accounts)).toEqual(
            expect.arrayContaining([
                'acme_http01_accounts_scope_check',
                'acme_http01_accounts_scope_tenant_check',
                'acme_http01_accounts_directory_url_check',
                'acme_http01_accounts_account_url_check',
                'acme_http01_accounts_contact_email_check',
                'acme_http01_accounts_thumbprint_check',
                'acme_http01_accounts_status_check',
            ])
        )
        expect(indexNamesOf(acmeHttp01Accounts)).toEqual(
            expect.arrayContaining([
                'acme_http01_accounts_scope_directory_uidx',
                'acme_http01_accounts_org_idx',
            ])
        )

        expect(columnShapeOf(acmeHttp01Orders)).toEqual(
            expect.arrayContaining([
                { name: 'id', notNull: true },
                { name: 'organization_id', notNull: true },
                { name: 'owner_kind', notNull: false },
                { name: 'owner_id', notNull: false },
                { name: 'idempotency_key', notNull: true },
                { name: 'request_fingerprint', notNull: true },
                { name: 'hostname', notNull: true },
                { name: 'domains', notNull: true },
                { name: 'account_id', notNull: true },
                { name: 'order_url', notNull: false },
                { name: 'authz_url', notNull: false },
                { name: 'challenge_url', notNull: false },
                { name: 'finalize_url', notNull: false },
                { name: 'certificate_url', notNull: false },
                { name: 'authorizations', notNull: true },
                { name: 'status', notNull: true },
                { name: 'checkpoint', notNull: true },
                { name: 'attempt_count', notNull: true },
                { name: 'retry_after', notNull: false },
                { name: 'backoff_until', notNull: false },
                { name: 'expires_at', notNull: false },
                { name: 'refusal_code', notNull: false },
                { name: 'refusal_dependency', notNull: false },
                { name: 'refusal_detail', notNull: false },
                { name: 'error', notNull: false },
                { name: 'certificate_subject', notNull: false },
                { name: 'certificate_issuer', notNull: false },
                { name: 'certificate_serial', notNull: false },
                {
                    name: 'certificate_fingerprint_sha256',
                    notNull: false,
                },
                { name: 'certificate_not_before', notNull: false },
                { name: 'certificate_not_after', notNull: false },
                { name: 'certificate_sans', notNull: true },
                { name: 'certificate_pem', notNull: false },
                { name: 'certificate_private_key_sealed', notNull: false },
                { name: 'certificate_issued_at', notNull: false },
                { name: 'run_metadata', notNull: true },
                { name: 'started_at', notNull: true },
                { name: 'completed_at', notNull: false },
                { name: 'created_at', notNull: true },
                { name: 'updated_at', notNull: true },
            ])
        )
        expect(checkNamesOf(acmeHttp01Orders)).toEqual(
            expect.arrayContaining([
                'acme_http01_orders_organization_id_check',
                'acme_http01_orders_owner_check',
                'acme_http01_orders_idempotency_key_check',
                'acme_http01_orders_request_fingerprint_check',
                'acme_http01_orders_hostname_check',
                'acme_http01_orders_domains_check',
                'acme_http01_orders_status_check',
                'acme_http01_orders_checkpoint_check',
                'acme_http01_orders_attempt_count_check',
                'acme_http01_orders_authorizations_check',
                'acme_http01_orders_refusal_code_check',
                'acme_http01_orders_refusal_dependency_check',
                'acme_http01_orders_refusal_detail_check',
                'acme_http01_orders_error_check',
                'acme_http01_orders_certificate_text_check',
                'acme_http01_orders_certificate_fingerprint_check',
                'acme_http01_orders_certificate_sans_check',
                'acme_http01_orders_certificate_pem_check',
                'acme_http01_orders_certificate_validity_check',
                'acme_http01_orders_run_metadata_check',
            ])
        )
        expect(indexNamesOf(acmeHttp01Orders)).toEqual(
            expect.arrayContaining([
                'acme_http01_orders_org_idempotency_uidx',
                'acme_http01_orders_org_host_active_uidx',
                'acme_http01_orders_org_status_idx',
                'acme_http01_orders_account_idx',
                'acme_http01_orders_expires_idx',
            ])
        )
        expect(
            tableConfig(acmeHttp01Orders).foreignKeys.length
        ).toBeGreaterThan(0)

        expect(columnShapeOf(acmeHttp01Challenges)).toEqual(
            expect.arrayContaining([
                { name: 'id', notNull: true },
                { name: 'organization_id', notNull: true },
                { name: 'order_id', notNull: true },
                { name: 'domain', notNull: true },
                { name: 'token', notNull: true },
                { name: 'key_authorization', notNull: true },
                { name: 'account_thumbprint', notNull: true },
                { name: 'status', notNull: true },
                { name: 'expires_at', notNull: true },
                { name: 'consumed_at', notNull: false },
                { name: 'revoked_at', notNull: false },
                { name: 'created_at', notNull: true },
            ])
        )
        expect(checkNamesOf(acmeHttp01Challenges)).toEqual(
            expect.arrayContaining([
                'acme_http01_challenges_organization_id_check',
                'acme_http01_challenges_domain_check',
                'acme_http01_challenges_token_check',
                'acme_http01_challenges_key_authorization_check',
                'acme_http01_challenges_account_thumbprint_check',
                'acme_http01_challenges_status_check',
            ])
        )
        expect(indexNamesOf(acmeHttp01Challenges)).toEqual(
            expect.arrayContaining([
                'acme_http01_challenges_token_uidx',
                'acme_http01_challenges_order_idx',
                'acme_http01_challenges_token_domain_status_idx',
                'acme_http01_challenges_expires_idx',
            ])
        )

        expect(columnShapeOf(acmeHttp01OrderAttempts)).toEqual(
            expect.arrayContaining([
                { name: 'id', notNull: true },
                { name: 'order_id', notNull: true },
                { name: 'organization_id', notNull: true },
                { name: 'attempt_number', notNull: true },
                { name: 'kind', notNull: true },
                { name: 'step', notNull: true },
                { name: 'order_status', notNull: false },
                { name: 'refusal_code', notNull: false },
                { name: 'refusal_dependency', notNull: false },
                { name: 'refusal_detail', notNull: false },
                { name: 'error', notNull: false },
                { name: 'metadata', notNull: true },
                { name: 'actor_id', notNull: false },
                { name: 'occurred_at', notNull: true },
            ])
        )
        expect(checkNamesOf(acmeHttp01OrderAttempts)).toEqual(
            expect.arrayContaining([
                'acme_http01_order_attempts_organization_id_check',
                'acme_http01_order_attempts_attempt_number_check',
                'acme_http01_order_attempts_kind_check',
                'acme_http01_order_attempts_step_check',
                'acme_http01_order_attempts_order_status_check',
                'acme_http01_order_attempts_refusal_code_check',
                'acme_http01_order_attempts_refusal_dependency_check',
                'acme_http01_order_attempts_refusal_detail_check',
                'acme_http01_order_attempts_error_check',
                'acme_http01_order_attempts_metadata_check',
                'acme_http01_order_attempts_actor_id_check',
            ])
        )
        expect(indexNamesOf(acmeHttp01OrderAttempts)).toEqual(
            expect.arrayContaining([
                'acme_http01_order_attempts_order_occurred_idx',
                'acme_http01_order_attempts_org_occurred_idx',
            ])
        )
    })
})
