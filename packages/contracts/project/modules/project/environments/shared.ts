import z from 'zod/v4'

import { projectIdParamSchema } from '@deployer/contracts-common'
import { projectEnvironmentSchema } from '@deployer/contracts-entities'
import { standard } from '@deployer/orpc-utils'

export { projectIdParamSchema }

export const projectEnvironmentParamsSchema = z.object({
    id: z.uuid(),
    environmentId: z.uuid(),
})

export const projectEnvironmentOps = standard.zod(
    projectEnvironmentSchema,
    'projectEnvironment'
)
