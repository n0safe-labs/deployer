import { Context, Effect } from 'effect'

import {
    GROUP_ROLE_ORDER,
    canAssignGroupRole,
    capabilitiesOfRole,
    groupRoleToProjectRole,
    resolveGroupEffectiveAccess,
    type GroupRole,
} from '@deployer/auth'
import type {
    GroupEffectiveAccessView,
    GroupGrantInput,
    GroupGrantView,
} from '@deployer/project-contracts'
import type { GroupGrantRow } from '@deployer/schema/global/project/group'

import type { DatabasePort } from '@deployer/shared/core/modules/database/storage'
import type { Actor } from '@deployer/shared/core/utils/actor.utils'

import {
    ProjectForbidden,
    ResourceNotFound,
} from '../../project/domain/project/project.errors'
import { ProjectEventService } from '../../project/services/project-event.service'
import {
    GroupAccessRepository,
    type GroupChainEntry,
} from '../repositories/group-access.repository'

function grantView(row: GroupGrantRow): GroupGrantView {
    return {
        id: row.id,
        groupId: row.groupId,
        subjectType: row.subjectType,
        subjectId: row.subjectId,
        role: row.role,
        createdBy: row.createdBy,
        createdAt: row.createdAt.toISOString(),
        updatedAt: row.updatedAt.toISOString(),
    }
}

/** `root/child`, for each group of a leaf-first chain. */
function pathsOf(
    chain: readonly GroupChainEntry[]
): ReadonlyMap<string, string> {
    const byId = new Map(chain.map((node) => [node.id, node]))
    const pathOf = (id: string): string => {
        const parts: string[] = []
        const seen = new Set<string>()
        let cursor: string | null = id
        while (cursor !== null && !seen.has(cursor)) {
            const node = byId.get(cursor)
            if (node === undefined) break
            seen.add(cursor)
            parts.unshift(node.slug)
            cursor = node.parentId
        }
        return parts.join('/')
    }
    return new Map(chain.map((node) => [node.id, pathOf(node.id)]))
}

function roleAtLeast(role: GroupRole | null, minimum: GroupRole): boolean {
    return (
        role !== null &&
        GROUP_ROLE_ORDER.indexOf(role) >= GROUP_ROLE_ORDER.indexOf(minimum)
    )
}

function resolveAccess(
    groupId: string,
    chain: readonly GroupChainEntry[],
    grants: readonly GroupGrantRow[],
    userId: string,
    roleNames: readonly string[]
) {
    return resolveGroupEffectiveAccess({
        groupId,
        chain,
        grants,
        subject: { userId, roleNames },
    })
}

function permissionsOf(role: GroupRole | null): string[] {
    return role === null
        ? []
        : [...capabilitiesOfRole(groupRoleToProjectRole(role))].sort()
}

export type GroupAccessServiceShape = {
    readonly list: (
        actor: Actor,
        groupId: string
    ) => Effect.Effect<
        { grants: GroupGrantView[] },
        unknown,
        GroupAccessRepository | DatabasePort
    >
    readonly effective: (
        actor: Actor,
        groupId: string,
        userId?: string
    ) => Effect.Effect<
        GroupEffectiveAccessView,
        unknown,
        GroupAccessRepository | DatabasePort
    >
    readonly create: (
        actor: Actor,
        input: GroupGrantInput
    ) => Effect.Effect<
        GroupGrantView,
        unknown,
        GroupAccessRepository | DatabasePort | ProjectEventService
    >
    readonly update: (
        actor: Actor,
        grantId: string,
        patch: { readonly role?: GroupRole }
    ) => Effect.Effect<
        { ok: true },
        unknown,
        GroupAccessRepository | DatabasePort | ProjectEventService
    >
    readonly remove: (
        actor: Actor,
        grantId: string
    ) => Effect.Effect<
        { ok: true },
        unknown,
        GroupAccessRepository | DatabasePort | ProjectEventService
    >
}

/**
 * Access on the tree of groups.
 *
 * Every decision is taken against the chain the repository reads from `groups.parentId`, so a
 * caller can never nominate the groups whose grants apply (cross-project safety), and a grant is
 * only written on a group that is in the actor's verified chain. The resolver owns the ladder and
 * the match rules; this service owns the gate, the ack shape and the view.
 */
export class GroupAccessService extends Context.Service<
    GroupAccessService,
    GroupAccessServiceShape
>()('project/GroupAccessService') {
    static readonly live = class GroupAccessServiceImpl implements GroupAccessServiceShape {
        /** Every grant on the chain, the group's own first. */
        private grantsIn(chain: readonly GroupChainEntry[]) {
            return Effect.gen(function* () {
                const repository = yield* GroupAccessRepository
                const grants: GroupGrantRow[] = []
                for (const node of chain) {
                    grants.push(...(yield* repository.list(node.id)))
                }
                return grants
            })
        }

        list(
            actor: Actor,
            groupId: string
        ): ReturnType<GroupAccessServiceShape['list']> {
            return Effect.gen({ self: this }, function* () {
                const repository = yield* GroupAccessRepository
                const chain = yield* repository.chain(groupId)
                if (chain.length === 0)
                    return yield* new ResourceNotFound({
                        entity: 'Group',
                        id: groupId,
                    })
                const grants = yield* this.grantsIn(chain)
                const access = resolveAccess(
                    groupId,
                    chain,
                    grants,
                    actor.userId,
                    [actor.role]
                )
                if (!roleAtLeast(access.role, 'viewer'))
                    return yield* new ProjectForbidden({
                        reason: 'You do not have access to this group.',
                    })
                return {
                    grants: grants
                        .filter((grant) => grant.groupId === groupId)
                        .map(grantView),
                }
            })
        }

        effective(
            actor: Actor,
            groupId: string,
            userId?: string
        ): ReturnType<GroupAccessServiceShape['effective']> {
            return Effect.gen({ self: this }, function* () {
                const repository = yield* GroupAccessRepository
                const chain = yield* repository.chain(groupId)
                if (chain.length === 0)
                    return yield* new ResourceNotFound({
                        entity: 'Group',
                        id: groupId,
                    })
                const grants = yield* this.grantsIn(chain)
                const actorAccess = resolveAccess(
                    groupId,
                    chain,
                    grants,
                    actor.userId,
                    [actor.role]
                )
                if (!roleAtLeast(actorAccess.role, 'viewer'))
                    return yield* new ProjectForbidden({
                        reason: 'You do not have access to this group.',
                    })

                const paths = pathsOf(chain)
                if (userId === undefined) {
                    return {
                        groupId,
                        userId: null,
                        effectiveRole: null,
                        entries: grants.map((grant) => ({
                            grantId: grant.id,
                            sourceGroupId: grant.groupId,
                            sourcePath:
                                paths.get(grant.groupId) ?? grant.groupId,
                            subjectType: grant.subjectType,
                            subjectId: grant.subjectId,
                            role: grant.role,
                            inherited: grant.groupId !== groupId,
                        })),
                        permissions: [],
                    }
                }

                // Role-subject grants are matched against the caller's session role. For
                // another account this service has no identity reader, so only explicit
                // `subjectType: 'user'` grants count.
                const roleNames = userId === actor.userId ? [actor.role] : []
                const access = resolveAccess(
                    groupId,
                    chain,
                    grants,
                    userId,
                    roleNames
                )
                // The resolver adds an implicit owner entry (`owner:<groupId>`) that is
                // not a stored grant; the contract's entries describe grants, so only
                // rows are returned. The effective role still includes ownership.
                const stored = new Set(grants.map((grant) => grant.id))
                return {
                    groupId,
                    userId,
                    effectiveRole: access.role,
                    entries: access.entries
                        .filter((entry) => stored.has(entry.grantId))
                        .map((entry) => ({
                            grantId: entry.grantId,
                            sourceGroupId: entry.sourceGroupId,
                            sourcePath:
                                paths.get(entry.sourceGroupId) ??
                                entry.sourceGroupId,
                            subjectType: entry.subjectType,
                            subjectId: entry.subjectId,
                            role: entry.role,
                            inherited: entry.inherited,
                        })),
                    permissions: permissionsOf(access.role),
                }
            })
        }

        create(
            actor: Actor,
            input: GroupGrantInput
        ): ReturnType<GroupAccessServiceShape['create']> {
            return Effect.gen({ self: this }, function* () {
                const repository = yield* GroupAccessRepository
                const chain = yield* repository.chain(input.groupId)
                if (chain.length === 0)
                    return yield* new ResourceNotFound({
                        entity: 'Group',
                        id: input.groupId,
                    })
                const grants = yield* this.grantsIn(chain)
                const actorRole = resolveAccess(
                    input.groupId,
                    chain,
                    grants,
                    actor.userId,
                    [actor.role]
                ).role
                if (!roleAtLeast(actorRole, 'maintainer'))
                    return yield* new ProjectForbidden({
                        reason: 'Only a group owner or maintainer may grant access.',
                    })
                if (!canAssignGroupRole(actorRole, input.role))
                    return yield* new ProjectForbidden({
                        reason: 'A grant cannot be higher than your own role on the group.',
                    })
                const row = yield* repository.create(actor.userId, input)
                if (row.subjectType === 'user') {
                    yield* repository.mirrorGrantToCollaborator(
                        actor.userId,
                        row.groupId,
                        row.subjectId,
                        row.role
                    )
                }
                // After the write: a failed insert emits nothing.
                const events = yield* ProjectEventService
                yield* events.emitEffect(
                    'groupGrantCreated',
                    { groupId: row.groupId, grantId: row.id },
                    {
                        groupId: row.groupId,
                        grantId: row.id,
                        actorId: actor.userId,
                        subjectType: row.subjectType,
                        subjectId: row.subjectId,
                        role: row.role,
                        timestamp: new Date().toISOString(),
                    }
                )
                return grantView(row)
            })
        }

        update(
            actor: Actor,
            grantId: string,
            patch: { readonly role?: GroupRole }
        ): ReturnType<GroupAccessServiceShape['update']> {
            return Effect.gen({ self: this }, function* () {
                const repository = yield* GroupAccessRepository
                const grant = yield* repository.findById(grantId)
                if (grant === undefined)
                    return yield* new ResourceNotFound({
                        entity: 'Group grant',
                        id: grantId,
                    })
                const chain = yield* repository.chain(grant.groupId)
                if (chain.length === 0)
                    return yield* new ResourceNotFound({
                        entity: 'Group',
                        id: grant.groupId,
                    })
                const grants = yield* this.grantsIn(chain)
                const actorRole = resolveAccess(
                    grant.groupId,
                    chain,
                    grants,
                    actor.userId,
                    [actor.role]
                ).role
                if (!roleAtLeast(actorRole, 'maintainer'))
                    return yield* new ProjectForbidden({
                        reason: 'Only a group owner or maintainer may change access.',
                    })
                if (patch.role !== undefined) {
                    if (!canAssignGroupRole(actorRole, patch.role))
                        return yield* new ProjectForbidden({
                            reason: 'A grant cannot be higher than your own role on the group.',
                        })
                    yield* repository.update(grantId, patch.role)
                    if (grant.subjectType === 'user') {
                        yield* repository.mirrorGrantToCollaborator(
                            actor.userId,
                            grant.groupId,
                            grant.subjectId,
                            patch.role
                        )
                    }
                    // The event names the NEW role; the subject still comes from the stored grant.
                    const events = yield* ProjectEventService
                    yield* events.emitEffect(
                        'groupGrantUpdated',
                        { groupId: grant.groupId, grantId },
                        {
                            groupId: grant.groupId,
                            grantId,
                            actorId: actor.userId,
                            subjectType: grant.subjectType,
                            subjectId: grant.subjectId,
                            role: patch.role,
                            timestamp: new Date().toISOString(),
                        }
                    )
                }
                return { ok: true as const }
            })
        }

        remove(
            actor: Actor,
            grantId: string
        ): ReturnType<GroupAccessServiceShape['remove']> {
            return Effect.gen({ self: this }, function* () {
                const repository = yield* GroupAccessRepository
                const grant = yield* repository.findById(grantId)
                if (grant === undefined)
                    return yield* new ResourceNotFound({
                        entity: 'Group grant',
                        id: grantId,
                    })
                const chain = yield* repository.chain(grant.groupId)
                if (chain.length === 0)
                    return yield* new ResourceNotFound({
                        entity: 'Group',
                        id: grant.groupId,
                    })
                const grants = yield* this.grantsIn(chain)
                const actorRole = resolveAccess(
                    grant.groupId,
                    chain,
                    grants,
                    actor.userId,
                    [actor.role]
                ).role
                if (!roleAtLeast(actorRole, 'maintainer'))
                    return yield* new ProjectForbidden({
                        reason: 'Only a group owner or maintainer may revoke access.',
                    })
                yield* repository.remove(grantId)
                if (grant.subjectType === 'user') {
                    yield* repository.removeMirroredCollaborator(
                        grant.groupId,
                        grant.subjectId
                    )
                }
                // `grant` is the row just deleted; the event records what was taken away.
                const events = yield* ProjectEventService
                yield* events.emitEffect(
                    'groupGrantRemoved',
                    { groupId: grant.groupId, grantId },
                    {
                        groupId: grant.groupId,
                        grantId,
                        actorId: actor.userId,
                        subjectType: grant.subjectType,
                        subjectId: grant.subjectId,
                        role: grant.role,
                        timestamp: new Date().toISOString(),
                    }
                )
                return { ok: true as const }
            })
        }
    }
}
