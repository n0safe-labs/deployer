import { sql } from 'drizzle-orm'
import {
    check,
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
 *
 * ── THE ENVIRONMENT-VARIABLE GRAMMAR (E07) ───────────────────────────────────
 * A FIXED (non-dynamic) service variable may hold exactly `${{secrets.NAME}}`
 * as its whole value, where NAME is a row of THIS table in the same project.
 * The stored service row keeps only that reference; the sealed value behind
 * the binding is substituted in memory at deploy time (runtime tier) and is
 * never returned by a read. NAME follows the declarative registry's own
 * pattern (`declarativeSecretNamePattern` in the project contracts), enforced
 * again by the `secret_references_name_check` constraint below (migration
 * 0227), so a binding the manifest grammar accepts is the only kind a
 * variable can ever name.
 *
 * ── NOT THE DYNAMIC-TEMPLATE GRAMMAR ─────────────────────────────────────────
 * A DYNAMIC row's `template` may contain `${secrets.KEY}` or `${{secrets.KEY}}`
 * tokens (see the project tier's `dynamic-variable-template` module): those
 * are SAME-SCOPE variable lookups resolved when the row is saved, and they keep
 * that meaning untouched. They are not this registry reference: they can be
 * embedded in larger text, they name a variable key in the same
 * (service, environment) scope rather than a `secret_references` binding, and
 * whole-value registry resolution never applies to a dynamic row. The two
 * grammars share the `secrets.` spelling by design and differ in scope, in
 * row kind (fixed vs dynamic) and in what they resolve through.
 */

/**
 * The registry name grammar, reused verbatim from the declarative contract
 * (`declarativeSecretNamePattern` =
 * `/^[a-z0-9][a-z0-9._-]{0,63}$/`). Kept here as a literal copy — the schema
 * package cannot import the contracts package without a cycle — and pinned by
 * the colocated spec against that exact source text.
 */
export const SECRET_REFERENCE_NAME_PATTERN = /^[a-z0-9][a-z0-9._-]{0,63}$/

/**
 * The whole-value fixed-row reference grammar: the entire value (ignoring
 * whitespace inside the braces) must be one `${{secrets.NAME}}` token whose
 * NAME matches {@link SECRET_REFERENCE_NAME_PATTERN}. A value that merely
 * CONTAINS such a token is a literal for this grammar, and a dynamic row's
 * template is never parsed here at all.
 */
export const SECRET_REFERENCE_VALUE_PATTERN =
    /^\$\{\{\s*secrets\.([a-z0-9][a-z0-9._-]{0,63})\s*\}\}$/

/** The registry name a whole-value reference names, or null when `value` is not one. Pure; no IO. */
export function parseSecretReferenceValue(value: unknown): string | null {
    if (typeof value !== 'string') return null
    const match = SECRET_REFERENCE_VALUE_PATTERN.exec(value)
    return match?.[1] ?? null
}

/** The canonical spelling of a reference: `${{secrets.NAME}}`, no inner padding. */
export function secretReferenceText(name: string): string {
    return `\${{secrets.${name}}}`
}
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
        // Migration 0227: the name guard — the same pattern the declarative
        // contract accepts, so no binding can exist that a variable reference
        // could never legally name.
        check(
            'secret_references_name_check',
            sql`${table.name} ~ '^[a-z0-9][a-z0-9._-]{0,63}$'`
        ),
        uniqueIndex('secret_references_project_name_uidx').on(
            table.projectId,
            table.name
        ),
        index('secret_references_environment_idx').on(table.environmentId),
        index('secret_references_variable_idx').on(table.variableId),
    ]
)
