import z from 'zod/v4'

import {
    listDateRangeSchema,
    listMetaSchema,
    listQueryTextSchema,
} from '@deployer/contracts-common/list-query.schema'
import {
    deploymentSchema,
    deploymentStatusSchema,
    deploymentEnvironmentSchema,
    sourceTypeSchema,
} from '@deployer/contracts-entities'
import {
    createFilterConfig,
    standard,
    type ComputeInputSchema,
    standardDomainErrorContracts,
} from '@deployer/orpc-utils'

const deploymentOps = standard.zod(deploymentSchema, 'deployment')

const deploymentListBuilder = createFilterConfig(deploymentOps)
    .withPagination({
        defaultLimit: 20,
        maxLimit: 100,
        includeOffset: true,
    } as const)
    .withSorting(['createdAt', 'updatedAt', 'status'] as const, {
        defaultField: 'createdAt',
        defaultDirection: 'desc',
    })
    .withFiltering({
        projectId: {
            schema: z.uuid(),
            operators: ['eq', 'in'] as const,
        },
        serviceId: {
            schema: deploymentSchema.shape.serviceId,
            operators: ['eq', 'in'] as const,
        },
        status: {
            schema: deploymentStatusSchema,
            operators: ['eq', 'in'] as const,
        },
        environment: {
            schema: deploymentEnvironmentSchema,
            operators: ['eq', 'in'] as const,
        },
        sourceType: {
            schema: sourceTypeSchema,
            operators: ['eq'] as const,
        },
        nodeId: {
            schema: z.uuid(),
            operators: ['eq'] as const,
        },
    })

export const deploymentListConfigSchemas = deploymentListBuilder.buildConfig()

/**
 * `q` matches the service or container name; `from`/`to` are the ledger window.
 * The facet fields stay in the generated `filter` — this only adds what the
 * filter algebra cannot express.
 */
export const deploymentListExtrasSchema = listDateRangeSchema.extend({
    q: listQueryTextSchema,
})

export const deploymentListQuerySchema = z.intersection(
    deploymentListBuilder.buildInputSchema(),
    deploymentListExtrasSchema
)

export const deploymentListContract = deploymentOps
    .list(deploymentListConfigSchemas)
    .input(
        z.object({
            // `prefault({})`: an absent query must still run the schema so the
            // `limit`/`sortDirection` defaults apply.
            query: deploymentListQuerySchema.prefault({} as never),
        })
    )
    .output(z.object({ data: z.array(deploymentSchema), meta: listMetaSchema }))
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

export type DeploymentListInput = ComputeInputSchema<
    typeof deploymentListConfigSchemas
> &
    z.infer<typeof deploymentListExtrasSchema>
