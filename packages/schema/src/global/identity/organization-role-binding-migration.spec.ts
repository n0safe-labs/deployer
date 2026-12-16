import { readFileSync } from 'node:fs'

import { getTableConfig } from 'drizzle-orm/pg-core'
import { describe, expect, it } from 'vitest'

import { GLOBAL_MIGRATIONS_DIR, listGlobalMigrations } from '../../migrations'

import { organizationRoleBinding } from './organization'

const migrations = listGlobalMigrations(GLOBAL_MIGRATIONS_DIR)
const migration = migrations.find((candidate) =>
    candidate.name.endsWith('_0293_organization_role_binding_hardening')
)
const sql =
    migration === undefined ? '' : readFileSync(migration.sqlPath, 'utf8')
const flat = sql.replace(/\s+/g, ' ').trim()

describe('0293 organization role binding hardening migration', () => {
    it('ships in the migration chain after 0119', () => {
        expect(migration).toBeDefined()
        const hardeningIndex = migrations.findIndex((candidate) =>
            candidate.name.endsWith('_0293_organization_role_binding_hardening')
        )
        const baseIndex = migrations.findIndex((candidate) =>
            candidate.name.endsWith('_0119_organization')
        )
        expect(baseIndex).toBeGreaterThanOrEqual(0)
        expect(hardeningIndex).toBeGreaterThan(baseIndex)
    })

    it('adds a partial unique index catching duplicate org-wide bindings with NULL scope_id', () => {
        expect(sql).toContain(
            'CREATE UNIQUE INDEX IF NOT EXISTS "organization_role_binding_org_wide_uidx"'
        )
        expect(flat).toContain(
            'ON "organization_role_binding" ( "organization_id", "subject_type", "subject_id", "role", "scope_type" ) WHERE "scope_id" IS NULL'
        )
    })

    it('enforces scope coherence idempotently', () => {
        expect(sql).toContain(
            'DROP CONSTRAINT IF EXISTS "organization_role_binding_scope_coherence_check"'
        )
        expect(sql).toContain(
            'ADD CONSTRAINT "organization_role_binding_scope_coherence_check"'
        )
        expect(flat).toContain(
            '("scope_type" = \'organization\' AND "scope_id" IS NULL) OR ("scope_type" <> \'organization\' AND "scope_id" IS NOT NULL)'
        )
    })

    it('adds subject lookup and scope lookup indexes', () => {
        expect(sql).toContain(
            'CREATE INDEX IF NOT EXISTS "organization_role_binding_subject_idx"'
        )
        expect(flat).toContain(
            'ON "organization_role_binding" ( "organization_id", "subject_type", "subject_id" )'
        )
        expect(sql).toContain(
            'CREATE INDEX IF NOT EXISTS "organization_role_binding_scope_idx"'
        )
        expect(flat).toContain(
            'ON "organization_role_binding" ( "organization_id", "scope_type", "scope_id" )'
        )
    })

    it('separates statements with drizzle breakpoints', () => {
        expect(sql).toContain('--> statement-breakpoint')
    })
})

describe('organizationRoleBinding Drizzle indexes', () => {
    const config = getTableConfig(organizationRoleBinding)
    const columnsOf = (index: { config: { columns: unknown[] } }) =>
        index.config.columns.map((column) => (column as { name?: string }).name)

    it('declares the partial org-wide unique index and the lookup indexes', () => {
        const orgWide = config.indexes.find(
            (index) =>
                index.config.name === 'organization_role_binding_org_wide_uidx'
        )
        expect(orgWide).toBeDefined()
        expect(orgWide?.config.unique).toBe(true)
        expect(columnsOf(orgWide!)).toEqual([
            'organization_id',
            'subject_type',
            'subject_id',
            'role',
            'scope_type',
        ])

        const subject = config.indexes.find(
            (index) =>
                index.config.name === 'organization_role_binding_subject_idx'
        )
        expect(subject?.config.unique).toBe(false)
        expect(columnsOf(subject!)).toEqual([
            'organization_id',
            'subject_type',
            'subject_id',
        ])

        const scope = config.indexes.find(
            (index) =>
                index.config.name === 'organization_role_binding_scope_idx'
        )
        expect(scope?.config.unique).toBe(false)
        expect(columnsOf(scope!)).toEqual([
            'organization_id',
            'scope_type',
            'scope_id',
        ])
    })
})
