import z from 'zod/v4'

import { projectIdParamSchema } from '@deployer/contracts-common'
import { variableTemplateSchema } from '@deployer/contracts-entities'
import { standard } from '@deployer/orpc-utils'

export { projectIdParamSchema }

export const projectTemplateParamsSchema = z.object({
    id: z.uuid(),
    templateId: z.uuid(),
})

export const projectVariableTemplateOps = standard.zod(
    variableTemplateSchema,
    'projectVariableTemplate'
)
