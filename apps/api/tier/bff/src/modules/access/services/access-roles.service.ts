import { Context, Effect } from 'effect'

import type { AccessRoles } from '@deployer/bff-contracts'

import { IdentityReadsPort } from '@/clients/service-clients.ports'

import {
    optional,
    type Section,
} from '../../shared/services/screen-read.service'
import {
    buildCatalog,
    isGrantable,
    platformRoles,
    toRoleBase,
    viewerOf,
} from '../access.mapper'
import { readRoleCatalogue, unreadSources } from '../access.reads'

/** A new custom role as the screen sends it. */
export interface RoleDraft {
    name: string
    label: string
    rank: number
    description: string | null
    permissions: string[]
}

/** The fields of a role that may change; the name never does. */
export interface RolePatch {
    label?: string | undefined
    rank?: number | undefined
    description?: string | null | undefined
    permissions?: string[] | undefined
}

/**
 * The role catalogue and its editor.
 *
 * ── WHY THE CATALOGUE IS FOLDED INTO THE LIST ───────────────────────────────
 * The matrix and the editor both need the permissions the platform declares. That vocabulary is
 * code, not data, so it ships with the roles: the screen never imports the permission table and
 * cannot claim a capability the server does not know. `grantable` on each permission already
 * accounts for what the caller holds, because the service refuses a grant its actor lacks.
 *
 * ── WHY A HOLDER COUNT CAN BE `null` ────────────────────────────────────────
 * Deleting a role is refused while an account holds it, so the count is the blast radius. Counting
 * needs `user:list`; without it the number is unknown, which is not zero.
 */
class AccessRolesServiceImpl {
    list(viewerId: string, roleName: string | null) {
        return Effect.gen(function* () {
            const identity = yield* IdentityReadsPort
            const sections: Section[] = []

            const roles = yield* optional(
                sections,
                'roles',
                readRoleCatalogue()
            )
            if (roles === null) {
                const unread: AccessRoles = {
                    roles: [],
                    catalog: [],
                    notChecked: unreadSources(sections),
                }
                return unread
            }

            const viewer = viewerOf(viewerId, roleName, roles)
            const platform = platformRoles(roles)
            const counts = yield* Effect.all(
                platform.map((role) =>
                    optional(
                        sections,
                        'accounts',
                        identity.effect.user.count({
                            query: {
                                filter: {
                                    role: {
                                        operator: 'eq' as const,
                                        value: role.name,
                                    },
                                },
                            },
                        })
                    )
                ),
                { concurrency: 'unbounded' }
            )

            const answer: AccessRoles = {
                roles: platform.map((role, index) => ({
                    ...toRoleBase(role),
                    holders: counts[index]?.count ?? null,
                    grantable: isGrantable(role, viewer.rank),
                })),
                catalog: buildCatalog(new Set(viewer.capabilities)),
                notChecked: unreadSources(sections),
            }
            return answer
        })
    }

    create(draft: RoleDraft) {
        return Effect.gen(function* () {
            const identity = yield* IdentityReadsPort
            const created = yield* identity.effect.role.create({
                name: draft.name,
                scope: 'platform' as const,
                rank: draft.rank,
                label: draft.label,
                description: draft.description,
                color: null,
                permissions: draft.permissions,
            })
            return toRoleBase(created)
        })
    }

    update(id: string, patch: RolePatch) {
        return Effect.gen(function* () {
            const identity = yield* IdentityReadsPort
            const updated = yield* identity.effect.role.update({
                params: { id },
                body: {
                    ...(patch.label === undefined
                        ? {}
                        : { label: patch.label }),
                    ...(patch.rank === undefined ? {} : { rank: patch.rank }),
                    ...(patch.description === undefined
                        ? {}
                        : { description: patch.description }),
                    ...(patch.permissions === undefined
                        ? {}
                        : { permissions: patch.permissions }),
                },
            })
            return toRoleBase(updated)
        })
    }

    remove(id: string) {
        return Effect.gen(function* () {
            const identity = yield* IdentityReadsPort
            yield* identity.effect.role.delete({ params: { id } })
            return { deleted: true as const }
        })
    }
}

export type AccessRolesServiceShape = AccessRolesServiceImpl

/** A `Context.Service`, so a procedure `yield*`s it instead of taking it in a constructor. */
export class AccessRolesService extends Context.Service<
    AccessRolesService,
    AccessRolesServiceShape
>()('bff/AccessRolesService') {
    static readonly live = AccessRolesServiceImpl
}
