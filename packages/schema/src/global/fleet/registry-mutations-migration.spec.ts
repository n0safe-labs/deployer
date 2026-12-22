import { readFileSync } from 'node:fs'

import { getTableConfig } from 'drizzle-orm/pg-core'
import { describe, expect, it } from 'vitest'

import { GLOBAL_MIGRATIONS_DIR, listGlobalMigrations } from '../../migrations'

import {
    registryMutationOperations,
    registryTagPolicies,
} from './registry-mutations'

const migrations = listGlobalMigrations(GLOBAL_MIGRATIONS_DIR)
const migration = migrations.find((candidate) =>
    candidate.name.endsWith('_0362_registry_mutations')
)
const rawSql =
    migration === undefined ? '' : readFileSync(migration.sqlPath, 'utf8')
const flat = rawSql.replace(/\s+/g, ' ').trim()

const operationConfig = getTableConfig(registryMutationOperations)
const policyConfig = getTableConfig(registryTagPolicies)

const columnsOf = (config: typeof operationConfig) =>
    config.columns.map((column) => ({
        name: column.name,
        notNull: column.notNull,
        hasDefault: column.hasDefault,
        dataType: column.dataType,
    }))
const checksOf = (config: typeof operationConfig) =>
    config.checks.map((entry) => entry.name)
const indexNamesOf = (config: typeof operationConfig) =>
    config.indexes.map((entry) => entry.config.name)

describe('0362 registry mutations migration', () => {
    it('ships at slot 0362 in ordered, unique global migration order', () => {
        expect(migration?.name).toBe('20261216020300_0362_registry_mutations')
        expect(rawSql).toContain('--> statement-breakpoint')
        const names = migrations.map((candidate) => candidate.name)
        expect(new Set(names).size).toBe(names.length)
        expect(names).toEqual([...names].sort((a, b) => a.localeCompare(b)))
        const slot = names.findIndex((name) =>
            name.endsWith('_0362_registry_mutations')
        )
        const later = names.findIndex((name) =>
            name.endsWith('_0363_audit_siem_sinks')
        )
        expect(slot).toBeGreaterThanOrEqual(0)
        expect(later).toBeGreaterThan(slot)
    })

    it('creates both tables idempotently with mutation/status and tenant checks', () => {
        expect(flat).toContain(
            'CREATE TABLE IF NOT EXISTS "registry_mutation_operations"'
        )
        expect(flat).toContain(
            'CREATE TABLE IF NOT EXISTS "registry_tag_policies"'
        )
        expect(flat).toContain('"organization_id" text NOT NULL')
        expect(flat).toContain('"registry_id" uuid NOT NULL')
        expect(flat).toContain('"idempotency_key" text NOT NULL')
        expect(flat).toContain('"request_hash" text NOT NULL')
        expect(flat).toContain('"actor_id" text NOT NULL')
        expect(flat).toContain('"target_repository" text,')
        expect(flat).toContain('"media_type" text,')
        expect(flat).toContain('"schema_media_type" text,')
        expect(flat).toContain(
            '"referrers_checked" boolean DEFAULT false NOT NULL'
        )
        expect(flat).toContain('"has_referrers" boolean DEFAULT false NOT NULL')
        expect(flat).toContain('"immutable" boolean DEFAULT false NOT NULL')
        expect(flat).toContain('"protected" boolean DEFAULT false NOT NULL')
        expect(flat).toContain('"repository_pattern" text NOT NULL')
        expect(flat).toContain(
            `"protected_tags" jsonb DEFAULT '[]'::jsonb NOT NULL`
        )
        expect(flat).not.toMatch(/"password"\s+text/)
        expect(flat).not.toMatch(/"token"\s+text/)
        expect(flat).toContain(
            `CONSTRAINT "registry_mutation_operations_action_check" CHECK ("action" IN ('delete_tag', 'delete_manifest', 'retag', 'copy'))`
        )
        expect(flat).toContain(
            `CONSTRAINT "registry_mutation_operations_status_check" CHECK ("status" IN ('pending', 'succeeded', 'failed', 'refused', 'partial'))`
        )
        expect(flat).toContain(
            `CONSTRAINT "registry_mutation_operations_request_hash_check" CHECK ("request_hash" ~ '^[0-9a-f]{64}$')`
        )
        expect(flat).toContain(
            'CONSTRAINT "registry_mutation_operations_referrers_flag_check" CHECK (NOT "has_referrers" OR "referrers_checked")'
        )
        expect(flat).toContain(
            'CONSTRAINT "registry_mutation_operations_finished_check" CHECK'
        )
        expect(flat).toContain(
            'CONSTRAINT "registry_mutation_operations_detail_check" CHECK ("detail" IS NULL OR char_length("detail") <= 2048)'
        )
        expect(flat).toContain(
            'CONSTRAINT "registry_tag_policies_protected_tags_array_check" CHECK (jsonb_typeof("protected_tags") = \'array\')'
        )
        expect(flat).toContain(
            'CONSTRAINT "registry_tag_policies_protected_tags_length_check" CHECK (jsonb_array_length("protected_tags") BETWEEN 1 AND 200)'
        )
    })

    it('creates idempotency, repository/status/tenant indexes and policy uniqueness', () => {
        expect(flat).toContain(
            'CREATE UNIQUE INDEX IF NOT EXISTS "registry_mutation_operations_idempotency_uidx" ON "registry_mutation_operations" ("organization_id", "registry_id", "action", "idempotency_key")'
        )
        expect(flat).toContain(
            'CREATE INDEX IF NOT EXISTS "registry_mutation_operations_registry_repository_created_idx" ON "registry_mutation_operations" ("organization_id", "registry_id", "repository", "created_at" DESC)'
        )
        expect(flat).toContain(
            'CREATE INDEX IF NOT EXISTS "registry_mutation_operations_status_created_idx" ON "registry_mutation_operations" ("organization_id", "status", "created_at" DESC)'
        )
        expect(flat).toContain(
            'CREATE INDEX IF NOT EXISTS "registry_mutation_operations_org_created_idx" ON "registry_mutation_operations" ("organization_id", "created_at" DESC)'
        )
        expect(flat).toContain(
            'CREATE UNIQUE INDEX IF NOT EXISTS "registry_tag_policies_org_registry_pattern_uidx" ON "registry_tag_policies" ("organization_id", "registry_id", "repository_pattern")'
        )
        expect(flat).toContain(
            'CREATE INDEX IF NOT EXISTS "registry_tag_policies_org_registry_idx" ON "registry_tag_policies" ("organization_id", "registry_id")'
        )
    })

    it('mirrors every column, check and index in Drizzle', () => {
        const columns = columnsOf(operationConfig)
        for (const name of [
            'id',
            'organization_id',
            'registry_id',
            'host',
            'repository',
            'source_reference',
            'tag',
            'digest',
            'resolved_digest',
            'media_type',
            'schema_media_type',
            'action',
            'target_host',
            'target_registry_id',
            'target_repository',
            'target_tag',
            'target_reference',
            'status',
            'idempotency_key',
            'request_hash',
            'actor_id',
            'dependency',
            'refusal_code',
            'detail',
            'error',
            'retry_after_seconds',
            'referrers_checked',
            'has_referrers',
            'immutable',
            'protected',
            'started_at',
            'finished_at',
            'created_at',
        ]) {
            expect(columns.map((entry) => entry.name)).toContain(name)
        }
        expect(columns.find((entry) => entry.name === 'status')).toMatchObject({
            notNull: true,
            hasDefault: true,
        })
        expect(
            columns.find((entry) => entry.name === 'finished_at')?.notNull
        ).toBe(false)
        expect(
            columns.find((entry) => entry.name === 'has_referrers')
        ).toMatchObject({ notNull: true, hasDefault: true })
        expect(
            columns.find((entry) => entry.name === 'retry_after_seconds')
                ?.dataType
        ).toBe('number int32')
        expect(checksOf(operationConfig)).toEqual(
            expect.arrayContaining([
                'registry_mutation_operations_action_check',
                'registry_mutation_operations_status_check',
                'registry_mutation_operations_organization_id_check',
                'registry_mutation_operations_request_hash_check',
                'registry_mutation_operations_detail_check',
                'registry_mutation_operations_error_check',
                'registry_mutation_operations_retry_after_seconds_check',
                'registry_mutation_operations_referrers_flag_check',
                'registry_mutation_operations_finished_check',
            ])
        )
        expect(indexNamesOf(operationConfig)).toEqual(
            expect.arrayContaining([
                'registry_mutation_operations_idempotency_uidx',
                'registry_mutation_operations_registry_repository_created_idx',
                'registry_mutation_operations_status_created_idx',
                'registry_mutation_operations_org_created_idx',
            ])
        )

        const policyColumns = columnsOf(policyConfig)
        for (const name of [
            'id',
            'organization_id',
            'registry_id',
            'repository_pattern',
            'protected_tags',
            'prevent_delete',
            'prevent_overwrite',
            'enabled',
            'created_by',
            'updated_by',
            'created_at',
            'updated_at',
        ]) {
            expect(policyColumns.map((entry) => entry.name)).toContain(name)
        }
        expect(
            policyColumns.find((entry) => entry.name === 'protected_tags')
        ).toMatchObject({
            notNull: true,
            hasDefault: true,
            dataType: 'object json',
        })
        expect(
            policyColumns.find((entry) => entry.name === 'prevent_delete')
        ).toMatchObject({ notNull: true, hasDefault: true })
        expect(checksOf(policyConfig)).toEqual(
            expect.arrayContaining([
                'registry_tag_policies_organization_id_check',
                'registry_tag_policies_repository_pattern_check',
                'registry_tag_policies_protected_tags_array_check',
                'registry_tag_policies_protected_tags_length_check',
                'registry_tag_policies_created_by_check',
                'registry_tag_policies_updated_by_check',
            ])
        )
        expect(indexNamesOf(policyConfig)).toEqual(
            expect.arrayContaining([
                'registry_tag_policies_org_registry_pattern_uidx',
                'registry_tag_policies_org_registry_idx',
            ])
        )
    })
})
