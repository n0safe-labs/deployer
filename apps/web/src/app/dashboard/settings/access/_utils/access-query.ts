import { z } from 'zod'

import type { UserListInput } from '@deployer/identity-contracts'

import { listQuerySchema } from '@/lib/query/grammar'

import type { UseListQueryResult } from '@/lib/query'

/** The lenses of the access ledger. `roles` is a route, not a lens. */
export const ACCESS_VIEWS = ['people', 'review', 'invitations'] as const
export type AccessView = (typeof ACCESS_VIEWS)[number]

/**
 * The access list's URL grammar.
 *
 * Extends the shared grammar with `role` (the stored slug — custom roles
 * included). `view` stays the shared string so `FilterBar` and the saved-view
 * grammar remain assignable; `accessView` narrows it for this area.
 */
export const accessQuerySchema = listQuerySchema.extend({
    role: z.string().default(''),
})

export type AccessQuery = z.infer<typeof accessQuerySchema>

/** The `useListQuery` result this area passes around. */
export type AccessListQuery = UseListQueryResult<AccessQuery>

/** The lens named by the URL, with `people` as the fallback for a missing/older value. */
export function accessView(value: string): AccessView {
    return ACCESS_VIEWS.find((view) => view === value) ?? 'people'
}

/**
 * The contract filter for the directory.
 *
 * `q` searches name OR email through the contract's logical `_or`; `role` is an
 * exact stored slug; `status=banned` means suspended. No filter means the whole
 * directory, which is what an unfiltered ledger should show.
 */
export function accessUserFilter(
    params: Pick<AccessQuery, 'q' | 'role' | 'status'>
): NonNullable<UserListInput['filter']> | undefined {
    const filter: NonNullable<UserListInput['filter']> = {}
    if (params.role !== '') {
        filter.role = { operator: 'eq', value: params.role }
    }
    if (params.status === 'banned') {
        filter.banned = { operator: 'eq', value: true }
    }
    if (params.q !== '') {
        filter._or = [
            { name: { operator: 'ilike', value: params.q } },
            { email: { operator: 'ilike', value: params.q } },
        ]
    }
    return Object.keys(filter).length === 0 ? undefined : filter
}

/** `true` when any of the directory filters is on. */
export function hasUserFilter(
    params: Pick<AccessQuery, 'q' | 'role' | 'status'>
): boolean {
    return params.q !== '' || params.role !== '' || params.status !== ''
}
