import z from 'zod/v4'

import { listMetaSchema } from '@deployer/contracts-common/list-query.schema'
import { standardDomainErrorContracts } from '@deployer/orpc-utils'

import {
    dockerContainerListItemSchema,
    dockerContainerListConfigSchemas,
    dockerContainerListInputSchema,
    dockerContainerOps,
} from './shared'

export const dockerListContainersContract = dockerContainerOps
    .list(dockerContainerListConfigSchemas)
    .input(
        z.object({
            query: dockerContainerListInputSchema.prefault({} as never),
        })
    )
    .output(
        z.object({
            data: z.array(dockerContainerListItemSchema),
            meta: listMetaSchema,
        })
    )
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()
