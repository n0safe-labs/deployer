import * as z from 'zod'

import {
    listMetaSchema,
    listQueryTextSchema,
} from '@deployer/contracts-common/list-query.schema'
import { serviceObjectShape } from '@deployer/contracts-entities'
import {
    createFilterConfig,
    standard,
    type ComputeInputSchema,
    standardDomainErrorContracts,
} from '@deployer/orpc-utils'

const serviceOps = standard.zod(serviceObjectShape, 'service')

const serviceListBuilder = createFilterConfig(serviceOps)
    .withPagination({
        defaultLimit: 20,
        maxLimit: 100,
        includeOffset: true,
    } as const)
    .withSorting(['createdAt', 'name', 'updatedAt'] as const, {
        defaultField: 'createdAt',
        defaultDirection: 'desc',
    })
    .withFiltering({
        projectId: {
            schema: serviceObjectShape.shape.projectId,
            // `in` lets the service narrow a list to the caller's accessible projects.
            operators: ['eq', 'in'] as const,
        },
        name: {
            schema: serviceObjectShape.shape.name,
            operators: ['eq', 'like', 'ilike'] as const,
        },
        type: {
            schema: serviceObjectShape.shape.type,
            operators: ['eq', 'in'] as const,
        },
        /** The `status` facet: `switched-off` is `isActive=false`, not a second column. */
        isActive: {
            schema: serviceObjectShape.shape.isActive,
            operators: ['eq'] as const,
        },
        parentId: {
            schema: z.uuid(),
            operators: ['eq', 'isNull'] as const,
        },
    })

export const serviceListConfigSchemas = serviceListBuilder.buildConfig()

/** `q` matches the service name. */
export const serviceListExtrasSchema = z.object({
    q: listQueryTextSchema,
})

export const serviceListQuerySchema = z.intersection(
    serviceListBuilder.buildInputSchema(),
    serviceListExtrasSchema
)

export const serviceListContract = serviceOps
    .list(serviceListConfigSchemas)
    .input(
        z.object({
            query: serviceListQuerySchema.prefault({} as never),
        })
    )
    .output(
        z.object({ data: z.array(serviceObjectShape), meta: listMetaSchema })
    )
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

export type ServiceListInput = ComputeInputSchema<
    typeof serviceListConfigSchemas
> &
    z.infer<typeof serviceListExtrasSchema>
