import z from 'zod/v4'

import {
    listMetaSchema,
    listQueryTextSchema,
} from '@deployer/contracts-common/list-query.schema'
import { userSchema } from '@deployer/contracts-entities'
import {
    createFilterConfig,
    standard,
    type ComputeInputSchema,
    standardDomainErrorContracts,
} from '@deployer/orpc-utils'

// Create standard operations builder for users
const userOps = standard.zod(userSchema, 'user')

// Build reusable list config with fluent API
const userListBuilder = createFilterConfig(userOps)
    .withPagination({
        defaultLimit: 20,
        maxLimit: 100,
        includeOffset: true,
    } as const)
    .withSorting(['createdAt', 'name', 'email', 'updatedAt'] as const, {
        defaultField: 'createdAt',
        defaultDirection: 'desc',
    })
    .withFiltering({
        id: userSchema.shape.id,
        email: {
            schema: userSchema.shape.email,
            operators: ['eq', 'like', 'ilike'] as const,
        },
        name: {
            schema: userSchema.shape.name,
            operators: ['eq', 'like', 'ilike'] as const,
        },
        emailVerified: {
            schema: z.boolean(),
            operators: ['eq'] as const,
        },
        /**
         * The stored `user.role` slug, filtered exactly.
         *
         * A plain string, not `userSchema.shape.role`: custom roles are rows the
         * enum does not know, and "who holds `auditor`" is exactly the read a role
         * delete guard needs.
         */
        role: {
            schema: z.string().min(2).max(32),
            operators: ['eq'] as const,
        },
        /** Account suspension, so the access review can count it server-side. */
        banned: {
            schema: z.boolean(),
            operators: ['eq'] as const,
        },
        createdAt: {
            schema: userSchema.shape.createdAt,
            operators: ['gt', 'gte', 'lt', 'lte', 'between'] as const,
        },
    })

// Export reusable query configuration schemas
export const userListConfigSchemas = userListBuilder.buildConfig()

/** `q` matches the name or the email — the one field the palette searches too. */
export const userListExtrasSchema = z.object({
    q: listQueryTextSchema,
})

export const userListQuerySchema = z.intersection(
    userListBuilder.buildInputSchema(),
    userListExtrasSchema
)

// Build the list contract
export const userListContract = userOps
    .list(userListConfigSchemas)
    .input(
        z.object({
            query: userListQuerySchema.prefault({} as never),
        })
    )
    .output(z.object({ data: z.array(userSchema), meta: listMetaSchema }))
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

// Export input type helper - computed from the config
export type UserListInput = ComputeInputSchema<
    typeof userListConfigSchemas
> &
    z.infer<typeof userListExtrasSchema>
