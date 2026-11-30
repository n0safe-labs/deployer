import { sql } from 'drizzle-orm'
import type { AnyPgColumn } from 'drizzle-orm/pg-core'
import {
    boolean,
    check,
    index,
    integer,
    jsonb,
    pgTable,
    text,
    timestamp,
    uniqueIndex,
    uuid,
} from 'drizzle-orm/pg-core'

import { groups } from '@deployer/nest-schema/global/project/group'
import { services } from '@deployer/nest-schema/global/project/deployment'

/**
 * The ingress model (`22-network-middleware.md`, implemented from
 * `22c-middleware-implementation.md`).
 *
 * A definition is a named, typed middleware; a chain orders definitions; a route names the
 * chains a request passes through. The legacy `traefik_middlewares` blob is NOT widened: its
 * unique index could not constrain global rows and it has no ordering or environment dimension.
 *
 * Partial unique indexes carry the NULL-scoped rules the generator cannot infer: a global row
 * has no group/service, so `unique(service_id, name)` never constrained it.
 */

const scopeColumns = {
    scopeKind: text('scope_kind').notNull().default('global'),
    groupId: uuid('group_id').references(() => groups.id, {
        onDelete: 'cascade',
    }),
    serviceId: uuid('service_id').references(() => services.id, {
        onDelete: 'cascade',
    }),
}

const scopeCheck = (name: string) =>
    check(
        name,
        sql`(${sql.identifier('scope_kind')} = 'global' AND ${sql.identifier('group_id')} IS NULL AND ${sql.identifier('service_id')} IS NULL)
         OR (${sql.identifier('scope_kind')} = 'group' AND ${sql.identifier('group_id')} IS NOT NULL AND ${sql.identifier('service_id')} IS NULL)
         OR (${sql.identifier('scope_kind')} = 'service' AND ${sql.identifier('service_id')} IS NOT NULL AND ${sql.identifier('group_id')} IS NULL)`
    )

const ownerCheck = (name: string) =>
    check(name, sql`${sql.identifier('owner')} IN ('operator', 'generated')`)

export const middlewareDefinitions = pgTable(
    'middleware_definitions',
    {
        id: uuid('id').primaryKey().defaultRandom(),
        name: text('name').notNull(),
        kind: text('kind').notNull(),
        kindVersion: integer('kind_version').notNull().default(1),
        ...scopeColumns,
        owner: text('owner').notNull().default('operator'),
        description: text('description'),
        config: jsonb('config')
            .$type<Record<string, unknown>>()
            .notNull()
            .default({}),
        enabled: boolean('enabled').notNull().default(true),
        /** Optimistic concurrency: every PATCH sends it back; a mismatch is 409. */
        rowVersion: integer('row_version').notNull().default(1),
        createdAt: timestamp('created_at').notNull().defaultNow(),
        updatedAt: timestamp('updated_at').notNull().defaultNow(),
    },
    (table) => [
        index('middleware_definitions_kind_idx').on(table.kind),
        index('middleware_definitions_group_idx').on(table.groupId),
        index('middleware_definitions_service_idx').on(table.serviceId),
        uniqueIndex('middleware_definitions_global_name_uq')
            .on(table.name)
            .where(sql`${table.scopeKind} = 'global'`),
        uniqueIndex('middleware_definitions_scoped_name_uq')
            .on(
                table.scopeKind,
                sql`coalesce(${table.groupId}, ${table.serviceId})`,
                table.name
            )
            .where(sql`${table.scopeKind} <> 'global'`),
        check(
            'middleware_definitions_kind_version_check',
            sql`${table.kindVersion} >= 1`
        ),
        check(
            'middleware_definitions_row_version_check',
            sql`${table.rowVersion} >= 1`
        ),
        ownerCheck('middleware_definitions_owner_check'),
        scopeCheck('middleware_definitions_scope_check'),
    ]
)

/** A delta over the definition's base config, scoped to a group/service and env kind. */
export const middlewareValues = pgTable(
    'middleware_values',
    {
        id: uuid('id').primaryKey().defaultRandom(),
        definitionId: uuid('definition_id')
            .notNull()
            .references(() => middlewareDefinitions.id, {
                onDelete: 'cascade',
            }),
        ...scopeColumns,
        envKind: text('env_kind'),
        config: jsonb('config')
            .$type<Record<string, unknown>>()
            .notNull()
            .default({}),
        enforced: boolean('enforced').notNull().default(false),
        createdAt: timestamp('created_at').notNull().defaultNow(),
        updatedAt: timestamp('updated_at').notNull().defaultNow(),
    },
    (table) => [
        index('middleware_values_definition_idx').on(table.definitionId),
        index('middleware_values_group_idx').on(table.groupId),
        index('middleware_values_service_idx').on(table.serviceId),
        uniqueIndex('middleware_values_global_env_uq')
            .on(table.definitionId, sql`coalesce(${table.envKind}, '*')`)
            .where(sql`${table.scopeKind} = 'global'`),
        uniqueIndex('middleware_values_scoped_env_uq')
            .on(
                table.definitionId,
                table.scopeKind,
                sql`coalesce(${table.groupId}, ${table.serviceId})`,
                sql`coalesce(${table.envKind}, '*')`
            )
            .where(sql`${table.scopeKind} <> 'global'`),
        check(
            'middleware_values_env_kind_check',
            sql`${table.envKind} IS NULL OR ${table.envKind} IN ('production','staging','development','custom')`
        ),
        scopeCheck('middleware_values_scope_check'),
    ]
)

export const middlewareChains = pgTable(
    'middleware_chains',
    {
        id: uuid('id').primaryKey().defaultRandom(),
        name: text('name').notNull(),
        ...scopeColumns,
        owner: text('owner').notNull().default('operator'),
        description: text('description'),
        enabled: boolean('enabled').notNull().default(true),
        rowVersion: integer('row_version').notNull().default(1),
        createdAt: timestamp('created_at').notNull().defaultNow(),
        updatedAt: timestamp('updated_at').notNull().defaultNow(),
    },
    (table) => [
        index('middleware_chains_group_idx').on(table.groupId),
        index('middleware_chains_service_idx').on(table.serviceId),
        uniqueIndex('middleware_chains_global_name_uq')
            .on(table.name)
            .where(sql`${table.scopeKind} = 'global'`),
        uniqueIndex('middleware_chains_scoped_name_uq')
            .on(
                table.scopeKind,
                sql`coalesce(${table.groupId}, ${table.serviceId})`,
                table.name
            )
            .where(sql`${table.scopeKind} <> 'global'`),
        ownerCheck('middleware_chains_owner_check'),
        scopeCheck('middleware_chains_scope_check'),
    ]
)

export const middlewareChainEntries = pgTable(
    'middleware_chain_entries',
    {
        id: uuid('id').primaryKey().defaultRandom(),
        chainId: uuid('chain_id')
            .notNull()
            .references(() => middlewareChains.id, { onDelete: 'cascade' }),
        definitionId: uuid('definition_id')
            .notNull()
            // RESTRICT: a definition used by a chain cannot vanish (A6).
            .references(() => middlewareDefinitions.id, {
                onDelete: 'restrict',
            }),
        position: integer('position').notNull(),
        overrides: jsonb('overrides')
            .$type<Record<string, unknown>>()
            .notNull()
            .default({}),
        enabled: boolean('enabled').notNull().default(true),
        createdAt: timestamp('created_at').notNull().defaultNow(),
    },
    (table) => [
        uniqueIndex('middleware_chain_entries_position_uq').on(
            table.chainId,
            table.position
        ),
        uniqueIndex('middleware_chain_entries_definition_uq').on(
            table.chainId,
            table.definitionId
        ),
        index('middleware_chain_entries_definition_idx').on(table.definitionId),
        check(
            'middleware_chain_entries_position_check',
            sql`${table.position} >= 0`
        ),
    ]
)

export const ingressRoutes = pgTable(
    'ingress_routes',
    {
        id: uuid('id').primaryKey().defaultRandom(),
        /** Router-name base; the compiler appends `-<lane>`. */
        name: text('name').notNull(),
        owner: text('owner').notNull().default('operator'),
        source: text('source').notNull(),
        sourceRef: text('source_ref'),
        serviceId: uuid('service_id')
            .notNull()
            .references(() => services.id, { onDelete: 'cascade' }),
        /** Null when `external_url` names the origin; the owner still names the service. */
        port: integer('port'),
        /** An origin outside the overlay (an ExternalName Service such as a CDN). */
        externalUrl: text('external_url'),
        protocol: text('protocol').notNull().default('http'),
        matcher: jsonb('matcher')
            .$type<Record<string, unknown>>()
            .notNull()
            .default({}),
        priority: integer('priority'),
        chains: jsonb('chains').$type<string[]>().notNull().default([]),
        tls: text('tls').notNull().default('inherit'),
        redirects: jsonb('redirects').$type<unknown[]>().notNull().default([]),
        split: jsonb('split').$type<unknown>(),
        visibility: text('visibility').notNull(),
        enabled: boolean('enabled').notNull().default(true),
        rowVersion: integer('row_version').notNull().default(1),
        createdAt: timestamp('created_at').notNull().defaultNow(),
        updatedAt: timestamp('updated_at').notNull().defaultNow(),
    },
    (table) => [
        index('ingress_routes_service_idx').on(table.serviceId),
        index('ingress_routes_source_idx').on(table.source, table.sourceRef),
        uniqueIndex('ingress_routes_generated_identity_uq')
            .on(table.source, table.sourceRef)
            .where(
                sql`${table.source} <> 'platform' AND ${table.sourceRef} IS NOT NULL`
            ),
        uniqueIndex('ingress_routes_platform_name_uq')
            .on(table.name)
            .where(sql`${table.source} = 'platform'`),
        uniqueIndex('ingress_routes_enabled_name_uq')
            .on(table.name)
            .where(sql`${table.enabled}`),
        ownerCheck('ingress_routes_owner_check'),
        check(
            'ingress_routes_source_check',
            sql`${table.source} IN ('platform','mapping','deploy','preview')`
        ),
        check(
            'ingress_routes_port_check',
            sql`${table.port} IS NULL OR ${table.port} BETWEEN 1 AND 65535`
        ),
        check(
            'ingress_routes_external_url_check',
            sql`${table.externalUrl} IS NULL OR ${table.externalUrl} ~* '^https?://'`
        ),
        /** Exactly one target: a port on the overlay, or an external URL. */
        check(
            'ingress_routes_target_check',
            sql`(${table.externalUrl} IS NULL AND ${table.port} IS NOT NULL)
             OR (${table.externalUrl} IS NOT NULL AND ${table.port} IS NULL)`
        ),
        check(
            'ingress_routes_external_split_check',
            sql`${table.externalUrl} IS NULL OR ${table.split} IS NULL`
        ),
        check(
            'ingress_routes_protocol_check',
            sql`${table.protocol} IN ('http','https','udp')`
        ),
        check(
            'ingress_routes_tls_check',
            sql`${table.tls} IN ('inherit','acme','edge','none')`
        ),
        check(
            'ingress_routes_visibility_check',
            sql`${table.visibility} IN ('private','public')`
        ),
        check(
            'ingress_routes_priority_check',
            sql`${table.priority} IS NULL OR ${table.priority} >= 1`
        ),
        check(
            'ingress_routes_split_check',
            sql`${table.split} IS NULL OR jsonb_array_length(${table.split} -> 'backends') >= 2`
        ),
        check(
            'ingress_routes_source_ref_check',
            sql`${table.source} = 'platform' OR ${table.sourceRef} IS NOT NULL`
        ),
    ]
)

export const ingressConfigSnapshots = pgTable(
    'ingress_config_snapshots',
    {
        id: uuid('id').primaryKey().defaultRandom(),
        envKind: text('env_kind').notNull(),
        hash: text('hash').notNull(),
        content: jsonb('content').$type<Record<string, unknown>>().notNull(),
        reason: text('reason').notNull(),
        actor: text('actor'),
        source: text('source').notNull().default('publish'),
        restoredFrom: uuid('restored_from').references(
            (): AnyPgColumn => ingressConfigSnapshots.id,
            { onDelete: 'set null' }
        ),
        /** At most one live document per environment; the swap is one transaction (A7). */
        active: boolean('active').notNull().default(false),
        createdAt: timestamp('created_at').notNull().defaultNow(),
    },
    (table) => [
        uniqueIndex('ingress_config_snapshots_hash_uq').on(table.hash),
        uniqueIndex('ingress_config_snapshots_active_uq')
            .on(table.envKind)
            .where(sql`${table.active}`),
        index('ingress_config_snapshots_created_idx').on(table.createdAt),
        check(
            'ingress_config_snapshots_env_kind_check',
            sql`${table.envKind} IN ('production','staging','development','custom')`
        ),
        check(
            'ingress_config_snapshots_source_check',
            sql`${table.source} IN ('publish','rollback','backfill')`
        ),
    ]
)

export type MiddlewareDefinitionRow = typeof middlewareDefinitions.$inferSelect
export type MiddlewareValueRow = typeof middlewareValues.$inferSelect
export type MiddlewareChainRow = typeof middlewareChains.$inferSelect
export type MiddlewareChainEntryRow = typeof middlewareChainEntries.$inferSelect
export type IngressRouteRow = typeof ingressRoutes.$inferSelect
export type IngressConfigSnapshotRow =
    typeof ingressConfigSnapshots.$inferSelect
