import z from 'zod/v4'

import { userSchema } from '@deployer/contracts-entities'
import { standard, standardDomainErrorContracts } from '@deployer/orpc-utils'

const userOps = standard.zod(userSchema, 'user')

/**
 * One account's real sign-in security facts.
 *
 * `twoFactorEnabled` is the column Better Auth's two-factor plugin stores on `user`; it is a
 * boolean, not a method enum. `lastActiveAt` is the newest session timestamp for the account
 * (`updatedAt`, or `createdAt` before the session was ever touched), or `null` when it has never
 * signed in.
 */
export const userSecurityRowSchema = z.object({
    userId: userSchema.shape.id,
    twoFactorEnabled: z.boolean(),
    lastActiveAt: z.coerce.date().nullable(),
})
export type UserSecurityRow = z.output<typeof userSecurityRowSchema>

/** A page of ids at most: the people list itself is capped at 100 rows. */
export const userSecurityInputSchema = z.object({
    userIds: z.array(userSchema.shape.id).min(1).max(100),
})

/**
 * Real security facts for a set of accounts.
 *
 * A batch read is a POST because the ids travel in the body: a repeated query parameter has no
 * single encoding across the oRPC client and the OpenAPI surface. It is still a read — nothing is
 * written — and the caller needs `user:list`, the same capability the people list needs.
 */
export const userSecurityContract = userOps
    .create()
    .path('/security')
    .input((b) => b.body(userSecurityInputSchema))
    .output(z.object({ data: z.array(userSecurityRowSchema) }))
    .tags('User')
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()
