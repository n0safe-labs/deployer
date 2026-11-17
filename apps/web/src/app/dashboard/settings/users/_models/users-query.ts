import { z } from 'zod'

export const USERS_VIEWS = ['people', 'review'] as const

/**
 * The People screen's URL state.
 *
 * Every filter is in the URL, so a search survives reload and a link to "the
 * suspended accounts" is a link. `page` is 1-based because it is operator-facing.
 */
export const usersQuerySchema = z.object({
    view: z.enum(USERS_VIEWS).default('people'),
    q: z.string().default(''),
    /** Empty means "every role". A custom role name is valid here: the contract filters the stored slug. */
    role: z.string().default(''),
    status: z.enum(['all', 'active', 'banned']).default('all'),
    page: z.number().int().min(1).default(1),
})

export type UsersQuery = z.infer<typeof usersQuerySchema>
export type UsersView = (typeof USERS_VIEWS)[number]
