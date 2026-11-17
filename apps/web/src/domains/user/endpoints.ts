import { orpc } from '@/lib/orpc'

/**
 * User domain endpoints
 *
 * All user endpoints use ORPC contracts directly (no custom contracts needed).
 * ORPC provides full CRUD operations with type safety.
 */
export const userEndpoints = {
    /**
     * List users with pagination/filtering/sorting
     */
    list: orpc.user.list,

    /**
     * Delete the CALLER's own account (`AUTH-032`). Needs a fresh passkey step-up; the last super admin is refused.
     */
    deleteSelf: orpc.user.deleteSelf,

    /**
     * Export the CALLER's own data (`AUTH-032`). No id: the server scopes it to the session.
     */
    exportSelf: orpc.user.exportSelf,

    /**
     * Find a single user by ID
     */
    findById: orpc.user.findById,

    /**
     * Create a new user
     */
    create: orpc.user.create,

    /**
     * Update an existing user
     */
    update: orpc.user.update,

    /**
     * Delete a user
     */
    delete: orpc.user.delete,

    /**
     * Check if email is available
     */
    checkEmail: orpc.user.checkEmail,

    /**
     * Get user count statistics
     */
    count: orpc.user.count,
} as const

export type UserEndpoints = typeof userEndpoints

/**
 * The subset of `user.list`/`user.count` filters this app reads.
 *
 * Both fields are exact (`eq`) on the server; `role` is a stored slug so a custom
 * role counts here too.
 */
export interface UserCountFilter {
    role?: string
    banned?: boolean
}

/** The contract's filter shape: every field is `{ operator, value }`. */
export function toUserFilter(filter: UserCountFilter) {
    return {
        ...(filter.role === undefined
            ? {}
            : { role: { operator: 'eq' as const, value: filter.role } }),
        ...(filter.banned === undefined
            ? {}
            : { banned: { operator: 'eq' as const, value: filter.banned } }),
    }
}
