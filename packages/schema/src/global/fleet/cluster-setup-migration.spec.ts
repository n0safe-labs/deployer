import { readFileSync } from 'node:fs'

import { getTableConfig } from 'drizzle-orm/pg-core'
import { describe, expect, it } from 'vitest'

import { GLOBAL_MIGRATIONS_DIR, listGlobalMigrations } from '../../migrations'

import {
    clusterJoinCapabilities,
    clusterSetupSigningKeys,
    clusterSpecRevisions,
} from './cluster-setup'

const migrations = listGlobalMigrations(GLOBAL_MIGRATIONS_DIR)
const migration = migrations.find((candidate) =>
    candidate.name.endsWith('_0393_cluster_setup')
)
const rawSql =
    migration === undefined ? '' : readFileSync(migration.sqlPath, 'utf8')
const flat = rawSql.replace(/\s+/g, ' ').trim()

const tableConfig = (table: Parameters<typeof getTableConfig>[0]) =>
    getTableConfig(table)
const columnsOf = (table: Parameters<typeof getTableConfig>[0]) =>
    tableConfig(table).columns.map((column) => ({
        name: column.name,
        notNull: column.notNull,
        hasDefault: column.hasDefault,
        dataType: column.dataType,
    }))
const columnNamesOf = (table: Parameters<typeof getTableConfig>[0]) =>
    columnsOf(table).map((column) => column.name)
const checkNamesOf = (table: Parameters<typeof getTableConfig>[0]) =>
    tableConfig(table).checks.map((entry) => entry.name)
const indexNamesOf = (table: Parameters<typeof getTableConfig>[0]) =>
    tableConfig(table).indexes.map((entry) => entry.config.name)

describe('0393 cluster setup migration', () => {
    it('ships in global order at slot 0393 with unique migration names', () => {
        expect(migration).toBeDefined()
        expect(migration?.name).toBe('20261216023400_0393_cluster_setup')
        expect(rawSql).toContain('--> statement-breakpoint')
        expect(rawSql).toContain('CREATE TABLE IF NOT EXISTS')
        expect(rawSql).toContain('CREATE INDEX IF NOT EXISTS')
        expect(rawSql).toContain('CREATE UNIQUE INDEX IF NOT EXISTS')
        const names = migrations.map((candidate) => candidate.name)
        expect(new Set(names).size).toBe(names.length)
        expect(names).toEqual([...names].sort((a, b) => a.localeCompare(b)))
        const of = (suffix: string) =>
            names.findIndex((name) => name.endsWith(suffix))
        const slot = of('_0393_cluster_setup')
        expect(slot).toBeGreaterThanOrEqual(0)
        expect(slot).toBeGreaterThan(of('_0384_audit_org_attribution'))
        const next = of('_0400_dr_replication')
        expect(next === -1 || slot < next).toBe(true)
    })

    it('creates the three tables with revision, capability, key and policy constraints', () => {
        for (const table of [
            'cluster_spec_revisions',
            'cluster_join_capabilities',
            'cluster_setup_signing_keys',
        ]) {
            expect(flat).toContain(`CREATE TABLE IF NOT EXISTS "${table}"`)
        }
        expect(flat).toContain(
            'CREATE UNIQUE INDEX IF NOT EXISTS "cluster_spec_revisions_cluster_revision_uidx" ON "cluster_spec_revisions" ("cluster_id", "revision")'
        )
        expect(flat).toContain(
            'CREATE INDEX IF NOT EXISTS "cluster_spec_revisions_cluster_revision_idx" ON "cluster_spec_revisions" ("cluster_id", "revision" DESC)'
        )
        expect(flat).toContain(
            'CREATE UNIQUE INDEX IF NOT EXISTS "cluster_join_capabilities_jti_uidx" ON "cluster_join_capabilities" ("jti")'
        )
        expect(flat).toContain(
            'CREATE UNIQUE INDEX IF NOT EXISTS "cluster_join_capabilities_token_hash_uidx" ON "cluster_join_capabilities" ("token_hash")'
        )
        expect(flat).toContain(
            'CREATE INDEX IF NOT EXISTS "cluster_join_capabilities_cluster_status_idx" ON "cluster_join_capabilities" ("cluster_id", "status")'
        )
        expect(flat).toContain(
            'CREATE INDEX IF NOT EXISTS "cluster_join_capabilities_expires_at_idx" ON "cluster_join_capabilities" ("expires_at")'
        )
        expect(flat).toContain(
            'CREATE UNIQUE INDEX IF NOT EXISTS "cluster_setup_signing_keys_kid_uidx" ON "cluster_setup_signing_keys" ("kid")'
        )
        expect(flat).toContain(
            'CREATE INDEX IF NOT EXISTS "cluster_setup_signing_keys_status_idx" ON "cluster_setup_signing_keys" ("status")'
        )
        expect(flat).toContain(
            `CONSTRAINT "cluster_spec_revisions_revision_check" CHECK ("revision" >= 1)`
        )
        expect(flat).toContain(
            `CONSTRAINT "cluster_spec_revisions_name_check" CHECK (char_length("name") >= 1)`
        )
        expect(flat).toContain(
            `CONSTRAINT "cluster_spec_revisions_database_mode_check" CHECK ("database_mode" IN ('managed', 'external', 'unknown'))`
        )
        expect(flat).toContain(
            `CONSTRAINT "cluster_spec_revisions_founder_addrs_check" CHECK (jsonb_typeof("founder_addrs") = 'array')`
        )
        expect(flat).toContain(
            `CONSTRAINT "cluster_spec_revisions_role_policy_check" CHECK (jsonb_typeof("role_policy") = 'object')`
        )
        expect(flat).toContain(
            `CONSTRAINT "cluster_spec_revisions_spec_hash_check" CHECK ("spec_hash" ~ '^[0-9a-f]{64}$')`
        )
        expect(flat).toContain(
            `CONSTRAINT "cluster_join_capabilities_role_cap_check" CHECK ("role_cap" IN ('worker', 'manager'))`
        )
        expect(flat).toContain(
            `CONSTRAINT "cluster_join_capabilities_status_check" CHECK ("status" IN ('issued', 'used', 'revoked', 'expired'))`
        )
        expect(flat).toContain(
            `CONSTRAINT "cluster_join_capabilities_spec_revision_check" CHECK ("spec_revision" >= 1)`
        )
        expect(flat).toContain(
            `CONSTRAINT "cluster_join_capabilities_founder_addrs_check" CHECK (jsonb_typeof("founder_addrs") = 'array')`
        )
        expect(flat).toContain(
            `CONSTRAINT "cluster_join_capabilities_token_hash_check" CHECK ("token_hash" ~ '^[0-9a-f]{64}$')`
        )
        expect(flat).toContain(
            `CONSTRAINT "cluster_setup_signing_keys_status_check" CHECK ("status" IN ('active', 'previous', 'revoked'))`
        )
        expect(flat).toContain(`"algorithm" text DEFAULT 'Ed25519' NOT NULL`)
        expect(flat).toContain(`"private_key_pem" text NOT NULL`)
    })

    it('seals signing key PEMs through encryptedText and stores no raw private key in the migration', () => {
        const privateKeyColumn = columnsOf(clusterSetupSigningKeys).find(
            (column) => column.name === 'private_key_pem'
        )
        expect(privateKeyColumn).toMatchObject({
            notNull: true,
            dataType: 'custom',
        })
        expect(rawSql).not.toMatch(/BEGIN [A-Z ]*PRIVATE KEY/)
        const rawCodeOrSecretColumns = [
            ...columnNamesOf(clusterSpecRevisions),
            ...columnNamesOf(clusterJoinCapabilities),
            ...columnNamesOf(clusterSetupSigningKeys),
        ].filter((name) =>
            /^(code|raw_code|join_code|secret|password|token)$/i.test(name)
        )
        expect(rawCodeOrSecretColumns).toEqual([])
    })

    it('mirrors every Drizzle table, column, check and index', () => {
        expect(
            [
                clusterSpecRevisions,
                clusterJoinCapabilities,
                clusterSetupSigningKeys,
            ].map((table) => tableConfig(table).name)
        ).toEqual([
            'cluster_spec_revisions',
            'cluster_join_capabilities',
            'cluster_setup_signing_keys',
        ])
        expect(columnNamesOf(clusterSpecRevisions)).toEqual([
            'id',
            'cluster_id',
            'revision',
            'name',
            'founder_addrs',
            'database_mode',
            'dashboard_enabled',
            'role_policy',
            'spec_hash',
            'signature',
            'signed_at',
            'created_by',
            'created_at',
        ])
        expect(columnNamesOf(clusterJoinCapabilities)).toEqual([
            'id',
            'jti',
            'cluster_id',
            'spec_revision',
            'role_cap',
            'founder_addrs',
            'token_hash',
            'status',
            'expires_at',
            'used_at',
            'used_by_node_id',
            'issued_by',
            'created_at',
            'metadata',
        ])
        expect(columnNamesOf(clusterSetupSigningKeys)).toEqual([
            'id',
            'kid',
            'algorithm',
            'public_key_jwk',
            'private_key_pem',
            'status',
            'created_at',
            'rotated_at',
        ])
        expect(checkNamesOf(clusterSpecRevisions)).toEqual(
            expect.arrayContaining([
                'cluster_spec_revisions_revision_check',
                'cluster_spec_revisions_name_check',
                'cluster_spec_revisions_database_mode_check',
                'cluster_spec_revisions_founder_addrs_check',
                'cluster_spec_revisions_role_policy_check',
                'cluster_spec_revisions_spec_hash_check',
            ])
        )
        expect(checkNamesOf(clusterJoinCapabilities)).toEqual(
            expect.arrayContaining([
                'cluster_join_capabilities_role_cap_check',
                'cluster_join_capabilities_status_check',
                'cluster_join_capabilities_spec_revision_check',
                'cluster_join_capabilities_founder_addrs_check',
                'cluster_join_capabilities_token_hash_check',
            ])
        )
        expect(checkNamesOf(clusterSetupSigningKeys)).toEqual(
            expect.arrayContaining(['cluster_setup_signing_keys_status_check'])
        )
        expect(indexNamesOf(clusterSpecRevisions)).toEqual(
            expect.arrayContaining([
                'cluster_spec_revisions_cluster_revision_uidx',
                'cluster_spec_revisions_cluster_revision_idx',
            ])
        )
        expect(indexNamesOf(clusterJoinCapabilities)).toEqual(
            expect.arrayContaining([
                'cluster_join_capabilities_jti_uidx',
                'cluster_join_capabilities_token_hash_uidx',
                'cluster_join_capabilities_cluster_status_idx',
                'cluster_join_capabilities_expires_at_idx',
            ])
        )
        expect(indexNamesOf(clusterSetupSigningKeys)).toEqual(
            expect.arrayContaining([
                'cluster_setup_signing_keys_kid_uidx',
                'cluster_setup_signing_keys_status_idx',
            ])
        )
    })
})
