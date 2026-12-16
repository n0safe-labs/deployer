import { readFileSync } from 'node:fs'

import { getTableName } from 'drizzle-orm'
import { getTableConfig } from 'drizzle-orm/pg-core'
import { describe, expect, it } from 'vitest'

import { GLOBAL_MIGRATIONS_DIR, listGlobalMigrations } from '../../migrations'
import { SHARED_TABLES, TABLE_OWNERSHIP } from '../../ownership/table-ownership'

import { runtimeCapabilityPolicies } from './capability-policy'

/** Whitespace-insensitive view, for assertions that span formatting. */
const flat = (sql: string): string => sql.replace(/\s+/g, ' ').trim()

const NOTIFY_TABLES = [
    'feature_flags',
    'deployments',
    'deployment_manifests',
    'runtime_capability_policies',
    'environment_variables',
] as const

const migration = listGlobalMigrations(GLOBAL_MIGRATIONS_DIR).find(
    (candidate) => candidate.name.endsWith('_0268_runtime_capability_policy')
)
if (migration === undefined) {
    throw new Error('migration 0268_runtime_capability_policy is missing')
}
const sql = readFileSync(migration.sqlPath, 'utf8')
const flattened = flat(sql)

describe('0268 runtime capability policy migration', () => {
    it('creates the policy table and unique scope index idempotently', () => {
        expect(sql).toContain(
            'CREATE TABLE IF NOT EXISTS "runtime_capability_policies"'
        )
        expect(sql.match(/CREATE TABLE/g)).toHaveLength(1)
        expect(sql.match(/CREATE TABLE IF NOT EXISTS/g)).toHaveLength(1)
        expect(sql).toContain('runtime_capability_policies_org_scope_uidx')
        expect(sql).toMatch(
            /CREATE UNIQUE INDEX IF NOT EXISTS "runtime_capability_policies_org_scope_uidx"/
        )
    })

    it('declares revision, scope coherence and jsonb array checks', () => {
        for (const constraint of [
            'runtime_capability_policies_scope_kind_check',
            'runtime_capability_policies_revision_check',
            'runtime_capability_policies_scope_check',
            'runtime_capability_policies_allowed_features_array_check',
            'runtime_capability_policies_denied_procedures_array_check',
            'runtime_capability_policies_allowed_scopes_array_check',
        ]) {
            expect(sql).toContain(`CONSTRAINT "${constraint}"`)
        }
        expect(sql).toContain('CHECK ("revision" >= 1)')
        expect(flattened).toContain(
            'jsonb_typeof("allowed_features") = \'array\''
        )
        expect(flattened).toContain(
            'jsonb_typeof("denied_procedures") = \'array\''
        )
        expect(flattened).toContain(
            'jsonb_typeof("allowed_scopes") = \'array\''
        )
    })

    it('installs the idempotent runtime app notify function', () => {
        expect(flattened).toContain(
            'CREATE OR REPLACE FUNCTION "deployer_notify_runtime_app_change"()'
        )
        expect(flattened).toContain('RETURNS trigger')
        expect(flattened).toContain('LANGUAGE plpgsql')
        expect(sql).toContain(
            "PERFORM pg_notify('deployer_runtime_app_changes', TG_TABLE_NAME);"
        )
        expect(sql).toContain('LISTEN deployer_runtime_app_changes')
    })

    it('attaches statement-level triggers to all five source tables', () => {
        expect(flattened.match(/CREATE TRIGGER/g)).toHaveLength(
            NOTIFY_TABLES.length
        )
        for (const table of NOTIFY_TABLES) {
            const trigger = `runtime_app_change_notify_${table}`
            expect(flattened).toContain(
                `DROP TRIGGER IF EXISTS "${trigger}" ON "${table}";`
            )
            expect(flattened).toContain(
                `CREATE TRIGGER "${trigger}" AFTER INSERT OR UPDATE OR DELETE ON "${table}" FOR EACH STATEMENT EXECUTE FUNCTION "deployer_notify_runtime_app_change"();`
            )
        }
        expect(
            sql.indexOf(
                'CREATE TABLE IF NOT EXISTS "runtime_capability_policies"'
            )
        ).toBeLessThan(
            sql.indexOf(
                'CREATE TRIGGER "runtime_app_change_notify_runtime_capability_policies"'
            )
        )
    })
})

describe('runtime capability policy Drizzle schema', () => {
    const config = getTableConfig(runtimeCapabilityPolicies)

    it('matches the SQL table and column names', () => {
        expect(getTableName(runtimeCapabilityPolicies)).toBe(
            'runtime_capability_policies'
        )
        expect(config.columns.map((column) => column.name).sort()).toEqual(
            [
                'allowed_features',
                'allowed_scopes',
                'created_at',
                'deployment_id',
                'denied_procedures',
                'id',
                'organization_id',
                'project_id',
                'revision',
                'scope_kind',
                'scope_ref',
                'updated_at',
                'updated_by',
            ].sort()
        )
        expect(runtimeCapabilityPolicies.allowedFeatures.name).toBe(
            'allowed_features'
        )
        expect(runtimeCapabilityPolicies.deniedProcedures.name).toBe(
            'denied_procedures'
        )
        expect(runtimeCapabilityPolicies.allowedScopes.name).toBe(
            'allowed_scopes'
        )
        expect(runtimeCapabilityPolicies.organizationId.name).toBe(
            'organization_id'
        )
        expect(runtimeCapabilityPolicies.scopeKind.name).toBe('scope_kind')
        expect(runtimeCapabilityPolicies.scopeRef.name).toBe('scope_ref')
        expect(runtimeCapabilityPolicies.projectId.name).toBe('project_id')
        expect(runtimeCapabilityPolicies.deploymentId.name).toBe(
            'deployment_id'
        )
        expect(runtimeCapabilityPolicies.revision.name).toBe('revision')
    })

    it('declares the unique index and named checks', () => {
        const indexes = config.indexes.map((index) => ({
            name: index.config.name,
            unique: index.config.unique,
        }))
        expect(indexes).toContainEqual({
            name: 'runtime_capability_policies_org_scope_uidx',
            unique: true,
        })
        expect(config.checks.map((check) => check.name).sort()).toEqual(
            [
                'runtime_capability_policies_allowed_features_array_check',
                'runtime_capability_policies_allowed_scopes_array_check',
                'runtime_capability_policies_denied_procedures_array_check',
                'runtime_capability_policies_revision_check',
                'runtime_capability_policies_scope_check',
                'runtime_capability_policies_scope_kind_check',
            ].sort()
        )
    })
})

describe('runtime capability policy ownership', () => {
    it('is BFF-owned with runtime read access for the app policy endpoint', () => {
        expect(TABLE_OWNERSHIP.runtime_capability_policies).toBe('bff')
        for (const table of [
            'runtime_capability_policies',
            'feature_flags',
        ] as const) {
            const shared = SHARED_TABLES.find((entry) => entry.table === table)
            expect(shared, `${table} must be shared`).toBeDefined()
            expect(shared?.writer).toBe('bff')
            expect(shared?.readers).toContain('runtime')
            expect(shared?.reason.length ?? 0).toBeGreaterThan(40)
        }
    })
})
