import { readFileSync } from 'node:fs'

import { getTableConfig } from 'drizzle-orm/pg-core'
import { describe, expect, it } from 'vitest'

import { GLOBAL_MIGRATIONS_DIR, listGlobalMigrations } from '../../migrations'

import { accessRequests } from './approval'

const migrations = listGlobalMigrations(GLOBAL_MIGRATIONS_DIR)
const migration = migrations.find((candidate) =>
    candidate.name.endsWith('_0346_approval_action_binding')
)
const sql =
    migration === undefined ? '' : readFileSync(migration.sqlPath, 'utf8')
const flat = sql.replace(/\s+/g, ' ').trim()

describe('0346 action-bound approval migration', () => {
    it('ships in the migration chain after 0345', () => {
        expect(migration).toBeDefined()
        const indexOf = (name: string) =>
            migrations.findIndex((candidate) => candidate.name.endsWith(name))
        expect(indexOf('_0346_approval_action_binding')).toBeGreaterThan(
            indexOf('_0345_service_accounts')
        )
    })

    it('adds nullable action binding columns idempotently', () => {
        expect(flat).toContain(
            'ALTER TABLE "access_requests" ADD COLUMN IF NOT EXISTS "action_type" text'
        )
        expect(flat).toContain(
            'ALTER TABLE "access_requests" ADD COLUMN IF NOT EXISTS "action_id" text'
        )
        expect(flat).toContain(
            'ALTER TABLE "access_requests" ADD COLUMN IF NOT EXISTS "resource_hash" text'
        )
        expect(flat).not.toContain('"action_type" text NOT NULL')
        expect(flat).not.toContain('"action_id" text NOT NULL')
        expect(flat).not.toContain('"resource_hash" text NOT NULL')
    })

    it('separates statements with drizzle breakpoints', () => {
        expect(sql.match(/--> statement-breakpoint/g)?.length).toBe(3)
    })

    it('mirrors the nullable columns in the accessRequests Drizzle table', () => {
        const config = getTableConfig(accessRequests)
        const columns = config.columns.map((column) => ({
            name: column.name,
            notNull: column.notNull,
            hasDefault: column.hasDefault,
        }))
        expect(columns).toContainEqual({
            name: 'action_type',
            notNull: false,
            hasDefault: false,
        })
        expect(columns).toContainEqual({
            name: 'action_id',
            notNull: false,
            hasDefault: false,
        })
        expect(columns).toContainEqual({
            name: 'resource_hash',
            notNull: false,
            hasDefault: false,
        })
        // Existing binding columns are unchanged.
        expect(columns).toContainEqual({
            name: 'action_hash',
            notNull: true,
            hasDefault: false,
        })
        expect(columns).toContainEqual({
            name: 'requester_id',
            notNull: true,
            hasDefault: false,
        })
    })
})
