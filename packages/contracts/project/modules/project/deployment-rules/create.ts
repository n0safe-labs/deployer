import z from 'zod/v4'

import { access } from '@deployer/auth/authz/meta'
import {
    deploymentRuleCreateSchema,
    deploymentRuleSchema,
} from '@deployer/contracts-entities'
import { standardDomainErrorContracts } from '@deployer/orpc-utils'

import { projectDeploymentRuleOps } from './shared'

export const projectCreateDeploymentRuleContract = projectDeploymentRuleOps
    .create()
    .input((b) =>
        b
            .params((p) => p`/${p('id', z.uuid())}/deployment-rules`)
            .body(deploymentRuleCreateSchema)
    )
    .output(deploymentRuleSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .meta(
        access({
            permission: 'project:write',
            scope: { by: 'input', path: 'params.id', kind: 'project' },
        })
    )
    .build()
