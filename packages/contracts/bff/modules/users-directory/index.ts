/**
 * The users-directory SCREEN contract.
 *
 * Search, role and account status are the three controls the users page has;
 * they are all resolved by the identity service, not filtered in the browser.
 */

import z from 'zod/v4'

import { userSchema } from '@deployer/contracts-entities'
import { standard, standardDomainErrorContracts } from '@deployer/orpc-utils'

import { screenListMetaSchema } from '../shared/meta'

export const usersDirectoryQuerySchema = z
    .object({
        /** Matched against name OR email by the service (`ilike`). */
        search: z.string().trim().max(200).optional(),
        /** A role NAME (roles are rows, so the entity cannot enumerate them). */
        role: z.string().min(1).max(100).optional(),
        status: z.enum(['all', 'active', 'banned']).default('all'),
        sortBy: z
            .enum(['createdAt', 'name', 'email', 'updatedAt'])
            .default('createdAt'),
        sortDirection: z.enum(['asc', 'desc']).default('desc'),
        limit: z.coerce.number().int().positive().max(100).default(20),
        offset: z.coerce.number().int().nonnegative().default(0),
    })
    .strict()

export type UsersDirectoryQuery = z.infer<typeof usersDirectoryQuerySchema>

const userDirectoryOps = standard.zod(userSchema, 'bffUserDirectory')

export const bffUserDirectoryContract = userDirectoryOps
    .list()
    .path('/users')
    .input((b) => b.query(usersDirectoryQuerySchema))
    .output(
        z.object({
            data: z.array(userSchema),
            meta: screenListMetaSchema,
        })
    )
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()
