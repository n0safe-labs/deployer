import {
    and,
    asc,
    count,
    desc,
    eq,
    inArray,
    isNotNull,
    isNull,
    or,
    sql,
    type SQL,
} from 'drizzle-orm'
import { Context, Effect } from 'effect'

import type {
    ProjectInternalReadsEnvironmentProjectIdInput,
    ProjectInternalReadsEnvironmentProjectIdOutput,
    ProjectInternalReadsEnvironmentRefsInput,
    ProjectInternalReadsEnvironmentRefsOutput,
    ProjectInternalReadsEncryptedColumnKeyCountsOutput,
    ProjectInternalReadsFleetRoutingPoliciesInput,
    ProjectInternalReadsFleetRoutingPoliciesOutput,
    ProjectInternalReadsPreviewGraphInput,
    ProjectInternalReadsPreviewGraphOutput,
    ProjectInternalReadsProjectAccessInput,
    ProjectInternalReadsProjectAccessOutput,
    ProjectInternalReadsProjectMembersInput,
    ProjectInternalReadsProjectMembersOutput,
    ProjectInternalReadsProjectRefsInput,
    ProjectInternalReadsProjectRefsOutput,
    ProjectInternalReadsProjectServicesInput,
    ProjectInternalReadsProjectServicesOutput,
    ProjectInternalReadsRuntimeDeploymentSeedInput,
    ProjectInternalReadsRuntimeDeploymentSeedOutput,
    ProjectInternalReadsRuntimeEnvironmentContextInput,
    ProjectInternalReadsRuntimeEnvironmentContextOutput,
    ProjectInternalReadsRuntimeEnvironmentTriggersInput,
    ProjectInternalReadsRuntimeEnvironmentTriggersOutput,
    ProjectInternalReadsRuntimeEnvironmentVariablesInput,
    ProjectInternalReadsRuntimeEnvironmentVariablesOutput,
    ProjectInternalReadsRuntimeServiceDependenciesInput,
    ProjectInternalReadsRuntimeServiceDependenciesOutput,
    ProjectInternalReadsSecretReferenceFactsInput,
    ProjectInternalReadsSecretReferenceFactsOutput,
    ProjectInternalReadsServiceCatalogInput,
    ProjectInternalReadsServiceCatalogOutput,
    ProjectInternalReadsServiceComposeReviewInput,
    ProjectInternalReadsServiceComposeReviewOutput,
    ProjectInternalReadsServiceDeployHookInput,
    ProjectInternalReadsServiceDeployHookOutput,
    ProjectInternalReadsServiceDomainUrlsInput,
    ProjectInternalReadsServiceDomainUrlsOutput,
    ProjectInternalReadsServiceEnvironmentApprovalInput,
    ProjectInternalReadsServiceEnvironmentApprovalOutput,
    ProjectInternalReadsServiceHealthRefsInput,
    ProjectInternalReadsServiceHealthRefsOutput,
    ProjectInternalReadsServiceRefsInput,
    ProjectInternalReadsServiceRefsOutput,
    ProjectInternalReadsUserExportMembershipsInput,
    ProjectInternalReadsUserExportMembershipsOutput,
    ProjectInternalReadsUserOwnedResourcesInput,
    ProjectInternalReadsUserOwnedResourcesOutput,
    ProjectInternalReadsVerifiedDomainMappingsOutput,
    ProjectInternalReadsVerifiedDomainsOutput,
} from '@deployer/project-contracts/modules/internal-reads/internal'
import {
    projectCollaborators,
    projects,
    serviceDependencies,
    servicePatches,
    services,
} from '@deployer/schema/global/project/deployment'
import {
    projectDomains,
    serviceDomainMappings,
} from '@deployer/schema/global/project/domain'
import {
    environmentTemplates,
    environments,
    environmentVariables,
    serviceEnvironments,
    variableTemplates,
} from '@deployer/schema/global/project/environment'
import {
    groupEnvironments,
    groupGrants,
    groupServiceEnvironments,
    groupSettings,
    groups,
} from '@deployer/schema/global/project/group'
import { serviceComposeReviews } from '@deployer/schema/global/project/service-compose-review'
import { serviceSettings } from '@deployer/schema/global/project/service-settings'
import * as projectSchema from '@deployer/schema/service/project'
import { DatabasePort } from '@deployer/shared/core/modules/database/storage'
import { storedSecretsReportForSchema } from '@deployer/shared/core/modules/secrets/stored-secrets'
import { toFailure, type AttemptFailure } from '@/modules/project/project-effects'
import { projectStorage } from '@project/core/database/project-db'

const MAX_LIMIT = 500
const MAX_GROUP_DEPTH = 32
const UUID_RE =
    /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

function normalizeSourceUrl(value: string): string {
    return value.trim().toLowerCase().replace(/\/+$/, '')
}

function normalizeBasePath(raw: string | null | undefined): string | null {
    if (raw === null || raw === undefined) return null
    const trimmed = raw.trim()
    if (trimmed === '' || trimmed === '/') return null
    if (!/^[A-Za-z0-9._~/-]+$/.test(trimmed)) return null
    const withLead = trimmed.startsWith('/') ? trimmed : `/${trimmed}`
    const withoutTrail = withLead.replace(/\/+$/, '')
    return withoutTrail === '' ? null : withoutTrail
}

function serviceVisibilityOf(network: unknown): 'public' | 'private' {
    if (network === null || typeof network !== 'object') return 'public'
    const visibility = (network as { visibility?: unknown }).visibility
    return visibility === 'private' ? 'private' : 'public'
}

export type InternalReadsRepositoryShape = {
    readonly serviceRefs: (
        input: ProjectInternalReadsServiceRefsInput
    ) => Effect.Effect<
        ProjectInternalReadsServiceRefsOutput,
        AttemptFailure,
        DatabasePort
    >
    readonly environmentRefs: (
        input: ProjectInternalReadsEnvironmentRefsInput
    ) => Effect.Effect<
        ProjectInternalReadsEnvironmentRefsOutput,
        AttemptFailure,
        DatabasePort
    >
    readonly serviceCatalog: (
        input: ProjectInternalReadsServiceCatalogInput
    ) => Effect.Effect<
        ProjectInternalReadsServiceCatalogOutput,
        AttemptFailure,
        DatabasePort
    >
    readonly secretReferenceFacts: (
        input: ProjectInternalReadsSecretReferenceFactsInput
    ) => Effect.Effect<
        ProjectInternalReadsSecretReferenceFactsOutput,
        AttemptFailure,
        DatabasePort
    >
    readonly serviceDeployHook: (
        input: ProjectInternalReadsServiceDeployHookInput
    ) => Effect.Effect<
        ProjectInternalReadsServiceDeployHookOutput,
        AttemptFailure,
        DatabasePort
    >
    readonly projectMembers: (
        input: ProjectInternalReadsProjectMembersInput
    ) => Effect.Effect<
        ProjectInternalReadsProjectMembersOutput,
        AttemptFailure,
        DatabasePort
    >
    readonly projectRefs: (
        input: ProjectInternalReadsProjectRefsInput
    ) => Effect.Effect<
        ProjectInternalReadsProjectRefsOutput,
        AttemptFailure,
        DatabasePort
    >
    readonly runtimeDeploymentSeed: (
        input: ProjectInternalReadsRuntimeDeploymentSeedInput
    ) => Effect.Effect<
        ProjectInternalReadsRuntimeDeploymentSeedOutput,
        AttemptFailure,
        DatabasePort
    >
    readonly runtimeEnvironmentContext: (
        input: ProjectInternalReadsRuntimeEnvironmentContextInput
    ) => Effect.Effect<
        ProjectInternalReadsRuntimeEnvironmentContextOutput,
        AttemptFailure,
        DatabasePort
    >
    readonly runtimeEnvironmentTriggers: (
        input: ProjectInternalReadsRuntimeEnvironmentTriggersInput
    ) => Effect.Effect<
        ProjectInternalReadsRuntimeEnvironmentTriggersOutput,
        AttemptFailure,
        DatabasePort
    >
    readonly runtimeEnvironmentVariables: (
        input: ProjectInternalReadsRuntimeEnvironmentVariablesInput
    ) => Effect.Effect<
        ProjectInternalReadsRuntimeEnvironmentVariablesOutput,
        AttemptFailure,
        DatabasePort
    >
    readonly runtimeServiceDependencies: (
        input: ProjectInternalReadsRuntimeServiceDependenciesInput
    ) => Effect.Effect<
        ProjectInternalReadsRuntimeServiceDependenciesOutput,
        AttemptFailure,
        DatabasePort
    >
    readonly projectServices: (
        input: ProjectInternalReadsProjectServicesInput
    ) => Effect.Effect<
        ProjectInternalReadsProjectServicesOutput,
        AttemptFailure,
        DatabasePort
    >
    readonly serviceComposeReview: (
        input: ProjectInternalReadsServiceComposeReviewInput
    ) => Effect.Effect<
        ProjectInternalReadsServiceComposeReviewOutput,
        AttemptFailure,
        DatabasePort
    >
    readonly serviceEnvironmentApproval: (
        input: ProjectInternalReadsServiceEnvironmentApprovalInput
    ) => Effect.Effect<
        ProjectInternalReadsServiceEnvironmentApprovalOutput,
        AttemptFailure,
        DatabasePort
    >
    readonly projectAccess: (
        input: ProjectInternalReadsProjectAccessInput
    ) => Effect.Effect<
        ProjectInternalReadsProjectAccessOutput,
        AttemptFailure,
        DatabasePort
    >
    readonly environmentProjectId: (
        input: ProjectInternalReadsEnvironmentProjectIdInput
    ) => Effect.Effect<
        ProjectInternalReadsEnvironmentProjectIdOutput,
        AttemptFailure,
        DatabasePort
    >
    readonly userOwnedResources: (
        input: ProjectInternalReadsUserOwnedResourcesInput
    ) => Effect.Effect<
        ProjectInternalReadsUserOwnedResourcesOutput,
        AttemptFailure,
        DatabasePort
    >
    readonly userExportMemberships: (
        input: ProjectInternalReadsUserExportMembershipsInput
    ) => Effect.Effect<
        ProjectInternalReadsUserExportMembershipsOutput,
        AttemptFailure,
        DatabasePort
    >
    readonly serviceHealthRefs: (
        input: ProjectInternalReadsServiceHealthRefsInput
    ) => Effect.Effect<
        ProjectInternalReadsServiceHealthRefsOutput,
        AttemptFailure,
        DatabasePort
    >
    readonly fleetRoutingPolicies: (
        input: ProjectInternalReadsFleetRoutingPoliciesInput
    ) => Effect.Effect<
        ProjectInternalReadsFleetRoutingPoliciesOutput,
        AttemptFailure,
        DatabasePort
    >
    readonly previewGraph: (
        input: ProjectInternalReadsPreviewGraphInput
    ) => Effect.Effect<
        ProjectInternalReadsPreviewGraphOutput,
        AttemptFailure,
        DatabasePort
    >
    readonly verifiedDomains: () => Effect.Effect<
        ProjectInternalReadsVerifiedDomainsOutput,
        AttemptFailure,
        DatabasePort
    >
    readonly verifiedDomainMappings: () => Effect.Effect<
        ProjectInternalReadsVerifiedDomainMappingsOutput,
        AttemptFailure,
        DatabasePort
    >
    readonly serviceDomainUrls: (
        input: ProjectInternalReadsServiceDomainUrlsInput
    ) => Effect.Effect<
        ProjectInternalReadsServiceDomainUrlsOutput,
        AttemptFailure,
        DatabasePort
    >
    readonly encryptedColumnKeyCounts: () => Effect.Effect<
        ProjectInternalReadsEncryptedColumnKeyCountsOutput,
        AttemptFailure,
        DatabasePort
    >
}

export class InternalReadsRepository extends Context.Service<
    InternalReadsRepository,
    InternalReadsRepositoryShape
>()('project/InternalReadsRepository') {
    static readonly live = class InternalReadsRepositoryImpl implements InternalReadsRepositoryShape {
        serviceRefs(
            input: ProjectInternalReadsServiceRefsInput
        ): ReturnType<InternalReadsRepositoryShape['serviceRefs']> {
            return projectStorage((db) =>
                Effect.gen(function* () {
                    if (input.ids !== undefined && input.ids.length === 0) {
                        return { services: [] }
                    }
                    const conditions: SQL[] = []
                    if (input.ids !== undefined) {
                        conditions.push(
                            inArray(services.id, [...input.ids])
                        )
                    }
                    if (input.projectId !== undefined) {
                        conditions.push(eq(services.projectId, input.projectId))
                    }
                    if (input.providerId !== undefined) {
                        conditions.push(
                            sql`${services.providerId}::text = ${input.providerId}`
                        )
                    }
                    if (input.activeOnly === true) {
                        conditions.push(eq(services.isActive, true))
                    }
                    if (input.sourceUrl !== undefined) {
                        const normalized = normalizeSourceUrl(input.sourceUrl)
                        conditions.push(
                            sql`((jsonb_typeof(${services.providerConfig} -> 'sourceUrl') = 'string' and lower(rtrim(btrim(${services.providerConfig} ->> 'sourceUrl'), '/')) = ${normalized}) or (jsonb_typeof(${services.providerConfig} -> 'repositoryUrl') = 'string' and lower(rtrim(btrim(${services.providerConfig} ->> 'repositoryUrl'), '/')) = ${normalized}))`
                        )
                    }
                    const rows = yield* db
                        .select({
                            id: services.id,
                            projectId: services.projectId,
                            organizationId: services.organizationId,
                            name: services.name,
                            type: services.type,
                            isActive: services.isActive,
                            groupId: services.groupId,
                            port: services.port,
                            providerId: services.providerId,
                            providerConfig: services.providerConfig,
                            builderId: services.builderId,
                            builderConfig: services.builderConfig,
                            metadata: services.metadata,
                            customDomains: services.customDomains,
                            network: services.network,
                            resourceLimits: services.resourceLimits,
                            environmentVariables:
                                services.environmentVariables,
                            secretEnvironmentVariables:
                                services.secretEnvironmentVariables,
                            environmentVariableScopes:
                                services.environmentVariableScopes,
                            deploymentRetention: services.deploymentRetention,
                            createdAt: services.createdAt,
                            updatedAt: services.updatedAt,
                        })
                        .from(services)
                        .where(and(...conditions))
                        .orderBy(asc(services.name))
                        .limit(input.limit ?? MAX_LIMIT)
                    return {
                        services: rows.map((row) => ({
                            ...row,
                            metadata: (row.metadata ?? null) as Record<
                                string,
                                unknown
                            > | null,
                            network: (row.network ?? null) as Record<
                                string,
                                unknown
                            > | null,
                        })),
                    }
                })
            )
        }

        environmentRefs(
            input: ProjectInternalReadsEnvironmentRefsInput
        ): ReturnType<InternalReadsRepositoryShape['environmentRefs']> {
            return projectStorage((db) =>
                Effect.gen(function* () {
                    if (input.ids !== undefined && input.ids.length === 0) {
                        return { environments: [] }
                    }
                    const conditions: SQL[] = []
                    if (input.ids !== undefined) {
                        conditions.push(
                            inArray(environments.id, [...input.ids])
                        )
                    }
                    if (input.projectId !== undefined) {
                        conditions.push(
                            eq(environments.projectId, input.projectId)
                        )
                    }
                    const rows = yield* db
                        .select({
                            id: environments.id,
                            projectId: environments.projectId,
                            name: environments.name,
                            slug: environments.slug,
                            type: environments.type,
                            kind: environments.kind,
                            isActive: environments.isActive,
                            trigger: environments.trigger,
                            deploymentConfig: environments.deploymentConfig,
                            rules: environments.rules,
                            metadata: environments.metadata,
                            createdAt: environments.createdAt,
                        })
                        .from(environments)
                        .where(and(...conditions))
                        .orderBy(
                            asc(environments.createdAt),
                            asc(environments.id)
                        )
                        .limit(input.limit ?? MAX_LIMIT)
                    return {
                        environments: rows.map((row) => ({
                            ...row,
                            trigger: row.trigger ?? null,
                            deploymentConfig: (row.deploymentConfig ??
                                null) as Record<string, unknown> | null,
                            rules: (row.rules ?? null) as Record<
                                string,
                                unknown
                            > | null,
                            metadata: (row.metadata ?? null) as Record<
                                string,
                                unknown
                            > | null,
                        })),
                    }
                })
            )
        }

        serviceCatalog(
            input: ProjectInternalReadsServiceCatalogInput
        ): ReturnType<InternalReadsRepositoryShape['serviceCatalog']> {
            return projectStorage((db) =>
                Effect.gen(function* () {
                    if (input.ids !== undefined && input.ids.length === 0) {
                        return { services: [] }
                    }
                    const conditions: SQL[] = []
                    if (input.ids !== undefined) {
                        conditions.push(
                            inArray(services.id, [...input.ids])
                        )
                    }
                    const rows = yield* db
                        .select({
                            id: services.id,
                            name: services.name,
                            projectId: services.projectId,
                        })
                        .from(services)
                        .where(and(...conditions))
                        .orderBy(asc(services.name))
                        .limit(input.limit ?? 2000)
                    return { services: rows }
                })
            )
        }

        secretReferenceFacts(
            input: ProjectInternalReadsSecretReferenceFactsInput
        ): ReturnType<InternalReadsRepositoryShape['secretReferenceFacts']> {
            return projectStorage((db) =>
                Effect.gen(function* () {
                    const limit = input.limit ?? 5000
                    const serviceRows = yield* db
                        .select({
                            id: services.id,
                            name: services.name,
                            environmentVariables:
                                services.environmentVariables,
                        })
                        .from(services)
                        .orderBy(asc(services.id))
                        .limit(limit)
                    const variableRows = yield* db
                        .select({
                            id: environmentVariables.id,
                            serviceId: environmentVariables.serviceId,
                            key: environmentVariables.key,
                            value: environmentVariables.value,
                            previewValue:
                                environmentVariables.previewValue,
                        })
                        .from(environmentVariables)
                        .orderBy(asc(environmentVariables.id))
                        .limit(limit)
                    return {
                        services: serviceRows.map((row) => ({
                            id: row.id,
                            name: row.name,
                            environmentVariables:
                                row.environmentVariables ?? null,
                        })),
                        variables: variableRows.map((row) => ({
                            id: row.id,
                            serviceId: row.serviceId,
                            key: row.key,
                            value: row.value,
                            previewValue: row.previewValue ?? null,
                        })),
                    }
                })
            )
        }

        serviceDeployHook(
            input: ProjectInternalReadsServiceDeployHookInput
        ): ReturnType<InternalReadsRepositoryShape['serviceDeployHook']> {
            return projectStorage((db) =>
                Effect.gen(function* () {
                    const [row] = yield* db
                        .select({
                            id: services.id,
                            projectId: services.projectId,
                            isActive: services.isActive,
                            deployHookTokenHash: services.deployHookTokenHash,
                        })
                        .from(services)
                        .where(eq(services.id, input.serviceId))
                        .limit(1)
                    return { hook: row ?? null }
                })
            )
        }

        projectMembers(
            input: ProjectInternalReadsProjectMembersInput
        ): ReturnType<InternalReadsRepositoryShape['projectMembers']> {
            return projectStorage((db) =>
                Effect.gen(function* () {
                    const [project] = yield* db
                        .select({ ownerId: projects.ownerId })
                        .from(projects)
                        .where(eq(projects.id, input.projectId))
                        .limit(1)
                    if (!project) return { members: null }
                    const collaborators = yield* db
                        .select({
                            userId: projectCollaborators.userId,
                            role: projectCollaborators.role,
                        })
                        .from(projectCollaborators)
                        .where(
                            eq(
                                projectCollaborators.projectId,
                                input.projectId
                            )
                        )
                        .orderBy(asc(projectCollaborators.userId))
                        .limit(MAX_LIMIT)
                    return {
                        members: {
                            ownerId: project.ownerId ?? null,
                            collaborators,
                        },
                    }
                })
            )
        }

        projectRefs(
            input: ProjectInternalReadsProjectRefsInput
        ): ReturnType<InternalReadsRepositoryShape['projectRefs']> {
            return projectStorage((db) =>
                Effect.gen(function* () {
                    if (input.ids !== undefined && input.ids.length === 0) {
                        return { projects: [] }
                    }
                    const conditions: SQL[] = []
                    if (input.ids !== undefined) {
                        conditions.push(
                            inArray(projects.id, [...input.ids])
                        )
                    }
                    if (input.name !== undefined) {
                        conditions.push(eq(projects.name, input.name))
                    }
                    if (input.ownerId !== undefined) {
                        conditions.push(eq(projects.ownerId, input.ownerId))
                    }
                    const rows = yield* db
                        .select({
                            id: projects.id,
                            name: projects.name,
                            organizationId: projects.organizationId,
                            ownerId: projects.ownerId,
                            settings: projects.settings,
                            planId: projects.planId,
                            baseDomain: projects.baseDomain,
                            createdAt: projects.createdAt,
                            updatedAt: projects.updatedAt,
                        })
                        .from(projects)
                        .where(and(...conditions))
                        .orderBy(asc(projects.name))
                        .limit(input.limit ?? MAX_LIMIT)
                    return {
                        projects: rows.map((row) => ({
                            ...row,
                            settings: (row.settings ?? null) as Record<
                                string,
                                unknown
                            > | null,
                        })),
                    }
                })
            )
        }

        runtimeDeploymentSeed(
            input: ProjectInternalReadsRuntimeDeploymentSeedInput
        ): ReturnType<InternalReadsRepositoryShape['runtimeDeploymentSeed']> {
            return projectStorage((db) =>
                Effect.gen(function* () {
                    const conditions: SQL[] = [
                        eq(services.id, input.serviceId),
                    ]
                    if (input.organizationId !== undefined) {
                        conditions.push(
                            eq(services.organizationId, input.organizationId)
                        )
                    }
                    const [row] = yield* db
                        .select({
                            projectId: services.projectId,
                            projectName: projects.name,
                            groupName: groups.name,
                            groupId: services.groupId,
                            projectSettings: projects.settings,
                            planId: projects.planId,
                            name: services.name,
                            providerId: services.providerId,
                            providerConfig: services.providerConfig,
                            builderId: services.builderId,
                            builderConfig: services.builderConfig,
                            port: services.port,
                            healthCheckPath: services.healthCheckPath,
                            healthCheckInterval: services.healthCheckInterval,
                            healthCheckTimeout: services.healthCheckTimeout,
                            healthCheckRetries: services.healthCheckRetries,
                            healthCheckMethod: services.healthCheckMethod,
                            healthCheckScheme: services.healthCheckScheme,
                            healthCheckHost: services.healthCheckHost,
                            healthCheckPort: services.healthCheckPort,
                            healthCheckStartPeriod:
                                services.healthCheckStartPeriod,
                            healthCheckExpectedStatus:
                                services.healthCheckExpectedStatus,
                            healthCheckExpectedText:
                                services.healthCheckExpectedText,
                            healthCheckCommand: services.healthCheckCommand,
                            customDomains: services.customDomains,
                            environmentVariables:
                                services.environmentVariables,
                            secretEnvironmentVariables:
                                services.secretEnvironmentVariables,
                            environmentVariableScopes:
                                services.environmentVariableScopes,
                            resourceLimits: services.resourceLimits,
                            replicas: services.replicas,
                            restartPolicy: services.restartPolicy,
                            processes: services.processes,
                            portMappings: services.portMappings,
                            sidecars: services.sidecars,
                            configFiles: services.configFiles,
                            metadata: services.metadata,
                        })
                        .from(services)
                        .innerJoin(
                            projects,
                            eq(projects.id, services.projectId)
                        )
                        .leftJoin(groups, eq(groups.id, services.groupId))
                        .where(and(...conditions))
                        .limit(1)
                    if (!row) return { seed: null }

                    const groupLineage: {
                        id: string
                        name: string
                        parentId: string | null
                    }[] = []
                    let currentGroupId = row.groupId ?? null
                    const seenGroups = new Set<string>()
                    while (
                        currentGroupId !== null &&
                        !seenGroups.has(currentGroupId) &&
                        groupLineage.length < MAX_GROUP_DEPTH
                    ) {
                        seenGroups.add(currentGroupId)
                        const [group] = yield* db
                            .select({
                                id: groups.id,
                                name: groups.name,
                                parentId: groups.parentId,
                            })
                            .from(groups)
                            .where(eq(groups.id, currentGroupId))
                            .limit(1)
                        if (!group) break
                        groupLineage.unshift(group)
                        currentGroupId = group.parentId
                    }
                    const lineageIds = groupLineage.map((group) => group.id)
                    const groupSettingsRows =
                        lineageIds.length === 0
                            ? []
                            : yield* db
                                  .select({
                                      groupId: groupSettings.groupId,
                                      key: groupSettings.key,
                                      value: groupSettings.value,
                                      enforced: groupSettings.enforced,
                                      envKind: groupSettings.envKind,
                                  })
                                  .from(groupSettings)
                                  .where(
                                      inArray(
                                          groupSettings.groupId,
                                          lineageIds
                                      )
                                  )
                                  .limit(MAX_LIMIT)
                    const serviceSettingsRows = yield* db
                        .select({
                            key: serviceSettings.key,
                            value: serviceSettings.value,
                            envKind: serviceSettings.envKind,
                        })
                        .from(serviceSettings)
                        .where(eq(serviceSettings.serviceId, input.serviceId))
                        .limit(MAX_LIMIT)
                    const patchRows = yield* db
                        .select({
                            path: servicePatches.path,
                            content: servicePatches.content,
                        })
                        .from(servicePatches)
                        .where(
                            eq(servicePatches.serviceId, input.serviceId)
                        )
                        .orderBy(asc(servicePatches.path))
                        .limit(MAX_LIMIT)

                    const projectSettings = (row.projectSettings ??
                        null) as Record<string, unknown> | null
                    return {
                        seed: {
                            service: {
                                projectId: row.projectId,
                                projectName: row.projectName,
                                groupName: row.groupName ?? null,
                                groupId: row.groupId ?? null,
                                projectSettings,
                                name: row.name,
                                providerId: row.providerId,
                                providerConfig: row.providerConfig ?? null,
                                builderId: row.builderId,
                                builderConfig: row.builderConfig ?? null,
                                port: row.port ?? null,
                                healthCheckPath: row.healthCheckPath ?? null,
                                healthCheckInterval:
                                    row.healthCheckInterval ?? null,
                                healthCheckTimeout:
                                    row.healthCheckTimeout ?? null,
                                healthCheckRetries:
                                    row.healthCheckRetries ?? null,
                                healthCheckMethod:
                                    row.healthCheckMethod ?? null,
                                healthCheckScheme:
                                    row.healthCheckScheme ?? null,
                                healthCheckHost: row.healthCheckHost ?? null,
                                healthCheckPort: row.healthCheckPort ?? null,
                                healthCheckStartPeriod:
                                    row.healthCheckStartPeriod ?? null,
                                healthCheckExpectedStatus:
                                    row.healthCheckExpectedStatus ?? null,
                                healthCheckExpectedText:
                                    row.healthCheckExpectedText ?? null,
                                healthCheckCommand:
                                    row.healthCheckCommand ?? null,
                                customDomains: row.customDomains ?? null,
                                environmentVariables:
                                    row.environmentVariables ?? null,
                                secretEnvironmentVariables:
                                    row.secretEnvironmentVariables ?? null,
                                environmentVariableScopes:
                                    row.environmentVariableScopes ?? null,
                                resourceLimits: row.resourceLimits ?? null,
                                replicas: row.replicas,
                                restartPolicy: row.restartPolicy ?? null,
                                processes: row.processes ?? null,
                                portMappings: row.portMappings ?? null,
                                sidecars: row.sidecars ?? null,
                                configFiles: row.configFiles ?? null,
                                metadata: (row.metadata ?? null) as Record<
                                    string,
                                    unknown
                                > | null,
                            },
                            project: {
                                id: row.projectId,
                                name: row.projectName,
                                settings: projectSettings,
                                planId: row.planId,
                            },
                            groupLineage,
                            groupSettings: groupSettingsRows,
                            serviceSettings: serviceSettingsRows,
                            patches: patchRows,
                        },
                    }
                })
            )
        }

        runtimeEnvironmentContext(
            input: ProjectInternalReadsRuntimeEnvironmentContextInput
        ): ReturnType<
            InternalReadsRepositoryShape['runtimeEnvironmentContext']
        > {
            return projectStorage((db) =>
                Effect.gen(function* () {
                    const serviceConditions: SQL[] = [
                        eq(services.id, input.serviceId),
                    ]
                    if (input.organizationId !== undefined) {
                        serviceConditions.push(
                            eq(services.organizationId, input.organizationId)
                        )
                    }
                    const [service] = yield* db
                        .select({
                            id: services.id,
                            projectId: services.projectId,
                        })
                        .from(services)
                        .where(and(...serviceConditions))
                        .limit(1)
                    if (!service) {
                        return {
                            environment: null,
                            serviceEnvironment: null,
                            placementNames: [],
                        }
                    }

                    const isId = UUID_RE.test(input.reference)
                    const [environmentRow] = yield* db
                        .select({
                            id: environments.id,
                            projectId: environments.projectId,
                            name: environments.name,
                            slug: environments.slug,
                            type: environments.type,
                            kind: environments.kind,
                            isActive: environments.isActive,
                            trigger: environments.trigger,
                            deploymentConfig: environments.deploymentConfig,
                            rules: environments.rules,
                            metadata: environments.metadata,
                        })
                        .from(environments)
                        .where(
                            and(
                                eq(environments.projectId, service.projectId),
                                isId
                                    ? eq(environments.id, input.reference)
                                    : or(
                                          eq(
                                              environments.name,
                                              input.reference
                                          ),
                                          eq(
                                              environments.slug,
                                              input.reference
                                          )
                                      )
                            )
                        )
                        .orderBy(
                            asc(environments.createdAt),
                            asc(environments.id)
                        )
                        .limit(1)

                    let serviceEnvironment: {
                        isEnabled: boolean
                        overrides: Record<string, unknown> | null
                    } | null = null
                    if (environmentRow) {
                        const [link] = yield* db
                            .select({
                                isEnabled: serviceEnvironments.isEnabled,
                                overrides: serviceEnvironments.overrides,
                            })
                            .from(serviceEnvironments)
                            .where(
                                and(
                                    eq(
                                        serviceEnvironments.serviceId,
                                        input.serviceId
                                    ),
                                    eq(
                                        serviceEnvironments.environmentId,
                                        environmentRow.id
                                    )
                                )
                            )
                            .limit(1)
                        if (link) {
                            serviceEnvironment = {
                                isEnabled: link.isEnabled,
                                overrides: (link.overrides ??
                                    null) as Record<string, unknown> | null,
                            }
                        }
                    }

                    const placementRows = yield* db
                        .select({ name: groupEnvironments.name })
                        .from(groupServiceEnvironments)
                        .innerJoin(
                            groupEnvironments,
                            eq(
                                groupEnvironments.id,
                                groupServiceEnvironments.environmentId
                            )
                        )
                        .where(
                            eq(
                                groupServiceEnvironments.serviceId,
                                input.serviceId
                            )
                        )
                        .limit(MAX_LIMIT)
                    const placementNames = [
                        ...new Set(placementRows.map((row) => row.name)),
                    ]

                    return {
                        environment: environmentRow
                            ? {
                                  id: environmentRow.id,
                                  projectId: environmentRow.projectId,
                                  name: environmentRow.name,
                                  slug: environmentRow.slug,
                                  type: environmentRow.type,
                                  kind: environmentRow.kind,
                                  isActive: environmentRow.isActive,
                                  trigger: environmentRow.trigger ?? null,
                                  deploymentConfig: (environmentRow.deploymentConfig ??
                                      null) as Record<string, unknown> | null,
                                  rules: (environmentRow.rules ??
                                      null) as Record<string, unknown> | null,
                                  metadata: (environmentRow.metadata ??
                                      null) as Record<string, unknown> | null,
                              }
                            : null,
                        serviceEnvironment,
                        placementNames,
                    }
                })
            )
        }

        runtimeEnvironmentTriggers(
            input: ProjectInternalReadsRuntimeEnvironmentTriggersInput
        ): ReturnType<
            InternalReadsRepositoryShape['runtimeEnvironmentTriggers']
        > {
            return projectStorage((db) =>
                Effect.gen(function* () {
                    const rows = yield* db
                        .select({
                            id: environments.id,
                            name: environments.name,
                            kind: environments.kind,
                            trigger: environments.trigger,
                        })
                        .from(services)
                        .innerJoin(
                            environments,
                            eq(environments.projectId, services.projectId)
                        )
                        .where(
                            and(
                                eq(services.id, input.serviceId),
                                isNotNull(environments.trigger),
                                sql`jsonb_typeof(${environments.trigger}) = 'object'`,
                                sql`jsonb_typeof(${environments.trigger} -> 'source') = 'string'`
                            )
                        )
                        .limit(MAX_LIMIT)
                    return {
                        environments: rows.flatMap((row) => {
                            if (
                                row.trigger === null ||
                                typeof row.trigger !== 'object' ||
                                typeof row.trigger.source !== 'string'
                            ) {
                                return []
                            }
                            return [
                                {
                                    id: row.id,
                                    name: row.name,
                                    kind: row.kind,
                                    trigger: row.trigger,
                                },
                            ]
                        }),
                    }
                })
            )
        }

        runtimeEnvironmentVariables(
            input: ProjectInternalReadsRuntimeEnvironmentVariablesInput
        ): ReturnType<
            InternalReadsRepositoryShape['runtimeEnvironmentVariables']
        > {
            return projectStorage((db) =>
                Effect.gen(function* () {
                    const conditions: SQL[] = [
                        eq(
                            environmentVariables.environmentId,
                            input.environmentId
                        ),
                    ]
                    if (input.organizationId !== undefined) {
                        conditions.push(
                            eq(
                                environmentVariables.organizationId,
                                input.organizationId
                            )
                        )
                    }
                    if (input.serviceId !== undefined) {
                        conditions.push(
                            or(
                                isNull(environmentVariables.serviceId),
                                eq(
                                    environmentVariables.serviceId,
                                    input.serviceId
                                )
                            ) as SQL
                        )
                    }
                    const rows = yield* db
                        .select({
                            key: environmentVariables.key,
                            value: environmentVariables.value,
                            serviceId: environmentVariables.serviceId,
                            isDynamic: environmentVariables.isDynamic,
                            template: environmentVariables.template,
                            resolutionStatus:
                                environmentVariables.resolutionStatus,
                            resolvedValue: environmentVariables.resolvedValue,
                            resolutionError:
                                environmentVariables.resolutionError,
                        })
                        .from(environmentVariables)
                        .where(and(...conditions))
                        .orderBy(
                            asc(environmentVariables.key),
                            sql`${environmentVariables.serviceId} is not null`
                        )
                        .limit(MAX_LIMIT)
                    return { rows }
                })
            )
        }

        runtimeServiceDependencies(
            input: ProjectInternalReadsRuntimeServiceDependenciesInput
        ): ReturnType<
            InternalReadsRepositoryShape['runtimeServiceDependencies']
        > {
            return projectStorage((db) =>
                Effect.gen(function* () {
                    const rows = yield* db
                        .select({
                            dependsOnServiceId:
                                serviceDependencies.dependsOnServiceId,
                            dependsOnServiceName: services.name,
                            dependsOnPort: services.port,
                            isRequired: serviceDependencies.isRequired,
                            dependsOnProjectId: services.projectId,
                            targetConfig: serviceDependencies.targetConfig,
                        })
                        .from(serviceDependencies)
                        .innerJoin(
                            services,
                            eq(
                                services.id,
                                serviceDependencies.dependsOnServiceId
                            )
                        )
                        .where(
                            eq(
                                serviceDependencies.serviceId,
                                input.serviceId
                            )
                        )
                        .limit(MAX_LIMIT)
                    return {
                        dependencies: rows.map((row) => ({
                            ...row,
                            targetConfig: (row.targetConfig ??
                                {}) as Record<string, unknown>,
                        })),
                    }
                })
            )
        }

        projectServices(
            input: ProjectInternalReadsProjectServicesInput
        ): ReturnType<InternalReadsRepositoryShape['projectServices']> {
            return projectStorage((db) =>
                Effect.gen(function* () {
                    const rows = yield* db
                        .select({
                            id: services.id,
                            name: services.name,
                            port: services.port,
                        })
                        .from(services)
                        .where(eq(services.projectId, input.projectId))
                        .limit(MAX_LIMIT)
                    return { services: rows }
                })
            )
        }

        serviceComposeReview(
            input: ProjectInternalReadsServiceComposeReviewInput
        ): ReturnType<InternalReadsRepositoryShape['serviceComposeReview']> {
            return projectStorage((db) =>
                Effect.gen(function* () {
                    const [row] = yield* db
                        .select({
                            fingerprint: serviceComposeReviews.fingerprint,
                            reviewedFingerprint:
                                serviceComposeReviews.reviewedFingerprint,
                            serviceConfigHash:
                                serviceComposeReviews.serviceConfigHash,
                            pendingFingerprint:
                                serviceComposeReviews.pendingFingerprint,
                        })
                        .from(serviceComposeReviews)
                        .where(
                            eq(serviceComposeReviews.serviceId, input.serviceId)
                        )
                        .limit(1)
                    return {
                        review: row
                            ? {
                                  fingerprint: row.fingerprint ?? null,
                                  reviewedFingerprint:
                                      row.reviewedFingerprint ?? null,
                                  serviceConfigHash:
                                      row.serviceConfigHash ?? null,
                                  pendingFingerprint:
                                      row.pendingFingerprint ?? null,
                              }
                            : null,
                    }
                })
            )
        }

        serviceEnvironmentApproval(
            input: ProjectInternalReadsServiceEnvironmentApprovalInput
        ): ReturnType<
            InternalReadsRepositoryShape['serviceEnvironmentApproval']
        > {
            return projectStorage((db) =>
                Effect.gen(function* () {
                    const [row] = yield* db
                        .select({ metadata: environments.metadata })
                        .from(environments)
                        .where(eq(environments.id, input.environmentId))
                        .limit(1)
                    if (!row) return { requireApproval: null }
                    const metadata = (row.metadata ?? null) as Record<
                        string,
                        unknown
                    > | null
                    return {
                        requireApproval: metadata?.requireApproval === true,
                    }
                })
            )
        }

        projectAccess(
            input: ProjectInternalReadsProjectAccessInput
        ): ReturnType<InternalReadsRepositoryShape['projectAccess']> {
            return projectStorage((db) =>
                Effect.gen(function* () {
                    const [row] = yield* db
                        .select({
                            ownerId: projects.ownerId,
                            collaboratorRole: projectCollaborators.role,
                        })
                        .from(projects)
                        .leftJoin(
                            projectCollaborators,
                            and(
                                eq(
                                    projectCollaborators.projectId,
                                    projects.id
                                ),
                                eq(
                                    projectCollaborators.userId,
                                    input.actorId
                                )
                            )
                        )
                        .where(eq(projects.id, input.projectId))
                        .limit(1)
                    if (!row) return { access: null }
                    return {
                        access: {
                            ownerId: row.ownerId ?? null,
                            collaboratorRole: row.collaboratorRole ?? null,
                        },
                    }
                })
            )
        }

        environmentProjectId(
            input: ProjectInternalReadsEnvironmentProjectIdInput
        ): ReturnType<InternalReadsRepositoryShape['environmentProjectId']> {
            return projectStorage((db) =>
                Effect.gen(function* () {
                    const [row] = yield* db
                        .select({ projectId: environments.projectId })
                        .from(environments)
                        .where(eq(environments.id, input.environmentId))
                        .limit(1)
                    return { projectId: row?.projectId ?? null }
                })
            )
        }

        userOwnedResources(
            input: ProjectInternalReadsUserOwnedResourcesInput
        ): ReturnType<InternalReadsRepositoryShape['userOwnedResources']> {
            return projectStorage((db) =>
                Effect.gen(function* () {
                    const [
                        projectsOwned,
                        groupsOwned,
                        templates,
                        envs,
                        vars,
                        varTemplates,
                    ] = yield* Effect.all(
                        [
                            db
                                .select({ value: count() })
                                .from(projects)
                                .where(eq(projects.ownerId, input.userId)),
                            db
                                .select({ value: count() })
                                .from(groups)
                                .where(eq(groups.ownerId, input.userId)),
                            db
                                .select({ value: count() })
                                .from(environmentTemplates)
                                .where(
                                    eq(
                                        environmentTemplates.createdBy,
                                        input.userId
                                    )
                                ),
                            db
                                .select({ value: count() })
                                .from(environments)
                                .where(
                                    eq(environments.createdBy, input.userId)
                                ),
                            db
                                .select({ value: count() })
                                .from(environmentVariables)
                                .where(
                                    eq(
                                        environmentVariables.createdBy,
                                        input.userId
                                    )
                                ),
                            db
                                .select({ value: count() })
                                .from(variableTemplates)
                                .where(
                                    eq(
                                        variableTemplates.createdBy,
                                        input.userId
                                    )
                                ),
                        ],
                        { concurrency: 'unbounded' }
                    )
                    const counts = {
                        projects: projectsOwned[0]?.value ?? 0,
                        groups: groupsOwned[0]?.value ?? 0,
                        environmentTemplates: templates[0]?.value ?? 0,
                        environments: envs[0]?.value ?? 0,
                        environmentVariables: vars[0]?.value ?? 0,
                        variableTemplates: varTemplates[0]?.value ?? 0,
                    }
                    return {
                        counts: {
                            ...counts,
                            total: Object.values(counts).reduce(
                                (sum, value) => sum + value,
                                0
                            ),
                        },
                    }
                })
            )
        }

        userExportMemberships(
            input: ProjectInternalReadsUserExportMembershipsInput
        ): ReturnType<
            InternalReadsRepositoryShape['userExportMemberships']
        > {
            return projectStorage((db) =>
                Effect.gen(function* () {
                    const [projectMemberships, groupMemberships] =
                        yield* Effect.all(
                            [
                                db
                                    .select({
                                        projectId:
                                            projectCollaborators.projectId,
                                        role: projectCollaborators.role,
                                        invitedAt:
                                            projectCollaborators.invitedAt,
                                        acceptedAt:
                                            projectCollaborators.acceptedAt,
                                        projectName: projects.name,
                                    })
                                    .from(projectCollaborators)
                                    .leftJoin(
                                        projects,
                                        eq(
                                            projectCollaborators.projectId,
                                            projects.id
                                        )
                                    )
                                    .where(
                                        eq(
                                            projectCollaborators.userId,
                                            input.userId
                                        )
                                    )
                                    .orderBy(
                                        desc(
                                            projectCollaborators.invitedAt
                                        )
                                    )
                                    .limit(MAX_LIMIT),
                                db
                                    .select({
                                        groupId: groupGrants.groupId,
                                        role: groupGrants.role,
                                        createdAt: groupGrants.createdAt,
                                        groupName: groups.name,
                                    })
                                    .from(groupGrants)
                                    .leftJoin(
                                        groups,
                                        eq(groupGrants.groupId, groups.id)
                                    )
                                    .where(
                                        and(
                                            eq(
                                                groupGrants.subjectType,
                                                'user'
                                            ),
                                            eq(
                                                groupGrants.subjectId,
                                                input.userId
                                            )
                                        )
                                    )
                                    .orderBy(desc(groupGrants.createdAt))
                                    .limit(MAX_LIMIT),
                            ],
                            { concurrency: 'unbounded' }
                        )
                    return { projectMemberships, groupMemberships }
                })
            )
        }

        serviceHealthRefs(
            input: ProjectInternalReadsServiceHealthRefsInput
        ): ReturnType<InternalReadsRepositoryShape['serviceHealthRefs']> {
            return projectStorage((db) =>
                Effect.gen(function* () {
                    const rows = yield* db
                        .select({
                            id: services.id,
                            projectId: services.projectId,
                            name: services.name,
                            port: services.port,
                            healthCheckPath: services.healthCheckPath,
                            healthCheckInterval: services.healthCheckInterval,
                            healthCheckTimeout: services.healthCheckTimeout,
                            healthCheckRetries: services.healthCheckRetries,
                            healthCheckMethod: services.healthCheckMethod,
                            healthCheckScheme: services.healthCheckScheme,
                            healthCheckHost: services.healthCheckHost,
                            healthCheckPort: services.healthCheckPort,
                            healthCheckStartPeriod:
                                services.healthCheckStartPeriod,
                            healthCheckExpectedStatus:
                                services.healthCheckExpectedStatus,
                            healthCheckExpectedText:
                                services.healthCheckExpectedText,
                            healthCheckCommand: services.healthCheckCommand,
                        })
                        .from(services)
                        .where(eq(services.isActive, true))
                        .limit(input.limit ?? MAX_LIMIT)
                    return { services: rows }
                })
            )
        }

        fleetRoutingPolicies(
            input: ProjectInternalReadsFleetRoutingPoliciesInput
        ): ReturnType<InternalReadsRepositoryShape['fleetRoutingPolicies']> {
            return projectStorage((db) =>
                Effect.gen(function* () {
                    if (input.serviceIds.length === 0) {
                        return {
                            services: [],
                            groups: [],
                            groupSettings: [],
                        }
                    }
                    const serviceRows = yield* db
                        .select({
                            id: services.id,
                            groupId: services.groupId,
                        })
                        .from(services)
                        .where(
                            inArray(services.id, [...input.serviceIds])
                        )
                        .limit(MAX_LIMIT)
                    const directGroupIds = [
                        ...new Set(
                            serviceRows
                                .map((row) => row.groupId)
                                .filter(
                                    (id): id is string => id !== null
                                )
                        ),
                    ]
                    if (directGroupIds.length === 0) {
                        return {
                            services: serviceRows,
                            groups: [],
                            groupSettings: [],
                        }
                    }

                    const byId = new Map<
                        string,
                        { id: string; parentId: string | null }
                    >()
                    let frontier = directGroupIds.map((id) => ({
                        id,
                        depth: 0,
                    }))
                    while (
                        frontier.length > 0 &&
                        byId.size < MAX_LIMIT
                    ) {
                        const unique = new Map<string, number>()
                        for (const item of frontier) {
                            if (
                                byId.has(item.id) ||
                                unique.has(item.id) ||
                                byId.size + unique.size >= MAX_LIMIT
                            ) {
                                continue
                            }
                            unique.set(item.id, item.depth)
                        }
                        if (unique.size === 0) break
                        const rows = yield* db
                            .select({
                                id: groups.id,
                                parentId: groups.parentId,
                            })
                            .from(groups)
                            .where(
                                inArray(groups.id, [...unique.keys()])
                            )
                            .limit(MAX_LIMIT)
                        for (const row of rows) byId.set(row.id, row)
                        const next: { id: string; depth: number }[] = []
                        for (const [id, depth] of unique) {
                            const row = byId.get(id)
                            if (
                                !row ||
                                row.parentId === null ||
                                depth + 1 >= MAX_GROUP_DEPTH
                            ) {
                                continue
                            }
                            next.push({ id: row.parentId, depth: depth + 1 })
                        }
                        frontier = next
                    }

                    const groupRows = [...byId.values()]
                    const groupSettingsRows =
                        groupRows.length === 0 || input.keys.length === 0
                            ? []
                            : yield* db
                                  .select({
                                      groupId: groupSettings.groupId,
                                      key: groupSettings.key,
                                      value: groupSettings.value,
                                      enforced: groupSettings.enforced,
                                      envKind: groupSettings.envKind,
                                  })
                                  .from(groupSettings)
                                  .where(
                                      and(
                                          inArray(
                                              groupSettings.groupId,
                                              groupRows.map((row) => row.id)
                                          ),
                                          inArray(groupSettings.key, [
                                              ...input.keys,
                                          ]),
                                          input.envKind === undefined ||
                                              input.envKind === null
                                              ? isNull(groupSettings.envKind)
                                              : or(
                                                    isNull(
                                                        groupSettings.envKind
                                                    ),
                                                    eq(
                                                        groupSettings.envKind,
                                                        input.envKind
                                                    )
                                                )
                                      )
                                  )
                                  .limit(MAX_LIMIT)
                    return {
                        services: serviceRows,
                        groups: groupRows,
                        groupSettings: groupSettingsRows,
                    }
                })
            )
        }

        previewGraph(
            input: ProjectInternalReadsPreviewGraphInput
        ): ReturnType<InternalReadsRepositoryShape['previewGraph']> {
            return projectStorage((db) =>
                Effect.gen(function* () {
                    const [root] = yield* db
                        .select({ projectId: services.projectId })
                        .from(services)
                        .where(eq(services.id, input.serviceId))
                        .limit(1)
                    if (!root) return { graph: null }

                    const siblings = yield* db
                        .select({ id: services.id })
                        .from(services)
                        .where(eq(services.projectId, root.projectId))
                        .orderBy(asc(services.id))
                        .limit(MAX_LIMIT)
                    const serviceIds = siblings.map((sibling) => sibling.id)
                    if (serviceIds.length === 0) {
                        return {
                            graph: {
                                projectId: root.projectId,
                                serviceIds: [],
                                dependencies: [],
                            },
                        }
                    }
                    const edges = yield* db
                        .select({
                            serviceId: serviceDependencies.serviceId,
                            dependsOnServiceId:
                                serviceDependencies.dependsOnServiceId,
                            isRequired: serviceDependencies.isRequired,
                            dependsOnProjectId: services.projectId,
                            targetConfig: serviceDependencies.targetConfig,
                        })
                        .from(serviceDependencies)
                        .innerJoin(
                            services,
                            eq(
                                services.id,
                                serviceDependencies.dependsOnServiceId
                            )
                        )
                        .where(
                            inArray(
                                serviceDependencies.serviceId,
                                serviceIds
                            )
                        )
                        .limit(MAX_LIMIT)
                    return {
                        graph: {
                            projectId: root.projectId,
                            serviceIds,
                            dependencies: edges.map((edge) => ({
                                ...edge,
                                targetConfig: (edge.targetConfig ??
                                    {}) as Record<string, unknown>,
                            })),
                        },
                    }
                })
            )
        }

        verifiedDomains(): ReturnType<
            InternalReadsRepositoryShape['verifiedDomains']
        > {
            return projectStorage((db) =>
                Effect.gen(function* () {
                    const rows = yield* db
                        .select({
                            id: projectDomains.id,
                            projectId: projectDomains.projectId,
                            domain: projectDomains.domain,
                            verificationStatus:
                                projectDomains.verificationStatus,
                            createdAt: projectDomains.createdAt,
                            updatedAt: projectDomains.updatedAt,
                        })
                        .from(projectDomains)
                        .where(
                            eq(
                                projectDomains.verificationStatus,
                                'verified'
                            )
                        )
                        .limit(MAX_LIMIT)
                    return { domains: rows }
                })
            )
        }

        verifiedDomainMappings(): ReturnType<
            InternalReadsRepositoryShape['verifiedDomainMappings']
        > {
            return projectStorage((db) =>
                Effect.gen(function* () {
                    const rows = yield* db
                        .select({
                            id: serviceDomainMappings.id,
                            projectDomainId:
                                serviceDomainMappings.projectDomainId,
                            domain: projectDomains.domain,
                            serviceId: serviceDomainMappings.serviceId,
                            subdomain: serviceDomainMappings.subdomain,
                            basePath: serviceDomainMappings.basePath,
                            isPrimary: serviceDomainMappings.isPrimary,
                            sslEnabled: serviceDomainMappings.sslEnabled,
                            sslProvider: serviceDomainMappings.sslProvider,
                            createdAt: serviceDomainMappings.createdAt,
                            network: services.network,
                            port: services.port,
                        })
                        .from(serviceDomainMappings)
                        .innerJoin(
                            projectDomains,
                            eq(
                                serviceDomainMappings.projectDomainId,
                                projectDomains.id
                            )
                        )
                        .innerJoin(
                            services,
                            eq(
                                serviceDomainMappings.serviceId,
                                services.id
                            )
                        )
                        .where(
                            eq(
                                projectDomains.verificationStatus,
                                'verified'
                            )
                        )
                        .orderBy(asc(serviceDomainMappings.createdAt))
                        .limit(MAX_LIMIT)
                    return {
                        mappings: rows.map((row) => ({
                            id: row.id,
                            projectDomainId: row.projectDomainId,
                            domain: row.domain,
                            serviceId: row.serviceId,
                            subdomain: row.subdomain,
                            basePath: row.basePath,
                            isPrimary: row.isPrimary,
                            sslEnabled: row.sslEnabled,
                            sslProvider: row.sslProvider,
                            createdAt: row.createdAt,
                            host: row.subdomain
                                ? `${row.subdomain}.${row.domain}`
                                : row.domain,
                            normalizedBasePath: normalizeBasePath(
                                row.basePath
                            ),
                            serviceVisibility: serviceVisibilityOf(
                                row.network
                            ),
                            servicePort: row.port ?? null,
                        })),
                    }
                })
            )
        }

        serviceDomainUrls(
            input: ProjectInternalReadsServiceDomainUrlsInput
        ): ReturnType<InternalReadsRepositoryShape['serviceDomainUrls']> {
            return projectStorage((db) =>
                Effect.gen(function* () {
                    const rows = yield* db
                        .select({
                            id: serviceDomainMappings.id,
                            subdomain: serviceDomainMappings.subdomain,
                            basePath: serviceDomainMappings.basePath,
                            isPrimary: serviceDomainMappings.isPrimary,
                            sslEnabled: serviceDomainMappings.sslEnabled,
                            sslProvider: serviceDomainMappings.sslProvider,
                            domain: projectDomains.domain,
                        })
                        .from(serviceDomainMappings)
                        .innerJoin(
                            projectDomains,
                            eq(
                                serviceDomainMappings.projectDomainId,
                                projectDomains.id
                            )
                        )
                        .where(
                            and(
                                eq(
                                    serviceDomainMappings.serviceId,
                                    input.serviceId
                                ),
                                eq(
                                    projectDomains.verificationStatus,
                                    'verified'
                                )
                            )
                        )
                        .orderBy(asc(serviceDomainMappings.createdAt))
                        .limit(MAX_LIMIT)
                    return { urls: rows }
                })
            )
        }

        encryptedColumnKeyCounts(): ReturnType<
            InternalReadsRepositoryShape['encryptedColumnKeyCounts']
        > {
            return Effect.gen(function* () {
                const database = yield* DatabasePort
                const report = yield* storedSecretsReportForSchema(
                    database,
                    projectSchema
                ).pipe(Effect.mapError(toFailure))
                return {
                    columns: report.columns.map((column) => ({
                        table: column.table,
                        column: column.column,
                        byKey: { ...column.byKey },
                    })),
                    totals: { ...report.totals },
                }
            })
        }
    }
}
