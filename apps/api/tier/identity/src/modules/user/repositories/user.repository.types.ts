import type { User } from '../domain/user.types'

/** A page of users plus the total, so a client can render pagination. */
export type UserPage = {
    readonly data: User[]
    readonly total: number
}
