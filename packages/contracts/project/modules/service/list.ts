import * as z from 'zod'

import { serviceObjectShape } from '@deployer/contracts-entities'
import { serviceStateSchema } from '@deployer/contracts-entities/entities/service/index'
import {
    createFilterConfig,
    standard,
    type ComputeInputSchema,
    standardDomainErrorContracts,
} from '@deployer/orpc-utils'

const serviceOps = standard.zod(serviceObjectShape, 'service')

const serviceListQuery = createFilterConfig(serviceOps)
    .withPagination({
        defaultLimit: 20,
        maxLimit: 100,
        includeOffset: true,
    } as const)
    .withSorting(['createdAt', 'name', 'type', 'updatedAt'] as const, {
        defaultField: 'createdAt',
        defaultDirection: 'desc',
    })
    .withFiltering({
        id: {
            schema: z.uuid(),
            // A catalog page asks for the rows it already renders.
            operators: ['eq', 'in'] as const,
        },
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
            operators: ['eq'] as const,
        },
        isActive: {
            schema: serviceObjectShape.shape.isActive,
            operators: ['eq'] as const,
        },
        state: {
            schema: serviceStateSchema,
            operators: ['eq', 'in'] as const,
        },
        parentId: {
            schema: z.uuid(),
            operators: ['eq', 'isNull'] as const,
        },
    })

// Reusable query configuration schemas
export const serviceListConfigSchemas = serviceListQuery.buildConfig()

export const serviceListContract = serviceOps
    .list(serviceListConfigSchemas)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()
export type ServiceListInput = ComputeInputSchema<
    typeof serviceListConfigSchemas
>
