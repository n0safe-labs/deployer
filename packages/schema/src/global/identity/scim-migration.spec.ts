import { readFileSync } from 'node:fs'

import { getTableConfig } from 'drizzle-orm/pg-core'
import { describe, expect, it } from 'vitest'

import { GLOBAL_MIGRATIONS_DIR, listGlobalMigrations } from '../../migrations'

import { scimGroups, scimTokens, scimUsers } from './scim'

const migration = listGlobalMigrations(GLOBAL_MIGRATIONS_DIR).find(
    (candidate) => candidate.name.endsWith('_0295_scim_tenant_grants')
)

const rawSql =
    migration === undefined ? '' : readFileSync(migration.sqlPath, 'utf8')
const flat = rawSql.replace(/\s+/g, ' ').trim()

const columnsOf = (table: Parameters<typeof getTableConfig>[0]) =>
    getTableConfig(table).columns.map((column) => ({
        name: column.name,
        notNull: column.notNull,
    }))

const indexesOf = (table: Parameters<typeof getTableConfig>[0]) =>
    getTableConfig(table).indexes.map((index) => ({
        name: index.config.name,
        unique: index.config.unique,
        columns: index.config.columns.map(
            (column) => (column as { name?: string }).name
        ),
    }))

describe('0295 SCIM tenant grants migration', () => {
    it('ships the migration in global migration order', () => {
        expect(migration).toBeDefined()
        const names = listGlobalMigrations(GLOBAL_MIGRATIONS_DIR).map(
            (candidate) => candidate.name
        )
        expect(new Set(names).size).toBe(names.length)
        expect(names).toEqual([...names].sort((a, b) => a.localeCompare(b)))
    })

    it('adds nullable organization_id to tokens, users and groups with guarded FKs', () => {
        for (const table of ['scim_tokens', 'scim_users', 'scim_groups']) {
            expect(flat).toContain(
                `ALTER TABLE "${table}" ADD COLUMN IF NOT EXISTS "organization_id" text`
            )
            expect(flat).toContain(
                `"${table}_organization_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "organization"("id") ON DELETE CASCADE ON UPDATE NO ACTION`
            )
        }
    })

    it('replaces global external_id uniqueness with per-tenant and legacy partial indexes', () => {
        expect(flat).toContain(
            'DROP INDEX IF EXISTS "scim_users_external_id_idx"'
        )
        expect(flat).toContain(
            'DROP INDEX IF EXISTS "scim_groups_external_id_idx"'
        )
        for (const prefix of ['scim_users', 'scim_groups']) {
            expect(flat).toContain(
                `CREATE UNIQUE INDEX IF NOT EXISTS "${prefix}_org_external_id_uidx" ON "${prefix}" ("organization_id", "external_id") WHERE "organization_id" IS NOT NULL AND "external_id" IS NOT NULL`
            )
            expect(flat).toContain(
                `CREATE UNIQUE INDEX IF NOT EXISTS "${prefix}_legacy_external_id_uidx" ON "${prefix}" ("external_id") WHERE "organization_id" IS NULL AND "external_id" IS NOT NULL`
            )
        }
    })

    it('adds tenant list indexes and uses statement breakpoints', () => {
        expect(flat).toContain(
            'CREATE INDEX IF NOT EXISTS "scim_tokens_organization_id_idx" ON "scim_tokens" ("organization_id")'
        )
        expect(flat).toContain(
            'CREATE INDEX IF NOT EXISTS "scim_users_organization_id_idx" ON "scim_users" ("organization_id")'
        )
        expect(flat).toContain(
            'CREATE INDEX IF NOT EXISTS "scim_users_org_user_name_idx" ON "scim_users" ("organization_id", "user_name")'
        )
        expect(flat).toContain(
            'CREATE INDEX IF NOT EXISTS "scim_groups_organization_id_idx" ON "scim_groups" ("organization_id")'
        )
        expect(flat).toContain(
            'CREATE INDEX IF NOT EXISTS "scim_groups_org_display_name_idx" ON "scim_groups" ("organization_id", "display_name")'
        )
        expect(rawSql).toContain('--> statement-breakpoint')
    })

    it('declares the matching nullable organizationId columns in Drizzle', () => {
        for (const table of [scimTokens, scimUsers, scimGroups]) {
            expect(columnsOf(table)).toContainEqual({
                name: 'organization_id',
                notNull: false,
            })
        }
    })

    it('declares the partial unique and tenant indexes in Drizzle', () => {
        const userIndexes = indexesOf(scimUsers)
        expect(userIndexes).toContainEqual({
            name: 'scim_users_user_id_idx',
            unique: true,
            columns: ['user_id'],
        })
        expect(userIndexes).toContainEqual({
            name: 'scim_users_org_external_id_uidx',
            unique: true,
            columns: ['organization_id', 'external_id'],
        })
        expect(userIndexes).toContainEqual({
            name: 'scim_users_legacy_external_id_uidx',
            unique: true,
            columns: ['external_id'],
        })
        expect(userIndexes).not.toContainEqual(
            expect.objectContaining({ name: 'scim_users_external_id_idx' })
        )
        expect(indexesOf(scimUsers)).toContainEqual({
            name: 'scim_users_org_user_name_idx',
            unique: false,
            columns: ['organization_id', 'user_name'],
        })

        const groupIndexes = indexesOf(scimGroups)
        expect(groupIndexes).toContainEqual({
            name: 'scim_groups_org_external_id_uidx',
            unique: true,
            columns: ['organization_id', 'external_id'],
        })
        expect(groupIndexes).toContainEqual({
            name: 'scim_groups_legacy_external_id_uidx',
            unique: true,
            columns: ['external_id'],
        })
        expect(groupIndexes).toContainEqual({
            name: 'scim_groups_org_display_name_idx',
            unique: false,
            columns: ['organization_id', 'display_name'],
        })
        expect(indexesOf(scimTokens)).toContainEqual({
            name: 'scim_tokens_organization_id_idx',
            unique: false,
            columns: ['organization_id'],
        })
    })
})
