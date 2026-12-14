import z from 'zod/v4'

import { listMetaSchema } from '@deployer/contracts-common/list-query.schema'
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

// Build the list declaration ONCE: the contract and the input type derive from
// this same builder.
const projectListQuery = createFilterConfig(projectOps)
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
        id: {
            schema: projectSchema.shape.id,
            operators: ['eq', 'ne', 'in', 'notIn'] as const,
        },
        name: {
            schema: projectSchema.shape.name,
            operators: ['eq', 'like', 'ilike'] as const,
        },
        ownerId: {
            schema: projectSchema.shape.ownerId,
            operators: ['eq', 'ne', 'in', 'notIn'] as const,
        },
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
        /**
         * Archive filter (E02): `archived` is not a column — it reads
         * `metadata->>'archivedAt'` (migration 0214 indexes that
         * expression).
         *
         * The service MUST default to `archived = false` when this filter
         * is absent, so a bare list never shows archived projects;
         * `archived: true` is the explicit opt-in (e.g. an "archived"
         * view), and `archived: false` asks for live projects only.
         */
        archived: { schema: z.boolean(), operators: ['eq'] as const },
    })

// Reusable query configuration schemas
export const projectListConfigSchemas = projectListQuery.buildConfig()

// Build the list contract
export const projectListContract = projectOps
    .list(projectListConfigSchemas)
    // Every row carries its own server-computed `_count` and `latestDeployment`:
    // the list page must not derive either from a second client-side window.
    .output(
        z.object({
            data: z.array(projectWithStatsSchema),
            meta: listMetaSchema,
        })
    )
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

// Export input type helper - computed from the config
export type ProjectListInput = ComputeInputSchema<
    typeof projectListConfigSchemas
>
