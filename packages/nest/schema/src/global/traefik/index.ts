import {
    pgTable,
    text,
    boolean,
    timestamp,
    jsonb,
    integer,
    uuid,
    json,
    index,
    uniqueIndex,
} from 'drizzle-orm/pg-core'
import z from 'zod/v4'

import {
    projects,
    services,
} from '@deployer/nest-schema/global/project/deployment'
import { deployments } from '@deployer/nest-schema/global/runtime/deployment'

// Create enum for DNS status
const dnsStatusEnum = ['pending', 'valid', 'invalid', 'error'] as const

// Domain Configuration table (now references projects directly)
export const domainConfigs = pgTable('domain_configs', {
    id: text('id').primaryKey(),
    projectId: uuid('project_id')
        .references(() => projects.id, { onDelete: 'cascade' })
        .notNull(),
    domain: text('domain').notNull(), // e.g., "example.com", "app.localhost"
    subdomain: text('subdomain'), // e.g., "api", "app", null for root
    fullDomain: text('full_domain').notNull(), // e.g., "api.example.com", "example.com"
    sslEnabled: boolean('ssl_enabled').default(false),
    sslProvider: text('ssl_provider'), // letsencrypt, selfsigned, custom
    certificatePath: text('certificate_path'),
    middleware: jsonb('middleware'), // CORS, auth, rate limiting, etc.
    // DNS validation fields
    dnsStatus: text('dns_status', { enum: dnsStatusEnum }).default('pending'), // pending, valid, invalid, error
    dnsRecords: jsonb('dns_records'), // Store resolved DNS records
    dnsLastChecked: timestamp('dns_last_checked'),
    dnsErrorMessage: text('dns_error_message'),
    isActive: boolean('is_active').default(true),
    createdAt: timestamp('created_at').defaultNow().notNull(),
    updatedAt: timestamp('updated_at').defaultNow().notNull(),
})
// Route Configuration table
export const routeConfigs = pgTable('route_configs', {
    id: text('id').primaryKey(),
    domainConfigId: text('domain_config_id')
        .references(() => domainConfigs.id, { onDelete: 'cascade' })
        .notNull(),
    deploymentId: uuid('deployment_id').references(() => deployments.id, {
        onDelete: 'cascade',
    }),
    routeName: text('route_name').notNull(), // traefik router name
    serviceName: text('service_name').notNull(), // traefik service name
    containerName: text('container_name'), // target container
    targetPort: integer('target_port').notNull(),
    pathPrefix: text('path_prefix'), // e.g., "/api", "/", "/admin"
    priority: integer('priority').default(1),
    middleware: jsonb('middleware'), // Route-specific middleware
    healthCheck: jsonb('health_check'), // Health check config
    isActive: boolean('is_active').default(true),
    createdAt: timestamp('created_at').defaultNow().notNull(),
    updatedAt: timestamp('updated_at').defaultNow().notNull(),
})
// Traefik Project Static Configuration (main traefik.yml config)
export const traefikStaticConfigs = pgTable('traefik_static_configs', {
    id: text('id').primaryKey(),
    projectId: uuid('project_id')
        .references(() => projects.id, { onDelete: 'cascade' })
        .notNull()
        .unique(), // One static config per project
    // Core configuration sections
    globalConfig: jsonb('global_config'), // Global settings
    apiConfig: jsonb('api_config'), // API and dashboard settings
    entryPointsConfig: jsonb('entry_points_config'), // Entry points configuration
    providersConfig: jsonb('providers_config'), // Providers (docker, file, etc.)
    // Observability
    logConfig: jsonb('log_config'), // Logging configuration
    accessLogConfig: jsonb('access_log_config'), // Access logs
    metricsConfig: jsonb('metrics_config'), // Metrics (prometheus, datadog, etc.)
    tracingConfig: jsonb('tracing_config'), // Tracing (jaeger, zipkin, etc.)
    // Security and TLS
    tlsConfig: jsonb('tls_config'), // TLS configuration
    certificateResolversConfig: jsonb('certificate_resolvers_config'), // ACME and cert resolvers
    // Advanced features
    experimentalConfig: jsonb('experimental_config'), // Experimental features and plugins
    serversTransportConfig: jsonb('servers_transport_config'), // Server transport config
    hostResolverConfig: jsonb('host_resolver_config'), // Host resolver config
    clusterConfig: jsonb('cluster_config'), // Cluster configuration
    // Full configuration cache (generated from individual sections)
    fullConfig: jsonb('full_config'), // Complete merged configuration
    configVersion: integer('config_version').default(1), // Version for tracking changes
    // File sync status
    syncStatus: text('sync_status').default('pending'), // pending, synced, failed
    lastSyncedAt: timestamp('last_synced_at'),
    syncErrorMessage: text('sync_error_message'),
    // Validation
    isValid: boolean('is_valid').default(true),
    validationErrors: jsonb('validation_errors'), // Configuration validation errors
    createdAt: timestamp('created_at').defaultNow().notNull(),
    updatedAt: timestamp('updated_at').defaultNow().notNull(),
})
// Traefik Configuration Files (independent configs that can be referenced by services or standalone)
export const traefikConfigs = pgTable('traefik_configs', {
    id: text('id').primaryKey(),
    configName: text('config_name').notNull(), // e.g., "deployment-123.yml", "global.yml", "middleware.yml"
    configContent: text('config_content').notNull(), // YAML content
    configType: text('config_type').notNull(), // middleware, router, service, tls, etc.

    // Storage location (determines file path)
    storageType: text('storage_type').notNull().default('project'), // 'project' or 'standalone'
    projectId: uuid('project_id').references(() => projects.id, {
        onDelete: 'cascade',
    }), // nullable for standalone configs

    // File sync fields
    requiresFile: boolean('requires_file').default(true), // Whether this config needs to be written to a file
    syncStatus: text('sync_status').default('pending'), // pending, synced, failed, outdated
    lastSyncedAt: timestamp('last_synced_at'),
    syncErrorMessage: text('sync_error_message'),
    fileChecksum: text('file_checksum'), // To detect file changes

    // Metadata
    configVersion: integer('config_version').default(1), // For versioning and rollback
    metadata: jsonb('metadata'), // Additional metadata like dependencies, priority, etc.
    description: text('description'), // Human-readable description
    tags: jsonb('tags'), // Array of tags for categorization
    isActive: boolean('is_active').default(true),
    createdAt: timestamp('created_at').defaultNow().notNull(),
    updatedAt: timestamp('updated_at').defaultNow().notNull(),
})

// Service Config References (many-to-many: services can reference multiple configs, configs can be referenced by multiple services)
export const serviceConfigReferences = pgTable('service_config_references', {
    id: text('id').primaryKey(),
    serviceId: uuid('service_id')
        .references(() => services.id, { onDelete: 'cascade' })
        .notNull(),
    traefikConfigId: text('traefik_config_id')
        .references(() => traefikConfigs.id, { onDelete: 'cascade' })
        .notNull(),

    // Reference metadata
    referenceType: text('reference_type').notNull(), // 'primary', 'middleware', 'tls', etc.
    priority: integer('priority').default(0), // Order of application if multiple configs of same type
    isActive: boolean('is_active').default(true),
    createdAt: timestamp('created_at').defaultNow().notNull(),
    updatedAt: timestamp('updated_at').defaultNow().notNull(),
})

// Middleware table
export const traefikMiddleware = pgTable('traefik_middleware', {
    id: uuid('id').primaryKey().defaultRandom(),
    projectId: uuid('project_id').references(() => projects.id, {
        onDelete: 'cascade',
    }),
    middlewareName: text('middleware_name').notNull(),
    middlewareType: text('middleware_type').notNull(), // 'cors', 'auth', 'ratelimit', 'compress', etc.
    configuration: jsonb('configuration').notNull(), // Middleware configuration
    isGlobal: boolean('is_global').default(false), // Global vs project-specific
    priority: integer('priority').default(0),
    isActive: boolean('is_active').default(true),
    filePath: text('file_path'), // Path in middleware directory
    createdAt: timestamp('created_at').defaultNow().notNull(),
    updatedAt: timestamp('updated_at').defaultNow().notNull(),
})

// Plugins table
export const traefikPlugins = pgTable('traefik_plugins', {
    id: uuid('id').primaryKey().defaultRandom(),
    projectId: uuid('project_id').references(() => projects.id, {
        onDelete: 'cascade',
    }),
    pluginName: text('plugin_name').notNull(),
    pluginVersion: text('plugin_version').notNull(),
    pluginSource: text('plugin_source').notNull(), // URL or registry reference
    configuration: jsonb('configuration'), // Plugin configuration
    isEnabled: boolean('is_enabled').default(true),
    filePath: text('file_path'), // Path in plugins directory
    createdAt: timestamp('created_at').defaultNow().notNull(),
    updatedAt: timestamp('updated_at').defaultNow().notNull(),
})

// Static Files table
export const traefikStaticFiles = pgTable('traefik_static_files', {
    id: uuid('id').primaryKey().defaultRandom(),
    projectId: uuid('project_id').references(() => projects.id, {
        onDelete: 'cascade',
    }),
    fileName: text('file_name').notNull(),
    fileContent: text('file_content').notNull(),
    mimeType: text('mime_type').default('text/plain'),
    fileSize: integer('file_size'),
    relativePath: text('relative_path').notNull(), // Path relative to static directory
    isPublic: boolean('is_public').default(true),
    createdAt: timestamp('created_at').defaultNow().notNull(),
    updatedAt: timestamp('updated_at').defaultNow().notNull(),
})

// Backups table
export const traefikBackups = pgTable('traefik_backups', {
    id: uuid('id').primaryKey().defaultRandom(),
    projectId: uuid('project_id').references(() => projects.id, {
        onDelete: 'cascade',
    }),
    backupName: text('backup_name').notNull(),
    backupType: text('backup_type').notNull(), // 'config', 'ssl', 'middleware', 'full'
    originalPath: text('original_path').notNull(),
    backupContent: text('backup_content').notNull(),
    compressionType: text('compression_type'), // 'gzip', 'none'
    backupSize: integer('backup_size'),
    metadata: jsonb('metadata'), // Additional backup metadata
    createdAt: timestamp('created_at').defaultNow().notNull(),
    expiresAt: timestamp('expires_at'), // Auto-cleanup date
})

// Configuration File Tracking (tracks actual files on filesystem)
export const configFiles = pgTable('config_files', {
    id: text('id').primaryKey(),
    traefikConfigId: text('traefik_config_id')
        .references(() => traefikConfigs.id, { onDelete: 'cascade' })
        .notNull(),
    filePath: text('file_path').notNull(), // Absolute path to the file
    fileSize: integer('file_size'), // File size in bytes
    checksum: text('checksum'), // File content checksum
    permissions: text('permissions').default('644'), // File permissions
    owner: text('owner').default('traefik'), // File owner
    // File status
    exists: boolean('exists').default(false), // Whether file exists on filesystem
    isWritable: boolean('is_writable').default(true), // Whether file can be written
    lastWriteAttempt: timestamp('last_write_attempt'),
    writeErrorMessage: text('write_error_message'),
    // Metadata
    containerPath: text('container_path'), // Path inside the container if different
    mountPoint: text('mount_point'), // Docker mount point info
    createdAt: timestamp('created_at').defaultNow().notNull(),
    updatedAt: timestamp('updated_at').defaultNow().notNull(),
})
// Zod schemas for validation (manual creation since drizzle-zod is not available)
export const traefikStaticConfigSchema = z.object({
    id: z.string(),
    projectId: z.uuid(),
    // Core configuration sections
    globalConfig: z.record(z.string(), z.unknown()).nullable(),
    apiConfig: z.record(z.string(), z.unknown()).nullable(),
    entryPointsConfig: z.record(z.string(), z.unknown()).nullable(),
    providersConfig: z.record(z.string(), z.unknown()).nullable(),
    // Observability
    logConfig: z.record(z.string(), z.unknown()).nullable(),
    accessLogConfig: z.record(z.string(), z.unknown()).nullable(),
    metricsConfig: z.record(z.string(), z.unknown()).nullable(),
    tracingConfig: z.record(z.string(), z.unknown()).nullable(),
    // Security and TLS
    tlsConfig: z.record(z.string(), z.unknown()).nullable(),
    certificateResolversConfig: z.record(z.string(), z.unknown()).nullable(),
    // Advanced features
    experimentalConfig: z.record(z.string(), z.unknown()).nullable(),
    serversTransportConfig: z.record(z.string(), z.unknown()).nullable(),
    hostResolverConfig: z.record(z.string(), z.unknown()).nullable(),
    clusterConfig: z.record(z.string(), z.unknown()).nullable(),
    // Full configuration cache
    fullConfig: z.record(z.string(), z.unknown()).nullable(),
    configVersion: z.number().nullable(),
    // File sync status
    syncStatus: z.string().nullable(),
    lastSyncedAt: z.date().nullable(),
    syncErrorMessage: z.string().nullable(),
    // Validation
    isValid: z.boolean().nullable(),
    validationErrors: z.array(z.record(z.string(), z.unknown())).nullable(),
    createdAt: z.date(),
    updatedAt: z.date(),
})
export const createTraefikStaticConfigSchema = traefikStaticConfigSchema
    .omit({
        createdAt: true,
        updatedAt: true,
    })
    .partial({ id: true })
export const domainConfigSchema = z.object({
    id: z.string(),
    projectId: z.uuid(),
    domain: z.string(),
    subdomain: z.string().nullable(),
    fullDomain: z.string(),
    sslEnabled: z.boolean().nullable(),
    sslProvider: z.string().nullable(),
    certificatePath: z.string().nullable(),
    middleware: z.record(z.string(), z.unknown()).nullable(),
    // DNS validation fields
    dnsStatus: z.enum(['pending', 'valid', 'invalid', 'error']).nullable(),
    dnsRecords: z.array(z.record(z.string(), z.unknown())).nullable(),
    dnsLastChecked: z.date().nullable(),
    dnsErrorMessage: z.string().nullable(),
    isActive: z.boolean().nullable(),
    createdAt: z.date(),
    updatedAt: z.date(),
})
export const createDomainConfigSchema = domainConfigSchema
    .omit({
        createdAt: true,
        updatedAt: true,
    })
    .partial({ id: true })
export const routeConfigSchema = z.object({
    id: z.string(),
    domainConfigId: z.string(),
    deploymentId: z.uuid().nullable(),
    routeName: z.string(),
    serviceName: z.string(),
    containerName: z.string().nullable(),
    targetPort: z.number(),
    pathPrefix: z.string().nullable(),
    priority: z.number().nullable(),
    middleware: z.record(z.string(), z.unknown()).nullable(),
    healthCheck: z.record(z.string(), z.unknown()).nullable(),
    isActive: z.boolean().nullable(),
    createdAt: z.date(),
    updatedAt: z.date(),
})
export const createRouteConfigSchema = routeConfigSchema
    .omit({
        createdAt: true,
        updatedAt: true,
    })
    .partial({ id: true })
export const traefikConfigSchema = z.object({
    id: z.string(),
    configName: z.string(),
    configContent: z.string(),
    configType: z.string(),

    // Storage location
    storageType: z.enum(['project', 'standalone']),
    projectId: z.uuid().nullable(),

    // File sync fields
    requiresFile: z.boolean().nullable(),
    syncStatus: z.string().nullable(),
    lastSyncedAt: z.date().nullable(),
    syncErrorMessage: z.string().nullable(),
    fileChecksum: z.string().nullable(),

    // Metadata
    configVersion: z.number().nullable(),
    metadata: z.record(z.string(), z.unknown()).nullable(),
    description: z.string().nullable(),
    tags: z.array(z.string()).nullable(),
    isActive: z.boolean().nullable(),
    createdAt: z.date(),
    updatedAt: z.date(),
})

export const serviceConfigReferenceSchema = z.object({
    id: z.string(),
    serviceId: z.uuid(),
    traefikConfigId: z.string(),

    // Reference metadata
    referenceType: z.string(),
    priority: z.number().nullable(),
    isActive: z.boolean().nullable(),
    createdAt: z.date(),
    updatedAt: z.date(),
})

export const createTraefikConfigSchema = traefikConfigSchema
    .omit({
        createdAt: true,
        updatedAt: true,
    })
    .partial({ id: true })

export const createServiceConfigReferenceSchema = serviceConfigReferenceSchema
    .omit({
        createdAt: true,
        updatedAt: true,
    })
    .partial({ id: true })
export const configFileSchema = z.object({
    id: z.string(),
    traefikConfigId: z.string(),
    filePath: z.string(),
    fileSize: z.number().nullable(),
    checksum: z.string().nullable(),
    permissions: z.string().nullable(),
    owner: z.string().nullable(),
    // File status
    exists: z.boolean().nullable(),
    isWritable: z.boolean().nullable(),
    lastWriteAttempt: z.date().nullable(),
    writeErrorMessage: z.string().nullable(),
    // Metadata
    containerPath: z.string().nullable(),
    mountPoint: z.string().nullable(),
    createdAt: z.date(),
    updatedAt: z.date(),
})
export const createConfigFileSchema = configFileSchema.omit({
    createdAt: true,
    updatedAt: true,
})

// Zod schemas for new tables
export const traefikSslCertificateSchema = z.object({
    id: z.string(),
    configId: z.uuid(),
    domain: z.string(),
    subjectAltNames: z.array(z.string()).nullable(),
    issuer: z.string().nullable(),
    serialNumber: z.string().nullable(),
    fingerprint: z.string().nullable(),
    notBefore: z.date().nullable(),
    notAfter: z.date().nullable(),
    certificateData: z.string().nullable(),
    privateKeyData: z.string().nullable(),
    autoRenew: z.boolean().nullable(),
    renewalThreshold: z.number().nullable(),
    lastRenewal: z.date().nullable(),
    isActive: z.boolean().nullable(),
    createdAt: z.date(),
    updatedAt: z.date(),
})

export const traefikMiddlewareSchema = z.object({
    id: z.string(),
    projectId: z.uuid().nullable(),
    middlewareName: z.string(),
    middlewareType: z.string(),
    configuration: z.record(z.string(), z.unknown()),
    isGlobal: z.boolean().nullable(),
    priority: z.number().nullable(),
    isActive: z.boolean().nullable(),
    filePath: z.string().nullable(),
    createdAt: z.date(),
    updatedAt: z.date(),
})

export const traefikPluginSchema = z.object({
    id: z.string(),
    projectId: z.uuid().nullable(),
    pluginName: z.string(),
    pluginVersion: z.string(),
    pluginSource: z.string(),
    configuration: z.record(z.string(), z.unknown()).nullable(),
    isEnabled: z.boolean().nullable(),
    filePath: z.string().nullable(),
    createdAt: z.date(),
    updatedAt: z.date(),
})

export const traefikStaticFileSchema = z.object({
    id: z.string(),
    projectId: z.uuid().nullable(),
    fileName: z.string(),
    fileContent: z.string(),
    mimeType: z.string().nullable(),
    fileSize: z.number().nullable(),
    relativePath: z.string(),
    isPublic: z.boolean().nullable(),
    createdAt: z.date(),
    updatedAt: z.date(),
})

export const traefikBackupSchema = z.object({
    id: z.string(),
    projectId: z.uuid().nullable(),
    backupName: z.string(),
    backupType: z.string(),
    originalPath: z.string(),
    backupContent: z.string(),
    compressionType: z.string().nullable(),
    backupSize: z.number().nullable(),
    metadata: z.record(z.string(), z.unknown()).nullable(),
    createdAt: z.date(),
    expiresAt: z.date().nullable(),
})

// Create schemas
export const createTraefikSslCertificateSchema = traefikSslCertificateSchema
    .omit({ createdAt: true, updatedAt: true })
    .partial({ id: true })
export const createTraefikMiddlewareSchema = traefikMiddlewareSchema
    .omit({ createdAt: true, updatedAt: true })
    .partial({ id: true })
export const createTraefikPluginSchema = traefikPluginSchema
    .omit({ createdAt: true, updatedAt: true })
    .partial({ id: true })
export const createTraefikStaticFileSchema = traefikStaticFileSchema
    .omit({ createdAt: true, updatedAt: true })
    .partial({ id: true })
export const createTraefikBackupSchema = traefikBackupSchema
    .omit({ createdAt: true, expiresAt: true })
    .partial({ id: true })
// TypeScript types
export type TraefikStaticConfig = z.infer<typeof traefikStaticConfigSchema>
export type CreateTraefikStaticConfig = z.infer<
    typeof createTraefikStaticConfigSchema
>
export type DomainConfig = z.infer<typeof domainConfigSchema>
export type CreateDomainConfig = z.infer<typeof createDomainConfigSchema>
export type RouteConfig = z.infer<typeof routeConfigSchema>
export type CreateRouteConfig = z.infer<typeof createRouteConfigSchema>
export type TraefikConfig = z.infer<typeof traefikConfigSchema>
export type CreateTraefikConfig = z.infer<typeof createTraefikConfigSchema>
export type ServiceConfigReference = z.infer<
    typeof serviceConfigReferenceSchema
>
export type CreateServiceConfigReference = z.infer<
    typeof createServiceConfigReferenceSchema
>
export type ConfigFile = z.infer<typeof configFileSchema>
export type CreateConfigFile = z.infer<typeof createConfigFileSchema>

// New types
export type TraefikSslCertificate = z.infer<typeof traefikSslCertificateSchema>
export type CreateTraefikSslCertificate = z.infer<
    typeof createTraefikSslCertificateSchema
>
export type TraefikMiddleware = z.infer<typeof traefikMiddlewareSchema>
export type CreateTraefikMiddleware = z.infer<
    typeof createTraefikMiddlewareSchema
>
export type TraefikPlugin = z.infer<typeof traefikPluginSchema>
export type CreateTraefikPlugin = z.infer<typeof createTraefikPluginSchema>
export type TraefikStaticFile = z.infer<typeof traefikStaticFileSchema>
export type CreateTraefikStaticFile = z.infer<
    typeof createTraefikStaticFileSchema
>
export type TraefikBackup = z.infer<typeof traefikBackupSchema>
export type CreateTraefikBackup = z.infer<typeof createTraefikBackupSchema>

// Provider Traefik Template table (default templates for each provider type)
export const providerTraefikTemplates = pgTable('provider_traefik_templates', {
    id: text('id').primaryKey(),
    providerType: text('provider_type').notNull().unique(), // 'github', 'static', 'docker', etc.
    templateName: text('template_name').notNull(),
    templateContent: text('template_content').notNull(), // YAML with variables like ~##domain##~, ~##subdomain##~, etc.
    description: text('description'),
    variables: jsonb('variables'), // Array of available variables with descriptions
    isDefault: boolean('is_default').default(true),
    createdAt: timestamp('created_at').defaultNow().notNull(),
    updatedAt: timestamp('updated_at').defaultNow().notNull(),
})

// Service Traefik Template table (customizable per service)
export const serviceTraefikTemplates = pgTable('service_traefik_templates', {
    id: text('id').primaryKey(),
    serviceId: uuid('service_id')
        .references(() => services.id, { onDelete: 'cascade' })
        .notNull(),
    templateContent: text('template_content').notNull(), // YAML with variables
    variables: jsonb('variables'), // Custom variables specific to this service
    isActive: boolean('is_active').default(true),
    createdAt: timestamp('created_at').defaultNow().notNull(),
    updatedAt: timestamp('updated_at').defaultNow().notNull(),
})

// Zod schemas
export const providerTraefikTemplateSchema = z.object({
    id: z.string(),
    providerType: z.string(),
    templateName: z.string(),
    templateContent: z.string(),
    description: z.string().nullable(),
    variables: z.unknown().nullable(),
    isDefault: z.boolean().nullable(),
    createdAt: z.date(),
    updatedAt: z.date(),
})

export const createProviderTraefikTemplateSchema = providerTraefikTemplateSchema
    .omit({
        createdAt: true,
        updatedAt: true,
    })
    .partial({ id: true })

export const serviceTraefikTemplateSchema = z.object({
    id: z.string(),
    serviceId: z.uuid(),
    templateContent: z.string(),
    variables: z.unknown().nullable(),
    isActive: z.boolean().nullable(),
    createdAt: z.date(),
    updatedAt: z.date(),
})

export const createServiceTraefikTemplateSchema = serviceTraefikTemplateSchema
    .omit({
        createdAt: true,
        updatedAt: true,
    })
    .partial({ id: true })

// TypeScript types
export type ProviderTraefikTemplate = z.infer<
    typeof providerTraefikTemplateSchema
>
export type CreateProviderTraefikTemplate = z.infer<
    typeof createProviderTraefikTemplateSchema
>
export type ServiceTraefikTemplate = z.infer<
    typeof serviceTraefikTemplateSchema
>
export type CreateServiceTraefikTemplate = z.infer<
    typeof createServiceTraefikTemplateSchema
>

// Service-based Traefik Configuration - main table
export const traefikServiceConfigs = pgTable(
    'traefik_service_configs',
    {
        id: uuid('id').primaryKey().defaultRandom(),
        serviceId: uuid('service_id')
            .references(() => services.id, { onDelete: 'cascade' })
            .notNull(),

        // Domain configuration
        domain: text('domain').notNull(),
        subdomain: text('subdomain'),
        fullDomain: text('full_domain').notNull(), // computed field: subdomain.domain or domain

        // SSL configuration
        sslEnabled: boolean('ssl_enabled').default(false),
        sslProvider: text('ssl_provider').$type<
            'letsencrypt' | 'selfsigned' | 'custom'
        >(),

        // Routing configuration
        pathPrefix: text('path_prefix'), // optional path prefix for the service
        port: integer('port').notNull(), // service port

        // Middleware configuration (stored as JSON)
        middleware: json('middleware'), // custom middleware config

        // Health check configuration
        healthCheck: json('health_check').$type<{
            enabled: boolean
            path: string
            interval?: number
            timeout?: number
        }>(),

        // Status and management
        isActive: boolean('is_active').default(true),
        configContent: text('config_content'), // generated YAML config content
        lastSyncedAt: timestamp('last_synced_at'),

        // Metadata
        createdAt: timestamp('created_at').defaultNow(),
        updatedAt: timestamp('updated_at').defaultNow(),
    },
    (table) => [
        {
            serviceIdIndex: index('traefik_service_configs_service_id_idx').on(
                table.serviceId
            ),
            domainIndex: index('traefik_service_configs_domain_idx').on(
                table.domain
            ),
            fullDomainIndex: index(
                'traefik_service_configs_full_domain_idx'
            ).on(table.fullDomain),
            uniqueServiceConfig: uniqueIndex(
                'traefik_service_configs_service_id_unique'
            ).on(table.serviceId),
        },
    ]
)

// Domain routing rules (many-to-many between configs and domains)
export const traefikDomainRoutes = pgTable(
    'traefik_domain_routes',
    {
        id: uuid('id').primaryKey().defaultRandom(),
        configId: uuid('config_id')
            .references(() => traefikServiceConfigs.id, { onDelete: 'cascade' })
            .notNull(),

        // Route configuration
        hostRule: text('host_rule').notNull(), // e.g., "Host(`api.example.com`)"
        pathRule: text('path_rule'), // e.g., "PathPrefix(`/api`)"
        method: text('method'), // HTTP method filter
        headers: json('headers'), // header-based routing

        // Route priority and conditions
        priority: integer('priority').default(1),
        entryPoint: text('entry_point').default('web'), // web, websecure, etc.

        // Middleware chain for this route
        middleware: json('middleware'), // route-specific middleware

        // Status
        isActive: boolean('is_active').default(true),

        // Metadata
        createdAt: timestamp('created_at').defaultNow(),
        updatedAt: timestamp('updated_at').defaultNow(),
    },
    (table) => [
        {
            configIdIndex: index('traefik_domain_routes_config_id_idx').on(
                table.configId
            ),
            hostRuleIndex: index('traefik_domain_routes_host_rule_idx').on(
                table.hostRule
            ),
            priorityIndex: index('traefik_domain_routes_priority_idx').on(
                table.priority
            ),
        },
    ]
)

// Service discovery and load balancer configurations
export const traefikServiceTargets = pgTable(
    'traefik_service_targets',
    {
        id: uuid('id').primaryKey().defaultRandom(),
        configId: uuid('config_id')
            .references(() => traefikServiceConfigs.id, { onDelete: 'cascade' })
            .notNull(),

        // Target configuration
        url: text('url').notNull(), // e.g., "http://service:3000"
        weight: integer('weight').default(1), // load balancing weight

        // Health check for this specific target
        healthCheck: json('health_check').$type<{
            enabled: boolean
            path: string
            interval?: number
            timeout?: number
            retries?: number
        }>(),

        // Status
        isActive: boolean('is_active').default(true),
        lastHealthCheck: timestamp('last_health_check'),
        healthStatus: text('health_status')
            .$type<'healthy' | 'unhealthy' | 'unknown'>()
            .default('unknown'),

        // Metadata
        createdAt: timestamp('created_at').defaultNow(),
        updatedAt: timestamp('updated_at').defaultNow(),
    },
    (table) => [
        {
            configIdIndex: index('traefik_service_targets_config_id_idx').on(
                table.configId
            ),
            urlIndex: index('traefik_service_targets_url_idx').on(table.url),
            healthStatusIndex: index(
                'traefik_service_targets_health_status_idx'
            ).on(table.healthStatus),
        },
    ]
)

// SSL certificate management
export const traefikSSLCertificates = pgTable(
    'traefik_ssl_certificates',
    {
        id: uuid('id').primaryKey().defaultRandom(),
        configId: uuid('config_id')
            .references(() => traefikServiceConfigs.id, { onDelete: 'cascade' })
            .notNull(),

        // Certificate details
        domain: text('domain').notNull(),
        subjectAltNames: json('subject_alt_names').$type<string[]>(), // additional domains

        // Certificate metadata
        issuer: text('issuer'), // e.g., "Let's Encrypt"
        serialNumber: text('serial_number'),
        fingerprint: text('fingerprint'),

        // Validity period
        notBefore: timestamp('not_before'),
        notAfter: timestamp('not_after'),

        // Certificate content (encrypted)
        certificateData: text('certificate_data'), // PEM format
        privateKeyData: text('private_key_data'), // encrypted private key

        // Auto-renewal configuration
        autoRenew: boolean('auto_renew').default(true),
        renewalThreshold: integer('renewal_threshold').default(30), // days before expiry
        lastRenewal: timestamp('last_renewal'),

        // Status
        isActive: boolean('is_active').default(true),

        // Metadata
        createdAt: timestamp('created_at').defaultNow(),
        updatedAt: timestamp('updated_at').defaultNow(),
    },
    (table) => [
        {
            configIdIndex: index('traefik_ssl_certificates_config_id_idx').on(
                table.configId
            ),
            domainIndex: index('traefik_ssl_certificates_domain_idx').on(
                table.domain
            ),
            expiryIndex: index('traefik_ssl_certificates_expiry_idx').on(
                table.notAfter
            ),
            uniqueDomainConfig: uniqueIndex(
                'traefik_ssl_certificates_domain_config_unique'
            ).on(table.configId, table.domain),
        },
    ]
)

// Configuration file tracking (for file system management)
export const traefikConfigFiles = pgTable(
    'traefik_config_files',
    {
        id: uuid('id').primaryKey().defaultRandom(),
        configId: uuid('config_id')
            .references(() => traefikServiceConfigs.id, { onDelete: 'cascade' })
            .notNull(),

        // File information
        fileName: text('file_name').notNull(),
        filePath: text('file_path').notNull(), // full path to the file
        relativePath: text('relative_path').notNull(), // relative to service config root

        // File metadata
        fileType: text('file_type')
            .$type<'traefik' | 'ssl' | 'middleware' | 'config'>()
            .default('config'),
        contentType: text('content_type'), // MIME type
        size: integer('size'), // file size in bytes
        checksum: text('checksum'), // file hash for change detection

        // File content (for small config files)
        content: text('content'), // actual file content

        // Sync status
        lastSynced: timestamp('last_synced'),
        syncStatus: text('sync_status')
            .$type<'pending' | 'synced' | 'error'>()
            .default('pending'),
        syncError: text('sync_error'),

        // Status
        isActive: boolean('is_active').default(true),

        // Metadata
        createdAt: timestamp('created_at').defaultNow(),
        updatedAt: timestamp('updated_at').defaultNow(),
    },
    (table) => [
        {
            configIdIndex: index('traefik_config_files_config_id_idx').on(
                table.configId
            ),
            filePathIndex: index('traefik_config_files_file_path_idx').on(
                table.filePath
            ),
            fileTypeIndex: index('traefik_config_files_file_type_idx').on(
                table.fileType
            ),
            syncStatusIndex: index('traefik_config_files_sync_status_idx').on(
                table.syncStatus
            ),
            uniqueConfigFile: uniqueIndex(
                'traefik_config_files_config_file_unique'
            ).on(table.configId, table.filePath),
        },
    ]
)

// Middleware definitions (reusable middleware components)
export const traefikMiddlewares = pgTable(
    'traefik_middlewares',
    {
        id: uuid('id').primaryKey().defaultRandom(),

        // Middleware identification
        name: text('name').notNull(),
        type: text('type')
            .$type<
                | 'auth'
                | 'compression'
                | 'headers'
                | 'ratelimit'
                | 'redirect'
                | 'custom'
            >()
            .notNull(),

        // Middleware configuration
        config: json('config').notNull(), // middleware-specific configuration
        description: text('description'),

        // Scope (global or per-service)
        isGlobal: boolean('is_global').default(false),
        serviceId: uuid('service_id').references(() => services.id), // null for global middleware

        // Status
        isActive: boolean('is_active').default(true),

        // Metadata
        createdAt: timestamp('created_at').defaultNow(),
        updatedAt: timestamp('updated_at').defaultNow(),
    },
    (table) => [
        {
            nameIndex: index('traefik_middlewares_name_idx').on(table.name),
            typeIndex: index('traefik_middlewares_type_idx').on(table.type),
            serviceIdIndex: index('traefik_middlewares_service_id_idx').on(
                table.serviceId
            ),
            uniqueServiceMiddleware: uniqueIndex(
                'traefik_middlewares_service_name_unique'
            ).on(table.serviceId, table.name),
        },
    ]
)

export * from './ingress'
export * from './published-ingress'
