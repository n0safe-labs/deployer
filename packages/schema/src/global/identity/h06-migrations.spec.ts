import { readFileSync } from 'node:fs'

import { getTableConfig } from 'drizzle-orm/pg-core'
import { describe, expect, it } from 'vitest'

import { GLOBAL_MIGRATIONS_DIR, listGlobalMigrations } from '../../migrations'

import { apikey } from './auth'
import { authMfaPolicy } from './mfa-policy'
import {
    serviceAccountMemberships,
    serviceAccountTokens,
    serviceAccounts,
} from './service-account'

const migrations = listGlobalMigrations(GLOBAL_MIGRATIONS_DIR)

const sqlOf = (name: string) => {
    const migration = migrations.find((candidate) =>
        candidate.name.endsWith(name)
    )
    const raw =
        migration === undefined ? '' : readFileSync(migration.sqlPath, 'utf8')
    return { migration, raw, flat: raw.replace(/\s+/g, ' ').trim() }
}

const apiKeySql = sqlOf('_0343_api_key_ip_allowlist')
const mfaSql = sqlOf('_0344_org_mfa_policy')
const serviceSql = sqlOf('_0345_service_accounts')

const columnsOf = (table: Parameters<typeof getTableConfig>[0]) =>
    getTableConfig(table).columns.map((column) => ({
        name: column.name,
        notNull: column.notNull,
        hasDefault: column.hasDefault,
    }))

const indexesOf = (table: Parameters<typeof getTableConfig>[0]) =>
    getTableConfig(table).indexes.map((index) => ({
        name: index.config.name,
        unique: index.config.unique,
        columns: index.config.columns.map(
            (column) => (column as { name?: string }).name
        ),
    }))

const checksOf = (table: Parameters<typeof getTableConfig>[0]) =>
    getTableConfig(table).checks.map((entry) => entry.name)

describe('H06 migrations', () => {
    it('ships all three migrations in global order after 0317', () => {
        for (const candidate of [apiKeySql, mfaSql, serviceSql]) {
            expect(candidate.migration).toBeDefined()
            expect(candidate.raw).toContain('--> statement-breakpoint')
        }
        const names = migrations.map((candidate) => candidate.name)
        expect(new Set(names).size).toBe(names.length)
        expect(names).toEqual([...names].sort((a, b) => a.localeCompare(b)))
        const indexOf = (name: string) =>
            names.findIndex((candidate) => candidate.endsWith(name))
        const base = indexOf('_0317_schedule_placement_runbook_handlers')
        const apiKey = indexOf('_0343_api_key_ip_allowlist')
        const mfa = indexOf('_0344_org_mfa_policy')
        const service = indexOf('_0345_service_accounts')
        expect(base).toBeGreaterThanOrEqual(0)
        expect(apiKey).toBeGreaterThan(base)
        expect(mfa).toBeGreaterThan(apiKey)
        expect(service).toBeGreaterThan(mfa)
    })
})

describe('0343 API-key CIDR allowlist migration', () => {
    it('adds jsonb ip_allowlist with empty array default', () => {
        expect(apiKeySql.flat).toContain(
            `ALTER TABLE "apikey" ADD COLUMN IF NOT EXISTS "ip_allowlist" jsonb DEFAULT '[]'::jsonb NOT NULL`
        )
    })

    it('mirrors ipAllowlist on the apikey Drizzle table', () => {
        const column = getTableConfig(apikey).columns.find(
            (entry) => entry.name === 'ip_allowlist'
        )
        expect(column).toBeDefined()
        expect(column?.notNull).toBe(true)
        expect(column?.hasDefault).toBe(true)
        expect(columnsOf(apikey)).toContainEqual({
            name: 'ip_allowlist',
            notNull: true,
            hasDefault: true,
        })
    })
})

describe('0344 organization-scoped MFA policy migration', () => {
    it('adds nullable organization_id with a guarded FK', () => {
        expect(mfaSql.flat).toContain(
            'ALTER TABLE "auth_mfa_policy" ADD COLUMN IF NOT EXISTS "organization_id" text'
        )
        expect(mfaSql.raw).toContain(
            'DROP CONSTRAINT IF EXISTS "auth_mfa_policy_organization_id_fkey"'
        )
        expect(mfaSql.flat).toContain(
            '"auth_mfa_policy_organization_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "organization"("id") ON DELETE CASCADE ON UPDATE NO ACTION'
        )
    })

    it('adds the organization index and partial unique index', () => {
        expect(mfaSql.flat).toContain(
            'CREATE INDEX IF NOT EXISTS "auth_mfa_policy_organization_id_idx" ON "auth_mfa_policy" ("organization_id")'
        )
        expect(mfaSql.flat).toContain(
            'CREATE UNIQUE INDEX IF NOT EXISTS "auth_mfa_policy_organization_uidx" ON "auth_mfa_policy" ("organization_id") WHERE "organization_id" IS NOT NULL'
        )
    })

    it('enforces platform/org scope coherence idempotently', () => {
        expect(mfaSql.raw).toContain(
            'DROP CONSTRAINT IF EXISTS "auth_mfa_policy_scope_coherence_check"'
        )
        expect(mfaSql.flat).toContain(
            'ADD CONSTRAINT "auth_mfa_policy_scope_coherence_check"'
        )
        expect(mfaSql.flat).toContain(
            `("organization_id" IS NULL AND "id" = 'platform') OR ("organization_id" IS NOT NULL AND "id" LIKE 'org:%')`
        )
    })

    it('mirrors organizationId and indexes in the Drizzle table', () => {
        expect(columnsOf(authMfaPolicy)).toContainEqual({
            name: 'organization_id',
            notNull: false,
            hasDefault: false,
        })
        const indexes = indexesOf(authMfaPolicy)
        expect(indexes).toContainEqual({
            name: 'auth_mfa_policy_organization_id_idx',
            unique: false,
            columns: ['organization_id'],
        })
        expect(indexes).toContainEqual({
            name: 'auth_mfa_policy_organization_uidx',
            unique: true,
            columns: ['organization_id'],
        })
    })
})

describe('0345 service accounts migration', () => {
    it('creates the three tables with expected columns and checks', () => {
        for (const table of [
            'service_accounts',
            'service_account_tokens',
            'service_account_memberships',
        ]) {
            expect(serviceSql.flat).toContain(
                `CREATE TABLE IF NOT EXISTS "${table}"`
            )
        }
        expect(serviceSql.flat).toContain(
            `"organization_id" text NOT NULL, "name" text NOT NULL, "description" text, "role" text NOT NULL, "status" text NOT NULL DEFAULT 'active'`
        )
        expect(serviceSql.flat).toContain(
            `"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL, "service_account_id" uuid NOT NULL, "name" text, "token_prefix" text NOT NULL, "token_hash" text NOT NULL, "role" text NOT NULL, "expires_at" timestamp NOT NULL, "rotated_from_id" uuid, "revoked_at" timestamp, "last_used_at" timestamp, "created_by" text, "created_at" timestamp DEFAULT now() NOT NULL`
        )
        expect(serviceSql.flat).toContain(
            `"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL, "service_account_id" uuid NOT NULL, "scope_type" text NOT NULL, "scope_id" text NOT NULL, "role" text NOT NULL, "created_at" timestamp DEFAULT now() NOT NULL`
        )
        expect(serviceSql.flat).toContain(
            `CONSTRAINT "service_accounts_status_check" CHECK ("status" IN ('active', 'revoked'))`
        )
        expect(serviceSql.flat).toContain(
            `CONSTRAINT "service_account_memberships_scope_type_check" CHECK ("scope_type" IN ('project', 'group', 'environment'))`
        )
    })

    it('adds guarded organization and service-account FKs', () => {
        const fks = [
            '"service_accounts_organization_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "organization"("id") ON DELETE CASCADE ON UPDATE NO ACTION',
            '"service_account_tokens_service_account_id_fkey" FOREIGN KEY ("service_account_id") REFERENCES "service_accounts"("id") ON DELETE CASCADE ON UPDATE NO ACTION',
            '"service_account_memberships_service_account_id_fkey" FOREIGN KEY ("service_account_id") REFERENCES "service_accounts"("id") ON DELETE CASCADE ON UPDATE NO ACTION',
        ]
        for (const fk of fks) {
            expect(serviceSql.flat).toContain(fk)
        }
        expect(serviceSql.raw).toContain(
            'DROP CONSTRAINT IF EXISTS "service_accounts_organization_id_fkey"'
        )
        expect(serviceSql.raw).toContain(
            'DROP CONSTRAINT IF EXISTS "service_account_tokens_service_account_id_fkey"'
        )
        expect(serviceSql.raw).toContain(
            'DROP CONSTRAINT IF EXISTS "service_account_memberships_service_account_id_fkey"'
        )
    })

    it('adds unique and lookup indexes including partial live indexes', () => {
        expect(serviceSql.flat).toContain(
            'CREATE INDEX IF NOT EXISTS "service_accounts_organization_id_idx" ON "service_accounts" ("organization_id")'
        )
        expect(serviceSql.flat).toContain(
            'CREATE UNIQUE INDEX IF NOT EXISTS "service_accounts_org_name_live_uidx" ON "service_accounts" ("organization_id", "name") WHERE "revoked_at" IS NULL'
        )
        expect(serviceSql.flat).toContain(
            'CREATE UNIQUE INDEX IF NOT EXISTS "service_account_tokens_hash_uidx" ON "service_account_tokens" ("token_hash")'
        )
        expect(serviceSql.flat).toContain(
            'CREATE INDEX IF NOT EXISTS "service_account_tokens_service_account_id_idx" ON "service_account_tokens" ("service_account_id")'
        )
        expect(serviceSql.flat).toContain(
            'CREATE INDEX IF NOT EXISTS "service_account_tokens_active_idx" ON "service_account_tokens" ("service_account_id") WHERE "revoked_at" IS NULL'
        )
        expect(serviceSql.flat).toContain(
            'CREATE UNIQUE INDEX IF NOT EXISTS "service_account_memberships_scope_uidx" ON "service_account_memberships" ("service_account_id", "scope_type", "scope_id")'
        )
    })

    it('mirrors the tables, columns, indexes and checks in Drizzle', () => {
        expect(getTableConfig(serviceAccounts).name).toBe('service_accounts')
        expect(getTableConfig(serviceAccountTokens).name).toBe(
            'service_account_tokens'
        )
        expect(getTableConfig(serviceAccountMemberships).name).toBe(
            'service_account_memberships'
        )

        expect(columnsOf(serviceAccounts)).toEqual([
            { name: 'id', notNull: true, hasDefault: true },
            { name: 'organization_id', notNull: true, hasDefault: false },
            { name: 'name', notNull: true, hasDefault: false },
            { name: 'description', notNull: false, hasDefault: false },
            { name: 'role', notNull: true, hasDefault: false },
            { name: 'status', notNull: true, hasDefault: true },
            { name: 'created_by', notNull: false, hasDefault: false },
            { name: 'expires_at', notNull: false, hasDefault: false },
            { name: 'revoked_at', notNull: false, hasDefault: false },
            { name: 'created_at', notNull: true, hasDefault: true },
            { name: 'updated_at', notNull: true, hasDefault: true },
        ])
        expect(columnsOf(serviceAccountTokens)).toEqual([
            { name: 'id', notNull: true, hasDefault: true },
            { name: 'service_account_id', notNull: true, hasDefault: false },
            { name: 'name', notNull: false, hasDefault: false },
            { name: 'token_prefix', notNull: true, hasDefault: false },
            { name: 'token_hash', notNull: true, hasDefault: false },
            { name: 'role', notNull: true, hasDefault: false },
            { name: 'expires_at', notNull: true, hasDefault: false },
            { name: 'rotated_from_id', notNull: false, hasDefault: false },
            { name: 'revoked_at', notNull: false, hasDefault: false },
            { name: 'last_used_at', notNull: false, hasDefault: false },
            { name: 'created_by', notNull: false, hasDefault: false },
            { name: 'created_at', notNull: true, hasDefault: true },
        ])
        expect(columnsOf(serviceAccountMemberships)).toEqual([
            { name: 'id', notNull: true, hasDefault: true },
            { name: 'service_account_id', notNull: true, hasDefault: false },
            { name: 'scope_type', notNull: true, hasDefault: false },
            { name: 'scope_id', notNull: true, hasDefault: false },
            { name: 'role', notNull: true, hasDefault: false },
            { name: 'created_at', notNull: true, hasDefault: true },
        ])

        expect(indexesOf(serviceAccounts)).toEqual([
            {
                name: 'service_accounts_organization_id_idx',
                unique: false,
                columns: ['organization_id'],
            },
            {
                name: 'service_accounts_org_name_live_uidx',
                unique: true,
                columns: ['organization_id', 'name'],
            },
        ])
        expect(indexesOf(serviceAccountTokens)).toEqual([
            {
                name: 'service_account_tokens_hash_uidx',
                unique: true,
                columns: ['token_hash'],
            },
            {
                name: 'service_account_tokens_service_account_id_idx',
                unique: false,
                columns: ['service_account_id'],
            },
            {
                name: 'service_account_tokens_active_idx',
                unique: false,
                columns: ['service_account_id'],
            },
        ])
        expect(indexesOf(serviceAccountMemberships)).toEqual([
            {
                name: 'service_account_memberships_scope_uidx',
                unique: true,
                columns: ['service_account_id', 'scope_type', 'scope_id'],
            },
        ])

        expect(checksOf(serviceAccounts)).toEqual([
            'service_accounts_status_check',
        ])
        expect(checksOf(serviceAccountTokens)).toEqual([])
        expect(checksOf(serviceAccountMemberships)).toEqual([
            'service_account_memberships_scope_type_check',
        ])
    })
})
