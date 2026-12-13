import {
    boolean,
    index,
    jsonb,
    pgTable,
    text,
    timestamp,
    uniqueIndex,
    uuid,
} from 'drizzle-orm/pg-core'

import { user } from '../identity/auth'

import { projects } from './deployment'
import { environments } from './environment'

/**
 * One row of the environment variable matrix: the SHAPE of a key per
 * environment, not its value.
 *
 * ── WHAT THIS ROW IS ───────────────────────────────────────────────────────
 * The matrix screen shows the same key across every environment and whether
 * each cell is present. This table is the declaration behind that grid: scope,
 * required, value type, allowed values and the optional `secret://` binding.
 * Presence and the value hash are read from `environment_variables` (or
 * `secret_references`), never copied here.
 *
 * There is intentionally no `value` column. A plaintext cell is written through
 * the sealed `environment_variables` store and hashed for comparison; a secret
 * cell points at a `secret_references` name. `secret_ref` is a NAME, not a
 * value, so a leak of this table reveals the schema of the environment, not its
 * credentials.
 */
export const environmentMatrixRows = pgTable(
    'environment_matrix_rows',
    {
        id: uuid('id').primaryKey().defaultRandom(),
        projectId: uuid('project_id')
            .notNull()
            .references(() => projects.id, { onDelete: 'cascade' }),
        environmentId: uuid('environment_id')
            .notNull()
            .references(() => environments.id, { onDelete: 'cascade' }),
        /** The environment variable name, e.g. `DATABASE_URL`. */
        key: text('key').notNull(),
        /** Where the value is needed: at runtime, at build time, or both. */
        scope: text('scope')
            .$type<'runtime' | 'build' | 'both'>()
            .default('runtime')
            .notNull(),
        /** A missing required cell is a deployment-blocking diagnostic. */
        required: boolean('required').default(false).notNull(),
        valueType: text('value_type')
            .$type<'string' | 'number' | 'boolean' | 'url'>()
            .default('string')
            .notNull(),
        /** A closed set the value must belong to; empty means unconstrained. */
        allowedValues: jsonb('allowed_values')
            .$type<string[]>()
            .default([])
            .notNull(),
        /** `secret://<name>`; the binding lives in `secret_references`. */
        secretRef: text('secret_ref'),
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
        uniqueIndex('environment_matrix_rows_environment_key_uidx').on(
            table.environmentId,
            table.key
        ),
        index('environment_matrix_rows_project_idx').on(table.projectId),
        index('environment_matrix_rows_environment_idx').on(
            table.environmentId
        ),
    ]
)
