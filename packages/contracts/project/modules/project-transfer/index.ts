import { oc } from '@orpc/contract'
import { openapi } from '@orpc/openapi'
import z from 'zod/v4'

import {
    githubDeploymentStrategySchema,
    serviceProviderTypeSchema,
    serviceRunnerTypeSchema,
    serviceTypeSchema,
} from '@deployer/contracts-common'
import {
    deploymentRuleActionSchema,
    deploymentRuleEventSchema,
    environmentKindSchema,
    environmentRulesSchema,
    environmentTriggerSchema,
    implementedContractSchema,
    previewSourceTemplateSchema,
    projectNetworkConfigSchema,
    serviceConfigFilesSchema,
    serviceNetworkConfigSchema,
    servicePortMappingsSchema,
    serviceProcessesSchema,
    serviceSidecarsSchema,
    serviceVolumeSchema,
    traefikDynamicConfigSchema,
} from '@deployer/contracts-entities'
import { standard, standardDomainErrorContracts } from '@deployer/orpc-utils'

/**
 * FEAT-089 — project config export/import, clone and move.
 *
 * The document is PORTABLE: it carries source ids only as opaque keys, never as
 * ids an import would reuse, and it carries secret NAMES with a placeholder
 * instead of their values. A checksum over a canonical JSON rendering catches a
 * hand-edited or truncated document before any row is written.
 *
 * The contract is defined here and mounted directly by the project service. It
 * is intentionally NOT added to `projectServiceContract` in this change (that
 * barrel is shared registration); the BFF binds this router with `effectFor`,
 * which keeps the pair explicit at the one call site that reaches it.
 */

export const PROJECT_TRANSFER_SCHEMA_VERSION = 'deployer.project-export/v1'

/** The one value a secret's `value` can carry in a document. */
export const PROJECT_TRANSFER_SECRET_PLACEHOLDER = 'REQUIRED_SECRET' as const

export const PROJECT_TRANSFER_LIMITS = {
    /** A document is bounded before it is parsed. */
    maxBytes: 2 * 1024 * 1024,
    maxGroups: 250,
    maxEnvironments: 100,
    maxServices: 200,
    maxDomains: 200,
    maxDeploymentRules: 200,
    maxSchedulesPerService: 50,
    maxDependenciesPerService: 50,
} as const

export const projectTransferFormatSchema = z.enum(['json', 'yaml'])
export type ProjectTransferFormat = z.infer<typeof projectTransferFormatSchema>

export const projectTransferConflictPolicySchema = z.enum([
    'fail',
    'skip',
    'rename',
])
export type ProjectTransferConflictPolicy = z.infer<
    typeof projectTransferConflictPolicySchema
>

const keySchema = z
    .string()
    .min(1)
    .max(200)
    .regex(/^[A-Za-z0-9._:-]+$/, 'use letters, digits and . _ : -')

const nameSchema = z.string().min(1).max(120)
const descriptionSchema = z.string().max(2000).nullable()

const stringMapSchema = z.record(
    z.string().min(1).max(200),
    z.string().max(20_000)
)

const secretEntrySchema = z
    .object({
        key: z.string().min(1).max(200),
        value: z.literal(PROJECT_TRANSFER_SECRET_PLACEHOLDER),
    })
    .strict()
export type ProjectTransferSecretEntry = z.infer<typeof secretEntrySchema>

const variableSetSchema = z
    .object({
        /** Non-secret values only. */
        values: stringMapSchema.default({}),
        /** Secret names; every value is the placeholder, never a secret. */
        secrets: z.array(secretEntrySchema).default([]),
        /** `key → build|runtime|both` for the keys above. */
        scopes: z
            .record(z.string(), z.enum(['build', 'runtime', 'both']))
            .optional(),
    })
    .strict()
export type ProjectTransferVariableSet = z.infer<typeof variableSetSchema>

export const projectTransferRequiredSecretSchema = z
    .object({
        resource: z.enum([
            'project',
            'group',
            'environment',
            'service',
            'deployment-rule',
        ]),
        /** The document key of the row that needs it; null for project-wide. */
        resourceKey: z.string().max(200).nullable(),
        /** The variable name, or a dotted config path for a nested value. */
        key: z.string().min(1).max(300),
        /** Always the placeholder: a required secret has no value to leak. */
        value: z.literal(PROJECT_TRANSFER_SECRET_PLACEHOLDER),
    })
    .strict()
export type ProjectTransferRequiredSecret = z.infer<
    typeof projectTransferRequiredSecretSchema
>

export const projectTransferProjectSchema = z
    .object({
        name: nameSchema,
        description: descriptionSchema,
        baseDomain: z.string().min(1).max(255).nullable(),
        network: projectNetworkConfigSchema.nullable(),
        settings: z.record(z.string(), z.unknown()).default({}),
    })
    .strict()

const groupSettingSchema = z
    .object({
        key: z.string().min(1).max(200),
        value: z.unknown(),
        enforced: z.boolean(),
        envKind: z.string().max(64).nullable(),
    })
    .strict()

const groupAllowSchema = z
    .object({
        key: z.string().min(1).max(200),
        envKind: z.string().max(64).nullable(),
        allow: z.unknown(),
    })
    .strict()

const groupEnvironmentSchema = z
    .object({
        name: z.string().min(1).max(100),
        kind: z.string().min(1).max(32),
        order: z.number().int().nonnegative(),
        enforced: z.boolean(),
    })
    .strict()

const groupBlueprintSchema = z
    .object({
        stack: z.string().nullable(),
        primitive: z.string().nullable(),
        builder: z.string().nullable(),
        runnerKind: z.string().nullable(),
        tier: z.string().nullable(),
        owner: z.string().nullable(),
    })
    .strict()

export const projectTransferGroupSchema = z
    .object({
        key: keySchema,
        parentKey: keySchema.nullable(),
        /**
         * True for the source project's root group. An import maps it onto the
         * target project's own group instead of creating a second root.
         */
        projectRoot: z.boolean().default(false),
        name: nameSchema,
        slug: z.string().min(1).max(120),
        description: descriptionSchema,
        settings: z.array(groupSettingSchema).default([]),
        allows: z.array(groupAllowSchema).default([]),
        environments: z.array(groupEnvironmentSchema).default([]),
        blueprint: groupBlueprintSchema.nullable().default(null),
    })
    .strict()
export type ProjectTransferGroup = z.infer<typeof projectTransferGroupSchema>

export const projectTransferEnvironmentSchema = z
    .object({
        /** Stable document key: the environment name in v1. */
        key: z.string().min(1).max(100),
        name: z.string().min(1).max(100),
        kind: environmentKindSchema,
        description: descriptionSchema,
        rules: environmentRulesSchema.optional(),
        trigger: environmentTriggerSchema.nullable().optional(),
        domainConfig: z.record(z.string(), z.unknown()).nullable().optional(),
        deploymentConfig: z
            .record(z.string(), z.unknown())
            .nullable()
            .optional(),
        metadata: z.record(z.string(), z.unknown()).nullable().optional(),
        requireApproval: z.boolean().default(false),
        /** Non-secret environment-layer values. */
        variables: variableSetSchema.optional(),
    })
    .strict()
export type ProjectTransferEnvironment = z.infer<
    typeof projectTransferEnvironmentSchema
>

export const projectTransferScheduleSchema = z
    .object({
        name: z.string().min(1).max(200),
        enabled: z.boolean().default(true),
        kind: z.enum(['cron', 'interval']),
        expression: z.string().min(1).max(200),
        timezone: z.string().min(1).max(100).default('UTC'),
        overlap: z.enum(['skip', 'allow', 'replace']).default('skip'),
        command: z.string().max(20_000).nullable(),
        steps: z
            .array(
                z
                    .object({
                        name: z.string().min(1).max(200),
                        image: z.string().max(500).nullable().optional(),
                        command: z.string().max(20_000).nullable().optional(),
                        env: z
                            .record(z.string(), z.string().max(20_000))
                            .nullable()
                            .optional(),
                        timeoutSeconds: z
                            .number()
                            .int()
                            .positive()
                            .nullable()
                            .optional(),
                    })
                    .strict()
            )
            .nullable()
            .default(null),
        retries: z.number().int().min(0).max(100).default(0),
        timeoutSeconds: z.number().int().positive().max(86_400).default(600),
        ttlSeconds: z.number().int().positive().max(604_800).default(3600),
    })
    .strict()
export type ProjectTransferSchedule = z.infer<
    typeof projectTransferScheduleSchema
>

export const projectTransferDomainSchema = z
    .object({
        domain: z.string().min(1).max(255),
        isPrimary: z.boolean().default(false),
        allowedSubdomains: z.array(z.string().max(100)).default([]),
        /** Service mappings, by service key. */
        services: z
            .array(
                z
                    .object({
                        serviceKey: keySchema,
                        subdomain: z.string().max(63).nullable(),
                        basePath: z.string().max(255).nullable(),
                        isPrimary: z.boolean().default(false),
                        sslEnabled: z.boolean().default(true),
                        sslProvider: z
                            .enum(['letsencrypt', 'custom', 'none'])
                            .default('letsencrypt'),
                    })
                    .strict()
            )
            .default([]),
    })
    .strict()
export type ProjectTransferDomain = z.infer<typeof projectTransferDomainSchema>

export const projectTransferDeploymentRuleSchema = z
    .object({
        name: z.string().min(1).max(200),
        description: descriptionSchema,
        priority: z.number().int().min(0),
        isActive: z.boolean(),
        event: deploymentRuleEventSchema,
        branchPattern: z.string().min(1).nullable(),
        tagPattern: z.string().min(1).nullable(),
        pathConditions: z
            .object({
                include: z.array(z.string().min(1)).default([]),
                exclude: z.array(z.string().min(1)).default([]),
                requireAll: z.boolean().default(false),
            })
            .strict()
            .nullable(),
        customCondition: z.string().nullable(),
        action: deploymentRuleActionSchema,
        deploymentStrategy: githubDeploymentStrategySchema.nullable(),
        customStrategyScript: z.string().nullable(),
        bypassCache: z.boolean(),
        /** Non-secret overrides; secret names live in `requiredSecrets`. */
        environment: variableSetSchema.optional(),
    })
    .strict()
export type ProjectTransferDeploymentRule = z.infer<
    typeof projectTransferDeploymentRuleSchema
>

export const projectTransferServiceRuntimeSchema = z
    .object({
        port: z.number().int().min(1).max(65_535).nullable(),
        processes: serviceProcessesSchema.nullable(),
        portMappings: servicePortMappingsSchema.nullable(),
        sidecars: serviceSidecarsSchema.nullable(),
        configFiles: serviceConfigFilesSchema.nullable(),
        replicas: z.number().int().min(0).max(100),
        restartPolicy: z
            .object({
                condition: z.enum(['none', 'on-failure', 'any']).optional(),
                maxAttempts: z.number().int().nonnegative().optional(),
                delaySeconds: z.number().nonnegative().optional(),
            })
            .nullable(),
        resourceLimits: z
            .object({
                memory: z.string().optional(),
                cpu: z.string().optional(),
                storage: z.string().optional(),
                reservations: z
                    .object({
                        memory: z.string().optional(),
                        cpu: z.string().optional(),
                    })
                    .optional(),
            })
            .nullable(),
        healthCheckPath: z.string().nullable(),
        healthCheckInterval: z.number().int().positive().nullable(),
        healthCheckTimeout: z.number().int().positive().nullable(),
        healthCheckRetries: z.number().int().nonnegative().nullable(),
        healthCheckMethod: z.enum(['GET', 'HEAD', 'POST']),
        healthCheckScheme: z.enum(['http', 'https']),
        healthCheckHost: z.string().nullable(),
        healthCheckPort: z.number().int().min(1).max(65_535).nullable(),
        healthCheckStartPeriod: z.number().int().nonnegative().nullable(),
        healthCheckExpectedStatus: z
            .number()
            .int()
            .min(100)
            .max(599)
            .nullable(),
        healthCheckExpectedText: z.string().nullable(),
        healthCheckCommand: z.string().nullable(),
        deploymentRetention: z.record(z.string(), z.unknown()).nullable(),
        traefikConfig: traefikDynamicConfigSchema.nullable(),
        customDomains: z.array(z.string().max(255)).default([]),
        network: serviceNetworkConfigSchema.nullable(),
        implementsContract: implementedContractSchema.nullable(),
        preview: previewSourceTemplateSchema.nullable(),
        metadata: z.record(z.string(), z.unknown()).nullable(),
        isActive: z.boolean().default(true),
    })
    .strict()
export type ProjectTransferServiceRuntime = z.infer<
    typeof projectTransferServiceRuntimeSchema
>

export const projectTransferServiceSchema = z
    .object({
        key: keySchema,
        /** The group that holds it, by document key; null = the project root. */
        groupKey: keySchema.nullable(),
        /** A sub-service's parent, by document key. */
        parentKey: keySchema.nullable(),
        name: nameSchema,
        description: descriptionSchema,
        type: serviceTypeSchema,
        source: z
            .object({
                providerId: serviceProviderTypeSchema,
                config: z.record(z.string(), z.unknown()).nullable(),
            })
            .strict(),
        builder: z
            .object({
                runnerId: serviceRunnerTypeSchema,
                config: z.record(z.string(), z.unknown()).nullable(),
            })
            .strict(),
        runtime: projectTransferServiceRuntimeSchema,
        /** PROJ-044 typed declarations, split out of the runner config. */
        volumes: z.array(serviceVolumeSchema).default([]),
        /** Legacy `[source:]target[:ro]` specs, preserved beside the typed list. */
        legacyVolumeMounts: z.array(z.string()).default([]),
        environment: variableSetSchema.default({
            values: {},
            secrets: [],
        }),
        domains: z
            .array(
                z
                    .object({
                        domain: z.string().min(1).max(255),
                        subdomain: z.string().max(63).nullable(),
                        basePath: z.string().max(255).nullable(),
                        isPrimary: z.boolean().default(false),
                        sslEnabled: z.boolean().default(true),
                        sslProvider: z
                            .enum(['letsencrypt', 'custom', 'none'])
                            .default('letsencrypt'),
                    })
                    .strict()
            )
            .default([]),
        schedules: z
            .array(projectTransferScheduleSchema)
            .max(PROJECT_TRANSFER_LIMITS.maxSchedulesPerService)
            .default([]),
        dependencies: z
            .array(
                z
                    .object({
                        serviceKey: keySchema,
                        required: z.boolean().default(true),
                    })
                    .strict()
            )
            .max(PROJECT_TRANSFER_LIMITS.maxDependenciesPerService)
            .default([]),
        /** Environment names this service participates in. */
        environments: z.array(z.string().min(1).max(100)).default([]),
    })
    .strict()
export type ProjectTransferService = z.infer<
    typeof projectTransferServiceSchema
>

export const projectTransferDocumentSchema = z
    .object({
        schemaVersion: z.literal(PROJECT_TRANSFER_SCHEMA_VERSION),
        exportedAt: z.iso.datetime(),
        checksum: z.string().regex(/^sha256:[a-f0-9]{64}$/),
        source: z
            .object({
                /** Traceability only; an import never writes it. */
                projectId: z.uuid().nullable(),
                projectName: nameSchema,
            })
            .strict(),
        project: projectTransferProjectSchema,
        groups: z
            .array(projectTransferGroupSchema)
            .max(PROJECT_TRANSFER_LIMITS.maxGroups),
        environments: z
            .array(projectTransferEnvironmentSchema)
            .max(PROJECT_TRANSFER_LIMITS.maxEnvironments),
        services: z
            .array(projectTransferServiceSchema)
            .max(PROJECT_TRANSFER_LIMITS.maxServices),
        projectDomains: z
            .array(projectTransferDomainSchema)
            .max(PROJECT_TRANSFER_LIMITS.maxDomains)
            .default([]),
        deploymentRules: z
            .array(projectTransferDeploymentRuleSchema)
            .max(PROJECT_TRANSFER_LIMITS.maxDeploymentRules)
            .default([]),
        requiredSecrets: z
            .array(projectTransferRequiredSecretSchema)
            .default([]),
    })
    .strict()
export type ProjectTransferDocument = z.infer<
    typeof projectTransferDocumentSchema
>

export const projectTransferExportBundleSchema = z
    .object({
        format: projectTransferFormatSchema,
        contentType: z.enum(['application/json', 'application/yaml']),
        filename: z.string().min(1).max(255),
        schemaVersion: z.literal(PROJECT_TRANSFER_SCHEMA_VERSION),
        checksum: z.string().regex(/^sha256:[a-f0-9]{64}$/),
        exportedAt: z.iso.datetime(),
        /** The complete document, serialized in `format`. */
        content: z.string(),
    })
    .strict()
export type ProjectTransferExportBundle = z.infer<
    typeof projectTransferExportBundleSchema
>

export const projectTransferReportEntrySchema = z
    .object({
        kind: z.enum([
            'project',
            'project-settings',
            'group',
            'environment',
            'service',
            'project-domain',
            'service-domain',
            'schedule',
            'deployment-rule',
            'service-environment',
            'dependency',
            'variable',
        ]),
        sourceKey: z.string().nullable(),
        sourceName: z.string().nullable(),
        targetId: z.uuid().nullable(),
        targetName: z.string().nullable(),
        action: z.enum([
            'created',
            'reused',
            'renamed',
            'skipped',
            'updated',
            'deleted',
            'would-create',
            'would-reuse',
            'would-rename',
            'would-skip',
            'conflict',
        ]),
        reason: z.string().nullable().default(null),
    })
    .strict()
export type ProjectTransferReportEntry = z.infer<
    typeof projectTransferReportEntrySchema
>

export const projectTransferReportSchema = z
    .object({
        status: z.enum(['success', 'partial', 'failed']),
        dryRun: z.boolean(),
        projectId: z.uuid().nullable(),
        projectName: z.string(),
        projectCreated: z.boolean(),
        summary: z
            .object({
                created: z.number().int().nonnegative(),
                reused: z.number().int().nonnegative(),
                skipped: z.number().int().nonnegative(),
                renamed: z.number().int().nonnegative(),
                failed: z.number().int().nonnegative(),
                requiredSecrets: z.number().int().nonnegative(),
            })
            .strict(),
        resources: z.array(projectTransferReportEntrySchema),
        requiredSecrets: z.array(projectTransferRequiredSecretSchema),
        errors: z.array(z.object({ message: z.string() }).strict()),
    })
    .strict()
export type ProjectTransferReport = z.infer<typeof projectTransferReportSchema>

export const projectTransferExportQuerySchema = z
    .object({
        format: projectTransferFormatSchema.default('json'),
    })
    .strict()

export const projectTransferExportParamsSchema = z
    .object({ projectId: z.uuid() })
    .strict()

export const projectTransferImportInputSchema = z
    .object({
        content: z
            .string()
            .min(1)
            .max(PROJECT_TRANSFER_LIMITS.maxBytes * 4),
        targetProjectId: z.uuid().optional(),
        /** A new project's name; ignored when `targetProjectId` is set. */
        targetProjectName: nameSchema.optional(),
        conflictPolicy: projectTransferConflictPolicySchema.default('fail'),
        /** Appends `-<suffix>` to the leftmost label of every imported domain. */
        domainSuffix: z
            .string()
            .min(1)
            .max(40)
            .regex(/^[a-z0-9](?:[a-z0-9-]*[a-z0-9])?$/)
            .optional(),
        /** Validate and report only; writes nothing. */
        dryRun: z.boolean().default(false),
    })
    .strict()
export type ProjectTransferImportInput = z.infer<
    typeof projectTransferImportInputSchema
>

export const projectTransferCloneInputSchema = z
    .object({
        /** The new project's name (default: `<source> copy`). */
        name: nameSchema.optional(),
        /** Clone into an existing project instead of creating one. */
        targetProjectId: z.uuid().optional(),
        conflictPolicy: projectTransferConflictPolicySchema.default('fail'),
        domainSuffix: z
            .string()
            .min(1)
            .max(40)
            .regex(/^[a-z0-9](?:[a-z0-9-]*[a-z0-9])?$/)
            .optional(),
        /** Include only these source services (by id), plus their children. */
        serviceIds: z
            .array(z.uuid())
            .max(PROJECT_TRANSFER_LIMITS.maxServices)
            .optional(),
        /** Include only these source services (by name), plus their children. */
        serviceNames: z
            .array(z.string().min(1).max(120))
            .max(PROJECT_TRANSFER_LIMITS.maxServices)
            .optional(),
    })
    .strict()
export type ProjectTransferCloneInput = z.infer<
    typeof projectTransferCloneInputSchema
>

export const projectTransferMoveServiceInputSchema = z
    .object({
        targetProjectId: z.uuid(),
        /** A group in the target project; absent = that project's root group. */
        targetGroupId: z.uuid().optional(),
        conflictPolicy: projectTransferConflictPolicySchema.default('fail'),
    })
    .strict()
export type ProjectTransferMoveServiceInput = z.infer<
    typeof projectTransferMoveServiceInputSchema
>

export const projectTransferMoveGroupInputSchema = z
    .object({
        targetProjectId: z.uuid(),
        /** The target parent; absent = the target project's root group. */
        targetGroupId: z.uuid().optional(),
        conflictPolicy: projectTransferConflictPolicySchema.default('fail'),
    })
    .strict()
export type ProjectTransferMoveGroupInput = z.infer<
    typeof projectTransferMoveGroupInputSchema
>

const exportOps = standard.zod(
    projectTransferExportBundleSchema,
    'projectTransferExport'
)
const reportOps = standard.zod(
    projectTransferReportSchema,
    'projectTransferReport'
)

export const projectTransferExportContract = exportOps
    .read({
        idFieldName: 'projectId',
        idSchema: z.uuid(),
    })
    .path('/projects/{projectId}/transfer/export')
    .input((b) =>
        b
            .params(
                (p) => p`/projects/${p('projectId', z.uuid())}/transfer/export`
            )
            .query(projectTransferExportQuerySchema)
    )
    .output(projectTransferExportBundleSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

export const projectTransferPreviewImportContract = reportOps
    .create()
    .path('/project-transfer/import/preview')
    .input((b) => b.body(projectTransferImportInputSchema))
    .output(projectTransferReportSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

export const projectTransferImportContract = reportOps
    .create()
    .path('/project-transfer/import')
    .input((b) => b.body(projectTransferImportInputSchema))
    .output(projectTransferReportSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

export const projectTransferCloneContract = reportOps
    .create()
    .path('/projects/{projectId}/transfer/clone')
    .input((b) =>
        b
            .params(
                (p) => p`/projects/${p('projectId', z.uuid())}/transfer/clone`
            )
            .body(projectTransferCloneInputSchema)
    )
    .output(projectTransferReportSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

export const projectTransferMoveServiceContract = reportOps
    .create()
    .path('/project-transfer/services/{serviceId}/move')
    .input((b) =>
        b
            .params(
                (p) =>
                    p`/project-transfer/services/${p('serviceId', z.uuid())}/move`
            )
            .body(projectTransferMoveServiceInputSchema)
    )
    .output(projectTransferReportSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

export const projectTransferMoveGroupContract = reportOps
    .create()
    .path('/project-transfer/groups/{groupId}/move')
    .input((b) =>
        b
            .params(
                (p) =>
                    p`/project-transfer/groups/${p('groupId', z.uuid())}/move`
            )
            .body(projectTransferMoveGroupInputSchema)
    )
    .output(projectTransferReportSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

export const projectTransferContract = oc
    .meta(
        openapi({
            tags: ['Project transfer'],
        })
    )
    .router({
        exportProject: projectTransferExportContract,
        previewImport: projectTransferPreviewImportContract,
        importProject: projectTransferImportContract,
        cloneProject: projectTransferCloneContract,
        moveService: projectTransferMoveServiceContract,
        moveGroup: projectTransferMoveGroupContract,
    })

export type ProjectTransferContract = typeof projectTransferContract
