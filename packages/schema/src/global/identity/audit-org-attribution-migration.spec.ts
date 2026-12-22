import { readFileSync } from 'node:fs'

import { getTableConfig } from 'drizzle-orm/pg-core'
import { describe, expect, it } from 'vitest'

import { GLOBAL_MIGRATIONS_DIR, listGlobalMigrations } from '../../migrations'
import { platformAuditEvents } from '../platform/platform-audit'

import { authAuditEvents } from './audit'

const migrations = listGlobalMigrations(GLOBAL_MIGRATIONS_DIR)
const migration = migrations.find((candidate) =>
    candidate.name.endsWith('_0384_audit_org_attribution')
)
const rawSql =
    migration === undefined ? '' : readFileSync(migration.sqlPath, 'utf8')
const flat = rawSql.replace(/\s+/g, ' ').trim()

const columnsOf = (table: Parameters<typeof getTableConfig>[0]) =>
    getTableConfig(table).columns.map((column) => ({
        name: column.name,
        notNull: column.notNull,
    }))

const indexNamesOf = (table: Parameters<typeof getTableConfig>[0]) =>
    getTableConfig(table).indexes.map((entry) => entry.config.name)

describe('0384 audit org attribution migration', () => {
    it('ships in the global chain at the exact 0384 slot', () => {
        expect(migration?.name).toBe(
            '20261216022500_0384_audit_org_attribution'
        )
        const names = migrations.map((entry) => entry.name)
        expect(new Set(names).size).toBe(names.length)
        expect(names).toEqual(
            [...names].sort((left, right) => left.localeCompare(right))
        )
        expect(names.filter((name) => name.includes('_0384_'))).toEqual([
            '20261216022500_0384_audit_org_attribution',
        ])
        expect(rawSql).toContain('--> statement-breakpoint')
        expect(rawSql).toContain('ALTER TABLE IF EXISTS')
        expect(rawSql).toContain('ADD COLUMN IF NOT EXISTS')
        expect(rawSql).toContain('CREATE INDEX IF NOT EXISTS')
    })

    it('adds nullable organization_id columns and org indexes to both trails', () => {
        expect(flat).toContain(
            'ALTER TABLE IF EXISTS "auth_audit_events" ADD COLUMN IF NOT EXISTS "organization_id" text'
        )
        expect(flat).toContain(
            'ALTER TABLE IF EXISTS "platform_audit_events" ADD COLUMN IF NOT EXISTS "organization_id" text'
        )
        expect(flat).toContain(
            '"auth_audit_events_organization_id_idx" ON "auth_audit_events" ("organization_id", "id")'
        )
        expect(flat).toContain(
            '"auth_audit_events_organization_created_idx" ON "auth_audit_events" ("organization_id", "created_at")'
        )
        expect(flat).toContain(
            '"platform_audit_events_organization_id_idx" ON "platform_audit_events" ("organization_id", "id")'
        )
        expect(flat).toContain(
            '"platform_audit_events_organization_occurred_idx" ON "platform_audit_events" ("organization_id", "occurred_at")'
        )
    })

    it('mirrors the columns and indexes in Drizzle', () => {
        expect(getTableConfig(authAuditEvents).name).toBe('auth_audit_events')
        expect(columnsOf(authAuditEvents)).toEqual(
            expect.arrayContaining([
                { name: 'organization_id', notNull: false },
            ])
        )
        expect(indexNamesOf(authAuditEvents)).toEqual(
            expect.arrayContaining([
                'auth_audit_events_organization_id_idx',
                'auth_audit_events_organization_created_idx',
            ])
        )

        expect(getTableConfig(platformAuditEvents).name).toBe(
            'platform_audit_events'
        )
        expect(columnsOf(platformAuditEvents)).toEqual(
            expect.arrayContaining([
                { name: 'organization_id', notNull: false },
            ])
        )
        expect(indexNamesOf(platformAuditEvents)).toEqual(
            expect.arrayContaining([
                'platform_audit_events_organization_id_idx',
                'platform_audit_events_organization_occurred_idx',
            ])
        )
    })
})
