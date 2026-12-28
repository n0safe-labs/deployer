import { and, eq, inArray } from 'drizzle-orm'
import { Context, Effect } from 'effect'

import {
    projects,
    serviceDependencies,
    services,
} from '@deployer/schema/global/project/deployment'
import { groups } from '@deployer/schema/global/project/group'
import { groupDependencies } from '@deployer/schema/global/project/group-dependencies'
import type { DatabasePort } from '@deployer/shared/core/modules/database/storage'

import { ProjectInfraFailure } from '@/modules/project/project.failures'

import { projectStorage } from '@project/core/database/project-db'

import type {
    GroupDependencyEdge,
    ServiceDependencyEdge,
} from '../services/group-dependency-resolution/group-dependency-resolution'

export type GroupDependencyView = {
    readonly id: string
    readonly groupId: string
    readonly dependsOnGroupId: string | null
    readonly dependsOnServiceId: string | null
    readonly isRequired: boolean
    readonly targetName: string | null
}

export type EffectiveDependencyView = ServiceDependencyEdge & {
    readonly dependsOnName: string | null
}

export type EffectiveDependenciesView = {
    readonly serviceId: string
    readonly edges: readonly EffectiveDependencyView[]
    readonly requiredServiceIds: readonly string[]
    readonly optionalServiceIds: readonly string[]
}

export type GroupDependenciesRepositoryShape = {
    readonly list: (
        ownerId: string,
        groupId: string
    ) => Effect.Effect<GroupDependencyView[], unknown, DatabasePort>
    readonly add: (
        ownerId: string,
        groupId: string,
        target: {
            readonly dependsOnGroupId: string | null
            readonly dependsOnServiceId: string | null
            readonly isRequired: boolean
        }
    ) => Effect.Effect<GroupDependencyView, unknown, DatabasePort>
    readonly remove: (
        ownerId: string,
        groupId: string,
        id: string
    ) => Effect.Effect<boolean, unknown, DatabasePort>
    readonly resolve: (
        ownerId: string,
        serviceId: string
    ) => Effect.Effect<
        {
            readonly serviceId: string
            readonly serviceEdges: readonly ServiceDependencyEdge[]
            readonly groupEdges: readonly GroupDependencyEdge[]
            readonly ancestorGroupIds: readonly string[]
            readonly groupMembers: Readonly<Record<string, readonly string[]>>
            readonly groupSubtreeServices: Readonly<
                Record<string, readonly string[]>
            >
            readonly names: Readonly<Record<string, string>>
        } | null,
        unknown,
        DatabasePort
    >
}

export class GroupDependenciesRepository extends Context.Service<
    GroupDependenciesRepository,
    GroupDependenciesRepositoryShape
>()('project/GroupDependenciesRepository') {
    static readonly live = class GroupDependenciesRepositoryImpl implements GroupDependenciesRepositoryShape {
        list(
            ownerId: string,
            groupId: string
        ): ReturnType<GroupDependenciesRepositoryShape['list']> {
            return projectStorage((db) =>
                Effect.gen(function* () {
                    const [group] = yield* db
                        .select({ id: groups.id })
                        .from(groups)
                        .where(
                            and(
                                eq(groups.id, groupId),
                                eq(groups.ownerId, ownerId)
                            )
                        )
                        .limit(1)
                    if (!group) return []
                    const rows = yield* db
                        .select()
                        .from(groupDependencies)
                        .where(eq(groupDependencies.groupId, groupId))
                    const groupIds = rows
                        .map((row) => row.dependsOnGroupId)
                        .filter((id): id is string => id !== null)
                    const serviceIds = rows
                        .map((row) => row.dependsOnServiceId)
                        .filter((id): id is string => id !== null)
                    const groupNames =
                        groupIds.length === 0
                            ? []
                            : yield* db
                                  .select({ id: groups.id, name: groups.name })
                                  .from(groups)
                                  .where(inArray(groups.id, groupIds))
                    const serviceNames =
                        serviceIds.length === 0
                            ? []
                            : yield* db
                                  .select({
                                      id: services.id,
                                      name: services.name,
                                  })
                                  .from(services)
                                  .where(inArray(services.id, serviceIds))
                    const names = new Map([
                        ...groupNames.map((row) => [row.id, row.name] as const),
                        ...serviceNames.map(
                            (row) => [row.id, row.name] as const
                        ),
                    ])
                    return rows.map((row) => ({
                        id: row.id,
                        groupId: row.groupId,
                        dependsOnGroupId: row.dependsOnGroupId,
                        dependsOnServiceId: row.dependsOnServiceId,
                        isRequired: row.isRequired,
                        targetName:
                            names.get(
                                row.dependsOnGroupId ??
                                    row.dependsOnServiceId ??
                                    ''
                            ) ?? null,
                    }))
                })
            )
        }

        add(
            ownerId: string,
            groupId: string,
            target: {
                readonly dependsOnGroupId: string | null
                readonly dependsOnServiceId: string | null
                readonly isRequired: boolean
            }
        ): ReturnType<GroupDependenciesRepositoryShape['add']> {
            return Effect.gen(function* () {
                const [group] = yield* projectStorage((db) =>
                    db
                        .select({ id: groups.id })
                        .from(groups)
                        .where(
                            and(
                                eq(groups.id, groupId),
                                eq(groups.ownerId, ownerId)
                            )
                        )
                        .limit(1)
                )
                if (!group) {
                    return yield* Effect.fail(
                        new ProjectInfraFailure({
                            cause: new Error('Group not found'),
                        })
                    )
                }
                const [row] = yield* projectStorage((db) =>
                    db
                        .insert(groupDependencies)
                        .values({
                            groupId,
                            dependsOnGroupId: target.dependsOnGroupId,
                            dependsOnServiceId: target.dependsOnServiceId,
                            isRequired: target.isRequired,
                        })
                        .onConflictDoNothing()
                        .returning()
                )
                if (row === undefined) {
                    return yield* Effect.fail(
                        new ProjectInfraFailure({
                            cause: new Error(
                                'That dependency already exists'
                            ),
                        })
                    )
                }
                return {
                    id: row.id,
                    groupId: row.groupId,
                    dependsOnGroupId: row.dependsOnGroupId,
                    dependsOnServiceId: row.dependsOnServiceId,
                    isRequired: row.isRequired,
                    targetName: null,
                }
            })
        }

        remove(
            ownerId: string,
            groupId: string,
            id: string
        ): ReturnType<GroupDependenciesRepositoryShape['remove']> {
            return projectStorage((db) =>
                Effect.gen(function* () {
                    const [group] = yield* db
                        .select({ id: groups.id })
                        .from(groups)
                        .where(
                            and(
                                eq(groups.id, groupId),
                                eq(groups.ownerId, ownerId)
                            )
                        )
                        .limit(1)
                    if (!group) return false
                    const removed = yield* db
                        .delete(groupDependencies)
                        .where(
                            and(
                                eq(groupDependencies.id, id),
                                eq(groupDependencies.groupId, groupId)
                            )
                        )
                        .returning({ id: groupDependencies.id })
                    return removed.length > 0
                })
            )
        }

        resolve(
            ownerId: string,
            serviceId: string
        ): ReturnType<GroupDependenciesRepositoryShape['resolve']> {
            return projectStorage((db) =>
                Effect.gen(function* () {
                    const [service] = yield* db
                        .select({
                            id: services.id,
                            groupId: services.groupId,
                            name: services.name,
                            ownerId: projects.ownerId,
                        })
                        .from(services)
                        .innerJoin(
                            projects,
                            eq(projects.id, services.projectId)
                        )
                        .where(
                            and(
                                eq(services.id, serviceId),
                                eq(projects.ownerId, ownerId)
                            )
                        )
                        .limit(1)
                    if (service === undefined) return null

                    const ownerGroups = yield* db
                        .select({ id: groups.id, parentId: groups.parentId })
                        .from(groups)
                        .where(eq(groups.ownerId, ownerId))
                    const ownerServices = yield* db
                        .select({
                            id: services.id,
                            groupId: services.groupId,
                            name: services.name,
                        })
                        .from(services)
                        .innerJoin(
                            projects,
                            eq(projects.id, services.projectId)
                        )
                        .where(eq(projects.ownerId, ownerId))

                    const parentOf = new Map(
                        ownerGroups.map(
                            (row) => [row.id, row.parentId] as const
                        )
                    )
                    const ancestorGroupIds: string[] = []
                    let current = service.groupId
                    const seen = new Set<string>()
                    while (
                        current !== null &&
                        !seen.has(current) &&
                        ancestorGroupIds.length < 32
                    ) {
                        seen.add(current)
                        ancestorGroupIds.unshift(current)
                        current = parentOf.get(current) ?? null
                    }

                    const childrenOf = new Map<string, string[]>()
                    for (const group of ownerGroups) {
                        if (group.parentId === null) continue
                        const list = childrenOf.get(group.parentId) ?? []
                        list.push(group.id)
                        childrenOf.set(group.parentId, list)
                    }
                    const subtreeOf = (root: string): string[] => {
                        const result: string[] = []
                        const queue = [root]
                        while (queue.length > 0) {
                            const id = queue.shift()
                            if (id === undefined) continue
                            result.push(id)
                            queue.push(...(childrenOf.get(id) ?? []))
                        }
                        return result
                    }
                    const groupMembers: Record<string, string[]> = {}
                    for (const row of ownerServices) {
                        if (row.groupId === null) continue
                        const list = groupMembers[row.groupId] ?? []
                        list.push(row.id)
                        groupMembers[row.groupId] = list
                    }
                    const groupSubtreeServices: Record<string, string[]> = {}
                    for (const group of ownerGroups) {
                        groupSubtreeServices[group.id] = subtreeOf(
                            group.id
                        ).flatMap((id) => groupMembers[id] ?? [])
                    }

                    const groupEdges =
                        ancestorGroupIds.length === 0
                            ? []
                            : yield* db
                                  .select({
                                      groupId: groupDependencies.groupId,
                                      dependsOnGroupId:
                                          groupDependencies.dependsOnGroupId,
                                      dependsOnServiceId:
                                          groupDependencies.dependsOnServiceId,
                                      isRequired: groupDependencies.isRequired,
                                  })
                                  .from(groupDependencies)
                                  .where(
                                      inArray(
                                          groupDependencies.groupId,
                                          ancestorGroupIds
                                      )
                                  )
                    const serviceEdges = yield* db
                        .select({
                            serviceId: serviceDependencies.serviceId,
                            dependsOnServiceId:
                                serviceDependencies.dependsOnServiceId,
                            isRequired: serviceDependencies.isRequired,
                        })
                        .from(serviceDependencies)
                        .where(eq(serviceDependencies.serviceId, serviceId))

                    return {
                        serviceId,
                        serviceEdges: serviceEdges.map((edge) => ({
                            ...edge,
                            declaredBy: 'service' as const,
                        })),
                        groupEdges,
                        ancestorGroupIds,
                        groupMembers,
                        groupSubtreeServices,
                        names: Object.fromEntries(
                            ownerServices.map((row) => [row.id, row.name])
                        ),
                    }
                })
            )
        }
    }
}
