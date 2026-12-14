import {
    boolean,
    integer,
    jsonb,
    pgEnum,
    pgTable,
    text,
    timestamp,
    uniqueIndex,
    uuid,
} from 'drizzle-orm/pg-core'

/**
 * Deployment templates (FEAT-001/FEAT-002).
 *
 * A template is DATA plus a `config` blob whose shape is owned by the entity
 * contract (`@deployer/contracts-entities`). The catalogue is `isSystem = true`;
 * operator-provided templates are the same table with `isSystem = false`.
 */
export const templateKindEnum = pgEnum('template_kind', [
    'provider',
    'build',
    'deploy',
    'route',
    'preview',
    'dependency',
    'app',
    'database',
])

export const templateScopeEnum = pgEnum('template_scope', [
    'global',
    'provider',
    'project',
    'environment',
    'run',
])

export const templateStatusEnum = pgEnum('template_status', [
    'draft',
    'active',
    'deprecated',
    'archived',
])

export const deploymentTemplates = pgTable(
    'deployment_templates',
    {
        id: uuid('id').primaryKey().defaultRandom(),
        key: text('key').notNull(),
        name: text('name').notNull(),
        description: text('description'),
        kind: templateKindEnum('kind').notNull(),
        scope: templateScopeEnum('scope').notNull().default('project'),
        version: text('version').notNull().default('1.0.0'),
        status: templateStatusEnum('status').notNull().default('draft'),
        isSystem: boolean('is_system').notNull().default(false),
        metadata: jsonb('metadata').$type<Record<string, unknown> | null>(),
        config: jsonb('config').$type<Record<string, unknown>>().notNull(),
        createdBy: text('created_by'),
        createdAt: timestamp('created_at').defaultNow().notNull(),
        updatedAt: timestamp('updated_at').defaultNow().notNull(),
    },
    (table) => [
        uniqueIndex('deployment_templates_key_version_uidx').on(
            table.key,
            table.version
        ),
    ]
)

/**
 * One install of a template (FEAT-001): the project / environment / service
 * rows it produced. Provenance, not a cache — the rows it names are the real
 * aggregates and survive template deletion.
 */
export const templateInstallations = pgTable(
    'template_installations',
    {
        id: uuid('id').primaryKey().defaultRandom(),
        templateId: uuid('template_id')
            .notNull()
            .references(() => deploymentTemplates.id, { onDelete: 'cascade' }),
        templateKey: text('template_key').notNull(),
        templateVersion: text('template_version').notNull(),
        projectId: uuid('project_id').notNull(),
        environmentId: uuid('environment_id'),
        serviceId: uuid('service_id'),
        name: text('name').notNull(),
        status: text('status').notNull().default('installed'),
        /** The deployment the install triggered, when the caller asked for one. */
        deploymentId: uuid('deployment_id'),
        createdBy: text('created_by').notNull(),
        metadata: jsonb('metadata').$type<Record<string, unknown> | null>(),
        /**
         * D03: supplied marketplace parameter values by key, redacted — a
         * secret/generated parameter is recorded as `null`, never its value.
         * Provenance only; the live values live in the service env.
         */
        parameterOverrides: jsonb('parameter_overrides').$type<Record<
            string,
            string | null
        > | null>(),
        createdAt: timestamp('created_at').defaultNow().notNull(),
        updatedAt: timestamp('updated_at').defaultNow().notNull(),
    },
    (table) => [
        uniqueIndex('template_installations_project_service_uidx').on(
            table.projectId,
            table.serviceId
        ),
    ]
)

/** Monotonic counter used by the catalogue seeder to know when to re-seed. */
export const templateCatalogueState = pgTable('template_catalogue_state', {
    key: text('key').primaryKey(),
    revision: integer('revision').notNull().default(0),
    updatedAt: timestamp('updated_at').defaultNow().notNull(),
})
