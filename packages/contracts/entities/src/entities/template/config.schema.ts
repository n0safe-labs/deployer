import z from 'zod/v4'

import { managedDatabaseEngineSchema } from '../database/managed-database.schema'

import {
    builderIdSchema,
    nonEmptyString,
    providerIdSchema,
} from './vocabulary.schema'

const retryPolicySchema = z.object({
    maxAttempts: z.number().int().min(0).max(20).default(3),
    backoffMs: z.number().int().min(0).max(600_000).default(2_000),
})

export const providerTemplateConfigSchema = z.object({
    provider: providerIdSchema,
    defaultBranch: z.string().min(1).default('main'),
    webhookEvents: z
        .array(z.enum(['push', 'pull_request', 'tag', 'release']))
        .default(['push']),
    supportsPreview: z.boolean().default(true),
    secretRefs: z.array(nonEmptyString).default([]),
})
export type ProviderTemplateConfig = z.infer<
    typeof providerTemplateConfigSchema
>

export const buildTemplateConfigSchema = z.object({
    strategy: z.enum(['dockerfile', 'nixpacks', 'buildpacks', 'custom']),
    contextDir: nonEmptyString.default('.'),
    dockerfilePath: z.string().optional(),
    installCommand: z.string().optional(),
    buildCommand: z.string().optional(),
    outputDir: z.string().optional(),
    cacheEnabled: z.boolean().default(true),
    envAllowlist: z.array(nonEmptyString).default([]),
})
export type BuildTemplateConfig = z.infer<typeof buildTemplateConfigSchema>

export const deployTemplateConfigSchema = z.object({
    strategy: z.enum(['recreate', 'rolling', 'blue_green', 'canary']),
    maxUnavailable: z.number().int().min(0).max(100).default(1),
    maxSurge: z.number().int().min(0).max(100).default(1),
    healthCheckPath: z.string().default('/health'),
    healthCheckTimeoutSec: z.number().int().min(1).max(300).default(60),
    deploymentTimeoutSec: z.number().int().min(10).max(7_200).default(600),
    rollbackOnFailure: z.boolean().default(true),
})
export type DeployTemplateConfig = z.infer<typeof deployTemplateConfigSchema>

export const deployStrategySchema = deployTemplateConfigSchema.shape.strategy
export type DeployStrategy = z.infer<typeof deployStrategySchema>

export const templateEnvironmentSchema = z.enum([
    'development',
    'preview',
    'staging',
    'production',
])
export type TemplateEnvironment = z.infer<typeof templateEnvironmentSchema>

export const routeTemplateConfigSchema = z.object({
    hostPattern: nonEmptyString,
    entrypoints: z.array(z.enum(['web', 'websecure'])).default(['websecure']),
    tlsEnabled: z.boolean().default(true),
    tlsResolver: z.string().default('letsencrypt'),
    middlewares: z.array(nonEmptyString).default([]),
    healthProbeEnabled: z.boolean().default(true),
})
export type RouteTemplateConfig = z.infer<typeof routeTemplateConfigSchema>

export const previewTemplateConfigSchema = z.object({
    urlPattern: nonEmptyString,
    namingStrategy: z.enum(['pr', 'branch', 'branch_hash', 'custom']),
    ttlHours: z
        .number()
        .int()
        .min(1)
        .max(24 * 90)
        .default(168),
    autoDeleteOnMerge: z.boolean().default(true),
    autoDeleteOnClose: z.boolean().default(true),
    envOverlayStrategy: z
        .enum(['inherit', 'merge', 'replace'])
        .default('merge'),
})
export type PreviewTemplateConfig = z.infer<typeof previewTemplateConfigSchema>

export const dependencyTemplateConfigSchema = z.object({
    orderingStrategy: z
        .enum(['topological', 'explicit', 'hybrid'])
        .default('topological'),
    rolloutMode: z
        .enum(['ordered', 'parallel', 'rolling', 'canary'])
        .default('ordered'),
    gateOnDependencyHealth: z.boolean().default(true),
    retryPolicy: retryPolicySchema,
    failureIsolation: z
        .enum(['service', 'project', 'fleet'])
        .default('service'),
})
export type DependencyTemplateConfig = z.infer<
    typeof dependencyTemplateConfigSchema
>

/**
 * A fact a template can REQUIRE of the node that would run it (FEAT-004).
 *
 * Every list is optional, and an empty list means "no requirement declared".
 * Compatibility evaluates only what is declared here: an absent requirement is
 * never read as a pass, and a node fact that was not reported is `unknown`.
 */
export const templateRequirementsSchema = z.object({
    /** Normalised CPU architecture names (`amd64`, `arm64`, …). */
    architectures: z.array(nonEmptyString).default([]),
    /** Container-engine semver ranges, e.g. `>=24.0.0` or `^25.0.0`. */
    engineVersions: z.array(nonEmptyString).default([]),
    /** Image references that must already be available on the target node. */
    images: z.array(nonEmptyString).default([]),
    /** Operating systems, e.g. `linux`. */
    operatingSystems: z.array(nonEmptyString).default([]),
})
export type TemplateRequirements = z.infer<typeof templateRequirementsSchema>

/**
 * An application template from the built-in catalogue (FEAT-002): a prebuilt
 * image, its port, its env and the volume it keeps data on. Installing one
 * creates a REAL service and optionally deploys it through the existing runner.
 */
export const appTemplateConfigSchema = z.object({
    image: nonEmptyString,
    /** Container port the app listens on. */
    port: z.number().int().min(1).max(65535).optional(),
    command: z.array(z.string()).default([]),
    args: z.array(z.string()).default([]),
    env: z.record(z.string(), z.string()).default({}),
    /**
     * Env values the installer GENERATES instead of copying: key → generator.
     * The plaintext is created once at install and written to the service env.
     */
    generatedSecrets: z
        .record(z.string(), z.enum(['password', 'hex32', 'uuid']))
        .default({}),
    mounts: z
        .array(
            z.object({
                /** Template-level volume id; the volume name is derived per install. */
                volume: nonEmptyString,
                target: nonEmptyString,
                readOnly: z.boolean().default(false),
            })
        )
        .default([]),
    healthcheck: z
        .object({
            test: z.array(z.string()).default(['CMD-SHELL', 'true']),
            intervalMs: z.number().int().positive().default(10_000),
            timeoutMs: z.number().int().positive().default(5_000),
            retries: z.number().int().positive().default(3),
            startPeriodMs: z.number().int().nonnegative().default(0),
        })
        .optional(),
    /** App metadata beyond the catalogue fields (docs URL, category…). */
    homepage: z.url().optional(),
    docsUrl: z.url().optional(),
    /** Node facts this template needs before it can run safely (FEAT-004). */
    requires: templateRequirementsSchema.optional(),
})
export type AppTemplateConfig = z.infer<typeof appTemplateConfigSchema>

/** A managed-database template (FEAT-006): engine + image + data volume. */
export const databaseTemplateConfigSchema = z.object({
    engine: managedDatabaseEngineSchema,
    image: nonEmptyString,
    port: z.number().int().min(1).max(65535),
    /** Where the engine keeps its data inside the container. */
    volumePath: nonEmptyString,
    volumeSizeGb: z.number().int().positive().max(4096).default(1),
    databaseName: z.string().min(1).default('app'),
    username: z.string().min(1).default('app'),
    healthcheckTest: z.array(z.string()).default([]),
    /** SQL/JS run once on an empty data volume. */
    initScript: z.string().optional(),
    /** Node facts this template needs before it can run safely (FEAT-004). */
    requires: templateRequirementsSchema.optional(),
})
export type DatabaseTemplateConfig = z.infer<
    typeof databaseTemplateConfigSchema
>

export const templateConfigSchema = z.union([
    providerTemplateConfigSchema,
    buildTemplateConfigSchema,
    deployTemplateConfigSchema,
    routeTemplateConfigSchema,
    previewTemplateConfigSchema,
    dependencyTemplateConfigSchema,
    // Database before app: an app config only requires `image`, so the app branch
    // would otherwise match a database config and silently strip `engine`,
    // `volumePath` and the other database fields.
    databaseTemplateConfigSchema,
    appTemplateConfigSchema,
])
export type TemplateConfig = z.infer<typeof templateConfigSchema>

export { builderIdSchema, providerIdSchema }
