'use client'

import { useQueries, useQuery } from '@tanstack/react-query'

import { toUserFilter, userEndpoints } from '@/domains/user/endpoints'

import { roleEndpoints } from './endpoints'

export type RoleScope =
    'platform' | 'project' | 'environment' | 'service' | 'node'

/** One role as the server stores it: the name `user.role` holds, its label, rank and granted permissions. */
export interface RoleOption {
    id: string
    name: string
    scope: RoleScope
    rank: number
    label: string
    description: string | null
    color: string | null
    isSystem: boolean
    permissions: string[]
}

/**
 * The roles of one scope, strongest first.
 *
 * Cached for five minutes: the catalogue changes when the seed changes, which is a deploy, not a page interaction.
 */
export function useRoles(scope: RoleScope = 'platform') {
    return useQuery(
        roleEndpoints.list.queryOptions({
            input: { query: { scope } },
            staleTime: 5 * 60_000,
        })
    )
}

/** The platform roles, ready for a picker. Empty until the catalogue loads, never a hardcoded fallback. */
export function usePlatformRoles(): {
    roles: RoleOption[]
    isLoading: boolean
} {
    const query = useRoles('platform')
    return { roles: query.data?.data ?? [], isLoading: query.isLoading }
}

/**
 * How many accounts hold each of `names`.
 *
 * The API refuses to delete a role while anyone holds it, so the blast radius is
 * read from the same `user.count` the server uses — one count per role, never a
 * derived or placeholder number. `undefined` means "not counted" (still loading,
 * or the caller lacks `user:list`), which the UI renders as unknown, not as zero.
 */
export function useRoleHolderCounts(
    names: readonly string[],
    options: { enabled?: boolean } = {}
): { counts: Record<string, number | undefined>; isLoading: boolean } {
    const queries = useQueries({
        queries: names.map((name) => ({
            ...userEndpoints.count.queryOptions({
                input: { query: { filter: toUserFilter({ role: name }) } },
            }),
            enabled: options.enabled ?? true,
        })),
    })
    return {
        counts: Object.fromEntries(
            names.map((name, index) => [name, queries[index]?.data?.count])
        ),
        isLoading: queries.some((query) => query.isLoading),
    }
}
