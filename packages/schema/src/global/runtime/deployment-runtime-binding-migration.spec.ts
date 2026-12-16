import { readFileSync } from 'node:fs'

import { getTableConfig } from 'drizzle-orm/pg-core'
import { describe, expect, it } from 'vitest'

import { GLOBAL_MIGRATIONS_DIR, listGlobalMigrations } from '../../migrations'

import {
    DEPLOYMENT_RUNTIME_BINDING_STATUSES,
    deploymentRuntimeBindings,
} from './deployment-runtime-binding'

const migration = listGlobalMigrations(GLOBAL_MIGRATIONS_DIR).find(
    (candidate) => candidate.name.endsWith('_0291_deployment_runtime_bindings')
)

const rawSql =
    migration === undefined ? '' : readFileSync(migration.sqlPath, 'utf8')
const flat = rawSql.replace(/\s+/g, ' ').trim()

const columnsOf = (table: Parameters<typeof getTableConfig>[0]) =>
    getTableConfig(table).columns.map((column) => column.name)

const indexesOf = (table: Parameters<typeof getTableConfig>[0]) =>
    getTableConfig(table).indexes.map((index) => ({
        name: index.config.name,
        unique: index.config.unique,
        columns: index.config.columns.map(
            (column) => (column as { name?: string }).name
        ),
    }))

const checksOf = (table: Parameters<typeof getTableConfig>[0]) =>
    getTableConfig(table).checks.map((check) => check.name)

describe('0291 deployment runtime bindings migration', () => {
    it('ships in global migration order with statement breakpoints', () => {
        expect(migration).toBeDefined()
        expect(rawSql).toContain('--> statement-breakpoint')
        const names = listGlobalMigrations(GLOBAL_MIGRATIONS_DIR).map(
            (candidate) => candidate.name
        )
        expect(new Set(names).size).toBe(names.length)
        expect(names).toEqual([...names].sort((a, b) => a.localeCompare(b)))
    })

    it('creates the deployment_runtime_bindings table with all binding columns', () => {
        expect(flat).toContain(
            'CREATE TABLE IF NOT EXISTS "deployment_runtime_bindings"'
        )
        expect(columnsOf(deploymentRuntimeBindings)).toEqual(
            expect.arrayContaining([
                'id',
                'organization_id',
                'project_id',
                'deployment_id',
                'service_id',
                'workload_id',
                'node_id',
                'socket_path',
                'volume_name',
                'uid',
                'gid',
                'socket_mode',
                'token_path',
                'token_mode',
                'status',
                'refusal_code',
                'refusal_reason',
                'revision',
                'bound_at',
                'created_at',
                'updated_at',
            ])
        )
        for (const column of [
            'socket_path',
            'volume_name',
            'token_path',
            'token_mode',
            'refusal_code',
            'refusal_reason',
            'revision',
        ]) {
            expect(flat).toContain(`"${column}"`)
        }
    })

    it('pins defaults and status enum in both SQL and Drizzle', () => {
        expect(flat).toContain(
            `"socket_path" text DEFAULT '/run/deployer-runtime/runtime.sock' NOT NULL`
        )
        expect(flat).toContain(
            `"volume_name" text DEFAULT 'deployer-node-runtime' NOT NULL`
        )
        expect(flat).toContain(
            `"token_path" text DEFAULT '/run/deployer-runtime/token' NOT NULL`
        )
        expect(flat).toContain('"token_mode" integer DEFAULT 256 NOT NULL')
        expect(flat).toContain(`"status" text DEFAULT 'pending' NOT NULL`)
        expect(DEPLOYMENT_RUNTIME_BINDING_STATUSES).toEqual([
            'pending',
            'bound',
            'refused',
            'failed',
        ])
        expect(flat).toContain(
            `CHECK ("status" IN ('pending', 'bound', 'refused', 'failed'))`
        )
    })

    it('carries ownership, mode, revision and refusal CHECK constraints', () => {
        expect(flat).toContain(
            `CONSTRAINT "deployment_runtime_bindings_uid_gid_check" CHECK ("uid" BETWEEN 1 AND 2147483647 AND "gid" BETWEEN 1 AND 2147483647)`
        )
        expect(flat).toContain(
            `CONSTRAINT "deployment_runtime_bindings_modes_check" CHECK ("socket_mode" BETWEEN 1 AND 511 AND "token_mode" BETWEEN 1 AND 511)`
        )
        expect(flat).toContain(
            `CONSTRAINT "deployment_runtime_bindings_revision_check" CHECK ("revision" >= 1)`
        )
        expect(flat).toContain(
            `CONSTRAINT "deployment_runtime_bindings_refusal_check" CHECK ("status" NOT IN ('refused', 'failed') OR "refusal_code" IS NOT NULL)`
        )
        expect(checksOf(deploymentRuntimeBindings)).toEqual(
            expect.arrayContaining([
                'deployment_runtime_bindings_status_check',
                'deployment_runtime_bindings_uid_gid_check',
                'deployment_runtime_bindings_modes_check',
                'deployment_runtime_bindings_revision_check',
                'deployment_runtime_bindings_refusal_check',
                'deployment_runtime_bindings_socket_path_check',
            ])
        )
    })

    it('has scope unique index and lookup indexes', () => {
        expect(flat).toContain(
            `CREATE UNIQUE INDEX IF NOT EXISTS "deployment_runtime_bindings_scope_uidx" ON "deployment_runtime_bindings" ("deployment_id", "workload_id", "node_id")`
        )
        expect(flat).toContain(
            `CREATE INDEX IF NOT EXISTS "deployment_runtime_bindings_service_status_idx" ON "deployment_runtime_bindings" ("service_id", "status")`
        )
        expect(indexesOf(deploymentRuntimeBindings)).toEqual(
            expect.arrayContaining([
                expect.objectContaining({
                    name: 'deployment_runtime_bindings_scope_uidx',
                    unique: true,
                    columns: ['deployment_id', 'workload_id', 'node_id'],
                }),
                expect.objectContaining({
                    name: 'deployment_runtime_bindings_org_status_idx',
                    columns: ['organization_id', 'status'],
                }),
                expect.objectContaining({
                    name: 'deployment_runtime_bindings_node_status_idx',
                    columns: ['node_id', 'status'],
                }),
            ])
        )
    })
})
