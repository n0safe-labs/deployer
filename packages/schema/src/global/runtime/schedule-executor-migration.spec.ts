import { readFileSync } from 'node:fs'

import { getTableConfig } from 'drizzle-orm/pg-core'
import { describe, expect, it } from 'vitest'

import { GLOBAL_MIGRATIONS_DIR, listGlobalMigrations } from '../../migrations'

import {
    scheduleExecutorOperations,
    scheduleExternalResources,
} from './schedule-executor'

const migrations = listGlobalMigrations(GLOBAL_MIGRATIONS_DIR)
const migration = migrations.find((candidate) =>
    candidate.name.endsWith('_0360_schedule_external_executors')
)
const rawSql =
    migration === undefined ? '' : readFileSync(migration.sqlPath, 'utf8')
const flat = rawSql.replace(/\s+/g, ' ').trim()

const columnsOf = (table: Parameters<typeof getTableConfig>[0]) =>
    getTableConfig(table).columns.map((column) => ({
        name: column.name,
        notNull: column.notNull,
    }))
const indexesOf = (table: Parameters<typeof getTableConfig>[0]) =>
    getTableConfig(table).indexes.map((index) => ({
        name: index.config.name,
        unique: index.config.unique,
        columns: index.config.columns.map(
            (column) => (column as { name?: string }).name
        ),
    }))
const checksOf = (table: Parameters<typeof getTableConfig>[0]) =>
    getTableConfig(table).checks.map((entry) => entry.name)

describe('0360 schedule external executors migration', () => {
    it('ships at slot 0360 in global order with statement breakpoints', () => {
        expect(migration?.name).toBe(
            '20261216020100_0360_schedule_external_executors'
        )
        expect(rawSql).toContain('--> statement-breakpoint')
        const names = migrations.map((candidate) => candidate.name)
        const of = (suffix: string) =>
            names.findIndex((name) => name.endsWith(suffix))
        expect(of('_0360_schedule_external_executors')).toBeGreaterThan(
            of('_0357_runtime_log_retention')
        )
        const siem = of('_0363_audit_siem_sinks')
        if (siem !== -1) {
            expect(of('_0360_schedule_external_executors')).toBeLessThan(siem)
        }
        expect(new Set(names).size).toBe(names.length)
        expect(names).toEqual([...names].sort((a, b) => a.localeCompare(b)))
    })

    it('creates both tables, foreign keys, checks, indexes and breakpoints idempotently', () => {
        expect(flat).toContain(
            'CREATE TABLE IF NOT EXISTS "schedule_external_resources"'
        )
        expect(flat).toContain(
            'CREATE TABLE IF NOT EXISTS "schedule_executor_operations"'
        )
        expect(flat).toContain(
            '"schedule_external_resources_schedule_id_service_schedules_id_fk" FOREIGN KEY ("schedule_id") REFERENCES "service_schedules"("id") ON DELETE CASCADE ON UPDATE NO ACTION'
        )
        expect(flat).toContain(
            '"schedule_external_resources_project_id_projects_id_fk" FOREIGN KEY ("project_id") REFERENCES "projects"("id") ON DELETE CASCADE ON UPDATE NO ACTION'
        )
        expect(flat).toContain(
            '"schedule_external_resources_service_id_services_id_fk" FOREIGN KEY ("service_id") REFERENCES "services"("id") ON DELETE CASCADE ON UPDATE NO ACTION'
        )
        expect(flat).toContain(
            '"schedule_executor_operations_schedule_id_service_schedules_id_fk" FOREIGN KEY ("schedule_id") REFERENCES "service_schedules"("id") ON DELETE CASCADE ON UPDATE NO ACTION'
        )
        expect(flat).toContain(
            `CONSTRAINT "schedule_external_resources_provider_check" CHECK ("provider" IN ('kubernetes', 'nomad'))`
        )
        expect(flat).toContain(
            `CONSTRAINT "schedule_external_resources_status_check" CHECK ("status" IN ('pending', 'provisioned', 'active', 'suspended', 'failed', 'deleted', 'unknown'))`
        )
        expect(flat).toContain(
            `CONSTRAINT "schedule_executor_operations_operation_check" CHECK ("operation" IN ('create', 'update', 'suspend', 'resume', 'trigger', 'sync', 'delete'))`
        )
        expect(flat).toContain(
            `CONSTRAINT "schedule_executor_operations_status_check" CHECK ("status" IN ('running', 'succeeded', 'failed', 'refused'))`
        )
        expect(flat).toContain(
            `CONSTRAINT "schedule_executor_operations_detail_check" CHECK ("detail" IS NULL OR jsonb_typeof("detail") = 'object')`
        )
        expect(flat).toContain(
            `CREATE UNIQUE INDEX IF NOT EXISTS "schedule_external_resources_schedule_provider_uidx" ON "schedule_external_resources" ("schedule_id", "provider")`
        )
        expect(flat).toContain(
            `CREATE UNIQUE INDEX IF NOT EXISTS "schedule_external_resources_external_name_uidx" ON "schedule_external_resources" ("provider", "cluster_id", "namespace", "job_name")`
        )
        expect(flat).toContain(
            `CREATE UNIQUE INDEX IF NOT EXISTS "schedule_executor_operations_idempotency_uidx" ON "schedule_executor_operations" ("schedule_id", "operation", "idempotency_key")`
        )
        expect(flat).toContain(
            `CREATE INDEX IF NOT EXISTS "schedule_external_resources_org_project_service_idx" ON "schedule_external_resources" ("organization_id", "project_id", "service_id")`
        )
        expect(flat).toContain(
            `CREATE INDEX IF NOT EXISTS "schedule_executor_operations_schedule_started_idx" ON "schedule_executor_operations" ("schedule_id", "started_at" DESC)`
        )
        expect(flat).toContain(
            `CREATE INDEX IF NOT EXISTS "schedule_executor_operations_org_status_idx" ON "schedule_executor_operations" ("organization_id", "status")`
        )
    })

    it('mirrors the Drizzle tables, columns, checks and indexes', () => {
        expect(getTableConfig(scheduleExternalResources).name).toBe(
            'schedule_external_resources'
        )
        expect(getTableConfig(scheduleExecutorOperations).name).toBe(
            'schedule_executor_operations'
        )
        expect(
            columnsOf(scheduleExternalResources).map((column) => column.name)
        ).toEqual([
            'id',
            'schedule_id',
            'organization_id',
            'project_id',
            'service_id',
            'provider',
            'cluster_id',
            'namespace',
            'external_uid',
            'external_name',
            'job_name',
            'datacenter',
            'status',
            'spec_hash',
            'last_synced_at',
            'last_error',
            'refusal_code',
            'dependency',
            'idempotency_key',
            'row_version',
            'created_at',
            'updated_at',
        ])
        expect(
            columnsOf(scheduleExecutorOperations).map((column) => column.name)
        ).toEqual([
            'id',
            'schedule_id',
            'organization_id',
            'project_id',
            'service_id',
            'provider',
            'operation',
            'idempotency_key',
            'request_hash',
            'status',
            'external_uid',
            'external_name',
            'error',
            'refusal_code',
            'dependency',
            'manual_path',
            'detail',
            'actor_id',
            'started_at',
            'finished_at',
            'created_at',
            'updated_at',
        ])
        expect(
            columnsOf(scheduleExternalResources)
                .filter((column) => column.name !== 'id')
                .every((column) => !column.notNull)
        ).toBe(false)
        for (const table of [
            scheduleExternalResources,
            scheduleExecutorOperations,
        ]) {
            expect(
                columnsOf(table).some((column) =>
                    /token|secret|password|kubeconfig|env/i.test(column.name)
                )
            ).toBe(false)
        }
        expect(indexesOf(scheduleExternalResources)).toEqual(
            expect.arrayContaining([
                {
                    name: 'schedule_external_resources_schedule_provider_uidx',
                    unique: true,
                    columns: ['schedule_id', 'provider'],
                },
                {
                    name: 'schedule_external_resources_external_name_uidx',
                    unique: true,
                    columns: [
                        'provider',
                        'cluster_id',
                        'namespace',
                        'job_name',
                    ],
                },
                {
                    name: 'schedule_external_resources_org_project_service_idx',
                    unique: false,
                    columns: ['organization_id', 'project_id', 'service_id'],
                },
            ])
        )
        expect(indexesOf(scheduleExecutorOperations)).toEqual(
            expect.arrayContaining([
                {
                    name: 'schedule_executor_operations_idempotency_uidx',
                    unique: true,
                    columns: ['schedule_id', 'operation', 'idempotency_key'],
                },
                {
                    name: 'schedule_executor_operations_schedule_started_idx',
                    unique: false,
                    columns: ['schedule_id', 'started_at'],
                },
                {
                    name: 'schedule_executor_operations_org_status_idx',
                    unique: false,
                    columns: ['organization_id', 'status'],
                },
            ])
        )
        expect(checksOf(scheduleExternalResources)).toEqual(
            expect.arrayContaining([
                'schedule_external_resources_provider_check',
                'schedule_external_resources_status_check',
                'schedule_external_resources_row_version_check',
                'schedule_external_resources_spec_hash_check',
                'schedule_external_resources_kubernetes_placement_check',
                'schedule_external_resources_nomad_placement_check',
            ])
        )
        expect(checksOf(scheduleExecutorOperations)).toEqual(
            expect.arrayContaining([
                'schedule_executor_operations_provider_check',
                'schedule_executor_operations_operation_check',
                'schedule_executor_operations_status_check',
                'schedule_executor_operations_request_hash_check',
                'schedule_executor_operations_idempotency_key_check',
                'schedule_executor_operations_detail_check',
            ])
        )
    })
})
