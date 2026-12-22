import { readFileSync } from 'node:fs'

import { getTableConfig } from 'drizzle-orm/pg-core'
import { describe, expect, it } from 'vitest'

import { GLOBAL_MIGRATIONS_DIR, listGlobalMigrations } from '../../migrations'

import {
    runtimeAppScheduleRuns,
    runtimeAppSchedules,
} from './runtime-app-schedules'

const FOLDER_0324 = '20261216012500_0324_runtime_app_schedule_dispatch'
const flat = (sql: string): string => sql.replace(/\s+/g, ' ').trim()

const migrations = listGlobalMigrations(GLOBAL_MIGRATIONS_DIR)
const migration = migrations.find((entry) => entry.name === FOLDER_0324)
if (migration === undefined) {
    throw new Error(`migration ${FOLDER_0324} is missing`)
}
const sql = readFileSync(migration.sqlPath, 'utf8')
const flattened = flat(sql)

function columnsAddedTo(table: string): string[] {
    const pattern = new RegExp(
        `ALTER TABLE "${table}"\\s+ADD COLUMN IF NOT EXISTS "([a-z0-9_]+)"`,
        'g'
    )
    return Array.from(sql.matchAll(pattern), (match) => match[1] ?? '')
}

function checksAddedTo(table: string): string[] {
    const pattern = new RegExp(
        `ALTER TABLE "${table}"\\s+ADD CONSTRAINT "([a-z0-9_]+)"`,
        'g'
    )
    return Array.from(sql.matchAll(pattern), (match) => match[1] ?? '')
}

function indexNames(): string[] {
    return Array.from(
        sql.matchAll(/CREATE (?:UNIQUE )?INDEX IF NOT EXISTS "([a-z0-9_]+)"/g),
        (match) => match[1] ?? ''
    )
}

const scheduleColumns = [
    'dispatch_lease_owner',
    'dispatch_lease_expires_at',
    'external_cluster_id',
    'external_namespace',
    'external_datacenter',
    'external_job_name',
]
const runColumns = [
    'external_provider',
    'external_cluster_id',
    'external_namespace',
    'external_name',
    'external_uid',
    'external_status',
    'spec_hash',
    'refusal_code',
    'dependency',
    'manual_path',
]
const scheduleChecks = [
    'runtime_app_schedules_dispatch_lease_owner_check',
    'runtime_app_schedules_dispatch_lease_pair_check',
    'runtime_app_schedules_external_target_check',
]
const runChecks = [
    'runtime_app_schedule_runs_external_provider_check',
    'runtime_app_schedule_runs_external_status_check',
    'runtime_app_schedule_runs_spec_hash_check',
]
const addedIndexes = [
    'runtime_app_schedules_claim_idx',
    'runtime_app_schedule_runs_schedule_slot_uidx',
    'runtime_app_schedule_runs_external_name_uidx',
    'runtime_app_schedule_runs_external_status_idx',
]

describe('0324 runtime-app schedule dispatch migration', () => {
    it('exists in slot 0324 and is idempotent', () => {
        expect(migration.name).toBe(FOLDER_0324)
        expect(migration.name).toMatch(/^[0-9]{14}_0324_/)

        const addColumns = sql.match(/ADD COLUMN/g) ?? []
        const conditionalAddColumns =
            sql.match(/ADD COLUMN IF NOT EXISTS/g) ?? []
        expect(addColumns.length).toBeGreaterThan(0)
        expect(conditionalAddColumns).toHaveLength(addColumns.length)

        const addConstraints = sql.match(/ADD CONSTRAINT/g) ?? []
        const dropConstraints = sql.match(/DROP CONSTRAINT IF EXISTS/g) ?? []
        expect(addConstraints.length).toBeGreaterThan(0)
        expect(dropConstraints.length).toBe(addConstraints.length)

        const indexWrites = sql.match(/CREATE (?:UNIQUE )?INDEX/g) ?? []
        const conditionalIndexWrites =
            sql.match(/CREATE (?:UNIQUE )?INDEX IF NOT EXISTS/g) ?? []
        expect(indexWrites.length).toBeGreaterThan(0)
        expect(conditionalIndexWrites).toHaveLength(indexWrites.length)
        expect(sql).toContain('--> statement-breakpoint')
    })

    it('adds schedule lease and external target columns, checks and claim index', () => {
        expect(columnsAddedTo('runtime_app_schedules').sort()).toEqual(
            [...scheduleColumns].sort()
        )
        expect(checksAddedTo('runtime_app_schedules').sort()).toEqual(
            [...scheduleChecks].sort()
        )
        expect(flattened).toContain(
            'CONSTRAINT "runtime_app_schedules_dispatch_lease_owner_check" CHECK ("dispatch_lease_owner" IS NULL OR char_length("dispatch_lease_owner") BETWEEN 1 AND 128)'
        )
        expect(flattened).toContain(
            'CONSTRAINT "runtime_app_schedules_dispatch_lease_pair_check" CHECK (("dispatch_lease_owner" IS NULL) = ("dispatch_lease_expires_at" IS NULL))'
        )
        expect(flattened).toContain(
            'CONSTRAINT "runtime_app_schedules_external_target_check" CHECK (char_length("external_cluster_id") <= 128 AND char_length("external_namespace") <= 128 AND char_length("external_datacenter") <= 128 AND char_length("external_job_name") <= 128)'
        )
        expect(flattened).toContain(
            'ADD COLUMN IF NOT EXISTS "external_cluster_id" text DEFAULT \'\' NOT NULL'
        )
        expect(flattened).toContain(
            'ADD COLUMN IF NOT EXISTS "external_namespace" text DEFAULT \'\' NOT NULL'
        )
        expect(flattened).toContain(
            'CREATE INDEX IF NOT EXISTS "runtime_app_schedules_claim_idx" ON "runtime_app_schedules" ("enabled", "next_run_at", "dispatch_lease_expires_at") WHERE "enabled" = true'
        )
    })

    it('adds schedule run external/refusal columns, checks and indexes', () => {
        expect(columnsAddedTo('runtime_app_schedule_runs').sort()).toEqual(
            [...runColumns].sort()
        )
        expect(checksAddedTo('runtime_app_schedule_runs').sort()).toEqual(
            [...runChecks].sort()
        )
        expect(flattened).toContain(
            'CONSTRAINT "runtime_app_schedule_runs_external_provider_check" CHECK ("external_provider" IS NULL OR "external_provider" IN (\'kubernetes\', \'nomad\'))'
        )
        expect(flattened).toContain(
            "CONSTRAINT \"runtime_app_schedule_runs_external_status_check\" CHECK (\"external_status\" IS NULL OR \"external_status\" IN ('pending', 'provisioned', 'active', 'suspended', 'failed', 'deleted', 'unknown'))"
        )
        expect(flattened).toContain(
            'CONSTRAINT "runtime_app_schedule_runs_spec_hash_check" CHECK ("spec_hash" IS NULL OR "spec_hash" ~ \'^[0-9a-f]{64}$\')'
        )
        expect(flattened).toContain(
            'CREATE UNIQUE INDEX IF NOT EXISTS "runtime_app_schedule_runs_schedule_slot_uidx" ON "runtime_app_schedule_runs" ("schedule_id", "scheduled_for") WHERE "scheduled_for" IS NOT NULL'
        )
        expect(flattened).toContain(
            'CREATE UNIQUE INDEX IF NOT EXISTS "runtime_app_schedule_runs_external_name_uidx" ON "runtime_app_schedule_runs" ("external_provider", "external_cluster_id", "external_namespace", "external_name") WHERE "external_name" IS NOT NULL'
        )
        expect(flattened).toContain(
            'CREATE INDEX IF NOT EXISTS "runtime_app_schedule_runs_external_status_idx" ON "runtime_app_schedule_runs" ("external_provider", "external_status", "updated_at")'
        )
        expect(indexNames().sort()).toEqual([...addedIndexes].sort())
    })

    it('matches the Drizzle schemas and stores no secrets', () => {
        const scheduleConfig = getTableConfig(runtimeAppSchedules)
        const runConfig = getTableConfig(runtimeAppScheduleRuns)
        const scheduleDrizzleColumns = new Set(
            scheduleConfig.columns.map((column) => column.name)
        )
        const runDrizzleColumns = new Set(
            runConfig.columns.map((column) => column.name)
        )
        for (const column of scheduleColumns) {
            expect(scheduleDrizzleColumns.has(column)).toBe(true)
        }
        for (const column of runColumns) {
            expect(runDrizzleColumns.has(column)).toBe(true)
        }
        expect(scheduleConfig.checks.map((check) => check.name).sort()).toEqual(
            expect.arrayContaining([...scheduleChecks].sort())
        )
        expect(runConfig.checks.map((check) => check.name).sort()).toEqual(
            expect.arrayContaining([...runChecks].sort())
        )
        const scheduleIndexes = scheduleConfig.indexes.map(
            (index) => index.config.name
        )
        const runIndexes = runConfig.indexes.map((index) => index.config.name)
        const allIndexes = [...scheduleIndexes, ...runIndexes]
        for (const index of addedIndexes) {
            expect(allIndexes).toContain(index)
        }
        const forbidden = new Set([
            'secret_access_key',
            'session_token',
            'password',
            'value',
            'token',
        ])
        for (const column of [...scheduleColumns, ...runColumns]) {
            expect(forbidden.has(column)).toBe(false)
        }
    })
})
