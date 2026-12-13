import { user } from '@deployer/schema/global/identity/auth'
import { roleExists } from '@deployer/shared/core/authz/role-catalog/role-catalog'

import type { User, UserPatch } from '../domain/user.types'

/**
 * Whether an update/delete removes the LAST active owner (`SEC-081`), as a pure refusal.
 *
 * `ownerIds` is the locked set of active `superAdmin` rows read in the SAME transaction; the caller then refuses before
 * writing. Two concurrent demotions therefore serialise on the row locks: the loser sees one remaining owner and is
 * refused, instead of both seeing two and committing.
 */
export function ownerRemovalRefusal(input: {
    readonly ownerIds: readonly string[]
    readonly targetId: string
    readonly patch: UserPatch
}): string | null {
    const removesOwner =
        (input.patch.role !== undefined && input.patch.role !== 'superAdmin') ||
        input.patch.banned === true
    if (!removesOwner) return null
    if (!input.ownerIds.includes(input.targetId)) return null
    return input.ownerIds.length <= 1
        ? 'the last active super admin cannot be demoted, banned or deleted'
        : null
}

export function toUser(row: typeof user.$inferSelect): User {
    const role = toRole(row.role)
    return {
        id: row.id,
        name: row.name,
        email: row.email,
        emailVerified: row.emailVerified,
        image: row.image ?? null,
        createdAt: row.createdAt,
        updatedAt: row.updatedAt,
        ...(role === undefined ? {} : { role }),
        ...(row.banned === null ? {} : { banned: row.banned }),
    }
}

function toRole(value: string): User['role'] | undefined {
    // The catalogue is the list of roles (rows, so a custom role counts); a name it does not know is not a filter.
    return roleExists(value) ? value : undefined
}
