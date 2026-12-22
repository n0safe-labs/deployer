import { and, desc, eq, inArray, lte } from 'drizzle-orm'
import { Context, Effect } from 'effect'

import {
    projects,
    serviceDependencies,
    services,
} from '@deployer/schema/global/project/deployment'
import {
    projectDomains,
    serviceDomainMappings,
} from '@deployer/schema/global/project/domain'
import {
    environmentVariables,
    environments,
    serviceEnvironments,
} from '@deployer/schema/global/project/environment'
import {
    groups,
    groupSettings,
} from '@deployer/schema/global/project/group'
import { groupDependencies } from '@deployer/schema/global/project/group-dependencies'
import {
    projectConfigRestorePoints,
    projectConfigSnapshots,
    type ProjectConfigRestorePointInsert,
    type ProjectConfigRestorePointRow,
    type ProjectConfigSnapshotRow,
    type ProjectRestorePointStatus,
    type ProjectSnapshotSource,
} from '@deployer/schema/global/project/project-snapshot'
import { serviceReleasePolicies } from '@deployer/schema/global/project/release-policy'
import { serviceSettings } from '@deployer/schema/global/project/service-settings'
import {
    DatabasePort,
    storage,
} from '@deployer/shared/core/modules/database/storage'

import type {
    ProjectSnapshotDocument,
    ProjectSnapshotSourceData,
} from '../domain/project-snapshot'

export type ProjectSnapshotSummary = {
    id: string
    projectId: string
    capturedAt: string
    source: ProjectSnapshotSource
    snapshotHash: string
    parentSnapshotId: string | null
    actorId: string | null
    note: string | null
    createdAt: string
}

export type ProjectSnapshotView = ProjectSnapshotSummary & {
    snapshot: Record<string, unknown>
}

export type ProjectRestorePointSummary = {
    id: string
    projectId: string
    snapshotId: string
    preRestoreSnapshotId: string | null
    targetTime: string
    status: ProjectRestorePointStatus
    targetHash: string | null
    applied: Record<string, unknown> | null
    verification: Record<string, unknown> | null
    refusalCode: string | null
    refusalReason: string | null
    error: string | null
    requestedBy: string
    confirmedBy: string | null
    startedAt: string | null
    completedAt: string | null
    createdAt: string
    updatedAt: string
}

export type ProjectSnapshotInsert = {
    organizationId: string
    projectId: string
    capturedAt: Date
    source: ProjectSnapshotSource
    snapshot: ProjectSnapshotDocument
    snapshotHash: string
    parentSnapshotId: string | null
    actorId: string | null
    note: string | null
}

export type ProjectRestorePointInsert = {
    organizationId: string
    projectId: string
    snapshotId: string
    preRestoreSnapshotId?: string | null
    targetTime: Date
    status: ProjectRestorePointStatus
    targetHash?: string | null
    plan?: Record<string, unknown> | null
    preview?: Record<string, unknown> | null
    applied?: Record<string, unknown> | null
    verification?: Record<string, unknown> | null
    refusalCode?: string | null
    refusalReason?: string | null
    error?: string | null
    requestedBy: string
    confirmedBy?: string | null
    startedAt?: Date | null
    completedAt?: Date | null
}

export type ProjectRestorePointPatch = Partial<
    Omit<ProjectConfigRestorePointInsert, 'id' | 'organizationId' | 'projectId'>
>

/** Collect the project's own root group and every group below it. */
export function groupsInProjectSubtree<
    T extends {
        readonly id: string
        readonly parentId: string | null
        readonly projectId: string | null
    },
>(rows: readonly T[], projectId: string): T[] {
    const root = rows.find((row) => row.projectId === projectId)
    if (!root) return []
    const childrenByParent = new Map<string, T[]>()
    for (const row of rows) {
        if (row.parentId === null) continue
        const list = childrenByParent.get(row.parentId) ?? []
        list.push(row)
        childrenByParent.set(row.parentId, list)
    }
    const out: T[] = []
    const seen = new Set<string>()
    const visit = (row: T): void => {
        if (seen.has(row.id)) return
        seen.add(row.id)
        out.push(row)
        for (const child of childrenByParent.get(row.id) ?? []) visit(child)
    }
    visit(root)
    return out
}

function toSummary(row: ProjectConfigSnapshotRow): ProjectSnapshotSummary {
    return {
        id: row.id,
        projectId: row.projectId,
        capturedAt: row.capturedAt.toISOString(),
        source: row.source,
        snapshotHash: row.snapshotHash,
        parentSnapshotId: row.parentSnapshotId ?? null,
        actorId: row.actorId ?? null,
        note: row.note ?? null,
        createdAt: row.createdAt.toISOString(),
    }
}

export function toSnapshotView(
    row: ProjectConfigSnapshotRow
): ProjectSnapshotView {
    return {
        ...toSummary(row),
        snapshot: row.snapshot,
    }
}

export function toRestorePointSummary(
    row: ProjectConfigRestorePointRow
): ProjectRestorePointSummary {
    return {
        id: row.id,
        projectId: row.projectId,
        snapshotId: row.snapshotId,
        preRestoreSnapshotId: row.preRestoreSnapshotId ?? null,
        targetTime: row.targetTime.toISOString(),
        status: row.status,
        targetHash: row.targetHash ?? null,
        applied: row.applied ?? null,
        verification: row.verification ?? null,
        refusalCode: row.refusalCode ?? null,
        refusalReason: row.refusalReason ?? null,
        error: row.error ?? null,
        requestedBy: row.requestedBy,
        confirmedBy: row.confirmedBy ?? null,
        startedAt: row.startedAt?.toISOString() ?? null,
        completedAt: row.completedAt?.toISOString() ?? null,
        createdAt: row.createdAt.toISOString(),
        updatedAt: row.updatedAt.toISOString(),
    }
}

/**
 * The project time machine's Drizzle store (I05-5).
 *
 * Every read is scoped by BOTH `organization_id` and `project_id`; the
 * organization comes from the request tenant (`currentOrganizationId()` in the
 * service), never from caller input. Snapshot capture reads only project-owned
 * tables (no fleet preview runtime rows).
 */
class ProjectSnapshotStoreImpl {
    sourceForProject(organizationId: string, projectId: string) {
        return Effect.gen(function* () {
            const database = yield* DatabasePort
            return yield* storage(database, async () => {
                const { db } = database
                const [projectRow] = await db
                    .select()
                    .from(projects)
                    .where(
                        and(
                            eq(projects.id, projectId),
                            eq(projects.organizationId, organizationId)
                        )
                    )
                    .limit(1)
                if (!projectRow) return null

                const allGroups = await db
                    .select()
                    .from(groups)
                    .where(eq(groups.organizationId, organizationId))
                const subtree = groupsInProjectSubtree(allGroups, projectId)
                const groupIds = subtree.map((row) => row.id)

                const serviceRows = await db
                    .select()
                    .from(services)
                    .where(
                        and(
                            eq(services.projectId, projectId),
                            eq(services.organizationId, organizationId)
                        )
                    )
                const serviceIds = serviceRows.map((row) => row.id)

                const environmentRows = await db
                    .select()
                    .from(environments)
                    .where(
                        and(
                            eq(environments.projectId, projectId),
                            eq(environments.organizationId, organizationId)
                        )
                    )
                const environmentIds = environmentRows.map((row) => row.id)

                const domainRows = await db
                    .select()
                    .from(projectDomains)
                    .where(eq(projectDomains.projectId, projectId))
                const domainIds = domainRows.map((row) => row.id)

                const [
                    groupSettingRows,
                    groupDependencyRows,
                    serviceEnvironmentRows,
                    variableRows,
                    dependencyRows,
                    releasePolicyRows,
                    settingRows,
                    mappingRows,
                ] = await Promise.all([
                    groupIds.length > 0
                        ? db
                              .select()
                              .from(groupSettings)
                              .where(inArray(groupSettings.groupId, groupIds))
                        : Promise.resolve([]),
                    groupIds.length > 0
                        ? db
                              .select()
                              .from(groupDependencies)
                              .where(
                                  inArray(groupDependencies.groupId, groupIds)
                              )
                        : Promise.resolve([]),
                    environmentIds.length > 0
                        ? db
                              .select()
                              .from(serviceEnvironments)
                              .where(
                                  inArray(
                                      serviceEnvironments.environmentId,
                                      environmentIds
                                  )
                              )
                        : Promise.resolve([]),
                    environmentIds.length > 0
                        ? db
                              .select()
                              .from(environmentVariables)
                              .where(
                                  and(
                                      eq(
                                          environmentVariables.organizationId,
                                          organizationId
                                      ),
                                      inArray(
                                          environmentVariables.environmentId,
                                          environmentIds
                                      )
                                  )
                              )
                        : Promise.resolve([]),
                    serviceIds.length > 0
                        ? db
                              .select()
                              .from(serviceDependencies)
                              .where(
                                  inArray(
                                      serviceDependencies.serviceId,
                                      serviceIds
                                  )
                              )
                        : Promise.resolve([]),
                    serviceIds.length > 0
                        ? db
                              .select()
                              .from(serviceReleasePolicies)
                              .where(
                                  inArray(
                                      serviceReleasePolicies.serviceId,
                                      serviceIds
                                  )
                              )
                        : Promise.resolve([]),
                    serviceIds.length > 0
                        ? db
                              .select()
                              .from(serviceSettings)
                              .where(
                                  inArray(serviceSettings.serviceId, serviceIds)
                              )
                        : Promise.resolve([]),
                    domainIds.length > 0
                        ? db
                              .select()
                              .from(serviceDomainMappings)
                              .where(
                                  inArray(
                                      serviceDomainMappings.projectDomainId,
                                      domainIds
                                  )
                              )
                        : Promise.resolve([]),
                ])

                return {
                    project: projectRow,
                    groups: subtree,
                    groupSettings: groupSettingRows,
                    groupDependencies: groupDependencyRows,
                    environments: environmentRows,
                    serviceEnvironments: serviceEnvironmentRows,
                    environmentVariables: variableRows,
                    services: serviceRows,
                    serviceDependencies: dependencyRows,
                    serviceReleasePolicies: releasePolicyRows,
                    serviceSettings: settingRows,
                    projectDomains: domainRows,
                    serviceDomainMappings: mappingRows,
                } satisfies ProjectSnapshotSourceData
            })
        })
    }

    insertSnapshot(input: ProjectSnapshotInsert) {
        return Effect.gen(function* () {
            const database = yield* DatabasePort
            return yield* storage(database, async () => {
                const [row] = await database.db
                    .insert(projectConfigSnapshots)
                    .values({
                        organizationId: input.organizationId,
                        projectId: input.projectId,
                        capturedAt: input.capturedAt,
                        source: input.source,
                        snapshot: input.snapshot,
                        snapshotHash: input.snapshotHash,
                        parentSnapshotId: input.parentSnapshotId,
                        actorId: input.actorId,
                        note: input.note,
                    })
                    .returning()
                if (!row) throw new Error('snapshot insert returned no row')
                return row
            })
        })
    }

    latestSnapshot(organizationId: string, projectId: string) {
        return Effect.gen(function* () {
            const database = yield* DatabasePort
            return yield* storage(database, async () => {
                const [row] = await database.db
                    .select()
                    .from(projectConfigSnapshots)
                    .where(
                        and(
                            eq(
                                projectConfigSnapshots.organizationId,
                                organizationId
                            ),
                            eq(projectConfigSnapshots.projectId, projectId)
                        )
                    )
                    .orderBy(
                        desc(projectConfigSnapshots.capturedAt),
                        desc(projectConfigSnapshots.createdAt)
                    )
                    .limit(1)
                return row ?? null
            })
        })
    }

    findSnapshot(
        organizationId: string,
        projectId: string,
        snapshotId: string
    ) {
        return Effect.gen(function* () {
            const database = yield* DatabasePort
            return yield* storage(database, async () => {
                const [row] = await database.db
                    .select()
                    .from(projectConfigSnapshots)
                    .where(
                        and(
                            eq(projectConfigSnapshots.id, snapshotId),
                            eq(
                                projectConfigSnapshots.organizationId,
                                organizationId
                            ),
                            eq(projectConfigSnapshots.projectId, projectId)
                        )
                    )
                    .limit(1)
                return row ?? null
            })
        })
    }

    findSnapshotAtOrBefore(
        organizationId: string,
        projectId: string,
        at: Date
    ) {
        return Effect.gen(function* () {
            const database = yield* DatabasePort
            return yield* storage(database, async () => {
                const [row] = await database.db
                    .select()
                    .from(projectConfigSnapshots)
                    .where(
                        and(
                            eq(
                                projectConfigSnapshots.organizationId,
                                organizationId
                            ),
                            eq(projectConfigSnapshots.projectId, projectId),
                            lte(projectConfigSnapshots.capturedAt, at)
                        )
                    )
                    .orderBy(
                        desc(projectConfigSnapshots.capturedAt),
                        desc(projectConfigSnapshots.createdAt)
                    )
                    .limit(1)
                return row ?? null
            })
        })
    }

    listSnapshots(organizationId: string, projectId: string, limit: number) {
        return Effect.gen(function* () {
            const database = yield* DatabasePort
            return yield* storage(database, async () => {
                return database.db
                    .select()
                    .from(projectConfigSnapshots)
                    .where(
                        and(
                            eq(
                                projectConfigSnapshots.organizationId,
                                organizationId
                            ),
                            eq(projectConfigSnapshots.projectId, projectId)
                        )
                    )
                    .orderBy(
                        desc(projectConfigSnapshots.capturedAt),
                        desc(projectConfigSnapshots.createdAt)
                    )
                    .limit(limit)
            })
        })
    }

    insertRestorePoint(input: ProjectRestorePointInsert) {
        return Effect.gen(function* () {
            const database = yield* DatabasePort
            return yield* storage(database, async () => {
                const [row] = await database.db
                    .insert(projectConfigRestorePoints)
                    .values({
                        organizationId: input.organizationId,
                        projectId: input.projectId,
                        snapshotId: input.snapshotId,
                        preRestoreSnapshotId:
                            input.preRestoreSnapshotId ?? null,
                        targetTime: input.targetTime,
                        status: input.status,
                        targetHash: input.targetHash ?? null,
                        plan: input.plan ?? null,
                        preview: input.preview ?? null,
                        applied: input.applied ?? null,
                        verification: input.verification ?? null,
                        refusalCode: input.refusalCode ?? null,
                        refusalReason: input.refusalReason ?? null,
                        error: input.error ?? null,
                        requestedBy: input.requestedBy,
                        confirmedBy: input.confirmedBy ?? null,
                        startedAt: input.startedAt ?? null,
                        completedAt: input.completedAt ?? null,
                    })
                    .returning()
                if (!row)
                    throw new Error('restore point insert returned no row')
                return row
            })
        })
    }

    updateRestorePoint(
        organizationId: string,
        projectId: string,
        restorePointId: string,
        patch: ProjectRestorePointPatch
    ) {
        return Effect.gen(function* () {
            const database = yield* DatabasePort
            return yield* storage(database, async () => {
                const [row] = await database.db
                    .update(projectConfigRestorePoints)
                    .set({ ...patch, updatedAt: new Date() })
                    .where(
                        and(
                            eq(projectConfigRestorePoints.id, restorePointId),
                            eq(
                                projectConfigRestorePoints.organizationId,
                                organizationId
                            ),
                            eq(projectConfigRestorePoints.projectId, projectId)
                        )
                    )
                    .returning()
                return row ?? null
            })
        })
    }

    findRestorePoint(
        organizationId: string,
        projectId: string,
        restorePointId: string
    ) {
        return Effect.gen(function* () {
            const database = yield* DatabasePort
            return yield* storage(database, async () => {
                const [row] = await database.db
                    .select()
                    .from(projectConfigRestorePoints)
                    .where(
                        and(
                            eq(projectConfigRestorePoints.id, restorePointId),
                            eq(
                                projectConfigRestorePoints.organizationId,
                                organizationId
                            ),
                            eq(projectConfigRestorePoints.projectId, projectId)
                        )
                    )
                    .limit(1)
                return row ?? null
            })
        })
    }

    listRestorePoints(
        organizationId: string,
        projectId: string,
        limit: number
    ) {
        return Effect.gen(function* () {
            const database = yield* DatabasePort
            return yield* storage(database, async () => {
                return database.db
                    .select()
                    .from(projectConfigRestorePoints)
                    .where(
                        and(
                            eq(
                                projectConfigRestorePoints.organizationId,
                                organizationId
                            ),
                            eq(projectConfigRestorePoints.projectId, projectId)
                        )
                    )
                    .orderBy(desc(projectConfigRestorePoints.createdAt))
                    .limit(limit)
            })
        })
    }
}

export type ProjectSnapshotStoreShape = ProjectSnapshotStoreImpl

/** Effect key = NestJS token. */
export class ProjectSnapshotStore extends Context.Service<
    ProjectSnapshotStore,
    ProjectSnapshotStoreShape
>()('project/ProjectSnapshotStore') {
    static readonly live: ProjectSnapshotStoreShape =
        new ProjectSnapshotStoreImpl()
}
