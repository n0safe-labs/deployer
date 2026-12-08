import { deploymentTemplateSchema } from '@deployer/contracts-entities'
import {
    createFilterConfig,
    standard,
    type ComputeInputSchema,
    standardDomainErrorContracts,
} from '@deployer/orpc-utils'

const templateOps = standard.zod(deploymentTemplateSchema, 'deploymentTemplate')

// Build the list builder ONCE: the contract and the persistence map derive from
// this same declaration.
export const templateListQuery = createFilterConfig(templateOps)
    .withPagination({
        defaultLimit: 20,
        // The catalogue stores one row per version; the dashboard groups a key's
        // rows into its cards, so it must fetch a key's whole timeline in one page.
        maxLimit: 250,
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
        id: {
            schema: deploymentTemplateSchema.shape.id,
            operators: ['eq', 'ne', 'in', 'notIn'] as const,
        },
        kind: {
            schema: deploymentTemplateSchema.shape.kind,
            operators: ['eq', 'ne', 'in', 'notIn'] as const,
        },
        scope: {
            schema: deploymentTemplateSchema.shape.scope,
            operators: ['eq', 'ne', 'in', 'notIn'] as const,
        },
        status: {
            schema: deploymentTemplateSchema.shape.status,
            operators: ['eq', 'ne', 'in', 'notIn'] as const,
        },
        isSystem: {
            schema: deploymentTemplateSchema.shape.isSystem,
            operators: ['eq', 'ne'] as const,
        },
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

// Build the list contract
export const templateListContract = templateOps
    .list(templateListConfigSchemas)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

export type TemplateListInput = ComputeInputSchema<
    typeof templateListConfigSchemas
>
