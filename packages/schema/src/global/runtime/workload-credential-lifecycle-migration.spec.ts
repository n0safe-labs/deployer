import { readFileSync } from 'node:fs'

import { getTableName } from 'drizzle-orm'
import { getTableConfig } from 'drizzle-orm/pg-core'
import { describe, expect, it } from 'vitest'

import { GLOBAL_MIGRATIONS_DIR, listGlobalMigrations } from '../../migrations'

import {
    workloadCredentialEvents,
    workloadCredentialNodeSyncs,
    workloadCredentialsLifecycle,
} from './workload-credential-lifecycle'

const flat = (sql: string): string => sql.replace(/\s+/g, ' ').trim()

const migration = listGlobalMigrations(GLOBAL_MIGRATIONS_DIR).find(
    (candidate) =>
        candidate.name === '20261216004900_0288_workload_credential_lifecycle'
)
if (migration === undefined) {
    throw new Error('migration 0288_workload_credential_lifecycle is missing')
}
const sql = readFileSync(migration.sqlPath, 'utf8')
const flattened = flat(sql)

describe('0288 workload credential lifecycle migration', () => {
    it('extends workload_credentials with target nodes, environment and audit columns', () => {
        for (const column of [
            'target_node_ids',
            'environment_id',
            'renewed_at',
            'rotation_reason',
            'revoked_by',
            'revoke_reason',
            'audit_request_id',
        ]) {
            expect(flattened).toContain(`ADD COLUMN IF NOT EXISTS "${column}"`)
        }
        expect(flattened).toContain(
            'SET "target_node_ids" = jsonb_build_array("node_id")'
        )
        expect(flattened).toContain(
            'CONSTRAINT "workload_credentials_target_node_ids_check"'
        )
        expect(flattened).toContain('jsonb_array_length("target_node_ids") > 0')
        expect(flattened).toContain(
            'CREATE TRIGGER "workload_credentials_fill_target_nodes_trg"'
        )
    })

    it('creates the event ledger and node sync tables idempotently', () => {
        expect(sql).toContain(
            'CREATE TABLE IF NOT EXISTS "workload_credential_events"'
        )
        expect(sql).toContain(
            'CREATE TABLE IF NOT EXISTS "workload_credential_node_syncs"'
        )
        expect(sql).not.toMatch(/CREATE TABLE "/)
        for (const eventType of [
            'issued',
            'rotated',
            'renewed',
            'revoked',
            'synced',
            'sync_failed',
        ]) {
            expect(sql).toContain(`'${eventType}'`)
        }
        for (const status of ['synced', 'failed', 'pending']) {
            expect(sql).toContain(`'${status}'`)
        }
        expect(sql).toContain(
            'CREATE UNIQUE INDEX IF NOT EXISTS "workload_credential_node_syncs_credential_node_uq"'
        )
        expect(flattened).toContain(
            'ON "workload_credential_node_syncs" ("credential_id", "node_id")'
        )
        expect(sql).not.toMatch(/"token"\s/)
        expect(sql).not.toMatch(/"plaintext"/)
    })
})

describe('workload credential lifecycle Drizzle schema', () => {
    it('matches the physical table/column names', () => {
        expect(getTableName(workloadCredentialsLifecycle)).toBe(
            'workload_credentials'
        )
        const config = getTableConfig(workloadCredentialsLifecycle)
        const columns = config.columns.map((column) => column.name)
        for (const column of [
            'credential_id',
            'token_hash',
            'organization_id',
            'project_id',
            'workload_id',
            'service_id',
            'deployment_id',
            'environment',
            'environment_id',
            'node_id',
            'target_node_ids',
            'scopes',
            'status',
            'generation',
            'issued_at',
            'expires_at',
            'rotated_from',
            'overlap_expires_at',
            'revoked_at',
            'renewed_at',
            'rotation_reason',
            'revoked_by',
            'revoke_reason',
            'audit_request_id',
            'created_by',
            'created_at',
            'updated_at',
        ]) {
            expect(columns).toContain(column)
        }
        expect(columns).not.toContain('token')
        expect(workloadCredentialsLifecycle.targetNodeIds.name).toBe(
            'target_node_ids'
        )
        expect(config.checks.map((check) => check.name)).toContain(
            'workload_credentials_target_node_ids_check'
        )
    })

    it('declares the event ledger with typed event enum check and indexes', () => {
        expect(getTableName(workloadCredentialEvents)).toBe(
            'workload_credential_events'
        )
        const config = getTableConfig(workloadCredentialEvents)
        expect(config.columns.map((column) => column.name)).toEqual(
            expect.arrayContaining([
                'id',
                'credential_id',
                'organization_id',
                'node_id',
                'event_type',
                'actor',
                'reason',
                'generation',
                'metadata',
                'audit_request_id',
                'occurred_at',
            ])
        )
        expect(config.checks.map((check) => check.name).sort()).toEqual(
            [
                'workload_credential_events_generation_check',
                'workload_credential_events_type_check',
            ].sort()
        )
        expect(config.indexes.map((index) => index.config.name)).toEqual(
            expect.arrayContaining([
                'workload_credential_events_credential_occurred_idx',
                'workload_credential_events_org_occurred_idx',
            ])
        )
    })

    it('declares the node sync table with unique credential+node index', () => {
        expect(getTableName(workloadCredentialNodeSyncs)).toBe(
            'workload_credential_node_syncs'
        )
        const config = getTableConfig(workloadCredentialNodeSyncs)
        expect(config.columns.map((column) => column.name)).toEqual(
            expect.arrayContaining([
                'id',
                'credential_id',
                'organization_id',
                'node_id',
                'target_node_id',
                'status',
                'generation',
                'synced_at',
                'error',
                'attempt',
                'created_at',
                'updated_at',
            ])
        )
        const indexes = config.indexes.map((index) => ({
            name: index.config.name,
            unique: index.config.unique,
        }))
        expect(indexes).toContainEqual({
            name: 'workload_credential_node_syncs_credential_node_uq',
            unique: true,
        })
        expect(config.checks.map((check) => check.name).sort()).toEqual(
            [
                'workload_credential_node_syncs_attempt_check',
                'workload_credential_node_syncs_generation_check',
                'workload_credential_node_syncs_status_check',
            ].sort()
        )
    })
})
