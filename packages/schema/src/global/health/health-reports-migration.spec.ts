import { readFileSync } from 'node:fs'

import { getTableName } from 'drizzle-orm'
import { getTableConfig } from 'drizzle-orm/pg-core'
import { describe, expect, it } from 'vitest'

import { GLOBAL_MIGRATIONS_DIR, listGlobalMigrations } from '../../migrations'

import { runtimeHealthReports } from './health'

/** Whitespace-insensitive view, for assertions that span formatting. */
const flat = (sql: string): string => sql.replace(/\s+/g, ' ').trim()

const migration = listGlobalMigrations(GLOBAL_MIGRATIONS_DIR).find(
    (candidate) => candidate.name.endsWith('_0277_runtime_health_reports')
)
if (migration === undefined) {
    throw new Error('migration 0277_runtime_health_reports is missing')
}
const sql = readFileSync(migration.sqlPath, 'utf8')
const flattened = flat(sql)

const EXPECTED_COLUMNS = [
    'id',
    'organization_id',
    'project_id',
    'service_id',
    'deployment_id',
    'environment_id',
    'environment',
    'node_id',
    'runner',
    'liveness',
    'readiness',
    'previous_readiness',
    'transition',
    'components',
    'dependencies',
    'details',
    'reported_at',
    'received_at',
] as const

const EXPECTED_INDEXES = [
    'runtime_health_reports_org_service_received_idx',
    'runtime_health_reports_deployment_received_idx',
    'runtime_health_reports_service_env_received_idx',
    'runtime_health_reports_service_received_id_idx',
] as const

const EXPECTED_CHECKS = [
    'runtime_health_reports_liveness_check',
    'runtime_health_reports_readiness_check',
    'runtime_health_reports_previous_readiness_check',
    'runtime_health_reports_transition_check',
    'runtime_health_reports_components_array_check',
    'runtime_health_reports_dependencies_array_check',
] as const

const tableMatch =
    /CREATE TABLE IF NOT EXISTS "runtime_health_reports" \(([\s\S]*?)\n\);/.exec(
        sql
    )
const tableBody = tableMatch?.[1] ?? ''
const columnListBody = tableBody.slice(0, tableBody.indexOf('CONSTRAINT'))
const sqlColumns = Array.from(
    columnListBody.matchAll(/^\s*"([a-z0-9_]+)"/gm),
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

describe('0277 runtime health reports migration', () => {
    it('creates the table and columns idempotently with exact names', () => {
        expect(flattened).toContain(
            'CREATE TABLE IF NOT EXISTS "runtime_health_reports"'
        )
        expect(sql.match(/CREATE TABLE/g)).toHaveLength(1)
        expect(sql.match(/CREATE TABLE IF NOT EXISTS/g)).toHaveLength(1)
        expect(sqlColumns).toEqual([...EXPECTED_COLUMNS].sort())
        expect(flattened).toContain(
            '"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL'
        )
        expect(flattened).toContain(
            '"components" jsonb DEFAULT \'[]\'::jsonb NOT NULL'
        )
        expect(flattened).toContain(
            '"dependencies" jsonb DEFAULT \'[]\'::jsonb NOT NULL'
        )
        expect(flattened).toContain(
            '"transition" text DEFAULT \'first\' NOT NULL'
        )
        expect(flattened).toContain(
            '"received_at" timestamp with time zone DEFAULT now() NOT NULL'
        )
    })

    it('constrains liveness, readiness, transition and jsonb arrays', () => {
        expect(sqlChecks).toEqual([...EXPECTED_CHECKS].sort())
        expect(flattened).toContain(
            "CHECK (\"liveness\" IN ('alive', 'dead', 'unknown'))"
        )
        expect(flattened).toContain(
            "CHECK (\"readiness\" IN ('ready', 'degraded', 'not_ready', 'unknown'))"
        )
        expect(flattened).toContain(
            "\"previous_readiness\" IS NULL OR \"previous_readiness\" IN ('ready', 'degraded', 'not_ready', 'unknown')"
        )
        expect(flattened).toContain(
            "CHECK (\"transition\" IN ('first', 'changed', 'unchanged'))"
        )
        expect(flattened).toContain(
            'CHECK (jsonb_typeof("components") = \'array\')'
        )
        expect(flattened).toContain(
            'CHECK (jsonb_typeof("dependencies") = \'array\')'
        )
        expect(sql).toContain('--> statement-breakpoint')
    })

    it('creates the health history indexes idempotently', () => {
        expect(flattened).toContain(
            'CREATE INDEX IF NOT EXISTS "runtime_health_reports_org_service_received_idx" ON "runtime_health_reports" ("organization_id", "service_id", "received_at" DESC)'
        )
        expect(flattened).toContain(
            'CREATE INDEX IF NOT EXISTS "runtime_health_reports_deployment_received_idx" ON "runtime_health_reports" ("deployment_id", "received_at" DESC)'
        )
        expect(flattened).toContain(
            'CREATE INDEX IF NOT EXISTS "runtime_health_reports_service_env_received_idx" ON "runtime_health_reports" ("service_id", "environment_id", "received_at" DESC)'
        )
        expect(flattened).toContain(
            'CREATE INDEX IF NOT EXISTS "runtime_health_reports_service_received_id_idx" ON "runtime_health_reports" ("service_id", "received_at" DESC, "id" DESC)'
        )
        expect(sqlIndexes).toEqual([...EXPECTED_INDEXES].sort())
    })
})

describe('runtime health reports Drizzle schema', () => {
    const config = getTableConfig(runtimeHealthReports)

    it('matches the SQL table and column list exactly', () => {
        expect(getTableName(runtimeHealthReports)).toBe(
            'runtime_health_reports'
        )
        expect(config.columns.map((column) => column.name).sort()).toEqual(
            sqlColumns
        )
        expect(config.columns.map((column) => column.name).sort()).toEqual(
            [...EXPECTED_COLUMNS].sort()
        )
        expect(runtimeHealthReports.organizationId.name).toBe('organization_id')
        expect(runtimeHealthReports.projectId.name).toBe('project_id')
        expect(runtimeHealthReports.serviceId.name).toBe('service_id')
        expect(runtimeHealthReports.deploymentId.name).toBe('deployment_id')
        expect(runtimeHealthReports.environmentId.name).toBe('environment_id')
        expect(runtimeHealthReports.environment.name).toBe('environment')
        expect(runtimeHealthReports.nodeId.name).toBe('node_id')
        expect(runtimeHealthReports.runner.name).toBe('runner')
        expect(runtimeHealthReports.liveness.name).toBe('liveness')
        expect(runtimeHealthReports.readiness.name).toBe('readiness')
        expect(runtimeHealthReports.previousReadiness.name).toBe(
            'previous_readiness'
        )
        expect(runtimeHealthReports.transition.name).toBe('transition')
        expect(runtimeHealthReports.components.name).toBe('components')
        expect(runtimeHealthReports.dependencies.name).toBe('dependencies')
        expect(runtimeHealthReports.details.name).toBe('details')
        expect(runtimeHealthReports.reportedAt.name).toBe('reported_at')
        expect(runtimeHealthReports.receivedAt.name).toBe('received_at')
        expect(runtimeHealthReports.transition.default).toBe('first')
    })

    it('declares the same indexes and checks', () => {
        expect(config.indexes.map((index) => index.config.name).sort()).toEqual(
            sqlIndexes
        )
        expect(config.indexes.map((index) => index.config.name).sort()).toEqual(
            [...EXPECTED_INDEXES].sort()
        )
        expect(config.checks.map((check) => check.name).sort()).toEqual(
            sqlChecks
        )
        expect(config.checks.map((check) => check.name).sort()).toEqual(
            [...EXPECTED_CHECKS].sort()
        )
    })
})
