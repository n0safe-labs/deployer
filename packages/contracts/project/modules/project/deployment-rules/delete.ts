import z from 'zod/v4'

import { standardDomainErrorContracts } from '@deployer/orpc-utils'

import { projectDeploymentRuleOps } from './shared'

export const projectDeleteDeploymentRuleContract = projectDeploymentRuleOps
    .delete({ idFieldName: 'ruleId', idSchema: z.uuid() })
    .input((b) =>
        b.params(
            (p) =>
                p`/${p('id', b.entitySchema.shape.projectId)}/deployment-rules/${p('ruleId', b.entitySchema.shape.id)}`
        )
    )
    .output(z.object({ success: z.boolean(), message: z.string() }))
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()
