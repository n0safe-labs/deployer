import { sql } from 'drizzle-orm'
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
    varchar,
    type AnyPgColumn,
} from 'drizzle-orm/pg-core'

import { user } from '../identity/auth'
import { organization } from '../identity/organization'

import { projects } from './deployment'

/**
 * The tree of groups and services.
 *
 * A group holds groups and services the way a directory holds directories and files; a service is
 * always a leaf. `project_id` is the compatibility bridge to the old flat `projects` row that owns
 * a group's services and collaborators: a real project becomes one top-level group, and everything
 * below it is a browser-created group now stored here.
 */
export const groups = pgTable(
    'groups',
    {
        id: uuid('id').primaryKey().defaultRandom(),
        /** Tenant boundary. No parent trigger: a group's project may be null, so writers stamp it. */
        organizationId: text('organization_id')
            .notNull()
            .references(() => organization.id, { onDelete: 'restrict' }),
        parentId: uuid('parent_id').references((): AnyPgColumn => groups.id, {
            onDelete: 'cascade',
        }),
        ownerId: text('owner_id')
            .notNull()
            .references(() => user.id, { onDelete: 'cascade' }),
        name: text('name').notNull(),
        /** One part of a path: lowercase letters, digits and dashes. */
        slug: text('slug').notNull(),
        description: text('description'),
        /** The legacy project that holds this group's services; null for groups below a project group. */
        projectId: uuid('project_id').references(() => projects.id, {
            onDelete: 'set null',
        }),
        /** `_internal`: hidden by default, read-only. */
        reserved: boolean('reserved').notNull().default(false),
        /** Optimistic concurrency for whole-tree saves: bumped on every group tree mutation. */
        version: integer('version').notNull().default(1),
        createdAt: timestamp('created_at')
            .$defaultFn(() => new Date())
            .notNull(),
        updatedAt: timestamp('updated_at')
            .$defaultFn(() => new Date())
            .notNull(),
    },
    (table) => [
        index('groups_parent_idx').on(table.parentId),
        index('groups_owner_idx').on(table.ownerId),
        index('groups_project_idx').on(table.projectId),
        index('groups_organization_id_idx').on(table.organizationId),
        uniqueIndex('groups_owner_parent_slug_idx').on(
            table.ownerId,
            sql`coalesce(${table.parentId}, '00000000-0000-0000-0000-000000000000'::uuid)`,
            table.slug
        ),
        check('groups_version_check', sql`${table.version} >= 1`),
    ]
)

/** One section value at one level, with enforcement and an optional environment-kind scope. */
export const groupSettings = pgTable(
    'group_settings',
    {
        id: uuid('id').primaryKey().defaultRandom(),
        groupId: uuid('group_id')
            .notNull()
            .references(() => groups.id, { onDelete: 'cascade' }),
        key: text('key').notNull(),
        value: jsonb('value').$type<unknown>().notNull(),
        /** Nothing below may loosen it: override/default values are fixed, merge lists may only grow. */
        enforced: boolean('enforced').notNull().default(false),
        /** Applies only to instances of this kind; null applies to all. */
        envKind: text('env_kind'),
        createdAt: timestamp('created_at')
            .$defaultFn(() => new Date())
            .notNull(),
        updatedAt: timestamp('updated_at')
            .$defaultFn(() => new Date())
            .notNull(),
    },
    (table) => [
        index('group_settings_group_idx').on(table.groupId),
        uniqueIndex('group_settings_scope_idx').on(
            table.groupId,
            table.key,
            sql`coalesce(${table.envKind}, '*')`
        ),
    ]
)

/**
 * Who may act on a group: one user or one role, at one of four levels. The subject is either an
 * identity user id or a role name. A grant is held on one group and applies to that group and
 * every group below it, up to the project root; effective access is the highest role that reaches.
 */
export const groupGrants = pgTable(
    'group_grants',
    {
        id: uuid('id').primaryKey().defaultRandom(),
        groupId: uuid('group_id')
            .notNull()
            .references(() => groups.id, { onDelete: 'cascade' }),
        subjectType: text('subject_type', { enum: ['user', 'role'] }).notNull(),
        subjectId: text('subject_id').notNull(),
        role: text('role', {
            enum: ['viewer', 'developer', 'maintainer', 'owner'],
        }).notNull(),
        createdBy: text('created_by').notNull(),
        createdAt: timestamp('created_at')
            .$defaultFn(() => new Date())
            .notNull(),
        updatedAt: timestamp('updated_at')
            .$defaultFn(() => new Date())
            .notNull(),
    },
    (table) => [
        index('group_grants_group_idx').on(table.groupId),
        index('group_grants_subject_lookup_idx').on(
            table.subjectType,
            table.subjectId
        ),
        uniqueIndex('group_grants_subject_idx').on(
            table.groupId,
            table.subjectType,
            table.subjectId
        ),
    ]
)
export type GroupGrantRow = typeof groupGrants.$inferSelect

/**
 * A narrowing of the choices below a group, for one key (never widens; restrictions intersect down
 * the tree). Kept apart from `group_settings` so a group can narrow a key without setting a value.
 * `allow` is `{ kind: 'values', values: string[] }` or `{ kind: 'range', min?, max? }`.
 */
export const groupSettingAllows = pgTable(
    'group_setting_allows',
    {
        id: uuid('id').primaryKey().defaultRandom(),
        groupId: uuid('group_id')
            .notNull()
            .references(() => groups.id, { onDelete: 'cascade' }),
        key: text('key').notNull(),
        /** Applies only to instances of this kind; null applies to all. */
        envKind: text('env_kind'),
        allow: jsonb('allow').$type<unknown>().notNull(),
        createdAt: timestamp('created_at')
            .$defaultFn(() => new Date())
            .notNull(),
        updatedAt: timestamp('updated_at')
            .$defaultFn(() => new Date())
            .notNull(),
    },
    (table) => [
        index('group_setting_allows_group_idx').on(table.groupId),
        uniqueIndex('group_setting_allows_scope_idx').on(
            table.groupId,
            table.key,
            sql`coalesce(${table.envKind}, '*')`
        ),
    ]
)

/** An environment declared on a group and inherited below it. */
export const groupEnvironments = pgTable(
    'group_environments',
    {
        id: uuid('id').primaryKey().defaultRandom(),
        groupId: uuid('group_id')
            .notNull()
            .references(() => groups.id, { onDelete: 'cascade' }),
        name: text('name').notNull(),
        kind: varchar('kind', { length: 32 }).notNull(),
        /** Promotion order: lower first. */
        order: integer('order').notNull().default(0),
        /** A lower group may not rename or remove it. */
        enforced: boolean('enforced').notNull().default(false),
        createdAt: timestamp('created_at')
            .$defaultFn(() => new Date())
            .notNull(),
    },
    (table) => [
        index('group_environments_group_idx').on(table.groupId),
        uniqueIndex('group_environments_name_idx').on(
            table.groupId,
            table.name
        ),
    ]
)

/** What a new service created in this group starts with, field by field. */
export const groupBlueprints = pgTable('group_blueprints', {
    groupId: uuid('group_id')
        .primaryKey()
        .references(() => groups.id, { onDelete: 'cascade' }),
    stack: text('stack'),
    primitive: text('primitive'),
    builder: text('builder'),
    runnerKind: text('runner_kind'),
    tier: text('tier'),
    owner: text('owner'),
    updatedAt: timestamp('updated_at')
        .$defaultFn(() => new Date())
        .notNull(),
})

/** Which declared environments each service runs in; none means one shared instance. */
export const groupServiceEnvironments = pgTable(
    'group_service_environments',
    {
        serviceId: uuid('service_id').notNull(),
        environmentId: uuid('environment_id')
            .notNull()
            .references(() => groupEnvironments.id, { onDelete: 'cascade' }),
    },
    (table) => [
        uniqueIndex('group_service_environments_idx').on(
            table.serviceId,
            table.environmentId
        ),
    ]
)

export type GroupRow = typeof groups.$inferSelect
export type GroupSettingRow = typeof groupSettings.$inferSelect
export type GroupSettingAllowRow = typeof groupSettingAllows.$inferSelect
export type GroupEnvironmentRow = typeof groupEnvironments.$inferSelect
export type GroupBlueprintRow = typeof groupBlueprints.$inferSelect

/** One port a service opens, and how far up the tree it reaches. */
export const servicePorts = pgTable(
    'service_ports',
    {
        id: uuid('id').primaryKey().defaultRandom(),
        serviceId: uuid('service_id').notNull(),
        name: text('name').notNull(),
        number: integer('number').notNull(),
        protocol: varchar('protocol', { length: 16 }).notNull(),
        exposureKind: varchar('exposure_kind', { length: 16 }).notNull(),
        /** For an ancestor exposure: the group whose subtree may reach it. */
        exposureGroupId: uuid('exposure_group_id'),
        confirmed: boolean('confirmed').notNull().default(true),
        createdAt: timestamp('created_at')
            .$defaultFn(() => new Date())
            .notNull(),
    },
    (table) => [
        uniqueIndex('service_ports_number_idx').on(
            table.serviceId,
            table.number,
            table.protocol
        ),
        index('service_ports_service_idx').on(table.serviceId),
    ]
)

/** A named connection from one service to another service's port. */
export const serviceBindings = pgTable(
    'service_bindings',
    {
        id: uuid('id').primaryKey().defaultRandom(),
        consumerId: uuid('consumer_id').notNull(),
        providerPortId: uuid('provider_port_id')
            .notNull()
            .references(() => servicePorts.id, { onDelete: 'cascade' }),
        alias: text('alias').notNull(),
        envVar: text('env_var'),
        consumerEnvId: uuid('consumer_env_id'),
        providerEnvId: uuid('provider_env_id'),
        createdAt: timestamp('created_at')
            .$defaultFn(() => new Date())
            .notNull(),
    },
    (table) => [index('service_bindings_consumer_idx').on(table.consumerId)]
)

/** Allow or deny between services inside a boundary; deny wins over everything. */
export const networkPolicies = pgTable(
    'network_policies',
    {
        id: uuid('id').primaryKey().defaultRandom(),
        groupId: uuid('group_id')
            .notNull()
            .references(() => groups.id, { onDelete: 'cascade' }),
        effect: varchar('effect', { length: 8 }).notNull(),
        fromServiceId: uuid('from_service_id'),
        toServiceId: uuid('to_service_id'),
        port: integer('port'),
        createdAt: timestamp('created_at')
            .$defaultFn(() => new Date())
            .notNull(),
    },
    (table) => [index('network_policies_group_idx').on(table.groupId)]
)
