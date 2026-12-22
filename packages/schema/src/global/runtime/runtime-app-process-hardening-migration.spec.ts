import { readFileSync } from 'node:fs'

import { getTableName } from 'drizzle-orm'
import { getTableConfig } from 'drizzle-orm/pg-core'
import { describe, expect, it } from 'vitest'

import { GLOBAL_MIGRATIONS_DIR, listGlobalMigrations } from '../../migrations'

import { runtimeAppProcessHardeningPolicies } from './runtime-app-process-hardening'

const flat = (sql: string): string => sql.replace(/\s+/g, ' ').trim()

const migrations = listGlobalMigrations(GLOBAL_MIGRATIONS_DIR)
const FOLDER = '20261216012600_0325_runtime_app_process_hardening'

function migrationSql(suffix: string): string {
    const migration = migrations.find((candidate) =>
        candidate.name.endsWith(suffix)
    )
    if (migration === undefined) {
        throw new Error(`migration ${suffix} is missing`)
    }
    return readFileSync(migration.sqlPath, 'utf8')
}

type ParsedTable = {
    readonly columns: string[]
    readonly checks: string[]
}

function parseTable(sql: string, tableName: string): ParsedTable {
    const match = new RegExp(
        `CREATE TABLE IF NOT EXISTS "${tableName}" \\(([\\s\\S]*?)\\n\\);`
    ).exec(sql)
    if (match === null) {
        throw new Error(`CREATE TABLE for ${tableName} is missing`)
    }
    const body = match[1] ?? ''
    return {
        columns: Array.from(
            body.matchAll(/^\s*"([a-z0-9_]+)"/gm),
            (columnMatch) => columnMatch[1] ?? ''
        ).sort(),
        checks: Array.from(
            body.matchAll(/CONSTRAINT "([a-z0-9_]+)"/g),
            (checkMatch) => checkMatch[1] ?? ''
        ).sort(),
    }
}

function parseIndexes(sql: string) {
    return Array.from(
        sql.matchAll(
            /CREATE (UNIQUE )?INDEX IF NOT EXISTS "([a-z0-9_]+)"\s+ON "([a-z0-9_]+)"\s*\(([\s\S]*?)\)(?=\s*(?:WHERE|;))/g
        ),
        (match) => ({
            unique: match[1] !== undefined,
            name: match[2] ?? '',
            table: match[3] ?? '',
        })
    )
}

describe('0325 runtime app process hardening migration', () => {
    const tableName = 'runtime_app_process_hardening_policies'
    const sql = migrationSql('_0325_runtime_app_process_hardening')
    const flattened = flat(sql)
    const table = parseTable(sql, tableName)
    const indexes = parseIndexes(sql)

    it('is slotted at 0325 between 0319 and 0343 and idempotent', () => {
        const names = migrations.map((migration) => migration.name)
        expect(names).toContain(FOLDER)
        const sorted = [...names].sort()
        expect(sorted.indexOf(FOLDER)).toBeGreaterThan(
            sorted.findIndex((name) => name.includes('_0319_'))
        )
        expect(sorted.indexOf(FOLDER)).toBeLessThan(
            sorted.findIndex((name) => name.includes('_0343_'))
        )
        const tableWrites = sql.match(/CREATE TABLE/g) ?? []
        const tableWritesConditional =
            sql.match(/CREATE TABLE IF NOT EXISTS/g) ?? []
        expect(tableWrites.length).toBeGreaterThan(0)
        expect(tableWritesConditional).toHaveLength(tableWrites.length)
        const indexWrites = sql.match(/CREATE (?:UNIQUE )?INDEX/g) ?? []
        const indexWritesConditional =
            sql.match(/CREATE (?:UNIQUE )?INDEX IF NOT EXISTS/g) ?? []
        expect(indexWrites.length).toBeGreaterThan(0)
        expect(indexWritesConditional).toHaveLength(indexWrites.length)
        expect(sql).toContain('--> statement-breakpoint')
    })

    it('creates exact columns, checks and indexes', () => {
        expect(flattened).toContain(
            'CREATE TABLE IF NOT EXISTS "runtime_app_process_hardening_policies"'
        )
        expect(table.columns).toEqual(
            [
                'id',
                'organization_id',
                'project_id',
                'environment_id',
                'service_id',
                'deployment_id',
                'workload_id',
                'run_as_uid',
                'run_as_gid',
                'privileged',
                'capabilities_drop',
                'capabilities_add',
                'readonly_rootfs',
                'no_new_privileges',
                'seccomp_profile',
                'revision',
                'created_at',
                'updated_at',
            ].sort()
        )
        expect(table.checks).toEqual(
            [
                'runtime_app_process_hardening_policies_ids_check',
                'runtime_app_process_hardening_policies_non_privileged_check',
                'runtime_app_process_hardening_policies_capabilities_drop_check',
                'runtime_app_process_hardening_policies_capabilities_add_check',
                'runtime_app_process_hardening_policies_readonly_rootfs_check',
                'runtime_app_process_hardening_policies_no_new_privileges_check',
                'runtime_app_process_hardening_policies_seccomp_profile_check',
                'runtime_app_process_hardening_policies_revision_check',
            ].sort()
        )
        expect(flattened).toContain(
            'CONSTRAINT "runtime_app_process_hardening_policies_ids_check" CHECK ("run_as_uid" > 0 AND "run_as_gid" > 0)'
        )
        expect(flattened).toContain(
            'CONSTRAINT "runtime_app_process_hardening_policies_non_privileged_check" CHECK ("privileged" = false)'
        )
        expect(flattened).toContain(
            'CONSTRAINT "runtime_app_process_hardening_policies_capabilities_drop_check" CHECK (jsonb_typeof("capabilities_drop") = \'array\' AND jsonb_array_length("capabilities_drop") > 0 AND "capabilities_drop" @> \'["ALL"]\'::jsonb)'
        )
        expect(flattened).toContain(
            'CONSTRAINT "runtime_app_process_hardening_policies_capabilities_add_check" CHECK (jsonb_typeof("capabilities_add") = \'array\' AND jsonb_array_length("capabilities_add") = 0)'
        )
        expect(flattened).toContain(
            'CONSTRAINT "runtime_app_process_hardening_policies_readonly_rootfs_check" CHECK ("readonly_rootfs" = true)'
        )
        expect(flattened).toContain(
            'CONSTRAINT "runtime_app_process_hardening_policies_no_new_privileges_check" CHECK ("no_new_privileges" = true)'
        )
        expect(flattened).toContain(
            'CONSTRAINT "runtime_app_process_hardening_policies_seccomp_profile_check" CHECK ("seccomp_profile" IN (\'RuntimeDefault\'))'
        )
        expect(flattened).toContain(
            'CONSTRAINT "runtime_app_process_hardening_policies_revision_check" CHECK ("revision" >= 1)'
        )
        expect(
            indexes
                .filter((index) => index.table === tableName)
                .map((index) => `${index.unique ? 'unique ' : ''}${index.name}`)
                .sort()
        ).toEqual(
            [
                'unique runtime_app_process_hardening_policies_workload_uidx',
                'runtime_app_process_hardening_policies_scope_idx',
            ].sort()
        )
        expect(flattened).toContain(
            'CREATE UNIQUE INDEX IF NOT EXISTS "runtime_app_process_hardening_policies_workload_uidx" ON "runtime_app_process_hardening_policies" ("organization_id", "service_id", "deployment_id", "workload_id")'
        )
        expect(flattened).toContain(
            'CREATE INDEX IF NOT EXISTS "runtime_app_process_hardening_policies_scope_idx" ON "runtime_app_process_hardening_policies" ("organization_id", "service_id", "deployment_id")'
        )
    })

    it('has no secret columns and matches the Drizzle schema', () => {
        const forbidden = new Set([
            'secret_access_key',
            'session_token',
            'password',
            'value',
        ])
        for (const column of table.columns) {
            expect(forbidden.has(column)).toBe(false)
        }
        const config = getTableConfig(runtimeAppProcessHardeningPolicies)
        expect(getTableName(runtimeAppProcessHardeningPolicies)).toBe(tableName)
        expect(config.columns.map((column) => column.name).sort()).toEqual(
            table.columns
        )
        expect(
            config.checks.map((constraint) => constraint.name).sort()
        ).toEqual(table.checks)
        expect(config.indexes.map((index) => index.config.name).sort()).toEqual(
            indexes
                .filter((index) => index.table === tableName)
                .map((index) => index.name)
                .sort()
        )
    })
})
