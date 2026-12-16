import { readFileSync } from 'node:fs'

import { getTableName } from 'drizzle-orm'
import { getTableConfig } from 'drizzle-orm/pg-core'
import { describe, expect, it } from 'vitest'

import { GLOBAL_MIGRATIONS_DIR, listGlobalMigrations } from '../../migrations'

import { runtimeUsageSamples } from './metering'

/** Whitespace-insensitive view, for assertions that span formatting. */
const flat = (sql: string): string => sql.replace(/\s+/g, ' ').trim()

const migration = listGlobalMigrations(GLOBAL_MIGRATIONS_DIR).find(
    (candidate) => candidate.name.endsWith('_0276_runtime_usage_samples')
)
if (migration === undefined) {
    throw new Error('migration 0276_runtime_usage_samples is missing')
}
const sql = readFileSync(migration.sqlPath, 'utf8')
const flattened = flat(sql)

const EXPECTED_COLUMNS = [
    'id',
    'sample_key',
    'organization_id',
    'project_id',
    'service_id',
    'deployment_id',
    'environment',
    'node_id',
    'bucket_start',
    'procedure',
    'requests',
    'mutations',
    'stream_opens',
    'rate_limit_refusals',
    'bytes_in',
    'bytes_out',
    'updated_at',
] as const

const EXPECTED_INDEXES = [
    'runtime_usage_samples_sample_key_uidx',
    'runtime_usage_samples_org_bucket_idx',
    'runtime_usage_samples_service_deployment_bucket_idx',
    'runtime_usage_samples_deployment_bucket_idx',
] as const

const EXPECTED_CHECKS = [
    'runtime_usage_samples_requests_check',
    'runtime_usage_samples_mutations_check',
    'runtime_usage_samples_stream_opens_check',
    'runtime_usage_samples_rate_limit_refusals_check',
    'runtime_usage_samples_bytes_in_check',
    'runtime_usage_samples_bytes_out_check',
] as const

const tableMatch =
    /CREATE TABLE IF NOT EXISTS "runtime_usage_samples" \(([\s\S]*?)\n\);/.exec(
        sql
    )
const tableBody = tableMatch?.[1] ?? ''
const sqlColumns = Array.from(
    tableBody.matchAll(/^\s*"([a-z0-9_]+)"/gm),
    (match) => match[1]
).sort()
const sqlIndexes = Array.from(
    sql.matchAll(/CREATE (?:UNIQUE )?INDEX IF NOT EXISTS "([a-z0-9_]+)"/g),
    (match) => match[1]
).sort()
const sqlChecks = Array.from(
    sql.matchAll(/CONSTRAINT "([a-z0-9_]+)"/g),
    (match) => match[1]
).sort()

describe('0276 runtime usage samples migration', () => {
    it('creates the table and columns idempotently with exact names', () => {
        expect(flattened).toContain(
            'CREATE TABLE IF NOT EXISTS "runtime_usage_samples"'
        )
        expect(sql.match(/CREATE TABLE/g)).toHaveLength(1)
        expect(sql.match(/CREATE TABLE IF NOT EXISTS/g)).toHaveLength(1)
        expect(sqlColumns).toEqual([...EXPECTED_COLUMNS].sort())
        expect(flattened).toContain('"id" bigserial PRIMARY KEY')
        expect(flattened).toContain('"procedure" text DEFAULT \'\' NOT NULL')
        expect(flattened).toContain(
            '"updated_at" timestamp with time zone DEFAULT now() NOT NULL'
        )
        expect(flattened).toContain('"bytes_in" bigint DEFAULT 0 NOT NULL')
        expect(flattened).toContain('"bytes_out" bigint DEFAULT 0 NOT NULL')
    })

    it('declares non-negative checks for every counter', () => {
        expect(sqlChecks).toEqual([...EXPECTED_CHECKS].sort())
        for (const column of [
            'requests',
            'mutations',
            'stream_opens',
            'rate_limit_refusals',
            'bytes_in',
            'bytes_out',
        ]) {
            expect(flattened).toContain(
                `CONSTRAINT "runtime_usage_samples_${column}_check" CHECK ("${column}" >= 0)`
            )
        }
        expect(sql).toContain('--> statement-breakpoint')
    })

    it('creates the unique sample key and read indexes idempotently', () => {
        expect(flattened).toContain(
            'CREATE UNIQUE INDEX IF NOT EXISTS "runtime_usage_samples_sample_key_uidx" ON "runtime_usage_samples" ("sample_key")'
        )
        expect(flattened).toContain(
            'CREATE INDEX IF NOT EXISTS "runtime_usage_samples_org_bucket_idx" ON "runtime_usage_samples" ("organization_id", "bucket_start" DESC)'
        )
        expect(flattened).toContain(
            'CREATE INDEX IF NOT EXISTS "runtime_usage_samples_service_deployment_bucket_idx" ON "runtime_usage_samples" ("service_id", "deployment_id", "bucket_start" DESC)'
        )
        expect(flattened).toContain(
            'CREATE INDEX IF NOT EXISTS "runtime_usage_samples_deployment_bucket_idx" ON "runtime_usage_samples" ("deployment_id", "bucket_start" DESC)'
        )
        expect(sqlIndexes).toEqual([...EXPECTED_INDEXES].sort())
    })
})

describe('runtime usage samples Drizzle schema', () => {
    const config = getTableConfig(runtimeUsageSamples)

    it('matches the SQL table and column list exactly', () => {
        expect(getTableName(runtimeUsageSamples)).toBe('runtime_usage_samples')
        expect(config.columns.map((column) => column.name).sort()).toEqual(
            sqlColumns
        )
        expect(config.columns.map((column) => column.name).sort()).toEqual(
            [...EXPECTED_COLUMNS].sort()
        )
        expect(runtimeUsageSamples.sampleKey.name).toBe('sample_key')
        expect(runtimeUsageSamples.organizationId.name).toBe('organization_id')
        expect(runtimeUsageSamples.projectId.name).toBe('project_id')
        expect(runtimeUsageSamples.serviceId.name).toBe('service_id')
        expect(runtimeUsageSamples.deploymentId.name).toBe('deployment_id')
        expect(runtimeUsageSamples.environment.name).toBe('environment')
        expect(runtimeUsageSamples.nodeId.name).toBe('node_id')
        expect(runtimeUsageSamples.bucketStart.name).toBe('bucket_start')
        expect(runtimeUsageSamples.procedure.name).toBe('procedure')
        expect(runtimeUsageSamples.streamOpens.name).toBe('stream_opens')
        expect(runtimeUsageSamples.rateLimitRefusals.name).toBe(
            'rate_limit_refusals'
        )
        expect(runtimeUsageSamples.bytesIn.name).toBe('bytes_in')
        expect(runtimeUsageSamples.bytesOut.name).toBe('bytes_out')
        expect(runtimeUsageSamples.updatedAt.name).toBe('updated_at')
        expect(runtimeUsageSamples.bytesIn.notNull).toBe(true)
        expect(runtimeUsageSamples.bytesOut.notNull).toBe(true)
    })

    it('declares the same unique, read indexes and checks', () => {
        expect(config.indexes.map((index) => index.config.name).sort()).toEqual(
            sqlIndexes
        )
        expect(config.indexes.map((index) => index.config.name).sort()).toEqual(
            [...EXPECTED_INDEXES].sort()
        )
        const unique = config.indexes.find(
            (index) =>
                index.config.name === 'runtime_usage_samples_sample_key_uidx'
        )
        expect(unique?.config.unique).toBe(true)
        expect(config.checks.map((check) => check.name).sort()).toEqual(
            sqlChecks
        )
        expect(config.checks.map((check) => check.name).sort()).toEqual(
            [...EXPECTED_CHECKS].sort()
        )
    })
})
