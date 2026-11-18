import { projectSchema } from '@deployer/contracts-entities'
import {
    createFilterConfig,
    standard,
    type ComputeInputSchema,
    standardDomainErrorContracts,
} from '@deployer/orpc-utils'

// Create standard operations builder for projects
const projectOps = standard.zod(projectSchema, 'project')

// Build the list declaration ONCE: the contract, the input types and the
// persistence spec are all views of this same builder.
export const projectListQuery = createFilterConfig(projectOps)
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
        memberId: {
            schema: projectSchema.shape.ownerId,
            // The resolver implements equality only; advertising more would
            // accept filters the database silently ignores.
            operators: ['eq'] as const,
        },
    })

// Reusable query configuration schemas
export const projectListConfigSchemas = projectListQuery.buildConfig()

// The DB side consumes this SAME spec (see ProjectStoreImpl.findMany).
export const projectListSpec = projectListQuery.buildSpec()

// Build the list contract
export const projectListContract = projectOps
    .list(projectListConfigSchemas)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

// Export input type helper - computed from the config
export type ProjectListInput = ComputeInputSchema<
    typeof projectListConfigSchemas
>
