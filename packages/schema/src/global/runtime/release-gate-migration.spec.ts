import { readFileSync } from 'node:fs'

import { getTableConfig } from 'drizzle-orm/pg-core'
import { describe, expect, it } from 'vitest'

import { GLOBAL_MIGRATIONS_DIR, listGlobalMigrations } from '../../migrations'

import {
    releaseGateRuns,
    trafficShadowPolicies,
    trafficShadowStates,
} from './release-gate'

const migrations = listGlobalMigrations(GLOBAL_MIGRATIONS_DIR)
const migration = migrations.find((candidate) =>
    candidate.name.endsWith('_0389_release_gate')
)
const rawSql =
    migration === undefined ? '' : readFileSync(migration.sqlPath, 'utf8')
const flat = rawSql.replace(/\s+/g, ' ').trim()

const runsConfig = getTableConfig(releaseGateRuns)
const policiesConfig = getTableConfig(trafficShadowPolicies)
const statesConfig = getTableConfig(trafficShadowStates)

const columnNames = (config: { columns: { name: string }[] }) =>
    config.columns.map((column) => column.name)
const checkNames = (config: { checks: { name: string }[] }) =>
    config.checks.map((entry) => entry.name)
const indexNames = (config: { indexes: { config: { name?: string } }[] }) =>
    config.indexes.map((entry) => entry.config.name)

describe('0389 release gate migration', () => {
    it('ships in the global migration chain with ordered unique names', () => {
        expect(migration?.name).toBe('20261216023000_0389_release_gate')
        expect(rawSql).toContain('--> statement-breakpoint')
        const names = migrations.map((candidate) => candidate.name)
        expect(new Set(names).size).toBe(names.length)
        expect(names).toEqual([...names].sort((a, b) => a.localeCompare(b)))
    })

    it('creates all three tables idempotently with tenant and honesty checks', () => {
        expect(flat).toContain('CREATE TABLE IF NOT EXISTS "release_gate_runs"')
        expect(flat).toContain(
            'CREATE TABLE IF NOT EXISTS "traffic_shadow_policies"'
        )
        expect(flat).toContain(
            'CREATE TABLE IF NOT EXISTS "traffic_shadow_states"'
        )
        expect(flat).toContain(
            `CONSTRAINT "release_gate_runs_status_check" CHECK ("status" IN ('pending', 'running', 'passed', 'failed', 'refused', 'not_configured'))`
        )
        expect(flat).toContain(
            `CONSTRAINT "traffic_shadow_policies_sample_percent_check" CHECK ("sample_percent" BETWEEN 1 AND 100)`
        )
        expect(flat).toContain(
            `CONSTRAINT "traffic_shadow_states_status_check" CHECK ("status" IN ('disabled', 'configured', 'refused', 'unknown', 'observed'))`
        )
        expect(flat).toContain(
            `CONSTRAINT "traffic_shadow_states_descriptor_check" CHECK ("status" <> 'configured' OR "descriptor" IS NOT NULL)`
        )
    })

    it('creates the lookup indexes and unique keys', () => {
        expect(flat).toContain(
            'CREATE INDEX IF NOT EXISTS "release_gate_runs_deployment_created_idx" ON "release_gate_runs" ("organization_id", "deployment_id", "created_at")'
        )
        expect(flat).toContain(
            'CREATE INDEX IF NOT EXISTS "release_gate_runs_service_status_idx" ON "release_gate_runs" ("organization_id", "service_id", "status")'
        )
        expect(flat).toContain(
            'CREATE UNIQUE INDEX IF NOT EXISTS "traffic_shadow_policies_org_service_env_uidx" ON "traffic_shadow_policies" ("organization_id", "service_id", "environment")'
        )
        expect(flat).toContain(
            'CREATE UNIQUE INDEX IF NOT EXISTS "traffic_shadow_states_org_service_env_uidx" ON "traffic_shadow_states" ("organization_id", "service_id", "environment")'
        )
        expect(flat).toContain(
            'CREATE INDEX IF NOT EXISTS "traffic_shadow_states_policy_idx" ON "traffic_shadow_states" ("policy_id")'
        )
    })

    it('mirrors every Drizzle column, check and index', () => {
        expect(columnNames(runsConfig)).toEqual(
            expect.arrayContaining([
                'id',
                'organization_id',
                'project_id',
                'deployment_id',
                'service_id',
                'environment',
                'status',
                'candidate',
                'checks',
                'refusal_code',
                'error',
                'started_at',
                'finished_at',
                'duration_ms',
                'actor_id',
                'created_at',
                'updated_at',
            ])
        )
        expect(checkNames(runsConfig)).toEqual(
            expect.arrayContaining([
                'release_gate_runs_status_check',
                'release_gate_runs_environment_check',
                'release_gate_runs_candidate_object_check',
                'release_gate_runs_checks_array_check',
                'release_gate_runs_duration_check',
                'release_gate_runs_refusal_check',
            ])
        )
        expect(indexNames(runsConfig)).toEqual(
            expect.arrayContaining([
                'release_gate_runs_deployment_created_idx',
                'release_gate_runs_service_status_idx',
            ])
        )

        expect(columnNames(policiesConfig)).toEqual(
            expect.arrayContaining([
                'id',
                'organization_id',
                'project_id',
                'service_id',
                'environment',
                'enabled',
                'candidate',
                'sample_percent',
                'header_matches',
                'methods',
                'path_prefix',
                'updated_by',
                'created_at',
                'updated_at',
            ])
        )
        expect(checkNames(policiesConfig)).toEqual(
            expect.arrayContaining([
                'traffic_shadow_policies_environment_check',
                'traffic_shadow_policies_sample_percent_check',
                'traffic_shadow_policies_candidate_object_check',
                'traffic_shadow_policies_header_matches_object_check',
                'traffic_shadow_policies_methods_array_check',
                'traffic_shadow_policies_path_prefix_check',
            ])
        )
        expect(indexNames(policiesConfig)).toEqual(
            expect.arrayContaining([
                'traffic_shadow_policies_org_service_env_uidx',
                'traffic_shadow_policies_org_service_idx',
            ])
        )

        expect(columnNames(statesConfig)).toEqual(
            expect.arrayContaining([
                'id',
                'organization_id',
                'project_id',
                'service_id',
                'environment',
                'policy_id',
                'enabled',
                'status',
                'descriptor',
                'refusal_code',
                'refusal_reason',
                'dependency',
                'manual_path',
                'mirrored_requests',
                'total_requests',
                'window_started_at',
                'window_ended_at',
                'observed_at',
                'created_at',
                'updated_at',
            ])
        )
        expect(checkNames(statesConfig)).toEqual(
            expect.arrayContaining([
                'traffic_shadow_states_status_check',
                'traffic_shadow_states_environment_check',
                'traffic_shadow_states_mirrored_requests_check',
                'traffic_shadow_states_total_requests_check',
                'traffic_shadow_states_counts_order_check',
                'traffic_shadow_states_descriptor_check',
                'traffic_shadow_states_refusal_check',
            ])
        )
        expect(indexNames(statesConfig)).toEqual(
            expect.arrayContaining([
                'traffic_shadow_states_org_service_env_uidx',
                'traffic_shadow_states_policy_idx',
            ])
        )
    })
})
