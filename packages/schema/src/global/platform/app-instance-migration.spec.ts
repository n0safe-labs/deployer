import { readFileSync } from 'node:fs'

import { getTableConfig } from 'drizzle-orm/pg-core'
import { describe, expect, it } from 'vitest'

import { GLOBAL_MIGRATIONS_DIR, listGlobalMigrations } from '../../migrations'

import { appInstances } from './app-instance'

const migrations = listGlobalMigrations(GLOBAL_MIGRATIONS_DIR)
const migration = migrations.find((candidate) =>
    candidate.name.endsWith('_0318_app_instance_token_lifecycle')
)
const sql =
    migration === undefined ? '' : readFileSync(migration.sqlPath, 'utf8')
const flat = sql.replace(/\s+/g, ' ').trim()

describe('0318 app instance token lifecycle migration', () => {
    it('ships at slot 0318 after 0317 in global order with unique names', () => {
        expect(migration?.name).toBe(
            '20261216011900_0318_app_instance_token_lifecycle'
        )
        expect(sql).toContain('--> statement-breakpoint')
        expect(sql).toContain('ADD COLUMN IF NOT EXISTS')
        expect(sql).toContain('DROP CONSTRAINT IF EXISTS')
        expect(sql).toContain('CREATE INDEX IF NOT EXISTS')
        const names = migrations.map((candidate) => candidate.name)
        expect(new Set(names).size).toBe(names.length)
        expect(names).toEqual(
            [...names].sort((left, right) => left.localeCompare(right))
        )
        const previous = names.findIndex((name) =>
            name.endsWith('_0317_schedule_placement_runbook_handlers')
        )
        const index = names.findIndex((name) =>
            name.endsWith('_0318_app_instance_token_lifecycle')
        )
        expect(previous).toBeGreaterThanOrEqual(0)
        expect(index).toBeGreaterThan(previous)
        expect(names.filter((name) => name.includes('_0318_'))).toEqual([
            '20261216011900_0318_app_instance_token_lifecycle',
        ])
    })

    it('adds lifecycle columns idempotently and backfills expiry before NOT NULL', () => {
        expect(flat).toContain(
            'ALTER TABLE "app_instances" ADD COLUMN IF NOT EXISTS "expires_at" timestamp with time zone'
        )
        expect(flat).toContain(
            'ADD COLUMN IF NOT EXISTS "revoked_at" timestamp with time zone'
        )
        expect(flat).toContain(
            'ADD COLUMN IF NOT EXISTS "token_generation" integer DEFAULT 1 NOT NULL'
        )
        expect(flat).toContain(
            `ADD COLUMN IF NOT EXISTS "claims" jsonb DEFAULT '{"kind":"app_instance","scopes":["app-instance:heartbeat"]}'::jsonb NOT NULL`
        )
        expect(flat).toContain(
            `UPDATE "app_instances" SET "expires_at" = COALESCE("expires_at", "created_at" + interval '30 days') WHERE "expires_at" IS NULL`
        )
        expect(flat).toContain(
            'ALTER TABLE "app_instances" ALTER COLUMN "expires_at" SET NOT NULL'
        )
        expect(
            flat.indexOf('ADD COLUMN IF NOT EXISTS "expires_at"')
        ).toBeLessThan(flat.indexOf('ALTER COLUMN "expires_at" SET NOT NULL'))
    })

    it('mirrors the Drizzle table columns, checks and indexes', () => {
        const config = getTableConfig(appInstances)
        expect(config.name).toBe('app_instances')
        expect(
            config.columns.map((column) => ({
                name: column.name,
                notNull: column.notNull,
            }))
        ).toEqual(
            expect.arrayContaining([
                { name: 'expires_at', notNull: true },
                { name: 'revoked_at', notNull: false },
                { name: 'token_generation', notNull: true },
                { name: 'claims', notNull: true },
            ])
        )
        expect(config.checks.map((entry) => entry.name).sort()).toEqual([
            'app_instances_claims_check',
            'app_instances_token_generation_check',
        ])
        expect(config.indexes.map((entry) => entry.config.name).sort()).toEqual(
            ['app_instances_expires_at_idx', 'app_instances_status_idx']
        )
        expect(flat).toContain(
            `CONSTRAINT "app_instances_token_generation_check" CHECK ("token_generation" >= 1)`
        )
        expect(flat).toContain(
            `CONSTRAINT "app_instances_claims_check" CHECK ( jsonb_typeof("claims") = 'object' AND "claims"->>'kind' = 'app_instance' AND jsonb_typeof("claims"->'scopes') = 'array' )`
        )
        expect(flat).toContain(
            `CREATE INDEX IF NOT EXISTS "app_instances_expires_at_idx" ON "app_instances" ("expires_at")`
        )
    })
})
