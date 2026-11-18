/**
 * The deployments-directory SCREEN contract.
 *
 * The browser gets the run list with the filters a run list actually needs:
 * status, environment, owning project/service and sort. It cannot send the
 * service's operator language or the keyset cursor, and it cannot exceed the
 * page cap.
 */

import z from 'zod/v4'

import {
    deploymentEnvironmentSchema,
    deploymentSchema,
    deploymentStatusSchema,
    sourceTypeSchema,
} from '@deployer/contracts-entities'
import { standard, standardDomainErrorContracts } from '@deployer/orpc-utils'

import { screenListMetaSchema } from '../shared/meta'

export const deploymentsDirectoryQuerySchema = z
    .object({
        /** One status, or the group the run list's "in progress" toggle means. */
        status: z
            .enum(['all', 'in-progress', ...deploymentStatusSchema.options])
            .default('all'),
        environment: deploymentEnvironmentSchema.optional(),
        projectId: z.uuid().optional(),
        serviceId: z.uuid().optional(),
        nodeId: z.uuid().optional(),
        sourceType: sourceTypeSchema.optional(),
        sortBy: z
            .enum(['createdAt', 'updatedAt', 'status'])
            .default('createdAt'),
        sortDirection: z.enum(['asc', 'desc']).default('desc'),
        limit: z.coerce.number().int().positive().max(100).default(20),
        offset: z.coerce.number().int().nonnegative().default(0),
    })
    .strict()

export type DeploymentsDirectoryQuery = z.infer<
    typeof deploymentsDirectoryQuerySchema
>

const deploymentDirectoryOps = standard.zod(
    deploymentSchema,
    'bffDeploymentDirectory'
)

export const bffDeploymentDirectoryContract = deploymentDirectoryOps
    .list()
    .path('/deployments')
    .input((b) => b.query(deploymentsDirectoryQuerySchema))
    .output(
        z.object({
            data: z.array(deploymentSchema),
            meta: screenListMetaSchema,
        })
    )
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()
