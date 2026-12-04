import z from 'zod/v4'

/**
 * `deployer.yaml` — the strict, bounded declarative configuration format.
 *
 * The schema is intentionally narrow: it only contains fields that a BFF
 * mutation can actually apply today. Unknown keys are errors, never silently
 * dropped. A field whose write path does not exist is documented in
 * `docs/architecture/31-declarative-config.md` instead of being accepted here.
 *
 * Identity is by NAME inside its parent:
 *  - project: unique in the file,
 *  - group: unique in its project, parent by group name,
 *  - service: unique in its project, placed by the group it is nested in.
 * Renaming a project/group/service therefore reads as create + delete
 * candidate; apply never deletes, so the old entity is reported and left alone.
 */
export const DEPLOYER_CONFIG_API_VERSION = 'deployer/v1' as const
export const DEPLOYER_CONFIG_KIND = 'DeployerConfig' as const

const nameSchema = z.string().trim().min(1).max(100)
const descriptionSchema = z.string().trim().max(500)
const slugSchema = z
    .string()
    .trim()
    .min(1)
    .max(63)
    .regex(
        /^[a-z0-9]+(?:-[a-z0-9]+)*$/,
        'use lowercase letters, digits and dashes'
    )

export const configSourceSchema = z.discriminatedUnion('type', [
    z
        .object({
            type: z.literal('image'),
            image: z.string().trim().min(1).max(500),
        })
        .strict(),
    z
        .object({
            type: z.literal('git'),
            repository: z.string().trim().min(1).max(500),
            providerAppId: z.string().trim().min(1).max(100).optional(),
            branch: z.string().trim().min(1).max(200).optional(),
            dockerfilePath: z.string().trim().min(1).max(300).optional(),
        })
        .strict(),
])
export type ConfigSource = z.output<typeof configSourceSchema>

export const configBuilderSchema = z.enum([
    'auto',
    'dockerfile',
    'static',
    'compose',
    'nixpacks',
    'railpack',
    'buildpack',
])
export type ConfigBuilder = z.output<typeof configBuilderSchema>

export const configServiceKindSchema = z.enum([
    'application',
    'worker',
    'database',
])
export type ConfigServiceKind = z.output<typeof configServiceKindSchema>

const variableKeySchema = z
    .string()
    .trim()
    .min(1)
    .max(256)
    .regex(/^[A-Za-z_][A-Za-z0-9_]*$/, 'not a valid variable name')

export const configEnvironmentVariableSchema = z
    .object({
        key: variableKeySchema,
        value: z.string().max(65_536),
        /** Stored write-only by the API and redacted from every plan. */
        secret: z.boolean().default(false),
    })
    .strict()
export type ConfigEnvironmentVariable = z.output<
    typeof configEnvironmentVariableSchema
>

const memorySchema = z
    .string()
    .trim()
    .max(20)
    .regex(/^\d+(\.\d+)?\s*[kmgKMG]?$/, 'like 512m or 1g')
const cpuSchema = z
    .string()
    .trim()
    .max(10)
    .regex(/^\d+(\.\d+)?$/, 'like 0.5 or 2')

export const configResourcesSchema = z
    .object({
        memory: memorySchema.optional(),
        cpu: cpuSchema.optional(),
        storage: memorySchema.optional(),
        reservations: z
            .object({
                memory: memorySchema.optional(),
                cpu: cpuSchema.optional(),
            })
            .strict()
            .optional(),
    })
    .strict()
export type ConfigResources = z.output<typeof configResourcesSchema>

export const configHealthCheckSchema = z
    .object({
        path: z.string().trim().min(1).max(300).optional(),
        /** A shell command run inside the container instead of an HTTP probe. */
        command: z.string().trim().min(1).max(500).optional(),
        intervalSeconds: z.number().int().positive().optional(),
        timeoutSeconds: z.number().int().positive().optional(),
        retries: z.number().int().nonnegative().optional(),
        method: z.enum(['GET', 'HEAD', 'POST']).optional(),
        scheme: z.enum(['http', 'https']).optional(),
        port: z.number().int().min(1).max(65_535).optional(),
        startPeriodSeconds: z.number().int().nonnegative().optional(),
        expectedStatus: z.number().int().min(100).max(599).optional(),
    })
    .strict()
    .superRefine((health, ctx) => {
        if (health.path !== undefined && health.command !== undefined) {
            ctx.addIssue({
                code: 'custom',
                path: ['command'],
                message: 'use either an HTTP path or a command probe, not both',
            })
        }
    })
export type ConfigHealthCheck = z.output<typeof configHealthCheckSchema>

export const configStrategyModeSchema = z.enum([
    'rolling',
    'recreate',
    'blue-green',
    'canary',
])
export type ConfigStrategyMode = z.output<typeof configStrategyModeSchema>

export const configStrategySchema = z
    .object({
        mode: configStrategyModeSchema,
        progressDeadlineSeconds: z.number().int().positive().optional(),
        drainSeconds: z.number().int().nonnegative().optional(),
        canaryPauseSeconds: z.number().int().nonnegative().optional(),
        canaryWeight: z.number().int().min(1).max(99).optional(),
        maxUnavailable: z.number().int().nonnegative().optional(),
        maxSurge: z.number().int().nonnegative().optional(),
        /** Environment name → mode; an environment not listed uses `mode`. */
        perEnvironment: z
            .record(z.string().min(1).max(63), configStrategyModeSchema)
            .optional(),
    })
    .strict()
export type ConfigStrategy = z.output<typeof configStrategySchema>

const clockSchema = z
    .string()
    .regex(/^([01]\d|2[0-3]):[0-5]\d$/, 'use a local HH:MM time (00:00-23:59)')

function isValidTimeZone(value: string): boolean {
    if (value.trim() === '') return false
    try {
        new Intl.DateTimeFormat('en-US', { timeZone: value })
        return true
    } catch {
        return false
    }
}

export const configAutoSleepScheduleSchema = z
    .object({
        timezone: z.string().trim().min(1).refine(isValidTimeZone, {
            message:
                'timezone must be an IANA zone such as Europe/Paris or UTC',
        }),
        start: clockSchema,
        end: clockSchema,
        days: z.array(z.number().int().min(1).max(7)).min(1).max(7).optional(),
    })
    .strict()
export type ConfigAutoSleepSchedule = z.output<
    typeof configAutoSleepScheduleSchema
>

export const configAutoSleepSchema = z
    .object({
        enabled: z.boolean(),
        idleSeconds: z
            .number()
            .int()
            .positive()
            .max(604_800)
            .nullable()
            .optional(),
        schedule: configAutoSleepScheduleSchema.nullable().optional(),
        applyTo: z.enum(['previews', 'all']).optional(),
    })
    .strict()
export type ConfigAutoSleep = z.output<typeof configAutoSleepSchema>

export const configAutoscalingSchema = z
    .object({
        enabled: z.boolean(),
        minReplicas: z.number().int().min(0).max(100),
        maxReplicas: z.number().int().min(1).max(100),
        targetCpuPercent: z.number().positive().max(100).nullable().optional(),
        targetMemoryPercent: z
            .number()
            .positive()
            .max(100)
            .nullable()
            .optional(),
        cooldownSeconds: z.number().int().nonnegative().max(86_400),
    })
    .strict()
    .refine((policy) => policy.maxReplicas >= policy.minReplicas, {
        path: ['maxReplicas'],
        message: 'maxReplicas must be greater than or equal to minReplicas',
    })
export type ConfigAutoscaling = z.output<typeof configAutoscalingSchema>

export const configSecurityScanSchema = z
    .object({
        enabled: z.boolean(),
        severityThreshold: z
            .enum([
                'critical',
                'high',
                'medium',
                'low',
                'negligible',
                'unknown',
            ])
            .default('high'),
        failOnScannerError: z.boolean().default(true),
    })
    .strict()
export type ConfigSecurityScan = z.output<typeof configSecurityScanSchema>

export const configServiceSchema = z
    .object({
        name: nameSchema,
        description: descriptionSchema.nullable().optional(),
        kind: configServiceKindSchema.default('application'),
        source: configSourceSchema,
        builder: configBuilderSchema.optional(),
        /** The service's primary container port. */
        port: z.number().int().min(1).max(65_535).optional(),
        /** Desired replica count; `0` parks the service without pausing it. */
        replicas: z.number().int().min(0).max(100).optional(),
        /**
         * The SERVICE's environment variables. Omitted means "not managed";
         * `[]` means "the file declares none" (existing extras become delete
         * candidates, still never deleted by apply).
         */
        environmentVariables: z
            .array(configEnvironmentVariableSchema)
            .optional(),
        resources: configResourcesSchema.optional(),
        healthCheck: configHealthCheckSchema.optional(),
        /** Service-level rollout sequence. */
        strategy: configStrategySchema.optional(),
        autoSleep: configAutoSleepSchema.optional(),
        autoscaling: configAutoscalingSchema.optional(),
        securityScan: configSecurityScanSchema.optional(),
    })
    .strict()
    .superRefine((service, ctx) => {
        const keys = new Set<string>()
        for (const [index, variable] of (
            service.environmentVariables ?? []
        ).entries()) {
            if (keys.has(variable.key)) {
                ctx.addIssue({
                    code: 'custom',
                    path: ['environmentVariables', index, 'key'],
                    message: `duplicate environment variable "${variable.key}"`,
                })
            }
            keys.add(variable.key)
        }
    })
export type ConfigService = z.output<typeof configServiceSchema>

export const configGroupSchema = z
    .object({
        name: nameSchema,
        /** The parent group name; absent or null means the project's root group. */
        parent: z.string().trim().min(1).max(100).nullable().optional(),
        description: descriptionSchema.nullable().optional(),
        /**
         * `slug` is intentionally absent: the BFF group create/update inputs
         * carry no slug, and the owner derives it from the name. See the TODO
         * in docs/architecture/31-declarative-config.md.
         */
        services: z.array(configServiceSchema).default([]),
    })
    .strict()
export type ConfigGroup = z.output<typeof configGroupSchema>

export const configProjectSchema = z
    .object({
        name: nameSchema,
        /**
         * Accepted on CREATE only. The BFF has no project-update procedure, so
         * a differing description on an existing project is a blocked plan
         * entry, not a silent no-op. See the schema TODOs in the docs.
         */
        description: descriptionSchema.optional(),
        groups: z.array(configGroupSchema).default([]),
    })
    .strict()
export type ConfigProject = z.output<typeof configProjectSchema>

export const configMetadataSchema = z
    .object({
        name: nameSchema,
    })
    .strict()
export type ConfigMetadata = z.output<typeof configMetadataSchema>

export const deployerConfigSchema = z
    .object({
        apiVersion: z.literal(DEPLOYER_CONFIG_API_VERSION),
        kind: z.literal(DEPLOYER_CONFIG_KIND),
        metadata: configMetadataSchema,
        projects: z.array(configProjectSchema).min(1),
    })
    .strict()
    .superRefine((config, ctx) => {
        const projectNames = new Set<string>()
        for (const [projectIndex, project] of config.projects.entries()) {
            if (projectNames.has(project.name)) {
                ctx.addIssue({
                    code: 'custom',
                    path: ['projects', projectIndex, 'name'],
                    message: `duplicate project "${project.name}"`,
                })
            }
            projectNames.add(project.name)

            const groupNames = new Set<string>()
            const parentOf = new Map<string, string | null>()
            for (const [groupIndex, group] of project.groups.entries()) {
                if (groupNames.has(group.name)) {
                    ctx.addIssue({
                        code: 'custom',
                        path: [
                            'projects',
                            projectIndex,
                            'groups',
                            groupIndex,
                            'name',
                        ],
                        message: `duplicate group "${group.name}"`,
                    })
                }
                groupNames.add(group.name)
                parentOf.set(group.name, group.parent ?? null)
            }
            for (const [groupIndex, group] of project.groups.entries()) {
                const parent = group.parent ?? null
                if (parent !== null && !groupNames.has(parent)) {
                    ctx.addIssue({
                        code: 'custom',
                        path: [
                            'projects',
                            projectIndex,
                            'groups',
                            groupIndex,
                            'parent',
                        ],
                        message: `unknown parent group "${parent}"`,
                    })
                    continue
                }
                if (parent === null) continue
                const seen = new Set<string>([group.name])
                let cursor: string | null = parent
                while (cursor !== null) {
                    if (seen.has(cursor)) {
                        ctx.addIssue({
                            code: 'custom',
                            path: [
                                'projects',
                                projectIndex,
                                'groups',
                                groupIndex,
                                'parent',
                            ],
                            message: `group "${group.name}" is its own ancestor`,
                        })
                        break
                    }
                    seen.add(cursor)
                    cursor = parentOf.get(cursor) ?? null
                }
            }

            const serviceNames = new Set<string>()
            for (const [groupIndex, group] of project.groups.entries()) {
                for (const [
                    serviceIndex,
                    service,
                ] of group.services.entries()) {
                    if (serviceNames.has(service.name)) {
                        ctx.addIssue({
                            code: 'custom',
                            path: [
                                'projects',
                                projectIndex,
                                'groups',
                                groupIndex,
                                'services',
                                serviceIndex,
                                'name',
                            ],
                            message: `duplicate service "${service.name}" in project "${project.name}"`,
                        })
                    }
                    serviceNames.add(service.name)
                }
            }
        }
    })
export type DeployerConfig = z.output<typeof deployerConfigSchema>

/**
 * Slugs are part of the group row, not of the write contract. This helper is
 * exported so a future BFF group input can adopt the same derivation without
 * changing the file format.
 */
export function slugOf(value: string): string {
    return value
        .toLowerCase()
        .trim()
        .replace(/[^a-z0-9]+/g, '-')
        .replace(/^-+|-+$/g, '')
        .slice(0, 63)
}

/** Exported for callers that want to validate one value without parsing YAML. */
export const deployerConfigNameSchema = nameSchema
export const deployerConfigSlugSchema = slugSchema
