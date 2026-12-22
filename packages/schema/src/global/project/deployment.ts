import { sql } from 'drizzle-orm'
import {
    pgTable,
    text,
    timestamp,
    boolean,
    integer,
    uuid,
    jsonb,
    pgEnum,
    index,
    uniqueIndex,
    check,
    type AnyPgColumn,
} from 'drizzle-orm/pg-core'

import { PROJECT_ROLES } from '@deployer/auth'
import {
    serviceProviderTypeSchema,
    serviceRunnerTypeSchema,
    serviceTypeSchema,
} from '@deployer/contracts-common'
import type {
    NetworkDnsRecordType,
    PreviewDatabaseStrategy,
    ServiceConfigFile,
    ServicePortMapping,
    ServiceProcess,
    ServiceSidecar,
} from '@deployer/contracts-entities'

import { encryptedJson, encryptedText } from '../../codecs/codec-registry'
import { traefikConfigBuilder } from '../../codecs/codec-registry'
import { user } from '../identity/auth'
import { organization } from '../identity/organization'
import { platformPlans } from '../platform/app-config'
import { sourceTypeEnum } from '../platform/deployment'
import { zodEnumToPgEnumValues } from '../utils/zod-enum'

/** JSONB column hint only: the zod schema in contracts-entities is the real validation. */
type PreviewDatabaseStrategyValue = PreviewDatabaseStrategy

/** H07: server-persisted draft metadata. Mirrors serviceDraftSetupSchema in contracts-entities. */
type ServiceDraftSetupValue = {
    unmet: string[]
    intent?: Record<string, unknown>
}

// Enums for deployment-related types
// project_role is the SSOT PROJECT_ROLES (owner/maintainer/deployer/viewer) —
// the canonical project roles from the permission system.
export const projectRoleEnum = pgEnum('project_role', [...PROJECT_ROLES] as [
    string,
    ...string[],
])

export const serviceTypeEnum = pgEnum('service_type', [
    ...zodEnumToPgEnumValues(serviceTypeSchema),
])

export const serviceProviderTypeEnum = pgEnum('service_provider_type', [
    ...zodEnumToPgEnumValues(serviceProviderTypeSchema),
])

export const serviceRunnerTypeEnum = pgEnum('service_runner_type', [
    ...zodEnumToPgEnumValues(serviceRunnerTypeSchema),
])

// Projects table - main container for all services and deployments
export const projects = pgTable(
    'projects',
    {
        id: uuid('id').primaryKey().defaultRandom(),
        /** Tenant boundary. Writers stamp it explicitly; the migration backfilled legacy rows. */
        organizationId: text('organization_id')
            .notNull()
            .references(() => organization.id, { onDelete: 'restrict' }),
        name: text('name').notNull(),
        description: text('description'),
        baseDomain: text('base_domain'), // e.g., "myapp.example.com"
        /** Provider-backed network config (DNS provider + zone + record policy). */
        network: jsonb('network').$type<{
            dnsProviderId?: string | null
            zoneId?: string | null
            zoneName?: string | null
            autoProvisionRecords?: boolean
            proxiedDefault?: boolean
            wildcardSubdomains?: boolean
            recordType?: NetworkDnsRecordType
            recordContent?: string | null
        } | null>(),
        ownerId: text('owner_id')
            .notNull()
            .references(() => user.id, { onDelete: 'cascade' }),
        /**
         * Capacity plan. `restrict` (not cascade) so a plan row an operator still
         * references cannot disappear and silently turn every limit into "no plan".
         */
        planId: text('plan_id')
            .notNull()
            .default('free')
            .references(() => platformPlans.id, { onDelete: 'restrict' }),
        settings: jsonb('settings').$type<{
            autoCleanupDays?: number
            maxPreviewEnvironments?: number
            defaultEnvironmentVariables?: Record<string, string>
            defaultReplicas?: { min: number; max: number }
            webhookSecret?: string
        }>(),
        metadata: jsonb('metadata').$type<{
            lastHealthIssue?: string
            healthStatus?: 'healthy' | 'degraded' | 'unhealthy'
            healthError?: string
            restartWarning?: boolean
            restartCount?: number
            lastRestartCheck?: string
            /** Archive stamp (ISO); absent means live. No column by design. */
            archivedAt?: string
        }>(),
        createdAt: timestamp('created_at')
            .$defaultFn(() => new Date())
            .notNull(),
        updatedAt: timestamp('updated_at')
            .$defaultFn(() => new Date())
            .notNull(),
    },
    (table) => [
        index('projects_plan_id_idx').on(table.planId),
        index('projects_organization_id_idx').on(table.organizationId),
    ]
)

// Services table - individual deployable components within projects
// Organized into logical sections for better readability and maintainability
export const services = pgTable(
    'services',
    {
        // ==========================================
        // IDENTITY & RELATIONSHIP
        // ==========================================
        id: uuid('id').primaryKey().defaultRandom(),
        /** Tenant boundary, auto-stamped from `project_id` by migration 0121's trigger. */
        organizationId: text('organization_id')
            .notNull()
            .references(() => organization.id, { onDelete: 'restrict' }),
        projectId: uuid('project_id')
            .notNull()
            .references(() => projects.id, { onDelete: 'cascade' }),
        /** The tree group that holds it; null until the tree is written. `project_id` stays for the legacy owner. */
        groupId: uuid('group_id'),
        name: text('name').notNull(), // Service name, e.g., "web", "api", "docs"
        description: text('description'), // Optional service description
        type: serviceTypeEnum('type').notNull(), // dokploy-style service type

        // ==========================================
        // SOURCE PROVIDER CONFIGURATION
        // Dynamic configuration based on provider registry
        // ==========================================
        providerId: serviceProviderTypeEnum('provider_id').notNull(), // Provider ID from registry: "github", "static", etc.
        // Dynamic provider configuration - validated against provider's ConfigSchema
        // Structure defined by the provider's getConfigSchema() method
        providerConfig:
            jsonb('provider_config').$type<Record<string, unknown>>(),

        // ==========================================
        // BUILD SYSTEM CONFIGURATION
        // Dynamic configuration based on builder registry
        // ==========================================
        builderId: serviceRunnerTypeEnum('builder_id').notNull(), // Builder ID from registry: "dockerfile", "nixpack", etc.
        // Dynamic builder configuration - validated against builder's ConfigSchema
        // Structure defined by the builder's getConfigSchema() method
        builderConfig: jsonb('builder_config').$type<Record<string, unknown>>(),

        // ==========================================
        // RUNTIME CONFIGURATION
        // ==========================================
        port: integer('port'), // Main service port
        /**
         * PROJ-048: the process list of a multi-process service (web/worker, each
         * with its own command, replicas and limits). NULL = one implicit process.
         */
        processes: jsonb('processes').$type<ServiceProcess[]>(),
        /**
         * PROJ-048: extra container ports and host-port mappings published by the
         * runner (Dokploy "ports"). `port` above stays the primary container port.
         */
        portMappings: jsonb('port_mappings').$type<ServicePortMapping[]>(),
        /**
         * POD: extra containers started beside the primary one. NULL = the
         * service is a single container. Realized only by the compose runner.
         */
        sidecars: jsonb('sidecars').$type<ServiceSidecar[]>(),
        /**
         * POD: files written per deployment and bind-mounted read-only at their
         * target (ConfigMap equivalent). NULL = no file mount.
         */
        configFiles: jsonb('config_files').$type<ServiceConfigFile[]>(),
        // Encrypted at rest (PROJ-020): the whole map is sealed, so a backup or a
        // log line sees no variable name and no value. The driver form is a jsonb
        // scalar holding the envelope; the column stays jsonb.
        environmentVariables: encryptedJson('environment_variables').$type<
            Record<string, string>
        >(),
        /**
         * Which keys of {@link environmentVariables} are SECRETS (PROJ-021): reads
         * return their value masked, and an update replaces a value only when the
         * caller sends a new one. Key NAMES only — never a value.
         */
        secretEnvironmentVariables: jsonb('secret_environment_variables').$type<
            string[]
        >(),
        /**
         * PROJ-025: `key → build|runtime|both` for the variables above. A key that is
         * absent is `runtime`. A `build` key reaches the builder (as a build arg, or
         * as a BuildKit secret when it is also a secret) and is removed from the
         * runtime env; `both` reaches both. Key names only — never a value.
         */
        environmentVariableScopes: jsonb('environment_variable_scopes').$type<
            Record<string, 'build' | 'runtime' | 'both'>
        >(),
        /**
         * PROJ-021: per-key "last changed by/at" for the SECRET variables above.
         * Key names, a timestamp and a user id only — never a value. Entries are
         * pruned with the variable, so a stale author cannot outlive its key.
         */
        environmentVariablesAudit: jsonb('environment_variables_audit').$type<
            Record<string, { at: string; by: string }>
        >(),
        resourceLimits: jsonb('resource_limits').$type<{
            memory?: string // e.g., "512m", "1g", "2g"
            cpu?: string // e.g., "0.5", "1", "2"
            storage?: string // e.g., "1g", "5g", "10g"
            // PROJ-042: what the SCHEDULER may reserve, when it differs from the cap.
            // Absent = the limit is also the reservation (CLUSTER-039).
            reservations?: { memory?: string; cpu?: string }
        }>(),
        /**
         * PROJ-043: the desired replica count. A scheduler-backed runner (swarm)
         * converges the workload to it; a single-container runner ignores it. The
         * per-environment `rules.replicas` bounds clamp it at resolve time.
         */
        replicas: integer('replicas').default(1).notNull(),
        /**
         * PROJ-042: what the engine does with an exited task. `null` = the runner's
         * own default (restart always); `maxAttempts` is what parks a crash loop
         * instead of letting it hammer the node.
         */
        restartPolicy: jsonb('restart_policy').$type<{
            condition?: 'none' | 'on-failure' | 'any'
            maxAttempts?: number
            delaySeconds?: number
        }>(),

        // ==========================================
        // HEALTH & MONITORING
        // ==========================================
        healthCheckPath: text('health_check_path').default('/health'),
        healthCheckInterval: integer('health_check_interval').default(30), // Seconds
        healthCheckTimeout: integer('health_check_timeout').default(10), // Seconds
        healthCheckRetries: integer('health_check_retries').default(3), // Number of retries
        // PROJ-047: the rest of the probe. `health_check_command` turns the probe into a
        // shell command; otherwise it is an HTTP probe at scheme://host:port/path.
        healthCheckMethod: text('health_check_method').default('GET'),
        healthCheckScheme: text('health_check_scheme').default('http'),
        healthCheckHost: text('health_check_host').default('127.0.0.1'),
        /** Probe port; null means the service's own `port`. */
        healthCheckPort: integer('health_check_port'),
        /** Grace period before failed probes count, in seconds (`StartPeriod`). */
        healthCheckStartPeriod: integer('health_check_start_period').default(0),
        /** HTTP status the probe must return; null means "any 2xx". */
        healthCheckExpectedStatus: integer('health_check_expected_status'),
        /** Substring the probe response body must contain. */
        healthCheckExpectedText: text('health_check_expected_text'),
        /** Shell command to run inside the container instead of an HTTP probe. */
        healthCheckCommand: text('health_check_command'),

        // ==========================================
        // DEPLOYMENT CONFIGURATION
        // ==========================================
        deploymentRetention: jsonb('deployment_retention')
            .$type<{
                maxSuccessfulDeployments?: number // Default: 5 - max successful deployments to keep
                // DEPLOY-052: local images to keep per service for rollback. The default (5) is
                // applied by the image GC policy, so the DDL default object stays untouched.
                maxImages?: number
                keepArtifacts?: boolean // Default: true - keep Docker images and build artifacts
                autoCleanup?: boolean // Default: true - auto-cleanup old deployments
                cleanupSchedule?: string // Cron expression for cleanup schedule
            }>()
            .default({
                maxSuccessfulDeployments: 5,
                keepArtifacts: true,
                autoCleanup: true,
            }),

        // ==========================================
        // ROUTING & NETWORK CONFIGURATION
        // ==========================================
        // Traefik configuration with variable support (~##domain##~, ~##containerName##~, etc.)
        // Variables are resolved during Traefik sync, not during storage
        traefikConfig: traefikConfigBuilder('traefik_config'),
        customDomains: jsonb('custom_domains').$type<string[]>(), // Additional custom domains
        /** Provider-backed network config (DNS provider + zone + record policy). */
        network: jsonb('network').$type<{
            dnsProviderId?: string | null
            zoneId?: string | null
            zoneName?: string | null
            recordType?: string
            recordContent?: string | null
            proxied?: boolean
            autoProvision?: boolean
            visibility?: 'private' | 'public'
            tls?: { enabled?: boolean; httpRedirect?: boolean }
            /** Provider records this service created (provider id, zone id, record id, name). */
            dnsRecords?: {
                id: string
                providerId: string
                zoneId: string
                name: string
            }[]
        } | null>(),

        // ==========================================
        // PREVIEW & MOCK CONFIGURATION (POC)
        // ==========================================
        // Contract this service implements (DI semantics — mocks must match the
        // replaced service's contractRef). See mock-config.schema.ts.
        implementsContract: jsonb('implements_contract').$type<{
            contractRef: string
            compatibility?: 'http' | 'grpc' | 'events'
        }>(),
        // Per-service preview resolution template (how previews of THIS service
        // resolve their backend dependencies). See preview-template.schema.ts.
        preview: jsonb('preview').$type<{
            backendResolution:
                | {
                      mode: 'shared'
                      targetServiceId?: string
                      targetEnvironment?: string
                  }
                | { mode: 'staging'; database?: PreviewDatabaseStrategyValue }
                | { mode: 'isolated'; database?: PreviewDatabaseStrategyValue }
                | { mode: 'ephemeral'; database?: PreviewDatabaseStrategyValue }
                | {
                      mode: 'external'
                      url: string
                      credentialRef?: string
                  }
                // legacy vocabulary, still resolved
                | { mode: 'linked-preview' }
                | { mode: 'fixed'; targetEnvironment: string }
                | { mode: 'mock'; mockRef: string; engine?: string }
                | {
                      mode: 'derive'
                      fromInputKey: string
                      fallbackEnvironment: string
                  }
            linkedServices?: {
                serviceId: string
                mode?:
                    | 'inherit'
                    | 'shared'
                    | 'staging'
                    | 'isolated'
                    | 'ephemeral'
                    | 'external'
                    | 'mock'
                    | 'fixed'
                mockRef?: string
                fixedEnvironment?: string
                envVar?: string
                database?: PreviewDatabaseStrategyValue
                externalUrl?: string
                credentialRef?: string
            }[]
            subdomainTemplate?: string
        }>(),

        // ==========================================
        // METADATA & STATE
        // ==========================================
        isActive: boolean('is_active').default(true).notNull(),
        /** H07: active rows deploy; draft rows are persisted but never deployable. */
        state: text('state').default('active').notNull(),
        /** H07: optimistic-concurrency counter for draft mutations + publish. */
        revision: integer('revision').default(1).notNull(),
        /** H07: draft blockers + original intent; cleared on publish. */
        setup: jsonb('setup').$type<ServiceDraftSetupValue | null>(),
        /** H07: who created the service row (draft author); null for legacy rows. */
        createdBy: text('created_by').references(() => user.id, {
            onDelete: 'set null',
        }),
        metadata: jsonb('metadata').$type<{
            tags?: string[] // Service tags
            category?: string // Service category
            icon?: string // Service icon URL or emoji
            color?: string // UI color for the service
            lastDeployedAt?: string // Last successful deployment timestamp
            lastDeployedBy?: string // User ID who triggered last deployment
            deploymentCount?: number // Total number of deployments
            customData?: Record<string, unknown> // Additional custom metadata
        }>(),

        // ==========================================
        // HIERARCHY (sub-services)
        // A sub-service is a REAL service row linked to its parent. Any service
        // may have children (they become orchestrators); a child may itself have
        // children — full nesting. parentPath is a materialized ancestor path
        // (e.g. "root/child/grandchild") for cheap subtree queries; depth is the
        // nesting level (root = 0).
        //
        // NOTE: `(): AnyPgColumn` is required for the self-referencing FK —
        // without it, TypeScript resolves `services` to `any` inside its own
        // definition (circular inference).
        // ==========================================
        parentId: uuid('parent_id').references((): AnyPgColumn => services.id, {
            onDelete: 'cascade',
        }),
        parentPath: text('parent_path'),
        depth: integer('depth').default(0).notNull(),

        // ==========================================
        // DEPLOY HOOK (DEPLOY-081)
        // A rotatable token a CI job presents to start a deployment. Only its
        // SHA-256 is stored: the raw token is returned once, at creation/rotation.
        // Revoking clears all three columns, so presence of the hash IS "enabled".
        // ==========================================
        /** SHA-256 (hex) of the deploy-hook token; `null` when no hook is configured. */
        deployHookTokenHash: text('deploy_hook_token_hash'),
        /** The leading characters of the token, shown so an operator can tell two hooks apart. */
        deployHookTokenPrefix: text('deploy_hook_token_prefix'),
        deployHookRotatedAt: timestamp('deploy_hook_rotated_at'),

        // ==========================================
        // TIMESTAMPS
        // ==========================================
        createdAt: timestamp('created_at')
            .$defaultFn(() => new Date())
            .notNull(),
        updatedAt: timestamp('updated_at')
            .$defaultFn(() => new Date())
            .notNull(),
    },
    (table) => [
        // PROJ-049: one service name per project. A service is addressed by
        // name in deploy hooks, manifests and the CLI, so two `api` rows in one
        // project made every one of those pick a row at random. The service
        // layer pre-checks for a readable 409; the index is what holds under a
        // concurrent create (migration 0058 collapses legacy duplicates first).
        uniqueIndex('services_project_name_uniq').on(
            table.projectId,
            table.name
        ),
        index('services_group_idx').on(table.groupId),
        index('services_organization_id_idx').on(table.organizationId),
        index('services_org_project_state_idx').on(
            table.organizationId,
            table.projectId,
            table.state
        ),
        check(
            'services_state_check',
            sql`${table.state} in ('active', 'draft')`
        ),
        check('services_revision_check', sql`${table.revision} >= 1`),
    ]
)

/**
 * FEAT-046: service-owned file overlays written into the build checkout before
 * the builder runs. One row per relative path; a patch adds or replaces a file
 * and never carries a mode or a target outside the context. Content stays in
 * this table (never in a manifest or a log): the deployment records only the
 * path and its SHA-256.
 */
export const servicePatches = pgTable(
    'service_patches',
    {
        id: uuid('id').primaryKey().defaultRandom(),
        serviceId: uuid('service_id')
            .notNull()
            .references(() => services.id, { onDelete: 'cascade' }),
        /** Relative path inside the checkout; validated by contracts-entities. */
        path: text('path').notNull(),
        /** UTF-8 text; bounded by the contract (256 KiB per file, 1 MiB per service). */
        content: text('content').notNull(),
        createdAt: timestamp('created_at')
            .$defaultFn(() => new Date())
            .notNull(),
        updatedAt: timestamp('updated_at')
            .$defaultFn(() => new Date())
            .notNull(),
    },
    (table) => [
        // One overlay per path: saving the list replaces a path instead of
        // leaving two rows whose order would decide the applied bytes.
        uniqueIndex('service_patches_service_path_uniq').on(
            table.serviceId,
            table.path
        ),
        index('service_patches_service_idx').on(table.serviceId),
    ]
)

// Service dependencies - defines deployment order and relationships
export const serviceDependencies = pgTable('service_dependencies', {
    id: uuid('id').primaryKey().defaultRandom(),
    serviceId: uuid('service_id')
        .notNull()
        .references(() => services.id, { onDelete: 'cascade' }),
    dependsOnServiceId: uuid('depends_on_service_id')
        .notNull()
        .references(() => services.id, { onDelete: 'cascade' }),
    isRequired: boolean('is_required').default(true).notNull(),
    /**
     * PROJ-164: how a cascade/preview treats this dependency target. Stored on
     * the edge (not the service) because the same service can be shared from one
     * consumer and isolated from another. `{}` means the pre-164 behaviour
     * (`mode: 'shared'`, no link injection).
     */
    targetConfig: jsonb('target_config')
        .$type<{
            mode: 'shared' | 'staging' | 'isolated' | 'ephemeral' | 'external'
            environment: string | null
            link: Record<string, string>
            seed: 'none' | 'schema' | 'latest-backup'
            lifecycle: 'destroy' | 'keep'
        }>()
        .default({
            mode: 'shared',
            environment: null,
            link: {},
            seed: 'none',
            lifecycle: 'destroy',
        })
        .notNull(),
    createdAt: timestamp('created_at')
        .$defaultFn(() => new Date())
        .notNull(),
})

// Project collaborators - team access management
export const projectCollaborators = pgTable(
    'project_collaborators',
    {
        id: uuid('id').primaryKey().defaultRandom(),
        projectId: uuid('project_id')
            .notNull()
            .references(() => projects.id, { onDelete: 'cascade' }),
        userId: text('user_id')
            .notNull()
            .references(() => user.id, { onDelete: 'cascade' }),
        role: projectRoleEnum('role').default('viewer').notNull(),
        permissions: jsonb('permissions').$type<{
            canDeploy?: boolean
            canManageServices?: boolean
            canManageCollaborators?: boolean
            canViewLogs?: boolean
            canDeleteDeployments?: boolean
        }>(),
        invitedBy: text('invited_by').references(() => user.id, {
            onDelete: 'set null',
        }),
        invitedAt: timestamp('invited_at')
            .$defaultFn(() => new Date())
            .notNull(),
        acceptedAt: timestamp('accepted_at'),
        createdAt: timestamp('created_at')
            .$defaultFn(() => new Date())
            .notNull(),
        updatedAt: timestamp('updated_at')
            .$defaultFn(() => new Date())
            .notNull(),
    },
    (table) => [
        // One membership per (project, user): two concurrent invites of the same person must
        // race in the database and produce ONE row, not two rows (two grants, two events).
        uniqueIndex('project_collaborators_project_user_uniq').on(
            table.projectId,
            table.userId
        ),
        index('project_collaborators_user_idx').on(table.userId),
    ]
)

// Webhooks table - manage webhook endpoints and secrets
export const webhooks = pgTable('webhooks', {
    id: uuid('id').primaryKey().defaultRandom(),
    projectId: uuid('project_id')
        .notNull()
        .references(() => projects.id, { onDelete: 'cascade' }),
    serviceId: uuid('service_id').references(() => services.id, {
        onDelete: 'cascade',
    }), // Optional: specific service
    sourceType: sourceTypeEnum('source_type').notNull(),
    webhookUrl: text('webhook_url').notNull(), // Our webhook endpoint URL
    externalWebhookId: text('external_webhook_id'), // ID from external platform
    secret: encryptedText('secret').notNull(), // HMAC-SHA256 signing secret (encrypted at rest)
    isActive: boolean('is_active').default(true).notNull(),
    lastTriggered: timestamp('last_triggered'),
    triggerCount: integer('trigger_count').default(0).notNull(),
    settings: jsonb('settings').$type<{
        events?: string[] // Which events to listen for
        branches?: string[] // Which branches to deploy
        skipCi?: boolean
        autoPreview?: boolean
    }>(),
    createdAt: timestamp('created_at')
        .$defaultFn(() => new Date())
        .notNull(),
    updatedAt: timestamp('updated_at')
        .$defaultFn(() => new Date())
        .notNull(),
})

// API keys for programmatic access
export const apiKeys = pgTable(
    'api_keys',
    {
        id: uuid('id').primaryKey().defaultRandom(),
        /** Tenant boundary, stamped by the project API-key writer. */
        organizationId: text('organization_id')
            .notNull()
            .references(() => organization.id, { onDelete: 'restrict' }),
        userId: text('user_id')
            .notNull()
            .references(() => user.id, { onDelete: 'cascade' }),
        projectId: uuid('project_id').references(() => projects.id, {
            onDelete: 'cascade',
        }), // Optional: project-specific key
        name: text('name').notNull(),
        keyHash: text('key_hash').notNull().unique(), // Hashed API key
        keyPreview: text('key_preview').notNull(), // First few chars for display
        scopes: jsonb('scopes').$type<string[]>(), // e.g., ["deploy", "read", "logs"]
        lastUsed: timestamp('last_used'),
        expiresAt: timestamp('expires_at'),
        isActive: boolean('is_active').default(true).notNull(),
        createdAt: timestamp('created_at')
            .$defaultFn(() => new Date())
            .notNull(),
        updatedAt: timestamp('updated_at')
            .$defaultFn(() => new Date())
            .notNull(),
    },
    (table) => [index('api_keys_organization_id_idx').on(table.organizationId)]
)
