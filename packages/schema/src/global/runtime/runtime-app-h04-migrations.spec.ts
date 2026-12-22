import { readFileSync } from 'node:fs'

import { getTableName } from 'drizzle-orm'
import { getTableConfig } from 'drizzle-orm/pg-core'
import { describe, expect, it } from 'vitest'

import { GLOBAL_MIGRATIONS_DIR, listGlobalMigrations } from '../../migrations'

import { runtimeAppCdnPurgeRequests } from './runtime-app-h04-cdn'
import { runtimeAppHostnames } from './runtime-app-h04-edge'
import {
    runtimeAppPortPublications,
    runtimeAppSidecars,
} from './runtime-app-h04-sidecars'
import {
    runtimeAppWebhookDeliveries,
    runtimeAppWebhookEndpoints,
    runtimeAppWebhookInboundDeliveries,
    runtimeAppWebhookSubscriptions,
} from './runtime-app-h04-webhooks'

const flat = (sql: string): string => sql.replace(/\s+/g, ' ').trim()

const migrations = listGlobalMigrations(GLOBAL_MIGRATIONS_DIR)

const FOLDERS = [
    '20261216013500_0334_runtime_app_edge_hostnames',
    '20261216013600_0335_runtime_app_webhooks',
    '20261216013700_0336_runtime_app_cdn_purges',
    '20261216013800_0337_runtime_app_sidecars_public_ports',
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

function expectIdempotent(sql: string): void {
    const tableWrites = sql.match(/CREATE TABLE/g) ?? []
    const tableWritesConditional =
        sql.match(/CREATE TABLE IF NOT EXISTS/g) ?? []
    expect(tableWrites.length).toBeGreaterThan(0)
    expect(tableWritesConditional).toHaveLength(tableWrites.length)

    const indexWrites = sql.match(/CREATE (?:UNIQUE )?INDEX/g) ?? []
    const indexWritesConditional =
        sql.match(/CREATE (?:UNIQUE )?INDEX IF NOT EXISTS/g) ?? []
    expect(indexWrites.length).toBeGreaterThan(0)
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

function expectTableShape(
    sql: string,
    tableName: string,
    expectedColumns: string[],
    expectedChecks: string[],
    expectedIndexes: string[]
): Map<string, ParsedTable> {
    const parsedTables = new Map<string, ParsedTable>([
        [tableName, parseTable(sql, tableName)],
    ])
    expect(parsedTables.get(tableName)?.columns).toEqual(
        [...expectedColumns].sort()
    )
    expect(parsedTables.get(tableName)?.checks).toEqual(
        [...expectedChecks].sort()
    )
    expect(
        parseIndexes(sql)
            .filter((index) => index.table === tableName)
            .map((index) => index.name)
            .sort()
    ).toEqual([...expectedIndexes].sort())
    return parsedTables
}

function foreignKeysOf(table: Parameters<typeof getTableConfig>[0]) {
    return getTableConfig(table)
        .foreignKeys.map((foreignKey) => {
            const reference = foreignKey.reference()
            return {
                columns: reference.columns.map((column) => column.name).sort(),
                table: getTableName(reference.foreignTable),
                onDelete: foreignKey.onDelete,
            }
        })
        .sort((left, right) =>
            (left.columns[0] ?? '').localeCompare(right.columns[0] ?? '')
        )
}

describe('H04 migration slots 0334-0337', () => {
    it('ships all four folders in slot order after 0332 and before 0343', () => {
        const names = migrations.map((migration) => migration.name)
        for (const folder of FOLDERS) {
            expect(names).toContain(folder)
        }
        const ordered = names.filter((name) =>
            /_(0334|0335|0336|0337)_/.test(name)
        )
        expect(ordered).toEqual([...FOLDERS])
        const slot = (needle: string) =>
            names.findIndex((name) => name.includes(needle))
        expect(slot('_0332_')).toBeGreaterThan(-1)
        expect(slot('_0334_')).toBeGreaterThan(slot('_0332_'))
        expect(slot('_0337_')).toBeLessThan(slot('_0343_'))
    })

    it('records slot 0333 as unused/reserved with no migration folder', () => {
        expect(
            migrations.filter((migration) => migration.name.includes('_0333_'))
        ).toEqual([])
    })

    it('keeps every DDL statement idempotent', () => {
        expectIdempotent(migrationSql('_0334_runtime_app_edge_hostnames'))
        expectIdempotent(migrationSql('_0335_runtime_app_webhooks'))
        expectIdempotent(migrationSql('_0336_runtime_app_cdn_purges'))
        expectIdempotent(
            migrationSql('_0337_runtime_app_sidecars_public_ports')
        )
    })
})

describe('0334 runtime app edge hostnames migration', () => {
    const sql = migrationSql('_0334_runtime_app_edge_hostnames')
    const flattened = flat(sql)
    const parsedIndexes = parseIndexes(sql)
    const parsedTables = expectTableShape(
        sql,
        'runtime_app_hostnames',
        [
            'id',
            'organization_id',
            'project_id',
            'environment_id',
            'environment',
            'service_id',
            'deployment_id',
            'workload_id',
            'host',
            'path_prefix',
            'scheme',
            'status',
            'verification_token',
            'verification_method',
            'verification_record_name',
            'verified_at',
            'last_checked_at',
            'last_error',
            'refusal_code',
            'dependency',
            'manual_path',
            'route_status',
            'route_provider',
            'route_ref',
            'route_refusal_code',
            'route_dependency',
            'route_manual_path',
            'route_applied_at',
            'metadata',
            'created_at',
            'updated_at',
        ],
        [
            'runtime_app_hostnames_status_check',
            'runtime_app_hostnames_route_status_check',
            'runtime_app_hostnames_scheme_check',
            'runtime_app_hostnames_host_check',
            'runtime_app_hostnames_path_prefix_check',
            'runtime_app_hostnames_verification_method_check',
            'runtime_app_hostnames_metadata_check',
            'runtime_app_hostnames_status_refusal_check',
            'runtime_app_hostnames_route_status_refusal_check',
        ],
        [
            'runtime_app_hostnames_active_uidx',
            'runtime_app_hostnames_scope_status_idx',
            'runtime_app_hostnames_host_idx',
            'runtime_app_hostnames_pending_idx',
        ]
    )

    it('creates the partial active uniqueness and host checks', () => {
        expect(flattened).toContain(
            'CREATE UNIQUE INDEX IF NOT EXISTS "runtime_app_hostnames_active_uidx" ON "runtime_app_hostnames" ("organization_id", "service_id", "deployment_id", "workload_id", "host", "path_prefix") WHERE "status" <> \'removed\''
        )
        expect(flattened).toContain(
            'CHECK (char_length("host") BETWEEN 1 AND 253 AND "host" = lower("host"))'
        )
        expect(flattened).toContain(
            'CHECK (char_length("path_prefix") >= 1 AND left("path_prefix", 1) = \'/\')'
        )
        expectDrizzleMatchesSql(
            runtimeAppHostnames,
            'runtime_app_hostnames',
            parsedTables,
            parsedIndexes
        )
    })
})

describe('0335 runtime app webhooks migration', () => {
    const sql = migrationSql('_0335_runtime_app_webhooks')
    const flattened = flat(sql)
    const parsedIndexes = parseIndexes(sql)
    const parsedTables = new Map<string, ParsedTable>([
        ...expectTableShape(
            sql,
            'runtime_app_webhook_endpoints',
            [
                'id',
                'organization_id',
                'project_id',
                'environment_id',
                'environment',
                'service_id',
                'deployment_id',
                'workload_id',
                'name',
                'enabled',
                'token_hash',
                'secret_sealed',
                'secret_rotated_at',
                'event_filters',
                'max_body_bytes',
                'rate_limit_per_minute',
                'forward_timeout_ms',
                'created_by',
                'created_at',
                'updated_at',
            ],
            [
                'runtime_app_webhook_endpoints_name_check',
                'runtime_app_webhook_endpoints_event_filters_check',
                'runtime_app_webhook_endpoints_max_body_bytes_check',
                'runtime_app_webhook_endpoints_rate_limit_per_minute_check',
                'runtime_app_webhook_endpoints_forward_timeout_ms_check',
            ],
            [
                'runtime_app_webhook_endpoints_token_hash_uidx',
                'runtime_app_webhook_endpoints_scope_enabled_idx',
            ]
        ),
        ...expectTableShape(
            sql,
            'runtime_app_webhook_inbound_deliveries',
            [
                'id',
                'endpoint_id',
                'organization_id',
                'project_id',
                'environment_id',
                'environment',
                'service_id',
                'deployment_id',
                'workload_id',
                'event_type',
                'idempotency_key',
                'body_sha256',
                'body_size_bytes',
                'signature_verified',
                'status',
                'http_status',
                'forward_status_code',
                'attempts',
                'duration_ms',
                'last_error',
                'refusal_code',
                'dependency',
                'manual_path',
                'metadata',
                'received_at',
                'completed_at',
                'created_at',
                'updated_at',
            ],
            [
                'runtime_app_webhook_inbound_deliveries_status_check',
                'runtime_app_webhook_inbound_deliveries_body_size_bytes_check',
                'runtime_app_webhook_inbound_deliveries_http_status_check',
                'runtime_app_webhook_inbound_deliveries_forward_status_code_check',
                'runtime_app_webhook_inbound_deliveries_attempts_check',
                'runtime_app_webhook_inbound_deliveries_duration_ms_check',
                'runtime_app_webhook_inbound_deliveries_metadata_check',
                'runtime_app_webhook_inbound_deliveries_refusal_check',
            ],
            [
                'runtime_app_webhook_inbound_deliveries_endpoint_idempotency_uidx',
                'runtime_app_webhook_inbound_deliveries_endpoint_received_idx',
                'runtime_app_webhook_inbound_deliveries_scope_status_idx',
            ]
        ),
        ...expectTableShape(
            sql,
            'runtime_app_webhook_subscriptions',
            [
                'id',
                'organization_id',
                'project_id',
                'environment_id',
                'environment',
                'service_id',
                'deployment_id',
                'workload_id',
                'name',
                'url',
                'secret_sealed',
                'secret_rotated_at',
                'event_filters',
                'enabled',
                'timeout_ms',
                'max_attempts',
                'backoff_base_ms',
                'backoff_max_ms',
                'last_event_sequence',
                'created_by',
                'created_at',
                'updated_at',
            ],
            [
                'runtime_app_webhook_subscriptions_name_check',
                'runtime_app_webhook_subscriptions_url_check',
                'runtime_app_webhook_subscriptions_event_filters_check',
                'runtime_app_webhook_subscriptions_timeout_ms_check',
                'runtime_app_webhook_subscriptions_max_attempts_check',
                'runtime_app_webhook_subscriptions_backoff_base_ms_check',
                'runtime_app_webhook_subscriptions_backoff_max_ms_check',
                'runtime_app_webhook_subscriptions_backoff_order_check',
                'runtime_app_webhook_subscriptions_last_event_sequence_check',
            ],
            [
                'runtime_app_webhook_subscriptions_scope_name_uidx',
                'runtime_app_webhook_subscriptions_scope_enabled_idx',
            ]
        ),
        ...expectTableShape(
            sql,
            'runtime_app_webhook_deliveries',
            [
                'id',
                'subscription_id',
                'organization_id',
                'project_id',
                'environment_id',
                'environment',
                'service_id',
                'deployment_id',
                'workload_id',
                'event_id',
                'event_type',
                'payload',
                'status',
                'attempts',
                'max_attempts',
                'next_attempt_at',
                'lease_owner',
                'lease_expires_at',
                'last_status_code',
                'last_error',
                'refusal_code',
                'dependency',
                'manual_path',
                'delivered_at',
                'completed_at',
                'created_at',
                'updated_at',
            ],
            [
                'runtime_app_webhook_deliveries_status_check',
                'runtime_app_webhook_deliveries_event_id_check',
                'runtime_app_webhook_deliveries_event_type_check',
                'runtime_app_webhook_deliveries_payload_check',
                'runtime_app_webhook_deliveries_attempts_check',
                'runtime_app_webhook_deliveries_max_attempts_check',
                'runtime_app_webhook_deliveries_attempts_limit_check',
                'runtime_app_webhook_deliveries_last_status_code_check',
                'runtime_app_webhook_deliveries_refusal_check',
            ],
            [
                'runtime_app_webhook_deliveries_subscription_event_uidx',
                'runtime_app_webhook_deliveries_status_due_idx',
                'runtime_app_webhook_deliveries_lease_expires_idx',
                'runtime_app_webhook_deliveries_scope_created_idx',
            ]
        ),
    ])

    it('creates partial/cascade shape, URL and sequence checks', () => {
        expect(flattened).toContain(
            'CREATE UNIQUE INDEX IF NOT EXISTS "runtime_app_webhook_endpoints_token_hash_uidx" ON "runtime_app_webhook_endpoints" ("token_hash")'
        )
        expect(flattened).toContain(
            'CREATE UNIQUE INDEX IF NOT EXISTS "runtime_app_webhook_inbound_deliveries_endpoint_idempotency_uidx" ON "runtime_app_webhook_inbound_deliveries" ("endpoint_id", "idempotency_key") WHERE "idempotency_key" IS NOT NULL'
        )
        expect(flattened).toContain(
            'CREATE UNIQUE INDEX IF NOT EXISTS "runtime_app_webhook_subscriptions_scope_name_uidx" ON "runtime_app_webhook_subscriptions" ("organization_id", "service_id", "deployment_id", "workload_id", "name")'
        )
        expect(flattened).toContain(
            'CREATE UNIQUE INDEX IF NOT EXISTS "runtime_app_webhook_deliveries_subscription_event_uidx" ON "runtime_app_webhook_deliveries" ("subscription_id", "event_id")'
        )
        expect(flattened).toContain(
            `CHECK (char_length("url") BETWEEN 1 AND 2048 AND "url" ~ '^https?://[^[:space:]]+$')`
        )
        expect(flattened).toContain('CHECK ("last_event_sequence" >= 0)')
        expect(flattened).toContain('CHECK ("attempts" >= 0)')
        expect(flattened).toContain(
            'CHECK (jsonb_typeof("event_filters") = \'array\' AND jsonb_array_length("event_filters") <= 50)'
        )
        expect(flattened).toContain(
            '"endpoint_id" uuid NOT NULL REFERENCES "runtime_app_webhook_endpoints"("id") ON DELETE CASCADE'
        )
        expect(flattened).toContain(
            '"subscription_id" uuid NOT NULL REFERENCES "runtime_app_webhook_subscriptions"("id") ON DELETE CASCADE'
        )
        expectDrizzleMatchesSql(
            runtimeAppWebhookEndpoints,
            'runtime_app_webhook_endpoints',
            parsedTables,
            parsedIndexes
        )
        expectDrizzleMatchesSql(
            runtimeAppWebhookInboundDeliveries,
            'runtime_app_webhook_inbound_deliveries',
            parsedTables,
            parsedIndexes
        )
        expectDrizzleMatchesSql(
            runtimeAppWebhookSubscriptions,
            'runtime_app_webhook_subscriptions',
            parsedTables,
            parsedIndexes
        )
        expectDrizzleMatchesSql(
            runtimeAppWebhookDeliveries,
            'runtime_app_webhook_deliveries',
            parsedTables,
            parsedIndexes
        )
    })

    it('mirrors the endpoint and subscription foreign keys with cascade delete', () => {
        expect(foreignKeysOf(runtimeAppWebhookInboundDeliveries)).toEqual([
            {
                columns: ['endpoint_id'],
                table: 'runtime_app_webhook_endpoints',
                onDelete: 'cascade',
            },
        ])
        expect(foreignKeysOf(runtimeAppWebhookDeliveries)).toEqual([
            {
                columns: ['subscription_id'],
                table: 'runtime_app_webhook_subscriptions',
                onDelete: 'cascade',
            },
        ])
    })
})

describe('0336 runtime app CDN purges migration', () => {
    const sql = migrationSql('_0336_runtime_app_cdn_purges')
    const flattened = flat(sql)
    const parsedIndexes = parseIndexes(sql)
    const parsedTables = expectTableShape(
        sql,
        'runtime_app_cdn_purge_requests',
        [
            'id',
            'organization_id',
            'project_id',
            'environment_id',
            'environment',
            'service_id',
            'deployment_id',
            'workload_id',
            'kind',
            'targets',
            'hosts',
            'config_ids',
            'status',
            'host_results',
            'refusal_code',
            'dependency',
            'manual_path',
            'error',
            'idempotency_key',
            'request_fingerprint',
            'requested_by',
            'started_at',
            'completed_at',
            'created_at',
            'updated_at',
        ],
        [
            'runtime_app_cdn_purge_requests_kind_check',
            'runtime_app_cdn_purge_requests_status_check',
            'runtime_app_cdn_purge_requests_targets_check',
            'runtime_app_cdn_purge_requests_hosts_check',
            'runtime_app_cdn_purge_requests_config_ids_check',
            'runtime_app_cdn_purge_requests_host_results_check',
            'runtime_app_cdn_purge_requests_request_fingerprint_check',
            'runtime_app_cdn_purge_requests_refusal_check',
        ],
        [
            'runtime_app_cdn_purge_requests_idempotency_uidx',
            'runtime_app_cdn_purge_requests_scope_created_idx',
            'runtime_app_cdn_purge_requests_status_created_idx',
        ]
    )

    it('creates the partial idempotency uniqueness and JSONB array checks', () => {
        expect(flattened).toContain(
            'CREATE UNIQUE INDEX IF NOT EXISTS "runtime_app_cdn_purge_requests_idempotency_uidx" ON "runtime_app_cdn_purge_requests" ("organization_id", "service_id", "deployment_id", "workload_id", "idempotency_key") WHERE "idempotency_key" IS NOT NULL'
        )
        for (const column of [
            'targets',
            'hosts',
            'config_ids',
            'host_results',
        ]) {
            expect(flattened).toContain(
                `CHECK (jsonb_typeof("${column}") = 'array')`
            )
        }
        expectDrizzleMatchesSql(
            runtimeAppCdnPurgeRequests,
            'runtime_app_cdn_purge_requests',
            parsedTables,
            parsedIndexes
        )
    })
})

describe('0337 runtime app sidecars and public ports migration', () => {
    const sql = migrationSql('_0337_runtime_app_sidecars_public_ports')
    const flattened = flat(sql)
    const parsedIndexes = parseIndexes(sql)
    const parsedTables = new Map<string, ParsedTable>([
        ...expectTableShape(
            sql,
            'runtime_app_sidecars',
            [
                'id',
                'organization_id',
                'project_id',
                'environment_id',
                'environment',
                'service_id',
                'deployment_id',
                'workload_id',
                'node_id',
                'parent_process_id',
                'name',
                'image',
                'image_digest',
                'command',
                'spec',
                'ownership_labels',
                'status',
                'container_id',
                'exit_code',
                'restart_count',
                'pids_limit',
                'memory_bytes',
                'nano_cpus',
                'disk_bytes',
                'expires_at',
                'stopped_at',
                'removed_at',
                'last_error',
                'created_by',
                'created_at',
                'updated_at',
            ],
            [
                'runtime_app_sidecars_status_check',
                'runtime_app_sidecars_name_check',
                'runtime_app_sidecars_command_check',
                'runtime_app_sidecars_spec_check',
                'runtime_app_sidecars_ownership_labels_check',
                'runtime_app_sidecars_restart_count_check',
                'runtime_app_sidecars_pids_limit_check',
                'runtime_app_sidecars_memory_bytes_check',
                'runtime_app_sidecars_nano_cpus_check',
                'runtime_app_sidecars_disk_bytes_check',
            ],
            [
                'runtime_app_sidecars_scope_name_uidx',
                'runtime_app_sidecars_scope_status_idx',
                'runtime_app_sidecars_expires_idx',
                'runtime_app_sidecars_container_idx',
                'runtime_app_sidecars_parent_process_idx',
            ]
        ),
        ...expectTableShape(
            sql,
            'runtime_app_port_publications',
            [
                'id',
                'organization_id',
                'project_id',
                'environment_id',
                'environment',
                'service_id',
                'deployment_id',
                'workload_id',
                'node_id',
                'port_lease_id',
                'process_id',
                'sidecar_id',
                'target_port',
                'protocol',
                'public_host',
                'public_port',
                'public_url',
                'status',
                'ingress_provider',
                'ingress_route_id',
                'ingress_route_name',
                'refusal_code',
                'dependency',
                'manual_path',
                'route_revoked_at',
                'revoke_refusal_code',
                'revoke_dependency',
                'revoke_manual_path',
                'expires_at',
                'released_at',
                'idempotency_key',
                'request_fingerprint',
                'metadata',
                'created_at',
                'updated_at',
            ],
            [
                'runtime_app_port_publications_status_check',
                'runtime_app_port_publications_protocol_check',
                'runtime_app_port_publications_target_port_check',
                'runtime_app_port_publications_public_port_check',
                'runtime_app_port_publications_metadata_check',
                'runtime_app_port_publications_refusal_check',
            ],
            [
                'runtime_app_port_publications_active_port_uidx',
                'runtime_app_port_publications_idempotency_uidx',
                'runtime_app_port_publications_scope_status_idx',
                'runtime_app_port_publications_lease_idx',
                'runtime_app_port_publications_expires_idx',
            ]
        ),
    ])

    it('references runtime_port_leases and runtime_app_processes with exact port checks', () => {
        expect(flattened).toContain(
            '"parent_process_id" uuid REFERENCES "runtime_app_processes"("id") ON DELETE SET NULL'
        )
        expect(flattened).toContain(
            '"port_lease_id" uuid NOT NULL REFERENCES "runtime_port_leases"("id") ON DELETE CASCADE'
        )
        expect(flattened).toContain(
            '"sidecar_id" uuid REFERENCES "runtime_app_sidecars"("id") ON DELETE SET NULL'
        )
        expect(flattened).toContain(
            'CREATE UNIQUE INDEX IF NOT EXISTS "runtime_app_port_publications_active_port_uidx" ON "runtime_app_port_publications" ("node_id", "public_port", "protocol") WHERE "status" IN (\'allocated\', \'exposed\', \'refused\')'
        )
        expect(flattened).toContain(
            'CREATE UNIQUE INDEX IF NOT EXISTS "runtime_app_port_publications_idempotency_uidx" ON "runtime_app_port_publications" ("organization_id", "service_id", "deployment_id", "workload_id", "idempotency_key") WHERE "idempotency_key" IS NOT NULL'
        )
        expect(flattened).toContain(
            'CREATE UNIQUE INDEX IF NOT EXISTS "runtime_app_sidecars_scope_name_uidx" ON "runtime_app_sidecars" ("organization_id", "service_id", "deployment_id", "workload_id", "name")'
        )
        expect(flattened).toContain('CHECK ("target_port" BETWEEN 1 AND 65535)')
        expect(flattened).toContain('CHECK ("public_port" BETWEEN 1 AND 65535)')
        for (const column of [
            'pids_limit',
            'memory_bytes',
            'nano_cpus',
            'disk_bytes',
        ]) {
            expect(flattened).toContain(`CHECK ("${column}" > 0)`)
        }
        expectDrizzleMatchesSql(
            runtimeAppSidecars,
            'runtime_app_sidecars',
            parsedTables,
            parsedIndexes
        )
        expectDrizzleMatchesSql(
            runtimeAppPortPublications,
            'runtime_app_port_publications',
            parsedTables,
            parsedIndexes
        )
    })

    it('mirrors sidecar parent and port lease/publication foreign keys', () => {
        expect(foreignKeysOf(runtimeAppSidecars)).toEqual([
            {
                columns: ['parent_process_id'],
                table: 'runtime_app_processes',
                onDelete: 'set null',
            },
        ])
        expect(foreignKeysOf(runtimeAppPortPublications)).toEqual([
            {
                columns: ['port_lease_id'],
                table: 'runtime_port_leases',
                onDelete: 'cascade',
            },
            {
                columns: ['sidecar_id'],
                table: 'runtime_app_sidecars',
                onDelete: 'set null',
            },
        ])
    })
})

describe('H04 secret-free column contract', () => {
    const tables: {
        name: string
        sql: string
        table: Parameters<typeof getTableConfig>[0]
    }[] = [
        {
            name: 'runtime_app_hostnames',
            sql: migrationSql('_0334_runtime_app_edge_hostnames'),
            table: runtimeAppHostnames,
        },
        {
            name: 'runtime_app_webhook_endpoints',
            sql: migrationSql('_0335_runtime_app_webhooks'),
            table: runtimeAppWebhookEndpoints,
        },
        {
            name: 'runtime_app_webhook_inbound_deliveries',
            sql: migrationSql('_0335_runtime_app_webhooks'),
            table: runtimeAppWebhookInboundDeliveries,
        },
        {
            name: 'runtime_app_webhook_subscriptions',
            sql: migrationSql('_0335_runtime_app_webhooks'),
            table: runtimeAppWebhookSubscriptions,
        },
        {
            name: 'runtime_app_webhook_deliveries',
            sql: migrationSql('_0335_runtime_app_webhooks'),
            table: runtimeAppWebhookDeliveries,
        },
        {
            name: 'runtime_app_cdn_purge_requests',
            sql: migrationSql('_0336_runtime_app_cdn_purges'),
            table: runtimeAppCdnPurgeRequests,
        },
        {
            name: 'runtime_app_sidecars',
            sql: migrationSql('_0337_runtime_app_sidecars_public_ports'),
            table: runtimeAppSidecars,
        },
        {
            name: 'runtime_app_port_publications',
            sql: migrationSql('_0337_runtime_app_sidecars_public_ports'),
            table: runtimeAppPortPublications,
        },
    ]

    it('stores sealed secret columns only through encryptedText and no plaintext secrets', () => {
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
            'signing_secret',
            'secret_key',
        ])
        const allColumns = new Set<string>()
        for (const { name, sql } of tables) {
            for (const column of parseTable(sql, name).columns) {
                allColumns.add(column)
                expect(
                    forbidden.has(column),
                    `unexpected plaintext secret column ${name}.${column}`
                ).toBe(false)
            }
        }
        expect(
            [...allColumns].filter((column) => column.includes('secret')).sort()
        ).toEqual(['secret_rotated_at', 'secret_sealed'])
        expect(
            [...allColumns]
                .filter(
                    (column) =>
                        column.includes('token') ||
                        column.includes('fingerprint')
                )
                .sort()
        ).toEqual(['request_fingerprint', 'token_hash', 'verification_token'])
    })

    it('mirrors secret_sealed as required encryptedText text columns with no defaults', () => {
        for (const table of [
            runtimeAppWebhookEndpoints,
            runtimeAppWebhookSubscriptions,
        ]) {
            const config = getTableConfig(table)
            const column = config.columns.find(
                (candidate) => candidate.name === 'secret_sealed'
            )
            expect(column).toMatchObject({
                notNull: true,
                dataType: 'custom',
                hasDefault: false,
            })
        }
        const webhookSql = flat(migrationSql('_0335_runtime_app_webhooks'))
        expect(webhookSql).toContain('"secret_sealed" text NOT NULL')
        expect(webhookSql).not.toMatch(/"secret_sealed"\s+text[^,]*DEFAULT/)
    })
})
