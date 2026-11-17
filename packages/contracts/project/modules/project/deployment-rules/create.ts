import z from 'zod/v4'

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
    .build()
