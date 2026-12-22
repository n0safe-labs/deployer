import { readFileSync } from 'node:fs'

import { getTableName } from 'drizzle-orm'
import { getTableConfig } from 'drizzle-orm/pg-core'
import { describe, expect, it } from 'vitest'

import { GLOBAL_MIGRATIONS_DIR, listGlobalMigrations } from '../../migrations'

import { runtimeAppEvents } from './runtime-app-events'
import {
    runtimeAppTasks,
    runtimeJobAttempts,
    runtimeJobs,
} from './runtime-app-jobs'
import { runtimePortLeases } from './runtime-app-port-leases'
import {
    runtimeAppProcessPolicies,
    runtimeAppProcesses,
} from './runtime-app-processes'
import {
    runtimeAppScheduleRuns,
    runtimeAppSchedules,
} from './runtime-app-schedules'

/** Whitespace-insensitive view, for assertions that span formatting. */
const flat = (sql: string): string => sql.replace(/\s+/g, ' ').trim()

const migrations = listGlobalMigrations(GLOBAL_MIGRATIONS_DIR)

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

function parseTables(sql: string, tableNames: readonly string[]) {
    const tables = new Map<string, ParsedTable>()
    for (const tableName of tableNames) {
        const match = new RegExp(
            `CREATE TABLE IF NOT EXISTS "${tableName}" \\(([\\s\\S]*?)\\n\\);`
        ).exec(sql)
        if (match === null) {
            throw new Error(`CREATE TABLE for ${tableName} is missing`)
        }
        const body = match[1] ?? ''
        tables.set(tableName, {
            columns: Array.from(
                body.matchAll(/^\s*"([a-z0-9_]+)"/gm),
                (columnMatch) => columnMatch[1] ?? ''
            ).sort(),
            checks: Array.from(
                body.matchAll(/CONSTRAINT "([a-z0-9_]+)"/g),
                (checkMatch) => checkMatch[1] ?? ''
            ).sort(),
        })
    }
    return tables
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

function expectIdempotent(sql: string): void {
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
}

function expectNoSecretColumns(tables: Iterable<ParsedTable>): void {
    const forbidden = new Set([
        'secret_access_key',
        'session_token',
        'password',
        'value',
    ])
    for (const table of tables) {
        for (const column of table.columns) {
            expect(
                forbidden.has(column),
                `unexpected secret column ${column}`
            ).toBe(false)
        }
    }
}

function expectDrizzleMatchesSql(
    table: Parameters<typeof getTableConfig>[0],
    expectedTableName: string,
    parsedTables: Map<string, ParsedTable>,
    parsedIndexes: ReturnType<typeof parseIndexes>
): void {
    const sqlTable = parsedTables.get(expectedTableName)
    if (sqlTable === undefined) {
        throw new Error(`${expectedTableName} was not parsed from SQL`)
    }
    const config = getTableConfig(table)
    expect(getTableName(table)).toBe(expectedTableName)
    expect(config.columns.map((column) => column.name).sort()).toEqual(
        sqlTable.columns
    )
    expect(config.checks.map((constraint) => constraint.name).sort()).toEqual(
        sqlTable.checks
    )
    const sqlIndexNames = parsedIndexes
        .filter((index) => index.table === expectedTableName)
        .map((index) => index.name)
        .sort()
    expect(config.indexes.map((index) => index.config.name).sort()).toEqual(
        sqlIndexNames
    )
}

const FOLDER_0283 = '20261216004400_0283_runtime_app_processes'
const FOLDER_0284 = '20261216004500_0284_runtime_port_leases'
const FOLDER_0285 = '20261216004600_0285_runtime_jobs'
const FOLDER_0286 = '20261216004700_0286_runtime_app_schedules'
const FOLDER_0287 = '20261216004800_0287_runtime_app_events'

describe('G04 runtime-app migrations', () => {
    it('contains the exact 0283..0287 folders in slot sequence', () => {
        const names = migrations.map((migration) => migration.name)
        expect(names).toContain(FOLDER_0283)
        expect(names).toContain(FOLDER_0284)
        expect(names).toContain(FOLDER_0285)
        expect(names).toContain(FOLDER_0286)
        expect(names).toContain(FOLDER_0287)
        const g04 = names.filter((name) =>
            /_(0283|0284|0285|0286|0287)_/.test(name)
        )
        expect(g04).toEqual([
            FOLDER_0283,
            FOLDER_0284,
            FOLDER_0285,
            FOLDER_0286,
            FOLDER_0287,
        ])
        expect(g04.map((name) => /_(\d{4})_/.exec(name)?.[1] ?? '')).toEqual([
            '0283',
            '0284',
            '0285',
            '0286',
            '0287',
        ])
    })
})

describe('0283 runtime app processes migration', () => {
    const sql = migrationSql('_0283_runtime_app_processes')
    const flattened = flat(sql)
    const processTableName = 'runtime_app_processes'
    const policyTableName = 'runtime_app_process_policies'
    const parsedTables = parseTables(sql, [processTableName, policyTableName])
    const parsedIndexes = parseIndexes(sql)
    const processTable = parsedTables.get(processTableName)
    const policyTable = parsedTables.get(policyTableName)
    if (processTable === undefined || policyTable === undefined) {
        throw new Error('runtime app process tables missing')
    }

    it('creates both tables idempotently with exact columns and checks', () => {
        expectIdempotent(sql)
        expect(flattened).toContain(
            'CREATE TABLE IF NOT EXISTS "runtime_app_processes"'
        )
        expect(flattened).toContain(
            'CREATE TABLE IF NOT EXISTS "runtime_app_process_policies"'
        )
        expect(processTable.columns).toEqual(
            [
                'id',
                'organization_id',
                'project_id',
                'environment_id',
                'environment',
                'service_id',
                'deployment_id',
                'workload_id',
                'node_id',
                'name',
                'image',
                'image_digest',
                'command',
                'spec',
                'ownership_labels',
                'status',
                'container_id',
                'exit_code',
                'restart_count',
                'pids_limit',
                'memory_bytes',
                'nano_cpus',
                'disk_bytes',
                'log_config',
                'last_error',
                'stopped_at',
                'expires_at',
                'created_at',
                'updated_at',
            ].sort()
        )
        expect(processTable.checks).toEqual(
            [
                'runtime_app_processes_status_check',
                'runtime_app_processes_pids_limit_check',
                'runtime_app_processes_memory_bytes_check',
                'runtime_app_processes_nano_cpus_check',
                'runtime_app_processes_disk_bytes_check',
                'runtime_app_processes_name_check',
            ].sort()
        )
        expect(flattened).toContain(
            "CONSTRAINT \"runtime_app_processes_status_check\" CHECK (\"status\" IN ('starting', 'running', 'stopped', 'failed'))"
        )
        expect(flattened).toContain(
            'CONSTRAINT "runtime_app_processes_pids_limit_check" CHECK ("pids_limit" > 0)'
        )
        expect(flattened).toContain(
            'CONSTRAINT "runtime_app_processes_memory_bytes_check" CHECK ("memory_bytes" > 0)'
        )
        expect(flattened).toContain(
            'CONSTRAINT "runtime_app_processes_nano_cpus_check" CHECK ("nano_cpus" > 0)'
        )
        expect(flattened).toContain(
            'CONSTRAINT "runtime_app_processes_disk_bytes_check" CHECK ("disk_bytes" > 0)'
        )
        expect(flattened).toContain(
            'CONSTRAINT "runtime_app_processes_name_check" CHECK (char_length("name") BETWEEN 1 AND 128)'
        )

        expect(policyTable.columns).toEqual(
            [
                'id',
                'organization_id',
                'project_id',
                'environment_id',
                'service_id',
                'deployment_id',
                'workload_id',
                'max_children',
                'create_rate_limit_per_minute',
                'kill_switch',
                'exec_enabled',
                'exec_requires_approval',
                'task_command_allowlist',
                'max_cpu_nano',
                'max_memory_bytes',
                'created_at',
                'updated_at',
            ].sort()
        )
        expect(policyTable.checks).toEqual(
            [
                'runtime_app_process_policies_limits_check',
                'runtime_app_process_policies_capacity_check',
            ].sort()
        )
        expect(flattened).toContain(
            'CONSTRAINT "runtime_app_process_policies_limits_check" CHECK ("max_children" > 0 AND "create_rate_limit_per_minute" > 0)'
        )
        expect(flattened).toContain(
            'CONSTRAINT "runtime_app_process_policies_capacity_check" CHECK ("max_cpu_nano" > 0 AND "max_memory_bytes" > 0)'
        )
        expectNoSecretColumns([processTable, policyTable])
    })

    it('creates the unique and lookup indexes idempotently', () => {
        expect(parsedIndexes.map((index) => index.name).sort()).toEqual(
            [
                'runtime_app_processes_workload_name_uidx',
                'runtime_app_processes_scope_status_idx',
                'runtime_app_processes_status_expires_idx',
                'runtime_app_processes_container_idx',
                'runtime_app_process_policies_workload_uidx',
                'runtime_app_process_policies_scope_idx',
            ].sort()
        )
        expect(flattened).toContain(
            'CREATE UNIQUE INDEX IF NOT EXISTS "runtime_app_processes_workload_name_uidx" ON "runtime_app_processes" ("organization_id", "service_id", "deployment_id", "name")'
        )
        expect(flattened).toContain(
            'CREATE INDEX IF NOT EXISTS "runtime_app_processes_scope_status_idx" ON "runtime_app_processes" ("organization_id", "service_id", "deployment_id", "status")'
        )
        expect(flattened).toContain(
            'CREATE INDEX IF NOT EXISTS "runtime_app_processes_status_expires_idx" ON "runtime_app_processes" ("status", "expires_at")'
        )
        expect(flattened).toContain(
            'CREATE INDEX IF NOT EXISTS "runtime_app_processes_container_idx" ON "runtime_app_processes" ("container_id")'
        )
        expect(flattened).toContain(
            'CREATE UNIQUE INDEX IF NOT EXISTS "runtime_app_process_policies_workload_uidx" ON "runtime_app_process_policies" ("organization_id", "service_id", "deployment_id", "workload_id")'
        )
        expect(flattened).toContain(
            'CREATE INDEX IF NOT EXISTS "runtime_app_process_policies_scope_idx" ON "runtime_app_process_policies" ("organization_id", "service_id", "deployment_id")'
        )
    })

    it('matches the Drizzle schemas', () => {
        expectDrizzleMatchesSql(
            runtimeAppProcesses,
            processTableName,
            parsedTables,
            parsedIndexes
        )
        expectDrizzleMatchesSql(
            runtimeAppProcessPolicies,
            policyTableName,
            parsedTables,
            parsedIndexes
        )
    })
})

describe('0284 runtime port leases migration', () => {
    const sql = migrationSql('_0284_runtime_port_leases')
    const flattened = flat(sql)
    const tableName = 'runtime_port_leases'
    const parsedTables = parseTables(sql, [tableName])
    const parsedIndexes = parseIndexes(sql)
    const table = parsedTables.get(tableName)
    if (table === undefined) {
        throw new Error('runtime_port_leases table missing')
    }

    it('creates the table idempotently with exact columns and checks', () => {
        expectIdempotent(sql)
        expect(flattened).toContain(
            'CREATE TABLE IF NOT EXISTS "runtime_port_leases"'
        )
        expect(table.columns).toEqual(
            [
                'id',
                'organization_id',
                'project_id',
                'environment_id',
                'environment',
                'service_id',
                'deployment_id',
                'workload_id',
                'node_id',
                'process_id',
                'port',
                'protocol',
                'status',
                'reason',
                'released_at',
                'expires_at',
                'created_at',
                'updated_at',
            ].sort()
        )
        expect(table.checks).toEqual(
            [
                'runtime_port_leases_protocol_check',
                'runtime_port_leases_status_check',
                'runtime_port_leases_port_check',
            ].sort()
        )
        expect(flattened).toContain(
            'CONSTRAINT "runtime_port_leases_protocol_check" CHECK ("protocol" IN (\'tcp\', \'udp\'))'
        )
        expect(flattened).toContain(
            "CONSTRAINT \"runtime_port_leases_status_check\" CHECK (\"status\" IN ('active', 'released', 'expired'))"
        )
        expect(flattened).toContain(
            'CONSTRAINT "runtime_port_leases_port_check" CHECK ("port" BETWEEN 1 AND 65535)'
        )
        expectNoSecretColumns([table])
    })

    it('creates the partial active unique index and lookup indexes idempotently', () => {
        expect(parsedIndexes.map((index) => index.name).sort()).toEqual(
            [
                'runtime_port_leases_active_node_port_uidx',
                'runtime_port_leases_scope_status_idx',
                'runtime_port_leases_status_expires_idx',
            ].sort()
        )
        expect(flattened).toContain(
            'CREATE UNIQUE INDEX IF NOT EXISTS "runtime_port_leases_active_node_port_uidx" ON "runtime_port_leases" ("node_id", "port", "protocol") WHERE "status" = \'active\''
        )
        expect(flattened).toContain(
            'CREATE INDEX IF NOT EXISTS "runtime_port_leases_scope_status_idx" ON "runtime_port_leases" ("organization_id", "service_id", "deployment_id", "status")'
        )
        expect(flattened).toContain(
            'CREATE INDEX IF NOT EXISTS "runtime_port_leases_status_expires_idx" ON "runtime_port_leases" ("status", "expires_at")'
        )
        const active = parsedIndexes.find(
            (index) =>
                index.name === 'runtime_port_leases_active_node_port_uidx'
        )
        expect(active?.unique).toBe(true)
    })

    it('matches the Drizzle schema and partial unique index', () => {
        expectDrizzleMatchesSql(
            runtimePortLeases,
            tableName,
            parsedTables,
            parsedIndexes
        )
        const active = getTableConfig(runtimePortLeases).indexes.find(
            (index) =>
                index.config.name ===
                'runtime_port_leases_active_node_port_uidx'
        )
        expect(active?.config.unique).toBe(true)
        expect(active?.config.where).toBeDefined()
    })
})

describe('0285 runtime jobs migration', () => {
    const sql = migrationSql('_0285_runtime_jobs')
    const flattened = flat(sql)
    const jobTableName = 'runtime_jobs'
    const attemptTableName = 'runtime_job_attempts'
    const taskTableName = 'runtime_app_tasks'
    const parsedTables = parseTables(sql, [
        jobTableName,
        attemptTableName,
        taskTableName,
    ])
    const parsedIndexes = parseIndexes(sql)
    const jobTable = parsedTables.get(jobTableName)
    const attemptTable = parsedTables.get(attemptTableName)
    const taskTable = parsedTables.get(taskTableName)
    if (
        jobTable === undefined ||
        attemptTable === undefined ||
        taskTable === undefined
    ) {
        throw new Error('runtime job tables missing')
    }

    it('creates all three tables idempotently with exact columns and checks', () => {
        expectIdempotent(sql)
        expect(jobTable.columns).toEqual(
            [
                'id',
                'organization_id',
                'project_id',
                'environment_id',
                'environment',
                'service_id',
                'deployment_id',
                'workload_id',
                'node_id',
                'name',
                'payload',
                'idempotency_key',
                'status',
                'attempts',
                'max_attempts',
                'timeout_ms',
                'ttl_seconds',
                'run_at',
                'expires_at',
                'lease_owner',
                'lease_expires_at',
                'heartbeat_at',
                'result',
                'error',
                'cancelled_at',
                'completed_at',
                'created_at',
                'updated_at',
            ].sort()
        )
        expect(jobTable.checks).toEqual(
            [
                'runtime_jobs_status_check',
                'runtime_jobs_attempts_check',
                'runtime_jobs_limits_check',
                'runtime_jobs_name_check',
            ].sort()
        )
        expect(flattened).toContain(
            "CONSTRAINT \"runtime_jobs_status_check\" CHECK (\"status\" IN ('queued', 'leased', 'completed', 'failed', 'cancelled'))"
        )
        expect(flattened).toContain(
            'CONSTRAINT "runtime_jobs_attempts_check" CHECK ("attempts" >= 0 AND "max_attempts" >= 1)'
        )
        expect(flattened).toContain(
            'CONSTRAINT "runtime_jobs_limits_check" CHECK ("timeout_ms" > 0 AND "ttl_seconds" > 0)'
        )
        expect(flattened).toContain(
            'CONSTRAINT "runtime_jobs_name_check" CHECK (char_length("name") BETWEEN 1 AND 128)'
        )

        expect(attemptTable.columns).toEqual(
            [
                'id',
                'job_id',
                'organization_id',
                'service_id',
                'deployment_id',
                'attempt_number',
                'worker_id',
                'status',
                'leased_at',
                'heartbeat_at',
                'lease_expires_at',
                'finished_at',
                'result',
                'error',
                'created_at',
            ].sort()
        )
        expect(attemptTable.checks).toEqual(
            [
                'runtime_job_attempts_status_check',
                'runtime_job_attempts_number_check',
            ].sort()
        )
        expect(flattened).toContain(
            "CONSTRAINT \"runtime_job_attempts_status_check\" CHECK (\"status\" IN ('leased', 'completed', 'failed', 'expired', 'stale'))"
        )
        expect(flattened).toContain(
            'CONSTRAINT "runtime_job_attempts_number_check" CHECK ("attempt_number" >= 1)'
        )

        expect(taskTable.columns).toEqual(
            [
                'id',
                'organization_id',
                'project_id',
                'environment_id',
                'environment',
                'service_id',
                'deployment_id',
                'workload_id',
                'node_id',
                'image',
                'image_digest',
                'command',
                'command_digest',
                'status',
                'exit_code',
                'output',
                'output_truncated',
                'timed_out',
                'timeout_ms',
                'ttl_seconds',
                'max_output_bytes',
                'container_id',
                'error',
                'started_at',
                'finished_at',
                'expires_at',
                'created_at',
                'updated_at',
            ].sort()
        )
        expect(taskTable.checks).toEqual(
            [
                'runtime_app_tasks_status_check',
                'runtime_app_tasks_limits_check',
            ].sort()
        )
        expect(flattened).toContain(
            "CONSTRAINT \"runtime_app_tasks_status_check\" CHECK (\"status\" IN ('pending', 'running', 'succeeded', 'failed', 'timed_out', 'cancelled'))"
        )
        expect(flattened).toContain(
            'CONSTRAINT "runtime_app_tasks_limits_check" CHECK ("timeout_ms" > 0 AND "ttl_seconds" > 0 AND "max_output_bytes" > 0)'
        )
        expectNoSecretColumns([jobTable, attemptTable, taskTable])
    })

    it('creates the partial idempotency unique index and lookup indexes idempotently', () => {
        expect(parsedIndexes.map((index) => index.name).sort()).toEqual(
            [
                'runtime_jobs_idempotency_uidx',
                'runtime_jobs_scope_status_idx',
                'runtime_jobs_claim_idx',
                'runtime_jobs_status_expires_idx',
                'runtime_jobs_lease_idx',
                'runtime_job_attempts_job_attempt_uidx',
                'runtime_job_attempts_job_idx',
                'runtime_job_attempts_worker_status_idx',
                'runtime_job_attempts_status_lease_idx',
                'runtime_app_tasks_scope_status_idx',
                'runtime_app_tasks_scope_created_idx',
                'runtime_app_tasks_status_expires_idx',
            ].sort()
        )
        expect(flattened).toContain(
            'CREATE UNIQUE INDEX IF NOT EXISTS "runtime_jobs_idempotency_uidx" ON "runtime_jobs" ("organization_id", "service_id", "deployment_id", "idempotency_key") WHERE "idempotency_key" IS NOT NULL'
        )
        expect(flattened).toContain(
            'CREATE INDEX IF NOT EXISTS "runtime_jobs_claim_idx" ON "runtime_jobs" ("status", "run_at", "lease_expires_at")'
        )
        expect(flattened).toContain(
            'CREATE UNIQUE INDEX IF NOT EXISTS "runtime_job_attempts_job_attempt_uidx" ON "runtime_job_attempts" ("job_id", "attempt_number")'
        )
        expect(flattened).toContain(
            'CREATE INDEX IF NOT EXISTS "runtime_job_attempts_job_idx" ON "runtime_job_attempts" ("job_id", "attempt_number" DESC)'
        )
        expect(flattened).toContain(
            'CREATE INDEX IF NOT EXISTS "runtime_app_tasks_scope_created_idx" ON "runtime_app_tasks" ("organization_id", "service_id", "deployment_id", "created_at" DESC)'
        )
        const idempotency = parsedIndexes.find(
            (index) => index.name === 'runtime_jobs_idempotency_uidx'
        )
        expect(idempotency?.unique).toBe(true)
    })

    it('creates the idempotent statement trigger and notify channel', () => {
        expect(flattened).toContain(
            "CREATE OR REPLACE FUNCTION deployer_notify_runtime_jobs_change() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN PERFORM pg_notify('deployer_runtime_jobs_changes', TG_TABLE_NAME); RETURN NULL; END; $$"
        )
        expect(flattened).toContain(
            'DROP TRIGGER IF EXISTS runtime_jobs_change_notify ON "runtime_jobs"'
        )
        expect(flattened).toContain(
            'CREATE TRIGGER runtime_jobs_change_notify AFTER INSERT OR UPDATE OR DELETE ON "runtime_jobs" FOR EACH STATEMENT EXECUTE FUNCTION deployer_notify_runtime_jobs_change()'
        )
        expect(flattened.indexOf('DROP TRIGGER IF EXISTS')).toBeGreaterThan(-1)
        expect(flattened.indexOf('DROP TRIGGER IF EXISTS')).toBeLessThan(
            flattened.indexOf('CREATE TRIGGER runtime_jobs_change_notify')
        )
        expect(flattened).toContain('deployer_runtime_jobs_changes')
    })

    it('matches the Drizzle schemas and partial unique index', () => {
        expectDrizzleMatchesSql(
            runtimeJobs,
            jobTableName,
            parsedTables,
            parsedIndexes
        )
        expectDrizzleMatchesSql(
            runtimeJobAttempts,
            attemptTableName,
            parsedTables,
            parsedIndexes
        )
        expectDrizzleMatchesSql(
            runtimeAppTasks,
            taskTableName,
            parsedTables,
            parsedIndexes
        )
        const idempotency = getTableConfig(runtimeJobs).indexes.find(
            (index) => index.config.name === 'runtime_jobs_idempotency_uidx'
        )
        expect(idempotency?.config.unique).toBe(true)
        expect(idempotency?.config.where).toBeDefined()
    })
})

describe('0286 runtime app schedules migration', () => {
    const sql = migrationSql('_0286_runtime_app_schedules')
    const flattened = flat(sql)
    const scheduleTableName = 'runtime_app_schedules'
    const runTableName = 'runtime_app_schedule_runs'
    const parsedTables = parseTables(sql, [scheduleTableName, runTableName])
    const parsedIndexes = parseIndexes(sql)
    const scheduleTable = parsedTables.get(scheduleTableName)
    const runTable = parsedTables.get(runTableName)
    if (scheduleTable === undefined || runTable === undefined) {
        throw new Error('runtime app schedule tables missing')
    }

    it('creates both tables idempotently with exact columns and checks', () => {
        expectIdempotent(sql)
        expect(scheduleTable.columns).toEqual(
            [
                'id',
                'organization_id',
                'project_id',
                'environment_id',
                'environment',
                'service_id',
                'deployment_id',
                'workload_id',
                'name',
                'description',
                'kind',
                'expression',
                'timezone',
                'overlap',
                'command',
                'placement',
                'enabled',
                'row_version',
                'paused_at',
                'paused_by',
                'last_run_at',
                'next_run_at',
                'run_count',
                'created_by',
                'created_at',
                'updated_at',
            ].sort()
        )
        expect(scheduleTable.checks).toEqual(
            [
                'runtime_app_schedules_kind_check',
                'runtime_app_schedules_overlap_check',
                'runtime_app_schedules_placement_check',
                'runtime_app_schedules_row_version_check',
                'runtime_app_schedules_name_check',
                'runtime_app_schedules_expression_check',
            ].sort()
        )
        expect(flattened).toContain(
            'CONSTRAINT "runtime_app_schedules_kind_check" CHECK ("kind" IN (\'cron\', \'interval\'))'
        )
        expect(flattened).toContain(
            "CONSTRAINT \"runtime_app_schedules_overlap_check\" CHECK (\"overlap\" IN ('skip', 'allow', 'replace'))"
        )
        expect(flattened).toContain(
            "CONSTRAINT \"runtime_app_schedules_placement_check\" CHECK (\"placement\" IN ('docker', 'kubernetes', 'nomad'))"
        )
        expect(flattened).toContain(
            'CONSTRAINT "runtime_app_schedules_row_version_check" CHECK ("row_version" >= 1)'
        )
        expect(flattened).toContain(
            'CONSTRAINT "runtime_app_schedules_name_check" CHECK (char_length("name") BETWEEN 1 AND 128)'
        )
        expect(flattened).toContain(
            'CONSTRAINT "runtime_app_schedules_expression_check" CHECK (char_length("expression") BETWEEN 1 AND 256)'
        )

        expect(runTable.columns).toEqual(
            [
                'id',
                'schedule_id',
                'organization_id',
                'service_id',
                'deployment_id',
                'environment',
                'trigger',
                'actor_type',
                'actor_id',
                'status',
                'job_id',
                'scheduled_for',
                'started_at',
                'finished_at',
                'error',
                'created_at',
                'updated_at',
            ].sort()
        )
        expect(runTable.checks).toEqual(
            [
                'runtime_app_schedule_runs_trigger_check',
                'runtime_app_schedule_runs_actor_check',
                'runtime_app_schedule_runs_status_check',
            ].sort()
        )
        expect(flattened).toContain(
            'CONSTRAINT "runtime_app_schedule_runs_trigger_check" CHECK ("trigger" IN (\'manual\', \'schedule\'))'
        )
        expect(flattened).toContain(
            'CONSTRAINT "runtime_app_schedule_runs_actor_check" CHECK ("actor_type" IN (\'workload\', \'scheduler\'))'
        )
        expect(flattened).toContain(
            "CONSTRAINT \"runtime_app_schedule_runs_status_check\" CHECK (\"status\" IN ('enqueued', 'succeeded', 'failed', 'skipped'))"
        )
        expectNoSecretColumns([scheduleTable, runTable])
    })

    it('creates the unique and lookup indexes idempotently', () => {
        expect(parsedIndexes.map((index) => index.name).sort()).toEqual(
            [
                'runtime_app_schedules_workload_name_uidx',
                'runtime_app_schedules_scope_enabled_idx',
                'runtime_app_schedules_due_idx',
                'runtime_app_schedule_runs_schedule_created_idx',
                'runtime_app_schedule_runs_scope_created_idx',
                'runtime_app_schedule_runs_job_idx',
            ].sort()
        )
        expect(flattened).toContain(
            'CREATE UNIQUE INDEX IF NOT EXISTS "runtime_app_schedules_workload_name_uidx" ON "runtime_app_schedules" ("organization_id", "service_id", "deployment_id", "name")'
        )
        expect(flattened).toContain(
            'CREATE INDEX IF NOT EXISTS "runtime_app_schedules_scope_enabled_idx" ON "runtime_app_schedules" ("organization_id", "service_id", "deployment_id", "enabled", "next_run_at")'
        )
        expect(flattened).toContain(
            'CREATE INDEX IF NOT EXISTS "runtime_app_schedules_due_idx" ON "runtime_app_schedules" ("enabled", "next_run_at")'
        )
        expect(flattened).toContain(
            'CREATE INDEX IF NOT EXISTS "runtime_app_schedule_runs_schedule_created_idx" ON "runtime_app_schedule_runs" ("schedule_id", "created_at" DESC)'
        )
        expect(flattened).toContain(
            'CREATE INDEX IF NOT EXISTS "runtime_app_schedule_runs_scope_created_idx" ON "runtime_app_schedule_runs" ("organization_id", "service_id", "deployment_id", "created_at" DESC)'
        )
        expect(flattened).toContain(
            'CREATE INDEX IF NOT EXISTS "runtime_app_schedule_runs_job_idx" ON "runtime_app_schedule_runs" ("job_id")'
        )
    })

    it('matches the Drizzle schemas', () => {
        // 0324 additively extends both tables (columns, checks, indexes). Base
        // 0286 parity stays exact above; Drizzle reflects the cumulative schema.
        const additiveSql = migrationSql('_0324_runtime_app_schedule_dispatch')
        const expectedTables = new Map(
            Array.from(parsedTables, ([name, table]) => [
                name,
                {
                    columns: [...table.columns],
                    checks: [...table.checks],
                },
            ])
        )
        for (const match of additiveSql.matchAll(
            /ALTER TABLE "([a-z0-9_]+)"([\s\S]*?);/g
        )) {
            const tableName = match[1] ?? ''
            const body = match[2] ?? ''
            const table = expectedTables.get(tableName)
            if (table === undefined) continue
            for (const column of body.matchAll(
                /ADD COLUMN IF NOT EXISTS "([a-z0-9_]+)"/g
            )) {
                table.columns.push(column[1] ?? '')
            }
            for (const constraint of body.matchAll(
                /ADD CONSTRAINT "([a-z0-9_]+)"/g
            )) {
                table.checks.push(constraint[1] ?? '')
            }
        }
        for (const table of expectedTables.values()) {
            table.columns.sort()
            table.checks.sort()
        }
        const expectedIndexes = [...parsedIndexes, ...parseIndexes(additiveSql)]
        expectDrizzleMatchesSql(
            runtimeAppSchedules,
            scheduleTableName,
            expectedTables,
            expectedIndexes
        )
        expectDrizzleMatchesSql(
            runtimeAppScheduleRuns,
            runTableName,
            expectedTables,
            expectedIndexes
        )
    })
})

describe('0287 runtime app events migration', () => {
    const sql = migrationSql('_0287_runtime_app_events')
    const flattened = flat(sql)
    const tableName = 'runtime_app_events'
    const parsedTables = parseTables(sql, [tableName])
    const parsedIndexes = parseIndexes(sql)
    const table = parsedTables.get(tableName)
    if (table === undefined) {
        throw new Error('runtime_app_events table missing')
    }

    it('creates the table idempotently with exact columns and checks', () => {
        expectIdempotent(sql)
        expect(table.columns).toEqual(
            [
                'sequence',
                'event_id',
                'organization_id',
                'project_id',
                'environment_id',
                'environment',
                'service_id',
                'deployment_id',
                'workload_id',
                'node_id',
                'type',
                'category',
                'source',
                'payload',
                'published_at',
                'created_at',
            ].sort()
        )
        expect(table.checks).toEqual(
            [
                'runtime_app_events_category_check',
                'runtime_app_events_source_check',
                'runtime_app_events_type_check',
                'runtime_app_events_event_id_check',
            ].sort()
        )
        expect(flattened).toContain('"sequence" bigserial PRIMARY KEY')
        expect(flattened).toContain(
            "CONSTRAINT \"runtime_app_events_category_check\" CHECK (\"category\" IN ('lifecycle', 'child', 'job', 'schedule', 'custom'))"
        )
        expect(flattened).toContain(
            "CONSTRAINT \"runtime_app_events_source_check\" CHECK (\"source\" IN ('publish', 'process', 'job', 'schedule', 'system'))"
        )
        expect(flattened).toContain(
            'CONSTRAINT "runtime_app_events_type_check" CHECK (char_length("type") BETWEEN 1 AND 160)'
        )
        expect(flattened).toContain(
            'CONSTRAINT "runtime_app_events_event_id_check" CHECK (char_length("event_id") BETWEEN 1 AND 128)'
        )
        expectNoSecretColumns([table])
    })

    it('creates the unique event id and lookup indexes idempotently', () => {
        expect(parsedIndexes.map((index) => index.name).sort()).toEqual(
            [
                'runtime_app_events_event_id_uidx',
                'runtime_app_events_scope_sequence_idx',
                'runtime_app_events_scope_published_idx',
                'runtime_app_events_category_sequence_idx',
                'runtime_app_events_org_published_idx',
            ].sort()
        )
        expect(flattened).toContain(
            'CREATE UNIQUE INDEX IF NOT EXISTS "runtime_app_events_event_id_uidx" ON "runtime_app_events" ("event_id")'
        )
        expect(flattened).toContain(
            'CREATE INDEX IF NOT EXISTS "runtime_app_events_scope_sequence_idx" ON "runtime_app_events" ("organization_id", "service_id", "deployment_id", "sequence")'
        )
        expect(flattened).toContain(
            'CREATE INDEX IF NOT EXISTS "runtime_app_events_scope_published_idx" ON "runtime_app_events" ("organization_id", "service_id", "deployment_id", "published_at")'
        )
        expect(flattened).toContain(
            'CREATE INDEX IF NOT EXISTS "runtime_app_events_category_sequence_idx" ON "runtime_app_events" ("category", "sequence")'
        )
        expect(flattened).toContain(
            'CREATE INDEX IF NOT EXISTS "runtime_app_events_org_published_idx" ON "runtime_app_events" ("organization_id", "published_at")'
        )
        const eventId = parsedIndexes.find(
            (index) => index.name === 'runtime_app_events_event_id_uidx'
        )
        expect(eventId?.unique).toBe(true)
    })

    it('creates the idempotent statement trigger and notify channel', () => {
        expect(flattened).toContain(
            "CREATE OR REPLACE FUNCTION deployer_notify_runtime_app_events_change() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN PERFORM pg_notify('deployer_runtime_app_events_changes', TG_TABLE_NAME); RETURN NULL; END; $$"
        )
        expect(flattened).toContain(
            'DROP TRIGGER IF EXISTS runtime_app_events_change_notify ON "runtime_app_events"'
        )
        expect(flattened).toContain(
            'CREATE TRIGGER runtime_app_events_change_notify AFTER INSERT OR UPDATE OR DELETE ON "runtime_app_events" FOR EACH STATEMENT EXECUTE FUNCTION deployer_notify_runtime_app_events_change()'
        )
        expect(flattened.indexOf('DROP TRIGGER IF EXISTS')).toBeLessThan(
            flattened.indexOf('CREATE TRIGGER runtime_app_events_change_notify')
        )
        expect(flattened).toContain('deployer_runtime_app_events_changes')
    })

    it('matches the Drizzle schema and unique event id index', () => {
        expectDrizzleMatchesSql(
            runtimeAppEvents,
            tableName,
            parsedTables,
            parsedIndexes
        )
        const eventId = getTableConfig(runtimeAppEvents).indexes.find(
            (index) => index.config.name === 'runtime_app_events_event_id_uidx'
        )
        expect(eventId?.config.unique).toBe(true)
    })
})
