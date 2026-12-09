import { sql } from 'drizzle-orm'
import {
    boolean,
    index,
    integer,
    pgTable,
    text,
    timestamp,
    uniqueIndex,
    uuid,
} from 'drizzle-orm/pg-core'

import { user } from '@deployer/nest-schema/global/identity/auth'
import {
    projects,
    services,
} from '@deployer/nest-schema/global/project/deployment'
import { environments } from '@deployer/nest-schema/global/project/environment'

import { encryptedText } from '../../codecs/codec-registry'
import { organization } from '../identity/organization'

/**
 * SHARED VARIABLE GROUPS (PROJ-026).
 *
 * A group is a named set of variables owned by a project (NULL owner = a
 * platform-wide group readable by every project, editable by none). It is
 * attached to environments (every service in them) or services (every
 * environment of them), and resolves as the `group` layer — above the
 * environment's own rows and BELOW the service's own values.
 */
export const variableGroups = pgTable(
    'variable_groups',
    {
        id: uuid('id').primaryKey().defaultRandom(),
        /** Tenant boundary. `project_id` may be null, so the writer stamps this explicitly. */
        organizationId: text('organization_id')
            .notNull()
            .references(() => organization.id, { onDelete: 'restrict' }),
        projectId: uuid('project_id').references(() => projects.id, {
            onDelete: 'cascade',
        }),
        name: text('name').notNull(),
        description: text('description'),
        createdBy: text('created_by').references(() => user.id, {
            onDelete: 'set null',
        }),
        createdAt: timestamp('created_at')
            .$defaultFn(() => new Date())
            .notNull(),
        updatedAt: timestamp('updated_at')
            .$defaultFn(() => new Date())
            .notNull(),
    },
    (table) => [
        index('variable_groups_organization_id_idx').on(table.organizationId),
    ]
)

/** One variable in a group. The value is sealed exactly like the env rows. */
export const variableGroupVariables = pgTable(
    'variable_group_variables',
    {
        id: uuid('id').primaryKey().defaultRandom(),
        groupId: uuid('group_id')
            .notNull()
            .references(() => variableGroups.id, { onDelete: 'cascade' }),
        key: text('key').notNull(),
        value: encryptedText('value').notNull(),
        isSecret: boolean('is_secret').default(false).notNull(),
        description: text('description'),
        createdAt: timestamp('created_at')
            .$defaultFn(() => new Date())
            .notNull(),
        updatedAt: timestamp('updated_at')
            .$defaultFn(() => new Date())
            .notNull(),
    },
    (table) => [
        uniqueIndex('variable_group_variables_group_key_idx').on(
            table.groupId,
            table.key
        ),
    ]
)

/**
 * Where a group applies. Exactly one target is set: a service (all its
 * environments) or an environment (all its services). Higher `priority` wins
 * against another attached group; the service's own values still win.
 */
export const variableGroupAttachments = pgTable(
    'variable_group_attachments',
    {
        id: uuid('id').primaryKey().defaultRandom(),
        groupId: uuid('group_id')
            .notNull()
            .references(() => variableGroups.id, { onDelete: 'cascade' }),
        serviceId: uuid('service_id').references(() => services.id, {
            onDelete: 'cascade',
        }),
        environmentId: uuid('environment_id').references(
            () => environments.id,
            { onDelete: 'cascade' }
        ),
        priority: integer('priority').default(0).notNull(),
        createdAt: timestamp('created_at')
            .$defaultFn(() => new Date())
            .notNull(),
    },
    (table) => [
        // Postgres treats NULLs as distinct, so a plain unique index would let
        // a service and an environment attachment collide; these two partial
        // indexes make "attached twice to the same target" a DB error.
        uniqueIndex('variable_group_attachments_service_idx')
            .on(table.groupId, table.serviceId)
            .where(sql`${table.serviceId} is not null`),
        uniqueIndex('variable_group_attachments_environment_idx')
            .on(table.groupId, table.environmentId)
            .where(sql`${table.environmentId} is not null`),
    ]
)
