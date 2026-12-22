import { readFileSync } from 'node:fs'

import { getTableConfig } from 'drizzle-orm/pg-core'
import { describe, expect, it } from 'vitest'

import { GLOBAL_MIGRATIONS_DIR, listGlobalMigrations } from '../../migrations'

import { storageBucketUsageSamples, storageBuckets } from './storage-bucket'
import {
    storageBucketMeasureRuns,
    storageBucketMeasureState,
} from './storage-bucket-measure'

const migrations = listGlobalMigrations(GLOBAL_MIGRATIONS_DIR)
const migration = migrations.find((candidate) =>
    candidate.name.endsWith('_0355_object_storage_browser_measure')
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

describe('0355 object-storage measure run/lease migration', () => {
    it('ships in the global migration chain', () => {
        expect(migration?.name).toBe(
            '20261216015600_0355_object_storage_browser_measure'
        )
        expect(rawSql).toContain('--> statement-breakpoint')
        expect(rawSql).toContain('CREATE TABLE IF NOT EXISTS')
        expect(rawSql).toContain('CREATE INDEX IF NOT EXISTS')
    })

    it('creates the run ledger and singleton lease with constraints', () => {
        for (const table of [
            '"storage_bucket_measure_runs"',
            '"storage_bucket_measure_state"',
        ]) {
            expect(flat).toContain(`CREATE TABLE IF NOT EXISTS ${table}`)
        }
        expect(flat).toContain(
            `"storage_bucket_measure_runs_trigger_check" CHECK ("trigger" IN ('manual', 'scheduled'))`
        )
        expect(flat).toContain(
            `"storage_bucket_measure_runs_status_check" CHECK ("status" IN ('running', 'succeeded', 'partial', 'failed'))`
        )
        expect(flat).toContain(
            `"storage_bucket_measure_runs_measured_check" CHECK ("measured" >= 0)`
        )
        expect(flat).toContain(
            `"storage_bucket_measure_runs_failed_array_check" CHECK (jsonb_typeof("failed") = 'array')`
        )
        expect(flat).toContain(
            `"storage_bucket_measure_runs_outcome_check" CHECK (( ("status" = 'running' AND "finished_at" IS NULL) OR ("status" IN ('succeeded', 'partial', 'failed') AND "finished_at" IS NOT NULL) ))`
        )
        expect(flat).toContain(
            `"storage_bucket_measure_state_singleton_check" CHECK ("id" = 'global')`
        )
        expect(flat).toContain(
            `"storage_bucket_measure_state_lease_check" CHECK (("lease_owner" IS NULL) = ("lease_expires_at" IS NULL))`
        )
        expect(flat).toContain(
            `CREATE INDEX IF NOT EXISTS "storage_bucket_measure_runs_started_idx" ON "storage_bucket_measure_runs" ("started_at" DESC)`
        )
        expect(flat).toContain(
            `CREATE INDEX IF NOT EXISTS "storage_bucket_measure_runs_status_started_idx" ON "storage_bucket_measure_runs" ("status", "started_at" DESC)`
        )
        expect(flat).toContain(
            `ALTER TABLE "storage_buckets" ADD COLUMN IF NOT EXISTS "last_measure_truncated" boolean DEFAULT false NOT NULL`
        )
        expect(flat).toContain(
            `ALTER TABLE "storage_bucket_usage_samples" ADD COLUMN IF NOT EXISTS "truncated" boolean DEFAULT false NOT NULL`
        )
    })

    it('mirrors the Drizzle tables, checks and indexes', () => {
        expect(columnsOf(storageBuckets)).toContainEqual({
            name: 'last_measure_truncated',
            notNull: true,
        })
        expect(columnsOf(storageBucketUsageSamples)).toContainEqual({
            name: 'truncated',
            notNull: true,
        })
        expect(columnsOf(storageBucketMeasureRuns)).toContainEqual({
            name: 'status',
            notNull: true,
        })
        expect(columnsOf(storageBucketMeasureRuns)).toContainEqual({
            name: 'finished_at',
            notNull: false,
        })
        expect(columnsOf(storageBucketMeasureRuns)).toContainEqual({
            name: 'failed',
            notNull: true,
        })
        expect(columnsOf(storageBucketMeasureState)).toContainEqual({
            name: 'lease_owner',
            notNull: false,
        })
        expect(columnsOf(storageBucketMeasureState)).toContainEqual({
            name: 'lease_expires_at',
            notNull: false,
        })
        expect(checkNamesOf(storageBucketMeasureRuns)).toEqual(
            expect.arrayContaining([
                'storage_bucket_measure_runs_trigger_check',
                'storage_bucket_measure_runs_status_check',
                'storage_bucket_measure_runs_measured_check',
                'storage_bucket_measure_runs_failed_array_check',
                'storage_bucket_measure_runs_outcome_check',
            ])
        )
        expect(checkNamesOf(storageBucketMeasureState)).toEqual(
            expect.arrayContaining([
                'storage_bucket_measure_state_singleton_check',
                'storage_bucket_measure_state_lease_check',
            ])
        )
        expect(indexNamesOf(storageBucketMeasureRuns)).toEqual(
            expect.arrayContaining([
                'storage_bucket_measure_runs_started_idx',
                'storage_bucket_measure_runs_status_started_idx',
            ])
        )
    })
})
