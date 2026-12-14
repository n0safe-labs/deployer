import { sql } from 'drizzle-orm'
import {
    pgTable,
    text,
    timestamp,
    boolean,
    uuid,
    jsonb,
    pgEnum,
    integer,
    index,
    uniqueIndex,
    check,
} from 'drizzle-orm/pg-core'

import {
    envNameSchema,
    environmentKindSchema,
    environmentStatusSchema,
    variableResolutionStatusSchema,
} from '@deployer/contracts-common'
import type {
    EnvironmentRules,
    EnvironmentTrigger,
} from '@deployer/contracts-entities'

import { encryptedJson, encryptedText } from '../../codecs/codec-registry'
import { user } from '../identity/auth'
import { organization } from '../identity/organization'
import { zodEnumToPgEnumValues } from '../utils/zod-enum'

import { projects, services } from './deployment'

// Environment kinds (the primitive TYPE: stable | preview | ephemeral)
export const environmentKindEnum = pgEnum('environment_kind', [
    ...zodEnumToPgEnumValues(environmentKindSchema),
])

// Legacy environment "type" (built-in names) — kept for backward-compat
export const environmentTypeEnum = pgEnum('environment_type', [
    ...zodEnumToPgEnumValues(envNameSchema),
])

// Environment status enum
export const environmentStatusEnum = pgEnum('environment_status', [
    ...zodEnumToPgEnumValues(environmentStatusSchema),
])

// Variable resolution status enum
export const variableResolutionStatusEnum = pgEnum(
    'variable_resolution_status',
    [...zodEnumToPgEnumValues(variableResolutionStatusSchema)]
)

// Environment templates - reusable environment configurations
export const environmentTemplates = pgTable('environment_templates', {
    id: uuid('id').primaryKey().defaultRandom(),
    name: text('name').notNull(),
    description: text('description'),
    type: environmentTypeEnum('type').notNull(),
    isDefault: boolean('is_default').default(false).notNull(),
    // Configuration templates
    defaultVariables: jsonb('default_variables')
        .$type<
            {
                key: string
                value: string
                isSecret?: boolean
                description?: string
            }[]
        >()
        .default([]),
    variableDefinitions: jsonb('variable_definitions')
        .$type<
            {
                key: string
                description?: string
                required?: boolean
                defaultValue?: string
                validation?: {
                    type:
                        | 'regex'
                        | 'url'
                        | 'email'
                        | 'number'
                        | 'boolean'
                        | 'enum'
                    value: string
                    message?: string
                }[]
                category?: string
            }[]
        >()
        .default([]),
    deploymentSettings: jsonb('deployment_settings').$type<{
        autoDeployEnabled?: boolean
        deploymentStrategy?: string
        healthCheckEnabled?: boolean
        rollbackEnabled?: boolean
        maxInstances?: number
        resourceLimits?: {
            memory?: string
            cpu?: string
            storage?: string
        }
    }>(),
    securitySettings: jsonb('security_settings').$type<{
        requireApproval?: boolean
        allowedIPs?: string[]
        sslRequired?: boolean
        corsOrigins?: string[]
        rateLimit?: number
    }>(),
    createdBy: text('created_by')
        .notNull()
        .references(() => user.id, { onDelete: 'cascade' }),
    createdAt: timestamp('created_at')
        .$defaultFn(() => new Date())
        .notNull(),
    updatedAt: timestamp('updated_at')
        .$defaultFn(() => new Date())
        .notNull(),
})

// Environments - actual environment instances
export const environments = pgTable(
    'environments',
    {
        id: uuid('id').primaryKey().defaultRandom(),
        /** Tenant boundary, auto-stamped from `project_id` by migration 0121's trigger. */
        organizationId: text('organization_id')
            .notNull()
            .references(() => organization.id, { onDelete: 'restrict' }),
        name: text('name').notNull(),
        slug: text('slug').notNull(), // URL-safe identifier
        description: text('description'),
        type: environmentTypeEnum('type').notNull(),
        /** The primitive KIND: stable | preview | ephemeral (decoupled from name). */
        kind: environmentKindEnum('kind').default('stable').notNull(),
        /** Per-env rules (profiles, autoDeploy, strategy, health gate, replicas…). Null when unset. */
        rules: jsonb('rules').$type<EnvironmentRules | null>(),
        /** How a preview/ephemeral env is triggered (PR, branch, webhook, schedule). */
        trigger: jsonb('trigger').$type<EnvironmentTrigger | null>(),
        status: environmentStatusEnum('status').default('pending').notNull(),
        // Optional template association
        templateId: uuid('template_id').references(
            () => environmentTemplates.id,
            {
                onDelete: 'set null',
            }
        ),
        // Project association - environments can be project-specific or global
        projectId: uuid('project_id')
            .notNull()
            .references(() => projects.id, { onDelete: 'cascade' }),
        // Environment configuration
        domainConfig: jsonb('domain_config').$type<{
            baseDomain?: string
            subdomain?: string
            customDomain?: string
            sslEnabled?: boolean
            sslCertPath?: string
        }>(),
        networkConfig: jsonb('network_config').$type<{
            allowedIPs?: string[]
            corsOrigins?: string[]
            rateLimit?: number
            proxyTimeout?: number
        }>(),
        deploymentConfig: jsonb('deployment_config').$type<{
            autoDeployEnabled?: boolean
            deploymentStrategy?:
                'rolling' | 'blue-green' | 'canary' | 'recreate'
            healthCheckEnabled?: boolean
            rollbackEnabled?: boolean
            maxInstances?: number
            deployTimeoutMinutes?: number
        }>(),
        resourceLimits: jsonb('resource_limits').$type<{
            memory?: string
            cpu?: string
            storage?: string
            maxServices?: number
        }>(),
        // Preview-specific settings
        previewSettings: jsonb('preview_settings').$type<{
            autoCleanupEnabled?: boolean
            cleanupAfterDays?: number
            sourceType?: 'branch' | 'pr' | 'commit'
            sourceBranch?: string
            sourcePR?: number
            sourceCommit?: string
            expiresAt?: string
        }>(),
        // Metadata
        metadata: jsonb('metadata').$type<{
            lastHealthCheck?: string
            serviceCount?: number
            deploymentCount?: number
            lastDeployment?: string
            accessCount?: number
            tags?: string[]
            /** The env's approval gate. No column by design. */
            requireApproval?: boolean
        }>(),
        isActive: boolean('is_active').default(true).notNull(),
        /**
         * E03 pause stamp. `isActive` stays the authority (every existing
         * deploy gate reads it); these columns only say WHEN/WHY it went
         * false and what `status` to restore on resume. Null on every row
         * that predates the pause feature and on legacy isActive toggles.
         */
        pausedAt: timestamp('paused_at', { withTimezone: true }),
        pausedBy: text('paused_by').references(() => user.id, {
            onDelete: 'set null',
        }),
        pausedStatus: environmentStatusEnum('paused_status'),
        createdBy: text('created_by')
            .notNull()
            .references(() => user.id, { onDelete: 'cascade' }),
        createdAt: timestamp('created_at')
            .$defaultFn(() => new Date())
            .notNull(),
        updatedAt: timestamp('updated_at')
            .$defaultFn(() => new Date())
            .notNull(),
    },
    (table) => [
        // PROJ-050: an environment is addressed by NAME or SLUG (deploy
        // references accept either), so both must be unique per project —
        // otherwise the lookup that picks the first row decides the target.
        uniqueIndex('environments_project_name_uniq').on(
            table.projectId,
            table.name
        ),
        index('environments_organization_id_idx').on(table.organizationId),
        uniqueIndex('environments_project_slug_uniq').on(
            table.projectId,
            table.slug
        ),
        // E03 (migration 0215): an active environment carries no pause
        // stamp. Identical name/expression to the migration's CHECK.
        check(
            'environments_active_paused_at_check',
            sql`NOT ${table.isActive} OR ${table.pausedAt} IS NULL`
        ),
    ]
)

// Service × environment link — a service participates in an env with overrides.
export const serviceEnvironments = pgTable(
    'service_environments',
    {
        id: uuid('id').primaryKey().defaultRandom(),
        serviceId: uuid('service_id')
            .notNull()
            .references(() => services.id, { onDelete: 'cascade' }),
        environmentId: uuid('environment_id')
            .notNull()
            .references(() => environments.id, { onDelete: 'cascade' }),
        isEnabled: boolean('is_enabled').default(true).notNull(),
        overrides: jsonb('overrides').$type<{
            disabled?: boolean
            replicas?: { min?: number; max?: number }
            strategy?: string
            providerRefOverride?: string
            runnerRefOverride?: string
            dependencyLinkPolicy?: unknown
        }>(),
        createdAt: timestamp('created_at')
            .$defaultFn(() => new Date())
            .notNull(),
        updatedAt: timestamp('updated_at')
            .$defaultFn(() => new Date())
            .notNull(),
    },
    (table) => [
        // The constraint exists in migration 0020 as raw SQL; declaring it here
        // is what keeps the Drizzle schema and the database from drifting
        // (PROJ-050). Two rows for one (service, environment) would double the
        // per-env override the resolver applies.
        uniqueIndex('service_environments_unique').on(
            table.serviceId,
            table.environmentId
        ),
    ]
)

// Environment variables - both static and dynamic
export const environmentVariables = pgTable(
    'environment_variables',
    {
        id: uuid('id').primaryKey().defaultRandom(),
        /** Tenant boundary, auto-stamped from `environment_id` by migration 0121's trigger. */
        organizationId: text('organization_id')
            .notNull()
            .references(() => organization.id, { onDelete: 'restrict' }),
        environmentId: uuid('environment_id')
            .notNull()
            .references(() => environments.id, { onDelete: 'cascade' }),
        /**
         * The service this row belongs to, or `null` for the environment layer.
         * A service-scoped row shadows an environment-wide key for THAT service
         * only, which is what stops one service's Variables tab from setting a
         * value every sibling receives.
         */
        serviceId: uuid('service_id').references(() => services.id, {
            onDelete: 'cascade',
        }),
        key: text('key').notNull(),
        // Encrypted at rest. This was `text("value")` — the highest-volume secret
        // store in the product, and the one place encryption was not applied, while
        // DNS/GitHub/GitLab credentials and cluster keys all used `encryptedText`.
        // A DB backup, a log line, or a read-only grant leaked every user's
        // credentials. `is_secret` only labels a row; encryption is unconditional so
        // the guarantee does not depend on a form setting the flag correctly.
        value: encryptedText('value').notNull(),
        isSecret: boolean('is_secret').default(false).notNull(),
        // PROJ-034: the value a PREVIEW deployment gets instead of `value`. Sealed
        // like `value` — a preview override is usually the less-privileged
        // credential, but it is still a credential.
        previewValue: encryptedText('preview_value'),
        // PROJ-034: the row exists only for previews; a stable environment never
        // receives it (`is_preview` in the roadmap item).
        isPreview: boolean('is_preview').default(false).notNull(),
        description: text('description'),
        category: text('category'), // for grouping in UI
        // Dynamic variable support
        isDynamic: boolean('is_dynamic').default(false).notNull(),
        template: text('template'), // Template with ${} placeholders for dynamic variables
        resolutionStatus:
            variableResolutionStatusEnum('resolution_status').default(
                'resolved'
            ),
        resolvedValue: encryptedText('resolved_value'), // Resolved value for dynamic variables — a secret too, so sealed like `value`.
        resolutionError: text('resolution_error'), // Error message if resolution fails
        lastResolved: timestamp('last_resolved'),
        /**
         * App-secret rotation (SEC-016 follow-up).
         *
         * A secret row carries a GENERATION: `value` is the active one and
         * `previousValue` the generation a running workload may still be using.
         * Rotation moves the old value here and bumps the version; the previous
         * generation is retired on the next SUCCESSFUL deployment of its scope.
         * Both columns are sealed by the same codec as `value`, so an old
         * generation is no easier to read than the active one.
         */
        secretVersion: integer('secret_version').default(1).notNull(),
        previousValue: encryptedText('previous_value'),
        previousVersion: integer('previous_version'),
        rotatedAt: timestamp('rotated_at'),
        // Variable references for dependency tracking
        references: jsonb('references')
            .$type<
                {
                    type: 'project' | 'service' | 'environment' | 'database'
                    id: string
                    property: string
                    path?: string
                }[]
            >()
            .default([]),
        createdBy: text('created_by')
            .notNull()
            .references(() => user.id, { onDelete: 'cascade' }),
        createdAt: timestamp('created_at')
            .$defaultFn(() => new Date())
            .notNull(),
        updatedAt: timestamp('updated_at')
            .$defaultFn(() => new Date())
            .notNull(),
    },
    (table) => [
        index('environment_variables_environment_service_idx').on(
            table.environmentId,
            table.serviceId
        ),
        index('environment_variables_organization_id_idx').on(
            table.organizationId
        ),
    ]
)

/**
 * One recorded secret-scan finding (SEC-017).
 *
 * A finding is written when a write path sees a credential shape it did not
 * store in the clear (redacted), refused (blocked), or when a rotation stores a
 * token the operator intentionally supplied. The row keeps a fingerprint and a
 * short preview — never the matched text — so the same leak can be correlated
 * across environments without the table becoming a second secret store.
 *
 * `variableId`/`deploymentId` are nullable: an environment-layer finding and a
 * build-log finding have no variable, and the build-log writer owns its own
 * persistence (the shared scanner only produces these values). No FK on
 * `deploymentId` on purpose: this table lives in the project schema and must not
 * import the runtime schema back.
 */
export const secretScanFindings = pgTable(
    'secret_scan_findings',
    {
        id: uuid('id').primaryKey().defaultRandom(),
        environmentId: uuid('environment_id')
            .notNull()
            .references(() => environments.id, { onDelete: 'cascade' }),
        serviceId: uuid('service_id').references(() => services.id, {
            onDelete: 'set null',
        }),
        variableId: uuid('variable_id').references(
            () => environmentVariables.id,
            { onDelete: 'cascade' }
        ),
        deploymentId: uuid('deployment_id'),
        key: text('key'),
        provider: text('provider').notNull(),
        confidence: text('confidence').notNull(),
        /** Already redacted; enough to recognise, never enough to use. */
        preview: text('preview').notNull(),
        fingerprint: text('fingerprint').notNull(),
        /** `blocked` refused the write; `redacted` stored a mask; `recorded` is an intentional secret. */
        policy: text('policy').notNull(),
        source: text('source').notNull(),
        detectedAt: timestamp('detected_at')
            .$defaultFn(() => new Date())
            .notNull(),
    },
    (table) => [
        index('secret_scan_findings_environment_detected_idx').on(
            table.environmentId,
            table.detectedAt
        ),
        index('secret_scan_findings_variable_idx').on(table.variableId),
    ]
)

// Environment services - tracks which services are deployed in each environment
export const environmentServices = pgTable('environment_services', {
    id: uuid('id').primaryKey().defaultRandom(),
    environmentId: uuid('environment_id')
        .notNull()
        .references(() => environments.id, { onDelete: 'cascade' }),
    serviceId: uuid('service_id')
        .notNull()
        .references(() => services.id, { onDelete: 'cascade' }),
    // Environment-specific service configuration
    serviceConfig: jsonb('service_config').$type<{
        branch?: string
        buildCommand?: string
        startCommand?: string
        environmentVariables?: Record<string, string>
        resourceLimits?: {
            memory?: string
            cpu?: string
            storage?: string
        }
        healthCheckPath?: string
        port?: number
        replicas?: number
    }>(),
    // Deployment status in this environment
    isDeployed: boolean('is_deployed').default(false).notNull(),
    lastDeploymentId: uuid('last_deployment_id'), // Reference to deployments table
    deploymentStatus: text('deployment_status').default('pending'), // pending, success, failed
    healthStatus: text('health_status').default('unknown'), // healthy, unhealthy, unknown
    lastHealthCheck: timestamp('last_health_check'),
    createdAt: timestamp('created_at')
        .$defaultFn(() => new Date())
        .notNull(),
    updatedAt: timestamp('updated_at')
        .$defaultFn(() => new Date())
        .notNull(),
})

// Variable templates - reusable variable configurations
export const variableTemplates = pgTable('variable_templates', {
    id: uuid('id').primaryKey().defaultRandom(),
    /**
     * The owning project (PROJ-008). NULL means a platform-curated/global
     * template: readable by every project, editable by none — only a template
     * whose `projectId` matches may be updated or deleted by that project.
     */
    projectId: uuid('project_id').references(() => projects.id, {
        onDelete: 'cascade',
    }),
    name: text('name').notNull(),
    description: text('description'),
    // Template content. Sealed as one document: a template may carry a
    // defaultValue, and a secret in a variable template must not persist in
    // clear (PROJ-008 / PROJ-020). The column stays jsonb.
    variables: encryptedJson('variables')
        .$type<
            {
                key: string
                template: string
                description?: string
                category?: string
                required?: boolean
                defaultValue?: string
                validation?: {
                    type:
                        | 'regex'
                        | 'url'
                        | 'email'
                        | 'number'
                        | 'boolean'
                        | 'enum'
                    value: string
                    message?: string
                }[]
            }[]
        >()
        .default([]),
    // Usage metadata
    isSystem: boolean('is_system').default(false).notNull(), // System vs user-created
    usageCount: integer('usage_count').default(0).notNull(),
    lastUsed: timestamp('last_used'),
    createdBy: text('created_by')
        .notNull()
        .references(() => user.id, { onDelete: 'cascade' }),
    createdAt: timestamp('created_at')
        .$defaultFn(() => new Date())
        .notNull(),
    updatedAt: timestamp('updated_at')
        .$defaultFn(() => new Date())
        .notNull(),
})

// Environment access logs - track who accessed environments and when
export const environmentAccessLogs = pgTable('environment_access_logs', {
    id: uuid('id').primaryKey().defaultRandom(),
    environmentId: uuid('environment_id')
        .notNull()
        .references(() => environments.id, { onDelete: 'cascade' }),
    userId: text('user_id').references(() => user.id, { onDelete: 'set null' }),
    action: text('action').notNull(), // view, deploy, rollback, delete, etc.
    ipAddress: text('ip_address'),
    userAgent: text('user_agent'),
    metadata: jsonb('metadata').$type<{
        details?: string
        serviceId?: string
        duration?: number
        success?: boolean
    }>(),
    timestamp: timestamp('timestamp')
        .$defaultFn(() => new Date())
        .notNull(),
})
