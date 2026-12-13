import {
    index,
    pgTable,
    text,
    timestamp,
    uniqueIndex,
    uuid,
} from 'drizzle-orm/pg-core'

import { user } from '../identity/auth'

import { projects } from './deployment'
import { environmentVariables, environments } from './environment'

/**
 * A named secret the manifest can reference as `secret://<name>`.
 *
 * ── WHAT THIS IS, AND IS NOT ───────────────────────────────────────────────
 * The row maps a stable NAME (the string written in `deployer.yaml`) to the
 * sealed `environment_variables` row that actually holds the value. It is a
 * pointer and nothing else: there is no value column, and the codec on
 * `environment_variables.value` remains the only place the value lives.
 *
 * The name is project-scoped and unique, so renaming a binding is an explicit
 * delete + create rather than a silent move. `environment_id` and `variable_id`
 * cascade with the target rows: losing the value must not leave a reference
 * that claims a secret exists.
 */
export const secretReferences = pgTable(
    'secret_references',
    {
        id: uuid('id').primaryKey().defaultRandom(),
        projectId: uuid('project_id')
            .notNull()
            .references(() => projects.id, { onDelete: 'cascade' }),
        environmentId: uuid('environment_id')
            .notNull()
            .references(() => environments.id, { onDelete: 'cascade' }),
        variableId: uuid('variable_id')
            .notNull()
            .references(() => environmentVariables.id, { onDelete: 'cascade' }),
        name: text('name').notNull(),
        description: text('description'),
        createdBy: text('created_by').references(() => user.id, {
            onDelete: 'set null',
        }),
        createdAt: timestamp('created_at', { withTimezone: true })
            .defaultNow()
            .notNull(),
        updatedAt: timestamp('updated_at', { withTimezone: true })
            .defaultNow()
            .notNull(),
    },
    (table) => [
        uniqueIndex('secret_references_project_name_uidx').on(
            table.projectId,
            table.name
        ),
        index('secret_references_environment_idx').on(table.environmentId),
        index('secret_references_variable_idx').on(table.variableId),
    ]
)
