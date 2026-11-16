import { access } from '@deployer/auth/authz/meta'
import { projectSchema } from '@deployer/contracts-entities'
import {
    createFilterConfig,
    standard,
    type ComputeInputSchema,
    standardDomainErrorContracts,
} from '@deployer/orpc-utils'

// Create standard operations builder for projects
const projectOps = standard.zod(projectSchema, 'project')

// Build reusable list config with fluent API
const projectListConfig = createFilterConfig(projectOps)
    .withPagination({
        defaultLimit: 20,
        maxLimit: 100,
        includeOffset: true,
    } as const)
    .withSorting(['createdAt', 'name', 'updatedAt'] as const, {
        defaultField: 'updatedAt',
        defaultDirection: 'desc',
    })
    .withFiltering({
        id: projectSchema.shape.id,
        name: {
            schema: projectSchema.shape.name,
            operators: ['eq', 'like', 'ilike'] as const,
        },
        ownerId: projectSchema.shape.ownerId,
        /**
         * Membership filter: projects the user OWNS or COLLABORATES on.
         *
         * The service always narrows a caller's query by their own membership, so
         * this is not a way to read somebody else's projects — passing another
         * user's id is intersected with (and therefore cannot widen) the caller's
         * accessible set.
         */
        memberId: projectSchema.shape.ownerId,
    })
    .buildConfig()

// Export reusable query configuration schemas
export const projectListConfigSchemas = projectListConfig

// Build the list contract
export const projectListContract = projectOps
    .list(projectListConfig)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .meta(access({ permission: 'project:read' }))
    .build()

// Export input type helper - computed from the config
export type ProjectListInput = ComputeInputSchema<
    typeof projectListConfigSchemas
>
