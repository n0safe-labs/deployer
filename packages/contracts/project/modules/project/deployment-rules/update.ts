import z from 'zod/v4'

import { access } from '@deployer/auth/authz/meta'
import { deploymentRuleUpdateSchema } from '@deployer/contracts-entities'
import { standardDomainErrorContracts } from '@deployer/orpc-utils'

import { projectDeploymentRuleOps } from './shared'

export const projectUpdateDeploymentRuleContract = projectDeploymentRuleOps
    .update({ idFieldName: 'ruleId', idSchema: z.uuid() })
    .input((b) =>
        b
            .params(
                (p) =>
                    p`/${p('id', b.entitySchema.shape.projectId)}/deployment-rules/${p('ruleId', b.entitySchema.shape.id)}`
            )
            .body(deploymentRuleUpdateSchema)
    )
    .output((b) => b.entitySchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .meta(
        access({
            permission: 'project:write',
            scope: { by: 'input', path: 'params.id', kind: 'project' },
        })
    )
    .build()
