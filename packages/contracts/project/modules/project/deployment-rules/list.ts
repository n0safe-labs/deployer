import z from 'zod/v4'

import { access } from '@deployer/auth/authz/meta'
import { deploymentRuleSchema } from '@deployer/contracts-entities'
import { standardDomainErrorContracts } from '@deployer/orpc-utils'

import { projectDeploymentRuleOps } from './shared'

export const projectListDeploymentRulesContract = projectDeploymentRuleOps
    .list()
    .input((b) => b.params((p) => p`/${p('id', z.uuid())}/deployment-rules`))
    .output(z.object({ rules: z.array(deploymentRuleSchema) }))
    .errors((e) => [...standardDomainErrorContracts(e)])
    .meta(
        access({
            permission: 'project:read',
            scope: { by: 'input', path: 'params.id', kind: 'project' },
        })
    )
    .build()
