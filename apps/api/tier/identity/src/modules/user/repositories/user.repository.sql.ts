import {
    and,
    asc,
    count,
    desc,
    eq,
    gt,
    gte,
    ilike,
    isNull,
    lt,
    lte,
    or,
    type AnyColumn,
    type SQL,
} from 'drizzle-orm'

import { user } from '@deployer/nest-schema/global/identity/auth'
import { roleExists } from '@deployer/shared/core/authz/role-catalog'

import type { OperatorFilter, UserFilter } from './user.repository.types'
import type { User, UserPatch } from '../domain/user.types'

/** Sort field → column, so a sort key can never become raw SQL. */
export const USER_SORT_COLUMNS = {
    createdAt: user.createdAt,
    name: user.name,
    email: user.email,
    updatedAt: user.updatedAt,
} as const

export const USER_SORT_ORDER = { asc, desc } as const

export function buildWhere(filter: UserFilter): SQL | undefined {
    const conditions: SQL[] = []

    const id = equalityCondition(user.id, filter.id)
    if (id !== undefined) conditions.push(id)

    const email = textCondition(user.email, filter.email)
    if (email !== undefined) conditions.push(email)

    const name = textCondition(user.name, filter.name)
    if (name !== undefined) conditions.push(name)

    if (filter.emailVerified?.operator === 'eq') {
        const value = filter.emailVerified.value
        if (typeof value === 'boolean') {
            conditions.push(eq(user.emailVerified, value))
        }
    }

    // The stored role slug. `textCondition` takes an `AnyColumn`, so the exact match works without widening the id path.
    const role = textCondition(user.role, filter.role)
    if (role !== undefined) conditions.push(role)

    if (filter.banned?.operator === 'eq') {
        const value = filter.banned.value
        if (value === true) {
            conditions.push(eq(user.banned, true))
        } else if (value === false) {
            // `null` is an account that was never suspended: the ban plugin defaults to false but rows inserted before it
            // existed are null, and "not suspended" must include them.
            const notBanned = or(eq(user.banned, false), isNull(user.banned))
            if (notBanned !== undefined) conditions.push(notBanned)
        }
    }

    const createdAt = rangeCondition(user.createdAt, filter.createdAt)
    if (createdAt !== undefined) conditions.push(createdAt)

    // `_or` from the contract: at least one clause. A clause with no conditions is dropped upstream, so this is never
    // `OR (TRUE)`.
    if (filter.or !== undefined && filter.or.length > 0) {
        const alternatives = filter.or
            .map(buildWhere)
            .filter((clause): clause is SQL => clause !== undefined)
        const anyOf = or(...alternatives)
        if (anyOf !== undefined) conditions.push(anyOf)
    }

    return conditions.length === 0 ? undefined : and(...conditions)
}

function equalityCondition(
    column: typeof user.id,
    filter: OperatorFilter | undefined
): SQL | undefined {
    if (filter?.operator !== 'eq') return undefined
    return typeof filter.value === 'string'
        ? eq(column, filter.value)
        : undefined
}

function textCondition(
    column: AnyColumn,
    filter: OperatorFilter | undefined
): SQL | undefined {
    if (typeof filter?.value !== 'string') return undefined
    const value = filter.value
    if (filter.operator === 'eq') return eq(column, value)
    if (filter.operator === 'like' || filter.operator === 'ilike') {
        // A caller may already send a pattern (`?q` maps to `%term%`); wrapping twice
        // would look for a literal percent sign.
        const pattern = value.includes('%') ? value : `%${value}%`
        return ilike(column, pattern)
    }
    return undefined
}

function rangeCondition(
    column: typeof user.createdAt,
    filter: OperatorFilter | undefined
): SQL | undefined {
    if (filter === undefined) return undefined
    const bounds = toBounds(filter.value)
    if (bounds === undefined) return undefined

    switch (filter.operator) {
        case 'gt':
            return gt(column, bounds[0])
        case 'gte':
            return gte(column, bounds[0])
        case 'lt':
            return lt(column, bounds[0])
        case 'lte':
            return lte(column, bounds[0])
        case 'between':
            return bounds.length === 2
                ? and(gte(column, bounds[0]), lte(column, bounds[1]))
                : undefined
        default:
            return undefined
    }
}

function toBounds(value: unknown): [Date, Date] | [Date] | undefined {
    const raw = Array.isArray(value) ? value : [value]
    const dates: Date[] = []
    for (const item of raw) {
        if (!(item instanceof Date) || Number.isNaN(item.getTime()))
            return undefined
        dates.push(item)
    }
    const [first, second] = dates
    if (first === undefined) return undefined
    if (dates.length === 1) return [first]
    if (dates.length === 2 && second !== undefined) return [first, second]
    return undefined
}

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

export { count }
