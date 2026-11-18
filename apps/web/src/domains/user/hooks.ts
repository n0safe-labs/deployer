/**
 * User Domain - Client Hooks
 *
 * React hooks for user management with automatic cache invalidation
 */

'use client'

import { keepPreviousData, useMutation, useQuery } from '@tanstack/react-query'

import { AuthSignin } from '@/routes'

import { wrapWithInvalidations } from '../shared/helpers'

import { userEndpoints, toUserFilter, type UserCountFilter } from './endpoints'
import { userInvalidations } from './invalidations'

// Wrap endpoints with automatic invalidation
const enhancedUser = wrapWithInvalidations(userEndpoints, userInvalidations)

// ============================================================================
// QUERY HOOKS (Read Operations)
// ============================================================================

const UUID_RE =
    /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i

/** Only fetch when the id is a real UUID — never a `:id` route-template placeholder. */
function isIdUsable(id: string | undefined | null): id is string {
    return typeof id === 'string' && UUID_RE.test(id)
}

/**
 * List users with filters
 *
 * A new filter/page key keeps the rows on screen while the next page lands.
 */
export function useUserList(
    input: Parameters<typeof userEndpoints.list.call>[0],
    options?: { enabled?: boolean }
) {
    return useQuery({
        ...userEndpoints.list.queryOptions({
            input,
            enabled: options?.enabled ?? true,
        }),
        placeholderData: keepPreviousData,
    })
}

/**
 * Get user by ID
 */
export function useUser(userId: string) {
    return useQuery({
        ...userEndpoints.findById.queryOptions({
            input: { params: { id: userId } },
        }),
        enabled: isIdUsable(userId),
    })
}

/**
 * Check if email is available
 */
export function useCheckEmail(email: string, options?: { enabled?: boolean }) {
    return useQuery(
        userEndpoints.checkEmail.queryOptions({
            input: { email },
            enabled: options?.enabled ?? !!email,
        })
    )
}

/**
 * Accounts matching `filter`, counted by the server.
 *
 * The count contract takes an untyped filter, but the API reads the same fields
 * `list` does — this is the deployment-wide number, not the loaded page.
 */
export function useUserCount(
    filter?: UserCountFilter,
    options?: { enabled?: boolean }
) {
    return useQuery({
        ...userEndpoints.count.queryOptions({
            input: {
                query:
                    filter === undefined
                        ? {}
                        : { filter: toUserFilter(filter) },
            },
        }),
        enabled: options?.enabled ?? true,
    })
}

// ============================================================================
// MUTATION HOOKS (Write Operations)
// ============================================================================

/**
 * Create user mutation
 * Invalidates user list after creation
 */
export function useCreateUser() {
    return useMutation(
        userEndpoints.create.mutationOptions({
            onSuccess: enhancedUser.create.withInvalidationOnSuccess(),
        })
    )
}

/**
 * Update user mutation
 * Invalidates both the specific user and the user list
 */
export function useUpdateUser() {
    return useMutation(
        userEndpoints.update.mutationOptions({
            onSuccess: enhancedUser.update.withInvalidationOnSuccess(),
        })
    )
}

/**
 * Delete user mutation
 * Invalidates user list and removes the deleted user from cache
 */
export function useDeleteUser() {
    return useMutation(
        userEndpoints.delete.mutationOptions({
            onSuccess: enhancedUser.delete.withInvalidationOnSuccess(),
        })
    )
}

// ============================================================================
// COMPOSITE HOOKS
// ============================================================================

/**
 * Get all user mutations in one hook
 */
export function useUserActions() {
    const create = useCreateUser()
    const update = useUpdateUser()
    const deleteUser = useDeleteUser()

    return {
        create,
        update,
        delete: deleteUser,

        isLoading: {
            create: create.isPending,
            update: update.isPending,
            delete: deleteUser.isPending,
        },

        errors: {
            create: create.error,
            update: update.error,
            delete: deleteUser.error,
        },
    }
}

/**
 * Download the caller's own data (`AUTH-032`).
 *
 * A mutation rather than a query because the response is a document to save, not state to cache.
 */
export function useExportSelfData() {
    return useMutation(userEndpoints.exportSelf.mutationOptions({}))
}

/**
 * Delete the caller's own account (`AUTH-032`).
 *
 * On success the session is gone with the row, so the page signs out and returns to the sign-in screen.
 */
export function useDeleteSelf() {
    return useMutation(
        userEndpoints.deleteSelf.mutationOptions({
            onSuccess: () => {
                window.location.assign(AuthSignin())
            },
        })
    )
}
