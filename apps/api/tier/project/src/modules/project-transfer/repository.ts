import { randomUUID } from 'node:crypto'

import { and, asc, desc, eq, inArray, isNull, or } from 'drizzle-orm'
import { Context, Effect } from 'effect'

import { githubDeploymentRules } from '@deployer/nest-schema/global/fleet/github-provider'
import {
    projects,
    services,
    serviceDependencies,
} from '@deployer/nest-schema/global/project/deployment'
import {
    projectDomains,
    serviceDomainMappings,
} from '@deployer/nest-schema/global/project/domain'
import {
    environmentVariables,
    environments,
    serviceEnvironments,
} from '@deployer/nest-schema/global/project/environment'
import type {
    GroupBlueprintRow,
    GroupEnvironmentRow,
    GroupRow,
    GroupSettingAllowRow,
    GroupSettingRow,
} from '@deployer/nest-schema/global/project/group'
import {
    groups,
    groupBlueprints,
    groupEnvironments,
    groupSettingAllows,
    groupSettings,
} from '@deployer/nest-schema/global/project/group'
import {
    serviceSchedules,
    type ScheduleStepDefinition,
} from '@deployer/nest-schema/global/runtime/schedule'
import { currentOrganizationId } from '@deployer/shared/core/modules/tenant/tenant-context'

import { ProjectDb } from '@project/core/database/project-db'

import { slugOf, uniqueSlug } from '../group/repositories/group.repository'
import { ProjectConflict } from '../project/domain/project.errors'
import { toDto } from '../service/repositories/service.repository'

import type {
    ProjectTransferSnapshot,
    TransferDeploymentRuleSnapshot,
    TransferGroupSnapshot,
    TransferScheduleSnapshot,
    TransferServiceSnapshot,
} from './document'

/**
 * The SQL behind export, import and move.
 *
 * Every write here runs on `ProjectDb`, so it joins the import's one transaction
 * (nested service/project writes become savepoints on the same connection). Reads
 * used only for a response may read the shared pool; reads used to plan a write
 * must go through `ProjectDb` so they see rows the same transaction just wrote.
 */
export class ProjectTransferRepositoryImpl {
    // ========================================
    // EXPORT
    // ========================================

    /** Everything one project's document needs, in the order the document reads it. */
    readSnapshot(projectId: string) {
        return Effect.gen(function* () {
            const database = yield* ProjectDb
            const project = yield* database.use((db) =>
                db
                    .select()
                    .from(projects)
                    .where(
                        and(
                            eq(projects.id, projectId),
                            eq(
                                projects.organizationId,
                                currentOrganizationId()
                            )
                        )
                    )
                    .limit(1)
            )
            const projectRow = project[0]
            if (!projectRow) {
                return yield* Effect.fail(
                    new ProjectConflict({ reason: 'Project not found' })
                )
            }

            const ownerGroups = yield* database.use((db) =>
                db
                    .select()
                    .from(groups)
                    .where(
                        and(
                            eq(groups.ownerId, projectRow.ownerId),
                            eq(
                                groups.organizationId,
                                currentOrganizationId()
                            )
                        )
                    )
                    .orderBy(asc(groups.name))
            )
            const root = ownerGroups.find(
                (group) => group.projectId === projectId
            )
            const groupIds = groupIdsBelow(ownerGroups, root?.id ?? null)
            const groupRows =
                root === undefined
                    ? []
                    : ownerGroups.filter((group) => groupIds.has(group.id))
            const scopedGroupIds = groupRows.map((group) => group.id)

            const settingRows =
                scopedGroupIds.length === 0
                    ? []
                    : yield* database.use((db) =>
                          db
                              .select()
                              .from(groupSettings)
                              .where(
                                  inArray(groupSettings.groupId, scopedGroupIds)
                              )
                      )
            const allowRows =
                scopedGroupIds.length === 0
                    ? []
                    : yield* database.use((db) =>
                          db
                              .select()
                              .from(groupSettingAllows)
                              .where(
                                  inArray(
                                      groupSettingAllows.groupId,
                                      scopedGroupIds
                                  )
                              )
                      )
            const groupEnvironmentRows =
                scopedGroupIds.length === 0
                    ? []
                    : yield* database.use((db) =>
                          db
                              .select()
                              .from(groupEnvironments)
                              .where(
                                  inArray(
                                      groupEnvironments.groupId,
                                      scopedGroupIds
                                  )
                              )
                              .orderBy(asc(groupEnvironments.name))
                      )
            const blueprintRows =
                scopedGroupIds.length === 0
                    ? []
                    : yield* database.use((db) =>
                          db
                              .select()
                              .from(groupBlueprints)
                              .where(
                                  inArray(
                                      groupBlueprints.groupId,
                                      scopedGroupIds
                                  )
                              )
                      )

            const environmentRows = yield* database.use((db) =>
                db
                    .select()
                    .from(environments)
                    .where(eq(environments.projectId, projectId))
                    .orderBy(asc(environments.name))
            )
            const environmentIds = environmentRows.map((row) => row.id)
            const variableRows =
                environmentIds.length === 0
                    ? []
                    : yield* database.use((db) =>
                          db
                              .select()
                              .from(environmentVariables)
                              .where(
                                  and(
                                      inArray(
                                          environmentVariables.environmentId,
                                          environmentIds
                                      ),
                                      isNull(environmentVariables.serviceId)
                                  )
                              )
                              .orderBy(asc(environmentVariables.key))
                      )

            const serviceRows = yield* database.use((db) =>
                db
                    .select()
                    .from(services)
                    .where(eq(services.projectId, projectId))
                    .orderBy(asc(services.name))
            )
            const serviceIds = serviceRows.map((service) => service.id)

            const scheduleRows =
                serviceIds.length === 0
                    ? []
                    : yield* database.use((db) =>
                          db
                              .select()
                              .from(serviceSchedules)
                              .where(
                                  inArray(
                                      serviceSchedules.serviceId,
                                      serviceIds
                                  )
                              )
                              .orderBy(asc(serviceSchedules.name))
                      )

            const projectDomainRows = yield* database.use((db) =>
                db
                    .select()
                    .from(projectDomains)
                    .where(eq(projectDomains.projectId, projectId))
                    .orderBy(asc(projectDomains.domain))
            )
            const projectDomainIds = projectDomainRows.map((row) => row.id)
            const mappingRows =
                projectDomainIds.length === 0
                    ? []
                    : yield* database.use((db) =>
                          db
                              .select()
                              .from(serviceDomainMappings)
                              .where(
                                  inArray(
                                      serviceDomainMappings.projectDomainId,
                                      projectDomainIds
                                  )
                              )
                      )
            const domainNameById = new Map(
                projectDomainRows.map((row) => [row.id, row.domain])
            )

            const ruleRows = yield* database.use((db) =>
                db
                    .select()
                    .from(githubDeploymentRules)
                    .where(eq(githubDeploymentRules.projectId, projectId))
                    .orderBy(desc(githubDeploymentRules.priority))
            )

            const linkRows =
                serviceIds.length === 0
                    ? []
                    : yield* database.use((db) =>
                          db
                              .select()
                              .from(serviceEnvironments)
                              .where(
                                  inArray(
                                      serviceEnvironments.serviceId,
                                      serviceIds
                                  )
                              )
                      )
            const dependencyRows =
                serviceIds.length === 0
                    ? []
                    : yield* database.use((db) =>
                          db
                              .select()
                              .from(serviceDependencies)
                              .where(
                                  inArray(
                                      serviceDependencies.serviceId,
                                      serviceIds
                                  )
                              )
                      )

            const snapshot: ProjectTransferSnapshot = {
                project: {
                    id: projectRow.id,
                    name: projectRow.name,
                    description: projectRow.description,
                    baseDomain: projectRow.baseDomain,
                    network: projectRow.network,
                    settings: projectRow.settings,
                },
                groups: groupRows.map((group) =>
                    toGroupSnapshot(
                        group,
                        settingRows.filter(
                            (setting) => setting.groupId === group.id
                        ),
                        allowRows.filter((allow) => allow.groupId === group.id),
                        groupEnvironmentRows.filter(
                            (environment) => environment.groupId === group.id
                        ),
                        blueprintRows.find(
                            (blueprint) => blueprint.groupId === group.id
                        ) ?? null
                    )
                ),
                environments: environmentRows.map((row) => ({
                    id: row.id,
                    name: row.name,
                    kind: row.kind,
                    description: row.description,
                    rules: row.rules,
                    trigger: row.trigger,
                    domainConfig: row.domainConfig,
                    deploymentConfig: row.deploymentConfig,
                    metadata: row.metadata,
                    requireApproval: row.metadata?.requireApproval ?? false,
                })),
                environmentVariables: variableRows.map((row) => ({
                    environmentId: row.environmentId,
                    key: row.key,
                    value: row.value,
                    isSecret: row.isSecret,
                    isPreview: row.isPreview,
                    description: row.description,
                })),
                services: serviceRows.map((row) => toServiceSnapshot(row)),
                schedules: scheduleRows.map((row) => ({
                    id: row.id,
                    serviceId: row.serviceId,
                    name: row.name,
                    enabled: row.enabled,
                    scheduleKind: row.scheduleKind,
                    expression: row.expression,
                    timezone: row.timezone,
                    overlap: row.overlap,
                    command: row.command,
                    steps: row.steps,
                    retries: row.retries,
                    timeoutSeconds: row.timeoutSeconds,
                    ttlSeconds: row.ttlSeconds,
                })),
                projectDomains: projectDomainRows.map((row) => ({
                    id: row.id,
                    domain: row.domain,
                    isPrimary: row.isPrimary,
                    allowedSubdomains: row.allowedSubdomains,
                    verificationMethod: row.verificationMethod,
                })),
                serviceDomains: mappingRows
                    .map((row) => ({
                        id: row.id,
                        serviceId: row.serviceId,
                        projectDomainId: row.projectDomainId,
                        domain: domainNameById.get(row.projectDomainId) ?? '',
                        subdomain: row.subdomain,
                        basePath: row.basePath,
                        isPrimary: row.isPrimary,
                        sslEnabled: row.sslEnabled,
                        sslProvider: row.sslProvider,
                    }))
                    .filter((mapping) => mapping.domain !== ''),
                deploymentRules: ruleRows.map((row) => ({
                    id: row.id,
                    projectId: row.projectId,
                    name: row.name,
                    description: row.description,
                    priority: row.priority,
                    isActive: row.isActive,
                    event: row.event as 'push' | 'pull_request' | 'tag',
                    branchPattern: row.branchPattern,
                    tagPattern: row.tagPattern,
                    pathConditions: row.pathConditions,
                    customCondition: row.customCondition,
                    action: row.action as 'deploy' | 'preview' | 'skip',
                    deploymentStrategy: row.deploymentStrategy,
                    customStrategyScript: row.customStrategyScript,
                    bypassCache: row.bypassCache,
                })),
                environmentLinks: linkRows.map((row) => ({
                    serviceId: row.serviceId,
                    environmentId: row.environmentId,
                    isEnabled: row.isEnabled,
                    overrides: row.overrides,
                })),
                dependencies: dependencyRows.map((row) => ({
                    serviceId: row.serviceId,
                    dependsOnServiceId: row.dependsOnServiceId,
                    isRequired: row.isRequired,
                })),
            }
            return snapshot
        })
    }

    // ========================================
    // IMPORT / MOVE READS
    // ========================================

    /** The target's project group, creating it (and the owner's root) in this transaction when absent. */
    ensureProjectGroup(
        projectId: string,
        ownerId: string,
        projectName: string
    ) {
        return Effect.gen(function* () {
            const database = yield* ProjectDb
            const [existing] = yield* database.use((db) =>
                db
                    .select()
                    .from(groups)
                    .where(
                        and(
                            eq(groups.projectId, projectId),
                            eq(
                                groups.organizationId,
                                currentOrganizationId()
                            )
                        )
                    )
                    .limit(1)
            )
            if (existing) return existing

            let [root] = yield* database.use((db) =>
                db
                    .select()
                    .from(groups)
                    .where(
                        and(
                            eq(groups.ownerId, ownerId),
                            eq(
                                groups.organizationId,
                                currentOrganizationId()
                            ),
                            isNull(groups.parentId)
                        )
                    )
                    .limit(1)
            )
            if (!root) {
                const [created] = yield* database.use((db) =>
                    db
                        .insert(groups)
                        .values({
                            ownerId,
                            organizationId: currentOrganizationId(),
                            parentId: null,
                            name: 'Company',
                            slug: 'company',
                            description: 'The whole company.',
                        })
                        .returning()
                )
                root = created
            }
            if (!root) {
                return yield* Effect.fail(
                    new ProjectConflict({
                        reason: 'The owner root group could not be created.',
                    })
                )
            }
            const siblings = yield* database.use((db) =>
                db
                    .select({ slug: groups.slug })
                    .from(groups)
                    .where(
                        and(
                            eq(groups.ownerId, ownerId),
                            eq(
                                groups.organizationId,
                                currentOrganizationId()
                            ),
                            eq(groups.parentId, root.id)
                        )
                    )
            )
            const slug = uniqueSlug(
                slugOf(projectName) || 'project',
                siblings.map((row) => row.slug)
            )
            const [created] = yield* database.use((db) =>
                db
                    .insert(groups)
                    .values({
                        ownerId,
                        organizationId: currentOrganizationId(),
                        parentId: root.id,
                        projectId,
                        name: projectName,
                        slug,
                    })
                    .returning()
            )
            if (!created) {
                return yield* Effect.fail(
                    new ProjectConflict({
                        reason: 'The project group could not be created.',
                    })
                )
            }
            return created
        })
    }

    findProjectGroup(projectId: string) {
        return Effect.gen(function* () {
            const database = yield* ProjectDb
            const [row] = yield* database.use((db) =>
                db
                    .select()
                    .from(groups)
                    .where(
                        and(
                            eq(groups.projectId, projectId),
                            eq(
                                groups.organizationId,
                                currentOrganizationId()
                            )
                        )
                    )
                    .limit(1)
            )
            return row ?? null
        })
    }

    /** The project row on the transaction's connection (sees a project created in it). */
    projectById(projectId: string) {
        return Effect.gen(function* () {
            const database = yield* ProjectDb
            const [row] = yield* database.use((db) =>
                db
                    .select()
                    .from(projects)
                    .where(
                        and(
                            eq(projects.id, projectId),
                            eq(
                                projects.organizationId,
                                currentOrganizationId()
                            )
                        )
                    )
                    .limit(1)
            )
            return row ?? null
        })
    }

    countServices(projectId: string) {
        return Effect.gen(function* () {
            const database = yield* ProjectDb
            const rows = yield* database.use((db) =>
                db
                    .select({ id: services.id })
                    .from(services)
                    .where(eq(services.projectId, projectId))
            )
            return rows.length
        })
    }

    childGroupBySlug(parentId: string, slug: string) {
        return Effect.gen(function* () {
            const database = yield* ProjectDb
            const [row] = yield* database.use((db) =>
                db
                    .select()
                    .from(groups)
                    .where(
                        and(
                            eq(groups.parentId, parentId),
                            eq(groups.slug, slug),
                            eq(
                                groups.organizationId,
                                currentOrganizationId()
                            )
                        )
                    )
                    .limit(1)
            )
            return row ?? null
        })
    }

    projectDomainIdByName(projectId: string, domain: string) {
        return Effect.gen(function* () {
            const database = yield* ProjectDb
            const [row] = yield* database.use((db) =>
                db
                    .select({ id: projectDomains.id })
                    .from(projectDomains)
                    .where(
                        and(
                            eq(projectDomains.projectId, projectId),
                            eq(projectDomains.domain, domain)
                        )
                    )
                    .limit(1)
            )
            return row?.id ?? null
        })
    }

    findGroup(groupId: string) {
        return Effect.gen(function* () {
            const database = yield* ProjectDb
            const [row] = yield* database.use((db) =>
                db
                    .select()
                    .from(groups)
                    .where(
                        and(
                            eq(groups.id, groupId),
                            eq(
                                groups.organizationId,
                                currentOrganizationId()
                            )
                        )
                    )
                    .limit(1)
            )
            return row ?? null
        })
    }

    /** A group name's siblings, on the transaction's connection (so in-tx groups count). */
    childGroupSlugs(parentId: string) {
        return Effect.gen(function* () {
            const database = yield* ProjectDb
            const rows = yield* database.use((db) =>
                db
                    .select({ slug: groups.slug })
                    .from(groups)
                    .where(
                        and(
                            eq(groups.parentId, parentId),
                            eq(
                                groups.organizationId,
                                currentOrganizationId()
                            )
                        )
                    )
            )
            return new Set(rows.map((row) => row.slug))
        })
    }

    createGroup(input: {
        ownerId: string
        parentId: string
        projectId: string | null
        name: string
        slug: string
        description: string | null
    }) {
        return Effect.gen(function* () {
            const database = yield* ProjectDb
            const [row] = yield* database.use((db) =>
                db
                    .insert(groups)
                    .values({
                        ...input,
                        organizationId: currentOrganizationId(),
                    })
                    .returning()
            )
            if (!row) {
                return yield* Effect.fail(
                    new ProjectConflict({
                        reason: `Group '${input.name}' could not be created.`,
                    })
                )
            }
            return row
        })
    }

    addGroupSettings(
        groupId: string,
        settings: readonly {
            key: string
            value: unknown
            enforced: boolean
            envKind: string | null
        }[],
        policy: 'skip' | 'fail'
    ) {
        return Effect.gen(function* () {
            if (settings.length === 0) return
            const database = yield* ProjectDb
            for (const setting of settings) {
                const [existing] = yield* database.use((db) =>
                    db
                        .select({ id: groupSettings.id })
                        .from(groupSettings)
                        .where(
                            and(
                                eq(groupSettings.groupId, groupId),
                                eq(groupSettings.key, setting.key),
                                setting.envKind === null
                                    ? isNull(groupSettings.envKind)
                                    : eq(groupSettings.envKind, setting.envKind)
                            )
                        )
                        .limit(1)
                )
                if (existing) {
                    if (policy === 'fail') {
                        return yield* Effect.fail(
                            new ProjectConflict({
                                reason: `The group already sets '${setting.key}'.`,
                            })
                        )
                    }
                    continue
                }
                yield* database.use((db) =>
                    db.insert(groupSettings).values({
                        groupId,
                        key: setting.key,
                        value: setting.value,
                        enforced: setting.enforced,
                        envKind: setting.envKind,
                    })
                )
            }
        })
    }

    addGroupAllows(
        groupId: string,
        allows: readonly {
            key: string
            envKind: string | null
            allow: unknown
        }[]
    ) {
        return Effect.gen(function* () {
            if (allows.length === 0) return
            const database = yield* ProjectDb
            for (const allow of allows) {
                yield* database.use((db) =>
                    db
                        .insert(groupSettingAllows)
                        .values({
                            groupId,
                            key: allow.key,
                            envKind: allow.envKind,
                            allow: allow.allow,
                        })
                        .onConflictDoNothing()
                )
            }
        })
    }

    addGroupEnvironments(
        groupId: string,
        rows: readonly {
            name: string
            kind: string
            order: number
            enforced: boolean
        }[]
    ) {
        return Effect.gen(function* () {
            if (rows.length === 0) return
            const database = yield* ProjectDb
            for (const row of rows) {
                yield* database.use((db) =>
                    db
                        .insert(groupEnvironments)
                        .values({ groupId, ...row })
                        .onConflictDoNothing()
                )
            }
        })
    }

    upsertGroupBlueprint(
        groupId: string,
        blueprint: NonNullable<TransferGroupSnapshot['blueprint']>
    ) {
        return Effect.gen(function* () {
            const database = yield* ProjectDb
            yield* database.use((db) =>
                db
                    .insert(groupBlueprints)
                    .values({ groupId, ...blueprint })
                    .onConflictDoUpdate({
                        target: groupBlueprints.groupId,
                        set: { ...blueprint, updatedAt: new Date() },
                    })
            )
        })
    }

    /** Environments on the transaction's connection, including ones created moments ago. */
    listEnvironments(projectId: string) {
        return Effect.gen(function* () {
            const database = yield* ProjectDb
            return yield* database.use((db) =>
                db
                    .select()
                    .from(environments)
                    .where(eq(environments.projectId, projectId))
                    .orderBy(asc(environments.name))
            )
        })
    }

    /**
     * Apply a document's environment config to an environment the new project
     * was seeded with. Only used for a NEW project; an existing target keeps its
     * own environment rules.
     */
    updateEnvironmentFromDocument(
        environmentId: string,
        data: {
            id: string
            kind: 'stable' | 'preview' | 'ephemeral'
            description: string | null
            rules: unknown
            trigger: unknown
            domainConfig: unknown
            deploymentConfig: unknown
            metadata: Record<string, unknown> | null
            requireApproval: boolean
        }
    ) {
        return Effect.gen(function* () {
            const database = yield* ProjectDb
            const row = data.metadata ?? {}
            yield* database.use((db) =>
                db
                    .update(environments)
                    .set({
                        kind: data.kind,
                        description: data.description,
                        rules: data.rules as never,
                        trigger: data.trigger as never,
                        domainConfig: data.domainConfig as never,
                        deploymentConfig: data.deploymentConfig as never,
                        metadata: {
                            ...row,
                            requireApproval: data.requireApproval,
                        },
                        updatedAt: new Date(),
                    })
                    .where(eq(environments.id, data.id))
            )
        })
    }

    listServiceNames(projectId: string) {
        return Effect.gen(function* () {
            const database = yield* ProjectDb
            const rows = yield* database.use((db) =>
                db
                    .select({ name: services.name })
                    .from(services)
                    .where(eq(services.projectId, projectId))
            )
            return new Set(rows.map((row) => row.name))
        })
    }

    listScheduleNames(serviceId: string) {
        return Effect.gen(function* () {
            const database = yield* ProjectDb
            const rows = yield* database.use((db) =>
                db
                    .select({ name: serviceSchedules.name })
                    .from(serviceSchedules)
                    .where(eq(serviceSchedules.serviceId, serviceId))
            )
            return new Set(rows.map((row) => row.name))
        })
    }

    scheduleNamesByProject(projectId: string) {
        return Effect.gen(function* () {
            const database = yield* ProjectDb
            const rows = yield* database.use((db) =>
                db
                    .select({
                        serviceName: services.name,
                        scheduleName: serviceSchedules.name,
                    })
                    .from(serviceSchedules)
                    .innerJoin(
                        services,
                        eq(services.id, serviceSchedules.serviceId)
                    )
                    .where(eq(services.projectId, projectId))
            )
            const byService = new Map<string, Set<string>>()
            for (const row of rows) {
                const set = byService.get(row.serviceName) ?? new Set<string>()
                set.add(row.scheduleName)
                byService.set(row.serviceName, set)
            }
            return byService
        })
    }

    listDomainNames(projectId: string) {
        return Effect.gen(function* () {
            const database = yield* ProjectDb
            const rows = yield* database.use((db) =>
                db
                    .select({ domain: projectDomains.domain })
                    .from(projectDomains)
                    .where(eq(projectDomains.projectId, projectId))
            )
            return new Set(rows.map((row) => row.domain))
        })
    }

    listProjectDomains(projectId: string) {
        return Effect.gen(function* () {
            const database = yield* ProjectDb
            return yield* database.use((db) =>
                db
                    .select({
                        id: projectDomains.id,
                        domain: projectDomains.domain,
                    })
                    .from(projectDomains)
                    .where(eq(projectDomains.projectId, projectId))
            )
        })
    }

    /** Every group id below (and including) a root, from one owner's group rows. */
    groupTree(ownerId: string, rootId: string) {
        return Effect.gen(function* () {
            const database = yield* ProjectDb
            const rows = yield* database.use((db) =>
                db
                    .select()
                    .from(groups)
                    .where(
                        and(
                            eq(groups.ownerId, ownerId),
                            eq(
                                groups.organizationId,
                                currentOrganizationId()
                            )
                        )
                    )
            )
            const ids = groupIdsBelow(rows, rootId)
            return rows.filter((row) => ids.has(row.id))
        })
    }

    setServiceGroup(serviceId: string, groupId: string) {
        return Effect.gen(function* () {
            const database = yield* ProjectDb
            yield* database.use((db) =>
                db
                    .update(services)
                    .set({ groupId, updatedAt: new Date() })
                    .where(eq(services.id, serviceId))
            )
        })
    }

    // ========================================
    // IMPORT WRITES
    // ========================================

    insertSchedules(
        serviceId: string,
        schedules: readonly {
            name: string
            enabled: boolean
            kind: 'cron' | 'interval'
            expression: string
            timezone: string
            overlap: 'skip' | 'allow' | 'replace'
            command: string | null
            steps: TransferScheduleSnapshot['steps']
            retries: number
            timeoutSeconds: number
            ttlSeconds: number
        }[]
    ) {
        return Effect.gen(function* () {
            if (schedules.length === 0) return
            const database = yield* ProjectDb
            for (const schedule of schedules) {
                yield* database.use((db) =>
                    db.insert(serviceSchedules).values({
                        serviceId,
                        name: schedule.name,
                        enabled: schedule.enabled,
                        scheduleKind: schedule.kind,
                        expression: schedule.expression,
                        timezone: schedule.timezone,
                        overlap: schedule.overlap,
                        command: schedule.command,
                        steps:
                            schedule.steps === null
                                ? null
                                : (schedule.steps as ScheduleStepDefinition[]),
                        retries: schedule.retries,
                        timeoutSeconds: schedule.timeoutSeconds,
                        ttlSeconds: schedule.ttlSeconds,
                    })
                )
            }
        })
    }

    insertDeploymentRules(
        projectId: string,
        rules: readonly Omit<
            TransferDeploymentRuleSnapshot,
            'id' | 'projectId'
        >[]
    ) {
        return Effect.gen(function* () {
            if (rules.length === 0) return
            const database = yield* ProjectDb
            for (const rule of rules) {
                yield* database.use((db) =>
                    db.insert(githubDeploymentRules).values({
                        projectId,
                        name: rule.name,
                        description: rule.description,
                        priority: rule.priority,
                        isActive: rule.isActive,
                        event: rule.event,
                        branchPattern: rule.branchPattern,
                        tagPattern: rule.tagPattern,
                        pathConditions: rule.pathConditions,
                        customCondition: rule.customCondition,
                        action: rule.action,
                        deploymentStrategy: rule.deploymentStrategy as
                            | 'standard'
                            | 'blue-green'
                            | 'canary'
                            | 'rolling'
                            | 'custom'
                            | null,
                        customStrategyScript: rule.customStrategyScript,
                        bypassCache: rule.bypassCache,
                    })
                )
            }
        })
    }

    insertProjectDomains(
        projectId: string,
        domains: readonly {
            domain: string
            isPrimary: boolean
            allowedSubdomains: readonly string[]
        }[]
    ) {
        return Effect.gen(function* () {
            const created: {
                id: string
                domain: string
                isPrimary: boolean
            }[] = []
            if (domains.length === 0) return created
            const database = yield* ProjectDb
            for (const domain of domains) {
                const [row] = yield* database.use((db) =>
                    db
                        .insert(projectDomains)
                        .values({
                            projectId,
                            domain: domain.domain,
                            verificationStatus: 'pending',
                            verificationMethod: 'txt_record',
                            verificationToken: randomUUID().replaceAll('-', ''),
                            allowedSubdomains: [...domain.allowedSubdomains],
                            isPrimary: domain.isPrimary,
                        })
                        .returning()
                )
                if (row) {
                    created.push({
                        id: row.id,
                        domain: row.domain,
                        isPrimary: row.isPrimary,
                    })
                }
            }
            return created
        })
    }

    insertServiceDomains(
        mappings: readonly {
            serviceId: string
            projectDomainId: string
            subdomain: string | null
            basePath: string | null
            isPrimary: boolean
            sslEnabled: boolean
            sslProvider: 'letsencrypt' | 'custom' | 'none'
        }[]
    ) {
        return Effect.gen(function* () {
            if (mappings.length === 0) return
            const database = yield* ProjectDb
            for (const mapping of mappings) {
                yield* database.use((db) =>
                    db
                        .insert(serviceDomainMappings)
                        .values(mapping)
                        .onConflictDoNothing()
                )
            }
        })
    }

    insertDependency(
        serviceId: string,
        dependsOnServiceId: string,
        isRequired: boolean
    ) {
        return Effect.gen(function* () {
            const database = yield* ProjectDb
            yield* database.use((db) =>
                db
                    .insert(serviceDependencies)
                    .values({ serviceId, dependsOnServiceId, isRequired })
                    .onConflictDoNothing()
            )
        })
    }

    /** Environment-layer rows already stored for one environment. */
    existingEnvironmentVariables(environmentId: string) {
        return Effect.gen(function* () {
            const database = yield* ProjectDb
            const rows = yield* database.use((db) =>
                db
                    .select({ key: environmentVariables.key })
                    .from(environmentVariables)
                    .where(
                        and(
                            eq(
                                environmentVariables.environmentId,
                                environmentId
                            ),
                            isNull(environmentVariables.serviceId)
                        )
                    )
            )
            return new Set(rows.map((row) => row.key))
        })
    }

    // ========================================
    // MOVE
    // ========================================

    findServiceRow(serviceId: string) {
        return Effect.gen(function* () {
            const database = yield* ProjectDb
            const [row] = yield* database.use((db) =>
                db
                    .select()
                    .from(services)
                    .where(eq(services.id, serviceId))
                    .limit(1)
            )
            return row ?? null
        })
    }

    /** The project a group belongs to: walk up to the first row carrying `project_id`. */
    projectOfGroup(groupId: string, ownerId: string) {
        return Effect.gen(function* () {
            const database = yield* ProjectDb
            const rows = yield* database.use((db) =>
                db
                    .select()
                    .from(groups)
                    .where(
                        and(
                            eq(groups.ownerId, ownerId),
                            eq(
                                groups.organizationId,
                                currentOrganizationId()
                            )
                        )
                    )
            )
            const byId = new Map(rows.map((row) => [row.id, row]))
            let cursor: GroupRow | undefined = byId.get(groupId)
            const seen = new Set<string>()
            while (cursor !== undefined && !seen.has(cursor.id)) {
                seen.add(cursor.id)
                if (cursor.projectId !== null) return cursor.projectId
                cursor =
                    cursor.parentId === null
                        ? undefined
                        : byId.get(cursor.parentId)
            }
            return null
        })
    }

    listServicesInGroupTree(groupId: string) {
        return Effect.gen(function* () {
            const database = yield* ProjectDb
            const groupRows = yield* database.use((db) =>
                db.select().from(groups)
            )
            const ids = groupIdsBelow(groupRows, groupId)
            if (ids.size === 0) return []
            return yield* database.use((db) =>
                db
                    .select()
                    .from(services)
                    .where(inArray(services.groupId, [...ids]))
            )
        })
    }

    listChildServices(serviceId: string) {
        return Effect.gen(function* () {
            const database = yield* ProjectDb
            return yield* database.use((db) =>
                db
                    .select()
                    .from(services)
                    .where(eq(services.parentId, serviceId))
            )
        })
    }

    updateServiceName(serviceId: string, name: string) {
        return Effect.gen(function* () {
            const database = yield* ProjectDb
            yield* database.use((db) =>
                db
                    .update(services)
                    .set({ name, updatedAt: new Date() })
                    .where(eq(services.id, serviceId))
            )
        })
    }

    moveService(input: {
        serviceId: string
        projectId: string
        groupId: string
        name?: string
    }) {
        return Effect.gen(function* () {
            const database = yield* ProjectDb
            yield* database.use((db) =>
                db
                    .update(services)
                    .set({
                        projectId: input.projectId,
                        groupId: input.groupId,
                        ...(input.name === undefined
                            ? {}
                            : { name: input.name }),
                        updatedAt: new Date(),
                    })
                    .where(eq(services.id, input.serviceId))
            )
        })
    }

    /** Domain mappings belong to a project's domain rows; a moved service cannot keep them. */
    deleteServiceDomainMappings(serviceIds: readonly string[]) {
        return Effect.gen(function* () {
            if (serviceIds.length === 0) return
            const database = yield* ProjectDb
            yield* database.use((db) =>
                db
                    .delete(serviceDomainMappings)
                    .where(
                        inArray(serviceDomainMappings.serviceId, [
                            ...serviceIds,
                        ])
                    )
            )
        })
    }

    /**
     * Service-scoped environment variables are rows keyed to an environment in
     * the old project. Re-point them by environment NAME, or delete them when the
     * target has no such environment.
     */
    remapServiceEnvironmentVariables(
        serviceIds: readonly string[],
        targetEnvironments: readonly { id: string; name: string }[]
    ) {
        return Effect.gen(function* () {
            if (serviceIds.length === 0) return
            const database = yield* ProjectDb
            const rows = yield* database.use((db) =>
                db
                    .select()
                    .from(environmentVariables)
                    .where(
                        inArray(environmentVariables.serviceId, [...serviceIds])
                    )
            )
            if (rows.length === 0) return
            const sourceIds = new Set(rows.map((row) => row.environmentId))
            const sourceEnvironments = yield* database.use((db) =>
                db
                    .select()
                    .from(environments)
                    .where(inArray(environments.id, [...sourceIds]))
            )
            const sourceNameById = new Map(
                sourceEnvironments.map((environment) => [
                    environment.id,
                    environment.name,
                ])
            )
            const targetIdByName = new Map(
                targetEnvironments.map((environment) => [
                    environment.name,
                    environment.id,
                ])
            )
            for (const row of rows) {
                const name = sourceNameById.get(row.environmentId)
                const targetId =
                    name === undefined ? undefined : targetIdByName.get(name)
                if (targetId === undefined) {
                    yield* database.use((db) =>
                        db
                            .delete(environmentVariables)
                            .where(eq(environmentVariables.id, row.id))
                    )
                    continue
                }
                if (targetId === row.environmentId) continue
                yield* database.use((db) =>
                    db
                        .update(environmentVariables)
                        .set({ environmentId: targetId, updatedAt: new Date() })
                        .where(eq(environmentVariables.id, row.id))
                )
            }
        })
    }

    /**
     * A move must not leave an edge across projects. Keep an edge only when BOTH
     * endpoints now live in the target project.
     */
    pruneCrossProjectDependencies(
        serviceIds: readonly string[],
        targetProjectId: string
    ) {
        return Effect.gen(function* () {
            if (serviceIds.length === 0) return
            const database = yield* ProjectDb
            const edges = yield* database.use((db) =>
                db
                    .select()
                    .from(serviceDependencies)
                    .where(
                        or(
                            inArray(serviceDependencies.serviceId, [
                                ...serviceIds,
                            ]),
                            inArray(serviceDependencies.dependsOnServiceId, [
                                ...serviceIds,
                            ])
                        )
                    )
            )
            if (edges.length === 0) return
            const endpointIds = new Set(
                edges.flatMap((edge) => [
                    edge.serviceId,
                    edge.dependsOnServiceId,
                ])
            )
            const endpoints = yield* database.use((db) =>
                db
                    .select({
                        id: services.id,
                        projectId: services.projectId,
                    })
                    .from(services)
                    .where(inArray(services.id, [...endpointIds]))
            )
            const projectById = new Map(
                endpoints.map((service) => [service.id, service.projectId])
            )
            for (const edge of edges) {
                const consumerProject = projectById.get(edge.serviceId)
                const providerProject = projectById.get(edge.dependsOnServiceId)
                if (
                    consumerProject === targetProjectId &&
                    providerProject === targetProjectId
                ) {
                    continue
                }
                yield* database.use((db) =>
                    db
                        .delete(serviceDependencies)
                        .where(eq(serviceDependencies.id, edge.id))
                )
            }
        })
    }

    updateGroupParent(groupId: string, parentId: string) {
        return Effect.gen(function* () {
            const database = yield* ProjectDb
            yield* database.use((db) =>
                db
                    .update(groups)
                    .set({ parentId, updatedAt: new Date() })
                    .where(eq(groups.id, groupId))
            )
        })
    }

    updateGroupIdentity(
        groupId: string,
        identity: { name: string; slug: string }
    ) {
        return Effect.gen(function* () {
            const database = yield* ProjectDb
            yield* database.use((db) =>
                db
                    .update(groups)
                    .set({ ...identity, updatedAt: new Date() })
                    .where(eq(groups.id, groupId))
            )
        })
    }

    setServicesProject(serviceIds: readonly string[], projectId: string) {
        return Effect.gen(function* () {
            if (serviceIds.length === 0) return
            const database = yield* ProjectDb
            yield* database.use((db) =>
                db
                    .update(services)
                    .set({ projectId, updatedAt: new Date() })
                    .where(inArray(services.id, [...serviceIds]))
            )
        })
    }

    /**
     * Re-point a moved service's environment links at the target environments
     * with the same names. Links whose environment does not exist there are
     * removed: keeping them would point at another project's environment.
     */
    remapServiceEnvironmentLinks(
        serviceIds: readonly string[],
        targetEnvironments: readonly { id: string; name: string }[]
    ) {
        return Effect.gen(function* () {
            if (serviceIds.length === 0) return
            const database = yield* ProjectDb
            const links = yield* database.use((db) =>
                db
                    .select()
                    .from(serviceEnvironments)
                    .where(
                        inArray(serviceEnvironments.serviceId, [...serviceIds])
                    )
            )
            if (links.length === 0) return
            const sourceEnvironmentIds = new Set(
                links.map((link) => link.environmentId)
            )
            const sourceEnvironments = yield* database.use((db) =>
                db
                    .select()
                    .from(environments)
                    .where(inArray(environments.id, [...sourceEnvironmentIds]))
            )
            const sourceNameById = new Map(
                sourceEnvironments.map((environment) => [
                    environment.id,
                    environment.name,
                ])
            )
            const targetIdByName = new Map(
                targetEnvironments.map((environment) => [
                    environment.name,
                    environment.id,
                ])
            )
            for (const link of links) {
                const name = sourceNameById.get(link.environmentId)
                const targetId =
                    name === undefined ? undefined : targetIdByName.get(name)
                if (targetId === link.environmentId) continue
                if (targetId === undefined) {
                    yield* database.use((db) =>
                        db
                            .delete(serviceEnvironments)
                            .where(eq(serviceEnvironments.id, link.id))
                    )
                    continue
                }
                yield* database.use((db) =>
                    db
                        .update(serviceEnvironments)
                        .set({ environmentId: targetId, updatedAt: new Date() })
                        .where(eq(serviceEnvironments.id, link.id))
                )
            }
        })
    }

    countServiceNameConflict(projectId: string, name: string) {
        return Effect.gen(function* () {
            const database = yield* ProjectDb
            const [row] = yield* database.use((db) =>
                db
                    .select({ id: services.id })
                    .from(services)
                    .where(
                        and(
                            eq(services.projectId, projectId),
                            eq(services.name, name)
                        )
                    )
                    .limit(1)
            )
            return row !== undefined
        })
    }
}

function groupIdsBelow(
    rows: readonly Pick<GroupRow, 'id' | 'parentId'>[],
    rootId: string | null
): Set<string> {
    if (rootId === null) return new Set()
    const children = new Map<string, string[]>()
    for (const row of rows) {
        if (row.parentId === null) continue
        const list = children.get(row.parentId) ?? []
        list.push(row.id)
        children.set(row.parentId, list)
    }
    const ids = new Set<string>()
    const stack = [rootId]
    while (stack.length > 0) {
        const id = stack.pop()
        if (id === undefined || ids.has(id)) continue
        ids.add(id)
        stack.push(...(children.get(id) ?? []))
    }
    return ids
}

function toGroupSnapshot(
    group: GroupRow,
    settings: readonly GroupSettingRow[],
    allows: readonly GroupSettingAllowRow[],
    environments: readonly GroupEnvironmentRow[],
    blueprint: GroupBlueprintRow | null
): TransferGroupSnapshot {
    return {
        id: group.id,
        parentId: group.parentId,
        projectId: group.projectId,
        name: group.name,
        slug: group.slug,
        description: group.description,
        reserved: group.reserved,
        settings: settings.map((row) => ({
            key: row.key,
            value: row.value,
            enforced: row.enforced,
            envKind: row.envKind,
        })),
        allows: allows.map((row) => ({
            key: row.key,
            envKind: row.envKind,
            allow: row.allow,
        })),
        environments: environments.map((row) => ({
            name: row.name,
            kind: row.kind,
            order: row.order,
            enforced: row.enforced,
        })),
        blueprint:
            blueprint === null
                ? null
                : {
                      stack: blueprint.stack,
                      primitive: blueprint.primitive,
                      builder: blueprint.builder,
                      runnerKind: blueprint.runnerKind,
                      tier: blueprint.tier,
                      owner: blueprint.owner,
                  },
    }
}

function toServiceSnapshot(
    row: typeof services.$inferSelect
): TransferServiceSnapshot {
    // `toDto` is the ONE read seam that masks secret values; export must not
    // read the sealed map itself.
    const dto = toDto(row)
    return {
        id: dto.id,
        projectId: dto.projectId,
        groupId: dto.groupId,
        parentId: dto.parentId,
        name: dto.name,
        description: dto.description,
        type: dto.type,
        providerId: dto.providerId,
        providerConfig: dto.providerConfig,
        builderId: dto.builderId,
        builderConfig: dto.builderConfig,
        port: dto.port,
        processes: dto.processes,
        portMappings: dto.portMappings,
        sidecars: dto.sidecars,
        configFiles: dto.configFiles,
        replicas: dto.replicas,
        restartPolicy: dto.restartPolicy,
        resourceLimits: dto.resourceLimits,
        healthCheckPath: dto.healthCheckPath,
        healthCheckInterval: dto.healthCheckInterval,
        healthCheckTimeout: dto.healthCheckTimeout,
        healthCheckRetries: dto.healthCheckRetries,
        healthCheckMethod: dto.healthCheckMethod,
        healthCheckScheme: dto.healthCheckScheme,
        healthCheckHost: dto.healthCheckHost,
        healthCheckPort: dto.healthCheckPort,
        healthCheckStartPeriod: dto.healthCheckStartPeriod,
        healthCheckExpectedStatus: dto.healthCheckExpectedStatus,
        healthCheckExpectedText: dto.healthCheckExpectedText,
        healthCheckCommand: dto.healthCheckCommand,
        deploymentRetention: dto.deploymentRetention,
        traefikConfig: dto.traefikConfig,
        customDomains: dto.customDomains,
        network: dto.network,
        implementsContract: dto.implementsContract,
        preview: dto.preview,
        metadata: dto.metadata,
        isActive: dto.isActive,
        environmentVariables: dto.environmentVariables,
        secretEnvironmentVariables: dto.secretEnvironmentVariables ?? null,
        environmentVariableScopes: dto.environmentVariableScopes ?? null,
    }
}

export type ProjectTransferRepositoryShape = ProjectTransferRepositoryImpl

export class ProjectTransferRepository extends Context.Service<
    ProjectTransferRepository,
    ProjectTransferRepositoryShape
>()('project/ProjectTransferRepository') {
    static readonly live: ProjectTransferRepositoryShape =
        new ProjectTransferRepositoryImpl()
}
