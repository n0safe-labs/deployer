import { readFileSync } from 'node:fs'

import { getTableName } from 'drizzle-orm'
import { getTableConfig } from 'drizzle-orm/pg-core'
import { describe, expect, it } from 'vitest'

import { GLOBAL_MIGRATIONS_DIR, listGlobalMigrations } from '../../migrations'

import {
    managedDatabaseRuntimeOperations,
    managedDatabaseRuntimeResources,
} from './managed-database-non-docker'
import { platformSecretVersions } from './platform-secret'
import { runtimeAppDatabaseCredentialLeases } from './runtime-app-database-credential-leases'
import { runtimeAppVolumeSnapshotOperations } from './runtime-app-native-volume-snapshots'
import {
    runtimeAppPlatformSecretBindings,
    runtimeAppStepUpProofs,
} from './runtime-app-platform-secret-bindings'
import {
    runtimeAppOwnedSecretBindings,
    runtimeAppOwnedSecrets,
} from './runtime-app-secret-write'
import {
    runtimeAppSecretGrants,
    runtimeAppSecretLeases,
} from './runtime-app-secrets'
import {
    runtimeAppVolumeBackupRuns,
    runtimeAppVolumeBackups,
} from './runtime-app-volume-backups'

const flat = (sql: string): string => sql.replace(/\s+/g, ' ').trim()

const migrations = listGlobalMigrations(GLOBAL_MIGRATIONS_DIR)

const FOLDERS = [
    '20261216012900_0328_runtime_app_volume_backups',
    '20261216013000_0329_runtime_app_secret_write_bindings',
    '20261216013100_0330_runtime_app_platform_secret_bindings',
    '20261216013200_0331_runtime_app_database_credential_leases',
    '20261216013300_0332_runtime_app_native_volume_snapshots',
] as const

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

function parseTable(sql: string, tableName: string): ParsedTable {
    const match = new RegExp(
        `CREATE TABLE IF NOT EXISTS "${tableName}" \\(([\\s\\S]*?)\\n\\);`
    ).exec(sql)
    if (match === null) {
        throw new Error(`CREATE TABLE for ${tableName} is missing`)
    }
    const body = match[1] ?? ''
    return {
        columns: Array.from(
            body.matchAll(/^\s*"([a-z0-9_]+)"/gm),
            (columnMatch) => columnMatch[1] ?? ''
        ).sort(),
        checks: Array.from(
            body.matchAll(/CONSTRAINT "([a-z0-9_]+)"/g),
            (checkMatch) => checkMatch[1] ?? ''
        ).sort(),
    }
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

function mergeAdditiveTables(
    baseTables: Map<string, ParsedTable>,
    additiveSql: string
): Map<string, ParsedTable> {
    const merged = new Map(
        Array.from(baseTables, ([name, table]) => [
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
        const table = merged.get(match[1] ?? '')
        if (table === undefined) continue
        const body = match[2] ?? ''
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
    for (const table of merged.values()) {
        table.columns.splice(
            0,
            table.columns.length,
            ...new Set(table.columns.sort())
        )
        table.checks.splice(
            0,
            table.checks.length,
            ...new Set(table.checks.sort())
        )
    }
    return merged
}

function expectIdempotent(sql: string): void {
    const tableWrites = sql.match(/CREATE TABLE/g) ?? []
    const tableWritesConditional =
        sql.match(/CREATE TABLE IF NOT EXISTS/g) ?? []
    expect(tableWritesConditional).toHaveLength(tableWrites.length)

    const indexWrites = sql.match(/CREATE (?:UNIQUE )?INDEX/g) ?? []
    const indexWritesConditional =
        sql.match(/CREATE (?:UNIQUE )?INDEX IF NOT EXISTS/g) ?? []
    expect(indexWritesConditional).toHaveLength(indexWrites.length)

    const addColumns = sql.match(/ADD COLUMN/g) ?? []
    const conditionalAddColumns = sql.match(/ADD COLUMN IF NOT EXISTS/g) ?? []
    expect(conditionalAddColumns).toHaveLength(addColumns.length)

    const addConstraints = sql.match(/ADD CONSTRAINT/g) ?? []
    const droppedConstraints = sql.match(/DROP CONSTRAINT IF EXISTS/g) ?? []
    expect(droppedConstraints).toHaveLength(addConstraints.length)
    expect(sql).toContain('--> statement-breakpoint')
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

describe('H03 migration slots 0328-0332', () => {
    it('ships all five folders in slot order between 0327 and 0343', () => {
        const names = migrations.map((migration) => migration.name)
        for (const folder of FOLDERS) {
            expect(names).toContain(folder)
        }
        const ordered = names.filter((name) =>
            /_(0328|0329|0330|0331|0332)_/.test(name)
        )
        expect(ordered).toEqual([...FOLDERS])
        const slot = (needle: string) =>
            names.findIndex((name) => name.includes(needle))
        const first = slot('_0328_')
        expect(first).toBeGreaterThan(slot('_0327_'))
        expect(slot('_0332_')).toBeLessThan(slot('_0343_'))
    })

    it('keeps every DDL statement idempotent', () => {
        expectIdempotent(migrationSql('_0328_runtime_app_volume_backups'))
        expectIdempotent(
            migrationSql('_0329_runtime_app_secret_write_bindings')
        )
        expectIdempotent(
            migrationSql('_0330_runtime_app_platform_secret_bindings')
        )
        expectIdempotent(
            migrationSql('_0331_runtime_app_database_credential_leases')
        )
        expectIdempotent(
            migrationSql('_0332_runtime_app_native_volume_snapshots')
        )
    })
})

describe('0328 runtime app volume backups migration', () => {
    const sql = migrationSql('_0328_runtime_app_volume_backups')
    const flattened = flat(sql)
    const parsedIndexes = parseIndexes(sql)
    const parsedTables = new Map<string, ParsedTable>([
        [
            'runtime_app_volume_backups',
            parseTable(sql, 'runtime_app_volume_backups'),
        ],
        [
            'runtime_app_volume_backup_runs',
            parseTable(sql, 'runtime_app_volume_backup_runs'),
        ],
    ])

    it('creates the exact backup and run table shapes', () => {
        expect(parsedTables.get('runtime_app_volume_backups')?.columns).toEqual(
            [
                'id',
                'organization_id',
                'project_id',
                'environment_id',
                'environment',
                'service_id',
                'deployment_id',
                'workload_id',
                'volume_name',
                'provider',
                'destination',
                'status',
                'size_bytes',
                'checksum',
                'compression',
                'storage_location',
                'credential_ref',
                'manifest',
                'error',
                'created_by',
                'created_at',
                'updated_at',
                'deleted_at',
            ].sort()
        )
        expect(parsedTables.get('runtime_app_volume_backups')?.checks).toEqual(
            [
                'runtime_app_volume_backups_provider_check',
                'runtime_app_volume_backups_destination_check',
                'runtime_app_volume_backups_status_check',
                'runtime_app_volume_backups_size_bytes_check',
                'runtime_app_volume_backups_compression_check',
                'runtime_app_volume_backups_manifest_check',
                'runtime_app_volume_backups_volume_name_check',
            ].sort()
        )
        expect(
            parsedTables.get('runtime_app_volume_backup_runs')?.columns
        ).toEqual(
            [
                'id',
                'backup_id',
                'organization_id',
                'project_id',
                'environment_id',
                'environment',
                'service_id',
                'deployment_id',
                'workload_id',
                'volume_name',
                'kind',
                'status',
                'idempotency_key',
                'request_hash',
                'provider',
                'destination',
                'checksum',
                'error',
                'detail',
                'started_at',
                'finished_at',
                'created_at',
            ].sort()
        )
        expect(
            parsedTables.get('runtime_app_volume_backup_runs')?.checks
        ).toEqual(
            [
                'runtime_app_volume_backup_runs_kind_check',
                'runtime_app_volume_backup_runs_status_check',
                'runtime_app_volume_backup_runs_detail_check',
            ].sort()
        )
        expect(flattened).toContain(
            'CREATE UNIQUE INDEX IF NOT EXISTS "runtime_app_volume_backup_runs_idempotency_uidx" ON "runtime_app_volume_backup_runs" ("organization_id", "service_id", "deployment_id", "kind", "idempotency_key") WHERE "idempotency_key" IS NOT NULL'
        )
        expect(flattened).toContain(
            "CONSTRAINT \"runtime_app_volume_backups_provider_check\" CHECK (\"provider\" IN ('local', 'docker', 'kubernetes', 'nomad', 's3'))"
        )
    })

    it('creates exact indexes and matches the Drizzle schemas', () => {
        expect(
            parsedIndexes
                .filter((index) => index.table === 'runtime_app_volume_backups')
                .map((index) => index.name)
                .sort()
        ).toEqual(
            [
                'runtime_app_volume_backups_org_service_deployment_created_idx',
                'runtime_app_volume_backups_service_volume_idx',
                'runtime_app_volume_backups_status_idx',
            ].sort()
        )
        expect(
            parsedIndexes
                .filter(
                    (index) => index.table === 'runtime_app_volume_backup_runs'
                )
                .map((index) => index.name)
                .sort()
        ).toEqual(
            [
                'runtime_app_volume_backup_runs_backup_idx',
                'runtime_app_volume_backup_runs_scope_created_idx',
                'runtime_app_volume_backup_runs_idempotency_uidx',
            ].sort()
        )
        expectDrizzleMatchesSql(
            runtimeAppVolumeBackups,
            'runtime_app_volume_backups',
            parsedTables,
            parsedIndexes
        )
        expectDrizzleMatchesSql(
            runtimeAppVolumeBackupRuns,
            'runtime_app_volume_backup_runs',
            parsedTables,
            parsedIndexes
        )
    })
})

describe('0329 runtime app secret write bindings migration', () => {
    const sql = migrationSql('_0329_runtime_app_secret_write_bindings')
    const flattened = flat(sql)
    const parsedIndexes = [
        ...parseIndexes(migrationSql('_0282_runtime_app_secret_grants')),
        ...parseIndexes(sql),
    ]
    const baseTables = new Map<string, ParsedTable>([
        [
            'runtime_app_secret_grants',
            parseTable(
                migrationSql('_0282_runtime_app_secret_grants'),
                'runtime_app_secret_grants'
            ),
        ],
        [
            'runtime_app_secret_leases',
            parseTable(
                migrationSql('_0282_runtime_app_secret_grants'),
                'runtime_app_secret_leases'
            ),
        ],
    ])
    const additiveTables = mergeAdditiveTables(baseTables, sql)
    const parsedTables = new Map<string, ParsedTable>([
        ...additiveTables,
        [
            'runtime_app_owned_secrets',
            parseTable(sql, 'runtime_app_owned_secrets'),
        ],
        [
            'runtime_app_owned_secret_bindings',
            parseTable(sql, 'runtime_app_owned_secret_bindings'),
        ],
    ])

    it('adds grant write fields, owned secrets, bindings and lease app-owned support', () => {
        const addedColumns = (table: string) =>
            Array.from(
                sql.matchAll(
                    new RegExp(
                        `ALTER TABLE "${table}"\\s+ADD COLUMN IF NOT EXISTS "([a-z0-9_]+)"`,
                        'g'
                    )
                ),
                (match) => match[1] ?? ''
            )
        expect(addedColumns('runtime_app_secret_grants').sort()).toEqual(
            [
                'allow_write',
                'deployment_id',
                'path_prefix',
                'expires_at',
                'revoked_at',
                'rotation_interval_seconds',
                'revision',
            ].sort()
        )
        expect(addedColumns('runtime_app_secret_leases').sort()).toEqual(
            ['secret_version', 'binding_id'].sort()
        )
        expect(parsedTables.get('runtime_app_owned_secrets')?.columns).toEqual(
            [
                'id',
                'organization_id',
                'project_id',
                'environment_id',
                'environment',
                'service_id',
                'name',
                'value_ciphertext',
                'size_bytes',
                'version',
                'status',
                'row_version',
                'created_by',
                'rotated_at',
                'revoked_at',
                'created_at',
                'updated_at',
            ].sort()
        )
        expect(
            parsedTables.get('runtime_app_owned_secret_bindings')?.columns
        ).toEqual(
            [
                'id',
                'organization_id',
                'project_id',
                'environment_id',
                'environment',
                'service_id',
                'deployment_id',
                'workload_id',
                'secret_id',
                'secret_ref',
                'name',
                'status',
                'expires_at',
                'created_by',
                'revoked_at',
                'created_at',
                'updated_at',
            ].sort()
        )
        expect(flattened).toContain(
            "CHECK (\"secret_kind\" IN ('environment_variable', 'secret_reference', 'external_provider', 'platform_secret', 'app_owned'))"
        )
        expect(flattened).toContain(
            'CREATE UNIQUE INDEX IF NOT EXISTS "runtime_app_owned_secret_bindings_active_uidx" ON "runtime_app_owned_secret_bindings" ("organization_id", "service_id", "deployment_id", "secret_ref") WHERE "status" = \'active\''
        )
        expectDrizzleMatchesSql(
            runtimeAppSecretGrants,
            'runtime_app_secret_grants',
            parsedTables,
            parsedIndexes
        )
        expectDrizzleMatchesSql(
            runtimeAppSecretLeases,
            'runtime_app_secret_leases',
            parsedTables,
            parsedIndexes
        )
        expectDrizzleMatchesSql(
            runtimeAppOwnedSecrets,
            'runtime_app_owned_secrets',
            parsedTables,
            parsedIndexes
        )
        expectDrizzleMatchesSql(
            runtimeAppOwnedSecretBindings,
            'runtime_app_owned_secret_bindings',
            parsedTables,
            parsedIndexes
        )
    })
})

describe('0330 runtime app platform secret bindings migration', () => {
    const sql = migrationSql('_0330_runtime_app_platform_secret_bindings')
    const flattened = flat(sql)
    const baseSql = migrationSql('_0309_platform_secrets')
    const parsedIndexes = [...parseIndexes(baseSql), ...parseIndexes(sql)]
    const parsedTables = new Map<string, ParsedTable>([
        ...mergeAdditiveTables(
            new Map([
                [
                    'platform_secret_versions',
                    parseTable(baseSql, 'platform_secret_versions'),
                ],
            ]),
            sql
        ),
        [
            'runtime_app_platform_secret_bindings',
            parseTable(sql, 'runtime_app_platform_secret_bindings'),
        ],
        [
            'runtime_app_step_up_proofs',
            parseTable(sql, 'runtime_app_step_up_proofs'),
        ],
    ])

    it('adds version retirement status and exact binding/proof shapes', () => {
        expect(
            Array.from(
                sql.matchAll(
                    /ALTER TABLE "platform_secret_versions"\s+ADD COLUMN IF NOT EXISTS "([a-z0-9_]+)"/g
                ),
                (match) => match[1] ?? ''
            ).sort()
        ).toEqual(['status', 'retired_at', 'retired_by'].sort())
        expect(
            parsedTables.get('runtime_app_platform_secret_bindings')?.columns
        ).toEqual(
            [
                'id',
                'organization_id',
                'project_id',
                'environment_id',
                'environment',
                'service_id',
                'deployment_id',
                'workload_id',
                'grant_id',
                'platform_secret_id',
                'platform_secret_key',
                'version_mode',
                'pinned_version',
                'sealed_reference_ciphertext',
                'status',
                'expires_at',
                'rotated_at',
                'revision',
                'created_by',
                'revoked_by',
                'revoked_at',
                'metadata',
                'created_at',
                'updated_at',
            ].sort()
        )
        expect(
            parsedTables.get('runtime_app_platform_secret_bindings')?.checks
        ).toEqual(
            [
                'runtime_app_platform_secret_bindings_version_mode_check',
                'runtime_app_platform_secret_bindings_pinned_version_check',
                'runtime_app_platform_secret_bindings_pinned_required_check',
                'runtime_app_platform_secret_bindings_status_check',
                'runtime_app_platform_secret_bindings_revision_check',
                'runtime_app_platform_secret_bindings_platform_secret_key_check',
                'runtime_app_platform_secret_bindings_metadata_check',
            ].sort()
        )
        expect(parsedTables.get('runtime_app_step_up_proofs')?.columns).toEqual(
            [
                'id',
                'organization_id',
                'project_id',
                'environment_id',
                'service_id',
                'deployment_id',
                'workload_id',
                'credential_jti',
                'principal_hash',
                'action',
                'resource_ref',
                'token_hash',
                'nonce',
                'status',
                'issued_at',
                'expires_at',
                'used_at',
                'revoked_at',
                'metadata',
            ].sort()
        )
        expect(parsedTables.get('runtime_app_step_up_proofs')?.checks).toEqual(
            [
                'runtime_app_step_up_proofs_action_check',
                'runtime_app_step_up_proofs_action_length_check',
                'runtime_app_step_up_proofs_status_check',
                'runtime_app_step_up_proofs_resource_ref_check',
                'runtime_app_step_up_proofs_metadata_check',
            ].sort()
        )
        expect(flattened).toContain(
            'CREATE UNIQUE INDEX IF NOT EXISTS "runtime_app_platform_secret_bindings_active_uidx" ON "runtime_app_platform_secret_bindings" ("organization_id", "service_id", COALESCE("deployment_id", \'\'), "platform_secret_id") WHERE "status" = \'active\''
        )
        expect(flattened).toContain(
            'CREATE UNIQUE INDEX IF NOT EXISTS "runtime_app_step_up_proofs_token_hash_uidx" ON "runtime_app_step_up_proofs" ("token_hash")'
        )
        expectDrizzleMatchesSql(
            platformSecretVersions,
            'platform_secret_versions',
            parsedTables,
            parsedIndexes
        )
        expectDrizzleMatchesSql(
            runtimeAppPlatformSecretBindings,
            'runtime_app_platform_secret_bindings',
            parsedTables,
            parsedIndexes
        )
        expectDrizzleMatchesSql(
            runtimeAppStepUpProofs,
            'runtime_app_step_up_proofs',
            parsedTables,
            parsedIndexes
        )
    })

    it('replaces the immutable trigger body to allow only active->retired updates', () => {
        expect(flattened).toContain(
            'CREATE OR REPLACE FUNCTION "platform_secret_versions_immutable"()'
        )
        expect(flattened).toContain(
            "RAISE EXCEPTION 'platform_secret_versions rows are immutable'"
        )
        for (const column of [
            'id',
            'secret_id',
            'version',
            'kind',
            'value_ciphertext',
            'size_bytes',
            'origin',
            'metadata',
            'created_by',
            'created_at',
        ]) {
            expect(flattened).toContain(
                `NEW."${column}" IS NOT DISTINCT FROM OLD."${column}"`
            )
        }
        expect(flattened).toContain(
            'IF NOT (OLD."status" = \'active\' AND NEW."status" = \'retired\') THEN'
        )
        expect(flattened).toContain(
            'IF NEW."status" IS NOT DISTINCT FROM OLD."status" THEN'
        )
        expect(flattened).toContain(
            'IF NEW."retired_at" IS DISTINCT FROM OLD."retired_at" OR NEW."retired_by" IS DISTINCT FROM OLD."retired_by" THEN'
        )
        expect(sql).not.toContain('DROP TRIGGER')
    })
})

describe('0331 runtime app database credential leases migration', () => {
    const sql = migrationSql('_0331_runtime_app_database_credential_leases')
    const flattened = flat(sql)
    const parsedIndexes = parseIndexes(sql)
    const parsedTables = new Map<string, ParsedTable>([
        [
            'runtime_app_database_credential_leases',
            parseTable(sql, 'runtime_app_database_credential_leases'),
        ],
        [
            'managed_database_runtime_resources',
            parseTable(sql, 'managed_database_runtime_resources'),
        ],
        [
            'managed_database_runtime_operations',
            parseTable(sql, 'managed_database_runtime_operations'),
        ],
    ])

    it('creates exact lease, resource and operation shapes', () => {
        expect(
            parsedTables.get('runtime_app_database_credential_leases')?.columns
        ).toEqual(
            [
                'id',
                'organization_id',
                'project_id',
                'environment_id',
                'environment',
                'service_id',
                'deployment_id',
                'workload_id',
                'managed_database_id',
                'database_name',
                'engine',
                'username',
                'role',
                'secret_ref',
                'generation',
                'status',
                'issued_at',
                'expires_at',
                'overlap_expires_at',
                'redeemed_at',
                'revoked_at',
                'credential_ciphertext',
                'idempotency_key',
                'request_hash',
                'metadata',
                'created_at',
                'updated_at',
            ].sort()
        )
        expect(
            parsedTables.get('runtime_app_database_credential_leases')?.checks
        ).toEqual(
            [
                'runtime_app_database_credential_leases_engine_check',
                'runtime_app_database_credential_leases_status_check',
                'runtime_app_database_credential_leases_generation_check',
                'runtime_app_database_credential_leases_expiry_check',
                'runtime_app_database_credential_leases_metadata_check',
            ].sort()
        )
        expect(
            parsedTables.get('managed_database_runtime_resources')?.columns
        ).toEqual(
            [
                'id',
                'organization_id',
                'managed_database_id',
                'provider',
                'status',
                'cluster_id',
                'namespace',
                'external_name',
                'external_uid',
                'external_generation',
                'external_volume_name',
                'spec_hash',
                'revision',
                'refusal_code',
                'dependency',
                'manual_path',
                'error',
                'last_operation_id',
                'metadata',
                'created_at',
                'updated_at',
            ].sort()
        )
        expect(
            parsedTables.get('managed_database_runtime_operations')?.columns
        ).toEqual(
            [
                'id',
                'organization_id',
                'managed_database_id',
                'provider',
                'operation',
                'status',
                'idempotency_key',
                'request_hash',
                'external_name',
                'external_uid',
                'refusal_code',
                'dependency',
                'manual_path',
                'error',
                'result',
                'started_at',
                'finished_at',
                'created_at',
            ].sort()
        )
        expect(flattened).toContain(
            'CREATE UNIQUE INDEX IF NOT EXISTS "runtime_app_database_credential_leases_active_uidx" ON "runtime_app_database_credential_leases" ("organization_id", "service_id", "deployment_id", "managed_database_id") WHERE "status" = \'active\''
        )
        expect(flattened).toContain(
            'CREATE UNIQUE INDEX IF NOT EXISTS "runtime_app_database_credential_leases_idempotency_uidx" ON "runtime_app_database_credential_leases" ("organization_id", "service_id", "deployment_id", "workload_id", "idempotency_key") WHERE "idempotency_key" IS NOT NULL'
        )
        expect(flattened).toContain(
            'CREATE UNIQUE INDEX IF NOT EXISTS "managed_database_runtime_operations_idempotency_uidx" ON "managed_database_runtime_operations" ("organization_id", "managed_database_id", "provider", "idempotency_key")'
        )
        expect(flattened).toContain(
            'CREATE UNIQUE INDEX IF NOT EXISTS "managed_database_runtime_resources_db_provider_uidx" ON "managed_database_runtime_resources" ("managed_database_id", "provider")'
        )
        expectDrizzleMatchesSql(
            runtimeAppDatabaseCredentialLeases,
            'runtime_app_database_credential_leases',
            parsedTables,
            parsedIndexes
        )
        expectDrizzleMatchesSql(
            managedDatabaseRuntimeResources,
            'managed_database_runtime_resources',
            parsedTables,
            parsedIndexes
        )
        expectDrizzleMatchesSql(
            managedDatabaseRuntimeOperations,
            'managed_database_runtime_operations',
            parsedTables,
            parsedIndexes
        )
    })
})

describe('0332 runtime app native volume snapshots migration', () => {
    const sql = migrationSql('_0332_runtime_app_native_volume_snapshots')
    const flattened = flat(sql)
    const parsedIndexes = parseIndexes(sql)
    const parsedTables = new Map<string, ParsedTable>([
        [
            'runtime_app_volume_snapshot_operations',
            parseTable(sql, 'runtime_app_volume_snapshot_operations'),
        ],
    ])

    it('creates the exact snapshot operation shape and indexes', () => {
        expect(
            parsedTables.get('runtime_app_volume_snapshot_operations')?.columns
        ).toEqual(
            [
                'id',
                'organization_id',
                'project_id',
                'environment_id',
                'environment',
                'service_id',
                'deployment_id',
                'workload_id',
                'provider',
                'volume_name',
                'kind',
                'status',
                'external_namespace',
                'external_name',
                'external_uid',
                'external_resource_version',
                'snapshot_class',
                'artifact_ref',
                'restore_target_volume',
                'idempotency_key',
                'request_hash',
                'size_bytes',
                'checksum',
                'refusal_code',
                'dependency',
                'manual_path',
                'error',
                'metadata',
                'started_at',
                'finished_at',
                'created_at',
                'updated_at',
            ].sort()
        )
        expect(
            parsedTables.get('runtime_app_volume_snapshot_operations')?.checks
        ).toEqual(
            [
                'runtime_app_volume_snapshot_operations_provider_check',
                'runtime_app_volume_snapshot_operations_kind_check',
                'runtime_app_volume_snapshot_operations_status_check',
                'runtime_app_volume_snapshot_operations_size_bytes_check',
                'runtime_app_volume_snapshot_operations_volume_name_check',
                'runtime_app_volume_snapshot_operations_metadata_check',
            ].sort()
        )
        expect(
            parsedIndexes
                .filter(
                    (index) =>
                        index.table === 'runtime_app_volume_snapshot_operations'
                )
                .map((index) => index.name)
                .sort()
        ).toEqual(
            [
                'runtime_app_volume_snapshot_operations_idempotency_uidx',
                'runtime_app_volume_snapshot_operations_org_service_volume_idx',
                'runtime_app_volume_snapshot_operations_provider_name_idx',
                'runtime_app_volume_snapshot_operations_status_created_idx',
            ].sort()
        )
        expect(flattened).toContain(
            'CREATE UNIQUE INDEX IF NOT EXISTS "runtime_app_volume_snapshot_operations_idempotency_uidx" ON "runtime_app_volume_snapshot_operations" ("organization_id", "service_id", "deployment_id", "kind", "idempotency_key") WHERE "idempotency_key" IS NOT NULL'
        )
        expectDrizzleMatchesSql(
            runtimeAppVolumeSnapshotOperations,
            'runtime_app_volume_snapshot_operations',
            parsedTables,
            parsedIndexes
        )
    })
})

describe('H03 secret-free column contract', () => {
    it('stores only encryptedText sealed ciphertext columns and no plaintext secrets', () => {
        const allColumns = new Set<string>()
        const parseAll = (sql: string, tables: string[]) => {
            for (const tableName of tables) {
                for (const column of parseTable(sql, tableName).columns) {
                    allColumns.add(column)
                }
            }
        }
        parseAll(migrationSql('_0328_runtime_app_volume_backups'), [
            'runtime_app_volume_backups',
            'runtime_app_volume_backup_runs',
        ])
        parseAll(migrationSql('_0329_runtime_app_secret_write_bindings'), [
            'runtime_app_owned_secrets',
            'runtime_app_owned_secret_bindings',
        ])
        parseAll(migrationSql('_0330_runtime_app_platform_secret_bindings'), [
            'runtime_app_platform_secret_bindings',
            'runtime_app_step_up_proofs',
        ])
        parseAll(migrationSql('_0331_runtime_app_database_credential_leases'), [
            'runtime_app_database_credential_leases',
            'managed_database_runtime_resources',
            'managed_database_runtime_operations',
        ])
        parseAll(migrationSql('_0332_runtime_app_native_volume_snapshots'), [
            'runtime_app_volume_snapshot_operations',
        ])

        const forbidden = new Set([
            'password',
            'value',
            'secret',
            'secret_value',
            'plaintext',
            'token',
            'access_token',
            'refresh_token',
            'private_key',
            'api_key',
            'connection_string',
            'credentials',
        ])
        for (const column of allColumns) {
            expect(
                forbidden.has(column),
                `unexpected secret column ${column}`
            ).toBe(false)
        }
        expect(allColumns.has('value_ciphertext')).toBe(true)
        expect(allColumns.has('sealed_reference_ciphertext')).toBe(true)
        expect(allColumns.has('credential_ciphertext')).toBe(true)
        const ciphertextColumns = [...allColumns].filter((column) =>
            column.endsWith('_ciphertext')
        )
        expect(ciphertextColumns.sort()).toEqual(
            [
                'value_ciphertext',
                'sealed_reference_ciphertext',
                'credential_ciphertext',
            ].sort()
        )
    })
})
