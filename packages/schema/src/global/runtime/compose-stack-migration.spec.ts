import { readFileSync } from 'node:fs'

import { getTableConfig } from 'drizzle-orm/pg-core'
import { describe, expect, it } from 'vitest'

import { GLOBAL_MIGRATIONS_DIR, listGlobalMigrations } from '../../migrations'

import { composeStackOperations, composeStacks } from './compose-stack'

const migrations = listGlobalMigrations(GLOBAL_MIGRATIONS_DIR)
const migration = migrations.find((candidate) =>
    candidate.name.endsWith('_0349_compose_stack_lifecycle')
)
const raw =
    migration === undefined ? '' : readFileSync(migration.sqlPath, 'utf8')
const flat = raw.replace(/\s+/g, ' ').trim()

const columnsOf = (table: Parameters<typeof getTableConfig>[0]) =>
    getTableConfig(table).columns.map((column) => ({
        name: column.name,
        notNull: column.notNull,
        hasDefault: column.hasDefault,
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

describe('0349 compose stack lifecycle migration', () => {
    it('ships in global order after 0346', () => {
        expect(migration).toBeDefined()
        expect(raw).toContain('--> statement-breakpoint')
        const names = migrations.map((candidate) => candidate.name)
        const of = (suffix: string) =>
            names.findIndex((name) => name.endsWith(suffix))
        expect(of('_0349_compose_stack_lifecycle')).toBeGreaterThan(
            of('_0346_approval_action_binding')
        )
        expect(new Set(names).size).toBe(names.length)
    })

    it('creates both tables, guarded project/stack FKs, checks and partial indexes', () => {
        expect(flat).toContain('CREATE TABLE IF NOT EXISTS "compose_stacks"')
        expect(flat).toContain(
            'CREATE TABLE IF NOT EXISTS "compose_stack_operations"'
        )
        expect(flat).toContain(
            '"compose_stacks_project_id_fkey" FOREIGN KEY ("project_id") REFERENCES "projects"("id") ON DELETE CASCADE ON UPDATE NO ACTION'
        )
        expect(flat).toContain(
            '"compose_stack_operations_stack_id_fkey" FOREIGN KEY ("stack_id") REFERENCES "compose_stacks"("id") ON DELETE CASCADE ON UPDATE NO ACTION'
        )
        expect(flat).toContain(
            `CONSTRAINT "compose_stacks_origin_check" CHECK ("origin" IN ('managed', 'adopted'))`
        )
        expect(flat).toContain(
            `CONSTRAINT "compose_stacks_status_check" CHECK ("status" IN ('stopped', 'deploying', 'running', 'degraded', 'failed', 'removing'))`
        )
        expect(flat).toContain(
            `CREATE UNIQUE INDEX IF NOT EXISTS "compose_stacks_org_project_env_name_uidx" ON "compose_stacks" ("organization_id", "project_id", "environment", "name")`
        )
        expect(flat).toContain(
            `CREATE UNIQUE INDEX IF NOT EXISTS "compose_stack_operations_idempotency_uidx" ON "compose_stack_operations" ("stack_id", "idempotency_key") WHERE "idempotency_key" IS NOT NULL`
        )
        expect(flat).toContain(
            `CREATE UNIQUE INDEX IF NOT EXISTS "compose_stack_operations_active_uidx" ON "compose_stack_operations" ("stack_id") WHERE "status" = 'running'`
        )
    })

    it('mirrors the Drizzle tables, columns, indexes and checks', () => {
        expect(getTableConfig(composeStacks).name).toBe('compose_stacks')
        expect(getTableConfig(composeStackOperations).name).toBe(
            'compose_stack_operations'
        )
        expect(columnsOf(composeStacks).map((column) => column.name)).toEqual([
            'id',
            'organization_id',
            'project_id',
            'environment',
            'name',
            'origin',
            'compose_path',
            'compose_content',
            'compose_hash',
            'deployed_hash',
            'profiles',
            'env_refs',
            'source_kind',
            'source_provider',
            'source_connection_id',
            'source_repository',
            'source_branch',
            'source_path',
            'source_commit',
            'status',
            'last_operation_id',
            'last_error',
            'row_version',
            'created_by',
            'updated_by',
            'created_at',
            'updated_at',
        ])
        expect(
            columnsOf(composeStackOperations).map((column) => column.name)
        ).toEqual([
            'id',
            'stack_id',
            'organization_id',
            'action',
            'status',
            'idempotency_key',
            'request_fingerprint',
            'actor_id',
            'actor_label',
            'service_results',
            'error_code',
            'error_message',
            'log_excerpt',
            'started_at',
            'finished_at',
            'created_at',
            'updated_at',
        ])
        expect(indexesOf(composeStacks)).toEqual(
            expect.arrayContaining([
                {
                    name: 'compose_stacks_org_project_env_name_uidx',
                    unique: true,
                    columns: [
                        'organization_id',
                        'project_id',
                        'environment',
                        'name',
                    ],
                },
                {
                    name: 'compose_stacks_org_status_idx',
                    unique: false,
                    columns: ['organization_id', 'status'],
                },
            ])
        )
        expect(indexesOf(composeStackOperations)).toEqual(
            expect.arrayContaining([
                {
                    name: 'compose_stack_operations_idempotency_uidx',
                    unique: true,
                    columns: ['stack_id', 'idempotency_key'],
                },
                {
                    name: 'compose_stack_operations_active_uidx',
                    unique: true,
                    columns: ['stack_id'],
                },
                {
                    name: 'compose_stack_operations_stack_created_idx',
                    unique: false,
                    columns: ['stack_id', 'created_at'],
                },
                {
                    name: 'compose_stack_operations_org_status_idx',
                    unique: false,
                    columns: ['organization_id', 'status'],
                },
            ])
        )
        expect(checksOf(composeStacks)).toEqual(
            expect.arrayContaining([
                'compose_stacks_origin_check',
                'compose_stacks_status_check',
                'compose_stacks_row_version_check',
            ])
        )
        expect(checksOf(composeStackOperations)).toEqual(
            expect.arrayContaining([
                'compose_stack_operations_action_check',
                'compose_stack_operations_status_check',
            ])
        )
    })
})
