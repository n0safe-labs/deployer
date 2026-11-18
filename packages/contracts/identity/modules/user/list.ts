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
const userListConfig = createFilterConfig(userOps)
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
        id: {
            schema: userSchema.shape.id,
            operators: ['eq', 'ne', 'in', 'notIn'] as const,
        },
        email: {
            schema: userSchema.shape.email,
            operators: ['eq', 'like', 'ilike'] as const,
        },
        name: {
            schema: userSchema.shape.name,
            operators: ['eq', 'like', 'ilike'] as const,
        },
        emailVerified: {
            schema: userSchema.shape.emailVerified,
            operators: ['eq', 'ne'] as const,
        },
        role: {
            schema: userSchema.shape.role.unwrap(),
            operators: ['eq', 'ne', 'in', 'notIn'] as const,
        },
        banned: {
            schema: userSchema.shape.banned.unwrap(),
            operators: ['eq', 'ne', 'isNull', 'isNotNull'] as const,
        },
        createdAt: {
            schema: userSchema.shape.createdAt,
            operators: ['gt', 'gte', 'lt', 'lte', 'between'] as const,
        },
    })
    .buildConfig()

// Export reusable query configuration schemas
export const userListConfigSchemas = userListConfig

// Build the list contract
export const userListContract = userOps
    .list(userListConfig)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

// Export input type helper - computed from the config
export type UserListInput = ComputeInputSchema<typeof userListConfigSchemas>
