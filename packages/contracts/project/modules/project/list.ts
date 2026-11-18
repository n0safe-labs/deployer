import z from 'zod/v4'

import {
    listMetaSchema,
    listQueryTextSchema,
} from '@deployer/contracts-common/list-query.schema'
import {
    projectSchema,
    projectWithStatsSchema,
} from '@deployer/contracts-entities'
import {
    createFilterConfig,
    standard,
    type ComputeInputSchema,
    standardDomainErrorContracts,
} from '@deployer/orpc-utils'

// Create standard operations builder for projects
const projectOps = standard.zod(projectSchema, 'project')

// Build reusable list config with fluent API
const projectListBuilder = createFilterConfig(projectOps)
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

const projectListConfig = projectListBuilder.buildConfig()

/** The query schema the fluent builder generates (`limit`, `offset`, `sortBy`, `filter`…). */
const projectListQuerySchema = projectListBuilder.buildInputSchema()

/**
 * `?archived=1` — archived projects are excluded by default.
 *
 * The archive state is not a project COLUMN the filter config can name, so it is
 * added beside the generated query instead of as a filter field.
 */
export const projectArchivedQuerySchema = z
    .union([
        z.boolean(),
        z.literal('1'),
        z.literal('0'),
        z.literal('true'),
        z.literal('false'),
    ])
    .optional()
    .transform((value) => value === true || value === '1' || value === 'true')

/** `q` matches the project name. */
const projectListExtrasQuerySchema = z.object({
    archived: projectArchivedQuerySchema,
    q: listQueryTextSchema,
})

// Export reusable query configuration schemas
export const projectListConfigSchemas = projectListConfig

// Build the list contract
export const projectListContract = projectOps
    .list(projectListConfig)
    .input(
        z.object({
            // `prefault({})`, for the same reason the generated input has it: an absent
            // query must still run the schema so `limit`/`sort` defaults apply.
            query: z
                .intersection(
                    projectListQuerySchema,
                    projectListExtrasQuerySchema
                )
                .prefault({} as never),
        })
    )
    // Every row carries its own server-computed `_count` and `latestDeployment`:
    // the list page must not derive either from a second client-side window.
    .output(
        z.object({ data: z.array(projectWithStatsSchema), meta: listMetaSchema })
    )
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

// Export input type helper - computed from the config
export type ProjectListInput = ComputeInputSchema<
    typeof projectListConfigSchemas
> & {
    /** `true` (or `?archived=1`) includes archived projects. */
    archived?: boolean
    /** Free text over the project name. */
    q?: string
}
