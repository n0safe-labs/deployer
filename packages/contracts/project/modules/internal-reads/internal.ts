import { oc } from '@orpc/contract'
import { openapi } from '@orpc/openapi'
import z from 'zod/v4'

import {
    environmentKindSchema,
    environmentTriggerSchema,
    envNameSchema,
    serviceProviderTypeSchema,
    serviceRunnerTypeSchema,
    serviceTypeSchema,
    sslProviderSchema,
    variableResolutionStatusSchema,
    verificationStatusSchema,
} from '@deployer/contracts-common'
import {
    serviceConfigFileSchema,
    servicePortMappingSchema,
    serviceProcessSchema,
    serviceSidecarSchema,
} from '@deployer/contracts-entities'
import { standard, standardDomainErrorContracts } from '@deployer/orpc-utils'

/**
 * Peer-only project reads over project-owned rows.
 *
 * Project owns services, projects, environments, groups, domains and templates.
 * Every peer call carries a signed system actor scoped to audience `project`;
 * answers carry only the fields the peer needs, never unrelated secrets.
 */

const MAX_LIMIT = 500

const jsonObjectSchema = z.record(z.string(), z.unknown())
const nullableJsonObjectSchema = jsonObjectSchema.nullable()
const uuidListSchema = z.array(z.uuid()).max(MAX_LIMIT)

const organizationIdSchema = z.string().min(1).max(300)

const resourceLimitsSchema = z
    .object({
        memory: z.string().nullable().optional(),
        cpu: z.string().nullable().optional(),
        storage: z.string().nullable().optional(),
        reservations: z
            .object({
                memory: z.string().nullable().optional(),
                cpu: z.string().nullable().optional(),
            })
            .optional(),
    })
    .nullable()

const restartPolicySchema = z
    .object({
        condition: z.enum(['none', 'on-failure', 'any']).optional(),
        maxAttempts: z.number().int().optional(),
        delaySeconds: z.number().int().optional(),
    })
    .nullable()

const deploymentRetentionSchema = z
    .object({
        maxSuccessfulDeployments: z.number().int().optional(),
        maxImages: z.number().int().optional(),
        keepArtifacts: z.boolean().optional(),
        autoCleanup: z.boolean().optional(),
        cleanupSchedule: z.string().optional(),
    })
    .nullable()

const environmentVariableScopesSchema = z
    .record(z.string(), z.enum(['build', 'runtime', 'both']))
    .nullable()

// ── 1. serviceRefs ──────────────────────────────────────────────────────────

export const projectInternalReadsServiceRefsInputSchema = z.object({
    ids: uuidListSchema.optional(),
    projectId: z.uuid().optional(),
    providerId: z.string().min(1).max(200).optional(),
    sourceUrl: z.string().min(1).max(2000).optional(),
    activeOnly: z.boolean().optional(),
    limit: z.number().int().min(1).max(MAX_LIMIT).optional(),
})

export type ProjectInternalReadsServiceRefsInput = z.infer<
    typeof projectInternalReadsServiceRefsInputSchema
>

export const projectInternalReadsServiceRefSchema = z.object({
    id: z.uuid(),
    projectId: z.uuid(),
    organizationId: z.string(),
    name: z.string(),
    type: serviceTypeSchema,
    isActive: z.boolean(),
    groupId: z.uuid().nullable(),
    port: z.number().int().nullable(),
    providerId: serviceProviderTypeSchema,
    providerConfig: nullableJsonObjectSchema,
    builderId: serviceRunnerTypeSchema,
    builderConfig: nullableJsonObjectSchema,
    metadata: nullableJsonObjectSchema,
    customDomains: z.array(z.string()).nullable(),
    network: nullableJsonObjectSchema,
    resourceLimits: resourceLimitsSchema,
    environmentVariables: z.record(z.string(), z.string()).nullable(),
    secretEnvironmentVariables: z.array(z.string()).nullable(),
    environmentVariableScopes: environmentVariableScopesSchema,
    deploymentRetention: deploymentRetentionSchema,
    createdAt: z.coerce.date(),
    updatedAt: z.coerce.date(),
})

export type ProjectInternalReadsServiceRef = z.infer<
    typeof projectInternalReadsServiceRefSchema
>

export const projectInternalReadsServiceRefsOutputSchema = z.object({
    services: z.array(projectInternalReadsServiceRefSchema),
})

export type ProjectInternalReadsServiceRefsOutput = z.infer<
    typeof projectInternalReadsServiceRefsOutputSchema
>

// ── 2. projectRefs ──────────────────────────────────────────────────────────

export const projectInternalReadsProjectRefsInputSchema = z.object({
    ids: uuidListSchema.optional(),
    name: z.string().min(1).max(500).optional(),
    ownerId: organizationIdSchema.optional(),
    limit: z.number().int().min(1).max(MAX_LIMIT).optional(),
})

export type ProjectInternalReadsProjectRefsInput = z.infer<
    typeof projectInternalReadsProjectRefsInputSchema
>

export const projectInternalReadsProjectRefSchema = z.object({
    id: z.uuid(),
    name: z.string(),
    organizationId: z.string(),
    ownerId: z.string(),
    settings: nullableJsonObjectSchema,
    planId: z.string(),
    baseDomain: z.string().nullable(),
    createdAt: z.coerce.date(),
    updatedAt: z.coerce.date(),
})

export type ProjectInternalReadsProjectRef = z.infer<
    typeof projectInternalReadsProjectRefSchema
>

export const projectInternalReadsProjectRefsOutputSchema = z.object({
    projects: z.array(projectInternalReadsProjectRefSchema),
})

export type ProjectInternalReadsProjectRefsOutput = z.infer<
    typeof projectInternalReadsProjectRefsOutputSchema
>

// ── environmentRefs ─────────────────────────────────────────────────────────

export const projectInternalReadsEnvironmentRefsInputSchema = z.object({
    ids: uuidListSchema.optional(),
    projectId: z.uuid().optional(),
    limit: z.number().int().min(1).max(MAX_LIMIT).optional(),
})

export type ProjectInternalReadsEnvironmentRefsInput = z.infer<
    typeof projectInternalReadsEnvironmentRefsInputSchema
>

export const projectInternalReadsEnvironmentRefSchema = z.object({
    id: z.uuid(),
    projectId: z.uuid(),
    name: z.string(),
    slug: z.string(),
    type: envNameSchema,
    kind: environmentKindSchema,
    isActive: z.boolean(),
    trigger: environmentTriggerSchema.nullable(),
    deploymentConfig: nullableJsonObjectSchema,
    rules: nullableJsonObjectSchema,
    metadata: nullableJsonObjectSchema,
    createdAt: z.coerce.date(),
})

export type ProjectInternalReadsEnvironmentRef = z.infer<
    typeof projectInternalReadsEnvironmentRefSchema
>

export const projectInternalReadsEnvironmentRefsOutputSchema = z.object({
    environments: z.array(projectInternalReadsEnvironmentRefSchema),
})

export type ProjectInternalReadsEnvironmentRefsOutput = z.infer<
    typeof projectInternalReadsEnvironmentRefsOutputSchema
>

// ── serviceCatalog ──────────────────────────────────────────────────────────

export const projectInternalReadsServiceCatalogInputSchema = z.object({
    ids: uuidListSchema.optional(),
    limit: z.number().int().min(1).max(2000).optional(),
})

export type ProjectInternalReadsServiceCatalogInput = z.infer<
    typeof projectInternalReadsServiceCatalogInputSchema
>

export const projectInternalReadsServiceCatalogServiceSchema = z.object({
    id: z.uuid(),
    name: z.string(),
    projectId: z.uuid(),
})

export type ProjectInternalReadsServiceCatalogService = z.infer<
    typeof projectInternalReadsServiceCatalogServiceSchema
>

export const projectInternalReadsServiceCatalogOutputSchema = z.object({
    services: z.array(projectInternalReadsServiceCatalogServiceSchema),
})

export type ProjectInternalReadsServiceCatalogOutput = z.infer<
    typeof projectInternalReadsServiceCatalogOutputSchema
>

// ── secretReferenceFacts ────────────────────────────────────────────────────

export const projectInternalReadsSecretReferenceFactsInputSchema = z.object({
    limit: z.number().int().min(1).max(10000).optional(),
})

export type ProjectInternalReadsSecretReferenceFactsInput = z.infer<
    typeof projectInternalReadsSecretReferenceFactsInputSchema
>

export const projectInternalReadsSecretReferenceFactsServiceSchema = z.object({
    id: z.uuid(),
    name: z.string(),
    environmentVariables: z.record(z.string(), z.string()).nullable(),
})

export type ProjectInternalReadsSecretReferenceFactsService = z.infer<
    typeof projectInternalReadsSecretReferenceFactsServiceSchema
>

export const projectInternalReadsSecretReferenceFactsVariableSchema = z.object({
    id: z.uuid(),
    serviceId: z.uuid().nullable(),
    key: z.string(),
    value: z.string(),
    previewValue: z.string().nullable(),
})

export type ProjectInternalReadsSecretReferenceFactsVariable = z.infer<
    typeof projectInternalReadsSecretReferenceFactsVariableSchema
>

export const projectInternalReadsSecretReferenceFactsOutputSchema = z.object({
    services: z.array(projectInternalReadsSecretReferenceFactsServiceSchema),
    variables: z.array(projectInternalReadsSecretReferenceFactsVariableSchema),
})

export type ProjectInternalReadsSecretReferenceFactsOutput = z.infer<
    typeof projectInternalReadsSecretReferenceFactsOutputSchema
>

// ── serviceDeployHook ───────────────────────────────────────────────────────

export const projectInternalReadsServiceDeployHookInputSchema = z.object({
    serviceId: z.uuid(),
})

export type ProjectInternalReadsServiceDeployHookInput = z.infer<
    typeof projectInternalReadsServiceDeployHookInputSchema
>

export const projectInternalReadsServiceDeployHookSchema = z.object({
    id: z.uuid(),
    projectId: z.uuid(),
    isActive: z.boolean(),
    deployHookTokenHash: z.string().nullable(),
})

export type ProjectInternalReadsServiceDeployHook = z.infer<
    typeof projectInternalReadsServiceDeployHookSchema
>

export const projectInternalReadsServiceDeployHookOutputSchema = z.object({
    hook: projectInternalReadsServiceDeployHookSchema.nullable(),
})

export type ProjectInternalReadsServiceDeployHookOutput = z.infer<
    typeof projectInternalReadsServiceDeployHookOutputSchema
>

// ── projectMembers ──────────────────────────────────────────────────────────

export const projectInternalReadsProjectMembersInputSchema = z.object({
    projectId: z.uuid(),
})

export type ProjectInternalReadsProjectMembersInput = z.infer<
    typeof projectInternalReadsProjectMembersInputSchema
>

export const projectInternalReadsProjectMemberSchema = z.object({
    userId: z.string(),
    role: z.string(),
})

export type ProjectInternalReadsProjectMember = z.infer<
    typeof projectInternalReadsProjectMemberSchema
>

export const projectInternalReadsProjectMembersSchema = z.object({
    ownerId: z.string().nullable(),
    collaborators: z.array(projectInternalReadsProjectMemberSchema),
})

export type ProjectInternalReadsProjectMembers = z.infer<
    typeof projectInternalReadsProjectMembersSchema
>

export const projectInternalReadsProjectMembersOutputSchema = z.object({
    members: projectInternalReadsProjectMembersSchema.nullable(),
})

export type ProjectInternalReadsProjectMembersOutput = z.infer<
    typeof projectInternalReadsProjectMembersOutputSchema
>

// ── encryptedColumnKeyCounts ────────────────────────────────────────────────

export const projectInternalReadsEncryptedColumnKeyCountsOutputSchema =
    z.object({
        columns: z.array(
            z.object({
                table: z.string(),
                column: z.string(),
                byKey: z.record(z.string(), z.number()),
            })
        ),
        totals: z.record(z.string(), z.number()),
    })

export type ProjectInternalReadsEncryptedColumnKeyCountsOutput = z.infer<
    typeof projectInternalReadsEncryptedColumnKeyCountsOutputSchema
>

// ── 3. runtimeDeploymentSeed ────────────────────────────────────────────────

export const projectInternalReadsRuntimeDeploymentSeedInputSchema = z.object({
    serviceId: z.uuid(),
    organizationId: organizationIdSchema.optional(),
})

export type ProjectInternalReadsRuntimeDeploymentSeedInput = z.infer<
    typeof projectInternalReadsRuntimeDeploymentSeedInputSchema
>

/**
 * The service columns runtime reads in `getRuntimeConfigurationSeed`'s
 * `baseSelection`, plus the joined project/group labels. The project row and
 * group lineage travel beside it so runtime can rebuild the seed without
 * reading project tables.
 */
export const projectInternalReadsRuntimeDeploymentSeedServiceSchema = z.object(
    {
        projectId: z.uuid(),
        projectName: z.string(),
        groupName: z.string().nullable(),
        groupId: z.uuid().nullable(),
        projectSettings: nullableJsonObjectSchema,
        name: z.string(),
        providerId: serviceProviderTypeSchema,
        providerConfig: nullableJsonObjectSchema,
        builderId: serviceRunnerTypeSchema,
        builderConfig: nullableJsonObjectSchema,
        port: z.number().int().nullable(),
        healthCheckPath: z.string().nullable(),
        healthCheckInterval: z.number().int().nullable(),
        healthCheckTimeout: z.number().int().nullable(),
        healthCheckRetries: z.number().int().nullable(),
        healthCheckMethod: z.string().nullable(),
        healthCheckScheme: z.string().nullable(),
        healthCheckHost: z.string().nullable(),
        healthCheckPort: z.number().int().nullable(),
        healthCheckStartPeriod: z.number().int().nullable(),
        healthCheckExpectedStatus: z.number().int().nullable(),
        healthCheckExpectedText: z.string().nullable(),
        healthCheckCommand: z.string().nullable(),
        customDomains: z.array(z.string()).nullable(),
        environmentVariables: z.record(z.string(), z.string()).nullable(),
        secretEnvironmentVariables: z.array(z.string()).nullable(),
        environmentVariableScopes: environmentVariableScopesSchema,
        resourceLimits: resourceLimitsSchema,
        replicas: z.number().int(),
        restartPolicy: restartPolicySchema,
        processes: z.array(serviceProcessSchema).nullable(),
        portMappings: z.array(servicePortMappingSchema).nullable(),
        sidecars: z.array(serviceSidecarSchema).nullable(),
        configFiles: z.array(serviceConfigFileSchema).nullable(),
        metadata: nullableJsonObjectSchema,
    }
)

export type ProjectInternalReadsRuntimeDeploymentSeedService = z.infer<
    typeof projectInternalReadsRuntimeDeploymentSeedServiceSchema
>

export const projectInternalReadsRuntimeDeploymentSeedProjectSchema = z.object(
    {
        id: z.uuid(),
        name: z.string(),
        settings: nullableJsonObjectSchema,
        planId: z.string(),
    }
)

export type ProjectInternalReadsRuntimeDeploymentSeedProject = z.infer<
    typeof projectInternalReadsRuntimeDeploymentSeedProjectSchema
>

export const projectInternalReadsRuntimeDeploymentSeedGroupSchema = z.object({
    id: z.uuid(),
    name: z.string(),
    parentId: z.uuid().nullable(),
})

export type ProjectInternalReadsRuntimeDeploymentSeedGroup = z.infer<
    typeof projectInternalReadsRuntimeDeploymentSeedGroupSchema
>

export const projectInternalReadsRuntimeDeploymentSeedGroupSettingSchema =
    z.object({
        groupId: z.uuid(),
        key: z.string(),
        value: z.unknown(),
        enforced: z.boolean(),
        envKind: z.string().nullable(),
    })

export type ProjectInternalReadsRuntimeDeploymentSeedGroupSetting = z.infer<
    typeof projectInternalReadsRuntimeDeploymentSeedGroupSettingSchema
>

export const projectInternalReadsRuntimeDeploymentSeedServiceSettingSchema =
    z.object({
        key: z.string(),
        value: z.unknown(),
        envKind: z.string().nullable(),
    })

export type ProjectInternalReadsRuntimeDeploymentSeedServiceSetting = z.infer<
    typeof projectInternalReadsRuntimeDeploymentSeedServiceSettingSchema
>

export const projectInternalReadsRuntimeDeploymentSeedPatchSchema = z.object({
    path: z.string(),
    content: z.string(),
})

export type ProjectInternalReadsRuntimeDeploymentSeedPatch = z.infer<
    typeof projectInternalReadsRuntimeDeploymentSeedPatchSchema
>

export const projectInternalReadsRuntimeDeploymentSeedSchema = z.object({
    service: projectInternalReadsRuntimeDeploymentSeedServiceSchema,
    project: projectInternalReadsRuntimeDeploymentSeedProjectSchema.nullable(),
    groupLineage: z.array(projectInternalReadsRuntimeDeploymentSeedGroupSchema),
    groupSettings: z.array(
        projectInternalReadsRuntimeDeploymentSeedGroupSettingSchema
    ),
    serviceSettings: z.array(
        projectInternalReadsRuntimeDeploymentSeedServiceSettingSchema
    ),
    patches: z.array(projectInternalReadsRuntimeDeploymentSeedPatchSchema),
})

export type ProjectInternalReadsRuntimeDeploymentSeed = z.infer<
    typeof projectInternalReadsRuntimeDeploymentSeedSchema
>

export const projectInternalReadsRuntimeDeploymentSeedOutputSchema = z.object(
    {
        seed: projectInternalReadsRuntimeDeploymentSeedSchema.nullable(),
    }
)

export type ProjectInternalReadsRuntimeDeploymentSeedOutput = z.infer<
    typeof projectInternalReadsRuntimeDeploymentSeedOutputSchema
>

// ── 4. runtimeEnvironmentContext ────────────────────────────────────────────

export const projectInternalReadsRuntimeEnvironmentContextInputSchema =
    z.object({
        serviceId: z.uuid(),
        reference: z.string().min(1).max(500),
        envKind: z.string().min(1).max(100).nullable().optional(),
        organizationId: organizationIdSchema.optional(),
    })

export type ProjectInternalReadsRuntimeEnvironmentContextInput = z.infer<
    typeof projectInternalReadsRuntimeEnvironmentContextInputSchema
>

export const projectInternalReadsRuntimeEnvironmentSchema = z.object({
    id: z.uuid(),
    projectId: z.uuid(),
    name: z.string(),
    slug: z.string(),
    type: envNameSchema,
    kind: environmentKindSchema,
    isActive: z.boolean(),
    trigger: environmentTriggerSchema.nullable(),
    deploymentConfig: nullableJsonObjectSchema,
    rules: nullableJsonObjectSchema,
    metadata: nullableJsonObjectSchema,
})

export type ProjectInternalReadsRuntimeEnvironment = z.infer<
    typeof projectInternalReadsRuntimeEnvironmentSchema
>

export const projectInternalReadsRuntimeServiceEnvironmentSchema = z.object({
    isEnabled: z.boolean(),
    overrides: nullableJsonObjectSchema,
})

export type ProjectInternalReadsRuntimeServiceEnvironment = z.infer<
    typeof projectInternalReadsRuntimeServiceEnvironmentSchema
>

export const projectInternalReadsRuntimeEnvironmentContextOutputSchema =
    z.object({
        environment:
            projectInternalReadsRuntimeEnvironmentSchema.nullable(),
        serviceEnvironment:
            projectInternalReadsRuntimeServiceEnvironmentSchema.nullable(),
        placementNames: z.array(z.string()),
    })

export type ProjectInternalReadsRuntimeEnvironmentContextOutput = z.infer<
    typeof projectInternalReadsRuntimeEnvironmentContextOutputSchema
>

// ── 5. runtimeEnvironmentTriggers ───────────────────────────────────────────

export const projectInternalReadsRuntimeEnvironmentTriggersInputSchema =
    z.object({
        serviceId: z.uuid(),
    })

export type ProjectInternalReadsRuntimeEnvironmentTriggersInput = z.infer<
    typeof projectInternalReadsRuntimeEnvironmentTriggersInputSchema
>

export const projectInternalReadsRuntimeEnvironmentTriggerSchema = z.object({
    id: z.uuid(),
    name: z.string(),
    kind: environmentKindSchema,
    trigger: environmentTriggerSchema,
})

export type ProjectInternalReadsRuntimeEnvironmentTrigger = z.infer<
    typeof projectInternalReadsRuntimeEnvironmentTriggerSchema
>

export const projectInternalReadsRuntimeEnvironmentTriggersOutputSchema =
    z.object({
        environments: z.array(
            projectInternalReadsRuntimeEnvironmentTriggerSchema
        ),
    })

export type ProjectInternalReadsRuntimeEnvironmentTriggersOutput = z.infer<
    typeof projectInternalReadsRuntimeEnvironmentTriggersOutputSchema
>

// ── 6. runtimeEnvironmentVariables ──────────────────────────────────────────

export const projectInternalReadsRuntimeEnvironmentVariablesInputSchema =
    z.object({
        environmentId: z.uuid(),
        serviceId: z.uuid().optional(),
        organizationId: organizationIdSchema.optional(),
    })

export type ProjectInternalReadsRuntimeEnvironmentVariablesInput = z.infer<
    typeof projectInternalReadsRuntimeEnvironmentVariablesInputSchema
>

export const projectInternalReadsRuntimeEnvironmentVariableRowSchema =
    z.object({
        key: z.string(),
        value: z.string(),
        serviceId: z.uuid().nullable(),
        isDynamic: z.boolean(),
        template: z.string().nullable(),
        resolutionStatus: variableResolutionStatusSchema.nullable(),
        resolvedValue: z.string().nullable(),
        resolutionError: z.string().nullable(),
    })

export type ProjectInternalReadsRuntimeEnvironmentVariableRow = z.infer<
    typeof projectInternalReadsRuntimeEnvironmentVariableRowSchema
>

export const projectInternalReadsRuntimeEnvironmentVariablesOutputSchema =
    z.object({
        rows: z.array(
            projectInternalReadsRuntimeEnvironmentVariableRowSchema
        ),
    })

export type ProjectInternalReadsRuntimeEnvironmentVariablesOutput = z.infer<
    typeof projectInternalReadsRuntimeEnvironmentVariablesOutputSchema
>

// ── 7. runtimeServiceDependencies ───────────────────────────────────────────

export const projectInternalReadsRuntimeServiceDependenciesInputSchema =
    z.object({
        serviceId: z.uuid(),
    })

export type ProjectInternalReadsRuntimeServiceDependenciesInput = z.infer<
    typeof projectInternalReadsRuntimeServiceDependenciesInputSchema
>

export const projectInternalReadsRuntimeServiceDependencySchema = z.object({
    dependsOnServiceId: z.uuid(),
    dependsOnServiceName: z.string(),
    dependsOnPort: z.number().int().nullable(),
    isRequired: z.boolean(),
    dependsOnProjectId: z.uuid(),
    targetConfig: jsonObjectSchema,
})

export type ProjectInternalReadsRuntimeServiceDependency = z.infer<
    typeof projectInternalReadsRuntimeServiceDependencySchema
>

export const projectInternalReadsRuntimeServiceDependenciesOutputSchema =
    z.object({
        dependencies: z.array(
            projectInternalReadsRuntimeServiceDependencySchema
        ),
    })

export type ProjectInternalReadsRuntimeServiceDependenciesOutput = z.infer<
    typeof projectInternalReadsRuntimeServiceDependenciesOutputSchema
>

// ── 8. projectServices ──────────────────────────────────────────────────────

export const projectInternalReadsProjectServicesInputSchema = z.object({
    projectId: z.uuid(),
})

export type ProjectInternalReadsProjectServicesInput = z.infer<
    typeof projectInternalReadsProjectServicesInputSchema
>

export const projectInternalReadsProjectServiceSchema = z.object({
    id: z.uuid(),
    name: z.string(),
    port: z.number().int().nullable(),
})

export type ProjectInternalReadsProjectService = z.infer<
    typeof projectInternalReadsProjectServiceSchema
>

export const projectInternalReadsProjectServicesOutputSchema = z.object({
    services: z.array(projectInternalReadsProjectServiceSchema),
})

export type ProjectInternalReadsProjectServicesOutput = z.infer<
    typeof projectInternalReadsProjectServicesOutputSchema
>

// ── 9. serviceComposeReview ─────────────────────────────────────────────────

export const projectInternalReadsServiceComposeReviewInputSchema = z.object({
    serviceId: z.uuid(),
})

export type ProjectInternalReadsServiceComposeReviewInput = z.infer<
    typeof projectInternalReadsServiceComposeReviewInputSchema
>

export const projectInternalReadsServiceComposeReviewSchema = z.object({
    fingerprint: z.string().nullable(),
    reviewedFingerprint: z.string().nullable(),
    serviceConfigHash: z.string().nullable(),
    pendingFingerprint: z.string().nullable(),
})

export type ProjectInternalReadsServiceComposeReview = z.infer<
    typeof projectInternalReadsServiceComposeReviewSchema
>

export const projectInternalReadsServiceComposeReviewOutputSchema = z.object({
    review: projectInternalReadsServiceComposeReviewSchema.nullable(),
})

export type ProjectInternalReadsServiceComposeReviewOutput = z.infer<
    typeof projectInternalReadsServiceComposeReviewOutputSchema
>

// ── 10. serviceEnvironmentApproval ──────────────────────────────────────────

export const projectInternalReadsServiceEnvironmentApprovalInputSchema =
    z.object({
        environmentId: z.uuid(),
    })

export type ProjectInternalReadsServiceEnvironmentApprovalInput = z.infer<
    typeof projectInternalReadsServiceEnvironmentApprovalInputSchema
>

export const projectInternalReadsServiceEnvironmentApprovalOutputSchema =
    z.object({
        requireApproval: z.boolean().nullable(),
    })

export type ProjectInternalReadsServiceEnvironmentApprovalOutput = z.infer<
    typeof projectInternalReadsServiceEnvironmentApprovalOutputSchema
>

// ── 11. projectAccess ───────────────────────────────────────────────────────

export const projectInternalReadsProjectAccessInputSchema = z.object({
    projectId: z.uuid(),
    actorId: organizationIdSchema,
})

export type ProjectInternalReadsProjectAccessInput = z.infer<
    typeof projectInternalReadsProjectAccessInputSchema
>

export const projectInternalReadsProjectAccessSchema = z.object({
    ownerId: z.string().nullable(),
    collaboratorRole: z.string().nullable(),
})

export type ProjectInternalReadsProjectAccess = z.infer<
    typeof projectInternalReadsProjectAccessSchema
>

export const projectInternalReadsProjectAccessOutputSchema = z.object({
    access: projectInternalReadsProjectAccessSchema.nullable(),
})

export type ProjectInternalReadsProjectAccessOutput = z.infer<
    typeof projectInternalReadsProjectAccessOutputSchema
>

// ── 12. environmentProjectId ────────────────────────────────────────────────

export const projectInternalReadsEnvironmentProjectIdInputSchema = z.object({
    environmentId: z.uuid(),
})

export type ProjectInternalReadsEnvironmentProjectIdInput = z.infer<
    typeof projectInternalReadsEnvironmentProjectIdInputSchema
>

export const projectInternalReadsEnvironmentProjectIdOutputSchema = z.object({
    projectId: z.uuid().nullable(),
})

export type ProjectInternalReadsEnvironmentProjectIdOutput = z.infer<
    typeof projectInternalReadsEnvironmentProjectIdOutputSchema
>

// ── 13. userOwnedResources ──────────────────────────────────────────────────

export const projectInternalReadsUserOwnedResourcesInputSchema = z.object({
    userId: organizationIdSchema,
})

export type ProjectInternalReadsUserOwnedResourcesInput = z.infer<
    typeof projectInternalReadsUserOwnedResourcesInputSchema
>

export const projectInternalReadsUserOwnedResourcesOutputSchema = z.object({
    counts: z.object({
        projects: z.number().int().nonnegative(),
        groups: z.number().int().nonnegative(),
        environmentTemplates: z.number().int().nonnegative(),
        environments: z.number().int().nonnegative(),
        environmentVariables: z.number().int().nonnegative(),
        variableTemplates: z.number().int().nonnegative(),
        total: z.number().int().nonnegative(),
    }),
})

export type ProjectInternalReadsUserOwnedResourcesOutput = z.infer<
    typeof projectInternalReadsUserOwnedResourcesOutputSchema
>

// ── 14. userExportMemberships ───────────────────────────────────────────────

export const projectInternalReadsUserExportMembershipsInputSchema = z.object({
    userId: organizationIdSchema,
})

export type ProjectInternalReadsUserExportMembershipsInput = z.infer<
    typeof projectInternalReadsUserExportMembershipsInputSchema
>

export const projectInternalReadsUserProjectMembershipSchema = z.object({
    projectId: z.uuid(),
    role: z.string(),
    invitedAt: z.coerce.date(),
    acceptedAt: z.coerce.date().nullable(),
    projectName: z.string().nullable(),
})

export type ProjectInternalReadsUserProjectMembership = z.infer<
    typeof projectInternalReadsUserProjectMembershipSchema
>

export const projectInternalReadsUserGroupMembershipSchema = z.object({
    groupId: z.uuid(),
    role: z.string(),
    createdAt: z.coerce.date(),
    groupName: z.string().nullable(),
})

export type ProjectInternalReadsUserGroupMembership = z.infer<
    typeof projectInternalReadsUserGroupMembershipSchema
>

export const projectInternalReadsUserExportMembershipsOutputSchema = z.object({
    projectMemberships: z.array(
        projectInternalReadsUserProjectMembershipSchema
    ),
    groupMemberships: z.array(projectInternalReadsUserGroupMembershipSchema),
})

export type ProjectInternalReadsUserExportMembershipsOutput = z.infer<
    typeof projectInternalReadsUserExportMembershipsOutputSchema
>

// ── 15. serviceHealthRefs ───────────────────────────────────────────────────

export const projectInternalReadsServiceHealthRefsInputSchema = z.object({
    limit: z.number().int().min(1).max(MAX_LIMIT).optional(),
})

export type ProjectInternalReadsServiceHealthRefsInput = z.infer<
    typeof projectInternalReadsServiceHealthRefsInputSchema
>

export const projectInternalReadsServiceHealthRefSchema = z.object({
    id: z.uuid(),
    projectId: z.uuid(),
    name: z.string(),
    port: z.number().int().nullable(),
    healthCheckPath: z.string().nullable(),
    healthCheckInterval: z.number().int().nullable(),
    healthCheckTimeout: z.number().int().nullable(),
    healthCheckRetries: z.number().int().nullable(),
    healthCheckMethod: z.string().nullable(),
    healthCheckScheme: z.string().nullable(),
    healthCheckHost: z.string().nullable(),
    healthCheckPort: z.number().int().nullable(),
    healthCheckStartPeriod: z.number().int().nullable(),
    healthCheckExpectedStatus: z.number().int().nullable(),
    healthCheckExpectedText: z.string().nullable(),
    healthCheckCommand: z.string().nullable(),
})

export type ProjectInternalReadsServiceHealthRef = z.infer<
    typeof projectInternalReadsServiceHealthRefSchema
>

export const projectInternalReadsServiceHealthRefsOutputSchema = z.object({
    services: z.array(projectInternalReadsServiceHealthRefSchema),
})

export type ProjectInternalReadsServiceHealthRefsOutput = z.infer<
    typeof projectInternalReadsServiceHealthRefsOutputSchema
>

// ── 16. fleetRoutingPolicies ────────────────────────────────────────────────

export const projectInternalReadsFleetRoutingPoliciesInputSchema = z.object({
    serviceIds: uuidListSchema,
    envKind: z.string().min(1).max(100).nullable().optional(),
    keys: z.array(z.string().min(1).max(200)).max(50),
})

export type ProjectInternalReadsFleetRoutingPoliciesInput = z.infer<
    typeof projectInternalReadsFleetRoutingPoliciesInputSchema
>

export const projectInternalReadsFleetRoutingPolicyServiceSchema = z.object({
    id: z.uuid(),
    groupId: z.uuid().nullable(),
})

export type ProjectInternalReadsFleetRoutingPolicyService = z.infer<
    typeof projectInternalReadsFleetRoutingPolicyServiceSchema
>

export const projectInternalReadsFleetRoutingPolicyGroupSchema = z.object({
    id: z.uuid(),
    parentId: z.uuid().nullable(),
})

export type ProjectInternalReadsFleetRoutingPolicyGroup = z.infer<
    typeof projectInternalReadsFleetRoutingPolicyGroupSchema
>

export const projectInternalReadsFleetRoutingPolicySettingSchema = z.object({
    groupId: z.uuid(),
    key: z.string(),
    value: z.unknown(),
    enforced: z.boolean(),
    envKind: z.string().nullable(),
})

export type ProjectInternalReadsFleetRoutingPolicySetting = z.infer<
    typeof projectInternalReadsFleetRoutingPolicySettingSchema
>

export const projectInternalReadsFleetRoutingPoliciesOutputSchema = z.object({
    services: z.array(projectInternalReadsFleetRoutingPolicyServiceSchema),
    groups: z.array(projectInternalReadsFleetRoutingPolicyGroupSchema),
    groupSettings: z.array(
        projectInternalReadsFleetRoutingPolicySettingSchema
    ),
})

export type ProjectInternalReadsFleetRoutingPoliciesOutput = z.infer<
    typeof projectInternalReadsFleetRoutingPoliciesOutputSchema
>

// ── 17. previewGraph ────────────────────────────────────────────────────────

export const projectInternalReadsPreviewGraphInputSchema = z.object({
    serviceId: z.uuid(),
})

export type ProjectInternalReadsPreviewGraphInput = z.infer<
    typeof projectInternalReadsPreviewGraphInputSchema
>

export const projectInternalReadsPreviewGraphDependencySchema = z.object({
    serviceId: z.uuid(),
    dependsOnServiceId: z.uuid(),
    isRequired: z.boolean(),
    dependsOnProjectId: z.uuid(),
    targetConfig: jsonObjectSchema,
})

export type ProjectInternalReadsPreviewGraphDependency = z.infer<
    typeof projectInternalReadsPreviewGraphDependencySchema
>

export const projectInternalReadsPreviewGraphSchema = z.object({
    projectId: z.uuid().nullable(),
    serviceIds: z.array(z.uuid()),
    dependencies: z.array(projectInternalReadsPreviewGraphDependencySchema),
})

export type ProjectInternalReadsPreviewGraph = z.infer<
    typeof projectInternalReadsPreviewGraphSchema
>

export const projectInternalReadsPreviewGraphOutputSchema = z.object({
    graph: projectInternalReadsPreviewGraphSchema.nullable(),
})

export type ProjectInternalReadsPreviewGraphOutput = z.infer<
    typeof projectInternalReadsPreviewGraphOutputSchema
>

// ── 18. verifiedDomains ─────────────────────────────────────────────────────

export const projectInternalReadsVerifiedDomainsInputSchema = z.object({})

export type ProjectInternalReadsVerifiedDomainsInput = z.infer<
    typeof projectInternalReadsVerifiedDomainsInputSchema
>

export const projectInternalReadsVerifiedDomainSchema = z.object({
    id: z.uuid(),
    projectId: z.uuid(),
    domain: z.string(),
    verificationStatus: verificationStatusSchema,
    createdAt: z.coerce.date(),
    updatedAt: z.coerce.date().optional(),
})

export type ProjectInternalReadsVerifiedDomain = z.infer<
    typeof projectInternalReadsVerifiedDomainSchema
>

export const projectInternalReadsVerifiedDomainsOutputSchema = z.object({
    domains: z.array(projectInternalReadsVerifiedDomainSchema),
})

export type ProjectInternalReadsVerifiedDomainsOutput = z.infer<
    typeof projectInternalReadsVerifiedDomainsOutputSchema
>

// ── 19. verifiedDomainMappings ──────────────────────────────────────────────

export const projectInternalReadsVerifiedDomainMappingsInputSchema =
    z.object({})

export type ProjectInternalReadsVerifiedDomainMappingsInput = z.infer<
    typeof projectInternalReadsVerifiedDomainMappingsInputSchema
>

export const projectInternalReadsVerifiedDomainMappingSchema = z.object({
    id: z.uuid(),
    projectDomainId: z.uuid(),
    domain: z.string(),
    serviceId: z.uuid(),
    subdomain: z.string().nullable(),
    basePath: z.string().nullable(),
    isPrimary: z.boolean(),
    sslEnabled: z.boolean(),
    sslProvider: sslProviderSchema,
    createdAt: z.coerce.date(),
    host: z.string(),
    normalizedBasePath: z.string().nullable(),
    serviceVisibility: z.enum(['public', 'private']),
    servicePort: z.number().int().nullable(),
})

export type ProjectInternalReadsVerifiedDomainMapping = z.infer<
    typeof projectInternalReadsVerifiedDomainMappingSchema
>

export const projectInternalReadsVerifiedDomainMappingsOutputSchema =
    z.object({
        mappings: z.array(
            projectInternalReadsVerifiedDomainMappingSchema
        ),
    })

export type ProjectInternalReadsVerifiedDomainMappingsOutput = z.infer<
    typeof projectInternalReadsVerifiedDomainMappingsOutputSchema
>

// ── 20. serviceDomainUrls ───────────────────────────────────────────────────

export const projectInternalReadsServiceDomainUrlsInputSchema = z.object({
    serviceId: z.uuid(),
})

export type ProjectInternalReadsServiceDomainUrlsInput = z.infer<
    typeof projectInternalReadsServiceDomainUrlsInputSchema
>

export const projectInternalReadsServiceDomainUrlSchema = z.object({
    id: z.uuid(),
    subdomain: z.string().nullable(),
    basePath: z.string().nullable(),
    isPrimary: z.boolean(),
    sslEnabled: z.boolean(),
    sslProvider: sslProviderSchema,
    domain: z.string(),
})

export type ProjectInternalReadsServiceDomainUrl = z.infer<
    typeof projectInternalReadsServiceDomainUrlSchema
>

export const projectInternalReadsServiceDomainUrlsOutputSchema = z.object({
    urls: z.array(projectInternalReadsServiceDomainUrlSchema),
})

export type ProjectInternalReadsServiceDomainUrlsOutput = z.infer<
    typeof projectInternalReadsServiceDomainUrlsOutputSchema
>

const serviceRefsOps = standard.zod(
    projectInternalReadsServiceRefsOutputSchema,
    'projectInternalReadsServiceRefs'
)
const projectRefsOps = standard.zod(
    projectInternalReadsProjectRefsOutputSchema,
    'projectInternalReadsProjectRefs'
)
const runtimeDeploymentSeedOps = standard.zod(
    projectInternalReadsRuntimeDeploymentSeedOutputSchema,
    'projectInternalReadsRuntimeDeploymentSeed'
)
const runtimeEnvironmentContextOps = standard.zod(
    projectInternalReadsRuntimeEnvironmentContextOutputSchema,
    'projectInternalReadsRuntimeEnvironmentContext'
)
const runtimeEnvironmentTriggersOps = standard.zod(
    projectInternalReadsRuntimeEnvironmentTriggersOutputSchema,
    'projectInternalReadsRuntimeEnvironmentTriggers'
)
const runtimeEnvironmentVariablesOps = standard.zod(
    projectInternalReadsRuntimeEnvironmentVariablesOutputSchema,
    'projectInternalReadsRuntimeEnvironmentVariables'
)
const runtimeServiceDependenciesOps = standard.zod(
    projectInternalReadsRuntimeServiceDependenciesOutputSchema,
    'projectInternalReadsRuntimeServiceDependencies'
)
const projectServicesOps = standard.zod(
    projectInternalReadsProjectServicesOutputSchema,
    'projectInternalReadsProjectServices'
)
const serviceComposeReviewOps = standard.zod(
    projectInternalReadsServiceComposeReviewOutputSchema,
    'projectInternalReadsServiceComposeReview'
)
const serviceEnvironmentApprovalOps = standard.zod(
    projectInternalReadsServiceEnvironmentApprovalOutputSchema,
    'projectInternalReadsServiceEnvironmentApproval'
)
const projectAccessOps = standard.zod(
    projectInternalReadsProjectAccessOutputSchema,
    'projectInternalReadsProjectAccess'
)
const environmentProjectIdOps = standard.zod(
    projectInternalReadsEnvironmentProjectIdOutputSchema,
    'projectInternalReadsEnvironmentProjectId'
)
const userOwnedResourcesOps = standard.zod(
    projectInternalReadsUserOwnedResourcesOutputSchema,
    'projectInternalReadsUserOwnedResources'
)
const userExportMembershipsOps = standard.zod(
    projectInternalReadsUserExportMembershipsOutputSchema,
    'projectInternalReadsUserExportMemberships'
)
const serviceHealthRefsOps = standard.zod(
    projectInternalReadsServiceHealthRefsOutputSchema,
    'projectInternalReadsServiceHealthRefs'
)
const fleetRoutingPoliciesOps = standard.zod(
    projectInternalReadsFleetRoutingPoliciesOutputSchema,
    'projectInternalReadsFleetRoutingPolicies'
)
const previewGraphOps = standard.zod(
    projectInternalReadsPreviewGraphOutputSchema,
    'projectInternalReadsPreviewGraph'
)
const verifiedDomainsOps = standard.zod(
    projectInternalReadsVerifiedDomainsOutputSchema,
    'projectInternalReadsVerifiedDomains'
)
const verifiedDomainMappingsOps = standard.zod(
    projectInternalReadsVerifiedDomainMappingsOutputSchema,
    'projectInternalReadsVerifiedDomainMappings'
)
const serviceDomainUrlsOps = standard.zod(
    projectInternalReadsServiceDomainUrlsOutputSchema,
    'projectInternalReadsServiceDomainUrls'
)
const environmentRefsOps = standard.zod(
    projectInternalReadsEnvironmentRefsOutputSchema,
    'projectInternalReadsEnvironmentRefs'
)
const serviceCatalogOps = standard.zod(
    projectInternalReadsServiceCatalogOutputSchema,
    'projectInternalReadsServiceCatalog'
)
const secretReferenceFactsOps = standard.zod(
    projectInternalReadsSecretReferenceFactsOutputSchema,
    'projectInternalReadsSecretReferenceFacts'
)
const serviceDeployHookOps = standard.zod(
    projectInternalReadsServiceDeployHookOutputSchema,
    'projectInternalReadsServiceDeployHook'
)
const projectMembersOps = standard.zod(
    projectInternalReadsProjectMembersOutputSchema,
    'projectInternalReadsProjectMembers'
)
const encryptedColumnKeyCountsOps = standard.zod(
    projectInternalReadsEncryptedColumnKeyCountsOutputSchema,
    'projectInternalReadsEncryptedColumnKeyCounts'
)

const errors = (e: Parameters<typeof standardDomainErrorContracts>[0]) => [
    ...standardDomainErrorContracts(e),
]

export const projectInternalReadsContract = oc
    .meta(
        openapi({
            tags: ['Project internal reads'],
            prefix: '/internal/project/reads',
        })
    )
    .router({
        serviceRefs: serviceRefsOps
            .create()
            .path('/service-refs')
            .input((b) => b.body(projectInternalReadsServiceRefsInputSchema))
            .output(projectInternalReadsServiceRefsOutputSchema)
            .errors(errors)
            .build(),
        projectRefs: projectRefsOps
            .create()
            .path('/project-refs')
            .input((b) => b.body(projectInternalReadsProjectRefsInputSchema))
            .output(projectInternalReadsProjectRefsOutputSchema)
            .errors(errors)
            .build(),
        runtimeDeploymentSeed: runtimeDeploymentSeedOps
            .create()
            .path('/runtime-deployment-seed')
            .input((b) =>
                b.body(projectInternalReadsRuntimeDeploymentSeedInputSchema)
            )
            .output(projectInternalReadsRuntimeDeploymentSeedOutputSchema)
            .errors(errors)
            .build(),
        runtimeEnvironmentContext: runtimeEnvironmentContextOps
            .create()
            .path('/runtime-environment-context')
            .input((b) =>
                b.body(
                    projectInternalReadsRuntimeEnvironmentContextInputSchema
                )
            )
            .output(projectInternalReadsRuntimeEnvironmentContextOutputSchema)
            .errors(errors)
            .build(),
        runtimeEnvironmentTriggers: runtimeEnvironmentTriggersOps
            .create()
            .path('/runtime-environment-triggers')
            .input((b) =>
                b.body(
                    projectInternalReadsRuntimeEnvironmentTriggersInputSchema
                )
            )
            .output(
                projectInternalReadsRuntimeEnvironmentTriggersOutputSchema
            )
            .errors(errors)
            .build(),
        runtimeEnvironmentVariables: runtimeEnvironmentVariablesOps
            .create()
            .path('/runtime-environment-variables')
            .input((b) =>
                b.body(
                    projectInternalReadsRuntimeEnvironmentVariablesInputSchema
                )
            )
            .output(
                projectInternalReadsRuntimeEnvironmentVariablesOutputSchema
            )
            .errors(errors)
            .build(),
        runtimeServiceDependencies: runtimeServiceDependenciesOps
            .create()
            .path('/runtime-service-dependencies')
            .input((b) =>
                b.body(
                    projectInternalReadsRuntimeServiceDependenciesInputSchema
                )
            )
            .output(
                projectInternalReadsRuntimeServiceDependenciesOutputSchema
            )
            .errors(errors)
            .build(),
        projectServices: projectServicesOps
            .create()
            .path('/project-services')
            .input((b) => b.body(projectInternalReadsProjectServicesInputSchema))
            .output(projectInternalReadsProjectServicesOutputSchema)
            .errors(errors)
            .build(),
        serviceComposeReview: serviceComposeReviewOps
            .create()
            .path('/service-compose-review')
            .input((b) =>
                b.body(projectInternalReadsServiceComposeReviewInputSchema)
            )
            .output(projectInternalReadsServiceComposeReviewOutputSchema)
            .errors(errors)
            .build(),
        serviceEnvironmentApproval: serviceEnvironmentApprovalOps
            .create()
            .path('/service-environment-approval')
            .input((b) =>
                b.body(
                    projectInternalReadsServiceEnvironmentApprovalInputSchema
                )
            )
            .output(
                projectInternalReadsServiceEnvironmentApprovalOutputSchema
            )
            .errors(errors)
            .build(),
        projectAccess: projectAccessOps
            .create()
            .path('/project-access')
            .input((b) => b.body(projectInternalReadsProjectAccessInputSchema))
            .output(projectInternalReadsProjectAccessOutputSchema)
            .errors(errors)
            .build(),
        environmentProjectId: environmentProjectIdOps
            .create()
            .path('/environment-project-id')
            .input((b) =>
                b.body(projectInternalReadsEnvironmentProjectIdInputSchema)
            )
            .output(projectInternalReadsEnvironmentProjectIdOutputSchema)
            .errors(errors)
            .build(),
        userOwnedResources: userOwnedResourcesOps
            .create()
            .path('/user-owned-resources')
            .input((b) =>
                b.body(projectInternalReadsUserOwnedResourcesInputSchema)
            )
            .output(projectInternalReadsUserOwnedResourcesOutputSchema)
            .errors(errors)
            .build(),
        userExportMemberships: userExportMembershipsOps
            .create()
            .path('/user-export-memberships')
            .input((b) =>
                b.body(projectInternalReadsUserExportMembershipsInputSchema)
            )
            .output(projectInternalReadsUserExportMembershipsOutputSchema)
            .errors(errors)
            .build(),
        serviceHealthRefs: serviceHealthRefsOps
            .create()
            .path('/service-health-refs')
            .input((b) =>
                b.body(projectInternalReadsServiceHealthRefsInputSchema)
            )
            .output(projectInternalReadsServiceHealthRefsOutputSchema)
            .errors(errors)
            .build(),
        fleetRoutingPolicies: fleetRoutingPoliciesOps
            .create()
            .path('/fleet-routing-policies')
            .input((b) =>
                b.body(projectInternalReadsFleetRoutingPoliciesInputSchema)
            )
            .output(projectInternalReadsFleetRoutingPoliciesOutputSchema)
            .errors(errors)
            .build(),
        previewGraph: previewGraphOps
            .create()
            .path('/preview-graph')
            .input((b) => b.body(projectInternalReadsPreviewGraphInputSchema))
            .output(projectInternalReadsPreviewGraphOutputSchema)
            .errors(errors)
            .build(),
        verifiedDomains: verifiedDomainsOps
            .create()
            .path('/verified-domains')
            .input((b) => b.body(projectInternalReadsVerifiedDomainsInputSchema))
            .output(projectInternalReadsVerifiedDomainsOutputSchema)
            .errors(errors)
            .build(),
        verifiedDomainMappings: verifiedDomainMappingsOps
            .create()
            .path('/verified-domain-mappings')
            .input((b) =>
                b.body(projectInternalReadsVerifiedDomainMappingsInputSchema)
            )
            .output(projectInternalReadsVerifiedDomainMappingsOutputSchema)
            .errors(errors)
            .build(),
        serviceDomainUrls: serviceDomainUrlsOps
            .create()
            .path('/service-domain-urls')
            .input((b) =>
                b.body(projectInternalReadsServiceDomainUrlsInputSchema)
            )
            .output(projectInternalReadsServiceDomainUrlsOutputSchema)
            .errors(errors)
            .build(),
        environmentRefs: environmentRefsOps
            .create()
            .path('/environment-refs')
            .input((b) =>
                b.body(projectInternalReadsEnvironmentRefsInputSchema)
            )
            .output(projectInternalReadsEnvironmentRefsOutputSchema)
            .errors(errors)
            .build(),
        serviceCatalog: serviceCatalogOps
            .create()
            .path('/service-catalog')
            .input((b) =>
                b.body(projectInternalReadsServiceCatalogInputSchema)
            )
            .output(projectInternalReadsServiceCatalogOutputSchema)
            .errors(errors)
            .build(),
        secretReferenceFacts: secretReferenceFactsOps
            .create()
            .path('/secret-reference-facts')
            .input((b) =>
                b.body(projectInternalReadsSecretReferenceFactsInputSchema)
            )
            .output(projectInternalReadsSecretReferenceFactsOutputSchema)
            .errors(errors)
            .build(),
        serviceDeployHook: serviceDeployHookOps
            .create()
            .path('/service-deploy-hook')
            .input((b) =>
                b.body(projectInternalReadsServiceDeployHookInputSchema)
            )
            .output(projectInternalReadsServiceDeployHookOutputSchema)
            .errors(errors)
            .build(),
        projectMembers: projectMembersOps
            .create()
            .path('/project-members')
            .input((b) =>
                b.body(projectInternalReadsProjectMembersInputSchema)
            )
            .output(projectInternalReadsProjectMembersOutputSchema)
            .errors(errors)
            .build(),
        encryptedColumnKeyCounts: encryptedColumnKeyCountsOps
            .create()
            .path('/encrypted-column-key-counts')
            .input((b) => b.body(z.object({})))
            .output(projectInternalReadsEncryptedColumnKeyCountsOutputSchema)
            .errors(errors)
            .build(),
    })

export type ProjectInternalReadsContract = typeof projectInternalReadsContract
