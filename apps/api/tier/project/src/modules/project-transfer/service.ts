import { Context, Effect } from 'effect'

import type {
    ProjectTransferConflictPolicy,
    ProjectTransferDocument,
    ProjectTransferImportInput,
    ProjectTransferRequiredSecret,
    ProjectTransferReport,
    ProjectTransferReportEntry,
    ProjectTransferService as ProjectTransferServiceDocument,
} from '@deployer/project-contracts/modules/project-transfer/index'
import { PROJECT_TRANSFER_SECRET_PLACEHOLDER } from '@deployer/project-contracts/modules/project-transfer/index'
import { ProjectAccessService } from '@deployer/shared/core/modules/project/services/project-access.service'

import { ProjectDb } from '@project/core/database/project-db'

import { projectRules } from '../project/domain/project/project.entity'
import {
    ProjectConflict,
    ProjectForbidden,
    ProjectInvalid,
    ResourceNotFound,
} from '../project/domain/project/project.errors'
import { EnvironmentVariableStore } from '../project/repositories/environment-variable.repository'
import { ProjectStore } from '../project/repositories/project.repository'
import { ServiceStore } from '../service/repositories/service.repository'
import {
    describeServiceConfigIssues,
    serviceConfigIssues,
} from '../service/services/service-config-validation/service-config-validation'

import {
    buildProjectTransferDocument,
    parseProjectTransferContent,
    sealProjectTransferDocument,
    serializeProjectTransferDocument,
} from './document'
import {
    decideName,
    orderGroups,
    orderServices,
    planImport,
    type ExistingTargetNames,
} from './plan'
import { ProjectTransferRepository } from './repository'

const DEFAULT_MAX_SERVICES_PER_PROJECT = 20

/** The legacy built-in env name the enum still requires. Mirrors the project service. */
const LEGACY_ENV_NAMES = [
    'production',
    'staging',
    'preview',
    'development',
] as const

function legacyEnvironmentType(
    name: string,
    kind: 'stable' | 'preview' | 'ephemeral'
): (typeof LEGACY_ENV_NAMES)[number] {
    const normalized = name.trim().toLowerCase()
    const match = LEGACY_ENV_NAMES.find((candidate) => candidate === normalized)
    if (match !== undefined) return match
    return kind === 'preview' ? 'preview' : 'development'
}

type Draft = {
    projectId: string | null
    projectName: string
    projectCreated: boolean
    resources: ProjectTransferReportEntry[]
    requiredSecrets: ProjectTransferRequiredSecret[]
    summary: {
        created: number
        reused: number
        skipped: number
        renamed: number
        failed: number
        requiredSecrets: number
    }
}

const EMPTY_EXISTING: ExistingTargetNames = {
    groupSlugsByParent: new Map(),
    serviceNames: new Set(),
    scheduleNamesByService: new Map(),
    domainNames: new Set(),
    environmentNames: new Set(),
}

function emptyDraft(projectName: string): Draft {
    return {
        projectId: null,
        projectName,
        projectCreated: false,
        resources: [],
        requiredSecrets: [],
        summary: {
            created: 0,
            reused: 0,
            skipped: 0,
            renamed: 0,
            failed: 0,
            requiredSecrets: 0,
        },
    }
}

function addSecret(draft: Draft, secret: ProjectTransferRequiredSecret): void {
    const key = `${secret.resource}:${secret.resourceKey ?? ''}:${secret.key}`
    if (
        draft.requiredSecrets.some(
            (entry) =>
                `${entry.resource}:${entry.resourceKey ?? ''}:${entry.key}` ===
                key
        )
    ) {
        return
    }
    draft.requiredSecrets.push(secret)
    draft.summary.requiredSecrets = draft.requiredSecrets.length
}

function record(
    draft: Draft,
    entry: Omit<ProjectTransferReportEntry, 'reason'> & {
        reason?: string | null
    }
): void {
    const complete: ProjectTransferReportEntry = {
        ...entry,
        reason: entry.reason ?? null,
    }
    draft.resources.push(complete)
    switch (entry.action) {
        case 'created':
        case 'would-create':
            draft.summary.created += 1
            break
        case 'reused':
        case 'would-reuse':
            draft.summary.reused += 1
            break
        case 'renamed':
        case 'would-rename':
            draft.summary.renamed += 1
            break
        case 'skipped':
        case 'would-skip':
            draft.summary.skipped += 1
            break
        case 'conflict':
            draft.summary.failed += 1
            break
        case 'updated':
        case 'deleted':
            break
    }
}

function finish(
    draft: Draft,
    errors: { message: string }[] = []
): ProjectTransferReport {
    const status =
        errors.length > 0 || draft.summary.failed > 0
            ? 'failed'
            : draft.summary.skipped > 0
              ? 'partial'
              : 'success'
    return {
        status,
        dryRun: false,
        projectId: draft.projectId,
        projectName: draft.projectName,
        projectCreated: draft.projectCreated,
        summary: draft.summary,
        resources: draft.resources,
        requiredSecrets: draft.requiredSecrets,
        errors,
    }
}

function messageOf(error: unknown): string {
    if (error instanceof Error) return error.message
    if (
        typeof error === 'object' &&
        error !== null &&
        'publicMessage' in error
    ) {
        const publicMessage = (error as { publicMessage?: unknown })
            .publicMessage
        if (typeof publicMessage === 'function') {
            return String(
                (publicMessage as (this: unknown) => unknown).call(error)
            )
        }
    }
    return String(error)
}

function failedReport(draft: Draft, error: unknown): ProjectTransferReport {
    const message = messageOf(error)
    const reset: Draft = {
        ...draft,
        projectId: draft.projectCreated ? null : draft.projectId,
        projectCreated: false,
        resources: [],
        summary: {
            created: 0,
            reused: 0,
            skipped: 0,
            renamed: 0,
            failed: 0,
            requiredSecrets: draft.requiredSecrets.length,
        },
    }
    return {
        ...finish(reset, [
            {
                message: `${message} The import was rolled back; no rows were created.`,
            },
        ]),
        status: 'failed',
    }
}

function previewReport(
    draft: Draft,
    document: ProjectTransferDocument,
    plan: ReturnType<typeof planImport>
): ProjectTransferReport {
    for (const group of document.groups) {
        const decision = plan.groups.get(group.key)
        if (decision === undefined) continue
        record(draft, {
            kind: 'group',
            sourceKey: group.key,
            sourceName: group.name,
            targetId: null,
            targetName: decision.name,
            action:
                decision.action === 'create'
                    ? 'would-create'
                    : decision.action === 'reuse'
                      ? 'would-reuse'
                      : decision.action === 'rename'
                        ? 'would-rename'
                        : decision.action === 'fail'
                          ? 'conflict'
                          : 'would-skip',
        })
    }
    for (const environment of document.environments) {
        const decision = plan.environments.get(environment.key)
        if (decision === undefined) continue
        record(draft, {
            kind: 'environment',
            sourceKey: environment.key,
            sourceName: environment.name,
            targetId: null,
            targetName: decision.name,
            action:
                decision.action === 'reuse'
                    ? 'would-reuse'
                    : decision.action === 'rename'
                      ? 'would-rename'
                      : 'would-create',
        })
    }
    for (const service of document.services) {
        const decision = plan.services.get(service.key)
        if (decision === undefined) continue
        record(draft, {
            kind: 'service',
            sourceKey: service.key,
            sourceName: service.name,
            targetId: null,
            targetName: decision.name,
            action:
                decision.action === 'create'
                    ? 'would-create'
                    : decision.action === 'skip'
                      ? 'would-skip'
                      : decision.action === 'rename'
                        ? 'would-rename'
                        : 'conflict',
        })
    }
    for (const domain of document.projectDomains) {
        const decision = plan.domains.get(domain.domain)
        if (decision === undefined) continue
        record(draft, {
            kind: 'project-domain',
            sourceKey: domain.domain,
            sourceName: domain.domain,
            targetId: null,
            targetName: decision.name,
            action:
                decision.action === 'fail'
                    ? 'conflict'
                    : decision.action === 'create'
                      ? 'would-create'
                      : 'would-skip',
        })
    }
    const conflicts = draft.summary.failed
    const status =
        conflicts > 0
            ? 'failed'
            : draft.summary.skipped > 0
              ? 'partial'
              : 'success'
    return {
        status,
        dryRun: true,
        projectId: draft.projectId,
        projectName: draft.projectName,
        projectCreated: false,
        summary: draft.summary,
        resources: draft.resources,
        requiredSecrets: draft.requiredSecrets,
        errors:
            conflicts > 0
                ? [
                      {
                          message:
                              'The target already has resources with the same names. Choose skip or rename to preview an import that proceeds.',
                      },
                  ]
                : [],
    }
}

function maxServices(settings: unknown): number {
    const value =
        typeof settings === 'object' && settings !== null
            ? (settings as Record<string, unknown>).maxServicesPerProject
            : undefined
    return typeof value === 'number' && Number.isFinite(value) && value > 0
        ? Math.floor(value)
        : DEFAULT_MAX_SERVICES_PER_PROJECT
}

function cleanResourceLimits(
    limits: ProjectTransferServiceDocument['runtime']['resourceLimits']
): Record<string, unknown> | null {
    if (limits === null) return null
    const { memory, cpu, reservations } = limits
    return {
        ...(memory === undefined ? {} : { memory }),
        ...(cpu === undefined ? {} : { cpu }),
        ...(reservations === undefined ? {} : { reservations }),
    }
}

function buildServiceCreate(input: {
    document: ProjectTransferDocument
    service: ProjectTransferServiceDocument
    projectId: string
    name: string
    parentId: string | null
}) {
    const { service, document } = input
    const requiredSecrets = document.requiredSecrets
        .filter(
            (secret) =>
                secret.resource === 'service' &&
                secret.resourceKey === service.key
        )
        .map((secret) => secret.key)
    const builderConfig = {
        ...(service.builder.config ?? {}),
        ...(service.volumes.length === 0 ? {} : { volumes: service.volumes }),
        ...(service.legacyVolumeMounts.length === 0
            ? {}
            : { volumeMounts: service.legacyVolumeMounts }),
    }
    const metadata = {
        ...(service.runtime.metadata ?? {}),
        ...(requiredSecrets.length === 0
            ? {}
            : {
                  customData: {
                      ...((service.runtime.metadata?.customData as
                          Record<string, unknown> | undefined) ?? {}),
                      requiredSecrets,
                  },
              }),
    }
    // A URL password was replaced by the placeholder. Importing the literal
    // latter would deploy a password named REQUIRED_SECRET; leave the variable
    // out and keep it on the required-secrets report instead.
    const environmentVariables = Object.fromEntries(
        Object.entries(service.environment.values).filter(
            ([, value]) => !value.includes(PROJECT_TRANSFER_SECRET_PLACEHOLDER)
        )
    )
    return {
        projectId: input.projectId,
        name: input.name,
        description: service.description,
        type: service.type,
        providerId: service.source.providerId,
        providerConfig: service.source.config as never,
        builderId: service.builder.runnerId,
        builderConfig: builderConfig as never,
        port: service.runtime.port,
        processes: service.runtime.processes as never,
        portMappings: service.runtime.portMappings as never,
        sidecars: service.runtime.sidecars as never,
        configFiles: service.runtime.configFiles as never,
        replicas: service.runtime.replicas,
        restartPolicy: service.runtime.restartPolicy as never,
        resourceLimits: cleanResourceLimits(
            service.runtime.resourceLimits
        ) as never,
        healthCheckPath: service.runtime.healthCheckPath,
        healthCheckInterval: service.runtime.healthCheckInterval ?? 30,
        healthCheckTimeout: service.runtime.healthCheckTimeout ?? 10,
        healthCheckRetries: service.runtime.healthCheckRetries ?? 3,
        healthCheckMethod: service.runtime.healthCheckMethod,
        healthCheckScheme: service.runtime.healthCheckScheme,
        healthCheckHost: service.runtime.healthCheckHost ?? '127.0.0.1',
        healthCheckPort: service.runtime.healthCheckPort,
        healthCheckStartPeriod: service.runtime.healthCheckStartPeriod ?? 0,
        healthCheckExpectedStatus: service.runtime.healthCheckExpectedStatus,
        healthCheckExpectedText: service.runtime.healthCheckExpectedText,
        healthCheckCommand: service.runtime.healthCheckCommand,
        deploymentRetention: service.runtime.deploymentRetention as never,
        customDomains: service.runtime.customDomains,
        network: service.runtime.network as never,
        implementsContract: service.runtime.implementsContract as never,
        preview: service.runtime.preview as never,
        metadata: metadata as never,
        environmentVariables,
        environmentVariableScopes: service.environment.scopes as never,
        parentId: input.parentId,
    }
}

/**
 * Export, import, clone and move (FEAT-089).
 *
 * Import runs in ONE `ProjectDb` transaction. Project, environment and service
 * rows go through the same stores the dashboard uses (`ProjectStore.create`,
 * `ProjectStore.createEnvironment`, `ServiceStore.create`), so their validation
 * and outbox rows are the real ones; the transaction adds the all-or-nothing
 * boundary the individual routes do not need. A failure rolls the whole project
 * back and the report says no rows were created.
 */
export class ProjectTransferServiceImpl {
    exportProject(projectId: string, actorId: string, format: 'json' | 'yaml') {
        return Effect.gen({ self: this }, function* () {
            yield* Effect.gen(function* () {
                const access = yield* ProjectAccessService
                yield* access.assertProjectAccess(
                    projectId,
                    actorId,
                    projectRules.rolesFor('read')
                )
            })
            const repository = yield* ProjectTransferRepository
            const snapshot = yield* repository.readSnapshot(projectId)
            const document = buildProjectTransferDocument({ snapshot })
            const serialized = serializeProjectTransferDocument(
                document,
                format
            )
            if (
                Buffer.byteLength(serialized.content, 'utf8') >
                2 * 1024 * 1024
            ) {
                return yield* Effect.fail(
                    new ProjectInvalid({
                        reason: 'The exported document exceeds 2 MiB. Remove unused schedules or services before exporting.',
                    })
                )
            }
            return {
                ...serialized,
                schemaVersion: document.schemaVersion,
                checksum: document.checksum,
                exportedAt: document.exportedAt,
            }
        })
    }

    previewImport(input: ProjectTransferImportInput, actorId: string) {
        return Effect.gen({ self: this }, function* () {
            const document = yield* parseContent(input.content)
            if (input.targetProjectId !== undefined) {
                const access = yield* ProjectAccessService
                yield* access.assertProjectAccess(
                    input.targetProjectId,
                    actorId,
                    projectRules.rolesFor('read')
                )
            }
            const existing =
                input.targetProjectId === undefined
                    ? EMPTY_EXISTING
                    : yield* this.existingNames(input.targetProjectId)
            const plan = planImport({
                document,
                existing,
                policy: input.conflictPolicy,
                allowFail: true,
            })
            const draft = emptyDraft(
                input.targetProjectName ?? document.project.name
            )
            draft.projectId = input.targetProjectId ?? null
            for (const secret of document.requiredSecrets) {
                addSecret(draft, secret)
            }
            return previewReport(draft, document, plan)
        })
    }

    importProject(input: ProjectTransferImportInput, actorId: string) {
        return Effect.gen({ self: this }, function* () {
            const document = yield* parseContent(input.content)
            if (input.targetProjectId !== undefined) {
                const access = yield* ProjectAccessService
                yield* access.assertProjectAccess(
                    input.targetProjectId,
                    actorId,
                    projectRules.rolesFor('manage')
                )
            }
            if (input.dryRun) {
                return yield* this.previewImport(input, actorId)
            }
            return yield* this.runImport(
                document,
                {
                    targetProjectId: input.targetProjectId,
                    conflictPolicy: input.conflictPolicy,
                },
                actorId
            )
        })
    }

    cloneProject(
        sourceProjectId: string,
        input: {
            name?: string
            targetProjectId?: string
            conflictPolicy: ProjectTransferConflictPolicy
            domainSuffix?: string
            serviceIds?: readonly string[]
            serviceNames?: readonly string[]
        },
        actorId: string
    ) {
        return Effect.gen({ self: this }, function* () {
            const access = yield* ProjectAccessService
            yield* access.assertProjectAccess(
                sourceProjectId,
                actorId,
                projectRules.rolesFor('read')
            )
            if (input.targetProjectId !== undefined) {
                yield* access.assertProjectAccess(
                    input.targetProjectId,
                    actorId,
                    projectRules.rolesFor('manage')
                )
            }
            const repository = yield* ProjectTransferRepository
            const snapshot = yield* repository.readSnapshot(sourceProjectId)
            const document = buildProjectTransferDocument({
                snapshot,
                ...(input.serviceIds === undefined ||
                input.serviceIds.length === 0
                    ? {}
                    : { includeServiceIds: new Set(input.serviceIds) }),
                ...(input.serviceNames === undefined ||
                input.serviceNames.length === 0
                    ? {}
                    : { includeServiceNames: new Set(input.serviceNames) }),
                ...(input.domainSuffix === undefined
                    ? {}
                    : { domainSuffix: input.domainSuffix }),
            })
            const named = sealProjectTransferDocument({
                ...document,
                project: {
                    ...document.project,
                    name: input.name ?? `${document.project.name} copy`,
                },
            })
            return yield* this.runImport(
                named,
                {
                    targetProjectId: input.targetProjectId,
                    conflictPolicy: input.conflictPolicy,
                },
                actorId
            )
        })
    }

    moveService(
        serviceId: string,
        input: {
            targetProjectId: string
            targetGroupId?: string
            conflictPolicy: ProjectTransferConflictPolicy
        },
        actorId: string
    ) {
        return Effect.gen({ self: this }, function* () {
            const repository = yield* ProjectTransferRepository
            const service = yield* repository.findServiceRow(serviceId)
            if (!service) {
                return yield* Effect.fail(
                    new ResourceNotFound({ entity: 'Service', id: serviceId })
                )
            }
            const sourceProjectId = service.projectId
            const access = yield* ProjectAccessService
            yield* access.assertProjectAccess(
                sourceProjectId,
                actorId,
                projectRules.rolesFor('manage')
            )
            yield* access.assertProjectAccess(
                input.targetProjectId,
                actorId,
                projectRules.rolesFor('manage')
            )
            const sourceProject = yield* repository.projectById(sourceProjectId)
            const targetProject = yield* repository.projectById(
                input.targetProjectId
            )
            if (!sourceProject || !targetProject) {
                return yield* Effect.fail(
                    new ResourceNotFound({
                        entity: 'Project',
                        id: !targetProject
                            ? input.targetProjectId
                            : sourceProjectId,
                    })
                )
            }
            if (sourceProject.ownerId !== targetProject.ownerId) {
                return yield* Effect.fail(
                    new ProjectForbidden({
                        reason: 'A service cannot move between owners. Both projects must belong to the same owner.',
                    })
                )
            }
            const targetGroup = yield* this.targetGroup({
                targetProjectId: input.targetProjectId,
                ownerId: sourceProject.ownerId,
                projectName: targetProject.name,
                ...(input.targetGroupId === undefined
                    ? {}
                    : { targetGroupId: input.targetGroupId }),
            })
            const subtree = yield* this.serviceSubtree(serviceId)
            const moving = [
                service,
                ...subtree.filter((row) => row.id !== serviceId),
            ]
            const existingNames = yield* repository.listServiceNames(
                input.targetProjectId
            )
            const decisions = this.planMoveNames({
                services: moving,
                existingNames,
                policy: input.conflictPolicy,
            })
            if (decisions.fail) {
                return yield* Effect.fail(
                    new ProjectConflict({
                        reason: 'A service in this subtree already owns a name in the target project.',
                    })
                )
            }
            if (decisions.skip) {
                const draft = emptyDraft(targetProject.name)
                draft.projectId = targetProject.id
                record(draft, {
                    kind: 'service',
                    sourceKey: service.id,
                    sourceName: service.name,
                    targetId: null,
                    targetName: service.name,
                    action: 'skipped',
                    reason: 'A service with this name already exists in the target.',
                })
                return finish(draft)
            }
            const database = yield* ProjectDb
            const draft = emptyDraft(targetProject.name)
            draft.projectId = targetProject.id
            return yield* database
                .transaction(
                    Effect.gen({ self: this }, function* () {
                        const targetEnvironments =
                            yield* repository.listEnvironments(
                                input.targetProjectId
                            )
                        yield* repository.setServicesProject(
                            moving.map((row) => row.id),
                            input.targetProjectId
                        )
                        yield* repository.moveService({
                            serviceId,
                            projectId: input.targetProjectId,
                            groupId: targetGroup.id,
                            ...(decisions.rootName === service.name
                                ? {}
                                : { name: decisions.rootName }),
                        })
                        for (const row of moving) {
                            if (row.id === serviceId) continue
                            const name = decisions.names.get(row.id)
                            yield* repository.moveService({
                                serviceId: row.id,
                                projectId: input.targetProjectId,
                                groupId: targetGroup.id,
                                ...(name === undefined || name === row.name
                                    ? {}
                                    : { name }),
                            })
                        }
                        yield* repository.remapServiceEnvironmentLinks(
                            moving.map((row) => row.id),
                            targetEnvironments
                        )
                        yield* repository.remapServiceEnvironmentVariables(
                            moving.map((row) => row.id),
                            targetEnvironments
                        )
                        yield* repository.pruneCrossProjectDependencies(
                            moving.map((row) => row.id),
                            input.targetProjectId
                        )
                        yield* repository.deleteServiceDomainMappings(
                            moving.map((row) => row.id)
                        )
                        for (const row of moving) {
                            record(draft, {
                                kind: 'service',
                                sourceKey: row.id,
                                sourceName: row.name,
                                targetId: row.id,
                                targetName:
                                    decisions.names.get(row.id) ?? row.name,
                                action: decisions.renamed.has(row.id)
                                    ? 'renamed'
                                    : 'updated',
                            })
                        }
                        return finish(draft)
                    })
                )
                .pipe(
                    Effect.catch((error) =>
                        isDomainFailure(error)
                            ? Effect.succeed(failedReport(draft, error))
                            : Effect.fail(error)
                    )
                )
        })
    }

    moveGroup(
        groupId: string,
        input: {
            targetProjectId: string
            targetGroupId?: string
            conflictPolicy: ProjectTransferConflictPolicy
        },
        actorId: string
    ) {
        return Effect.gen({ self: this }, function* () {
            const repository = yield* ProjectTransferRepository
            const group = yield* repository.findGroup(groupId)
            if (!group) {
                return yield* Effect.fail(
                    new ResourceNotFound({ entity: 'Group', id: groupId })
                )
            }
            if (group.projectId !== null) {
                return yield* Effect.fail(
                    new ProjectInvalid({
                        reason: 'A project group represents the project itself and cannot be moved. Move its services or child groups instead.',
                    })
                )
            }
            const sourceProjectId = yield* repository.projectOfGroup(
                groupId,
                group.ownerId
            )
            if (sourceProjectId === null) {
                return yield* Effect.fail(
                    new ProjectInvalid({
                        reason: 'This group is not inside a project.',
                    })
                )
            }
            const access = yield* ProjectAccessService
            yield* access.assertProjectAccess(
                sourceProjectId,
                actorId,
                projectRules.rolesFor('manage')
            )
            yield* access.assertProjectAccess(
                input.targetProjectId,
                actorId,
                projectRules.rolesFor('manage')
            )
            const targetProject = yield* repository.projectById(
                input.targetProjectId
            )
            if (!targetProject) {
                return yield* Effect.fail(
                    new ResourceNotFound({
                        entity: 'Project',
                        id: input.targetProjectId,
                    })
                )
            }
            if (targetProject.ownerId !== group.ownerId) {
                return yield* Effect.fail(
                    new ProjectForbidden({
                        reason: 'A group cannot move between owners. Both projects must belong to the same owner.',
                    })
                )
            }
            const targetGroup = yield* this.targetGroup({
                targetProjectId: input.targetProjectId,
                ownerId: group.ownerId,
                projectName: targetProject.name,
                ...(input.targetGroupId === undefined
                    ? {}
                    : { targetGroupId: input.targetGroupId }),
            })
            const groupTree = yield* repository.groupTree(
                group.ownerId,
                groupId
            )
            const groupIds = new Set(groupTree.map((row) => row.id))
            if (
                input.targetGroupId !== undefined &&
                groupIds.has(input.targetGroupId)
            ) {
                return yield* Effect.fail(
                    new ProjectInvalid({
                        reason: 'A group cannot move inside itself.',
                    })
                )
            }
            const siblingSlugs = yield* repository.childGroupSlugs(
                targetGroup.id
            )
            const groupDecision = decideName({
                desired: group.slug,
                taken: siblingSlugs,
                policy: input.conflictPolicy,
                reusable: false,
            })
            if (groupDecision.action === 'fail') {
                return yield* Effect.fail(
                    new ProjectConflict({
                        reason: `A group with the slug '${groupDecision.slug}' already exists in the target.`,
                    })
                )
            }
            if (groupDecision.action === 'skip') {
                const draft = emptyDraft(targetProject.name)
                draft.projectId = targetProject.id
                record(draft, {
                    kind: 'group',
                    sourceKey: group.id,
                    sourceName: group.name,
                    targetId: null,
                    targetName: group.name,
                    action: 'skipped',
                    reason: 'A group with this slug already exists in the target.',
                })
                return finish(draft)
            }
            const servicesInTree =
                yield* repository.listServicesInGroupTree(groupId)
            const existingNames = yield* repository.listServiceNames(
                input.targetProjectId
            )
            const decisions = this.planMoveNames({
                services: servicesInTree,
                existingNames,
                policy: input.conflictPolicy,
            })
            if (decisions.fail) {
                return yield* Effect.fail(
                    new ProjectConflict({
                        reason: 'A service in this group already owns a name in the target project.',
                    })
                )
            }
            if (decisions.skip) {
                const draft = emptyDraft(targetProject.name)
                draft.projectId = targetProject.id
                record(draft, {
                    kind: 'group',
                    sourceKey: group.id,
                    sourceName: group.name,
                    targetId: null,
                    targetName: group.name,
                    action: 'skipped',
                    reason: 'A service in this group already owns a name in the target.',
                })
                return finish(draft)
            }
            const database = yield* ProjectDb
            const draft = emptyDraft(targetProject.name)
            draft.projectId = targetProject.id
            return yield* database
                .transaction(
                    Effect.gen({ self: this }, function* () {
                        const targetEnvironments =
                            yield* repository.listEnvironments(
                                input.targetProjectId
                            )
                        if (groupDecision.action === 'rename') {
                            yield* repository.updateGroupIdentity(group.id, {
                                name: group.name,
                                slug: groupDecision.slug,
                            })
                        }
                        yield* repository.updateGroupParent(
                            group.id,
                            targetGroup.id
                        )
                        const serviceIds = servicesInTree.map((row) => row.id)
                        yield* repository.setServicesProject(
                            serviceIds,
                            input.targetProjectId
                        )
                        for (const row of servicesInTree) {
                            const name = decisions.names.get(row.id)
                            if (name !== undefined && name !== row.name) {
                                yield* repository.updateServiceName(
                                    row.id,
                                    name
                                )
                            }
                        }
                        yield* repository.remapServiceEnvironmentLinks(
                            serviceIds,
                            targetEnvironments
                        )
                        yield* repository.remapServiceEnvironmentVariables(
                            serviceIds,
                            targetEnvironments
                        )
                        yield* repository.pruneCrossProjectDependencies(
                            serviceIds,
                            input.targetProjectId
                        )
                        yield* repository.deleteServiceDomainMappings(
                            serviceIds
                        )
                        record(draft, {
                            kind: 'group',
                            sourceKey: group.id,
                            sourceName: group.name,
                            targetId: group.id,
                            targetName: group.name,
                            action:
                                groupDecision.action === 'rename'
                                    ? 'renamed'
                                    : 'updated',
                        })
                        for (const row of servicesInTree) {
                            record(draft, {
                                kind: 'service',
                                sourceKey: row.id,
                                sourceName: row.name,
                                targetId: row.id,
                                targetName:
                                    decisions.names.get(row.id) ?? row.name,
                                action: decisions.renamed.has(row.id)
                                    ? 'renamed'
                                    : 'updated',
                            })
                        }
                        return finish(draft)
                    })
                )
                .pipe(
                    Effect.catch((error) =>
                        isDomainFailure(error)
                            ? Effect.succeed(failedReport(draft, error))
                            : Effect.fail(error)
                    )
                )
        })
    }

    // ========================================
    // INTERNALS
    // ========================================

    private existingNames(projectId: string) {
        return Effect.gen(function* () {
            const repository = yield* ProjectTransferRepository
            const projectGroup = yield* repository.findProjectGroup(projectId)
            const groupSlugsByParent = new Map<string, Set<string>>()
            if (projectGroup !== null) {
                groupSlugsByParent.set(
                    'project-root',
                    yield* repository.childGroupSlugs(projectGroup.id)
                )
            }
            return {
                groupSlugsByParent,
                serviceNames: yield* repository.listServiceNames(projectId),
                scheduleNamesByService:
                    yield* repository.scheduleNamesByProject(projectId),
                domainNames: yield* repository.listDomainNames(projectId),
                environmentNames: new Set(
                    (yield* repository.listEnvironments(projectId)).map(
                        (environment) => environment.name
                    )
                ),
            }
        })
    }

    private runImport(
        document: ProjectTransferDocument,
        options: {
            targetProjectId?: string
            conflictPolicy: ProjectTransferConflictPolicy
        },
        actorId: string
    ) {
        return Effect.gen({ self: this }, function* () {
            const database = yield* ProjectDb
            const draft = emptyDraft(document.project.name)
            draft.projectId = options.targetProjectId ?? null
            for (const secret of document.requiredSecrets) {
                addSecret(draft, secret)
            }
            return yield* database
                .transaction(
                    Effect.gen({ self: this }, function* () {
                        const repository = yield* ProjectTransferRepository
                        const projects = yield* ProjectStore
                        const services = yield* ServiceStore
                        const variables = yield* EnvironmentVariableStore

                        let project:
                            | {
                                  id: string
                                  name: string
                                  ownerId: string
                                  settings: unknown
                              }
                            | undefined
                        if (options.targetProjectId !== undefined) {
                            const row = yield* repository.projectById(
                                options.targetProjectId
                            )
                            if (!row) {
                                return yield* Effect.fail(
                                    new ResourceNotFound({
                                        entity: 'Project',
                                        id: options.targetProjectId,
                                    })
                                )
                            }
                            project = row
                            record(draft, {
                                kind: 'project',
                                sourceKey: options.targetProjectId,
                                sourceName: row.name,
                                targetId: row.id,
                                targetName: row.name,
                                action: 'reused',
                            })
                            record(draft, {
                                kind: 'project-settings',
                                sourceKey: null,
                                sourceName: 'Project settings',
                                targetId: row.id,
                                targetName: row.name,
                                action: 'skipped',
                                reason: 'The existing project keeps its settings.',
                            })
                        } else {
                            // A transfer installs a project for the target owner;
                            // it inherits that owner's plan rather than silently
                            // downgrading the account to free.
                            const ownerPlanId =
                                yield* projects.findOwnerPlanId(actorId)
                            const created = yield* projects.create({
                                name: document.project.name,
                                description: document.project.description,
                                baseDomain: document.project.baseDomain,
                                network: document.project.network,
                                planId: ownerPlanId ?? 'free',
                                settings: document.project.settings,
                                ownerId: actorId,
                            })
                            project = created
                            draft.projectCreated = true
                            draft.projectId = created.id
                            record(draft, {
                                kind: 'project',
                                sourceKey: null,
                                sourceName: created.name,
                                targetId: created.id,
                                targetName: created.name,
                                action: 'created',
                            })
                            if (
                                Object.keys(document.project.settings).length >
                                0
                            ) {
                                record(draft, {
                                    kind: 'project-settings',
                                    sourceKey: null,
                                    sourceName: 'Project settings',
                                    targetId: created.id,
                                    targetName: created.name,
                                    action: 'created',
                                })
                            }
                        }
                        draft.projectName = project.name
                        draft.projectId = project.id

                        const projectGroup =
                            yield* repository.ensureProjectGroup(
                                project.id,
                                project.ownerId,
                                project.name
                            )

                        // ── Groups ───────────────────────────────────────
                        const groupTargets = new Map<string, string>()
                        const groupRoot = document.groups.find(
                            (group) => group.projectRoot
                        )
                        for (const group of orderGroups(document)) {
                            if (group.projectRoot) {
                                groupTargets.set(group.key, projectGroup.id)
                                record(draft, {
                                    kind: 'group',
                                    sourceKey: group.key,
                                    sourceName: group.name,
                                    targetId: projectGroup.id,
                                    targetName: projectGroup.name,
                                    action: 'reused',
                                })
                                if (draft.projectCreated) {
                                    yield* repository.addGroupSettings(
                                        projectGroup.id,
                                        group.settings,
                                        'skip'
                                    )
                                    yield* repository.addGroupAllows(
                                        projectGroup.id,
                                        group.allows
                                    )
                                }
                                continue
                            }
                            const parentKey = group.parentKey
                            const parentTarget =
                                parentKey === null ||
                                parentKey === groupRoot?.key
                                    ? projectGroup.id
                                    : (groupTargets.get(parentKey) ??
                                      projectGroup.id)
                            const taken =
                                yield* repository.childGroupSlugs(parentTarget)
                            const decision = decideName({
                                desired: group.slug,
                                taken,
                                policy: options.conflictPolicy,
                                reusable: true,
                            })
                            if (decision.action === 'fail') {
                                return yield* Effect.fail(
                                    new ProjectConflict({
                                        reason: `A group named '${group.name}' already exists in the target.`,
                                    })
                                )
                            }
                            if (decision.action === 'reuse') {
                                const existing =
                                    yield* repository.childGroupBySlug(
                                        parentTarget,
                                        decision.slug
                                    )
                                if (!existing) {
                                    return yield* Effect.fail(
                                        new ProjectConflict({
                                            reason: `The group '${group.name}' could not be resolved.`,
                                        })
                                    )
                                }
                                groupTargets.set(group.key, existing.id)
                                record(draft, {
                                    kind: 'group',
                                    sourceKey: group.key,
                                    sourceName: group.name,
                                    targetId: existing.id,
                                    targetName: existing.name,
                                    action: 'reused',
                                })
                                continue
                            }
                            const created = yield* repository.createGroup({
                                ownerId: project.ownerId,
                                parentId: parentTarget,
                                projectId: null,
                                name: group.name,
                                slug: decision.slug,
                                description: group.description,
                            })
                            groupTargets.set(group.key, created.id)
                            yield* repository.addGroupSettings(
                                created.id,
                                group.settings,
                                'fail'
                            )
                            yield* repository.addGroupAllows(
                                created.id,
                                group.allows
                            )
                            yield* repository.addGroupEnvironments(
                                created.id,
                                group.environments
                            )
                            if (group.blueprint) {
                                yield* repository.upsertGroupBlueprint(
                                    created.id,
                                    group.blueprint
                                )
                            }
                            record(draft, {
                                kind: 'group',
                                sourceKey: group.key,
                                sourceName: group.name,
                                targetId: created.id,
                                targetName: created.name,
                                action:
                                    decision.action === 'rename'
                                        ? 'renamed'
                                        : 'created',
                            })
                        }

                        // ── Environments ────────────────────────────────
                        const environmentRows =
                            yield* repository.listEnvironments(project.id)
                        const environmentByName = new Map<
                            string,
                            { id: string; name: string }
                        >(
                            environmentRows.map((environment) => [
                                environment.name,
                                {
                                    id: environment.id,
                                    name: environment.name,
                                },
                            ])
                        )
                        for (const environment of document.environments) {
                            let row = environmentByName.get(environment.name)
                            if (row === undefined) {
                                const created =
                                    yield* projects.createEnvironment({
                                        projectId: project.id,
                                        name: environment.name,
                                        kind: environment.kind,
                                        // Legacy enum for back-compat readers.
                                        type: legacyEnvironmentType(
                                            environment.name,
                                            environment.kind
                                        ),
                                        description: environment.description,
                                        rules: environment.rules,
                                        trigger: environment.trigger,
                                        domainConfig: environment.domainConfig,
                                        deploymentConfig:
                                            environment.deploymentConfig,
                                        metadata: environment.metadata,
                                        requireApproval:
                                            environment.requireApproval,
                                        createdBy: actorId,
                                    })
                                row = {
                                    id: created.id,
                                    name: created.name,
                                }
                                environmentByName.set(environment.name, row)
                                record(draft, {
                                    kind: 'environment',
                                    sourceKey: environment.key,
                                    sourceName: environment.name,
                                    targetId: created.id,
                                    targetName: created.name,
                                    action: 'created',
                                })
                            } else {
                                if (draft.projectCreated) {
                                    yield* repository.updateEnvironmentFromDocument(
                                        row.id,
                                        {
                                            id: row.id,
                                            kind: environment.kind,
                                            description:
                                                environment.description,
                                            rules: environment.rules,
                                            trigger: environment.trigger,
                                            domainConfig:
                                                environment.domainConfig,
                                            deploymentConfig:
                                                environment.deploymentConfig,
                                            metadata:
                                                environment.metadata ?? null,
                                            requireApproval:
                                                environment.requireApproval,
                                        }
                                    )
                                }
                                record(draft, {
                                    kind: 'environment',
                                    sourceKey: environment.key,
                                    sourceName: environment.name,
                                    targetId: row.id,
                                    targetName: row.name,
                                    action: 'reused',
                                })
                            }
                            const existingKeys =
                                yield* repository.existingEnvironmentVariables(
                                    row.id
                                )
                            for (const [key, value] of Object.entries(
                                environment.variables?.values ?? {}
                            )) {
                                if (existingKeys.has(key)) {
                                    record(draft, {
                                        kind: 'variable',
                                        sourceKey: `${environment.key}.${key}`,
                                        sourceName: key,
                                        targetId: row.id,
                                        targetName: key,
                                        action: 'reused',
                                    })
                                    continue
                                }
                                if (
                                    value.includes(
                                        PROJECT_TRANSFER_SECRET_PLACEHOLDER
                                    )
                                ) {
                                    addSecret(draft, {
                                        resource: 'environment',
                                        resourceKey: environment.key,
                                        key,
                                        value: PROJECT_TRANSFER_SECRET_PLACEHOLDER,
                                    })
                                    continue
                                }
                                yield* variables.create(
                                    row.id,
                                    {
                                        key,
                                        value,
                                        isSecret: false,
                                        description: null,
                                    },
                                    actorId
                                )
                                record(draft, {
                                    kind: 'variable',
                                    sourceKey: `${environment.key}.${key}`,
                                    sourceName: key,
                                    targetId: row.id,
                                    targetName: key,
                                    action: 'created',
                                })
                            }
                            for (const secret of environment.variables
                                ?.secrets ?? []) {
                                addSecret(draft, {
                                    resource: 'environment',
                                    resourceKey: environment.key,
                                    key: secret.key,
                                    value: secret.value,
                                })
                            }
                        }

                        // ── Quota ───────────────────────────────────────
                        const existingCount = yield* repository.countServices(
                            project.id
                        )
                        const policy = maxServices(project.settings)
                        if (existingCount + document.services.length > policy) {
                            return yield* Effect.fail(
                                new ProjectInvalid({
                                    reason: `Project service quota reached: ${String(existingCount)} of ${String(policy)} services exist and this import adds ${String(document.services.length)}.`,
                                })
                            )
                        }

                        // ── Services ────────────────────────────────────
                        const serviceTargets = new Map<string, string>()
                        const skippedServices = new Set<string>()
                        const takenNames = yield* repository.listServiceNames(
                            project.id
                        )
                        const groupedServiceNames = new Set(takenNames)
                        for (const service of orderServices(document)) {
                            if (
                                service.parentKey !== null &&
                                !serviceTargets.has(service.parentKey)
                            ) {
                                skippedServices.add(service.key)
                                record(draft, {
                                    kind: 'service',
                                    sourceKey: service.key,
                                    sourceName: service.name,
                                    targetId: null,
                                    targetName: service.name,
                                    action: 'skipped',
                                    reason: 'Its parent service was skipped or renamed out of the import.',
                                })
                                continue
                            }
                            const decision = decideName({
                                desired: service.name,
                                taken: groupedServiceNames,
                                policy: options.conflictPolicy,
                                reusable: false,
                            })
                            if (decision.action === 'fail') {
                                return yield* Effect.fail(
                                    new ProjectConflict({
                                        reason: `A service named '${service.name}' already exists in the target.`,
                                    })
                                )
                            }
                            if (decision.action === 'skip') {
                                skippedServices.add(service.key)
                                record(draft, {
                                    kind: 'service',
                                    sourceKey: service.key,
                                    sourceName: service.name,
                                    targetId: null,
                                    targetName: service.name,
                                    action: 'skipped',
                                    reason: 'A service with this name already exists in the target.',
                                })
                                continue
                            }
                            const groupTarget =
                                service.groupKey === null
                                    ? projectGroup.id
                                    : (groupTargets.get(service.groupKey) ??
                                      projectGroup.id)
                            if (
                                service.runtime.traefikConfig !== null ||
                                service.runtime.resourceLimits?.storage !==
                                    undefined
                            ) {
                                return yield* Effect.fail(
                                    new ProjectInvalid({
                                        reason: `Service '${service.name}' carries traefikConfig or resourceLimits.storage, which no runner reads. Remove the field and export again.`,
                                    })
                                )
                            }
                            const parentId =
                                service.parentKey === null
                                    ? null
                                    : (serviceTargets.get(service.parentKey) ??
                                      null)
                            const createInput = buildServiceCreate({
                                document,
                                service,
                                projectId: project.id,
                                name: decision.name,
                                parentId,
                            })
                            const issues = serviceConfigIssues({
                                providerId: createInput.providerId,
                                providerConfig: createInput.providerConfig,
                                builderId: createInput.builderId,
                                builderConfig: createInput.builderConfig,
                                processes: createInput.processes,
                                portMappings: createInput.portMappings,
                                sidecars: createInput.sidecars,
                                configFiles: createInput.configFiles,
                                patches: undefined,
                                children: [],
                            })
                            if (issues.length > 0) {
                                return yield* Effect.fail(
                                    new ProjectInvalid({
                                        reason: describeServiceConfigIssues(
                                            issues
                                        ),
                                    })
                                )
                            }
                            const created = yield* services.create(
                                createInput,
                                actorId
                            )
                            yield* repository.setServiceGroup(
                                created.id,
                                groupTarget
                            )
                            serviceTargets.set(service.key, created.id)
                            groupedServiceNames.add(decision.name)
                            record(draft, {
                                kind: 'service',
                                sourceKey: service.key,
                                sourceName: service.name,
                                targetId: created.id,
                                targetName: decision.name,
                                action:
                                    decision.action === 'rename'
                                        ? 'renamed'
                                        : 'created',
                            })

                            // Schedules
                            const scheduleNames =
                                yield* repository.listScheduleNames(created.id)
                            for (const schedule of service.schedules) {
                                const scheduleDecision = decideName({
                                    desired: schedule.name,
                                    taken: scheduleNames,
                                    policy: options.conflictPolicy,
                                    reusable: false,
                                })
                                if (scheduleDecision.action === 'fail') {
                                    return yield* Effect.fail(
                                        new ProjectConflict({
                                            reason: `Service '${decision.name}' already has a schedule named '${schedule.name}'.`,
                                        })
                                    )
                                }
                                if (scheduleDecision.action === 'skip') {
                                    record(draft, {
                                        kind: 'schedule',
                                        sourceKey: `${service.key}.${schedule.name}`,
                                        sourceName: schedule.name,
                                        targetId: null,
                                        targetName: schedule.name,
                                        action: 'skipped',
                                        reason: 'The service already has this schedule.',
                                    })
                                    continue
                                }
                                yield* repository.insertSchedules(created.id, [
                                    {
                                        ...schedule,
                                        name: scheduleDecision.name,
                                    },
                                ])
                                scheduleNames.add(scheduleDecision.name)
                                record(draft, {
                                    kind: 'schedule',
                                    sourceKey: `${service.key}.${schedule.name}`,
                                    sourceName: schedule.name,
                                    targetId: created.id,
                                    targetName: scheduleDecision.name,
                                    action:
                                        scheduleDecision.action === 'rename'
                                            ? 'renamed'
                                            : 'created',
                                })
                            }

                            // Environment links
                            for (const environmentName of service.environments) {
                                const environment =
                                    environmentByName.get(environmentName)
                                if (environment === undefined) {
                                    record(draft, {
                                        kind: 'service-environment',
                                        sourceKey: `${service.key}.${environmentName}`,
                                        sourceName: environmentName,
                                        targetId: null,
                                        targetName: environmentName,
                                        action: 'skipped',
                                        reason: 'The target has no environment with this name.',
                                    })
                                    continue
                                }
                                yield* projects.upsertServiceEnvironmentLink({
                                    serviceId: created.id,
                                    environmentId: environment.id,
                                    isEnabled: true,
                                })
                                record(draft, {
                                    kind: 'service-environment',
                                    sourceKey: `${service.key}.${environmentName}`,
                                    sourceName: environmentName,
                                    targetId: created.id,
                                    targetName: environmentName,
                                    action: 'created',
                                })
                            }
                        }

                        // ── Dependencies ───────────────────────────────
                        for (const service of document.services) {
                            const serviceId = serviceTargets.get(service.key)
                            if (serviceId === undefined) continue
                            for (const dependency of service.dependencies) {
                                const dependsOn = serviceTargets.get(
                                    dependency.serviceKey
                                )
                                if (dependsOn === undefined) {
                                    record(draft, {
                                        kind: 'dependency',
                                        sourceKey: `${service.key}.${dependency.serviceKey}`,
                                        sourceName: dependency.serviceKey,
                                        targetId: null,
                                        targetName: dependency.serviceKey,
                                        action: 'skipped',
                                        reason: 'The dependency target was skipped.',
                                    })
                                    continue
                                }
                                yield* repository.insertDependency(
                                    serviceId,
                                    dependsOn,
                                    dependency.required
                                )
                                record(draft, {
                                    kind: 'dependency',
                                    sourceKey: `${service.key}.${dependency.serviceKey}`,
                                    sourceName: dependency.serviceKey,
                                    targetId: serviceId,
                                    targetName: dependency.serviceKey,
                                    action: 'created',
                                })
                            }
                        }

                        // ── Domains ────────────────────────────────────
                        const existingDomains =
                            yield* repository.listProjectDomains(project.id)
                        const domainIds = new Map(
                            existingDomains.map((row) => [row.domain, row.id])
                        )
                        for (const domain of document.projectDomains) {
                            if (domainIds.has(domain.domain)) {
                                if (options.conflictPolicy === 'fail') {
                                    return yield* Effect.fail(
                                        new ProjectConflict({
                                            reason: `The domain '${domain.domain}' already exists in the target.`,
                                        })
                                    )
                                }
                                record(draft, {
                                    kind: 'project-domain',
                                    sourceKey: domain.domain,
                                    sourceName: domain.domain,
                                    targetId:
                                        domainIds.get(domain.domain) ?? null,
                                    targetName: domain.domain,
                                    action: 'skipped',
                                    reason: 'The domain already exists in the target.',
                                })
                                continue
                            }
                            const created =
                                yield* repository.insertProjectDomains(
                                    project.id,
                                    [
                                        {
                                            domain: domain.domain,
                                            isPrimary: domain.isPrimary,
                                            allowedSubdomains:
                                                domain.allowedSubdomains,
                                        },
                                    ]
                                )
                            for (const row of created) {
                                domainIds.set(row.domain, row.id)
                                record(draft, {
                                    kind: 'project-domain',
                                    sourceKey: domain.domain,
                                    sourceName: domain.domain,
                                    targetId: row.id,
                                    targetName: row.domain,
                                    action: 'created',
                                })
                            }
                        }

                        // ── Service domain mappings ────────────────────
                        for (const service of document.services) {
                            const serviceId = serviceTargets.get(service.key)
                            if (serviceId === undefined) continue
                            for (const domain of service.domains) {
                                const domainId = domainIds.get(domain.domain)
                                if (domainId === undefined) {
                                    record(draft, {
                                        kind: 'service-domain',
                                        sourceKey: `${service.key}.${domain.domain}`,
                                        sourceName: domain.domain,
                                        targetId: null,
                                        targetName: domain.domain,
                                        action: 'skipped',
                                        reason: 'The project domain was not imported.',
                                    })
                                    continue
                                }
                                yield* repository.insertServiceDomains([
                                    {
                                        serviceId,
                                        projectDomainId: domainId,
                                        subdomain: domain.subdomain,
                                        basePath: domain.basePath,
                                        isPrimary: domain.isPrimary,
                                        sslEnabled: domain.sslEnabled,
                                        sslProvider: domain.sslProvider,
                                    },
                                ])
                                record(draft, {
                                    kind: 'service-domain',
                                    sourceKey: `${service.key}.${domain.domain}`,
                                    sourceName: domain.domain,
                                    targetId: serviceId,
                                    targetName: domain.domain,
                                    action: 'created',
                                })
                            }
                        }

                        // ── Deployment rules ───────────────────────────
                        if (document.deploymentRules.length > 0) {
                            yield* repository.insertDeploymentRules(
                                project.id,
                                document.deploymentRules
                            )
                            for (const rule of document.deploymentRules) {
                                record(draft, {
                                    kind: 'deployment-rule',
                                    sourceKey: rule.name,
                                    sourceName: rule.name,
                                    targetId: project.id,
                                    targetName: rule.name,
                                    action: 'created',
                                })
                            }
                        }

                        return finish(draft)
                    })
                )
                .pipe(
                    Effect.catch((error) =>
                        isDomainFailure(error)
                            ? Effect.succeed(failedReport(draft, error))
                            : Effect.fail(error)
                    )
                )
        })
    }

    private targetGroup(input: {
        targetProjectId: string
        ownerId: string
        projectName: string
        targetGroupId?: string
    }) {
        return Effect.gen(function* () {
            const repository = yield* ProjectTransferRepository
            const projectGroup = yield* repository.ensureProjectGroup(
                input.targetProjectId,
                input.ownerId,
                input.projectName
            )
            if (input.targetGroupId === undefined) {
                return { id: projectGroup.id }
            }
            if (input.targetGroupId === projectGroup.id) {
                return { id: projectGroup.id }
            }
            const group = yield* repository.findGroup(input.targetGroupId)
            if (!group) {
                return yield* Effect.fail(
                    new ResourceNotFound({
                        entity: 'Group',
                        id: input.targetGroupId,
                    })
                )
            }
            const projectId = yield* repository.projectOfGroup(
                group.id,
                input.ownerId
            )
            if (projectId !== input.targetProjectId) {
                return yield* Effect.fail(
                    new ProjectInvalid({
                        reason: 'The target group is not inside the target project.',
                    })
                )
            }
            return { id: group.id }
        })
    }

    private serviceSubtree(serviceId: string) {
        return Effect.gen(function* () {
            const repository = yield* ProjectTransferRepository
            const descendants: { id: string; name: string }[] = []
            const queue = [serviceId]
            const seen = new Set<string>([serviceId])
            while (queue.length > 0) {
                const parent = queue.shift()
                if (parent === undefined) continue
                const children = yield* repository.listChildServices(parent)
                for (const child of children) {
                    if (seen.has(child.id)) continue
                    seen.add(child.id)
                    descendants.push({ id: child.id, name: child.name })
                    queue.push(child.id)
                }
            }
            return descendants
        })
    }

    private planMoveNames(input: {
        services: readonly { id: string; name: string }[]
        existingNames: ReadonlySet<string>
        policy: ProjectTransferConflictPolicy
    }): {
        names: Map<string, string>
        renamed: Set<string>
        rootName: string
        skip: boolean
        fail: boolean
    } {
        const names = new Map<string, string>()
        const renamed = new Set<string>()
        let skip = false
        let fail = false
        const taken = new Set(input.existingNames)
        let rootName = input.services[0]?.name ?? ''
        for (const [index, service] of input.services.entries()) {
            const decision = decideName({
                desired: service.name,
                taken,
                policy: input.policy,
                reusable: false,
            })
            if (decision.action === 'fail') fail = true
            if (decision.action === 'skip') skip = true
            if (index === 0) rootName = decision.name
            names.set(service.id, decision.name)
            if (decision.action === 'rename') renamed.add(service.id)
            if (decision.action !== 'fail' && decision.action !== 'skip') {
                taken.add(decision.name)
            }
        }
        return { names, renamed, rootName, skip, fail }
    }
}

function isDomainFailure(error: unknown): boolean {
    return (
        error instanceof ProjectConflict ||
        error instanceof ProjectInvalid ||
        error instanceof ProjectForbidden ||
        error instanceof ResourceNotFound
    )
}

function parseContent(
    content: string
): Effect.Effect<ProjectTransferDocument, ProjectInvalid> {
    return Effect.try({
        try: () => parseProjectTransferContent(content),
        catch: (error) =>
            error instanceof ProjectInvalid
                ? error
                : new ProjectInvalid({
                      reason:
                          error instanceof Error
                              ? error.message
                              : 'The document could not be read.',
                  }),
    })
}

export const projectTransferServiceLive = new ProjectTransferServiceImpl()

export class ProjectTransferService extends Context.Service<
    ProjectTransferService,
    ProjectTransferServiceImpl
>()('project/ProjectTransferService') {
    static readonly live: ProjectTransferServiceImpl =
        projectTransferServiceLive
}
