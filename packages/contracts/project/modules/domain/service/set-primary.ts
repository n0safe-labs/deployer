import z from 'zod/v4'

import { serviceDomainOps } from './shared'

export const setPrimaryServiceDomainInput = z.object({
    serviceId: z.uuid(),
    mappingId: z.uuid(),
})

export const setPrimaryServiceDomainContract = serviceDomainOps
    .update({
        idFieldName: 'mappingId',
        idSchema: z.uuid(),
        bodySchema: z.object({}),
    })
    .input((b) =>
        b.params(
            (p) =>
                p`/services/${p('serviceId', z.uuid())}/domains/${p('mappingId', z.uuid())}/primary`
        )
    )
    .output((b) => b.entitySchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

import { standardDomainErrorContracts } from '@deployer/orpc-utils'
