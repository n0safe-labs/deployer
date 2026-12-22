import { readFileSync } from 'node:fs'

import { getTableConfig } from 'drizzle-orm/pg-core'
import { describe, expect, it } from 'vitest'

import { GLOBAL_MIGRATIONS_DIR, listGlobalMigrations } from '../../migrations'

import { configRepoConnections } from './config-repo-connection'

const migrations = listGlobalMigrations(GLOBAL_MIGRATIONS_DIR)
const name = '20261216014900_0348_config_repo_connections'
const migration = migrations.find((candidate) => candidate.name === name)
const raw =
    migration === undefined ? '' : readFileSync(migration.sqlPath, 'utf8')
const flat = raw.replace(/\s+/g, ' ').trim()

const config = getTableConfig(configRepoConnections)
const columns = config.columns.map((column) => ({
    name: column.name,
    notNull: column.notNull,
    hasDefault: column.hasDefault,
}))
const indexes = config.indexes.map((index) => ({
    name: index.config.name,
    unique: index.config.unique,
    columns: index.config.columns.map(
        (column) => (column as { name?: string }).name
    ),
}))
const checks = config.checks.map((entry) => entry.name)

describe('H07 0348 config repo connections migration', () => {
    it('ships as a committed migration after 0346 with unique ordered names', () => {
        expect(migration).toBeDefined()
        expect(raw).toContain('--> statement-breakpoint')
        const names = migrations.map((candidate) => candidate.name)
        expect(new Set(names).size).toBe(names.length)
        expect(names).toEqual([...names].sort((a, b) => a.localeCompare(b)))
        expect(
            names.findIndex((entry) =>
                entry.endsWith('_0346_approval_action_binding')
            )
        ).toBeLessThan(names.indexOf(name))
    })

    it('creates the tenant-scoped config_repo_connections table idempotently', () => {
        expect(flat).toContain(
            'CREATE TABLE IF NOT EXISTS "config_repo_connections"'
        )
        expect(flat).toContain(
            '"id" uuid PRIMARY KEY DEFAULT gen_random_uuid()'
        )
        expect(flat).toContain('"organization_id" text NOT NULL')
        expect(flat).toContain('"name" text NOT NULL')
        expect(flat).toContain('"provider" text NOT NULL')
        expect(flat).toContain('"remote_url" text NOT NULL')
        expect(flat).toContain(`"branch" text NOT NULL DEFAULT 'main'`)
        expect(flat).toContain('"access_token" text,')
        expect(flat).toContain('"is_active" boolean DEFAULT true NOT NULL')
        expect(flat).toContain('"created_by" text,')
        expect(flat).toContain(
            '"created_at" timestamp with time zone DEFAULT now() NOT NULL'
        )
        expect(flat).toContain(
            '"updated_at" timestamp with time zone DEFAULT now() NOT NULL'
        )
    })

    it('constrains provider, active/name uniqueness and tenant lookup', () => {
        expect(flat).toContain(
            `CONSTRAINT "config_repo_connections_provider_check" CHECK ("provider" IN ('github', 'gitlab', 'bitbucket', 'gitea', 'generic'))`
        )
        expect(flat).toContain(
            'CREATE UNIQUE INDEX IF NOT EXISTS "config_repo_connections_active_name_uidx" ON "config_repo_connections" ("organization_id", "name") WHERE "is_active" = true'
        )
        expect(flat).toContain(
            'CREATE INDEX IF NOT EXISTS "config_repo_connections_organization_active_idx" ON "config_repo_connections" ("organization_id", "is_active")'
        )
    })

    it('mirrors every column, index and check in the Drizzle table', () => {
        expect(columns).toEqual([
            { name: 'id', notNull: true, hasDefault: true },
            { name: 'organization_id', notNull: true, hasDefault: false },
            { name: 'name', notNull: true, hasDefault: false },
            { name: 'provider', notNull: true, hasDefault: false },
            { name: 'remote_url', notNull: true, hasDefault: false },
            { name: 'branch', notNull: true, hasDefault: true },
            { name: 'access_token', notNull: false, hasDefault: false },
            { name: 'is_active', notNull: true, hasDefault: true },
            { name: 'created_by', notNull: false, hasDefault: false },
            { name: 'created_at', notNull: true, hasDefault: true },
            { name: 'updated_at', notNull: true, hasDefault: true },
        ])
        expect(indexes).toContainEqual({
            name: 'config_repo_connections_organization_active_idx',
            unique: false,
            columns: ['organization_id', 'is_active'],
        })
        expect(indexes).toContainEqual({
            name: 'config_repo_connections_active_name_uidx',
            unique: true,
            columns: ['organization_id', 'name'],
        })
        expect(checks).toEqual(['config_repo_connections_provider_check'])
    })
})
