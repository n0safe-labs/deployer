/**
 * The projects-directory SCREEN contract — the reference module for filters.
 *
 * ── THE THREE FILTER LAYERS, IN ORDER ───────────────────────────────────────
 * 1. THIS contract. What the browser may send. It is deliberately small: a
 *    search box, a sort, a page. It has no operator language, no relation
 *    paths, no arbitrary field names.
 * 2. The project service's contract (`project.list`). Rich and business
 *    complete: `{ field: { operator, value } }` with the operators the database
 *    implements.
 * 3. The repository. `listBuilder` applies the operator to a column (or a
 *    subquery) and forces the caller's scope.
 *
 * The translation from (1) to (2) lives in `ProjectsDirectoryService` (BFF),
 * using `mapScreenFilters`. A field that is not declared below cannot be
 * filtered, so a client cannot ask the service for more than this screen needs.
 */

import z from 'zod/v4'

import { projectSchema } from '@deployer/contracts-entities'
import { standard, standardDomainErrorContracts } from '@deployer/orpc-utils'

/** One project plus the roll-up no single service holds. */
export const projectOverviewSchema = z.object({
    project: projectSchema,
    serviceCount: z.number(),
    deploymentCount: z.number(),
    lastDeployedAt: z.string().nullable(),
    /** Share of services whose latest deployment succeeded, 0-1, null when none. */
    healthRatio: z.number().nullable(),
})

export const projectOverviewListSchema = z.object({
    items: z.array(projectOverviewSchema),
    total: z.number(),
    hasMore: z.boolean(),
    /** Per-source outcome, so a partial failure degrades instead of failing. */
    sections: z
        .array(
            z.object({
                name: z.string(),
                ok: z.boolean(),
                reason: z.string().optional(),
            })
        )
        .optional(),
})

/**
 * What the projects screen may ask for.
 *
 * `.strict()` is the allowlist at runtime as well as in types: an unknown query
 * parameter is rejected, not silently ignored. Adding a filter here is a
 * deliberate act with a matching translation line; the client cannot smuggle a
 * service operator through.
 */
export const projectsDirectoryQuerySchema = z
    .object({
        /** Matched against the project name by the service (`ilike`); empty means no search. */
        search: z.string().trim().max(200).optional(),
        /** Server-side sorts the service can actually perform. */
        sortBy: z.enum(['updatedAt', 'createdAt', 'name']).default('updatedAt'),
        sortDirection: z.enum(['asc', 'desc']).default('desc'),
        limit: z.coerce.number().int().positive().max(100).default(20),
        offset: z.coerce.number().int().nonnegative().default(0),
    })
    .strict()

export type ProjectsDirectoryQuery = z.infer<
    typeof projectsDirectoryQuerySchema
>

const projectDirectoryOps = standard.zod(
    projectOverviewListSchema,
    'bffProjectDirectory'
)

/**
 * The projects screen, in one round trip.
 *
 * Pagination applies to PROJECTS; the roll-up is read for that page only.
 */
export const bffProjectDirectoryContract = projectDirectoryOps
    .list()
    .path('/projects')
    .input((b) => b.query(projectsDirectoryQuerySchema))
    .output(projectOverviewListSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()
