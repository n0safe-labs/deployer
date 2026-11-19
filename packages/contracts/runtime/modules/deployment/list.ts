import z from 'zod/v4'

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

const deploymentListConfig = createFilterConfig(deploymentOps)
    .withPagination({
        defaultLimit: 20,
        maxLimit: 100,
        includeOffset: true,
        includeCursor: true,
    } as const)
    // `serviceId` is what the ledger's per-service window sorts by; without it
    // the contract rejected the field the web sent and the table fell back.
    .withSorting(['createdAt', 'updatedAt', 'status', 'serviceId'] as const, {
        defaultField: 'createdAt',
        defaultDirection: 'desc',
    })
    .withFiltering({
        projectId: {
            schema: z.uuid(),
            operators: ['eq'] as const,
        },
        serviceId: {
            schema: deploymentSchema.shape.serviceId,
            // `in` is the services page's per-page read: one query for the page's
            // ids instead of one request per row.
            operators: ['eq', 'in'] as const,
        },
        status: {
            schema: deploymentStatusSchema,
            operators: ['eq'] as const,
        },
        environment: {
            schema: deploymentEnvironmentSchema,
            operators: ['eq'] as const,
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
    .buildConfig()

export const deploymentListConfigSchemas = deploymentListConfig
export const deploymentListContract = deploymentOps
    .list(deploymentListConfig)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()
export type DeploymentListInput = ComputeInputSchema<
    typeof deploymentListConfigSchemas
>
