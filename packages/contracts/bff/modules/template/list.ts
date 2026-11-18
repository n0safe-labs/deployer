import { deploymentTemplateSchema } from '@deployer/contracts-entities'
import {
    createFilterConfig,
    standard,
    type ComputeInputSchema,
    standardDomainErrorContracts,
} from '@deployer/orpc-utils'

const templateOps = standard.zod(deploymentTemplateSchema, 'deploymentTemplate')

// Build the list builder ONCE: the contract and the persistence spec below are
// two views of this same declaration.
export const templateListQuery = createFilterConfig(templateOps)
    .withPagination({
        defaultLimit: 20,
        maxLimit: 100,
        includeOffset: true,
    } as const)
    .withSorting(
        ['createdAt', 'updatedAt', 'name', 'key', 'version'] as const,
        {
            defaultField: 'updatedAt',
            defaultDirection: 'desc',
        }
    )
    .withFiltering({
        id: deploymentTemplateSchema.shape.id,
        kind: deploymentTemplateSchema.shape.kind,
        scope: deploymentTemplateSchema.shape.scope,
        status: deploymentTemplateSchema.shape.status,
        isSystem: deploymentTemplateSchema.shape.isSystem,
        key: {
            schema: deploymentTemplateSchema.shape.key,
            operators: ['eq', 'like', 'ilike'] as const,
        },
        name: {
            schema: deploymentTemplateSchema.shape.name,
            operators: ['eq', 'like', 'ilike'] as const,
        },
        version: {
            schema: deploymentTemplateSchema.shape.version,
            operators: ['eq', 'like'] as const,
        },
        createdAt: {
            schema: deploymentTemplateSchema.shape.createdAt,
            operators: ['gt', 'gte', 'lt', 'lte', 'between'] as const,
        },
        updatedAt: {
            schema: deploymentTemplateSchema.shape.updatedAt,
            operators: ['gt', 'gte', 'lt', 'lte', 'between'] as const,
        },
    })

// Reusable query configuration schemas
export const templateListConfigSchemas = templateListQuery.buildConfig()

// The DB side consumes this SAME spec (see TemplateStoreImpl.list).
export const templateListSpec = templateListQuery.buildSpec()

// Build the list contract
export const templateListContract = templateOps
    .list(templateListConfigSchemas)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

export type TemplateListInput = ComputeInputSchema<
    typeof templateListConfigSchemas
>
