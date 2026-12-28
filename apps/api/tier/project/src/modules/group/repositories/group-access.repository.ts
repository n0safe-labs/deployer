import { and, asc, eq } from 'drizzle-orm'
import { Context, Effect } from 'effect'

import {
    projectCollaborators,
    projects,
} from '@deployer/schema/global/project/deployment'
import {
    groupGrants,
    groups,
    type GroupGrantRow,
} from '@deployer/schema/global/project/group'
import type { DatabasePort } from '@deployer/shared/core/modules/database/storage'

import { projectStorage } from '@project/core/database/project-db'

import { ProjectConflict } from '../../project/domain/project/project.errors'
import { ProjectInfraFailure } from '../../project/project.failures'

/** The same cap the group store enforces on the tree. */
const MAX_DEPTH = 8

/** One node of a group's access chain: the group itself, then each ancestor up to its project root. */
export type GroupChainEntry = {
    readonly id: string
    readonly parentId: string | null
    readonly projectId: string | null
    readonly ownerId: string
    readonly name: string
    readonly slug: string
}

export type GroupGrantCreate = {
    readonly groupId: string
    readonly subjectType: GroupGrantRow['subjectType']
    readonly subjectId: string
    readonly role: GroupGrantRow['role']
}

export type GroupAccessRepositoryShape = {
    readonly list: (
        groupId: string
    ) => Effect.Effect<GroupGrantRow[], unknown, DatabasePort>
    readonly findById: (
        grantId: string
    ) => Effect.Effect<GroupGrantRow | undefined, unknown, DatabasePort>
    readonly create: (
        actorId: string,
        input: GroupGrantCreate
    ) => Effect.Effect<GroupGrantRow, unknown, DatabasePort>
    readonly update: (
        grantId: string,
        role: GroupGrantRow['role']
    ) => Effect.Effect<GroupGrantRow | undefined, unknown, DatabasePort>
    readonly remove: (
        grantId: string
    ) => Effect.Effect<GroupGrantRow | undefined, unknown, DatabasePort>
    readonly chain: (
        groupId: string
    ) => Effect.Effect<GroupChainEntry[], unknown, DatabasePort>
    /**
     * Keep the legacy `project_collaborators` row in step with a USER grant held on
     * a project's top-level group. A grant on a sub-group is not project membership,
     * so it is ignored. The project role is the ladder's nearest rank.
     */
    readonly mirrorGrantToCollaborator: (
        actorId: string,
        groupId: string,
        userId: string,
        role: GroupGrantRow['role']
    ) => Effect.Effect<void, unknown, DatabasePort>
    /** Remove the legacy row when the grant that mirrored it is removed. */
    readonly removeMirroredCollaborator: (
        groupId: string,
        userId: string
    ) => Effect.Effect<void, unknown, DatabasePort>
}

/** The project role that carries the same authority as a group role. */
function projectRoleOfGroupRole(
    role: GroupGrantRow['role']
): 'maintainer' | 'deployer' | 'viewer' | null {
    switch (role) {
        case 'maintainer':
            return 'maintainer'
        case 'developer':
            return 'deployer'
        case 'viewer':
            return 'viewer'
        case 'owner':
            // Project ownership is the project row; a grant never rewrites it.
            return null
    }
}

/**
 * Grants held on groups, and the stored ancestor chain that decides which of them apply.
 *
 * Every method yields the database at call time. The chain is read from `groups.parentId`, never
 * from a caller-supplied list, and stops after the project root (`projectId !== null`) or the tree
 * root (`parentId === null`); a cycle or a tree deeper than the store allows truncates the chain,
 * which can only narrow access.
 */
export class GroupAccessRepository extends Context.Service<
    GroupAccessRepository,
    GroupAccessRepositoryShape
>()('project/GroupAccessRepository') {
    static readonly live = class GroupAccessRepositoryImpl implements GroupAccessRepositoryShape {
        list(groupId: string): ReturnType<GroupAccessRepositoryShape['list']> {
            return projectStorage((db) =>
                db
                    .select()
                    .from(groupGrants)
                    .where(eq(groupGrants.groupId, groupId))
                    .orderBy(asc(groupGrants.createdAt), asc(groupGrants.id))
            )
        }

        findById(
            grantId: string
        ): ReturnType<GroupAccessRepositoryShape['findById']> {
            return Effect.gen(function* () {
                const [row] = yield* projectStorage((db) =>
                    db
                        .select()
                        .from(groupGrants)
                        .where(eq(groupGrants.id, grantId))
                        .limit(1)
                )
                return row
            })
        }

        create(
            actorId: string,
            input: GroupGrantCreate
        ): ReturnType<GroupAccessRepositoryShape['create']> {
            return Effect.gen(function* () {
                const rows = yield* projectStorage((db) =>
                    db
                        .insert(groupGrants)
                        .values({
                            groupId: input.groupId,
                            subjectType: input.subjectType,
                            subjectId: input.subjectId,
                            role: input.role,
                            createdBy: actorId,
                        })
                        .returning()
                ).pipe(
                    Effect.mapError((error) =>
                        error instanceof ProjectConflict
                            ? new ProjectConflict({
                                  reason: 'This subject already has a grant on that group.',
                              })
                            : error
                    )
                )
                const [row] = rows
                if (row === undefined) {
                    return yield* Effect.fail(
                        new ProjectInfraFailure({
                            cause: new Error('The grant could not be saved.'),
                        })
                    )
                }
                return row
            })
        }

        update(
            grantId: string,
            role: GroupGrantRow['role']
        ): ReturnType<GroupAccessRepositoryShape['update']> {
            return Effect.gen(function* () {
                const [row] = yield* projectStorage((db) =>
                    db
                        .update(groupGrants)
                        .set({ role, updatedAt: new Date() })
                        .where(eq(groupGrants.id, grantId))
                        .returning()
                )
                return row
            })
        }

        remove(
            grantId: string
        ): ReturnType<GroupAccessRepositoryShape['remove']> {
            return Effect.gen(function* () {
                const [row] = yield* projectStorage((db) =>
                    db
                        .delete(groupGrants)
                        .where(eq(groupGrants.id, grantId))
                        .returning()
                )
                return row
            })
        }

        mirrorGrantToCollaborator(
            actorId: string,
            groupId: string,
            userId: string,
            role: GroupGrantRow['role']
        ): ReturnType<GroupAccessRepositoryShape['mirrorGrantToCollaborator']> {
            return Effect.gen(function* () {
                const projectRole = projectRoleOfGroupRole(role)
                if (projectRole === null) return
                const [group] = yield* projectStorage((db) =>
                    db
                        .select({ projectId: groups.projectId })
                        .from(groups)
                        .where(eq(groups.id, groupId))
                        .limit(1)
                )
                const projectId = group?.projectId
                if (projectId === null || projectId === undefined) {
                    // A grant on a sub-group is not project-wide membership.
                    return
                }
                const [project] = yield* projectStorage((db) =>
                    db
                        .select({ ownerId: projects.ownerId })
                        .from(projects)
                        .where(eq(projects.id, projectId))
                        .limit(1)
                )
                if (project?.ownerId === userId) {
                    // Ownership is the project row; never write a contradictory
                    // collaborator membership for the owner.
                    return
                }
                yield* projectStorage((db) =>
                    db
                        .insert(projectCollaborators)
                        .values({
                            projectId,
                            userId,
                            role: projectRole,
                            invitedBy: actorId,
                        })
                        .onConflictDoUpdate({
                            target: [
                                projectCollaborators.projectId,
                                projectCollaborators.userId,
                            ],
                            set: { role: projectRole, updatedAt: new Date() },
                        })
                )
            })
        }

        removeMirroredCollaborator(
            groupId: string,
            userId: string
        ): ReturnType<
            GroupAccessRepositoryShape['removeMirroredCollaborator']
        > {
            return Effect.gen(function* () {
                const [group] = yield* projectStorage((db) =>
                    db
                        .select({ projectId: groups.projectId })
                        .from(groups)
                        .where(eq(groups.id, groupId))
                        .limit(1)
                )
                const projectId = group?.projectId
                if (projectId === null || projectId === undefined) {
                    return
                }
                yield* projectStorage((db) =>
                    db
                        .delete(projectCollaborators)
                        .where(
                            and(
                                eq(projectCollaborators.projectId, projectId),
                                eq(projectCollaborators.userId, userId)
                            )
                        )
                )
            })
        }

        chain(
            groupId: string
        ): ReturnType<GroupAccessRepositoryShape['chain']> {
            return Effect.gen(function* () {
                const rows: GroupChainEntry[] = []
                const seen = new Set<string>()
                let cursor: string | null = groupId
                while (
                    cursor !== null &&
                    !seen.has(cursor) &&
                    rows.length < MAX_DEPTH
                ) {
                    seen.add(cursor)
                    const id = cursor
                    /* eslint-disable @typescript-eslint/no-unsafe-assignment, @typescript-eslint/no-unsafe-argument, @typescript-eslint/no-unsafe-member-access, @typescript-eslint/no-unsafe-return --
                       The schema package's declaration build widens this Drizzle table to
                       `any` under the type-aware rule; the row is annotated as
                       GroupChainEntry and validated by the group service. */
                    const found = (yield* projectStorage((db) =>
                        db
                            .select({
                                id: groups.id,
                                parentId: groups.parentId,
                                projectId: groups.projectId,
                                ownerId: groups.ownerId,
                                name: groups.name,
                                slug: groups.slug,
                            })
                            .from(groups)
                            .where(eq(groups.id, id))
                            .limit(1)
                    )) as GroupChainEntry[]
                    const [row] = found
                    if (row === undefined) break
                    rows.push(row)
                    if (row.parentId === null || row.projectId !== null) break
                    cursor = row.parentId
                    /* eslint-enable @typescript-eslint/no-unsafe-assignment, @typescript-eslint/no-unsafe-argument, @typescript-eslint/no-unsafe-member-access, @typescript-eslint/no-unsafe-return */
                }
                return rows
            })
        }
    }
}
