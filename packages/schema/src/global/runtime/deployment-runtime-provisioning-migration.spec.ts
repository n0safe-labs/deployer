import { readFileSync } from 'node:fs'

import { getTableConfig } from 'drizzle-orm/pg-core'
import { describe, expect, it } from 'vitest'

import { GLOBAL_MIGRATIONS_DIR, listGlobalMigrations } from '../../migrations'

import {
    deploymentRuntimeOperations,
    deploymentRuntimeResources,
    runtimeDoorProvisionings,
} from './deployment-runtime-provisioning'

const migrations = listGlobalMigrations(GLOBAL_MIGRATIONS_DIR)
const migration = migrations.find((candidate) =>
    candidate.name.endsWith('_0326_deployment_runtime_provisioning')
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

const columns = (table: Parameters<typeof getTableConfig>[0]) =>
    columnsOf(table).map((column) => column.name)

describe('0326 deployment runtime provisioning migration', () => {
    it('ships at slot 0326 in global order with statement breakpoints', () => {
        expect(migration?.name).toBe(
            '20261216012700_0326_deployment_runtime_provisioning'
        )
        expect(rawSql).toContain('--> statement-breakpoint')
        const names = migrations.map((candidate) => candidate.name)
        const of = (suffix: string) =>
            names.findIndex((name) => name.endsWith(suffix))
        expect(of('_0326_deployment_runtime_provisioning')).toBeGreaterThan(
            of('_0273_runtime_logs_structured')
        )
        const apiKey = of('_0343_api_key_ip_allowlist')
        if (apiKey !== -1) {
            expect(of('_0326_deployment_runtime_provisioning')).toBeLessThan(
                apiKey
            )
        }
        expect(new Set(names).size).toBe(names.length)
        expect(names).toEqual([...names].sort((a, b) => a.localeCompare(b)))
    })

    it('is idempotent for restored volumes', () => {
        expect(flat).toContain(
            'CREATE TABLE IF NOT EXISTS "deployment_runtime_resources"'
        )
        expect(flat).toContain(
            'CREATE TABLE IF NOT EXISTS "deployment_runtime_operations"'
        )
        expect(flat).toContain(
            'CREATE TABLE IF NOT EXISTS "runtime_door_provisionings"'
        )
        expect(flat).toMatch(/CREATE UNIQUE INDEX IF NOT EXISTS/)
        expect(flat).toMatch(/CREATE INDEX IF NOT EXISTS/)
        expect(flat).not.toMatch(
            /CREATE TABLE (?!IF NOT EXISTS)|CREATE (?:UNIQUE )?INDEX (?!IF NOT EXISTS)/
        )
    })

    it('creates deployment_runtime_resources with checks and indexes', () => {
        expect(columns(deploymentRuntimeResources)).toEqual([
            'id',
            'organization_id',
            'project_id',
            'deployment_id',
            'service_id',
            'workload_id',
            'provider',
            'cluster_id',
            'namespace',
            'resource_kind',
            'resource_name',
            'external_uid',
            'external_generation',
            'external_version',
            'spec_hash',
            'status',
            'last_error',
            'refusal_code',
            'dependency',
            'manual_path',
            'last_synced_at',
            'idempotency_key',
            'revision',
            'created_at',
            'updated_at',
        ])
        for (const column of columnsOf(deploymentRuntimeResources)) {
            expect(flat).toContain(`"${column.name}"`)
        }
        expect(flat).toContain(
            `CONSTRAINT "deployment_runtime_resources_provider_check" CHECK ("provider" IN ('kubernetes', 'nomad'))`
        )
        expect(flat).toContain(
            `CONSTRAINT "deployment_runtime_resources_resource_kind_check" CHECK ("resource_kind" IN ('deployment', 'job', 'service', 'network_policy', 'pod_disruption_budget', 'daemonset', 'config_map', 'nomad_job'))`
        )
        expect(flat).toContain(
            `CONSTRAINT "deployment_runtime_resources_status_check" CHECK ("status" IN ('pending', 'provisioned', 'active', 'failed', 'deleted', 'unknown', 'refused'))`
        )
        expect(flat).toContain(
            `CONSTRAINT "deployment_runtime_resources_spec_hash_check" CHECK ("spec_hash" ~ '^[0-9a-f]{64}$')`
        )
        expect(flat).toContain(
            `CONSTRAINT "deployment_runtime_resources_refusal_check" CHECK ("status" NOT IN ('refused', 'failed') OR "refusal_code" IS NOT NULL)`
        )
        expect(flat).toContain(
            `CONSTRAINT "deployment_runtime_resources_kubernetes_placement_check" CHECK ("provider" <> 'kubernetes' OR ("cluster_id" <> '' AND "namespace" <> ''))`
        )
        expect(flat).toContain(
            `CONSTRAINT "deployment_runtime_resources_nomad_placement_check" CHECK ("provider" <> 'nomad' OR ("cluster_id" = '' AND "namespace" <> ''))`
        )
        expect(
            indexesOf(deploymentRuntimeResources).map((index) => [
                index.name,
                index.unique,
                index.columns,
            ])
        ).toEqual([
            [
                'deployment_runtime_resources_external_identity_uidx',
                true,
                [
                    'provider',
                    'cluster_id',
                    'namespace',
                    'resource_kind',
                    'resource_name',
                ],
            ],
            [
                'deployment_runtime_resources_deployment_provider_idx',
                false,
                ['deployment_id', 'provider'],
            ],
            [
                'deployment_runtime_resources_org_status_idx',
                false,
                ['organization_id', 'status'],
            ],
            [
                'deployment_runtime_resources_service_status_idx',
                false,
                ['service_id', 'status'],
            ],
            [
                'deployment_runtime_resources_status_synced_idx',
                false,
                ['status', 'last_synced_at'],
            ],
        ])
        expect(flat).toContain(
            `CREATE UNIQUE INDEX IF NOT EXISTS "deployment_runtime_resources_external_identity_uidx" ON "deployment_runtime_resources" ("provider", "cluster_id", "namespace", "resource_kind", "resource_name")`
        )
        expect(flat).toContain(
            `CREATE INDEX IF NOT EXISTS "deployment_runtime_resources_deployment_provider_idx" ON "deployment_runtime_resources" ("deployment_id", "provider")`
        )
        expect(flat).toContain(
            `CREATE INDEX IF NOT EXISTS "deployment_runtime_resources_org_status_idx" ON "deployment_runtime_resources" ("organization_id", "status")`
        )
        expect(flat).toContain(
            `CREATE INDEX IF NOT EXISTS "deployment_runtime_resources_service_status_idx" ON "deployment_runtime_resources" ("service_id", "status")`
        )
        expect(flat).toContain(
            `CREATE INDEX IF NOT EXISTS "deployment_runtime_resources_status_synced_idx" ON "deployment_runtime_resources" ("status", "last_synced_at")`
        )
        expect(checksOf(deploymentRuntimeResources)).toHaveLength(9)
        for (const name of checksOf(deploymentRuntimeResources)) {
            expect(flat).toContain(`CONSTRAINT "${name}"`)
        }
    })

    it('creates deployment_runtime_operations with idempotency and indexes', () => {
        expect(columns(deploymentRuntimeOperations)).toEqual([
            'id',
            'deployment_id',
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
        expect(flat).toContain(
            `CONSTRAINT "deployment_runtime_operations_operation_check" CHECK ("operation" IN ('apply', 'update', 'reconcile', 'delete', 'provision_door'))`
        )
        expect(flat).toContain(
            `CONSTRAINT "deployment_runtime_operations_status_check" CHECK ("status" IN ('running', 'succeeded', 'failed', 'refused'))`
        )
        expect(flat).toContain(
            `CONSTRAINT "deployment_runtime_operations_request_hash_check" CHECK ("request_hash" ~ '^[0-9a-f]{64}$')`
        )
        expect(flat).toContain(
            `CONSTRAINT "deployment_runtime_operations_idempotency_key_check" CHECK (char_length("idempotency_key") BETWEEN 1 AND 200)`
        )
        expect(flat).toContain(
            `CONSTRAINT "deployment_runtime_operations_detail_check" CHECK ("detail" IS NULL OR jsonb_typeof("detail") = 'object')`
        )
        expect(
            indexesOf(deploymentRuntimeOperations).map((index) => [
                index.name,
                index.unique,
            ])
        ).toEqual([
            ['deployment_runtime_operations_idempotency_uidx', true],
            ['deployment_runtime_operations_deployment_started_idx', false],
            ['deployment_runtime_operations_org_status_idx', false],
        ])
        expect(flat).toContain(
            `CREATE UNIQUE INDEX IF NOT EXISTS "deployment_runtime_operations_idempotency_uidx" ON "deployment_runtime_operations" ("deployment_id", "operation", "idempotency_key")`
        )
        expect(flat).toContain(
            `CREATE INDEX IF NOT EXISTS "deployment_runtime_operations_deployment_started_idx" ON "deployment_runtime_operations" ("deployment_id", "started_at" DESC)`
        )
        expect(flat).toContain(
            `CREATE INDEX IF NOT EXISTS "deployment_runtime_operations_org_status_idx" ON "deployment_runtime_operations" ("organization_id", "status")`
        )
        expect(checksOf(deploymentRuntimeOperations)).toHaveLength(6)
        for (const name of checksOf(deploymentRuntimeOperations)) {
            expect(flat).toContain(`CONSTRAINT "${name}"`)
        }
    })

    it('creates cluster-scoped runtime_door_provisionings without organization', () => {
        expect(columns(runtimeDoorProvisionings)).toEqual([
            'id',
            'provider',
            'cluster_id',
            'namespace',
            'resource_kind',
            'resource_name',
            'external_uid',
            'external_generation',
            'external_version',
            'spec_hash',
            'status',
            'last_error',
            'refusal_code',
            'dependency',
            'manual_path',
            'last_synced_at',
            'revision',
            'created_at',
            'updated_at',
        ])
        expect(columns(runtimeDoorProvisionings)).not.toContain(
            'organization_id'
        )
        expect(flat).toContain(
            `CONSTRAINT "runtime_door_provisionings_resource_kind_check" CHECK ("resource_kind" IN ('daemonset', 'configmap', 'host_volume'))`
        )
        expect(flat).toContain(
            `CONSTRAINT "runtime_door_provisionings_status_check" CHECK ("status" IN ('pending', 'provisioned', 'active', 'failed', 'deleted', 'unknown', 'refused'))`
        )
        expect(flat).toContain(
            `CONSTRAINT "runtime_door_provisionings_refusal_check" CHECK ("status" NOT IN ('refused', 'failed') OR "refusal_code" IS NOT NULL)`
        )
        expect(
            indexesOf(runtimeDoorProvisionings).map((index) => [
                index.name,
                index.unique,
                index.columns,
            ])
        ).toEqual([
            [
                'runtime_door_provisionings_external_identity_uidx',
                true,
                [
                    'provider',
                    'cluster_id',
                    'namespace',
                    'resource_kind',
                    'resource_name',
                ],
            ],
            [
                'runtime_door_provisionings_provider_status_idx',
                false,
                ['provider', 'status'],
            ],
        ])
        expect(checksOf(runtimeDoorProvisionings)).toHaveLength(9)
        for (const name of checksOf(runtimeDoorProvisionings)) {
            expect(flat).toContain(`CONSTRAINT "${name}"`)
        }
    })

    it('stores no secrets, kubeconfig, token or environment columns', () => {
        const allColumns = [
            ...columns(deploymentRuntimeResources),
            ...columns(deploymentRuntimeOperations),
            ...columns(runtimeDoorProvisionings),
        ]
        for (const column of allColumns) {
            expect(column).not.toMatch(
                /secret|token|kubeconfig|password|credential|env|authorization|cert/i
            )
        }
    })
})
