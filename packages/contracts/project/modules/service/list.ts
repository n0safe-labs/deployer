import * as z from 'zod'

import { access } from '@deployer/auth/authz/meta'
import { serviceObjectShape } from '@deployer/contracts-entities'
import {
    createFilterConfig,
    standard,
    type ComputeInputSchema,
    standardDomainErrorContracts,
} from '@deployer/orpc-utils'

const serviceOps = standard.zod(serviceObjectShape, 'service')

const serviceListConfig = createFilterConfig(serviceOps)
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
            operators: ['eq'] as const,
        },
        parentId: {
            schema: z.uuid(),
            operators: ['eq', 'isNull'] as const,
        },
    })
    .buildConfig()

export const serviceListConfigSchemas = serviceListConfig
export const serviceListContract = serviceOps
    .list(serviceListConfig)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .meta(access({ permission: 'service:read' }))
    .build()
export type ServiceListInput = ComputeInputSchema<
    typeof serviceListConfigSchemas
>
