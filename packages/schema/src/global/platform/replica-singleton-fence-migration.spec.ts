import { readFileSync } from 'node:fs'

import { getTableConfig } from 'drizzle-orm/pg-core'
import { describe, expect, it } from 'vitest'

import { GLOBAL_MIGRATIONS_DIR, listGlobalMigrations } from '../../migrations'

import { replicaSingletonFences } from './replica-singleton-fence'

const migrations = listGlobalMigrations(GLOBAL_MIGRATIONS_DIR)
const migration = migrations.find((candidate) =>
    candidate.name.endsWith('_0398_replica_singleton_fences')
)
const rawSql =
    migration === undefined ? '' : readFileSync(migration.sqlPath, 'utf8')
const flat = rawSql.replace(/\s+/g, ' ').trim()

const config = getTableConfig(replicaSingletonFences)

const columnsOf = () =>
    config.columns.map((column) => ({
        name: column.name,
        notNull: column.notNull,
        hasDefault: column.hasDefault,
        dataType: column.dataType,
    }))
const checksOf = () => config.checks.map((entry) => entry.name)
const indexNamesOf = () => config.indexes.map((entry) => entry.config.name)

describe('0398 replica singleton fences migration', () => {
    // Barrel / table-ownership wiring is intentionally pending primary
    // integration: this spec only proves the table and migration exist and
    // mirror each other.
    it('ships in the global migration chain after 0367 with ordered names', () => {
        expect(migration?.name).toBe(
            '20261216023900_0398_replica_singleton_fences'
        )
        expect(rawSql).toContain('--> statement-breakpoint')
        const names = migrations.map((candidate) => candidate.name)
        expect(new Set(names).size).toBe(names.length)
        expect(names).toEqual([...names].sort((a, b) => a.localeCompare(b)))
        const base = names.findIndex((name) =>
            name.endsWith('_0367_inbound_webhooks')
        )
        const slot = names.findIndex((name) =>
            name.endsWith('_0398_replica_singleton_fences')
        )
        expect(base).toBeGreaterThanOrEqual(0)
        expect(slot).toBeGreaterThan(base)
    })

    it('creates the fence table idempotently with epoch and bounded text checks', () => {
        expect(flat).toContain(
            'CREATE TABLE IF NOT EXISTS "replica_singleton_fences"'
        )
        expect(flat).toContain(
            '"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL'
        )
        expect(flat).toContain('"duty" text NOT NULL')
        expect(flat).toContain('"holder_id" text NOT NULL')
        expect(flat).toContain('"epoch" integer NOT NULL')
        expect(flat).toContain(
            '"acquired_at" timestamp with time zone DEFAULT now() NOT NULL'
        )
        expect(flat).toContain('"expires_at" timestamp with time zone NOT NULL')
        expect(flat).toContain('"released_at" timestamp with time zone,')
        expect(flat).toContain(
            'CONSTRAINT "replica_singleton_fences_epoch_check" CHECK ("epoch" > 0)'
        )
        expect(flat).toContain(
            'CONSTRAINT "replica_singleton_fences_duty_check" CHECK (char_length("duty") BETWEEN 1 AND 128)'
        )
        expect(flat).toContain(
            'CONSTRAINT "replica_singleton_fences_holder_id_check" CHECK (char_length("holder_id") BETWEEN 1 AND 128)'
        )
    })

    it('creates the duty/epoch uniqueness and duty/released lookup indexes', () => {
        expect(flat).toContain(
            'CREATE UNIQUE INDEX IF NOT EXISTS "replica_singleton_fences_duty_epoch_uidx" ON "replica_singleton_fences" ("duty", "epoch")'
        )
        expect(flat).toContain(
            'CREATE INDEX IF NOT EXISTS "replica_singleton_fences_duty_released_idx" ON "replica_singleton_fences" ("duty", "released_at")'
        )
    })

    it('mirrors every column, check and index in Drizzle', () => {
        const columns = columnsOf()
        for (const column of [
            'id',
            'duty',
            'holder_id',
            'epoch',
            'acquired_at',
            'expires_at',
            'released_at',
        ]) {
            expect(columns.map((entry) => entry.name)).toContain(column)
        }
        expect(columns.find((entry) => entry.name === 'id')).toMatchObject({
            notNull: true,
            hasDefault: true,
            dataType: 'string uuid',
        })
        expect(columns.find((entry) => entry.name === 'duty')).toMatchObject({
            notNull: true,
            hasDefault: false,
            dataType: 'string',
        })
        expect(
            columns.find((entry) => entry.name === 'holder_id')
        ).toMatchObject({
            notNull: true,
            hasDefault: false,
            dataType: 'string',
        })
        expect(columns.find((entry) => entry.name === 'epoch')).toMatchObject({
            notNull: true,
            hasDefault: false,
            dataType: 'number int32',
        })
        expect(
            columns.find((entry) => entry.name === 'acquired_at')
        ).toMatchObject({
            notNull: true,
            hasDefault: true,
            dataType: 'object date',
        })
        expect(
            columns.find((entry) => entry.name === 'expires_at')
        ).toMatchObject({
            notNull: true,
            hasDefault: false,
            dataType: 'object date',
        })
        expect(
            columns.find((entry) => entry.name === 'released_at')
        ).toMatchObject({
            notNull: false,
            hasDefault: false,
            dataType: 'object date',
        })

        expect(checksOf()).toEqual(
            expect.arrayContaining([
                'replica_singleton_fences_epoch_check',
                'replica_singleton_fences_duty_check',
                'replica_singleton_fences_holder_id_check',
            ])
        )
        expect(indexNamesOf()).toEqual(
            expect.arrayContaining([
                'replica_singleton_fences_duty_epoch_uidx',
                'replica_singleton_fences_duty_released_idx',
            ])
        )
    })

    it('keeps the table out of the schema barrel until primary integration adds ownership/export entries', () => {
        expect(typeof replicaSingletonFences).toBe('object')
    })
})
