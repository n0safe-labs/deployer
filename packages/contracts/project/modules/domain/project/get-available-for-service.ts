import z from 'zod/v4'

import { projectDomainMappingsOps } from './shared'

export const getAvailableDomainsForServiceInput = z.object({
    projectId: z.uuid(),
    serviceId: z.uuid().optional(),
})

export const getAvailableDomainsForServiceContract = projectDomainMappingsOps
    .list()
    .input((b) =>
        b
            .params(
                (p) =>
                    p`/${p('projectId', z.uuid())}/domains/available-for-service`
            )
            .query(
                z.object({
                    serviceId: z.uuid().optional(),
                })
            )
    )
    .output((b) => z.array(b.entitySchema))
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

import { standardDomainErrorContracts } from '@deployer/orpc-utils'
