import z from 'zod/v4'

import { projectDeploymentStrategySchema } from '@deployer/contracts-common'

import { serviceContractRegistryMapSchema } from '../configuration/contract-registry.schema'

export const projectBaseEnvironmentSettingsSchema = z.object({
    variables: z.record(z.string(), z.string()),
    autoDeployEnabled: z.boolean(),
    deploymentStrategy: z.enum(['rolling', 'canary', 'blue-green', 'manual']),
    healthGate: z.enum(['strict', 'warn', 'ignore']),
    startupMode: z.enum(['before', 'parallel', 'after']),
    replicas: z.object({
        min: z.int().min(0),
        max: z.int().min(0),
    }),
    trafficPolicy: z.object({
        maxErrorRatePercent: z.number().min(0),
        maxLatencyMs: z.number().min(0),
        allowCrossRegionFailover: z.boolean(),
    }),
})

export const projectPreviewEnvironmentSettingsSchema =
    projectBaseEnvironmentSettingsSchema
export const projectDevelopmentEnvironmentSettingsSchema =
    projectBaseEnvironmentSettingsSchema

export const projectEnvironmentSettingsByNameSchema = z
    .object({
        production: projectBaseEnvironmentSettingsSchema.optional(),
        preview: projectPreviewEnvironmentSettingsSchema.optional(),
        development: projectDevelopmentEnvironmentSettingsSchema.optional(),
    })
    .catchall(projectBaseEnvironmentSettingsSchema)

export const projectGeneralSettingsSchema = z
    .object({
        defaultBranch: z.string().min(1),
        autoDeployEnabled: z.boolean(),
        enablePreviewEnvironments: z.boolean(),
    })
    .strict()

export const projectEnvironmentSettingsSchema = z
    .object({
        previewEnabled: z.boolean().default(false),
        developmentEnabled: z.boolean().default(false),
        defaultEnvironmentVariables: z
            .record(z.string(), z.string())
            .default({}),
        environments: projectEnvironmentSettingsByNameSchema,
    })
    .strict()
    .superRefine((value, ctx) => {
        const envNames = Object.keys(value.environments)

        if (value.previewEnabled !== envNames.includes('preview')) {
            ctx.addIssue({
                code: 'custom',
                path: ['previewEnabled'],
                message:
                    'previewEnabled must reflect whether preview configuration exists.',
            })
        }

        if (value.developmentEnabled !== envNames.includes('development')) {
            ctx.addIssue({
                code: 'custom',
                path: ['developmentEnabled'],
                message:
                    'developmentEnabled must reflect whether development configuration exists.',
            })
        }
    })

/**
 * PROJ-071: the preview policy bounds and defaults are ONE source — the write
 * schema, the project API read defaults, the fleet's resolver and the web form
 * all use these. A project that never saved the policy is enforced with
 * `PROJECT_PREVIEW_POLICY_DEFAULTS`, never with a different fallback.
 */
export const PROJECT_PREVIEW_POLICY_BOUNDS = {
    autoCleanupDays: { min: 1, max: 365 },
    maxPreviewEnvironments: { min: 1, max: 50 },
} as const

export const PROJECT_PREVIEW_POLICY_DEFAULTS = {
    autoCleanupDays: 30,
    maxPreviewEnvironments: 10,
} as const

/**
 * How many deployments one project may have live (queued + running) at once.
 * The deployment config read and the runtime queue's resolver both fall back to
 * this value, so a project that never saved the setting is limited to 3
 * everywhere.
 */
export const PROJECT_DEPLOYMENT_CONCURRENCY_DEFAULTS = {
    maxConcurrentDeployments: 3,
} as const

export const projectDeploymentSettingsSchema = z
    .object({
        autoCleanupDays: z
            .int()
            .min(PROJECT_PREVIEW_POLICY_BOUNDS.autoCleanupDays.min)
            .max(PROJECT_PREVIEW_POLICY_BOUNDS.autoCleanupDays.max),
        maxPreviewEnvironments: z
            .int()
            .min(PROJECT_PREVIEW_POLICY_BOUNDS.maxPreviewEnvironments.min)
            .max(PROJECT_PREVIEW_POLICY_BOUNDS.maxPreviewEnvironments.max),
        deploymentStrategy: projectDeploymentStrategySchema,
        healthCheckTimeout: z.number().min(5).max(600),
        deploymentTimeout: z.number().min(60).max(3600),
        /**
         * How many deployments this project may have live at once. Optional on
         * writes so an update that omits it never resets a stored value.
         */
        maxConcurrentDeployments: z.int().min(1).max(50).optional(),
        enableRollback: z.boolean(),
        requireApprovalForProduction: z.boolean(),
        /**
         * DEPLOY-106: may a pull request opened from a FORK build a preview? Off by
         * default: untrusted code is never built, and never runs with this project's
         * environment. Enabling it builds a fork preview with NO inherited variables.
         */
        allowForkPrPreviews: z.boolean().default(false),
    })
    .strict()

export const projectSecuritySettingsSchema = z
    .object({
        webhookSecret: z.string().optional(),
        enableHttpsRedirect: z.boolean(),
        allowedDomains: z.array(z.string()).default([]),
        ipWhitelist: z.array(z.string()).default([]),
        enableBasicAuth: z.boolean(),
        basicAuthUsername: z.string().optional(),
        basicAuthPassword: z.string().optional(),
    })
    .strict()

export const projectResourceSettingsSchema = z
    .object({
        defaultCpuLimit: z.string().min(1),
        defaultMemoryLimit: z.string().min(1),
        defaultStorageLimit: z.string().min(1),
        maxServicesPerProject: z.int().min(1).max(100),
        /**
         * Hard per-service caps. `defaultCpuLimit`/`defaultMemoryLimit` are the
         * fallback a new service inherits; these are the ceiling a service may
         * never exceed, even when it sets its own limits. Null means "no extra
         * quota"; the legacy defaults remain the ceiling in that case.
         */
        maxCpuLimit: z.string().min(1).nullable().optional(),
        maxMemoryLimit: z.string().min(1).nullable().optional(),
        /** The most replicas one service may ask for, across every environment. */
        maxReplicasPerService: z.int().min(1).max(100).nullable().optional(),
        /**
         * Total measured storage a project may hold, in bytes. This is a real
         * quota: the deploy path measures labelled volumes and build artifacts
         * and refuses when the project is already over it. Null/absent means "no
         * extra project override"; the project's plan storage entitlement still
         * applies. It is never read as zero.
         */
        maxStorageBytes: z.number().int().nonnegative().nullable().optional(),
    })
    .strict()

export const projectNotificationSettingsSchema = z
    .object({
        enableEmailNotifications: z.boolean(),
        enableSlackNotifications: z.boolean(),
        slackWebhookUrl: z.string().optional(),
        emailRecipients: z.array(z.email()).default([]),
        notifyOnDeploymentSuccess: z.boolean(),
        notifyOnDeploymentFailure: z.boolean(),
        notifyOnServiceDown: z.boolean(),
    })
    .strict()

/**
 * Settings stored in `project.settings` JSONB — the FLAT shape the DB and API
 * actually use. The dedicated `/projects/:id/config/*` endpoints are the
 * read/write surfaces for each section; this is the raw storage shape that
 * the project entity carries. All keys are optional: the JSONB blob is
 * written incrementally, section by section, so any subset is valid.
 */
export const projectSettingsSchema = z
    .object({
        // General config (name/description/baseDomain are top-level columns)
        ...projectGeneralSettingsSchema.shape,
        // Environment config — per-environment variable maps (flat)
        defaultEnvironmentVariables: z
            .record(z.string(), z.string())
            .optional(),
        productionEnvironmentVariables: z
            .record(z.string(), z.string())
            .optional(),
        stagingEnvironmentVariables: z
            .record(z.string(), z.string())
            .optional(),
        developmentEnvironmentVariables: z
            .record(z.string(), z.string())
            .optional(),
        // Deployment / security / resource / notification config
        ...projectDeploymentSettingsSchema.shape,
        ...projectSecuritySettingsSchema.shape,
        ...projectResourceSettingsSchema.shape,
        ...projectNotificationSettingsSchema.shape,
        // Contract registry — the "interfaces" services implement (DI semantics).
        // Mocks must implement the same contractRef as the service they replace.
        contracts: serviceContractRegistryMapSchema.optional(),
    })
    .partial()

export type ProjectSettings = z.infer<typeof projectSettingsSchema>

export const projectGeneralConfigSchema = z
    .object({
        name: z.string().min(1).max(100),
        description: z.string().optional(),
        baseDomain: z.string().optional(),
        ...projectGeneralSettingsSchema.shape,
    })
    .strict()

/**
 * Environment config read/write shape — the FLAT per-environment variable
 * layout that the API and DB actually use (the nested `projectEnvironment
 * SettingsSchema` is the settings-storage shape; this is the config-surface
 * shape served by `/projects/:id/config/environment`).
 */
export const projectEnvironmentConfigSchema = z
    .object({
        defaultEnvironmentVariables: z
            .record(z.string(), z.string())
            .default({}),
        productionEnvironmentVariables: z
            .record(z.string(), z.string())
            .default({}),
        stagingEnvironmentVariables: z
            .record(z.string(), z.string())
            .default({}),
        developmentEnvironmentVariables: z
            .record(z.string(), z.string())
            .default({}),
    })
    .strict()

export const projectDeploymentConfigSchema = projectDeploymentSettingsSchema

export const projectSecurityConfigSchema = projectSecuritySettingsSchema

export const projectResourceConfigSchema = projectResourceSettingsSchema

export const projectNotificationConfigSchema = projectNotificationSettingsSchema
